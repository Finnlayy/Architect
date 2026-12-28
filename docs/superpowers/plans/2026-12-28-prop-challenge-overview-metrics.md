# Prop Challenge Overview and Metrics Implementation Plan (Part E)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One page lists every running challenge. A click opens its full metrics page, where Finn can also start and end trades by hand.

**Architecture:** Extend the existing `LIVE_COCKPIT` of `PropFirmArenaPage.tsx`. Overview and metrics page become two own components that read the state the page already polls. All numbers come from the paper account of that one challenge through `challengeMetrics`.

**Tech Stack:** React 19, TypeScript, Express, `tsx` self-tests.

**Order:** last of four plans. Needs plan 3 (`propChallengeLedger.ts`, `lockedAt`, `run`, `source`).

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

- `PropFirmArenaPage.tsx` already has cards (about line 3625), a detail view (3728), manual orders (3919-3928) and closing (4043). Move and extend this code, do not write it twice.
- `openManualLivePaperOrder` allows at most 6 positions, `closeLivePaperPositionById` closes one.
- `trades` holds the newest first and at most 500 entries. `challengeMetrics` expects the oldest first.
- The balance goes back to the account size at a phase change, so metrics are shown for the current phase with a switch to all phases.

## Review Focus

- A missing value is shown as "–", never as 0.
- A double click never creates two orders. The server prevents it, not only the button.
- Closing a strategy trade by hand must set `booked[entryId].closed = booked[entryId].quantity` in the same write.
- Manual trades count for all rules of the challenge.

## File Structure

### Create
- `src/components/PropChallengeOverview.tsx`
- `src/components/PropChallengeMetricsPage.tsx`
- `scripts/prop-challenge-manual-selftest.ts`

### Modify
- `src/components/PropFirmArenaPage.tsx` - button in the menu, mount both components, remove the moved code
- `src/server/propFirmLiveEngine.ts`, `server.ts`, `src/services/propFirmClient.ts` - safe manual orders

---

### Task 1: Safe manual trades

- [ ] **Step 1: Failing test** `scripts/prop-challenge-manual-selftest.ts`:
  - the same `requestId` twice gives one position
  - closing the same position twice at the same time gives one log entry
  - without a current price the order is refused and nothing changes
  - a manual loss beyond the daily limit fails the challenge
  - a strategy trade closed by hand: the next run of the script books no second exit and does not open it again
- [ ] **Step 2:** `POST /api/prop-firm/live/order` takes `requestId` (made by the browser per click). The server keeps the last 100 ids per challenge in the store and answers a repeat with the current state.
- [ ] **Step 3:** Refuse with "Kein aktueller Kurs, bitte gleich noch einmal versuchen." if there is no live price or the last one is older than 30 s.
- [ ] **Step 4:** Manual positions get no `entryId`, their log entries `source: 'MANUAL'`. They keep stop and target as today.
- [ ] Test green, tsc, commit.

### Task 2: Overview

- [ ] A clearly visible button "Laufende Challenges (n)" in the prop-firm menu opens the overview.
- [ ] One row or card per running challenge, with the existing card style: firm, strategy, symbol and timeframe, phase, balance, profit, distance to the daily and the total loss limit in USD and percent, progress to the target, open trades, status, lock.
- [ ] Below, separate: finished challenges with result and date. They open the same metrics page, read-only, and can be removed there.
- [ ] Empty state: "Noch keine Challenge läuft." with the button to the start area.
- [ ] Commit.

### Task 3: Metrics page

- [ ] Opens on click, with a back button. The chosen challenge stays open while the state is polled.
- [ ] Balance and equity course with both loss limits as lines (`equityHistory` has `dailyFloorUsd` and `drawdownFloorUsd`). Reuse the drawing of the existing course.
- [ ] Daily loss, total loss, target: used and left. If a rule does not exist for this challenge (`maxDailyLossPct` is 0), say "keine Regel".
- [ ] Phase, trading days, minimum days, consistency rule.
- [ ] From `challengeMetrics([...trades].reverse())`: win rate, profit factor, average win and loss, largest drawdown, fees. Filter: strategy, by hand, all. Switch: this phase, all phases.
- [ ] Open positions with a close button each. Script trades show "Skript" instead of stop and target.
- [ ] All trades with source, reason for the entry and for the exit.
- [ ] The fixed inputs, last price, provider and time of the last data. Gaps ("App war aus") and `stoppedReason` are clearly visible.
- [ ] Commit.

### Task 4: Trades from the page

- [ ] Long and Short with the existing fields for risk and target. The button is blocked while a request is running and sends a new `requestId` per click.
- [ ] Ending a strategy trade asks: "Die Strategie läuft weiter und öffnet diesen Trade nicht wieder."
- [ ] "Challenge aufgeben" is here as well, with its question.
- [ ] tsc, `npm run build`, commit.

### Task 5: Whole flow in the browser

- [ ] On port 3010 with live prices: load a script, change an input, optimize, take the result over, start the challenge, try to pause it (refused), open and close a trade by hand, restart the server, check that the account, trades and lock are still there.
- [ ] Start a second challenge with the same strategy and check that both accounts stay separate.
- [ ] Report to Finn in German as described in the master prompt, with screenshots of the overview and the metrics page. Wait for Finn's yes before anything goes into the running app.
