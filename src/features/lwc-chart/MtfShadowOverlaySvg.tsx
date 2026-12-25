import React, { useMemo } from 'react';
import type { SanitizedBar } from './lwcDataSanitizer';
import {
  MTF_LAYER_PALETTE,
  MTF_TIMEFRAME_SECONDS,
  aggregateFrontBarsToMtfShadows,
  type MtfCandleStyleMode,
  type MtfShadowCandle,
  type MtfShadowLayerConfig,
  type MtfTimeframeId,
  type PionexChartStyle,
} from './proChartContracts';

interface MtfShadowOverlaySvgProps {
  frontTimeframe: string;
  bars: SanitizedBar[];
  layers: MtfShadowLayerConfig[];
  frontChartStyle?: PionexChartStyle;
  candleStyleMode?: MtfCandleStyleMode;
  plotW: number;
  plotH: number;
  barSpacing: number;
  xForGlobalIdx: (globalIdx: number) => number;
  yForPrice: (price: number) => number;
}

function toHeikinAshiShadows(candles: MtfShadowCandle[]): MtfShadowCandle[] {
  if (!candles.length) return candles;
  const out: MtfShadowCandle[] = [];
  let prevHaOpen = candles[0].open;
  let prevHaClose = candles[0].close;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (prevHaOpen + prevHaClose) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    prevHaOpen = haOpen;
    prevHaClose = haClose;
    out.push({ ...c, open: haOpen, high: haHigh, low: haLow, close: haClose });
  }
  return out;
}

