export type DataProviderId =
  | 'KRAKEN'
  | 'CCXT'
  | 'MEXC'
  | 'CMC'
  | 'PIONEX'
  | 'GAINIUM'
  | 'BINANCE'
  | 'ALPACA'
  | 'ALPHAVANTAGE'
  | 'YAHOO_FINANCE'
  | 'MSN_FINANCE';

export type TimeframeId = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export type ExitModeId = 'TP_LADDER' | 'AUTO_TP_MFE' | 'FRACTAL_TP' | 'TRAILING_STOP';

export type TradeDirectionMode = 'BOTH' | 'LONG' | 'SHORT';

export interface OHLCVCandle {
  time: number; // Unix timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap?: number;
  emaFast?: number;
  emaSlow?: number;
  atr?: number;
  zScore?: number;
  cosPhi?: number;
}

export type DataSourceQuality = 'LIVE' | 'FALLBACK' | 'SYNTHETIC';

export interface ProviderAttemptTrace {
  provider: DataProviderId;
  attemptedAt: number;
  latencyMs: number;
  status: 'SUCCESS' | 'FALLBACK_NEXT' | 'KEY_MISSING' | 'SYMBOL_UNLISTED' | 'ERROR' | 'SYNTHETIC';
  endpoint: string;
  message: string;
  candlesCount?: number;
}

export interface StrategyAdvancedParams {
  fastPeriod: number;
  slowPeriod: number;
  zScoreThreshold: number;
  cosPhiThreshold: number;
  profitLockGivebackR: number;
  mfeQuantileWindow: number;
  mfeQuantileTarget: number;
  enableShadowEngine: boolean;
  maxSpreadBpsGuard: number;
  slFirstStrictMode?: boolean;
  knnLookback?: number;
  knnK?: number;
  rsiFastPeriod?: number;
  atrPercentileLow?: number;
  atrPercentileHigh?: number;
  fractalBars?: number;
  partialTp1R?: number;
  trailingAtrMult?: number;
  antiMartingale?: boolean;
  minConfidenceScore?: number;
  volumeMultiplier?: number;
  atrMinPct?: number;
}

export interface StrategyDefinition {
  id: string;
  name: string;
  templateType:
    | 'SNIPER_FUSION'
    | 'MTF_CISD'
    | 'FLIP_SENSOR_1M'
    | 'SIGMA_ZSCORE'
    | 'ATR_BREAKOUT'
    | 'KNN_SUPERTREND_FRACTAL'
    | 'STORY_ZONE_LIQUIDITY'
    | 'NEURAL_SCORING_TREND'
    | 'RSI_COS_PHI'
    | 'CUSTOM';
  idea: string;
  symbol: string;
  timeframe: TimeframeId;
  lookbackBars: number;
  direction: TradeDirectionMode;
  initialCapital: number; // Default: 100 ($100 Paper Account)
  maxConcurrentTrades: number; // Default & Hard Cap: 20
  riskPerTradePct: number; // e.g., 2.0%
  leverage: number; // e.g., 5x
  feePct: number; // e.g., 0.05%
  slippageBps: number; // e.g., 2.0 bps
  fundingRateBpsPer8h?: number; // Optional perpetual funding stress rate (bps per 8h on notional, default 0)
  instrumentType?: 'SPOT' | 'PERP';
  slAtrMult: number; // e.g., 1.8x ATR
  tpRMultiple: number; // e.g., 2.5R
  exitMode: ExitModeId;
  advanced: StrategyAdvancedParams;
  /** Own Pine Script (v5/v6). When set, it generates the signals instead of the built-in template. */
  pineSource?: string;
  /** Overrides for the script's input.*() values, keyed by input id. */
  pineInputs?: Record<string, PineInputValue>;
  /** Relative path inside the managed .pine strategies folder when imported from disk. */
  pineFilePath?: string;
  /** SHA-256 content hash of the imported .pine file for manual sync detection. */
  pineFileHash?: string;
  /** Controls whether indicator() plots are simulated via the OMEGA fill engine. */
  pineExecutionMode?: PineExecutionMode;
  /** Optional explicit plot-title mapping for indicator() signal simulation. */
  pineSignalMapping?: PineIndicatorSignalMapping;
  updatedAt: number;
}

export type PineExecutionMode = 'AUTO' | 'PINETS_BROKER' | 'INDICATOR_SIGNAL_ENGINE';

export interface PineIndicatorSignalMapping {
  longPlot?: string;
  shortPlot?: string;
  exitLongPlot?: string;
  exitShortPlot?: string;
}

export interface PineLibraryFile {
  fileName: string;
  relativePath: string;
  title: string;
  kind: 'strategy' | 'indicator' | 'unknown';
  pineVersion: number | null;
  sizeBytes: number;
  updatedAt: number;
  hash: string;
  inputCount: number;
}

export interface PineLibraryScanResponse {
  directory: string;
  scannedAt: number;
  files: PineLibraryFile[];
}

export interface PineBatchRow {
  relativePath: string;
  fileName: string;
  title: string;
  kind: 'strategy' | 'indicator' | 'unknown';
  executionMode?: 'PINETS_BROKER' | 'INDICATOR_SIGNAL_ENGINE';
  status: 'OK' | 'ERROR';
  error?: string;
  durationMs: number;
  tradesCount: number;
  metrics?: BacktestPerformanceMetrics;
}

export interface PineBatchJob {
  id: string;
  status: 'RUNNING' | 'DONE' | 'CANCELLED' | 'FAILED';
  symbol: string;
  timeframe: TimeframeId;
  startedAt: number;
  finishedAt?: number;
  done: number;
  total: number;
  currentFile?: string;
  candles: { from: number; to: number; count: number };
  rows: PineBatchRow[];
  error?: string;
}

export type PineInputValue = string | number | boolean;

export interface PineInputMeta {
  id: string;
  title: string;
  type: string;
  defval: PineInputValue;
  options?: PineInputValue[];
  minval?: number;
  maxval?: number;
  step?: number;
}

export interface PinePlotLine {
  title: string;
  color: string;
  /** Leave gaps where the script plots na (plot.style_linebr). */
  breaks: boolean;
  points: Array<{ time: number; value: number; color?: string }>;
}

export interface PinePlotShape {
  time: number;
  position: 'aboveBar' | 'belowBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  color: string;
  text: string;
}

export interface PineTableCell {
  row: number;
  column: number;
  colspan: number;
  rowspan: number;
  text: string;
  color: string | null;
  bgcolor: string | null;
  align: string;
  size: string | number;
  bold: boolean;
  /** Row height in percent of the chart, 0 = automatic */
  height: number;
}

/** A table the script draws on the last bar, e.g. a dashboard */
export interface PineTable {
  position: string;
  columns: number;
  rows: number;
  bgcolor: string | null;
  borderColor: string | null;
  borderWidth: number;
  frameColor: string | null;
  frameWidth: number;
  cells: PineTableCell[];
}

export interface PineRunInfo {
  title: string;
  kind: 'strategy' | 'indicator';
  overlay: boolean;
  lines: PinePlotLine[];
  shapes: PinePlotShape[];
  inputs: PineInputMeta[];
  warnings: string[];
  tables?: PineTable[];
  openTrades: number;
  executionMode?: 'PINETS_BROKER' | 'INDICATOR_SIGNAL_ENGINE';
  availablePlots?: string[];
  resolvedSignalMapping?: PineIndicatorSignalMapping;
}

export interface PineLiveTrade {
  key: string;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  quantity: number;
  fee: number;
  exitTime?: number;
  exitPrice?: number;
  netPnl?: number;
}

export interface PineLiveSession {
  strategyId: string;
  strategyName: string;
  symbol: string;
  timeframe: TimeframeId;
  running: boolean;
  startedAt: number;
  lastBarTime: number;
  lastCheckedAt: number;
  lastError: string | null;
  trades: PineLiveTrade[];
}

