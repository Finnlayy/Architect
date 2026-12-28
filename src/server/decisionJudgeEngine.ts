import { GoogleGenAI } from '@google/genai';
import type {
  AgentBearOutput,
  AgentBullOutput,
  AgentJudgeOutput,
  AgentLessonRule,
  DecisionJudgeMetrics,
} from '../types/terminal';
import { getTensorLoopState } from './tensorClosedLoopEngine';
import { getMlStatus } from './mlInferenceBridge';
import { getCachedPredictionModelScores } from './predictionModelScoreCache';

const DECISIONS_MODEL = 'gemini-decision-2';

const SETUP_QUALITY_CRITERIA = [
  'Reject: poor edge, excessive fee/spread drag, conflicting signals, or strong risk veto.',
  'Weak: noisy or low-conviction setup with insufficient reward-to-risk after fees.',
  'Acceptable: coherent directional alignment, manageable risk, and positive estimated net edge.',
  'High-conviction: strong aligned catalyst, ML/closed-loop confirmation, clean liquidity, and clear asymmetric edge.',
];

let cachedDecisionsAi: GoogleGenAI | null = null;
let cachedDecisionsApiKey = '';

export class DecisionJudgeError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 502, code = 'DECISION_API_ERROR') {
    super(message);
    this.name = 'DecisionJudgeError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

function getDecisionsClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new DecisionJudgeError(
      'GEMINI_API_KEY fehlt auf dem Server. Bitte API-Key in Settings > Secrets hinterlegen.',
      400,
      'API_KEY_MISSING'
    );
  }
  if (!cachedDecisionsAi || cachedDecisionsApiKey !== apiKey) {
    // Decisions API is v1beta-only on @google/genai >= 3.2.0
    cachedDecisionsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedDecisionsApiKey = apiKey;
  }
  return cachedDecisionsAi;
}

export interface DecisionJudgeMarketInput {
  symbol: string;
  price: number;
  volumeDelta5mPct: number;
  change24hPct: number;
  pionexSpreadBps: number;
  pionexDepthUsd: number;
  ccxtLeadVenue: string;
  ccxtSpreadBps: number;
  lagSec: number;
  roundTripCostPct: number;
  headline?: string;
  newsSource?: string;
  newsAgeSec?: number;
  extraTerminalContext?: Record<string, unknown>;
}

export interface DecisionJudgeRequest {
  market: DecisionJudgeMarketInput;
  bull?: Pick<AgentBullOutput, 'thesis' | 'catalystStrength' | 'suggestedDirection'> | null;
  bear?: Pick<AgentBearOutput, 'counterThesis' | 'riskScore' | 'vetoRecommendation'> | null;
  lessons?: Pick<AgentLessonRule, 'id' | 'title' | 'ruleText' | 'preferredVenue'>[];
}

