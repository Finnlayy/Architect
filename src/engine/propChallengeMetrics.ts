export interface ChallengeMetrics {
  trades: number;
  winRatePct: number | null;
  profitFactor: number | null;
  avgWinUsd: number | null;
  avgLossUsd: number | null;
  maxDrawdownUsd: number;
  feesUsd: number;
  netPnlUsd: number;
}

/** null means "no value yet" and is shown as a dash, never as 0. Trades oldest first. */
export function challengeMetrics(trades: { netPnlUsd: number; feesAndSlippageUsd: number }[]): ChallengeMetrics {
  const wins = trades.filter((t) => t.netPnlUsd > 0).map((t) => t.netPnlUsd);
  const losses = trades.filter((t) => t.netPnlUsd < 0).map((t) => -t.netPnlUsd);
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  let equity = 0;
  let peak = 0;
  let maxDrawdownUsd = 0;
  for (const t of trades) {
    equity += t.netPnlUsd;
    peak = Math.max(peak, equity);
    maxDrawdownUsd = Math.max(maxDrawdownUsd, peak - equity);
  }
  return {
    trades: trades.length,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : null,
    profitFactor: losses.length ? sum(wins) / sum(losses) : null,
    avgWinUsd: wins.length ? sum(wins) / wins.length : null,
    avgLossUsd: losses.length ? sum(losses) / losses.length : null,
    maxDrawdownUsd,
    feesUsd: sum(trades.map((t) => t.feesAndSlippageUsd)),
    netPnlUsd: equity,
  };
}