export interface BacktestTrade {
  id: string;
  tradeNumber: number;
  symbol: string;
  provider: DataProviderId;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  quantity: number;
  notionalUsd: number;
  sizePctEquity: number;
  grossPnlUsd: number;
  feeUsd: number;
  slippageUsd: number;
  fundingUsd?: number;
  netPnlUsd: number;
  returnPct: number;
  rMultiple: number;
  mfePct: number;
  maePct: number;
  exitReason: 'TP' | 'SL' | 'TRAIL' | 'EARLY_OPP' | 'END_OF_DATA' | 'FOLD_END' | 'SIGNAL';
  reasonDetail: string;
  cosPhiAtEntry: number;
  concurrentSlot: number; // 1..20
}

export interface PipelineLogEvent {
  id: string;
  timestamp: number;
  action: 'ENTER' | 'EXIT' | 'FILTERED';
  symbol: string;
  side: 'LONG' | 'SHORT';
  price: number;
  sizePctEquity: number;
  pnlUsd?: number;
  returnPct?: number;
  reason: string;
  stage: 'SCANNER' | 'CHECK' | 'SIZER' | 'EXECUTOR' | 'LOGGER';
  activeSlots: number;
}

export interface EquityCurvePoint {
  time: number;
  equity: number;
  /** Equity without the open profit or loss. */
  balance?: number;
  drawdownPct: number;
  drawdownUsd: number;
  shadowEquity: number;
  openTradesCount: number;
  price: number;
}

export interface ShadowEngineSummary {
  enabled: boolean;
  currentCosPhi: number;
  phaseState: 'ACTIVE_POWER' | 'REACTIVE_CHOP' | 'REGIME_FLIP';
  inverseNetPnlUsd: number;
  inverseReturnPct: number;
  inverseWinRatePct: number;
  shadowStopsBrokenCount: number;
  adaptiveMfeQuantileR: number;
  recommendation: string;
}

export interface MonteCarloBucket {
  bucketLabel: string;
  minPct: number;
  maxPct: number;
  count: number;
}

export interface BacktestPerformanceMetrics {
  initialCapital: number;
  finalEquity: number;
  netProfitUsd: number;
  netReturnPct: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  totalFeesUsd: number;
  profitFactor: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  avgWinUsd: number;
  avgLossUsd: number;
  expectancyUsd: number;
  sharpeRatio: number;
  sortinoRatio: number;
  tradeQualityMuSigma: number;
  maxDrawdownPct: number;
  maxDrawdownUsd: number;
  recoveryFactor: number;
  avgMfePct: number;
  avgMaePct: number;
  peakConcurrentTrades: number;
  maxConcurrentLimit: number;
  filteredSignalsCount: number;
  filteredByMax20Cap: number;
  filteredByCosPhiChop: number;
  profitEfficiencyRatio?: number;
  totalNotionalTradedUsd?: number;
  monteCarloP50DrawdownPct?: number;
  monteCarloP95DrawdownPct?: number;
  monteCarloP99DrawdownPct?: number;
  monteCarloP95DrawdownUsd?: number;
  monteCarloRuns?: number;
  monteCarloHistogram?: MonteCarloBucket[];
  slFirstStrictUsed?: boolean;
  exitDistribution: {
    TP: number;
    SL: number;
    TRAIL: number;
    EARLY_OPP: number;
    END_OF_DATA: number;
    SIGNAL?: number;
  };
}

export interface PineOptimizeRow {
  inputs: Record<string, PineInputValue>;
  /** The numbers the backtest shows for these inputs. Missing if the run failed. */
  metrics?: BacktestPerformanceMetrics;
  /** Only when the run was started for a prop challenge. An estimate on candle closes. */
  limits?: { held: boolean; worstDayPct: number | null; worstTotalPct: number };
  error?: string;
}

export interface PineOptimizeJob {
  id: string;
  strategyId: string;
  status: 'RUNNING' | 'DONE' | 'CANCELLED';
  done: number;
  total: number;
  candles: { from: number; to: number; count: number };
  /** The first row always holds the current inputs. */
  rows: PineOptimizeRow[];
}

export interface BacktestResult {
  runId: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  timeframe: TimeframeId;
  activeProvider: DataProviderId;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  cascadeTrace: ProviderAttemptTrace[];
  executedAt: number;
  executionDurationMs: number;
  candles: OHLCVCandle[];
  trades: BacktestTrade[];
  pipelineEvents: PipelineLogEvent[];
  equityCurve: EquityCurvePoint[];
  metrics: BacktestPerformanceMetrics;
  shadow: ShadowEngineSummary;
  pineScriptV6: string;
  pine?: PineRunInfo;
}

export type OptimizerAlgorithmId = 'ESG' | 'GA' | 'SA' | 'PSO' | 'BO';

export type OptimizerParamKey =
  | 'slAtrMult'
  | 'tpRMultiple'
  | 'minConfidenceScore'
  | 'volumeMultiplier'
  | 'rsiFastPeriod'
  | 'atrMinPct';

export interface OptimizerParamSpaceBound {
  key: OptimizerParamKey;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  locked?: boolean;
  fixedValue?: number;
}

export interface OptimizerAlgoResult {
  name: OptimizerAlgorithmId;
  algoTypeLabel: string;
  bestParams: Record<OptimizerParamKey, number>;
  bestSharpe: number;
  bestNetReturnPct: number;
  bestPerPct: number;
  bestWinRatePct: number;
  bestMaxDrawdownPct: number;
  bestTradesCount: number;
  history: number[];
  elapsedMs: number;
  nEvals: number;
}

export interface WalkForwardWindowResult {
  window: number;
  trainStartTime: number;
  trainEndTime: number;
  testStartTime: number;
  testEndTime: number;
  trainSharpe: number;
  testSharpe: number;
  testNetReturnPct: number;
  testTradesCount: number;
  overfittingDelta: number;
  oosValid: boolean;
  bestParams: Record<OptimizerParamKey, number>;
}

export interface WalkForwardSummary {
  algorithm: OptimizerAlgorithmId;
  windows: WalkForwardWindowResult[];
  avgTrainSharpe: number;
  avgOosSharpe: number;
  avgOverfitDelta: number;
  oosStabilityStd: number;
  validWindowsCount: number;
  pctValidWindows: number;
}

export interface SlTpHeatmapCell {
  slAtrMult: number;
  tpRMultiple: number;
  sharpe: number | null;
  netReturnPct: number;
  perPct: number;
  tradesCount: number;
  winRatePct: number;
}

export interface OptimizerBenchmarkConfig {
  nEvals: number;
  nWfWindows: number;
  fitnessMetric: 'SHARPE' | 'PER';
  bounds: OptimizerParamSpaceBound[];
}

export interface OptimizerBenchmarkReport {
  runId: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  timeframe: TimeframeId;
  provider: DataProviderId;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  candlesCount: number;
  slFirstStrictMode: boolean;
  executedAt: number;
  totalDurationMs: number;
  algoResults: OptimizerAlgoResult[];
  winnerAlgo: OptimizerAlgorithmId;
  walkForwardByAlgo: Partial<Record<OptimizerAlgorithmId, WalkForwardSummary>>;
  heatmapSlValues: number[];
  heatmapTpValues: number[];
  heatmapCells: SlTpHeatmapCell[];
}

export interface PineV6AuditCheck {
  id: string;
  label: string;
  passed: boolean;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  detail: string;
}

export interface PineV6AuditResult {
  passed: boolean;
  scorePct: number;
  criticalFailedCount: number;
  checks: PineV6AuditCheck[];
}

export interface WalkForwardAiAuditResponse {
  summary: string;
  overfittingRisk: 'LOW' | 'MEDIUM' | 'HIGH';
  robustnessScore: number;
  warnings: string[];
  recommendations: string[];
  recommendedParamsNote: string;
  generatedBy: 'gemini' | 'deterministic';
  modelUsed?: string;
}

