import React, { useEffect, useRef, useState } from 'react';
import type { ChartOpenPaperPositionLike } from './LwcThreePaneTerminal';

/** 'SL' and 'TP' of the position, or the id of one of its waiting orders. */
export type PositionLevelId = string;

interface PaperPositionLayerProps {
  positions: readonly ChartOpenPaperPositionLike[];
  plotW: number;
  plotH: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** False while a drawing tool is active: the click then belongs to the drawing. */
  canDrag: boolean;
  formatPrice: (price: number) => string;
  yForPrice: (price: number) => number;
  priceForY: (y: number) => number | null;
  onMoveLevel?: (position: ChartOpenPaperPositionLike, level: PositionLevelId, price: number) => void;
  onCancelOrder?: (position: ChartOpenPaperPositionLike, orderId: string) => void;
}

interface LevelTag {
  key: string;
  position: ChartOpenPaperPositionLike;
  /** Empty for the entry, which cannot be moved. */
  level: PositionLevelId;
  isOrder: boolean;
  price: number;
  color: string;
  solid: boolean;
  text: string;
  lineY: number;
  x: number;
  y: number;
  width: number;
}

const TAG_H = 18;
const CHAR_W = 6.7;
const CANCEL_W = 18;
const GRAB_PX = 5;
const DRAG_START_PX = 3;

const usd = (value: number) => `${value >= 0 ? '+' : '-'}$${Math.abs(value).toFixed(2)}`;

/** What a level does at `price`, for its label. */
function levelText(
  pos: ChartOpenPaperPositionLike,
  level: PositionLevelId,
  price: number,
  formatPrice: (price: number) => string
): string {
  const order = pos.orders?.find((o) => o.id === level);
  if (order) {
    const share = pos.qty > 0 ? Math.round((order.vol / pos.qty) * 100) : 0;
    const verb = order.action === 'increase' ? 'VERGRÖSSERN +' : 'REDUZIEREN -';
    return `${verb}${share}% ($${(order.vol * price).toFixed(2)}) @ ${formatPrice(price)}${order.problem ? ' · NICHT AUSGEFÜHRT' : ''}`;
  }
  const result = usd((price - pos.entryPrice) * pos.qty * (pos.side === 'LONG' ? 1 : -1));
  const name = level === 'TP' ? 'ZIEL' : pos.isBreakEven && price === pos.stopLossPrice ? 'STOP (BE)' : 'STOP';
  return `${name} ${formatPrice(price)} · ${result}`;
}

/**
 * Labels for open paper trades on the price chart: direction, entry and result, stop, target and the
 * waiting orders. A level outside the visible prices is kept at the edge with an arrow. Stop, target
 * and orders can be dragged by their line or label.
 */
