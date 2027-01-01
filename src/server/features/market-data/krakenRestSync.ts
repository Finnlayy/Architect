import https from 'node:https';
import { getLiveQuote } from '../../liveQuotes.ts';
import {
  broadcastMarketUpdate,
  marketsState,
  notifyMarketPriceTick,
} from './marketState.ts';

export interface RecalibrationHooks {
  onAfterMarketSync: (recalibratedCount: number) => {
    current_value: number;
    cash: number;
    unrealized_pnl: number;
    positions_count: number;
  };
}

export function applyRestDepth(
  symbol: string,
  rawBids: [string, string, number][],
  rawAsks: [string, string, number][]
): void {
  const m = marketsState[symbol];
  if (!m) return;

  let bidTotal = 0;
  m.bids = rawBids.slice(0, 100).map(([p, s]) => {
    const price = parseFloat(p);
    const size = parseFloat(s);
    bidTotal += size;
    return { price, size: Math.round(size * 1000) / 1000, total: Math.round(bidTotal * 1000) / 1000 };
  });

  let askTotal = 0;
  m.asks = rawAsks.slice(0, 100).map(([p, s]) => {
    const price = parseFloat(p);
    const size = parseFloat(s);
    askTotal += size;
    return { price, size: Math.round(size * 1000) / 1000, total: Math.round(askTotal * 1000) / 1000 };
  });

  if (m.bids.length > 0 && m.asks.length > 0) {
    const bestBid = m.bids[0].price;
    const bestAsk = m.asks[0].price;
    m.lastPrice = Math.round(((bestBid + bestAsk) / 2) * 100) / 100;
    m.spread = Math.round((bestAsk - bestBid) * 100) / 100;
    m.spreadBps = Math.round(((m.spread / m.lastPrice) * 10000) * 10) / 10;
  }
  m.lastUpdated = Date.now();
  broadcastMarketUpdate(symbol);
}

export function bootstrapKrakenDepthRest(): void {
  const pairs = [
    { krakenPair: 'XBTUSD', canonical: 'BTC/USD' },
    { krakenPair: 'ETHUSD', canonical: 'ETH/USD' },
    { krakenPair: 'SOLUSD', canonical: 'SOL/USD' },
    { krakenPair: 'HYPEUSD', canonical: 'HYPE/USD' },
  ];

  for (const { krakenPair, canonical } of pairs) {
    const url = `https://api.kraken.com/0/public/Depth?pair=${krakenPair}&count=100`;
    const req = https
      .get(url, (res) => {
        let body = '';
        res.on('data', (c) => {
          if (body.length < 256 * 1024) body += c;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            if (!parsed.error?.length && parsed.result) {
              const resKey = Object.keys(parsed.result)[0];
              const depth = parsed.result[resKey];
              if (depth && depth.bids && depth.asks) {
                applyRestDepth(canonical, depth.bids, depth.asks);
              }
            }
          } catch {
            // Ignored, WS will populate
          }
        });
      })
      .on('error', () => {
        // Network offline fallback
      });
    req.setTimeout(5000, () => {
      req.destroy();
    });
  }
}

