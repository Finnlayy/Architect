import { baseAssetOf, getLiveQuote } from '../../liveQuotes.ts';
import { getPionexStreamPrice } from '../../pionexStream.ts';
import { getCachedPionexTickerPrice, toPionexApiSymbol } from '../../pionexAndNewsEngine.ts';
import { fetchCascadedMarketData, resolveInstrumentMeta } from '../../terminalEngine.ts';
import { setKrakenLivePriceProvider } from '../../kraken181Executor.ts';
import {
  broadcastMarketTickRaw,
  sseClients,
  wsPort1000Clients,
} from '../../infrastructure/realtimeHub.ts';

export interface OrderbookLevel {
  price: number;
  size: number;
  total: number;
}

export interface TradeTape {
  id: string;
  price: number;
  size: number;
  side: 'BUY' | 'SELL';
  timestamp: number;
}

export interface MarketState {
  symbol: string;
  lastPrice: number;
  priceChange24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  spread: number;
  spreadBps: number;
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  recentTrades: TradeTape[];
  lastUpdated: number;
}

export interface KrakenTradablePairInfo {
  altname: string;
  wsname: string;
  base: string;
  quote: string;
  ordermin: number;
  costmin: number;
  pair_decimals: number;
  lot_decimals: number;
  status: string;
}

// Global cached markets state populated from live Kraken feed
export const marketsState: Record<string, MarketState> = {
  'BTC/USD': {
    symbol: 'BTC/USD',
    lastPrice: 76767.0,
    priceChange24h: 1.25,
    high24h: 77315.0,
    low24h: 76459.0,
    volume24h: 95000000,
    spread: 0.5,
    spreadBps: 0.6,
    bids: [],
    asks: [],
    recentTrades: [],
    lastUpdated: 0,
  },
  'ETH/USD': {
    symbol: 'ETH/USD',
    lastPrice: 2477.0,
    priceChange24h: -0.45,
    high24h: 2527.0,
    low24h: 2466.0,
    volume24h: 42000000,
    spread: 0.1,
    spreadBps: 0.4,
    bids: [],
    asks: [],
    recentTrades: [],
    lastUpdated: 0,
  },
  'SOL/USD': {
    symbol: 'SOL/USD',
    lastPrice: 99.7,
    priceChange24h: 3.1,
    high24h: 102.3,
    low24h: 99.4,
    volume24h: 18000000,
    spread: 0.02,
    spreadBps: 1.3,
    bids: [],
    asks: [],
    recentTrades: [],
    lastUpdated: 0,
  },
  'NIO/USD': {
    symbol: 'NIO/USD',
    lastPrice: 5.82,
    priceChange24h: 0.85,
    high24h: 5.95,
    low24h: 5.72,
    volume24h: 12500000,
    spread: 0.01,
    spreadBps: 17.2,
    bids: [],
    asks: [],
    recentTrades: [],
    lastUpdated: 0,
  },
  'HYPE/USD': {
    symbol: 'HYPE/USD',
    lastPrice: 77.58,
    priceChange24h: 2.4,
    high24h: 79.66,
    low24h: 77.05,
    volume24h: 34000000,
    spread: 0.01,
    spreadBps: 1.3,
    bids: [],
    asks: [],
    recentTrades: [],
    lastUpdated: 0,
  },
};

export const KRAKEN_TRADABLE_PAIRS: Record<string, KrakenTradablePairInfo> = {
  XXBTZUSD: { altname: 'XBTUSD', wsname: 'BTC/USD', base: 'XXBT', quote: 'ZUSD', ordermin: 0.0001, costmin: 10.0, pair_decimals: 1, lot_decimals: 8, status: 'online' },
  XETHZUSD: { altname: 'ETHUSD', wsname: 'ETH/USD', base: 'XETH', quote: 'ZUSD', ordermin: 0.002, costmin: 10.0, pair_decimals: 2, lot_decimals: 8, status: 'online' },
  SOLUSD: { altname: 'SOLUSD', wsname: 'SOL/USD', base: 'SOL', quote: 'USD', ordermin: 0.05, costmin: 5.0, pair_decimals: 2, lot_decimals: 8, status: 'online' },
  AVAXUSD: { altname: 'AVAXUSD', wsname: 'AVAX/USD', base: 'AVAX', quote: 'USD', ordermin: 0.1, costmin: 5.0, pair_decimals: 2, lot_decimals: 8, status: 'online' },
  XRPUSD: { altname: 'XRPUSD', wsname: 'XRP/USD', base: 'XRP', quote: 'USD', ordermin: 5.0, costmin: 5.0, pair_decimals: 4, lot_decimals: 8, status: 'online' },
  DOTUSD: { altname: 'DOTUSD', wsname: 'DOT/USD', base: 'DOT', quote: 'USD', ordermin: 0.5, costmin: 5.0, pair_decimals: 3, lot_decimals: 8, status: 'online' },
  LINKUSD: { altname: 'LINKUSD', wsname: 'LINK/USD', base: 'LINK', quote: 'USD', ordermin: 0.5, costmin: 5.0, pair_decimals: 3, lot_decimals: 8, status: 'online' },
  ADAUSD: { altname: 'ADAUSD', wsname: 'ADA/USD', base: 'ADA', quote: 'USD', ordermin: 5.0, costmin: 5.0, pair_decimals: 4, lot_decimals: 8, status: 'online' },
  DOGEUSD: { altname: 'DOGEUSD', wsname: 'DOGE/USD', base: 'DOGE', quote: 'USD', ordermin: 10.0, costmin: 5.0, pair_decimals: 5, lot_decimals: 8, status: 'online' },
  SUIUSD: { altname: 'SUIUSD', wsname: 'SUI/USD', base: 'SUI', quote: 'USD', ordermin: 2.0, costmin: 5.0, pair_decimals: 4, lot_decimals: 8, status: 'online' },
};

