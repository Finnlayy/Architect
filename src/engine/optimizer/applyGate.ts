import {
  OPTIMIZER_RULE_VERSION,
  validateCostConfig,
  type ApplyGateDecision,
  type CandidateSpec,
  type EvaluationKey,
  type MarketDatasetManifest,
  type ResearchOverrideAuditEntry,
  type ValidationEvidence,
} from '../../types/optimizerContracts';
import { deterministicCanonicalHash, ORDERED_PARAM_KEYS } from './candidateModel';

export interface ApplyGateInput {
  candidate: CandidateSpec;
  expectedEvaluationKey: EvaluationKey;
  datasetManifest: MarketDatasetManifest;
  evidence: ValidationEvidence | null;
}

/**
 * Single shared Apply-Gate invoked by EVERY apply path (winner, algo row, heatmap cell, golf submission).
 * Uses strictly UNROUNDED values (`validWindowsCount >= ceil(0.70 * totalWindowsPlanned)` AND `avgOosSharpeExact > 0`).
 * Structural/data defects are NEVER overridable; statistical/holdout warnings allow logged RESEARCH_OVERRIDE (local/Paper only).
 */
export function evaluateApplyGate(input: ApplyGateInput): ApplyGateDecision {
  const { candidate, expectedEvaluationKey, datasetManifest, evidence } = input;
  const structuralBlockers: string[] = [];
  const reasons: string[] = [];

  // 1. Structural & Data Integrity Checks (NON-OVERRIDABLE)
  for (const k of ORDERED_PARAM_KEYS) {
    const v = candidate.params[k];
    if (!Number.isFinite(v) || v < 0) {
      structuralBlockers.push(`Strukturell ungültiger Parameter ${k}=${String(v)}.`);
    }
  }
  const costValidation = validateCostConfig(candidate.costConfig);
  if (!costValidation.valid) {
    structuralBlockers.push(...costValidation.errors.map((e) => `Kostenfehler: ${e}`));
  }
  if (datasetManifest.qualityStatus === 'UNSUPPORTED_INSTRUMENT') {
    structuralBlockers.push('Datensatz ist UNSUPPORTED_INSTRUMENT — Übernahme strukturell gesperrt.');
  }
  if (!datasetManifest.dataHash || datasetManifest.closedBarsCount < 40) {
    structuralBlockers.push('Datensatz beschädigt oder zu wenige abgeschlossene Kerzen (< 40).');
  }
  if (candidate.candidateId !== expectedEvaluationKey.candidateId) {
    structuralBlockers.push('Kandidaten-ID stimmt nicht mit dem angeforderten EvaluationKey überein.');
  }

  if (structuralBlockers.length > 0) {
    return {
      decision: 'BLOCKED',
      canApplyNormal: false,
      canApplyWithResearchOverride: false,
      liveTradingAllowed: false,
      reasons: [...structuralBlockers],
      structuralBlockers,
      pctValidWindowsExact: 0,
      requiredValidWindows: 0,
      validWindowsCount: 0,
      totalWindowsPlanned: 0,
      avgOosSharpeExact: NaN,
      holdoutState: evidence?.holdoutState ?? 'UNOPENED',
    };
  }

  // 2. Evidence Presence, Identity Binding & Dataset Provenance Checks
  if (!evidence) {
    reasons.push('Keine finale Holdout-Evidenz für genau diesen Kandidaten vorhanden (DEVELOPMENT_ONLY).');
    return {
      decision: 'WARNING_OVERRIDE_ALLOWED',
      canApplyNormal: false,
      canApplyWithResearchOverride: true,
      liveTradingAllowed: false,
      reasons,
      structuralBlockers: [],
      pctValidWindowsExact: 0,
      requiredValidWindows: 0,
      validWindowsCount: 0,
      totalWindowsPlanned: 0,
      avgOosSharpeExact: 0,
      holdoutState: 'UNOPENED',
    };
  }

  if (evidence.phase !== 'FINAL_HOLDOUT') {
    reasons.push('Evidenz stammt nicht aus dem finalen Holdout (Walk-Forward auf Entwicklungsdaten reicht nicht).');
  }
  if (evidence.evaluationKey.candidateId !== expectedEvaluationKey.candidateId) {
    reasons.push('Kandidaten-Hash weicht ab — fremde Evidenz kann nicht geerbt werden.');
  }
  if (evidence.evaluationKey.dataHash !== expectedEvaluationKey.dataHash) {
    reasons.push('Daten-Hash weicht ab — alte Evidenz ist für diesen Datensatz ungültig.');
  }
  if (evidence.evaluationKey.costHash !== expectedEvaluationKey.costHash) {
    reasons.push('Kosten-Hash weicht ab — neue Kosten erfordern eine neue Bewertung.');
  }
  if (evidence.evaluationKey.splitId !== expectedEvaluationKey.splitId) {
    reasons.push('Split-ID weicht ab — Evidenz gehört zu einem anderen Dev/Holdout-Split.');
  }
  if (evidence.evaluationKey.ruleVersion !== (expectedEvaluationKey.ruleVersion || OPTIMIZER_RULE_VERSION)) {
    reasons.push('Regelversion der Validierung weicht ab.');
  }
  if (datasetManifest.qualityStatus === 'PROXY_DATASET' || evidence.datasetQualityStatus === 'PROXY_DATASET') {
    reasons.push('PROXY_DATASET: Ersatzserie (z. B. Spot statt Perp/Kraken) darf keine instrumentidentische grüne Freigabe erhalten.');
  }
  if (evidence.holdoutState === 'RETIRED' || evidence.status === 'RETIRED') {
    reasons.push('Holdout-Status ist RETIRED: wiederholte Auswahl hat die Unabhängigkeit dieses Holdouts verbraucht.');
  }
  if (evidence.status === 'UNVERIFIABLE') {
    reasons.push(evidence.failureReason || 'Validierung ist UNVERIFIABLE (technischer oder numerischer Fehler).');
  }
  if (evidence.status === 'INSUFFICIENT_DATA') {
    reasons.push(evidence.failureReason || 'INSUFFICIENT_DATA: zu wenig Holdout-Bars für valide Fenster.');
  }

  const total = Math.max(0, Math.floor(evidence.totalWindowsPlanned));
  const required = total > 0 ? Math.ceil(0.7 * total) : 1;
  const validCount = Math.max(0, Math.floor(evidence.validWindowsCount));
  const exactPct = total > 0 ? (validCount / total) * 100 : 0;
  const avgSharpe = evidence.avgOosSharpeExact;

  if (total === 0) {
    reasons.push('0 geplante Holdout-Fenster — keine OOS-Freigabe möglich.');
  } else if (validCount < required) {
    reasons.push(
      `Nur ${validCount}/${total} (${exactPct.toFixed(2)}% ungerundet) valide OOS-Fenster — mindestens ${required}/${total} (≥ 70%) erforderlich.`
    );
  }

  if (!Number.isFinite(avgSharpe)) {
    reasons.push('Durchschnittlicher OOS-Sharpe ist nicht endlich (NaN/Infinity).');
  } else if (avgSharpe <= 0) {
    reasons.push(`Durchschnittlicher OOS-Sharpe ist nicht positiv (${avgSharpe.toFixed(4)} ≤ 0).`);
  }

  const hasNonFiniteWindow = evidence.windows.some(
    (w) => !Number.isFinite(w.oosDiagnosticSharpe) || !Number.isFinite(w.oosNetReturnPct)
  );
  if (hasNonFiniteWindow) {
    reasons.push('Mindestens ein Holdout-Fenster enthält nicht-endliche Metriken.');
  }

  if (reasons.length === 0) {
    return {
      decision: 'APPROVED',
      canApplyNormal: true,
      canApplyWithResearchOverride: false,
      liveTradingAllowed: false,
      reasons: [],
      structuralBlockers: [],
      pctValidWindowsExact: exactPct,
      requiredValidWindows: required,
      validWindowsCount: validCount,
      totalWindowsPlanned: total,
      avgOosSharpeExact: avgSharpe,
      holdoutState: evidence.holdoutState,
    };
  }

  return {
    decision: 'WARNING_OVERRIDE_ALLOWED',
    canApplyNormal: false,
    canApplyWithResearchOverride: true,
    liveTradingAllowed: false,
    reasons,
    structuralBlockers: [],
    pctValidWindowsExact: exactPct,
    requiredValidWindows: required,
    validWindowsCount: validCount,
    totalWindowsPlanned: total,
    avgOosSharpeExact: Number.isFinite(avgSharpe) ? avgSharpe : 0,
    holdoutState: evidence.holdoutState,
  };
}

export function createResearchOverrideAudit(params: {
  sourcePath: ResearchOverrideAuditEntry['sourcePath'];
  candidateId: string;
  evaluationKey: EvaluationKey;
  gateDecision: ApplyGateDecision;
  userAcknowledgedNote: string;
}): ResearchOverrideAuditEntry {
  if (!params.gateDecision.canApplyWithResearchOverride) {
    throw new Error('RESEARCH_OVERRIDE nicht zulässig: strukturelle oder Datenfehler blockieren jede Übernahme.');
  }
  const timestampUtc = new Date().toISOString();
  const overrideId = deterministicCanonicalHash(
    `${timestampUtc}|${params.candidateId}|${params.sourcePath}|${params.userAcknowledgedNote}`,
    'rov'
  );
  return {
    overrideId,
    timestampUtc,
    sourcePath: params.sourcePath,
    candidateId: params.candidateId,
    evaluationKey: params.evaluationKey,
    reasons: [...params.gateDecision.reasons],
    userAcknowledgedNote: params.userAcknowledgedNote.trim() || 'Bewusster lokaler Forschungsoverride (Paper-only)',
    scope: 'LOCAL_PAPER_ONLY',
    tag: 'RESEARCH_OVERRIDE',
  };
}
