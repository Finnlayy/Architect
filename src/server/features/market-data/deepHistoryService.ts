import type { OHLCVCandle, TimeframeId } from '../../../types/terminal.ts';
import {
  OPTIMIZER_CONTRACT_VERSION,
  type DatasetQualityStatus,
  type InstrumentMarketType,
  type MarketDatasetManifest,
} from '../../../types/optimizerContracts.ts';
import {
  ALLOWED_TIMEFRAMES,
  DeepHistoryError,
  computeCandlesHash,
  isAllowedUpstreamUrl,
  parseCanonicalInstrument,
  validateAndFinalizeCandles,
  validateImportedCsvCandles,
  type DeepHistoryErrorCode,
} from './deepHistoryValidator.ts';

export {
  DeepHistoryError,
  computeCandlesHash,
  isAllowedUpstreamUrl,
  parseCanonicalInstrument,
  validateAndFinalizeCandles,
  validateImportedCsvCandles,
  type DeepHistoryErrorCode,
};

export const DEEP_HISTORY_LIMITS = {
  MIN_BARS: 40,
  MAX_BARS: 15_000,
  MAX_PAGES: 16,
  PAGE_SIZE: 1_000,
  REQUEST_TIMEOUT_MS: 5_000,
  TOTAL_BUDGET_MS: 30_000,
  CACHE_TTL_MS: 60_000,
  CACHE_MAX_ENTRIES: 20,
  CACHE_MAX_BYTES: 64 * 1024 * 1024,
  MAX_CONCURRENT_FETCHES: 2,
  MAX_REDIRECTS: 2,
} as const;

export interface DeepHistoryRequest {
  symbol: string;
  timeframe: string;
  limit: number;
  venue?: string;
  provider?: 'BINANCE' | 'MEXC';
  instrumentType?: InstrumentMarketType;
  allowProxy?: boolean;
  endTimeMs?: number;
  nowMs?: number;
}

export interface DeepHistoryResult {
  candles: OHLCVCandle[];
  manifest: MarketDatasetManifest;
  fromCache: boolean;
  pagesFetched: number;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface CacheEntry {
  result: DeepHistoryResult;
  expiresAtMs: number;
  approxBytes: number;
}

export class DeepHistoryService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<DeepHistoryResult>>();
  private cacheBytes = 0;
  private activeOutbound = 0;
  private readonly waitQueue: Array<() => void> = [];
  private readonly fetchFn: FetchLike;
  private readonly requestTimeoutMs: number;
  private readonly totalBudgetMs: number;

  constructor(options?: { fetchFn?: FetchLike; requestTimeoutMs?: number; totalBudgetMs?: number }) {
    this.fetchFn = options?.fetchFn ?? ((url, init) => fetch(url, init));
    this.requestTimeoutMs = options?.requestTimeoutMs ?? DEEP_HISTORY_LIMITS.REQUEST_TIMEOUT_MS;
    this.totalBudgetMs = options?.totalBudgetMs ?? DEEP_HISTORY_LIMITS.TOTAL_BUDGET_MS;
  }

  clearCache(): void {
    this.cache.clear();
    this.cacheBytes = 0;
  }

