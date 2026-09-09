import { WorkerBotData, OrderbookData } from '../types/trading';
import { SymbolRouter } from './symbolRouter';
import { resolveLiveBookSymbol } from './krakenUniverse';

function venueForPair(pair: string): 'Kraken' | 'Kraken Pro' {
  return SymbolRouter.venueOf(pair);
}

export const INITIAL_WORKER_BOTS: WorkerBotData[] = [
  {
    id: 'BOT-7742',
    name: 'DCA Bot Alpha',
    exchange: 'Kraken Pro',
    status: 'active',
    pair: 'HYPE/USD',
    strategy: 'SPOT · DCA STRATEGY',
    direction: 'LONG',
    leverage: 75,
    unrealizedPnL: {
      value: 0,
      percentage: 0,
    },
    entryPrice: 80.0,
    currentPrice: 0,
    metrics: {
      investment: 50.58,
      currency: '$',
      investmentEur: 45.00,
      realizedProfit: 8.42,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 70,
      dcaRangeMax: 95,
      dcaSteps: 160,
      dcaOrdersTriggered: 247,
      fundingFees: -1.14,
      liquidationPrice: 72.0,
      liquidationDistancePct: 0,
    },
    runtime: {
      days: 3,
      hours: 14,
      minutes: 22,
      cycles: 62,
      cycleProgressPct: 62,
    },
    totalProfit: 8.42,
    roi: 16.65,
    apr: 4480,
    lastUpdate: '—',
    statusText: 'Bot aktiv · Wartet auf Kraken Mark',
    symbol: 'HYPE/USD',
    instrumentType: 'SPOT · DCA STRATEGY',
    investmentUsd: 50.58,
    investmentEur: 45.00,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    currentProfitUsd: 8.42,
    totalProfitUsd: 8.42,
    roiPct: 16.65,
    aprPct: 4480,
    dcaOrdersTriggered: 247,
    lastUpdated: '—',
  },
  {
    id: 'BOT-9104',
    name: 'Alpha-Momentum Worker',
    exchange: 'Kraken Pro',
    status: 'active',
    pair: 'BTC/USD',
    strategy: 'SPOT · MOMENTUM DCA',
    direction: 'LONG',
    leverage: 25,
    unrealizedPnL: {
      value: 0,
      percentage: 0,
    },
    entryPrice: 63200.0,
    currentPrice: 0,
    metrics: {
      investment: 1000.0,
      currency: '$',
      investmentEur: 915.0,
      realizedProfit: 74.50,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 62000,
      dcaRangeMax: 66000,
      dcaSteps: 120,
      dcaOrdersTriggered: 89,
      fundingFees: -6.32,
      liquidationPrice: 61500.0,
      liquidationDistancePct: 0,
    },
    runtime: {
      days: 7,
      hours: 6,
      minutes: 41,
      cycles: 45,
      cycleProgressPct: 78,
    },
    totalProfit: 74.50,
    roi: 7.45,
    apr: 1628,
    lastUpdate: '—',
    statusText: 'Bot aktiv · Wartet auf Kraken Mark',
    linkedStrategyId: 'strat_alpha_momentum',
    symbol: 'BTC/USD',
    instrumentType: 'SPOT · MOMENTUM DCA',
    investmentUsd: 1000.0,
    investmentEur: 915.0,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    currentProfitUsd: 74.50,
    totalProfitUsd: 74.50,
    roiPct: 7.45,
    aprPct: 1628,
    dcaOrdersTriggered: 89,
    lastUpdated: '—',
  },
  {
    id: 'BOT-3382',
    name: 'Sigma Mean-Reversion Bot',
    exchange: 'Kraken',
    status: 'active',
    pair: 'ETH/USD',
    strategy: 'SPOT · GRID-DCA',
    direction: 'LONG',
    leverage: 50,
    unrealizedPnL: {
      value: 0,
      percentage: 0,
    },
    entryPrice: 3420.0,
    currentPrice: 0,
    metrics: {
      investment: 300.0,
      currency: '$',
      investmentEur: 274.5,
      realizedProfit: 28.90,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 3300,
      dcaRangeMax: 3600,
      dcaSteps: 80,
      dcaOrdersTriggered: 112,
      fundingFees: -2.40,
      liquidationPrice: 3350.0,
      liquidationDistancePct: 0,
    },
    runtime: {
      days: 5,
      hours: 18,
      minutes: 9,
      cycles: 38,
      cycleProgressPct: 54,
    },
    totalProfit: 28.90,
    roi: 9.63,
    apr: 2250,
    lastUpdate: '—',
    statusText: 'Bot aktiv · Wartet auf Kraken Mark',
    linkedStrategyId: 'strat_sigma_mean_reversion',
    symbol: 'ETH/USD',
    instrumentType: 'SPOT · GRID-DCA',
    investmentUsd: 300.0,
    investmentEur: 274.5,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    currentProfitUsd: 28.90,
    totalProfitUsd: 28.90,
    roiPct: 9.63,
    aprPct: 2250,
    dcaOrdersTriggered: 112,
    lastUpdated: '—',
  },
  {
    id: 'BOT-5519',
    name: 'Deep-RL Arbitrage Bot',
    exchange: 'Kraken Pro',
    status: 'active',
    pair: 'SOL/USD',
    strategy: 'SPOT · ADAPTIVE DCA',
    direction: 'LONG',
    leverage: 20,
    unrealizedPnL: {
      value: 0,
      percentage: 0,
    },
    entryPrice: 142.0,
    currentPrice: 0,
    metrics: {
      investment: 200.0,
      currency: '$',
      investmentEur: 183.0,
      realizedProfit: 19.80,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 135,
      dcaRangeMax: 155,
      dcaSteps: 100,
      dcaOrdersTriggered: 64,
      fundingFees: -1.85,
      liquidationPrice: 138.0,
      liquidationDistancePct: 0,
    },
    runtime: {
      days: 2,
      hours: 21,
      minutes: 15,
      cycles: 19,
      cycleProgressPct: 82,
    },
    totalProfit: 19.80,
    roi: 9.90,
    apr: 4910,
    lastUpdate: '—',
    statusText: 'Bot aktiv · Wartet auf Kraken Mark',
    linkedStrategyId: 'strat_deep_rl',
    symbol: 'SOL/USD',
    instrumentType: 'SPOT · ADAPTIVE DCA',
    investmentUsd: 200.0,
    investmentEur: 183.0,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    currentProfitUsd: 19.80,
    totalProfitUsd: 19.80,
    roiPct: 9.90,
    aprPct: 4910,
    dcaOrdersTriggered: 64,
    lastUpdated: '—',
  },
  {
    id: 'BOT-6621',
    name: 'Gamma Hedging Worker',
    exchange: 'Kraken',
    status: 'active',
    pair: 'ETH/USD',
    strategy: 'SPOT · SHORT DELTA HEDGE',
    direction: 'SHORT',
    leverage: 20,
    unrealizedPnL: {
      value: 0,
      percentage: 0,
    },
    entryPrice: 3510.0,
    currentPrice: 0,
    metrics: {
      investment: 150.0,
      currency: '$',
      investmentEur: 137.25,
      realizedProfit: 14.20,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 3400,
      dcaRangeMax: 3600,
      dcaSteps: 60,
      dcaOrdersTriggered: 42,
      fundingFees: 1.85,
      liquidationPrice: 3685.0,
      liquidationDistancePct: 0,
    },
    runtime: {
      days: 4,
      hours: 9,
      minutes: 33,
      cycles: 28,
      cycleProgressPct: 68,
    },
    totalProfit: 14.20,
    roi: 9.47,
    apr: 1940,
    lastUpdate: '—',
    statusText: 'Bot aktiv · Wartet auf Kraken Mark',
    symbol: 'ETH/USD',
    instrumentType: 'SPOT · SHORT DELTA HEDGE',
    investmentUsd: 150.0,
    investmentEur: 137.25,
    unrealizedPnlUsd: 0,
    unrealizedPnlPct: 0,
    currentProfitUsd: 14.20,
    totalProfitUsd: 14.20,
    roiPct: 9.47,
    aprPct: 1940,
    dcaOrdersTriggered: 42,
    lastUpdated: '—',
  },
];

