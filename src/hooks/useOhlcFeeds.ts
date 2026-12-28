import { useEffect, useState } from 'react';
import { getOhlcMetrics, type OhlcMetrics } from '../engine/ohlcMetrics';
import { buildCanonicalKey } from '../shared/liveAnkerContracts';
import { marketDataHub } from '../shared/marketDataHub';

export const OHLC_PRIORITY_SYMBOLS = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD'] as const;

export function useOhlcFeeds(enabled: boolean): Record<string, OhlcMetrics> {
  const [metrics, setMetrics] = useState<Record<string, OhlcMetrics>>({});

  useEffect(() => {
    if (!enabled) {
      setMetrics({});
      return;
    }

    const releases = OHLC_PRIORITY_SYMBOLS.map((symbol) => {
      const key = buildCanonicalKey(symbol);
      const update = () => {
        const next = getOhlcMetrics(marketDataHub.getSnapshot(key, 5));
        setMetrics((previous) => {
          if (!next && !previous[symbol]) return previous;
          if (
            next &&
            previous[symbol]?.asOfMs === next.asOfMs &&
            previous[symbol]?.zScore === next.zScore &&
            previous[symbol]?.volRatio === next.volRatio
          ) return previous;
          const updated = { ...previous };
          if (next) updated[symbol] = next;
          else delete updated[symbol];
          return updated;
        });
      };
      return marketDataHub.acquire(key, `judge-swarm-${symbol}`, 'TERMINAL', 5, update);
    });

    return () => releases.forEach((release) => release());
  }, [enabled]);

  return metrics;
}
