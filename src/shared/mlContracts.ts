/**
 * Locked contracts shared by the TypeScript feature builders, the Node inference
 * bridge and the Python training/scoring scripts.
 *
 * Nothing in this file may depend on Node or browser APIs: it is imported by
 * `scripts/ml/*` (tsx), `server.ts` and the chart feature code.
 */

export const ML_MODEL_IDS = ['xgb_30m', 'candle_seq_net', 'xgb_bar3'] as const;
export type MlModelId = (typeof ML_MODEL_IDS)[number];

export const ML_MODEL_LABELS: Record<MlModelId, string> = {
  xgb_30m: 'XGBoost 30m',
  candle_seq_net: 'Kerzennetz 30m',
  xgb_bar3: 'XGBoost 3-Bar',
};

/** Symbols with a stable `symbol_id`. Any other symbol is never scored. */
export const ML_SYMBOL_IDS: Record<string, number> = {
  'BTC/USD': 1,
  'ETH/USD': 2,
  'SOL/USD': 3,
  'HYPE/USD': 4,
};

export const ML_SCORED_SYMBOLS = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD'] as const;

export function mlSymbolIdOf(rawSymbol: string): number | null {
  const symbol = String(rawSymbol || '')
    .trim()
    .toUpperCase();
  const id = ML_SYMBOL_IDS[symbol];
  return typeof id === 'number' ? id : null;
}

