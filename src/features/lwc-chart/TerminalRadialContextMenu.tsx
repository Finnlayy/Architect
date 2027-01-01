import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignJustify,
  ArrowDownRight,
  ArrowUpDown,
  ArrowUpRight,
  Brush,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  GitBranch,
  Layers,
  Lock,
  Magnet,
  Minus,
  PenTool,
  Plus,
  RotateCcw,
  Ruler,
  Settings,
  Shield,
  Shapes,
  Slash,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Type,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import type { DrawingToolbarFlags, DrawingToolId } from './proChartContracts';
import {
  RADIAL_ACTION_MAP,
  classifyTerminalOrderKind,
  radialSlotsForPosition,
  type RadialActionDef,
  type RadialActionId,
  type RadialActionTone,
  type RadialMenuConfig,
} from './radialMenuConfig';

export interface RadialMenuContextInfo {
  symbol: string;
  clickedPrice: number | null;
  livePrice: number | null;
  effectiveOrderSizeUsd: number;
  hasOpenPosition: boolean;
  openPositionSide?: 'LONG' | 'SHORT' | null;
  /** Size of the open position. When set, the wheel offers to increase and reduce it. */
  openPositionQty?: number;
  pendingOrdersCount: number;
  activeDrawingTool?: DrawingToolId;
  drawingFlags?: DrawingToolbarFlags;
}

/** How much to increase or reduce: a share of the position (0 to 1) or an amount in dollars. */
export type PositionScaleAmount = { fraction: number } | { sizeUsd: number };

const SCALE_FRACTIONS = [0.1, 0.25, 0.5, 0.75, 1] as const;

interface TerminalRadialContextMenuProps {
  /** Center X relative to the chart container (ignored when previewMode=true). */
  x: number;
  /** Center Y relative to the chart container (ignored when previewMode=true). */
  y: number;
  containerWidth: number;
  containerHeight: number;
  config: RadialMenuConfig;
  context: RadialMenuContextInfo;
  onExecuteAction: (
    actionId: RadialActionId,
    clickedPrice: number | null,
    amount?: PositionScaleAmount
  ) => void;
  onClose: () => void;
  /** When true, renders inline (non-absolute, non-dismissing) for the Config tab live preview. */
  previewMode?: boolean;
  /** Highlighted slot index in Config preview mode. */
  selectedSlotIndex?: number | null;
  /** Clicking a slice in preview mode selects that slot for editing. */
  onSelectSlotIndex?: (index: number) => void;
}

