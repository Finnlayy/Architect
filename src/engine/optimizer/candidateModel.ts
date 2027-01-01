import type { OptimizerParamKey, StrategyDefinition, TimeframeId } from '../../types/terminal';
import {
  OPTIMIZER_CONTRACT_VERSION,
  OPTIMIZER_ENGINE_VERSION,
  OPTIMIZER_RULE_VERSION,
  type CandidateSpec,
  type CostConfig,
  type EvaluationKey,
  type InstrumentMarketType,
  type OptimizerParamBoundV2,
  type OptimizerParamsMap,
} from '../../types/optimizerContracts';

export const ORDERED_PARAM_KEYS: readonly OptimizerParamKey[] = [
  'slAtrMult',
  'tpRMultiple',
  'minConfidenceScore',
  'volumeMultiplier',
  'rsiFastPeriod',
  'atrMinPct',
];

export function deterministicCanonicalHash(input: string, prefix = 'id'): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x27d4eb2d;
  let h3 = 0x165667b1;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
    h3 = Math.imul(h3 ^ ((h1 >>> 16) & 0xff), 0xc2b2ae35);
  }
  const hex =
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    (h3 >>> 0).toString(16).padStart(8, '0');
  return `${prefix}_${hex}`;
}

export function extractStrategyBaselineParams(strategy: StrategyDefinition): OptimizerParamsMap {
  return {
    slAtrMult: Number(strategy.slAtrMult ?? 1.5),
    tpRMultiple: Number(strategy.tpRMultiple ?? 2.6),
    minConfidenceScore: Number(strategy.advanced?.minConfidenceScore ?? 5),
    volumeMultiplier: Number(strategy.advanced?.volumeMultiplier ?? 1.2),
    rsiFastPeriod: Number(strategy.advanced?.rsiFastPeriod ?? 7),
    atrMinPct: Number(strategy.advanced?.atrMinPct ?? 0.15),
  };
}

export function buildDefaultOptimizerBoundsV2(strategy: StrategyDefinition): OptimizerParamBoundV2[] {
  const base = extractStrategyBaselineParams(strategy);
  return [
    { key: 'slAtrMult', label: 'SL ATR Mult', min: 0.6, max: 3.2, step: 0.1, defaultValue: base.slAtrMult, locked: false, fixedValue: base.slAtrMult },
    { key: 'tpRMultiple', label: 'TP R-Multiple', min: 1.2, max: 5.5, step: 0.2, defaultValue: base.tpRMultiple, locked: false, fixedValue: base.tpRMultiple },
    { key: 'minConfidenceScore', label: 'Min Confidence', min: 3, max: 6, step: 1, defaultValue: Math.min(6, Math.max(3, Math.round(base.minConfidenceScore))), locked: false, fixedValue: Math.min(6, Math.max(3, Math.round(base.minConfidenceScore))) },
    { key: 'volumeMultiplier', label: 'Vol Multiplier', min: 1.0, max: 2.4, step: 0.1, defaultValue: base.volumeMultiplier, locked: false, fixedValue: base.volumeMultiplier },
    { key: 'rsiFastPeriod', label: 'Fast RSI Len', min: 4, max: 14, step: 1, defaultValue: base.rsiFastPeriod, locked: false, fixedValue: base.rsiFastPeriod },
    { key: 'atrMinPct', label: 'Min ATR %', min: 0.05, max: 0.55, step: 0.05, defaultValue: base.atrMinPct, locked: false, fixedValue: base.atrMinPct },
  ];
}

/**
 * Editable 3D search preset (not a robustness guarantee): unlocks SL, TP, MinConfidence and locks the other 3 filters
 * at the strategy's current values so they remain visible and explicit.
 */
export function buildCompact3DBoundsPreset(strategy: StrategyDefinition): OptimizerParamBoundV2[] {
  const active = new Set<OptimizerParamKey>(['slAtrMult', 'tpRMultiple', 'minConfidenceScore']);
  return buildDefaultOptimizerBoundsV2(strategy).map((b) => ({
    ...b,
    locked: !active.has(b.key),
    fixedValue: b.defaultValue,
  }));
}

