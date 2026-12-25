export const CANDLE_TENSOR_STEPS = 3;
export const CANDLE_FEATURES_PER_BAR = 7;
export const CANDLE_TENSOR_FEATURE_COUNT = CANDLE_TENSOR_STEPS * CANDLE_FEATURES_PER_BAR; // 21

export const CANDLE_TENSOR_FEATURE_NAMES = [
  't2_body_norm',
  't2_upper_wick',
  't2_lower_wick',
  't2_range_atr',
  't2_close_pos',
  't2_gap_atr',
  't2_rvol',
  't1_body_norm',
  't1_upper_wick',
  't1_lower_wick',
  't1_range_atr',
  't1_close_pos',
  't1_gap_atr',
  't1_rvol',
  't0_body_norm',
  't0_upper_wick',
  't0_lower_wick',
  't0_range_atr',
  't0_close_pos',
  't0_gap_atr',
  't0_rvol',
] as const;

export type CandleTensorFeatureName = (typeof CANDLE_TENSOR_FEATURE_NAMES)[number];

export const CANDLE_TENSOR_FEATURE_LABELS: Record<CandleTensorFeatureName, string> = {
  t2_body_norm: 't-2 Körper (-1..+1)',
  t2_upper_wick: 't-2 Oberdocht',
  t2_lower_wick: 't-2 Unterdocht',
  t2_range_atr: 't-2 Spanne / ATR',
  t2_close_pos: 't-2 Close-Position',
  t2_gap_atr: 't-2 Gap / ATR',
  t2_rvol: 't-2 Rel. Volumen',
  t1_body_norm: 't-1 Körper (-1..+1)',
  t1_upper_wick: 't-1 Oberdocht',
  t1_lower_wick: 't-1 Unterdocht',
  t1_range_atr: 't-1 Spanne / ATR',
  t1_close_pos: 't-1 Close-Position',
  t1_gap_atr: 't-1 Gap / ATR',
  t1_rvol: 't-1 Rel. Volumen',
  t0_body_norm: 't0 Körper (-1..+1)',
  t0_upper_wick: 't0 Oberdocht',
  t0_lower_wick: 't0 Unterdocht',
  t0_range_atr: 't0 Spanne / ATR',
  t0_close_pos: 't0 Close-Position',
  t0_gap_atr: 't0 Gap / ATR',
  t0_rvol: 't0 Rel. Volumen',
};

export type CandlePatternDirection = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type CandlePatternOrigin = 'BUILTIN' | 'USER_TAUGHT' | 'DISCOVERED';
export type CandlePatternStatus =
  | 'KNOWN'
  | 'CANDIDATE'
  | 'SHADOW_TRIAL'
  | 'APPROVED'
  | 'REJECTED';

