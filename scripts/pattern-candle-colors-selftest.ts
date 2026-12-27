import assert from 'node:assert/strict';
import {
  PATTERN_CANDLE_COLORS,
  buildPatternCandleColorByIndex,
  patternCandleColorForDirection,
  toPatternAwareCandlePoint,
} from '../src/features/lwc-chart/patternCandleColors';
import type { PatternGlowHit } from '../src/features/lwc-chart/PatternGlowOverlaySvg';

assert.equal(patternCandleColorForDirection('BULLISH'), PATTERN_CANDLE_COLORS.bullish);
assert.equal(patternCandleColorForDirection('BEARISH'), PATTERN_CANDLE_COLORS.bearish);
assert.equal(patternCandleColorForDirection('NEUTRAL'), PATTERN_CANDLE_COLORS.turningPoint);
assert.equal(PATTERN_CANDLE_COLORS.bullish, '#22C55E');
assert.equal(PATTERN_CANDLE_COLORS.bearish, '#EF4444');
assert.equal(PATTERN_CANDLE_COLORS.turningPoint, '#F97316');

const hits: PatternGlowHit[] = [
  {
    id: 'doji',
    name: 'Doji (Unentschlossenheit)',
    description: 'Wendepunkt-Warnung',
    direction: 'NEUTRAL',
    source: 'TENSOR_21D',
    startGlobalIdx: 4,
    endGlobalIdx: 4,
    barsSpan: 1,
    similarityPct: 94,
  },
  {
    id: 'engulf',
    name: 'Bullish Engulfing',
    description: 'bullish',
    direction: 'BULLISH',
    source: 'TENSOR_21D',
    startGlobalIdx: 8,
    endGlobalIdx: 9,
    barsSpan: 2,
    similarityPct: 91,
  },
  {
    id: 'star',
    name: 'Shooting Star',
    description: 'bearish',
    direction: 'BEARISH',
    source: 'TENSOR_21D',
    startGlobalIdx: 12,
    endGlobalIdx: 12,
    barsSpan: 1,
    similarityPct: 93,
  },
];

const colors = buildPatternCandleColorByIndex(hits);
assert.equal(colors.get(4), PATTERN_CANDLE_COLORS.turningPoint);
assert.equal(colors.get(8), PATTERN_CANDLE_COLORS.bullish);
assert.equal(colors.get(9), PATTERN_CANDLE_COLORS.bullish);
assert.equal(colors.get(12), PATTERN_CANDLE_COLORS.bearish);
assert.equal(colors.has(5), false);

const hollowBull = toPatternAwareCandlePoint(
  { time: 1, open: 10, high: 12, low: 9, close: 11 },
  true,
  PATTERN_CANDLE_COLORS.bullish
);
assert.equal(hollowBull.color, 'transparent');
assert.equal(hollowBull.borderColor, PATTERN_CANDLE_COLORS.bullish);
assert.equal(hollowBull.wickColor, PATTERN_CANDLE_COLORS.bullish);

const hollowBearPatternOnUp = toPatternAwareCandlePoint(
  { time: 2, open: 10, high: 12, low: 9, close: 11 },
  true,
  PATTERN_CANDLE_COLORS.bearish
);
assert.equal(hollowBearPatternOnUp.color, 'transparent');
assert.equal(hollowBearPatternOnUp.borderColor, PATTERN_CANDLE_COLORS.bearish);

const downTurning = toPatternAwareCandlePoint(
  { time: 3, open: 11, high: 12, low: 9, close: 10 },
  true,
  PATTERN_CANDLE_COLORS.turningPoint
);
assert.equal(downTurning.color, PATTERN_CANDLE_COLORS.turningPoint);
assert.equal(downTurning.borderColor, PATTERN_CANDLE_COLORS.turningPoint);
assert.equal(downTurning.wickColor, PATTERN_CANDLE_COLORS.turningPoint);

const plain = toPatternAwareCandlePoint(
  { time: 4, open: 10, high: 12, low: 9, close: 11 },
  true,
  null
);
assert.equal(plain.color, undefined);
assert.equal(plain.borderColor, undefined);
assert.equal(plain.wickColor, undefined);

console.log('pattern-candle-colors-selftest ok');
