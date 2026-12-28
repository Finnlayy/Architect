import assert from 'node:assert/strict';
import { getOhlcMetrics } from '../src/engine/ohlcMetrics';
import { marketDataHub } from '../src/shared/marketDataHub';
import { buildCanonicalKey, type CanonicalCandle } from '../src/shared/liveAnkerContracts';
import { createEmptyBook, createInitialPortfolio } from '../src/engine/marketEngine';
import { generateSwarmSignals, pickSymbolsForTick } from '../src/engine/swarmEngine';
import { adjudicateSignal } from '../src/engine/judgeEngine';
import { INITIAL_JUDGE_CONFIG, INITIAL_SWARM_STRATEGIES } from '../src/data/canonicalBlueprint';

const now = 1_798_218_000_000;
const candles: CanonicalCandle[] = Array.from({ length: 70 }, (_, i) => {
  const open = 100 + i * 0.1;
  return {
    openTimeMs: now - (70 - i) * 60_000,
    closeTimeMsExclusive: now - (69 - i) * 60_000,
    open,
    high: open + 0.5,
    low: open - 0.5,
    close: open + 0.2,
    volume: 10,
    isFinal: true,
    revision: 1,
    sourceId: 'KRAKEN',
    origin: 'observed',
  };
});
const initial = marketDataHub.getSnapshot(buildCanonicalKey('BTC/USD'), 5);
const snapshot = {
  ...initial,
  candles,
  health: {
    ...initial.health,
    connection: 'synced' as const,
    origin: 'observed' as const,
    providerId: 'KRAKEN',
    lastUpdatedAtClientMs: now,
  },
};
const metrics = getOhlcMetrics(snapshot, now);
assert.ok(metrics);
assert.ok(metrics.zScore > 0);
assert.ok(metrics.volRatio > 0);
assert.equal(getOhlcMetrics({ ...snapshot, health: { ...snapshot.health, origin: 'synthetic' } }, now), null);
assert.equal(getOhlcMetrics(snapshot, now + 121_000), null);
assert.equal(getOhlcMetrics({ ...snapshot, candles: candles.filter((_, i) => i !== 45) }, now), null);

const book = {
  ...createEmptyBook('BTC/USD'),
  lastPrice: 107,
  low24h: 90,
  high24h: 110,
  bids: [{ price: 106.9, size: 2, total: 2 }],
  asks: [{ price: 107.1, size: 2, total: 2 }],
  ohlc: metrics,
};
const momentum = INITIAL_SWARM_STRATEGIES.find((strategy) => strategy.type === 'MOMENTUM');
assert.ok(momentum);
const signals = Array.from({ length: 30 }, (_, tick) =>
  generateSwarmSignals([momentum], { 'BTC/USD': book }, tick)
).flat();
assert.ok(signals.length > 0);
assert.equal(signals[0].rawMetrics.zScore, Math.round(metrics.zScore * 100) / 100);
assert.equal(signals[0].rawMetrics.volRatio, metrics.volRatio);
const manyMarkets = {
  'BTC/USD': book,
  ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => {
    const symbol = `TEST${i}/USD`;
    return [symbol, { ...book, symbol, ohlc: undefined }];
  })),
};
for (const tick of [1, 10, 100]) {
  const selected = pickSymbolsForTick(manyMarkets, tick);
  assert.equal(selected.length, 24);
  assert.ok(selected.includes('BTC/USD'));
}

const verdict = adjudicateSignal(
  { ...signals[0], timestamp: Date.now(), suggestedSizeUsd: 100 },
  createInitialPortfolio(),
  book,
  { ...INITIAL_JUDGE_CONFIG, volatilityCeilingAtrRatio: metrics.volRatio / 2 },
  momentum
);
assert.equal(verdict.gateResults.find((gate) => gate.gateId === 'M3')?.metricValue, metrics.volRatio);
assert.match(verdict.gateResults.find((gate) => gate.gateId === 'M3')?.reason || '', /OHLC/);

console.log('OHLC integration self-test passed');
