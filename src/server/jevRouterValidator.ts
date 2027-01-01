import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  DEFAULT_JEV_ROUTER_POLICY,
  JEV_DIRECTIONS,
  JEV_ENTRY_MODES,
  JEV_KILL_REASONS,
  JEV_REGIME_DECISIONS,
  JEV_STOP_SYNC_MODES,
  type JevAuditRecord,
  type JevBatteryDecision,
  type JevBatteryRawCalibration,
  type JevComputedFees,
  type JevDirectionDecision,
  type JevEntryMode,
  type JevExecutionLadderPlan,
  type JevFsmEvent,
  type JevFsmState,
  type JevFsmTransitionResult,
  type JevKillReason,
  type JevLadderRung,
  type JevRegimeDecision,
  type JevRouterEvaluationResult,
  type JevRouterPolicyConfig,
  type JevSizingMode,
  type JevStopSyncInput,
  type JevStopSyncMode,
  type JevStopSyncUpdate,
  type JevTakeProfitRung,
  type JevTensorSnapshot,
} from '../shared/jevRouterContracts';

const DECISIONS_MODEL = 'gemini-decision-2' as const;

const Q6_GRID_SPACING_RUBRIC: readonly string[] = [
  '0.2 ATR: ultra-tight passive rung spacing for compressed microstructure volatility.',
  '0.3 ATR: very tight spacing for low-noise orderflow.',
  '0.4 ATR: tight spacing suitable for clean trend pullbacks.',
  '0.5 ATR: compact passive spacing.',
  '0.6 ATR: balanced-tight passive spacing.',
  '0.7 ATR: moderate spacing for normal 1m ATR conditions.',
  '0.8 ATR: moderate-wide spacing.',
  '0.9 ATR: medium-wide spacing for elevated wick activity.',
  '1.0 ATR: full 1.0x ATR spacing between adjacent limit rungs.',
  '1.1 ATR: wide spacing for expanding volatility.',
  '1.2 ATR: wide defensive spacing.',
  '1.3 ATR: deep dispersion spacing for volatile swings.',
  '1.4 ATR: very wide dispersion spacing.',
  '1.5 ATR: maximum 1.5x ATR spacing for high-volatility expansion.',
];

const Q8_CONFIDENCE_RUBRIC: readonly string[] = [
  '0.0: complete tensor disagreement or degraded inputs.',
  '0.1: severe conflict across orderflow, regime, and cross-asset tensors.',
  '0.2: very weak alignment.',
  '0.3: weak alignment with multiple counter-signals.',
  '0.4: below-neutral alignment.',
  '0.5: mixed/ambiguous tensor state.',
  '0.6: modest alignment, still below 0.65 execution gate.',
  '0.7: clear multi-tensor alignment above 0.65 gate.',
  '0.8: strong cross-tensor confirmation across orderflow and regime.',
  '0.9: high-precision agreement across all four tensor groups.',
  '1.0: complete agreement across orderflow, regime, cross-asset, and risk tensors.',
];

let cachedDecisionsClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalizeValue((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic SHA-256 hash over the confirmed input tensor snapshot
 * for immutable audit logging and zero-repaint verification.
 */
export function computeTensorSnapshotHash(snapshot: JevTensorSnapshot): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(snapshot));
  const digest = crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
  return `sha256:${digest}`;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function floorStep(value: number, step: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return 0;
  const units = Math.floor((value + 1e-12) / step);
  return Math.max(0, roundTo(units * step, 10));
}

function floorTick(value: number, tickSize: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(tickSize) || tickSize <= 0) return value;
  const ticks = Math.floor((value + 1e-12) / tickSize);
  return roundTo(ticks * tickSize, 10);
}

function ceilTick(value: number, tickSize: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(tickSize) || tickSize <= 0) return value;
  const ticks = Math.ceil((value - 1e-12) / tickSize);
  return roundTo(ticks * tickSize, 10);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export interface TensorValidationResult {
  valid: boolean;
  quarantined: boolean;
  killReason: JevKillReason | null;
  errors: string[];
}

/**
 * Enforces zero-look-ahead (`event_confirmed === true`), freshness, and completeness
 * invariants over the Redis Ring-Buffer tensor snapshot. Never invents fallback values.
 */
export function validateTensorSnapshot(
  snapshot: unknown,
  policy: JevRouterPolicyConfig = DEFAULT_JEV_ROUTER_POLICY,
  nowMs: number = Date.now()
): TensorValidationResult {
  const errors: string[] = [];

  if (!snapshot || typeof snapshot !== 'object') {
    return {
      valid: false,
      quarantined: false,
      killReason: 'DEGRADED_TENSOR_OR_API',
      errors: ['Tensor snapshot payload is missing or not an object.'],
    };
  }

  const s = snapshot as Partial<JevTensorSnapshot>;

  if (s.account_risk?.quarantine_flag === true) {
    return {
      valid: false,
      quarantined: true,
      killReason: 'QUARANTINE_ACTIVE',
      errors: ['Account risk quarantine_flag is active.'],
    };
  }

  if (s.event_confirmed !== true) {
    return {
      valid: false,
      quarantined: false,
      killReason: 'UNCONFIRMED_TENSOR_EVENT',
      errors: ['Snapshot event_confirmed must be strictly true (no look-ahead / repainting).'],
    };
  }

  if (s.schema_version !== '1.0.0') errors.push('schema_version must be "1.0.0".');
  if (!isNonEmptyString(s.symbol)) errors.push('symbol must be a non-empty string.');
  if (!isNonEmptyString(s.utc_ts)) {
    errors.push('utc_ts must be a valid UTC ISO-8601 timestamp.');
  } else {
    const parsedTs = Date.parse(s.utc_ts);
    if (!Number.isFinite(parsedTs)) {
      errors.push('utc_ts is not parseable as an ISO timestamp.');
    } else {
      const ageMs = nowMs - parsedTs;
      if (ageMs > policy.maxSnapshotAgeMs) {
        errors.push(`Tensor snapshot stale: age ${ageMs}ms exceeds max ${policy.maxSnapshotAgeMs}ms.`);
      }
      if (ageMs < -policy.maxSnapshotAgeMs) {
        errors.push(`Tensor snapshot timestamp is in the future by ${Math.abs(ageMs)}ms.`);
      }
    }
  }

  if (!isFiniteNumber(s.ring_seq) || !Number.isInteger(s.ring_seq) || s.ring_seq < 0) {
    errors.push('ring_seq must be a non-negative integer.');
  }
  if (!isFiniteNumber(s.best_bid) || s.best_bid <= 0) errors.push('best_bid must be > 0.');
  if (!isFiniteNumber(s.best_ask) || s.best_ask <= 0) errors.push('best_ask must be > 0.');
  if (isFiniteNumber(s.best_bid) && isFiniteNumber(s.best_ask) && s.best_ask < s.best_bid) {
    errors.push('best_ask must be >= best_bid.');
  }

  const of = s.orderflow;
  if (!of || typeof of !== 'object') {
    errors.push('orderflow tensor block is missing.');
  } else {
    if (!isFiniteNumber(of.delta_flush_zscore)) errors.push('orderflow.delta_flush_zscore must be finite.');
    if (!isFiniteNumber(of.cvd_slope)) errors.push('orderflow.cvd_slope must be finite.');
    if (!isFiniteNumber(of.bid_ask_imbalance_ratio) || of.bid_ask_imbalance_ratio < 0) {
      errors.push('orderflow.bid_ask_imbalance_ratio must be finite and >= 0.');
    }
    if (!isFiniteNumber(of.spread_bps) || of.spread_bps < 0) {
      errors.push('orderflow.spread_bps must be finite and >= 0.');
    }
    if (!isFiniteNumber(of.book_depth_ratio_l5) || of.book_depth_ratio_l5 <= 0) {
      errors.push('orderflow.book_depth_ratio_l5 must be finite and > 0.');
    }
  }

  const rg = s.regime;
  if (!rg || typeof rg !== 'object') {
    errors.push('regime tensor block is missing.');
  } else {
    if (!isFiniteNumber(rg.atr_1m) || rg.atr_1m <= 0) errors.push('regime.atr_1m must be > 0.');
    if (!isFiniteNumber(rg.atr_15m_shadow) || rg.atr_15m_shadow <= 0) {
      errors.push('regime.atr_15m_shadow must be > 0.');
    }
    if (!isOneOf(rg.adx_regime, ['TREND', 'RANGE', 'VOL_EXPANSION'] as const)) {
      errors.push('regime.adx_regime must be TREND | RANGE | VOL_EXPANSION.');
    }
    if (
      !isFiniteNumber(rg.cos_phi_phase_filter) ||
      rg.cos_phi_phase_filter < -1 ||
      rg.cos_phi_phase_filter > 1
    ) {
      errors.push('regime.cos_phi_phase_filter must be within [-1, 1].');
    }
  }

  const ca = s.cross_asset;
  if (!ca || typeof ca !== 'object') {
    errors.push('cross_asset tensor block is missing.');
  } else {
    if (!isFiniteNumber(ca.btc_eth_lead_lag)) errors.push('cross_asset.btc_eth_lead_lag must be finite.');
    if (!isFiniteNumber(ca.funding_rate)) errors.push('cross_asset.funding_rate must be finite.');
    if (!isFiniteNumber(ca.oi_delta_pct)) errors.push('cross_asset.oi_delta_pct must be finite.');
  }

  const ar = s.account_risk;
  if (!ar || typeof ar !== 'object') {
    errors.push('account_risk tensor block is missing.');
  } else {
    if (!isOneOf(ar.mode, ['PAPER', 'LIVE'] as const)) {
      errors.push('account_risk.mode must be PAPER | LIVE.');
    }
    if (!isFiniteNumber(ar.active_exposure_pct) || ar.active_exposure_pct < 0) {
      errors.push('account_risk.active_exposure_pct must be >= 0.');
    }
    if (!isFiniteNumber(ar.drawdown_session_pct) || ar.drawdown_session_pct < 0) {
      errors.push('account_risk.drawdown_session_pct must be >= 0.');
    }
    if (typeof ar.quarantine_flag !== 'boolean') {
      errors.push('account_risk.quarantine_flag must be boolean.');
    }
    if (!isOneOf(ar.slippage_gate_status, ['OPEN', 'WARN', 'BLOCKED'] as const)) {
      errors.push('account_risk.slippage_gate_status must be OPEN | WARN | BLOCKED.');
    }
    if (typeof ar.live_execution_authorized !== 'boolean') {
      errors.push('account_risk.live_execution_authorized must be boolean.');
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      quarantined: false,
      killReason: 'DEGRADED_TENSOR_OR_API',
      errors,
    };
  }

  return { valid: true, quarantined: false, killReason: null, errors: [] };
}

