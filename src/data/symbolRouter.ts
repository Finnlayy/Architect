/**
 * Central bidirectional SymbolRouter — single source of truth for
 * Kraken (spot) vs Kraken Pro (futures/perp) venue ownership.
 *
 * Read path: market-data symbol catalog + venue classification.
 * Write path: same router routes AddOrder / Cancel / Amend to the correct venue API.
 */

export type KrakenVenue = 'Kraken' | 'Kraken Pro';
export type ExecutionMode = 'PAPER' | 'LIVE';

export interface RoutedSymbol {
  /** Canonical UI / book symbol, e.g. BTC/USD or PF_XBTUSD */
  symbol: string;
  /** Venue ownership */
  venue: KrakenVenue;
  /** Spot REST AssetPairs / Depth pair code, e.g. XBTUSD */
  restPair?: string;
  /** Raw AssetPairs result key, e.g. XXBTZUSD (Ticker uses this) */
  pairKey?: string;
  /** WS v2 symbol for spot (usually same as symbol) */
  wsSymbol?: string;
  /** Futures instrument id, e.g. PF_XBTUSD */
  futuresSymbol?: string;
  /** Quote currency */
  quote: 'USD' | 'USDT' | string;
  /** Instrument kind */
  kind: 'spot' | 'perpetual' | 'futures';
  /** Online / tradeable */
  tradeable: boolean;
}

export interface SymbolRouterSnapshot {
  symbols: RoutedSymbol[];
  spotCount: number;
  proCount: number;
  updatedAt: number;
  futuresStatus: 'integrated' | 'deferred';
  futuresNote: string;
}

type Listener = (snap: SymbolRouterSnapshot) => void;

const PRIORITY_SPOT = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD', 'XBT/USD'] as const;

class SymbolRouterImpl {
  private bySymbol = new Map<string, RoutedSymbol>();
  private listeners = new Set<Listener>();
  private updatedAt = 0;
  private futuresStatus: 'integrated' | 'deferred' = 'integrated';
  private futuresNote =
    'Kraken Pro maps to Kraken Futures public/private APIs (PF_/PI_ perpetuals).';

  /** Replace catalog from server bootstrap / API hydrate */
  hydrate(entries: RoutedSymbol[], meta?: Partial<Pick<SymbolRouterSnapshot, 'futuresStatus' | 'futuresNote'>>): void {
    this.bySymbol.clear();
    for (const e of entries) {
      if (!e?.symbol) continue;
      this.bySymbol.set(e.symbol.toUpperCase(), { ...e, symbol: e.symbol });
      // Alias XBT ↔ BTC for spot
      if (e.symbol === 'XBT/USD' || e.restPair === 'XBTUSD') {
        this.bySymbol.set('BTC/USD', { ...e, symbol: 'BTC/USD', wsSymbol: e.wsSymbol || 'BTC/USD' });
      }
      if (e.symbol === 'BTC/USD' && e.restPair === 'XBTUSD') {
        this.bySymbol.set('XBT/USD', { ...e, symbol: 'XBT/USD' });
      }
    }
    if (meta?.futuresStatus) this.futuresStatus = meta.futuresStatus;
    if (meta?.futuresNote) this.futuresNote = meta.futuresNote;
    this.updatedAt = Date.now();
    this.emit();
  }

  upsert(entry: RoutedSymbol): void {
    this.bySymbol.set(entry.symbol.toUpperCase(), entry);
    this.updatedAt = Date.now();
    this.emit();
  }

  clear(): void {
    this.bySymbol.clear();
    this.updatedAt = Date.now();
    this.emit();
  }

  get(symbol: string): RoutedSymbol | undefined {
    if (!symbol) return undefined;
    const key = symbol.toUpperCase().replace(/\.P$/, '');
    return this.bySymbol.get(key) || this.bySymbol.get(symbol);
  }

  /** Venue for a symbol — defaults to Kraken spot when unknown */
  venueOf(symbol: string): KrakenVenue {
    return this.get(symbol)?.venue ?? 'Kraken';
  }