export interface ScreenerTickerRow {
  symbol: string;
  name: string;
  provider: DataProviderId;
  category: 'CRYPTO_SPOT' | 'CRYPTO_PERP' | 'CRYPTO_DEX' | 'EQUITY' | 'FOREX';
  cmcRank?: number;
  price: number;
  change24hPct: number;
  volume24hUsd: number;
  marketCapUsd?: number;
  rvol: number;
  spreadBps: number;
  high24h: number;
  low24h: number;
  vwap: number;
  atr: number;
  zScore: number;
  cosPhi: number;
  signalTag:
    | 'VWAP CROSS'
    | 'HIGH OF DAY'
    | 'RVOL SPIKE'
    | 'Z-SCORE BREAK'
    | 'SHADOW FLIP'
    | 'CMC TRENDING'
    | 'DEX LIQUIDITY'
    | 'NORMAL';
  signalDirection: 'LONG' | 'SHORT' | 'NEUTRAL';
  isSynthetic?: boolean;
  isClosedCandleConfirmed?: boolean;
  updatedAt: number;
}

export interface ChronicleAnomalyEvent {
  id: string;
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  provider: DataProviderId;
  eventType:
    | 'VWAP'
    | 'HIGH_OF_DAY'
    | 'RVOL_SPIKE'
    | 'ZSCORE_BREAK'
    | 'SHADOW_TRIGGER'
    | 'CAP_GUARD'
    | 'CMC_HEADLINE'
    | 'CMC_DEX_FLOW'
    | 'YAHOO_NEWS'
    | 'MSN_NEWS'
    | 'PIONEX_SCAN';
  headline: string;
  detail: string;
  price: number;
  rvol: number;
  changePct: number;
  severity: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'WARNING';
  isSynthetic?: boolean;
  isClosedCandleConfirmed?: boolean;
}

export interface ScreenerScheduleStatus {
  enabled: boolean;
  intervalSec: number;
  lastRunAt: number;
  nextRunAt: number;
  totalRuns: number;
  activeProviders: DataProviderId[];
  providerHealth: Record<
    DataProviderId,
    {
      status: 'ONLINE' | 'READY_PUBLIC' | 'KEY_OPTIONAL';
      symbolsCount: number;
      avgLatencyMs: number;
      lastCheckedAt: number;
      note: string;
    }
  >;
  tickers: ScreenerTickerRow[];
  chronicle: ChronicleAnomalyEvent[];
}

// ============================================================================
// COINMARKETCAP (CMC) MARKET INTELLIGENCE, RANKINGS, DEX & EXCHANGE TYPES
// ============================================================================

export type CmcDexNetwork = 'SOLANA' | 'ETHEREUM' | 'BASE' | 'BSC';

export interface CmcGlobalMetrics {
  totalMarketCapUsd: number;
  totalMarketCapChange24hPct: number;
  totalVolume24hUsd: number;
  totalVolumeChange24hPct: number;
  dexVolume24hUsd: number;
  defiMarketCapUsd: number;
  btcDominancePct: number;
  ethDominancePct: number;
  activeCryptocurrencies: number;
  activeExchanges: number;
  activeMarketPairs: number;
  fearAndGreedIndex: number | null; // 0..100, null while the index source is unreachable
  fearAndGreedLabel: 'EXTREME FEAR' | 'FEAR' | 'NEUTRAL' | 'GREED' | 'EXTREME GREED' | 'UNBEKANNT';
  isDemo?: boolean;
  updatedAt: number;
}

export interface CmcRankedAsset {
  cmcRank: number;
  symbol: string;
  name: string;
  slug: string;
  category: 'LAYER1' | 'DEFI' | 'AI' | 'MEME' | 'INFRA' | 'EXCHANGE';
  price: number;
  change1hPct: number;
  change24hPct: number;
  change7dPct: number;
  marketCapUsd: number;
  volume24hUsd: number;
  volumeMcRatioPct: number;
  dominancePct: number;
  turnoverScore: number;
  tag: 'TOP_GAINER' | 'TOP_LOSER' | 'HIGH_VOL' | 'TRENDING' | 'CORE';
  isDemo?: boolean;
}

export interface CmcDexPair {
  id: string;
  pairSymbol: string; // e.g., BONK/SOL, BRETT/ETH, AERO/USDC, CAKE/BNB
  baseToken: string;
  quoteToken: string;
  dexName: string; // e.g., Raydium CLMM, Uniswap v3, Aerodrome, PancakeSwap v3
  network: CmcDexNetwork;
  poolAddress: string;
  priceUsd: number;
  change1hPct: number;
  change24hPct: number;
  liquidityUsd: number;
  volume24hUsd: number;
  fdvUsd: number;
  txns24hBuys: number;
  txns24hSells: number;
  feeTierBps: number;
  securityScore: number;
  isDemo?: boolean;
}

export interface CmcExchangeRanking {
  rank: number;
  exchangeId: string;
  name: string;
  type: 'CEX' | 'DEX';
  volume24hUsd: number;
  change24hPct: number;
  liquidityScore: number; // 0..1000 CMC Liquidity Score
  marketPairsCount: number;
  weeklyVisits: number;
  proofOfReservesUsd: number;
  porVerified: boolean;
  topPair: string;
  makerFeeBps: number;
  takerFeeBps: number;
  isDemo?: boolean;
}

export interface CmcCommunitySignal {
  id: string;
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  category: 'TRENDING' | 'HEADLINE' | 'WHALE_ALERT' | 'DEX_FLOW' | 'COMMUNITY_VOTE';
  headline: string;
  summary: string;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNKNOWN';
  bullishVotesPct: number;
  source: string;
  isDemo?: boolean;
}

export interface CmcIntelligencePayload {
  sourceMode: 'CMC_PRO_API' | 'CMC_PUBLIC_API';
  apiKeyConfigured: boolean;
  cascadePosition: number; // 3 (1. Kraken -> 2. CCXT -> 3. CoinMarketCap)
  isDemo?: boolean;
  dexIsDemo?: boolean;
  exchangesIsDemo?: boolean;
  signalsIsDemo?: boolean;
  globalMetrics: CmcGlobalMetrics;
  rankedAssets: CmcRankedAsset[];
  dexPairs: CmcDexPair[];
  exchanges: CmcExchangeRanking[];
  signals: CmcCommunitySignal[];
}

// ============================================================================
// LIVE VOICE-OUT COMMENTATOR, TEACHABLE VOICE COMMANDS & CUSTOM EVENT CLIPS
// ============================================================================

export type CommentaryCategory =
  | 'CHRONICLE'
  | 'HEADLINE'
  | 'DEX_FLOW'
  | 'MARKET_PULSE';

export interface CommentaryMetaFactsContext {
  fearAndGreedIndex?: number;
  fearAndGreedLabel?: string;
  btcDominancePct?: number;
  ethDominancePct?: number;
  totalMarketCapUsd?: number;
  dexVolume24hUsd?: number;
  cmcRank?: number;
  assetChange24hPct?: number;
  assetTag?: string;
  matchingHeadline?: string;
  matchingCommunitySummary?: string;
  matchingCommunityVotesPct?: number;
  matchingDexPair?: {
    pairSymbol: string;
    dexName: string;
    network: string;
    liquidityUsd: number;
    volume24hUsd: number;
    txns24hBuys: number;
    txns24hSells: number;
    securityScore: number;
  };
  topExchangeName?: string;
  topExchangeLiquidityScore?: number;
}

export type CommentaryMode = 'SINGLE_EVENT' | 'MULTI_FEED_BUNDLE' | 'BALANCED_DIGEST';
export type CommentaryPillar = 'PIONEX' | 'SCREENER' | 'NEWS';

export interface CommentaryBundledItem {
  id: string;
  pillar: CommentaryPillar;
  sourceLabel: string;
  symbol: string;
  headline: string;
  detail?: string;
  price?: number;
  changePct?: number;
  changeWindowLabel?: string;
  shortChangePct?: number;
  shortChangeWindowLabel?: string;
  rvol?: number;
  severity?: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'WARNING';
  isSynthetic?: boolean;
  isClosedCandleConfirmed?: boolean;
  timestamp?: number;
}