/**
 * Builds the exact batch request for `ai.decisions.create` targeting `gemini-decision-2`
 * (`v1beta`, zero generated output tokens) covering Q1..Q9 of the Statistical Battery.
 */
export function buildGeminiDecisionBatteryRequest(
  snapshot: JevTensorSnapshot
): Parameters<GoogleGenAI['decisions']['create']>[0] {
  return {
    model: DECISIONS_MODEL,
    input: [
      {
        type: 'text',
        text:
          'Confirmed OMEGA NIO Redis Ring-Buffer tensor snapshot (descriptive state only; zero look-ahead):\n' +
          JSON.stringify(snapshot),
      },
    ],
    questions: {
      Q1_REGIME_VALID: {
        type: 'choice',
        instructions:
          'Classify the current measured market regime stability from the regime and orderflow tensors to determine whether a limit-order ladder is structurally valid.',
        criteria: {
          CHAOS:
            'Unstable volatility expansion, conflicting phase filter, or disordered microstructure unsuitable for a limit ladder.',
          RANGE:
            'Bounded mean-reverting range structure with controlled ATR and stable book depth.',
          TREND_DOWN:
            'Directional downward regime confirmed by negative CVD slope, regime phase, and cross-asset alignment.',
          TREND_UP:
            'Directional upward regime confirmed by positive CVD slope, regime phase, and cross-asset alignment.',
        },
      },
      Q2_EXHAUSTION_CONFIRMED: {
        type: 'noul',
        instructions:
          'Do the confirmed orderflow tensors (delta_flush_zscore, bid_ask_imbalance_ratio, cvd_slope, book_depth_ratio_l5) confirm an exhaustion state or valid cross-trigger?',
        criteria: {
          true_description:
            'Measured delta flush z-score and bid/ask imbalance confirm exhaustion or a coherent cross-trigger.',
          false_description:
            'Orderflow tensors are neutral, noisy, or contradict an exhaustion/cross-trigger.',
        },
      },
      Q3_DIRECTION: {
        type: 'choice',
        instructions:
          'Determine the directional posture derived strictly from the confirmed orderflow, regime, and cross-asset tensors.',
        criteria: {
          LONG: 'Measured tensors align on the long side without regime contradiction.',
          NEUTRAL: 'Tensors are flat, mixed, or contradictory; no directional posture.',
          SHORT: 'Measured tensors align on the short side without regime contradiction.',
        },
      },
      Q4_ENTRY_MODE: {
        type: 'choice',
        instructions:
          'Select the execution entry mode by comparing passive scaled limit ladder cost efficiency against a single market entry or staying flat.',
        criteria: {
          NO_TRADE:
            'Stay flat: degraded risk state, wide spread, chaos regime, unconfirmed exhaustion, or insufficient alignment.',
          SCALED_LIMIT_LADDER:
            'Passive maker scaled limit entry ladder is more cost-efficient than crossing the spread.',
          SINGLE_MARKET:
            'Immediate single market entry is warranted due to tight spread and fast momentum.',
        },
      },
      Q5_LADDER_DENSITY: {
        type: 'choice',
        instructions:
          'Select the integer number of price rungs (2 to 5) for the scaled entry and partial take-profit ladder based on volatility and book depth.',
        criteria: {
          d2: '2 rungs: compact ladder for tight volatility.',
          d3: '3 rungs: standard balanced ladder.',
          d4: '4 rungs: extended ladder for deeper pullback absorption.',
          d5: '5 rungs: maximum dispersion ladder for broad ATR zones.',
        },
      },
      Q6_GRID_SPACING_ATR_MULT: {
        type: 'score',
        instructions:
          'Select the 1m ATR multiplier spacing between adjacent limit rungs on the ordered rubric from 0.2 ATR (lowest) to 1.5 ATR (highest).',
        criteria: [...Q6_GRID_SPACING_RUBRIC],
      },
      Q7_STOP_SYNC_MODE: {
        type: 'choice',
        instructions:
          'Select how the grouped stop-loss order should be managed prior to TP1 fill.',
        criteria: {
          FIXED_STRUCTURE:
            'Hold grouped stop at fixed initial structural offset until TP1 triggers NET_BREAKEVEN_LOCK.',
          GROUPED_TRAILING:
            'Trail the grouped stop monotonically using ATR progress and lock to NET_BREAKEVEN_LOCK upon TP1 fill.',
          NET_BREAKEVEN_LOCK:
            'Prioritize immediate breakeven synchronization (including round-trip fees and slippage) once TP1 fills.',
        },
      },
      Q8_CONFIDENCE_SCORE: {
        type: 'score',
        instructions:
          'Rate aggregate cross-tensor agreement on the ordered rubric from 0.0 (no agreement) to 1.0 (complete agreement). Values below 0.65 force NO_TRADE.',
        criteria: [...Q8_CONFIDENCE_RUBRIC],
      },
      Q9_KILL_REASON: {
        type: 'choice',
        instructions:
          'If no trade should be executed, select the single exact technical gate reason; otherwise select NONE.',
        criteria: {
          BOOK_DEPTH_INSUFFICIENT: 'L5 orderbook depth ratio is insufficient for limit ladder.',
          CHAOS_REGIME: 'Measured market regime is CHAOS.',
          CONFIDENCE_BELOW_THRESHOLD: 'Tensor agreement confidence is strictly below 0.65.',
          CONFLICTING_TENSORS: 'Regime and directional tensors conflict.',
          EXHAUSTION_UNCONFIRMED: 'Orderflow exhaustion/cross-trigger is not confirmed.',
          NEUTRAL_DIRECTION: 'Directional tensor posture is NEUTRAL.',
          NONE: 'No block reason; active entry conditions are satisfied.',
          QUARANTINE_ACTIVE: 'Account risk quarantine flag is active.',
          SLIPPAGE_GATE_BLOCKED: 'Account slippage gate is not OPEN.',
          SPREAD_EXCEEDED: 'Measured live spread exceeds allowed threshold.',
        },
      },
    },
  };
}

