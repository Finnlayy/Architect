import type { SimulationRunOutput } from '../quantStrategyEngine';
import type { CandidateScoreTuple } from '../../types/optimizerContracts';

/**
 * Separates regular completed trades from forced boundary exits (`FOLD_END`, `END_OF_DATA`)
 * and builds a structured validity + fitness tuple without magic penalty constants.
 */
export function scoreSimulationOutput(
  sim: SimulationRunOutput,
  minTradesRequired: number,
  objectiveMetric: 'SHARPE' | 'PER'
): CandidateScoreTuple {
  const minReq = Math.max(1, Math.floor(minTradesRequired));
  let regularTrades = 0;
  let foldEndTrades = 0;
  let totalFeesUsd = 0;
  let totalFundingUsd = 0;
  let totalSlippageReportedUsd = 0;

  for (const t of sim.trades) {
    totalFeesUsd += t.feeUsd;
    totalFundingUsd += t.fundingUsd ?? 0;
    totalSlippageReportedUsd += t.slippageUsd;
    if (t.exitReason === 'FOLD_END') {
      foldEndTrades++;
    } else {
      regularTrades++;
    }
  }

  const diagnosticSharpe = sim.metrics.sharpeRatio;
  const perPct = sim.metrics.profitEfficiencyRatio ?? 0;
  const netReturnPct = sim.metrics.netReturnPct;
  const objectiveScore = objectiveMetric === 'PER' ? perPct : diagnosticSharpe;

  const metricsFinite =
    Number.isFinite(objectiveScore) &&
    Number.isFinite(diagnosticSharpe) &&
    Number.isFinite(netReturnPct) &&
    Number.isFinite(sim.metrics.maxDrawdownPct);

  if (!metricsFinite) {
    return {
      feasible: false,
      status: 'UNVERIFIABLE',
      regularTrades,
      foldEndTrades,
      totalTrades: sim.trades.length,
      minTradesRequired: minReq,
      feasibilityProgress: 0,
      objectiveMetric,
      objectiveScore: NaN,
      diagnosticSharpe: NaN,
      netReturnPct: NaN,
      perPct: NaN,
      maxDrawdownPct: NaN,
      winRatePct: NaN,
      totalFeesUsd,
      totalFundingUsd,
      totalSlippageReportedUsd,
      errorReason: 'Nicht-endliche Kennzahlen (NaN/Infinity) in Simulation.',
    };
  }

  const feasible = regularTrades >= minReq;
  const feasibilityProgress = Math.min(1, regularTrades / minReq);

  return {
    feasible,
    status: feasible ? 'FEASIBLE' : 'INFEASIBLE',
    regularTrades,
    foldEndTrades,
    totalTrades: sim.trades.length,
    minTradesRequired: minReq,
    feasibilityProgress,
    objectiveMetric,
    objectiveScore,
    diagnosticSharpe,
    netReturnPct,
    perPct,
    maxDrawdownPct: sim.metrics.maxDrawdownPct,
    winRatePct: sim.metrics.winRatePct,
    totalFeesUsd: Number(totalFeesUsd.toFixed(4)),
    totalFundingUsd: Number(totalFundingUsd.toFixed(4)),
    totalSlippageReportedUsd: Number(totalSlippageReportedUsd.toFixed(4)),
  };
}

/**
 * Strict total ordering used across ALL search algorithms, final ranking, winner selection, and heatmap:
 *   1. FEASIBLE strictly beats INFEASIBLE / UNVERIFIABLE — even if feasible objectiveScore is negative.
 *   2. Inside FEASIBLE: higher objectiveScore > higher diagnosticSharpe > higher netReturnPct.
 *   3. Inside INFEASIBLE: higher feasibilityProgress (`trades / minTrades`) guides search toward feasibility,
 *      tie-broken by objectiveScore, NEVER outranking any FEASIBLE candidate.
 * Returns > 0 if `a` is strictly better than `b`, < 0 if `b` is better, 0 if equal.
 */
export function compareCandidateTuples(a: CandidateScoreTuple, b: CandidateScoreTuple): number {
  if (a.status === 'UNVERIFIABLE' && b.status === 'UNVERIFIABLE') return 0;
  if (a.status === 'UNVERIFIABLE') return -1;
  if (b.status === 'UNVERIFIABLE') return 1;

  if (a.feasible !== b.feasible) {
    return a.feasible ? 1 : -1;
  }

  if (a.feasible && b.feasible) {
    if (a.objectiveScore !== b.objectiveScore) return a.objectiveScore - b.objectiveScore;
    if (a.diagnosticSharpe !== b.diagnosticSharpe) return a.diagnosticSharpe - b.diagnosticSharpe;
    return a.netReturnPct - b.netReturnPct;
  }

  // Both INFEASIBLE: guide toward minTrades via feasibilityProgress first
  if (a.feasibilityProgress !== b.feasibilityProgress) {
    return a.feasibilityProgress - b.feasibilityProgress;
  }
  if (a.objectiveScore !== b.objectiveScore) {
    return a.objectiveScore - b.objectiveScore;
  }
  return a.regularTrades - b.regularTrades;
}

export function isBetterTuple(candidate: CandidateScoreTuple, incumbent: CandidateScoreTuple | null): boolean {
  if (!incumbent) return true;
  return compareCandidateTuples(candidate, incumbent) > 0;
}

/**
 * Selects the best FEASIBLE item or returns null (`NO_FEASIBLE_CANDIDATE`) if no candidate is feasible.
 */
export function selectBestFeasible<T>(
  items: readonly T[],
  getTuple: (item: T) => CandidateScoreTuple
): T | null {
  let best: T | null = null;
  let bestTuple: CandidateScoreTuple | null = null;
  for (const item of items) {
    const t = getTuple(item);
    if (!t.feasible) continue;
    if (!bestTuple || compareCandidateTuples(t, bestTuple) > 0) {
      best = item;
      bestTuple = t;
    }
  }
  return best;
}

/**
 * Smooth scalar proxy ONLY for Gaussian-Process surrogate regression inside BO.
 * Actual incumbent/winner selection STILL uses `compareCandidateTuples` so infeasible points never beat feasible ones.
 */
export function tupleToSurrogateScalar(t: CandidateScoreTuple): number {
  if (t.status === 'UNVERIFIABLE') return -10;
  if (!t.feasible) {
    return -5 + t.feasibilityProgress * 2;
  }
  return Math.max(-2, Math.min(20, t.objectiveScore));
}