export type VoiceAgentEventType =
  | 'MARKET_SIGNAL'
  | 'DIGEST_CHECK'
  | 'BRIEFING_30M'
  | 'DEBATE_VERDICT'
  | 'PREDICTION_INVALIDATED'
  | 'PREDICTION_RECHECK_15M'
  | 'PREDICTION_OUTCOME_30M'
  | 'MEMORY_REBUILD'
  | 'USER_VOICE_PROMPT'
  | 'TRADE_FAZIT';

export interface VoiceAgentTrendHop {
  direction: 'UP' | 'DOWN' | 'FLAT';
  phase: string;
  timeFormatted: string;
}

export interface VoiceAgentSymbolArc {
  assetKey: string;
  spokenName: string;
  lastDirection: 'UP' | 'DOWN' | 'FLAT';
  trendHistory: VoiceAgentTrendHop[];
  shiftCount: number;
  lastUpdatedAt: number;
  lastNote: string;
}

export interface VoiceAgentDispatchEntry {
  id: string;
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  direction: 'UP' | 'DOWN' | 'FLAT';
  eventKind: VoiceAgentEventType;
  spokenText: string;
  generatedBy: 'gemini' | 'memory_fallback' | 'external_log';
  note?: string;
}

export interface ExternalVoiceLogEntry {
  id: string;
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  source: string;
  headline?: string;
  text: string;
  priority: 'NORMAL' | 'CRITICAL';
  consumed: boolean;
}

export type VoiceCoachRating =
  | 'CORRECT'
  | 'WRONG'
  | 'TIP'
  | 'AUTO_CONFIRMED'
  | 'AUTO_RECOVERED'
  | 'AUTO_STALLED'
  | 'AUTO_INVALIDATED'
  | 'MISSED_OPPORTUNITY';

export type VoiceCoachConfidenceTier =
  | 'AUFBAUEND'
  | 'SOLIDE'
  | 'SELBSTBEWUSST'
  | 'SOUVERAEN';

export type VoiceCoachCadenceStatus =
  | 'AKTIV'
  | 'AUSGEWOGEN'
  | 'ZU_ZURUECKHALTEND';

export interface VoiceCoachFeedbackEntry {
  id: string;
  timestamp: number;
  timeFormatted: string;
  eventId?: string;
  symbol: string;
  spokenText: string;
  rating: VoiceCoachRating;
  creditDelta: number;
  source: 'USER' | 'AUTO_MARKET' | 'CADENCE_GUARD';
  feedbackText: string;
  coachingTip: string;
}

export interface VoiceCoachSymbolStat {
  assetKey: string;
  spokenName: string;
  wins: number;
  invalidations: number;
  lastTip?: string;
}

export interface VoiceAgentCoachState {
  credits: number;
  lifetimeCreditsEarned: number;
  lifetimeCreditsLost: number;
  confidenceScore: number;
  confidenceTier: VoiceCoachConfidenceTier;
  verifiedCorrectCount: number;
  invalidatedCount: number;
  stalledCount: number;
  missedOpportunityCount: number;
  recentCadenceDispatches30m: number;
  cadenceStatus: VoiceCoachCadenceStatus;
  streakCount: number;
  activeCoachingTips: string[];
  symbolAccuracy: VoiceCoachSymbolStat[];
  recentFeedback: VoiceCoachFeedbackEntry[];
  ratedEventIds: string[];
  lastUpdatedAt: number;
}

export interface VoiceAgentMemoryState {
  marketStorySummary: string;
  activeUserDirective: string | null;
  symbolArcs: VoiceAgentSymbolArc[];
  dispatchHistory: VoiceAgentDispatchEntry[];
  coachState?: VoiceAgentCoachState;
  lastUpdatedAt: number;
}

export interface VoiceAgentFollowUpContext {
  outcome?: string;
  anchorPrice?: number;
  currentPrice?: number;
  movePct?: number;
  maxFavorablePct?: number;
  willRecheck15m?: boolean;
  initialRvol?: number;
  context24hPct?: number;
}

export interface CommentaryGenerateRequest {
  eventId: string;
  category: CommentaryCategory;
  mode?: CommentaryMode;
  eventType?:
    | ChronicleAnomalyEvent['eventType']
    | 'MARKET_PULSE'
    | 'COMMUNITY_SIGNAL'
    | 'AGENT_PERSONA'
    | 'AGENT_CONVERGENCE'
    | 'TRADE_FAZIT'
    | 'PREDICTION_FOLLOWUP';
  agentEventKind?: VoiceAgentEventType;
  criticalOnlyMode?: boolean;
  isCriticalEvent?: boolean;
  isManualTrigger?: boolean;
  userVoicePrompt?: string;
  followUpContext?: VoiceAgentFollowUpContext;
  symbol: string;
  provider?: string;
  headline: string;
  detail?: string;
  price?: number;
  rvol?: number;
  changePct?: number;
  changeWindowLabel?: string;
  shortChangePct?: number;
  shortChangeWindowLabel?: string;
  severity?: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'WARNING';
  isSynthetic?: boolean;
  isClosedCandleConfirmed?: boolean;
  metaFacts?: CommentaryMetaFactsContext;
  bundledItems?: CommentaryBundledItem[];
  recentSpokenTexts?: string[];
  openerHint?: number;
}

export interface ClosedTradeFazitPayload {
  closeId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  qty: number;
  pnlUsd: number;
  pnlPct: number;
  closeReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'MANUAL_EXIT' | 'EMERGENCY_FLATTEN';
  strategyName?: string;
  timeframe?: string;
}

export interface CommentaryGenerateResponse {
  eventId: string;
  spokenText: string;
  metaFactSummary: string;
  generatedBy: 'gemini' | 'template' | 'memory_fallback' | 'external_log';
  modelUsed?: string;
  upstreamNote?: string;
  cached?: boolean;
  shouldSpeak?: boolean;
  trendShiftDetected?: boolean;
  coveredSources?: string[];
  coveredIds?: string[];
  agentMemory?: VoiceAgentMemoryState;
  coachState?: VoiceAgentCoachState;
}

export interface CommentaryBroadcastItem {
  id: string;
  eventId: string;
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  category: CommentaryCategory;
  mode?: CommentaryMode;
  eventType: string;
  sourceLabel: string;
  coveredSources?: string[];
  coveredIds?: string[];
  headline: string;
  spokenText: string;
  metaFactSummary: string;
  generatedBy: 'gemini' | 'template' | 'memory_fallback' | 'custom_clip' | 'external_log';
  status: 'QUEUED' | 'GENERATING' | 'SPEAKING' | 'DONE' | 'SKIPPED';
}

export type VoiceCommandActionId =
  | 'TOGGLE_PAUSE'
  | 'SKIP_EVENT'
  | 'REPLAY_LAST'
  | 'TOGGLE_FULLSCREEN'
  | 'READ_CMC_PULSE'
  | 'FOCUS_LATEST_SYMBOL'
  | 'CUSTOM_SPEAK';

export interface VoiceCommandBinding {
  id: string;
  actionId: VoiceCommandActionId;
  label: string;
  description: string;
  phrases: string[];
  audioSignature?: number[];
  audioDurationMs?: number;
  customResponseText?: string;
  enabled: boolean;
  isBuiltin: boolean;
  lastTrainedAt?: number;
}

export type TeachableEventClipCategory =
  | 'BROADCAST_INTRO'
  | 'RVOL_SPIKE'
  | 'VWAP'
  | 'HIGH_OF_DAY'
  | 'ZSCORE_BREAK'
  | 'CMC_HEADLINE'
  | 'CMC_DEX_FLOW'
  | 'SHADOW_TRIGGER';

export type CustomClipPlaybackMode = 'INTRO_BEFORE_VOICE' | 'REPLACE_VOICE';

export interface CustomEventAudioClipMeta {
  eventType: TeachableEventClipCategory;
  label: string;
  description: string;
  hasAudio: boolean;
  mimeType: string;
  durationMs: number;
  playbackMode: CustomClipPlaybackMode;
  enabled: boolean;
  updatedAt: number;
}

