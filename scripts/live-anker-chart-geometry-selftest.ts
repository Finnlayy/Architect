import assert from 'node:assert/strict';
import { LIVE_ANKER_VISIBLE_CANDLES } from '../src/shared/liveAnkerContracts';
import { computeLiveAnkerCandleGeometry } from '../src/features/live-anker/liveAnkerChartGeometry';

assert.equal(LIVE_ANKER_VISIBLE_CANDLES, 20, 'Live Anker zeigt die letzten 20 Kerzen');

const candles = Array.from({ length: 20 }, (_, i) => ({
  open: 0.06100 + i * 0.00001,
  high: 0.06120 + i * 0.00001,
  low: 0.06090 + i * 0.00001,
  close: 0.06110 + i * 0.00001,
}));

const geo = computeLiveAnkerCandleGeometry(candles, 306, 148);
assert.ok(geo, 'Geometrie muss fuer 20 Kerzen entstehen');

const highs = candles.map((c) => c.high);
const lows = candles.map((c) => c.low);
const rawMin = Math.min(...lows);
const rawMax = Math.max(...highs);
assert.ok(geo.minP < rawMin, 'untere Skala liegt unter dem Kerzentief');
assert.ok(geo.maxP > rawMax, 'obere Skala liegt ueber dem Kerzenhoch');
assert.ok(geo.maxP - geo.minP < (rawMax - rawMin) * 1.2, 'Y-Skala zoomt auf die sichtbaren Kerzen');

const yHigh = geo.toY(rawMax);
const yLow = geo.toY(rawMin);
assert.ok(yLow - yHigh > 100, '20 Kerzen nutzen die Chart-Hoehe pixelgenau');

assert.equal(geo.candleCenterX(0) > geo.padLeft, true);
assert.equal(geo.candleCenterX(19) < 306 - geo.padRight, true);
assert.ok(geo.bodyW >= 4, 'Kerzenkoerper sind breit genug zum Ablesen');
assert.ok(geo.plotW > 220, 'Kerzen nutzen die volle Breite ohne Cone');

console.log('live-anker-chart-geometry-selftest ok');
