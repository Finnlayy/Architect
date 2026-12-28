/**
 * Self-test for the shared 30m feature math.
 *
 *   npx tsx scripts/ml/selftest_features.ts
 *
 * The bars below are a deterministic *test fixture* (90 well-formed bars).
 * They are never written to the lake and never used for training.
 */

import type { OHLCVCandle } from '../../src/types/terminal';
import { CANDLE_SEQ_BAR_FEATURES, CANDLE_SEQ_STEPS, XGB_30M_FEATURE_COUNT } from '../../src/shared/mlContracts';
import {
  buildCandleSeqMatrix,
  buildXgb30mFeatureVector,
  evaluateTimeframe,
} from '../../src/server/predictionFeatureEngine';

let failures = 0;

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  PASS ${name}`);
    return;
  }
  failures += 1;
  console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

function makeBars(count: number, tfMs: number, startTime: number): OHLCVCandle[] {
  const bars: OHLCVCandle[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 0.18 + Math.sin(i / 2.7) * 0.06;
    const open = price;
    const close = Number((open + wave + 0.05).toFixed(4));
    const high = Number((Math.max(open, close) + 0.12).toFixed(4));
    const low = Number((Math.min(open, close) - 0.11).toFixed(4));
    bars.push({
      time: startTime + i * tfMs,
      open,
      high,
      low,
      close,
      volume: Number((120 + Math.abs(wave) * 900 + (i % 7) * 13).toFixed(2)),
    });
    price = close;
  }
  return bars;
}

const START = Date.UTC(2026, 11, 20, 0, 0, 0);
const bars1m = makeBars(180, 60_000, START);
const bars5m = makeBars(180, 300_000, START);
const bars15m = makeBars(180, 900_000, START);
// `now` is exactly the close of the last bar, so no bar is dropped as unfinished.
const nowMs = bars5m[bars5m.length - 1].time + 300_000;

console.log('[selftest_features] 30m feature vector');
const vec = buildXgb30mFeatureVector({
  symbol: 'BTC/USD',
  c1: bars1m,
  c5: bars5m,
  c15: bars15m,
  btc5m: bars5m,
  nowMs,
});

check('feature vector exists', vec !== null);
if (vec) {
  check(`length === ${XGB_30M_FEATURE_COUNT}`, vec.length === XGB_30M_FEATURE_COUNT, `got ${vec.length}`);
  check('every value finite', vec.every((v) => Number.isFinite(v)));
  const mtf5 = evaluateTimeframe(bars5m, '5m');
  check('mtf_5m_score matches evaluateTimeframe(5m)', vec[1] === mtf5.score, `${vec[1]} vs ${mtf5.score}`);
  check('symbol_id = 1 for BTC/USD', vec[23] === 1, String(vec[23]));
  check('hour_phase within [0,1]', vec[22] >= 0 && vec[22] <= 1, String(vec[22]));
}

console.log('[selftest_features] candle sequence matrix');
const matrix = buildCandleSeqMatrix(bars5m);
check('matrix exists', matrix !== null);
if (matrix) {
  check(`rows === ${CANDLE_SEQ_STEPS}`, matrix.length === CANDLE_SEQ_STEPS, `got ${matrix.length}`);
  check(
    `each row has ${CANDLE_SEQ_BAR_FEATURES} values`,
    matrix.every((r) => r.length === CANDLE_SEQ_BAR_FEATURES)
  );
  check('every value finite', matrix.every((r) => r.every((v) => Number.isFinite(v))));
}
check('matrix needs 34 bars', buildCandleSeqMatrix(bars5m.slice(-33)) === null);

console.log('[selftest_features] fail-closed inputs');
const unknownSymbol = buildXgb30mFeatureVector({
  symbol: 'DOGE/USD',
  c1: bars1m,
  c5: bars5m,
  c15: bars15m,
  btc5m: bars5m,
  nowMs,
});
check('unknown symbol returns null (no BTC fallback)', unknownSymbol === null);
const shortSeries = buildXgb30mFeatureVector({
  symbol: 'ETH/USD',
  c1: bars1m.slice(-10),
  c5: bars5m,
  c15: bars15m,
  btc5m: bars5m,
  nowMs,
});
check('too little 1m history returns null', shortSeries === null);

if (failures > 0) {
  console.error(`[selftest_features] ${failures} assertion(s) failed`);
  process.exit(1);
}
console.log('[selftest_features] PASS');
