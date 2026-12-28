import { enrichCandlesQuant } from './quantStrategyEngine';
import type { MarketHubSnapshot } from '../shared/liveAnkerContracts';

export interface OhlcMetrics {
  zScore: number;
  volRatio: number;
  asOfMs: number;
  source: string;
}

export function getOhlcMetrics(snapshot: MarketHubSnapshot, now = Date.now()): OhlcMetrics | null {
  const { health } = snapshot;
  if (
    health.connection !== 'synced' ||
    health.origin !== 'observed' ||
    health.providerId !== 'KRAKEN' ||
    health.lastUpdatedAtClientMs === null ||
    now - health.lastUpdatedAtClientMs > 120_000
  ) return null;

  const candles = snapshot.candles.filter((candle) => candle.isFinal).slice(-100);
  if (candles.length < 40) return null;
  const last = candles[candles.length - 1];
  if (now - last.closeTimeMsExclusive > 120_000 || last.closeTimeMsExclusive > now + 60_000) {
    return null;
  }
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].openTimeMs - candles[i - 1].openTimeMs !== 60_000) return null;
  }
  if (candles.some((candle) => candle.origin !== 'observed' || candle.sourceId !== 'KRAKEN')) {
    return null;
  }

  const enriched = enrichCandlesQuant(candles.map((candle) => ({
    time: candle.openTimeMs,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume ?? 0,
  })));
  const latest = enriched[enriched.length - 1];
  if (!Number.isFinite(latest.zScore) || !Number.isFinite(latest.atrRatio)) return null;
  return {
    zScore: latest.zScore,
    volRatio: latest.atrRatio,
    asOfMs: last.closeTimeMsExclusive,
    source: 'KRAKEN',
  };
}
