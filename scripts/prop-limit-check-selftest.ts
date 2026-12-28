import assert from 'node:assert/strict';
import { checkLossLimits } from '../src/engine/propLimitCheck';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const curve = (...points: [number, number][]) => points.map(([time, equity]) => ({ time, equity }));
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} !== ${b}`);

// 4 percent on each of two days: the daily limit holds, the total one does not
const twoDays = curve([0, 1000], [HOUR, 960], [DAY, 960], [DAY + HOUR, 920]);
const fixed = checkLossLimits(twoDays, 1000, { maxDailyLossPct: 5, maxTotalLossPct: 8, drawdownMode: 'STATIC' });
assert.equal(fixed.held, false); // touching the limit counts as a breach, as in the challenge
near(fixed.worstDayPct, 4);
near(fixed.worstTotalPct, 8);
assert.equal(checkLossLimits(twoDays, 1000, { maxDailyLossPct: 5, maxTotalLossPct: 10, drawdownMode: 'STATIC' }).held, true);
assert.equal(checkLossLimits(twoDays, 1000, { maxDailyLossPct: 3, maxTotalLossPct: 10, drawdownMode: 'STATIC' }).held, false);

// A loss that stays open over midnight: the day counts from the balance, as in the live challenge
const overnight = [[0, 1000], [HOUR, 960], [DAY, 960], [DAY + HOUR, 920]].map(([time, equity]) => ({ time, equity, balance: 1000 }));
const open = checkLossLimits(overnight, 1000, { maxDailyLossPct: 5, maxTotalLossPct: 10, drawdownMode: 'STATIC' });
near(open.worstDayPct, 8);
assert.equal(open.held, false);

// No daily rule: no daily value either
assert.equal(checkLossLimits(twoDays, 1000, { maxDailyLossPct: 0, maxTotalLossPct: 10, drawdownMode: 'STATIC' }).worstDayPct, null);

// Up 4, then down 5 within the day: only the intraday trailing limit counts from the peak
const upDown = curve([0, 1000], [HOUR, 1040], [2 * HOUR, 990]);
near(checkLossLimits(upDown, 1000, { maxDailyLossPct: 0, maxTotalLossPct: 6, drawdownMode: 'STATIC' }).worstTotalPct, 1);
near(checkLossLimits(upDown, 1000, { maxDailyLossPct: 0, maxTotalLossPct: 6, drawdownMode: 'TRAILING_INTRADAY' }).worstTotalPct, 5);
near(checkLossLimits(upDown, 1000, { maxDailyLossPct: 0, maxTotalLossPct: 6, drawdownMode: 'TRAILING_EOD' }).worstTotalPct, 1);

// The trailing floor stops at the starting balance: up 30, down 20 is still above it
const high = curve([0, 1000], [HOUR, 1300], [2 * HOUR, 1100]);
assert.equal(checkLossLimits(high, 1000, { maxDailyLossPct: 0, maxTotalLossPct: 6, drawdownMode: 'TRAILING_INTRADAY' }).held, true);

console.log('prop-limit-check: OK');