export interface CandlePatternOhlcInput {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface CandlePatternShadowStats {
  occurrences: number;
  labeledCount: number;
  winsCount: number;
  winRatePct: number;
  avgReturnPct: number;
  avgSignedReturnPct: number;
  cohesionScore: number; // 0..1 average cosine similarity within cluster
  avgModelScore: number; // 0..1 XGBoost p(Valid)
  distinctSymbols: string[];
  validationReady: boolean;
}

export interface CandlePatternDefinition {
  id: string;
  name: string;
  description: string;
  origin: CandlePatternOrigin;
  status: CandlePatternStatus;
  direction: CandlePatternDirection;
  barsSpan: 1 | 2 | 3;
  prototypeVector: number[]; // length 21
  similarityThreshold: number; // 0.65..0.98
  createdAt: number;
  updatedAt: number;
  approvedAt: number | null;
  shadowStartedAt: number | null;
  shadowStats: CandlePatternShadowStats;
  sourceSymbol?: string;
  sourceTimeframe?: string;
}

export interface CandlePatternObservation {
  id: string;
  patternId: string;
  patternName: string;
  patternStatus: CandlePatternStatus;
  direction: CandlePatternDirection;
  symbol: string;
  timeframe: string;
  candleTimeMs: number;
  closePrice: number;
  similarity: number;
  modelScore: number;
  modelVersion: number;
  vector: number[]; // 21D
  horizonBars: number;
  forwardReturnPct: number | null;
  label: 0 | 1 | null;
  recordedAt: number;
}

export interface CandleBoostTreeNode {
  isLeaf: boolean;
  leafValue?: number;
  featureIndex?: number;
  threshold?: number;
  left?: CandleBoostTreeNode;
  right?: CandleBoostTreeNode;
}

export interface CandleXgbMetrics {
  totalObservations: number;
  labeledObservations: number;
  pendingObservations: number;
  positiveRatePct: number;
  trainSamples: number;
  valSamples: number;
  valAccuracyPct: number;
  valBrierScore: number;
  valLogLoss: number;
  valAucProxy: number;
}

export interface CandleXgbModelSummary {
  version: number;
  trainedAt: number | null;
  numTrees: number;
  treeCount: number;
  maxDepth: number;
  learningRate: number;
  l2Lambda: number;
  baseLogit: number;
  featureImportance: number[]; // length 21, sums to 100
  metrics: CandleXgbMetrics;
  onnxReady: boolean;
  onnxOpset: string;
}

export interface CandlePatternTensorConfig {
  enabled: boolean;
  similarityThreshold: number;
  discoveryMinRepeats: number;
  discoveryClusterThreshold: number;
  shadowMinSamplesToApprove: number;
  shadowMinWinRatePct: number;
  forwardHorizonBars: number;
  autoRetrainEveryN: number;
}

export interface CandlePatternTensorStateResponse {
  config: CandlePatternTensorConfig;
  model: CandleXgbModelSummary;
  featureNames: readonly string[];
  featureLabels: Record<CandleTensorFeatureName, string>;
  patterns: CandlePatternDefinition[];
  observations: CandlePatternObservation[];
  counts: {
    known: number;
    userTaught: number;
    candidate: number;
    shadowTrial: number;
    approved: number;
    rejected: number;
    unmatchedVectors: number;
  };
  lastScanSummary: {
    scannedAt: number;
    symbol: string;
    timeframe: string;
    barsScanned: number;
    matchesFound: number;
    newCandidatesCreated: number;
    labeledCount: number;
  } | null;
}

export interface TeachPatternRequest {
  name: string;
  description?: string;
  direction: CandlePatternDirection;
  barsSpan?: 1 | 2 | 3;
  vector: number[];
  startInShadowTrial?: boolean;
  sourceSymbol?: string;
  sourceTimeframe?: string;
  similarityThreshold?: number;
}

export interface ScanCandlesRequest {
  symbol: string;
  timeframe: string;
  candles: CandlePatternOhlcInput[];
}

export interface SyntheticPreviewCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

export function sanitizeCandleFinite(val: unknown, fallback = 0, min = -10, max = 10): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeCandleTensor21(raw: unknown): number[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out = new Array<number>(CANDLE_TENSOR_FEATURE_COUNT).fill(0);
  for (let b = 0; b < CANDLE_TENSOR_STEPS; b++) {
    const o = b * CANDLE_FEATURES_PER_BAR;
    out[o + 0] = sanitizeCandleFinite(arr[o + 0], 0, -1, 1); // body_norm
    out[o + 1] = sanitizeCandleFinite(arr[o + 1], 0.15, 0, 1); // upper_wick
    out[o + 2] = sanitizeCandleFinite(arr[o + 2], 0.15, 0, 1); // lower_wick
    out[o + 3] = sanitizeCandleFinite(arr[o + 3], 1, 0, 5); // range_atr
    out[o + 4] = sanitizeCandleFinite(arr[o + 4], 0.5, 0, 1); // close_pos
    out[o + 5] = sanitizeCandleFinite(arr[o + 5], 0, -3, 3); // gap_atr
    out[o + 6] = sanitizeCandleFinite(arr[o + 6], 1, 0, 5); // rvol
  }
  return out;
}

export function computeSimpleAtrSeries(candles: CandlePatternOhlcInput[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(0);
  if (!candles.length) return out;
  let prevAtr = Math.max(1e-8, candles[0].high - candles[0].low);
  out[0] = prevAtr;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    prevAtr = i < period ? (prevAtr * i + tr) / (i + 1) : (prevAtr * (period - 1) + tr) / period;
    out[i] = Math.max(1e-8, prevAtr);
  }
  return out;
}

/**
 * Extracts a scale- and symbol-invariant 21D 1D-tensor for the 3-candle window
 * ending at `endIndex` (`endIndex - 2`, `endIndex - 1`, `endIndex`).
 */
export function buildCandleTensor21At(
  candles: CandlePatternOhlcInput[],
  endIndex: number,
  atrSeries?: number[]
): number[] | null {
  if (endIndex < 2 || endIndex >= candles.length) return null;
  const atrArr = atrSeries ?? computeSimpleAtrSeries(candles, 14);

  const volStart = Math.max(0, endIndex - 20);
  let volSum = 0;
  let volCnt = 0;
  for (let i = volStart; i <= endIndex; i++) {
    const v = Number(candles[i].volume ?? 0);
    if (Number.isFinite(v) && v > 0) {
      volSum += v;
      volCnt += 1;
    }
  }
  const avgVol = volCnt > 0 ? volSum / volCnt : 1;

  const vec: number[] = [];
  for (let idx = endIndex - 2; idx <= endIndex; idx++) {
    const bar = candles[idx];
    const prevClose = idx > 0 ? candles[idx - 1].close : bar.open;
    const atr = Math.max(1e-8, atrArr[idx] || Math.abs(bar.close) * 0.005 || 1e-8);
    const range = Math.max(1e-8, bar.high - bar.low);
    const bodyNorm = (bar.close - bar.open) / range;
    const upperWick = (bar.high - Math.max(bar.open, bar.close)) / range;
    const lowerWick = (Math.min(bar.open, bar.close) - bar.low) / range;
    const rangeAtr = Math.min(5, range / atr);
    const closePos = (bar.close - bar.low) / range;
    const gapAtr = Math.max(-3, Math.min(3, (bar.open - prevClose) / atr));
    const vol = Number(bar.volume ?? 0);
    const rvol = volCnt > 0 && vol > 0 ? Math.min(5, vol / avgVol) : 1;

    vec.push(
      Number(Math.max(-1, Math.min(1, bodyNorm)).toFixed(4)),
      Number(Math.max(0, Math.min(1, upperWick)).toFixed(4)),
      Number(Math.max(0, Math.min(1, lowerWick)).toFixed(4)),
      Number(rangeAtr.toFixed(4)),
      Number(Math.max(0, Math.min(1, closePos)).toFixed(4)),
      Number(gapAtr.toFixed(4)),
      Number(rvol.toFixed(4))
    );
  }
  return sanitizeCandleTensor21(vec);
}

/**
 * Pure shape-weighted cosine similarity between two 21D candle tensors.
 * Emphasizes candle geometry (body, wicks, close position) over pure volume noise.
 */
export function computeCandleTensorSimilarity(
  a: number[],
  b: number[],
  barsSpan: 1 | 2 | 3 = 3
): number {
  const startBar = CANDLE_TENSOR_STEPS - barsSpan;
  let dot = 0;
  let normA = 0;
  let normB = 0;

  // Weight geometry strongly, range/gap moderately, volume lightly
  const featWeights = [1.8, 1.4, 1.4, 0.8, 1.2, 0.6, 0.35];

  for (let bar = startBar; bar < CANDLE_TENSOR_STEPS; bar++) {
    const barWeight = bar === 2 ? 1.35 : bar === 1 ? 1.0 : 0.75;
    for (let f = 0; f < CANDLE_FEATURES_PER_BAR; f++) {
      const idx = bar * CANDLE_FEATURES_PER_BAR + f;
      const w = featWeights[f] * barWeight;
      const av = (a[idx] ?? 0) * w;
      const bv = (b[idx] ?? 0) * w;
      dot += av * bv;
      normA += av * av;
      normB += bv * bv;
    }
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-8) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

export function averageCandleVectors(vectors: number[][]): number[] {
  if (!vectors.length) return sanitizeCandleTensor21([]);
  const sum = new Array<number>(CANDLE_TENSOR_FEATURE_COUNT).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < CANDLE_TENSOR_FEATURE_COUNT; i++) {
      sum[i] += Number(v[i] ?? 0);
    }
  }
  return sanitizeCandleTensor21(sum.map((x) => Number((x / vectors.length).toFixed(4))));
}

