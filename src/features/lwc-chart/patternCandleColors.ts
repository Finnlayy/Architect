import type { CandlePatternDirection } from '../../shared/candlePatternTensorContracts';
import type { PatternGlowHit } from './PatternGlowOverlaySvg';

export const PATTERN_CANDLE_COLORS = {
  bullish: '#22C55E',
  bearish: '#EF4444',
  turningPoint: '#F97316',
} as const;

export interface PatternCandleOhlc {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface PatternAwareCandlePoint extends PatternCandleOhlc {
  color?: string;
  borderColor?: string;
  wickColor?: string;
}

export function patternCandleColorForDirection(direction: CandlePatternDirection): string {
  switch (direction) {
    case 'BULLISH':
      return PATTERN_CANDLE_COLORS.bullish;
    case 'BEARISH':
      return PATTERN_CANDLE_COLORS.bearish;
    case 'NEUTRAL':
      return PATTERN_CANDLE_COLORS.turningPoint;
    default: {
      const exhaustive: never = direction;
      return exhaustive;
    }
  }
}

export function buildPatternCandleColorByIndex(hits: readonly PatternGlowHit[]): Map<number, string> {
  const colors = new Map<number, string>();
  for (const hit of hits) {
    const color = patternCandleColorForDirection(hit.direction);
    const start = Math.min(hit.startGlobalIdx, hit.endGlobalIdx);
    const end = Math.max(hit.startGlobalIdx, hit.endGlobalIdx);
    for (let idx = start; idx <= end; idx++) {
      colors.set(idx, color);
    }
  }
  return colors;
}

export function toPatternAwareCandlePoint(
  bar: PatternCandleOhlc,
  isHollow: boolean,
  patternColor: string | null
): PatternAwareCandlePoint {
  const point: PatternAwareCandlePoint = {
    time: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  };
  if (!patternColor) return point;

  const isUp = bar.close >= bar.open;
  point.color = isHollow && isUp ? 'transparent' : patternColor;
  point.borderColor = patternColor;
  point.wickColor = patternColor;
  return point;
}