function buildLiveMlSnapshot(symbol: string): {
  summary: Record<string, unknown> | null;
  included: boolean;
} {
  try {
    const state = getTensorLoopState();
    const symUpper = (symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const matchingSamples = state.samples
      .filter((s) => {
        const sClean = String(s.symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        return sClean === symUpper || (symUpper.length >= 3 && sClean.includes(symUpper.slice(0, 3)));
      })
      .slice(0, 5)
      .map((s) => ({
        direction: s.direction,
        decision: s.decision,
        modelProbability: Number((s.modelScoreAtDecision ?? 0).toFixed(3)),
        bar3Outcome: s.bar3Outcome,
        bar3MovePct: Number((s.bar3MovePct ?? 0).toFixed(3)),
        outcome15mPct:
          typeof s.outcome15mPct === 'number' ? Number(s.outcome15mPct.toFixed(3)) : null,
        label: s.finalLabel,
      }));

    return {
      included: true,
      summary: {
        closedLoopEnabled: state.config.enabled,
        isEnforcing: state.isEnforcing,
        modelVersion: state.model.version,
        treeCount: state.model.treeCount,
        minProbabilityThreshold: state.config.minProbabilityThreshold,
        metrics: {
          labeledSamples: state.model.metrics.labeledSamples,
          positiveRatePct: state.model.metrics.positiveRatePct,
          valAccuracyPct: state.model.metrics.valAccuracyPct,
          valAucProxy: state.model.metrics.valAucProxy,
          valBrierScore: state.model.metrics.valBrierScore,
        },
        recentSymbolSignals: matchingSamples,
      },
    };
  } catch {
    return { summary: null, included: false };
  }
}

/**
 * Trained 30m model context for the judge: artifact/gate status plus the latest
 * cached snapshot scores. Purely informational — it never blocks execution.
 */
function buildPredictionModelsSnapshot(symbol: string): Record<string, unknown> {
  try {
    const status = getMlStatus();
    const symbols = ['BTC/USD', symbol.toUpperCase()];
    const scores: Record<string, unknown> = {};
    for (const sym of symbols) {
      const cached = getCachedPredictionModelScores(sym);
      if (!cached) continue;
      scores[sym] = {
        snapshotAt: cached.createdAt,
        xgb30m: cached.xgb30m,
        candleSeqNet: cached.candleSeqNet,
      };
    }
    return {
      included: Object.keys(scores).length > 0,
      runtimePresent: status.runtimePresent,
      models: Object.fromEntries(
        Object.entries(status.models).map(([id, m]) => [
          id,
          {
            accepted: m.accepted,
            artifactExists: m.artifactExists,
            trainedAt: m.trainedAt,
            reason: m.reason,
            valAccuracy: m.metrics?.valAccuracy ?? null,
            baselineAccuracy: m.metrics?.baselineAccuracy ?? null,
            valBrier: m.metrics?.valBrier ?? null,
            valRows: m.metrics?.valRows ?? null,
          },
        ])
      ),
      latestScores: scores,
    };
  } catch {
    return { included: false, models: {}, latestScores: {} };
  }
}

function normalizeHttpError(err: unknown): DecisionJudgeError {
  if (err instanceof DecisionJudgeError) return err;
  const anyErr = err as { status?: number; statusCode?: number; message?: string } | null;
  const rawMsg = String(anyErr?.message || err || 'Decisions API Fehler');
  const statusFromErr =
    typeof anyErr?.status === 'number'
      ? anyErr.status
      : typeof anyErr?.statusCode === 'number'
      ? anyErr.statusCode
      : 0;

  if (/403|PERMISSION_DENIED/i.test(rawMsg) || statusFromErr === 403) {
    return new DecisionJudgeError(
      'Decisions API Zugriff verweigert (403). Bitte API-Key in Settings > Secrets prüfen.',
      403,
      'PERMISSION_DENIED'
    );
  }
  if (/429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(rawMsg) || statusFromErr === 429) {
    return new DecisionJudgeError(
      'Decisions API Limit erreicht (429 RESOURCE_EXHAUSTED).',
      429,
      'RESOURCE_EXHAUSTED'
    );
  }
  if (/404|NOT_FOUND/i.test(rawMsg) || statusFromErr === 404) {
    return new DecisionJudgeError(
      'gemini-decision-2 Endpoint nicht gefunden (404). Prüfe v1beta-Konfiguration.',
      404,
      'NOT_FOUND'
    );
  }
  if (/400|API_KEY_INVALID|invalid/i.test(rawMsg) || statusFromErr === 400) {
    return new DecisionJudgeError(
      `Decisions API Anfrage abgelehnt: ${rawMsg.slice(0, 180)}`,
      400,
      'BAD_REQUEST'
    );
  }
  return new DecisionJudgeError(
    `gemini-decision-2 Fehler: ${rawMsg.slice(0, 200)}`,
    502,
    'DECISION_API_ERROR'
  );
}

/**
 * Evaluates final execution decision (Entry Yes/No, Long/Short/No-Trade, Venue, Setup Quality)
 * via Gemini Decisions API (`gemini-decision-2`) with zero generated output tokens.
 * Never returns simulated/heuristic fallback answers on API errors.
 */
export async function evaluateDecisionJudge(
  req: DecisionJudgeRequest
): Promise<AgentJudgeOutput> {
  const started = Date.now();
  const decisionsAi = getDecisionsClient();
  const mlSnapshot = buildLiveMlSnapshot(req.market.symbol);
  const predictionModels = buildPredictionModelsSnapshot(req.market.symbol);
  const lessons = req.lessons || [];

  const payload = {
    market: {
      symbol: req.market.symbol,
      price: req.market.price,
      change24hPct: req.market.change24hPct,
      volumeDelta5mPct: req.market.volumeDelta5mPct,
      pionexSpreadBps: req.market.pionexSpreadBps,
      pionexDepthUsd: req.market.pionexDepthUsd,
      ccxtLeadVenue: req.market.ccxtLeadVenue,
      ccxtSpreadBps: req.market.ccxtSpreadBps,
      lagSec: req.market.lagSec,
      roundTripCostPct: req.market.roundTripCostPct,
      headline: req.market.headline || null,
      newsSource: req.market.newsSource || null,
      newsAgeSec: req.market.newsAgeSec ?? null,
    },
    bullPlaedoyer: req.bull
      ? {
          thesis: req.bull.thesis,
          catalystStrength: req.bull.catalystStrength,
          suggestedDirection: req.bull.suggestedDirection,
        }
      : null,
    bearPlaedoyer: req.bear
      ? {
          counterThesis: req.bear.counterThesis,
          riskScore: req.bear.riskScore,
          vetoRecommendation: req.bear.vetoRecommendation,
        }
      : null,
    machineLearningClosedLoop: mlSnapshot.summary,
    predictionModels,
    lessonsLearned: lessons.slice(0, 4).map((l) => ({
      id: l.id,
      title: l.title,
      rule: l.ruleText,
      preferredVenue: l.preferredVenue,
    })),
    terminalSignals: req.market.extraTerminalContext || null,
  };

  let result: Awaited<ReturnType<GoogleGenAI['decisions']['create']>>;
  try {
    result = await decisionsAi.decisions.create({
      model: DECISIONS_MODEL,
      input: [
        {
          type: 'text',
          text:
            'Structured live trading terminal state, ML/XGBoost closed-loop metrics, and agent debate context:\n' +
            JSON.stringify(payload),
        },
      ],
      questions: {
        execute_entry: {
          type: 'noul',
          instructions:
            'Should the trading execution judge enter a live/paper position RIGHT NOW given the market snapshot, round-trip costs, spread/depth, ML closed-loop probabilities, Bull/Bear debate, and lessons learned? Prioritize capital preservation over chasing weak edges.',
          criteria: {
            true_description:
              'Clear net positive edge after fees and slippage, coherent directional signal, acceptable risk (no strong unrefuted bear veto), and sufficient liquidity.',
            false_description:
              'No trade: weak or conflicting signals, excessive fee/spread drag, unrefuted high-risk bear veto (riskScore >= 8 without extreme catalyst), or stale/unclear edge.',
          },
        },
        trade_action: {
          type: 'choice',
          instructions:
            'Which single final execution action is best supported by the terminal data, ML closed-loop context, and debate arguments right now?',
          criteria: {
            execute_long:
              'Enter a LONG position now: upward catalyst, positive momentum or ML alignment, and acceptable fee-adjusted risk.',
            execute_short:
              'Enter a SHORT position now: downward catalyst, bearish pressure or ML alignment, and acceptable fee-adjusted risk.',
            no_trade:
              'Stay flat and skip entry: insufficient net edge, conflicting signals, high risk veto, or unfavorable spread/fees.',
          },
        },
        target_exchange: {
          type: 'choice',
          instructions:
            'If entering a trade, which execution venue should be targeted based on spread, lead-lag stats, and lessons learned?',
          criteria: {
            pionex:
              'Execute on Pionex (preferred when CCXT leads Pionex or Pionex shows tighter execution / lesson preference).',
            ccxt:
              'Execute on CCXT lead exchange (preferred when liquidity/spread on lead venue dominates or Pionex lags unfavorably).',
            none: 'No venue selected because no trade should be executed.',
          },
        },
        setup_quality: {
          type: 'score',
          instructions:
            'Rate the overall trade setup quality on an ordered rubric from 0 (reject) to 3 (high-conviction asymmetric edge).',
          criteria: SETUP_QUALITY_CRITERIA,
        },
      },
    });
  } catch (err) {
    throw normalizeHttpError(err);
  }

  const answers = result?.answers;
  if (!answers) {
    const feedback = (result as { prompt_feedback?: { block_reason?: string } })?.prompt_feedback;
    const reason = feedback?.block_reason
      ? `Decisions API blockiert (${feedback.block_reason}).`
      : 'Decisions API lieferte keine answers zurück.';
    throw new DecisionJudgeError(reason, 400, 'EMPTY_DECISION_ANSWERS');
  }

  const entryAns = answers.execute_entry;
  const actionAns = answers.trade_action;
  const venueAns = answers.target_exchange;
  const qualityAns = answers.setup_quality;

  if (
    entryAns?.type !== 'noul' ||
    actionAns?.type !== 'choice' ||
    venueAns?.type !== 'choice' ||
    qualityAns?.type !== 'score'
  ) {
    throw new DecisionJudgeError(
      'Unerwartetes Antwortschema von gemini-decision-2 erhalten.',
      502,
      'INVALID_DECISION_SCHEMA'
    );
  }

  const entryProbability = Number(entryAns.noul.toFixed(4));
  const entryConfidence = Number(entryAns.confidence.toFixed(4));

  const actionChoiceRaw = actionAns.choice;
  const actionChoice: DecisionJudgeMetrics['actionChoice'] =
    actionChoiceRaw === 'execute_long' || actionChoiceRaw === 'execute_short'
      ? actionChoiceRaw
      : 'no_trade';

  const shouldExecute =
    entryProbability >= 0.5 &&
    actionChoice !== 'no_trade' &&
    actionAns.confidence >= 0.5;

  const decision: AgentJudgeOutput['decision'] = shouldExecute
    ? actionChoice === 'execute_long'
      ? 'EXECUTE_LONG'
      : 'EXECUTE_SHORT'
    : 'NO_TRADE';

  const venueChoiceRaw = venueAns.choice;
  const venueChoice: DecisionJudgeMetrics['venueChoice'] =
    venueChoiceRaw === 'pionex' || venueChoiceRaw === 'ccxt' ? venueChoiceRaw : 'none';

  const target_exchange: AgentJudgeOutput['target_exchange'] =
    decision === 'NO_TRADE'
      ? 'NONE'
      : venueChoice === 'ccxt'
      ? 'CCXT'
      : 'PIONEX';

  const setupQualityScore = Number(qualityAns.score.toFixed(2));
  const setupQualityMax = SETUP_QUALITY_CRITERIA.length - 1;
  const topQualityEntry = Object.entries(qualityAns.probabilities || {}).sort(
    ([, a], [, b]) => b - a
  )[0]?.[0];
  const rawQualityLabel =
    (topQualityEntry && qualityAns.legend?.[topQualityEntry]) ||
    SETUP_QUALITY_CRITERIA[Math.round(Math.max(0, Math.min(setupQualityMax, setupQualityScore)))] ||
    'Neutral';
  const setupQualityLabel = rawQualityLabel.split(':')[0].trim();

  const effectiveConfidence = shouldExecute
    ? Number(Math.min(entryProbability, actionAns.confidence).toFixed(2))
    : Number(Math.max(1 - entryProbability, actionAns.probabilities?.no_trade ?? 0).toFixed(2));

  const appliedLessonId = lessons[0]?.id ?? null;
  const pctEntry = Math.round(entryProbability * 100);
  const mlTag = mlSnapshot.included ? ' · ML aktiv' : '';
  const reasoningSummary =
    decision === 'NO_TRADE'
      ? `Decision-2: NO TRADE (Entry ${pctEntry}%, Qualität ${setupQualityScore}/${setupQualityMax}${mlTag}).`
      : `Decision-2: ${decision === 'EXECUTE_LONG' ? 'LONG' : 'SHORT'} ${target_exchange} (Entry ${pctEntry}%, Qualität ${setupQualityScore}/${setupQualityMax}${mlTag}).`;

  const decisionMetrics: DecisionJudgeMetrics = {
    model: 'gemini-decision-2',
    entryProbability,
    entryConfidence,
    actionChoice,
    actionProbabilities: actionAns.probabilities || {},
    venueChoice,
    venueProbabilities: venueAns.probabilities || {},
    setupQualityScore,
    setupQualityMax,
    setupQualityLabel,
    setupQualityConfidence: Number(qualityAns.confidence.toFixed(4)),
    outputTokens: 0,
    mlContextIncluded: mlSnapshot.included,
  };

  return {
    decision,
    target_exchange,
    confidence: Math.max(0, Math.min(1, effectiveConfidence)),
    reasoning_summary: reasoningSummary,
    applied_lesson_id: appliedLessonId,
    latencyMs: Date.now() - started,
    generatedBy: 'gemini-decision-2',
    decisionMetrics,
  };
}
