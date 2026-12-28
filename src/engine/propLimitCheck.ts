import type { PropFirmDrawdownMode } from '../types/terminal';

export interface LossLimits {
  /** 0 means the challenge has no daily limit. */
  maxDailyLossPct: number;
  maxTotalLossPct: number;
  drawdownMode: PropFirmDrawdownMode;
}

export interface LimitCheck {
  held: boolean;
  /** Largest loss within one UTC day, in percent of the account. null without a daily limit. */
  worstDayPct: number | null;
  /** Largest loss against the total limit, in percent of the account. */
  worstTotalPct: number;
}

/**
 * Would a backtest have kept the loss limits of a challenge? An estimate on candle closes, the live
 * challenge also looks inside the candles. Same rules as evaluateSessionAgainstOhlc.
 */
export function checkLossLimits(
  curve: { time: number; equity: number; balance?: number }[],
  initialCapital: number,
  limits: LossLimits
): LimitCheck {
  let day = -1;
  let dayStart = 100;
  let last = 100;
  let lastBalance = 100;
  let peak = 100;
  let worstDay = 0;
  let worstTotal = 0;
  for (const point of curve) {
    const equity = (point.equity / initialCapital) * 100;
    const today = Math.floor(point.time / 86_400_000);
    if (today !== day) {
      day = today;
      dayStart = Math.max(lastBalance, last); // an open loss does not lower the daily floor
      if (limits.drawdownMode === 'TRAILING_EOD') peak = Math.max(peak, last);
    }
    if (limits.drawdownMode === 'TRAILING_INTRADAY') peak = Math.max(peak, equity);
    // The trailing floor never rises above the starting balance
    const reference = Math.min(100 + limits.maxTotalLossPct, peak);
    worstDay = Math.max(worstDay, dayStart - equity);
    worstTotal = Math.max(worstTotal, reference - equity);
    last = equity;
    lastBalance = ((point.balance ?? point.equity) / initialCapital) * 100;
  }
  const hasDaily = limits.maxDailyLossPct > 0;
  return {
    held: worstTotal < limits.maxTotalLossPct && (!hasDaily || worstDay < limits.maxDailyLossPct),
    worstDayPct: hasDaily ? worstDay : null,
    worstTotalPct: worstTotal,
  };
}
