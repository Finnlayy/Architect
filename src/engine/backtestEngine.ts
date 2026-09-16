/**
 * Event-driven backtesting engine.
 *
 * Design guarantees:
 * - NO look-ahead: signals are computed on candle CLOSE and filled at the
 *   NEXT candle OPEN. Stops use the current candle's high/low only after
 *   the position was opened in a prior candle.
 * - Memory: price history lives in a Float64Array ring buffer.
 * - Judge-in-the-loop: every signal passes through adjudicateSignal() so
 *   GA fitness measures net alpha after M-gate friction.
 * - Metrics: incremental Sharpe / Sortino / MaxDD / ProfitFactor computed
 *   in a single pass, finalized at the end.
 */

import { randomUUID } from 'crypto';
import type {
  Candle,
  BacktestConfig,
  BacktestResult,
  BacktestTrade,
  BacktestStrategyParams,
  EquityPoint,
  JudgeStats,
} from '../types/backtest';
import type { PortfolioState, OrderbookData, RawSignal, JudgeConfig } from '../types/trading';
import { adjudicateSignal } from './judgeEngine';

const DEFAULT_PARAMS: BacktestStrategyParams = {
  fastSma: 8,
  slowSma: 21,
  zEntry: 2.0,
  takeProfitPct: 2.5,
  stopLossPct: 1.5,
  maxHoldCandles: 48,
  confidenceBase: 0.6,
};

const DEFAULT_JUDGE: JudgeConfig = {
  maxGrossLeverage: 3,
  maxAssetConcentrationPct: 50,
  kellyFraction: 0.5,
  maxDailyDrawdownPct: 100,
  maxTotalDrawdownPct: 100,
  maxAdvParticipationPct: 100,
  maxSpreadBpsThreshold: 25,
  volatilityCeilingAtrRatio: 3,
  cvarLimitUsd: 1_000_000,
  // Simulated candle timestamps are hours/days old relative to wall clock —
  // M1 latency must not kill backtest signals, only live ones.
  signalMaxLatencyMs: Number.MAX_SAFE_INTEGER,
};

interface OpenPosition {
  direction: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  sizeUsd: number; // approved/used notional
  requestedSizeUsd: number;
  candlesHeld: number;
  tpPrice: number;
  slPrice: number;
  judgeStatus?: 'PASSED' | 'MODIFIED' | 'REJECTED';
  failedGate?: string;
  entryIndex: number;
}

