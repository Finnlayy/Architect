import type { DataProviderId, OHLCVCandle, StrategyDefinition } from '../../types/terminal';
import {
  OPTIMIZER_CONTRACT_VERSION,
  OPTIMIZER_RULE_VERSION,
  type CandidateSpec,
  type DatasetQualityStatus,
  type HoldoutLifecycleState,
  type TemporalWindowResult,
  type ValidationEvidence,
  type WalkForwardMode,
} from '../../types/optimizerContracts';
import { applyCostConfigToStrategy } from '../backtest/costLedger';
import {
  applyOptimizerParamsToStrategy,
  simulateStrategyDeterministic,
} from '../quantStrategyEngine';
import { buildEvaluationKey, deterministicCanonicalHash } from './candidateModel';
import { scoreSimulationOutput } from './feasibilityOrder';

export const MIN_TRAIN_BARS_AFTER_WARMUP = 80;
export const MIN_OOS_BARS_PER_WINDOW = 40;
export const DEFAULT_WARMUP_BARS = 50;

export interface DevHoldoutSplit {
  splitId: string;
  dataHash: string;
  devCandles: OHLCVCandle[];
  holdoutCandles: OHLCVCandle[];
  devStartIndex: number;
  devEndExclusive: number;
  holdoutStartIndex: number;
  holdoutEndExclusive: number;
  devStartUtc: string;
  devEndUtc: string;
  holdoutStartUtc: string;
  holdoutEndUtc: string;
}

/**
 * Reserves the last 20% of closed bars as an unopened final holdout; first 80% form development data.
 */
export function splitDevHoldout80_20(
  closedCandles: OHLCVCandle[],
  dataHash: string
): DevHoldoutSplit {
  if (closedCandles.length < 10) {
    throw new Error(`Zu wenige abgeschlossene Kerzen (${closedCandles.length}) für 80/20-Split.`);
  }
  const devCount = Math.floor(closedCandles.length * 0.8);
  const devCandles = closedCandles.slice(0, devCount);
  const holdoutCandles = closedCandles.slice(devCount);
  const splitPayload = `${dataHash}|${closedCandles.length}|${devCount}|${devCandles[0].time}|${holdoutCandles[0].time}|${holdoutCandles[holdoutCandles.length - 1].time}`;
  const splitId = deterministicCanonicalHash(splitPayload, 'split');
  return {
    splitId,
    dataHash,
    devCandles,
    holdoutCandles,
    devStartIndex: 0,
    devEndExclusive: devCount,
    holdoutStartIndex: devCount,
    holdoutEndExclusive: closedCandles.length,
    devStartUtc: new Date(devCandles[0].time).toISOString(),
    devEndUtc: new Date(devCandles[devCandles.length - 1].time).toISOString(),
    holdoutStartUtc: new Date(holdoutCandles[0].time).toISOString(),
    holdoutEndUtc: new Date(holdoutCandles[holdoutCandles.length - 1].time).toISOString(),
  };
}

export interface PlannedWfWindow {
  windowIndex: number;
  trainStart: number;
  trainEndExclusive: number;
  oosStart: number;
  oosEndExclusive: number;
  warmupBars: number;
  trainEvalStart: number;
  oosWarmupStart: number;
}

export type WalkForwardPlanResult =
  | { ok: true; windows: PlannedWfWindow[]; mode: WalkForwardMode }
  | { ok: false; status: 'INSUFFICIENT_DATA'; reason: string };

/**
 * Builds chronological Rolling or Anchored Walk-Forward windows on N development bars:
 *   T = floor(N * trainRatio), remaining bars split into k contiguous non-overlapping OOS blocks.
 * Enforces >= warmupBars + 80 train bars and >= 40 OOS bars per window else INSUFFICIENT_DATA.
 */
