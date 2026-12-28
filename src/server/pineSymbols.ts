import type { OHLCVCandle, StrategyDefinition } from '../types/terminal';

/**
 * Real prices of the symbols a Pine script asks for with request.security().
 *
 * Indices, currencies and commodities come from Yahoo Finance, crypto pairs from the exchanges the
 * app already uses. An unknown symbol is an error, never a guess.
 */

type Timeframe = StrategyDefinition['timeframe'];
export type CryptoFetcher = (symbol: string, timeframe: Timeframe, limit: number) => Promise<{ candles: OHLCVCandle[]; isSynthetic: boolean }>;
/** Bars of another symbol, one per chart bar. */
export type SymbolBars = Record<string, OHLCVCandle[]>;

const YAHOO: Record<string, string> = {
  SPX: '^GSPC', SPX500: '^GSPC', US500: '^GSPC', SPY: 'SPY',
  NDX: '^NDX', US100: '^NDX', IXIC: '^IXIC', QQQ: 'QQQ', DJI: '^DJI', US30: '^DJI', DAX: '^GDAXI', RUT: '^RUT',
  DXY: 'DX-Y.NYB', VIX: '^VIX', TNX: '^TNX', US10Y: '^TNX',
  GOLD: 'GC=F', XAUUSD: 'GC=F', 'GC1!': 'GC=F', SILVER: 'SI=F', XAGUSD: 'SI=F', 'SI1!': 'SI=F',
  USOIL: 'CL=F', WTI: 'CL=F', 'CL1!': 'CL=F', UKOIL: 'BZ=F',
  EURUSD: 'EURUSD=X', GBPUSD: 'GBPUSD=X', USDJPY: 'JPY=X', USDCHF: 'CHF=X', AUDUSD: 'AUDUSD=X',
  USDCAD: 'CAD=X', NZDUSD: 'NZDUSD=X', EURGBP: 'EURGBP=X', EURJPY: 'EURJPY=X',
};
const INTERVAL: Record<string, { yahoo: string; ms: number }> = {
  '1m': { yahoo: '1m', ms: 60_000 },
  '5m': { yahoo: '5m', ms: 300_000 },
  '15m': { yahoo: '15m', ms: 900_000 },
  '1h': { yahoo: '60m', ms: 3_600_000 },
  '4h': { yahoo: '60m', ms: 3_600_000 },
  '1d': { yahoo: '1d', ms: 86_400_000 },
};
const DAY = 86_400_000;
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; bars: Promise<ClosedBar[]> }>();

interface ClosedBar extends OHLCVCandle {
  /** From this moment on the bar is final. */
  closedAt: number;
}

async function yahooBars(ticker: string, timeframe: Timeframe, from: number): Promise<ClosedBar[]> {
  const { yahoo, ms } = INTERVAL[timeframe];
  const now = Math.floor(Date.now() / 1000);
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}` +
    `?interval=${yahoo}&period1=${Math.floor(from / 1000)}&period2=${now}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Yahoo Finance antwortet mit ${res.status}.`);
  const result = ((await res.json()) as any)?.chart?.result?.[0];
  const q = result?.indicators?.quote?.[0];
  if (!Array.isArray(result?.timestamp) || !q) throw new Error('Yahoo Finance hat keine Kurse geliefert.');
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: result.meta?.exchangeTimezoneName || 'UTC' });
  const out: ClosedBar[] = [];
  result.timestamp.forEach((t: number, i: number) => {
    const [open, high, low, close] = [q.open[i], q.high[i], q.low[i], q.close[i]];
    if (![open, high, low, close].every((v) => typeof v === 'number' && Number.isFinite(v))) return;
    // A daily bar belongs to the exchange's own calendar day.
    const time = timeframe === '1d' ? Date.parse(date.format(t * 1000)) : t * 1000;
    out.push({ time, open, high, low, close, volume: q.volume?.[i] || 0, closedAt: time + (timeframe === '1d' ? DAY : ms) });
  });
  return out;
}

/** For every chart bar the last bar of the other symbol that was final when the chart bar closed. */
export function alignToChart(chart: OHLCVCandle[], barMs: number, other: ClosedBar[]): OHLCVCandle[] {
  const out: OHLCVCandle[] = [];
  let i = -1;
  for (const c of chart) {
    while (i + 1 < other.length && other[i + 1].closedAt <= c.time + barMs) i++;
    if (i < 0) continue;
    const { open, high, low, close, volume } = other[i];
    out.push({ time: c.time, open, high, low, close, volume });
  }
  return out;
}

export async function fetchSymbolBars(
  ticker: string,
  timeframe: Timeframe,
  chart: OHLCVCandle[],
  fetchCrypto: CryptoFetcher
): Promise<OHLCVCandle[]> {
  const name = (ticker.split(':').pop() || '').toUpperCase();
  const barMs = timeframe === '4h' ? 14_400_000 : INTERVAL[timeframe].ms;
  const yahoo = YAHOO[name];
  const pair = /^([A-Z0-9]{2,12}?)(USDT|USDC|USD)(\.P)?$/.exec(name);
  if (!yahoo && !pair) throw new Error(`Das Skript fragt Kurse von ${ticker} ab. Dieses Symbol kennt die App nicht.`);

  // Closed markets have gaps, so start early enough to know the last price before the first bar.
  // Yahoo keeps one-minute prices for a week only.
  const from = yahoo ? Math.max(chart[0].time - 5 * DAY, timeframe === '1m' ? Date.now() - 6.9 * DAY : 0) : chart[0].time;
  // Kraken's USD pairs reach back 720 bars only, longer charts use the USDT pair.
  const key = `${name}|${timeframe}|${chart.length}|${chart[0].time}|${chart[chart.length - 1].time}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_MS) {
    const bars = yahoo
      ? yahooBars(yahoo, timeframe, from)
      : fetchCrypto(pair![3] ? name : `${pair![1]}/${pair![2] === 'USD' && chart.length > 700 ? 'USDT' : pair![2]}`, timeframe, chart.length + 5).then((r) => {
          if (r.isSynthetic) throw new Error('Keine echten Marktdaten verfügbar.');
          return r.candles.map((c) => ({ ...c, closedAt: c.time + barMs }));
        });
    hit = { at: Date.now(), bars };
    for (const [k, v] of cache) if (Date.now() - v.at > CACHE_MS) cache.delete(k);
    cache.set(key, hit);
    bars.catch(() => cache.delete(key));
  }
  try {
    const aligned = alignToChart(chart, barMs, await hit.bars);
    if (!aligned.length) throw new Error('Für diesen Zeitraum gibt es keine Kurse.');
    return aligned;
  } catch (err: any) {
    throw Object.assign(new Error(`Kurse von ${ticker} sind nicht verfügbar: ${err?.message || err}`), { retry: true });
  }
}
