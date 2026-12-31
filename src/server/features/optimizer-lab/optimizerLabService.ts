import fs from 'node:fs';
import path from 'node:path';
import type { DataProviderId, OHLCVCandle, StrategyDefinition } from '../../../types/terminal.ts';
import {
  validateExperimentManifest,
  validateMarketDatasetManifest,
  type CandidateSpec,
  type ExperimentManifest,
  type HoldoutLifecycleState,
  type MarketDatasetManifest,
  type ResearchOverrideAuditEntry,
  type ValidationEvidence,
} from '../../../types/optimizerContracts.ts';
import {
  evaluateFrozenCandidateOnHoldout,
  splitDevHoldout80_20,
  type DevHoldoutSplit,
} from '../../../engine/optimizer/temporalValidation.ts';

export interface PersistedSplitRecord {
  ownerId: string;
  splitId: string;
  datasetManifest: MarketDatasetManifest;
  splitMeta: Omit<DevHoldoutSplit, 'devCandles' | 'holdoutCandles'> & {
    devBarsCount: number;
    holdoutBarsCount: number;
  };
  /** Stored sealed on server — never returned to development search endpoints */
  fullClosedCandles: OHLCVCandle[];
  holdoutState: HoldoutLifecycleState;
  openedByCandidateId: string | null;
  openedHistory: Array<{
    candidateId: string;
    costHash: string;
    openedAtUtc: string;
    resultingState: HoldoutLifecycleState;
  }>;
  lastEvidenceByCandidateKey: Record<string, ValidationEvidence>;
  createdAtUtc: string;
}

export class OptimizerLabStore {
  private readonly baseDir: string;
  private readonly splits = new Map<string, PersistedSplitRecord>();
  private readonly manifests = new Map<string, { ownerId: string; manifest: ExperimentManifest }>();
  private readonly overrides: Array<{ ownerId: string; entry: ResearchOverrideAuditEntry }> = [];

  constructor(storageDir?: string) {
    this.baseDir = path.resolve(storageDir ?? path.join(process.cwd(), 'data', 'optimizer-lab'));
    this.loadFromDisk();
  }

  private getStateFilePath(): string {
    return path.join(this.baseDir, 'optimizer-lab-state.json');
  }

