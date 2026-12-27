/**
 * Tiny in-process cache for the trained-model scores of the latest 30m snapshot.
 *
 * It lives in its own module so the decision judge can read the scores without
 * importing the prediction engine (which itself reaches the debate engine that
 * calls the judge). No I/O, no inference, no cycles.
 */

export interface CachedModelFactorScore {
  value: number;
  available: boolean;
  summary: string;
}

export interface CachedPredictionModelScores {
  symbol: string;
  createdAt: number;
  xgb30m: CachedModelFactorScore;
  candleSeqNet: CachedModelFactorScore;
}

const cache = new Map<string, CachedPredictionModelScores>();
const MAX_ENTRIES = 32;

function keyOf(symbol: string): string {
  return String(symbol || '')
    .trim()
    .toUpperCase();
}

export function notePredictionModelScores(entry: CachedPredictionModelScores): void {
  const key = keyOf(entry.symbol);
  if (!key) return;
  cache.set(key, entry);
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

export function getCachedPredictionModelScores(
  symbol: string
): CachedPredictionModelScores | null {
  const key = keyOf(symbol);
  if (!key) return null;
  return cache.get(key) ?? null;
}

export function clearCachedPredictionModelScores(): void {
  cache.clear();
}