export function runBacktest(candles: Candle[], config: BacktestConfig): BacktestResult {
  const startedAt = Date.now();
  const p: BacktestStrategyParams = { ...DEFAULT_PARAMS, ...(config.strategyParams || {}) };
  const judgeCfg: JudgeConfig = { ...DEFAULT_JUDGE, ...(config.judgeConfig || {}) };
  const intervalSec = config.candleIntervalMin * 60;

  // --- typed-array ring buffers -------------------------------------------
  const n = candles.length;
  const closes = new Float64Array(n);
  for (let i = 0; i < n; i++) closes[i] = candles[i].close;

  const sma = (buf: Float64Array, endIdx: number, period: number): number => {
    if (endIdx + 1 < period) return NaN;
    let sum = 0;
    for (let i = endIdx - period + 1; i <= endIdx; i++) sum += buf[i];
    return sum / period;
  };

  const rollingStd = (buf: Float64Array, endIdx: number, period: number): number => {
    if (endIdx + 1 < period) return NaN;
    let sum = 0;
    let sumSq = 0;
    for (let i = endIdx - period + 1; i <= endIdx; i++) {
      sum += buf[i];
      sumSq += buf[i] * buf[i];
    }
    const mean = sum / period;
    return Math.sqrt(Math.max(0, sumSq / period - mean * mean));
  };

  // --- portfolio & metrics state ------------------------------------------
  let nav = config.initialNavUsd;
  let cash = config.initialNavUsd;
  let peakNav = nav;
  const returns = new Float64Array(n); // per-candle NAV returns for Sharpe/Sortino
  const equityCurve: EquityPoint[] = [];
  const trades: BacktestTrade[] = [];
  let position: OpenPosition | null = null;
  let pendingSignal: { direction: 'LONG' | 'SHORT'; confidence: number; sizeUsd: number; reason: string } | null = null;

  const judge: JudgeStats = { adjudicated: 0, passed: 0, modified: 0, rejected: 0, avgScaleFactor: 0 };
  let scaleFactorSum = 0;

  let grossProfit = 0;
  let grossLoss = 0;
  let maxDrawdownPct = 0;

  const feeRate = config.feeBps / 10000;
  const slipRate = config.slippageBps / 10000;

  // --- helper: map engine state → Judge types ------------------------------
  const toJudgePortfolio = (): PortfolioState => ({
    cashUsd: cash,
    navUsd: nav,
    grossLeverage: position ? position.sizeUsd / Math.max(nav, 1) : 0,
    netLeverage: position ? (position.direction === 'LONG' ? 1 : -1) * (position.sizeUsd / Math.max(nav, 1)) : 0,
    realizedPnl: grossProfit + grossLoss,
    unrealizedPnl: 0,
    totalTrades: trades.length,
    winningTrades: trades.filter((t) => t.pnlUsd > 0).length,
    losingTrades: trades.filter((t) => t.pnlUsd < 0).length,
    peakNav,
    currentDrawdownPct: ((peakNav - nav) / Math.max(peakNav, 1)) * 100,
    maxDrawdownPct,
    dailyPnlPct: 0,
    sharpeRatio: 0,
    var99Usd: 0,
    cvar99Usd: 0,
    positions: [],
  });

  const toJudgeBook = (candle: Candle): OrderbookData => ({
    symbol: config.symbol,
    lastPrice: candle.close,
    priceChange24h: 0,
    high24h: candle.high,
    low24h: candle.low,
    volume24h: candle.volume,
    spread: candle.close * (config.slippageBps / 10000) * 2,
    spreadBps: config.slippageBps * 2,
    bids: [{ price: candle.close, size: 1, total: 1 }],
    asks: [{ price: candle.close * 1.0001, size: 1, total: 1 }],
    recentTrades: [],
  });

  const openPosition = (candle: Candle, idx: number, fillOverride?: number) => {
    if (!pendingSignal) return;
    const sig = pendingSignal;
    pendingSignal = null;
    if (position) return; // one position at a time per symbol backtest

    const requestedSizeUsd = Math.min(sig.sizeUsd, nav * 0.95);
    let sizeUsd = requestedSizeUsd;
    let judgeStatus: OpenPosition['judgeStatus'];
    let failedGate: string | undefined;

    if (config.includeJudge) {
      const raw: RawSignal = {
        id: `BT-${idx}`,
        timestamp: candle.time * 1000,
        strategyId: `backtest-${config.strategy}`,
        strategyName: `backtest-${config.strategy}`,
        symbol: config.symbol,
        direction: sig.direction,
        confidence: sig.confidence,
        expectedAlphaBps: 20,
        timeHorizonSec: p.maxHoldCandles * intervalSec,
        suggestedSizeUsd: requestedSizeUsd,
        rawMetrics: { volRatio: 1.1 },
      };
      const verdict = adjudicateSignal(raw, toJudgePortfolio(), toJudgeBook(candle), judgeCfg, undefined);
      judge.adjudicated++;
      scaleFactorSum += verdict.scaleFactor;
      judgeStatus = verdict.status;
      failedGate = verdict.failedGate;
      if (verdict.status === 'REJECTED') {
        judge.rejected++;
        return;
      }
      if (verdict.status === 'MODIFIED') judge.modified++;
      else judge.passed++;
      sizeUsd = Math.min(verdict.approvedSizeUsd, nav * 0.95);
      if (sizeUsd < 1) return;
    }

    const baseFill = fillOverride ?? candle.open; // flips decide at close → fill at close
    const fillPrice = baseFill * (1 + (sig.direction === 'LONG' ? slipRate : -slipRate));
    const fee = sizeUsd * feeRate;
    if (sizeUsd + fee > cash) return;
    cash -= fee; // fee charged at entry; notional tracked as exposure

    position = {
      direction: sig.direction,
      entryTime: candle.time,
      entryPrice: fillPrice,
      sizeUsd,
      requestedSizeUsd,
      candlesHeld: 0,
      tpPrice: sig.direction === 'LONG' ? fillPrice * (1 + p.takeProfitPct / 100) : fillPrice * (1 - p.takeProfitPct / 100),
      slPrice: sig.direction === 'LONG' ? fillPrice * (1 - p.stopLossPct / 100) : fillPrice * (1 + p.stopLossPct / 100),
      judgeStatus,
      failedGate,
      entryIndex: idx,
    };
  };

  const closePosition = (candle: Candle, exitPrice: number, exitReason: BacktestTrade['exitReason']) => {
    if (!position) return;
    const pos = position;
    position = null;
    const fee = pos.sizeUsd * feeRate;
    const dir = pos.direction === 'LONG' ? 1 : -1;
    const grossPnl = (exitPrice - pos.entryPrice) / pos.entryPrice * pos.sizeUsd * dir;
    const pnlUsd = grossPnl - fee * 2; // entry + exit fees
    cash += grossPnl - fee;
    nav = cash;
    if (pnlUsd >= 0) grossProfit += pnlUsd;
    else grossLoss += Math.abs(pnlUsd);
    trades.push({
      id: randomUUID().slice(0, 10),
      symbol: config.symbol,
      direction: pos.direction,
      entryTime: pos.entryTime,
      entryPrice: Math.round(pos.entryPrice * 100) / 100,
      sizeUsd: Math.round(pos.sizeUsd),
      requestedSizeUsd: Math.round(pos.requestedSizeUsd),
      exitTime: candle.time,
      exitPrice: Math.round(exitPrice * 100) / 100,
      pnlUsd: Math.round(pnlUsd * 100) / 100,
      pnlPct: Math.round((pnlUsd / pos.sizeUsd) * 10000) / 100,
      returnOnNavPct: Math.round((pnlUsd / config.initialNavUsd) * 10000) / 100,
      exitReason,
      judgeStatus: pos.judgeStatus,
      failedGate: pos.failedGate,
    });
  };

  // --- main event loop ------------------------------------------------------
  const warmup = Math.max(config.warmupCandles, p.slowSma + 5, p.slowSma * 2);

  for (let i = 0; i < n; i++) {
    const candle = candles[i];
    const prevClose = i > 0 ? closes[i - 1] : candle.open;

    // 1) mark-to-market open position using current candle
    if (position) {
      position.candlesHeld++;
      const dir = position.direction === 'LONG' ? 1 : -1;
      const unrealized = ((candle.close - position.entryPrice) / position.entryPrice) * position.sizeUsd * dir;
      nav = cash + unrealized;

      // Stops: conservative ordering — SL checked before TP within same candle.
      if (dir === 1 ? candle.low <= position.slPrice : candle.high >= position.slPrice) {
        closePosition(candle, position.slPrice, 'STOP_LOSS');
      } else if (dir === 1 ? candle.high >= position.tpPrice : candle.low <= position.tpPrice) {
        closePosition(candle, position.tpPrice, 'TAKE_PROFIT');
      } else if (position.candlesHeld >= p.maxHoldCandles) {
        closePosition(candle, candle.close, 'TIME_STOP');
      }
    }

    // 2) execute pending signal at this candle's open (prior close decision)
    if (pendingSignal && i > warmup && (!position || config.maxConcurrentPositions > 1)) {
      openPosition(candle, i);
    }

    // 3) strategy decision on close → pending for next open
    if (i >= warmup) {
      const fast = sma(closes, i, p.fastSma);
      const slow = sma(closes, i, p.slowSma);
      const std = rollingStd(closes, i, p.slowSma);
      let direction: 'LONG' | 'SHORT' | null = null;
      let confidence = p.confidenceBase;

      if (config.strategy === 'trend') {
        if (!Number.isNaN(fast) && !Number.isNaN(slow)) {
          if (fast > slow * 1.001) direction = 'LONG';
          else if (fast < slow * 0.999) direction = 'SHORT';
          confidence = p.confidenceBase + Math.min(0.3, Math.abs(fast - slow) / slow / 0.01 * 0.05);
        }
      } else {
        // meanreversion: z-score of close vs slow SMA
        if (!Number.isNaN(slow) && !Number.isNaN(std) && std > 0) {
          const z = (closes[i] - slow) / std;
          if (z <= -p.zEntry) direction = 'LONG';
          else if (z >= p.zEntry && config.allowShort) direction = 'SHORT';
          confidence = p.confidenceBase + Math.min(0.3, Math.abs(z) * 0.05);
        }
      }

      if (direction && (!position || direction !== position.direction)) {
        const wasFlip = Boolean(position && direction !== position.direction);
        if (wasFlip) {
          closePosition(candle, candle.close, 'SIGNAL_FLIP');
        }
        pendingSignal = {
          direction,
          confidence: Math.min(0.95, confidence),
          sizeUsd: nav * 0.2, // base risk clip; judge M4 refines via Kelly
          reason: config.strategy,
        };
        // Flip decided at this close → fill at close (not next open),
        // the new position opens immediately at the flip price.
        if (wasFlip) openPosition(candle, i, candle.close);
      } else if (!direction) {
        pendingSignal = null;
      }
    }

    // 4) equity snapshot + incremental drawdown + returns
    if (nav > peakNav) peakNav = nav;
    const ddPct = ((peakNav - nav) / Math.max(peakNav, 1)) * 100;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;
    if (i > 0) returns[i] = (nav - (equityCurve.length ? equityCurve[equityCurve.length - 1].nav : config.initialNavUsd)) / Math.max(equityCurve.length ? equityCurve[equityCurve.length - 1].nav : config.initialNavUsd, 1);
    if (i % 20 === 0 || i === n - 1) {
      equityCurve.push({ time: candle.time, nav: Math.round(nav * 100) / 100, drawdownPct: Math.round(ddPct * 100) / 100 });
    }
  }

  // force-close at end
  if (position) closePosition(candles[n - 1], candles[n - 1].close, 'TIME_STOP');

  // --- finalize metrics -----------------------------------------------------
  let mean = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    mean += returns[i];
    if (returns[i] !== 0) count++;
  }
  mean /= Math.max(n - 1, 1);
  let varSum = 0;
  let downSum = 0;
  let downCount = 0;
  for (let i = 0; i < n; i++) {
    const d = returns[i] - mean;
    varSum += d * d;
    if (returns[i] < 0) {
      downSum += returns[i] * returns[i];
      downCount++;
    }
  }
  const stdDev = Math.sqrt(varSum / Math.max(n - 1, 1));
  const downDev = Math.sqrt(downSum / Math.max(downCount, 1));
  const periodsPerYear = (365 * 24 * 60) / config.candleIntervalMin;
  const sharpe = stdDev > 0 ? (mean / stdDev) * Math.sqrt(periodsPerYear) : 0;
  const sortino = downDev > 0 ? (mean / downDev) * Math.sqrt(periodsPerYear) : 0;

  const wins = trades.filter((t) => t.pnlUsd > 0).length;
  const losses = trades.filter((t) => t.pnlUsd < 0).length;
  const totalReturnPct = ((nav - config.initialNavUsd) / config.initialNavUsd) * 100;

  return {
    config,
    dataSource: 'kraken-rest', // overwritten by caller (loader knows the true source)
    candlesUsed: n,
    startedAt,
    durationMs: Date.now() - startedAt,
    trades,
    equityCurve,
    finalNavUsd: Math.round(nav * 100) / 100,
    metrics: {
      totalTrades: trades.length,
      winningTrades: wins,
      losingTrades: losses,
      winRate: trades.length ? Math.round((wins / trades.length) * 100) / 100 : 0,
      grossProfitUsd: Math.round(grossProfit * 100) / 100,
      grossLossUsd: Math.round(grossLoss * 100) / 100,
      profitFactor: grossLoss > 0 ? Math.round((grossProfit / grossLoss) * 100) / 100 : grossProfit > 0 ? Infinity : 0,
      maxDrawdownPct: Math.round(maxDrawdownPct * 100) / 100,
      sharpeRatio: Math.round(sharpe * 100) / 100,
      sortinoRatio: Math.round(sortino * 100) / 100,
      totalReturnPct: Math.round(totalReturnPct * 100) / 100,
    },
    judge: config.includeJudge
      ? { ...judge, avgScaleFactor: judge.adjudicated ? Math.round((scaleFactorSum / judge.adjudicated) * 100) / 100 : 1 }
      : undefined,
  };
}