/**
 * Returns a schema-compliant fail-closed `NO_TRADE` decision.
 * Used strictly on API/tensor errors — never invents optimistic scores.
 */
export function buildFailClosedDecision(killReason: JevKillReason): JevBatteryDecision {
  return {
    schema_version: '1.0.0',
    model: DECISIONS_MODEL,
    Q1_REGIME_VALID: 'CHAOS',
    Q2_EXHAUSTION_CONFIRMED: false,
    Q3_DIRECTION: 'NEUTRAL',
    Q4_ENTRY_MODE: 'NO_TRADE',
    Q5_LADDER_DENSITY: 2,
    Q6_GRID_SPACING_ATR_MULT: 0.5,
    Q7_STOP_SYNC_MODE: 'NET_BREAKEVEN_LOCK',
    Q8_CONFIDENCE_SCORE: 0,
    Q9_KILL_REASON: killReason,
    raw_calibration: {
      total_output_tokens: 0,
    },
  };
}

interface RawDecisionAnswerNoul {
  type: 'noul';
  noul: number;
  confidence: number;
}

interface RawDecisionAnswerChoice {
  type: 'choice';
  choice: string;
  confidence: number;
  probabilities?: Record<string, number>;
}

interface RawDecisionAnswerScore {
  type: 'score';
  score: number;
  confidence: number;
  probabilities?: Record<string, number>;
}

type RawDecisionAnswer =
  | RawDecisionAnswerNoul
  | RawDecisionAnswerChoice
  | RawDecisionAnswerScore;

export interface RawDecisionsApiResponseLike {
  answers?: Record<string, RawDecisionAnswer | undefined>;
  usage?: {
    total_output_tokens?: number;
  };
  prompt_feedback?: {
    block_reason?: string;
  };
}

/**
 * Maps a raw `gemini-decision-2` API response deterministically into a normalized
 * `JevBatteryDecision`, enforcing `total_output_tokens === 0` and all fail-closed invariants.
 */
export function normalizeDecisionsApiResponse(
  rawResponse: RawDecisionsApiResponseLike | null | undefined,
  policy: JevRouterPolicyConfig = DEFAULT_JEV_ROUTER_POLICY
): { ok: boolean; decision: JevBatteryDecision; errors: string[] } {
  const errors: string[] = [];

  if (!rawResponse || !rawResponse.answers) {
    return {
      ok: false,
      decision: buildFailClosedDecision('DEGRADED_TENSOR_OR_API'),
      errors: [
        rawResponse?.prompt_feedback?.block_reason
          ? `Decisions API blocked: ${rawResponse.prompt_feedback.block_reason}`
          : 'Decisions API returned empty answers payload.',
      ],
    };
  }

  if (
    rawResponse.usage &&
    typeof rawResponse.usage.total_output_tokens === 'number' &&
    rawResponse.usage.total_output_tokens !== 0
  ) {
    return {
      ok: false,
      decision: buildFailClosedDecision('SCHEMA_VALIDATION_FAILED'),
      errors: [
        `Expected total_output_tokens === 0 for gemini-decision-2, got ${rawResponse.usage.total_output_tokens}.`,
      ],
    };
  }

  const ans = rawResponse.answers;
  const q1 = ans.Q1_REGIME_VALID;
  const q2 = ans.Q2_EXHAUSTION_CONFIRMED;
  const q3 = ans.Q3_DIRECTION;
  const q4 = ans.Q4_ENTRY_MODE;
  const q5 = ans.Q5_LADDER_DENSITY;
  const q6 = ans.Q6_GRID_SPACING_ATR_MULT;
  const q7 = ans.Q7_STOP_SYNC_MODE;
  const q8 = ans.Q8_CONFIDENCE_SCORE;
  const q9 = ans.Q9_KILL_REASON;

  if (
    q1?.type !== 'choice' ||
    q2?.type !== 'noul' ||
    q3?.type !== 'choice' ||
    q4?.type !== 'choice' ||
    q5?.type !== 'choice' ||
    q6?.type !== 'score' ||
    q7?.type !== 'choice' ||
    q8?.type !== 'score' ||
    q9?.type !== 'choice'
  ) {
    return {
      ok: false,
      decision: buildFailClosedDecision('SCHEMA_VALIDATION_FAILED'),
      errors: ['One or more Q1..Q9 answers are missing or have an unexpected question type.'],
    };
  }

  if (!isOneOf(q1.choice, JEV_REGIME_DECISIONS)) {
    errors.push(`Invalid Q1_REGIME_VALID choice: ${String(q1.choice)}`);
  }
  if (!isFiniteNumber(q2.noul) || q2.noul < 0 || q2.noul > 1) {
    errors.push('Q2_EXHAUSTION_CONFIRMED noul probability out of bounds [0,1].');
  }
  if (!isOneOf(q3.choice, JEV_DIRECTIONS)) {
    errors.push(`Invalid Q3_DIRECTION choice: ${String(q3.choice)}`);
  }
  if (!isOneOf(q4.choice, JEV_ENTRY_MODES)) {
    errors.push(`Invalid Q4_ENTRY_MODE choice: ${String(q4.choice)}`);
  }

  const densityMap: Record<string, 2 | 3 | 4 | 5> = { d2: 2, d3: 3, d4: 4, d5: 5 };
  const density = densityMap[q5.choice];
  if (!density) {
    errors.push(`Invalid Q5_LADDER_DENSITY choice: ${String(q5.choice)}`);
  }

  if (!isFiniteNumber(q6.score) || q6.score < 0 || q6.score > 13) {
    errors.push(`Q6_GRID_SPACING_ATR_MULT raw score out of bounds [0,13]: ${String(q6.score)}`);
  }
  if (!isOneOf(q7.choice, JEV_STOP_SYNC_MODES)) {
    errors.push(`Invalid Q7_STOP_SYNC_MODE choice: ${String(q7.choice)}`);
  }
  if (!isFiniteNumber(q8.score) || q8.score < 0 || q8.score > 10) {
    errors.push(`Q8_CONFIDENCE_SCORE raw score out of bounds [0,10]: ${String(q8.score)}`);
  }

  if (errors.length > 0 || !density) {
    return {
      ok: false,
      decision: buildFailClosedDecision('SCHEMA_VALIDATION_FAILED'),
      errors,
    };
  }

  const regime = q1.choice as JevRegimeDecision;
  const exhaustionConfirmed = q2.noul >= 0.55;
  const direction = q3.choice as JevDirectionDecision;
  let entryMode = q4.choice as JevEntryMode;
  const gridSpacingMult = roundTo(0.2 + (q6.score / 13) * 1.3, 3);
  const stopSyncMode = q7.choice as JevStopSyncMode;

  const rubricNorm = Math.max(0, Math.min(1, q8.score / 10));
  const aggregateConfidence = roundTo(
    Math.max(0, Math.min(1, Math.min(rubricNorm, q1.confidence, q3.confidence, q4.confidence))),
    4
  );

  let killReason: JevKillReason | null =
    q9.choice === 'NONE'
      ? null
      : isOneOf(q9.choice, JEV_KILL_REASONS)
      ? (q9.choice as JevKillReason)
      : null;

  // Deterministic fail-closed normalization matching battery_decision.schema.json allOf rules
  if (regime === 'CHAOS') {
    entryMode = 'NO_TRADE';
    killReason = killReason ?? 'CHAOS_REGIME';
  } else if (
    (regime === 'TREND_UP' && direction === 'SHORT') ||
    (regime === 'TREND_DOWN' && direction === 'LONG')
  ) {
    entryMode = 'NO_TRADE';
    killReason = 'CONFLICTING_TENSORS';
  } else if (direction === 'NEUTRAL') {
    entryMode = 'NO_TRADE';
    killReason = killReason ?? 'NEUTRAL_DIRECTION';
  } else if (!exhaustionConfirmed) {
    entryMode = 'NO_TRADE';
    killReason = killReason ?? 'EXHAUSTION_UNCONFIRMED';
  } else if (aggregateConfidence < policy.minConfidence) {
    entryMode = 'NO_TRADE';
    killReason = killReason ?? 'CONFIDENCE_BELOW_THRESHOLD';
  }

  if (entryMode === 'NO_TRADE' && !killReason) {
    killReason = 'CONFLICTING_TENSORS';
  }
  if (entryMode !== 'NO_TRADE') {
    killReason = null;
  }

  const rawCalibration: JevBatteryRawCalibration = {
    q1_confidence: roundTo(q1.confidence, 4),
    q2_noul_probability: roundTo(q2.noul, 4),
    q3_confidence: roundTo(q3.confidence, 4),
    q4_confidence: roundTo(q4.confidence, 4),
    q5_confidence: roundTo(q5.confidence, 4),
    q6_score_raw: roundTo(q6.score, 4),
    q7_confidence: roundTo(q7.confidence, 4),
    q8_rubric_score: roundTo(rubricNorm, 4),
    total_output_tokens: 0,
  };

  const normalized: JevBatteryDecision = {
    schema_version: '1.0.0',
    model: DECISIONS_MODEL,
    Q1_REGIME_VALID: regime,
    Q2_EXHAUSTION_CONFIRMED: exhaustionConfirmed,
    Q3_DIRECTION: direction,
    Q4_ENTRY_MODE: entryMode,
    Q5_LADDER_DENSITY: density,
    Q6_GRID_SPACING_ATR_MULT: gridSpacingMult,
    Q7_STOP_SYNC_MODE: stopSyncMode,
    Q8_CONFIDENCE_SCORE: aggregateConfidence,
    Q9_KILL_REASON: killReason,
    raw_calibration: rawCalibration,
  };

  const schemaCheck = validateBatteryDecisionSchema(normalized, policy);
  if (!schemaCheck.valid) {
    return {
      ok: false,
      decision: buildFailClosedDecision('SCHEMA_VALIDATION_FAILED'),
      errors: schemaCheck.errors,
    };
  }

  return { ok: true, decision: normalized, errors: [] };
}

function getServerDecisionsClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY missing on server.') as Error & { status?: number };
    err.status = 401;
    throw err;
  }
  if (!cachedDecisionsClient || cachedApiKey !== apiKey) {
    cachedDecisionsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedDecisionsClient;
}

function classifyApiErrorCode(err: unknown): {
  apiErrorCode: JevKillReason;
  detail: string;
} {
  const anyErr = err as { status?: number; statusCode?: number; code?: string; message?: string } | null;
  const msg = String(anyErr?.message || err || 'Unknown Decisions API error');
  const status =
    typeof anyErr?.status === 'number'
      ? anyErr.status
      : typeof anyErr?.statusCode === 'number'
      ? anyErr.statusCode
      : 0;

  if (anyErr?.code === 'ETIMEDOUT' || /timeout|timed.?out|aborted/i.test(msg)) {
    return { apiErrorCode: 'API_TIMEOUT', detail: msg.slice(0, 180) };
  }
  if (status === 401 || /401|UNAUTHENTICATED|API_KEY_INVALID/i.test(msg)) {
    return { apiErrorCode: 'API_UNAUTHORIZED_401', detail: msg.slice(0, 180) };
  }
  if (status === 429 || /429|RESOURCE_EXHAUSTED|rate.?limit/i.test(msg)) {
    return { apiErrorCode: 'API_RATE_LIMITED_429', detail: msg.slice(0, 180) };
  }
  return { apiErrorCode: 'DEGRADED_TENSOR_OR_API', detail: msg.slice(0, 180) };
}

export interface LiveBatteryCallResult {
  ok: boolean;
  decision: JevBatteryDecision;
  killReason: JevKillReason | null;
  apiErrorCode: JevKillReason | null;
  latencyMs: number;
  errors: string[];
}

/**
 * Executes the Statistical Battery server-side against `gemini-decision-2` (`v1beta`).
 * Strictly fail-closed on 401, 429, timeout, network, or schema error — never returns synthetic data.
 */
