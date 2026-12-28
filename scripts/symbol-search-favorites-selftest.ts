import assert from 'node:assert/strict';
import {
  SYMBOL_SEARCH_FAVORITE_THRESHOLD,
  emptySymbolSearchFavoriteState,
  isSymbolSearchFavorite,
  listSymbolSearchFavorites,
  parseSymbolSearchFavoriteState,
  recordSymbolSearchSelection,
} from '../src/features/symbol-search/symbolSearchFavorites';

let state = emptySymbolSearchFavoriteState();
state = recordSymbolSearchSelection(state, 'strkusdt.p', 1000);
assert.equal(state.counts['STRKUSDT.P'], 1);
assert.equal(isSymbolSearchFavorite(state, 'STRKUSDT.P'), false);

state = recordSymbolSearchSelection(state, 'STRKUSDT.P', 2000);
assert.equal(state.counts['STRKUSDT.P'], SYMBOL_SEARCH_FAVORITE_THRESHOLD);
assert.equal(isSymbolSearchFavorite(state, 'strkusdt.p'), true);

state = recordSymbolSearchSelection(state, 'BTC/USD', 3000);
state = recordSymbolSearchSelection(state, 'BTC/USD', 4000);
state = recordSymbolSearchSelection(state, 'BTC/USD', 5000);
assert.deepEqual(listSymbolSearchFavorites(state), ['BTC/USD', 'STRKUSDT.P']);

const parsed = parseSymbolSearchFavoriteState({
  counts: { 'eth/usd': 2, BAD: -1, '': 4 },
  lastSelectedAt: { 'ETH/USD': 9 },
});
assert.equal(parsed.counts['ETH/USD'], 2);
assert.equal(parsed.counts.BAD, undefined);
assert.equal(isSymbolSearchFavorite(parsed, 'ETH/USD'), true);

console.log('symbol-search-favorites-selftest ok');
