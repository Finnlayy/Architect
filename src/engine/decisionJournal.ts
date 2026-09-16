/**
 * Decision Journal — TradingAgents-style persistent decision log.
 *
 * Every judged signal is appended as a pending entry. A background job
 * settles entries after JOURNAL_SETTLE_HOURS (default 24h): it snapshots
 * the current market price as exit price, computes realized PnL and asks
 * the LLM for a one-paragraph reflection ("what worked, what didn't").
 * Past reflections are injected into future debate / risk prompts so the
 * Judge literally learns from its own track record.
 */

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import type {
  DecisionJournalEntry,
  JournalReflection,
  Direction,
} from '../types/trading';
import { generateLlmText } from './llmGateway';

const JOURNAL_PATH =
  process.env.JOURNAL_PATH || path.join(process.cwd(), 'data', 'decision-journal.json');
const SETTLE_AFTER_MS =
  Number(process.env.JOURNAL_SETTLE_HOURS || 24) * 60 * 60 * 1000;
const MAX_ENTRIES = Number(process.env.JOURNAL_MAX_ENTRIES || 500);

export interface MarketSnapshot {
  lastPrice: number;
}

export interface SymbolPriceLookup {
  (symbol: string): number | null;
}

function readEntries(): DecisionJournalEntry[] {
  try {
    if (!fs.existsSync(JOURNAL_PATH)) return [];
    const raw = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf-8'));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeEntries(entries: DecisionJournalEntry[]) {
  try {
    fs.mkdirSync(path.dirname(JOURNAL_PATH), { recursive: true });
    const trimmed = entries.length > MAX_ENTRIES ? entries.slice(-MAX_ENTRIES) : entries;
    fs.writeFileSync(JOURNAL_PATH, JSON.stringify(trimmed, null, 2));
  } catch (err: any) {
    console.warn('[Journal] write failed:', err?.message || err);
  }
}

export function appendDecision(entry: Omit<DecisionJournalEntry, 'id' | 'timestamp' | 'settled'>): DecisionJournalEntry {
  const full: DecisionJournalEntry = {
    ...entry,
    id: randomUUID().slice(0, 12),
    timestamp: Date.now(),
    settled: false,
  };
  const entries = readEntries();
  entries.push(full);
  writeEntries(entries);
  return full;
}

export function listJournal(symbol?: string): DecisionJournalEntry[] {
  const entries = readEntries();
  return symbol ? entries.filter((e) => e.symbol === symbol) : entries;
}

/** Most recent reflections per symbol — injected into future LLM prompts. */
export function reflectionsForSymbol(symbol: string, limit = 3): JournalReflection[] {
  return readEntries()
    .filter((e) => e.symbol === symbol && e.settled && e.reflection)
    .sort((a, b) => (b.settledAt || 0) - (a.settledAt || 0))
    .slice(0, limit)
    .map((e) => ({
      entryId: e.id,
      symbol: e.symbol,
      outcome: e.outcome || 'FLAT',
      realizedPnlPct: e.realizedPnlPct || 0,
      reflection: e.reflection || '',
    }));
}

export function journalStats(): { total: number; settled: number; winRate: number; avgPnlPct: number } {
  const entries = readEntries();
  const settled = entries.filter((e) => e.settled && e.outcome);
  const wins = settled.filter((e) => e.outcome === 'WIN').length;
  return {
    total: entries.length,
    settled: settled.length,
    winRate: settled.length ? Math.round((wins / settled.length) * 100) / 100 : 0,
    avgPnlPct: settled.length
      ? Math.round((settled.reduce((a, e) => a + (e.realizedPnlPct || 0), 0) / settled.length) * 100) / 100
      : 0,
  };
}

function templateReflection(e: DecisionJournalEntry): string {
  const dirWord = e.direction === 'LONG' ? 'Long' : 'Short';
  const pnl = (e.realizedPnlPct || 0).toFixed(2);
  const verdict =
    e.outcome === 'WIN'
      ? `The ${dirWord.toLowerCase()} thesis played out (+${pnl}%).`
      : e.outcome === 'LOSS'
        ? `The ${dirWord.toLowerCase()} thesis failed (${pnl}%).`
        : `Result was flat (${pnl}%).`;
  return `${verdict} Consensus was ${e.debateConsensus}, M-gates said ${e.status}, risk desk ${e.riskDecision}. ${
    e.outcome === 'WIN'
      ? 'Consider sizing similar setups more aggressively within M-gate budgets.'
      : 'Re-check whether the debate underestimated bear arguments or the risk desk missed a flag before repeating this pattern.'
  }`;
}

async function buildReflection(e: DecisionJournalEntry): Promise<string> {
  const prompt = `You are the reflection module of a crypto trading judge. One of your past decisions has now been settled with realized PnL.

Symbol: ${e.symbol}
Direction: ${e.direction}
Entry price: ${e.entryPrice}
Exit price: ${e.exitPrice}
Realized PnL: ${e.realizedPnlPct}%
Debate consensus at decision time: ${e.debateConsensus}
M-gate verdict: ${e.status}
Risk desk decision: ${e.riskDecision}
Thesis snapshot: ${e.thesis}

Write ONE concise paragraph (max 120 words) reflecting on what worked or what was missed, and one concrete rule for future decisions. Be blunt, no hedging.`;
  const res = await generateLlmText(prompt);
  return res?.text || templateReflection(e);
}

/**
 * Settle all due entries. Idempotent — entries are marked settled exactly once.
 * Returns number of newly settled entries.
 */
export async function settleDueEntries(getPrice: SymbolPriceLookup): Promise<number> {
  const entries = readEntries();
  const now = Date.now();
  let changed = 0;

  for (const e of entries) {
    if (e.settled || !e.entryPrice) continue;
    if (now - e.timestamp < SETTLE_AFTER_MS) continue;
    const exit = getPrice(e.symbol);
    if (!exit || exit <= 0) continue; // market data unavailable — retry next cycle

    const dirSign = e.direction === 'LONG' ? 1 : -1;
    const pnlPct = Math.round(((exit - e.entryPrice) / e.entryPrice) * 100 * 100 * dirSign) / 100;
    e.exitPrice = exit;
    e.settledAt = now;
    e.settled = true;
    e.realizedPnlPct = pnlPct;
    e.realizedPnlUsd = Math.round(e.approvedSizeUsd * (pnlPct / 100) * 100) / 100;
    e.outcome = pnlPct > 0.25 ? 'WIN' : pnlPct < -0.25 ? 'LOSS' : 'FLAT';
    changed++;
  }

  if (changed > 0) writeEntries(entries);

  // Reflections generated after settlement (LLM call, best-effort)
  for (const e of entries) {
    if (e.settled && !e.reflection) {
      e.reflection = await buildReflection(e);
      e.reflectionGeneratedAt = Date.now();
      writeEntries(entries);
    }
  }

  return changed;
}
