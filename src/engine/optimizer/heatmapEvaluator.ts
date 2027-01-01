import type { DataProviderId, OHLCVCandle, StrategyDefinition } from '../../types/terminal';
import type {
  CandidateScoreTuple,
  CandidateSpec,
  CostConfig,
  InstrumentMarketType,
  OptimizerParamBoundV2,
  OptimizerParamsMap,
} from '../../types/optimizerContracts';
import { applyCostConfigToStrategy } from '../backtest/costLedger';
import { applyOptimizerParamsToStrategy, simulateStrategyDeterministic } from '../quantStrategyEngine';
import { buildCandidateSpec, canonicalizeParams, snapValueToBound } from './candidateModel';
import { scoreSimulationOutput } from './feasibilityOrder';

export interface HardenedHeatmapCell {
  slAtrMult: number;
  tpRMultiple: number;
  candidate: CandidateSpec;
  score: CandidateScoreTuple;
  sharpe: number | null;
  objectiveScore: number | null;
  netReturnPct: number | null;
  perPct: number | null;
  regularTrades: number;
  foldEndTrades: number;
  feasible: boolean;
}

export interface HardenedHeatmapResult {
  slValues: number[];
  tpValues: number[];
  slLocked: boolean;
  tpLocked: boolean;
  cells: HardenedHeatmapCell[];
  realEvaluationsUsed: number;
}

function buildAxisValues(bound: OptimizerParamBoundV2, stepsCount: number): number[] {
  if (bound.locked) {
    return [Number((bound.fixedValue ?? bound.defaultValue).toFixed(4))];
  }
  const values: number[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < stepsCount; i++) {
    const raw =
      stepsCount > 1
        ? bound.min + (i / (stepsCount - 1)) * (bound.max - bound.min)
        : bound.defaultValue;
    const snapped = snapValueToBound(raw, bound);
    if (!seen.has(snapped)) {
      seen.add(snapped);
      values.push(snapped);
    }
  }
  return values.length > 0 ? values : [bound.defaultValue];
}

/**
 * Evaluates SL x TP sensitivity heatmap where:
 * - Every cell is an independent canonical CandidateSpec
 * - Locked SL or TP dimensions are NOT swept (only their fixedValue is evaluated)
 * - Infeasible / non-finite cells preserve `null` metrics instead of faking 0 or success
 */
export function evaluateLockedHeatmap(params: {
  devCandles: OHLCVCandle[];
  strategy: StrategyDefinition;
  provider: DataProviderId;
  instrumentType: InstrumentMarketType;
  costConfig: CostConfig;
  bounds: OptimizerParamBoundV2[];
  anchorParams: OptimizerParamsMap;
  baselineParams: OptimizerParamsMap;
  minTradesRequired: number;
  objectiveMetric: 'SHARPE' | 'PER';
  slSteps?: number;
  tpSteps?: number;
  canConsumeEval?: () => boolean;
  onEvalConsumed?: () => void;
}): HardenedHeatmapResult {
  const slBound = params.bounds.find((b) => b.key === 'slAtrMult')!;
  const tpBound = params.bounds.find((b) => b.key === 'tpRMultiple')!;
  const slValues = buildAxisValues(slBound, params.slSteps ?? 8);
  const tpValues = buildAxisValues(tpBound, params.tpSteps ?? 9);
  const cells: HardenedHeatmapCell[] = [];
  let realEvaluationsUsed = 0;

  for (const slVal of slValues) {
    for (const tpVal of tpValues) {
      if (params.canConsumeEval && !params.canConsumeEval()) break;
      const merged = canonicalizeParams(
        {
          ...params.anchorParams,
          slAtrMult: slBound.locked ? (slBound.fixedValue ?? slBound.defaultValue) : slVal,
          tpRMultiple: tpBound.locked ? (tpBound.fixedValue ?? tpBound.defaultValue) : tpVal,
        },
        params.bounds
      );

      const candidate = buildCandidateSpec({
        params: merged,
        baselineParams: params.baselineParams,
        strategy: params.strategy,
        instrumentType: params.instrumentType,
        costConfig: params.costConfig,
      });

      const withParams = applyOptimizerParamsToStrategy(params.strategy, candidate.params);
      const withCosts = applyCostConfigToStrategy(withParams, params.costConfig);
      const sim = simulateStrategyDeterministic(
        params.devCandles,
        withCosts,
        params.provider,
        params.strategy.symbol,
        {
          skipMonteCarlo: true,
          fastMode: true,
          closeOpenAtEndAsFoldEnd: true,
          costOverride: {
            feePctPerSide: params.costConfig.feePctPerSide,
            slippageBpsPerSide: params.costConfig.slippageBpsPerSide,
            fundingBpsPer8h: params.costConfig.fundingBpsPer8h,
            instrumentType: params.costConfig.instrumentType,
          },
        }
      );

      realEvaluationsUsed++;
      params.onEvalConsumed?.();

      const score = scoreSimulationOutput(sim, params.minTradesRequired, params.objectiveMetric);
      const finite = score.status !== 'UNVERIFIABLE';
      cells.push({
        slAtrMult: candidate.params.slAtrMult,
        tpRMultiple: candidate.params.tpRMultiple,
        candidate,
        score,
        sharpe: score.feasible && finite ? score.diagnosticSharpe : null,
        objectiveScore: score.feasible && finite ? score.objectiveScore : null,
        netReturnPct: finite ? score.netReturnPct : null,
        perPct: finite ? score.perPct : null,
        regularTrades: score.regularTrades,
        foldEndTrades: score.foldEndTrades,
        feasible: score.feasible,
      });
    }
  }

  return {
    slValues,
    tpValues,
    slLocked: Boolean(slBound.locked),
    tpLocked: Boolean(tpBound.locked),
    cells,
    realEvaluationsUsed,
  };
}
