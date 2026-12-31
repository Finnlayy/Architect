import type { DataProviderId, OptimizerAlgorithmId, OptimizerParamKey, OptimizerParamSpaceBound, TimeframeId } from './terminal';

export const OPTIMIZER_CONTRACT_VERSION = 2;
export const OPTIMIZER_ENGINE_VERSION = 'omega-quant-v2.0.0';
export const OPTIMIZER_RULE_VERSION = 'wf-holdout-70-v2';

export type InstrumentMarketType = 'SPOT' | 'PERP';

export type DatasetQualityStatus =
  | 'VERIFIED_EXCHANGE'
  | 'PROXY_DATASET'
  | 'USER_IMPORT'
  | 'UNSUPPORTED_INSTRUMENT';

export interface DatasetGapEntry {
  fromTimeUtc: string;
  toTimeUtc: string;
  missingBars: number;
}

export interface MarketDatasetManifest {
  schemaVersion: number;
  datasetId: string;
  dataHash: string;
  provider: DataProviderId | 'USER_CSV';
  venue: string;
  instrumentType: InstrumentMarketType;
  canonicalSymbol: string;
  requestedSymbol: string;
  quoteCurrency: string;
  timeframe: TimeframeId;
  startTimeUtc: string;
  endTimeUtc: string;
  requestedBars: number;
  closedBarsCount: number;
  excludedOpenBars: number;
  gaps: DatasetGapEntry[];
  qualityStatus: DatasetQualityStatus;
  proxyBasisNote?: string;
  listingLimitReached?: boolean;
  fetchedAtUtc: string;
}

export type CostPresetId = 'CONSERVATIVE' | 'STANDARD' | 'STRATEGY' | 'MANUAL';
export type FundingModelId = 'NONE' | 'STRESS_TIME_PROPORTIONAL' | 'HISTORICAL_VERIFIED';

export interface CostConfig {
  schemaVersion: number;
  preset: CostPresetId;
  instrumentType: InstrumentMarketType;
  feePctPerSide: number;
  slippageBpsPerSide: number;
  fundingBpsPer8h: number;
  fundingModel: FundingModelId;
  costHash: string;
}

export interface CostLedgerSummary {
  grossPnlUsd: number;
  totalFeesUsd: number;
  totalSlippageReportedUsd: number;
  totalFundingUsd: number;
  netPnlUsd: number;
  reconciled: boolean;
  discrepancyUsd: number;
}

export interface OptimizerParamBoundV2 extends OptimizerParamSpaceBound {
  locked?: boolean;
  fixedValue?: number;
}

export type OptimizerParamsMap = Record<OptimizerParamKey, number>;

export interface CandidateSpec {
  schemaVersion: number;
  candidateId: string;
  params: OptimizerParamsMap;
  baselineCandidateId: string;
  baselineParams: OptimizerParamsMap;
  deviationCount: number;
  deviatingKeys: OptimizerParamKey[];
  symbol: string;
  instrumentType: InstrumentMarketType;
  timeframe: TimeframeId;
  engineVersion: string;
  strategyId: string;
  strategyTemplate: string;
  costConfig: CostConfig;
}

export interface EvaluationKey {
  candidateId: string;
  dataHash: string;
  splitId: string;
  ruleVersion: string;
  costHash: string;
}

export type ValidationStatus =
  | 'FEASIBLE'
  | 'INFEASIBLE'
  | 'INSUFFICIENT_DATA'
  | 'UNVERIFIABLE'
  | 'DEVELOPMENT_ONLY'
  | 'RETIRED';

export type HoldoutLifecycleState = 'UNOPENED' | 'OPENED' | 'RETIRED';
export type WalkForwardMode = 'ROLLING' | 'ANCHORED';

export interface CandidateScoreTuple {
  feasible: boolean;
  status: ValidationStatus;
  regularTrades: number;
  foldEndTrades: number;
  totalTrades: number;
  minTradesRequired: number;
  feasibilityProgress: number;
  objectiveMetric: 'SHARPE' | 'PER';
  objectiveScore: number;
  diagnosticSharpe: number;
  netReturnPct: number;
  perPct: number;
  maxDrawdownPct: number;
  winRatePct: number;
  totalFeesUsd: number;
  totalFundingUsd: number;
  totalSlippageReportedUsd: number;
  errorReason?: string;
}

