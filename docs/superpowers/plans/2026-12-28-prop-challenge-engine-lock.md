# Prop Challenge Engine and Lock Implementation Plan (Parts C and D)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A prop-firm challenge trades exactly the strategy that Finn chose, on its own paper account with live prices, and is locked from the start until it has ended.

**Architecture:** `src/server/pineLive.ts` already runs scripts and built-in strategies once per closed candle and protects against repeats. It is split so that a challenge can use the same run without the terminal's paper book. The challenge keeps a frozen session of its own. After each run a pure function compares the script's trades with what the challenge has booked and returns the missing steps. The existing rule watcher (daily loss, drawdown, target, phases) stays.

**Tech Stack:** TypeScript, Express, `pinets`, JSON stores, `tsx` self-tests.

**Order:** third of four plans. Task 6 needs the optimizer from plan 2.

## Global Constraints

- Work only in the worktree `~/Projects/omega-nio-cursor`, branch `cursor/zeichentools-propfirm`, based on `d42e315` or later of `claude/pine-engine`. Finn's running app (`~/Projects/omega-nio`, port 3002) is not touched, stopped or restarted.
- Test server: port 3010 with its own Redis on 6399, exactly as in the master prompt. Never use `sigma-redis`.
- Commit after each task on this branch. Stage files one by one. Never commit `node_modules`, `.env*`, `.omega_*` or `data/*.json`. No push and no merge until Finn says so.
- Paper money only. No change to the Kraken block, to `src/server/ctraderPropEngine.ts` or to API keys.
- No invented prices. If data is missing or `isSynthetic` is true, nothing starts and the app says why.
- Keep the look of the app: existing classes, colours, fonts and spacing. UI text is German.
- Do not touch the breakout arrows. No new npm packages. The repository is public: Finn's Pine scripts never go into it.
- There is no JS test runner. Tests are `tsx` self-tests under `scripts/`. After every task: `node_modules/.bin/tsc --noEmit` must exit 0.

## Current facts the implementer must not ignore

- `PropFirmStrategySnapshot` holds neither script nor inputs. `evaluateStrategyEntrySignal` trades fixed templates on the candle that has just begun. It is also used in `ctraderPropEngine.ts`: leave the function as it is.
- `evaluateSessionAgainstOhlc` runs every 5 s and needs stop and target on every position. Trades of a script have none there, the script itself decides the exit.
- `controlLivePaperChallenge` accepts every action at any time.
- `equityHistory` keeps 360 points at 20 s each, which is about two hours.
- A phase change sets the balance back to the account size.
- Trading days only count on days with trades, so a strategy without signals never times out.
- A script can take 120 s. It must not run inside the 5 s rule watcher, because that would stop the loss checks of all challenges.

## Review Focus

- One entry of the script is one paper order, also after a restart and after a trade was closed by hand.
- What is booked is stored in the same file and the same write as the positions (`.omega_prop_firm_store.json`), never in the second file.
- The server refuses locked actions. Hidden buttons are not a lock.
- Missed signals are not traded later.
- Challenges that are already running keep the old logic and are not deleted.

## File Structure

### Create
- `src/server/propChallengeLedger.ts` - lock rules, booking steps, metrics; pure
- `src/server/propPineRunner.ts` - one frozen session per challenge, store `.omega_prop_pine_live.json`
- `scripts/prop-challenge-ledger-selftest.ts`, `scripts/prop-pine-run-selftest.ts`, `scripts/prop-challenge-rules-selftest.ts`

### Modify
- `src/server/pineLive.ts` - split only, behaviour unchanged
- `src/server/propFirmLiveEngine.ts`, `src/types/terminal.ts`, `server.ts`, `src/services/propFirmClient.ts`
- `src/components/PropFirmArenaPage.tsx`, `src/components/PropFirmStudioWindow.tsx`, `src/components/PaperLedgersDrawer.tsx`
- `.gitignore` - add `.omega_prop_pine_live.json` (not covered yet)

---

### Task 1: Pure rules

- [ ] **Step 1: Failing test** `scripts/prop-challenge-ledger-selftest.ts`