export function planWalkForwardWindows(params: {
  devBarsCount: number;
  trainRatio: number;
  kWindows: number;
  mode: WalkForwardMode;
  warmupBars?: number;
}): WalkForwardPlanResult {
  const N = Math.floor(params.devBarsCount);
  const k = Math.max(1, Math.floor(params.kWindows));
  const r = params.trainRatio;
  const warmup = Math.max(2, Math.floor(params.warmupBars ?? DEFAULT_WARMUP_BARS));

  if (!Number.isFinite(r) || r <= 0.1 || r >= 0.95) {
    return { ok: false, status: 'INSUFFICIENT_DATA', reason: `Ungültiger Train-Anteil r=${r}.` };
  }

  const T = Math.floor(N * r);
  const remaining = N - T;
  const oosBlockLen = Math.floor(remaining / k);

  if (T < warmup + MIN_TRAIN_BARS_AFTER_WARMUP) {
    return {
      ok: false,
      status: 'INSUFFICIENT_DATA',
      reason: `Train-Fenster zu kurz (${T} Bars; benötigt mindestens ${warmup} Warm-up + ${MIN_TRAIN_BARS_AFTER_WARMUP} Train-Bars).`,
    };
  }
  if (oosBlockLen < MIN_OOS_BARS_PER_WINDOW) {
    return {
      ok: false,
      status: 'INSUFFICIENT_DATA',
      reason: `OOS-Fenster zu kurz (${oosBlockLen} Bars bei ${k} Fenstern; benötigt mindestens ${MIN_OOS_BARS_PER_WINDOW} OOS-Bars pro Fenster).`,
    };
  }

  const windows: PlannedWfWindow[] = [];
  for (let w = 0; w < k; w++) {
    const oosStart = T + w * oosBlockLen;
    const oosEndExclusive = w === k - 1 ? N : oosStart + oosBlockLen;
    const trainEndExclusive = oosStart;
    const trainStart = params.mode === 'ANCHORED' ? 0 : Math.max(0, trainEndExclusive - T);
    const trainEvalStart = trainStart + warmup;

    if (trainEndExclusive - trainEvalStart < MIN_TRAIN_BARS_AFTER_WARMUP) {
      return {
        ok: false,
        status: 'INSUFFICIENT_DATA',
        reason: `Fenster ${w + 1}: effektive Train-Länge nach Warm-up unter ${MIN_TRAIN_BARS_AFTER_WARMUP} Bars.`,
      };
    }
    if (oosEndExclusive - oosStart < MIN_OOS_BARS_PER_WINDOW) {
      return {
        ok: false,
        status: 'INSUFFICIENT_DATA',
        reason: `Fenster ${w + 1}: OOS-Länge unter ${MIN_OOS_BARS_PER_WINDOW} Bars.`,
      };
    }
    const oosWarmupStart = Math.max(0, oosStart - warmup);
    windows.push({
      windowIndex: w + 1,
      trainStart,
      trainEndExclusive,
      oosStart,
      oosEndExclusive,
      warmupBars: warmup,
      trainEvalStart,
      oosWarmupStart,
    });
  }

  return { ok: true, windows, mode: params.mode };
}

/**
 * Evaluates a candidate strictly on `fullCandles.slice(warmupStart, evalEndExclusive)` so future bars
 * beyond `evalEndExclusive` NEVER enter indicator enrichment or simulation. Warm-up bars feed indicators
 * only and generate zero graded trades; open positions at window end close with costs as FOLD_END.
 */
export function evaluateCandidateOnSlice(params: {
  fullCandles: OHLCVCandle[];
  warmupStart: number;
  evalStart: number;
  evalEndExclusive: number;
  strategy: StrategyDefinition;
  candidate: CandidateSpec;
  provider: DataProviderId;
  minTradesRequired: number;
  objectiveMetric: 'SHARPE' | 'PER';
}) {
  const { fullCandles, warmupStart, evalStart, evalEndExclusive, strategy, candidate, provider } = params;
  const boundedWarmupStart = Math.max(0, Math.min(warmupStart, evalStart));
  // Strict prefix cut: bars >= evalEndExclusive are physically absent!
  const windowSlice = fullCandles.slice(boundedWarmupStart, evalEndExclusive);
  const relativeEvalStart = Math.max(2, evalStart - boundedWarmupStart);

  const withParams = applyOptimizerParamsToStrategy(strategy, candidate.params);
  const withCosts = applyCostConfigToStrategy(withParams, candidate.costConfig);

  const sim = simulateStrategyDeterministic(windowSlice, withCosts, provider, strategy.symbol, {
    skipMonteCarlo: true,
    fastMode: true,
    evaluationStartIndex: relativeEvalStart,
    closeOpenAtEndAsFoldEnd: true,
    costOverride: {
      feePctPerSide: candidate.costConfig.feePctPerSide,
      slippageBpsPerSide: candidate.costConfig.slippageBpsPerSide,
      fundingBpsPer8h: candidate.costConfig.fundingBpsPer8h,
      instrumentType: candidate.costConfig.instrumentType,
    },
  });

  const tuple = scoreSimulationOutput(sim, params.minTradesRequired, params.objectiveMetric);
  return { sim, tuple, relativeEvalStart, windowSlice };
}

