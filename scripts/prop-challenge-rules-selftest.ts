import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OHLCVCandle, PropFirmPreset, StrategyDefinition } from '../src/types/terminal';

// The store paths come from the working directory, so the test runs in an empty one.
// node_modules is linked there because the script engine is loaded from the working directory.
const repo = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop-rules-'));
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'));
process.chdir(dir);
const engine = await import('../src/server/propFirmLiveEngine');
const { runPineBacktest } = await import('../src/server/pineRunner');
const { PROP_FIRM_PRESETS } = await import('../src/engine/propFirmSimulator');

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 5, 2);
const wave = (k: number) => 100 + 10 * Math.sin(k / 8);
const bar = (i: number, open: number, close: number): OHLCVCandle => ({
  time: T0 + i * MIN, open, close, high: Math.max(open, close) + 0.1, low: Math.min(open, close) - 0.1, volume: 1,
});
let bars = Array.from({ length: 900 }, (_, i) => bar(i, wave(i), wave(i + 1)));
let count = 300;
let synthetic = false;
let offline = false;
Date.now = () => T0 + (count - 1) * MIN + 1000;
engine.setMarketSourceForTests((async (symbol: string, _tf: string, limit: number) => {
  if (offline) throw new Error('offline');
  return {
    symbol: symbol.toUpperCase(), activeProvider: 'KRAKEN', dataSource: 'LIVE', isSynthetic: synthetic,
    candles: bars.slice(Math.max(0, count - Math.max(limit, 300)), count), cascadeTrace: [],
  };
}) as any);

const pineSource = `//@version=6
strategy("t", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=50)
len = input.int(5, "Len")
if ta.crossover(close, ta.sma(close, len))
    strategy.entry("L", strategy.long)
if ta.crossunder(close, ta.sma(close, len))
    strategy.close("L")`;
const bot = (over: Partial<StrategyDefinition> = {}) =>
  ({ id: 's1', name: 'Welle', symbol: 'TEST/USD', timeframe: '1m', lookbackBars: 300, initialCapital: 1000, pineSource, ...over }) as StrategyDefinition;
const preset = (over: Partial<PropFirmPreset> = {}): PropFirmPreset => ({
  ...PROP_FIRM_PRESETS[0], accountSizeUsd: 10_000, evaluationModel: '2_STEP' as any, phase1TargetPct: 50, phase2TargetPct: 50,
  payoutTargetPct: 50, maxDailyLossPct: 5, maxTotalLossPct: 10, drawdownMode: 'STATIC' as any, minTradingDays: 0,
  maxTradingDays: 1000, consistencyMaxDayPct: 0, ...over,
});
const free = { spreadBps: 0, commissionPctPerSide: 0, slippageBps: 0 } as any;
const start = async (p = preset(), b = bot(), friction = free) =>
  (await engine.startLivePaperChallenge({ preset: p, bot: b, strategy: { friction, riskPerTradePct: 1, slAtrMult: 2, tpRMultiple: 50, leverage: 50 } })).sessionId;
const state = () => engine.getPropFirmPersistentState();
const get = (id: string) => state().liveSessions.find((s) => s.id === id)!;
const inHistory = (id: string) => state().history.find((h) => h.id === id);
const control = (id: string, action: any, b?: StrategyDefinition) => engine.controlLivePaperChallenge(action, id, undefined, b);
const step = async () => {
  await engine.tickChallengeBots();
  await engine.tickLivePaperChallenge();
};
const run = async (n: number) => {
  while (n-- > 0) {
    count++;
    await step();
  }
};
const refused = (p: Promise<unknown>, text: RegExp) =>
  assert.rejects(p, (e: any) => e.status === 409 && text.test(e.message));
const account = (id: string) => {
  const { balanceUsd, dailyFloorUsd, drawdownFloorUsd, totalDays, phaseDay, phase, trades, openPositions } = get(id);
  return JSON.stringify({ balanceUsd, dailyFloorUsd, drawdownFloorUsd, totalDays, phaseDay, phase, trades, openPositions });
};
const remove = async (id: string) => {
  if (['ACTIVE', 'PAUSED'].includes(get(id).status)) await control(id, 'ABANDON');
  await control(id, 'REMOVE');
};

// Nothing starts without real prices or with an indicator
synthetic = true;
await assert.rejects(start(), /echten Marktdaten/);
synthetic = false;
await assert.rejects(start(preset(), bot({ pineSource: '//@version=6\nindicator("i")\nplot(close)' })), /Indikator/);
assert.equal(state().liveSessions.length, 0);