```ts
import assert from 'node:assert/strict';
import type { PineLiveTrade } from '../src/types/terminal';
import {
  bookingSteps, challengeMetrics, entryIdOf, isChallengeLocked, markBooked, refusedAction, type BookedEntry,
} from '../src/server/propChallengeLedger';

const running = { lockedAt: 1, status: 'ACTIVE' as const };
for (const a of ['PAUSE', 'RESET', 'REMOVE', 'CLEAR_ACTIVE', 'TOGGLE_AUTO'] as const) {
  assert.ok(refusedAction(running, a), a);
  assert.equal(refusedAction({ ...running, status: 'FAILED_DAILY_LOSS' }, a), null, a);
  assert.equal(refusedAction({ status: 'ACTIVE' }, a), null, `${a} on an old session`);
}
assert.equal(refusedAction(running, 'GIVE_UP'), null);
assert.ok(refusedAction({ ...running, status: 'GAVE_UP' as any }, 'GIVE_UP'));
assert.ok(isChallengeLocked(JSON.parse(JSON.stringify(running)))); // survives the store

const T = 1000; // last closed candle
const open: PineLiveTrade = { key: '1000|L1|L|1', side: 'LONG', entryTime: T, entryPrice: 50, quantity: 2, fee: 1 };
const id = entryIdOf(open.key);
const booked: Record<string, BookedEntry> = {};
const book = (trades: PineLiveTrade[], last: number) => {
  const steps = bookingSteps(trades, booked, last);
  steps.forEach((s) => markBooked(booked, s));
  return steps;
};
assert.deepEqual(book([open], T), [{ type: 'OPEN', entryId: id, side: 'LONG', quantity: 2, price: 50 }]);
assert.deepEqual(book([open], T), []); // same run again, or after a restart

// Partial exit: the row is split and the numbers move, only the closed part is booked
const half: PineLiveTrade[] = [
  { ...open, quantity: 0.5, exitTime: 1100, exitPrice: 55, netPnl: 2 },
  { ...open, key: '1000|L1|L|2', quantity: 1.5 },
];
assert.deepEqual(book(half, 1100), [{ type: 'CLOSE', entryId: id, quantity: 0.5, price: 55 }]);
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
  { type: 'CLOSE', entryId: id, quantity: 2, price: null },
]);

const m = challengeMetrics([100, -50, -30, 60].map((netPnlUsd) => ({ netPnlUsd, feesAndSlippageUsd: 1 })));
assert.equal(m.winRatePct, 50);
assert.equal(m.profitFactor, 2);
assert.equal(m.maxDrawdownUsd, 80);
assert.equal(m.netPnlUsd, 80);
assert.equal(challengeMetrics([]).winRatePct, null);
assert.equal(challengeMetrics([{ netPnlUsd: 5, feesAndSlippageUsd: 0 }]).profitFactor, null);
console.log('prop-challenge-ledger: OK');
```

- [ ] **Step 2: Write** `src/server/propChallengeLedger.ts`

