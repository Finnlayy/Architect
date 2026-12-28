# Prop Firm Studio Own Tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take Prop Firm Studio out of the Livestream tab and give it its own workspace tab, without changing the Prop Firm engine, paper lock, or Pine strategy filters.

**Architecture:** `WorkspaceMode` gains `PROP_FIRM`. The main header, Backtest Studio header, and Optimizer Lab header each get a `PROP-FIRM` button. App lazy-loads a thin fullscreen shell that reuses the existing `PropFirmArenaPage`. `BroadcastStreamFullscreen` becomes studio-only: the inner `1. TV STUDIO STREAM` / `2. PROP FIRM ARENA` switcher and the `streamPage === 'PROP_FIRM'` mount are removed.

**Tech Stack:** Existing React 19 + TypeScript app in `/home/finn-powers/Projects/omega-nio`. No new dependencies. Self-tests run with `npx tsx`. Typecheck is `npx tsc --noEmit`.

**Spec:** This plan is the locked spec. The user asked only to move Prop Firm Studio out of Livestream into its own tab.

## Global Constraints

- Implementation repo: `/home/finn-powers/Projects/omega-nio`. Do not edit `/home/finn-powers/Downloads/omega-nio---the-judge-&-the-swarm`.
- Paper-first. Do not add a live-order path. Do not change `autoExecuteJudge`. Prop Firm stays a simulator / paper challenge surface.
- Do not rewrite `PropFirmArenaPage`, `propFirmSimulator`, `propFirmLiveEngine`, or `propFirmClient`. Move the mount; keep the same props and voice briefing.
- Do not change Pine live, Pine filters, or strategy execution. A Pine/Sigma script remains independent of this tab move.
- Do not change 30m prediction, Live Anker, Chronicle, or Metarotation in this plan.
- Observed data labels stay as they are. Do not invent firm pass rates or seed prices.
- Imports stay at the top of each module. Switches over `WorkspaceMode` use a `never` default.
- Do not commit unless Finn explicitly asks. Do not commit `.env*`, `data/*.json`, or `.omega_*.json`.
- Live verification uses the omega-nio process on port **3002**. Port 3000 is a different process.
- There is no JS test runner. Add `tsx` self-tests under `scripts/`.

## Current facts the implementer must not ignore

- Header workspace tabs today: `TERMINAL`, `BACKTEST-STUDIO`, `OPTIMIZER-LAB`, `STREAM`. Type: `type WorkspaceMode = 'TERMINAL' | 'BACKTEST' | 'OPTIMIZER' | 'LIVESTREAM'` in `src/App.tsx`.
- `STREAM` sets `workspaceMode` to `LIVESTREAM` and mounts `BroadcastStreamFullscreen` as `fixed inset-0 z-40`.
- Inside the stream, `type StreamPage = 'STUDIO' | 'PROP_FIRM'`. Default is `STUDIO`. Button `2. PROP FIRM ARENA` sets `streamPage` to `PROP_FIRM` and mounts `PropFirmArenaPage`.
- `PropFirmArenaPage` props: `backtestResult`, `activeStrategy`, `savedStrategies`, `activeSymbol`, `activeTimeframe`, `dataSource`, `isSynthetic`, `onVoiceBriefing`. Stream currently wires `onVoiceBriefing` to `voiceCommentatorService.announcePropFirmBriefing(...)`.
- Backtest Studio and Optimizer Lab are also `fixed inset-0 z-40` and carry their own header nav: `TERMINAL`, `BACKTEST-STUDIO`, `OPTIMIZER-LAB`, `STREAM`. They do not know Prop Firm.
- `setIsBroadcastFullscreen(false)` always returns to `TERMINAL`. Keep that. Opening Prop Firm must not leave `workspaceMode` as `LIVESTREAM`.
- Stream effects already skip work when `streamPage !== 'STUDIO'`. After the split, those guards can become `isOpen` only, because Prop Firm is no longer a stream page.
- `src/App.tsx` already imports `ShieldAlert`. Use `Shield` from `lucide-react` for the new tab, matching the old stream button.
- Existing self-test style: `scripts/live-anker-chart-geometry-selftest.ts` with `node:assert/strict`.

## Review Focus