/** `BTC/USD` -> `BTCUSD` used inside artifact / lake file names. */
export function mlSymbolFileKey(rawSymbol: string): string {
  return String(rawSymbol || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** 24-value feature vector for the 30m XGBoost classifier, in fixed order. */
export const XGB_30M_FEATURE_NAMES = [
  'mtf_1m_score',
  'mtf_5m_score',
  'mtf_15m_score',
  'mtf_1m_rsi14',
  'mtf_5m_rsi14',
  'mtf_15m_rsi14',
  'mtf_1m_ema_slope_pct',
  'mtf_5m_ema_slope_pct',
  'mtf_15m_ema_slope_pct',
  'mtf_5m_atr_pct',
  'quantum_z',
  'quantum_reversion_pressure',
  'quantum_half_life',
  'smc_score',
  'orderflow_score',
  'ret_1m_pct',
  'ret_5m_pct',
  'ret_15m_pct',
  'rvol_1m',
  'candle21_body_t0',
  'candle21_range_atr_t0',
  'candle21_rvol_t0',
  'hour_phase',
  'symbol_id',
] as const;

export type Xgb30mFeatureName = (typeof XGB_30M_FEATURE_NAMES)[number];
export const XGB_30M_FEATURE_COUNT = XGB_30M_FEATURE_NAMES.length; // 24

/** Candle sequence net input: 32 closed 5m bars x 8 features. */
export const CANDLE_SEQ_STEPS = 32;
export const CANDLE_SEQ_BAR_FEATURES = 8;

export const CANDLE_SEQ_FEATURE_NAMES = [
  'body_norm',
  'upper_wick',
  'lower_wick',
  'range_atr',
  'close_pos',
  'gap_atr',
  'rvol',
  'ret_pct',
] as const;

export type CandleSeqFeatureName = (typeof CANDLE_SEQ_FEATURE_NAMES)[number];

/** Label + gate constants (locked). */
export const ML_LABEL_MIN_ABS_FWD_RET = 0.0004;
export const ML_WALK_FORWARD_TRAIN_FRACTION = 0.7;
export const ML_GATE_MIN_EDGE_OVER_BASELINE = 0.01;
export const ML_GATE_MAX_BRIER = 0.25;
export const ML_GATE_MIN_VAL_ROWS_30M = 80;
export const ML_GATE_MIN_VAL_ROWS_BAR3 = 24;
export const ML_GATE_MIN_ACCURACY_BAR3 = 0.52;
export const ML_BAR3_LIVE_MIN_LABELED_ROWS = 80;

export interface MlArtifactMetrics {
  model: MlModelId;
  accepted: boolean;
  keptPrevious: boolean;
  trainedAt: string | null;
  trainRows: number;
  valRows: number;
  valAccuracy: number | null;
  baselineAccuracy: number | null;
  valBrier: number | null;
  numTrees: number | null;
  version: number;
  featureNames: string[];
  symbols: string[];
  gate: string;
  notes: string[];
}

export interface MlScoreRequest {
  model: MlModelId;
  /** 24 values for `xgb_30m`, 14 values for `xgb_bar3`. */
  features?: number[] | null;
  /** `CANDLE_SEQ_STEPS` x `CANDLE_SEQ_BAR_FEATURES` values for `candle_seq_net`. */
  seq?: number[][] | null;
}

export interface MlScoreResponse {
  ok: boolean;
  model: MlModelId;
  pUp: number | null;
  value: number | null;
  accepted: boolean;
  modelVersion: string | null;
  reason: string;
}

export function emptyMlScoreResponse(model: MlModelId, reason: string): MlScoreResponse {
  return {
    ok: false,
    model,
    pUp: null,
    value: null,
    accepted: false,
    modelVersion: null,
    reason,
  };
}

/** `clamp(2 * pUp - 1, -1, 1)` — the live factor value of a probability. */
export function mlProbabilityToFactorValue(pUp: number): number {
  if (!Number.isFinite(pUp)) return 0;
  return Math.max(-1, Math.min(1, 2 * pUp - 1));
}

export function isMlModelId(value: unknown): value is MlModelId {
  const list: readonly string[] = ML_MODEL_IDS;
  return typeof value === 'string' && list.includes(value);
}

export function isFiniteNumberArray(value: unknown, expectedLength?: number): value is number[] {
  if (!Array.isArray(value)) return false;
  if (typeof expectedLength === 'number' && value.length !== expectedLength) return false;
  return value.every((v) => typeof v === 'number' && Number.isFinite(v));
}

export function isFiniteMatrix(value: unknown, rows: number, cols: number): value is number[][] {
  if (!Array.isArray(value) || value.length !== rows) return false;
  return value.every((row) => isFiniteNumberArray(row, cols));
}

/**
 * Validates an inference response coming from the Python bridge. A response is
 * only usable when ok, accepted and a finite probability are all present.
 */
export function parseMlScoreResponse(model: MlModelId, raw: unknown): MlScoreResponse {
  if (!raw || typeof raw !== 'object') {
    return emptyMlScoreResponse(model, 'Antwort des ML-Bridges war kein JSON-Objekt');
  }
  const obj = raw as Record<string, unknown>;
  const pRaw = obj.pUp;
  const pUp = typeof pRaw === 'number' && Number.isFinite(pRaw) && pRaw >= 0 && pRaw <= 1 ? pRaw : null;
  const ok = obj.ok === true;
  const accepted = obj.accepted === true;
  if (!ok) {
    return {
      ok: false,
      model,
      pUp: null,
      value: null,
      accepted,
      modelVersion: typeof obj.modelVersion === 'string' ? obj.modelVersion : null,
      reason: typeof obj.reason === 'string' && obj.reason ? obj.reason : 'Modell nicht verfügbar',
    };
  }
  if (!accepted || pUp === null) {
    return {
      ok: false,
      model,
      pUp: null,
      value: null,
      accepted,
      modelVersion: typeof obj.modelVersion === 'string' ? obj.modelVersion : null,
      reason:
        typeof obj.reason === 'string' && obj.reason
          ? obj.reason
          : 'Modell wurde im Walk-Forward-Gate nicht akzeptiert',
    };
  }
  const valueRaw = obj.value;
  const value =
    typeof valueRaw === 'number' && Number.isFinite(valueRaw)
      ? Math.max(-1, Math.min(1, valueRaw))
      : mlProbabilityToFactorValue(pUp);
  return {
    ok: true,
    model,
    pUp,
    value,
    accepted: true,
    modelVersion: typeof obj.modelVersion === 'string' ? obj.modelVersion : null,
    reason: typeof obj.reason === 'string' ? obj.reason : 'ok',
  };
}

export type ModelFactorId = Extract<MlModelId, 'xgb_30m' | 'candle_seq_net'>;

export interface ModelFactorReading {
  id: ModelFactorId;
  value: number;
  available: boolean;
  summary: string;
}

/**
 * Locked availability rule for a trained-model factor:
 * observed candles, accepted artifact, finite pUp, matching vector length and a
 * scored symbol. Anything else stays `available: false` with `value: 0`.
 */
export function buildModelFactorReading(input: {
  id: ModelFactorId;
  label: string;
  score: MlScoreResponse | null;
  blockedReason: string | null;
}): ModelFactorReading {
  const { id, label, score, blockedReason } = input;
  if (blockedReason) {
    return { id, value: 0, available: false, summary: `${label} nicht verfügbar: ${blockedReason}` };
  }
  if (!score || !score.ok || score.pUp === null || !score.accepted) {
    return {
      id,
      value: 0,
      available: false,
      summary: `${label} nicht verfügbar: ${score?.reason || 'keine Modellantwort'}`,
    };
  }
  return {
    id,
    value: Number(mlProbabilityToFactorValue(score.pUp).toFixed(3)),
    available: true,
    summary: `${label} pUp=${score.pUp.toFixed(2)} · ${score.modelVersion || 'v?'}`,
  };
}
