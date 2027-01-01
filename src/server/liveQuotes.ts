/**
 * Live prices for every instrument of the app, read from public exchange tickers.
 * A symbol without a fresh quote has no price (0). Nothing here is estimated.
 */

const KRAKEN_PAIRS: Record<string, string[]> = {
  // result key of the Kraken ticker -> instruments that use this price
  XXBTZUSD: ['BTC/USD'],
  XETHZUSD: ['ETH/USD'],
  SOLUSD: ['SOL/USD'],
  AVAXUSD: ['AVAX/USD'],
  HYPEUSD: ['HYPE/USD'],
  PEPEUSD: ['PEPE/WETH'],
  KASUSD: ['KAS/USDT'],
  TONUSD: ['TON/USD'],
  RENDERUSD: ['RENDER/USD'],
  ONDOUSD: ['ONDO/USD'],
  TAOUSD: ['TAO/USD'],
  BONKUSD: ['BONK/SOL'],
  AEROUSD: ['AERO/USDC'],
  CAKEUSD: ['CAKE/BNB'],
  WIFUSD: ['WIF/SOL'],
  LINKUSD: ['LINK/USD'],
  XDGUSD: ['DOGE/USD'],
  SUIUSD: ['SUIUSDT'],
  XXRPZUSD: ['XRPUSDT'],
  ADAUSD: ['ADA/USD'],
  DOTUSD: ['DOT/USD'],
  ZEURZUSD: ['EUR/USD'],
};
const KRAKEN_REQUEST =
  'XBTUSD,ETHUSD,SOLUSD,AVAXUSD,HYPEUSD,PEPEUSD,KASUSD,TONUSD,RENDERUSD,ONDOUSD,TAOUSD,BONKUSD,AEROUSD,CAKEUSD,WIFUSD,LINKUSD,XDGUSD,SUIUSD,XRPUSD,ADAUSD,DOTUSD,EURUSD';

/** MEXC perpetual contract -> instrument; `scale` converts to the unit that the app uses. */
const MEXC_CONTRACTS: { contract: string; symbol: string; scale: number }[] = [
  { contract: 'BTC_USDT', symbol: 'BTCUSDT.P', scale: 1 },
  { contract: 'PEPE_USDT', symbol: 'PEPEUSDT.P', scale: 1000 },
  { contract: 'KAS_USDT', symbol: 'KASUSDT.P', scale: 1 },
  { contract: 'ZEC_USDT', symbol: 'ZECUSDT.P', scale: 1 },
  { contract: 'BRETT_USDT', symbol: 'BRETT/ETH', scale: 1 },
  { contract: 'NVIDIA_USDT', symbol: 'NVDA', scale: 1 },
  { contract: 'AAPLSTOCK_USDT', symbol: 'AAPL', scale: 1 },
  { contract: 'NIOSTOCK_USDT', symbol: 'NIO/USD', scale: 1 },
  { contract: 'XAU_USDT', symbol: 'XAU/USD', scale: 1 },
];

/** Coin behind a pair name: BTC/USD, BTCUSDT.P and XBTUSD all give BTC. */
export function baseAssetOf(symbol: string): string {
  const raw = (symbol || '').toUpperCase().trim().replace(/\.P$/, '');
  const base = raw.includes('/') ? raw.split('/')[0] : raw.replace(/-?(USDT|USDC|USD)$/, '') || raw;
  return base === 'XBT' ? 'BTC' : base;
}

const QUOTE_MAX_AGE_MS = 60_000;
const REFRESH_MS = 5_000;

const quotes = new Map<string, { price: number; at: number; turnoverUsd: number; spreadBps: number }>();

export function noteLiveQuote(symbol: string, price: number, turnoverUsd = 0, bid = 0, ask = 0): void {
  if (!symbol || !Number.isFinite(price) || price <= 0) return;
  const spreadBps = bid > 0 && ask >= bid ? Number((((ask - bid) / price) * 10_000).toFixed(2)) : 0;
  quotes.set(symbol.toUpperCase().trim(), { price, at: Date.now(), turnoverUsd: turnoverUsd > 0 ? turnoverUsd : 0, spreadBps });
}