- Opening `STREAM` must show only the TV studio. The old `2. PROP FIRM ARENA` button must be gone, and Prop Firm must not mount inside the stream.
- Opening `PROP-FIRM` from Terminal, Backtest, or Optimizer must show `PROP FIRM ARENA · QUANT SUITE` without first opening Livestream.
- Leaving Prop Firm via `TERMINAL` or another workspace tab must unmount the Prop Firm shell and must not start the stream.
- Voice briefing on the Prop Firm page must still call `announcePropFirmBriefing` with the same five arguments.
- A missing backtest result must still open the Prop Firm tab; the page already accepts `backtestResult: null`.

## File Structure

- Create: `src/shared/workspaceMode.ts` — `WorkspaceMode` union, nav labels, and exhaustive helpers.
- Create: `src/components/PropFirmStudioWindow.tsx` — fullscreen shell, header tabs, mounts `PropFirmArenaPage`.
- Create: `scripts/workspace-mode-selftest.ts` — locks the new mode and stream-only studio rule.
- Modify: `src/App.tsx` — import shared mode, add header button, lazy-load and mount the Prop Firm shell.
- Modify: `src/components/BroadcastStreamFullscreen.tsx` — remove Prop Firm page, switcher, and unused import.
- Modify: `src/components/BacktestStudioWindow.tsx` — add `onOpenPropFirm` and header button.
- Modify: `src/components/OptimizerBenchmarkWindow.tsx` — add `onOpenPropFirm` and header button.

---

### Task 1: Lock the workspace-mode contract

**Files:**
- Create: `src/shared/workspaceMode.ts`
- Create: `scripts/workspace-mode-selftest.ts`
- Test: `scripts/workspace-mode-selftest.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `export type WorkspaceMode = 'TERMINAL' | 'BACKTEST' | 'OPTIMIZER' | 'PROP_FIRM' | 'LIVESTREAM'`
  - `export const WORKSPACE_NAV: readonly { mode: WorkspaceMode; label: string }[]`
  - `export function isLivestreamMode(mode: WorkspaceMode): boolean`
  - `export function isPropFirmMode(mode: WorkspaceMode): boolean`
  - `export function streamContainsPropFirm(): false`

- [x] **Step 1: Write the failing test**

Create `scripts/workspace-mode-selftest.ts`:

```ts
import assert from 'node:assert/strict';
import {
  WORKSPACE_NAV,
  isLivestreamMode,
  isPropFirmMode,
  streamContainsPropFirm,
} from '../src/shared/workspaceMode';

assert.deepEqual(
  WORKSPACE_NAV.map((item) => item.mode),
  ['TERMINAL', 'BACKTEST', 'OPTIMIZER', 'PROP_FIRM', 'LIVESTREAM']
);
assert.equal(WORKSPACE_NAV.find((item) => item.mode === 'PROP_FIRM')?.label, 'PROP-FIRM');
assert.equal(WORKSPACE_NAV.find((item) => item.mode === 'LIVESTREAM')?.label, 'STREAM');
assert.equal(isPropFirmMode('PROP_FIRM'), true);
assert.equal(isPropFirmMode('LIVESTREAM'), false);
assert.equal(isLivestreamMode('LIVESTREAM'), true);
assert.equal(isLivestreamMode('PROP_FIRM'), false);
assert.equal(streamContainsPropFirm(), false);

console.log('workspace-mode-selftest ok');
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx tsx scripts/workspace-mode-selftest.ts`  
Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/shared/workspaceMode`.

- [x] **Step 3: Implement `src/shared/workspaceMode.ts`**

Export the types and functions from Interfaces. `WORKSPACE_NAV` labels, in order: `TERMINAL`, `BACKTEST-STUDIO`, `OPTIMIZER-LAB`, `PROP-FIRM`, `STREAM`. `streamContainsPropFirm` returns `false`. Helpers use exhaustive switches with a `never` default.

- [x] **Step 4: Run test to verify it passes**

Run: `npx tsx scripts/workspace-mode-selftest.ts`  
Expected: `workspace-mode-selftest ok`

- [ ] **Step 5: Commit**

Do not commit unless Finn asks.

---

### Task 2: Add the Prop Firm fullscreen shell