export async function evaluateStatisticalBatteryLive(
  snapshot: JevTensorSnapshot,
  opts?: {
    policy?: JevRouterPolicyConfig;
    timeoutMs?: number;
    decisionsCaller?: (
      req: Parameters<GoogleGenAI['decisions']['create']>[0]
    ) => Promise<RawDecisionsApiResponseLike>;
  }
): Promise<LiveBatteryCallResult> {
  const policy = opts?.policy ?? DEFAULT_JEV_ROUTER_POLICY;
  const timeoutMs = opts?.timeoutMs ?? policy.batteryTimeoutMs;
  const started = Date.now();

  const requestPayload = buildGeminiDecisionBatteryRequest(snapshot);

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const invoke = async (): Promise<RawDecisionsApiResponseLike> => {
      if (opts?.decisionsCaller) {
        return opts.decisionsCaller(requestPayload);
      }
      const client = getServerDecisionsClient();
      return (await client.decisions.create(requestPayload)) as unknown as RawDecisionsApiResponseLike;
    };

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const timeoutErr = new Error(`Decisions API timeout after ${timeoutMs}ms`) as Error & {
          code?: string;
        };
        timeoutErr.code = 'ETIMEDOUT';
        reject(timeoutErr);
      }, timeoutMs);
    });

    const raw = await Promise.race([invoke(), timeoutPromise]);
    const normalized = normalizeDecisionsApiResponse(raw, policy);

    if (!normalized.ok) {
      return {
        ok: false,
        decision: buildFailClosedDecision('DEGRADED_TENSOR_OR_API'),
        killReason: 'DEGRADED_TENSOR_OR_API',
        apiErrorCode: normalized.decision.Q9_KILL_REASON ?? 'SCHEMA_VALIDATION_FAILED',
        latencyMs: Date.now() - started,
        errors: normalized.errors,
      };
    }

    return {
      ok: true,
      decision: normalized.decision,
      killReason: normalized.decision.Q9_KILL_REASON,
      apiErrorCode: null,
      latencyMs: Date.now() - started,
      errors: [],
    };
  } catch (err) {
    const { apiErrorCode, detail } = classifyApiErrorCode(err);
    return {
      ok: false,
      decision: buildFailClosedDecision('DEGRADED_TENSOR_OR_API'),
      killReason: 'DEGRADED_TENSOR_OR_API',
      apiErrorCode,
      latencyMs: Date.now() - started,
      errors: [`${apiErrorCode}: ${detail}`],
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface BatterySchemaValidationResult {
  valid: boolean;
  errors: string[];
  inferredKillReason: JevKillReason | null;
}

const ALLOWED_DECISION_KEYS = new Set([
  'schema_version',
  'model',
  'Q1_REGIME_VALID',
  'Q2_EXHAUSTION_CONFIRMED',
  'Q3_DIRECTION',
  'Q4_ENTRY_MODE',
  'Q5_LADDER_DENSITY',
  'Q6_GRID_SPACING_ATR_MULT',
  'Q7_STOP_SYNC_MODE',
  'Q8_CONFIDENCE_SCORE',
  'Q9_KILL_REASON',
  'raw_calibration',
]);

const ALLOWED_CALIBRATION_KEYS = new Set([
  'q1_confidence',
  'q2_noul_probability',
  'q3_confidence',
  'q4_confidence',
  'q5_confidence',
  'q6_score_raw',
  'q7_confidence',
  'q8_rubric_score',
  'total_output_tokens',
]);

/**
 * Runtime mirror of `docs/jev-router/battery_decision.schema.json`,
 * including strict `additionalProperties: false` and every `allOf` conditional invariant.
 */
export function validateBatteryDecisionSchema(
  input: unknown,
  policy: JevRouterPolicyConfig = DEFAULT_JEV_ROUTER_POLICY
): BatterySchemaValidationResult {
  const errors: string[] = [];
  let inferredKillReason: JevKillReason | null = null;

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {
      valid: false,
      errors: ['Battery decision must be a JSON object.'],
      inferredKillReason: 'SCHEMA_VALIDATION_FAILED',
    };
  }

  const obj = input as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_DECISION_KEYS.has(key)) {
      errors.push(`Unexpected property on BatteryDecision: "${key}".`);
    }
  }

  if (obj.schema_version !== '1.0.0') errors.push('schema_version must equal "1.0.0".');
  if (obj.model !== DECISIONS_MODEL) errors.push(`model must equal "${DECISIONS_MODEL}".`);

  if (!isOneOf(obj.Q1_REGIME_VALID, JEV_REGIME_DECISIONS)) {
    errors.push('Q1_REGIME_VALID must be TREND_UP | TREND_DOWN | RANGE | CHAOS.');
  }
  if (typeof obj.Q2_EXHAUSTION_CONFIRMED !== 'boolean') {
    errors.push('Q2_EXHAUSTION_CONFIRMED must be boolean.');
  }
  if (!isOneOf(obj.Q3_DIRECTION, JEV_DIRECTIONS)) {
    errors.push('Q3_DIRECTION must be LONG | SHORT | NEUTRAL.');
  }
  if (!isOneOf(obj.Q4_ENTRY_MODE, JEV_ENTRY_MODES)) {
    errors.push('Q4_ENTRY_MODE must be SINGLE_MARKET | SCALED_LIMIT_LADDER | NO_TRADE.');
  }
  if (
    !isFiniteNumber(obj.Q5_LADDER_DENSITY) ||
    !Number.isInteger(obj.Q5_LADDER_DENSITY) ||
    obj.Q5_LADDER_DENSITY < 2 ||
    obj.Q5_LADDER_DENSITY > 5
  ) {
    errors.push('Q5_LADDER_DENSITY must be an integer in [2, 5].');
  }
  if (
    !isFiniteNumber(obj.Q6_GRID_SPACING_ATR_MULT) ||
    obj.Q6_GRID_SPACING_ATR_MULT < 0.2 ||
    obj.Q6_GRID_SPACING_ATR_MULT > 1.5
  ) {
    errors.push('Q6_GRID_SPACING_ATR_MULT must be a finite number in [0.2, 1.5].');
  }
  if (!isOneOf(obj.Q7_STOP_SYNC_MODE, JEV_STOP_SYNC_MODES)) {
    errors.push('Q7_STOP_SYNC_MODE must be FIXED_STRUCTURE | GROUPED_TRAILING | NET_BREAKEVEN_LOCK.');
  }
  if (
    !isFiniteNumber(obj.Q8_CONFIDENCE_SCORE) ||
    obj.Q8_CONFIDENCE_SCORE < 0 ||
    obj.Q8_CONFIDENCE_SCORE > 1
  ) {
    errors.push('Q8_CONFIDENCE_SCORE must be a finite number in [0.0, 1.0].');
  }
  if (obj.Q9_KILL_REASON !== null && !isOneOf(obj.Q9_KILL_REASON, JEV_KILL_REASONS)) {
    errors.push('Q9_KILL_REASON must be null or a valid JEV kill code.');
  }

  if (obj.raw_calibration !== undefined) {
    if (
      !obj.raw_calibration ||
      typeof obj.raw_calibration !== 'object' ||
      Array.isArray(obj.raw_calibration)
    ) {
      errors.push('raw_calibration must be an object when provided.');
    } else {
      const cal = obj.raw_calibration as Record<string, unknown>;
      for (const k of Object.keys(cal)) {
        if (!ALLOWED_CALIBRATION_KEYS.has(k)) {
          errors.push(`Unexpected property on raw_calibration: "${k}".`);
        }
      }
      if (cal.total_output_tokens !== undefined && cal.total_output_tokens !== 0) {
        errors.push('raw_calibration.total_output_tokens must strictly equal 0.');
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, inferredKillReason: 'SCHEMA_VALIDATION_FAILED' };
  }

  const d = input as JevBatteryDecision;

  // Conditional allOf invariants from battery_decision.schema.json
  if (d.Q1_REGIME_VALID === 'CHAOS' && d.Q4_ENTRY_MODE !== 'NO_TRADE') {
    errors.push('Q1_REGIME_VALID=CHAOS mandates Q4_ENTRY_MODE=NO_TRADE.');
    inferredKillReason = 'CHAOS_REGIME';
  }
  if (
    ((d.Q1_REGIME_VALID === 'TREND_UP' && d.Q3_DIRECTION === 'SHORT') ||
      (d.Q1_REGIME_VALID === 'TREND_DOWN' && d.Q3_DIRECTION === 'LONG')) &&
    d.Q4_ENTRY_MODE !== 'NO_TRADE'
  ) {
    errors.push(`Regime/direction conflict (${d.Q1_REGIME_VALID} vs ${d.Q3_DIRECTION}) mandates NO_TRADE.`);
    inferredKillReason = inferredKillReason ?? 'CONFLICTING_TENSORS';
  }
  if (d.Q3_DIRECTION === 'NEUTRAL' && d.Q4_ENTRY_MODE !== 'NO_TRADE') {
    errors.push('Q3_DIRECTION=NEUTRAL mandates Q4_ENTRY_MODE=NO_TRADE.');
    inferredKillReason = inferredKillReason ?? 'NEUTRAL_DIRECTION';
  }
  if (d.Q2_EXHAUSTION_CONFIRMED === false && d.Q4_ENTRY_MODE !== 'NO_TRADE') {
    errors.push('Q2_EXHAUSTION_CONFIRMED=false mandates Q4_ENTRY_MODE=NO_TRADE.');
    inferredKillReason = inferredKillReason ?? 'EXHAUSTION_UNCONFIRMED';
  }
  if (d.Q8_CONFIDENCE_SCORE < policy.minConfidence && d.Q4_ENTRY_MODE !== 'NO_TRADE') {
    errors.push(
      `Q8_CONFIDENCE_SCORE (${d.Q8_CONFIDENCE_SCORE}) < ${policy.minConfidence} mandates NO_TRADE.`
    );
    inferredKillReason = inferredKillReason ?? 'CONFIDENCE_BELOW_THRESHOLD';
  }
  if (d.Q4_ENTRY_MODE === 'NO_TRADE' && !d.Q9_KILL_REASON) {
    errors.push('Q4_ENTRY_MODE=NO_TRADE requires a non-null Q9_KILL_REASON.');
    inferredKillReason = inferredKillReason ?? 'SCHEMA_VALIDATION_FAILED';
  }
  if (d.Q4_ENTRY_MODE !== 'NO_TRADE' && d.Q9_KILL_REASON !== null) {
    errors.push('Active Q4_ENTRY_MODE requires Q9_KILL_REASON to be null.');
    inferredKillReason = inferredKillReason ?? 'SCHEMA_VALIDATION_FAILED';
  }

  return {
    valid: errors.length === 0,
    errors,
    inferredKillReason,
  };
}

/**
 * Computes normalized ladder weights for density N in {2..5}.
 * Default is `pyramid` (progressive: heavier at deeper/better-priced limit rungs).
 */
export function computeLadderWeights(
  density: 2 | 3 | 4 | 5,
  sizingMode: JevSizingMode = 'pyramid'
): number[] {
  if (sizingMode === 'equal') {
    return Array.from({ length: density }, () => 1 / density);
  }
  const denom = (density * (density + 1)) / 2;
  return Array.from({ length: density }, (_, idx) => (idx + 1) / denom);
}

/**
 * Deterministically translates a validated snapshot + battery decision into a symmetric
 * LONG (s=+1) or SHORT (s=-1) execution ladder plan with exact risk-cap & net-RR metrics.
 */
