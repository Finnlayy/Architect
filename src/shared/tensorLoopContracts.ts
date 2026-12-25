export const TENSOR_FEATURE_COUNT = 14;

export const TENSOR_FEATURE_NAMES = [
  'dir_sign',
  'move_bar3_pct',
  'move_bar2_pct',
  'step_bar3_pct',
  'max_favorable_pct',
  'max_adverse_pct',
  'pullback_ratio',
  'rvol_norm',
  'change_5m_pct',
  'change_24h_aligned_pct',
  'elapsed_confirm_sec',
  'is_closed_candle',
  'source_tier',
  'hour_sin_cos_phase',
] as const;

export type TensorFeatureName = (typeof TENSOR_FEATURE_NAMES)[number];

export const TENSOR_FEATURE_LABELS: Record<TensorFeatureName, string> = {
  dir_sign: 'Ausbruchsrichtung (+1/-1)',
  move_bar3_pct: 'Anker-Abstand Bar 3 (%)',
  move_bar2_pct: 'Anker-Abstand Bar 2 (%)',
  step_bar3_pct: 'Impuls Bar 2 → Bar 3 (%)',
  max_favorable_pct: 'Bester Zwischenstand (%)',
  max_adverse_pct: 'Stärkster Rücksetzer (%)',
  pullback_ratio: 'Rücksetzer-/Gewinn-Verhältnis',
  rvol_norm: 'Relatives Volumen (RVOL)',
  change_5m_pct: '5-Min-Impuls gerichtet (%)',
  change_24h_aligned_pct: '24h-Trend gerichtet (%)',
  elapsed_confirm_sec: 'Bestätigungsdauer (s)',
  is_closed_candle: 'Geschlossene Chart-Kerze',
  source_tier: 'Quellen-Qualität (Tier)',
  hour_sin_cos_phase: 'Tageszeit-Liquiditätsphase',
};

export type TensorBar3Outcome = 'VALID' | 'INVALIDATED';

export type TensorDecision =
  | 'RELEASED'
  | 'BLOCKED_BAR3'
  | 'BLOCKED_MODEL'
  | 'SHADOW_PASSED';

export interface TensorSampleRecord {
  id: string;
  symbol: string;
  direction: 'UP' | 'DOWN';
  createdAt: number;
  sourceLabel: string;
  headline: string;
  anchorPrice: number;
  bar3Price: number;
  features: number[];
  bar3Outcome: TensorBar3Outcome;
  bar3MovePct: number;
  outcome15mPct: number | null;
  outcome15mPrice: number | null;
  outcomeRecordedAt: number | null;
  finalLabel: 0 | 1 | null;
  modelScoreAtDecision: number;
  modelVersionAtDecision: number;
  decision: TensorDecision;
  reason: string;
}

export interface BoostTreeNode {
  isLeaf: boolean;
  leafValue?: number;
  featureIndex?: number;
  threshold?: number;
  left?: BoostTreeNode;
  right?: BoostTreeNode;
}

export interface GradientBoostMetrics {
  totalSamples: number;
  labeledSamples: number;
  pendingOutcomeSamples: number;
  positiveRatePct: number;
  trainSamples: number;
  valSamples: number;
  valAccuracyPct: number;
  valBrierScore: number;
  valLogLoss: number;
  valAucProxy: number;
  fakeoutsBlockedCount: number;
  modelBlocksCount: number;
  bar3BlocksCount: number;
  releasedCount: number;
  shadowPassedCount: number;
}

export interface GradientBoostModelArtifact {
  version: number;
  trainedAt: number | null;
  numTrees: number;
  maxDepth: number;
  learningRate: number;
  l2Lambda: number;
  baseLogit: number;
  trees: BoostTreeNode[];
  featureImportance: number[];
  metrics: GradientBoostMetrics;
}

export interface TensorLoopConfig {
  enabled: boolean;
  minProbabilityThreshold: number;
  autoRetrainEveryNSamples: number;
  minSamplesToEnforce: number;
  maxDepth: number;
  numTrees: number;
  learningRate: number;
}

export interface TensorLoopStateResponse {
  config: TensorLoopConfig;
  model: Omit<GradientBoostModelArtifact, 'trees'> & { treeCount: number };
  isEnforcing: boolean;
  shadowRemainingSamples: number;
  featureNames: readonly string[];
  featureLabels: Record<TensorFeatureName, string>;
  samples: TensorSampleRecord[];
  lastRetrainDeltaCount: number;
}

