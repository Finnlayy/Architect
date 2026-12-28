import type { ChartDrawingObject } from './proChartContracts';
import { distanceToSegment, fibExtension, fibRetracement, rayEnd, riskReward, type Pt } from './drawingGeometry';

/** Turns a drawing into plain lines, areas and labels in pixels. The same shape is drawn and hit-tested. */

export interface ShapeLine { a: Pt; b: Pt; color?: string; dash?: boolean; width?: number }
export interface ShapeArea { points: Pt[]; color?: string; opacity: number }
export interface ShapeLabel { at: Pt; text: string; color?: string; anchor?: 'start' | 'middle' | 'end'; box?: boolean; size?: number }
export interface DrawingShape {
  lines: ShapeLine[];
  areas: ShapeArea[];
  labels: ShapeLabel[];
  /** Freehand path and its stroke width. */
  path?: { points: Pt[]; width: number; opacity: number };
  handles: Pt[];
}

export interface ShapeContext {
  toPt: (a: { timeSec: number; price: number }) => Pt;
  yForPrice: (price: number) => number;
  logicalForTime: (timeSec: number) => number;
  plotW: number;
  plotH: number;
  formatPrice: (price: number) => string;
}

const UP = '#10B981';
const DOWN = '#F23645';
const CHAR_PX = 6.1; // JetBrains Mono at 10 px

const pct = (from: number, to: number) => {
  const v = from ? ((to - from) / Math.abs(from)) * 100 : 0;
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
};
const pad = (n: number) => String(n).padStart(2, '0');
/** UTC, like the time axis of the chart. */
export const formatTime = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}. ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
export const formatDuration = (sec: number) => {
  const m = Math.round(Math.abs(sec) / 60);
  const parts = [[Math.floor(m / 1440), 'T'], [Math.floor((m % 1440) / 60), 'h'], [m % 60, 'm']] as const;
  return parts.filter(([n]) => n > 0).map(([n, u]) => `${n}${u}`).join(' ') || '0m';
};
const rect = (a: Pt, b: Pt): Pt[] => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
const edges = (points: Pt[]): ShapeLine[] => points.map((a, i) => ({ a, b: points[(i + 1) % points.length] }));
export const labelWidth = (l: ShapeLabel) => l.text.length * CHAR_PX * ((l.size ?? 10) / 10);

/** Pixel box of a label with its small margin. */
export function labelBox(l: ShapeLabel) {
  const w = labelWidth(l) + 8;
  const h = (l.size ?? 10) + 6;
  const left = l.anchor === 'middle' ? l.at.x - w / 2 : l.anchor === 'end' ? l.at.x - w + 4 : l.at.x - 4;
  return { x: left, y: l.at.y - h + 4, w, h };
}

