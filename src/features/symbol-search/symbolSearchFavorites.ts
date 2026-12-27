export const SYMBOL_SEARCH_FAVORITES_KEY = 'omega_symbol_search_favorites_v1';
export const SYMBOL_SEARCH_FAVORITE_THRESHOLD = 2;
export const SYMBOL_SEARCH_FAVORITE_MAX = 40;

export interface SymbolSearchFavoriteState {
  counts: Record<string, number>;
  lastSelectedAt: Record<string, number>;
}

export function emptySymbolSearchFavoriteState(): SymbolSearchFavoriteState {
  return { counts: {}, lastSelectedAt: {} };
}

export function normalizeFavoriteSymbol(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase();
}

export function parseSymbolSearchFavoriteState(raw: unknown): SymbolSearchFavoriteState {
  const empty = emptySymbolSearchFavoriteState();
  if (!raw || typeof raw !== 'object') return empty;
  const input = raw as Partial<SymbolSearchFavoriteState>;
  const counts: Record<string, number> = {};
  const lastSelectedAt: Record<string, number> = {};
  if (input.counts && typeof input.counts === 'object') {
    for (const [key, value] of Object.entries(input.counts)) {
      const symbol = normalizeFavoriteSymbol(key);
      const count = Number(value);
      if (!symbol || !Number.isFinite(count) || count <= 0) continue;
      counts[symbol] = Math.floor(count);
    }
  }
  if (input.lastSelectedAt && typeof input.lastSelectedAt === 'object') {
    for (const [key, value] of Object.entries(input.lastSelectedAt)) {
      const symbol = normalizeFavoriteSymbol(key);
      const ts = Number(value);
      if (!symbol || !Number.isFinite(ts) || ts <= 0) continue;
      lastSelectedAt[symbol] = ts;
    }
  }
  return { counts, lastSelectedAt };
}

export function recordSymbolSearchSelection(
  state: SymbolSearchFavoriteState,
  rawSymbol: string,
  nowMs: number
): SymbolSearchFavoriteState {
  const symbol = normalizeFavoriteSymbol(rawSymbol);
  if (!symbol) return state;
  const next: SymbolSearchFavoriteState = {
    counts: { ...state.counts, [symbol]: (state.counts[symbol] || 0) + 1 },
    lastSelectedAt: { ...state.lastSelectedAt, [symbol]: nowMs },
  };
  const ranked = listSymbolSearchFavorites(next, 1);
  if (ranked.length <= SYMBOL_SEARCH_FAVORITE_MAX) return next;
  const keep = new Set(ranked.slice(0, SYMBOL_SEARCH_FAVORITE_MAX));
  const counts: Record<string, number> = {};
  const lastSelectedAt: Record<string, number> = {};
  for (const symbolKey of keep) {
    counts[symbolKey] = next.counts[symbolKey] || 0;
    if (next.lastSelectedAt[symbolKey]) lastSelectedAt[symbolKey] = next.lastSelectedAt[symbolKey];
  }
  return { counts, lastSelectedAt };
}

export function isSymbolSearchFavorite(
  state: SymbolSearchFavoriteState,
  rawSymbol: string
): boolean {
  const symbol = normalizeFavoriteSymbol(rawSymbol);
  return (state.counts[symbol] || 0) >= SYMBOL_SEARCH_FAVORITE_THRESHOLD;
}

export function listSymbolSearchFavorites(
  state: SymbolSearchFavoriteState,
  minCount = SYMBOL_SEARCH_FAVORITE_THRESHOLD
): string[] {
  return Object.keys(state.counts)
    .filter((symbol) => (state.counts[symbol] || 0) >= minCount)
    .sort((a, b) => {
      const countDiff = (state.counts[b] || 0) - (state.counts[a] || 0);
      if (countDiff !== 0) return countDiff;
      return (state.lastSelectedAt[b] || 0) - (state.lastSelectedAt[a] || 0);
    });
}

export function loadSymbolSearchFavoriteState(
  storage: Pick<Storage, 'getItem'> | null | undefined
): SymbolSearchFavoriteState {
  if (!storage) return emptySymbolSearchFavoriteState();
  try {
    const raw = storage.getItem(SYMBOL_SEARCH_FAVORITES_KEY);
    if (!raw) return emptySymbolSearchFavoriteState();
    return parseSymbolSearchFavoriteState(JSON.parse(raw));
  } catch {
    return emptySymbolSearchFavoriteState();
  }
}

export function saveSymbolSearchFavoriteState(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  state: SymbolSearchFavoriteState
): void {
  if (!storage) return;
  try {
    storage.setItem(SYMBOL_SEARCH_FAVORITES_KEY, JSON.stringify(state));
  } catch {
    // Quota or private mode: keep the in-memory session state only.
  }
}
