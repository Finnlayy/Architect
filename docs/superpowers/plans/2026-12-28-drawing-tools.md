# Drawing Tools Implementation Plan (Part A)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every tool and switch of the left chart toolbar works on the candle chart, and drawings survive reload, timeframe change, pan and zoom.

**Architecture:** Pure geometry without React (`drawingGeometry.ts`), one shared store per symbol (`drawingStore.ts`), and one SVG layer (`ChartDrawingLayer.tsx`) inside the candle pane. Mouse events are caught in the capture phase on the pane element and only stopped when a tool is armed or a drawing is hit, so pan, wheel zoom and crosshair stay native.

**Tech Stack:** React 19, TypeScript, lightweight-charts 5.4.0, SVG, `tsx` self-tests, Playwright for the browser check.

**Order:** first of four plans. The others do not depend on it.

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

- `TerminalWorkspaceChart.tsx` holds `activeDrawingTool`, `drawingFlags`, `drawings` (about lines 434-443). `handleQuickAddBlueprintDrawing` (about 1274) only adds a list entry. Nothing is drawn or saved.
- `proChartContracts.ts` has the tool list, `ChartDrawingObject` (`anchors: { timeSec, price }[]`) and `DrawingCanvasEngineContract` with the storage key `omega_chart_drawings_v1`.
- `LwcThreePaneTerminal.tsx`: `pane1Ref` is the element `data-lwc-pane="candles"`; `xForGlobalIdx` and `yForPrice` map to pixels; `projection.version` changes on every pan and zoom; plot height is `clientHeight - 28`; the price axis is at least 88 px wide.
- The chart object is recreated when pane heights change. Never keep a chart or series reference across renders, read it from the ref.
- `heatmapZoneRef` (z-20) covers the right side and swallows clicks. Floating windows are in `floatingChildren`.
- `coordinateToLogical` rounds to whole bars.
- The chart is also mounted in the Backtest Studio, so two instances can show the same symbol.

## Review Focus

- A click with a tool armed must not also pan the chart, and without a tool the chart must behave exactly as before.
- Positions are `timeSec` and `price`, never pixels or bar indexes.
- Two mounted charts must not overwrite each other's drawings.
- The Long/Short tool is a drawing. It must have no path to any order function.

## File Structure

### Create
- `src/features/lwc-chart/drawingGeometry.ts` - math only
- `src/features/lwc-chart/drawingStore.ts` - drawings per symbol, saved in `localStorage`
- `src/features/lwc-chart/ChartDrawingLayer.tsx` - rendering and mouse handling
- `scripts/drawing-geometry-selftest.ts`, `scripts/drawing-store-selftest.ts`
- `scripts/drawing-tools-browser-check.mjs` - Playwright

### Modify
- `src/features/lwc-chart/proChartContracts.ts` - optional fields `text?`, `stamp?` on `ChartDrawingObject`
- `src/features/lwc-chart/LwcThreePaneTerminal.tsx` - mount the layer, pass mapping functions, zoom and reset
- `src/components/TerminalWorkspaceChart.tsx` - use the store, remove the placeholder
- `src/features/lwc-chart/ChartObjectTreePanel.tsx` - use the store, remove "Test-Eintrag" and "fürs Remix vorbereitet"
- `src/features/lwc-chart/PionexDrawingToolbar.tsx` - shortcuts, back to the last used cursor

---

### Task 1: Geometry

**Files:** Create `scripts/drawing-geometry-selftest.ts`, `src/features/lwc-chart/drawingGeometry.ts`

**Interfaces:** Produces everything the layer needs: `ANCHORS_NEEDED`, `timeToLogical`, `logicalToTime`, `snapToOhlc`, `fibRetracement`, `fibExtension`, `defaultPosition`, `clampPosition`, `riskReward`, `distanceToSegment`, `rayEnd`.

- [ ] **Step 1: Write the failing test** `scripts/drawing-geometry-selftest.ts`