/**
 * Evaluates ONE frozen CandidateSpec across chronological holdout sub-windows WITHOUT re-optimization.
 * Every planned window stays in the denominator; unrounded metrics are preserved for the 70% Apply-Gate.
 */
export function evaluateFrozenCandidateOnHoldout(params: {
  fullClosedCandles: OHLCVCandle[];
  split: DevHoldoutSplit;
  candidate: CandidateSpec;
  strategy: StrategyDefinition;
  provider: DataProviderId;
  datasetQualityStatus: DatasetQualityStatus;
  holdoutState: HoldoutLifecycleState;
  minOosTrades: number;
  objectiveMetric: 'SHARPE' | 'PER';
  holdoutSubWindows?: number;
  warmupBars?: number;
  devTrainDiagnosticSharpe?: number;
  devTrainObjective?: number;
}): ValidationEvidence {
  const warmup = Math.max(2, Math.floor(params.warmupBars ?? DEFAULT_WARMUP_BARS));
  const holdoutLen = params.split.holdoutEndExclusive - params.split.holdoutStartIndex;
  const maxFeasibleWindows = Math.floor(holdoutLen / MIN_OOS_BARS_PER_WINDOW);
  const requestedWindows = Math.max(1, Math.floor(params.holdoutSubWindows ?? Math.min(4, Math.max(1, maxFeasibleWindows))));
  const evalKey = buildEvaluationKey(params.candidate, params.split.dataHash, params.split.splitId, OPTIMIZER_RULE_VERSION);

  if (holdoutLen < MIN_OOS_BARS_PER_WINDOW || Math.floor(holdoutLen / requestedWindows) < MIN_OOS_BARS_PER_WINDOW) {
    return {
      schemaVersion: OPTIMIZER_CONTRACT_VERSION,
      evaluationKey: evalKey,
      phase: 'FINAL_HOLDOUT',
      holdoutState: params.holdoutState,
      status: 'INSUFFICIENT_DATA',
      datasetQualityStatus: params.datasetQualityStatus,
      evaluatedStartUtc: params.split.holdoutStartUtc,
      evaluatedEndUtc: params.split.holdoutEndUtc,
      totalWindowsPlanned: requestedWindows,
      validWindowsCount: 0,
      requiredValidWindows: Math.ceil(0.7 * requestedWindows),
      pctValidWindowsExact: 0,
      avgOosSharpeExact: 0,
      avgOosObjectiveExact: 0,
      avgOverfitDeltaExact: 0,
      oosStabilityStdExact: 0,
      minOosTradesRequired: params.minOosTrades,
      windows: [],
      failureReason: `Holdout-Segment zu kurz (${holdoutLen} Bars für ${requestedWindows} Teilfenster; benötigt ≥${MIN_OOS_BARS_PER_WINDOW} Bars/Fenster).`,
      evaluatedAtUtc: new Date().toISOString(),
    };
  }

  const blockLen = Math.floor(holdoutLen / requestedWindows);
  const windows: TemporalWindowResult[] = [];
  let hasUnverifiable = false;
  const trainDiagSharpe = params.devTrainDiagnosticSharpe ?? 0;
  const trainObj = params.devTrainObjective ?? 0;

  for (let w = 0; w < requestedWindows; w++) {
    const oosStart = params.split.holdoutStartIndex + w * blockLen;
    const oosEndExclusive = w === requestedWindows - 1 ? params.split.holdoutEndExclusive : oosStart + blockLen;
    const warmupStart = Math.max(0, oosStart - warmup);

    const { tuple } = evaluateCandidateOnSlice({
      fullCandles: params.fullClosedCandles,
      warmupStart,
      evalStart: oosStart,
      evalEndExclusive: oosEndExclusive,
      strategy: params.strategy,
      candidate: params.candidate,
      provider: params.provider,
      minTradesRequired: params.minOosTrades,
      objectiveMetric: params.objectiveMetric,
    });

    if (tuple.status === 'UNVERIFIABLE') hasUnverifiable = true;

    const finite =
      Number.isFinite(tuple.diagnosticSharpe) &&
      Number.isFinite(tuple.objectiveScore) &&
      Number.isFinite(tuple.netReturnPct);

    let invalidReason: string | undefined;
    if (!finite) invalidReason = 'Nicht-endliche OOS-Metriken';
    else if (tuple.regularTrades < params.minOosTrades) {
      invalidReason = `Nur ${tuple.regularTrades}/${params.minOosTrades} reguläre Trades (${tuple.foldEndTrades} FOLD_END ausgeschlossen)`;
    } else if (tuple.netReturnPct <= 0) {
      invalidReason = `Nettorendite nach Kosten ≤ 0 (${tuple.netReturnPct.toFixed(2)}%)`;
    } else if (tuple.diagnosticSharpe <= 0) {
      invalidReason = `OOS-Sharpe ≤ 0 (${tuple.diagnosticSharpe.toFixed(3)})`;
    }

    const oosValid = !invalidReason;
    windows.push({
      windowIndex: w + 1,
      trainStartUtc: params.split.devStartUtc,
      trainEndUtc: params.split.devEndUtc,
      oosStartUtc: new Date(params.fullClosedCandles[oosStart].time).toISOString(),
      oosEndUtc: new Date(params.fullClosedCandles[oosEndExclusive - 1].time).toISOString(),
      warmupBars: oosStart - warmupStart,
      trainBars: params.split.devCandles.length,
      oosBars: oosEndExclusive - oosStart,
      trainObjective: trainObj,
      trainDiagnosticSharpe: trainDiagSharpe,
      oosObjective: tuple.objectiveScore,
      oosDiagnosticSharpe: tuple.diagnosticSharpe,
      oosNetReturnPct: tuple.netReturnPct,
      oosRegularTrades: tuple.regularTrades,
      oosFoldEndTrades: tuple.foldEndTrades,
      overfittingDelta: Number.isFinite(tuple.diagnosticSharpe) ? trainDiagSharpe - tuple.diagnosticSharpe : NaN,
      oosValid,
      invalidReason,
    });
  }

  const validWindowsCount = windows.filter((w) => w.oosValid).length;
  const requiredValidWindows = Math.ceil(0.7 * requestedWindows);
  const pctValidWindowsExact = (validWindowsCount / requestedWindows) * 100;

  const avgOosSharpeExact =
    windows.reduce((acc, w) => acc + w.oosDiagnosticSharpe, 0) / requestedWindows;
  const avgOosObjectiveExact =
    windows.reduce((acc, w) => acc + w.oosObjective, 0) / requestedWindows;
  const avgOverfitDeltaExact =
    windows.reduce((acc, w) => acc + w.overfittingDelta, 0) / requestedWindows;
  const variance =
    windows.length > 1
      ? windows.reduce((acc, w) => acc + Math.pow(w.oosDiagnosticSharpe - avgOosSharpeExact, 2), 0) /
        windows.length
      : 0;
  const oosStabilityStdExact = Math.sqrt(Math.max(0, variance));

  const status =
    hasUnverifiable || !Number.isFinite(avgOosSharpeExact)
      ? 'UNVERIFIABLE'
      : params.holdoutState === 'RETIRED'
      ? 'RETIRED'
      : validWindowsCount >= requiredValidWindows && avgOosSharpeExact > 0
      ? 'FEASIBLE'
      : 'INFEASIBLE';

  return {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    evaluationKey: evalKey,
    phase: 'FINAL_HOLDOUT',
    holdoutState: params.holdoutState,
    status,
    datasetQualityStatus: params.datasetQualityStatus,
    evaluatedStartUtc: params.split.holdoutStartUtc,
    evaluatedEndUtc: params.split.holdoutEndUtc,
    totalWindowsPlanned: requestedWindows,
    validWindowsCount,
    requiredValidWindows,
    pctValidWindowsExact,
    avgOosSharpeExact,
    avgOosObjectiveExact,
    avgOverfitDeltaExact,
    oosStabilityStdExact,
    minOosTradesRequired: params.minOosTrades,
    windows,
    failureReason: hasUnverifiable ? 'Technische/numerische Ungültigkeit in mindestens einem Holdout-Fenster.' : undefined,
    evaluatedAtUtc: new Date().toISOString(),
  };
}