  route(symbol: string): RoutedSymbol | null {
    return this.get(symbol) ?? null;
  }

  has(symbol: string): boolean {
    return !!this.get(symbol);
  }

  all(): RoutedSymbol[] {
    const seen = new Set<string>();
    const out: RoutedSymbol[] = [];
    for (const e of this.bySymbol.values()) {
      if (seen.has(e.symbol)) continue;
      seen.add(e.symbol);
      out.push(e);
    }
    return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  symbols(): string[] {
    return this.all().map((e) => e.symbol);
  }

  spotSymbols(): string[] {
    return this.all().filter((e) => e.venue === 'Kraken').map((e) => e.symbol);
  }

  proSymbols(): string[] {
    return this.all().filter((e) => e.venue === 'Kraken Pro').map((e) => e.symbol);
  }

  wsSymbols(): string[] {
    return this.all()
      .filter((e) => e.venue === 'Kraken' && e.tradeable)
      .map((e) => e.wsSymbol || e.symbol);
  }

  /** Priority liquid spot for dense WS books first */
  priorityWsSymbols(): string[] {
    const all = this.wsSymbols();
    const pri: string[] = PRIORITY_SPOT.filter((s) => all.includes(s) || all.includes(s.replace('BTC', 'XBT')));
    const rest = all.filter((s) => !pri.includes(s));
    return [...pri, ...rest];
  }

  toRestPair(symbol: string): string {
    const r = this.get(symbol);
    if (r?.restPair) return r.restPair;
    if (r?.futuresSymbol) return r.futuresSymbol;
    return symbol.replace('/', '').replace('BTC', 'XBT');
  }

  toFuturesSymbol(symbol: string): string | null {
    const r = this.get(symbol);
    return r?.futuresSymbol || (r?.venue === 'Kraken Pro' ? r.symbol : null);
  }

  /**
   * Map worker/swarm labels (incl. legacy *.P) onto a live catalog symbol.
   * Prefers spot USD, then USDT, then Pro perp.
   */
  resolveLiveBookSymbol(pairOrSymbol: string): string | null {
    const raw = (pairOrSymbol || '').toUpperCase().replace(/\.P$/, '').trim();
    if (!raw) return null;
    if (this.has(raw)) return this.get(raw)!.symbol;

    const base = raw.includes('/') ? raw.split('/')[0] : raw.replace(/USD$/, '').replace(/USDT$/, '');
    if (!base) return null;

    const candidates = [
      `${base}/USD`,
      `${base}/USDT`,
      base === 'BTC' ? 'BTC/USD' : null,
      base === 'XBT' ? 'BTC/USD' : null,
      `PF_${base === 'BTC' ? 'XBT' : base}USD`,
      `PI_${base === 'BTC' ? 'XBT' : base}USD`,
    ].filter(Boolean) as string[];

    for (const c of candidates) {
      if (this.has(c)) return this.get(c)!.symbol;
    }

    // Fuzzy: any spot starting with BASE/
    const spot = this.all().find(
      (e) => e.venue === 'Kraken' && e.symbol.startsWith(`${base}/`)
    );
    return spot?.symbol ?? null;
  }

  /** Execution venue from route preference + symbol ownership */
  resolveExecutionVenue(
    symbol: string,
    preferred?: KrakenVenue | null
  ): KrakenVenue {
    const owned = this.venueOf(symbol);
    if (preferred && preferred === owned) return preferred;
    return owned;
  }

  snapshot(): SymbolRouterSnapshot {
    const all = this.all();
    return {
      symbols: all,
      spotCount: all.filter((e) => e.venue === 'Kraken').length,
      proCount: all.filter((e) => e.venue === 'Kraken Pro').length,
      updatedAt: this.updatedAt,
      futuresStatus: this.futuresStatus,
      futuresNote: this.futuresNote,
    };
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const fn of this.listeners) {
      try {
        fn(snap);
      } catch {
        /* ignore */
      }
    }
  }
}

