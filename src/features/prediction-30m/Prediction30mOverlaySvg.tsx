import React from 'react';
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
}

/**
 * Renders the 30-minute directional forecast shadow cone (+5m / +15m / +30m)
 * and adaptive Quantum / Ornstein-Uhlenbeck mean-reversion bands (±1σ / ±2σ)
 * directly on the chart canvas without mutating candlestick auto-zoom bounds.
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
}) => {
  if (!snapshot || !snapshot.pathPoints?.length || projectionEndX <= anchorX + 18) return null;

  const isBull = snapshot.bias === 'BULLISH';
  const isBear = snapshot.bias === 'BEARISH';
  const baseColor = isBull ? '#089981' : isBear ? '#F23645' : '#F59E0B';
  const textColor = isBull ? '#10B981' : isBear ? '#FCA5A5' : '#F59E0B';
  const spanX = projectionEndX - anchorX;
  const maxMin = 30;

  const clampY = (y: number) => Math.max(plotTopY, Math.min(plotBottomY, y));
  const xForMin = (minOffset: number) => anchorX + (minOffset / maxMin) * spanX;

  const pts = snapshot.pathPoints;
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
  const yInv = yForPrice(snapshot.invalidationPrice);

  const inView = (y: number) => Number.isFinite(y) && y >= plotTopY - 2 && y <= plotBottomY + 2;

  return (
    <g className="pointer-events-none">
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
                  y={yQUp2 - 3}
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
                  y={yQLow2 + 9}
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
            strokeOpacity={0.55}
          />
          {/* Outer ±2σ Shadow */}
          <polygon points={upper2Polygon} fill={baseColor} fillOpacity={0.075} />
          {/* Inner ±1σ Shadow */}
          <polygon
            points={upper1Polygon}
            fill={baseColor}
            fillOpacity={0.14}
            stroke={baseColor}
            strokeOpacity={0.35}
            strokeWidth="0.7"
          />
          {/* Median Expected Path */}
          <polyline
            fill="none"
            stroke="#00E5FF"
            strokeWidth="1.35"
            strokeDasharray="4 2"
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
              return (
                <g key={`p30-node-${p.minuteOffset}`}>
                  <circle cx={cx} cy={cy} r={2.8} fill="#00E5FF" stroke="#090D14" strokeWidth="0.9" />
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

          {/* Compact Header Tag at Top of Projection Corridor */}
          <text
            x={anchorX + 4}
            y={plotTopY + 10}
            fill={textColor}
            fontSize={compactMode ? '7' : '7.5'}
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            {isBull ? '30M LONG↑' : isBear ? '30M SHORT↓' : '30M RANGE'} {snapshot.confidencePct}%
          </text>
        </g>
      )}
    </g>
  );
};
