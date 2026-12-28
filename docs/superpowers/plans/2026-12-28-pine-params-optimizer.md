# Pine Parameters and Optimizer Implementation Plan (Part B)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Changed script inputs really change chart, backtest and paper trading, and the optimizer can vary the inputs of a loaded Pine script.

**Architecture:** The browser sends script, inputs and ranges once. The server loads the candles once, runs every variant through the existing `executePine` on exactly these candles, and keeps the job in memory. The browser polls progress. "Übernehmen" writes `pineInputs`.

**Tech Stack:** TypeScript, Express, `pinets` 0.13.2 through `src/server/pineRunner.ts`, `tsx` self-tests.

**Order:** second of four plans.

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

- `executePine(source, candles, { symbol, timeframe, inputs?, now?, timeoutMs?, loadSymbol? })` returns `{ raw, closedCandles }`. Each call runs in its own worker.
- `runPineBacktest(strategy, candles, provider, symbol, loadSymbol?)` builds the metrics that the backtest window shows. The optimizer must report the same numbers, so use this function per variant and do not calculate metrics a second time.
- `PineInputMeta` is `{ id, title, type, defval, options?, minval?, maxval?, step? }`. Values are in `strategy.pineInputs`, keyed by `id`.
- `OptimizerBenchmarkWindow.tsx`, `strategyOptimizer.worker.ts` and `quantStrategyEngine.ts` never look at `pineSource`. Today a loaded script is silently ignored there.
- `/api/backtest/run` saves the strategy on every call. Do not use it for variants.
- Scripts may read other symbols. Load these prices once per job as well, with a cache around `loadSymbol`.

## Review Focus

- Every variant sees the same candles and the same `now`.
- The best variant gives the same result in the normal backtest on the same candles.
- Closing the window or pressing cancel stops the remaining runs on the server.
- Built-in strategies keep today's optimizer without any change.

## File Structure

### Create
- `src/engine/pineParameterGrid.ts` - ranges to variants
- `src/server/pineOptimizer.ts` - jobs, two runs in parallel, cancel
- `scripts/pine-parameter-grid-selftest.ts`, `scripts/pine-optimizer-selftest.ts`, `scripts/pine-inputs-selftest.ts`

### Modify
- `server.ts` - three endpoints
- `src/components/OptimizerBenchmarkWindow.tsx` - own view when a script is active
- `src/components/PineControls.tsx`, `src/App.tsx` - only if Task 1 finds a fault

---

### Task 1: Prove that inputs work

- [ ] **Step 1: Self-test** `scripts/pine-inputs-selftest.ts`: a small script written in the test, with `input.int`, `input.float`, `input.bool`, `input.string` with options and `input.source`, on fixed candles. For each input, run `executePine` with the default and with another value and assert that the trades differ.
- [ ] **Step 2: In the app** on port 3010: change one input of each kind in "EINGABEN". Check that chart signals and backtest change, that the value is still there after a reload, and that `.omega_pine_live.json` holds it after a paper start.
- [ ] **Step 3: Finn's scripts** (Flip-Sensor 1m, Sigma Trading System, Manas Ciel with Prop Sim): change each numeric input once. List every input without effect and why: a fault in the app, or the script does not use it. If the files are not on the PC, ask Finn. Do not commit them.
- [ ] **Step 4:** Fix faults of the app, commit.

### Task 2: Variants

- [ ] **Step 1: Failing test** `scripts/pine-parameter-grid-selftest.ts`

```ts
import assert from 'node:assert/strict';
import { buildVariants, optimizableInputs, rangeValues } from '../src/engine/pineParameterGrid';

assert.deepEqual(rangeValues({ id: 'a', min: 0.1, max: 0.5, step: 0.1 }), [0.1, 0.2, 0.3, 0.4, 0.5]);
assert.deepEqual(rangeValues({ id: 'a', min: 10, max: 14, step: 3 }), [10, 13]);
assert.throws(() => rangeValues({ id: 'a', min: 1, max: 2, step: 0 }));

const base = { len: 14, mult: 1.5, on: true };
const ranges = [{ id: 'len', min: 10, max: 12, step: 1 }, { id: 'mult', min: 1, max: 2, step: 0.5 }];
const all = buildVariants(base, ranges, 100);
assert.equal(all.length, 10); // current + 3 x 3
assert.deepEqual(all[0], base);
assert.ok(all.every((v) => v.on === true));

const wide = [{ id: 'len', min: 1, max: 1000, step: 1 }, { id: 'mult', min: 1, max: 10, step: 0.5 }];
const few = buildVariants(base, wide, 40);
assert.ok(few.length <= 40 && few.length > 30);
assert.deepEqual(few, buildVariants(base, wide, 40));

const num = { id: 'n', title: 'n', type: 'int', defval: 3 };
assert.deepEqual(
  optimizableInputs([num, { ...num, id: 'b', defval: true }, { ...num, id: 'o', options: [1, 3] }]).map((m) => m.id),
  ['n']
);
console.log('pine-parameter-grid: OK');
```