/** Singleton — shared by client modules and (via hydrate) server bootstrap */
export const SymbolRouter = new SymbolRouterImpl();

/** Seed minimal shells so UI boots before /api/kraken/universe arrives */
export const BOOTSTRAP_SEED: RoutedSymbol[] = [
  { symbol: 'BTC/USD', venue: 'Kraken', restPair: 'XBTUSD', wsSymbol: 'BTC/USD', quote: 'USD', kind: 'spot', tradeable: true },
  { symbol: 'ETH/USD', venue: 'Kraken', restPair: 'ETHUSD', wsSymbol: 'ETH/USD', quote: 'USD', kind: 'spot', tradeable: true },
  { symbol: 'SOL/USD', venue: 'Kraken', restPair: 'SOLUSD', wsSymbol: 'SOL/USD', quote: 'USD', kind: 'spot', tradeable: true },
  { symbol: 'HYPE/USD', venue: 'Kraken', restPair: 'HYPEUSD', wsSymbol: 'HYPE/USD', quote: 'USD', kind: 'spot', tradeable: true },
];

SymbolRouter.hydrate(BOOTSTRAP_SEED);

/** Parse Kraken AssetPairs result into RoutedSymbol[] */
export function parseSpotAssetPairs(result: Record<string, any>): RoutedSymbol[] {
  const out: RoutedSymbol[] = [];
  const seen = new Set<string>();

  for (const [key, v] of Object.entries(result || {})) {
    if (!v || typeof v !== 'object') continue;
    const status = v.status || 'online';
    if (status !== 'online') continue;

    const quote = String(v.quote || '');
    const wsname = String(v.wsname || '');
    const altname = String(v.altname || key);

    const isUsd =
      quote === 'ZUSD' ||
      quote === 'USD' ||
      quote === 'USDT' ||
      quote === 'ZUSDT' ||
      wsname.endsWith('/USD') ||
      wsname.endsWith('/USDT');
    if (!isUsd) continue;

    // Skip dark pool / .d pairs
    if (key.endsWith('.d') || altname.includes('.d')) continue;

    let symbol = wsname || altname;
    if (!symbol.includes('/')) {
      // Synthesize BASE/QUOTE
      const q = quote === 'ZUSD' || quote === 'USD' ? 'USD' : quote === 'USDT' || quote === 'ZUSDT' ? 'USDT' : 'USD';
      let base = String(v.base || '').replace(/^X/, '').replace(/^Z/, '');
      if (base === 'XBT' || base === 'XXBT') base = 'BTC';
      if (base === 'XETH') base = 'ETH';
      symbol = `${base}/${q}`;
    }
    // Normalize XBT/USD → BTC/USD for UI consistency (WS still accepts BTC/USD)
    if (symbol === 'XBT/USD') symbol = 'BTC/USD';

    if (seen.has(symbol)) continue;
    seen.add(symbol);

    out.push({
      symbol,
      venue: 'Kraken',
      restPair: altname || key,
      pairKey: key,
      wsSymbol: symbol === 'BTC/USD' ? 'BTC/USD' : wsname || symbol,
      quote: symbol.endsWith('/USDT') ? 'USDT' : 'USD',
      kind: 'spot',
      tradeable: true,
    });
  }

  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/** Parse Kraken Futures instruments into Kraken Pro RoutedSymbols */
export function parseFuturesInstruments(instruments: any[]): RoutedSymbol[] {
  const out: RoutedSymbol[] = [];
  for (const i of instruments || []) {
    if (!i?.tradeable) continue;
    const sym = String(i.symbol || '');
    if (!sym) continue;
    const quote = String(i.quote || 'USD');
    // Prefer USD-quoted perps
    if (quote !== 'USD' && quote !== 'USDT') continue;

    out.push({
      symbol: sym,
      venue: 'Kraken Pro',
      futuresSymbol: sym,
      restPair: sym,
      wsSymbol: sym,
      quote,
      kind: sym.startsWith('PI_') || sym.startsWith('PF_') ? 'perpetual' : 'futures',
      tradeable: true,
    });
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}