```ts
import assert from 'node:assert/strict';
import { PIONEX_DRAWING_TOOL_GROUPS } from '../src/features/lwc-chart/proChartContracts';
import {
  ANCHORS_NEEDED, clampPosition, defaultPosition, distanceToSegment, fibExtension, fibRetracement,
  logicalToTime, rayEnd, riskReward, snapToOhlc, timeToLogical,
} from '../src/features/lwc-chart/drawingGeometry';

// Every tool of the toolbar is known
for (const g of PIONEX_DRAWING_TOOL_GROUPS) for (const t of g.subTools) assert.ok(t.id in ANCHORS_NEEDED, t.id);

// Time and bar index are inverse: inside, in a gap, before and after the bars
const times = [100, 160, 220, 1000, 1060]; // gap between 220 and 1000
for (const t of [40, 100, 130, 220, 610, 1060, 1360]) {
  assert.ok(Math.abs(logicalToTime(times, 60, timeToLogical(times, 60, t)) - t) < 1e-9, String(t));
}
assert.equal(timeToLogical(times, 60, 1360), 9);
assert.equal(timeToLogical(times, 60, 40), -1);

// Magnet: 12 px reach
const y = (p: number) => 500 - p;
const bar = { open: 100, high: 120, low: 90, close: 110 };
assert.equal(snapToOhlc(117, bar, y), 120);
assert.equal(snapToOhlc(140, bar, y), 140);
assert.equal(snapToOhlc(117, undefined, y), 117);

assert.equal(fibRetracement(100, 200).find((l) => l.level === 0.618)!.price.toFixed(1), '138.2');
assert.equal(fibExtension(100, 200, 150).find((l) => l.level === 1)!.price, 250);

const long = defaultPosition('LONG', { timeSec: 0, price: 100 }, 5, 600);
assert.deepEqual(long.map((a) => a.price), [100, 110, 95]);
assert.equal(riskReward(long), 2);
const short = defaultPosition('SHORT', { timeSec: 0, price: 100 }, 5, 600);
assert.deepEqual(short.map((a) => a.price), [100, 90, 105]);
const crossed = clampPosition('LONG', [long[0], { ...long[1], price: 80 }, { ...long[2], price: 130 }], 1);
assert.deepEqual(crossed.map((a) => a.price), [100, 101, 99]);

assert.equal(distanceToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
assert.equal(distanceToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
assert.deepEqual(rayEnd({ x: 0, y: 0 }, { x: 10, y: 5 }, 100), { x: 100, y: 50 });
assert.equal(rayEnd({ x: 50, y: 0 }, { x: 40, y: 5 }, 100).x, 0);

console.log('drawing-geometry: OK');
```

- [ ] **Step 2: Run it.** `node_modules/.bin/tsx scripts/drawing-geometry-selftest.ts` must fail with "Cannot find module".
- [ ] **Step 3: Write** `src/features/lwc-chart/drawingGeometry.ts`

