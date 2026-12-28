// Second half of prop-challenge-rules-selftest.ts: a new process that reads the stores of the first one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as engine from '../src/server/propFirmLiveEngine';

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 5, 2);
const wave = (k: number) => 100 + 10 * Math.sin(k / 8);
const bars = Array.from({ length: 2000 }, (_, i) => {
  const [open, close] = [wave(i), wave(i + 1)];
  return { time: T0 + i * MIN, open, close, high: Math.max(open, close) + 0.1, low: Math.min(open, close) - 0.1, volume: 1 };
});
const before = JSON.parse(fs.readFileSync('state.json', 'utf8'));
let count: number = before.count;
Date.now = () => T0 + (count - 1) * MIN + 1000;
engine.setMarketSourceForTests((async (symbol: string, _tf: string, limit: number) => ({
  symbol, activeProvider: 'KRAKEN', dataSource: 'LIVE', isSynthetic: false, cascadeTrace: [],
  candles: bars.slice(Math.max(0, count - Math.min(500, Math.max(limit, 300))), count),
})) as any);
const id: string = before.id;
const get = (sid = id) => engine.getPropFirmPersistentState().liveSessions.find((s) => s.id === sid)!;
const account = () => {
  const { balanceUsd, dailyFloorUsd, drawdownFloorUsd, totalDays, phaseDay, phase, trades, openPositions } = get();
  return JSON.stringify({ balanceUsd, dailyFloorUsd, drawdownFloorUsd, totalDays, phaseDay, phase, trades, openPositions });
};
const refused = (p: Promise<unknown>) => assert.rejects(p, (e: any) => e.status === 409);

assert.equal(account(), before.account);
await engine.tickChallengeBots();
assert.equal(account(), before.account);
await refused(engine.controlLivePaperChallenge('REMOVE', id));
await refused(engine.controlLivePaperChallenge('ATTACH_BOT', id, undefined, { id: 'x', name: 'x', symbol: 'TEST/USD', timeframe: '5m' } as any));

// Off for 100 candles, still within the candles that can be loaded
const entry = get().openPositions[0].entryTime;
count += 100;
await engine.tickChallengeBots();
assert.equal(get().trades.length, 1); // only the exit of the open trade, at the current price
assert.equal(get().trades[0].entryTime, entry);
assert.match(get().events![0].text, /Lücke/);

// Off for so long that candles are missing: the bot begins again by itself
count += 900;
await engine.tickChallengeBots();
assert.match(get().events![0].text, /neu begonnen/);
assert.equal(get().status, 'ACTIVE');
for (let i = 0; i < 80; i++) {
  count++;
  await engine.tickChallengeBots();
}
assert.ok(get().trades.length >= 2);

// The old challenge keeps the old logic, can be paused, and is not removed silently
assert.equal(get('old1').engine, undefined);
await engine.controlLivePaperChallenge('PAUSE', 'old1');
assert.equal(get('old1').status, 'PAUSED');
await refused(engine.controlLivePaperChallenge('REMOVE', 'old1'));
await engine.controlLivePaperChallenge('ABANDON', 'old1');
await engine.controlLivePaperChallenge('REMOVE', 'old1');
assert.equal(get('old1'), undefined);
process.exit(0);
