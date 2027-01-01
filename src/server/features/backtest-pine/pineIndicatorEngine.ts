import { runMonteCarloDrawdown } from '../../../engine/quantStrategyEngine.ts';
import type {
  BacktestPerformanceMetrics,
  BacktestTrade,
  DataProviderId,
  EquityCurvePoint,
  OHLCVCandle,
  PineIndicatorSignalMapping,
  PipelineLogEvent,
  StrategyDefinition,
} from '../../../types/terminal.ts';

export interface IndicatorPlotSeries {
  title: string;
  options: Record<string, any>;
  points: Array<{ time: number; value: number | boolean; color?: string }>;
}

const MIN_FEE_PCT = 0.04; // 4 bps minimum realistic exchange fee

const LONG_ENTRY_PATTERNS = [
  /\b(entry[_ -]?long|long[_ -]?entry|long[_ -]?signal|buy[_ -]?signal|bull[_ -]?entry|bull[_ -]?signal)\b/i,
  /^(long|buy|entry_long|go_long|sig_long)$/i,
];

const SHORT_ENTRY_PATTERNS = [
  /\b(entry[_ -]?short|short[_ -]?entry|short[_ -]?signal|sell[_ -]?signal|bear[_ -]?entry|bear[_ -]?signal)\b/i,
  /^(short|sell|entry_short|go_short|sig_short)$/i,
];

const EXIT_LONG_PATTERNS = [/\b(exit[_ -]?long|close[_ -]?long|long[_ -]?exit|tp[_ -]?long|sl[_ -]?long)\b/i];
const EXIT_SHORT_PATTERNS = [/\b(exit[_ -]?short|close[_ -]?short|short[_ -]?exit|tp[_ -]?short|sl[_ -]?short)\b/i];

const round = (v: number, digits = 4) => Number((Number.isFinite(v) ? v : 0).toFixed(digits));

export function extractAvailablePlotNames(plots: IndicatorPlotSeries[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const p of plots) {
    const title = String(p.title || '').trim();
    if (!title || title.startsWith('__') || seen.has(title)) continue;
    seen.add(title);
    names.push(title);
  }
  return names;
}

function matchByPatterns(names: string[], patterns: RegExp[], exclude?: RegExp): string | undefined {
  for (const pat of patterns) {
    const found = names.find((n) => pat.test(n) && (!exclude || !exclude.test(n)));
    if (found) return found;
  }
  return undefined;
}

export function resolveIndicatorSignalMapping(
  availablePlots: string[],
  explicit?: PineIndicatorSignalMapping
): PineIndicatorSignalMapping | null {
  const valid = new Set(availablePlots);
  const pickExplicit = (name?: string) => (name && valid.has(name) ? name : undefined);

  const hasExplicitAny = Boolean(
    explicit?.longPlot || explicit?.shortPlot || explicit?.exitLongPlot || explicit?.exitShortPlot
  );

  const longPlot = hasExplicitAny
    ? pickExplicit(explicit?.longPlot)
    : matchByPatterns(availablePlots, LONG_ENTRY_PATTERNS, /\b(exit|close|stop|sl|tp)\b/i);

  const shortPlot = hasExplicitAny
    ? pickExplicit(explicit?.shortPlot)
    : matchByPatterns(availablePlots, SHORT_ENTRY_PATTERNS, /\b(exit|close|stop|sl|tp)\b/i);

  const exitLongPlot = hasExplicitAny
    ? pickExplicit(explicit?.exitLongPlot)
    : matchByPatterns(availablePlots, EXIT_LONG_PATTERNS);

  const exitShortPlot = hasExplicitAny
    ? pickExplicit(explicit?.exitShortPlot)
    : matchByPatterns(availablePlots, EXIT_SHORT_PATTERNS);

  if (!longPlot && !shortPlot) return null;
  return {
    ...(longPlot ? { longPlot } : {}),
    ...(shortPlot ? { shortPlot } : {}),
    ...(exitLongPlot ? { exitLongPlot } : {}),
    ...(exitShortPlot ? { exitShortPlot } : {}),
  };
}

function computeAtrSeries(candles: OHLCVCandle[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(0);
  if (!candles.length) return out;
  let trSum = 0;
  let atr = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    if (i < period) {
      trSum += tr;
      atr = trSum / (i + 1);
    } else {
      atr = (atr * (period - 1) + tr) / period;
    }
    out[i] = atr > 0 ? atr : Math.max(c.close * 0.005, 1e-6);
  }
  return out;
}