```ts
import type { LivePaperChallengeStatus, PineLiveTrade } from '../types/terminal';

export type ChallengeAction = 'PAUSE' | 'RESUME' | 'RESET' | 'TOGGLE_AUTO' | 'CLEAR_ACTIVE' | 'REMOVE' | 'GIVE_UP';

/** Locked from the start until the challenge has ended. Sessions from before this feature have no lockedAt. */
export const isChallengeLocked = (s: { lockedAt?: number; status: LivePaperChallengeStatus }): boolean =>
  s.lockedAt !== undefined && (s.status === 'ACTIVE' || s.status === 'PAUSED');

/** Reason why an action is refused, or null. */
export function refusedAction(
  s: { lockedAt?: number; status: LivePaperChallengeStatus },
  action: ChallengeAction
): string | null {
  const locked = isChallengeLocked(s);
  if (action === 'GIVE_UP') return locked ? null : 'Nur eine laufende, gesperrte Challenge kann aufgegeben werden.';
  if (!locked) return null;
  return 'Die Challenge läuft und ist gesperrt, bis sie bestanden oder gescheitert ist.';
}

/** What has been booked for one entry of the script, in the script's own quantity. */
export interface BookedEntry { quantity: number; closed: number; skipped?: boolean }

export type BookingStep =
  | { type: 'OPEN'; entryId: string; side: 'LONG' | 'SHORT'; quantity: number; price: number }
  /** price null: the exit happened while the app was off, so it is filled at the current price. */
  | { type: 'CLOSE'; entryId: string; quantity: number; price: number | null }
  | { type: 'SKIP'; entryId: string; quantity: number; entryTime: number };

/** Entry a trade row belongs to. A partial exit splits one entry into several rows. */
export const entryIdOf = (key: string) => key.slice(0, key.lastIndexOf('|'));

/**
 * What still has to be booked so that the challenge account matches the script. Booked entries are never
 * booked again, so repeated runs, restarts and trades that were closed by hand give no second order.
 * Entries from before the last closed candle were missed while the app was off and are skipped.
 */
export function bookingSteps(
  trades: PineLiveTrade[],
  booked: Record<string, BookedEntry>,
  lastClosedBarTime: number
): BookingStep[] {
  const entries = new Map<string, PineLiveTrade[]>();
  for (const t of trades) {
    const id = entryIdOf(t.key);
    entries.set(id, [...(entries.get(id) || []), t]);
  }
  const steps: BookingStep[] = [];
  for (const [entryId, rows] of entries) {
    const quantity = rows.reduce((sum, t) => sum + t.quantity, 0);
    const old = booked[entryId];
    if (old?.skipped) continue;
    if (!old) {
      if (rows[0].entryTime < lastClosedBarTime) {
        steps.push({ type: 'SKIP', entryId, quantity, entryTime: rows[0].entryTime });
        continue;
      }
      steps.push({ type: 'OPEN', entryId, side: rows[0].side, quantity, price: rows[0].entryPrice });
    }
    let done = old?.closed ?? 0;
    const exits = rows.filter((t) => t.exitTime !== undefined).sort((a, b) => a.exitTime! - b.exitTime!);
    for (const t of exits) {
      const part = Math.min(done, t.quantity);
      done -= part;
      const rest = t.quantity - part;
      if (rest <= quantity * 1e-9) continue;
      steps.push({
        type: 'CLOSE',
        entryId,
        quantity: rest,
        price: t.exitTime! < lastClosedBarTime ? null : t.exitPrice!,
      });
    }
  }
  return steps;
}

/** Remembers a step as booked. A trade closed by hand is remembered with closed = quantity. */
export function markBooked(booked: Record<string, BookedEntry>, step: BookingStep): void {
  if (step.type === 'OPEN') booked[step.entryId] = { quantity: step.quantity, closed: 0 };
  else if (step.type === 'SKIP') booked[step.entryId] = { quantity: step.quantity, closed: 0, skipped: true };
  else booked[step.entryId].closed += step.quantity;
}

export interface ChallengeMetrics {
  trades: number;
  winRatePct: number | null;
  profitFactor: number | null;
  avgWinUsd: number | null;
  avgLossUsd: number | null;
  maxDrawdownUsd: number;
  feesUsd: number;
  netPnlUsd: number;
}

/** null means "no value yet" and is shown as a dash, never as 0. Trades oldest first. */
export function challengeMetrics(trades: { netPnlUsd: number; feesAndSlippageUsd: number }[]): ChallengeMetrics {
  const wins = trades.filter((t) => t.netPnlUsd > 0).map((t) => t.netPnlUsd);
  const losses = trades.filter((t) => t.netPnlUsd < 0).map((t) => -t.netPnlUsd);
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdownUsd = 0;
  for (const t of trades) {
    equity += t.netPnlUsd;
    peak = Math.max(peak, equity);
    maxDrawdownUsd = Math.max(maxDrawdownUsd, peak - equity);
  }
  return {
    trades: trades.length,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : null,
    profitFactor: losses.length ? sum(wins) / sum(losses) : null,
    avgWinUsd: wins.length ? sum(wins) / wins.length : null,
    avgLossUsd: losses.length ? sum(losses) / losses.length : null,
    maxDrawdownUsd,
    feesUsd: sum(trades.map((t) => t.feesAndSlippageUsd)),
    netPnlUsd: equity,
  };
}
```

- [ ] **Step 3:** Expected: `prop-challenge-ledger: OK`. Commit.

### Task 2: Split `pineLive.ts`

- [ ] **Step 1: Failing test** `scripts/prop-pine-run-selftest.ts`

```ts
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
```

- [ ] **Step 2: Apply** this change. It moves code and exports it, nothing else:

