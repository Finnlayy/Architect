import fs from 'fs';
import path from 'path';
import {
  GradientBoostMetrics,
  GradientBoostModelArtifact,
  TENSOR_FEATURE_COUNT,
  TENSOR_FEATURE_LABELS,
  TENSOR_FEATURE_NAMES,
  TensorDecision,
  TensorLoopConfig,
  TensorLoopStateResponse,
  TensorOutcomeRequest,
  TensorSampleRecord,
  TensorScoreRequest,
  TensorScoreResponse,
  sanitizeFiniteNumber,
  sanitizeTensorVector,
} from '../shared/tensorLoopContracts';
import type { MlArtifactMetrics } from '../shared/mlContracts';
import {
  ML_ARTIFACT_FILES,
  ML_DATASETS_DIR,
  readMlMetrics,
  runMlTrainer,
  scoreBar3,
} from './mlInferenceBridge';

const STORE_FILE_PATH = path.resolve(process.cwd(), '.omega_tensor_loop_store.json');
const LIVE_BAR3_DATASET_PATH = path.join(ML_DATASETS_DIR, 'xgb_bar3_live.jsonl');
const MAX_SAMPLES = 1000;
const L2_LAMBDA = 1.5;

export const DEFAULT_TENSOR_LOOP_CONFIG: TensorLoopConfig = {
  enabled: true,
  minProbabilityThreshold: 0.58,
  autoRetrainEveryNSamples: 10,
  minSamplesToEnforce: 15,
  maxDepth: 2,
  numTrees: 18,
  learningRate: 0.14,
};

/**
 * State of the Python XGBoost booster that replaced the TypeScript tree trainer.
 * `accepted` is the walk-forward gate decision from `xgb_bar3.metrics.json`.
 */
interface BoosterState {
  version: number;
  treeCount: number;
  accepted: boolean;
  trainedAt: string | null;
  valAccuracyPct: number;
  valBrierScore: number;
  valSamples: number;
  note: string;
}

interface PersistedTensorLoopStore {
  config: TensorLoopConfig;
  model: GradientBoostModelArtifact;
  samples: TensorSampleRecord[];
  labeledSinceLastRetrain: number;
  booster: BoosterState | null;
}

function sigmoid(x: number): number {
  const clamped = Math.max(-18, Math.min(18, x));
  return 1 / (1 + Math.exp(-clamped));
}

function clampConfig(raw?: Partial<TensorLoopConfig>): TensorLoopConfig {
  const base = { ...DEFAULT_TENSOR_LOOP_CONFIG };
  if (!raw || typeof raw !== 'object') return base;
  if (typeof raw.enabled === 'boolean') base.enabled = raw.enabled;
  if (typeof raw.minProbabilityThreshold === 'number' && Number.isFinite(raw.minProbabilityThreshold)) {
    base.minProbabilityThreshold = Math.max(
      0.35,
      Math.min(0.85, Number(raw.minProbabilityThreshold.toFixed(2)))
    );
  }
  if (typeof raw.autoRetrainEveryNSamples === 'number' && Number.isFinite(raw.autoRetrainEveryNSamples)) {
    base.autoRetrainEveryNSamples = Math.max(3, Math.min(100, Math.round(raw.autoRetrainEveryNSamples)));
  }
  if (typeof raw.minSamplesToEnforce === 'number' && Number.isFinite(raw.minSamplesToEnforce)) {
    base.minSamplesToEnforce = Math.max(5, Math.min(200, Math.round(raw.minSamplesToEnforce)));
  }
  if (typeof raw.maxDepth === 'number' && Number.isFinite(raw.maxDepth)) {
    base.maxDepth = Math.max(1, Math.min(4, Math.round(raw.maxDepth)));
  }
  if (typeof raw.numTrees === 'number' && Number.isFinite(raw.numTrees)) {
    base.numTrees = Math.max(4, Math.min(60, Math.round(raw.numTrees)));
  }
  if (typeof raw.learningRate === 'number' && Number.isFinite(raw.learningRate)) {
    base.learningRate = Math.max(0.03, Math.min(0.4, Number(raw.learningRate.toFixed(2))));
  }
  return base;
}

