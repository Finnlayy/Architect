export const RSI_COS_PHI_RSI_PERIOD = 14;
export const RSI_COS_PHI_LONG_RSI = 30;
export const RSI_COS_PHI_SHORT_RSI = 70;
export const RSI_COS_PHI_LONG_PHI = 0.6;
export const RSI_COS_PHI_SHORT_PHI = -0.6;

export interface RsiCosPhiSnapshot {
  rsi: number;
  signedCosPhi: number;
}

export function computeSignedCosPhi(emaFast: number, emaSlow: number, atr: number): number {
  const safeAtr = Math.max(Math.abs(atr), 1e-12);
  return Math.tanh(((emaFast - emaSlow) / safeAtr) * 0.85);
}

export function evaluateRsiCosPhiSignal(
  rsi: number,
  signedCosPhi: number,
  prev?: RsiCosPhiSnapshot | null
): 'LONG' | 'SHORT' | null {
  if (!Number.isFinite(rsi) || !Number.isFinite(signedCosPhi)) return null;

  const longNow = rsi < RSI_COS_PHI_LONG_RSI && signedCosPhi > RSI_COS_PHI_LONG_PHI;
  const shortNow = rsi > RSI_COS_PHI_SHORT_RSI && signedCosPhi < RSI_COS_PHI_SHORT_PHI;

  if (prev && Number.isFinite(prev.rsi) && Number.isFinite(prev.signedCosPhi)) {
    const longPrev = prev.rsi < RSI_COS_PHI_LONG_RSI && prev.signedCosPhi > RSI_COS_PHI_LONG_PHI;
    const shortPrev = prev.rsi > RSI_COS_PHI_SHORT_RSI && prev.signedCosPhi < RSI_COS_PHI_SHORT_PHI;
    if (longNow && !longPrev) return 'LONG';
    if (shortNow && !shortPrev) return 'SHORT';
    return null;
  }

  if (longNow) return 'LONG';
  if (shortNow) return 'SHORT';
  return null;
}

export function computeWilderRsiSeries(closes: number[], period = RSI_COS_PHI_RSI_PERIOD): number[] {
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length === 0) return out;
  const rsiLen = Math.max(2, Math.round(period));
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    if (i <= rsiLen) {
      avgGain = (avgGain * (i - 1) + gain) / i;
      avgLoss = (avgLoss * (i - 1) + loss) / i;
    } else {
      avgGain = (avgGain * (rsiLen - 1) + gain) / rsiLen;
      avgLoss = (avgLoss * (rsiLen - 1) + loss) / rsiLen;
    }
    const rs = avgLoss > 1e-12 ? avgGain / avgLoss : avgGain > 0 ? 100 : 1;
    out[i] = avgGain === 0 && avgLoss === 0 ? 50 : 100 - 100 / (1 + rs);
  }
  return out;
}
