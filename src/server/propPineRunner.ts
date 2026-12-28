import fs from 'fs';
import path from 'path';
import type { StrategyDefinition } from '../types/terminal';
import { createPineSession, retryable, tickSession, type FetchCandles, type StoredSession } from './pineLive';

/**
 * Strategy runs of the prop-firm challenges. Same execution as in the terminal, but every challenge has its
 * own frozen run. What was booked on the challenge account is stored with the challenge, not here.
 */

const STORE_PATH = path.resolve(process.cwd(), '.omega_prop_pine_live.json');

interface ChallengeRun {
  runId: string;
  strategy: StrategyDefinition;
  session: StoredSession;
}

let runs: Map<string, ChallengeRun> | null = null;

function store(): Map<string, ChallengeRun> {
  if (!runs) {
    const list: ChallengeRun[] = fs.existsSync(STORE_PATH) ? JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) : [];
    runs = new Map(list.map((r) => [r.runId, r]));
  }
  return runs;
}

function persist(): void {
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify([...store().values()]));
  fs.renameSync(tmp, STORE_PATH);
}

/** Checks the strategy on real prices and freezes it. Nothing is stored until addRun. */
export async function prepareRun(strategy: StrategyDefinition, fetchCandles: FetchCandles): Promise<ChallengeRun> {
  const frozen: StrategyDefinition = JSON.parse(JSON.stringify(strategy));
  const session = await createPineSession(frozen, fetchCandles);
  if (!(session.equity! > 0)) throw new Error('Die Strategie hat im Backtest ihr Kapital verloren und kann so nicht starten.');
  return { runId: `run_${Date.now()}_${Math.floor(Math.random() * 100000)}`, strategy: frozen, session };
}

export function addRun(run: ChallengeRun): void {
  store().set(run.runId, run);
  persist();
}

export const getRun = (runId: string | undefined): ChallengeRun | null => (runId && store().get(runId)) || null;

export function removeRun(runId: string | undefined): void {
  if (runId && store().delete(runId)) persist();
}

/** Drops runs without a challenge, e.g. after a crash between two writes. */
export function keepOnlyRuns(runIds: string[]): void {
  const extra = [...store().keys()].filter((id) => !runIds.includes(id));
  extra.forEach((id) => store().delete(id));
  if (extra.length) persist();
}

export interface RunOutcome {
  /** Last closed candle before this step. */
  from: number;
  error?: string;
  /** The error passes by itself, the strategy keeps running. */
  retry?: boolean;
  /** Candles were missing, so the strategy began again and knows none of its earlier trades. */
  restarted?: boolean;
}

/** Advances the given runs by the candles closed since the last step. onRun is called for each of them. */
export async function tickRuns(
  runIds: string[],
  fetchCandles: FetchCandles,
  onRun: (runId: string, session: StoredSession, outcome: RunOutcome) => void,
  now?: number
): Promise<void> {
  const fetch = retryable(fetchCandles);
  let changed = false;
  for (const runId of runIds) {
    const run = store().get(runId);
    if (!run) continue;
    const from = run.session.lastBarTime;
    let outcome: RunOutcome = { from };
    try {
      if (await tickSession(run.session, fetch, now ?? Date.now())) changed = true;
      if (run.session.lastError) outcome = { from, error: run.session.lastError, retry: true };
    } catch (err: any) {
      outcome = { from, error: err?.message || String(err), retry: err?.retry === true };
      if (err?.restart) {
        try {
          run.session = await createPineSession(run.strategy, fetch, now ?? Date.now());
          changed = true;
          outcome = { from, restarted: true };
        } catch (again: any) {
          outcome = { from, error: again?.message || String(again), retry: true };
        }
      }
    }
    if (store().get(runId) === run) onRun(runId, run.session, outcome);
  }
  if (changed) persist();
}