export const PaperPositionLayer: React.FC<PaperPositionLayerProps> = (props) => {
  const { positions, plotW, plotH, formatPrice, yForPrice, containerRef, onCancelOrder } = props;
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ key: string; price: number; y: number } | null>(null);

  const taken: number[] = [];
  const tags: LevelTag[] = positions.flatMap((position, index) => {
    const levels = [
      {
        level: '',
        price: position.entryPrice,
        color: position.side === 'LONG' ? '#10B981' : '#F23645',
        text: `${position.side} ${formatPrice(position.entryPrice)} · ${usd(position.unrealizedPnl)}`,
      },
      { level: 'SL', price: position.stopLossPrice, color: '#F23645' },
      { level: 'TP', price: position.takeProfitPrice, color: '#10B981' },
      ...(position.orders ?? []).map((o) => ({
        level: o.id,
        price: o.price,
        color: o.problem ? '#8B95A5' : o.action === 'increase' ? '#00E5FF' : '#F59E0B',
      })),
    ];
    return levels.flatMap((l) => {
      const lineY = l.price > 0 ? yForPrice(l.price) : -9999;
      if (lineY === -9999) return [];
      const top = TAG_H / 2 + 34;
      const bottom = plotH - TAG_H / 2 - 4;
      const wantedY = Math.max(top, Math.min(bottom, lineY));
      // The free place closest to the line
      const y =
        [wantedY, ...taken.flatMap((t) => [t - TAG_H - 2, t + TAG_H + 2])]
          .filter((c) => c >= top && c <= bottom && taken.every((t) => Math.abs(t - c) > TAG_H))
          .sort((a, b) => Math.abs(a - wantedY) - Math.abs(b - wantedY))[0] ?? wantedY;
      taken.push(y);
      const isOrder = l.level !== '' && l.level !== 'SL' && l.level !== 'TP';
      const text =
        (lineY < 0 ? '↑ ' : lineY > plotH ? '↓ ' : '') +
        ('text' in l && l.text ? l.text : levelText(position, l.level, l.price, formatPrice));
      const width = text.length * CHAR_W + 14 + (isOrder ? CANCEL_W : 0);
      return [
        {
          key: `${index}|${position.id ?? ''}|${l.level}`,
          position,
          level: l.level,
          isOrder,
          price: l.price,
          color: l.color,
          solid: l.level === '',
          text,
          lineY,
          // Left of the middle: clear of the forecast card on the left and the Live-Anker on the right
          x: Math.max(4, Math.min(plotW - width - 4, plotW * 0.34)),
          y,
          width,
        },
      ];
    });
  });

  const latest = useRef({ props, tags });
  latest.current = { props, tags };

  useEffect(() => {
    // `grabY`: how far below its line the level was taken. A label can sit next to its line.
    let active: { tag: LevelTag; startY: number; grabY: number; moved: boolean } | null = null;
    const levelY = (e: MouseEvent, grabY: number) => {
      const point = pointIn(e);
      return point && Math.max(0, Math.min(latest.current.props.plotH, point.y - grabY));
    };

    const pointIn = (e: MouseEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      return rect ? { x: e.clientX - rect.left, y: e.clientY - rect.top } : null;
    };
    /** The movable level under the pointer, labels before lines. */
    const hit = (e: MouseEvent): LevelTag | null => {
      const { props: p, tags: all } = latest.current;
      const point = pointIn(e);
      if (!point || !p.canDrag || !p.onMoveLevel) return null;
      if (!(e.target instanceof Element) || !containerRef.current?.contains(e.target)) return null;
      if (!e.target.closest('[data-lwc-pane]') || point.x > p.plotW || point.y > p.plotH) return null;
      const movable = all.filter((t) => t.level && t.position.editable);
      return (
        movable.find((t) => point.x >= t.x && point.x <= t.x + t.width && Math.abs(point.y - t.y) <= TAG_H / 2) ??
        movable
          .filter((t) => Math.abs(point.y - t.lineY) <= GRAB_PX)
          .sort((a, b) => Math.abs(point.y - a.lineY) - Math.abs(point.y - b.lineY))[0] ??
        null
      );
    };
    const stop = () => {
      active = null;
      setDrag(null);
      setHoverKey(null);
    };

    // On the window and in the capture phase, so neither the chart nor a drawing takes the same drag
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const tag = hit(e);
      if (!tag) return;
      const inView = tag.lineY >= 0 && tag.lineY <= latest.current.props.plotH;
      active = { tag, startY: e.clientY, grabY: inView ? pointIn(e)!.y - tag.lineY : 0, moved: false };
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const swallow = (e: Event) => {
      if (active) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!active) {
        setHoverKey(e.buttons === 0 ? (hit(e)?.key ?? null) : null);
        return;
      }
      e.stopImmediatePropagation();
      if (Math.abs(e.clientY - active.startY) >= DRAG_START_PX) active.moved = true;
      const y = levelY(e, active.grabY);
      if (!active.moved || y === null) return;
      const price = latest.current.props.priceForY(y);
      if (price && price > 0) setDrag({ key: active.tag.key, price, y });
    };
    const onUp = (e: PointerEvent) => {
      if (!active) return;
      const { tag, moved, grabY } = active;
      const y = levelY(e, grabY);
      const { props: p } = latest.current;
      const price = y === null ? null : p.priceForY(y);
      stop();
      e.stopImmediatePropagation();
      if (moved && price && price > 0) {
        p.onMoveLevel?.(tag.position, tag.level, Number(p.formatPrice(price).replace(/[^0-9.]/g, '')));
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && active) {
        e.stopImmediatePropagation();
        stop();
      }
    };

    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('mousedown', swallow, true);
    window.addEventListener('touchstart', swallow, { capture: true, passive: false });
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', stop, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('mousedown', swallow, true);
      window.removeEventListener('touchstart', swallow, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', stop, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [containerRef]);

  // The chart sets its own cursor on its canvas, so the grab cursor goes on everything inside
  const showGrabCursor = hoverKey !== null || drag !== null;
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !showGrabCursor) return;
    const style = document.createElement('style');
    style.textContent = '[data-level-grab] * { cursor: ns-resize !important; }';
    document.head.append(style);
    el.setAttribute('data-level-grab', '');
    return () => {
      style.remove();
      el.removeAttribute('data-level-grab');
    };
  }, [containerRef, showGrabCursor]);

  return (
    <svg width={plotW} height={plotH} className="absolute top-0 left-0 z-20 pointer-events-none">
      <g data-testid="paper-position-tags" fontFamily="JetBrains Mono, monospace" fontSize={11}>
        {tags.map((tag) => {
          const dragged = drag?.key === tag.key ? drag : null;
          const isHot = Boolean(dragged) || hoverKey === tag.key;
          const text = dragged ? levelText(tag.position, tag.level, dragged.price, formatPrice) : tag.text;
          const y = dragged ? dragged.y : tag.y;
          const lineY = dragged ? dragged.y : tag.lineY;
          const width = dragged ? text.length * CHAR_W + 14 : tag.width;
          return (
            <g key={tag.key} data-level={tag.level || 'ENTRY'}>
              {isHot && lineY >= 0 && lineY <= plotH && (
                <line x1={0} x2={plotW} y1={lineY} y2={lineY} stroke={tag.color} strokeWidth={2} />
              )}
              <rect
                x={tag.x}
                y={y - TAG_H / 2}
                width={width}
                height={TAG_H}
                fill={tag.solid ? tag.color : '#07090E'}
                stroke={tag.color}
                strokeWidth={isHot ? 2 : 1}
              />
              <text x={tag.x + 7} y={y + 4} fill={tag.solid ? '#FFFFFF' : tag.color} fontWeight={700}>
                {text}
              </text>
              {tag.isOrder && !dragged && tag.position.editable && onCancelOrder && (
                <g
                  data-chart-floating="true"
                  data-testid="cancel-scale-order"
                  role="button"
                  aria-label="Wartende Order löschen"
                  className="cursor-pointer"
                  style={{ pointerEvents: 'auto' }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => onCancelOrder(tag.position, tag.level)}
                >
                  <rect
                    x={tag.x + width - CANCEL_W}
                    y={y - TAG_H / 2}
                    width={CANCEL_W}
                    height={TAG_H}
                    fill={tag.color}
                    fillOpacity={0.25}
                  />
                  <text x={tag.x + width - CANCEL_W / 2} y={y + 4} textAnchor="middle" fill="#E6EDF3">
                    ✕
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
};
