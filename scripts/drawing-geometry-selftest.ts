import assert from 'node:assert/strict';
import { PIONEX_DRAWING_TOOL_GROUPS } from '../src/features/lwc-chart/proChartContracts';
import {
  ANCHORS_NEEDED, clampPosition, defaultPosition, distanceToSegment, fibExtension, fibRetracement,
  logicalToTime, rayEnd, riskReward, snapToOhlc, timeToLogical,
} from '../src/features/lwc-chart/drawingGeometry';

// Every tool of the toolbar is known
for (const g of PIONEX_DRAWING_TOOL_GROUPS) for (const t of g.subTools) assert.ok(t.id in ANCHORS_NEEDED, t.id);

// Time and bar index are inverse: inside, in a gap, before and after the bars
const times = [100, 160, 220, 1000, 1060]; // gap between 220 and 1000
for (const t of [40, 100, 130, 220, 610, 1060, 1360]) {
  assert.ok(Math.abs(logicalToTime(times, 60, timeToLogical(times, 60, t)) - t) < 1e-9, String(t));
}
assert.equal(timeToLogical(times, 60, 1360), 9);
assert.equal(timeToLogical(times, 60, 40), -1);

// Magnet: 12 px reach
const y = (p: number) => 500 - p;
const bar = { open: 100, high: 120, low: 90, close: 110 };
assert.equal(snapToOhlc(117, bar, y), 120);
assert.equal(snapToOhlc(140, bar, y), 140);
assert.equal(snapToOhlc(117, undefined, y), 117);

assert.equal(fibRetracement(100, 200).find((l) => l.level === 0.618)!.price.toFixed(1), '138.2');
assert.equal(fibExtension(100, 200, 150).find((l) => l.level === 1)!.price, 250);

const long = defaultPosition('LONG', { timeSec: 0, price: 100 }, 5, 600);
assert.deepEqual(long.map((a) => a.price), [100, 110, 95]);
assert.equal(riskReward(long), 2);
const short = defaultPosition('SHORT', { timeSec: 0, price: 100 }, 5, 600);
assert.deepEqual(short.map((a) => a.price), [100, 90, 105]);
const crossed = clampPosition('LONG', [long[0], { ...long[1], price: 80 }, { ...long[2], price: 130 }], 1);
assert.deepEqual(crossed.map((a) => a.price), [100, 101, 99]);

assert.equal(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
assert.equal(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
assert.deepEqual(rayEnd({ x: 0, y: 0 }, { x: 10, y: 5 }, 100), { x: 100, y: 50 });
assert.equal(rayEnd({ x: 50, y: 0 }, { x: 40, y: 5 }, 100).x, 0);

console.log('drawing-geometry: OK');
