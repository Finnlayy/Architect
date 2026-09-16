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
    entryPrice: 0,
    currentPrice: 0,
    metrics: {
      investment: 50.58,
      currency: '$',
      investmentEur: 45.00,
      realizedProfit: 8.42,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 0,
      dcaRangeMax: 0,
      dcaSteps: 160,
      dcaOrdersTriggered: 247,
      fundingFees: -1.14,
      liquidationPrice: 0,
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
    entryPrice: 0,
    currentPrice: 0,
    metrics: {
      investment: 1000.0,
      currency: '$',
      investmentEur: 915.0,
      realizedProfit: 74.50,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 0,
      dcaRangeMax: 0,
      dcaSteps: 120,
      dcaOrdersTriggered: 89,
      fundingFees: -6.32,
      liquidationPrice: 0,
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
    entryPrice: 0,
    currentPrice: 0,
    metrics: {
      investment: 300.0,
      currency: '$',
      investmentEur: 274.5,
      realizedProfit: 28.90,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 0,
      dcaRangeMax: 0,
      dcaSteps: 80,
      dcaOrdersTriggered: 112,
      fundingFees: -2.40,
      liquidationPrice: 0,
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
    entryPrice: 0,
    currentPrice: 0,
    metrics: {
      investment: 200.0,
      currency: '$',
      investmentEur: 183.0,
      realizedProfit: 19.80,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 0,
      dcaRangeMax: 0,
      dcaSteps: 100,
      dcaOrdersTriggered: 64,
      fundingFees: -1.85,
      liquidationPrice: 0,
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
    entryPrice: 0,
    currentPrice: 0,
    metrics: {
      investment: 150.0,
      currency: '$',
      investmentEur: 137.25,
      realizedProfit: 14.20,
      profitCycleType: 'Realisiert (Zyklus)',
      dcaRangeMin: 0,
      dcaRangeMax: 0,
      dcaSteps: 60,
      dcaOrdersTriggered: 42,
      fundingFees: 1.85,
      liquidationPrice: 0,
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
 * Empty shells in `markets` (lastPrice=0, no bids/asks) are treated as missing.
 */
function bookMarkPrice(book?: OrderbookData | null): number | null {
  if (!book) return null;
  if (book.lastPrice > 0) return book.lastPrice;
  const bid = book.bids?.[0]?.price;
  const ask = book.asks?.[0]?.price;
  if (bid && ask && bid > 0 && ask > 0) return (bid + ask) / 2;
  return null;
}

function resolveBotBook(
  pair: string,
  markets: Record<string, OrderbookData>
): { symbol: string; price: number } | null {
  const base = (pair.split('/')[0] || pair).replace(/\.P$/i, '');
  const candidates = [
    resolveLiveBookSymbol(pair),
    pair,
    pair.replace('BTC', 'XBT'),
    pair.replace('XBT', 'BTC'),
    `PF_${base === 'BTC' ? 'XBT' : base}USD`,
    `PI_${base === 'BTC' ? 'XBT' : base}USD`,
  ].filter(Boolean) as string[];

  for (const sym of candidates) {
    const price = bookMarkPrice(markets[sym]);
    if (price && price > 0) return { symbol: sym, price };
  }
  return null;
}

export function updateWorkerBotsWithMarket(
  bots: WorkerBotData[],
  markets: Record<string, OrderbookData>
): WorkerBotData[] {
  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];

  return bots.map((bot) => {
    const pair = bot.pair || bot.symbol || 'BTC/USD';
    const resolved = resolveBotBook(pair, markets);
    if (!resolved) return bot;

    const { symbol: effectiveSymbol, price: currentPrice } = resolved;

    // Re-anchor fake seed entries (e.g. ETH @ 3510 when spot is ~2400) to live Kraken mark.
    const entryOffMarket =
      !(bot.entryPrice > 0) ||
      Math.abs(bot.entryPrice - currentPrice) / currentPrice > 0.12;
    const entryPrice = entryOffMarket ? currentPrice : bot.entryPrice;
    const band = currentPrice * 0.04;
    const dcaRangeMin = entryOffMarket
      ? Math.round((currentPrice - band) * 100) / 100
      : bot.metrics?.dcaRangeMin || 0;
    const dcaRangeMax = entryOffMarket
      ? Math.round((currentPrice + band) * 100) / 100
      : bot.metrics?.dcaRangeMax || 0;
    const lev = Math.max(1, bot.leverage || 1);
    const liquidationPrice = entryOffMarket
      ? Math.round(
          (bot.direction === 'LONG'
            ? currentPrice * (1 - 0.85 / lev)
            : currentPrice * (1 + 0.85 / lev)) *
            100
        ) / 100
      : bot.metrics?.liquidationPrice || 0;

    const priceDiff = currentPrice - entryPrice;
    const directionMultiplier = bot.direction === 'LONG' ? 1 : -1;

    const investment = bot.metrics?.investment ?? bot.investmentUsd ?? 100;
    const positionNominal = investment * bot.leverage;
    const pnlRatio =
      entryPrice > 0 ? (priceDiff / entryPrice) * directionMultiplier : 0;
    const unrealizedValue = Math.round(positionNominal * pnlRatio * 100) / 100;
    const unrealizedPct = Math.round(pnlRatio * bot.leverage * 10000) / 100;

    const realizedProfit = bot.metrics?.realizedProfit ?? bot.currentProfitUsd ?? 0;
    const totalProfit = Math.round((realizedProfit + unrealizedValue) * 100) / 100;
    const roi = Math.round((totalProfit / investment) * 10000) / 100;

    const liqPrice = liquidationPrice > 0 ? liquidationPrice : currentPrice * 0.95;
    const liqDist = Math.round(((liqPrice - currentPrice) / currentPrice) * 10000) / 100;

    return {
      ...bot,
      exchange: venueForPair(effectiveSymbol),
      pair: effectiveSymbol,
      symbol: effectiveSymbol,
      entryPrice,
      currentPrice,
      unrealizedPnL: { value: unrealizedValue, percentage: unrealizedPct },
      metrics: {
        ...bot.metrics,
        dcaRangeMin,
        dcaRangeMax,
        liquidationPrice: liqPrice,
        liquidationDistancePct: liqDist,
      },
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
