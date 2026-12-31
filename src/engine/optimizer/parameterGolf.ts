import type { DataProviderId, OHLCVCandle, OptimizerAlgorithmId, StrategyDefinition } from '../../types/terminal';
import {
  OPTIMIZER_CONTRACT_VERSION,
  OPTIMIZER_ENGINE_VERSION,
  OPTIMIZER_RULE_VERSION,
  validateExperimentManifest,
  type CandidateScoreTuple,
  type CostConfig,
  type ExperimentManifest,
  type MarketDatasetManifest,
  type OptimizerParamBoundV2,
  type OptimizerParamsMap,
  type ParameterGolfBudget,
  type ParameterGolfEntry,
  type ParameterGolfTrack,
  type WalkForwardMode,
} from '../../types/optimizerContracts';
import { applyCostConfigToStrategy } from '../backtest/costLedger';
import { applyOptimizerParamsToStrategy, simulateStrategyDeterministic } from '../quantStrategyEngine';
import {
  buildCandidateSpec,
  canonicalizeParams,
  computeParamDeviations,
  deterministicCanonicalHash,
  extractStrategyBaselineParams,
  ORDERED_PARAM_KEYS,
  validateBoundsV2,
} from './candidateModel';
import { compareCandidateTuples, scoreSimulationOutput } from './feasibilityOrder';
import { BO_HARD_EVAL_CAP, runLockedSearchAlgorithm } from './searchAlgorithms';
import {
  DEFAULT_WARMUP_BARS,
  evaluateCandidateOnSlice,
  planWalkForwardWindows,
} from './temporalValidation';

export const PARAMETER_GOLF_SEEDS: readonly number[] = [42, 101, 202];

export const PARAMETER_GOLF_DEFAULT_BUDGET: ParameterGolfBudget = {
  maxRealEvaluations: 2_000,
  maxWallClockSec: 300,
  reservedValidationEvals: 200,
  workersCount: 1,
  seeds: [...PARAMETER_GOLF_SEEDS],
  perAlgoSearchBudget: 120,
};

export function getTrackMaxDeviations(track: ParameterGolfTrack): number {
  return track === 'COMPACT_3' ? 3 : 6;
}