// 1. Same script, same inputs: challenge = backtest. Another input: other trades. Two accounts, one untouched by the other.
const first = count;
const a = await start(preset({ minTradingDays: 90 })); // the wave earns so well that the target would come too early
// No daily limit here, because a position without its bot runs into a loss further down
const b = await start(preset({ maxDailyLossPct: 0, maxTotalLossPct: 40, minTradingDays: 90 }), bot({ id: 's2', pineInputs: {} }));
const raw = (await (await import('../src/server/pineRunner')).executePine(pineSource, bars.slice(0, count), { symbol: 'TEST/USD', timeframe: '1m', now: Date.now() })).raw;
const c = await start(preset(), bot({ id: 's3', pineInputs: { [raw.inputs[0].id]: 13 } }));
await run(140);
const times = (id: string) => [...get(id).trades].reverse().map((t) => [t.side, t.entryTime, t.exitTime]);
const back = await runPineBacktest(bot(), bars.slice(0, count), 'KRAKEN', 'TEST/USD');
const expected = [...back.trades].reverse()
  .filter((t) => t.entryTime >= T0 + first * MIN && t.exitReason !== 'END_OF_DATA')
  .map((t) => [t.side, t.entryTime, t.exitTime]);
assert.ok(expected.length >= 2);
assert.deepEqual(times(a), expected);
assert.deepEqual(times(b), expected);
assert.notDeepEqual(times(c), expected);
assert.ok(get(a).trades.every((t) => t.source === 'STRATEGY' && t.rMultiple === null));
assert.equal((get(a).run as any).booked, undefined);
// About half of the account per trade. The script may have earned a little more before its first trade here.
const size = get(a).trades.at(-1)!.notionalUsd;
assert.ok(size > 4900 && size < 5600, String(size));
await remove(c);

// 2. A strategy trade closed by hand is booked once and does not come back
while (!get(a).openPositions.length) await run(1);
const pos = get(a).openPositions[0];
const other = account(b);
const beforeClose = get(a).trades.length;
await Promise.all([engine.closeLivePaperPositionById(pos.id, a), engine.closeLivePaperPositionById(pos.id, a)]);
assert.equal(get(a).trades.length, beforeClose + 1);
assert.equal(get(a).trades[0].exitReason, 'MANUAL');
assert.equal(get(a).trades[0].source, 'STRATEGY');
assert.equal(account(b), other);
await step();
assert.equal(get(a).openPositions.length, 0);
const openInB = () => get(b).openPositions.some((p) => p.entryId === pos.entryId);
while (openInB()) await run(1);
assert.equal(get(a).trades.filter((t) => t.entryTime === pos.entryTime).length, 1);

// 3. Detach and swap leave the account alone and never fail the challenge
while (!get(b).openPositions.length) await run(1);
const kept = account(b);
await control(b, 'DETACH_BOT');
assert.equal(account(b), kept);
assert.equal(get(b).run, null);
assert.equal(get(b).status, 'ACTIVE');
await refused(control(b, 'DETACH_BOT'), /kein Bot/);
await refused(control(b, 'TOGGLE_AUTO'), /kein Bot/);
await run(20);
assert.equal(get(b).openPositions.length, 1); // still open, still valued
assert.equal(get(b).openPositions[0].currentPrice, bars[count - 1].close);
await refused(control(b, 'ATTACH_BOT', bot({ timeframe: '5m' })), /demselben Symbol/);
await refused(control(b, 'ATTACH_BOT', bot({ symbol: 'OTHER/USD' })), /demselben Symbol/);
assert.equal(get(b).run, null);
const beforeSwap = account(b);
await control(b, 'ATTACH_BOT', bot({ id: 'n', name: 'Neu', pineInputs: { [raw.inputs[0].id]: 13 } }));
assert.equal(account(b), beforeSwap);
const attachedAt = Date.now();
const oldPosition = get(b).openPositions[0].id;
await run(60);
assert.ok(get(b).openPositions.some((p) => p.id === oldPosition), 'the new bot does not close the old position');
assert.ok(get(b).trades.some((t) => t.entryReason?.includes('Neu')));
assert.ok(get(b).trades.filter((t) => t.entryReason?.includes('Neu')).every((t) => t.entryTime > attachedAt - MIN));
await refused(control(b, 'REMOVE'), /noch gültig/);
await refused(control(b, 'CLEAR_ACTIVE'), /noch gültig/);

// 4. Pause: nothing is traded afterwards for the missed time, no failure
await control(a, 'PAUSE');
await refused(control(a, 'REMOVE'), /noch gültig/);
await refused(control(a, 'PAUSE'), /schon pausiert/);
await refused(engine.openManualLivePaperOrder({ sessionId: a, side: 'LONG' }), /läuft gerade nicht/);
const pausedTrades = get(a).trades.length + get(a).openPositions.length;
count += 100;
await control(a, 'RESUME');
await step();
assert.ok(get(a).trades.length + get(a).openPositions.length <= pausedTrades + 1);
assert.match(get(a).events![0].text, /Lücke/);
assert.equal(get(a).status, 'ACTIVE');

// 5. Auto off: exits yes, entries no
await control(a, 'TOGGLE_AUTO');
while (get(a).openPositions.length) await run(1);
const autoOff = get(a).trades.length;
await run(60);
assert.equal(get(a).trades.length + get(a).openPositions.length, autoOff);
await control(a, 'TOGGLE_AUTO');
await run(60);
assert.ok(get(a).trades.length + get(a).openPositions.length > autoOff);

