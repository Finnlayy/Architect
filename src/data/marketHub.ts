/**
 * Server-side market universe bootstrap:
 * - Load all online Kraken spot USD/USDT AssetPairs
 * - Load tradeable Kraken Futures (Kraken Pro)
 * - REST ticker for all symbols (real last prices, zero dummy)
 * - Batched WS v2 book+trade for spot
 * - Futures REST ticker poll for Pro marks
 */

import https from 'https';
import WebSocket from 'ws';
import {
  SymbolRouter,
  parseSpotAssetPairs,
  parseFuturesInstruments,
  type RoutedSymbol,
} from './symbolRouter';

export interface MarketLevel {
  price: number;
  size: number;
  total: number;
}

export interface MarketState {
  symbol: string;
  venue: 'Kraken' | 'Kraken Pro';
  lastPrice: number;
  priceChange24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  spread: number;
  spreadBps: number;
  bids: MarketLevel[];
  asks: MarketLevel[];
  recentTrades: {
    id: string;
    price: number;
    size: number;
    side: 'BUY' | 'SELL';
    timestamp: number;
  }[];
  lastUpdated: number;
}

export function createEmptyMarketState(
  symbol: string,
  venue: 'Kraken' | 'Kraken Pro' = 'Kraken'
): MarketState {
  return {
    symbol,
    venue,
    lastPrice: 0,
    priceChange24h: 0,
    high24h: 0,
    low24h: 0,
    volume24h: 0,
    spread: 0,
    spreadBps: 0,
    bids: [],
    asks: [],
    recentTrades: [],
    lastUpdated: 0,
  };
}

function httpsGetJson(url: string): Promise<any> {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'OMEGA-NIO/1.0' } }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

const WS_BATCH = 40;
const DEPTH_BOOTSTRAP_BATCH = 8;
const DEPTH_BOOTSTRAP_DELAY_MS = 350;
/** Dense L2 WS for first N liquid spot pairs; all pairs still get REST tickers */
const WS_BOOK_CAP = Number(process.env.KRAKEN_WS_BOOK_CAP || 120);

export interface MarketHub {
  marketsState: Record<string, MarketState>;
  getStatus: () => {
    wsStatus: string;
    messagesReceived: number;
    lastMessageAgeMs: number;
    spotCount: number;
    proCount: number;
    wsBookSymbols: number;
  };
  start: (onUpdate: (symbol: string) => void) => Promise<void>;
  reconnectWs: () => void;
  bootstrapDepth: () => void;
}