export interface TemporalWindowResult {
  windowIndex: number;
  trainStartUtc: string;
  trainEndUtc: string;
  oosStartUtc: string;
  oosEndUtc: string;
  warmupBars: number;
  trainBars: number;
  oosBars: number;
  trainObjective: number;
  trainDiagnosticSharpe: number;
  oosObjective: number;
  oosDiagnosticSharpe: number;
  oosNetReturnPct: number;
  oosRegularTrades: number;
  oosFoldEndTrades: number;
  overfittingDelta: number;
  oosValid: boolean;
  invalidReason?: string;
}

export interface ValidationEvidence {
  schemaVersion: number;
  evaluationKey: EvaluationKey;
  phase: 'DEVELOPMENT_WF' | 'FINAL_HOLDOUT';
  holdoutState: HoldoutLifecycleState;
  status: ValidationStatus;
  datasetQualityStatus: DatasetQualityStatus;
  evaluatedStartUtc: string;
  evaluatedEndUtc: string;
  totalWindowsPlanned: number;
  validWindowsCount: number;
  requiredValidWindows: number;
  pctValidWindowsExact: number;
  avgOosSharpeExact: number;
  avgOosObjectiveExact: number;
  avgOverfitDeltaExact: number;
  oosStabilityStdExact: number;
  minOosTradesRequired: number;
  windows: TemporalWindowResult[];
  failureReason?: string;
  evaluatedAtUtc: string;
}

export interface ApplyGateDecision {
  decision: 'APPROVED' | 'WARNING_OVERRIDE_ALLOWED' | 'BLOCKED';
  canApplyNormal: boolean;
  canApplyWithResearchOverride: boolean;
  liveTradingAllowed: false;
  reasons: string[];
  structuralBlockers: string[];
  pctValidWindowsExact: number;
  requiredValidWindows: number;
  validWindowsCount: number;
  totalWindowsPlanned: number;
  avgOosSharpeExact: number;
  holdoutState: HoldoutLifecycleState;
}

export interface ResearchOverrideAuditEntry {
  overrideId: string;
  timestampUtc: string;
  sourcePath: 'WINNER' | 'ALGO_ROW' | 'HEATMAP_CELL' | 'GOLF_ENTRY';
  candidateId: string;
  evaluationKey: EvaluationKey;
  reasons: string[];
  userAcknowledgedNote: string;
  scope: 'LOCAL_PAPER_ONLY';
  tag: 'RESEARCH_OVERRIDE';
}

export type ParameterGolfTrack = 'COMPACT_3' | 'STANDARD_6';

export interface ParameterGolfBudget {
  maxRealEvaluations: number;
  maxWallClockSec: number;
  reservedValidationEvals: number;
  workersCount: 1;
  seeds: number[];
  perAlgoSearchBudget: number;
}

export interface ParameterGolfEntry {
  entryId: string;
  algorithm: OptimizerAlgorithmId;
  seed: number;
  candidate: CandidateSpec;
  devScore: CandidateScoreTuple;
  devWfPassed: boolean;
  devWfPctValidExact: number;
  devWfAvgOosSharpeExact: number;
  realEvaluationsUsed: number;
  cacheHits: number;
  elapsedMs: number;
  status: ValidationStatus;
}

export interface ExperimentManifest {
  schemaVersion: number;
  manifestId: string;
  createdAtUtc: string;
  mode: 'BENCHMARK' | 'PARAMETER_GOLF';
  track: ParameterGolfTrack;
  status: 'COMPLETED' | 'INCOMPLETE';
  incompleteReason?: string;
  engineVersion: string;
  ruleVersion: string;
  datasetManifest: MarketDatasetManifest;
  splitId: string;
  devBarsCount: number;
  holdoutBarsCount: number;
  baselineCandidate: CandidateSpec;
  costConfig: CostConfig;
  fitnessMetric: 'SHARPE' | 'PER';
  walkForwardMode: WalkForwardMode;
  minTotalTrades: number;
  minOosTrades: number;
  budget: ParameterGolfBudget;
  totalRealEvaluations: number;
  totalCacheHits: number;
  totalElapsedMs: number;
  runtimeMeta: {
    platform: string;
    boEvalCap: number;
    algorithmsRun: OptimizerAlgorithmId[];
  };
  entries: ParameterGolfEntry[];
  frozenFinalistCandidateId?: string;
  finalHoldoutEvidence?: ValidationEvidence;
  runLog: string[];
}

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