/** Last exchange price of this exact instrument, or 0 when there is none from the last minute. */
export function getLiveQuote(symbol: string): number {
  const q = quotes.get((symbol || '').toUpperCase().trim());
  return q && Date.now() - q.at <= QUOTE_MAX_AGE_MS ? q.price : 0;
}

/** 24h turnover in USD where the ticker reports it, else 0. */
export function getLiveTurnover(symbol: string): number {
  return Math.round(quotes.get((symbol || '').toUpperCase().trim())?.turnoverUsd || 0);
}

/** Bid/ask spread of the last ticker in basis points, 0 when unknown. */
export function getLiveSpreadBps(symbol: string): number {
  return quotes.get((symbol || '').toUpperCase().trim())?.spreadBps || 0;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

let lastWarnAt = 0;
function warn(source: string, err: any): void {
  if (Date.now() - lastWarnAt < 60_000) return;
  lastWarnAt = Date.now();
  console.warn(`[Live Quotes] ${source}: ${err?.message || err}`);
}

export async function refreshLiveQuotes(): Promise<void> {
  await Promise.all([
    getJson(`https://api.kraken.com/0/public/Ticker?pair=${KRAKEN_REQUEST}`)
      .then((json) => {
        if (json?.error?.length) warn('Kraken', json.error.join(', '));
        for (const [key, row] of Object.entries<any>(json?.result || {})) {
          for (const symbol of KRAKEN_PAIRS[key] || []) {
            noteLiveQuote(symbol, parseFloat(row?.c?.[0]), 0, parseFloat(row?.b?.[0]), parseFloat(row?.a?.[0]));
          }
        }
      })
      .catch((err) => warn('Kraken', err)),
    ...MEXC_CONTRACTS.map(({ contract, symbol, scale }) =>
      getJson(`https://contract.mexc.com/api/v1/contract/ticker?symbol=${contract}`)
        .then((json) => noteLiveQuote(symbol, Number((Number(json?.data?.lastPrice) * scale).toPrecision(10)), Number(json?.data?.amount24), Number(json?.data?.bid1) * scale, Number(json?.data?.ask1) * scale))
        .catch((err) => warn(`MEXC ${contract}`, err))
    ),
  ]);
}

let started = false;
export function startLiveQuotes(): void {
  if (started) return;
  started = true;
  const loop = async () => {
    await refreshLiveQuotes().catch((err) => warn('Refresh', err));
    setTimeout(loop, REFRESH_MS).unref();
  };
  void loop();
}

export type BookLevel = { price: number; size: number };

/** Current order book of one instrument from the exchange that also supplies its price. */
export async function fetchLiveOrderBook(symbol: string): Promise<{ bids: BookLevel[]; asks: BookLevel[] } | null> {
  const sym = (symbol || '').toUpperCase().trim();
  const mexc = MEXC_CONTRACTS.find((c) => c.symbol === sym);
  if (mexc) {
    const json = await getJson(`https://contract.mexc.com/api/v1/contract/depth/${mexc.contract}?limit=100`);
    const level = (row: number[]) => ({
      price: Number((Number(row[0]) * mexc.scale).toPrecision(10)),
      size: Number(row[1]),
    });
    return json?.data?.bids?.length ? { bids: json.data.bids.map(level), asks: json.data.asks.map(level) } : null;
  }
  const kraken = Object.entries(KRAKEN_PAIRS).find(([, symbols]) => symbols.includes(sym))?.[0];
  if (!kraken) return null;
  const json = await getJson(`https://api.kraken.com/0/public/Depth?pair=${kraken}&count=100`);
  const book: any = Object.values(json?.result || {})[0];
  const level = (row: string[]) => ({ price: parseFloat(row[0]), size: parseFloat(row[1]) });
  return book?.bids?.length ? { bids: book.bids.map(level), asks: book.asks.map(level) } : null;
}
