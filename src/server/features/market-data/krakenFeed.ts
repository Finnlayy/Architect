import WebSocket from 'ws';
import {
  broadcastMarketUpdate,
  krakenStreamMetrics,
  marketsState,
  notifyMarketPriceTick,
} from './marketState.ts';
import {
  applyRestDepth,
  bootstrapKrakenDepthRest,
  bootstrapKrakenTickerRest,
  forceKrakenPriceRecalibration,
  type RecalibrationHooks,
} from './krakenRestSync.ts';

export {
  applyRestDepth,
  bootstrapKrakenDepthRest,
  bootstrapKrakenTickerRest,
  forceKrakenPriceRecalibration,
  type RecalibrationHooks,
};

let krakenWs: WebSocket | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let depthWatchdogTimer: NodeJS.Timeout | null = null;

export function connectKrakenWebSocket(): void {
  if (krakenWs && (krakenWs.readyState === WebSocket.OPEN || krakenWs.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (krakenWs) {
    try {
      krakenWs.removeAllListeners();
      krakenWs.terminate();
    } catch {}
    krakenWs = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  krakenStreamMetrics.wsStatus = 'CONNECTING';
  try {
    const ws = new WebSocket('wss://ws.kraken.com/v2');
    krakenWs = ws;

    ws.on('open', () => {
      if (krakenWs !== ws) return;
      krakenStreamMetrics.wsStatus = 'CONNECTED';
      krakenStreamMetrics.reconnectAttempts = 0;
      console.log('[Kraken Stream] Successfully connected to wss://ws.kraken.com/v2');

      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              method: 'subscribe',
              params: {
                channel: 'book',
                symbol: ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD'],
                depth: 100,
              },
            })
          );
          ws.send(
            JSON.stringify({
              method: 'subscribe',
              params: {
                channel: 'trade',
                symbol: ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD'],
              },
            })
          );
          ws.send(
            JSON.stringify({
              method: 'subscribe',
              params: {
                channel: 'ticker',
                symbol: ['BTC/USD', 'ETH/USD', 'SOL/USD', 'HYPE/USD'],
              },
            })
          );
        }
      } catch (err) {
        console.warn('[Kraken Stream] Error sending subscription:', err);
      }
    });

    ws.on('message', (raw: WebSocket.Data) => {
      try {
        const msg = JSON.parse(raw.toString());
        krakenStreamMetrics.messagesReceived++;
        krakenStreamMetrics.lastMessageAt = Date.now();

        if (msg.channel === 'book' && Array.isArray(msg.data)) {
          for (const item of msg.data) {
            const sym = item.symbol;
            if (!marketsState[sym]) continue;
            const market = marketsState[sym];

            if (msg.type === 'snapshot') {
              if (Array.isArray(item.bids)) {
                let accum = 0;
                market.bids = item.bids.slice(0, 100).map((b: { price: number; qty: number }) => {
                  accum += b.qty;
                  return { price: b.price, size: Math.round(b.qty * 1000) / 1000, total: Math.round(accum * 1000) / 1000 };
                });
              }
              if (Array.isArray(item.asks)) {
                let accum = 0;
                market.asks = item.asks.slice(0, 100).map((a: { price: number; qty: number }) => {
                  accum += a.qty;
                  return { price: a.price, size: Math.round(a.qty * 1000) / 1000, total: Math.round(accum * 1000) / 1000 };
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
                market.bids = market.bids.slice(0, 100);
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
                market.asks = market.asks.slice(0, 100);
                let acc = 0;
                market.asks.forEach((lvl) => {
                  acc += lvl.size;
                  lvl.total = Math.round(acc * 1000) / 1000;
                });
              }
            }

            if (market.bids.length > 0 && market.asks.length > 0) {
              const bestBid = market.bids[0].price;
              const bestAsk = market.asks[0].price;
              market.lastPrice = Math.round(((bestBid + bestAsk) / 2) * 100) / 100;
              market.spread = Math.round((bestAsk - bestBid) * 100) / 100;
              market.spreadBps = Math.round(((market.spread / market.lastPrice) * 10000) * 10) / 10;
            }

            market.lastUpdated = Date.now();
            notifyMarketPriceTick(sym, market.lastPrice);
            broadcastMarketUpdate(sym);
          }
        }

        if (msg.channel === 'trade' && Array.isArray(msg.data)) {
          for (const t of msg.data) {
            const sym = t.symbol;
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
            market.lastUpdated = Date.now();
            notifyMarketPriceTick(sym, t.price);
            broadcastMarketUpdate(sym);
          }
        }

        if (msg.channel === 'ticker' && Array.isArray(msg.data)) {
          for (const item of msg.data) {
            const sym = item.symbol;
            if (!marketsState[sym]) continue;
            const market = marketsState[sym];

            const bestBid = typeof item.bid === 'number' ? item.bid : item.bid?.price;
            const bestAsk = typeof item.ask === 'number' ? item.ask : item.ask?.price;
            const last =
              typeof item.last === 'number'
                ? item.last
                : bestBid && bestAsk
                ? (bestBid + bestAsk) / 2
                : market.lastPrice;

            market.lastPrice = last;
            if (bestBid && bestAsk) {
              market.spread = Math.round((bestAsk - bestBid) * 100) / 100;
              market.spreadBps = Math.round(((market.spread / market.lastPrice) * 10000) * 10) / 10;
            }
            if (item.high) market.high24h = item.high;
            if (item.low) market.low24h = item.low;
            if (item.volume) market.volume24h = item.volume;
            if (typeof item.change_pct === 'number') {
              market.priceChange24h = Math.round(item.change_pct * 100) / 100;
            }

            market.lastUpdated = Date.now();
            notifyMarketPriceTick(sym, last);
            broadcastMarketUpdate(sym);
          }
        }
      } catch {
        // Safe JSON ignore
      }
    });

    krakenWs.on('error', (err) => {
      krakenStreamMetrics.wsStatus = 'ERROR';
      console.warn('[Kraken Stream] WebSocket encountered error:', err.message);
    });

    krakenWs.on('close', () => {
      krakenStreamMetrics.wsStatus = 'DISCONNECTED';
      try {
        ws.removeAllListeners();
      } catch {}
      if (krakenWs === ws) {
        krakenWs = null;
      }
      krakenStreamMetrics.reconnectAttempts++;
      const delay = Math.min(10000, 1000 * Math.pow(1.5, krakenStreamMetrics.reconnectAttempts));
      console.warn(`[Kraken Stream] Connection closed. Auto-reconnecting in ${Math.round(delay)}ms...`);
      reconnectTimer = setTimeout(connectKrakenWebSocket, delay);
    });
  } catch (err: any) {
    krakenStreamMetrics.wsStatus = 'ERROR';
    console.error('[Kraken Stream] Initialization error:', err.message);
    reconnectTimer = setTimeout(connectKrakenWebSocket, 4000);
  }
}

export function reconnectKrakenStream(): void {
  if (krakenWs) {
    try {
      krakenWs.terminate();
    } catch {}
  }
  bootstrapKrakenDepthRest();
  bootstrapKrakenTickerRest();
  connectKrakenWebSocket();
}

export function startKrakenDepthWatchdog(): void {
  if (depthWatchdogTimer) return;
  depthWatchdogTimer = setInterval(() => {
    if (
      krakenStreamMetrics.wsStatus !== 'CONNECTED' ||
      Date.now() - krakenStreamMetrics.lastMessageAt > 12000
    ) {
      bootstrapKrakenDepthRest();
    }
  }, 15000);
}
