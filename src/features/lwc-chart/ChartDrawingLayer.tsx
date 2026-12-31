import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  ChartDrawingAnchor,
  ChartDrawingObject,
  DrawingStampKind,
  DrawingToolbarFlags,
  DrawingToolId,
} from './proChartContracts';
import { PIONEX_DRAWING_TOOL_GROUPS } from './proChartContracts';
import {
  ANCHORS_NEEDED,
  clampPosition,
  defaultPosition,
  logicalToTime,
  snapToOhlc,
  timeToLogical,
  type Pt,
} from './drawingGeometry';
import { setDrawings, useDrawings } from './drawingStore';
import { hitShape, labelBox, shapeOf, type DrawingShape, type ShapeContext } from './drawingShapes';
import { isShortClick, resolveDrawingPointerDown } from './chartOverlayHitTest';
import type { DrawnPositionStrategySeed } from '../strategy-builder/chartRuleEngine';
import type { TimeframeId as Timeframe } from '../../types/terminal';

const HANDLE_REACH = 8;
const FREEHAND_STEP = 4;
const DRAG_COMMIT = 8;
const FREEHAND: DrawingToolId[] = ['brush', 'highlighter'];
const TEXT_TOOLS: DrawingToolId[] = ['text_note', 'text_callout'];

export interface DrawingBar { time: number; open: number; high: number; low: number; close: number }

/** Everything the toolbar decides. The chart passes it through to this layer. */
export interface ChartDrawingControls {
  tool: DrawingToolId;
  flags: DrawingToolbarFlags;
  stamp: DrawingStampKind;
  /** Called after a finished drawing, unless the tool stays active. */
  onToolDone: () => void;
  /** Optional Draw-to-Strategy callback when user converts a drawn Long/Short position into a strategy. */
  onSavePositionAsStrategy?: (seed: DrawnPositionStrategySeed) => void;
}

