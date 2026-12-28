/**
 * OMEGA NIO — Pionex USDT Universe Scanner (@pionex/pionex-ai-kit) & Yahoo/MSN Finance News Engine
 *
 * Security safeguards:
 *  - Outbound HTTP requests are restricted strictly to a hardcoded HTTPS host allowlist (SSRF guard).
 *  - XML/HTML feed fragments are sanitized, decoded safely, length-capped, and validated before leaving server.
 *  - No exchange credentials or private API keys are exposed to the client.
 */
import fs from 'fs';
import path from 'path';
import { acquirePionexBudget, pausePionexRequests } from './pionex/budget';
import {
  ChronicleAnomalyEvent,
  FinanceNewsItem,
  FinanceNewsPayload,
  FinanceNewsProvider,
  OHLCVCandle,
  PionexMarketTicker,
  PionexSignalTag,
  PionexUniversePayload,
  TimeframeId,
} from '../types/terminal.ts';

const ALLOWED_EXTERNAL_HOSTS = new Set<string>([
  'api.pionex.com',
  'feeds.finance.yahoo.com',
  'query1.finance.yahoo.com',
  'finance.yahoo.com',
  'assets.msn.com',
  'www.bing.com',
]);

const PIONEX_CACHE_TTL_MS = 20_000;
const NEWS_CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 4_500;

let cachedPionexPayload: PionexUniversePayload | null = null;
let cachedPionexAt = 0;
let inflightPionexScan: Promise<PionexUniversePayload> | null = null;
let pionexBgLoopTimer: NodeJS.Timeout | null = null;

// Rolling 25-minute price ring buffer across ALL Pionex Spot & Perp USDT symbols (~800+ pairs)
const serverPionexPriceHistory = new Map<string, Array<{ ts: number; price: number }>>();
const lastKlineSeedAtBySymbol = new Map<string, number>();

let cachedNewsPayload: FinanceNewsPayload | null = null;
let cachedNewsAt = 0;
let inflightNewsFetch: Promise<FinanceNewsPayload> | null = null;

let cachedAiKitMeta: {
  installed: boolean;
  globalCliReady: boolean;
  version: string | null;
} | null = null;

function assertAllowlistedHttpsUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || !ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname)) {
    throw new Error(`Blocked non-allowlisted external host: ${parsed.hostname}`);
  }
  return parsed;
}

async function fetchAllowlistedText(rawUrl: string): Promise<string> {
  const safeUrl = assertAllowlistedHttpsUrl(rawUrl);
  if (safeUrl.hostname === 'api.pionex.com') await acquirePionexBudget(1);
  const res = await fetch(safeUrl.toString(), {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'application/json, application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    },
  });
  if (!res.ok) {
    if (safeUrl.hostname === 'api.pionex.com' && res.status === 429) pausePionexRequests();
    throw new Error(`Upstream HTTP ${res.status} (${safeUrl.hostname})`);
  }
  return res.text();
}

async function fetchAllowlistedJson<T = any>(rawUrl: string): Promise<T> {
  const text = await fetchAllowlistedText(rawUrl);
  return JSON.parse(text) as T;
}

export function getPionexAiKitStatus(): {
  installed: boolean;
  globalCliReady: boolean;
  version: string | null;
} {
  if (cachedAiKitMeta) return cachedAiKitMeta;
  let installed = false;
  let version: string | null = null;
  let globalCliReady = false;

  try {
    const pkgPath = path.join(
      process.cwd(),
      'node_modules',
      '@pionex',
      'pionex-ai-kit',
      'package.json'
    );
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      installed = true;
      version = typeof parsed.version === 'string' ? parsed.version : null;
    }
  } catch {
    installed = false;
  }

  try {
    globalCliReady =
      fs.existsSync('/usr/local/bin/pionex-ai-kit') ||
      fs.existsSync(path.join(process.cwd(), 'node_modules', '.bin', 'pionex-ai-kit'));
  } catch {
    globalCliReady = false;
  }

  cachedAiKitMeta = { installed, globalCliReady, version };
  return cachedAiKitMeta;
}

function formatHms(ts: number): string {
  return new Date(ts).toTimeString().split(' ')[0];
}

function stableHash(input: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    });
}