// ============================================================================
// PIONEX UNIVERSE SCANNER (@pionex/pionex-ai-kit) & YAHOO / MSN FINANCE NEWS
// ============================================================================

export type PionexMarketType = 'SPOT' | 'PERP';

export type PionexSignalTag =
  | 'PIONEX RVOL'
  | 'TOP GAINER'
  | 'TOP LOSER'
  | 'PERP SURGE'
  | 'BREAKOUT'
  | 'NORMAL';

export interface PionexMarketTicker {
  symbol: string; // e.g., BTC_USDT, SOL_USDT_PERP
  canonicalSymbol: string; // e.g., BTC/USDT, SOLUSDT.P
  baseAsset: string;
  marketType: PionexMarketType;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  change24hPct: number;
  change5mPct?: number;
  change15mPct?: number;
  rangePct: number;
  volume24hBase: number;
  amount24hUsd: number;
  tradeCount24h: number;
  rvolScore: number;
  signalTag: PionexSignalTag;
  updatedAt: number;
}

export interface PionexUniversePayload {
  sourceMode: 'PIONEX_PUBLIC_API' | 'PIONEX_CACHED';
  aiKitInstalled: boolean;
  aiKitGlobalCliReady: boolean;
  aiKitVersion: string | null;
  totalUsdtMarkets: number;
  spotCount: number;
  perpCount: number;
  anomaliesCount: number;
  totalVolume24hUsd: number;
  scanLatencyMs: number;
  scannedAt: number;
  tickers: PionexMarketTicker[];
}

export type FinanceNewsProvider = 'YAHOO_FINANCE' | 'MSN_FINANCE';

export interface FinanceNewsItem {
  id: string;
  provider: FinanceNewsProvider;
  sourceLabel: string;
  title: string;
  summary: string;
  symbol: string;
  publishedAt: number;
  timeFormatted: string;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  link: string;
}

export interface FinanceNewsPayload {
  yahooCount: number;
  msnCount: number;
  fetchedAt: number;
  items: FinanceNewsItem[];
}

// ============================================================================
// QWENTTS.CPP BACKEND TTS BRIDGE & PROP FIRM CHALLENGE SIMULATOR
// ============================================================================

export type TtsEngineMode = 'AUTO' | 'GOOGLE_NATURAL' | 'QWENTTS' | 'BROWSER';

export interface GoogleNaturalVoiceMeta {
  id: string;
  label: string;
  style: string;
  pitchHint: string;
}

export interface GoogleTtsStatus {
  available: boolean;
  model: string;
  defaultVoice: string;
  voices: GoogleNaturalVoiceMeta[];
}

export interface TtsBackendStatus {
  configured: boolean;
  reachable: boolean;
  serverUrl: string;
  repoInstalled: boolean;
  builtBinaryFound: boolean;
  activeModel: string | null;
  speakers: string[];
  registeredVoices: string[];
  lastCheckedAt: number;
  note: string;
  googleTts?: GoogleTtsStatus;
}

export type PropFirmDrawdownMode = 'STATIC' | 'TRAILING_EOD' | 'TRAILING_INTRADAY';
export type PropFirmEvaluationModel = '1_STEP' | '2_STEP' | 'INSTANT' | 'PAY_AFTER_PASS';
export type PropFirmExecutionBroker = 'PAPER_SIMULATOR' | 'CTRADER_OPEN_API';

export interface PropFirmPreset {
  id: string;
  firmName: string;
  challengeName: string;
  category: 'CFD' | 'FUTURES' | 'CRYPTO';
  evaluationModel?: PropFirmEvaluationModel;
  accountSizeUsd: number;
  feeUsd: number;
  activationFeeUsd?: number;
  phase1TargetPct: number;
  phase2TargetPct: number; // 0 = 1-Step Evaluation or Instant
  maxDailyLossPct: number;
  maxTotalLossPct: number;
  drawdownMode: PropFirmDrawdownMode;
  minTradingDays: number;
  maxTradingDays: number;
  consistencyMaxDayPct: number; // 0 = disabled, e.g., 30 = max 30% of total profit in one day
  payoutTargetPct: number;
  ruleHighlights?: string;
  supportedBrokers?: Array<'CTRADER' | 'MT5' | 'MATCH_TRADER' | 'TRADELOCKER' | 'CRYPTO_API'>;
  aliases?: string[];
}

export interface PropFirmSimConfig {
  preset: PropFirmPreset;
  winRatePct: number;
  avgWinR: number;
  avgLossR: number;
  riskPerTradePct: number;
  tradesPerDay: number;
  numPaths: number;
  seed: number;
}

export interface PropFirmSamplePath {
  id: number;
  outcome: 'PASSED_FUNDED' | 'FAILED_PHASE_1' | 'FAILED_PHASE_2' | 'FAILED_FUNDED' | 'TIMED_OUT';
  finalEquityUsd: number;
  equitySeries: number[];
}

export interface PropFirmRiskSweepPoint {
  riskPct: number;
  passPct: number;
  breachDailyPct: number;
  breachTotalPct: number;
  expectedAttempts: number;
  expectedNetEvUsd: number;
}

export interface PropFirmSimulationResult {
  passPhase1Pct: number;
  passPhase2Pct: number;
  passAllPct: number;
  failDailyLossPct: number;
  failMaxLossPct: number;
  timeoutPct: number;
  avgDaysToPass: number;
  expectedAttempts: number;
  expectedTotalFeeUsd: number;
  expectedNetEvUsd: number;
  optimalRiskPct: number;
  samplePaths: PropFirmSamplePath[];
  riskSweep: PropFirmRiskSweepPoint[];
  computedAt: number;
}

export interface PropFirmAttemptTrade {
  tradeNum: number;
  day: number;
  phase: 1 | 2 | 3; // 3 = Funded
  isWin: boolean;
  rMultiple: number;
  pnlUsd: number;
  equityAfterUsd: number;
  drawdownFloorUsd: number;
  dailyFloorUsd: number;
  statusNote: string;
}

export interface PropFirmLiveAttempt {
  seed: number;
  presetSnapshot: PropFirmPreset;
  phase: 1 | 2 | 3;
  day: number;
  phaseDay: number;
  equityUsd: number;
  highWaterMarkUsd: number;
  drawdownFloorUsd: number;
  dayStartEquityUsd: number;
  dailyFloorUsd: number;
  phaseTargetUsd: number;
  bestSingleDayProfitUsd: number;
  consistencyPct: number;
  outcome: 'ACTIVE' | 'PASSED_FUNDED' | 'FAILED_DAILY_LOSS' | 'FAILED_MAX_DRAWDOWN' | 'TIMED_OUT';
  breachReason: string | null;
  trades: PropFirmAttemptTrade[];
  equityHistory: number[];
  floorHistory: number[];
  dailyFloorHistory: number[];
}

export interface PropFirmFrictionConfig {
  spreadBps: number;
  commissionPctPerSide: number;
  slippageBps: number;
  enableFatTails: boolean;
  trialCountK: number;
  strictTrailingGate: boolean;
}

export type PropFirmValidationStatus = 'VALIDIERT_ROBUST' | 'HOHES_RISIKO' | 'NICHT_BESTANDEN';

export interface PropFirmValidationGates {
  sampleVolumePassed: boolean;
  outerRunsN: number;
  innerPathsM: number;
  oosTradesCount: number;
  wilsonPassed: boolean;
  rawPassRatePct: number;
  wilsonLowerPct: number;
  wilsonUpperPct: number;
  requiredLcbPct: number;
  tailSurvivalPassed: boolean;
  dd95Pct: number;
  dd95LimitCapPct: number;
  dailyBreachRatePct: number;
  p5TerminalProfitUsd: number;
  antiOverfitPassed: boolean;
  dsrProbability: number;
  pboProbability: number;
  isOosValidated: boolean;
}