interface ChartDrawingLayerProps extends ChartDrawingControls {
  /** Element that holds the chart and all overlays above it. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  symbol: string;
  timeframe: string;
  bars: DrawingBar[];
  stepSec: number;
  plotW: number;
  plotH: number;
  xForLogical: (logical: number) => number | null;
  logicalForX: (x: number) => number | null;
  yForPrice: (price: number) => number;
  priceForY: (y: number) => number | null;
  formatPrice: (price: number) => string;
  onZoomBox: (from: number, to: number, low: number, high: number) => void;
}

interface Draft { tool: DrawingToolId; anchors: ChartDrawingAnchor[]; hover?: ChartDrawingAnchor; start: Pt; last: Pt; freehand: boolean }
interface Drag { id: string; start: Pt; moved: boolean; handle: number | null; from: ChartDrawingAnchor; fromLogical: number; original: ChartDrawingAnchor[]; anchors: ChartDrawingAnchor[] }
interface Editing { id: string | null; toolId: DrawingToolId; anchors: ChartDrawingAnchor[]; text: string }

const isPosition = (t: DrawingToolId) => t === 'position_long' || t === 'position_short';
const sideOf = (t: DrawingToolId) => (t === 'position_long' ? 'LONG' : 'SHORT');

export const toolLabel = (tool: DrawingToolId): string =>
  tool === 'ruler_measure'
    ? 'Lineal (Messung)'
    : tool === 'zoom_in'
      ? 'Zoom-In Bereich'
      : (PIONEX_DRAWING_TOOL_GROUPS.flatMap((g) => g.subTools).find((s) => s.id === tool)?.label ?? tool);

export const isTypingTarget = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

const ShapeSvg: React.FC<{ shape: DrawingShape; color: string; selected?: boolean; locked?: boolean }> = ({ shape, color, selected, locked }) => (
  <>
    {shape.areas.map((a, i) => (
      <polygon key={`a${i}`} points={a.points.map((p) => `${p.x},${p.y}`).join(' ')} fill={a.color ?? color} fillOpacity={a.opacity} />
    ))}
    {shape.path && (
      <polyline
        points={shape.path.points.map((p) => `${p.x},${p.y}`).join(' ')}
        fill="none"
        stroke={color}
        strokeWidth={shape.path.width}
        strokeOpacity={shape.path.opacity}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    )}
    {shape.lines.map((l, i) => (
      <line
        key={`l${i}`}
        x1={l.a.x}
        y1={l.a.y}
        x2={l.b.x}
        y2={l.b.y}
        stroke={l.color ?? color}
        strokeWidth={(l.width ?? 1.4) + (selected ? 0.6 : 0)}
        strokeDasharray={l.dash ? '4 3' : undefined}
      />
    ))}
    {shape.labels.map((l, i) => {
      const b = labelBox(l);
      return (
        <g key={`t${i}`}>
          {l.box && <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="#0C1017" fillOpacity={0.88} stroke={l.color ?? color} strokeOpacity={0.5} strokeWidth={0.7} />}
          <text x={l.at.x} y={l.at.y} textAnchor={l.anchor ?? 'start'} fill={l.color ?? color} fontSize={l.size ?? 10} fontFamily="JetBrains Mono, monospace">
            {l.text}
          </text>
        </g>
      );
    })}
    {selected &&
      shape.handles.map((h, i) => (
        <circle key={`h${i}`} data-drawing-handle={i} cx={h.x} cy={h.y} r={4.5} fill="#07090E" stroke={locked ? '#F59E0B' : color} strokeWidth={1.6} />
      ))}
  </>
);

export const ChartDrawingLayer: React.FC<ChartDrawingLayerProps> = (props) => {
  const { containerRef, symbol, bars, stepSec, plotW, plotH, tool, flags } = props;
  const drawings = useDrawings(symbol);
  const times = useMemo(() => bars.map((b) => b.time), [bars]);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [ruler, setRuler] = useState<ChartDrawingAnchor[] | null>(null);

  const ctx: ShapeContext = {
    toPt: (a) => ({ x: props.xForLogical(timeToLogical(times, stepSec, a.timeSec)) ?? -9999, y: props.yForPrice(a.price) }),
    yForPrice: props.yForPrice,
    logicalForTime: (t) => timeToLogical(times, stepSec, t),
    plotW,
    plotH,
    formatPrice: props.formatPrice,
  };
  const anchorsOf = (d: ChartDrawingObject) => (drag?.id === d.id ? drag.anchors : d.anchors);
  const shown = flags.drawingsVisible
    ? drawings.filter((d) => d.visible).map((d) => ({ d, shape: shapeOf({ ...d, anchors: anchorsOf(d) }, ctx) }))
    : [];

  const anchorAt = (q: Pt, magnet: boolean): ChartDrawingAnchor | null => {
    const logical = props.logicalForX(q.x);
    const price = props.priceForY(q.y);
    if (logical === null || price === null || !bars.length) return null;
    if (!magnet) return { timeSec: logicalToTime(times, stepSec, logical), price };
    const i = Math.round(logical);
    return { timeSec: logicalToTime(times, stepSec, i), price: snapToOhlc(price, bars[i], props.yForPrice) };
  };

  const add = (toolId: DrawingToolId, anchors: ChartDrawingAnchor[], extra: Partial<ChartDrawingObject> = {}) => {
    const now = Date.now();
    const id = `drw-${now}-${Math.random().toString(36).slice(2, 6)}`;
    setDrawings(symbol, (old) => [
      {
        id,
        toolId,
        label: `${toolLabel(toolId)} #${old.filter((d) => d.toolId === toolId).length + 1}`,
        symbol,
        timeframe: props.timeframe,
        anchors,
        color: toolId === 'highlighter' ? '#F59E0B' : '#00E5FF',
        visible: true,
        locked: false,
        createdAtMs: now,
        ...extra,
      },
      ...old,
    ]);
    setSelectedId(id);
  };

  const done = () => {
    setDraft(null);
    if (!flags.stayInDrawingMode) props.onToolDone();
  };

  const finish = (toolId: DrawingToolId, anchors: ChartDrawingAnchor[]) => {
    if (toolId === 'zoom_in') {
      const [a, b] = anchors.map((x) => timeToLogical(times, stepSec, x.timeSec));
      const [p1, p2] = anchors.map((x) => x.price);
      if (Math.abs(a - b) >= 1 && p1 !== p2) props.onZoomBox(Math.min(a, b), Math.max(a, b), Math.min(p1, p2), Math.max(p1, p2));
      return done();
    }
    if (toolId === 'ruler_measure') {
      setRuler(anchors);
      return done();
    }
    if (TEXT_TOOLS.includes(toolId)) {
      setEditing({ id: null, toolId, anchors, text: '' });
      return setDraft(null);
    }
    if (isPosition(toolId)) {
      const recent = bars.slice(-14);
      const range = recent.reduce((sum, b) => sum + b.high - b.low, 0) / Math.max(1, recent.length);
      const entry = anchors[0];
      // At least 36 px, so that the three labels stay readable
      const y = props.yForPrice(entry.price);
      const readable = Math.abs((props.priceForY(y + 36) ?? entry.price) - entry.price);
      add(toolId, defaultPosition(sideOf(toolId), entry, Math.max(range, readable), 20 * stepSec));
    } else {
      add(toolId, anchors, toolId === 'marker_stamp' ? { stamp: props.stamp } : {});
    }
    done();
  };

  const saveText = () => {
    if (!editing) return;
    const text = editing.text.trim();
    const { id } = editing;
    if (id && text) setDrawings(symbol, (old) => old.map((d) => (d.id === id ? { ...d, text } : d)));
    else if (id) setDrawings(symbol, (old) => old.filter((d) => d.id !== id));
    else if (text) add(editing.toolId, editing.anchors, { text });
    setEditing(null);
    if (!id) done();
  };

  /** Anchors while dragging a handle or, with handle null, the whole drawing. */
  const dragTo = (d: ChartDrawingObject, g: Drag, q: Pt): ChartDrawingAnchor[] => {
    const to = anchorAt(q, flags.magnetEnabled && g.handle !== null);
    if (!to) return g.anchors;
    if (g.handle === null) {
      const shift = timeToLogical(times, stepSec, to.timeSec) - g.fromLogical;
      return g.original.map((a) => ({
        timeSec: logicalToTime(times, stepSec, timeToLogical(times, stepSec, a.timeSec) + shift),
        price: a.price + to.price - g.from.price,
      }));
    }
    const next = g.original.map((a, i) => (i === g.handle ? to : a));
    if (!isPosition(d.toolId)) return next;
    if (g.handle === 0) next[0] = { ...to, timeSec: Math.min(to.timeSec, g.original[1].timeSec - stepSec) };
    else {
      const right = Math.max(to.timeSec, g.original[0].timeSec + stepSec);
      next[1] = { ...next[1], timeSec: right };
      next[2] = { ...next[2], timeSec: right };
    }
    return clampPosition(sideOf(d.toolId), next, Math.abs(g.original[1].price - g.original[2].price) * 0.02);
  };