export function buildBidirectionalLadderPlan(
  snapshot: JevTensorSnapshot,
  decision: JevBatteryDecision,
  equityUsd: number,
  policy: JevRouterPolicyConfig = DEFAULT_JEV_ROUTER_POLICY,
  opts?: { tickSize?: number; qtyStep?: number; sizingMode?: JevSizingMode }
): { plan: JevExecutionLadderPlan | null; killReason: JevKillReason | null; error?: string } {
  if (
    decision.Q4_ENTRY_MODE === 'NO_TRADE' ||
    decision.Q3_DIRECTION === 'NEUTRAL' ||
    !Number.isFinite(equityUsd) ||
    equityUsd <= 0
  ) {
    return {
      plan: null,
      killReason: decision.Q9_KILL_REASON ?? 'NEUTRAL_DIRECTION',
      error: 'Cannot build ladder plan for NO_TRADE, NEUTRAL direction, or non-positive equity.',
    };
  }

  const direction = decision.Q3_DIRECTION;
  const isLong = direction === 'LONG';
  const sign = isLong ? 1 : -1;
  const sizingMode: JevSizingMode = opts?.sizingMode ?? policy.sizingMode;
  const density = decision.Q5_LADDER_DENSITY;
  const tickSize = opts?.tickSize ?? 0.01;
  const qtyStep = opts?.qtyStep ?? 0.0001;
  const atr = snapshot.regime.atr_1m;

  const isScaled = decision.Q4_ENTRY_MODE === 'SCALED_LIMIT_LADDER';
  const epsilonPassive = Math.max(tickSize, policy.passiveOffsetAtrMult * atr);

  let anchorPrice: number;
  if (isScaled) {
    anchorPrice = isLong
      ? floorTick(snapshot.best_ask - epsilonPassive, tickSize)
      : ceilTick(snapshot.best_bid + epsilonPassive, tickSize);
    // Guarantee strict maker-side boundary even on coarse ticks
    if (isLong && anchorPrice >= snapshot.best_ask) {
      anchorPrice = roundTo(snapshot.best_ask - tickSize, 10);
    }
    if (!isLong && anchorPrice <= snapshot.best_bid) {
      anchorPrice = roundTo(snapshot.best_bid + tickSize, 10);
    }
  } else {
    anchorPrice = isLong ? snapshot.best_ask : snapshot.best_bid;
  }

  if (anchorPrice <= 0) {
    return {
      plan: null,
      killReason: 'DEGRADED_TENSOR_OR_API',
      error: 'Computed anchorPrice is non-positive.',
    };
  }

  const rungSpacingPrice = roundTo(decision.Q6_GRID_SPACING_ATR_MULT * atr, 10);
  const weights = isScaled ? computeLadderWeights(density, sizingMode) : [1.0];
  const activeCount = weights.length;

  const entryPrices: number[] = [];
  for (let i = 0; i < activeCount; i++) {
    const rawPrice = anchorPrice - sign * i * rungSpacingPrice;
    const snapped = isLong ? floorTick(rawPrice, tickSize) : ceilTick(rawPrice, tickSize);
    if (snapped <= 0) {
      return {
        plan: null,
        killReason: 'DEGRADED_TENSOR_OR_API',
        error: `Entry rung ${i + 1} computed non-positive price.`,
      };
    }
    entryPrices.push(snapped);
  }

  const weightedAvgEntry = roundTo(
    entryPrices.reduce((acc, price, idx) => acc + weights[idx] * price, 0),
    10
  );

  const extremeEntryPrice = entryPrices[entryPrices.length - 1];
  const rawStop = extremeEntryPrice - sign * policy.stopBufferAtrMult * atr;
  const initialStopPrice = isLong ? floorTick(rawStop, tickSize) : ceilTick(rawStop, tickSize);
  const stopDistanceFromAvgEntry = roundTo(Math.abs(weightedAvgEntry - initialStopPrice), 10);

  if (initialStopPrice <= 0 || stopDistanceFromAvgEntry <= 0) {
    return {
      plan: null,
      killReason: 'DEGRADED_TENSOR_OR_API',
      error: 'Initial stop-loss price or stop distance is non-positive.',
    };
  }

  const liveSpreadBps = snapshot.orderflow.spread_bps;
  const entryCostBps = isScaled
    ? policy.makerFeeBps
    : policy.takerFeeBps + 0.5 * liveSpreadBps + policy.estimatedSlippageBps;
  const tpExitCostBps = policy.makerFeeBps + 0.5 * policy.estimatedSlippageBps;
  const stopExitCostBps =
    policy.takerFeeBps + 0.5 * liveSpreadBps + policy.estimatedSlippageBps;
  const roundTripCostBps = roundTo(entryCostBps + stopExitCostBps, 4);
  const roundTripCostRate = roundTripCostBps / 10_000;
  const tpRoundTripCostRate = (entryCostBps + tpExitCostBps) / 10_000;

  // Risk-cap sizing: floor_step guarantees total risk <= max_risk_per_setup_pct
  const maxRiskAllowedUsd = roundTo((equityUsd * policy.maxRiskPerSetupPct) / 100, 6);
  const netRiskPerUnit = stopDistanceFromAvgEntry + weightedAvgEntry * roundTripCostRate;
  const targetTotalQty = maxRiskAllowedUsd / netRiskPerUnit;

  const entryRungs: JevLadderRung[] = entryPrices.map((price, idx) => {
    const qty = floorStep(weights[idx] * targetTotalQty, qtyStep);
    const unitRisk = Math.abs(price - initialStopPrice) + price * roundTripCostRate;
    const spacingBps = roundTo((rungSpacingPrice / price) * 10_000, 4);
    return {
      rungIndex: idx + 1,
      side: isLong ? 'BUY' : 'SELL',
      orderType: isScaled ? 'LIMIT' : 'MARKET',
      postOnly: isScaled,
      price,
      weight: roundTo(weights[idx], 6),
      qty,
      notionalUsd: roundTo(qty * price, 4),
      estimatedRiskUsd: roundTo(qty * unitRisk, 6),
      spacingBps,
    };
  });

  const totalQty = roundTo(
    entryRungs.reduce((acc, rung) => acc + rung.qty, 0),
    10
  );
  if (totalQty <= 0) {
    return {
      plan: null,
      killReason: 'EXPOSURE_LIMIT_EXCEEDED',
      error: 'Computed ladder quantity rounds down to zero under qtyStep and risk cap.',
    };
  }

  const totalNotionalUsd = roundTo(
    entryRungs.reduce((acc, rung) => acc + rung.notionalUsd, 0),
    4
  );
  const computedTotalRiskUsd = roundTo(
    entryRungs.reduce((acc, rung) => acc + rung.estimatedRiskUsd, 0),
    6
  );
  const computedTotalRiskPct = roundTo((computedTotalRiskUsd / equityUsd) * 100, 6);

  // Symmetric Partial Take-Profit Ladder (OCO Reduce-Only)
  const tpCount = density;
  const tpEqualWeight = 1 / tpCount;
  let remainingTpQty = totalQty;
  const takeProfitRungs: JevTakeProfitRung[] = [];

  for (let j = 0; j < tpCount; j++) {
    const rMult =
      policy.tpRMultipliers[j] ??
      roundTo(1.2 + j * 0.6, 2);
    const rawTp = weightedAvgEntry + sign * rMult * stopDistanceFromAvgEntry;
    const tpPrice = isLong ? ceilTick(rawTp, tickSize) : floorTick(rawTp, tickSize);
    const isLast = j === tpCount - 1;
    const qty = isLast
      ? roundTo(Math.max(0, remainingTpQty), 10)
      : floorStep(totalQty * tpEqualWeight, qtyStep);
    remainingTpQty = roundTo(Math.max(0, remainingTpQty - qty), 10);

    takeProfitRungs.push({
      tpIndex: j + 1,
      side: isLong ? 'SELL' : 'BUY',
      orderType: 'LIMIT',
      reduceOnly: true,
      ocoGroup: true,
      rMultiple: rMult,
      price: tpPrice,
      weight: roundTo(tpEqualWeight, 6),
      qty,
    });
  }

  const weightedTpDistance = takeProfitRungs.reduce(
    (acc, tp) => acc + tp.weight * Math.abs(tp.price - weightedAvgEntry),
    0
  );
  const netRewardPerUnit = roundTo(
    weightedTpDistance - weightedAvgEntry * tpRoundTripCostRate,
    10
  );
  const netRrAfterCosts =
    netRewardPerUnit > 0 && netRiskPerUnit > 0
      ? roundTo(netRewardPerUnit / netRiskPerUnit, 4)
      : 0;

  const estimatedTotalCostUsd = roundTo(totalNotionalUsd * roundTripCostRate, 4);

  const computedFees: JevComputedFees = {
    maker_fee_bps: policy.makerFeeBps,
    taker_fee_bps: policy.takerFeeBps,
    live_spread_bps: roundTo(liveSpreadBps, 4),
    estimated_slippage_bps: policy.estimatedSlippageBps,
    entry_cost_bps: roundTo(entryCostBps, 4),
    tp_exit_cost_bps: roundTo(tpExitCostBps, 4),
    stop_exit_cost_bps: roundTo(stopExitCostBps, 4),
    round_trip_cost_bps: roundTripCostBps,
    estimated_total_cost_usd: estimatedTotalCostUsd,
  };

  return {
    plan: {
      symbol: snapshot.symbol,
      direction,
      entryMode: decision.Q4_ENTRY_MODE,
      sizingMode,
      density,
      anchorPrice,
      weightedAvgEntry,
      rungSpacingPrice,
      totalQty,
      totalNotionalUsd,
      maxRiskAllowedUsd,
      computedTotalRiskUsd,
      computedTotalRiskPct,
      entryRungs,
      takeProfitRungs,
      groupedStop: {
        side: isLong ? 'SELL' : 'BUY',
        orderType: 'STOP',
        reduceOnly: true,
        syncMode: decision.Q7_STOP_SYNC_MODE,
        initialStopPrice,
        totalProtectedQty: totalQty,
        stopDistanceFromAvgEntry,
      },
      computedFees,
      netRewardPerUnit,
      netRiskPerUnit: roundTo(netRiskPerUnit, 10),
      netRrAfterCosts,
      ttlSeconds: policy.ttlSeconds,
    },
    killReason: null,
  };
}