export function validateParameterGolfMatrix(params: {
  budget: ParameterGolfBudget;
  algorithms: OptimizerAlgorithmId[];
  track: ParameterGolfTrack;
  bounds: OptimizerParamBoundV2[];
  devWfWindows: number;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const { budget, algorithms, bounds, devWfWindows } = params;
  const boundsCheck = validateBoundsV2(bounds);
  if (!boundsCheck.valid) errors.push(...boundsCheck.errors);

  if (algorithms.length === 0) errors.push('Mindestens ein Suchalgorithmus erforderlich.');
  if (budget.seeds.length === 0) errors.push('Mindestens ein deterministischer Seed erforderlich.');
  if (budget.maxRealEvaluations < 10) errors.push('maxRealEvaluations muss mindestens 10 betragen.');
  if (budget.maxWallClockSec < 5) errors.push('maxWallClockSec muss mindestens 5 Sekunden betragen.');
  if (budget.perAlgoSearchBudget < 1) errors.push('perAlgoSearchBudget muss mindestens 1 betragen.');
  if (budget.reservedValidationEvals < algorithms.length * budget.seeds.length) {
    errors.push(
      `Reserviertes Validierungsbudget (${budget.reservedValidationEvals}) reicht nicht für ${algorithms.length * budget.seeds.length} Einreichungen.`
    );
  }

  const totalSearchPlanned = algorithms.length * budget.seeds.length * budget.perAlgoSearchBudget;
  const totalPlanned = totalSearchPlanned + budget.reservedValidationEvals;
  if (totalPlanned > budget.maxRealEvaluations) {
    errors.push(
      `Matrix-Budget ungültig: ${algorithms.length} Algos × ${budget.seeds.length} Seeds × ${budget.perAlgoSearchBudget} Evals + ${budget.reservedValidationEvals} Validierung = ${totalPlanned} > Globalbudget ${budget.maxRealEvaluations}.`
    );
  }
  const minWfNeeded = algorithms.length * budget.seeds.length * Math.max(1, devWfWindows);
  if (budget.reservedValidationEvals < minWfNeeded) {
    errors.push(
      `Reserviertes Validierungsbudget (${budget.reservedValidationEvals}) reicht nicht für ${minWfNeeded} geplante Dev-WF-Auswertungen.`
    );
  }
  return { valid: errors.length === 0, errors };
}

export function sortGolfLeaderboard(entries: ParameterGolfEntry[]): ParameterGolfEntry[] {
  return [...entries].sort((a, b) => {
    if (a.devScore.feasible !== b.devScore.feasible) return a.devScore.feasible ? -1 : 1;
    if (a.devWfPassed !== b.devWfPassed) return a.devWfPassed ? -1 : 1;
    const tupleCmp = compareCandidateTuples(b.devScore, a.devScore);
    if (tupleCmp !== 0) return tupleCmp;
    if (a.candidate.deviationCount !== b.candidate.deviationCount) {
      return a.candidate.deviationCount - b.candidate.deviationCount;
    }
    return a.realEvaluationsUsed - b.realEvaluationsUsed;
  });
}

export function areManifestsLeaderboardCompatible(a: ExperimentManifest, b: ExperimentManifest): boolean {
  return (
    a.track === b.track &&
    a.datasetManifest.dataHash === b.datasetManifest.dataHash &&
    a.splitId === b.splitId &&
    a.costConfig.costHash === b.costConfig.costHash &&
    a.ruleVersion === b.ruleVersion &&
    a.fitnessMetric === b.fitnessMetric &&
    a.budget.maxRealEvaluations === b.budget.maxRealEvaluations &&
    JSON.stringify(a.budget.seeds) === JSON.stringify(b.budget.seeds)
  );
}

/**
 * Runs a budgeted, reproducible Parameter-Golf experiment strictly on DEVELOPMENT candles (80% split).
 * Holdout candles are physically excluded from this function so dev search/leaderboard can never leak holdout data.
 */
export async function runParameterGolfExperiment(params: {
  devCandles: OHLCVCandle[];
  holdoutBarsCount: number;
  splitId: string;
  datasetManifest: MarketDatasetManifest;
  strategy: StrategyDefinition;
  provider: DataProviderId;
  costConfig: CostConfig;
  bounds: OptimizerParamBoundV2[];
  track: ParameterGolfTrack;
  algorithms: OptimizerAlgorithmId[];
  fitnessMetric: 'SHARPE' | 'PER';
  walkForwardMode: WalkForwardMode;
  devWfWindows: number;
  trainRatio: number;
  minTotalTrades: number;
  minOosTrades: number;
  budget: ParameterGolfBudget;
  shouldAbort?: () => boolean;
  onProgress?: (info: { stage: string; pct: number; realEvaluations: number; cacheHits: number }) => void;
  yieldFn?: () => Promise<void>;
}): Promise<ExperimentManifest> {
  const matrixCheck = validateParameterGolfMatrix({
    budget: params.budget,
    algorithms: params.algorithms,
    track: params.track,
    bounds: params.bounds,
    devWfWindows: params.devWfWindows,
  });
  if (!matrixCheck.valid) {
    throw new Error(`Parameter-Golf Konfiguration abgelehnt: ${matrixCheck.errors.join(' | ')}`);
  }

  const startedMs = Date.now();
  const deadlineMs = startedMs + params.budget.maxWallClockSec * 1000;
  const maxDeviations = getTrackMaxDeviations(params.track);
  const baselineParams = canonicalizeParams(extractStrategyBaselineParams(params.strategy), params.bounds);
  const baselineCandidate = buildCandidateSpec({
    params: baselineParams,
    baselineParams,
    strategy: params.strategy,
    instrumentType: params.costConfig.instrumentType,
    costConfig: params.costConfig,
  });

  const searchBudgetCap = params.budget.maxRealEvaluations - params.budget.reservedValidationEvals;
  let realSearchEvals = 0;
  let realValidationEvals = 0;
  let cacheHits = 0;
  let incompleteReason: string | undefined;

  const evalCache = new Map<string, CandidateScoreTuple>();
  const runLog: string[] = [
    `Start Track=${params.track} (max ${maxDeviations} Abweichungen) · Globalbudget=${params.budget.maxRealEvaluations} (Suche≤${searchBudgetCap}, Validierung=${params.budget.reservedValidationEvals}) · Seeds=[${params.budget.seeds.join(',')}]`,
  ];

  const isTimedOut = () => Date.now() >= deadlineMs;
  const isStopped = () => {
    if (params.shouldAbort?.()) {
      incompleteReason = 'Manuell durch Nutzer abgebrochen';
      return true;
    }
    if (isTimedOut()) {
      incompleteReason = `Globales Zeitbudget (${params.budget.maxWallClockSec}s) erreicht`;
      return true;
    }
    return false;
  };

  const evaluateDevCandidate = (pMap: OptimizerParamsMap): CandidateScoreTuple => {
    const { deviationCount } = computeParamDeviations(pMap, baselineParams);
    const paramKey = ORDERED_PARAM_KEYS.map((k) => `${k}=${pMap[k].toFixed(4)}`).join('&');
    const cached = evalCache.get(paramKey);
    if (cached) {
      cacheHits++;
      return cached;
    }
    realSearchEvals++;
    const withParams = applyOptimizerParamsToStrategy(params.strategy, pMap);
    const withCosts = applyCostConfigToStrategy(withParams, params.costConfig);
    const sim = simulateStrategyDeterministic(
      params.devCandles,
      withCosts,
      params.provider,
      params.strategy.symbol,
      {
        skipMonteCarlo: true,
        fastMode: true,
        evaluationStartIndex: Math.min(DEFAULT_WARMUP_BARS, Math.max(2, Math.floor(params.devCandles.length * 0.1))),
        closeOpenAtEndAsFoldEnd: true,
        costOverride: {
          feePctPerSide: params.costConfig.feePctPerSide,
          slippageBpsPerSide: params.costConfig.slippageBpsPerSide,
          fundingBpsPer8h: params.costConfig.fundingBpsPer8h,
          instrumentType: params.costConfig.instrumentType,
        },
      }
    );
    let tuple = scoreSimulationOutput(sim, params.minTotalTrades, params.fitnessMetric);
    if (deviationCount > maxDeviations) {
      tuple = {
        ...tuple,
        feasible: false,
        status: 'INFEASIBLE',
        feasibilityProgress: 0,
        errorReason: `Komplexitätsgrenze ${params.track} (${maxDeviations}) überschritten: ${deviationCount} Abweichungen.`,
      };
    }
    evalCache.set(paramKey, tuple);
    return tuple;
  };

  const wfPlan = planWalkForwardWindows({
    devBarsCount: params.devCandles.length,
    trainRatio: params.trainRatio,
    kWindows: params.devWfWindows,
    mode: params.walkForwardMode,
    warmupBars: DEFAULT_WARMUP_BARS,
  });
  if (wfPlan.ok === false && 'reason' in wfPlan) {
    runLog.push(`Dev-WF Hinweis: ${wfPlan.reason}`);
  }

  const entries: ParameterGolfEntry[] = [];
  const totalSlots = params.algorithms.length * params.budget.seeds.length;
  let completedSlots = 0;

  for (const algo of params.algorithms) {
    for (const seed of params.budget.seeds) {
      if (isStopped()) break;
      if (params.yieldFn) await params.yieldFn();
      if (isStopped()) break;

      const evalsBefore = realSearchEvals;
      const hitsBefore = cacheHits;
      const outcome = runLockedSearchAlgorithm({
        algorithm: algo,
        allBounds: params.bounds,
        baselineParams,
        algoBudget: params.budget.perAlgoSearchBudget,
        seed,
        ctx: {
          evaluateParams: evaluateDevCandidate,
          canConsumeEval: () => realSearchEvals < searchBudgetCap && !isTimedOut(),
          shouldAbort: () => isStopped(),
        },
      });

      if (outcome.aborted) {
        incompleteReason = incompleteReason || `Abgebrochen während ${algo} (Seed ${seed})`;
        runLog.push(`STOP während ${algo} Seed ${seed} nach ${outcome.realEvalsAttempted} Auswertungen.`);
        break;
      }

      const candSpec = buildCandidateSpec({
        params: outcome.bestParams,
        baselineParams,
        strategy: params.strategy,
        instrumentType: params.costConfig.instrumentType,
        costConfig: params.costConfig,
      });

      // Validate on Dev-WF using ONLY the reserved validation budget
      let devWfPassed = false;
      let devWfPctValidExact = 0;
      let devWfAvgOosSharpeExact = 0;

      if (wfPlan.ok && !isStopped()) {
        let validWins = 0;
        let sharpeSum = 0;
        let executedWins = 0;
        for (const w of wfPlan.windows) {
          if (realValidationEvals >= params.budget.reservedValidationEvals || isStopped()) break;
          realValidationEvals++;
          const { tuple } = evaluateCandidateOnSlice({
            fullCandles: params.devCandles,
            warmupStart: w.oosWarmupStart,
            evalStart: w.oosStart,
            evalEndExclusive: w.oosEndExclusive,
            strategy: params.strategy,
            candidate: candSpec,
            provider: params.provider,
            minTradesRequired: params.minOosTrades,
            objectiveMetric: params.fitnessMetric,
          });
          executedWins++;
          const winValid =
            tuple.status !== 'UNVERIFIABLE' &&
            tuple.regularTrades >= params.minOosTrades &&
            tuple.netReturnPct > 0 &&
            tuple.diagnosticSharpe > 0;
          if (winValid) validWins++;
          sharpeSum += Number.isFinite(tuple.diagnosticSharpe) ? tuple.diagnosticSharpe : 0;
        }
        const denom = wfPlan.windows.length;
        devWfPctValidExact = denom > 0 ? (validWins / denom) * 100 : 0;
        devWfAvgOosSharpeExact = denom > 0 && executedWins === denom ? sharpeSum / denom : 0;
        devWfPassed = validWins >= Math.ceil(0.7 * denom) && devWfAvgOosSharpeExact > 0;
      }

      const entryId = deterministicCanonicalHash(
        `${params.splitId}|${algo}|${seed}|${candSpec.candidateId}`,
        'golf'
      );
      entries.push({
        entryId,
        algorithm: algo,
        seed,
        candidate: candSpec,
        devScore: outcome.bestTuple,
        devWfPassed,
        devWfPctValidExact,
        devWfAvgOosSharpeExact,
        realEvaluationsUsed: realSearchEvals - evalsBefore,
        cacheHits: cacheHits - hitsBefore,
        elapsedMs: outcome.elapsedMs,
        status: outcome.bestTuple.feasible ? 'DEVELOPMENT_ONLY' : 'INFEASIBLE',
      });

      completedSlots++;
      params.onProgress?.({
        stage: `Parameter Golf ${algo} (Seed ${seed}) abgeschlossen`,
        pct: Math.round((completedSlots / totalSlots) * 100),
        realEvaluations: realSearchEvals + realValidationEvals,
        cacheHits,
      });
    }
    if (incompleteReason) break;
  }

  const sortedEntries = sortGolfLeaderboard(entries);
  const totalReal = realSearchEvals + realValidationEvals;
  const status: 'COMPLETED' | 'INCOMPLETE' =
    incompleteReason || completedSlots < totalSlots ? 'INCOMPLETE' : 'COMPLETED';

  const manifestId = deterministicCanonicalHash(
    `${params.datasetManifest.dataHash}|${params.splitId}|${params.track}|${params.costConfig.costHash}|${sortedEntries[0]?.candidate.candidateId ?? 'none'}|${status}`,
    'exp'
  );

  return {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    manifestId,
    createdAtUtc: new Date().toISOString(),
    mode: 'PARAMETER_GOLF',
    track: params.track,
    status,
    incompleteReason,
    engineVersion: OPTIMIZER_ENGINE_VERSION,
    ruleVersion: OPTIMIZER_RULE_VERSION,
    datasetManifest: params.datasetManifest,
    splitId: params.splitId,
    devBarsCount: params.devCandles.length,
    holdoutBarsCount: params.holdoutBarsCount,
    baselineCandidate,
    costConfig: params.costConfig,
    fitnessMetric: params.fitnessMetric,
    walkForwardMode: params.walkForwardMode,
    minTotalTrades: params.minTotalTrades,
    minOosTrades: params.minOosTrades,
    budget: params.budget,
    totalRealEvaluations: totalReal,
    totalCacheHits: cacheHits,
    totalElapsedMs: Math.max(1, Date.now() - startedMs),
    runtimeMeta: {
      platform: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 64) : `node-${process.version}`,
      boEvalCap: BO_HARD_EVAL_CAP,
      algorithmsRun: [...params.algorithms],
    },
    entries: sortedEntries,
    runLog,
  };
}

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function exportExperimentManifestJson(manifest: ExperimentManifest): string {
  const check = validateExperimentManifest(manifest);
  if (!check.valid) {
    throw new Error(`Manifest-Export abgelehnt: ${check.errors.join('; ')}`);
  }
  return JSON.stringify(manifest, null, 2);
}

