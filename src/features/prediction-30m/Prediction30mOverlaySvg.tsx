import React, { useId } from 'react';
import { Prediction30mSnapshot } from '../../shared/prediction30mContracts';
import { formatCompactPrice } from '../../engine/inducementAnalysis';

interface Prediction30mOverlaySvgProps {
  snapshot: Prediction30mSnapshot;
  showShadow: boolean;
  showQuantumBands: boolean;
  anchorX: number;
  projectionEndX: number;
  yForPrice: (price: number) => number;
  plotLeftX: number;
  plotTopY: number;
  plotBottomY: number;
  compactMode?: boolean;
  liveAnchorPrice?: number | null;
}

/**
 * Renders the 30-minute directional forecast shadow cone (+5m / +15m / +30m)
 * and adaptive Quantum / Ornstein-Uhlenbeck mean-reversion bands (±1σ / ±2σ)
 * directly anchored to the live candle close without mutating candlestick auto-zoom bounds.
 */
export const Prediction30mOverlaySvg: React.FC<Prediction30mOverlaySvgProps> = ({
  snapshot,
  showShadow,
  showQuantumBands,
  anchorX,
  projectionEndX,
  yForPrice,
  plotLeftX,
  plotTopY,
  plotBottomY,
  compactMode = false,
  liveAnchorPrice = null,
}) => {
  const clipId = useId().replace(/:/g, '');
  if (!snapshot || !snapshot.pathPoints?.length || projectionEndX <= anchorX + 18) return null;

  const isBull = snapshot.bias === 'BULLISH';
  const isBear = snapshot.bias === 'BEARISH';
  const baseColor = isBull ? '#089981' : isBear ? '#F23645' : '#F59E0B';
  const textColor = isBull ? '#10B981' : isBear ? '#FCA5A5' : '#F59E0B';
  const spanX = projectionEndX - anchorX;
  const maxMin = 30;

  // Lock t=0 seamlessly to the live animated candle close (with sanity ratio guard)
  const snapAnchor = snapshot.pathPoints[0]?.mid || snapshot.anchorPrice;
  const useLiveOffset =
    liveAnchorPrice !== null &&
    Number.isFinite(liveAnchorPrice) &&
    liveAnchorPrice > 0 &&
    Number.isFinite(snapAnchor) &&
    snapAnchor > 0 &&
    liveAnchorPrice / snapAnchor > 0.85 &&
    liveAnchorPrice / snapAnchor < 1.15;
  const priceOffset = useLiveOffset ? (liveAnchorPrice as number) - snapAnchor : 0;
  const effectiveAnchorPrice = snapAnchor + priceOffset;

  const clampY = (y: number) => Math.max(plotTopY + 2, Math.min(plotBottomY - 2, y));
  const xForMin = (minOffset: number) => anchorX + (minOffset / maxMin) * spanX;

  const pts = snapshot.pathPoints.map((p) => ({
    ...p,
    mid: p.mid + priceOffset,
    upper1s: p.upper1s + priceOffset,
    lower1s: p.lower1s + priceOffset,
    upper2s: p.upper2s + priceOffset,
    lower2s: p.lower2s + priceOffset,
  }));

  const upper2Polygon = [
    ...pts.map((p) => `${xForMin(p.minuteOffset)},${clampY(yForPrice(p.upper2s))}`),
    ...pts
      .slice()
      .reverse()
      .map((p) => `${xForMin(p.minuteOffset)},${clampY(yForPrice(p.lower2s))}`),
  ].join(' ');

  const upper1Polygon = [
    ...pts.map((p) => `${xForMin(p.minuteOffset)},${clampY(yForPrice(p.upper1s))}`),
    ...pts
      .slice()
      .reverse()
      .map((p) => `${xForMin(p.minuteOffset)},${clampY(yForPrice(p.lower1s))}`),
  ].join(' ');

  const midLine = pts
    .map((p) => `${xForMin(p.minuteOffset)},${clampY(yForPrice(p.mid))}`)
    .join(' ');

  const qb = snapshot.quantumBands;
  const yEq = yForPrice(qb.equilibrium);
  const yQUp2 = yForPrice(qb.upper2s);
  const yQLow2 = yForPrice(qb.lower2s);
  const yInv = yForPrice(snapshot.invalidationPrice + priceOffset);
  const yAnchor = clampY(yForPrice(effectiveAnchorPrice));

  const inView = (y: number) => Number.isFinite(y) && y >= plotTopY - 2 && y <= plotBottomY + 2;
  const headerLabel = `${isBull ? '30M LONG↑' : isBear ? '30M SHORT↓' : '30M RANGE'} ${snapshot.confidencePct}%`;
  const headerPillW = Math.max(78, headerLabel.length * 5.2 + 12);
  const headerX = Math.min(anchorX + 6, Math.max(plotLeftX + 6, projectionEndX - headerPillW - 4));
  const headerY = plotTopY + 8;

  return (
    <g className="pointer-events-none">
      <defs>
        <clipPath id={`p30-clip-${clipId}`}>
          <rect
            x={plotLeftX}
            y={plotTopY}
            width={Math.max(1, projectionEndX - plotLeftX + 2)}
            height={Math.max(1, plotBottomY - plotTopY)}
          />
        </clipPath>
        <linearGradient id={`p30-grad-${clipId}`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={baseColor} stopOpacity="0.22" />
          <stop offset="65%" stopColor={baseColor} stopOpacity="0.11" />
          <stop offset="100%" stopColor={baseColor} stopOpacity="0.04" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#p30-clip-${clipId})`}>
        {/* Dynamic Quantum / Mean-Reversion Equilibrium & ±2σ Bands across chart width */}
        {showQuantumBands && (
          <g>
            {inView(yQUp2) && inView(yQLow2) && (
              <rect
                x={plotLeftX}
                y={Math.min(yQUp2, yQLow2)}
                width={Math.max(0, projectionEndX - plotLeftX)}
                height={Math.max(1, Math.abs(yQLow2 - yQUp2))}
                fill="#A855F7"
                fillOpacity={0.028}
              />
            )}
            {inView(yQUp2) && (
              <>
                <line
                  x1={plotLeftX}
                  y1={yQUp2}
                  x2={projectionEndX}
                  y2={yQUp2}
                  stroke="#A855F7"
                  strokeWidth="0.8"
                  strokeDasharray="3 4"
                  strokeOpacity={0.55}
                />
                {!compactMode && (
                  <text
                    x={plotLeftX + 6}
                    y={Math.max(plotTopY + 12, yQUp2 - 3)}
                    fill="#C084FC"
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Q+2σ {formatCompactPrice(qb.upper2s)}
                  </text>
                )}
              </>
            )}
            {inView(yQLow2) && (
              <>
                <line
                  x1={plotLeftX}
                  y1={yQLow2}
                  x2={projectionEndX}
                  y2={yQLow2}
                  stroke="#A855F7"
                  strokeWidth="0.8"
                  strokeDasharray="3 4"
                  strokeOpacity={0.55}
                />
                {!compactMode && (
                  <text
                    x={plotLeftX + 6}
                    y={Math.min(plotBottomY - 4, yQLow2 + 9)}
                    fill="#C084FC"
                    fontSize="7.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    Q-2σ {formatCompactPrice(qb.lower2s)}
                  </text>
                )}
              </>
            )}
            {inView(yEq) && (
              <line
                x1={plotLeftX}
                y1={yEq}
                x2={projectionEndX}
                y2={yEq}
                stroke="#38BDF8"
                strokeWidth="0.7"
                strokeDasharray="2 5"
                strokeOpacity={0.45}
              />
            )}
          </g>
        )}

        {/* Shaded 30-Minute Forecast Projection Cone */}
        {showShadow && (
          <g>
            {/* Vertical Anchor Divider */}
            <line
              x1={anchorX}
              y1={plotTopY}
              x2={anchorX}
              y2={plotBottomY}
              stroke={baseColor}
              strokeWidth="0.85"
              strokeDasharray="2 3"
              strokeOpacity={0.5}
            />
            <g className="lwc-cone-breathe">
              {/* Outer ±2σ Shadow */}
              <polygon points={upper2Polygon} fill={baseColor} fillOpacity={0.075} />
              {/* Inner ±1σ Shadow */}
              <polygon
                points={upper1Polygon}
                fill={`url(#p30-grad-${clipId})`}
                stroke={baseColor}
                strokeOpacity={0.42}
                strokeWidth="0.8"
              />
            </g>

            {/* Animated Median Expected Path */}
            <polyline
              fill="none"
              stroke="#00E5FF"
              strokeWidth="1.55"
              strokeDasharray="5 3"
              className="lwc-pred-flow"
              points={midLine}
            />

            {/* Invalidation Hairline */}
            {inView(yInv) && (
              <line
                x1={anchorX}
                y1={yInv}
                x2={projectionEndX}
                y2={yInv}
                stroke="#F59E0B"
                strokeWidth="0.85"
                strokeDasharray="2 2"
                strokeOpacity={0.7}
              />
            )}

            {/* Horizon Milestone Dots (+5m, +15m, +30m) */}
            {pts
              .filter((p) => p.minuteOffset === 5 || p.minuteOffset === 15 || p.minuteOffset === 30)
              .map((p) => {
                const cx = xForMin(p.minuteOffset);
                const cy = clampY(yForPrice(p.mid));
                const showTargetPrice = !compactMode && p.minuteOffset === 30 && spanX >= 90;
                return (
                  <g key={`p30-node-${p.minuteOffset}`}>
                    <circle cx={cx} cy={cy} r={3} fill="#00E5FF" stroke="#090D14" strokeWidth="1" />
                    {showTargetPrice && (
                      <text
                        x={cx - 4}
                        y={Math.max(plotTopY + 26, cy - 6)}
                        textAnchor="end"
                        fill="#00E5FF"
                        fontSize="7.5"
                        fontWeight="600"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {formatCompactPrice(p.mid)}
                      </text>
                    )}
                    <text
                      x={p.minuteOffset === 30 ? cx - 22 : cx - 10}
                      y={plotBottomY - 4}
                      fill="#8B95A5"
                      fontSize="7"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      +{p.minuteOffset}m
                    </text>
                  </g>
                );
              })}

            {/* Integrated Live Candle Close Anchor Pulse (locked right onto candle close + cone origin) */}
            <g>
              <circle
                cx={anchorX}
                cy={yAnchor}
                r={7}
                fill="#00E5FF"
                fillOpacity={0.18}
                className="lwc-cone-breathe"
              />
              <circle
                cx={anchorX}
                cy={yAnchor}
                r={3.5}
                fill="#00E5FF"
                stroke="#07090E"
                strokeWidth="1.2"
              />
            </g>

            {/* Unclipped Compact Header Pill inside Plot Bounds */}
            <g>
              <rect
                x={headerX}
                y={headerY}
                width={headerPillW}
                height={15}
                rx={2}
                fill="#07090E"
                fillOpacity={0.86}
                stroke={baseColor}
                strokeOpacity={0.45}
                strokeWidth="0.7"
              />
              <text
                x={headerX + 6}
                y={headerY + 10.5}
                fill={textColor}
                fontSize={compactMode ? '7' : '7.5'}
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                {headerLabel}
              </text>
            </g>
          </g>
        )}
      </g>
    </g>
  );
};