/**
 * Computes the deterministic `NET_BREAKEVEN_LOCK` stop-loss synchronization triggered by TP1 fill.
 * Mirror-symmetric for LONG (SL_BE > avgFillPrice) and SHORT (SL_BE < avgFillPrice),
 * monotonically protective, and cancels all remaining unfilled entry rungs.
 */
export function computeNetBreakevenStopSync(input: JevStopSyncInput): JevStopSyncUpdate {
  const isLong = input.direction === 'LONG';
  const tickSize = input.tickSize ?? 0.01;
  const qtyStep = input.qtyStep ?? 0.0001;
  const beBufferBps = input.beBufferBps ?? DEFAULT_JEV_ROUTER_POLICY.beBufferBps;

  if (
    !isFiniteNumber(input.avgFillPrice) ||
    input.avgFillPrice <= 0 ||
    !isFiniteNumber(input.filledQty) ||
    input.filledQty <= 0 ||
    !isFiniteNumber(input.tp1FilledQty) ||
    input.tp1FilledQty < 0 ||
    input.tp1FilledQty >= input.filledQty
  ) {
    throw new Error('Invalid TP1 partial-fill quantities or average fill price for stop sync.');
  }

  const remainingQty = floorStep(input.filledQty - input.tp1FilledQty, qtyStep);
  const roundTripCostRate = (input.entryCostBps + input.stopExitCostBps) / 10_000;
  const totalOffsetRate = roundTripCostRate + beBufferBps / 10_000;

  const computedBreakevenPrice = isLong
    ? ceilTick(input.avgFillPrice * (1 + totalOffsetRate), tickSize)
    : floorTick(input.avgFillPrice * (1 - totalOffsetRate), tickSize);

  // Monotonic protective guard: never loosen stop against open position
  const newStopPrice = isLong
    ? Math.max(input.currentStopPrice, computedBreakevenPrice)
    : Math.min(input.currentStopPrice, computedBreakevenPrice);

  const monotonicGuardApplied = newStopPrice !== computedBreakevenPrice;

  return {
    direction: input.direction,
    stopSide: isLong ? 'SELL' : 'BUY',
    syncMode: 'NET_BREAKEVEN_LOCK',
    previousStopPrice: input.currentStopPrice,
    computedBreakevenPrice,
    newStopPrice,
    remainingQty,
    cancelUnfilledEntries: true,
    roundTripCostRate: roundTo(roundTripCostRate, 8),
    monotonicGuardApplied,
  };
}

const FSM_TRANSITION_TABLE: Record<JevFsmState, Partial<Record<JevFsmEvent, JevFsmState>>> = {
  IDLE: {
    TENSOR_TICK_CONFIRMED: 'EVAL_TENSORS',
  },
  EVAL_TENSORS: {
    QUARANTINE_DETECTED: 'QUARANTINED',
    TENSOR_INVALID: 'IDLE',
    TENSORS_OK: 'BATTERY_CALL',
  },
  BATTERY_CALL: {
    API_ERROR_OR_TIMEOUT: 'IDLE',
    SCHEMA_INVALID: 'IDLE',
    BATTERY_OK: 'VALIDATE_GATES',
  },
  VALIDATE_GATES: {
    HARD_RISK_BREACH: 'QUARANTINED',
    GATE_REJECTED: 'IDLE',
    GATES_PASSED: 'PLACE_LADDER',
  },
  PLACE_LADDER: {
    STALE_OR_REGIME_FLIP: 'CLOSED',
    ENTRY_FILL_PARTIAL_OR_FULL: 'TRAIL_GROUP',
  },
  TRAIL_GROUP: {
    UNFILLED_ENTRY_EXPIRED: 'TRAIL_GROUP',
    TP1_FILLED: 'TRAIL_GROUP',
    TRAIL_UPDATE: 'TRAIL_GROUP',
    POSITION_FLAT: 'CLOSED',
  },
  CLOSED: {
    ARCHIVE_DONE: 'IDLE',
  },
  QUARANTINED: {
    OPERATOR_CLEAR: 'IDLE',
  },
};

/**
 * Verifies and executes deterministic JEV-Router FSM transitions matching `jev_router_fsm.md`.
 */
export function transitionJevFsm(
  currentState: JevFsmState,
  event: JevFsmEvent
): JevFsmTransitionResult {
  const nextState = FSM_TRANSITION_TABLE[currentState]?.[event];
  if (!nextState) {
    return {
      valid: false,
      from: currentState,
      event,
      to: currentState,
      error: `Illegal JEV-Router FSM transition: (${currentState}) --[${event}]--> undefined.`,
    };
  }
  return {
    valid: true,
    from: currentState,
    event,
    to: nextState,
  };
}

function buildAuditRecord(params: {
  snapshot: JevTensorSnapshot | null;
  snapshotHash: string;
  fsmFrom: JevFsmState;
  fsmTo: JevFsmState;
  action: JevAuditRecord['action'];
  killReason: JevKillReason | null;
  apiErrorCode?: string | null;
  decision: JevBatteryDecision | null;
  ladderPlan: JevExecutionLadderPlan | null;
  nowIso: string;
}): JevAuditRecord {
  const shortHash = params.snapshotHash.replace(/^sha256:/, '').slice(0, 8);
  const compactTs = params.nowIso.replace(/[-:.]/g, '').slice(0, 15) + 'Z';
  return {
    audit_id: `jev_${compactTs}_${shortHash}`,
    utc_ts: params.nowIso,
    symbol: params.snapshot?.symbol ?? 'UNKNOWN',
    mode: params.snapshot?.account_risk?.mode ?? 'PAPER',
    fsm_from: params.fsmFrom,
    fsm_to: params.fsmTo,
    action: params.action,
    kill_reason: params.killReason,
    api_error_code: params.apiErrorCode ?? null,
    tensor_snapshot_hash: params.snapshotHash,
    battery_response_json: params.decision,
    computed_fees: params.ladderPlan?.computedFees ?? null,
    net_rr_after_costs: params.ladderPlan?.netRrAfterCosts ?? null,
    ladder_plan_summary: params.ladderPlan
      ? {
          direction: params.ladderPlan.direction,
          sizing_mode: params.ladderPlan.sizingMode,
          density: params.ladderPlan.density,
          total_risk_pct: params.ladderPlan.computedTotalRiskPct,
          ttl_seconds: params.ladderPlan.ttlSeconds,
        }
      : null,
  };
}

/**
 * Full deterministic `EVAL_TENSORS` + `VALIDATE_GATES` + Order-Mapping gate engine.
 * Evaluates every guardrail (zero look-ahead, quarantine, LIVE auth, schema, Q1/Q3 conflict,
 * Q8 >= 0.65, spread, slippage gate, book depth, exposure cap, drawdown cap, net-RR after costs)
 * and emits an immutable audit record for every decision.
 */