const FORBIDDEN_EXPORT_KEYS = new Set([
  'apiKey',
  'apiSecret',
  'password',
  'passcode',
  'walletBalance',
  'walletSnapshot',
  'txId',
  'txHash',
  'address',
  'email',
]);

export function hasForbiddenSensitiveKeys(obj: unknown, depth = 0): boolean {
  if (depth > 8 || !obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasForbiddenSensitiveKeys(item, depth + 1));
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (FORBIDDEN_EXPORT_KEYS.has(k)) return true;
    if (hasForbiddenSensitiveKeys(v, depth + 1)) return true;
  }
  return false;
}

export function validateCostConfig(input: unknown): SchemaValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['CostConfig muss ein Objekt sein.'] };
  }
  const c = input as Partial<CostConfig>;
  if (!Number.isFinite(c.feePctPerSide) || (c.feePctPerSide ?? -1) < 0 || (c.feePctPerSide ?? 0) > 5) {
    errors.push('feePctPerSide muss zwischen 0 und 5 Prozent liegen.');
  }
  if (!Number.isFinite(c.slippageBpsPerSide) || (c.slippageBpsPerSide ?? -1) < 0 || (c.slippageBpsPerSide ?? 0) > 500) {
    errors.push('slippageBpsPerSide muss zwischen 0 und 500 bps liegen.');
  }
  if (!Number.isFinite(c.fundingBpsPer8h) || (c.fundingBpsPer8h ?? -1) < 0 || (c.fundingBpsPer8h ?? 0) > 200) {
    errors.push('fundingBpsPer8h muss zwischen 0 und 200 bps/8h liegen.');
  }
  if (c.instrumentType !== 'SPOT' && c.instrumentType !== 'PERP') {
    errors.push('instrumentType muss SPOT oder PERP sein.');
  }
  if (c.instrumentType === 'SPOT' && (c.fundingBpsPer8h ?? 0) > 0 && c.preset !== 'MANUAL') {
    errors.push('Spot-Presets dürfen kein automatisches Funding > 0 setzen.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateMarketDatasetManifest(input: unknown): SchemaValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['MarketDatasetManifest fehlt.'] };
  }
  const m = input as Partial<MarketDatasetManifest>;
  if (!m.datasetId || typeof m.datasetId !== 'string') errors.push('datasetId fehlt.');
  if (!m.dataHash || typeof m.dataHash !== 'string') errors.push('dataHash fehlt.');
  if (m.instrumentType !== 'SPOT' && m.instrumentType !== 'PERP') errors.push('instrumentType ungültig.');
  if (!Number.isFinite(m.closedBarsCount) || (m.closedBarsCount ?? 0) < 0) errors.push('closedBarsCount ungültig.');
  if (!['VERIFIED_EXCHANGE', 'PROXY_DATASET', 'USER_IMPORT', 'UNSUPPORTED_INSTRUMENT'].includes(String(m.qualityStatus))) {
    errors.push('qualityStatus ungültig.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateExperimentManifest(input: unknown): SchemaValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') {
    return { valid: false, errors: ['ExperimentManifest muss ein JSON-Objekt sein.'] };
  }
  if (hasForbiddenSensitiveKeys(input)) {
    errors.push('ExperimentManifest enthält unzulässige sensible Wallet-/PII-/Secret-Felder.');
  }
  const m = input as Partial<ExperimentManifest>;
  if (m.schemaVersion !== OPTIMIZER_CONTRACT_VERSION) {
    errors.push(`Nicht unterstützte Manifest-Version (${String(m.schemaVersion)}). Erwartet: ${OPTIMIZER_CONTRACT_VERSION}.`);
  }
  if (m.track !== 'COMPACT_3' && m.track !== 'STANDARD_6') {
    errors.push('track muss COMPACT_3 oder STANDARD_6 sein.');
  }
  if (m.status !== 'COMPLETED' && m.status !== 'INCOMPLETE') {
    errors.push('status muss COMPLETED oder INCOMPLETE sein.');
  }
  const dsCheck = validateMarketDatasetManifest(m.datasetManifest);
  if (!dsCheck.valid) errors.push(...dsCheck.errors);
  const costCheck = validateCostConfig(m.costConfig);
  if (!costCheck.valid) errors.push(...costCheck.errors);
  if (!Array.isArray(m.entries)) errors.push('entries muss ein Array sein.');
  if (!m.splitId || typeof m.splitId !== 'string') errors.push('splitId fehlt.');
  return { valid: errors.length === 0, errors };
}