/**
 * Reconstructs a clean 3-bar visual OHLC preview directly from any 21D tensor
 * vector so every known, taught, discovered, and shadow-trial pattern renders
 * accurately in SVG.
 */
export function vectorToPreviewCandles(vector: number[]): SyntheticPreviewCandle[] {
  const v = sanitizeCandleTensor21(vector);
  const candles: SyntheticPreviewCandle[] = [];
  let prevClose = 100;

  for (let b = 0; b < CANDLE_TENSOR_STEPS; b++) {
    const o = b * CANDLE_FEATURES_PER_BAR;
    const bodyNorm = v[o + 0];
    const upperWick = v[o + 1];
    const lowerWick = v[o + 2];
    const rangeAtr = Math.max(0.35, Math.min(2.6, v[o + 3] || 1));
    const gapAtr = Math.max(-0.8, Math.min(0.8, v[o + 5] || 0));

    const range = rangeAtr * 10;
    const open = prevClose + gapAtr * 3.5;
    const bodySize = Math.abs(bodyNorm) * range;
    const close = bodyNorm >= 0 ? open + bodySize : open - bodySize;
    const bodyTop = Math.max(open, close);
    const bodyBot = Math.min(open, close);
    const high = bodyTop + upperWick * range;
    const low = bodyBot - lowerWick * range;

    candles.push({ open, high, low, close });
    prevClose = close;
  }
  return candles;
}

