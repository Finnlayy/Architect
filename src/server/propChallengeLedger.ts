import type { LivePaperChallengeStatus, PineLiveTrade } from '../types/terminal';

export type ChallengeAction =
  | 'PAUSE' | 'RESUME' | 'RESET' | 'TOGGLE_AUTO' | 'CLEAR_ACTIVE' | 'REMOVE'
  | 'DETACH_BOT' | 'ATTACH_BOT' | 'ABANDON';

/** A challenge stays valid until a rule breaks, it is passed, it times out or it is aborted. */
export const isChallengeValid = (s: { status: LivePaperChallengeStatus }): boolean =>
  s.status === 'ACTIVE' || s.status === 'PAUSED';

/** Challenges from before the strategies ran for real. They keep their fixed templates. */
export const usesOldLogic = (s: { engine?: 'STRATEGY' }): boolean => s.engine === undefined;

/** Reason why an action is refused, or null. None of these actions ever counts as a failure. */
export function refusedAction(
  s: { status: LivePaperChallengeStatus; engine?: 'STRATEGY'; run?: unknown },
  action: ChallengeAction
): string | null {
  const valid = isChallengeValid(s);
  if (action === 'RESET') return null;
  if (action === 'REMOVE' || action === 'CLEAR_ACTIVE') {
    return valid ? 'Diese Challenge ist noch gültig und kann nicht entfernt werden. Bitte zuerst „Challenge abbrechen“.' : null;
  }
  if (!valid) return 'Diese Challenge ist schon beendet.';
  if (action === 'PAUSE' && s.status !== 'ACTIVE') return 'Die Challenge ist schon pausiert.';
  if (action === 'RESUME' && s.status !== 'PAUSED') return 'Die Challenge läuft schon.';
  if ((action === 'TOGGLE_AUTO' || action === 'DETACH_BOT') && !s.run && !usesOldLogic(s)) {
    return 'In dieser Challenge ist gerade kein Bot eingesetzt.';
  }
  return null;
}

/** What has been booked for one entry of the script, in the script's own quantity. */
export interface BookedEntry { quantity: number; closed: number; skipped?: boolean }

export type BookingStep =
  | { type: 'OPEN'; entryId: string; side: 'LONG' | 'SHORT'; quantity: number; price: number; time: number }
  /** price null: the exit happened while the app was off, so it is filled at the current price. */
  | { type: 'CLOSE'; entryId: string; quantity: number; price: number | null; time: number }
  | { type: 'SKIP'; entryId: string; quantity: number; entryTime: number };

/** Entry a trade row belongs to. A partial exit splits one entry into several rows. */
export const entryIdOf = (key: string) => key.slice(0, key.lastIndexOf('|'));

/**
 * What still has to be booked so that the challenge account matches the script. Booked entries are never
 * booked again, so repeated runs, restarts and trades that were closed by hand give no second order.
 * Entries from before the last closed candle were missed while the app was off and are skipped.
 */
export function bookingSteps(
  trades: PineLiveTrade[],
  booked: Record<string, BookedEntry>,
  lastClosedBarTime: number
): BookingStep[] {
  const entries = new Map<string, PineLiveTrade[]>();
  for (const t of trades) {
    const id = entryIdOf(t.key);
    entries.set(id, [...(entries.get(id) || []), t]);
  }
  const steps: BookingStep[] = [];
  for (const [entryId, rows] of entries) {
    const quantity = rows.reduce((sum, t) => sum + t.quantity, 0);
    const old = booked[entryId];
    if (old?.skipped) continue;
    if (!old) {
      if (rows[0].entryTime < lastClosedBarTime) {
        steps.push({ type: 'SKIP', entryId, quantity, entryTime: rows[0].entryTime });
        continue;
      }
      steps.push({ type: 'OPEN', entryId, side: rows[0].side, quantity, price: rows[0].entryPrice, time: rows[0].entryTime });
    }
    let done = old?.closed ?? 0;
    const exits = rows.filter((t) => t.exitTime !== undefined).sort((a, b) => a.exitTime! - b.exitTime!);
    for (const t of exits) {
      const part = Math.min(done, t.quantity);
      done -= part;
      const rest = t.quantity - part;
      if (rest <= quantity * 1e-9) continue;
      steps.push({
        type: 'CLOSE',
        entryId,
        quantity: rest,
        price: t.exitTime! < lastClosedBarTime ? null : t.exitPrice!,
        time: t.exitTime!,
      });
    }
  }
  return steps;
}

/** Remembers a step as booked. A trade closed by hand is remembered with closed = quantity. */
export function markBooked(booked: Record<string, BookedEntry>, step: BookingStep): void {
  if (step.type === 'OPEN') booked[step.entryId] = { quantity: step.quantity, closed: 0 };
  else if (step.type === 'SKIP') booked[step.entryId] = { quantity: step.quantity, closed: 0, skipped: true };
  else booked[step.entryId].closed += step.quantity;
}