export function importExperimentManifestJson(rawJson: string): ExperimentManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Ungültiges JSON-Format beim Manifest-Import.');
  }
  const check = validateExperimentManifest(parsed);
  if (!check.valid) {
    throw new Error(`Manifest-Import abgelehnt: ${check.errors.join('; ')}`);
  }
  return parsed as ExperimentManifest;
}

export function exportExperimentManifestCsv(manifest: ExperimentManifest): string {
  const headers = [
    'rank',
    'manifestId',
    'track',
    'status',
    'algorithm',
    'seed',
    'candidateId',
    'feasible',
    'devWfPassed',
    'objectiveScore',
    'diagnosticSharpe',
    'netReturnPct',
    'regularTrades',
    'deviationCount',
    'realEvaluationsUsed',
    'cacheHits',
  ];
  const lines = [headers.join(',')];
  manifest.entries.forEach((e, idx) => {
    lines.push(
      [
        idx + 1,
        manifest.manifestId,
        manifest.track,
        manifest.status,
        e.algorithm,
        e.seed,
        e.candidate.candidateId,
        e.devScore.feasible,
        e.devWfPassed,
        Number.isFinite(e.devScore.objectiveScore) ? e.devScore.objectiveScore.toFixed(4) : 'NaN',
        Number.isFinite(e.devScore.diagnosticSharpe) ? e.devScore.diagnosticSharpe.toFixed(4) : 'NaN',
        Number.isFinite(e.devScore.netReturnPct) ? e.devScore.netReturnPct.toFixed(2) : 'NaN',
        e.devScore.regularTrades,
        e.candidate.deviationCount,
        e.realEvaluationsUsed,
        e.cacheHits,
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  });
  return lines.join('\n');
}
