import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, ArrowUpRight, ArrowDownRight, CheckCircle2, XCircle, ShieldAlert, Clock } from 'lucide-react';
import type { SanitizedBar } from './lwcDataSanitizer';
import { formatLwcPrice } from './lwcDataSanitizer';
import {
  getClosedLoopDotSpec,
  shouldRenderClosedLoopMarker,
  type ClosedLoopChartMarker,
} from './proChartContracts';
import { hitTestNearestMarker, isShortClick, type Point2D } from './chartOverlayHitTest';

interface ClosedLoopMarkerOverlayProps {
  markers: ClosedLoopChartMarker[];
  bars: SanitizedBar[];
  plotW: number;
  plotH: number;
  xForGlobalIdx: (globalIdx: number) => number;
  yForPrice: (price: number) => number;
  selectedMarkerId: string | null;
  onSelectMarker: (markerId: string | null) => void;
  /** Host container for passive click-vs-drag hit-testing while keeping markers 100% pan-through. */
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

interface PositionedMarker {
  marker: ClosedLoopChartMarker;
  x: number;
  y: number;
}

export const ClosedLoopMarkerOverlay: React.FC<ClosedLoopMarkerOverlayProps> = React.memo(({
  markers,
  bars,
  plotW,
  plotH,
  xForGlobalIdx,
  yForPrice,
  selectedMarkerId,
  onSelectMarker,
  containerRef,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [hoveredMarkerId, setHoveredMarkerId] = useState<string | null>(null);
  const hoveredMarkerIdRef = useRef<string | null>(null);
  const pendingClickRef = useRef<{ start: Point2D; markerId: string } | null>(null);
  const positionedRef = useRef<PositionedMarker[]>([]);
  const selectedMarkerIdRef = useRef<string | null>(selectedMarkerId);
  selectedMarkerIdRef.current = selectedMarkerId;
  const onSelectMarkerRef = useRef(onSelectMarker);
  onSelectMarkerRef.current = onSelectMarker;

  // Close popover on Escape or outside click (without blocking chart pan)
  useEffect(() => {
    if (!selectedMarkerId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onSelectMarker(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) return;
      const host = containerRef?.current;
      if (host && e.button === 0) {
        const rect = host.getBoundingClientRect();
        const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        if (hitTestNearestMarker(pt, positionedRef.current, 14)) return;
      }
      onSelectMarker(null);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [selectedMarkerId, onSelectMarker, containerRef]);

  const barIndexBySec = useMemo(() => {
    const map = new Map<number, number>();
    for (let i = 0; i < bars.length; i++) {
      map.set(Number(bars[i].time), i);
    }
    return map;
  }, [bars]);

  const positioned = useMemo<PositionedMarker[]>(() => {
    if (!markers.length || !bars.length) return [];
    const stackCount = new Map<string, number>();
    const out: PositionedMarker[] = [];

    for (const marker of markers) {
      if (!shouldRenderClosedLoopMarker(marker)) continue;

      let idx = barIndexBySec.get(marker.barTimeSec);
      if (idx === undefined) {
        // Fallback nearest bar lookup
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < bars.length; i++) {
          const d = Math.abs(Number(bars[i].time) - marker.barTimeSec);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        if (bestIdx < 0) continue;
        idx = bestIdx;
      }

      const bar = bars[idx];
      if (!bar) continue;
      const x = xForGlobalIdx(idx);
      if (!Number.isFinite(x) || x < 4 || x > plotW - 4) continue;

      const isUp = marker.direction === 'UP';
      const anchorPrice = isUp ? bar.high : bar.low;
      const baseY = yForPrice(anchorPrice);
      if (!Number.isFinite(baseY) || baseY < -20 || baseY > plotH + 20) continue;

      const stackKey = `${idx}:${isUp ? 'U' : 'D'}`;
      const stackIdx = stackCount.get(stackKey) ?? 0;
      stackCount.set(stackKey, stackIdx + 1);

      const offsetPx = 12 + stackIdx * 10;
      const rawY = isUp ? baseY - offsetPx : baseY + offsetPx;
      const clampedY = Math.max(8, Math.min(plotH - 8, rawY));

      out.push({ marker, x, y: clampedY });
    }

    return out;
  }, [markers, bars, barIndexBySec, xForGlobalIdx, yForPrice, plotW, plotH]);

  positionedRef.current = positioned;

  // Passive short-click (<5px) selection & hover highlighting: dragging over markers always pans Layer 1
  useEffect(() => {
    const el = containerRef?.current;
    if (!el) return;

    const toLocal = (e: PointerEvent): Point2D => {
      const rect = el.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const setHoverId = (id: string | null) => {
      if (hoveredMarkerIdRef.current !== id) {
        hoveredMarkerIdRef.current = id;
        setHoveredMarkerId(id);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest('[data-chart-floating]')) {
        pendingClickRef.current = null;
        return;
      }
      const pt = toLocal(e);
      const hit = hitTestNearestMarker<PositionedMarker>(pt, positionedRef.current, 14);
      pendingClickRef.current = hit ? { start: pt, markerId: hit.marker.id } : null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const pt = toLocal(e);
      if (pendingClickRef.current && !isShortClick(pendingClickRef.current.start, pt)) {
        pendingClickRef.current = null;
      }
      if (e.buttons !== 0 || (e.target instanceof Element && e.target.closest('[data-chart-floating]'))) {
        setHoverId(null);
        return;
      }
      const hit = hitTestNearestMarker<PositionedMarker>(pt, positionedRef.current, 14);
      setHoverId(hit ? hit.marker.id : null);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const pending = pendingClickRef.current;
      pendingClickRef.current = null;
      if (!pending) return;
      if (isShortClick(pending.start, toLocal(e))) {
        onSelectMarkerRef.current(
          selectedMarkerIdRef.current === pending.markerId ? null : pending.markerId
        );
      }
    };

    const onPointerLeave = () => setHoverId(null);

    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    el.addEventListener('pointermove', onPointerMove, { passive: true });
    el.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [containerRef]);

  const selectedEntry = useMemo(
    () => positioned.find((p) => p.marker.id === selectedMarkerId) || null,
    [positioned, selectedMarkerId]
  );

  if (positioned.length === 0) return null;

  return (
    <div
      className="absolute top-0 left-0 z-20 pointer-events-none"
      style={{ width: plotW, height: plotH }}
    >
      {/* Pan-through Closed-Loop Directional Breakout Arrows (short-click opens details, drag pans chart) */}
      {positioned.map(({ marker, x, y }) => {
        const spec = getClosedLoopDotSpec(marker.outcome);
        const isSelected = marker.id === selectedMarkerId;
        const isHovered = marker.id === hoveredMarkerId;
        const isGreen = marker.outcome === 'passed_green';
        const isStep2 = marker.outcome === 'step2_pending';
        const isUp = marker.direction === 'UP';
        const size = isSelected ? 18 : 15;

        return (
          <div
            key={marker.id}
            data-cl-dot="true"
            className="absolute pointer-events-none flex items-center justify-center w-6 h-6 -ml-3 -mt-3"
            style={{
              transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`,
            }}
          >
            {/* Outer subtle halo for passed glowing green breakout arrows */}
            {isGreen && (
              <span
                className="absolute w-4 h-4 rounded-full animate-pulse opacity-35"
                style={{ backgroundColor: spec.fill }}
              />
            )}
            <svg
              width={size}
              height={size}
              viewBox="0 0 16 16"
              className={`relative transition-transform duration-150 ${
                isSelected ? 'scale-115' : isHovered ? 'scale-120' : ''
              }`}
              style={isStep2 ? { opacity: 0.5 } : { filter: `drop-shadow(0 0 4px ${spec.fill})` }}
              aria-hidden="true"
            >
              {isUp ? (
                <path
                  d="M8 1.5L14 8.5H10.3V14.5H5.7V8.5H2L8 1.5Z"
                  fill={spec.fill}
                  stroke={isSelected ? '#FFFFFF' : spec.ring}
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                />
              ) : (
                <path
                  d="M8 14.5L2 7.5H5.7V1.5H10.3V7.5H14L8 14.5Z"
                  fill={spec.fill}
                  stroke={isSelected ? '#FFFFFF' : spec.ring}
                  strokeWidth="1.25"
                  strokeLinejoin="round"
                />
              )}
            </svg>
            {isStep2 && (
              <span className="absolute left-full -ml-0.5 font-mono text-[9px] font-semibold leading-none text-[#CBD5E1]">
                2/3
              </span>
            )}
          </div>
        );
      })}

      {/* Focused Detail Popover on Click */}
      {selectedEntry && (() => {
        const { marker, x, y } = selectedEntry;
        const spec = getClosedLoopDotSpec(marker.outcome);
        const popW = 286;
        const popH = 224;
        const left = Math.max(8, Math.min(plotW - popW - 8, x > plotW * 0.58 ? x - popW - 14 : x + 14));
        const top = Math.max(8, Math.min(plotH - popH - 8, y - 28));
        const isUp = marker.direction === 'UP';
        const isStep2 = marker.outcome === 'step2_pending';

        return (
          <div
            ref={popoverRef}
            data-chart-floating="true"
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className="absolute z-40 pointer-events-auto bg-[#0C1017]/96 border border-[#263042] shadow-2xl p-2.5 font-mono text-[10px] text-[#E6EDF3]"
            style={{ width: popW, left, top }}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#1B2230]">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: spec.fill, boxShadow: spec.glow }}
                  />
                  <span className={`px-1.5 py-0.5 text-[9px] font-bold border ${spec.badgeClass}`}>
                    {spec.label}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] tabular-nums">
                  {isUp ? (
                    <ArrowUpRight className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                  ) : (
                    <ArrowDownRight className="w-3.5 h-3.5 text-[#F23645] shrink-0" />
                  )}
                  <span className="font-semibold text-[#E6EDF3]">{marker.symbol}</span>
                  <span className="text-[#64748B]">·</span>
                  <span className="text-[#8B95A5]">
                    {new Date(marker.createdAtMs).toLocaleTimeString('de-DE', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectMarker(null)}
                className="p-0.5 text-[#64748B] hover:text-[#E6EDF3] transition-colors shrink-0"
                aria-label="Details schließen"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 3-Bar Verification Steps */}
            <div className="grid grid-cols-3 gap-1.5 py-2 border-b border-[#1B2230]">
              {marker.barChecks.map((step) => {
                const isPass = step.status === 'PASS';
                const isBlock = step.status === 'BLOCKED_XGB';
                const isPending = step.status === 'PENDING';
                return (
                  <div
                    key={step.barIndex}
                    className={`px-1.5 py-1 border tabular-nums ${
                      isPass
                        ? 'border-[#22C55E]/40 bg-[#22C55E]/10'
                        : isBlock
                          ? 'border-[#38BDF8]/45 bg-[#38BDF8]/10'
                          : isPending
                            ? 'border-[#1B2230] bg-[#07090E]'
                            : 'border-[#F59E0B]/45 bg-[#F59E0B]/10'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[9px]">
                      <span className="text-[#94A3B8]">Bar {step.barIndex}</span>
                      {isPass ? (
                        <CheckCircle2 className="w-2.5 h-2.5 text-[#22C55E]" />
                      ) : isBlock ? (
                        <ShieldAlert className="w-2.5 h-2.5 text-[#38BDF8]" />
                      ) : isPending ? (
                        <Clock className="w-2.5 h-2.5 text-[#64748B]" />
                      ) : (
                        <XCircle className="w-2.5 h-2.5 text-[#F59E0B]" />
                      )}
                    </div>
                    <div className="mt-0.5 text-[9px] font-semibold">
                      {step.movePct !== null
                        ? `${step.movePct >= 0 ? '+' : ''}${step.movePct.toFixed(2)}%`
                        : '—'}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 1D Tensor & Price Metrics */}
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 py-2 text-[9px] tabular-nums border-b border-[#1B2230]">
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">Tensor p(Valid)</span>
                <span
                  className={
                    isStep2
                      ? 'text-[#64748B]'
                      : marker.probability >= marker.threshold
                      ? 'text-[#4ADE80] font-semibold'
                      : 'text-[#38BDF8] font-semibold'
                  }
                >
                  {isStep2 ? '—' : `${(marker.probability * 100).toFixed(1)}%`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">XGB Schwelle</span>
                <span className="text-[#CBD5E1]">{isStep2 ? '—' : `${(marker.threshold * 100).toFixed(0)}%`}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">{isStep2 ? 'Anker → Jetzt' : 'Anker → Bar 3'}</span>
                <span className="text-[#CBD5E1]">
                  {formatLwcPrice(marker.anchorPrice)} → {formatLwcPrice(marker.bar3Price)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#64748B]">15m Verlauf</span>
                <span
                  className={
                    marker.outcome15mPct === null
                      ? 'text-[#64748B]'
                      : marker.outcome15mPct >= 0
                        ? 'text-[#4ADE80]'
                        : 'text-[#F23645]'
                  }
                >
                  {marker.outcome15mPct === null
                    ? 'Ausstehend'
                    : `${marker.outcome15mPct >= 0 ? '+' : ''}${marker.outcome15mPct.toFixed(2)}%`}
                </span>
              </div>
            </div>

            {/* Reason */}
            <div className="pt-1.5 text-[9px] text-[#94A3B8] leading-snug">
              <div className="text-[#CBD5E1] font-medium truncate">{marker.headline}</div>
              <div className="mt-0.5 text-[#8B95A5]">{marker.reason}</div>
            </div>
          </div>
        );
      })()}
    </div>
  );
});
