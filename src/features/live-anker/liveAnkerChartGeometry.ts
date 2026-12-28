export interface LiveAnkerChartCandle {
  high: number;
  low: number;
}

export interface LiveAnkerCandleGeometry {
  minP: number;
  maxP: number;
  padLeft: number;
  padRight: number;
  padY: number;
  plotW: number;
  stepX: number;
  bodyW: number;
  toY: (price: number) => number;
  candleCenterX: (idx: number) => number;
}

export function computeLiveAnkerCandleGeometry(
  candles: readonly LiveAnkerChartCandle[],
  svgW: number,
  svgH: number
): LiveAnkerCandleGeometry | null {
  if (!candles.length || svgW <= 0 || svgH <= 0) return null;

  const padLeft = 6;
  const padRight = 54;
  const padY = 8;

  let minP = Infinity;
  let maxP = -Infinity;
  for (const c of candles) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
    const mid = Number.isFinite(maxP) ? maxP : Number.isFinite(minP) ? minP : 1;
    minP = mid * 0.999;
    maxP = mid * 1.001;
  }

  const pad = Math.max((maxP - minP) * 0.06, Math.abs(maxP) * 0.00005);
  minP -= pad;
  maxP += pad;
  const range = maxP - minP;
  const plotW = Math.max(96, svgW - padLeft - padRight);
  const stepX = plotW / Math.max(1, candles.length);
  const bodyW = Math.max(4, Math.min(10, stepX * 0.68));

  return {
    minP,
    maxP,
    padLeft,
    padRight,
    padY,
    plotW,
    stepX,
    bodyW,
    toY: (price: number) => padY + ((maxP - price) / range) * (svgH - padY * 2),
    candleCenterX: (idx: number) => padLeft + (idx + 0.5) * stepX,
  };
}