```diff
diff --git a/src/server/pineLive.ts b/src/server/pineLive.ts
index c6f9ab5..533a557 100644
--- a/src/server/pineLive.ts
+++ b/src/server/pineLive.ts
@@ -32,7 +32,7 @@ const STORE_PATH = path.resolve(process.cwd(), '.omega_pine_live.json');
 const MAX_CANDLES = 10_000;
 const LIVE_TIMEOUT_MS = 120_000;
 
-interface StoredSession extends PineLiveSession {
+export interface StoredSession extends PineLiveSession {
   /** Empty for the built-in logic, which runs with the settings saved in `builtin`. */
   source: string;
   builtin?: StrategyDefinition;
@@ -43,6 +43,8 @@ interface StoredSession extends PineLiveSession {
   tradeFrom: number;
   candles: OHLCVCandle[];
   lastPrice: number;
+  /** Equity of the script after its last run. */
+  equity?: number;
   /** Prices of other symbols as the script saw them. They stay as they are, like the session's candles. */
   symbolBars?: SymbolBars;
   /** Open of the bar the last run filled orders at. The exchange may still correct it afterwards. */
@@ -116,7 +118,7 @@ export function backtestSymbolLoader(
   return symbolLoader(strategy.timeframe, fetchCandles, sameRun ? s.symbolBars : undefined);
 }
 
-type FetchCandles = (
+export type FetchCandles = (
   symbol: string,
   timeframe: StrategyDefinition['timeframe'],
   limit: number
@@ -162,7 +164,7 @@ const slim = (c: OHLCVCandle): OHLCVCandle => ({
 export function getPineLiveSession(strategyId: string): PineLiveSession | null {
   const s = store().get(sanitizeStrategyId(strategyId));
   if (!s) return null;
-  const { source: _s, builtin: _b, inputs: _i, candles: _c, initialCapital: _k, provider: _p, lastPrice: _l, tradeFrom: _t, fillBar: _f, symbolBars: _y, ...view } = s;
+  const { source: _s, builtin: _b, inputs: _i, candles: _c, initialCapital: _k, provider: _p, lastPrice: _l, tradeFrom: _t, fillBar: _f, symbolBars: _y, equity: _q, ...view } = s;
   return view;
 }
 
@@ -230,18 +232,14 @@ function applyRun(s: StoredSession, raw: Pick<RawPineResult, 'strategy'>): void
   s.trades = next;
 }
 
-export async function startPineLive(
+/** Checks a strategy on real prices and freezes it as a session. Stores nothing and books nothing. */
+export async function createPineSession(
   strategy: StrategyDefinition,
   fetchCandles: FetchCandles,
   now = Date.now()
-): Promise<PineLiveSession> {
+): Promise<StoredSession> {
   const source = strategy.pineSource?.trim() || '';
   const builtin = source ? undefined : (JSON.parse(JSON.stringify(strategy)) as StrategyDefinition);
-  if (store().get(sanitizeStrategyId(strategy.id))?.running) throw new Error('Diese Strategie läuft bereits.');
-  const book = getOrCreateStrategyPaperBook(strategy.id);
-  if (book.positions.length) {
-    throw new Error('Im Papier-Konto dieser Strategie sind noch Positionen offen. Bitte zuerst schließen.');
-  }
   const data = await fetchCandles(strategy.symbol, strategy.timeframe, strategy.lookbackBars || 300);
   if (data.isSynthetic) throw new Error('Keine echten Marktdaten verfügbar. Die Strategie wurde nicht gestartet.');
   const symbolBars: SymbolBars = {};
@@ -255,7 +253,7 @@ export async function startPineLive(
   });
   if (!raw.strategy) throw new Error('Das Skript ist ein Indikator. Nur strategy()-Skripte können handeln.');
   const lastClosed = closedCandles[closedCandles.length - 1].time;
-  const session: StoredSession = {
+  return {
     strategyId: strategy.id,
     strategyName: strategy.name,
     symbol: data.symbol,
@@ -277,7 +275,21 @@ export async function startPineLive(
     candles: closedCandles.map(slim),
     symbolBars,
     lastPrice: data.candles[data.candles.length - 1].close,
+    equity: raw.strategy.equity,
   };
+}
+
+export async function startPineLive(
+  strategy: StrategyDefinition,
+  fetchCandles: FetchCandles,
+  now = Date.now()
+): Promise<PineLiveSession> {
+  if (store().get(sanitizeStrategyId(strategy.id))?.running) throw new Error('Diese Strategie läuft bereits.');
+  const book = getOrCreateStrategyPaperBook(strategy.id);
+  if (book.positions.length) {
+    throw new Error('Im Papier-Konto dieser Strategie sind noch Positionen offen. Bitte zuerst schließen.');
+  }
+  const session = await createPineSession(strategy, fetchCandles, now);
   store().set(sanitizeStrategyId(strategy.id), session);
   persist();
   saveStrategyPaperBook(applyLiveToBook(book));
@@ -307,7 +319,7 @@ export function stopPineLive(
   return getPineLiveSession(strategyId);
 }
 
-async function tickSession(s: StoredSession, fetchCandles: FetchCandles, now: number): Promise<boolean> {
+export async function tickSession(s: StoredSession, fetchCandles: FetchCandles, now: number): Promise<boolean> {
   const tfMs = PINE_TIMEFRAMES[s.timeframe].ms;
   if (now < s.lastBarTime + 2 * tfMs) return false; // no newly closed bar yet
   const missing = Math.ceil((now - s.lastBarTime) / tfMs);
@@ -341,6 +353,7 @@ async function tickSession(s: StoredSession, fetchCandles: FetchCandles, now: nu
   if (!s.running) return false; // stopped while the script was running
   s.lastPrice = forming.close; // also the closing price if applyRun stops the session
   applyRun(s, raw);
+  s.equity = raw.strategy?.equity;
   s.candles = candles;
   s.symbolBars = symbolBars;
   s.lastBarTime = candles[candles.length - 1].time;
```

