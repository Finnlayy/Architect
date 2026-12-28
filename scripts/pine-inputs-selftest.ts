import assert from 'node:assert/strict';
import { executePine } from '../src/server/pineRunner';
import type { OHLCVCandle, PineInputValue } from '../src/types/terminal';

const HOUR = 3_600_000;
const candles: OHLCVCandle[] = Array.from({ length: 300 }, (_, i) => {
  const at = (k: number) => 100 + 8 * Math.sin(k / 9) + 3 * Math.sin(k / 2.3);
  const open = at(i);
  const close = at(i + 1);
  return { time: Date.UTC(2026, 0, 1) + i * HOUR, open, high: Math.max(open, close) + 0.7, low: Math.min(open, close) - 0.4, close, volume: 10 };
});

const source = `//@version=6
strategy("Inputs", overlay=true, initial_capital=1000)
len = input.int(10, "Length", minval=2)
mult = input.float(0.5, "Multiplier", step=0.1)
shorts = input.bool(false, "Shorts")
side = input.string("SMA", "Average", options=["SMA", "EMA"])
src = input.source(close, "Source")
qty = input(1, "Quantity")
avg = side == "SMA" ? ta.sma(src, len) : ta.ema(src, len)
if ta.crossover(close, avg + mult)
    strategy.entry("L", strategy.long, qty=qty)
if ta.crossunder(close, avg - mult)
    strategy.close("L")
    if shorts
        strategy.entry("S", strategy.short, qty=qty)
`;

const run = async (inputs?: Record<string, PineInputValue>) =>
  (await executePine(source, candles, { symbol: 'BTC/USD', timeframe: '1h', inputs })).raw;
const trades = (raw: Awaited<ReturnType<typeof run>>) =>
  JSON.stringify([...raw.strategy!.closed, ...raw.strategy!.open].map((t) => [t.entry_time, t.exit_time, t.size]));

const base = await run();
assert.ok(base.strategy!.closed.length > 5);
const other: Record<string, PineInputValue> = {
  Length: 25, Multiplier: 2, Shorts: true, Average: 'EMA', Source: 'high', Quantity: 3,
};
for (const [title, value] of Object.entries(other)) {
  const meta = base.inputs.find((m) => m.title === title);
  assert.ok(meta, `${title} is listed`);
  assert.notEqual(trades(await run({ [meta.id]: value })), trades(base), `${title} changes the trades`);
}
console.log('pine-inputs: OK');