export interface PropFirmAutotestRunSummary {
  runIndex: number;
  seed: number;
  passed: boolean;
  outcome: 'PASSED_FUNDED' | 'FAILED_PHASE_1' | 'FAILED_PHASE_2' | 'FAILED_FUNDED' | 'TIMED_OUT';
  failReason: 'NONE' | 'DAILY_LOSS' | 'MAX_DRAWDOWN' | 'TIMEOUT';
  daysToEnd: number;
  tradesCount: number;
  finalEquityUsd: number;
  netProfitUsd: number;
  maxDrawdownPct: number;
  dailyBreached: boolean;
  equitySeries: number[];
}

export interface PropFirmAutotestBatchResult {
  outerRunsN: number;
  innerPathsM: number;
  passedCount: number;
  rawPassRatePct: number;
  wilsonLowerPct: number;
  wilsonUpperPct: number;
  failDailyLossPct: number;
  failMaxDrawdownPct: number;
  failTimeoutPct: number;
  avgDaysToPass: number;
  avgTradesToPass: number;
  avgNetProfitAfterFeeUsd: number;
  expectedEvUsd: number;
  dd95Pct: number;
  dailyBreachRatePct: number;
  p5TerminalEquityUsd: number;
  dsrProbability: number;
  pboProbability: number;
  validationStatus: PropFirmValidationStatus;
  validationReasons: string[];
  gates: PropFirmValidationGates;
  percentileCurves: {
    p10: number[];
    p50: number[];
    p90: number[];
  };
  runs: PropFirmAutotestRunSummary[];
  computedAt: number;
}

export interface PropFirmStrategySnapshot {
  name: string;
  symbol: string;
  timeframe: TimeframeId;
  templateType: StrategyDefinition['templateType'];
  direction: TradeDirectionMode;
  winRatePct: number;
  avgWinR: number;
  avgLossR: number;
  riskPerTradePct: number;
  tradesPerDay: number;
  slAtrMult: number;
  tpRMultiple: number;
  leverage: number;
  fastPeriod: number;
  slowPeriod: number;
  zScoreThreshold: number;
  cosPhiThreshold: number;
  friction: PropFirmFrictionConfig;
  statsSourceLabel: string;
  oosTradesCount: number;
}

export interface VerifiedPropFirmSetup {
  id: string;
  label: string;
  createdAt: number;
  updatedAt: number;
  preset: PropFirmPreset;
  strategy: PropFirmStrategySnapshot;
  validation: {
    outerRunsN: number;
    innerPathsM: number;
    rawPassRatePct: number;
    wilsonLowerPct: number;
    wilsonUpperPct: number;
    expectedEvUsd: number;
    avgDaysToPass: number;
    avgTradesToPass: number;
    dd95Pct: number;
    dailyBreachRatePct: number;
    dsrProbability: number;
    pboProbability: number;
    validationStatus: PropFirmValidationStatus;
    gates: PropFirmValidationGates;
  };
}

export interface LivePaperPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  currentPrice: number;
  /** Trades of a strategy have none here, the strategy itself decides the exit. */
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  quantity: number;
  notionalUsd: number;
  riskPct: number | null;
  entryFeeUsd: number;
  unrealizedPnlUsd: number;
  worstIntraBarEquityDropUsd: number;
  reason: string;
  /** Bot run and entry that opened the trade. Missing for trades by hand and the old logic. */
  runId?: string;
  entryId?: string;
}

export interface LivePaperTradeLog {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  phase: 1 | 2 | 3;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  notionalUsd: number;
  grossPnlUsd: number;
  feesAndSlippageUsd: number;
  netPnlUsd: number;
  /** null when the trade had no stop. */
  rMultiple: number | null;
  exitReason:
    | 'TP' | 'SL' | 'MANUAL' | 'RULE_BREACH' | 'PHASE_COMPLETE'
    | 'STRATEGY' | 'STRATEGY_STOPPED' | 'CHALLENGE_ENDED';
  equityAfterUsd: number;
  source?: 'STRATEGY' | 'MANUAL';
  entryReason?: string;
}

export interface LivePaperEquitySnapshot {
  timestamp: number;
  balanceUsd: number;
  equityUsd: number;
  dailyFloorUsd: number;
  drawdownFloorUsd: number;
}

export type LivePaperChallengeStatus =
  | 'ACTIVE'
  | 'PAUSED'
  | 'PASSED_FUNDED'
  | 'FAILED_DAILY_LOSS'
  | 'FAILED_MAX_DRAWDOWN'
  | 'TIMED_OUT'
  | 'ABANDONED'
  | 'RESET_NEW_ATTEMPT';

/** The bot that trades a challenge right now: a frozen copy of a strategy. */
export interface ChallengeBot {
  runId: string;
  strategyId: string;
  strategyName: string;
  isScript: boolean;
  inputs: { title: string; value: PineInputValue }[];
  attachedAt: number;
  /** Quantity on the challenge account per unit of the strategy. */
  sizeFactor: number;
  /** What has been booked per entry of the strategy. Not sent to the browser. */
  booked?: Record<string, { quantity: number; closed: number; skipped?: boolean }>;
  /** Waiting, e.g. for prices. */
  lastError?: string | null;
  stoppedReason?: string;
}

export interface LivePaperChallengeSession {
  id: string;
  /** Missing on challenges from before strategies ran for real. */
  engine?: 'STRATEGY';
  run?: ChallengeBot | null;
  events?: { time: number; text: string }[];
  /** Ids of the last orders by hand, against double clicks. */
  requestIds?: string[];
  setupId?: string;
  setupLabel?: string;
  preset: PropFirmPreset;
  strategy: PropFirmStrategySnapshot;
  status: LivePaperChallengeStatus;
  phase: 1 | 2 | 3;
  totalDays: number;
  phaseDay: number;
  utcDayKey: string;
  startedAt: number;
  updatedAt: number;
  endedAt: number | null;
  breachReason: string | null;
  balanceUsd: number;
  equityUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  totalFeesPaidUsd: number;
  dayStartBalanceUsd: number;
  dayStartEquityUsd: number;
  dailyBaselineUsd: number; // Math.max(dayStartBalanceUsd, dayStartEquityUsd)
  dailyFloorUsd: number;
  highWaterMarkUsd: number;
  drawdownFloorUsd: number;
  phaseTargetUsd: number;
  bestSingleDayProfitUsd: number;
  consistencyPct: number;
  dayTradedFlag: boolean;
  autoTradeEnabled: boolean;
  lastOhlcBarTime: number;
  lastLivePrice: number;
  lastProvider: DataProviderId | 'KRAKEN';
  lastTickAt: number;
  lastSignalNote: string;
  openPositions: LivePaperPosition[];
  trades: LivePaperTradeLog[];
  equityHistory: LivePaperEquitySnapshot[];
}

export interface LivePaperHistoryItem {
  id: string;
  setupLabel?: string;
  firmName: string;
  challengeName: string;
  symbol: string;
  timeframe: TimeframeId;
  accountSizeUsd: number;
  status: LivePaperChallengeStatus;
  phaseReached: 1 | 2 | 3;
  totalDays: number;
  tradesCount: number;
  finalBalanceUsd: number;
  netPnlUsd: number;
  breachReason: string | null;
  startedAt: number;
  endedAt: number;
}

export interface PropFirmPersistentState {
  setups: VerifiedPropFirmSetup[];
  liveSessions: LivePaperChallengeSession[];
  activeLive?: LivePaperChallengeSession | null;
  history: LivePaperHistoryItem[];
  maxConcurrentLiveSessions?: number;
}


// ============================================================================
// 30-MINUTE KEY TAKEAWAY FORECAST & TV STUDIO LIVE CHAT Q&A
// ============================================================================

export interface KeyTakeawayTradeRecommendation {
  rank: number; // 1..5
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: string;
  stopLoss: string;
  takeProfit: string;
  riskRewardRatio: string;
  confidence: 'HIGH' | 'MEDIUM';
  catalyst: string;
}

