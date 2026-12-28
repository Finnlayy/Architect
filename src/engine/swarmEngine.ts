import { RawSignal, StrategyAgent, OrderbookData } from '../types/trading';
import { SymbolRouter } from '../data/symbolRouter';

let signalCounter = 1000;

/** Cap swarm evaluations per tick — full catalog is huge; prefer liquid books */
const MAX_SYMBOLS_PER_TICK = 24;

export function pickSymbolsForTick(
  marketData: Record<string, OrderbookData>,
  currentTick: number
): string[] {
  const live = Object.keys(marketData).filter((symbol) => {
    const book = marketData[symbol];
    return book && book.lastPrice > 0 && book.bids.length > 0 && book.asks.length > 0;
  });

  // Prefer router priority spot, then any live Pro, then rest
  const priority = new Set(SymbolRouter.priorityWsSymbols().slice(0, 16));
  const ranked = [
    ...live.filter((s) => priority.has(s)),
    ...live.filter((s) => SymbolRouter.venueOf(s) === 'Kraken Pro' && !priority.has(s)),
    ...live.filter((s) => !priority.has(s) && SymbolRouter.venueOf(s) !== 'Kraken Pro'),
  ];

  // Keep markets with an active OHLC feed in every evaluation.
  if (ranked.length <= MAX_SYMBOLS_PER_TICK) return ranked;
  const withOhlc = ranked.filter((symbol) => marketData[symbol].ohlc);
  const remaining = ranked.filter((symbol) => !marketData[symbol].ohlc);
  const out = withOhlc.slice(0, MAX_SYMBOLS_PER_TICK);
  if (remaining.length === 0) return out;
  const offset = (currentTick * 3) % remaining.length;
  const slots = MAX_SYMBOLS_PER_TICK - out.length;
  for (let i = 0; i < slots; i++) {
    out.push(remaining[(offset + i) % remaining.length]);
  }
  return out;
}

export function generateSwarmSignals(
  strategies: StrategyAgent[],
  marketData: Record<string, OrderbookData>,
  currentTick: number
): RawSignal[] {
  const signals: RawSignal[] = [];
  const symbols = pickSymbolsForTick(marketData, currentTick);
  if (symbols.length === 0) return signals;

  for (const strategy of strategies) {
    for (const symbol of symbols) {
      const book = marketData[symbol];
      if (!book || !(book.lastPrice > 0) || book.bids.length === 0 || book.asks.length === 0) continue;

      // Router is source of truth — skip unknown / non-catalog symbols
      if (SymbolRouter.symbols().length > 4 && !SymbolRouter.has(symbol)) continue;

      const bestBid = book.bids[0].price;
      const bestAsk = book.asks[0].price;
      const midPrice = (bestBid + bestAsk) / 2;

      const topBidVol = book.bids.slice(0, 5).reduce((acc, b) => acc + b.size, 0);
      const topAskVol = book.asks.slice(0, 5).reduce((acc, a) => acc + a.size, 0);
      const imbalanceRatio = topBidVol / Math.max(topAskVol, 0.001);

      const hash = Math.sin(currentTick * 0.17 + strategy.name.length * 4.3 + symbol.length * 1.9);
      const triggerThreshold = 0.72;

      if (Math.abs(hash) > triggerThreshold) {
        signalCounter++;
        let direction: 'LONG' | 'SHORT' = hash > 0 ? 'LONG' : 'SHORT';
        let confidence = Math.min(0.98, Math.max(0.45, Math.abs(hash)));
        let expectedAlphaBps = Math.round((confidence * 18 + 4) * 10) / 10;
        let timeHorizonSec = 60;
        let rawMetrics: Record<string, number> = {
          venueCode: SymbolRouter.venueOf(symbol) === 'Kraken Pro' ? 2 : 1,
          ...(book.ohlc ? { volRatio: book.ohlc.volRatio, ohlcObserved: 1 } : {}),
        };

        switch (strategy.type) {
          case 'MOMENTUM': {
            const zScore = book.ohlc?.zScore ??
              ((midPrice - book.low24h) / Math.max(book.high24h - book.low24h, 1) - 0.5) * 4;
            rawMetrics = {
              ...rawMetrics,
              zScore: Math.round(zScore * 100) / 100,
              trendStrength: Math.round(confidence * 100) / 100,
            };
            direction = zScore > 0 ? 'LONG' : 'SHORT';
            timeHorizonSec = 180;
            break;
          }
          case 'MEAN_REVERSION': {
            const zScore = book.ohlc?.zScore ?? Math.cos(currentTick * 0.25 + symbol.length) * 2.8;
            rawMetrics = {
              ...rawMetrics,
              zScore: Math.round(zScore * 100) / 100,
              thetaMeanReversion: 0.82,
            };
            direction =
              zScore > 1.2 ? 'SHORT' : zScore < -1.2 ? 'LONG' : hash > 0 ? 'LONG' : 'SHORT';
            timeHorizonSec = 90;
            break;
          }
          case 'MICROSTRUCTURE': {
            rawMetrics = {
              ...rawMetrics,
              imbalanceRatio: Math.round(imbalanceRatio * 100) / 100,
              vpinToxicity: Math.round(Math.abs(hash) * 0.5 * 100) / 100,
              spreadBps: book.spreadBps,
            };
            direction =
              imbalanceRatio > 1.3 ? 'LONG' : imbalanceRatio < 0.77 ? 'SHORT' : direction;
            timeHorizonSec = 30;
            expectedAlphaBps = Math.round((imbalanceRatio > 1.5 ? 24.5 : 12.0) * 10) / 10;
            break;
          }
          case 'VOL_ARB': {
            const volRatio = book.ohlc?.volRatio ?? 1.0 + Math.abs(Math.sin(currentTick * 0.3)) * 0.9;
            rawMetrics = {
              ...rawMetrics,
              volRatio: book.ohlc ? volRatio : Math.round(volRatio * 100) / 100,
              ivRvSpread: 3.4,
            };
            timeHorizonSec = 300;
            break;
          }
          case 'DEEP_RL': {
            const entropy = 0.045 + Math.abs(Math.sin(currentTick * 0.1)) * 0.02;
            rawMetrics = {
              ...rawMetrics,
              policyEntropy: Math.round(entropy * 1000) / 1000,
              valueEstimate: 1.45,
            };
            timeHorizonSec = 120;
            break;
          }
        }

        const suggestedSizeUsd =
          Math.round((strategy.weight * 60000 + confidence * 15000) / 100) * 100;

        signals.push({
          id: `SIG-${signalCounter}`,
          timestamp: Date.now() - Math.floor(Math.random() * 80),
          strategyId: strategy.id,
          strategyName: strategy.name,
          symbol,
          direction,
          confidence,
          expectedAlphaBps,
          timeHorizonSec,
          suggestedSizeUsd,
          rawMetrics,
        });
      }
    }
  }

  return signals;
}