```ts
import type { ChartDrawingAnchor, DrawingToolId } from './proChartContracts';

/** Clicks a tool needs. 0 = drag (brush) or no drawing at all (cursor). */
export const ANCHORS_NEEDED: Record<DrawingToolId, number> = {
  cursor_crosshair: 0, cursor_dot: 0, cursor_arrow: 0,
  trend_line: 2, trend_ray: 2, trend_horizontal: 1, trend_vertical: 1,
  fib_retracement: 2, fib_extension: 3, parallel_channel: 3,
  pattern_rectangle: 2, pattern_xabcd: 5, pattern_head_shoulders: 5,
  position_long: 1, position_short: 1, price_range_forecast: 2,
  brush: 0, highlighter: 0,
  text_note: 1, text_callout: 2, marker_stamp: 1,
  ruler_measure: 2, zoom_in: 2,
};

/** Fractional bar index of a time. Outside the bars it continues with the bar length. */
export function timeToLogical(times: number[], stepSec: number, t: number): number {
  const n = times.length;
  if (!n) return 0;
  if (t <= times[0]) return (t - times[0]) / stepSec;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / stepSec;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - times[lo]) / (times[hi] - times[lo]);
}

export function logicalToTime(times: number[], stepSec: number, l: number): number {
  const n = times.length;
  if (!n) return 0;
  if (l <= 0) return times[0] + l * stepSec;
  if (l >= n - 1) return times[n - 1] + (l - (n - 1)) * stepSec;
  const i = Math.floor(l);
  return times[i] + (l - i) * (times[i + 1] - times[i]);
}

/** Nearest of open, high, low, close if it is at most maxPx away, else the price itself. */
export function snapToOhlc(
  price: number,
  bar: { open: number; high: number; low: number; close: number } | undefined,
  yForPrice: (p: number) => number,
  maxPx = 12
): number {
  if (!bar) return price;
  const y = yForPrice(price);
  let best = price;
  let bestPx = maxPx;
  for (const p of [bar.open, bar.high, bar.low, bar.close]) {
    const d = Math.abs(yForPrice(p) - y);
    if (d <= bestPx) {
      bestPx = d;
      best = p;
    }
  }
  return best;
}

export const FIB_RETRACEMENT = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_EXTENSION = [0, 0.618, 1, 1.272, 1.618, 2, 2.618];

/** Level 0 is the second click, level 1 the first, like TradingView. */
export const fibRetracement = (a: number, b: number) =>
  FIB_RETRACEMENT.map((level) => ({ level, price: b + (a - b) * level }));

/** The move a to b, projected from c. */
export const fibExtension = (a: number, b: number, c: number) =>
  FIB_EXTENSION.map((level) => ({ level, price: c + (b - a) * level }));

/** Anchors of a position: [entry, target, stop]. Target and stop share the right edge. */
export function defaultPosition(
  side: 'LONG' | 'SHORT',
  entry: ChartDrawingAnchor,
  stopDistance: number,
  widthSec: number
): ChartDrawingAnchor[] {
  const dir = side === 'LONG' ? 1 : -1;
  const right = entry.timeSec + widthSec;
  return [
    entry,
    { timeSec: right, price: entry.price + dir * stopDistance * 2 },
    { timeSec: right, price: entry.price - dir * stopDistance },
  ];
}

/** Target and stop never cross the entry. */
export function clampPosition(side: 'LONG' | 'SHORT', anchors: ChartDrawingAnchor[], minDistance: number) {
  const [entry, target, stop] = anchors;
  const up = entry.price + minDistance;
  const down = entry.price - minDistance;
  return side === 'LONG'
    ? [entry, { ...target, price: Math.max(target.price, up) }, { ...stop, price: Math.min(stop.price, down) }]
    : [entry, { ...target, price: Math.min(target.price, down) }, { ...stop, price: Math.max(stop.price, up) }];
}

export function riskReward([entry, target, stop]: ChartDrawingAnchor[]): number {
  const risk = Math.abs(entry.price - stop.price);
  return risk > 0 ? Math.abs(target.price - entry.price) / risk : 0;
}

export interface Pt { x: number; y: number }

export function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** End of the ray a to b at the left or right edge of the plot. */
export function rayEnd(a: Pt, b: Pt, plotW: number): Pt {
  const dx = b.x - a.x;
  if (Math.abs(dx) < 1e-9) return { x: a.x, y: b.y >= a.y ? 1e5 : -1e5 };
  const x = dx > 0 ? plotW : 0;
  return { x, y: a.y + ((b.y - a.y) * (x - a.x)) / dx };
}
```

- [ ] **Step 4: Run it again.** Expected: `drawing-geometry: OK`.
- [ ] **Step 5: Commit** both files.

### Task 2: Shared store

**Files:** Create `src/features/lwc-chart/drawingStore.ts`, `scripts/drawing-store-selftest.ts`