export interface KeyTakeawayMover {
  symbol: string;
  price: number;
  changePct: number;
  note: string;
}

export interface KeyTakeawayHeadline {
  source: string;
  symbol: string;
  title: string;
}

export interface KeyTakeawayReport {
  id: string;
  generatedAt: number;
  timeFormatted: string;
  nextScheduledAt: number;
  marketRegime: 'BULLISH' | 'BEARISH' | 'VOLATILE' | 'RANGE';
  forecastBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  forecast30mSummary: string;
  topMoversSummary: KeyTakeawayMover[];
  keyHeadlines: KeyTakeawayHeadline[];
  recommendations: KeyTakeawayTradeRecommendation[];
  spokenAnnouncement: string;
  generatedBy: 'gemini' | 'deterministic';
  modelUsed?: string;
  upstreamNote?: string;
}

export type StudioChatSource = 'STUDIO' | 'YOUTUBE';
export type StudioChatStatus = 'NEW' | 'QUEUED' | 'ANSWERED' | 'SKIPPED';
export type StudioQaFocusMode = 'AUTO' | 'CHART' | 'AGENTS' | 'NEWS';
export type StudioQaIntent =
  | 'PRICE_QUOTE'
  | 'ENTRY_LEVELS'
  | 'RISK_MANAGEMENT'
  | 'AGENT_CONSENSUS'
  | 'NEWS_MACRO'
  | 'TREND_FORECAST'
  | 'GENERAL';

export interface StudioChartQaContext {
  symbol: string;
  timeframe: string;
  price: number;
  changePct: number;
  pocPrice?: number;
  swingHigh?: number;
  swingLow?: number;
  premiumLow?: number;
  premiumHigh?: number;
  discountLow?: number;
  discountHigh?: number;
  sellObLow?: number;
  sellObHigh?: number;
}

export interface StudioChatMessage {
  id: string;
  source: StudioChatSource;
  author: string;
  text: string;
  timestamp: number;
  timeFormatted: string;
  isQuestion: boolean;
  status: StudioChatStatus;
  answerText?: string;
  answeredAt?: number;
  answeredBy?: 'gemini' | 'deterministic';
  focusMode?: StudioQaFocusMode;
  detectedIntent?: StudioQaIntent;
  resolvedSymbol?: string;
  resolvedPrice?: number;
}

export interface StudioLiveChatState {
  youtubeConnected: boolean;
  youtubeVideoId: string | null;
  youtubeTitle: string | null;
  youtubeMode: 'DATA_API' | 'PUBLIC_POLL' | 'DISCONNECTED';
  lastPollAt: number | null;
  pollError: string | null;
  autoAnswerQuestions: boolean;
  messages: StudioChatMessage[];
}

// ============================================================================
// DUAL-LOOP MULTI-AGENT SYSTEM: NEWS DEBATE & CCXT vs. PIONEX LEAD-LAG
// ============================================================================

export type CcxtVenueId = 'binance' | 'bybit' | 'okx';
export type DualLoopMarketType = 'SPOT' | 'PERP';
export type DualLoopTrigger = 'NEWS' | 'TELEPROMPTER' | 'RVOL_SPIKE' | 'FAST_TRACK' | 'MANUAL';

export interface CcxtVenueQuote {
  venue: CcxtVenueId;
  symbol: string;
  price: number;
  bid: number;
  ask: number;
  spreadBps: number;
  change24hPct: number;
  quoteVolume24hUsd: number;
  moveWindowPct: number;
  timestamp: number;
  ok: boolean;
  error?: string;
}

export interface LeadLagPairSnapshot {
  id: string;
  canonicalSymbol: string;
  baseAsset: string;
  pionexSymbol: string;
  marketType: DualLoopMarketType;
  pionexPrice: number;
  pionexBid: number;
  pionexAsk: number;
  pionexSpreadBps: number;
  pionexDepthUsd: number;
  pionexMoveWindowPct: number;
  pionexTimestamp: number;
  ccxtConsensusPrice: number;
  leadVenue: CcxtVenueId;
  leadVenuePrice: number;
  leadVenueMoveWindowPct: number;
  leadVenueTimestamp: number;
  venues: Record<CcxtVenueId, CcxtVenueQuote | null>;
  priceRatio: number;
  spreadBps: number;
  lagSec: number;
  estRoundTripCostPct: number;
  estNetEdgePct: number;
  directionHint: 'LONG' | 'SHORT' | 'FLAT';
  anomalyActive: boolean;
  updatedAt: number;
}

export interface AgentBullOutput {
  thesis: string[];
  catalystStrength: number; // 1..10
  suggestedDirection: 'LONG' | 'SHORT';
  latencyMs: number;
  generatedBy: 'gemini' | 'deterministic';
}

export interface AgentBearOutput {
  counterThesis: string[];
  riskScore: number; // 1..10
  vetoRecommendation: boolean;
  latencyMs: number;
  generatedBy: 'gemini' | 'deterministic';
}

export interface DecisionJudgeMetrics {
  model: 'gemini-decision-2';
  entryProbability: number;
  entryConfidence: number;
  actionChoice: 'execute_long' | 'execute_short' | 'no_trade';
  actionProbabilities: Record<string, number>;
  venueChoice: 'pionex' | 'ccxt' | 'none';
  venueProbabilities: Record<string, number>;
  setupQualityScore: number;
  setupQualityMax: number;
  setupQualityLabel: string;
  setupQualityConfidence: number;
  outputTokens: 0;
  mlContextIncluded: boolean;
}

export interface AgentJudgeOutput {
  decision: 'EXECUTE_LONG' | 'EXECUTE_SHORT' | 'NO_TRADE';
  target_exchange: 'CCXT' | 'PIONEX' | 'NONE';
  confidence: number; // 0.0..1.0
  reasoning_summary: string;
  applied_lesson_id: string | null;
  latencyMs: number;
  generatedBy: 'gemini-decision-2' | 'gemini' | 'deterministic';
  decisionMetrics?: DecisionJudgeMetrics;
}

export interface DualLoopTradeSetup {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  entryStr: string;
  stopLossStr: string;
  takeProfitStr: string;
  riskRewardRatio: number;
  riskRewardStr: string;
  suggestedSizePct: number;
}

export interface DualLoopPaperExecutionRecord {
  id: string;
  decisionId: string;
  sourceLoop: 'LOOP_1_DEBATE' | 'LOOP_2_FAST_TRACK';
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  targetExchange: 'CCXT' | 'PIONEX';
  side: 'buy' | 'sell';
  direction: 'LONG' | 'SHORT';
  price: number;
  vol: number;
  costUsd: number;
  feeUsd: number;
  slippageUsd: number;
  takerFeePctApplied: number;
  slippagePctApplied: number;
  stopLoss: number;
  takeProfit: number;
  status: 'EXECUTED' | 'SKIPPED' | 'BLOCKED';
  reason: string;
  ruleId?: string;
}

export interface AgentLessonRule {
  id: string;
  createdAt: number;
  updatedAt: number;
  title: string;
  ruleText: string;
  category: 'NEWS_LAG' | 'LEAD_LAG' | 'FEE_GUARD';
  symbolFilter: string | null;
  armed: boolean;
  bypassRecommended: boolean;
  minCcxtMovePct: number;
  windowSec: number;
  maxPionexLagPct: number;
  minNetEdgeAfterFeesPct: number;
  direction: 'LONG' | 'SHORT' | 'BOTH';
  preferredVenue: 'PIONEX' | 'CCXT';
  hitCount: number;
  lastTriggeredAt: number | null;
  avgNetEdgePct: number;
  sourceAuditId?: string;
}

