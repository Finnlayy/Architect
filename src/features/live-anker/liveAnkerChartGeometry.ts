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
  fromY: (y: number) => number;
  candleCenterX: (idx: number) => number;
}

export function computeLiveAnkerCandleGeometry(
  candles: readonly LiveAnkerChartCandle[],
  svgW: number,
  svgH: number,
  extraPrices: readonly number[] = []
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

  // Softly include nearby open-position / pending-order prices without blowing up Y-scale
  const baseSpan = Math.max(maxP - minP, Math.abs(maxP) * 0.001);
  for (const p of extraPrices) {
    if (!Number.isFinite(p) || p <= 0) continue;
    if (p >= minP - baseSpan * 0.8 && p <= maxP + baseSpan * 0.8) {
      if (p < minP) minP = p;
      if (p > maxP) maxP = p;
    }
  }

  const pad = Math.max((maxP - minP) * 0.06, Math.abs(maxP) * 0.00005);
  minP -= pad;
  maxP += pad;
  const range = maxP - minP;
  const usableH = Math.max(1, svgH - padY * 2);
  const plotW = Math.max(96, svgW - padLeft - padRight);
  const stepX = plotW / Math.max(1, candles.length);
  const minBodyW = candles.length <= 24 ? 4 : candles.length <= 80 ? 2 : 1.1;
  const maxBodyW = candles.length <= 10 ? 18 : 10;
  const bodyW = Math.max(minBodyW, Math.min(maxBodyW, stepX * 0.68));

  return {
    minP,
    maxP,
    padLeft,
    padRight,
    padY,
    plotW,
    stepX,
    bodyW,
    toY: (price: number) => padY + ((maxP - price) / range) * usableH,
    fromY: (y: number) => {
      const clampedY = Math.max(padY, Math.min(svgH - padY, y));
      return maxP - ((clampedY - padY) / usableH) * range;
    },
    candleCenterX: (idx: number) => padLeft + (idx + 0.5) * stepX,
  };
}