export function validateBoundsV2(bounds: OptimizerParamBoundV2[]): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!Array.isArray(bounds) || bounds.length === 0) {
    return { valid: false, errors: ['Mindestens eine Parameterdefinition erforderlich.'] };
  }
  const seen = new Set<string>();
  for (const b of bounds) {
    if (seen.has(b.key)) errors.push(`Doppelter Parameter-Key: ${b.key}`);
    seen.add(b.key);
    if (!Number.isFinite(b.min) || !Number.isFinite(b.max) || !Number.isFinite(b.step)) {
      errors.push(`${b.key}: min, max und step müssen endlich sein.`);
      continue;
    }
    if (b.step <= 0) errors.push(`${b.key}: step muss > 0 sein.`);
    if (b.min > b.max) errors.push(`${b.key}: min (${b.min}) darf nicht größer als max (${b.max}) sein.`);
    if (b.locked) {
      const fv = b.fixedValue ?? b.defaultValue;
      if (!Number.isFinite(fv)) {
        errors.push(`${b.key}: fixedValue muss endlich sein.`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function snapValueToBound(val: number, bound: OptimizerParamBoundV2): number {
  if (!Number.isFinite(val)) return bound.defaultValue;
  const clamped = Math.min(bound.max, Math.max(bound.min, val));
  const steps = Math.round((clamped - bound.min) / bound.step);
  const snapped = Math.min(bound.max, Math.max(bound.min, bound.min + steps * bound.step));
  return Number(snapped.toFixed(4));
}

export function getActiveBounds(bounds: OptimizerParamBoundV2[]): OptimizerParamBoundV2[] {
  return bounds.filter((b) => !b.locked);
}

export function reconstructParamsFromActiveVector(
  activeVec: number[],
  allBounds: OptimizerParamBoundV2[],
  fallbackParams?: Partial<OptimizerParamsMap>
): OptimizerParamsMap {
  const out: Partial<OptimizerParamsMap> = {};
  let activeIdx = 0;
  for (const b of allBounds) {
    if (b.locked) {
      const fixedVal = b.fixedValue ?? fallbackParams?.[b.key] ?? b.defaultValue;
      out[b.key] = Number(Number(fixedVal).toFixed(4));
    } else {
      const raw = activeVec[activeIdx] ?? fallbackParams?.[b.key] ?? b.defaultValue;
      out[b.key] = snapValueToBound(raw, b);
      activeIdx++;
    }
  }
  for (const k of ORDERED_PARAM_KEYS) {
    if (out[k] === undefined) {
      out[k] = Number((fallbackParams?.[k] ?? 1).toFixed(4));
    }
  }
  return out as OptimizerParamsMap;
}

export function canonicalizeParams(
  rawParams: Partial<OptimizerParamsMap>,
  bounds: OptimizerParamBoundV2[]
): OptimizerParamsMap {
  const byKey = new Map(bounds.map((b) => [b.key, b]));
  const result: Partial<OptimizerParamsMap> = {};
  for (const k of ORDERED_PARAM_KEYS) {
    const b = byKey.get(k);
    if (!b) {
      result[k] = Number((rawParams[k] ?? 1).toFixed(4));
    } else if (b.locked) {
      result[k] = Number((b.fixedValue ?? b.defaultValue).toFixed(4));
    } else {
      result[k] = snapValueToBound(rawParams[k] ?? b.defaultValue, b);
    }
  }
  return result as OptimizerParamsMap;
}

export function computeParamDeviations(
  params: OptimizerParamsMap,
  baseline: OptimizerParamsMap
): { deviationCount: number; deviatingKeys: OptimizerParamKey[] } {
  const deviatingKeys: OptimizerParamKey[] = [];
  for (const k of ORDERED_PARAM_KEYS) {
    if (Math.abs((params[k] ?? 0) - (baseline[k] ?? 0)) > 1e-6) {
      deviatingKeys.push(k);
    }
  }
  return { deviationCount: deviatingKeys.length, deviatingKeys };
}

export function computeCandidateId(input: {
  params: OptimizerParamsMap;
  symbol: string;
  instrumentType: InstrumentMarketType;
  timeframe: TimeframeId;
  engineVersion: string;
  strategyTemplate: string;
  costHash: string;
}): string {
  const canonicalParams = ORDERED_PARAM_KEYS.map((k) => `${k}=${Number(input.params[k]).toFixed(4)}`).join('&');
  const payload = [
    OPTIMIZER_CONTRACT_VERSION,
    input.engineVersion,
    input.strategyTemplate,
    input.symbol.toUpperCase(),
    input.instrumentType,
    input.timeframe,
    input.costHash,
    canonicalParams,
  ].join('|');
  return deterministicCanonicalHash(payload, 'cand');
}

export function buildCandidateSpec(input: {
  params: OptimizerParamsMap;
  baselineParams: OptimizerParamsMap;
  strategy: StrategyDefinition;
  instrumentType: InstrumentMarketType;
  costConfig: CostConfig;
  engineVersion?: string;
}): CandidateSpec {
  const engineVersion = input.engineVersion ?? OPTIMIZER_ENGINE_VERSION;
  const baselineCandidateId = computeCandidateId({
    params: input.baselineParams,
    symbol: input.strategy.symbol,
    instrumentType: input.instrumentType,
    timeframe: input.strategy.timeframe,
    engineVersion,
    strategyTemplate: input.strategy.templateType,
    costHash: input.costConfig.costHash,
  });
  const candidateId = computeCandidateId({
    params: input.params,
    symbol: input.strategy.symbol,
    instrumentType: input.instrumentType,
    timeframe: input.strategy.timeframe,
    engineVersion,
    strategyTemplate: input.strategy.templateType,
    costHash: input.costConfig.costHash,
  });
  const { deviationCount, deviatingKeys } = computeParamDeviations(input.params, input.baselineParams);
  return {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    candidateId,
    params: { ...input.params },
    baselineCandidateId,
    baselineParams: { ...input.baselineParams },
    deviationCount,
    deviatingKeys,
    symbol: input.strategy.symbol,
    instrumentType: input.instrumentType,
    timeframe: input.strategy.timeframe,
    engineVersion,
    strategyId: input.strategy.id,
    strategyTemplate: input.strategy.templateType,
    costConfig: input.costConfig,
  };
}

export function buildEvaluationKey(
  candidate: CandidateSpec,
  dataHash: string,
  splitId: string,
  ruleVersion = OPTIMIZER_RULE_VERSION
): EvaluationKey {
  return {
    candidateId: candidate.candidateId,
    dataHash,
    splitId,
    ruleVersion,
    costHash: candidate.costConfig.costHash,
  };
}

export interface AutoMinTradesRecommendation {
  isHeuristicSuggestion: true;
  minTotalTrades: number;
  minOosTrades: number;
  feasibleDataLength: boolean;
  devBars: number;
  holdoutBars: number;
  oosBarsPerWindow: number;
  note: string;
}

/**
 * Heuristic baseline curve: 20 total trades at 720 bars scaling smoothly to 150 at 15,000 bars,
 * and 8 to 30 regular trades per OOS window, re-checked against actual available dev/holdout bars.
 */
export function computeAutoMinTrades(params: {
  totalClosedBars: number;
  timeframe: TimeframeId;
  trainRatio: number;
  wfWindows: number;
  warmupBars: number;
}): AutoMinTradesRecommendation {
  const total = Math.max(0, Math.floor(params.totalClosedBars));
  const devBars = Math.floor(total * 0.8);
  const holdoutBars = total - devBars;
  const k = Math.max(1, Math.floor(params.wfWindows));
  const r = Math.min(0.85, Math.max(0.4, params.trainRatio));
  const trainLen = Math.floor(devBars * r);
  const oosBarsPerWindow = Math.floor(Math.max(0, devBars - trainLen) / k);
  const minRequiredTrain = params.warmupBars + 80;
  const feasibleDataLength = trainLen >= minRequiredTrain && oosBarsPerWindow >= 40 && holdoutBars >= 40;

  const progress = Math.min(1, Math.max(0, (total - 720) / (15_000 - 720)));
  const minTotalTrades = Math.round(20 + progress * (150 - 20));
  const oosProgress = Math.min(1, Math.max(0, (oosBarsPerWindow - 40) / (800 - 40)));
  const minOosTrades = Math.round(8 + oosProgress * (30 - 8));

  return {
    isHeuristicSuggestion: true,
    minTotalTrades,
    minOosTrades,
    feasibleDataLength,
    devBars,
    holdoutBars,
    oosBarsPerWindow,
    note: feasibleDataLength
      ? `Heuristischer Auto-Vorschlag (${total} Bars, ${params.timeframe}): ≥${minTotalTrades} Gesamt-Trades, ≥${minOosTrades} reguläre Trades/OOS-Fenster.`
      : `Datenbasis zu kurz (${total} Bars → Train ${trainLen} / OOS ${oosBarsPerWindow} Bars/Fenster; benötigt ≥${minRequiredTrain} Train & ≥40 OOS).`,
  };
}