export function createMarketHub(): MarketHub {
  const marketsState: Record<string, MarketState> = {};
  let onUpdate: (symbol: string) => void = () => {};
  let krakenWs: WebSocket | null = null;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let krakenWsStatus: 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR' = 'CONNECTING';
  let krakenMessagesReceived = 0;
  let krakenLastMessageAt = Date.now();
  let krakenReconnectAttempts = 0;
  let wsBookSymbols: string[] = [];
  let restPairByWs = new Map<string, string>();

  function ensureMarket(symbol: string, venue: 'Kraken' | 'Kraken Pro') {
    if (!marketsState[symbol]) {
      marketsState[symbol] = createEmptyMarketState(symbol, venue);
    }
  }

  function touch(symbol: string) {
    const m = marketsState[symbol];
    if (m) {
      m.lastUpdated = Date.now();
      onUpdate(symbol);
    }
  }

  function applyTickerStats(
    symbol: string,
    last: number,
    high?: number,
    low?: number,
    vol?: number,
    open?: number,
    bid?: number,
    ask?: number
  ) {
    const m = marketsState[symbol];
    if (!m || !(last > 0)) return;
    m.lastPrice = last;
    if (high) m.high24h = high;
    if (low) m.low24h = low;
    if (vol) m.volume24h = vol;
    if (open && open > 0) {
      m.priceChange24h = Math.round(((last - open) / open) * 10000) / 100;
    }
    if (bid && ask && bid > 0 && ask > 0) {
      m.bids = [{ price: bid, size: 0, total: 0 }];
      m.asks = [{ price: ask, size: 0, total: 0 }];
      m.spread = Math.round((ask - bid) * 1e8) / 1e8;
      m.spreadBps = Math.round((m.spread / last) * 100000) / 10;
    }
    touch(symbol);
  }

  async function loadCatalog(): Promise<RoutedSymbol[]> {
    const [spotJson, futJson] = await Promise.all([
      httpsGetJson('https://api.kraken.com/0/public/AssetPairs'),
      httpsGetJson('https://futures.kraken.com/derivatives/api/v3/instruments').catch(() => ({
        instruments: [],
      })),
    ]);

    const spot = parseSpotAssetPairs(spotJson?.result || {});
    const pro = parseFuturesInstruments(futJson?.instruments || []);
    const all = [...spot, ...pro];
    SymbolRouter.hydrate(all, {
      futuresStatus: pro.length > 0 ? 'integrated' : 'deferred',
      futuresNote:
        pro.length > 0
          ? 'Kraken Pro = Kraken Futures public tickers + private sendorder when LIVE auth OK'
          : 'Futures instruments fetch failed — spot-only until retry',
    });

    for (const e of all) {
      ensureMarket(e.symbol, e.venue);
      if (e.venue === 'Kraken' && e.restPair) {
        restPairByWs.set(e.wsSymbol || e.symbol, e.restPair);
        restPairByWs.set(e.symbol, e.restPair);
      }
    }

    console.log(
      `[MarketHub] Catalog loaded: ${spot.length} Kraken spot + ${pro.length} Kraken Pro futures`
    );
    return all;
  }

  async function pollSpotTickers() {
    try {
      const json = await httpsGetJson('https://api.kraken.com/0/public/Ticker');
      const result = json?.result || {};
      // Map altname / pair keys back to canonical symbols
      const byRest = new Map<string, string>();
      for (const e of SymbolRouter.all()) {
        if (e.venue !== 'Kraken') continue;
        if (e.restPair) byRest.set(e.restPair, e.symbol);
        if (e.pairKey) byRest.set(e.pairKey, e.symbol);
        byRest.set(e.symbol.replace('/', ''), e.symbol);
        if (e.wsSymbol) byRest.set(e.wsSymbol.replace('/', ''), e.symbol);
      }

      for (const [pairKey, t] of Object.entries(result) as [string, any][]) {
        const symbol = byRest.get(pairKey);
        if (!symbol || !marketsState[symbol]) continue;
        const last = parseFloat(t.c?.[0] || '0');
        const bid = parseFloat(t.b?.[0] || '0');
        const ask = parseFloat(t.a?.[0] || '0');
        const high = parseFloat(t.h?.[1] || t.h?.[0] || '0');
        const low = parseFloat(t.l?.[1] || t.l?.[0] || '0');
        const vol = parseFloat(t.v?.[1] || t.v?.[0] || '0');
        const open = parseFloat(t.o || '0');
        applyTickerStats(symbol, last, high, low, vol, open, bid, ask);
      }
    } catch (err: any) {
      console.warn('[MarketHub] Spot ticker poll failed:', err?.message || err);
    }
  }

  async function pollFuturesTickers() {
    try {
      const json = await httpsGetJson('https://futures.kraken.com/derivatives/api/v3/tickers');
      for (const t of json?.tickers || []) {
        const symbol = String(t.symbol || '');
        if (!symbol || !marketsState[symbol]) continue;
        const last = Number(t.last || t.markPrice || 0);
        const bid = Number(t.bid || 0);
        const ask = Number(t.ask || 0);
        applyTickerStats(
          symbol,
          last,
          Number(t.high24h || 0),
          Number(t.low24h || 0),
          Number(t.vol24h || 0),
          Number(t.open24h || 0),
          bid,
          ask
        );
      }
    } catch (err: any) {
      console.warn('[MarketHub] Futures ticker poll failed:', err?.message || err);
    }
  }

  function applyRestDepth(
    symbol: string,
    rawBids: [string, string, number][],
    rawAsks: [string, string, number][]
  ) {
    const m = marketsState[symbol];
    if (!m) return;
    let bidTotal = 0;
    m.bids = rawBids.slice(0, 10).map(([p, s]) => {
      const price = parseFloat(p);
      const size = parseFloat(s);
      bidTotal += size;
      return { price, size: Math.round(size * 1000) / 1000, total: Math.round(bidTotal * 1000) / 1000 };
    });
    let askTotal = 0;
    m.asks = rawAsks.slice(0, 10).map(([p, s]) => {
      const price = parseFloat(p);
      const size = parseFloat(s);
      askTotal += size;
      return { price, size: Math.round(size * 1000) / 1000, total: Math.round(askTotal * 1000) / 1000 };
    });
    if (m.bids.length && m.asks.length) {
      const bestBid = m.bids[0].price;
      const bestAsk = m.asks[0].price;
      m.lastPrice = Math.round(((bestBid + bestAsk) / 2) * 1e8) / 1e8;
      m.spread = Math.round((bestAsk - bestBid) * 1e8) / 1e8;
      m.spreadBps = Math.round((m.spread / m.lastPrice) * 100000) / 10;
    }
    touch(symbol);
  }

  function bootstrapDepth() {
    const spot = SymbolRouter.all().filter((e) => e.venue === 'Kraken' && e.restPair);
    // Prioritize WS book set, then a rotating sample of the rest
    const priority = SymbolRouter.priorityWsSymbols();
    const ordered = [
      ...spot.filter((e) => priority.includes(e.symbol)),
      ...spot.filter((e) => !priority.includes(e.symbol)),
    ].slice(0, Math.max(WS_BOOK_CAP, 40));

    let i = 0;
    const runBatch = () => {
      const batch = ordered.slice(i, i + DEPTH_BOOTSTRAP_BATCH);
      i += DEPTH_BOOTSTRAP_BATCH;
      for (const e of batch) {
        const url = `https://api.kraken.com/0/public/Depth?pair=${e.restPair}&count=10`;
        https
          .get(url, { headers: { 'User-Agent': 'OMEGA-NIO/1.0' } }, (res) => {
            let body = '';
            res.on('data', (c) => (body += c));
            res.on('end', () => {
              try {
                const parsed = JSON.parse(body);
                if (!parsed.error?.length && parsed.result) {
                  const resKey = Object.keys(parsed.result)[0];
                  const depth = parsed.result[resKey];
                  if (depth?.bids && depth?.asks) {
                    applyRestDepth(e.symbol, depth.bids, depth.asks);
                  }
                }
              } catch {
                /* WS will fill */
              }
            });
          })
          .on('error', () => {});
      }
      if (i < ordered.length) {
        setTimeout(runBatch, DEPTH_BOOTSTRAP_DELAY_MS);
      }
    };
    runBatch();
  }

  function subscribeBatches(ws: WebSocket, symbols: string[]) {
    if (ws.readyState !== WebSocket.OPEN) {
      console.warn(
        `[MarketHub] Skipping subscribeBatches — socket readyState=${ws.readyState} (need OPEN)`
      );
      return;
    }
    for (let i = 0; i < symbols.length; i += WS_BATCH) {
      const batch = symbols.slice(i, i + WS_BATCH);
      try {
        ws.send(
          JSON.stringify({
            method: 'subscribe',
            params: { channel: 'book', symbol: batch, depth: 10 },
          })
        );
        ws.send(
          JSON.stringify({
            method: 'subscribe',
            params: { channel: 'trade', symbol: batch },
          })
        );
      } catch (err: any) {
        console.warn('[MarketHub] subscribeBatches send failed:', err?.message || err);
        return;
      }
    }
    console.log(
      `[MarketHub] WS subscribed book+trade for ${symbols.length} spot symbols in batches of ${WS_BATCH}`
    );
  }

  function connectKrakenWebSocket() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    krakenWsStatus = 'CONNECTING';
    try {
      krakenWs = new WebSocket('wss://ws.kraken.com/v2');
      krakenWs.on('open', () => {
        krakenWsStatus = 'CONNECTED';
        krakenReconnectAttempts = 0;
        console.log('[MarketHub] Connected wss://ws.kraken.com/v2');
        if (wsBookSymbols.length && krakenWs) {
          subscribeBatches(krakenWs, wsBookSymbols);
        }
      });

      krakenWs.on('message', (raw: WebSocket.Data) => {
        try {
          const msg = JSON.parse(raw.toString());
          krakenMessagesReceived++;
          krakenLastMessageAt = Date.now();

          if (msg.channel === 'book' && Array.isArray(msg.data)) {
            for (const item of msg.data) {
              const sym = item.symbol === 'XBT/USD' ? 'BTC/USD' : item.symbol;
              if (!marketsState[sym]) continue;
              const market = marketsState[sym];

              if (msg.type === 'snapshot') {
                if (Array.isArray(item.bids)) {
                  let accum = 0;
                  market.bids = item.bids.slice(0, 10).map((b: { price: number; qty: number }) => {
                    accum += b.qty;
                    return {
                      price: b.price,
                      size: Math.round(b.qty * 1000) / 1000,
                      total: Math.round(accum * 1000) / 1000,
                    };
                  });
                }
                if (Array.isArray(item.asks)) {
                  let accum = 0;
                  market.asks = item.asks.slice(0, 10).map((a: { price: number; qty: number }) => {
                    accum += a.qty;
                    return {
                      price: a.price,
                      size: Math.round(a.qty * 1000) / 1000,
                      total: Math.round(accum * 1000) / 1000,
                    };
                  });
                }
              } else if (msg.type === 'update') {
                if (Array.isArray(item.bids)) {
                  for (const b of item.bids) {
                    const existingIdx = market.bids.findIndex((x) => x.price === b.price);
                    if (b.qty === 0) {
                      if (existingIdx !== -1) market.bids.splice(existingIdx, 1);
                    } else if (existingIdx !== -1) {
                      market.bids[existingIdx].size = b.qty;
                    } else {
                      market.bids.push({ price: b.price, size: b.qty, total: b.qty });
                    }
                  }
                  market.bids.sort((a, b) => b.price - a.price);
                  market.bids = market.bids.slice(0, 10);
                  let acc = 0;
                  market.bids.forEach((lvl) => {
                    acc += lvl.size;
                    lvl.total = Math.round(acc * 1000) / 1000;
                  });
                }
                if (Array.isArray(item.asks)) {
                  for (const a of item.asks) {
                    const existingIdx = market.asks.findIndex((x) => x.price === a.price);
                    if (a.qty === 0) {
                      if (existingIdx !== -1) market.asks.splice(existingIdx, 1);
                    } else if (existingIdx !== -1) {
                      market.asks[existingIdx].size = a.qty;
                    } else {
                      market.asks.push({ price: a.price, size: a.qty, total: a.qty });
                    }
                  }
                  market.asks.sort((a, b) => a.price - b.price);
                  market.asks = market.asks.slice(0, 10);
                  let acc = 0;
                  market.asks.forEach((lvl) => {
                    acc += lvl.size;
                    lvl.total = Math.round(acc * 1000) / 1000;
                  });
                }
              }

              if (market.bids.length && market.asks.length) {
                const bestBid = market.bids[0].price;
                const bestAsk = market.asks[0].price;
                market.lastPrice = Math.round(((bestBid + bestAsk) / 2) * 1e8) / 1e8;
                market.spread = Math.round((bestAsk - bestBid) * 1e8) / 1e8;
                market.spreadBps =
                  Math.round((market.spread / market.lastPrice) * 100000) / 10;
              }
              touch(sym);
            }
          }

          if (msg.channel === 'trade' && Array.isArray(msg.data)) {
            for (const t of msg.data) {
              const sym = t.symbol === 'XBT/USD' ? 'BTC/USD' : t.symbol;
              if (!marketsState[sym]) continue;
              const market = marketsState[sym];
              market.lastPrice = t.price;
              market.recentTrades.unshift({
                id: String(t.trade_id || Date.now()),
                price: t.price,
                size: Math.round(t.qty * 1000) / 1000,
                side: t.side === 'buy' ? 'BUY' : 'SELL',
                timestamp: Date.now(),
              });
              market.recentTrades = market.recentTrades.slice(0, 20);
              touch(sym);
            }
          }
        } catch {
          /* ignore */
        }
      });

      krakenWs.on('error', (err) => {
        krakenWsStatus = 'ERROR';
        console.warn('[MarketHub] WS error:', err.message);
      });

      krakenWs.on('close', () => {
        krakenWsStatus = 'DISCONNECTED';
        krakenReconnectAttempts++;
        const delay = Math.min(10000, 1000 * Math.pow(1.5, krakenReconnectAttempts));
        reconnectTimer = setTimeout(connectKrakenWebSocket, delay);
      });
    } catch (err: any) {
      krakenWsStatus = 'ERROR';
      reconnectTimer = setTimeout(connectKrakenWebSocket, 4000);
    }
  }

  return {
    marketsState,
    getStatus: () => ({
      wsStatus: krakenWsStatus,
      messagesReceived: krakenMessagesReceived,
      lastMessageAgeMs: Date.now() - krakenLastMessageAt,
      spotCount: SymbolRouter.snapshot().spotCount,
      proCount: SymbolRouter.snapshot().proCount,
      wsBookSymbols: wsBookSymbols.length,
    }),
    start: async (cb) => {
      onUpdate = cb;
      try {
        await loadCatalog();
      } catch (err: any) {
        // Kraken REST unreachable (offline, firewall, geo-block): start anyway
        // and keep retrying the catalog in the background instead of crashing.
        console.warn(
          '[MarketHub] Catalog load failed, starting degraded & retrying every 30s:',
          err?.message || err
        );
        const retryCatalog = async () => {
          try {
            await loadCatalog();
            clearInterval(catalogRetryTimer);
            console.log('[MarketHub] Catalog loaded on retry.');
          } catch (e: any) {
            console.warn('[MarketHub] Catalog retry failed:', e?.message || e);
          }
        };
        const catalogRetryTimer = setInterval(() => void retryCatalog(), 30000);
      }
      wsBookSymbols = SymbolRouter.priorityWsSymbols()
        .map((s) => (s === 'XBT/USD' ? 'BTC/USD' : s))
        .filter((s, i, arr) => arr.indexOf(s) === i)
        .slice(0, WS_BOOK_CAP);

      await Promise.all([pollSpotTickers(), pollFuturesTickers()]);
      bootstrapDepth();
      connectKrakenWebSocket();

      setInterval(() => {
        void pollSpotTickers();
      }, 15000);
      setInterval(() => {
        void pollFuturesTickers();
      }, 10000);
      setInterval(() => {
        if (krakenWsStatus !== 'CONNECTED' || Date.now() - krakenLastMessageAt > 8000) {
          bootstrapDepth();
        }
      }, 20000);
    },
    reconnectWs: () => {
      if (krakenWs) {
        try {
          krakenWs.terminate();
        } catch {
          /* */
        }
      }
      bootstrapDepth();
      connectKrakenWebSocket();
    },
    bootstrapDepth,
  };
}