function createEmptyMetrics(): GradientBoostMetrics {
  return {
    totalSamples: 0,
    labeledSamples: 0,
    pendingOutcomeSamples: 0,
    positiveRatePct: 0,
    trainSamples: 0,
    valSamples: 0,
    valAccuracyPct: 0,
    valBrierScore: 0,
    valLogLoss: 0,
    valAucProxy: 0.5,
    fakeoutsBlockedCount: 0,
    modelBlocksCount: 0,
    bar3BlocksCount: 0,
    releasedCount: 0,
    shadowPassedCount: 0,
  };
}

function createDefaultModel(cfg: TensorLoopConfig): GradientBoostModelArtifact {
  return {
    version: 0,
    trainedAt: null,
    numTrees: 0,
    maxDepth: cfg.maxDepth,
    learningRate: cfg.learningRate,
    l2Lambda: L2_LAMBDA,
    baseLogit: 0,
    trees: [],
    featureImportance: new Array(TENSOR_FEATURE_COUNT).fill(0),
    metrics: createEmptyMetrics(),
  };
}

/**
 * Booster state read from the metrics file the Python trainer writes. The
 * TypeScript layer never invents a tree count: without an accepted artifact the
 * state stays null and the closed loop keeps its cold-start prior in shadow mode.
 */
function readBoosterState(): BoosterState | null {
  const metrics: MlArtifactMetrics | null = readMlMetrics('xgb_bar3');
  if (!metrics) return null;
  if (!fs.existsSync(ML_ARTIFACT_FILES.xgb_bar3)) return null;
  return {
    version: Number(metrics.version) || 0,
    treeCount: Number(metrics.numTrees) || 0,
    accepted: metrics.accepted === true,
    trainedAt: metrics.trainedAt ?? null,
    valAccuracyPct: Number.isFinite(metrics.valAccuracy as number)
      ? Number(((metrics.valAccuracy as number) * 100).toFixed(1))
      : 0,
    valBrierScore: Number.isFinite(metrics.valBrier as number) ? Number(metrics.valBrier) : 0,
    valSamples: Number(metrics.valRows) || 0,
    note:
      metrics.notes && metrics.notes.length
        ? String(metrics.notes[metrics.notes.length - 1])
        : metrics.accepted
          ? 'Walk-Forward-Gate bestanden'
          : 'Walk-Forward-Gate nicht bestanden',
  };
}

/**
 * Calibrated prior heuristic used during cold start (shadow scoring before enough real labels exist)
 * so the host immediately sees meaningful p(Valid) estimates derived from the 1D tensor.
 */
function coldStartPriorProbability(features: number[]): number {
  const moveBar3 = features[1] ?? 0;
  const stepBar3 = features[3] ?? 0;
  const maxAdverse = features[5] ?? 0;
  const pullbackRatio = features[6] ?? 0;
  const rvol = features[7] ?? 1;
  const change24hAligned = features[9] ?? 0;
  const isClosed = features[11] ?? 0;
  const sourceTier = features[12] ?? 0.5;

  let logit = 0.05;
  logit += Math.max(-1.2, Math.min(1.5, moveBar3 * 1.4));
  logit += Math.max(-0.8, Math.min(0.8, stepBar3 * 1.1));
  logit -= Math.min(1.3, Math.abs(Math.min(0, maxAdverse)) * 1.6);
  logit -= Math.min(0.7, pullbackRatio * 0.45);
  logit += Math.max(-0.2, Math.min(0.65, (rvol - 1.2) * 0.25));
  logit += Math.max(-0.35, Math.min(0.45, change24hAligned * 0.04));
  logit += isClosed > 0.5 ? 0.22 : 0;
  logit += (sourceTier - 0.5) * 0.3;
  return Number(sigmoid(logit).toFixed(4));
}

