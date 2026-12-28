import assert from 'node:assert/strict';
import { createPineSession, tickSession, type FetchCandles } from '../src/server/pineLive';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal';
import { bookingSteps, markBooked, type BookedEntry } from '../src/server/propChallengeLedger';

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 5);
const bars: OHLCVCandle[] = Array.from({ length: 400 }, (_, i) => {
  const f = (k: number) => 100 + 10 * Math.sin(k / 8);
  const open = f(i), close = f(i + 1);
  return { time: T0 + i * MIN, open, close, high: Math.max(open, close) + 0.1, low: Math.min(open, close) - 0.1, volume: 1 } as OHLCVCandle;
});
let count = 200;
let synthetic = false;
const fetchCandles: FetchCandles = async (symbol) => ({
  symbol, activeProvider: 'TEST' as any, dataSource: 'LIVE' as any, isSynthetic: synthetic, candles: bars.slice(0, count),
});
const src = (kind: string) => `//@version=6
${kind}("t"${kind === 'strategy' ? ', initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=50' : ''})
len = input.int(5, "Len")
up = ta.crossover(close, ta.sma(close, len))
dn = ta.crossunder(close, ta.sma(close, len))
${kind === 'strategy' ? 'if up\n    strategy.entry("L", strategy.long)\nif dn\n    strategy.close("L")' : 'plot(close)'}`;
const strat = (id: string, source: string, pineInputs = {}) =>
  ({ id, name: id, symbol: 'BTCUSDT', timeframe: '1m', lookbackBars: 300, pineSource: source, pineInputs }) as unknown as StrategyDefinition;
const at = () => T0 + (count - 1) * MIN + 1000;

await assert.rejects(createPineSession(strat('i', src('indicator')), fetchCandles, at()), /Indikator/);
synthetic = true;
await assert.rejects(createPineSession(strat('s', src('strategy')), fetchCandles, at()), /echten Marktdaten/);
synthetic = false;

const a = await createPineSession(strat('x', src('strategy')), fetchCandles, at());
assert.ok(a.equity! > 0);
const booked: Record<string, BookedEntry> = {};
let opens = 0, closes = 0;
for (; count < 320; ) {
  count++;
  await tickSession(a, fetchCandles, at());
  for (const s of bookingSteps(a.trades, booked, a.lastBarTime)) {
    markBooked(booked, s);
    assert.notEqual(s.type, 'SKIP');
    if (s.type === 'OPEN') opens++; else closes++;
  }
}
console.log({ trades: a.trades.length, opens, closes });
assert.ok(opens >= 2 && opens === a.trades.length);
assert.equal(closes, a.trades.filter((t) => t.exitTime !== undefined).length);

// Restart: a session read back from the file books nothing again
const b = JSON.parse(JSON.stringify(a));
assert.deepEqual(bookingSteps(b.trades, JSON.parse(JSON.stringify(booked)), b.lastBarTime), []);
console.log('prop-pine-run: OK');
process.exit(0);
