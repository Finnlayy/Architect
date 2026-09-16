/**
 * Risk Management desk with FULL VETO POWER (TradingAgents-inspired, Feature 3).
 *
 * Unlike the deterministic M1–M8 gates (which size/route), this desk can
 * kill a trade outright with a written report — including trades that
 * passed every gate, e.g. when debate consensus opposes the direction.
 *
 * LLM path: structured gateway verdict (decision / confidence / flags / report).
 * Fallback: rule-based escalation — REJECTED gates or strong debate
 * opposition → VETO; stress flags → MODIFY; else APPROVE.
 */

import type {
  RawSignal,
  JudgeVerdict,
  PortfolioState,
  RiskVetoReport,
  DebateResult,
  OrderbookData,
} from '../types/trading';
import { generateLlmJson } from './llmGateway';
import { reflectionsForSymbol } from './decisionJournal';

export async function evaluateRiskVeto(
  signal: RawSignal,
  verdict: JudgeVerdict,
  portfolio: PortfolioState,
  debate: DebateResult,
  book?: OrderbookData
): Promise<RiskVetoReport> {
  const base = {
    signalId: signal.id,
    symbol: signal.symbol,
    timestamp: Date.now(),
    gateContext: verdict.gateResults.map((g) => ({ gateId: g.gateId, passed: g.passed, reason: g.reason })),
  };

  // Deterministic pre-flags (always computed — they feed both paths)
  const flags: string[] = [];
  if (verdict.status === 'REJECTED') flags.push(`M-gates rejected (${verdict.failedGate})`);
  if (book && book.spreadBps > 8) flags.push('spread above 8 bps stress level');
  if (portfolio.currentDrawdownPct > 4) flags.push(`drawdown ${portfolio.currentDrawdownPct.toFixed(1)}% approaching breaker`);
  if (
    (debate.consensus === 'BEARISH' && signal.direction === 'LONG') ||
    (debate.consensus === 'BULLISH' && signal.direction === 'SHORT')
  )
    flags.push(`debate consensus (${debate.consensus}) opposes the ${signal.direction} trade`);

  const mem =
    reflectionsForSymbol(signal.symbol)
      .map((r) => `- [${r.outcome} ${r.realizedPnlPct}%] ${r.reflection}`)
      .join('\n') || 'none yet';

  // --- LLM path -------------------------------------------------------------
  const llm = await generateLlmJson<{
    decision: 'APPROVE' | 'MODIFY' | 'VETO';
    confidence: number;
    riskFlags: string[];
    report: string;
  }>(
    `You are the Risk Management desk of a crypto quant fund with FULL VETO POWER over the Portfolio Manager.
Trade: ${signal.symbol} ${signal.direction}, size $${signal.suggestedSizeUsd}, confidence ${(signal.confidence * 100).toFixed(0)}%, alpha ${signal.expectedAlphaBps} bps.
M-gate audit: ${verdict.gateResults.map((g) => `${g.gateId}:${g.passed ? 'PASS' : 'FAIL'} (${g.reason})`).join(' | ')}
Portfolio: NAV $${portfolio.navUsd.toFixed(0)}, gross lev ${portfolio.grossLeverage.toFixed(2)}x, DD ${portfolio.currentDrawdownPct.toFixed(2)}%, CVaR $${portfolio.cvar99Usd.toFixed(0)}
Debate: consensus ${debate.consensus} (Bull ${debate.bullScore} / Bear ${debate.bearScore}). Summary: ${debate.summary}
Pre-computed flags: ${flags.join('; ') || 'none'}
Your past settled decisions on this symbol:
${mem}
Decide APPROVE / MODIFY (reduce size) / VETO. Write a blunt 3-5 sentence report naming concrete risks and, if vetoing, what would change your mind.`
  );

  if (llm?.decision) {
    return {
      ...base,
      decision: llm.decision,
      confidence: llm.confidence,
      riskFlags: [...new Set([...flags, ...(llm.riskFlags || [])])],
      report: llm.report,
      usedLlm: true,
    };
  }

  // --- Rule-based fallback --------------------------------------------------
  const decision: RiskVetoReport['decision'] =
    verdict.status === 'REJECTED' || flags.some((f) => f.startsWith('debate consensus'))
      ? 'VETO'
      : flags.length
        ? 'MODIFY'
        : 'APPROVE';

  return {
    ...base,
    decision,
    confidence: decision === 'APPROVE' ? 0.6 : decision === 'MODIFY' ? 0.75 : 0.9,
    riskFlags: flags.length ? flags : ['no elevated risk detected by rule-based scan'],
    report: `Rule-based risk desk (offline): ${decision}. ${flags.join('; ') || 'All M-gates passed, no stress flags — within mandate.'}`,
    usedLlm: false,
  };
}