function summarizeSampleCounts(
  samples: TensorSampleRecord[],
  metrics: GradientBoostMetrics
): GradientBoostMetrics {
  const labeled = samples.filter((s) => s.finalLabel === 0 || s.finalLabel === 1);
  const pos = labeled.filter((s) => s.finalLabel === 1).length;
  const bar3Blocks = samples.filter((s) => s.decision === 'BLOCKED_BAR3').length;
  const modelBlocks = samples.filter((s) => s.decision === 'BLOCKED_MODEL').length;
  const released = samples.filter((s) => s.decision === 'RELEASED').length;
  const shadowPassed = samples.filter((s) => s.decision === 'SHADOW_PASSED').length;

  return {
    ...metrics,
    totalSamples: samples.length,
    labeledSamples: labeled.length,
    pendingOutcomeSamples: samples.length - labeled.length,
    positiveRatePct: labeled.length > 0 ? Number(((pos / labeled.length) * 100).toFixed(1)) : 0,
    bar3BlocksCount: bar3Blocks,
    modelBlocksCount: modelBlocks,
    fakeoutsBlockedCount: bar3Blocks + modelBlocks,
    releasedCount: released,
    shadowPassedCount: shadowPassed,
  };
}

let inMemoryStore: PersistedTensorLoopStore | null = null;

