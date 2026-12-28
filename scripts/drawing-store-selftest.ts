import assert from 'node:assert/strict';
import type { ChartDrawingObject } from '../src/features/lwc-chart/proChartContracts';

const data = new Map<string, string>();
let full = false;
(globalThis as any).localStorage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (full) throw new Error('QuotaExceeded');
    data.set(k, v);
  },
};
const load = (v: string) =>
  import(`../src/features/lwc-chart/drawingStore.ts?${v}`) as Promise<typeof import('../src/features/lwc-chart/drawingStore')>;

const line = (id: string): ChartDrawingObject => ({
  id, toolId: 'trend_line', label: id, symbol: 'BTCUSDT', timeframe: '15m',
  anchors: [{ timeSec: 1, price: 2 }, { timeSec: 3, price: 4 }],
  color: '#fff', visible: true, locked: false, createdAtMs: 0,
});

const a = await load('a');
let calls = 0;
const off = a.subscribeDrawings(() => calls++);
a.subscribeDrawings(() => calls++);
a.setDrawings('BTCUSDT', (old) => [line('x'), ...old]);
assert.equal(calls, 2);
assert.equal(a.getDrawings('BTCUSDT').length, 1);
assert.equal(a.getDrawings('ETHUSDT').length, 0);
assert.equal(a.getDrawings('BTCUSDT'), a.getDrawings('btcusdt'));
a.setDrawings('BTCUSDT', (old) => old); // nothing changed
assert.equal(calls, 2);
off();

const b = await load('b'); // like a reload
assert.deepEqual(b.getDrawings('BTCUSDT'), [line('x')]);

full = true;
b.setDrawings('BTCUSDT', () => []);
assert.equal(b.getDrawings('BTCUSDT').length, 0); // works on in memory
full = false;

data.set('omega_chart_drawings_v1', '{broken');
assert.deepEqual((await load('c')).getDrawings('BTCUSDT'), []);
data.set('omega_chart_drawings_v1', JSON.stringify({ BTCUSDT: [{ id: 'bad', toolId: 'brush', anchors: [{}] }, line('ok')] }));
assert.deepEqual((await load('d')).getDrawings('BTCUSDT').map((d) => d.id), ['ok']);
console.log('drawing-store: OK');
