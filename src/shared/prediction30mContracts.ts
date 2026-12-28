export type TensorFactorId =
  | 'mtf_1m_momentum'
  | 'mtf_5m_structure'
  | 'mtf_15m_regime'
  | 'quantum_mean_reversion'
  | 'smc_inducement'
  | 'orderflow_microstructure'
  | 'ccxt_lead_lag'
  | 'ai_debate_judge'
  | 'xgb_30m'
  | 'candle_seq_net';

export type Prediction30mBias = 'BULLISH' | 'NEUTRAL' | 'BEARISH';
export type QuantumBandState = 'INNER' | 'STRETCH' | 'OUTLIER';
export type ConfidenceCalibrationState = 'HEURISTISCH' | 'KALIBRIERT';
export type ForecastHorizonMin = 5 | 15 | 30;

export const MIN_TENSOR_WEIGHT = 0.04;
export const MAX_TENSOR_WEIGHT = 0.35;
export const MWU_LEARNING_RATE = 0.08;
export const CALIBRATION_MIN_SAMPLES = 20;

export const TENSOR_FACTOR_LABELS: Record<TensorFactorId, string> = {
  mtf_1m_momentum: '1m Momentum',
  mtf_5m_structure: '5m Struktur',
  mtf_15m_regime: '15m Regime',
  quantum_mean_reversion: 'Quanten-MR',
  smc_inducement: 'SMC / IDM',
  orderflow_microstructure: 'Orderflow',
  ccxt_lead_lag: 'CCXT Lead-Lag',
  ai_debate_judge: 'Bull/Bear/Judge',
  xgb_30m: 'XGBoost 30m',
  candle_seq_net: 'Kerzennetz 30m',
};

export const DEFAULT_TENSOR_WEIGHTS: Record<TensorFactorId, number> = {
  mtf_1m_momentum: 0.11,
  mtf_5m_structure: 0.13,
  mtf_15m_regime: 0.12,
  quantum_mean_reversion: 0.10,
  smc_inducement: 0.11,
  orderflow_microstructure: 0.08,
  ccxt_lead_lag: 0.07,
  ai_debate_judge: 0.08,
  xgb_30m: 0.12,
  candle_seq_net: 0.08,
};

export interface TensorFactorReading {
  id: TensorFactorId;
  label: string;
  value: number; // clipped [-1, +1]
  weight: number; // normalized sum = 1
  contribution: number; // value * weight
  available: boolean;
  summary: string;
}

export interface MtfConfluenceItem {
  timeframe: '1m' | '5m' | '15m';
  bias: Prediction30mBias;
  score: number;
  rsi14: number | null;
  emaSlopePct: number | null;
  vwapDistPct: number | null;
  atrPct: number | null;
  barsCount: number;
}

export interface QuantumBandsReadout {
  equilibrium: number;
  sigma: number;
  zScore: number;
  halfLifeBars: number | null;
  reversionPressure: number; // [-1, +1] positive = pullback UP expected
  upper1s: number;
  lower1s: number;
  upper2s: number;
  lower2s: number;
  upper25s: number;
  lower25s: number;
  state: QuantumBandState;
  btcRefZScore: number | null;
  btcRefSymbol: string;
}

export interface Prediction30mPathPoint {
  minuteOffset: 0 | 1 | 5 | 10 | 15 | 30;
  timestamp: number;
  mid: number;
  upper1s: number;
  lower1s: number;
  upper2s: number;
  lower2s: number;
}

export interface DebateVerdictDigest {
  timestamp: number;
  symbol: string;
  bias: Prediction30mBias;
  action: string;
  confidence: number;
  bullSummary: string;
  bearSummary: string;
  judgeReasoning: string;
  source: 'LIVE_AUTO' | 'CACHED' | 'PAUSED';
}

export interface DeepTensorAnalysisResult {
  generatedAt: number;
  symbol: string;
  model: string;
  mode: 'GEMINI' | 'FALLBACK';
  headline: string;
  bias: Prediction30mBias;
  entryWindow1to15m: string;
  targetZone15m: string;
  targetZone30m: string;
  invalidationNote: string;
  meanReversionTakeaway: string;
  conflictWarning: string | null;
  confidenceLabel: string;
  errorNote: string | null;
}

export interface HorizonAccuracyBucket {
  horizonMin: ForecastHorizonMin;
  totalSettled: number;
  directionHits: number;
  bandHits: number;
  directionHitRatePct: number;
  bandHitRatePct: number;
  avgAbsErrorPct: number;
}

export interface WeightAdjustmentEvent {
  timestamp: number;
  symbol: string;
  horizonMin: ForecastHorizonMin;
  directionHit: boolean;
  deltaSummary: string;
}

export interface Prediction30mAccuracyStats {
  totalTracked: number;
  pendingCount: number;
  calibrationState: ConfidenceCalibrationState;
  byHorizon: Record<ForecastHorizonMin, HorizonAccuracyBucket>;
  symbolStats: Array<{
    symbol: string;
    totalSettled: number;
    hitRate15mPct: number | null;
    hitRate30mPct: number | null;
  }>;
  recentAdjustments: WeightAdjustmentEvent[];
}

export interface Prediction30mAutoConfig {
  autoDebateEnabled: boolean;
  debateCooldownSec: number;
  outlierZTrigger: number;
  autoTrackEnabled: boolean;
  autoTuneWeights: boolean;
}

export interface Prediction30mSnapshot {
  id: string;
  symbol: string;
  createdAt: number;
  anchorPrice: number;
  dataOrigin: 'OBSERVED' | 'SYNTHETIC';
  bias: Prediction30mBias;
  score: number; // [-1, +1]
  confidencePct: number;
  calibrationState: ConfidenceCalibrationState;
  mtf: MtfConfluenceItem[];
  quantumBands: QuantumBandsReadout;
  pathPoints: Prediction30mPathPoint[];
  target15m: number;
  target30m: number;
  invalidationPrice: number;
  factors: TensorFactorReading[];
  weights: Record<TensorFactorId, number>;
  debate: DebateVerdictDigest | null;
  deepAnalysis: DeepTensorAnalysisResult | null;
  accuracy: Prediction30mAccuracyStats;
  autoConfig: Prediction30mAutoConfig;
  aiQuotaBlockedMinutes: number;
  activeInducementSummary: string | null;
}

export interface Prediction30mPrefs {
  enabled: boolean;
  sizeMode: 'full' | 'mini';
  showChartShadow: boolean;
  showQuantumBands: boolean;
}