  private loadFromDisk(): void {
    try {
      const file = this.getStateFilePath();
      if (!fs.existsSync(file)) return;
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(raw.splits)) {
        for (const s of raw.splits) {
          if (s && typeof s.splitId === 'string') this.splits.set(s.splitId, s);
        }
      }
      if (Array.isArray(raw.manifests)) {
        for (const m of raw.manifests) {
          if (m?.manifest?.manifestId) this.manifests.set(m.manifest.manifestId, m);
        }
      }
      if (Array.isArray(raw.overrides)) {
        this.overrides.push(...raw.overrides);
      }
    } catch {
      // Corrupt or unreadable state starts clean without crashing boot
    }
  }

  private persistToDisk(): void {
    try {
      fs.mkdirSync(this.baseDir, { recursive: true });
      const file = this.getStateFilePath();
      const tmp = `${file}.tmp`;
      const payload = {
        splits: Array.from(this.splits.values()).slice(-30),
        manifests: Array.from(this.manifests.values()).slice(-100),
        overrides: this.overrides.slice(-200),
      };
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, file);
    } catch {
      // Keep in-memory state if filesystem is read-only
    }
  }

  /**
   * Creates & persists a sealed 80/20 Dev/Holdout split.
   * Returns ONLY the 80% development candles + split metadata (holdout stays sealed on server!).
   */
  createSealedSplit(params: {
    ownerId: string;
    datasetManifest: MarketDatasetManifest;
    closedCandles: OHLCVCandle[];
  }): {
    splitId: string;
    holdoutState: HoldoutLifecycleState;
    devCandles: OHLCVCandle[];
    devBarsCount: number;
    holdoutBarsCount: number;
    devStartUtc: string;
    devEndUtc: string;
    holdoutStartUtc: string;
    holdoutEndUtc: string;
  } {
    const check = validateMarketDatasetManifest(params.datasetManifest);
    if (!check.valid) {
      throw new Error(`Ungültiges MarketDatasetManifest: ${check.errors.join('; ')}`);
    }
    const split = splitDevHoldout80_20(params.closedCandles, params.datasetManifest.dataHash);
    const existing = this.splits.get(split.splitId);
    if (existing && existing.ownerId === params.ownerId) {
      return {
        splitId: existing.splitId,
        holdoutState: existing.holdoutState,
        devCandles: existing.fullClosedCandles.slice(0, existing.splitMeta.devEndExclusive),
        devBarsCount: existing.splitMeta.devBarsCount,
        holdoutBarsCount: existing.splitMeta.holdoutBarsCount,
        devStartUtc: existing.splitMeta.devStartUtc,
        devEndUtc: existing.splitMeta.devEndUtc,
        holdoutStartUtc: existing.splitMeta.holdoutStartUtc,
        holdoutEndUtc: existing.splitMeta.holdoutEndUtc,
      };
    }

    const record: PersistedSplitRecord = {
      ownerId: params.ownerId,
      splitId: split.splitId,
      datasetManifest: params.datasetManifest,
      splitMeta: {
        splitId: split.splitId,
        dataHash: split.dataHash,
        devStartIndex: split.devStartIndex,
        devEndExclusive: split.devEndExclusive,
        holdoutStartIndex: split.holdoutStartIndex,
        holdoutEndExclusive: split.holdoutEndExclusive,
        devStartUtc: split.devStartUtc,
        devEndUtc: split.devEndUtc,
        holdoutStartUtc: split.holdoutStartUtc,
        holdoutEndUtc: split.holdoutEndUtc,
        devBarsCount: split.devCandles.length,
        holdoutBarsCount: split.holdoutCandles.length,
      },
      fullClosedCandles: params.closedCandles,
      holdoutState: 'UNOPENED',
      openedByCandidateId: null,
      openedHistory: [],
      lastEvidenceByCandidateKey: {},
      createdAtUtc: new Date().toISOString(),
    };
    this.splits.set(split.splitId, record);
    this.persistToDisk();

    return {
      splitId: split.splitId,
      holdoutState: record.holdoutState,
      devCandles: split.devCandles,
      devBarsCount: split.devCandles.length,
      holdoutBarsCount: split.holdoutCandles.length,
      devStartUtc: split.devStartUtc,
      devEndUtc: split.devEndUtc,
      holdoutStartUtc: split.holdoutStartUtc,
      holdoutEndUtc: split.holdoutEndUtc,
    };
  }

  getSplitSummary(ownerId: string, splitId: string) {
    const rec = this.splits.get(splitId);
    if (!rec || rec.ownerId !== ownerId) return null;
    return {
      splitId: rec.splitId,
      datasetManifest: rec.datasetManifest,
      splitMeta: rec.splitMeta,
      holdoutState: rec.holdoutState,
      openedByCandidateId: rec.openedByCandidateId,
      openedHistory: rec.openedHistory,
    };
  }

  /**
   * Opens the sealed final 20% holdout for ONE frozen candidate.
   * Lifecycle:
   * - First candidate on UNOPENED split => transitions to OPENED (independent final test).
   * - Re-opening for the exact same candidate+costHash returns its persisted evidence without retiring.
   * - Opening for a DIFFERENT candidate (or changed costs) transitions split to RETIRED (independence spent!).
   */
  openHoldoutForFrozenCandidate(params: {
    ownerId: string;
    splitId: string;
    candidate: CandidateSpec;
    strategy: StrategyDefinition;
    provider: DataProviderId;
    minOosTrades: number;
    objectiveMetric: 'SHARPE' | 'PER';
    holdoutSubWindows?: number;
    devTrainDiagnosticSharpe?: number;
    devTrainObjective?: number;
  }): { evidence: ValidationEvidence; holdoutState: HoldoutLifecycleState } {
    const rec = this.splits.get(params.splitId);
    if (!rec || rec.ownerId !== params.ownerId) {
      throw new Error(`Split "${params.splitId}" für diesen Nutzer nicht gefunden.`);
    }

    const candKey = `${params.candidate.candidateId}::${params.candidate.costConfig.costHash}`;
    if (rec.lastEvidenceByCandidateKey[candKey] && rec.openedByCandidateId === params.candidate.candidateId) {
      return {
        evidence: rec.lastEvidenceByCandidateKey[candKey],
        holdoutState: rec.holdoutState,
      };
    }

    let nextState: HoldoutLifecycleState = 'OPENED';
    if (rec.holdoutState === 'UNOPENED') {
      nextState = 'OPENED';
      rec.openedByCandidateId = params.candidate.candidateId;
    } else {
      nextState = 'RETIRED';
    }
    rec.holdoutState = nextState;

    const splitObj: DevHoldoutSplit = {
      ...rec.splitMeta,
      devCandles: rec.fullClosedCandles.slice(0, rec.splitMeta.devEndExclusive),
      holdoutCandles: rec.fullClosedCandles.slice(rec.splitMeta.holdoutStartIndex),
    };

    const evidence = evaluateFrozenCandidateOnHoldout({
      fullClosedCandles: rec.fullClosedCandles,
      split: splitObj,
      candidate: params.candidate,
      strategy: params.strategy,
      provider: params.provider,
      datasetQualityStatus: rec.datasetManifest.qualityStatus,
      holdoutState: nextState,
      minOosTrades: params.minOosTrades,
      objectiveMetric: params.objectiveMetric,
      holdoutSubWindows: params.holdoutSubWindows,
      devTrainDiagnosticSharpe: params.devTrainDiagnosticSharpe,
      devTrainObjective: params.devTrainObjective,
    });

    rec.openedHistory.push({
      candidateId: params.candidate.candidateId,
      costHash: params.candidate.costConfig.costHash,
      openedAtUtc: new Date().toISOString(),
      resultingState: nextState,
    });
    rec.lastEvidenceByCandidateKey[candKey] = evidence;
    this.persistToDisk();

    return { evidence, holdoutState: nextState };
  }

  saveManifest(ownerId: string, manifest: ExperimentManifest): ExperimentManifest {
    const check = validateExperimentManifest(manifest);
    if (!check.valid) {
      throw new Error(`Ungültiges ExperimentManifest: ${check.errors.join('; ')}`);
    }
    this.manifests.set(manifest.manifestId, { ownerId, manifest });
    this.persistToDisk();
    return manifest;
  }

  listManifests(ownerId: string): ExperimentManifest[] {
    return Array.from(this.manifests.values())
      .filter((m) => m.ownerId === ownerId)
      .map((m) => m.manifest)
      .sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc));
  }

  recordResearchOverride(ownerId: string, entry: ResearchOverrideAuditEntry): ResearchOverrideAuditEntry {
    this.overrides.push({ ownerId, entry });
    this.persistToDisk();
    return entry;
  }

  listResearchOverrides(ownerId: string): ResearchOverrideAuditEntry[] {
    return this.overrides
      .filter((o) => o.ownerId === ownerId)
      .map((o) => o.entry)
      .slice(-50)
      .reverse();
  }
}

export const defaultOptimizerLabStore = new OptimizerLabStore();