- [ ] **Step 3:** Expected: `prop-pine-run: OK` with as many opens as trades. Then start and stop a strategy on paper in the terminal on port 3010 to see that it works as before. Commit.

### Task 3: Runner per challenge

**Interfaces** (`src/server/propPineRunner.ts`):
```ts
export function addChallengeRun(challengeId: string, session: StoredSession): void;
export function getChallengeRun(challengeId: string): StoredSession | null;
export function removeChallengeRun(challengeId: string): void;
/** Advances every running session once. onRun gets each session that changed, or its error. */
export function tickChallengeRuns(
  fetchCandles: FetchCandles,
  isActive: (challengeId: string) => boolean,
  onRun: (challengeId: string, session: StoredSession, error?: { message: string; retry: boolean }) => void,
  now?: number
): Promise<void>;
```

New optional fields in `src/types/terminal.ts`:
```ts
// LivePaperChallengeSession
lockedAt?: number;                       // missing on old challenges
run?: {
  strategyId: string; strategyName: string; isScript: boolean;
  inputs: Record<string, PineInputValue>;
  sizeFactor: number;                    // account size / equity of the script
  booked: Record<string, { quantity: number; closed: number; skipped?: boolean }>;
  stoppedReason?: string;
  gaps: { from: number; to: number; skipped: number }[];
};
// LivePaperPosition
entryId?: string;                        // trade of the strategy, else by hand or old logic
// LivePaperTradeLog
source?: 'STRATEGY' | 'MANUAL';
// exitReason: add 'STRATEGY' | 'STRATEGY_STOPPED' | 'GAVE_UP'
// rMultiple: number | null              (null when there was no stop)
// LivePaperChallengeStatus: add 'GAVE_UP'
```

- [ ] **Step 1: Start.** `startLivePaperChallenge` gets the full `StrategyDefinition` and calls `createPineSession` first. It already refuses indicators and synthetic data. Then create the challenge with `lockedAt`, `run`, a deep copy of preset and costs, and `sizeFactor = accountSizeUsd / session.equity`. Refuse if the equity is not above 0. Write the run store before the challenge store; a run without a challenge is removed at the next start of the server.
- [ ] **Step 2: Own timer** in `server.ts`, every 10 s with a busy flag, next to `tickPineLive`, using `fetchPineCandles`. The 5 s watcher stays alone.
- [ ] **Step 3: Booking** (`bookRun(session, run)` in `propFirmLiveEngine.ts`, synchronous). If the status is no longer `ACTIVE`, do nothing. For every step of `bookingSteps(run.trades, session.run.booked, run.lastBarTime)`:
  - `OPEN`: position with `entryId`, quantity times `sizeFactor`, price of the script as the middle price, then spread, slippage and commission of the challenge through `computeFillPrice`. The script's own commission is not booked as well.
  - `CLOSE`: close that part of the position, `price ?? lastLivePrice`, reason `STRATEGY`. Split the entry fee in proportion to the quantity.
  - `SKIP`: only add it to `gaps`.
  - call `markBooked`, and after all steps `persistStore()` once.