  getCacheStats(): { entries: number; bytes: number } {
    return { entries: this.cache.size, bytes: this.cacheBytes };
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeOutbound < DEEP_HISTORY_LIMITS.MAX_CONCURRENT_FETCHES) {
      this.activeOutbound++;
      return;
    }
    await new Promise<void>((resolve) => this.waitQueue.push(resolve));
    this.activeOutbound++;
  }

  private releaseSlot(): void {
    this.activeOutbound = Math.max(0, this.activeOutbound - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }

  private readCache(key: string, nowMs: number): DeepHistoryResult | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      this.cache.delete(key);
      this.cacheBytes = Math.max(0, this.cacheBytes - entry.approxBytes);
      return null;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return { ...entry.result, fromCache: true };
  }

  private writeCache(key: string, result: DeepHistoryResult, nowMs: number): void {
    const approxBytes = result.candles.length * 128 + 1024;
    if (approxBytes > DEEP_HISTORY_LIMITS.CACHE_MAX_BYTES) return;
    if (this.cache.has(key)) {
      const prev = this.cache.get(key)!;
      this.cacheBytes = Math.max(0, this.cacheBytes - prev.approxBytes);
      this.cache.delete(key);
    }
    while (
      this.cache.size >= DEEP_HISTORY_LIMITS.CACHE_MAX_ENTRIES ||
      this.cacheBytes + approxBytes > DEEP_HISTORY_LIMITS.CACHE_MAX_BYTES
    ) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.cache.get(oldestKey)!;
      this.cache.delete(oldestKey);
      this.cacheBytes = Math.max(0, this.cacheBytes - oldest.approxBytes);
    }
    this.cache.set(key, {
      result,
      expiresAtMs: nowMs + DEEP_HISTORY_LIMITS.CACHE_TTL_MS,
      approxBytes,
    });
    this.cacheBytes += approxBytes;
  }

  private async fetchJsonSafe(url: string, deadlineMs: number): Promise<unknown> {
    let currentUrl = url;
    for (let hop = 0; hop <= DEEP_HISTORY_LIMITS.MAX_REDIRECTS; hop++) {
      if (!isAllowedUpstreamUrl(currentUrl)) {
        throw new DeepHistoryError(
          'ALLOWLIST_VIOLATION',
          `Ziel-URL außerhalb der erlaubten Exchange-Allowlist: ${currentUrl}`,
          403
        );
      }
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 0) {
        throw new DeepHistoryError('TIMEOUT', 'Gesamtzeitbudget für Deep-History überschritten (30s).', 504);
      }
      const timeoutMs = Math.min(this.requestTimeoutMs, remainingMs);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await this.fetchFn(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers.get('location');
          if (!loc) {
            throw new DeepHistoryError('ALLOWLIST_VIOLATION', 'Redirect ohne Zieladresse abgelehnt.', 403);
          }
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        }
        if (res.status === 429) {
          throw new DeepHistoryError('RATE_LIMITED', 'Exchange Rate-Limit (HTTP 429) erreicht.', 429);
        }
        if (!res.ok) {
          throw new DeepHistoryError('UPSTREAM_ERROR', `Exchange HTTP ${res.status}`, 502);
        }
        return await res.json();
      } catch (err: any) {
        if (err instanceof DeepHistoryError) throw err;
        if (err?.name === 'AbortError') {
          throw new DeepHistoryError('TIMEOUT', `Upstream-Request Timeout nach ${timeoutMs}ms.`, 504);
        }
        throw new DeepHistoryError('UPSTREAM_ERROR', err?.message || 'Netzwerkfehler beim Abruf.', 502);
      } finally {
        clearTimeout(timer);
      }
    }
    throw new DeepHistoryError('ALLOWLIST_VIOLATION', 'Zu viele Redirects beim Exchange-Abruf.', 403);
  }

  async fetchDeepHistory(req: DeepHistoryRequest): Promise<DeepHistoryResult> {
    const tf = req.timeframe as TimeframeId;
    if (!ALLOWED_TIMEFRAMES[tf]) {
      throw new DeepHistoryError('INVALID_PARAMS', `Ungültiger Timeframe: "${req.timeframe}".`, 400);
    }
    const limit = Math.floor(Number(req.limit));
    if (!Number.isFinite(limit) || limit < DEEP_HISTORY_LIMITS.MIN_BARS || limit > DEEP_HISTORY_LIMITS.MAX_BARS) {
      throw new DeepHistoryError(
        'INVALID_PARAMS',
        `limit muss zwischen ${DEEP_HISTORY_LIMITS.MIN_BARS} und ${DEEP_HISTORY_LIMITS.MAX_BARS} liegen.`,
        400
      );
    }

    const inst = parseCanonicalInstrument(req.symbol, req.instrumentType);
    const requestedVenue = (req.venue || req.provider || 'BINANCE').toUpperCase();
    const provider: 'BINANCE' | 'MEXC' = req.provider === 'MEXC' || requestedVenue === 'MEXC' ? 'MEXC' : 'BINANCE';
    const tfMeta = ALLOWED_TIMEFRAMES[tf];

    const needsProxy =
      inst.instrumentType === 'PERP' ||
      (requestedVenue !== 'BINANCE' && requestedVenue !== 'MEXC') ||
      inst.quote !== 'USDT';

    if (needsProxy && !req.allowProxy) {
      throw new DeepHistoryError(
        'UNSUPPORTED_INSTRUMENT',
        `Keine direkte Deep-History für ${requestedVenue} ${inst.canonicalSymbol} (${inst.instrumentType}). Explizite Proxy-Freigabe (allowProxy=1) erforderlich.`,
        422
      );
    }

    const nowMs = req.nowMs ?? Date.now();
    const endTimeMs = req.endTimeMs ?? nowMs;
    const endBucket = Math.floor(endTimeMs / tfMeta.ms);
    const cacheKey = [
      requestedVenue,
      provider,
      inst.instrumentType,
      inst.canonicalSymbol,
      inst.quote,
      tf,
      limit,
      endBucket,
      req.allowProxy ? 'PROXY' : 'DIRECT',
    ].join('|');

    const cached = this.readCache(cacheKey, nowMs);
    if (cached) return cached;

    const existingFlight = this.inFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const task = (async (): Promise<DeepHistoryResult> => {
      await this.acquireSlot();
      const deadlineMs = Date.now() + this.totalBudgetMs;
      try {
        const collected: OHLCVCandle[] = [];
        const seenClosedTimes = new Set<number>();
        let cursorEnd = endTimeMs;
        let pagesFetched = 0;
        let listingLimitReached = false;

        while (seenClosedTimes.size < limit && pagesFetched < DEEP_HISTORY_LIMITS.MAX_PAGES) {
          const remainingNeed = Math.min(
            DEEP_HISTORY_LIMITS.PAGE_SIZE,
            limit - seenClosedTimes.size + 2
          );
          const host = provider === 'MEXC' ? 'api.mexc.com' : 'data-api.binance.vision';
          const intervalParam = provider === 'MEXC' ? tfMeta.mexc : tfMeta.binance;
          const url = `https://${host}/api/v3/klines?symbol=${encodeURIComponent(inst.exchangePair)}&interval=${encodeURIComponent(intervalParam)}&limit=${remainingNeed}&endTime=${cursorEnd}`;

          const payload = await this.fetchJsonSafe(url, deadlineMs);
          pagesFetched++;
          if (!Array.isArray(payload)) {
            throw new DeepHistoryError('UPSTREAM_ERROR', 'Unerwartetes Klines-Antwortformat.', 502);
          }
          if (payload.length === 0) {
            listingLimitReached = true;
            break;
          }

          const pageCandles: OHLCVCandle[] = payload.map((row: any) => ({
            time: Number(row[0]),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5]),
          }));
          collected.push(...pageCandles);
          for (const c of pageCandles) {
            if (Number.isFinite(c.time) && c.time + tfMeta.ms <= nowMs) {
              seenClosedTimes.add(c.time);
            }
          }

          const oldestInPage = Math.min(...pageCandles.map((c) => c.time));
          const nextCursor = oldestInPage - 1;
          if (!Number.isFinite(nextCursor) || nextCursor >= cursorEnd) {
            throw new DeepHistoryError('CURSOR_STALLED', 'Rückwärts-Pagination-Cursor bewegt sich nicht zurück.', 502);
          }
          cursorEnd = nextCursor;

          if (pageCandles.length < remainingNeed) {
            listingLimitReached = true;
            break;
          }
        }

        const finalized = validateAndFinalizeCandles(collected, tf, nowMs);
        const trimmed = finalized.candles.slice(-limit);
        if (trimmed.length === 0) {
          throw new DeepHistoryError('UPSTREAM_ERROR', 'Keine abgeschlossenen historischen Kerzen erhalten.', 404);
        }

        const dataHash = computeCandlesHash(trimmed);
        const qualityStatus: DatasetQualityStatus = needsProxy ? 'PROXY_DATASET' : 'VERIFIED_EXCHANGE';
        const result: DeepHistoryResult = {
          candles: trimmed,
          fromCache: false,
          pagesFetched,
          manifest: {
            schemaVersion: OPTIMIZER_CONTRACT_VERSION,
            datasetId: `ds_${provider.toLowerCase()}_${dataHash.slice(0, 12)}`,
            dataHash,
            provider,
            venue: requestedVenue,
            instrumentType: inst.instrumentType,
            canonicalSymbol: inst.canonicalSymbol,
            requestedSymbol: inst.requestedSymbol,
            quoteCurrency: inst.quote,
            timeframe: tf,
            startTimeUtc: new Date(trimmed[0].time).toISOString(),
            endTimeUtc: new Date(trimmed[trimmed.length - 1].time).toISOString(),
            requestedBars: limit,
            closedBarsCount: trimmed.length,
            excludedOpenBars: finalized.excludedOpenBars,
            gaps: finalized.gaps,
            qualityStatus,
            proxyBasisNote: needsProxy
              ? `Proxy-Serie: ${provider} Spot (${inst.exchangePair}) als Ersatz für ${requestedVenue} ${inst.canonicalSymbol} (${inst.instrumentType}) — Basis- und Funding-Risiko beachten.`
              : undefined,
            listingLimitReached,
            fetchedAtUtc: new Date(nowMs).toISOString(),
          },
        };

        this.writeCache(cacheKey, result, nowMs);
        return result;
      } finally {
        this.releaseSlot();
      }
    })();

    this.inFlight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }
}

export const defaultDeepHistoryService = new DeepHistoryService();
