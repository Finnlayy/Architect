/**
 * Bull/Bear debate desk (TradingAgents-inspired, Feature 2).
 *
 * LLM path: one structured gateway call producing N debate rounds.
 * Fallback: deterministic heuristic debate from signal metrics — always
 * works offline. Past settled journal reflections are injected into the
 * prompt so the desk learns from realized PnL.
 */

import type { RawSignal, DebateResult, OrderbookData } from '../types/trading';
import { generateLlmJson } from './llmGateway';
import { reflectionsForSymbol } from './decisionJournal';

const DEFAULT_ROUNDS = Number(process.env.DEBATE_MAX_ROUNDS || 2);

function ctx(signal: RawSignal, book?: OrderbookData): string {
  return `Symbol: ${signal.symbol} | Direction: ${signal.direction} | Confidence: ${(signal.confidence * 100).toFixed(0)}%
Expected alpha: ${signal.expectedAlphaBps} bps | Suggested size: $${signal.suggestedSizeUsd}
Metrics: zScore=${signal.rawMetrics.zScore?.toFixed(2) ?? 'n/a'}, imbalance=${signal.rawMetrics.imbalanceRatio?.toFixed(3) ?? 'n/a'}, volRatio=${signal.rawMetrics.volRatio?.toFixed(2) ?? 'n/a'}
Orderbook: spread=${book ? book.spreadBps.toFixed(1) + ' bps' : 'n/a'}, last=$${book?.lastPrice ?? 'n/a'}`;
}

export async function runBullBearDebate(
  signal: RawSignal,
  book?: OrderbookData,
  maxRounds = DEFAULT_ROUNDS
): Promise<DebateResult> {
  const base = {
    signalId: signal.id,
    symbol: signal.symbol,
    direction: signal.direction,
    maxRounds,
    timestamp: Date.now(),
    reflectionsInjected: reflectionsForSymbol(signal.symbol),
  };
  const mem = base.reflectionsInjected.length
    ? base.reflectionsInjected.map((r) => `- [${r.outcome} ${r.realizedPnlPct}%] ${r.reflection}`).join('\n')
    : 'none yet';

  // --- LLM path: one structured call --------------------------------------
  const llm = await generateLlmJson<{
    rounds: { bull: string; bear: string }[];
    bullScore: number;
    bearScore: number;
    consensus: 'BULLISH' | 'BEARISH' | 'MIXED';
    summary: string;
  }>(
    `You run a bull vs bear debate desk for a crypto quant fund, debating this trade signal:
${ctx(signal, book)}

Past decisions on ${signal.symbol} (learn from them):
${mem}

Run exactly ${maxRounds} debate round(s). Bull argues FOR the ${signal.direction} trade with evidence; bear argues AGAINST, attacking weak points (volatility, liquidity, crowded positioning, thesis risk). Be specific, reference the metrics above, and engage each other's previous argument.`
  );

  if (llm && llm.rounds?.length) {
    return {
      ...base,
      rounds: llm.rounds.map((r, i) => ({ round: i + 1, bull: r.bull, bear: r.bear })),
      bullScore: llm.bullScore,
      bearScore: llm.bearScore,
      consensus: llm.consensus,
      summary: llm.summary,
      usedLlm: true,
    };
  }

  // --- Heuristic fallback (works offline) ---------------------------------
  const z = signal.rawMetrics.zScore ?? 0;
  const vol = signal.rawMetrics.volRatio ?? 1;
  const imb = signal.rawMetrics.imbalanceRatio ?? 0;
  const spread = book?.spreadBps ?? 3;

  const bullPts: string[] = [
    `z-Score ${z.toFixed(2)} supports continuation`,
    `orderflow imbalance ${imb.toFixed(3)} favors ${signal.direction}`,
  ];
  const bearPts: string[] = [];
  if (vol > 1.5) bearPts.push(`vol ratio ${vol.toFixed(2)} signals turbulent regime — dampening expected`);
  if (spread > 5) bearPts.push(`spread ${spread.toFixed(1)} bps eats ${(signal.expectedAlphaBps * 0.4).toFixed(0)} bps of the ${signal.expectedAlphaBps} bps alpha`);
  if (Math.abs(z) > 2.5) bearPts.push(`extreme z-Score ${z.toFixed(2)} — mean-reversion risk elevated`);
  if (!bearPts.length) bearPts.push('standard thesis risk: alpha horizon may expire before fill');

  const bullScore = Math.max(1, Math.min(10, Math.round(5 + z + imb * 10 + signal.confidence * 3 - (vol - 1) * 2)));
  const bearScore = Math.max(1, Math.min(10, Math.round(3 + (vol - 1) * 3 + spread * 0.3 + (Math.abs(z) > 2.5 ? 2 : 0))));
  const consensus = bullScore - bearScore >= 2 ? 'BULLISH' : bearScore - bullScore >= 2 ? 'BEARISH' : 'MIXED';

  const rounds = Array.from({ length: maxRounds }, (_, i) => ({
    round: i + 1,
    bull: `Bull Analyst: ${bullPts[i % bullPts.length]}. Confidence ${(signal.confidence * 100).toFixed(0)}% with ${signal.expectedAlphaBps} bps expected alpha justifies execution within M-gate budgets.`,
    bear: `Bear Analyst: ${bearPts[i % bearPts.length]}. I challenge the sizing given current conditions.`,
  }));

  return {
    ...base,
    rounds,
    bullScore,
    bearScore,
    consensus,
    summary: `Heuristic debate (offline): ${consensus} (Bull ${bullScore} vs Bear ${bearScore}).`,
    usedLlm: false,
  };
}