**Files:**
- Create: `src/components/PropFirmStudioWindow.tsx`
- Modify: `src/components/PropFirmArenaPage.tsx` only if a missing export blocks the shell. Prefer no change.
- Test: `scripts/workspace-mode-selftest.ts`

**Interfaces:**
- Consumes: `WorkspaceMode` from Task 1; existing `PropFirmArenaPage` props
- Produces:
  - `export const PropFirmStudioWindow: React.FC<PropFirmStudioWindowProps>`
  - Props: `isOpen: boolean`; `onClose: () => void`; `onOpenBacktest: () => void`; `onOpenOptimizer: () => void`; `onOpenStream: () => void`; plus the existing `PropFirmArenaPage` props

- [x] **Step 1: Extend the failing test**

Add to `scripts/workspace-mode-selftest.ts` a source read of `src/components/PropFirmStudioWindow.tsx` that asserts the file contains `PROP FIRM ARENA`, `PropFirmArenaPage`, and `PROP-FIRM`. If the file does not exist, the test fails.

- [x] **Step 2: Run test to verify it fails**

Run: `npx tsx scripts/workspace-mode-selftest.ts`  
Expected: FAIL because `PropFirmStudioWindow.tsx` is missing.

- [x] **Step 3: Implement `PropFirmStudioWindow`**

If `!isOpen`, return `null`. Otherwise render `fixed inset-0 z-40` like Backtest Studio. Header title: `PROP FIRM STUDIO`. Header nav buttons call `onClose`, `onOpenBacktest`, `onOpenOptimizer`, `onOpenStream`, and mark `PROP-FIRM` active. Body mounts `PropFirmArenaPage` with the received props unchanged. Do not add simulation logic.

- [x] **Step 4: Run test to verify it passes**

Run: `npx tsx scripts/workspace-mode-selftest.ts && npx tsc --noEmit`  
Expected: self-test ok and typecheck exit 0.

- [ ] **Step 5: Commit**

Do not commit unless Finn asks.

---

### Task 3: Mount Prop Firm as its own App workspace

**Files:**
- Modify: `src/App.tsx` (`WorkspaceMode`, header nav around lines 2707-2755, lazy imports around 121-129, fullscreen mounts around 4176-4326)
- Modify: `src/components/BacktestStudioWindow.tsx` (props + header nav around 272-305)
- Modify: `src/components/OptimizerBenchmarkWindow.tsx` (props + header nav around 502-535)
- Test: `scripts/workspace-mode-selftest.ts`

**Interfaces:**
- Consumes: Task 1 helpers; Task 2 `PropFirmStudioWindow`
- Produces: `workspaceMode === 'PROP_FIRM'` mount; header buttons that call `setWorkspaceMode('PROP_FIRM')`

- [x] **Step 1: Extend the failing test**

Add source assertions:

- `src/App.tsx` contains `'PROP_FIRM'` and `PropFirmStudioWindow`
- `src/App.tsx` header contains `PROP-FIRM`
- `src/components/BacktestStudioWindow.tsx` contains `onOpenPropFirm`
- `src/components/OptimizerBenchmarkWindow.tsx` contains `onOpenPropFirm`

- [x] **Step 2: Run test to verify it fails**

Run: `npx tsx scripts/workspace-mode-selftest.ts`  
Expected: FAIL on the new App/Backtest/Optimizer assertions.

- [x] **Step 3: Wire the workspace**

In `App.tsx`:

- Replace the local `WorkspaceMode` type with the shared type.
- Lazy-load `PropFirmStudioWindow`.
- Add a `PROP-FIRM` header button after `OPTIMIZER-LAB` and before `STREAM`.
- When `workspaceMode === 'PROP_FIRM'`, mount `PropFirmStudioWindow` with `isOpen={true}`, `onClose={() => setWorkspaceMode('TERMINAL')}`, `onOpenBacktest={() => setWorkspaceMode('BACKTEST')}`, `onOpenOptimizer={() => setWorkspaceMode('OPTIMIZER')}`, `onOpenStream={() => setWorkspaceMode('LIVESTREAM')}`, `backtestResult={backtestResult}`, `activeStrategy={activeStrategy}`, `savedStrategies={strategies}`, `activeSymbol={activeStrategy.symbol}`, `activeTimeframe={activeStrategy.timeframe}`, `dataSource={customCsvCandles ? 'LIVE' : chartDataSource}`, `isSynthetic={customCsvCandles ? false : chartIsSynthetic}`, and `onVoiceBriefing` calling `voiceCommentatorService.announcePropFirmBriefing` with the same five arguments the stream uses today.
- Pass `onOpenPropFirm={() => setWorkspaceMode('PROP_FIRM')}` into Backtest and Optimizer.
- Exhaustive `WorkspaceMode` handling: if a switch is added, default is `never`.