- [ ] **Step 2: Write** `src/engine/pineParameterGrid.ts`

```ts
import type { PineInputMeta, PineInputValue } from '../types/terminal';

export interface PineParamRange { id: string; min: number; max: number; step: number }

/** Inputs of a script that can be varied. */
export const optimizableInputs = (inputs: PineInputMeta[]) =>
  inputs.filter((m) => typeof m.defval === 'number' && !m.options?.length);

/** Values of one range. Counted in steps, so 0.1 + 0.2 does not drift. */
export function rangeValues({ min, max, step }: PineParamRange): number[] {
  if (![min, max, step].every(Number.isFinite) || step <= 0 || max < min) throw new Error('Ungültiger Bereich.');
  const digits = Math.max(0, ...[min, step].map((v) => (String(v).split('.')[1] || '').length));
  const count = Math.floor((max - min) / step + 1e-9) + 1;
  return Array.from({ length: count }, (_, i) => Number((min + i * step).toFixed(digits)));
}

/**
 * Variants to test, the current inputs always first. If the full grid is larger than maxRuns, variants are
 * picked evenly from it, so the same ranges always give the same variants.
 */
export function buildVariants(
  base: Record<string, PineInputValue>,
  ranges: PineParamRange[],
  maxRuns: number
): Record<string, PineInputValue>[] {
  const axes = ranges.map((r) => ({ id: r.id, values: rangeValues(r) }));
  const total = axes.reduce((n, a) => n * a.values.length, 1);
  const wanted = Math.min(total, Math.max(1, maxRuns - 1));
  const out: Record<string, PineInputValue>[] = [{ ...base }];
  for (let k = 0; k < wanted; k++) {
    let index = wanted === 1 ? 0 : Math.round((k * (total - 1)) / (wanted - 1));
    const variant = { ...base };
    for (const a of axes) {
      variant[a.id] = a.values[index % a.values.length];
      index = Math.floor(index / a.values.length);
    }
    out.push(variant);
  }
  const seen = new Set<string>();
  return out.filter((v) => {
    const key = JSON.stringify(Object.entries(v).sort());
    return seen.has(key) ? false : (seen.add(key), true);
  });
}
```

- [ ] **Step 3:** Expected: `pine-parameter-grid: OK`. Commit.

### Task 3: Jobs on the server

**Interfaces:**
```ts
export interface PineOptimizeRequest { strategy: StrategyDefinition; ranges: PineParamRange[]; maxRuns: number }
export interface PineOptimizeRow {
  inputs: Record<string, PineInputValue>;
  metrics: BacktestPerformanceMetrics; // as runPineBacktest returns it
  trades: { exitTime: number; netPnl: number }[]; // for the challenge check in plan 3
  error?: string;
}
export interface PineOptimizeJob {
  id: string; status: 'RUNNING' | 'DONE' | 'CANCELLED' | 'FAILED';
  done: number; total: number; candles: { from: number; to: number; count: number };
  rows: PineOptimizeRow[]; error?: string;
}
export function startPineOptimize(req: PineOptimizeRequest, fetchCandles: FetchCandles): Promise<PineOptimizeJob>;
export function getPineOptimize(id: string): PineOptimizeJob | null;
export function cancelPineOptimize(id: string): void;
```

- [ ] **Step 1: Failing test** with an injected `fetchCandles` that counts its calls: it is called once for the whole job; a job with 12 variants never has more than 2 running; after cancel no new run starts; one variant that throws gives a row with `error` and the job goes on; the best row equals a direct `runPineBacktest` with the same inputs and candles.
- [ ] **Step 2: Implement.** `maxRuns` between 1 and 200. Only one job at a time, a second start answers "Es läuft schon eine Optimierung." Synthetic data is refused. A job without a poll for 60 s is cancelled. Finished jobs are dropped after 30 minutes. Never save the strategy.
- [ ] **Step 3: Endpoints** in `server.ts`: `POST /api/pine/optimize`, `GET /api/pine/optimize/:id`, `POST /api/pine/optimize/:id/cancel`.
- [ ] **Step 4:** Test green, tsc, commit.

### Task 4: Window

- [ ] When `strategy.pineSource` is set, `OptimizerBenchmarkWindow` shows the result of `optimizableInputs`: a checkbox, minimum, maximum and step per input. Suggest `minval`/`maxval`/`step` where the script has them, otherwise half to double of the current value. Show the number of variants before the start.
- [ ] Progress bar, cancel button, table sorted by the metric the user picks. Mark the current settings (always the first variant). Variants with fewer than 10 trades get a visible note.
- [ ] "Übernehmen" sets `strategy.pineInputs` and runs the normal backtest. The script text stays unchanged.
- [ ] **Check on port 3010:** the numbers of the chosen row and of the backtest are the same. If a new candle closed in between, compare on the candle range shown in the job. Commit.

**Done when** the three self-tests, tsc and `npm run build` pass and the comparison in Task 4 was seen in the browser.