export interface MissedOpportunityAudit {
  id: string;
  timestamp: number;
  timeFormatted: string;
  symbol: string;
  marketType: DualLoopMarketType;
  ccxtVenue: CcxtVenueId;
  ccxtSpikePct: number;
  ccxtWindowSec: number;
  ccxtTimestamp: number;
  pionexFollowPct: number;
  pionexTimestamp: number;
  lagSec: number;
  spreadBps: number;
  takerFeeRoundTripPct: number;
  slippageEstPct: number;
  depthUsd: number;
  newsContext: string;
  missReason: string;
  was_profitable_opportunity: boolean;
  net_edge_percent: number;
  root_cause_of_miss: string;
  new_rule_for_memory: string;
  bypass_debate_recommended: boolean;
  ruleId: string | null;
  generatedBy: 'gemini' | 'deterministic';
  latencyMs: number;
}

export interface NewsDebateDecision {
  id: string;
  timestamp: number;
  timeFormatted: string;
  trigger: DualLoopTrigger;
  symbol: string;
  headline: string;
  newsSource: string;
  newsAgeSec: number;
  marketSnapshot: {
    price: number;
    volumeDelta5mPct: number;
    pionexSpreadBps: number;
    pionexDepthUsd: number;
    ccxtLeadVenue: CcxtVenueId | 'NONE';
    ccxtSpreadBps: number;
    lagSec: number;
  };
  bull: AgentBullOutput;
  bear: AgentBearOutput;
  judge: AgentJudgeOutput;
  totalLatencyMs: number;
  appliedLesson: AgentLessonRule | null;
  tradeSetup: DualLoopTradeSetup | null;
  executionRecord?: DualLoopPaperExecutionRecord;
  spokenSummary: string;
}

export interface MultiAgentDualLoopConfig {
  autoDebateOnNews: boolean;
  autoExecuteJudge: boolean;
  fastTrackGlobalArmed: boolean;
  minJudgeConfidence: number; // 0.50 .. 0.95
  maxRiskPctPerTrade: number; // 1 .. 10
  cooldownSecPerSymbol: number; // 30 .. 3600
  leadLagSpikeThresholdPct: number; // 0.15 .. 3.0
  leadLagWindowSec: number; // 5 .. 60
  maxPionexFollowPct: number; // 0.05 .. 1.0
  pionexTakerFeePct: number; // e.g. 0.10
  ccxtTakerFeePct: number; // e.g. 0.10
  slippageEstPct: number; // e.g. 0.06
  autoSpeakDebate: boolean;
}

export interface LeadLagWatcherStatus {
  running: boolean;
  activeVenues: CcxtVenueId[];
  venueErrors: Partial<Record<CcxtVenueId, string>>;
  lastPollAt: number | null;
  pollLatencyMs: number;
  pollCount: number;
  spotCount: number;
  perpCount: number;
}

export interface MultiAgentDualLoopState {
  latestDebate: NewsDebateDecision | null;
  debateHistory: NewsDebateDecision[];
  leadLagPairs: LeadLagPairSnapshot[];
  missedOpportunities: MissedOpportunityAudit[];
  lessons: AgentLessonRule[];
  executions: DualLoopPaperExecutionRecord[];
  config: MultiAgentDualLoopConfig;
  watcherStatus: LeadLagWatcherStatus;
}

// ============================================================================
// SPOTWARE cTRADER OPEN API v2.0 & DEDICATED PROP CHALLENGE LIVE METRICS
// ============================================================================

export type CtraderEnvironment = 'DEMO' | 'LIVE';
export type CtraderExecutionMode = 'SAFE_DISARMED' | 'LIVE_ARMED';
export type CtraderConnectionState =
  | 'DISCONNECTED'
  | 'AWAITING_OAUTH'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'ERROR';

export interface CtraderAccountSummary {
  ctidTraderAccountId: string;
  isLive: boolean;
  traderLogin: string;
  brokerName: string;
  depositAssetId: string;
  balance: number;
  leverage: number;
  accessRights: 'FULL_ACCESS' | 'CLOSE_ONLY' | 'NO_TRADING' | 'NO_LOGIN';
  isLimitedRisk: boolean;
  moneyDigits: number;
}

export interface CtraderOpenPosition {
  positionId: string;
  symbolId: string;
  symbolName: string;
  side: 'LONG' | 'SHORT';
  volumeUnits: number;
  volumeProtocolCents: number;
  lots: number;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  swap: number;
  commission: number;
  usedMargin: number;
  grossUnrealizedPnl: number;
  netUnrealizedPnl: number;
  openTimestamp: number;
  label?: string;
}

export interface CtraderDealRecord {
  dealId: string;
  orderId: string;
  positionId: string;
  symbolId: string;
  symbolName: string;
  side: 'LONG' | 'SHORT';
  volumeLots: number;
  entryPrice: number | null;
  executionPrice: number;
  grossProfit: number;
  swap: number;
  commission: number;
  netPnl: number;
  balanceAfter: number | null;
  executionTimestamp: number;
  isClosingDeal: boolean;
}

export interface CtraderEquityPoint {
  timestamp: number;
  balanceUsd: number;
  equityUsd: number;
  dailyFloorUsd: number;
  drawdownFloorUsd: number;
}

export interface CtraderSafetyAuditLog {
  id: string;
  timestamp: number;
  action: 'SIGNAL_EVAL' | 'ORDER_EXEC' | 'SAFETY_BLOCK' | 'EMERGENCY_FLATTEN' | 'SYNC' | 'ARM_TOGGLE' | 'CLOSE_POS';
  symbol: string;
  side?: 'LONG' | 'SHORT';
  passed: boolean;
  reason: string;
  detail: string;
}

export interface CtraderPropChallengeMetrics {
  phase: 1 | 2 | 3;
  utcDayKey: string;
  initialBalanceUsd: number;
  balanceUsd: number;
  equityUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  usedMarginUsd: number;
  freeMarginUsd: number;
  marginLevelPct: number | null;
  dayStartBalanceUsd: number;
  dayStartEquityUsd: number;
  dailyBaselineUsd: number;
  dailyFloorUsd: number;
  remainingDailyBufferUsd: number;
  dailyLossUsedPct: number;
  highWaterMarkUsd: number;
  drawdownFloorUsd: number;
  dynamicRiskShieldLocked: boolean;
  remainingMaxDdBufferUsd: number;
  maxDdUsedPct: number;
  phaseTargetUsd: number;
  targetProfitNeededUsd: number;
  currentProfitUsd: number;
  targetProgressPct: number;
  winRatePct: number;
  profitFactor: number;
  closedTradesCount: number;
  totalCommissionsUsd: number;
  totalSwapsUsd: number;
  tradingDaysCount: number;
  status: 'STANDBY' | 'ACTIVE' | 'TARGET_REACHED' | 'DAILY_GUARD_HALTED' | 'BREACHED';
}

export interface CtraderPropChallengeBinding {
  preset: PropFirmPreset;
  strategy: PropFirmStrategySnapshot;
  strategyId?: string;
  symbol: string;
  timeframe: TimeframeId;
  executionMode: CtraderExecutionMode;
  riskPerTradePct: number;
  maxConcurrentPositions: number;
  safetyDailyStopPct: number; // e.g. 80 = stop opening trades once 80% of daily allowance is used
  safetyMaxDdStopPct: number; // e.g. 85 = stop opening trades once 85% of total DD is used
  phase: 1 | 2 | 3;
  lastEvaluatedBarTime: number;
  lastSignalNote: string;
  lastTickAt: number;
  boundAt: number;
}

export interface CtraderPropStatusPayload {
  credentialsConfigured: boolean;
  oauthAuthorized: boolean;
  environment: CtraderEnvironment;
  callbackUrls: {
    dev: string;
    shared: string;
    active: string;
  };
  accounts: CtraderAccountSummary[];
  selectedAccountId: string | null;
  connectionState: CtraderConnectionState;
  lastSyncAt: number | null;
  lastError: string | null;
  binding: CtraderPropChallengeBinding | null;
  metrics: CtraderPropChallengeMetrics | null;
  openPositions: CtraderOpenPosition[];
  recentDeals: CtraderDealRecord[];
  equityHistory: CtraderEquityPoint[];
  auditLogs: CtraderSafetyAuditLog[];
  priorityIsolatedFromPaper: true;
}