function sanitizeFeedText(raw: string, maxLen: number): string {
  return decodeXmlEntities(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeExternalArticleLink(rawLink: string, provider: FinanceNewsProvider): string {
  const decoded = decodeXmlEntities(rawLink).trim();
  const fallback =
    provider === 'YAHOO_FINANCE'
      ? 'https://finance.yahoo.com/'
      : 'https://www.msn.com/en-us/money';

  try {
    const parsed = new URL(decoded);
    // Unwrap Bing RSS apiclick redirect to direct https target when safe
    if (parsed.hostname.includes('bing.com')) {
      const inner = parsed.searchParams.get('url');
      if (inner) {
        const innerParsed = new URL(inner);
        if (innerParsed.protocol === 'https:') {
          return innerParsed.toString();
        }
      }
    }
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (parsed.protocol === 'http:' && parsed.hostname.endsWith('yahoo.com')) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}

function inferNewsSymbol(text: string): string {
  const upper = text.toUpperCase();
  if (/\b(BITCOIN|BTC)\b/.test(upper)) return 'BTC/USD';
  if (/\b(ETHEREUM|ETH)\b/.test(upper)) return 'ETH/USD';
  if (/\b(SOLANA|SOL)\b/.test(upper)) return 'SOL/USD';
  if (/\b(XRP|RIPPLE)\b/.test(upper)) return 'XRP/USD';
  if (/\b(DOGE|DOGECOIN)\b/.test(upper)) return 'DOGE/USD';
  if (/\b(NVIDIA|NVDA)\b/.test(upper)) return 'NVDA';
  if (/\b(APPLE|AAPL)\b/.test(upper)) return 'AAPL';
  if (/\b(TESLA|TSLA)\b/.test(upper)) return 'TSLA';
  if (/\b(MICROSOFT|MSFT)\b/.test(upper)) return 'MSFT';
  if (/\b(COINBASE|COIN)\b/.test(upper)) return 'COIN';
  if (/\b(S&P|SPX|SPY|NASDAQ|DOW|WALL STREET|STOCKS)\b/.test(upper)) return 'SPY';
  if (/\b(GOLD|XAU)\b/.test(upper)) return 'XAU/USD';
  if (/\b(FED|FOMC|INFLATION|CPI|TREASURY|RATE|POWELL)\b/.test(upper)) return 'MACRO';
  return 'CRYPTO';
}

function inferNewsSentiment(text: string): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const lower = text.toLowerCase();
  const bullHits = (
    lower.match(
      /\b(surge|rally|soar|record|gain|gains|bullish|approval|approved|inflow|adoption|breakout|jump|jumps|boom|higher|upside|upgrade|beat)\b/g
    ) || []
  ).length;
  const bearHits = (
    lower.match(
      /\b(crash|plunge|drop|drops|selloff|sell-off|bearish|ban|hack|exploit|outflow|fall|falls|slump|decline|downside|warning|risk|fear|lawsuit|downgrade|miss)\b/g
    ) || []
  ).length;

  if (bullHits > bearHits) return 'BULLISH';
  if (bearHits > bullHits) return 'BEARISH';
  return 'NEUTRAL';
}

// ============================================================================
// 1. PIONEX PUBLIC UNIVERSE SCANNER (ALL ACTIVE USDT SPOT & PERP MARKETS)
// ============================================================================

export function canonicalizePionexSymbol(
  pionexSymbol: string,
  marketType: 'SPOT' | 'PERP'
): { canonicalSymbol: string; baseAsset: string } {
  const clean = pionexSymbol.toUpperCase();
  if (marketType === 'PERP' || clean.endsWith('_USDT_PERP')) {
    const base = clean.replace(/_USDT_PERP$/, '').replace(/_/g, '');
    return {
      canonicalSymbol: `${base}USDT.P`,
      baseAsset: base,
    };
  }
  const base = clean.replace(/_USDT$/, '').replace(/_/g, '');
  return {
    canonicalSymbol: `${base}/USDT`,
    baseAsset: base,
  };
}

export function toPionexApiSymbol(rawSymbol: string): {
  pionexSymbol: string;
  marketType: 'SPOT' | 'PERP';
  baseAsset: string;
} | null {
  const cleaned = (rawSymbol || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return null;

  const normalized = cleaned.replace(/-/g, '/');

  if (normalized.endsWith('_USDT_PERP')) {
    const base = normalized.slice(0, -10).replace(/[^A-Z0-9]/g, '');
    if (!base) return null;
    return { pionexSymbol: `${base}_USDT_PERP`, marketType: 'PERP', baseAsset: base };
  }
  if (normalized.endsWith('_USDT')) {
    const base = normalized.slice(0, -5).replace(/[^A-Z0-9]/g, '');
    if (!base) return null;
    return { pionexSymbol: `${base}_USDT`, marketType: 'SPOT', baseAsset: base };
  }
  if (normalized.endsWith('USDT.P')) {
    const base = normalized.slice(0, -6).replace(/[^A-Z0-9]/g, '');
    if (!base) return null;
    return { pionexSymbol: `${base}_USDT_PERP`, marketType: 'PERP', baseAsset: base };
  }
  if (normalized.endsWith('/USDT')) {
    const base = normalized.slice(0, -5).replace(/[^A-Z0-9]/g, '');
    if (!base) return null;
    return { pionexSymbol: `${base}_USDT`, marketType: 'SPOT', baseAsset: base };
  }
  if (normalized.endsWith('/USD')) {
    const base = normalized.slice(0, -4).replace(/[^A-Z0-9]/g, '');
    if (!base) return null;
    return { pionexSymbol: `${base}_USDT`, marketType: 'SPOT', baseAsset: base };
  }
  if (normalized.endsWith('USDT') && normalized.length > 4) {
    const base = normalized.slice(0, -4).replace(/[^A-Z0-9]/g, '');
    if (!base) return null;
    return { pionexSymbol: `${base}_USDT`, marketType: 'SPOT', baseAsset: base };
  }
  // Support bare ticker like "ACT", "SOL", "PEPE"
  if (/^[A-Z0-9]{2,14}$/.test(normalized)) {
    return { pionexSymbol: `${normalized}_USDT`, marketType: 'SPOT', baseAsset: normalized };
  }
  return null;
}

function parsePionexTickerRows(
  rawList: any[],
  marketType: 'SPOT' | 'PERP'
): PionexMarketTicker[] {
  const validRows: PionexMarketTicker[] = [];
  const suffix = marketType === 'PERP' ? '_USDT_PERP' : '_USDT';

  // Compute median amount for relative activity baseline
  const amounts = rawList
    .filter((r) => typeof r?.symbol === 'string' && r.symbol.endsWith(suffix))
    .map((r) => parseFloat(r.amount || '0'))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  const medianAmount = amounts.length > 0 ? amounts[Math.floor(amounts.length / 2)] : 250_000;
  const baseline = Math.max(50_000, medianAmount);

  for (const row of rawList) {
    const symbol = typeof row?.symbol === 'string' ? row.symbol.toUpperCase() : '';
    if (!symbol.endsWith(suffix)) continue;

    const price = parseFloat(row.close || '0');
    const open24h = parseFloat(row.open || '0') || price;
    const high24h = Math.max(price, parseFloat(row.high || '0') || price);
    const low24h = Math.min(price, parseFloat(row.low || '0') || price);
    const volume24hBase = parseFloat(row.volume || '0');
    const amount24hUsd = parseFloat(row.amount || '0');
    const tradeCount24h = Number(row.count || 0);
    const updatedAt = Number(row.time || Date.now());

    if (!Number.isFinite(price) || price <= 0) continue;
    if (!Number.isFinite(amount24hUsd) || amount24hUsd <= 0) continue;

    const change24hPct = open24h > 0 ? ((price - open24h) / open24h) * 100 : 0;
    const rangePct = low24h > 0 ? ((high24h - low24h) / low24h) * 100 : 0;
    const posInRange = high24h > low24h ? (price - low24h) / (high24h - low24h) : 0.5;

    // Relative volume & momentum velocity score
    const volRatio = Math.log10(Math.max(1, amount24hUsd / baseline) + 1) * 1.45;
    const impulseFactor = Math.min(2.2, Math.abs(change24hPct) / 4.2 + rangePct / 12);
    const rvolScore = Number(Math.max(0.4, volRatio + impulseFactor).toFixed(2));

    let signalTag: PionexSignalTag = 'NORMAL';
    if (marketType === 'PERP' && rvolScore >= 2.25 && Math.abs(change24hPct) >= 3.0) {
      signalTag = 'PERP SURGE';
    } else if (change24hPct >= 5.5 && amount24hUsd >= 150_000) {
      signalTag = 'TOP GAINER';
    } else if (change24hPct <= -5.5 && amount24hUsd >= 150_000) {
      signalTag = 'TOP LOSER';
    } else if (rvolScore >= 2.4 && amount24hUsd >= 250_000) {
      signalTag = 'PIONEX RVOL';
    } else if ((posInRange >= 0.94 || posInRange <= 0.06) && amount24hUsd >= 400_000) {
      signalTag = 'BREAKOUT';
    }

    const { canonicalSymbol, baseAsset } = canonicalizePionexSymbol(symbol, marketType);

    validRows.push({
      symbol,
      canonicalSymbol,
      baseAsset,
      marketType,
      price,
      open24h,
      high24h,
      low24h,
      change24hPct: Number(change24hPct.toFixed(2)),
      rangePct: Number(rangePct.toFixed(2)),
      volume24hBase: Number.isFinite(volume24hBase) ? volume24hBase : 0,
      amount24hUsd: Math.round(amount24hUsd),
      tradeCount24h: Number.isFinite(tradeCount24h) ? tradeCount24h : 0,
      rvolScore,
      signalTag,
      updatedAt,
    });
  }

  return validRows;
}

function recordAndComputePionexShortMoves(
  rows: PionexMarketTicker[],
  now = Date.now()
): void {
  const activeSymbols = new Set<string>();

  for (const row of rows) {
    activeSymbols.add(row.symbol);
    let series = serverPionexPriceHistory.get(row.symbol);
    if (!series) {
      series = [];
      serverPionexPriceHistory.set(row.symbol, series);
    }

    const last = series[series.length - 1];
    if (!last || now - last.ts >= 15_000) {
      series.push({ ts: now, price: row.price });
    } else {
      last.price = row.price;
    }

    while (series.length > 0 && now - series[0].ts > 26 * 60_000) {
      series.shift();
    }
    if (series.length > 105) {
      series.splice(0, series.length - 105);
    }

    let best5m: { price: number; diff: number } | null = null;
    let earliestShort: { price: number; age: number } | null = null;
    let best15m: { price: number; diff: number } | null = null;

    for (const pt of series) {
      if (!(pt.price > 0)) continue;
      const age = now - pt.ts;
      if (age >= 4 * 60_000 && age <= 7 * 60_000) {
        const diff = Math.abs(age - 5 * 60_000);
        if (!best5m || diff < best5m.diff) {
          best5m = { price: pt.price, diff };
        }
      } else if (age >= 90_000 && age < 4 * 60_000) {
        if (!earliestShort || age > earliestShort.age) {
          earliestShort = { price: pt.price, age };
        }
      }
      if (age >= 12 * 60_000 && age <= 18 * 60_000) {
        const diff = Math.abs(age - 15 * 60_000);
        if (!best15m || diff < best15m.diff) {
          best15m = { price: pt.price, diff };
        }
      }
    }

    const ref5m = best5m?.price ?? earliestShort?.price;
    if (ref5m && ref5m > 0) {
      row.change5mPct = Number((((row.price - ref5m) / ref5m) * 100).toFixed(2));
    }
    if (best15m && best15m.price > 0) {
      row.change15mPct = Number((((row.price - best15m.price) / best15m.price) * 100).toFixed(2));
    }

    // Boost signalTag & RVOL when a genuine 5-minute impulse fires on a liquid pair
    const abs5m = Math.abs(row.change5mPct ?? 0);
    if (abs5m >= 1.5 && row.amount24hUsd >= 150_000) {
      row.rvolScore = Number(Math.max(row.rvolScore, Math.min(6.0, 2.1 + abs5m * 0.35)).toFixed(2));
      if (row.signalTag === 'NORMAL') {
        row.signalTag =
          row.marketType === 'PERP'
            ? 'PERP SURGE'
            : (row.change5mPct ?? 0) >= 0
            ? 'TOP GAINER'
            : 'TOP LOSER';
      }
    }
  }

  // Prune delisted symbols if map ever exceeds 1,600 keys
  if (serverPionexPriceHistory.size > 1600) {
    for (const key of serverPionexPriceHistory.keys()) {
      if (!activeSymbols.has(key)) {
        serverPionexPriceHistory.delete(key);
      }
    }
  }
}

async function seedMissing5mHistoryFromKlines(rows: PionexMarketTicker[]): Promise<void> {
  const now = Date.now();
  const candidates = rows
    .filter((r) => {
      if (r.amount24hUsd < 250_000) return false;
      const hist = serverPionexPriceHistory.get(r.symbol);
      const has5mSpan = hist && hist.length >= 2 && now - hist[0].ts >= 4 * 60_000;
      if (has5mSpan) return false;
      const lastSeeded = lastKlineSeedAtBySymbol.get(r.symbol) || 0;
      if (now - lastSeeded < 90_000) return false;
      return Math.abs(r.change24hPct) >= 5.0 || r.rvolScore >= 2.35;
    })
    .sort((a, b) => Math.abs(b.change24hPct) + b.rvolScore * 3 - (Math.abs(a.change24hPct) + a.rvolScore * 3))
    .slice(0, 4);

  if (candidates.length === 0) return;

  await Promise.all(
    candidates.map(async (row) => {
      lastKlineSeedAtBySymbol.set(row.symbol, now);
      try {
        const res = await fetchPionexKlines(row.symbol, '5m', 8);
        if (!res || res.candles.length < 3) return;
        const seededPoints = res.candles
          .map((c) => ({ ts: c.time, price: c.close }))
          .filter((p) => p.price > 0 && p.ts > 0);
        const existing = serverPionexPriceHistory.get(row.symbol) || [];
        const merged = [...seededPoints, ...existing]
          .sort((a, b) => a.ts - b.ts)
          .filter((pt, idx, arr) => idx === 0 || pt.ts - arr[idx - 1].ts >= 15_000);
        serverPionexPriceHistory.set(row.symbol, merged.slice(-105));
      } catch {
        // ignore single kline backfill error
      }
    })
  );
}

export async function scanPionexUniverse(force = false): Promise<PionexUniversePayload> {
  const now = Date.now();
  if (!force && cachedPionexPayload && now - cachedPionexAt < PIONEX_CACHE_TTL_MS) {
    return {
      ...cachedPionexPayload,
      sourceMode: 'PIONEX_CACHED',
    };
  }

  if (inflightPionexScan) {
    return inflightPionexScan;
  }

  inflightPionexScan = (async () => {
    const startMs = Date.now();
    const aiKit = getPionexAiKitStatus();

    try {
      const [spotJson, perpJson] = await Promise.all([
        fetchAllowlistedJson<any>('https://api.pionex.com/api/v1/market/tickers?type=SPOT').catch(
          () => null
        ),
        fetchAllowlistedJson<any>('https://api.pionex.com/api/v1/market/tickers?type=PERP').catch(
          () => null
        ),
      ]);

      const spotRaw = Array.isArray(spotJson?.data?.tickers) ? spotJson.data.tickers : [];
      const perpRaw = Array.isArray(perpJson?.data?.tickers) ? perpJson.data.tickers : [];

      const spotTickers = parsePionexTickerRows(spotRaw, 'SPOT');
      const perpTickers = parsePionexTickerRows(perpRaw, 'PERP');

      const combined = [...spotTickers, ...perpTickers].sort(
        (a, b) => b.amount24hUsd - a.amount24hUsd
      );

      if (combined.length === 0 && cachedPionexPayload) {
        return { ...cachedPionexPayload, sourceMode: 'PIONEX_CACHED' };
      }

      // Compute rolling 5m & 15m changes across ALL Pionex USDT Spot & Perp pairs
      recordAndComputePionexShortMoves(combined, Date.now());
      void seedMissing5mHistoryFromKlines(combined).catch(() => {});

      const payload: PionexUniversePayload = {
        sourceMode: 'PIONEX_PUBLIC_API',
        aiKitInstalled: aiKit.installed,
        aiKitGlobalCliReady: aiKit.globalCliReady,
        aiKitVersion: aiKit.version,
        totalUsdtMarkets: combined.length,
        spotCount: spotTickers.length,
        perpCount: perpTickers.length,
        anomaliesCount: combined.filter((t) => t.signalTag !== 'NORMAL').length,
        totalVolume24hUsd: Math.round(combined.reduce((acc, t) => acc + t.amount24hUsd, 0)),
        scanLatencyMs: Math.max(12, Date.now() - startMs),
        scannedAt: Date.now(),
        tickers: combined,
      };

      cachedPionexPayload = payload;
      cachedPionexAt = Date.now();
      return payload;
    } catch (err) {
      if (cachedPionexPayload) {
        return { ...cachedPionexPayload, sourceMode: 'PIONEX_CACHED' };
      }
      throw err;
    } finally {
      inflightPionexScan = null;
    }
  })();

  return inflightPionexScan;
}

export function getCachedPionexTickerPrice(rawSymbol: string): number | undefined {
  if (!cachedPionexPayload) return undefined;
  const cleaned = rawSymbol.trim().toUpperCase();
  const mapped = toPionexApiSymbol(cleaned);
  const match = cachedPionexPayload.tickers.find(
    (t) =>
      t.symbol === cleaned ||
      t.canonicalSymbol === cleaned ||
      (mapped ? t.symbol === mapped.pionexSymbol : false)
  );
  if (match) return match.price;
  if (mapped) {
    const baseMatch = cachedPionexPayload.tickers.find(
      (t) => t.baseAsset === mapped.baseAsset
    );
    return baseMatch?.price;
  }
  return undefined;
}

const PIONEX_KLINE_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': '1M',
  '5m': '5M',
  '15m': '15M',
  '1h': '60M',
  '4h': '4H',
  '1d': '1D',
};

export async function fetchPionexKlines(
  rawSymbol: string,
  timeframe: TimeframeId,
  limit = 300
): Promise<{
  pionexSymbol: string;
  canonicalSymbol: string;
  endpoint: string;
  candles: OHLCVCandle[];
} | null> {
  const mapped = toPionexApiSymbol(rawSymbol);
  if (!mapped) return null;

  const interval = PIONEX_KLINE_INTERVAL_MAP[timeframe] || '15M';
  const clampedLimit = Math.max(30, Math.min(500, limit));

  const defaultOrder =
    mapped.marketType === 'PERP'
      ? [mapped.pionexSymbol, mapped.pionexSymbol.replace('_PERP', '')]
      : [mapped.pionexSymbol, `${mapped.pionexSymbol}_PERP`];

  // Prioritize symbols known to exist in cached Pionex universe so we skip dead endpoints
  const candidates: string[] = [];
  if (cachedPionexPayload) {
    for (const cand of defaultOrder) {
      if (cachedPionexPayload.tickers.some((t) => t.symbol === cand)) {
        candidates.push(cand);
      }
    }
  }
  for (const cand of defaultOrder) {
    if (!candidates.includes(cand)) {
      candidates.push(cand);
    }
  }

  for (const sym of candidates) {
    const url = `https://api.pionex.com/api/v1/market/klines?symbol=${encodeURIComponent(
      sym
    )}&interval=${interval}&limit=${clampedLimit}`;
    try {
      const json = await fetchAllowlistedJson<any>(url);
      const rawKlines = Array.isArray(json?.data?.klines) ? json.data.klines : [];
      if (rawKlines.length < 20) continue;

      const parsed: OHLCVCandle[] = rawKlines
        .map((k: any) => {
          const rawT = Number(k.time);
          const time = rawT > 0 && rawT < 1e12 ? rawT * 1000 : rawT;
          return {
            time,
            open: parseFloat(k.open),
            high: parseFloat(k.high),
            low: parseFloat(k.low),
            close: parseFloat(k.close),
            volume: Math.max(0, parseFloat(k.volume || '0')),
          };
        })
        .filter(
          (c: OHLCVCandle) =>
            Number.isFinite(c.time) &&
            c.time > 0 &&
            c.open > 0 &&
            c.high > 0 &&
            c.low > 0 &&
            c.close > 0 &&
            c.high >= c.low
        )
        .sort((a: OHLCVCandle, b: OHLCVCandle) => a.time - b.time);

      // Deduplicate timestamps cleanly in ascending order
      const deduped: OHLCVCandle[] = [];
      for (const bar of parsed) {
        if (deduped.length === 0 || deduped[deduped.length - 1].time !== bar.time) {
          deduped.push(bar);
        } else {
          deduped[deduped.length - 1] = bar;
        }
      }

      if (deduped.length >= 20) {
        const isPerp = sym.endsWith('_USDT_PERP');
        const { canonicalSymbol } = canonicalizePionexSymbol(
          sym,
          isPerp ? 'PERP' : 'SPOT'
        );
        return {
          pionexSymbol: sym,
          canonicalSymbol,
          endpoint: url,
          candles: deduped.slice(-clampedLimit),
        };
      }
    } catch {
      // try next candidate
    }
  }

  return null;
}

// ============================================================================
// 2. YAHOO FINANCE & MSN FINANCE LIVE NEWS AGGREGATOR
// ============================================================================

function parseRssXmlItems(
  xml: string,
  provider: FinanceNewsProvider,
  defaultSourceLabel: string
): FinanceNewsItem[] {
  const items: FinanceNewsItem[] = [];
  const itemMatches = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];

  for (const block of itemMatches.slice(0, 18)) {
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
    const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || '';
    const linkRaw = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '';
    const pubDateRaw = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const newsSrcRaw =
      block.match(/<News:Source\b[^>]*>([\s\S]*?)<\/News:Source>/i)?.[1] || '';

    const title = sanitizeFeedText(titleRaw, 180);
    if (!title || title.length < 12) continue;

    const summary =
      sanitizeFeedText(descRaw, 220) ||
      `${defaultSourceLabel} live market coverage: ${title}`;
    const sourceLabel = sanitizeFeedText(newsSrcRaw, 48) || defaultSourceLabel;
    const parsedTime = pubDateRaw ? Date.parse(decodeXmlEntities(pubDateRaw).trim()) : NaN;
    const publishedAt = Number.isFinite(parsedTime) ? parsedTime : Date.now();
    const combinedText = `${title} ${summary}`;

    items.push({
      id: `${provider === 'YAHOO_FINANCE' ? 'YH' : 'MSN'}-${stableHash(
        `${provider}:${title.toLowerCase()}`
      )}`,
      provider,
      sourceLabel,
      title,
      summary,
      symbol: inferNewsSymbol(combinedText),
      publishedAt,
      timeFormatted: formatHms(publishedAt),
      sentiment: inferNewsSentiment(combinedText),
      link: sanitizeExternalArticleLink(linkRaw, provider),
    });
  }

  return items;
}

export async function fetchFinanceNewsFeed(force = false): Promise<FinanceNewsPayload> {
  const now = Date.now();
  if (!force && cachedNewsPayload && now - cachedNewsAt < NEWS_CACHE_TTL_MS) {
    return cachedNewsPayload;
  }

  if (inflightNewsFetch) {
    return inflightNewsFetch;
  }

  inflightNewsFetch = (async () => {
    const feedSpecs: Array<{
      url: string;
      provider: FinanceNewsProvider;
      label: string;
    }> = [
      {
        url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=BTC-USD,ETH-USD,SOL-USD,XRP-USD,COIN&region=US&lang=en-US',
        provider: 'YAHOO_FINANCE',
        label: 'Yahoo Finance Crypto',
      },
      {
        url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=NVDA,AAPL,TSLA,SPY,QQQ&region=US&lang=en-US',
        provider: 'YAHOO_FINANCE',
        label: 'Yahoo Finance Markets',
      },
      {
        url: 'https://www.bing.com/news/search?q=site:msn.com+finance+crypto+markets+bitcoin&format=rss',
        provider: 'MSN_FINANCE',
        label: 'MSN Finance Crypto',
      },
      {
        url: 'https://www.bing.com/news/search?q=site:msn.com+wall+street+stocks+fed+markets&format=rss',
        provider: 'MSN_FINANCE',
        label: 'MSN Money',
      },
    ];

    const settled = await Promise.all(
      feedSpecs.map(async (spec) => {
        try {
          const xml = await fetchAllowlistedText(spec.url);
          return parseRssXmlItems(xml, spec.provider, spec.label);
        } catch {
          return [] as FinanceNewsItem[];
        }
      })
    );

    const dedupMap = new Map<string, FinanceNewsItem>();
    for (const list of settled) {
      for (const item of list) {
        if (!dedupMap.has(item.id)) {
          dedupMap.set(item.id, item);
        }
      }
    }

    const allDeduped = Array.from(dedupMap.values()).sort(
      (a, b) => b.publishedAt - a.publishedAt
    );
    const yahooItems = allDeduped.filter((i) => i.provider === 'YAHOO_FINANCE').slice(0, 20);
    const msnItems = allDeduped.filter((i) => i.provider === 'MSN_FINANCE').slice(0, 20);
    const items = [...yahooItems, ...msnItems].sort((a, b) => b.publishedAt - a.publishedAt);

    if (items.length === 0 && cachedNewsPayload) {
      return cachedNewsPayload;
    }

    const payload: FinanceNewsPayload = {
      yahooCount: yahooItems.length,
      msnCount: msnItems.length,
      fetchedAt: Date.now(),
      items,
    };

    cachedNewsPayload = payload;
    cachedNewsAt = Date.now();
    return payload;
  })().finally(() => {
    inflightNewsFetch = null;
  });

  return inflightNewsFetch;
}

// ============================================================================
// 3. CHRONICLE EVENT EMITTER FOR SCREENER ENGINE (YAHOO, MSN & PIONEX ANOMALIES)
// ============================================================================

const emittedExternalChronicleIds = new Set<string>();
let lastExternalSyncAt = 0;

export function triggerAsyncExternalFeedWarmup(): void {
  const now = Date.now();
  if (now - lastExternalSyncAt < 30_000) return;
  lastExternalSyncAt = now;
  void scanPionexUniverse(false).catch(() => {});
  void fetchFinanceNewsFeed(false).catch(() => {});
}

export function drainNewExternalChronicleEvents(): ChronicleAnomalyEvent[] {
  const events: ChronicleAnomalyEvent[] = [];

  // 1. Fresh Yahoo Finance & MSN Finance headlines (balanced up to 2 Yahoo + 2 MSN per cycle)
  if (cachedNewsPayload?.items?.length) {
    let addedYahoo = 0;
    let addedMsn = 0;
    for (const item of cachedNewsPayload.items) {
      if (item.provider === 'YAHOO_FINANCE' && addedYahoo >= 2) continue;
      if (item.provider === 'MSN_FINANCE' && addedMsn >= 2) continue;
      if (addedYahoo >= 2 && addedMsn >= 2) break;

      const chrId = `CHR-${item.id}`;
      if (emittedExternalChronicleIds.has(chrId)) continue;
      emittedExternalChronicleIds.add(chrId);
      if (item.provider === 'YAHOO_FINANCE') addedYahoo++;
      else addedMsn++;

      events.push({
        id: chrId,
        timestamp: item.publishedAt,
        timeFormatted: item.timeFormatted,
        symbol: item.symbol,
        provider: item.provider,
        eventType: item.provider === 'YAHOO_FINANCE' ? 'YAHOO_NEWS' : 'MSN_NEWS',
        headline: item.title,
        detail: `${item.sourceLabel} · ${item.summary.slice(0, 120)}`,
        price: 0,
        rvol: 1.5,
        changePct: 0,
        severity: item.sentiment,
      });
    }
  }

  // 2. Top Pionex USDT Anomalies (prioritize fresh 5-minute spikes & emit up to 3 unseen movers per 60s bucket)
  if (cachedPionexPayload?.tickers?.length) {
    const topAnomalies = cachedPionexPayload.tickers
      .filter(
        (t) =>
          t.amount24hUsd >= 200_000 &&
          (Math.abs(t.change5mPct ?? 0) >= 1.4 || t.signalTag !== 'NORMAL')
      )
      .sort((a, b) => {
        const sA = Math.abs(a.change5mPct ?? 0) * 14 + a.rvolScore * 6 + Math.abs(a.change24hPct);
        const sB = Math.abs(b.change5mPct ?? 0) * 14 + b.rvolScore * 6 + Math.abs(b.change24hPct);
        return sB - sA;
      })
      .slice(0, 12);

    let emittedCount = 0;
    for (const t of topAnomalies) {
      if (emittedCount >= 3) break;
      const bucket = Math.floor(Date.now() / 60_000);
      const chrId = `CHR-PNX-${t.symbol}-${t.signalTag}-${bucket}`;
      if (emittedExternalChronicleIds.has(chrId)) continue;
      emittedExternalChronicleIds.add(chrId);
      emittedCount++;

      const has5m = typeof t.change5mPct === 'number' && Math.abs(t.change5mPct) >= 0.4;
      const movePct = has5m ? t.change5mPct! : t.change24hPct;
      const moveLabel = has5m
        ? `${t.change5mPct! >= 0 ? '+' : ''}${t.change5mPct!.toFixed(2)}% in 5m (24h: ${
            t.change24hPct >= 0 ? '+' : ''
          }${t.change24hPct.toFixed(1)}%)`
        : `${t.change24hPct >= 0 ? '+' : ''}${t.change24hPct.toFixed(2)}% 24h`;

      events.push({
        id: chrId,
        timestamp: Date.now(),
        timeFormatted: formatHms(Date.now()),
        symbol: t.canonicalSymbol,
        provider: 'PIONEX',
        eventType: 'PIONEX_SCAN',
        headline: `Pionex ${t.marketType}: ${t.canonicalSymbol} ${t.signalTag} (${moveLabel})`,
        detail: `24h Vol $${Math.round(t.amount24hUsd / 1e6)}M · RVOL ${t.rvolScore.toFixed(2)}x · Range ${t.rangePct.toFixed(1)}%`,
        price: t.price,
        rvol: t.rvolScore,
        changePct: movePct,
        severity: movePct > 0.5 ? 'BULLISH' : movePct < -0.5 ? 'BEARISH' : 'NEUTRAL',
      });
    }
  }

  // Bound seen IDs set to prevent unbounded growth in 24/7 operation
  if (emittedExternalChronicleIds.size > 400) {
    const iterator = emittedExternalChronicleIds.values();
    for (let i = 0; i < 120; i++) {
      const oldest = iterator.next().value;
      if (oldest) emittedExternalChronicleIds.delete(oldest);
    }
  }

  return events;
}

export function startPionexBackgroundLoop(intervalMs = 25_000): void {
  if (pionexBgLoopTimer) return;
  void scanPionexUniverse(true).catch(() => {});
  pionexBgLoopTimer = setInterval(() => {
    void scanPionexUniverse(true).catch(() => {});
  }, Math.max(15_000, intervalMs));
}

export function prunePionexAndNewsCaches(aggressive = false): number {
  let pruned = 0;
  const maxIds = aggressive ? 150 : 400;
  while (emittedExternalChronicleIds.size > maxIds) {
    const oldest = emittedExternalChronicleIds.values().next().value;
    if (!oldest) break;
    emittedExternalChronicleIds.delete(oldest);
    pruned++;
  }
  const now = Date.now();
  if (aggressive || (cachedPionexPayload && now - cachedPionexAt > PIONEX_CACHE_TTL_MS * 6)) {
    if (cachedPionexPayload && aggressive) {
      cachedPionexPayload = null;
      cachedPionexAt = 0;
      pruned++;
    }
  }
  if (aggressive && cachedNewsPayload) {
    cachedNewsPayload = null;
    cachedNewsAt = 0;
    pruned++;
  }
  return pruned;
}

export function getPionexMemoryStats() {
  return {
    externalChronicleIdsCount: emittedExternalChronicleIds.size,
    pionexTickersCached: cachedPionexPayload?.tickers?.length ?? 0,
    pionexTrackedHistoryCount: serverPionexPriceHistory.size,
    newsItemsCached: cachedNewsPayload?.items?.length ?? 0,
  };
}

