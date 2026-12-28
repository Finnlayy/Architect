import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OHLCVCandle, PropFirmPreset, StrategyDefinition } from '../src/types/terminal';

// A bot that has to begin again after missing candles must still trade the size of the challenge account.
// The stores belong to the working directory, so the test runs in an empty one.
const repo = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop-restart-'));
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'));
process.chdir(dir);
const engine = await import('../src/server/propFirmLiveEngine');
const { PROP_FIRM_PRESETS } = await import('../src/engine/propFirmSimulator');

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 5, 2);
// Flat waves first, much larger ones later: the script earns far more in the second window
const wave = (k: number) => 100 + (k < 500 ? 2 : 20) * Math.sin(k / 8);
const bars: OHLCVCandle[] = Array.from({ length: 1200 }, (_, i) => {
  const [open, close] = [wave(i), wave(i + 1)];
  return { time: T0 + i * MIN, open, close, high: Math.max(open, close) + 0.1, low: Math.min(open, close) - 0.1, volume: 1 };
});
let count = 300;
Date.now = () => T0 + (count - 1) * MIN + 1000;
// Never more than 300 candles, so a long break leaves a gap
engine.setMarketSourceForTests((async (symbol: string) => ({
  symbol, activeProvider: 'KRAKEN', dataSource: 'LIVE', isSynthetic: false, candles: bars.slice(count - 300, count), cascadeTrace: [],
})) as any);

const bot = {
  id: 's', name: 'Welle', symbol: 'TEST/USD', timeframe: '1m', lookbackBars: 300, initialCapital: 1000,
  pineSource: `//@version=6
strategy("t", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=50)
if ta.crossover(close, ta.sma(close, 5))
    strategy.entry("L", strategy.long)
if ta.crossunder(close, ta.sma(close, 5))
    strategy.close("L")`,
} as StrategyDefinition;
const preset = {
  ...PROP_FIRM_PRESETS[0], accountSizeUsd: 10_000, phase1TargetPct: 90, maxDailyLossPct: 0, maxTotalLossPct: 90,
  drawdownMode: 'STATIC', minTradingDays: 90, maxTradingDays: 1000, consistencyMaxDayPct: 0,
} as PropFirmPreset;
const friction = { spreadBps: 0, commissionPctPerSide: 0, slippageBps: 0 };
const { sessionId } = await engine.startLivePaperChallenge({
  preset, bot, strategy: { friction, riskPerTradePct: 1, slAtrMult: 2, tpRMultiple: 50, leverage: 50 } as any,
});
const session = () => engine.getPropFirmPersistentState().liveSessions.find((s) => s.id === sessionId)!;
const step = async () => {
  await engine.tickChallengeBots();
  await engine.tickLivePaperChallenge();
};

const before = session().run!.sizeFactor;
count = 1000;
await step();
assert.match(session().events![0].text, /neu begonnen/);
assert.ok(session().run!.sizeFactor < before * 0.8, 'the later window earned more, so the factor must shrink');

const equity = session().equityUsd;
while (!session().openPositions.length) {
  count++;
  await step();
}
const share = session().openPositions[0].notionalUsd / equity;
// The script may still earn on the trade it was in when it began again, so a little more than half is right
assert.ok(share > 0.45 && share < 0.65, `about half of the account expected, got ${share}`);

process.chdir(repo);
fs.rmSync(dir, { recursive: true });
console.log('prop-bot-restart: OK');
process.exit(0);