export function createEmptyShadowStats(): CandlePatternShadowStats {
  return {
    occurrences: 0,
    labeledCount: 0,
    winsCount: 0,
    winRatePct: 0,
    avgReturnPct: 0,
    avgSignedReturnPct: 0,
    cohesionScore: 1,
    avgModelScore: 0.5,
    distinctSymbols: [],
    validationReady: false,
  };
}

export function buildBuiltinCandlePatterns(now = Date.now()): CandlePatternDefinition[] {
  const make = (
    id: string,
    name: string,
    description: string,
    direction: CandlePatternDirection,
    barsSpan: 1 | 2 | 3,
    vector: number[],
    similarityThreshold = 0.84
  ): CandlePatternDefinition => ({
    id,
    name,
    description,
    origin: 'BUILTIN',
    status: 'KNOWN',
    direction,
    barsSpan,
    prototypeVector: sanitizeCandleTensor21(vector),
    similarityThreshold,
    createdAt: now,
    updatedAt: now,
    approvedAt: now,
    shadowStartedAt: null,
    shadowStats: createEmptyShadowStats(),
  });

  return [
    make(
      'builtin_hammer',
      'Bullish Hammer',
      'Langer unterer Docht mit kleinem Körper am oberen Ende nach Rücklauf.',
      'BULLISH',
      1,
      [
        -0.55, 0.12, 0.25, 1.0, 0.28, 0.0, 1.0,
        -0.45, 0.15, 0.25, 1.1, 0.3, -0.05, 1.05,
        0.22, 0.06, 0.72, 1.25, 0.94, -0.05, 1.35,
      ],
      0.86
    ),
    make(
      'builtin_shooting_star',
      'Shooting Star',
      'Langer oberer Docht mit kleinem Körper unten — mögliche Top-Ablehnung.',
      'BEARISH',
      1,
      [
        0.55, 0.22, 0.12, 1.0, 0.75, 0.0, 1.0,
        0.48, 0.2, 0.12, 1.1, 0.72, 0.05, 1.1,
        -0.24, 0.7, 0.06, 1.3, 0.08, 0.08, 1.4,
      ],
      0.86
    ),
    make(
      'builtin_doji',
      'Doji (Unentschlossenheit)',
      'Minimaler Kerzenkörper bei ausgeglichenen Dochten — Wendepunkt-Warnung.',
      'NEUTRAL',
      1,
      [
        0.15, 0.35, 0.35, 0.9, 0.5, 0.0, 1.0,
        -0.1, 0.35, 0.35, 0.9, 0.5, 0.0, 1.0,
        0.02, 0.49, 0.49, 0.85, 0.5, 0.0, 1.0,
      ],
      0.87
    ),
    make(
      'builtin_bull_engulfing',
      'Bullish Engulfing',
      'Starke grüne Kerze umschließt den vorherigen roten Kerzenkörper vollständig.',
      'BULLISH',
      2,
      [
        -0.4, 0.2, 0.2, 0.95, 0.3, 0.0, 1.0,
        -0.68, 0.14, 0.16, 0.9, 0.18, -0.05, 1.0,
        0.84, 0.08, 0.08, 1.55, 0.92, -0.15, 1.65,
      ],
      0.84
    ),
    make(
      'builtin_bear_engulfing',
      'Bearish Engulfing',
      'Starke rote Kerze umschließt den vorherigen grünen Kerzenkörper vollständig.',
      'BEARISH',
      2,
      [
        0.4, 0.2, 0.2, 0.95, 0.7, 0.0, 1.0,
        0.68, 0.16, 0.14, 0.9, 0.82, 0.05, 1.0,
        -0.84, 0.08, 0.08, 1.55, 0.08, 0.15, 1.65,
      ],
      0.84
    ),
    make(
      'builtin_morning_star',
      'Morning Star (3-Bar)',
      'Abwärtsimpuls, kleiner Stern-Körper in der Mitte, kräftige grüne Bestätigung.',
      'BULLISH',
      3,
      [
        -0.78, 0.1, 0.12, 1.35, 0.14, 0.0, 1.2,
        0.05, 0.42, 0.42, 0.55, 0.5, -0.25, 0.85,
        0.78, 0.1, 0.1, 1.4, 0.9, 0.18, 1.55,
      ],
      0.83
    ),
    make(
      'builtin_evening_star',
      'Evening Star (3-Bar)',
      'Aufwärtsimpuls, kleiner Stern-Körper oben, kräftiger roter Abverkauf.',
      'BEARISH',
      3,
      [
        0.78, 0.12, 0.1, 1.35, 0.86, 0.0, 1.2,
        -0.05, 0.42, 0.42, 0.55, 0.5, 0.25, 0.85,
        -0.78, 0.1, 0.1, 1.4, 0.1, -0.18, 1.55,
      ],
      0.83
    ),
    make(
      'builtin_three_white_soldiers',
      'Three White Soldiers',
      'Drei starke aufeinanderfolgende grüne Trendkerzen mit kleinen Dochten.',
      'BULLISH',
      3,
      [
        0.76, 0.12, 0.1, 1.15, 0.88, 0.0, 1.1,
        0.8, 0.1, 0.08, 1.25, 0.9, 0.04, 1.3,
        0.82, 0.09, 0.08, 1.35, 0.91, 0.05, 1.5,
      ],
      0.85
    ),
  ];
}