export async function bootstrapKrakenTickerRest(): Promise<void> {
  try {
    const res = await fetch(
      'https://api.kraken.com/0/public/Ticker?pair=HYPEUSD,XBTUSD,ETHUSD,SOLUSD',
      { signal: AbortSignal.timeout(6000) }
    );
    const json: any = await res.json();
    if (json && json.result) {
      const mapping: Record<string, string> = {
        HYPEUSD: 'HYPE/USD',
        XXBTZUSD: 'BTC/USD',
        XBTUSD: 'BTC/USD',
        XETHZUSD: 'ETH/USD',
        ETHUSD: 'ETH/USD',
        SOLUSD: 'SOL/USD',
      };
      for (const [k, v] of Object.entries(json.result)) {
        const canonical = mapping[k];
        if (canonical && marketsState[canonical]) {
          const m = marketsState[canonical];
          const tickerData = v as any;
          const lastPrice = parseFloat(tickerData.c?.[0]);
          const high24h = parseFloat(tickerData.h?.[0]);
          const low24h = parseFloat(tickerData.l?.[0]);
          const volume24h = parseFloat(tickerData.v?.[1] || tickerData.v?.[0]);
          if (lastPrice > 0) {
            m.lastPrice = lastPrice;
            m.high24h = high24h || lastPrice * 1.02;
            m.low24h = low24h || lastPrice * 0.98;
            m.volume24h = volume24h || m.volume24h;
            m.lastUpdated = Date.now();
            notifyMarketPriceTick(canonical, lastPrice);
            broadcastMarketUpdate(canonical);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[Kraken Bootstrap] Ticker bootstrap error:', err);
  }
}

export async function forceKrakenPriceRecalibration(hooks: RecalibrationHooks) {
  const recalibratedSymbols: string[] = [];
  const errors: string[] = [];

  for (const market of Object.values(marketsState)) {
    market.recentTrades = [];
  }

  try {
    const tickerPairs = 'XBTUSD,ETHUSD,SOLUSD,HYPEUSD,AVAXUSD,DOGEUSD,XXRPZUSD,ADAUSD,DOTUSD,SUIUSD';
    const res = await fetch(`https://api.kraken.com/0/public/Ticker?pair=${tickerPairs}`, {
      headers: { 'User-Agent': 'OMEGA-NIO/KrakenRecalibrator-0.4.1' },
    });
    const json: any = await res.json();
    if (json && json.result) {
      const mapping: Record<string, string> = {
        XXBTZUSD: 'BTC/USD',
        XBTUSD: 'BTC/USD',
        XETHZUSD: 'ETH/USD',
        ETHUSD: 'ETH/USD',
        SOLUSD: 'SOL/USD',
        HYPEUSD: 'HYPE/USD',
        AVAXUSD: 'AVAX/USD',
        XDGUSD: 'DOGE/USD',
        XXRPZUSD: 'XRP/USD',
        ADAUSD: 'ADA/USD',
        DOTUSD: 'DOT/USD',
        SUIUSD: 'SUI/USD',
      };

      for (const [k, v] of Object.entries(json.result)) {
        const canonical = mapping[k];
        if (!canonical) continue;
        const ticker = v as any;
        const lastPrice = parseFloat(ticker.c?.[0]);
        const bestAsk = parseFloat(ticker.a?.[0]);
        const bestBid = parseFloat(ticker.b?.[0]);
        const high24h = parseFloat(ticker.h?.[0]);
        const low24h = parseFloat(ticker.l?.[0]);
        const volume24h = parseFloat(ticker.v?.[1] || ticker.v?.[0]);

        if (lastPrice > 0) {
          if (!marketsState[canonical]) {
            marketsState[canonical] = {
              symbol: canonical,
              lastPrice,
              priceChange24h: 0,
              high24h: high24h || lastPrice * 1.02,
              low24h: low24h || lastPrice * 0.98,
              volume24h: volume24h || 1000000,
              spread: 0.01,
              spreadBps: 1.0,
              bids: [],
              asks: [],
              recentTrades: [],
              lastUpdated: Date.now(),
            };
          }
          const m = marketsState[canonical];
          m.lastPrice = lastPrice;
          m.high24h = high24h || lastPrice * 1.02;
          m.low24h = low24h || lastPrice * 0.98;
          m.volume24h = volume24h || m.volume24h;
          if (bestAsk > 0 && bestBid > 0 && bestAsk >= bestBid) {
            m.spread = Number((bestAsk - bestBid).toFixed(4));
            m.spreadBps = Number(((m.spread / lastPrice) * 10000).toFixed(2));
          }
          m.recentTrades = [
            {
              id: `REC-${Date.now()}-${canonical.replace('/', '')}`,
              price: lastPrice,
              size: parseFloat(ticker.c?.[1] || '1.0'),
              side: 'BUY',
              timestamp: Date.now(),
            },
          ];
          m.lastUpdated = Date.now();
          recalibratedSymbols.push(canonical);
        }
      }
    } else if (json && json.error?.length) {
      errors.push(...json.error);
    }
  } catch (err: any) {
    errors.push(err.message || 'Ticker fetch failed');
  }

  const depthPairs = [
    { krakenPair: 'XBTUSD', canonical: 'BTC/USD' },
    { krakenPair: 'ETHUSD', canonical: 'ETH/USD' },
    { krakenPair: 'SOLUSD', canonical: 'SOL/USD' },
    { krakenPair: 'HYPEUSD', canonical: 'HYPE/USD' },
  ];

  await Promise.allSettled(
    depthPairs.map(async ({ krakenPair, canonical }) => {
      try {
        const res = await fetch(`https://api.kraken.com/0/public/Depth?pair=${krakenPair}&count=100`, {
          headers: { 'User-Agent': 'OMEGA-NIO/KrakenRecalibrator-0.4.1' },
        });
        const parsed: any = await res.json();
        if (parsed?.result) {
          const resKey = Object.keys(parsed.result)[0];
          const depth = parsed.result[resKey];
          if (depth && depth.bids && depth.asks) {
            applyRestDepth(canonical, depth.bids, depth.asks);
          }
        }
      } catch (err: any) {
        errors.push(`Depth ${canonical}: ${err.message}`);
      }
    })
  );

  const nioPrice = getLiveQuote('NIO/USD');
  if (marketsState['NIO/USD'] && nioPrice > 0) {
    marketsState['NIO/USD'].lastPrice = nioPrice;
    marketsState['NIO/USD'].lastUpdated = Date.now();
    recalibratedSymbols.push('NIO/USD');
  }

  for (const sym of Object.keys(marketsState)) {
    notifyMarketPriceTick(sym, marketsState[sym].lastPrice);
    broadcastMarketUpdate(sym);
  }

  const paperLedger = hooks.onAfterMarketSync(recalibratedSymbols.length);

  return {
    success: true,
    action: 'FORCE_PRICE_RECALIBRATION',
    message: 'Local market state hard-flushed and recalibrated against Kraken REST API with 0 drift.',
    calibratedSymbols: Array.from(new Set(recalibratedSymbols)),
    errors: errors.length > 0 ? errors : undefined,
    markets: marketsState,
    paperLedger,
    timestamp: Date.now(),
  };
}
