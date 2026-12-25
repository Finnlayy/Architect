import React from 'react';
import {
  InducementAnalysisResult,
  InducementHoverInfo,
  InducementLayersState,
  formatCompactPrice,
} from '../../engine/inducementAnalysis';

interface CommonOverlayProps {
  analysis: InducementAnalysisResult;
  layers: InducementLayersState;
  visibleCount: number;
  xForIdx: (idx: number, total: number) => number;
  yForPrice: (price: number) => number;
  plotLeftX: number;
  plotRightX: number;
  plotTopY: number;
  plotBottomY: number;
  compactMode?: boolean;
  onHoverInfo?: (info: InducementHoverInfo | null) => void;
}

function isYVisible(y: number, top: number, bottom: number, pad = 14): boolean {
  return Number.isFinite(y) && y >= top - pad && y <= bottom + pad;
}

/**
 * Background layer rendered BEHIND candlesticks:
 * - Fibonacci Retracement / Extension lines + OTE (0.618–0.786) band
 * - Chart pattern subtle fill polygon
 */
export const InducementBackgroundSvg: React.FC<CommonOverlayProps> = ({
  analysis,
  layers,
  visibleCount,
  xForIdx,
  yForPrice,
  plotRightX,
  plotTopY,
  plotBottomY,
  onHoverInfo,
}) => {
  if (!analysis.hasEnoughData || visibleCount <= 0) return null;

  const fib = layers.fib ? analysis.fibonacci : null;
  const activePattern = layers.patterns ? analysis.patterns[0] ?? null : null;

  return (
    <g>
      {/* Fibonacci Retracement & Extension Levels + OTE Zone */}
      {fib && (() => {
        const xAnchor = xForIdx(fib.anchorStartIndex, visibleCount);
        const xEndAnchor = xForIdx(fib.anchorEndIndex, visibleCount);
        const xLineStart = Math.max(xAnchor, xEndAnchor) - Math.min(24, Math.abs(xEndAnchor - xAnchor));
        const yOteTop = yForPrice(fib.oteHigh);
        const yOteBottom = yForPrice(fib.oteLow);
        const clampedOteTop = Math.max(plotTopY, Math.min(plotBottomY, yOteTop));
        const clampedOteBottom = Math.max(plotTopY, Math.min(plotBottomY, yOteBottom));
        const oteH = clampedOteBottom - clampedOteTop;

        return (
          <g>
            {/* Anchor leg connecting impulse Low <-> High */}
            <line
              x1={xAnchor}
              y1={yForPrice(fib.anchorStartPrice)}
              x2={xEndAnchor}
              y2={yForPrice(fib.anchorEndPrice)}
              stroke="#38BDF8"
              strokeWidth="0.9"
              strokeDasharray="2 4"
              strokeOpacity={0.42}
              className="pointer-events-none"
            />
            {/* OTE Golden Pocket Band (0.618 - 0.786) */}
            {oteH > 1 && (
              <rect
                x={xLineStart}
                y={clampedOteTop}
                width={Math.max(24, plotRightX - xLineStart)}
                height={oteH}
                fill="#38BDF8"
                fillOpacity={0.075}
                className="cursor-pointer"
                onMouseEnter={() =>
                  onHoverInfo?.({
                    id: `${fib.id}-ote`,
                    category: 'FIB',
                    title: 'Fib OTE (0.618–0.786)',
                    price: (fib.oteLow + fib.oteHigh) / 2,
                    status: fib.direction === 'BULLISH' ? 'DISCOUNT' : 'PREMIUM',
                    direction: fib.direction,
                    detail: fib.detail,
                  })
                }
                onMouseLeave={() => onHoverInfo?.(null)}
              />
            )}

            {/* Individual Retracement & Extension Levels (clipped to current price range) */}
            {fib.levels.map((lvl) => {
              const y = yForPrice(lvl.price);
              if (!isYVisible(y, plotTopY, plotBottomY, 2)) return null;
              const isExt = lvl.kind === 'EXTENSION';
              const isGolden = lvl.ratio === 0.618;
              const color = isExt ? '#A855F7' : '#38BDF8';
              const labelX = Math.max(xLineStart + 4, plotRightX - 92);

              return (
                <g
                  key={`${fib.id}-${lvl.ratio}`}
                  onMouseEnter={() =>
                    onHoverInfo?.({
                      id: `${fib.id}-${lvl.ratio}`,
                      category: 'FIB',
                      title: `Fib ${lvl.label}`,
                      price: lvl.price,
                      status: isExt ? 'ZIEL' : 'RETRACE',
                      direction: fib.direction,
                      detail: `Fibonacci ${lvl.label} bei ${formatCompactPrice(lvl.price)} (${fib.direction === 'BULLISH' ? 'Aufwärtsimpuls' : 'Abwärtsimpuls'}).`,
                    })
                  }
                  onMouseLeave={() => onHoverInfo?.(null)}
                  className="cursor-pointer"
                >
                  <line
                    x1={xLineStart}
                    y1={y}
                    x2={plotRightX}
                    y2={y}
                    stroke={color}
                    strokeWidth={isGolden ? 1.05 : 0.75}
                    strokeOpacity={isGolden ? 0.75 : isExt ? 0.58 : 0.45}
                    strokeDasharray={isExt ? '4 3' : isGolden ? '6 2' : '2 3'}
                  />
                  <text
                    x={labelX}
                    y={y - 2.5}
                    fill={color}
                    fillOpacity={isGolden ? 0.95 : 0.78}
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {lvl.label} {formatCompactPrice(lvl.price)}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })()}

      {/* Chart Pattern Subtle Translucent Footprint */}
      {activePattern && (
        <polyline
          fill="none"
          stroke="#00E5FF"
          strokeWidth="1.35"
          strokeOpacity={0.68}
          points={activePattern.points
            .map((p) => `${xForIdx(p.index, visibleCount)},${yForPrice(p.price)}`)
            .join(' ')}
          className="pointer-events-none"
        />
      )}
    </g>
  );
};

/**
 * Foreground layer rendered ABOVE candlesticks:
 * - SMC Inducement (IDM), Sweeps, BOS & CHoCH
 * - Wick Setups (Advancing & Retracing)
 * - RSI Divergences & EMA Bounces
 * - Chart Pattern Necklines & Vertex labels
 */
export const InducementForegroundSvg: React.FC<CommonOverlayProps> = ({
  analysis,
  layers,
  visibleCount,
  xForIdx,
  yForPrice,
  plotLeftX,
  plotRightX,
  plotTopY,
  plotBottomY,
  compactMode = false,
  onHoverInfo,
}) => {
  if (!analysis.hasEnoughData || visibleCount <= 0) return null;

  const fontSize = compactMode ? '7.5' : '8';

  return (
    <g>
      {/* 1. Chart Pattern Neckline, Vertices & Target Marker */}
      {layers.patterns &&
        analysis.patterns.map((pat) => {
          const isBull = pat.direction === 'BULLISH';
          const color = isBull ? '#10B981' : '#FCA5A5';
          const xNeckStart = xForIdx(pat.necklineStartIndex, visibleCount);
          const xNeckEnd = Math.min(plotRightX, xForIdx(pat.necklineEndIndex, visibleCount));
          const yNeck = yForPrice(pat.necklinePrice);
          const anchorPt = pat.points[pat.points.length - 1];
          const xLabel = Math.min(plotRightX - 58, Math.max(plotLeftX + 6, xForIdx(anchorPt.index, visibleCount) - 10));
          const yLabel = isBull
            ? Math.min(plotBottomY - 8, yForPrice(anchorPt.price) + 13)
            : Math.max(plotTopY + 11, yForPrice(anchorPt.price) - 8);

          return (
            <g
              key={pat.id}
              onMouseEnter={() =>
                onHoverInfo?.({
                  id: pat.id,
                  category: 'MUSTER',
                  title: pat.label,
                  price: pat.necklinePrice,
                  status: pat.confirmed ? 'BESTÄTIGT' : 'IN BILDUNG',
                  direction: pat.direction,
                  detail: pat.detail,
                })
              }
              onMouseLeave={() => onHoverInfo?.(null)}
              className="cursor-pointer"
            >
              {isYVisible(yNeck, plotTopY, plotBottomY, 2) && (
                <>
                  <line
                    x1={xNeckStart}
                    y1={yNeck}
                    x2={xNeckEnd}
                    y2={yNeck}
                    stroke="#00E5FF"
                    strokeWidth="1"
                    strokeDasharray="5 3"
                    strokeOpacity={0.75}
                  />
                  <text
                    x={Math.max(xNeckStart + 3, xNeckEnd - 78)}
                    y={yNeck - 3}
                    fill="#00E5FF"
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    NL {formatCompactPrice(pat.necklinePrice)}
                  </text>
                </>
              )}
              {pat.points.map((pt, idx) => {
                const px = xForIdx(pt.index, visibleCount);
                const py = yForPrice(pt.price);
                if (!isYVisible(py, plotTopY, plotBottomY, 6)) return null;
                return (
                  <circle
                    key={`${pat.id}-pt-${idx}`}
                    cx={px}
                    cy={py}
                    r={pt.role === 'KOPF' ? 3.2 : 2.3}
                    fill="#00E5FF"
                    stroke="#090D14"
                    strokeWidth="0.9"
                  />
                );
              })}
              <text
                x={xLabel}
                y={yLabel}
                fill={color}
                fontSize={fontSize}
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {pat.label}
              </text>
            </g>
          );
        })}

      {/* 2. SMC Inducement (IDM), Sweeps, BOS & CHoCH */}
      {layers.smc &&
        analysis.smcEvents.map((ev, idx) => {
          const x1 = xForIdx(ev.startIndex, visibleCount);
          const x2 = ev.status === 'OPEN' || ev.status === 'EARLY'
            ? plotRightX
            : xForIdx(ev.eventIndex, visibleCount);
          const y = yForPrice(ev.price);
          if (!isYVisible(y, plotTopY, plotBottomY)) return null;

          const isIdm = ev.kind === 'IDM';
          const isSweep = ev.kind === 'SWEEP';
          const color = isIdm || isSweep
            ? '#F59E0B'
            : ev.direction === 'BULLISH'
              ? '#10B981'
              : '#F23645';

          const textW = ev.label.length * 5.2 + 8;
          const rawLabelX = isIdm
            ? Math.min(plotRightX - textW - 2, x1 + 6)
            : Math.min(plotRightX - textW - 2, Math.max(plotLeftX + 4, (x1 + x2) / 2 - textW / 2));
          const yOffset = ev.direction === 'BULLISH'
            ? isIdm ? 10 : -4
            : isIdm ? -4 : 10;
          const stagger = (idx % 2) * (yOffset > 0 ? 1 : -1) * 0.5;
          const labelY = Math.max(plotTopY + 10, Math.min(plotBottomY - 4, y + yOffset + stagger));

          return (
            <g
              key={ev.id}
              onMouseEnter={() =>
                onHoverInfo?.({
                  id: ev.id,
                  category: 'SMC',
                  title: ev.label,
                  price: ev.price,
                  status: ev.status,
                  direction: ev.direction,
                  detail: ev.detail,
                })
              }
              onMouseLeave={() => onHoverInfo?.(null)}
              className="cursor-pointer"
            >
              <line
                x1={x1}
                y1={y}
                x2={Math.max(x1 + 10, x2)}
                y2={y}
                stroke={color}
                strokeWidth={isIdm ? 1.15 : 1.0}
                strokeDasharray={isIdm ? '4 2' : isSweep ? '2 2' : 'none'}
                strokeOpacity={ev.status === 'SWEPT' ? 0.6 : 0.88}
              />
              {isSweep && (
                <path
                  d={`M ${x2} ${y - 4} L ${x2 + 4} ${y} L ${x2} ${y + 4} L ${x2 - 4} ${y} Z`}
                  fill="#F59E0B"
                  stroke="#090D14"
                  strokeWidth="0.8"
                />
              )}
              {isIdm && (
                <circle
                  cx={x1}
                  cy={y}
                  r={2.5}
                  fill="#090D14"
                  stroke="#F59E0B"
                  strokeWidth="1.2"
                />
              )}
              <text
                x={rawLabelX}
                y={labelY}
                fill={color}
                fontSize={fontSize}
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {ev.label}
              </text>
            </g>
          );
        })}

      {/* 3. RSI Divergences (connecting Pivot A -> Pivot B) */}
      {layers.rsiEma &&
        analysis.rsiDivergences.map((div) => {
          const x1 = xForIdx(div.pivotAIndex, visibleCount);
          const y1 = yForPrice(div.pivotAPrice);
          const x2 = xForIdx(div.pivotBIndex, visibleCount);
          const y2 = yForPrice(div.pivotBPrice);
          const isBull = div.direction === 'BULLISH';
          const color = '#00E5FF';
          const midX = Math.min(plotRightX - 52, Math.max(plotLeftX + 6, (x1 + x2) / 2 - 18));
          const labelY = Math.max(
            plotTopY + 11,
            Math.min(plotBottomY - 5, isBull ? Math.max(y1, y2) + 12 : Math.min(y1, y2) - 6)
          );

          return (
            <g
              key={div.id}
              onMouseEnter={() =>
                onHoverInfo?.({
                  id: div.id,
                  category: 'RSI',
                  title: div.label,
                  price: div.pivotBPrice,
                  status: div.divergenceType === 'REGULAR' ? 'REGULÄR' : 'VERSTECKT',
                  direction: div.direction,
                  detail: div.detail,
                })
              }
              onMouseLeave={() => onHoverInfo?.(null)}
              className="cursor-pointer"
            >
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={color}
                strokeWidth="1.25"
                strokeDasharray={div.divergenceType === 'HIDDEN' ? '3 2' : 'none'}
                strokeOpacity={0.86}
              />
              <circle cx={x1} cy={y1} r={2.2} fill={color} />
              <circle cx={x2} cy={y2} r={2.6} fill={isBull ? '#10B981' : '#F23645'} stroke={color} strokeWidth="0.9" />
              <text
                x={midX}
                y={labelY}
                fill={color}
                fontSize="7.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {div.label}
              </text>
            </g>
          );
        })}

      {/* 4. EMA Bounce Markers */}
      {layers.rsiEma &&
        analysis.emaBounces.map((bounce) => {
          const x = xForIdx(bounce.candleIndex, visibleCount);
          const y = yForPrice(bounce.bouncePrice);
          if (!isYVisible(y, plotTopY, plotBottomY)) return null;
          const isBull = bounce.direction === 'BULLISH';
          const color = isBull ? '#10B981' : '#FCA5A5';
          const cy = isBull ? Math.min(plotBottomY - 8, y + 6) : Math.max(plotTopY + 8, y - 6);

          return (
            <g
              key={bounce.id}
              onMouseEnter={() =>
                onHoverInfo?.({
                  id: bounce.id,
                  category: 'EMA',
                  title: bounce.label,
                  price: bounce.bouncePrice,
                  status: 'BOUNCE',
                  direction: bounce.direction,
                  detail: bounce.detail,
                })
              }
              onMouseLeave={() => onHoverInfo?.(null)}
              className="cursor-pointer"
            >
              <circle cx={x} cy={cy} r={3.2} fill="#090D14" stroke={color} strokeWidth="1.3" />
              <text
                x={Math.min(plotRightX - 42, Math.max(plotLeftX + 4, x - 14))}
                y={isBull ? Math.min(plotBottomY - 2, cy + 10) : Math.max(plotTopY + 9, cy - 6)}
                fill={color}
                fontSize="7"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                {bounce.label}
              </text>
            </g>
          );
        })}

      {/* 5. Wick Setups (Advancing & Retracing Wicks) */}
      {layers.wicks &&
        analysis.wickSetups.map((wick) => {
          const x = xForIdx(wick.candleIndex, visibleCount);
          const yStart = yForPrice(wick.wickStart);
          const yEnd = yForPrice(wick.wickEnd);
          if (!isYVisible(yEnd, plotTopY, plotBottomY)) return null;
          const isBull = wick.direction === 'BULLISH';
          const isRetrace = wick.kind === 'RETRACING';
          const color = isRetrace ? '#F59E0B' : isBull ? '#089981' : '#F23645';
          const isBelow = yEnd >= yStart;

          return (
            <g
              key={wick.id}
              onMouseEnter={() =>
                onHoverInfo?.({
                  id: wick.id,
                  category: 'WICK',
                  title: wick.label,
                  price: wick.wickEnd,
                  status: isRetrace ? 'RETRACING' : 'ADVANCING',
                  direction: wick.direction,
                  detail: wick.detail,
                })
              }
              onMouseLeave={() => onHoverInfo?.(null)}
              className="cursor-pointer"
            >
              <line
                x1={x}
                y1={yStart}
                x2={x}
                y2={yEnd}
                stroke={color}
                strokeWidth="2.4"
                strokeOpacity={0.78}
              />
              <text
                x={Math.min(plotRightX - 28, Math.max(plotLeftX + 2, x - 9))}
                y={isBelow ? Math.min(plotBottomY - 3, yEnd + 10) : Math.max(plotTopY + 9, yEnd - 4)}
                fill={color}
                fontSize="7"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {wick.label}
              </text>
            </g>
          );
        })}
    </g>
  );
};