  const pick = (q: Pt, onCanvas: boolean) => {
    const selected = shown.find((x) => x.d.id === selectedId);
    const handle = selected?.shape.handles.findIndex((h) => Math.hypot(h.x - q.x, h.y - q.y) <= HANDLE_REACH) ?? -1;
    if (selected && handle >= 0) return { d: selected.d, handle };
    const hits = shown.map((x) => ({ d: x.d, hit: hitShape(x.shape, q) }));
    const best = hits.find((x) => x.hit === 'line') ?? (onCanvas ? hits.find((x) => x.hit === 'area') : undefined);
    return best ? { d: best.d, handle: null } : null;
  };

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = containerRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const inPlot = (q: Pt) => q.x >= 0 && q.y >= 0 && q.x <= plotW && q.y <= plotH;
  const isUi = (t: EventTarget | null) => t instanceof Element && Boolean(t.closest('[data-chart-floating]'));
  const isCanvas = (t: EventTarget | null) => t instanceof Element && Boolean(t.closest('[data-lwc-pane]'));
  const armed = !tool.startsWith('cursor_');
  const blocked = useRef(false);
  const pendingSelectRef = useRef<{ start: Pt; targetId: string | null } | null>(null);

  const on = {
    down: (e: PointerEvent) => {
      blocked.current = false;
      pendingSelectRef.current = null;
      if (e.button !== 0 || isUi(e.target)) return;
      const q = local(e);
      if (!inPlot(q)) return;
      if (ruler) setRuler(null);
      const wasEditing = Boolean(editing);
      if (wasEditing) saveText();
      const stop = () => {
        blocked.current = true;
        e.preventDefault();
        e.stopPropagation();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      };
      if (armed) {
        stop();
        if (wasEditing) return;
        const freehand = FREEHAND.includes(tool);
        const a = anchorAt(q, flags.magnetEnabled && !freehand && tool !== 'zoom_in');
        if (!a) return;
        const anchors = draft?.tool === tool && !freehand ? [...draft.anchors, a] : [a];
        if (!freehand && anchors.length >= ANCHORS_NEEDED[tool]) return finish(tool, anchors);
        setSelectedId(null);
        return setDraft({ tool, anchors, start: q, last: q, freehand });
      }
      const hit = pick(q, isCanvas(e.target));
      const action = resolveDrawingPointerDown({
        armed: false,
        hit: hit ? { id: hit.d.id, locked: Boolean(hit.d.locked), handle: hit.handle } : null,
        selectedId,
        drawingsLocked: flags.drawingsLocked,
      });

      if (action === 'DRAG_SELECTED' && hit) {
        const from = anchorAt(q, false);
        if (!from) return;
        stop();
        setDrag({
          id: hit.d.id,
          start: q,
          moved: false,
          handle: hit.handle,
          from,
          fromLogical: timeToLogical(times, stepSec, from.timeSec),
          original: hit.d.anchors,
          anchors: hit.d.anchors,
        });
        return;
      }

      // Pass straight through to Layer 1 (chart panning): select/deselect only on short click (<5px)
      if (action === 'PASS_THROUGH_SELECT_ON_CLICK' && hit) {
        pendingSelectRef.current = { start: q, targetId: hit.d.id };
      } else if (action === 'PASS_THROUGH_DESELECT') {
        pendingSelectRef.current = { start: q, targetId: null };
      }
    },
    move: (e: PointerEvent) => {
      const q = local(e);
      if (pendingSelectRef.current && !isShortClick(pendingSelectRef.current.start, q)) {
        pendingSelectRef.current = null;
      }
      if (drag) {
        const d = drawings.find((x) => x.id === drag.id);
        const moved = drag.moved || Math.hypot(q.x - drag.start.x, q.y - drag.start.y) >= 3;
        if (d && moved) setDrag({ ...drag, moved, anchors: dragTo(d, drag, q) });
        return;
      }
      if (draft) {
        if (draft.freehand) {
          if (!(e.buttons & 1) || Math.hypot(q.x - draft.last.x, q.y - draft.last.y) < FREEHAND_STEP) return;
          const a = anchorAt({ x: Math.max(0, Math.min(plotW, q.x)), y: Math.max(0, Math.min(plotH, q.y)) }, false);
          if (a) setDraft({ ...draft, anchors: [...draft.anchors, a], last: q });
        } else {
          const hover = anchorAt(q, flags.magnetEnabled && draft.tool !== 'zoom_in');
          if (hover) setDraft({ ...draft, hover });
        }
        return;
      }
      const el = containerRef.current;
      if (!el || armed) return;
      const hit = !isUi(e.target) && el.contains(e.target as Node) && inPlot(q) ? pick(q, isCanvas(e.target)) : null;
      const canDragHere =
        Boolean(hit) &&
        resolveDrawingPointerDown({
          armed: false,
          hit: hit ? { id: hit.d.id, locked: Boolean(hit.d.locked), handle: hit.handle } : null,
          selectedId,
          drawingsLocked: flags.drawingsLocked,
        }) === 'DRAG_SELECTED';
      el.toggleAttribute('data-over-drawing', canDragHere);
    },
    up: (e: PointerEvent) => {
      if (drag) {
        const d = drawings.find((x) => x.id === drag.id);
        if (d && drag.moved) {
          const anchors = dragTo(d, drag, local(e));
          setDrawings(symbol, (old) => old.map((x) => (x.id === d.id ? { ...x, anchors } : x)));
        }
        return setDrag(null);
      }
      if (pendingSelectRef.current) {
        const pending = pendingSelectRef.current;
        pendingSelectRef.current = null;
        if (isShortClick(pending.start, local(e))) {
          setSelectedId(pending.targetId);
        }
      }
      if (!draft) return;
      if (draft.freehand) {
        if (draft.anchors.length > 1) add(draft.tool, draft.anchors);
        return draft.anchors.length > 1 ? done() : setDraft(null);
      }
      // Two-point tools can also be drawn by dragging
      const q = local(e);
      if (ANCHORS_NEEDED[draft.tool] !== 2 || draft.anchors.length !== 1) return;
      if (Math.hypot(q.x - draft.start.x, q.y - draft.start.y) < DRAG_COMMIT ) return;
      const end = anchorAt(q, flags.magnetEnabled && draft.tool !== 'zoom_in');
      if (end) finish(draft.tool, [draft.anchors[0], end]);
    },
    dbl: (e: MouseEvent) => {
      if (isUi(e.target)) return;
      const q = local(e);
      if (!inPlot(q)) return;
      const hit = armed ? null : pick(q, isCanvas(e.target));
      if (!armed && !hit) return;
      e.preventDefault();
      e.stopPropagation();
      if (!hit || !TEXT_TOOLS.includes(hit.d.toolId) || flags.drawingsLocked || hit.d.locked) return;
      setDrag(null);
      setEditing({ id: hit.d.id, toolId: hit.d.toolId, anchors: hit.d.anchors, text: hit.d.text ?? '' });
    },
    key: (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.key === 'Escape') {
        if (!draft && !drag && !ruler) return setSelectedId(null);
        // Only the started drawing is dropped, a second Esc puts the tool away
        if (draft || drag) e.stopImmediatePropagation();
        setDraft(null);
        setDrag(null);
        setRuler(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        const d = drawings.find((x) => x.id === selectedId);
        if (!d || d.locked || flags.drawingsLocked || !d.visible || !flags.drawingsVisible) return;
        e.preventDefault();
        setDrawings(symbol, (old) => old.filter((x) => x.id !== selectedId));
        setSelectedId(null);
      }
    },
  };
  const handlers = useRef(on);
  useLayoutEffect(() => {
    handlers.current = on;
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const down = (e: PointerEvent) => handlers.current.down(e);
    const move = (e: PointerEvent) => handlers.current.move(e);
    const up = (e: PointerEvent) => handlers.current.up(e);
    const dbl = (e: MouseEvent) => handlers.current.dbl(e);
    const key = (e: KeyboardEvent) => handlers.current.key(e);
    // The chart listens to mouse and touch events, which follow the pointer event
    const swallow = (e: Event) => {
      if (blocked.current) e.stopPropagation();
    };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('mousedown', swallow, true);
    el.addEventListener('touchstart', swallow, true);
    el.addEventListener('dblclick', dbl, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('keydown', key, true);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('mousedown', swallow, true);
      el.removeEventListener('touchstart', swallow, true);
      el.removeEventListener('dblclick', dbl, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [containerRef]);

  // Another tool or symbol: drop what was started
  useEffect(() => {
    pendingSelectRef.current = null;
    setDraft(null);
    setDrag(null);
    setEditing(null);
    if (armed) setRuler(null);
  }, [tool, symbol, armed]);
  useEffect(() => {
    setSelectedId(null);
    setRuler(null);
  }, [symbol]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.setAttribute('data-drawing-cursor', armed ? 'tool' : tool);
    if (armed) el.removeAttribute('data-over-drawing');
    return () => el.removeAttribute('data-drawing-cursor');
  }, [containerRef, tool, armed]);

  const preview =
    draft && shapeOf({ toolId: draft.tool, anchors: draft.hover ? [...draft.anchors, draft.hover] : draft.anchors }, ctx);
  const editAt = editing && ctx.toPt(editing.anchors[editing.anchors.length - 1]);

  // Draw-to-Strategy floating CTA when a Long/Short position drawing is selected
  const selectedPosition = useMemo(() => {
    if (!selectedId || !props.onSavePositionAsStrategy || editing) return null;
    const found = shown.find(({ d }) => d.id === selectedId && isPosition(d.toolId));
    if (!found) return null;
    const anchors = anchorsOf(found.d);
    if (anchors.length < 3) return null;
    const [entry, target, stop] = anchors;
    const pt = ctx.toPt(entry);
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
    return {
      drawing: found.d,
      entry,
      target,
      stop,
      pt,
    };
  }, [selectedId, props.onSavePositionAsStrategy, editing, shown, drag]);

  return (
    <>
      <svg
        data-drawing-layer
        width={plotW}
        height={plotH}
        className="absolute top-0 left-0 z-20 pointer-events-none"
        style={{ overflow: 'hidden' }}
      >
        {[...shown].reverse().map(({ d, shape }) => (
          <g key={d.id} data-drawing-id={d.id} data-drawing-tool={d.toolId}>
            <ShapeSvg shape={shape} color={d.color} selected={d.id === selectedId} locked={d.locked || flags.drawingsLocked} />
          </g>
        ))}
        {ruler && (
          <g data-drawing-tool="ruler_measure">
            <ShapeSvg shape={shapeOf({ toolId: 'ruler_measure', anchors: ruler }, ctx)} color="#00E5FF" />
          </g>
        )}
        {preview && draft && (
          <g data-drawing-preview={draft.tool} opacity={0.85}>
            <ShapeSvg shape={preview} color={draft.tool === 'highlighter' ? '#F59E0B' : '#00E5FF'} selected={!draft.freehand} />
          </g>
        )}
      </svg>
      {selectedPosition && props.onSavePositionAsStrategy && (
        <button
          type="button"
          data-chart-floating
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            props.onSavePositionAsStrategy?.({
              drawingId: selectedPosition.drawing.id,
              direction: selectedPosition.drawing.toolId === 'position_long' ? 'Long' : 'Short',
              entryPrice: selectedPosition.entry.price,
              targetPrice: selectedPosition.target.price,
              stopPrice: selectedPosition.stop.price,
              anchorTimeSec: selectedPosition.entry.timeSec,
              symbol,
              timeframe: props.timeframe as Timeframe,
            });
          }}
          className="absolute z-40 px-2 py-1 bg-[#0C1017] hover:bg-[#00E5FF] text-[#00E5FF] hover:text-[#07090E] border border-[#00E5FF]/80 text-[10px] font-mono font-semibold whitespace-nowrap shadow-lg cursor-pointer transition-colors"
          style={{
            left: Math.max(8, Math.min(plotW - 168, selectedPosition.pt.x + 12)),
            top: Math.max(8, Math.min(plotH - 30, selectedPosition.pt.y - 30)),
          }}
        >
          Als Strategie speichern
        </button>
      )}
      {editing && editAt && (
        <input
          data-chart-floating
          autoFocus
          value={editing.text}
          maxLength={200}
          placeholder="Text eingeben"
          onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') saveText();
            if (e.key === 'Escape') {
              setEditing(null);
              if (!editing.id) done();
            }
          }}
          onBlur={saveText}
          className="absolute z-40 w-[190px] px-1.5 py-1 bg-[#0C1017] border border-[#00E5FF]/60 text-[#E6EDF3] text-[11px] font-mono focus:outline-none"
          style={{ left: Math.max(2, Math.min(plotW - 194, editAt.x)), top: Math.max(2, Math.min(plotH - 28, editAt.y - 14)) }}
        />
      )}
    </>
  );
};