**Interfaces:**
```ts
export function getDrawings(symbol: string): ChartDrawingObject[];          // same array until it changes
export function setDrawings(symbol: string, next: (old: ChartDrawingObject[]) => ChartDrawingObject[]): void;
export function subscribeDrawings(listener: () => void): () => void;
export function useDrawings(symbol: string): ChartDrawingObject[];          // useSyncExternalStore
```

- [ ] **Step 1: Failing test** with a small `localStorage` stand-in on `globalThis`: a drawing saved under BTCUSDT is not returned for ETHUSDT; it is still there after the module cache is dropped and the store reads `localStorage` again; two listeners both fire; broken JSON in `omega_chart_drawings_v1` gives an empty list and does not throw; `getDrawings` returns the same reference when nothing changed.
- [ ] **Step 2: Implement.** One module-level `Record<symbol, ChartDrawingObject[]>`, written whole to `omega_chart_drawings_v1`. Also listen to the window `storage` event so a second browser tab stays in step. If `localStorage` is full or blocked, keep the drawings in memory and show the existing toast.
- [ ] **Step 3: Test green, tsc, commit.**

### Task 3: Layer with lines, and mouse handling

**Files:** Create `ChartDrawingLayer.tsx`; modify `LwcThreePaneTerminal.tsx`, `TerminalWorkspaceChart.tsx`

**Interfaces (props):**
```ts
interface ChartDrawingLayerProps {
  paneRef: React.RefObject<HTMLDivElement | null>;
  symbol: string;
  timeframe: string;
  bars: { timeSec: number; open: number; high: number; low: number; close: number }[];
  stepSec: number;
  projectionVersion: number;
  xForLogical: (logical: number) => number | null;   // fractional
  logicalForX: (x: number) => number | null;         // fractional
  yForPrice: (price: number) => number | null;
  priceForY: (y: number) => number | null;
  plotWidth: number;
  plotHeight: number;
  tool: DrawingToolId;
  flags: DrawingToolbarFlags;
  onToolDone: () => void;                            // back to the last cursor
  onZoomBox: (fromLogical: number, toLogical: number, low: number, high: number) => void;
}
```

- [ ] **Step 1: Fractional mapping** in `LwcThreePaneTerminal.tsx`. The scale is linear, so take two bars: `x0 = logicalToCoordinate(0)`, `x1 = logicalToCoordinate(1)`, then `logicalForX = (x - x0) / (x1 - x0)` and `xForLogical = x0 + logical * (x1 - x0)`. Return `null` while the chart is not ready.
- [ ] **Step 2: Render** an SVG with `pointer-events: none` over the plot area, clipped to `plotWidth` x `plotHeight`, below the floating windows. Each drawing is a `<g data-drawing-id data-drawing-tool>`. Start with `trend_line`, `trend_ray` (`rayEnd`), `trend_horizontal` with price label, `trend_vertical` with time label.
- [ ] **Step 3: Mouse.** One effect adds `pointerdown`, `pointermove`, `pointerup` and `dblclick` on the pane with `{ capture: true }`.
  - Tool armed: stop the event, convert to `{ timeSec, price }` (magnet through `snapToOhlc` with the nearest bar if `magnetEnabled`), add an anchor, show a live preview up to the mouse, finish at `ANCHORS_NEEDED[tool]`.
  - Cursor tool: hit test in pixels, 6 px for lines and 8 px for handles, last drawing first. On a hit select it, stop the event and drag a handle or the whole drawing. `drawingsLocked` or `drawing.locked` allows selecting but no dragging. No hit: do nothing, the chart pans as before.
  - Ignore events on the price axis, on the time axis and inside floating windows.
- [ ] **Step 4:** While a tool is armed set `pointer-events: none` on the element of `heatmapZoneRef`, afterwards restore it.
- [ ] **Step 5:** Replace the local `drawings` state in `TerminalWorkspaceChart.tsx` with `useDrawings(symbol)`. Delete `handleQuickAddBlueprintDrawing` and the "+ Im Object-Tree testen" button.
- [ ] **Step 6: See it** on port 3010: set each of the four tools, pan, zoom, reload, change the timeframe. Then tsc and commit.