In Backtest and Optimizer headers, add a `PROP-FIRM` button that calls `onOpenPropFirm`. Keep existing `STREAM` buttons pointing at Livestream.

- [x] **Step 4: Run test to verify it passes**

Run: `npx tsx scripts/workspace-mode-selftest.ts && npx tsc --noEmit`  
Expected: PASS and typecheck exit 0.

- [ ] **Step 5: Commit**

Do not commit unless Finn asks.

---

### Task 4: Remove Prop Firm from Livestream

**Files:**
- Modify: `src/components/BroadcastStreamFullscreen.tsx` (remove `PropFirmArenaPage` import, `StreamPage`, `streamPage` state, the 2-page switcher around 1815-1841, and the `PAGE 2` mount around 2112-2132)
- Test: `scripts/workspace-mode-selftest.ts`

**Interfaces:**
- Consumes: Task 1 `streamContainsPropFirm(): false`
- Produces: stream UI with studio page only

- [x] **Step 1: Extend the failing test**

Add source assertions on `src/components/BroadcastStreamFullscreen.tsx`:

- does not contain `PROP_FIRM`
- does not contain `PropFirmArenaPage`
- does not contain `2. PROP FIRM ARENA`
- still contains `TV STUDIO STREAM` or `BÖRSENSTUDIO`

- [x] **Step 2: Run test to verify it fails**

Run: `npx tsx scripts/workspace-mode-selftest.ts`  
Expected: FAIL while the stream still mounts Prop Firm.

- [x] **Step 3: Strip the nested page**

Delete the Prop Firm import, `StreamPage`, `streamPage` state, and the two-page switcher. Always render the studio body that today is `streamPage === 'STUDIO'`. Remove `streamPage !== 'STUDIO'` guards; keep the existing `isOpen` guards. Remove unused `Shield` import if nothing else uses it. Do not change studio chat, teleprompter, or chart behavior.

- [x] **Step 4: Run test to verify it passes**

Run: `npx tsx scripts/workspace-mode-selftest.ts && npx tsc --noEmit`  
Expected: PASS and typecheck exit 0.

- [ ] **Step 5: Commit**

Do not commit unless Finn asks.

---

### Task 5: Verify the live UI on port 3002

**Files:**
- Test: browser against `http://127.0.0.1:3002/`

**Interfaces:**
- Consumes: Tasks 1-4
- Produces: verified tab split

- [x] **Step 1: Confirm the server**

Run: `curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/`  
Expected: `200`. If the process is down, start `PORT=3002 DISABLE_HMR=true npm run dev` in `/home/finn-powers/Projects/omega-nio`. If `DISABLE_HMR=true`, restart after source edits so the UI picks them up.

- [ ] **Step 2: Open STREAM**

Open the app, click `STREAM`. Confirm the studio loads and `2. PROP FIRM ARENA` is absent. Exit with `BEENDEN (ESC)`.

- [ ] **Step 3: Open PROP-FIRM from Terminal**

Click `PROP-FIRM`. Confirm `PROP FIRM STUDIO` / `PROP FIRM ARENA · QUANT SUITE` is visible and the stream is not open. Click `TERMINAL` and confirm the chart returns.

- [ ] **Step 4: Open PROP-FIRM from Backtest and Optimizer**

Open `BACKTEST-STUDIO`, click `PROP-FIRM`, confirm the Prop Firm shell. Repeat from `OPTIMIZER-LAB`.

- [x] **Step 5: Confirm paper lock**

Confirm no live-order control was added. Prop Firm remains the existing simulator page.

- [ ] **Step 6: Commit**

Do not commit unless Finn asks.

## Out of scope

- Metarotation, Chronicle persistence, 30m settlement loop
- Pine/Sigma filter changes
- Prop Firm rule, Monte Carlo, or cTrader execution changes
- Live trading