export const MtfShadowOverlaySvg: React.FC<MtfShadowOverlaySvgProps> = React.memo(({
  frontTimeframe,
  bars,
  layers,
  frontChartStyle = 'candles',
  candleStyleMode = 'UNIFIED',
  plotW,
  plotH,
  barSpacing,
  xForGlobalIdx,
  yForPrice,
}) => {
  // Sort higher timeframes largest-first so wider shadows sit cleanly behind narrower shadows
  const visibleLayers = useMemo(() => {
    return layers
      .filter((l) => l.visible)
      .slice()
      .sort(
        (a, b) =>
          (MTF_TIMEFRAME_SECONDS[b.timeframe] ?? 0) -
          (MTF_TIMEFRAME_SECONDS[a.timeframe] ?? 0)
      );
  }, [layers]);

  const computedByLayer = useMemo<
    Array<{
      layer: MtfShadowLayerConfig;
      effectiveStyle: PionexChartStyle;
      candles: MtfShadowCandle[];
    }>
  >(() => {
    if (!visibleLayers.length || !bars.length) return [];
    return visibleLayers.map((layer) => {
      const effectiveStyle: PionexChartStyle =
        candleStyleMode === 'INDIVIDUAL'
          ? (layer.candleStyle ?? frontChartStyle)
          : frontChartStyle;
      const baseCandles = aggregateFrontBarsToMtfShadows(bars, frontTimeframe, layer.timeframe);
      const candles =
        effectiveStyle === 'heikin_ashi' ? toHeikinAshiShadows(baseCandles) : baseCandles;
      return { layer, effectiveStyle, candles };
    });
  }, [visibleLayers, bars, frontTimeframe, frontChartStyle, candleStyleMode]);

  if (!computedByLayer.length) return null;

  const halfBar = Math.max(2, barSpacing * 0.44);

  return (
    <g data-layer="mtf-shadow-candles">
      {computedByLayer.map(({ layer, effectiveStyle, candles }) => {
        if (!candles.length) return null;
        const palette = MTF_LAYER_PALETTE[layer.timeframe as MtfTimeframeId] ?? MTF_LAYER_PALETTE['1h'];
        let rightmostVisible: { xRight: number; yTop: number; tf: string } | null = null;

        const elements = candles.map((c) => {
          const xStart = xForGlobalIdx(c.startGlobalIdx) - halfBar;
          const xEnd = xForGlobalIdx(c.endGlobalIdx) + halfBar;

          if (xEnd < -40 || xStart > plotW + 40) return null;

          const yHigh = yForPrice(c.high);
          const yLow = yForPrice(c.low);
          const yOpen = yForPrice(c.open);
          const yClose = yForPrice(c.close);

          if (
            !Number.isFinite(yHigh) ||
            !Number.isFinite(yLow) ||
            !Number.isFinite(yOpen) ||
            !Number.isFinite(yClose)
          ) {
            return null;
          }

          const clampedLeft = Math.max(-20, xStart);
          const clampedRight = Math.min(plotW + 20, xEnd);
          const width = Math.max(4, clampedRight - clampedLeft);
          const centerX = (xStart + xEnd) / 2;

          const bodyTop = Math.min(yOpen, yClose);
          const bodyBottom = Math.max(yOpen, yClose);
          const bodyH = Math.max(2, bodyBottom - bodyTop);

          const isBull = c.close >= c.open;
          // Higher aggregated volume produces stronger structural presence
          const volWeight = Math.max(0.28, Math.min(1, Math.log1p(c.volumeRatioToFrontAvg) / 3.2));
          const strokeWidth = 0.8 + volWeight * 1.1;
          const fillColor = isBull ? palette.bullFill : palette.bearFill;
          const strokeColor = isBull ? palette.accent : '#F23645';

          if (clampedRight <= plotW + 8 && clampedLeft >= -10) {
            rightmostVisible = {
              xRight: Math.min(plotW - 4, clampedRight),
              yTop: Math.max(12, Math.min(plotH - 14, bodyTop)),
              tf: layer.timeframe,
            };
          }

          if (effectiveStyle === 'bars') {
            const tickW = Math.max(3, Math.min(16, width * 0.42));
            return (
              <g key={`${layer.timeframe}-${c.bucketStartSec}`} opacity={layer.opacity}>
                <line
                  x1={centerX}
                  y1={yHigh}
                  x2={centerX}
                  y2={yLow}
                  stroke={strokeColor}
                  strokeWidth={Math.max(1.2, strokeWidth)}
                  strokeOpacity={0.85}
                />
                <line
                  x1={centerX - tickW}
                  y1={yOpen}
                  x2={centerX}
                  y2={yOpen}
                  stroke={strokeColor}
                  strokeWidth={Math.max(1.2, strokeWidth)}
                  strokeOpacity={0.85}
                />
                <line
                  x1={centerX}
                  y1={yClose}
                  x2={centerX + tickW}
                  y2={yClose}
                  stroke={strokeColor}
                  strokeWidth={Math.max(1.2, strokeWidth)}
                  strokeOpacity={0.85}
                />
              </g>
            );
          }

          const isHollowBull = effectiveStyle === 'hollow_candles' && isBull;

          return (
            <g key={`${layer.timeframe}-${c.bucketStartSec}`} opacity={layer.opacity}>
              {/* High-Low Shadow Wick */}
              <line
                x1={centerX}
                y1={yHigh}
                x2={centerX}
                y2={yLow}
                stroke={strokeColor}
                strokeWidth={Math.max(1, strokeWidth * 0.85)}
                strokeOpacity={effectiveStyle === 'heikin_ashi' ? 0.65 : 0.5}
                strokeDasharray={effectiveStyle === 'hollow_candles' ? undefined : '2 2'}
              />
              {/* Time-Aligned Shadow Candle Body */}
              <rect
                x={clampedLeft}
                y={bodyTop}
                width={width}
                height={bodyH}
                fill={isHollowBull ? 'none' : fillColor}
                stroke={strokeColor}
                strokeWidth={isHollowBull ? Math.max(1.2, strokeWidth * 1.1) : strokeWidth}
                strokeOpacity={isHollowBull ? 0.85 : 0.52 + volWeight * 0.25}
              />
              {/* Subtle Volume-Intensity Accent Footer inside filled Shadow Body */}
              {!isHollowBull && bodyH >= 8 && (
                <rect
                  x={clampedLeft + 1}
                  y={bodyBottom - Math.max(2, Math.min(5, bodyH * 0.16))}
                  width={Math.max(2, (width - 2) * volWeight)}
                  height={Math.max(1.5, Math.min(4, bodyH * 0.14))}
                  fill={strokeColor}
                  fillOpacity={0.35}
                />
              )}
            </g>
          );
        });

        const styleTag =
          effectiveStyle === 'heikin_ashi'
            ? 'HA'
            : effectiveStyle === 'hollow_candles'
            ? 'HC'
            : effectiveStyle === 'bars'
            ? 'BR'
            : '';
        const badgeLabel = styleTag
          ? `${rightmostVisible?.tf.toUpperCase()}·${styleTag}`
          : rightmostVisible?.tf.toUpperCase() ?? '';
        const badgeW = styleTag ? 42 : 28;

        return (
          <g key={`mtf-group-${layer.timeframe}`}>
            {elements}
            {rightmostVisible && layer.opacity > 0.02 && (
              <g opacity={Math.max(0.25, layer.opacity)}>
                <rect
                  x={Math.max(4, rightmostVisible.xRight - badgeW - 2)}
                  y={Math.max(4, rightmostVisible.yTop - 11)}
                  width={badgeW}
                  height={11}
                  fill="#0B1018"
                  fillOpacity={0.86}
                  stroke={palette.accent}
                  strokeOpacity={0.65}
                  strokeWidth={0.75}
                />
                <text
                  x={Math.max(8, rightmostVisible.xRight - badgeW / 2 - 2)}
                  y={Math.max(12, rightmostVisible.yTop - 3)}
                  textAnchor="middle"
                  fill={palette.accent}
                  fontSize="7.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {badgeLabel}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
});