export function shapeOf(d: Pick<ChartDrawingObject, 'toolId' | 'anchors' | 'text' | 'stamp'>, ctx: ShapeContext): DrawingShape {
  const p = d.anchors.map(ctx.toPt);
  const s: DrawingShape = { lines: [], areas: [], labels: [], handles: p };
  const [A, B, C] = d.anchors;
  if (!p.length) return s;
  const chain = (closed = false) => {
    for (let i = 1; i < p.length; i++) s.lines.push({ a: p[i - 1], b: p[i] });
    if (closed && p.length > 2) s.lines.push({ a: p[p.length - 1], b: p[0] });
  };

  switch (d.toolId) {
    case 'trend_line':
      chain();
      break;
    case 'trend_ray':
      if (p[1]) s.lines.push({ a: p[0], b: rayEnd(p[0], p[1], ctx.plotW) });
      break;
    case 'trend_horizontal':
      s.lines.push({ a: { x: 0, y: p[0].y }, b: { x: ctx.plotW, y: p[0].y } });
      s.labels.push({ at: { x: ctx.plotW - 6, y: p[0].y - 5 }, text: ctx.formatPrice(A.price), anchor: 'end', box: true });
      break;
    case 'trend_vertical':
      s.lines.push({ a: { x: p[0].x, y: 0 }, b: { x: p[0].x, y: ctx.plotH } });
      s.labels.push({ at: { x: p[0].x + 6, y: ctx.plotH - 8 }, text: formatTime(A.timeSec), box: true });
      break;
    case 'fib_retracement':
    case 'fib_extension': {
      const ready = d.toolId === 'fib_retracement' ? B : C;
      chain();
      s.lines.forEach((l) => (l.dash = true));
      if (!ready) break;
      const levels = d.toolId === 'fib_retracement' ? fibRetracement(A.price, B.price) : fibExtension(A.price, B.price, C.price);
      const base = d.toolId === 'fib_retracement' ? [p[0], p[1]] : [p[1], p[2]];
      const x1 = Math.min(base[0].x, base[1].x);
      const x2 = Math.max(base[0].x, base[1].x, x1 + 60);
      levels.forEach(({ level, price }, i) => {
        const y = ctx.yForPrice(price);
        s.lines.push({ a: { x: x1, y }, b: { x: x2, y } });
        s.labels.push({ at: { x: x2 + 5, y: y + 3 }, text: `${level} (${ctx.formatPrice(price)})` });
        if (i) {
          const prev = ctx.yForPrice(levels[i - 1].price);
          s.areas.push({ points: rect({ x: x1, y: prev }, { x: x2, y }), opacity: i % 2 ? 0.09 : 0.04 });
        }
      });
      break;
    }
    case 'parallel_channel': {
      chain();
      if (p.length < 3) break;
      s.lines.length = 1;
      const dx = p[1].x - p[0].x;
      const onBase = Math.abs(dx) < 1e-6 ? p[0].y : p[0].y + ((p[1].y - p[0].y) * (p[2].x - p[0].x)) / dx;
      const off = p[2].y - onBase;
      const a2 = { x: p[0].x, y: p[0].y + off };
      const b2 = { x: p[1].x, y: p[1].y + off };
      s.lines.push({ a: a2, b: b2 });
      s.lines.push({ a: { x: a2.x, y: p[0].y + off / 2 }, b: { x: b2.x, y: p[1].y + off / 2 }, dash: true });
      s.areas.push({ points: [p[0], p[1], b2, a2], opacity: 0.1 });
      break;
    }
    case 'pattern_rectangle':
      if (!p[1]) break;
      s.areas.push({ points: rect(p[0], p[1]), opacity: 0.14 });
      s.lines.push(...edges(rect(p[0], p[1])));
      break;
    case 'pattern_xabcd': {
      chain();
      if (p.length >= 3) s.areas.push({ points: p.slice(0, 3), opacity: 0.1 });
      if (p.length === 5) s.areas.push({ points: p.slice(2, 5), opacity: 0.1 });
      const up = (i: number) => p[i].y < (p[i - 1] ?? p[i + 1] ?? p[i]).y;
      p.forEach((q, i) => s.labels.push({ at: { x: q.x, y: q.y + (up(i) ? -10 : 18) }, text: 'XABCD'[i], anchor: 'middle', size: 12 }));
      const move = (i: number) => Math.abs(d.anchors[i].price - d.anchors[i - 1].price);
      const ratio = (from: number, to: number, name: string, value: number) => {
        const mid = { x: (p[from].x + p[to].x) / 2, y: (p[from].y + p[to].y) / 2 };
        s.lines.push({ a: p[from], b: p[to], dash: true });
        s.labels.push({ at: mid, text: `${name} ${Number.isFinite(value) ? value.toFixed(3) : '–'}`, anchor: 'middle', box: true });
      };
      if (p.length > 2) ratio(0, 2, 'AB/XA', move(2) / move(1));
      if (p.length > 3) ratio(1, 3, 'BC/AB', move(3) / move(2));
      if (p.length > 4) {
        ratio(2, 4, 'CD/BC', move(4) / move(3));
        ratio(0, 4, 'AD/XA', Math.abs(d.anchors[4].price - d.anchors[1].price) / move(1));
      }
      break;
    }
    case 'pattern_head_shoulders': {
      chain();
      const inverse = p[1] ? p[1].y < p[0].y : false;
      [['LS', 0], ['KOPF', 2], ['RS', 4]].forEach(([text, i]) => {
        const q = p[i as number];
        if (q) s.labels.push({ at: { x: q.x, y: q.y + (inverse ? 18 : -10) }, text: text as string, anchor: 'middle', box: true });
      });
      if (p.length === 5) {
        const m = Math.abs(p[3].x - p[1].x) < 1e-6 ? 0 : (p[3].y - p[1].y) / (p[3].x - p[1].x);
        const at = (x: number) => ({ x, y: p[1].y + m * (x - p[1].x) });
        s.lines.push({ a: at(p[0].x), b: at(p[4].x), dash: true, color: '#F59E0B' });
        s.areas.push({ points: [p[1], p[2], p[3]], opacity: 0.12 });
      }
      break;
    }
    case 'position_long':
    case 'position_short': {
      if (p.length < 3) break;
      const [E, T, S] = p;
      s.handles = [E, T, S];
      s.areas.push({ points: rect(E, T), opacity: 0.16, color: UP }, { points: rect(E, S), opacity: 0.16, color: DOWN });
      s.lines.push(
        { a: E, b: { x: T.x, y: E.y } },
        { a: { x: E.x, y: T.y }, b: T, color: UP },
        { a: { x: E.x, y: S.y }, b: S, color: DOWN }
      );
      const x = Math.min(E.x, T.x) + 5;
      const above = (y: number, other: number) => (y < other ? y - 5 : y + 13);
      const diff = (v: number) => ctx.formatPrice(Math.abs(v - A.price));
      s.labels.push(
        { at: { x, y: above(T.y, E.y) }, text: `Ziel ${ctx.formatPrice(B.price)} | ${diff(B.price)} | ${pct(A.price, B.price)}`, color: UP, box: true },
        { at: { x, y: above(S.y, E.y) }, text: `Stop ${ctx.formatPrice(C.price)} | ${diff(C.price)} | ${pct(A.price, C.price)}`, color: DOWN, box: true },
        { at: { x, y: E.y - 5 }, text: `${d.toolId === 'position_long' ? 'Long' : 'Short'} ${ctx.formatPrice(A.price)} | CRV ${riskReward(d.anchors).toFixed(2)}`, box: true }
      );
      break;
    }
    case 'price_range_forecast':
    case 'ruler_measure': {
      if (!p[1]) break;
      const color = B.price >= A.price ? UP : DOWN;
      const mid = (p[0].x + p[1].x) / 2;
      s.areas.push({ points: rect(p[0], p[1]), opacity: 0.13, color });
      s.lines.push(
        { a: { x: p[0].x, y: p[0].y }, b: { x: p[1].x, y: p[0].y }, color },
        { a: { x: p[0].x, y: p[1].y }, b: { x: p[1].x, y: p[1].y }, color },
        { a: { x: mid, y: p[0].y }, b: { x: mid, y: p[1].y }, color }
      );
      const y = p[1].y < p[0].y ? p[1].y - 8 : p[1].y + 16;
      const diff = B.price - A.price;
      s.labels.push({ at: { x: mid, y }, text: `${diff >= 0 ? '+' : '-'}${ctx.formatPrice(Math.abs(diff))} (${pct(A.price, B.price)})`, anchor: 'middle', color, box: true });
      if (d.toolId === 'ruler_measure') {
        const bars = Math.round(ctx.logicalForTime(B.timeSec) - ctx.logicalForTime(A.timeSec));
        s.labels.push({ at: { x: mid, y: p[1].y < p[0].y ? y - 17 : y + 17 }, text: `${bars} Kerzen | ${formatDuration(B.timeSec - A.timeSec)}`, anchor: 'middle', color, box: true });
      }
      break;
    }
    case 'zoom_in':
      if (!p[1]) break;
      s.areas.push({ points: rect(p[0], p[1]), opacity: 0.12 });
      s.lines.push(...edges(rect(p[0], p[1])).map((l) => ({ ...l, dash: true })));
      break;
    case 'brush':
      s.path = { points: p, width: 2, opacity: 1 };
      s.handles = [];
      break;
    case 'highlighter':
      s.path = { points: p, width: 14, opacity: 0.3 };
      s.handles = [];
      break;
    case 'text_note':
      if (d.text) s.labels.push({ at: p[0], text: d.text, box: true, size: 12 });
      break;
    case 'text_callout':
      chain();
      if (d.text && p[1]) s.labels.push({ at: { x: p[1].x, y: p[1].y + (p[1].y < p[0].y ? -9 : 20) }, text: d.text, box: true, size: 12, anchor: 'middle' });
      break;
    case 'marker_stamp':
      s.handles = []; // small enough to drag as a whole
      s.labels.push({ at: { x: p[0].x, y: p[0].y + 7 }, text: { arrow_up: '▲', arrow_down: '▼', dot: '●', star: '★' }[d.stamp ?? 'arrow_up'], anchor: 'middle', size: 20 });
      break;
  }
  return s;
}

const inside = (q: Pt, poly: Pt[]) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
};

/** 'line' beats 'area', so a line inside a zone can still be picked. */
export function hitShape(s: DrawingShape, q: Pt, reach = 6): 'line' | 'area' | null {
  if (s.lines.some((l) => distanceToSegment(q, l.a, l.b) <= reach)) return 'line';
  if (s.path) {
    const { points, width } = s.path;
    const near = Math.max(reach, width / 2);
    if (points.some((b, i) => i > 0 && distanceToSegment(q, points[i - 1], b) <= near)) return 'line';
  }
  for (const l of s.labels) {
    const b = labelBox(l);
    if (q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h) return 'line';
  }
  return s.areas.some((a) => inside(q, a.points)) ? 'area' : null;
}
