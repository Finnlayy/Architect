/**
 * Backtesting domain models — strict, zero-`any` types for the event-driven
 * simulation engine, candle feeds, strategies and the incremental metrics
 * pipeline.
 */

export interface Candle {
  time: number; // epoch seconds (candle open)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type BacktestStrategyId = 'trend' | 'meanreversion';

export type BacktestDataSource = 'kraken-rest' | 'synthetic-gbm';

/** Exit conditions are strategy parameters (part of the GA genome later). */
export interface BacktestStrategyParams {
  fastSma: number;
  slowSma: number;
  zEntry: number; // mean-reversion entry threshold (std devs)
  takeProfitPct: number; // e.g. 2.5 = +2.5%
  stopLossPct: number; // e.g. 1.5 = -1.5%
  maxHoldCandles: number; // time stop
  confidenceBase: number; // 0..1 baseline confidence for judge sizing
}

export interface BacktestConfig {
  symbol: string; // canonical 'BTC/USD'
  strategy: BacktestStrategyId;
  strategyParams: Partial<BacktestStrategyParams>;
  candleIntervalMin: 15 | 60 | 240 | 1440;
  startTime?: number; // epoch sec
  endTime?: number; // epoch sec
  initialNavUsd: number;
  feeBps: number; // round-turn fee assumption
  slippageBps: number; // applied on fills
  allowShort: boolean;
  maxConcurrentPositions: number;
  warmupCandles: number;
  /** Route every signal through the M8 judge gates (deterministic, sync). */
  includeJudge: boolean;
  judgeConfig?: Partial<import('./trading').JudgeConfig>;
}

export interface BacktestTrade {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  sizeUsd: number; // post-judge approved size
  requestedSizeUsd: number; // pre-judge
  exitTime: number;
  exitPrice: number;
  pnlUsd: number;
  pnlPct: number; // on sizeUsd
  returnOnNavPct: number; // contribution to NAV
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'TIME_STOP' | 'SIGNAL_FLIP';
  judgeStatus?: 'PASSED' | 'MODIFIED' | 'REJECTED';
  failedGate?: string;
}

export interface EquityPoint {
  time: number;
  nav: number;
  drawdownPct: number;
}

export interface BacktestMetrics {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  profitFactor: number; // grossProfit / |grossLoss|
  maxDrawdownPct: number;
  sharpeRatio: number; // annualized, per-candle returns
  sortinoRatio: number; // downside deviation only
  totalReturnPct: number;
  cagrPct?: number;
}

export interface JudgeStats {
  adjudicated: number;
  passed: number;
  modified: number;
  rejected: number;
  avgScaleFactor: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  dataSource: BacktestDataSource;
  candlesUsed: number;
  startedAt: number;
  durationMs: number;
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  finalNavUsd: number;
  metrics: BacktestMetrics;
  judge?: JudgeStats;
}
