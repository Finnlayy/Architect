import assert from 'node:assert/strict';
import type { PineLiveTrade } from '../src/types/terminal';
import {
  bookingSteps, entryIdOf, markBooked, refusedAction, type BookedEntry,
} from '../src/server/propChallengeLedger';
import { challengeMetrics } from '../src/engine/propChallengeMetrics';

const valid = { status: 'ACTIVE' as const, engine: 'STRATEGY' as const, run: {} };
for (const status of ['ACTIVE', 'PAUSED'] as const) {
  for (const a of ['REMOVE', 'CLEAR_ACTIVE'] as const) assert.match(refusedAction({ ...valid, status }, a)!, /noch gültig/);
  for (const a of ['TOGGLE_AUTO', 'DETACH_BOT', 'ATTACH_BOT', 'ABANDON', 'RESET'] as const) {
    assert.equal(refusedAction({ ...valid, status }, a), null, a);
  }
}
assert.equal(refusedAction(valid, 'PAUSE'), null);
assert.ok(refusedAction(valid, 'RESUME'));
assert.ok(refusedAction({ ...valid, run: null }, 'DETACH_BOT'));
assert.equal(refusedAction({ ...valid, run: null }, 'ATTACH_BOT'), null);
assert.equal(refusedAction({ status: 'ACTIVE' }, 'DETACH_BOT'), null); // old challenge with the fixed templates
for (const status of ['FAILED_DAILY_LOSS', 'PASSED_FUNDED', 'ABANDONED', 'RESET_NEW_ATTEMPT'] as const) {
  assert.equal(refusedAction({ ...valid, status }, 'REMOVE'), null);
  for (const a of ['PAUSE', 'ABANDON', 'ATTACH_BOT'] as const) assert.ok(refusedAction({ ...valid, status }, a));
}

const T = 1000; // last closed candle
const open: PineLiveTrade = { key: '1000|L1|L|1', side: 'LONG', entryTime: T, entryPrice: 50, quantity: 2, fee: 1 };
const id = entryIdOf(open.key);
const booked: Record<string, BookedEntry> = {};
const book = (trades: PineLiveTrade[], last: number) => {
  const steps = bookingSteps(trades, booked, last);
  steps.forEach((s) => markBooked(booked, s));
  return steps;
};
assert.deepEqual(book([open], T), [{ type: 'OPEN', entryId: id, side: 'LONG', quantity: 2, price: 50, time: T }]);
assert.deepEqual(book([open], T), []); // same run again, or after a restart

// Partial exit: the row is split and the numbers move, only the closed part is booked
const half: PineLiveTrade[] = [
  { ...open, quantity: 0.5, exitTime: 1100, exitPrice: 55, netPnl: 2 },
  { ...open, key: '1000|L1|L|2', quantity: 1.5 },
];
assert.deepEqual(book(half, 1100), [{ type: 'CLOSE', entryId: id, quantity: 0.5, price: 55, time: 1100 }]);
assert.deepEqual(book(half, 1200), []);

// Closed by hand: the later exit of the script books nothing
booked[id].closed = booked[id].quantity;
const all: PineLiveTrade[] = [half[0], { ...half[1], exitTime: 1300, exitPrice: 40, netPnl: -15 }];
assert.deepEqual(book(all, 1300), []);

// App was off: old entry skipped for good, late exit at the current price
const missed: PineLiveTrade = { ...open, key: '1400|L1|L|1', entryTime: 1400 };
assert.deepEqual(book([...all, missed], 1900).map((s) => s.type), ['SKIP']);
assert.deepEqual(book([...all, { ...missed, exitTime: 1900, exitPrice: 1 }], 1900), []);
const late: Record<string, BookedEntry> = { [id]: { quantity: 2, closed: 0 } };
assert.deepEqual(bookingSteps([{ ...open, exitTime: 1500, exitPrice: 45 }], late, 1900), [
  { type: 'CLOSE', entryId: id, quantity: 2, price: null, time: 1500 },
]);

const m = challengeMetrics([100, -50, -30, 60].map((netPnlUsd) => ({ netPnlUsd, feesAndSlippageUsd: 1 })));
assert.equal(m.winRatePct, 50);
assert.equal(m.profitFactor, 2);
assert.equal(m.maxDrawdownUsd, 80);
assert.equal(m.netPnlUsd, 80);
assert.equal(challengeMetrics([]).winRatePct, null);
assert.equal(challengeMetrics([{ netPnlUsd: 5, feesAndSlippageUsd: 0 }]).profitFactor, null);
console.log('prop-challenge-ledger: OK');
