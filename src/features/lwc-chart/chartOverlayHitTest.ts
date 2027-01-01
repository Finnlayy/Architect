import {
  formatCompactPrice,
  type InducementAnalysisResult,
  type InducementHoverInfo,
  type InducementLayersState,
} from '../../engine/inducementAnalysis';

export const SHORT_CLICK_MAX_PX = 5;

export interface Point2D {
  x: number;
  y: number;
}

export interface HitBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function isShortClick(start: Point2D, end: Point2D, maxPx = SHORT_CLICK_MAX_PX): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) < maxPx;
}

export function pointInBox(pt: Point2D, box: HitBox, pad = 0): boolean {
  return (
    pt.x >= box.left - pad &&
    pt.x <= box.right + pad &&
    pt.y >= box.top - pad &&
    pt.y <= box.bottom + pad
  );
}

export function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestNearestMarker<T extends { x: number; y: number }>(
  pt: Point2D,
  markers: readonly T[],
  radiusPx = 14
): T | null {
  let best: T | null = null;
  let bestDist = radiusPx;
  for (const m of markers) {
    const d = Math.hypot(pt.x - m.x, pt.y - m.y);
    if (d <= bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export interface PatternHitTarget<T> {
  item: T;
  anchorX: number;
  anchorY: number;
  badgeBox: HitBox;
  candleBox: HitBox;
}

export function hitTestPatternTargets<T>(
  pt: Point2D,
  targets: readonly PatternHitTarget<T>[]
): PatternHitTarget<T> | null {
  // Badges take priority over candle outlines so overlapping badges stay crisp
  for (let i = targets.length - 1; i >= 0; i--) {
    if (pointInBox(pt, targets[i].badgeBox, 2)) return targets[i];
  }
  for (let i = targets.length - 1; i >= 0; i--) {
    if (pointInBox(pt, targets[i].candleBox, 3)) return targets[i];
  }
  return null;
}

export type DrawingPointerDownAction =
  | 'DRAW'
  | 'DRAG_SELECTED'
  | 'PASS_THROUGH_SELECT_ON_CLICK'
  | 'PASS_THROUGH_DESELECT'
  | 'PASS_THROUGH_KEEP';

/**
 * Decides whether a left-mouse pointerdown on Pane 1 should be captured by the drawing layer
 * or allowed to pass directly through to Layer 1 (Lightweight Charts) for uninterrupted panning.
 */
export function resolveDrawingPointerDown(params: {
  armed: boolean;
  hit: { id: string; locked: boolean; handle: number | null } | null;
  selectedId: string | null;
  drawingsLocked: boolean;
}): DrawingPointerDownAction {
  if (params.armed) return 'DRAW';
  if (!params.hit) return 'PASS_THROUGH_DESELECT';

  const isAlreadySelected = params.hit.handle !== null || params.hit.id === params.selectedId;
  if (isAlreadySelected) {
    if (params.drawingsLocked || params.hit.locked) return 'PASS_THROUGH_KEEP';
    return 'DRAG_SELECTED';
  }
  return 'PASS_THROUGH_SELECT_ON_CLICK';
}

export interface InducementHitTestParams {
  analysis: InducementAnalysisResult;
  layers: InducementLayersState;
  visibleCount: number;
  xForIdx: (idx: number, total: number) => number;
  yForPrice: (price: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotBottomY: number;
}

function isYVisible(y: number, top: number, bottom: number, pad = 14): boolean {
  return Number.isFinite(y) && y >= top - pad && y <= bottom + pad;
}

/**
 * Passive coordinate hit-tester for all Inducement / Fibonacci / SMC / Pattern / Wick overlays.
 * Enables rich hover tooltips while keeping 100% of indicator SVGs `pointer-events: none`
 * so left-mouse drags always pass directly through to Layer 1 (the chart).
 */
export function hitTestInducementOverlay(
  pt: Point2D,
  params: InducementHitTestParams
): InducementHoverInfo | null {
  const { analysis, layers, visibleCount, xForIdx, yForPrice, plotLeftX, plotRightX, plotTopY, plotBottomY } =
    params;
  if (!analysis.hasEnoughData || visibleCount <= 0) return null;

  // 1. Wick Setups (topmost foreground)
  if (layers.wicks) {
    for (const wick of analysis.wickSetups) {
      const x = xForIdx(wick.candleIndex, visibleCount);
      const yStart = yForPrice(wick.wickStart);
      const yEnd = yForPrice(wick.wickEnd);
      if (!isYVisible(yEnd, plotTopY, plotBottomY)) continue;
      const isBelow = yEnd >= yStart;
      const labelX = Math.min(plotRightX - 28, Math.max(plotLeftX + 2, x - 9));
      const labelY = isBelow ? Math.min(plotBottomY - 3, yEnd + 10) : Math.max(plotTopY + 9, yEnd - 4);
      const labelBox: HitBox = {
        left: labelX - 2,
        right: labelX + Math.max(20, wick.label.length * 5) + 2,
        top: labelY - 9,
        bottom: labelY + 3,
      };
      if (distanceToSegment(pt.x, pt.y, x, yStart, x, yEnd) <= 7 || pointInBox(pt, labelBox)) {
        return {
          id: wick.id,
          category: 'WICK',
          title: wick.label,
          price: wick.wickEnd,
          status: wick.kind === 'RETRACING' ? 'RETRACING' : 'ADVANCING',
          direction: wick.direction,
          detail: wick.detail,
        };
      }
    }
  }

  // 2. EMA Bounces
  if (layers.rsiEma) {
    for (const bounce of analysis.emaBounces) {
      const x = xForIdx(bounce.candleIndex, visibleCount);
      const y = yForPrice(bounce.bouncePrice);
      if (!isYVisible(y, plotTopY, plotBottomY)) continue;
      const isBull = bounce.direction === 'BULLISH';
      const cy = isBull ? Math.min(plotBottomY - 8, y + 6) : Math.max(plotTopY + 8, y - 6);
      const labelX = Math.min(plotRightX - 42, Math.max(plotLeftX + 4, x - 14));
      const labelY = isBull ? Math.min(plotBottomY - 2, cy + 10) : Math.max(plotTopY + 9, cy - 6);
      const labelBox: HitBox = {
        left: labelX - 2,
        right: labelX + Math.max(28, bounce.label.length * 4.8) + 2,
        top: labelY - 8,
        bottom: labelY + 3,
      };
      if (Math.hypot(pt.x - x, pt.y - cy) <= 9 || pointInBox(pt, labelBox)) {
        return {
          id: bounce.id,
          category: 'EMA',
          title: bounce.label,
          price: bounce.bouncePrice,
          status: 'BOUNCE',
          direction: bounce.direction,
          detail: bounce.detail,
        };
      }
    }

    // 3. RSI Divergences
    for (const div of analysis.rsiDivergences) {
      const x1 = xForIdx(div.pivotAIndex, visibleCount);
      const y1 = yForPrice(div.pivotAPrice);
      const x2 = xForIdx(div.pivotBIndex, visibleCount);
      const y2 = yForPrice(div.pivotBPrice);
      const isBull = div.direction === 'BULLISH';
      const midX = Math.min(plotRightX - 52, Math.max(plotLeftX + 6, (x1 + x2) / 2 - 18));
      const labelY = Math.max(
        plotTopY + 11,
        Math.min(plotBottomY - 5, isBull ? Math.max(y1, y2) + 12 : Math.min(y1, y2) - 6)
      );
      const labelBox: HitBox = {
        left: midX - 2,
        right: midX + Math.max(36, div.label.length * 5) + 2,
        top: labelY - 9,
        bottom: labelY + 3,
      };
      if (distanceToSegment(pt.x, pt.y, x1, y1, x2, y2) <= 7 || pointInBox(pt, labelBox)) {
        return {
          id: div.id,
          category: 'RSI',
          title: div.label,
          price: div.pivotBPrice,
          status: div.divergenceType === 'REGULAR' ? 'REGULÄR' : 'VERSTECKT',
          direction: div.direction,
          detail: div.detail,
        };
      }
    }
  }

  // 4. SMC Events (IDM, SWEEP, BOS, CHoCH)
  if (layers.smc) {
    for (let idx = 0; idx < analysis.smcEvents.length; idx++) {
      const ev = analysis.smcEvents[idx];
      const x1 = xForIdx(ev.startIndex, visibleCount);
      const x2 =
        ev.status === 'OPEN' || ev.status === 'EARLY'
          ? plotRightX
          : xForIdx(ev.eventIndex, visibleCount);
      const y = yForPrice(ev.price);
      if (!isYVisible(y, plotTopY, plotBottomY)) continue;

      const isIdm = ev.kind === 'IDM';
      const textW = ev.label.length * 5.2 + 8;
      const rawLabelX = isIdm
        ? Math.min(plotRightX - textW - 2, x1 + 6)
        : Math.min(plotRightX - textW - 2, Math.max(plotLeftX + 4, (x1 + x2) / 2 - textW / 2));
      const yOffset = ev.direction === 'BULLISH' ? (isIdm ? 10 : -4) : isIdm ? -4 : 10;
      const stagger = (idx % 2) * (yOffset > 0 ? 1 : -1) * 0.5;
      const labelY = Math.max(plotTopY + 10, Math.min(plotBottomY - 4, y + yOffset + stagger));
      const labelBox: HitBox = {
        left: rawLabelX - 2,
        right: rawLabelX + textW,
        top: labelY - 10,
        bottom: labelY + 3,
      };
      if (distanceToSegment(pt.x, pt.y, x1, y, Math.max(x1 + 10, x2), y) <= 6 || pointInBox(pt, labelBox)) {
        return {
          id: ev.id,
          category: 'SMC',
          title: ev.label,
          price: ev.price,
          status: ev.status,
          direction: ev.direction,
          detail: ev.detail,
        };
      }
    }
  }

  // 5. Chart Patterns (Neckline, Vertices & Label)
  if (layers.patterns) {
    for (const pat of analysis.patterns) {
      const isBull = pat.direction === 'BULLISH';
      const xNeckStart = xForIdx(pat.necklineStartIndex, visibleCount);
      const xNeckEnd = Math.min(plotRightX, xForIdx(pat.necklineEndIndex, visibleCount));
      const yNeck = yForPrice(pat.necklinePrice);
      const anchorPt = pat.points[pat.points.length - 1];
      const xLabel = Math.min(
        plotRightX - 58,
        Math.max(plotLeftX + 6, xForIdx(anchorPt.index, visibleCount) - 10)
      );
      const yLabel = isBull
        ? Math.min(plotBottomY - 8, yForPrice(anchorPt.price) + 13)
        : Math.max(plotTopY + 11, yForPrice(anchorPt.price) - 8);
      const labelBox: HitBox = {
        left: xLabel - 2,
        right: xLabel + Math.max(44, pat.label.length * 5.2) + 4,
        top: yLabel - 10,
        bottom: yLabel + 3,
      };
      const hitNeck =
        isYVisible(yNeck, plotTopY, plotBottomY, 2) &&
        distanceToSegment(pt.x, pt.y, xNeckStart, yNeck, xNeckEnd, yNeck) <= 6;
      const hitVertex = pat.points.some((v) => {
        const vx = xForIdx(v.index, visibleCount);
        const vy = yForPrice(v.price);
        return isYVisible(vy, plotTopY, plotBottomY, 6) && Math.hypot(pt.x - vx, pt.y - vy) <= 8;
      });
      if (hitNeck || hitVertex || pointInBox(pt, labelBox)) {
        return {
          id: pat.id,
          category: 'MUSTER',
          title: pat.label,
          price: pat.necklinePrice,
          status: pat.confirmed ? 'BESTÄTIGT' : 'IN BILDUNG',
          direction: pat.direction,
          detail: pat.detail,
        };
      }
    }
  }

  // 6. Fibonacci Retracement / Extension Levels & OTE Band (lowest priority)
  if (layers.fib && analysis.fibonacci) {
    const fib = analysis.fibonacci;
    const xAnchor = xForIdx(fib.anchorStartIndex, visibleCount);
    const xEndAnchor = xForIdx(fib.anchorEndIndex, visibleCount);
    const xLineStart = Math.max(xAnchor, xEndAnchor) - Math.min(24, Math.abs(xEndAnchor - xAnchor));

    for (const lvl of fib.levels) {
      const y = yForPrice(lvl.price);
      if (!isYVisible(y, plotTopY, plotBottomY, 2)) continue;
      if (distanceToSegment(pt.x, pt.y, xLineStart, y, plotRightX, y) <= 5) {
        const isExt = lvl.kind === 'EXTENSION';
        return {
          id: `${fib.id}-${lvl.ratio}`,
          category: 'FIB',
          title: `Fib ${lvl.label}`,
          price: lvl.price,
          status: isExt ? 'ZIEL' : 'RETRACE',
          direction: fib.direction,
          detail: `Fibonacci ${lvl.label} bei ${formatCompactPrice(lvl.price)} (${fib.direction === 'BULLISH' ? 'Aufwärtsimpuls' : 'Abwärtsimpuls'}).`,
        };
      }
    }

    const yOteTop = yForPrice(fib.oteHigh);
    const yOteBottom = yForPrice(fib.oteLow);
    const clampedOteTop = Math.max(plotTopY, Math.min(plotBottomY, yOteTop));
    const clampedOteBottom = Math.max(plotTopY, Math.min(plotBottomY, yOteBottom));
    if (
      clampedOteBottom - clampedOteTop > 1 &&
      pointInBox(pt, {
        left: xLineStart,
        right: Math.max(xLineStart + 24, plotRightX),
        top: clampedOteTop,
        bottom: clampedOteBottom,
      })
    ) {
      return {
        id: `${fib.id}-ote`,
        category: 'FIB',
        title: 'Fib OTE (0.618–0.786)',
        price: (fib.oteLow + fib.oteHigh) / 2,
        status: fib.direction === 'BULLISH' ? 'DISCOUNT' : 'PREMIUM',
        direction: fib.direction,
        detail: fib.detail,
      };
    }
  }

  return null;
}