export interface TensorScoreRequest {
  id: string;
  symbol: string;
  direction: 'UP' | 'DOWN';
  sourceLabel: string;
  headline: string;
  anchorPrice: number;
  bar3Price: number;
  bar3Outcome: TensorBar3Outcome;
  bar3MovePct: number;
  features: number[];
  reason?: string;
}

export interface TensorScoreResponse {
  sampleId: string;
  probability: number;
  threshold: number;
  decision: TensorDecision;
  isEnforcing: boolean;
  modelVersion: number;
  labeledSamples: number;
  minSamplesToEnforce: number;
  reason: string;
}

export interface TensorOutcomeRequest {
  sampleId: string;
  outcome15mPct: number;
  outcome15mPrice: number;
}

export function sanitizeFiniteNumber(value: unknown, fallback = 0, min = -100, max = 100): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeTensorVector(raw: unknown): number[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out: number[] = new Array(TENSOR_FEATURE_COUNT).fill(0);
  for (let i = 0; i < TENSOR_FEATURE_COUNT; i++) {
    const val = arr[i];
    switch (i) {
      case 0: // dir_sign
        out[i] = sanitizeFiniteNumber(val, 1, -1, 1);
        break;
      case 6: // pullback_ratio
        out[i] = sanitizeFiniteNumber(val, 0, 0, 5);
        break;
      case 7: // rvol_norm
        out[i] = sanitizeFiniteNumber(val, 1, 0, 10);
        break;
      case 10: // elapsed_confirm_sec
        out[i] = sanitizeFiniteNumber(val, 90, 0, 600);
        break;
      case 11: // is_closed_candle
      case 12: // source_tier
      case 13: // hour_sin_cos_phase
        out[i] = sanitizeFiniteNumber(val, 0.5, 0, 1);
        break;
      default:
        out[i] = sanitizeFiniteNumber(val, 0, -50, 50);
    }
  }
  return out;
}

export function buildTensorVectorFromSignal(input: {
  direction: 'UP' | 'DOWN';
  moveBar3Pct: number;
  moveBar2Pct: number;
  stepBar3Pct: number;
  maxFavorablePct: number;
  maxAdversePct: number;
  rvol?: number;
  change5mAlignedPct?: number;
  change24hAlignedPct?: number;
  elapsedConfirmSec: number;
  isClosedCandle: boolean;
  sourceLabel: string;
  timestampMs?: number;
}): number[] {
  const dirSign = input.direction === 'UP' ? 1 : -1;
  const maxFav = Math.max(0, input.maxFavorablePct);
  const maxAdvAbs = Math.max(0, Math.abs(Math.min(0, input.maxAdversePct)));
  const pullbackRatio = maxFav > 0.01 ? maxAdvAbs / maxFav : maxAdvAbs > 0 ? 1 : 0;

  const srcUpper = (input.sourceLabel || '').toUpperCase();
  const sourceTier =
    input.isClosedCandle || srcUpper.includes('PIONEX')
      ? 1.0
      : srcUpper.includes('KRAKEN') ||
        srcUpper.includes('BINANCE') ||
        srcUpper.includes('ALPACA') ||
        srcUpper.includes('SCREENER')
      ? 0.7
      : 0.4;

  const dt = new Date(input.timestampMs ?? Date.now());
  const utcHours = dt.getUTCHours() + dt.getUTCMinutes() / 60;
  // Smooth liquidity phase 0..1 (peaks around London/NY overlap 13-17 UTC)
  const hourPhase = (Math.sin(((utcHours - 8) / 24) * Math.PI * 2) + 1) / 2;

  return sanitizeTensorVector([
    dirSign,
    Number(input.moveBar3Pct.toFixed(4)),
    Number(input.moveBar2Pct.toFixed(4)),
    Number(input.stepBar3Pct.toFixed(4)),
    Number(maxFav.toFixed(4)),
    Number(input.maxAdversePct.toFixed(4)),
    Number(pullbackRatio.toFixed(4)),
    Number((input.rvol ?? 1).toFixed(4)),
    Number((input.change5mAlignedPct ?? input.moveBar3Pct).toFixed(4)),
    Number((input.change24hAlignedPct ?? 0).toFixed(4)),
    Number(Math.max(0, input.elapsedConfirmSec).toFixed(2)),
    input.isClosedCandle ? 1 : 0,
    sourceTier,
    Number(hourPhase.toFixed(4)),
  ]);
}
