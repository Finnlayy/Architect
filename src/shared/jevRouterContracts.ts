/**
 * OMEGA NIO — Bidirectional JEV-Router (Joint Evaluation & Execution Router)
 * Shared TypeScript Contracts matching:
 *  - docs/jev-router/battery_decision.schema.json
 *  - docs/jev-router/jev_router_fsm.md
 *  - docs/jev-router/order_mapping_spec.md
 *  - docs/jev-router/acceptance_and_risk_tests.md
 */

export type JevExecutionMode = 'PAPER' | 'LIVE';
export type JevAdxRegime = 'TREND' | 'RANGE' | 'VOL_EXPANSION';
export type JevSlippageGateStatus = 'OPEN' | 'WARN' | 'BLOCKED';
export type JevSizingMode = 'pyramid' | 'equal';

export const JEV_REGIME_DECISIONS = [
  'TREND_UP',
  'TREND_DOWN',
  'RANGE',
  'CHAOS',
] as const;
export type JevRegimeDecision = (typeof JEV_REGIME_DECISIONS)[number];

export const JEV_DIRECTIONS = ['LONG', 'SHORT', 'NEUTRAL'] as const;
export type JevDirectionDecision = (typeof JEV_DIRECTIONS)[number];

export const JEV_ENTRY_MODES = [
  'SINGLE_MARKET',
  'SCALED_LIMIT_LADDER',
  'NO_TRADE',
] as const;
export type JevEntryMode = (typeof JEV_ENTRY_MODES)[number];

export const JEV_STOP_SYNC_MODES = [
  'FIXED_STRUCTURE',
  'GROUPED_TRAILING',
  'NET_BREAKEVEN_LOCK',
] as const;
export type JevStopSyncMode = (typeof JEV_STOP_SYNC_MODES)[number];

export const JEV_KILL_REASONS = [
  'DEGRADED_TENSOR_OR_API',
  'API_TIMEOUT',
  'API_UNAUTHORIZED_401',
  'API_RATE_LIMITED_429',
  'SCHEMA_VALIDATION_FAILED',
  'UNCONFIRMED_TENSOR_EVENT',
  'SPREAD_EXCEEDED',
  'QUARANTINE_ACTIVE',
  'CONFLICTING_TENSORS',
  'CONFIDENCE_BELOW_THRESHOLD',
  'CHAOS_REGIME',
  'EXHAUSTION_UNCONFIRMED',
  'NEUTRAL_DIRECTION',
  'NET_RR_BELOW_THRESHOLD',
  'SLIPPAGE_GATE_BLOCKED',
  'EXPOSURE_LIMIT_EXCEEDED',
  'DRAWDOWN_LIMIT_EXCEEDED',
  'LIVE_MODE_NOT_AUTHORIZED',
  'BOOK_DEPTH_INSUFFICIENT',
  'REGIME_FLIP_AUTO_CANCEL',
  'STALE_ORDER_TTL_EXPIRED',
] as const;
export type JevKillReason = (typeof JEV_KILL_REASONS)[number];

export const JEV_FSM_STATES = [
  'IDLE',
  'EVAL_TENSORS',
  'BATTERY_CALL',
  'VALIDATE_GATES',
  'PLACE_LADDER',
  'TRAIL_GROUP',
  'CLOSED',
  'QUARANTINED',
] as const;
export type JevFsmState = (typeof JEV_FSM_STATES)[number];

export type JevFsmEvent =
  | 'TENSOR_TICK_CONFIRMED'
  | 'QUARANTINE_DETECTED'
  | 'TENSOR_INVALID'
  | 'TENSORS_OK'
  | 'API_ERROR_OR_TIMEOUT'
  | 'SCHEMA_INVALID'
  | 'BATTERY_OK'
  | 'HARD_RISK_BREACH'
  | 'GATE_REJECTED'
  | 'GATES_PASSED'
  | 'STALE_OR_REGIME_FLIP'
  | 'ENTRY_FILL_PARTIAL_OR_FULL'
  | 'UNFILLED_ENTRY_EXPIRED'
  | 'TP1_FILLED'
  | 'TRAIL_UPDATE'
  | 'POSITION_FLAT'
  | 'ARCHIVE_DONE'
  | 'OPERATOR_CLEAR';

