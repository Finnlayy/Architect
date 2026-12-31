import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildBuiltinCandlePatterns,
  buildCandleTensor21At,
  computeCandleTensorSimilarity,
  computeSimpleAtrSeries,
  type CandlePatternDirection,
  type CandlePatternOhlcInput,
} from '../../shared/candlePatternTensorContracts';
import type { InducementAnalysisResult } from '../../engine/inducementAnalysis';
import type { SanitizedBar } from './lwcDataSanitizer';
import { hitTestPatternTargets, type PatternHitTarget } from './chartOverlayHitTest';

export interface PatternGlowHit {
  id: string;
  name: string;
  description: string;
  direction: CandlePatternDirection;
  source: 'TENSOR_21D' | 'STRUCTURE';
  endGlobalIdx: number;
  startGlobalIdx: number;
  barsSpan: number;
  similarityPct: number | null;
  /** Latest accepted candle-net p(Up) in percent, TENSOR_21D hits only. */
  modelScorePct?: number | null;
}

interface PatternGlowOverlaySvgProps {
  /** Real OHLCV bars used for deterministic pattern detection (zero HA repainting). */
  sourceBars: SanitizedBar[];
  /** Displayed bars used for pixel coordinates (e.g. Heikin Ashi or Standard). */
  displayBars: SanitizedBar[];
  inducementAnalysis: InducementAnalysisResult | null;
  inducementStartIndex: number;
  plotW: number;
  plotH: number;
  barSpacing: number;
  xForGlobalIdx: (globalIdx: number) => number;
  yForPrice: (price: number) => number;
  showHoverCard?: boolean;
  /** Accepted candle-net score (p(Up) in percent) or null when unavailable. */
  netScorePct?: number | null;
  /** Reason shown in the hover card when the net cannot score this timeframe. */
  netScoreNote?: string | null;
  /** Host container for passive hover hit-testing while keeping SVG 100% pointer-events-none. */
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

function formatCompactPatternLabel(hit: PatternGlowHit): string {
  const raw = typeof hit.name === 'string' && hit.name.trim() ? hit.name.trim() : 'Pattern';
  let shortName = raw
    .replace(/^Bullish\s+/i, (m) => (/engulf/i.test(raw) ? 'Bull ' : /hammer/i.test(raw) ? '' : m))
    .replace(/^Bearish\s+/i, (m) => (/engulf/i.test(raw) ? 'Bear ' : /shooting/i.test(raw) ? '' : m))
    .replace(/Engulfing/i, 'Engulf')
    .replace(/Three White Soldiers/i, '3 Soldiers')
    .replace(/Three Black Crows/i, '3 Crows')
    .trim();
  if (!shortName) shortName = raw.slice(0, 15);
  if (shortName.length > 16) {
    shortName = `${shortName.slice(0, 15).trim()}…`;
  }
  if (typeof hit.similarityPct === 'number' && Number.isFinite(hit.similarityPct)) {
    return `${shortName} ${Math.round(hit.similarityPct)}%`;
  }
  const tag =
    hit.direction === 'BULLISH' ? 'BULL' : hit.direction === 'BEARISH' ? 'BEAR' : 'NEUT';
  return `${shortName} ${tag}`;
}

const BUILTIN_PATTERNS = buildBuiltinCandlePatterns(0);

/**
 * Estimates the smallest non-zero discrete tick increment and median relative bar range
 * so quantized stablecoin bid/ask bounce bars (e.g. USDC/USDT 1.0007 <-> 1.0008)
 * are never misread as Hammer, Shooting Star, Doji, or Engulfing patterns.
 */
function measureSeriesNoiseProfile(ohlc: CandlePatternOhlcInput[]): {
  minTick: number;
  medianRangePct: number;
  medianTicks: number;
} {
  let minTick = Infinity;
  const rangePcts: number[] = [];
  const ranges: number[] = [];
  const start = Math.max(0, ohlc.length - 160);
  for (let i = start; i < ohlc.length; i++) {
    const c = ohlc[i];
    const rng = c.high - c.low;
    ranges.push(rng);
    if (rng > 1e-12) {
      minTick = Math.min(minTick, rng);
      if (c.close > 0) rangePcts.push(rng / c.close);
    } else if (c.close > 0) {
      rangePcts.push(0);
    }
    if (i > start) {
      const diff = Math.abs(c.close - ohlc[i - 1].close);
      if (diff > 1e-12) minTick = Math.min(minTick, diff);
    }
  }
  rangePcts.sort((a, b) => a - b);
  ranges.sort((a, b) => a - b);
  const safeMinTick = Number.isFinite(minTick) ? minTick : 0;
  const medianRangePct = rangePcts.length
    ? rangePcts[Math.floor(rangePcts.length / 2)]
    : 0;
  const medianRange = ranges.length
    ? ranges[Math.floor(ranges.length / 2)]
    : 0;
  const medianTicks = safeMinTick > 0 ? medianRange / safeMinTick : 0;
  return {
    minTick: safeMinTick,
    medianRangePct,
    medianTicks,
  };
}

/**
 * Strict per-pattern textbook geometric verification so high-base cosine
 * similarity on non-negative tensor features never turns every candle into a match.
 */
function passesStrictCandleGeometry(
  patternId: string,
  ohlc: CandlePatternOhlcInput[],
  endIdx: number,
  minTick: number
): boolean {
  const c0 = ohlc[endIdx];
  const c1 = endIdx >= 1 ? ohlc[endIdx - 1] : null;
  const c2 = endIdx >= 2 ? ohlc[endIdx - 2] : null;
  const metrics = (c: CandlePatternOhlcInput) => {
    const range = Math.max(1e-9, c.high - c.low);
    const body = Math.abs(c.close - c.open);
    const signedBody = c.close - c.open;
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    return {
      range,
      body,
      signedBody,
      bodyRatio: body / range,
      upperRatio: upperWick / range,
      lowerRatio: lowerWick / range,
      upperWick,
      lowerWick,
      bull: c.close > c.open,
      bear: c.close < c.open,
      bodyTop: Math.max(c.open, c.close),
      bodyBot: Math.min(c.open, c.close),
    };
  };

  const m0 = metrics(c0);
  const m1 = c1 ? metrics(c1) : null;
  const m2 = c2 ? metrics(c2) : null;

  // Reject single/double-tick quantized micro-bars and sub-2bps noise
  const relRange = c0.close > 0 ? m0.range / c0.close : 0;
  if (relRange < 0.0002) return false;
  if (minTick > 0 && m0.range <= minTick * 2.05) return false;

  switch (patternId) {
    case 'builtin_hammer':
      return (
        m0.bodyRatio >= 0.08 &&
        m0.bodyRatio <= 0.34 &&
        m0.body > minTick * 0.25 &&
        m0.lowerWick >= m0.body * 2.2 &&
        m0.lowerRatio >= 0.6 &&
        m0.upperRatio <= 0.14
      );
    case 'builtin_shooting_star':
      return (
        m0.bodyRatio >= 0.08 &&
        m0.bodyRatio <= 0.34 &&
        m0.body > minTick * 0.25 &&
        m0.upperWick >= m0.body * 2.2 &&
        m0.upperRatio >= 0.6 &&
        m0.lowerRatio <= 0.14
      );
    case 'builtin_doji':
      return (
        relRange >= 0.0006 &&
        m0.upperWick > 0 &&
        m0.lowerWick > 0 &&
        m0.bodyRatio <= 0.08 &&
        m0.upperRatio >= 0.3 &&
        m0.lowerRatio >= 0.3
      );
    case 'builtin_bull_engulfing':
      return Boolean(
        m1 &&
          m1.bear &&
          m0.bull &&
          m0.bodyRatio >= 0.6 &&
          m1.bodyRatio >= 0.25 &&
          m0.body > m1.body * 1.15 &&
          c0.open <= c1.close * 1.0005 &&
          c0.close >= c1.open
      );
    case 'builtin_bear_engulfing':
      return Boolean(
        m1 &&
          m1.bull &&
          m0.bear &&
          m0.bodyRatio >= 0.6 &&
          m1.bodyRatio >= 0.25 &&
          m0.body > m1.body * 1.15 &&
          c0.open >= c1.close * 0.9995 &&
          c0.close <= c1.open
      );
    case 'builtin_morning_star':
      return Boolean(
        c1 &&
          c2 &&
          m2 &&
          m1 &&
          m2.bear &&
          m2.bodyRatio >= 0.52 &&
          m1.bodyRatio <= 0.32 &&
          m0.bull &&
          m0.bodyRatio >= 0.52 &&
          c0.close >= (c2.open + c2.close) / 2
      );
    case 'builtin_evening_star':
      return Boolean(
        c1 &&
          c2 &&
          m2 &&
          m1 &&
          m2.bull &&
          m2.bodyRatio >= 0.52 &&
          m1.bodyRatio <= 0.32 &&
          m0.bear &&
          m0.bodyRatio >= 0.52 &&
          c0.close <= (c2.open + c2.close) / 2
      );
    case 'builtin_three_white_soldiers':
      return Boolean(
        c1 &&
          c2 &&
          m2 &&
          m1 &&
          m2.bull &&
          m1.bull &&
          m0.bull &&
          m2.bodyRatio >= 0.65 &&
          m1.bodyRatio >= 0.65 &&
          m0.bodyRatio >= 0.65 &&
          c1.close > c2.close &&
          c0.close > c1.close &&
          m0.upperRatio <= 0.16 &&
          m1.upperRatio <= 0.16 &&
          m2.upperRatio <= 0.16
      );
    default:
      return true;
  }
}

function getDirectionPalette(dir: CandlePatternDirection): {
  wick: string;
  outline: string;
  badgeText: string;
  label: string;
} {
  if (dir === 'BULLISH') {
    return {
      wick: '#22C55E',
      outline: 'rgba(34, 197, 94, 0.72)',
      badgeText: 'text-[#22C55E]',
      label: 'BULLISH',
    };
  }
  if (dir === 'BEARISH') {
    return {
      wick: '#EF4444',
      outline: 'rgba(239, 68, 68, 0.72)',
      badgeText: 'text-[#EF4444]',
      label: 'BEARISH',
    };
  }
  return {
    wick: '#F97316',
    outline: 'rgba(249, 115, 22, 0.72)',
    badgeText: 'text-[#F97316]',
    label: 'NEUTRAL',
  };
}

export function detectVisiblePatternGlowHits(
  sourceBars: SanitizedBar[],
  inducementAnalysis: InducementAnalysisResult | null,
  inducementStartIndex: number
): PatternGlowHit[] {
  const hits: PatternGlowHit[] = [];
  const barOwner = new Set<number>();

  if (sourceBars.length < 6) return hits;

  const ohlc: CandlePatternOhlcInput[] = sourceBars.map((b) => ({
    time: Number(b.time) * 1000,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 0,
  }));

  const { minTick, medianRangePct, medianTicks } = measureSeriesNoiseProfile(ohlc);
  // Stablecoin / pegged ultra-low-volatility regime (< 2.5 bps or <= ~2 discrete ticks median):
  // quantized 1-tick bounce candles carry no valid candlestick or pivot signal.
  if (medianRangePct < 0.00025 || (minTick > 0 && medianTicks <= 2.1)) return hits;

  // 1) Strict 21D Candle Pattern Tensor Engine (cosine threshold + textbook geometry)
  const atrSeries = computeSimpleAtrSeries(ohlc, 14);
  const lastFiredByPattern = new Map<string, number>();
  let lastAnyHitIdx = -999;

  for (let i = 2; i < ohlc.length; i++) {
    // Prevent back-to-back clutter across the chart
    if (i - lastAnyHitIdx < 3) continue;

    const vec = buildCandleTensor21At(ohlc, i, atrSeries);
    if (!vec) continue;

    let bestMatch: {
      pattern: (typeof BUILTIN_PATTERNS)[number];
      sim: number;
    } | null = null;

    for (const pat of BUILTIN_PATTERNS) {
      const strictMinSim = Math.max(0.9, pat.similarityThreshold + 0.05);
      const sim = computeCandleTensorSimilarity(vec, pat.prototypeVector, pat.barsSpan);
      if (sim < strictMinSim) continue;
      if (!passesStrictCandleGeometry(pat.id, ohlc, i, minTick)) continue;
      if (!bestMatch || sim > bestMatch.sim) {
        bestMatch = { pattern: pat, sim };
      }
    }

    if (!bestMatch) continue;
    const { pattern, sim } = bestMatch;

    const prevIdx = lastFiredByPattern.get(pattern.id) ?? -999;
    if (i - prevIdx < Math.max(8, pattern.barsSpan + 4)) continue;

    lastFiredByPattern.set(pattern.id, i);
    lastAnyHitIdx = i;
    const startGlobalIdx = Math.max(0, i - pattern.barsSpan + 1);
    for (let g = startGlobalIdx; g <= i; g++) barOwner.add(g);

    hits.push({
      id: `tensor-${pattern.id}-${i}`,
      name: pattern.name,
      description: pattern.description,
      direction: pattern.direction,
      source: 'TENSOR_21D',
      startGlobalIdx,
      endGlobalIdx: i,
      barsSpan: pattern.barsSpan,
      similarityPct: Math.round(sim * 100),
    });
  }

  // 2) Structural Chart Pattern Pivot Candles (only confirmed patterns or latest 2)
  if (inducementAnalysis?.patterns?.length) {
    const activePatterns = inducementAnalysis.patterns.slice(-2);
    for (const pat of activePatterns) {
      const direction: CandlePatternDirection =
        pat.direction === 'BULLISH' ? 'BULLISH' : pat.direction === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
      for (const pt of pat.points) {
        const globalIdx = inducementStartIndex + pt.index;
        if (globalIdx < 0 || globalIdx >= sourceBars.length) continue;
        if (barOwner.has(globalIdx)) continue;
        barOwner.add(globalIdx);
        hits.push({
          id: `struct-${pat.id}-${pt.role}-${globalIdx}`,
          name: `${pat.label} (${pt.role})`,
          description: pat.detail,
          direction,
          source: 'STRUCTURE',
          startGlobalIdx: globalIdx,
          endGlobalIdx: globalIdx,
          barsSpan: 1,
          similarityPct: null,
        });
      }
    }
  }

  return hits;
}

export const PatternGlowOverlaySvg: React.FC<PatternGlowOverlaySvgProps> = React.memo(({
  sourceBars,
  displayBars,
  inducementAnalysis,
  inducementStartIndex,
  plotW,
  plotH,
  barSpacing,
  xForGlobalIdx,
  yForPrice,
  showHoverCard = true,
  netScorePct = null,
  netScoreNote = null,
  containerRef,
}) => {
  const [hoveredHit, setHoveredHit] = useState<{ hit: PatternGlowHit; x: number; y: number } | null>(null);
  const hoveredIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!showHoverCard && hoveredIdRef.current !== null) {
      hoveredIdRef.current = null;
      setHoveredHit(null);
    }
  }, [showHoverCard]);

  const hits = useMemo(() => {
    const detected = detectVisiblePatternGlowHits(sourceBars, inducementAnalysis, inducementStartIndex);
    if (typeof netScorePct !== 'number' || !Number.isFinite(netScorePct)) return detected;
    return detected.map((hit) =>
      hit.source === 'TENSOR_21D' ? { ...hit, modelScorePct: netScorePct } : hit
    );
  }, [sourceBars, inducementAnalysis, inducementStartIndex, netScorePct]);

  const bodyW = Math.max(3, Math.min(24, barSpacing * 0.68));
  const halfBody = bodyW / 2;

  const placedPatterns = useMemo(() => {
    if (!hits.length || !displayBars.length || plotW <= 0 || plotH <= 0) {
      return [];
    }

    const placedBoxes: Array<{ left: number; right: number; top: number; bottom: number }> = [];
    const badgeH = 12;
    const entries: Array<{
      hit: PatternGlowHit;
      pal: ReturnType<typeof getDirectionPalette>;
      candles: Array<{
        g: number;
        cx: number;
        topWick: number;
        botWick: number;
        topBody: number;
        botBody: number;
        bHeight: number;
      }>;
      midX: number;
      dotY: number;
      labelText: string;
      badgeLeft: number;
      badgeTop: number;
      badgeW: number;
      badgeH: number;
      target: PatternHitTarget<PatternGlowHit>;
    }> = [];

    for (const hit of hits) {
      const xFirst = xForGlobalIdx(hit.startGlobalIdx);
      const xLast = xForGlobalIdx(hit.endGlobalIdx);
      if (xLast < -30 || xFirst > plotW + 30) continue;

      const pal = getDirectionPalette(hit.direction);
      let groupTop = Infinity;
      let groupBot = -Infinity;
      let minCx = Infinity;
      let maxCx = -Infinity;

      const candles: Array<{
        g: number;
        cx: number;
        topWick: number;
        botWick: number;
        topBody: number;
        botBody: number;
        bHeight: number;
      }> = [];

      for (let g = hit.startGlobalIdx; g <= hit.endGlobalIdx; g++) {
        const bar = displayBars[g];
        if (!bar) continue;
        const cx = xForGlobalIdx(g);
        if (cx < -20 || cx > plotW + 20) continue;

        const yHigh = yForPrice(bar.high);
        const yLow = yForPrice(bar.low);
        const yOpen = yForPrice(bar.open);
        const yClose = yForPrice(bar.close);
        if (yHigh < -500 || yLow < -500) continue;

        const topWick = Math.min(yHigh, yLow);
        const botWick = Math.max(yHigh, yLow);
        const topBody = Math.min(yOpen, yClose);
        const botBody = Math.max(yOpen, yClose);
        const bHeight = Math.max(1.5, botBody - topBody);

        if (topWick < groupTop) groupTop = topWick;
        if (botWick > groupBot) groupBot = botWick;
        if (cx < minCx) minCx = cx;
        if (cx > maxCx) maxCx = cx;

        candles.push({ g, cx, topWick, botWick, topBody, botBody, bHeight });
      }

      if (
        !candles.length ||
        !Number.isFinite(groupTop) ||
        !Number.isFinite(groupBot) ||
        !Number.isFinite(xFirst) ||
        !Number.isFinite(xLast)
      ) {
        continue;
      }

      const midX = (xFirst + xLast) / 2;
      const dotY =
        hit.direction === 'BEARISH'
          ? Math.max(8, groupTop - 6)
          : Math.min(plotH - 8, groupBot + 6);
      if (!Number.isFinite(midX) || !Number.isFinite(dotY)) continue;

      const labelText = formatCompactPatternLabel(hit);
      const badgeW = Math.max(36, Math.round(labelText.length * 4.5 + 10));
      const badgeLeft = Math.max(4, Math.min(plotW - badgeW - 4, Math.round(midX - badgeW / 2)));
      const prefersAbove = hit.direction === 'BEARISH';
      let badgeTop = prefersAbove
        ? Math.max(4, Math.round(dotY - badgeH - 5))
        : Math.min(plotH - badgeH - 4, Math.round(dotY + 5));

      for (let attempt = 0; attempt < 3; attempt++) {
        const overlaps = placedBoxes.some(
          (b) =>
            badgeLeft < b.right + 2 &&
            badgeLeft + badgeW > b.left - 2 &&
            badgeTop < b.bottom + 2 &&
            badgeTop + badgeH > b.top - 2
        );
        if (!overlaps) break;
        badgeTop = prefersAbove
          ? Math.max(4, badgeTop - (badgeH + 2))
          : Math.min(plotH - badgeH - 4, badgeTop + (badgeH + 2));
      }
      const badgeBox = {
        left: badgeLeft,
        right: badgeLeft + badgeW,
        top: badgeTop,
        bottom: badgeTop + badgeH,
      };
      placedBoxes.push(badgeBox);

      const target: PatternHitTarget<PatternGlowHit> = {
        item: hit,
        anchorX: midX,
        anchorY: Math.max(24, groupTop),
        badgeBox,
        candleBox: {
          left: minCx - halfBody,
          right: maxCx + halfBody,
          top: groupTop,
          bottom: groupBot,
        },
      };

      entries.push({
        hit,
        pal,
        candles,
        midX,
        dotY,
        labelText,
        badgeLeft,
        badgeTop,
        badgeW,
        badgeH,
        target,
      });
    }

    return entries;
  }, [hits, displayBars, plotW, plotH, xForGlobalIdx, yForPrice, halfBody]);

  const targetsRef = useRef<PatternHitTarget<PatternGlowHit>[]>([]);
  targetsRef.current = placedPatterns.map((p) => p.target);
  const showHoverCardRef = useRef(showHoverCard);
  showHoverCardRef.current = showHoverCard;
  const plotBoundsRef = useRef({ plotW, plotH });
  plotBoundsRef.current = { plotW, plotH };

  useEffect(() => {
    const el = containerRef?.current;
    if (!el) return;

    const clearHover = () => {
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        setHoveredHit(null);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!showHoverCardRef.current || targetsRef.current.length === 0) {
        clearHover();
        return;
      }
      if (e.buttons !== 0) {
        clearHover();
        return;
      }
      if (e.target instanceof Element && e.target.closest('[data-chart-floating]')) {
        clearHover();
        return;
      }
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const { plotW: w, plotH: h } = plotBoundsRef.current;
      if (x < 0 || y < 0 || x > w || y > h) {
        clearHover();
        return;
      }
      const matched = hitTestPatternTargets<PatternGlowHit>({ x, y }, targetsRef.current);
      const nextId = matched?.item.id ?? null;
      if (nextId !== hoveredIdRef.current) {
        hoveredIdRef.current = nextId;
        setHoveredHit(
          matched ? { hit: matched.item, x: matched.anchorX, y: matched.anchorY } : null
        );
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 0) clearHover();
    };

    el.addEventListener('pointermove', onPointerMove, { passive: true });
    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    el.addEventListener('pointerleave', clearHover, { passive: true });
    return () => {
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerleave', clearHover);
    };
  }, [containerRef]);

  if (!placedPatterns.length || plotW <= 0 || plotH <= 0) {
    return null;
  }

  return (
    <>
      <svg
        width={plotW}
        height={plotH}
        viewBox={`0 0 ${plotW} ${plotH}`}
        className="absolute top-0 left-0 z-[12] pointer-events-none"
        style={{ overflow: 'hidden' }}
        aria-label="Dezente Kerzenmuster-Markierungen"
      >
        <defs>
          {/* Very subtle soft wick shimmer — no harsh neon wash */}
          <filter id="omega-wick-glow" x="-120%" y="-25%" width="340%" height="150%">
            <feGaussianBlur stdDeviation="1.35" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {placedPatterns.map((entry) => {
          const { hit, pal, candles, midX, dotY, labelText, badgeLeft, badgeTop, badgeW, badgeH } = entry;
          const isHovered = hoveredHit?.hit.id === hit.id;

          return (
            <g key={hit.id} className="pointer-events-none">
              {candles.map((c) => (
                <g key={`${hit.id}-${c.g}`}>
                  {/* Upper & lower glowing wicks ONLY (skips candle body fill) */}
                  {c.topBody - c.topWick > 0.5 && (
                    <line
                      x1={c.cx}
                      y1={c.topWick}
                      x2={c.cx}
                      y2={c.topBody}
                      stroke={pal.wick}
                      strokeWidth={isHovered ? 2.1 : 1.5}
                      strokeLinecap="round"
                      filter="url(#omega-wick-glow)"
                    />
                  )}
                  {c.botWick - c.botBody > 0.5 && (
                    <line
                      x1={c.cx}
                      y1={c.botBody}
                      x2={c.cx}
                      y2={c.botWick}
                      stroke={pal.wick}
                      strokeWidth={isHovered ? 2.1 : 1.5}
                      strokeLinecap="round"
                      filter="url(#omega-wick-glow)"
                    />
                  )}
                  {/* Razor-thin unfilled body outline (no heavy fill or wash) */}
                  <rect
                    x={c.cx - halfBody}
                    y={c.topBody}
                    width={bodyW}
                    height={c.bHeight}
                    fill="transparent"
                    stroke={pal.outline}
                    strokeWidth={isHovered ? 1.35 : 0.9}
                  />
                </g>
              ))}

              {/* Single tiny anchor dot indicating the pattern */}
              <circle
                cx={midX}
                cy={dotY}
                r={isHovered ? 2.8 : 1.9}
                fill={pal.wick}
                fillOpacity={isHovered ? 1 : 0.85}
              />

              {/* Compact Name + % Pattern Snippet (coupled to Patterns toggle) */}
              <g>
                <rect
                  x={badgeLeft}
                  y={badgeTop}
                  width={badgeW}
                  height={badgeH}
                  rx={1.5}
                  fill="#07090E"
                  fillOpacity={isHovered ? 0.96 : 0.84}
                  stroke={pal.wick}
                  strokeOpacity={isHovered ? 0.95 : 0.5}
                  strokeWidth={isHovered ? 0.95 : 0.65}
                />
                <text
                  x={badgeLeft + badgeW / 2}
                  y={badgeTop + 8.5}
                  textAnchor="middle"
                  fill={pal.wick}
                  fontSize="7.2"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {labelText}
                </text>
              </g>
            </g>
          );
        })}
      </svg>

      {/* Instant hover detail card for glowing pattern candle (independently toggleable) */}
      {showHoverCard && hoveredHit && (() => {
        const { hit, x, y } = hoveredHit;
        const pal = getDirectionPalette(hit.direction);
        const leftClamped = Math.max(10, Math.min(plotW - 230, Math.round(x - 108)));
        const topClamped = Math.max(36, Math.min(plotH - 86, Math.round(y - 72)));
        return (
          <div
            className="pointer-events-none absolute z-30 w-[220px] bg-[#0C1017]/95 backdrop-blur-sm border border-[#2A3548] shadow-xl px-2.5 py-1.5 text-left"
            style={{ left: leftClamped, top: topClamped }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#E6EDF3] truncate">
                {hit.name}
              </span>
              <span className={`text-[9px] font-mono font-bold shrink-0 ${pal.badgeText}`}>
                {hit.similarityPct !== null ? `${hit.similarityPct}%` : pal.label}
              </span>
            </div>
            <div className="mt-0.5 text-[9px] font-mono text-[#64748B]">
              {hit.source === 'TENSOR_21D'
                ? `21D-Tensor · ${hit.barsSpan} Kerze${hit.barsSpan === 1 ? '' : 'n'} · ${pal.label}`
                : `Struktur-Muster · ${pal.label}`}
            </div>
            {hit.source === 'TENSOR_21D' &&
              typeof hit.modelScorePct === 'number' &&
              Number.isFinite(hit.modelScorePct) && (
                <div className="mt-0.5 text-[9px] font-mono text-[#38BDF8]">
                  Netz p(Up) {Math.round(hit.modelScorePct)}%
                </div>
              )}
            {netScoreNote && (
              <div className="mt-0.5 text-[9px] font-mono text-[#64748B]">{netScoreNote}</div>
            )}
            <p className="mt-1 text-[10px] leading-snug text-[#94A3B8]">
              {hit.description}
            </p>
          </div>
        );
      })()}
    </>
  );
});
