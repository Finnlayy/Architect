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