export interface JevOrderflowTensor {
  delta_flush_zscore: number;
  cvd_slope: number;
  bid_ask_imbalance_ratio: number;
  spread_bps: number;
  book_depth_ratio_l5: number;
}

export interface JevRegimeTensor {
  atr_1m: number;
  atr_15m_shadow: number;
  adx_regime: JevAdxRegime;
  cos_phi_phase_filter: number;
}

export interface JevCrossAssetTensor {
  btc_eth_lead_lag: number;
  funding_rate: number;
  oi_delta_pct: number;
}

export interface JevAccountRiskTensor {
  mode: JevExecutionMode;
  active_exposure_pct: number;
  drawdown_session_pct: number;
  quarantine_flag: boolean;
  slippage_gate_status: JevSlippageGateStatus;
  live_execution_authorized: boolean;
}

/**
 * Normalized tensor snapshot read from OMEGA NIO Redis Ring-Buffer
 * (`omega:jev:tensor_ring:<symbol>`). Only confirmed events are accepted.
 */
export interface JevTensorSnapshot {
  schema_version: '1.0.0';
  symbol: string;
  utc_ts: string;
  event_confirmed: boolean;
  ring_seq: number;
  best_bid: number;
  best_ask: number;
  orderflow: JevOrderflowTensor;
  regime: JevRegimeTensor;
  cross_asset: JevCrossAssetTensor;
  account_risk: JevAccountRiskTensor;
}

export interface JevBatteryRawCalibration {
  q1_confidence?: number;
  q2_noul_probability?: number;
  q3_confidence?: number;
  q4_confidence?: number;
  q5_confidence?: number;
  q6_score_raw?: number;
  q7_confidence?: number;
  q8_rubric_score?: number;
  total_output_tokens: 0;
}

/**
 * Strict normalized output of the Gemini Decisions API (`gemini-decision-2`)
 * Statistical Battery (Q1..Q9) validated against `battery_decision.schema.json`.
 */
export interface JevBatteryDecision {
  schema_version: '1.0.0';
  model: 'gemini-decision-2';
  Q1_REGIME_VALID: JevRegimeDecision;
  Q2_EXHAUSTION_CONFIRMED: boolean;
  Q3_DIRECTION: JevDirectionDecision;
  Q4_ENTRY_MODE: JevEntryMode;
  Q5_LADDER_DENSITY: 2 | 3 | 4 | 5;
  Q6_GRID_SPACING_ATR_MULT: number;
  Q7_STOP_SYNC_MODE: JevStopSyncMode;
  Q8_CONFIDENCE_SCORE: number;
  Q9_KILL_REASON: JevKillReason | null;
  raw_calibration?: JevBatteryRawCalibration;
}

export interface JevRouterPolicyConfig {
  sizingMode: JevSizingMode;
  minConfidence: number;
  maxSpreadBps: number;
  minBookDepthRatioL5: number;
  minRrThreshold: number;
  maxRiskPerSetupPct: number;
  maxTotalExposurePct: number;
  maxSessionDrawdownPct: number;
  ttlSeconds: number;
  makerFeeBps: number;
  takerFeeBps: number;
  estimatedSlippageBps: number;
  beBufferBps: number;
  stopBufferAtrMult: number;
  passiveOffsetAtrMult: number;
  minRungSpacingToSpreadRatio: number;
  tpRMultipliers: readonly number[];
  maxSnapshotAgeMs: number;
  batteryTimeoutMs: number;
}

export const DEFAULT_JEV_ROUTER_POLICY: Readonly<JevRouterPolicyConfig> = {
  sizingMode: 'pyramid',
  minConfidence: 0.65,
  maxSpreadBps: 12.0,
  minBookDepthRatioL5: 0.5,
  minRrThreshold: 1.35,
  maxRiskPerSetupPct: 1.0,
  maxTotalExposurePct: 5.0,
  maxSessionDrawdownPct: 4.0,
  ttlSeconds: 180,
  makerFeeBps: 2.0,
  takerFeeBps: 5.0,
  estimatedSlippageBps: 1.5,
  beBufferBps: 1.0,
  stopBufferAtrMult: 0.75,
  passiveOffsetAtrMult: 0.05,
  minRungSpacingToSpreadRatio: 2.0,
  tpRMultipliers: [1.2, 1.8, 2.4, 3.0, 3.6],
  maxSnapshotAgeMs: 5000,
  batteryTimeoutMs: 2500,
};