export function formatRadialPrice(price: number | null): string {
  if (price === null || !Number.isFinite(price) || price <= 0) return '—';
  if (price < 0.0001) return price.toFixed(8);
  if (price < 0.01) return price.toFixed(6);
  if (price < 2) return price.toFixed(4);
  if (price < 100) return price.toFixed(3);
  return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function renderRadialActionIcon(
  actionId: RadialActionId,
  className = 'w-3.5 h-3.5',
  flags?: DrawingToolbarFlags
): React.ReactNode {
  switch (actionId) {
    case 'position_increase':
    case 'position_increase_now':
      return <Plus className={className} />;
    case 'position_reduce':
    case 'position_reduce_now':
      return <Minus className={className} />;
    case 'order_limit_long':
      return <ArrowUpRight className={className} />;
    case 'order_limit_short':
      return <ArrowDownRight className={className} />;
    case 'order_set_sl':
      return <Shield className={className} />;
    case 'order_set_tp':
      return <Target className={className} />;
    case 'order_market_long':
      return <TrendingUp className={className} />;
    case 'order_market_short':
      return <TrendingDown className={className} />;
    case 'order_break_even':
      return <Minus className={className} />;
    case 'order_close_position':
      return <XCircle className={className} />;
    case 'order_cancel_pending':
      return <Trash2 className={className} />;
    case 'draw_drop_hline':
    case 'draw_trend_horizontal':
      return <Minus className={className} />;
    case 'draw_trend_line':
    case 'draw_trend_ray':
      return <Slash className={className} />;
    case 'draw_trend_vertical':
      return <ArrowUpDown className={className} />;
    case 'draw_fib_retracement':
    case 'draw_fib_extension':
      return <AlignJustify className={className} />;
    case 'draw_parallel_channel':
      return <GitBranch className={className} />;
    case 'draw_pattern_rectangle':
      return <Shapes className={className} />;
    case 'draw_position_long':
      return <ArrowUpRight className={className} />;
    case 'draw_position_short':
      return <ArrowDownRight className={className} />;
    case 'draw_price_range':
      return <ArrowUpDown className={className} />;
    case 'draw_brush':
      return <Brush className={className} />;
    case 'draw_text_note':
      return <Type className={className} />;
    case 'draw_ruler_measure':
      return <Ruler className={className} />;
    case 'draw_cursor_crosshair':
      return <Crosshair className={className} />;
    case 'flag_magnet':
      return <Magnet className={className} />;
    case 'flag_stay_in_mode':
      return <PenTool className={className} />;
    case 'flag_lock_drawings':
      return <Lock className={className} />;
    case 'flag_toggle_visibility':
      return flags && !flags.drawingsVisible ? <EyeOff className={className} /> : <Eye className={className} />;
    case 'draw_clear_all':
      return <Trash2 className={className} />;
    case 'chart_reset_zoom':
      return <RotateCcw className={className} />;
    case 'chart_copy_price':
      return <Copy className={className} />;
    case 'chart_toggle_object_tree':
      return <Layers className={className} />;
    case 'chart_open_strategy_builder':
      return <Wand2 className={className} />;
    case 'chart_open_radial_config':
      return <Settings className={className} />;
    default:
      return <Crosshair className={className} />;
  }
}

function toneColors(tone: RadialActionTone): {
  stroke: string;
  hoverFill: string;
  text: string;
  accentHex: string;
} {
  switch (tone) {
    case 'long':
      return {
        stroke: 'rgba(16, 185, 129, 0.55)',
        hoverFill: 'rgba(8, 153, 129, 0.28)',
        text: '#34D399',
        accentHex: '#10B981',
      };
    case 'short':
      return {
        stroke: 'rgba(242, 54, 69, 0.55)',
        hoverFill: 'rgba(242, 54, 69, 0.26)',
        text: '#FB7185',
        accentHex: '#F23645',
      };
    case 'amber':
      return {
        stroke: 'rgba(245, 158, 11, 0.55)',
        hoverFill: 'rgba(245, 158, 11, 0.24)',
        text: '#FBBF24',
        accentHex: '#F59E0B',
      };
    case 'cyan':
      return {
        stroke: 'rgba(0, 229, 255, 0.55)',
        hoverFill: 'rgba(0, 229, 255, 0.22)',
        text: '#38BDF8',
        accentHex: '#00E5FF',
      };
    case 'neutral':
    default:
      return {
        stroke: 'rgba(148, 163, 184, 0.45)',
        hoverFill: 'rgba(148, 163, 184, 0.20)',
        text: '#E6EDF3',
        accentHex: '#94A3B8',
      };
  }
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildWedgePath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startDeg: number,
  endDeg: number
): string {
  const pOuterStart = polarToCartesian(cx, cy, rOuter, startDeg);
  const pOuterEnd = polarToCartesian(cx, cy, rOuter, endDeg);
  const pInnerEnd = polarToCartesian(cx, cy, rInner, endDeg);
  const pInnerStart = polarToCartesian(cx, cy, rInner, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;

  return [
    `M ${pOuterStart.x.toFixed(2)} ${pOuterStart.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${pOuterEnd.x.toFixed(2)} ${pOuterEnd.y.toFixed(2)}`,
    `L ${pInnerEnd.x.toFixed(2)} ${pInnerEnd.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${pInnerStart.x.toFixed(2)} ${pInnerStart.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function isActionActiveState(action: RadialActionDef, context: RadialMenuContextInfo): boolean {
  if (action.drawingToolId && context.activeDrawingTool === action.drawingToolId) {
    return true;
  }
  const f = context.drawingFlags;
  if (!f) return false;
  if (action.id === 'flag_magnet') return f.magnetEnabled;
  if (action.id === 'flag_stay_in_mode') return f.stayInDrawingMode;
  if (action.id === 'flag_lock_drawings') return f.drawingsLocked;
  if (action.id === 'flag_toggle_visibility') return !f.drawingsVisible;
  return false;
}

function buildDynamicSubLabel(action: RadialActionDef, context: RadialMenuContextInfo): string {
  const priceStr = formatRadialPrice(context.clickedPrice);
  const usdStr = `$${Math.round(context.effectiveOrderSizeUsd)}`;
  switch (action.id) {
    case 'order_limit_long': {
      const kind =
        context.clickedPrice !== null
          ? classifyTerminalOrderKind('buy', context.clickedPrice, context.livePrice)
          : 'LIMIT';
      return `${kind} LONG · ${usdStr}`;
    }
    case 'order_limit_short': {
      const kind =
        context.clickedPrice !== null
          ? classifyTerminalOrderKind('sell', context.clickedPrice, context.livePrice)
          : 'LIMIT';
      return `${kind} SHORT · ${usdStr}`;
    }
    case 'order_market_long':
      return `PAPER BUY · ${usdStr}`;
    case 'order_market_short':
      return `PAPER SELL · ${usdStr}`;
    case 'order_set_sl':
      return context.hasOpenPosition ? `SL → $${priceStr}` : 'Keine offene Pos.';
    case 'order_set_tp':
      return context.hasOpenPosition ? `TP → $${priceStr}` : 'Keine offene Pos.';
    case 'order_break_even':
      return context.hasOpenPosition ? 'SL auf Einstieg' : 'Keine offene Pos.';
    case 'order_close_position':
      return context.hasOpenPosition ? `${context.openPositionSide ?? ''} schließen` : 'Keine offene Pos.';
    case 'order_cancel_pending':
      return context.pendingOrdersCount > 0 ? `${context.pendingOrdersCount} aktiv` : 'Keine offen';
    case 'position_increase':
    case 'position_reduce':
      return `${context.openPositionSide} @ $${priceStr}`;
    case 'position_increase_now':
    case 'position_reduce_now':
      return `${context.openPositionSide} zum Markt`;
    case 'draw_drop_hline':
      return `Linie @ $${priceStr}`;
    case 'chart_copy_price':
      return `$${priceStr}`;
    default:
      return action.label;
  }
}

export const TerminalRadialContextMenu: React.FC<TerminalRadialContextMenuProps> = ({
  x,
  y,
  containerWidth,
  containerHeight,
  config,
  context,
  onExecuteAction,
  onClose,
  previewMode = false,
  selectedSlotIndex = null,
  onSelectSlotIndex,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [armedMarketIdx, setArmedMarketIdx] = useState<number | null>(null);
  const [entered, setEntered] = useState<boolean>(previewMode);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Second step of increase and reduce: the wheel asks for the amount
  const [scaleAction, setScaleAction] = useState<RadialActionId | null>(null);
  const [usdDraft, setUsdDraft] = useState<string | null>(null);

  const isStandard = config.sizePreset === 'standard';
  const outerR = isStandard ? 136 : 114;
  const innerR = isStandard ? 52 : 46;
  const pad = 10;
  const size = (outerR + pad) * 2;
  const cx = size / 2;
  const cy = size / 2;

  useEffect(() => {
    if (previewMode) {
      setEntered(true);
      return;
    }
    const raf = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(raf);
  }, [previewMode]);

  useEffect(() => {
    if (armedMarketIdx === null) return;
    const timer = window.setTimeout(() => setArmedMarketIdx(null), 3000);
    return () => window.clearTimeout(timer);
  }, [armedMarketIdx]);

  useEffect(() => {
    if (previewMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointerDownOutside = (e: PointerEvent) => {
      const el = rootRef.current;
      if (el && !el.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDownOutside, true);
    };
  }, [previewMode, onClose]);

  const clampedPos = useMemo(() => {
    if (previewMode) return { left: 0, top: 0 };
    const half = size / 2;
    const margin = 8;
    const minX = half + margin;
    const maxX = Math.max(minX, containerWidth - half - margin);
    const minY = half + margin;
    const maxY = Math.max(minY, containerHeight - half - margin);
    const clampedCx = Math.min(maxX, Math.max(minX, x));
    const clampedCy = Math.min(maxY, Math.max(minY, y));
    return {
      left: Math.round(clampedCx - half),
      top: Math.round(clampedCy - half),
    };
  }, [previewMode, size, containerWidth, containerHeight, x, y]);

  const wheel = useMemo<Array<{ def: RadialActionDef; fraction?: number; asksUsd?: boolean }>>(() => {
    if (scaleAction) {
      const def = RADIAL_ACTION_MAP[scaleAction];
      const sign = scaleAction.startsWith('position_increase') ? '+' : '-';
      return [
        ...SCALE_FRACTIONS.map((fraction) => {
          const text = `${sign}${fraction * 100} %`;
          return { def: { ...def, shortLabel: text, label: `${def.label}: ${text}` }, fraction };
        }),
        { def: { ...def, shortLabel: 'Betrag $', label: `${def.label}: Betrag in Dollar` }, asksUsd: true },
      ];
    }
    const side = context.openPositionQty ? context.openPositionSide : null;
    return radialSlotsForPosition(config.slots, side).map((id) => ({ def: RADIAL_ACTION_MAP[id] }));
  }, [scaleAction, config.slots, context.openPositionQty, context.openPositionSide]);
  const slots = wheel;
  const count = slots.length;
  const stepDeg = 360 / Math.max(1, count);
  const gapDeg = count >= 10 ? 1.4 : 1.8;

  const slices = useMemo(() => {
    const midR = innerR + (outerR - innerR) * 0.54;
    return slots.map(({ def, fraction, asksUsd }, idx) => {
      const actionId = def.id;
      const centerDeg = -90 + idx * stepDeg;
      const startDeg = centerDeg - stepDeg / 2 + gapDeg / 2;
      const endDeg = centerDeg + stepDeg / 2 - gapDeg / 2;
      const path = buildWedgePath(cx, cy, innerR, outerR, startDeg, endDeg);
      const labelPos = polarToCartesian(cx, cy, midR, centerDeg);
      return { idx, actionId, def, fraction, asksUsd, path, labelPos, centerDeg };
    });
  }, [slots, stepDeg, gapDeg, cx, cy, innerR, outerR]);

  const activeHoveredSlice = hoveredIdx !== null ? slices[hoveredIdx] ?? null : null;
  const highlightedPreviewSlice =
    previewMode && selectedSlotIndex !== null ? slices[selectedSlotIndex] ?? null : null;
  const centerFocusSlice = activeHoveredSlice ?? highlightedPreviewSlice;

  const scalePrice =
    scaleAction && !scaleAction.endsWith('_now') ? context.clickedPrice ?? context.livePrice : context.livePrice;
  const describeFraction = (fraction: number) =>
    `$${((context.openPositionQty ?? 0) * fraction * (scalePrice ?? 0)).toFixed(2)}`;

  const submitUsd = () => {
    const sizeUsd = Number((usdDraft ?? '').replace(',', '.'));
    if (!scaleAction || !Number.isFinite(sizeUsd) || sizeUsd <= 0) return;
    onExecuteAction(scaleAction, context.clickedPrice, { sizeUsd });
    onClose();
  };

  const handleSliceClick = (idx: number, def: RadialActionDef) => {
    if (previewMode) {
      onSelectSlotIndex?.(idx);
      return;
    }
    if (scaleAction) {
      const { fraction, asksUsd } = slices[idx];
      if (asksUsd) {
        setUsdDraft(usdDraft ?? '');
        return;
      }
      if (fraction) onExecuteAction(scaleAction, context.clickedPrice, { fraction });
      onClose();
      return;
    }
    if (def.id.startsWith('position_')) {
      setHoveredIdx(null);
      setScaleAction(def.id);
      return;
    }
    if (def.isMarketOrder && config.confirmMarketOrders && armedMarketIdx !== idx) {
      setArmedMarketIdx(idx);
      return;
    }
    setArmedMarketIdx(null);
    onExecuteAction(def.id, context.clickedPrice);
    onClose();
  };

  return (
    <div
      ref={rootRef}
      data-chart-floating="true"
      data-testid="terminal-radial-context-menu"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={
        previewMode
          ? { width: size, height: size }
          : {
              position: 'absolute',
              left: clampedPos.left,
              top: clampedPos.top,
              width: size,
              height: size,
              transform: entered ? 'scale(1)' : 'scale(0.92)',
              opacity: entered ? 1 : 0,
              transition: 'transform 130ms cubic-bezier(0.16, 1, 0.3, 1), opacity 120ms ease-out',
            }
      }
      className={`${previewMode ? 'relative shrink-0' : 'z-[55]'} select-none pointer-events-auto`}
      role="menu"
      aria-label="Terminal Rechtsklick-Radialmenü"
    >
      {/* Subtle outer backing ring */}
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="block overflow-visible drop-shadow-[0_12px_28px_rgba(0,0,0,0.72)]"
      >
        <circle
          cx={cx}
          cy={cy}
          r={outerR + 2}
          fill="rgba(7, 9, 14, 0.78)"
          stroke="#1B2230"
          strokeWidth={1}
        />

        {slices.map((slice) => {
          const isHovered = hoveredIdx === slice.idx;
          const isSelectedPreview = previewMode && selectedSlotIndex === slice.idx;
          const isArmed = armedMarketIdx === slice.idx;
          const isToggled = isActionActiveState(slice.def, context);
          const colors = toneColors(slice.def.tone);

          const fill = isArmed
            ? 'rgba(245, 158, 11, 0.34)'
            : isHovered || isSelectedPreview
              ? colors.hoverFill
              : isToggled
                ? 'rgba(0, 229, 255, 0.14)'
                : 'rgba(12, 16, 23, 0.94)';

          const stroke = isArmed
            ? '#F59E0B'
            : isHovered || isSelectedPreview
              ? colors.accentHex
              : isToggled
                ? 'rgba(0, 229, 255, 0.55)'
                : '#1E293B';

          return (
            <g
              key={`${slice.idx}-${slice.actionId}`}
              role="menuitem"
              tabIndex={0}
              aria-label={slice.def.label}
              onMouseEnter={() => setHoveredIdx(slice.idx)}
              onMouseLeave={() => setHoveredIdx((prev) => (prev === slice.idx ? null : prev))}
              onClick={(e) => {
                e.stopPropagation();
                handleSliceClick(slice.idx, slice.def);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleSliceClick(slice.idx, slice.def);
                }
              }}
              className="cursor-pointer outline-none"
            >
              <path
                d={slice.path}
                fill={fill}
                stroke={stroke}
                strokeWidth={isHovered || isSelectedPreview || isArmed ? 1.5 : 1}
                style={{ transition: 'fill 110ms ease-out, stroke 110ms ease-out' }}
              />
            </g>
          );
        })}
      </svg>

      {/* Crisp Icon + Short Label overlay per slice (pointer-events-none so SVG wedge handles hits cleanly) */}
      {slices.map((slice) => {
        const isHovered = hoveredIdx === slice.idx;
        const isSelectedPreview = previewMode && selectedSlotIndex === slice.idx;
        const isArmed = armedMarketIdx === slice.idx;
        const isToggled = isActionActiveState(slice.def, context);
        const colors = toneColors(slice.def.tone);
        const labelMaxW = count >= 10 ? 54 : isStandard ? 72 : 62;

        return (
          <div
            key={`lbl-${slice.idx}-${slice.actionId}`}
            style={{
              position: 'absolute',
              left: slice.labelPos.x,
              top: slice.labelPos.y,
              width: labelMaxW,
              transform: 'translate(-50%, -50%)',
            }}
            className="pointer-events-none flex flex-col items-center justify-center text-center gap-0.5"
          >
            <span
              style={{
                color: isArmed
                  ? '#FBBF24'
                  : isHovered || isSelectedPreview || isToggled
                    ? colors.text
                    : colors.accentHex,
              }}
              className="flex items-center justify-center"
            >
              {renderRadialActionIcon(
                slice.def.id,
                count >= 10 ? 'w-3 h-3' : 'w-3.5 h-3.5',
                context.drawingFlags
              )}
            </span>
            <span
              className={`font-mono leading-none truncate w-full ${
                count >= 10 ? 'text-[8.5px]' : 'text-[9.5px]'
              } ${
                isArmed
                  ? 'text-[#FDE68A] font-bold'
                  : isHovered || isSelectedPreview
                    ? 'text-[#F8FAFC] font-bold'
                    : 'text-[#CBD5E1] font-medium'
              }`}
            >
              {isArmed ? 'Bestätigen' : slice.def.shortLabel}
            </span>
          </div>
        );
      })}

      {/* Center Hub: Clicked Price + Dynamic Hovered Action Readout */}
      {usdDraft !== null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitUsd();
          }}
          style={{
            position: 'absolute',
            left: cx,
            top: cy,
            width: (innerR - 3) * 2,
            height: (innerR - 3) * 2,
            transform: 'translate(-50%, -50%)',
          }}
          className="z-10 rounded-full bg-[#07090E] border border-[#00E5FF]/60 flex flex-col items-center justify-center gap-1 font-mono"
        >
          <label className="flex items-center gap-0.5 text-[11px] text-[#E6EDF3]">
            $
            <input
              autoFocus
              type="text"
              inputMode="decimal"
              aria-label="Betrag in Dollar"
              value={usdDraft}
              onChange={(e) => setUsdDraft(e.target.value)}
              className="w-12 bg-[#0C1017] border border-[#2A3548] px-1 text-right focus:outline-none focus:border-[#00E5FF]"
            />
          </label>
          <button type="submit" className="px-2 text-[9px] font-bold border border-[#00E5FF]/60 text-[#00E5FF]">
            OK
          </button>
        </form>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (scaleAction) {
            setScaleAction(null);
            setHoveredIdx(null);
          } else if (!previewMode) onClose();
        }}
        title={
          previewMode
            ? 'Live-Vorschau des Radial-Zentrums'
            : scaleAction
              ? 'Zurück zur Auswahl'
              : 'Radialmenü schließen (Esc)'
        }
        style={{
          position: 'absolute',
          left: cx,
          top: cy,
          width: (innerR - 3) * 2,
          height: (innerR - 3) * 2,
          transform: 'translate(-50%, -50%)',
        }}
        className="rounded-full bg-[#07090E]/95 border border-[#2A3548] hover:border-[#00E5FF]/60 flex flex-col items-center justify-center px-1.5 text-center transition-colors cursor-pointer"
      >
        {centerFocusSlice ? (
          <>
            <span
              className="text-[8.5px] font-mono font-bold uppercase tracking-wider leading-tight truncate max-w-full"
              style={{
                color:
                  armedMarketIdx === centerFocusSlice.idx
                    ? '#FBBF24'
                    : toneColors(centerFocusSlice.def.tone).text,
              }}
            >
              {armedMarketIdx === centerFocusSlice.idx
                ? 'Nochmal klicken'
                : centerFocusSlice.def.shortLabel}
            </span>
            <span className="mt-0.5 text-[9px] font-mono tabular-nums text-[#E6EDF3] leading-tight truncate max-w-full">
              {centerFocusSlice.fraction
                ? describeFraction(centerFocusSlice.fraction)
                : centerFocusSlice.asksUsd
                  ? 'eingeben'
                  : buildDynamicSubLabel(centerFocusSlice.def, context)}
            </span>
          </>
        ) : (
          <>
            <span className="text-[8px] font-mono text-[#64748B] uppercase tracking-wider leading-none">
              {scaleAction ? 'Zurück' : context.symbol.split('/')[0] || 'KURS'}
            </span>
            <span className="mt-0.5 text-[10.5px] font-mono font-bold tabular-nums text-[#E6EDF3] leading-tight truncate max-w-full">
              ${formatRadialPrice(scaleAction ? scalePrice : context.clickedPrice ?? context.livePrice)}
            </span>
            {!previewMode && (
              <span className="mt-0.5 flex items-center gap-0.5 text-[8px] font-mono text-[#64748B]">
                <X className="w-2.5 h-2.5" />
                <span>ESC</span>
              </span>
            )}
          </>
        )}
      </button>
    </div>
  );
};