- [ ] **Step 4: Rule watcher.** For positions with `entryId` skip the stop and target check in `evaluateSessionAgainstOhlc`, but keep them in floating profit and in the worst case of the candle. Skip section 5 (`evaluateStrategyEntrySignal`) when `session.run` exists. Limits of 3 and 6 positions do not apply to the strategy's trades.
- [ ] **Step 5: Phase change.** The existing code closes all positions. In addition set `closed = quantity` for all booked entries and `sizeFactor = accountSizeUsd / run.equity`. Old trades are then never booked again.
- [ ] **Step 6: Errors.** Error with `retry`: show it, try again. "Die App war zu lange aus": make a new session from the frozen strategy with `createPineSession`, close open strategy positions at the current price with `STRATEGY_STOPPED`, clear `booked`, add the gap. Any other error (for example a repainting script): close strategy positions with `STRATEGY_STOPPED`, set `stoppedReason`, leave the challenge active for the rules, trades by hand and giving up.
- [ ] **Step 7: Equity history.** When it is longer than `MAX_EQUITY_POINTS`, drop every second point of the older half instead of the oldest ones, so the whole course stays visible.
- [ ] tsc, commit.

### Task 4: Lock

- [ ] **Step 1:** At the top of `controlLivePaperChallenge` call `refusedAction(session, action)`. If it returns a text, throw an error with `status = 409`; the endpoint answers with this status and text. `CLEAR_ACTIVE` without a session id skips locked challenges; if only locked ones are left it answers 409.
- [ ] **Step 2:** Add `GIVE_UP` to the allowed actions: `liquidateAllAndTerminate(session, price, 'GAVE_UP', 'Challenge aufgegeben.', 'GAVE_UP', now)`. It counts as failed in the history and in all statistics.
- [ ] **Step 3:** If a challenge ends, its run session is stopped. `REMOVE` after the end also calls `removeChallengeRun`.
- [ ] **Step 4:** The KILL button keeps its present behaviour. Read its code first and write down in the commit message what it does with challenges.
- [ ] Commit.

### Task 5: Self-test of the rules

- [ ] `scripts/prop-challenge-rules-selftest.ts` with fixed candles, in a temporary directory (`process.chdir` before the import, because the store paths come from `process.cwd()`):
  - backtest and challenge give the same entry and exit times for the same script and inputs
  - another input before the start changes the trades, a change to the strategy after the start does not
  - every refused action gives an error, also after the store was read again
  - two challenges with the same strategy: closing a trade in one leaves the other unchanged
  - daily loss, total loss, phase 1 to 2, passed and given up each end with the right status and without open positions
  - a strategy trade closed by hand is in the log exactly once
  - an old session without `lockedAt` and `run` loads and can still be paused and removed
- [ ] Commit.

### Task 6: Flow in the UI

- [ ] In the start area of `PropFirmArenaPage.tsx`: choose challenge, choose strategy, set inputs (reuse the fields of `PineControls`), optimize, start. The launch source `CURRENT_SIDEBAR` and saved strategies send the full `StrategyDefinition`.
- [ ] The optimizer from plan 2 opens from here and shows per variant whether it would have kept the loss limits of the chosen challenge. Calculate this from the closed trades of the variant, grouped by UTC day, and label it as an estimate, because open losses are not included.
- [ ] Hide "Risiko pro Trade" for scripts and show "Größe, Stop und Ziel kommen vom Skript".
- [ ] Before the start a confirmation: "Danach ist die Challenge gesperrt, bis sie bestanden oder gescheitert ist."
- [ ] Locked challenges show a lock and only "Challenge aufgeben" with a question. Old ones show "alte Logik".
- [ ] `PaperLedgersDrawer.tsx`: each challenge once under "PROP LIVE PAPER", never among the normal accounts.
- [ ] tsc, `npm run build`, commit.

**Done when** all self-tests pass, and on port 3010 a challenge was started with a script, refused a pause through `curl` with 409, and was still locked with the same account after a server restart.