### Task 4: Fibonacci, channel, shapes, patterns

- [ ] `fib_retracement` and `fib_extension`: one line per level with level and price.
- [ ] `parallel_channel`: anchors 1 and 2 are the base line, anchor 3 sets the parallel through its price distance to the base line at that time.
- [ ] `pattern_rectangle`: half-transparent area.
- [ ] `pattern_xabcd`: five points with letters, plus the ratios AB/XA, BC/AB, CD/BC, AD/XA.
- [ ] `pattern_head_shoulders`: left shoulder, valley, head, valley, right shoulder; neckline through both valleys, extended to the outer points.
- [ ] Areas are hit on their border and inside; inside only when no other drawing is hit. See each on port 3010, commit.

### Task 5: Positions, ranges, text, brush, ruler, zoom

- [ ] `position_long` and `position_short`: one click. Stop distance = average high-low of the last 14 bars, width 20 bars, anchors from `defaultPosition`. Three handles, always through `clampPosition`. Show target and stop in price and percent, and `riskReward` as CRV.
- [ ] `price_range_forecast`: change in price and percent between two clicks.
- [ ] `brush` and `highlighter`: drag, a new point every 4 px, saved as anchors; the highlighter is wide and half-transparent. Fewer than two points gives no drawing.
- [ ] `text_note` and `text_callout`: input field directly on the chart, double click to edit. Empty text removes the drawing. Render as text, never as HTML.
- [ ] `marker_stamp`: small choice of arrow up, arrow down, dot, star, saved in `stamp`.
- [ ] `ruler_measure`: price, percent, bars and duration. Disappears on the next click and is never saved.
- [ ] `zoom_in`: drag a box, then `timeScale().setVisibleLogicalRange(...)` and `priceScale('right').setVisibleRange(...)`. The existing "Reset" also calls `setAutoScale(true)`.
- [ ] See each on port 3010, commit.

### Task 6: Cursors, switches, keys, object tree

- [ ] Cursor: crosshair as today; dot shows a dot and hides both long crosshair lines; arrow shows the normal pointer without crosshair lines. Labels on the axes stay for crosshair and dot.
- [ ] `stayInDrawingMode` keeps the tool; otherwise go back to the last used cursor, not always to the crosshair.
- [ ] `drawingsVisible` hides all without deleting; `visible` hides one.
- [ ] The bin deletes all drawings of the current symbol after the existing question.
- [ ] Keys: `Esc` cancels a started drawing, a second `Esc` disarms the tool. `Delete` removes the selection unless it is locked. `Alt+T`, `Alt+H`, `Alt+V`, `Alt+F` by `event.code`. All of them are ignored when the focus is in an input, textarea, select or contenteditable.
- [ ] Object tree: show, hide, lock, delete and select work on the store. Remove "Test-Eintrag" and the text "fürs Remix vorbereitet".
- [ ] tsc, commit.

### Task 7: Browser check

- [ ] Write `scripts/drawing-tools-browser-check.mjs` (Playwright, URL from the first argument, default `http://127.0.0.1:3010`). For every tool in `ANCHORS_NEEDED`: arm it through the toolbar, use real mouse clicks, assert that a visible `[data-drawing-tool="<id>"]` exists. The three cursors, ruler and zoom have their own checks.
- [ ] Then with one trend line: compare the saved anchors before and after reload, timeframe change, pan and wheel zoom. They must be equal. Move the mouse over the end point and compare the crosshair price with the anchor price, tolerance 2 px.
- [ ] Switch symbol: the old drawings are gone, switch back: they are there again.
- [ ] Without a tool, a drag on empty chart changes the visible range. With a tool it does not.
- [ ] If Playwright is not available on the PC, say so and ask before installing anything.

**Done when** both self-tests, tsc, `npm run build` and the browser check pass. Report to Finn with one screenshot.