/**
 * Revaluates worker bots against live Kraken orderbook ticks only.
 * Skips update when mark is missing/zero (offline) — never invents a mid.
 */
export function updateWorkerBotsWithMarket(
  bots: WorkerBotData[],
  markets: Record<string, OrderbookData>
): WorkerBotData[] {
  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];

  return bots.map((bot) => {
    const pair = bot.pair || bot.symbol || 'BTC/USD';
    const bookSymbol = resolveLiveBookSymbol(pair);
    if (!bookSymbol) return bot;

    const book = markets[bookSymbol];
    if (!book || !(book.lastPrice > 0)) return bot;

    const currentPrice = book.lastPrice;
    const priceDiff = currentPrice - bot.entryPrice;
    const directionMultiplier = bot.direction === 'LONG' ? 1 : -1;

    const investment = bot.metrics?.investment ?? bot.investmentUsd ?? 100;
    const positionNominal = investment * bot.leverage;
    const pnlRatio = (priceDiff / bot.entryPrice) * directionMultiplier;
    const unrealizedValue = Math.round(positionNominal * pnlRatio * 100) / 100;
    const unrealizedPct = Math.round(pnlRatio * bot.leverage * 10000) / 100;

    const realizedProfit = bot.metrics?.realizedProfit ?? bot.currentProfitUsd ?? 0;
    const totalProfit = Math.round((realizedProfit + unrealizedValue) * 100) / 100;
    const roi = Math.round((totalProfit / investment) * 10000) / 100;

    const liqPrice = bot.metrics?.liquidationPrice ?? currentPrice * 0.95;
    const liqDist = Math.round(((liqPrice - currentPrice) / currentPrice) * 10000) / 100;

    const updatedMetrics = {
      ...bot.metrics,
      liquidationDistancePct: liqDist,
    };

    const updatedUnrealized = {
      value: unrealizedValue,
      percentage: unrealizedPct,
    };

    return {
      ...bot,
      exchange: venueForPair(bookSymbol),
      pair: bookSymbol,
      symbol: bookSymbol,
      currentPrice,
      unrealizedPnL: updatedUnrealized,
      metrics: updatedMetrics,
      totalProfit,
      roi,
      lastUpdate: timeStr,
      statusText: 'Bot aktiv · Verbunden',
      unrealizedPnlUsd: unrealizedValue,
      unrealizedPnlPct: unrealizedPct,
      totalProfitUsd: totalProfit,
      roiPct: roi,
      lastUpdated: timeStr,
    };
  });
}