export function evaluateJevRouterGates(
  snapshot: JevTensorSnapshot,
  decision: JevBatteryDecision,
  equityUsd: number,
  policy: JevRouterPolicyConfig = DEFAULT_JEV_ROUTER_POLICY,
  opts?: {
    nowMs?: number;
    tickSize?: number;
    qtyStep?: number;
    sizingMode?: JevSizingMode;
    apiErrorCode?: string | null;
  }
): JevRouterEvaluationResult {
  const nowMs = opts?.nowMs ?? Date.parse(snapshot.utc_ts);
  const nowIso = new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString();
  const snapshotHash = computeTensorSnapshotHash(snapshot);

  const reject = (
    fsmFrom: JevFsmState,
    fsmTo: JevFsmState,
    action: JevAuditRecord['action'],
    killReason: JevKillReason,
    errors: string[],
    ladderPlan: JevExecutionLadderPlan | null = null
  ): JevRouterEvaluationResult => ({
    approved: false,
    action,
    fsmFrom,
    fsmTo,
    killReason,
    errors,
    ladderPlan,
    auditRecord: buildAuditRecord({
      snapshot,
      snapshotHash,
      fsmFrom,
      fsmTo,
      action,
      killReason,
      apiErrorCode: opts?.apiErrorCode ?? null,
      decision,
      ladderPlan,
      nowIso,
    }),
  });

  // 1. Tensor validation (EVAL_TENSORS)
  const tensorCheck = validateTensorSnapshot(snapshot, policy, nowMs);
  if (!tensorCheck.valid) {
    if (tensorCheck.quarantined) {
      return reject(
        'EVAL_TENSORS',
        'QUARANTINED',
        'QUARANTINE_LOCK',
        'QUARANTINE_ACTIVE',
        tensorCheck.errors
      );
    }
    return reject(
      'EVAL_TENSORS',
      'IDLE',
      'HOLD_NO_TRADE',
      tensorCheck.killReason ?? 'DEGRADED_TENSOR_OR_API',
      tensorCheck.errors
    );
  }

  // 2. Hard account drawdown / quarantine check (VALIDATE_GATES -> QUARANTINED)
  if (snapshot.account_risk.drawdown_session_pct >= policy.maxSessionDrawdownPct) {
    return reject(
      'VALIDATE_GATES',
      'QUARANTINED',
      'QUARANTINE_LOCK',
      'DRAWDOWN_LIMIT_EXCEEDED',
      [
        `Session drawdown ${snapshot.account_risk.drawdown_session_pct}% >= max ${policy.maxSessionDrawdownPct}%.`,
      ]
    );
  }

  // 3. Battery schema & logical invariants
  const schemaCheck = validateBatteryDecisionSchema(decision, policy);
  if (!schemaCheck.valid) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      schemaCheck.inferredKillReason ?? 'SCHEMA_VALIDATION_FAILED',
      schemaCheck.errors
    );
  }

  // 4. Battery explicit NO_TRADE or confidence / regime / direction gates
  if (decision.Q4_ENTRY_MODE === 'NO_TRADE') {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      decision.Q9_KILL_REASON ?? 'CONFLICTING_TENSORS',
      [`Statistical Battery returned NO_TRADE (${decision.Q9_KILL_REASON}).`]
    );
  }

  if (decision.Q8_CONFIDENCE_SCORE < policy.minConfidence) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'CONFIDENCE_BELOW_THRESHOLD',
      [`Q8_CONFIDENCE_SCORE ${decision.Q8_CONFIDENCE_SCORE} < ${policy.minConfidence}.`]
    );
  }

  // 5. LIVE execution authorization gate (PAPER and LIVE share all other checks)
  if (
    snapshot.account_risk.mode === 'LIVE' &&
    snapshot.account_risk.live_execution_authorized !== true
  ) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'LIVE_MODE_NOT_AUTHORIZED',
      ['LIVE execution requested without account_risk.live_execution_authorized === true.']
    );
  }

  // 6. Microstructure & slippage gates
  if (snapshot.account_risk.slippage_gate_status !== 'OPEN') {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'SLIPPAGE_GATE_BLOCKED',
      [`account_risk.slippage_gate_status is ${snapshot.account_risk.slippage_gate_status} (requires OPEN).`]
    );
  }

  if (snapshot.orderflow.spread_bps > policy.maxSpreadBps) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'SPREAD_EXCEEDED',
      [`Live spread ${snapshot.orderflow.spread_bps} bps > max ${policy.maxSpreadBps} bps.`]
    );
  }

  if (snapshot.orderflow.book_depth_ratio_l5 < policy.minBookDepthRatioL5) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'BOOK_DEPTH_INSUFFICIENT',
      [
        `L5 book depth ratio ${snapshot.orderflow.book_depth_ratio_l5} < min ${policy.minBookDepthRatioL5}.`,
      ]
    );
  }

  // 7. Compute symmetric bidirectional order ladder + realistic costs
  const built = buildBidirectionalLadderPlan(snapshot, decision, equityUsd, policy, {
    tickSize: opts?.tickSize,
    qtyStep: opts?.qtyStep,
    sizingMode: opts?.sizingMode,
  });

  if (!built.plan) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      built.killReason ?? 'DEGRADED_TENSOR_OR_API',
      [built.error ?? 'Failed to compute execution ladder plan.']
    );
  }

  const plan = built.plan;

  // 8. Per-rung spacing vs spread invariant (only for SCALED_LIMIT_LADDER)
  if (plan.entryMode === 'SCALED_LIMIT_LADDER') {
    const minSpacingBps = policy.minRungSpacingToSpreadRatio * snapshot.orderflow.spread_bps;
    const violatedRung = plan.entryRungs.find((r) => r.spacingBps < minSpacingBps);
    if (violatedRung) {
      return reject(
        'VALIDATE_GATES',
        'IDLE',
        'HOLD_NO_TRADE',
        'SPREAD_EXCEEDED',
        [
          `Rung #${violatedRung.rungIndex} spacing ${violatedRung.spacingBps} bps < ${policy.minRungSpacingToSpreadRatio}x live spread (${minSpacingBps} bps).`,
        ],
        plan
      );
    }
  }

  // 9. Positions-cap & total exposure check
  if (plan.computedTotalRiskPct > policy.maxRiskPerSetupPct + 1e-6) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'EXPOSURE_LIMIT_EXCEEDED',
      [
        `Computed setup risk ${plan.computedTotalRiskPct}% exceeds max_risk_per_setup_pct ${policy.maxRiskPerSetupPct}%.`,
      ],
      plan
    );
  }

  const projectedExposure = snapshot.account_risk.active_exposure_pct + plan.computedTotalRiskPct;
  if (projectedExposure > policy.maxTotalExposurePct + 1e-6) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'EXPOSURE_LIMIT_EXCEEDED',
      [
        `Projected total exposure ${projectedExposure.toFixed(3)}% exceeds max ${policy.maxTotalExposurePct}%.`,
      ],
      plan
    );
  }

  // 10. Net reward-to-risk after realistic fees, spread, and slippage
  if (plan.netRewardPerUnit <= 0 || plan.netRrAfterCosts < policy.minRrThreshold) {
    return reject(
      'VALIDATE_GATES',
      'IDLE',
      'HOLD_NO_TRADE',
      'NET_RR_BELOW_THRESHOLD',
      [
        `net_rr_after_costs (${plan.netRrAfterCosts}) < min_rr_threshold (${policy.minRrThreshold}).`,
      ],
      plan
    );
  }

  // All gates passed -> PLACE_LADDER
  const action: JevAuditRecord['action'] =
    plan.entryMode === 'SCALED_LIMIT_LADDER'
      ? 'PLACE_SCALED_LIMIT_LADDER'
      : 'PLACE_SINGLE_MARKET';

  return {
    approved: true,
    action,
    fsmFrom: 'VALIDATE_GATES',
    fsmTo: 'PLACE_LADDER',
    killReason: null,
    errors: [],
    ladderPlan: plan,
    auditRecord: buildAuditRecord({
      snapshot,
      snapshotHash,
      fsmFrom: 'VALIDATE_GATES',
      fsmTo: 'PLACE_LADDER',
      action,
      killReason: null,
      decision,
      ladderPlan: plan,
      nowIso,
    }),
  };
}
