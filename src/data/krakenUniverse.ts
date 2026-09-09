/**
 * Compatibility facade over SymbolRouter.
 * Prefer importing from symbolRouter for new code.
 */

export {
  SymbolRouter,
  BOOTSTRAP_SEED,
  parseSpotAssetPairs,
  parseFuturesInstruments,
  type RoutedSymbol,
  type KrakenVenue,
  type ExecutionMode,
  type SymbolRouterSnapshot,
} from './symbolRouter';

import { SymbolRouter, BOOTSTRAP_SEED, type RoutedSymbol } from './symbolRouter';

export interface KrakenUniversePair {
  symbol: string;
  restPair: string;
}

/** Live catalog as of last hydrate (bootstrap seed until server loads AssetPairs) */
export function getKrakenUniverse(): readonly KrakenUniversePair[] {
  return SymbolRouter.all()
    .filter((e) => e.venue === 'Kraken')
    .map((e) => ({ symbol: e.symbol, restPair: e.restPair || e.symbol.replace('/', '') }));
}

export const KRAKEN_UNIVERSE: readonly KrakenUniversePair[] = BOOTSTRAP_SEED.map((e) => ({
  symbol: e.symbol,
  restPair: e.restPair || e.symbol.replace('/', ''),
}));

export function getKrakenWsSymbols(): readonly string[] {
  return SymbolRouter.wsSymbols();
}

/** @deprecated Prefer getKrakenWsSymbols() — static bootstrap only */
export const KRAKEN_WS_SYMBOLS: readonly string[] = BOOTSTRAP_SEED.map((e) => e.wsSymbol || e.symbol);

export function getKrakenPairMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const e of SymbolRouter.all()) {
    map[e.symbol] = e.restPair || e.futuresSymbol || e.symbol.replace('/', '');
  }
  return map;
}

/** @deprecated Prefer getKrakenPairMap() / SymbolRouter.toRestPair */
export const KRAKEN_PAIR_MAP: Record<string, string> = Object.fromEntries(
  BOOTSTRAP_SEED.map((p) => [p.symbol, p.restPair || p.symbol.replace('/', '')])
);

export function resolveLiveBookSymbol(pairOrSymbol: string): string | null {
  return SymbolRouter.resolveLiveBookSymbol(pairOrSymbol);
}

export function hydrateUniverseFromRouted(entries: RoutedSymbol[]): void {
  SymbolRouter.hydrate(entries);
}