// 6. By hand: a double click is one order, no price is no order
const orders = get(a).openPositions.length;
await Promise.all([1, 2].map(() => engine.openManualLivePaperOrder({ sessionId: a, side: 'SHORT', requestId: 'r1' })));
await engine.openManualLivePaperOrder({ sessionId: a, side: 'SHORT', requestId: 'r1' });
assert.equal(get(a).openPositions.length, orders + 1);
for (const kind of ['offline', 'synthetic'] as const) {
  if (kind === 'offline') offline = true; else synthetic = true;
  await assert.rejects(engine.openManualLivePaperOrder({ sessionId: a, side: 'LONG', requestId: kind }), /Kein aktueller Kurs/);
  offline = synthetic = false;
}
assert.equal(get(a).openPositions.length, orders + 1);

// 7. New attempt and abort are no failures
await control(a, 'RESET');
assert.equal(get(a), undefined);
assert.equal(inHistory(a)!.status, 'RESET_NEW_ATTEMPT');
const again = state().liveSessions.find((s) => s.run?.strategyName === 'Welle')!;
assert.equal(again.balanceUsd, 10_000);
assert.equal(again.trades.length, 0);
await control(again.id, 'ABANDON');
assert.equal(get(again.id).status, 'ABANDONED');
assert.equal(inHistory(again.id)!.status, 'ABANDONED');
await refused(control(again.id, 'RESUME'), /schon beendet/);
await control(again.id, 'REMOVE');
await remove(b);
assert.ok(state().history.every((h) => !/FAILED|TIMED/.test(h.status)));

// 8. The rules themselves. The price leaves the wave, a position by hand takes the loss or the profit.
const jump = async (id: string, factor: number) => {
  const p = bars[count - 1].close;
  bars[count] = bar(count, p, p * factor);
  await run(1);
};
const quiet = bot({ pineSource: pineSource.replace('crossover(close', 'crossover(close * 0') });
bars = Array.from({ length: 900 }, (_, i) => bar(i, 100, 100));
count = 400;
const day = await start(preset(), quiet);
await engine.openManualLivePaperOrder({ sessionId: day, side: 'LONG', riskPct: 6 });
await jump(day, 0.5);
assert.equal(get(day).status, 'FAILED_DAILY_LOSS');
assert.equal(get(day).openPositions.length, 0);
assert.equal(inHistory(day)!.status, 'FAILED_DAILY_LOSS');
await control(day, 'REMOVE');

bars = Array.from({ length: 900 }, (_, i) => bar(i, 100, 100));
const total = await start(preset({ maxDailyLossPct: 0 }), quiet);
await engine.openManualLivePaperOrder({ sessionId: total, side: 'LONG', riskPct: 10 });
await jump(total, 0.5);
if (get(total).status === 'ACTIVE') {
  bars = Array.from({ length: 900 }, (_, i) => bar(i, 100, 100));
  await engine.openManualLivePaperOrder({ sessionId: total, side: 'LONG', riskPct: 10 });
  await jump(total, 0.5);
}
assert.equal(get(total).status, 'FAILED_MAX_DRAWDOWN');
await control(total, 'REMOVE');

const targets = await start(preset({ phase1TargetPct: 1, phase2TargetPct: 1, payoutTargetPct: 1 }), quiet);
for (const phase of [2, 3, null]) {
  bars = Array.from({ length: 900 }, (_, i) => bar(i, 100, 100));
  await engine.openManualLivePaperOrder({ sessionId: targets, side: 'LONG', riskPct: 2 });
  await jump(targets, 1.05);
  if (phase) {
    assert.equal(get(targets).phase, phase);
    assert.equal(get(targets).balanceUsd, 10_000);
    assert.equal(get(targets).status, 'ACTIVE');
  } else {
    assert.equal(get(targets).status, 'PASSED_FUNDED');
  }
  assert.equal(get(targets).openPositions.length, 0);
}

// 9. After a restart: same account, same rules, nothing twice, missed signals are not traded
bars = Array.from({ length: 900 }, (_, i) => bar(i, wave(i), wave(i + 1)));
count = 420;
const kept2 = await start();
while (!get(kept2).openPositions.length) await run(1);
// An old challenge from before: no engine, no run
const file = path.join(dir, '.omega_prop_firm_store.json');
const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
const { engine: _e, run: _r, events: _v, requestIds: _q, ...old } = structuredClone(saved.liveSessions.find((s: any) => s.id === kept2));
saved.liveSessions.push({ ...old, id: 'old1', openPositions: [], trades: [], autoTradeEnabled: false });
fs.writeFileSync(file, JSON.stringify(saved));
fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ id: kept2, count, account: account(kept2) }));
const { spawnSync } = await import('node:child_process');
const child = path.join(repo, 'scripts', 'prop-challenge-restart-child.ts');
const res = spawnSync(path.join(repo, 'node_modules/.bin/tsx'), [child], { cwd: dir, encoding: 'utf8' });
assert.equal(res.status, 0, res.stdout + res.stderr);
process.chdir(repo);
fs.rmSync(dir, { recursive: true });
console.log('prop-challenge-rules: OK');
process.exit(0);
