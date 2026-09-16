/**
 * Candle loader: Kraken public OHLC REST first, synthetic GBM fallback.
 *
 * The fallback keeps the backtester usable offline / when Kraken REST is
 * unreachable (same degraded-mode philosophy as marketHub). The data source
 * is reported on every result so GA fitness runs can filter real vs
 * synthetic runs.
 */

import https from 'https';
import type { Candle, BacktestDataSource } from '../types/backtest';

const MAX_CANDLES = 10000; // Kraken OHLC caps around 720 per call; we page via `since`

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

/** Map canonical symbol to Kraken REST pair (XBTUSD style). */
function restPair(symbol: string): string {
  return symbol.replace('/', '').replace('BTC', 'XBT');
}

async function fetchKrakenOhlc(
  pair: string,
  intervalMin: number,
  sinceSec: number
): Promise<{ candles: Candle[]; last: number }> {
  const url = `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${intervalMin}&since=${sinceSec}`;
  const json = await httpsGetJson(url);
  if (json?.error?.length) throw new Error(json.error.join(', '));
  const result = json?.result || {};
  const key = Object.keys(result).find((k) => k !== 'last');
  if (!key || !Array.isArray(result[key])) throw new Error('no OHLC data in response');
  const candles: Candle[] = result[key].map((c: any[]) => ({
    time: Number(c[0]),
    open: parseFloat(c[1]),
    high: parseFloat(c[2]),
    low: parseFloat(c[3]),
    close: parseFloat(c[4]),
    volume: parseFloat(c[6]),
  }));
  return { candles, last: Number(result.last) };
}

/** Synthetic GBM series matching marketSimulator.ts behaviour. */
export function generateSyntheticCandles(
  symbol: string,
  count: number,
  intervalMin: number,
  startTimeSec?: number
): Candle[] {
  const seeds: Record<string, { base: number; vol: number; drift: number }> = {
    'BTC/USD': { base: 68450, vol: 0.0012, drift: 0.00001 },
    'ETH/USD': { base: 3520, vol: 0.0018, drift: 0.00001 },
    'SOL/USD': { base: 148.5, vol: 0.0026, drift: 0.00002 },
  };
  const seed = seeds[symbol] || { base: 100, vol: 0.002, drift: 0 };
  const candles: Candle[] = [];
  let price = seed.base;
  const t0 = startTimeSec || Math.floor(Date.now() / 1000) - count * intervalMin * 60;
  for (let i = 0; i < count; i++) {
    const normalShock = (Math.random() - 0.5 + (Math.random() - 0.5)) * 1.5;
    const isJump = Math.random() < 0.04;
    const jumpShock = isJump ? (Math.random() - 0.5) * 4.0 : 0;
    const deltaPct = seed.drift + seed.vol * normalShock + seed.vol * jumpShock;
    const open = price;
    const close = Math.max(0.0001, open * (1 + deltaPct));
    const high = Math.max(open, close) * (1 + Math.random() * seed.vol);
    const low = Math.min(open, close) * (1 - Math.random() * seed.vol);
    candles.push({
      time: t0 + i * intervalMin * 60,
      open,
      high,
      low,
      close,
      volume: 100 + Math.random() * 900,
    });
    price = close;
  }
  return candles;
}

export interface CandleLoadResult {
  candles: Candle[];
  dataSource: BacktestDataSource;
}

/**
 * Load candles for a symbol. Pages Kraken OHLC until endTime / candle cap.
 * On any failure → synthetic fallback (count = 2000 candles ending now).
 */
export async function loadCandles(
  symbol: string,
  intervalMin: number,
  startTimeSec?: number,
  endTimeSec?: number
): Promise<CandleLoadResult> {
  const fallback = (): CandleLoadResult => {
    const count = 2000;
    const end = endTimeSec || Math.floor(Date.now() / 1000);
    return {
      candles: generateSyntheticCandles(symbol, count, intervalMin, end - count * intervalMin * 60),
      dataSource: 'synthetic-gbm',
    };
  };

  try {
    const since = startTimeSec || Math.floor(Date.now() / 1000) - 720 * intervalMin * 60;
    const all: Candle[] = [];
    let cursor = since;
    while (all.length < MAX_CANDLES) {
      const { candles, last } = await fetchKrakenOhlc(restPair(symbol), intervalMin, cursor);
      const fresh = candles.filter((c) => c.time > cursor);
      if (!fresh.length) break;
      all.push(...fresh);
      cursor = last;
      if (endTimeSec && cursor >= endTimeSec) break;
      if (candles.length < 100) break; // exhausted history
    }
    let trimmed = all.slice(0, MAX_CANDLES);
    if (endTimeSec) trimmed = trimmed.filter((c) => c.time <= endTimeSec);
    if (trimmed.length < 100) return fallback();
    return { candles: trimmed, dataSource: 'kraken-rest' };
  } catch (err: any) {
    console.warn('[CandleLoader] Kraken OHLC failed, using synthetic GBM:', err?.message || err);
    return fallback();
  }
}