function buildTriggerSet(plots: IndicatorPlotSeries[], title?: string): Set<number> {
  const triggers = new Set<number>();
  if (!title) return triggers;
  for (const p of plots) {
    if (String(p.title || '').trim() !== title) continue;
    for (const pt of p.points) {
      if (pt.value === true || (typeof pt.value === 'number' && Number.isFinite(pt.value) && pt.value > 0)) {
        triggers.add(pt.time);
      }
    }
  }
  return triggers;
}

interface OpenSimPos {
  side: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  quantity: number;
  notionalUsd: number;
  sizePctEquity: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
  riskUsd: number;
  mfePct: number;
  maePct: number;
  slot: number;
  triggerLabel: string;
}

export function simulateIndicatorSignalBacktest(
  strategy: StrategyDefinition,
  candles: OHLCVCandle[],
  plots: IndicatorPlotSeries[],
  mapping: PineIndicatorSignalMapping,
  provider: DataProviderId,
  symbol: string
): {
  trades: BacktestTrade[];
  pipelineEvents: PipelineLogEvent[];
  equityCurve: EquityCurvePoint[];
  metrics: BacktestPerformanceMetrics;
} {
  const initialCapital = Math.max(10, Number(strategy.initialCapital) || 100);
  const feeRate = Math.max(MIN_FEE_PCT, Number(strategy.feePct) || 0.05) / 100;
  const slipRate = Math.max(0, Number(strategy.slippageBps) || 2) / 10_000;
  const slAtrMult = Math.max(0.25, Number(strategy.slAtrMult) || 1.8);
  const tpRMultiple = Math.max(0.5, Number(strategy.tpRMultiple) || 2.5);
  const riskPct = Math.max(0.25, Math.min(25, Number(strategy.riskPerTradePct) || 2)) / 100;
  const leverage = Math.max(1, Math.min(50, Number(strategy.leverage) || 5));
  const maxConcurrent = Math.max(1, Math.min(20, Math.round(Number(strategy.maxConcurrentTrades) || 1)));
  const slFirstStrict = strategy.advanced?.slFirstStrictMode !== false;
  const allowLong = strategy.direction !== 'SHORT';
  const allowShort = strategy.direction !== 'LONG';

  const longTriggers = buildTriggerSet(plots, mapping.longPlot);
  const shortTriggers = buildTriggerSet(plots, mapping.shortPlot);
  const exitLongTriggers = buildTriggerSet(plots, mapping.exitLongPlot);
  const exitShortTriggers = buildTriggerSet(plots, mapping.exitShortPlot);
  const atr = computeAtrSeries(candles, 14);

  let cashEquity = initialCapital;
  let peakEquity = initialCapital;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let peakConcurrent = 0;
  let filteredByCap = 0;

  const openPositions: OpenSimPos[] = [];
  const closedTrades: BacktestTrade[] = [];
  const equityCurve: EquityCurvePoint[] = [];
  const exitDistribution = { TP: 0, SL: 0, TRAIL: 0, EARLY_OPP: 0, END_OF_DATA: 0, SIGNAL: 0 };

  let pendingEntry: { side: 'LONG' | 'SHORT'; triggerLabel: string; signalAtr: number } | null = null;
  let pendingExitLong = false;
  let pendingExitShort = false;

  const closePosition = (
    pos: OpenSimPos,
    rawExitPrice: number,
    exitTime: number,
    exitReason: BacktestTrade['exitReason'],
    detail: string
  ) => {
    const dir = pos.side === 'LONG' ? 1 : -1;
    const fillExit = pos.side === 'LONG' ? rawExitPrice * (1 - slipRate) : rawExitPrice * (1 + slipRate);
    const exitSlipUsd = Math.abs(fillExit - rawExitPrice) * pos.quantity;
    const exitFeeUsd = fillExit * pos.quantity * feeRate;
    const grossPnl = (fillExit - pos.entryPrice) * pos.quantity * dir;
    const totalFee = pos.entryFeeUsd + exitFeeUsd;
    const netPnl = grossPnl - totalFee;
    cashEquity += netPnl;

    const tradeNumber = closedTrades.length + 1;
    exitDistribution[exitReason] = (exitDistribution[exitReason] || 0) + 1;

    closedTrades.push({
      id: `PINE-IND-${tradeNumber}-${pos.entryTime}`,
      tradeNumber,
      symbol,
      provider,
      side: pos.side,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: round(pos.entryPrice, 6),
      exitPrice: round(fillExit, 6),
      stopLossPrice: round(pos.stopLossPrice, 6),
      takeProfitPrice: round(pos.takeProfitPrice, 6),
      quantity: round(pos.quantity, 6),
      notionalUsd: round(pos.notionalUsd, 2),
      sizePctEquity: round(pos.sizePctEquity, 2),
      grossPnlUsd: round(grossPnl, 4),
      feeUsd: round(totalFee, 4),
      slippageUsd: round(pos.entrySlippageUsd + exitSlipUsd, 4),
      netPnlUsd: round(netPnl, 4),
      returnPct: pos.notionalUsd > 0 ? round((netPnl / pos.notionalUsd) * 100, 2) : 0,
      rMultiple: pos.riskUsd > 0 ? round(netPnl / pos.riskUsd, 2) : 0,
      mfePct: round(pos.mfePct, 2),
      maePct: round(pos.maePct, 2),
      exitReason,
      reasonDetail: `${pos.triggerLabel} → ${detail}`,
      cosPhiAtEntry: 0,
      concurrentSlot: pos.slot,
    });
  };

  for (let i = 0; i < candles.length; i++) {
    const bar = candles[i];

    // 1. Execute pending signal exits at current bar open (no lookahead)
    if (pendingExitLong || pendingExitShort) {
      for (let k = openPositions.length - 1; k >= 0; k--) {
        const pos = openPositions[k];
        if (pos.side === 'LONG' && pendingExitLong) {
          closePosition(pos, bar.open, bar.time, 'SIGNAL', mapping.exitLongPlot || 'Exit Long');
          openPositions.splice(k, 1);
        } else if (pos.side === 'SHORT' && pendingExitShort) {
          closePosition(pos, bar.open, bar.time, 'SIGNAL', mapping.exitShortPlot || 'Exit Short');
          openPositions.splice(k, 1);
        }
      }
      pendingExitLong = false;
      pendingExitShort = false;
    }

    // 2. Execute pending entry signal at current bar open (no lookahead)
    if (pendingEntry) {
      const { side, triggerLabel, signalAtr } = pendingEntry;
      pendingEntry = null;

      // Close opposite open positions on opposite signal
      for (let k = openPositions.length - 1; k >= 0; k--) {
        if (openPositions[k].side !== side) {
          closePosition(openPositions[k], bar.open, bar.time, 'EARLY_OPP', `Gegensignal ${triggerLabel}`);
          openPositions.splice(k, 1);
        }
      }

      if (openPositions.length >= maxConcurrent) {
        filteredByCap++;
      } else if (cashEquity > 1 && bar.open > 0) {
        const fillEntry = side === 'LONG' ? bar.open * (1 + slipRate) : bar.open * (1 - slipRate);
        const stopDist = Math.max(signalAtr * slAtrMult, fillEntry * 0.0025);
        const stopLossPrice = side === 'LONG' ? Math.max(1e-8, fillEntry - stopDist) : fillEntry + stopDist;
        const takeProfitPrice =
          side === 'LONG' ? fillEntry + stopDist * tpRMultiple : Math.max(1e-8, fillEntry - stopDist * tpRMultiple);

        const targetRiskUsd = Math.max(0.5, cashEquity * riskPct);
        const riskQty = targetRiskUsd / stopDist;
        const maxNotional = cashEquity * leverage * 0.95;
        const cappedNotional = Math.min(riskQty * fillEntry, maxNotional);
        const quantity = cappedNotional / fillEntry;

        if (quantity > 0 && cappedNotional >= 1) {
          openPositions.push({
            side,
            entryTime: bar.time,
            entryPrice: fillEntry,
            stopLossPrice,
            takeProfitPrice,
            quantity,
            notionalUsd: cappedNotional,
            sizePctEquity: (cappedNotional / Math.max(1e-9, cashEquity)) * 100,
            entryFeeUsd: cappedNotional * feeRate,
            entrySlippageUsd: Math.abs(fillEntry - bar.open) * quantity,
            riskUsd: quantity * stopDist,
            mfePct: 0,
            maePct: 0,
            slot: openPositions.length + 1,
            triggerLabel,
          });
        }
      }
    }

    // 3. Evaluate intrabar SL/TP collisions on all open positions
    for (let k = openPositions.length - 1; k >= 0; k--) {
      const pos = openPositions[k];
      const isLong = pos.side === 'LONG';
      const fav = Math.max(
        0,
        ((isLong ? bar.high - pos.entryPrice : pos.entryPrice - bar.low) / pos.entryPrice) * 100
      );
      const adv = Math.max(
        0,
        ((isLong ? pos.entryPrice - bar.low : bar.high - pos.entryPrice) / pos.entryPrice) * 100
      );
      pos.mfePct = Math.max(pos.mfePct, fav);
      pos.maePct = Math.max(pos.maePct, adv);

      const hitSl = isLong ? bar.low <= pos.stopLossPrice : bar.high >= pos.stopLossPrice;
      const hitTp = isLong ? bar.high >= pos.takeProfitPrice : bar.low <= pos.takeProfitPrice;

      if (hitSl && hitTp) {
        if (slFirstStrict) {
          closePosition(pos, pos.stopLossPrice, bar.time, 'SL', 'SL-First Intrabar');
        } else {
          closePosition(pos, pos.takeProfitPrice, bar.time, 'TP', 'TP Intrabar');
        }
        openPositions.splice(k, 1);
      } else if (hitSl) {
        closePosition(pos, pos.stopLossPrice, bar.time, 'SL', 'Stop Loss');
        openPositions.splice(k, 1);
      } else if (hitTp) {
        closePosition(pos, pos.takeProfitPrice, bar.time, 'TP', 'Take Profit');
        openPositions.splice(k, 1);
      }
    }

    // 4. Mark-to-market equity point
    let unrealized = 0;
    for (const pos of openPositions) {
      const dir = pos.side === 'LONG' ? 1 : -1;
      unrealized += (bar.close - pos.entryPrice) * pos.quantity * dir - pos.entryFeeUsd;
    }
    const equity = cashEquity + unrealized;
    peakEquity = Math.max(peakEquity, equity);
    const ddUsd = peakEquity - equity;
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    maxDdUsd = Math.max(maxDdUsd, ddUsd);
    maxDdPct = Math.max(maxDdPct, ddPct);
    peakConcurrent = Math.max(peakConcurrent, openPositions.length);

    equityCurve.push({
      time: bar.time,
      equity: round(equity),
      drawdownPct: round(ddPct, 2),
      drawdownUsd: round(ddUsd),
      shadowEquity: initialCapital,
      openTradesCount: openPositions.length,
      price: bar.close,
    });

    // 5. Queue signals generated on bar close for next bar open
    if (i < candles.length - 1) {
      if (exitLongTriggers.has(bar.time)) pendingExitLong = true;
      if (exitShortTriggers.has(bar.time)) pendingExitShort = true;

      const isLongSig = allowLong && longTriggers.has(bar.time);
      const isShortSig = allowShort && shortTriggers.has(bar.time);
      if (isLongSig && !isShortSig) {
        pendingEntry = { side: 'LONG', triggerLabel: mapping.longPlot || 'Long Signal', signalAtr: atr[i] };
      } else if (isShortSig && !isLongSig) {
        pendingEntry = { side: 'SHORT', triggerLabel: mapping.shortPlot || 'Short Signal', signalAtr: atr[i] };
      }
    }
  }

  // Close remaining open positions at end of dataset
  const lastBar = candles[candles.length - 1];
  if (lastBar) {
    for (const pos of openPositions) {
      closePosition(pos, lastBar.close, lastBar.time, 'END_OF_DATA', 'Ende Zeitraum');
    }
  }

  const closed = closedTrades.filter((t) => t.exitReason !== 'END_OF_DATA');
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const wins = closed.filter((t) => t.netPnlUsd > 0);
  const losses = closed.filter((t) => t.netPnlUsd <= 0);
  const grossProfit = sum(wins.map((t) => t.netPnlUsd));
  const grossLoss = Math.abs(sum(losses.map((t) => t.netPnlUsd)));
  const finalEquity = equityCurve[equityCurve.length - 1]?.equity ?? initialCapital;
  const net = finalEquity - initialCapital;
  const notional = sum(closed.map((t) => t.notionalUsd));
  const returns = closed.map((t) => t.returnPct);
  const mean = returns.length ? sum(returns) / returns.length : 0;
  const std = returns.length > 1 ? Math.sqrt(sum(returns.map((r) => (r - mean) ** 2)) / (returns.length - 1)) : 0;
  const downside =
    returns.length > 1 ? Math.sqrt(sum(returns.filter((r) => r < 0).map((r) => r * r)) / returns.length) : 0;
  const scale = Math.sqrt(Math.min(252, returns.length));
  const mc = runMonteCarloDrawdown(closed.map((t) => t.netPnlUsd), initialCapital, 10_000);

  const metrics: BacktestPerformanceMetrics = {
    initialCapital,
    finalEquity: round(finalEquity),
    netProfitUsd: round(net),
    netReturnPct: round((net / Math.max(1e-9, initialCapital)) * 100, 2),
    grossProfitUsd: round(grossProfit),
    grossLossUsd: round(grossLoss),
    totalFeesUsd: round(sum(closedTrades.map((t) => t.feeUsd))),
    profitFactor: round(grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0, 2),
    totalTrades: closed.length,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRatePct: closed.length ? round((wins.length / closed.length) * 100, 1) : 0,
    avgWinUsd: wins.length ? round(grossProfit / wins.length) : 0,
    avgLossUsd: losses.length ? round(-grossLoss / losses.length) : 0,
    expectancyUsd: closed.length ? round((grossProfit - grossLoss) / closed.length) : 0,
    sharpeRatio: std > 1e-6 ? round((mean / std) * scale, 2) : 0,
    sortinoRatio: downside > 1e-6 ? round((mean / downside) * scale, 2) : 0,
    tradeQualityMuSigma: std > 1e-6 ? round(mean / std, 2) : 0,
    maxDrawdownPct: round(maxDdPct, 2),
    maxDrawdownUsd: round(maxDdUsd),
    recoveryFactor: maxDdUsd > 0 ? round(net / maxDdUsd, 2) : 0,
    avgMfePct: closed.length ? round(sum(closed.map((t) => t.mfePct)) / closed.length, 2) : 0,
    avgMaePct: closed.length ? round(sum(closed.map((t) => t.maePct)) / closed.length, 2) : 0,
    peakConcurrentTrades: peakConcurrent,
    maxConcurrentLimit: maxConcurrent,
    filteredSignalsCount: filteredByCap,
    filteredByMax20Cap: filteredByCap,
    filteredByCosPhiChop: 0,
    profitEfficiencyRatio: notional > 0 ? round((net / notional) * 100, 3) : 0,
    totalNotionalTradedUsd: round(notional, 2),
    monteCarloP50DrawdownPct: mc.p50Pct,
    monteCarloP95DrawdownPct: mc.p95Pct,
    monteCarloP99DrawdownPct: mc.p99Pct,
    monteCarloP95DrawdownUsd: mc.p95Usd,
    monteCarloRuns: mc.runsExecuted,
    monteCarloHistogram: mc.histogram,
    slFirstStrictUsed: slFirstStrict,
    exitDistribution,
  };

  const pipelineEvents: PipelineLogEvent[] = closedTrades
    .flatMap((t): PipelineLogEvent[] => {
      const base = {
        symbol,
        side: t.side,
        sizePctEquity: t.sizePctEquity,
        stage: 'EXECUTOR' as const,
        activeSlots: t.concurrentSlot,
      };
      const enter: PipelineLogEvent = {
        ...base,
        id: `EVT-IN-${t.id}`,
        timestamp: t.entryTime,
        action: 'ENTER',
        price: t.entryPrice,
        reason: t.reasonDetail,
      };
      if (t.exitReason === 'END_OF_DATA') return [enter];
      return [
        enter,
        {
          ...base,
          id: `EVT-OUT-${t.id}`,
          timestamp: t.exitTime,
          action: 'EXIT',
          price: t.exitPrice,
          pnlUsd: t.netPnlUsd,
          returnPct: t.returnPct,
          reason: t.reasonDetail,
        },
      ];
    })
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 120);

  return {
    trades: closedTrades.reverse(),
    pipelineEvents,
    equityCurve,
    metrics,
  };
}
