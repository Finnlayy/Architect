import assert from 'node:assert/strict';
import { cancelPineOptimize, getPineOptimize, startPineOptimize } from '../src/server/pineOptimizer';
import { executePine, runPineBacktest } from '../src/server/pineRunner';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal';

const HOUR = 3_600_000;
const start = Math.floor(Date.now() / HOUR) * HOUR - 299 * HOUR;
const candles: OHLCVCandle[] = Array.from({ length: 300 }, (_, i) => {
  const at = (k: number) => 100 + 8 * Math.sin(k / 9) + 3 * Math.sin(k / 2.3);
  return { time: start + i * HOUR, open: at(i), high: Math.max(at(i), at(i + 1)) + 0.7, low: Math.min(at(i), at(i + 1)) - 0.4, close: at(i + 1), volume: 10 };
});
const pineSource = `//@version=6
strategy("Opt", overlay=true, initial_capital=1000)
len = input.int(10, "Length")
avg = ta.sma(close, len)
if ta.crossover(close, avg)
    strategy.entry("L", strategy.long, qty=1)
if ta.crossunder(close, avg)
    strategy.close("L")
`;
const strategy = { id: 'opt', name: 'Opt', symbol: 'BTC/USD', timeframe: '1h', initialCapital: 1000, pineSource } as StrategyDefinition;
const { raw } = await executePine(pineSource, candles, { symbol: 'BTC/USD', timeframe: '1h' });
const id = raw.inputs[0].id;

let fetches = 0;
let synthetic = false;
const fetchCandles: any = async () => {
  fetches++;
  return { symbol: 'BTC/USD', activeProvider: 'KRAKEN', dataSource: 'LIVE', isSynthetic: synthetic, candles };
};
const wait = async (jobId: string) => {
  for (;;) {
    const job = getPineOptimize(jobId)!;
    if (job.status !== 'RUNNING') return job;
    await new Promise((r) => setTimeout(r, 50));
  }
};

let active = 0;
let most = 0;
let calls = 0;
const counted: typeof runPineBacktest = async (...args) => {
  most = Math.max(most, ++active);
  calls++;
  try {
    if (args[0].pineInputs?.[id] === 7) throw new Error('kaputt');
    return await runPineBacktest(...args);
  } finally {
    active--;
  }
};

const request = { strategy, ranges: [{ id, min: 5, max: 16, step: 1 }], maxRuns: 50, limits: { maxDailyLossPct: 5, maxTotalLossPct: 10, drawdownMode: 'STATIC' as const } };
const started = await startPineOptimize(request, fetchCandles, counted);
await assert.rejects(startPineOptimize(request, fetchCandles, counted), /läuft schon/);
const job = await wait(started.id);
assert.equal(job.status, 'DONE');
assert.equal(fetches, 1);
assert.equal(most, 2);
assert.equal(job.done, job.total);
assert.equal(job.rows.length, 13); // current inputs + 5..16
assert.deepEqual(job.rows[0].inputs, {});
assert.equal(job.rows.filter((r) => r.error).length, 1);

const best = job.rows.filter((r) => r.metrics).sort((a, b) => b.metrics!.netProfitUsd - a.metrics!.netProfitUsd)[0];
const direct = await runPineBacktest({ ...strategy, pineInputs: best.inputs }, candles, 'KRAKEN', 'BTC/USD');
for (const key of ['netProfitUsd', 'totalTrades', 'profitFactor', 'maxDrawdownPct', 'sharpeRatio', 'winRatePct'] as const) {
  assert.equal(best.metrics![key], direct.metrics[key], key);
}

assert.ok(job.rows.every((r) => Boolean(r.limits) === Boolean(r.metrics)));
assert.equal(best.limits!.held, best.limits!.worstTotalPct < 10 && best.limits!.worstDayPct! < 5);

calls = 0;
const second = await startPineOptimize(request, fetchCandles, counted);
cancelPineOptimize(second.id);
await new Promise((r) => setTimeout(r, 1500));
assert.equal(getPineOptimize(second.id)!.status, 'CANCELLED');
assert.ok(calls <= 2, 'no new run after cancel');

synthetic = true;
await assert.rejects(startPineOptimize(request, fetchCandles, counted), /echten Marktdaten/);
await assert.rejects(startPineOptimize({ ...request, maxRuns: 201 }, fetchCandles), /1 bis 200/);
console.log('pine-optimizer: OK');