export const krakenStreamMetrics: {
  wsStatus: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
  messagesReceived: number;
  lastMessageAt: number;
  reconnectAttempts: number;
} = {
  wsStatus: 'CONNECTING',
  messagesReceived: 0,
  lastMessageAt: Date.now(),
  reconnectAttempts: 0,
};

export const ohlcEpochByKey = new Map<string, { epoch: string; seq: number; provider: string }>();

const dirtySymbols: Set<string> = new Set();
let broadcastTimeout: NodeJS.Timeout | null = null;
const marketTickListeners: Array<(symbol: string, price: number) => void> = [];
const marketBatchListeners: Array<(symbols: ReadonlySet<string>) => void> = [];

export function registerMarketTickListener(fn: (symbol: string, price: number) => void): void {
  if (!marketTickListeners.includes(fn)) marketTickListeners.push(fn);
}

export function registerMarketBatchListener(fn: (symbols: ReadonlySet<string>) => void): void {
  if (!marketBatchListeners.includes(fn)) marketBatchListeners.push(fn);
}

export function notifyMarketPriceTick(symbol: string, price: number): void {
  for (const listener of marketTickListeners) {
    listener(symbol, price);
  }
}

/**
 * Throttled market & bot broadcast engine (4 Hz / 250ms batching) with strict backpressure protection.
 */
export function broadcastMarketUpdate(symbol: string): void {
  dirtySymbols.add(symbol);

  if (!broadcastTimeout) {
    broadcastTimeout = setTimeout(() => {
      broadcastTimeout = null;

      for (const listener of marketBatchListeners) {
        listener(dirtySymbols);
      }

      if (sseClients.size > 0 || wsPort1000Clients.size > 0) {
        for (const sym of dirtySymbols) {
          if (!marketsState[sym]) continue;
          const payload = JSON.stringify({
            type: 'MARKET_TICK',
            symbol: sym,
            data: marketsState[sym],
            timestamp: Date.now(),
          });
          broadcastMarketTickRaw(payload);
        }
      }

      dirtySymbols.clear();
    }, 250);
  }
}

export function pruneMarketStateBuffers(): void {
  for (const m of Object.values(marketsState)) {
    if (m.recentTrades && m.recentTrades.length > 20) m.recentTrades.length = 20;
    if (m.bids && m.bids.length > 10) m.bids.length = 10;
    if (m.asks && m.asks.length > 10) m.asks.length = 10;
  }
  if (dirtySymbols.size > 32) {
    dirtySymbols.clear();
  }
}

/** True when both names mean the same coin, e.g. BTC/USD and BTCUSDT.P. */
export function isSameInstrument(a: string, b: string): boolean {
  return baseAssetOf(a) === baseAssetOf(b);
}

const MARKET_STATE_MAX_AGE_MS = 60_000;

/** Current exchange price, or 0 when there is none. Never an assumed value. */
export function getKrakenMarketPrice(pairOrSymbol: string): number {
  if (!pairOrSymbol) return 0;
  const raw = pairOrSymbol.toUpperCase().trim();

  const fromState = (symbol: string): number => {
    const m = marketsState[symbol];
    return m && m.lastPrice > 0 && Date.now() - m.lastUpdated <= MARKET_STATE_MAX_AGE_MS
      ? m.lastPrice
      : 0;
  };

  const meta = resolveInstrumentMeta(raw);
  const direct =
    fromState(raw) ||
    getLiveQuote(raw) ||
    (meta ? fromState(meta.canonical) || getLiveQuote(meta.canonical) : 0);
  if (direct > 0 || meta) return direct;

  const pionex =
    getPionexStreamPrice(toPionexApiSymbol(raw)?.pionexSymbol || '') ||
    getCachedPionexTickerPrice(raw);
  if (pionex && pionex > 0) return pionex;

  const base = baseAssetOf(raw);
  return fromState(`${base}/USD`) || getLiveQuote(`${base}/USD`);
}

/** Price for valuing an open position: live, otherwise its last known price. */
export function markPriceOf(pos: {
  pair: string;
  current_price?: number;
  entry_price: number;
}): number {
  return getKrakenMarketPrice(pos.pair) || pos.current_price || pos.entry_price;
}

/** Live price for an order. Asks the candle sources when no ticker covers the symbol. */
export async function requireLivePrice(symbol: string): Promise<number> {
  const known = getKrakenMarketPrice(symbol);
  if (known > 0) return known;
  const data = await fetchCascadedMarketData(symbol, '1m', 40).catch(() => null);
  return getKrakenMarketPrice(symbol) || data?.candles[data.candles.length - 1]?.close || 0;
}

export function registerKrakenLivePriceProvider(): void {
  setKrakenLivePriceProvider(getKrakenMarketPrice);
}

export function timeframeDurationMs(tf: string): number {
  switch (tf) {
    case '1m': return 60_000;
    case '5m': return 300_000;
    case '15m': return 900_000;
    case '1h': return 3_600_000;
    case '4h': return 14_400_000;
    case '1d': return 86_400_000;
    default: return 60_000;
  }
}