export interface JevComputedFees {
  maker_fee_bps: number;
  taker_fee_bps: number;
  live_spread_bps: number;
  estimated_slippage_bps: number;
  entry_cost_bps: number;
  tp_exit_cost_bps: number;
  stop_exit_cost_bps: number;
  round_trip_cost_bps: number;
  estimated_total_cost_usd: number;
}

export interface JevLadderRung {
  rungIndex: number;
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT' | 'MARKET';
  postOnly: boolean;
  price: number;
  weight: number;
  qty: number;
  notionalUsd: number;
  estimatedRiskUsd: number;
  spacingBps: number;
}

export interface JevTakeProfitRung {
  tpIndex: number;
  side: 'BUY' | 'SELL';
  orderType: 'LIMIT';
  reduceOnly: true;
  ocoGroup: true;
  rMultiple: number;
  price: number;
  weight: number;
  qty: number;
}

export interface JevGroupedStopPlan {
  side: 'BUY' | 'SELL';
  orderType: 'STOP';
  reduceOnly: true;
  syncMode: JevStopSyncMode;
  initialStopPrice: number;
  totalProtectedQty: number;
  stopDistanceFromAvgEntry: number;
}

export interface JevExecutionLadderPlan {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryMode: 'SINGLE_MARKET' | 'SCALED_LIMIT_LADDER';
  sizingMode: JevSizingMode;
  density: 2 | 3 | 4 | 5;
  anchorPrice: number;
  weightedAvgEntry: number;
  rungSpacingPrice: number;
  totalQty: number;
  totalNotionalUsd: number;
  maxRiskAllowedUsd: number;
  computedTotalRiskUsd: number;
  computedTotalRiskPct: number;
  entryRungs: JevLadderRung[];
  takeProfitRungs: JevTakeProfitRung[];
  groupedStop: JevGroupedStopPlan;
  computedFees: JevComputedFees;
  netRewardPerUnit: number;
  netRiskPerUnit: number;
  netRrAfterCosts: number;
  ttlSeconds: number;
}

export interface JevStopSyncInput {
  direction: 'LONG' | 'SHORT';
  avgFillPrice: number;
  filledQty: number;
  tp1FilledQty: number;
  currentStopPrice: number;
  entryCostBps: number;
  stopExitCostBps: number;
  beBufferBps?: number;
  tickSize?: number;
  qtyStep?: number;
}

export interface JevStopSyncUpdate {
  direction: 'LONG' | 'SHORT';
  stopSide: 'BUY' | 'SELL';
  syncMode: 'NET_BREAKEVEN_LOCK';
  previousStopPrice: number;
  computedBreakevenPrice: number;
  newStopPrice: number;
  remainingQty: number;
  cancelUnfilledEntries: true;
  roundTripCostRate: number;
  monotonicGuardApplied: boolean;
}

export interface JevAuditRecord {
  audit_id: string;
  utc_ts: string;
  symbol: string;
  mode: JevExecutionMode;
  fsm_from: JevFsmState;
  fsm_to: JevFsmState;
  action: 'HOLD_NO_TRADE' | 'PLACE_SCALED_LIMIT_LADDER' | 'PLACE_SINGLE_MARKET' | 'QUARANTINE_LOCK';
  kill_reason: JevKillReason | null;
  api_error_code?: string | null;
  tensor_snapshot_hash: string;
  battery_response_json: JevBatteryDecision | null;
  computed_fees: JevComputedFees | null;
  net_rr_after_costs: number | null;
  ladder_plan_summary: {
    direction: 'LONG' | 'SHORT';
    sizing_mode: JevSizingMode;
    density: number;
    total_risk_pct: number;
    ttl_seconds: number;
  } | null;
}

export interface JevFsmTransitionResult {
  valid: boolean;
  from: JevFsmState;
  event: JevFsmEvent;
  to: JevFsmState;
  error?: string;
}

export interface JevRouterEvaluationResult {
  approved: boolean;
  action: JevAuditRecord['action'];
  fsmFrom: JevFsmState;
  fsmTo: JevFsmState;
  killReason: JevKillReason | null;
  errors: string[];
  ladderPlan: JevExecutionLadderPlan | null;
  auditRecord: JevAuditRecord;
}