function persistStore(store: PersistedTensorLoopStore): void {
  try {
    const tmp = `${STORE_FILE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_FILE_PATH);
  } catch (err: any) {
    console.error('[TensorLoop] Failed to persist store:', err?.message || err);
  }
}

function loadStore(): PersistedTensorLoopStore {
  if (inMemoryStore) return inMemoryStore;
  const booster = readBoosterState();
  try {
    if (fs.existsSync(STORE_FILE_PATH)) {
      const raw = fs.readFileSync(STORE_FILE_PATH, 'utf8').trim();
      if (!raw) {
        throw new Error('Tensor-Loop-Store ist leer');
      }
      const parsed = JSON.parse(raw);
      const cfg = clampConfig(parsed?.config);
      const samples = Array.isArray(parsed?.samples)
        ? (parsed.samples as TensorSampleRecord[]).slice(0, MAX_SAMPLES)
        : [];
      const model: GradientBoostModelArtifact =
        parsed?.model && Array.isArray(parsed.model.trees)
          ? {
              ...createDefaultModel(cfg),
              ...parsed.model,
              trees: [],
              featureImportance:
                Array.isArray(parsed.model.featureImportance) &&
                parsed.model.featureImportance.length === TENSOR_FEATURE_COUNT
                  ? parsed.model.featureImportance
                  : new Array(TENSOR_FEATURE_COUNT).fill(0),
            }
          : createDefaultModel(cfg);
      model.metrics = summarizeSampleCounts(samples, model.metrics);
      if (booster) {
        model.version = booster.version;
        model.numTrees = booster.treeCount;
        model.trainedAt = booster.trainedAt ? Date.parse(booster.trainedAt) || null : null;
      }
      inMemoryStore = {
        config: cfg,
        model,
        samples,
        labeledSinceLastRetrain:
          typeof parsed?.labeledSinceLastRetrain === 'number'
            ? parsed.labeledSinceLastRetrain
            : 0,
        booster,
      };
      return inMemoryStore;
    }
  } catch (err: any) {
    console.error('[TensorLoop] Failed to load store, starting fresh:', err?.message || err);
  }
  const cfg = { ...DEFAULT_TENSOR_LOOP_CONFIG };
  const model = createDefaultModel(cfg);
  if (booster) {
    model.version = booster.version;
    model.numTrees = booster.treeCount;
    model.trainedAt = booster.trainedAt ? Date.parse(booster.trainedAt) || null : null;
  }
  inMemoryStore = {
    config: cfg,
    model,
    samples: [],
    labeledSinceLastRetrain: 0,
    booster,
  };
  persistStore(inMemoryStore);
  return inMemoryStore;
}

function isEnforcingWith(store: PersistedTensorLoopStore, labeled: number): boolean {
  return (
    store.config.enabled &&
    store.booster !== null &&
    store.booster.accepted &&
    store.booster.treeCount > 0 &&
    labeled >= store.config.minSamplesToEnforce
  );
}

export function getTensorLoopState(): TensorLoopStateResponse {
  const store = loadStore();
  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
  const labeled = store.model.metrics.labeledSamples;
  const isEnforcing = isEnforcingWith(store, labeled);
  const shadowRemainingSamples = Math.max(0, store.config.minSamplesToEnforce - labeled);
  const { trees, ...modelMeta } = store.model;

  if (store.booster) {
    modelMeta.metrics = {
      ...modelMeta.metrics,
      trainSamples: modelMeta.metrics.trainSamples || 0,
      valSamples: store.booster.valSamples,
      valAccuracyPct: store.booster.valAccuracyPct,
      valBrierScore: store.booster.valBrierScore,
    };
  }

  return {
    config: { ...store.config },
    model: {
      ...modelMeta,
      treeCount: store.booster ? store.booster.treeCount : trees.length,
    },
    isEnforcing,
    shadowRemainingSamples,
    featureNames: TENSOR_FEATURE_NAMES,
    featureLabels: TENSOR_FEATURE_LABELS,
    samples: store.samples.slice(0, 120),
    lastRetrainDeltaCount: store.labeledSinceLastRetrain,
  };
}

export function updateTensorLoopConfig(
  patch: Partial<TensorLoopConfig>
): TensorLoopStateResponse {
  const store = loadStore();
  store.config = clampConfig({ ...store.config, ...patch });
  persistStore(store);
  return getTensorLoopState();
}

/**
 * Writes the labeled live samples the closed loop collected so far. The Python
 * trainer concatenates this file with the historical bootstrap file.
 */
function writeLiveBar3Dataset(store: PersistedTensorLoopStore): number {
  const labeled = store.samples.filter(
    (s): s is TensorSampleRecord & { finalLabel: 0 | 1 } =>
      s.finalLabel === 0 || s.finalLabel === 1
  );
  try {
    fs.mkdirSync(ML_DATASETS_DIR, { recursive: true });
    const body = labeled
      .map((s) =>
        JSON.stringify({
          ts: s.outcomeRecordedAt ?? s.createdAt,
          symbol: s.symbol,
          x: sanitizeTensorVector(s.features),
          y: s.finalLabel,
          source: 'LIVE',
        })
      )
      .join('\n');
    fs.writeFileSync(LIVE_BAR3_DATASET_PATH, body ? `${body}\n` : '', 'utf8');
  } catch (err: any) {
    console.error('[TensorLoop] Failed to write live dataset:', err?.message || err);
  }
  return labeled.length;
}

/**
 * Retrains the 3-bar booster through the Python trainer. Without an accepted
 * artifact the previous booster is kept and the loop stays in shadow.
 */
export async function retrainTensorLoopModel(): Promise<TensorLoopStateResponse> {
  const store = loadStore();
  const labeledCount = writeLiveBar3Dataset(store);

  if (labeledCount < 8) {
    store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
    persistStore(store);
    return getTensorLoopState();
  }

  const result = await runMlTrainer('xgb_bar3');
  const booster = readBoosterState();
  if (booster) {
    store.booster = booster;
    store.model.version = booster.version;
    store.model.numTrees = booster.treeCount;
    store.model.trainedAt = booster.trainedAt ? Date.parse(booster.trainedAt) || null : null;
    store.model.metrics = {
      ...store.model.metrics,
      trainSamples: result.metrics?.trainRows ?? 0,
      valSamples: booster.valSamples,
      valAccuracyPct: booster.valAccuracyPct,
      valBrierScore: booster.valBrierScore,
    };
  }
  store.labeledSinceLastRetrain = 0;
  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
  persistStore(store);
  return getTensorLoopState();
}

export async function scoreTensorSignal(req: TensorScoreRequest): Promise<TensorScoreResponse> {
  const store = loadStore();
  const safeId =
    typeof req.id === 'string' && req.id.trim()
      ? req.id.trim().slice(0, 120)
      : `CONF-${Date.now()}`;
  const symbol =
    typeof req.symbol === 'string' && req.symbol.trim()
      ? req.symbol.trim().toUpperCase().slice(0, 32)
      : 'UNKNOWN';
  const direction: 'UP' | 'DOWN' = req.direction === 'DOWN' ? 'DOWN' : 'UP';
  const bar3Outcome = req.bar3Outcome === 'INVALIDATED' ? 'INVALIDATED' : 'VALID';
  const features = sanitizeTensorVector(req.features);

  // Trained booster when the walk-forward gate accepted it, else the cold-start prior.
  const boosterAccepted =
    store.booster !== null && store.booster.accepted && store.booster.treeCount > 0;
  let rawProb = coldStartPriorProbability(features);
  let scoredBy: 'XGBOOST' | 'PRIOR' = 'PRIOR';
  if (boosterAccepted) {
    const bridge = await scoreBar3(features);
    if (bridge.ok && bridge.pUp !== null) {
      rawProb = Number(bridge.pUp.toFixed(4));
      scoredBy = 'XGBOOST';
    }
  }

  const labeledSamples = store.samples.filter(
    (s) => s.finalLabel === 0 || s.finalLabel === 1
  ).length;
  const isEnforcing = isEnforcingWith(store, labeledSamples);
  const modelVersion = store.booster ? store.booster.version : store.model.version;

  let decision: TensorDecision;
  let reason: string;
  if (bar3Outcome === 'INVALIDATED') {
    decision = 'BLOCKED_BAR3';
    reason = req.reason || '3-Bar-Regel nicht bestanden';
  } else if (!store.config.enabled) {
    decision = 'RELEASED';
    reason = `3/3 Bars valide (Tensor-Gate deaktiviert · p=${rawProb.toFixed(2)})`;
  } else if (!isEnforcing) {
    decision = 'SHADOW_PASSED';
    reason =
      scoredBy === 'XGBOOST'
        ? `Shadow-Modus (${labeledSamples}/${store.config.minSamplesToEnforce} Labels) · XGB v${modelVersion} p=${rawProb.toFixed(2)}`
        : `Shadow-Modus (${labeledSamples}/${store.config.minSamplesToEnforce} Labels) · Prior p=${rawProb.toFixed(2)}`;
  } else if (scoredBy !== 'XGBOOST') {
    decision = 'BLOCKED_MODEL';
    reason = `XGB v${modelVersion} nicht erreichbar, Signal nicht freigegeben`;
  } else if (rawProb >= store.config.minProbabilityThreshold) {
    decision = 'RELEASED';
    reason = `3/3 Bars + XGB v${modelVersion} OK (p=${rawProb.toFixed(2)} >= ${store.config.minProbabilityThreshold.toFixed(2)})`;
  } else {
    decision = 'BLOCKED_MODEL';
    reason = `XGB v${modelVersion} blockiert (p=${rawProb.toFixed(2)} < ${store.config.minProbabilityThreshold.toFixed(2)})`;
  }

  const record: TensorSampleRecord = {
    id: safeId,
    symbol,
    direction,
    createdAt: Date.now(),
    sourceLabel: (req.sourceLabel || 'Markt-Feed').slice(0, 64),
    headline: (req.headline || '').slice(0, 180),
    anchorPrice: sanitizeFiniteNumber(req.anchorPrice, 0, 0, 10_000_000),
    bar3Price: sanitizeFiniteNumber(req.bar3Price, 0, 0, 10_000_000),
    features,
    bar3Outcome,
    bar3MovePct: sanitizeFiniteNumber(req.bar3MovePct, 0, -90, 90),
    outcome15mPct: null,
    outcome15mPrice: null,
    outcomeRecordedAt: null,
    finalLabel: null,
    modelScoreAtDecision: rawProb,
    modelVersionAtDecision: modelVersion,
    decision,
    reason,
  };

  // Deduplicate by ID before inserting at front
  const existingIdx = store.samples.findIndex((s) => s.id === safeId);
  if (existingIdx !== -1) {
    store.samples[existingIdx] = { ...store.samples[existingIdx], ...record };
  } else {
    store.samples.unshift(record);
    if (store.samples.length > MAX_SAMPLES) {
      store.samples.length = MAX_SAMPLES;
    }
  }

  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);
  persistStore(store);

  return {
    sampleId: safeId,
    probability: rawProb,
    threshold: store.config.minProbabilityThreshold,
    decision,
    isEnforcing,
    modelVersion,
    labeledSamples,
    minSamplesToEnforce: store.config.minSamplesToEnforce,
    reason,
  };
}

export async function recordTensorOutcome(req: TensorOutcomeRequest): Promise<{
  ok: boolean;
  retrained: boolean;
  state: TensorLoopStateResponse;
}> {
  const store = loadStore();
  const sampleId = typeof req.sampleId === 'string' ? req.sampleId.trim() : '';
  const sample = store.samples.find((s) => s.id === sampleId);
  if (!sample) {
    return { ok: false, retrained: false, state: getTensorLoopState() };
  }
  if (sample.finalLabel !== null) {
    return { ok: true, retrained: false, state: getTensorLoopState() };
  }

  const outcome15mPct = sanitizeFiniteNumber(req.outcome15mPct, 0, -90, 90);
  const outcome15mPrice = sanitizeFiniteNumber(req.outcome15mPrice, sample.bar3Price, 0, 10_000_000);
  sample.outcome15mPct = Number(outcome15mPct.toFixed(4));
  sample.outcome15mPrice = outcome15mPrice;
  sample.outcomeRecordedAt = Date.now();

  // Combined 2-stage label: valid if 3-bar check held AND 15m continuation stayed >= +0.10% (didn't collapse)
  const isPositive = sample.bar3Outcome === 'VALID' && outcome15mPct >= 0.1;
  sample.finalLabel = isPositive ? 1 : 0;

  store.labeledSinceLastRetrain += 1;
  store.model.metrics = summarizeSampleCounts(store.samples, store.model.metrics);

  let retrained = false;
  if (
    store.model.metrics.labeledSamples >= Math.max(8, store.config.minSamplesToEnforce - 2) &&
    store.labeledSinceLastRetrain >= store.config.autoRetrainEveryNSamples
  ) {
    await retrainTensorLoopModel();
    retrained = true;
  } else {
    persistStore(store);
  }

  return { ok: true, retrained, state: getTensorLoopState() };
}

function escapeCsvCell(raw: string | number | null): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  // Prevent CSV formula injection when opened in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(str) && typeof raw === 'string' ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportTensorDatasetCsv(): string {
  const store = loadStore();
  const headers = [
    'id',
    'created_at_iso',
    'symbol',
    'direction',
    'source_label',
    ...TENSOR_FEATURE_NAMES,
    'bar3_outcome',
    'bar3_move_pct',
    'outcome_15m_pct',
    'model_score_at_decision',
    'model_version',
    'decision',
    'final_label',
  ];
  const rows = [headers.join(',')];
  for (const s of store.samples) {
    const f = sanitizeTensorVector(s.features);
    rows.push(
      [
        escapeCsvCell(s.id),
        escapeCsvCell(new Date(s.createdAt).toISOString()),
        escapeCsvCell(s.symbol),
        escapeCsvCell(s.direction),
        escapeCsvCell(s.sourceLabel),
        ...f.map((v) => v.toFixed(5)),
        escapeCsvCell(s.bar3Outcome),
        s.bar3MovePct.toFixed(4),
        s.outcome15mPct === null ? '' : s.outcome15mPct.toFixed(4),
        s.modelScoreAtDecision.toFixed(4),
        s.modelVersionAtDecision,
        escapeCsvCell(s.decision),
        s.finalLabel === null ? '' : s.finalLabel,
      ].join(',')
    );
  }
  return rows.join('\n');
}

export function exportTensorDatasetJson(): string {
  const store = loadStore();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      schemaVersion: 2,
      pythonHint:
        'Rows are already the 14-feature tensor. Use data/ml/datasets/xgb_bar3_live.jsonl with scripts/ml/train_xgb_bar3.py.',
      featureNames: TENSOR_FEATURE_NAMES,
      featureLabels: TENSOR_FEATURE_LABELS,
      config: store.config,
      booster: store.booster,
      model: store.model,
      samples: store.samples,
    },
    null,
    2
  );
}
