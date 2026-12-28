import {
  CanonicalCandle,
  CanonicalMarketKey,
  CanonicalOrigin,
  DataHealth,
  HealthFreshness,
  HubPriceSlice,
  LIVE_ANKER_WARMUP_TARGET,
  LiveAnkerHorizonMinutes,
  LiveAnkerHostProfile,
  MarketHubSnapshot,
  ONE_MINUTE_MS,
  serializeMarketKey,
  validateRawCandle,
} from './liveAnkerContracts';
import { computeLiveAnkerQuantModel, createEmptyQuantModel } from './quantCore';

const MAX_BARS_PER_KEY = 500;
const MAX_INACTIVE_CACHE_KEYS = 16;
const RELEASE_GRACE_MS = 5_000;
const BASE_POLL_INTERVAL_MS = 5_000;
const STREAM_ACTIVE_POLL_INTERVAL_MS = 12_000;
const MIN_RESYNC_COOLDOWN_MS = 1_500;
const PRICE_NOTIFY_THROTTLE_MS = 100; // <= 10 Hz
const MAX_BACKOFF_MS = 30_000;
const INITIAL_BACKOFF_MS = 1_500;

interface FeedEntry {
  key: CanonicalMarketKey;
  keyString: string;
  generationId: number;
  candles: CanonicalCandle[];
  health: DataHealth;
  horizonMinutes: LiveAnkerHorizonMinutes;
  subscribers: Map<string, LiveAnkerHostProfile>;
  listeners: Set<() => void>;
  abortController: AbortController | null;
  pollTimer: number | null;
  graceTimer: number | null;
  priceFlushTimer: number | null;
  healthTimer: number | null;
  backoffAttempt: number;
  nextAllowedFetchAtMs: number;
  lastResyncAtMs: number;
  lastTouchedMs: number;
  inputRevision: number;
  l2Imbalance: number | null;
  livePrice: number | null;
  livePriceTimeMs: number | null;
  lastStreamTickClientMs: number | null;
  snapshot: MarketHubSnapshot;
}

function computeFreshness(entry: FeedEntry, nowMs: number): HealthFreshness {
  const { health } = entry;
  if (
    health.connection === 'connecting' ||
    health.connection === 'offline' ||
    health.connection === 'error'
  ) {
    return 'unknown';
  }
  const refAge =
    health.transport === 'stream' && entry.lastStreamTickClientMs !== null
      ? nowMs - entry.lastStreamTickClientMs
      : health.lastUpdatedAtClientMs !== null
      ? nowMs - health.lastUpdatedAtClientMs
      : null;

  if (refAge === null || refAge < 0) return 'unknown';

  if (health.transport === 'stream') {
    if (refAge <= 6_000) return 'fresh';
    if (refAge <= 20_000) return 'delayed';
    return 'stale';
  }
  // Poll-only freshness budget
  if (refAge <= 18_000) return 'fresh';
  if (refAge <= 45_000) return 'delayed';
  return 'stale';
}

function derivePriceSlice(
  candles: readonly CanonicalCandle[],
  livePrice: number | null,
  livePriceTimeMs: number | null,
  health: DataHealth
): HubPriceSlice {
  const lastCandle = candles[candles.length - 1] || null;
  const price =
    livePrice !== null && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : lastCandle
      ? lastCandle.close
      : null;
  const openPrice = lastCandle ? lastCandle.open : null;
  const prevClosed =
    lastCandle && !lastCandle.isFinal
      ? candles[candles.length - 2] || null
      : candles[candles.length - 2] || null;
  const prevClose = prevClosed ? prevClosed.close : null;

  const openToLiveDelta = price !== null && openPrice !== null ? price - openPrice : null;
  const openToLiveDeltaPct =
    openToLiveDelta !== null && openPrice !== null && openPrice > 0
      ? (openToLiveDelta / openPrice) * 100
      : null;

  const prevCloseDelta = price !== null && prevClose !== null ? price - prevClose : null;
  const prevCloseDeltaPct =
    prevCloseDelta !== null && prevClose !== null && prevClose > 0
      ? (prevCloseDelta / prevClose) * 100
      : null;

  return Object.freeze({
    lastPrice: price,
    priceTimeMs: livePriceTimeMs ?? (lastCandle ? lastCandle.openTimeMs : null),
    openPrice,
    prevClose,
    openToLiveDelta,
    openToLiveDeltaPct,
    prevCloseDelta,
    prevCloseDeltaPct,
    sourceId: health.providerId,
    origin: health.origin,
  });
}

function makeInitialHealth(): DataHealth {
  return Object.freeze({
    transport: 'poll',
    origin: 'unknown',
    sourceTier: 'primary',
    connection: 'connecting',
    freshness: 'unknown',
    feedAgeMs: null,
    priceAgeMs: null,
    lastSeq: null,
    streamEpoch: null,
    providerId: null,
    gapCount: 0,
    rejectedCount: 0,
    cacheHit: false,
    lastError: null,
    lastServerTimeMs: null,
    serverClockOffsetMs: 0,
    clockApprox: true,
    lastUpdatedAtClientMs: null,
  });
}

function buildSnapshot(entry: FeedEntry): MarketHubSnapshot {
  const quant = computeLiveAnkerQuantModel({
    candles: entry.candles,
    health: entry.health,
    horizonMinutes: entry.horizonMinutes,
    generationId: entry.generationId,
    inputRevision: entry.inputRevision,
    l2Imbalance: entry.l2Imbalance,
    livePriceOverride: entry.livePrice,
  });
  const price = derivePriceSlice(entry.candles, entry.livePrice, entry.livePriceTimeMs, entry.health);
  return Object.freeze({
    keyString: entry.keyString,
    key: entry.key,
    generationId: entry.generationId,
    candles: entry.candles,
    health: entry.health,
    price,
    quant,
    horizonMinutes: entry.horizonMinutes,
    subscribers: entry.subscribers.size,
  });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const numericSec = Number(headerVal);
  if (Number.isFinite(numericSec) && numericSec > 0) {
    return Math.min(60_000, numericSec * 1000);
  }
  const parsedDate = Date.parse(headerVal);
  if (Number.isFinite(parsedDate)) {
    const diff = parsedDate - Date.now();
    if (diff > 0) return Math.min(60_000, diff);
  }
  return null;
}

function mergeCandlesDeterministic(
  existing: readonly CanonicalCandle[],
  incoming: readonly CanonicalCandle[]
): { merged: CanonicalCandle[]; gapCount: number } {
  const byOpenTime = new Map<number, CanonicalCandle>();
  for (const c of existing) {
    byOpenTime.set(c.openTimeMs, c);
  }
  for (const c of incoming) {
    const prev = byOpenTime.get(c.openTimeMs);
    if (!prev) {
      byOpenTime.set(c.openTimeMs, c);
      continue;
    }
    // Never overwrite a newer finalized candle with an older open preview revision
    if (prev.isFinal && !c.isFinal) continue;
    if (prev.isFinal && c.isFinal && c.revision < prev.revision) continue;
    byOpenTime.set(c.openTimeMs, c);
  }
  const sorted = Array.from(byOpenTime.values()).sort((a, b) => a.openTimeMs - b.openTimeMs);
  const capped = sorted.length > MAX_BARS_PER_KEY ? sorted.slice(-MAX_BARS_PER_KEY) : sorted;

  let gapCount = 0;
  for (let i = 1; i < capped.length; i++) {
    if (capped[i].openTimeMs - capped[i - 1].openTimeMs > ONE_MINUTE_MS * 1.5) {
      gapCount += 1;
    }
  }
  return { merged: capped, gapCount };
}

class MarketDataHub {
  private entries = new Map<string, FeedEntry>();
  private emptySnapshots = new Map<string, MarketHubSnapshot>();
  private generationSeq = 1;
  private visibilityBound = false;

  private ensureVisibilityListener() {
    if (this.visibilityBound || typeof document === 'undefined') return;
    this.visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        for (const entry of this.entries.values()) {
          if (entry.subscribers.size === 0) continue;
          const nowMs = Date.now();
          const nextFreshness = computeFreshness(entry, nowMs);
          if (nextFreshness !== entry.health.freshness) {
            entry.health = Object.freeze({ ...entry.health, freshness: nextFreshness });
            this.commitImmediate(entry);
          }
          if (nowMs >= entry.nextAllowedFetchAtMs && !entry.abortController) {
            void this.fetchSnapshot(entry, false);
          }
        }
      }
    });
  }

  private getOrCreateEntry(key: CanonicalMarketKey, defaultHorizon: LiveAnkerHorizonMinutes): FeedEntry {
    const keyString = serializeMarketKey(key);
    let entry = this.entries.get(keyString);
    if (entry) {
      entry.lastTouchedMs = Date.now();
      return entry;
    }

    const gen = this.generationSeq++;
    const health = makeInitialHealth();
    const draft: FeedEntry = {
      key,
      keyString,
      generationId: gen,
      candles: [],
      health,
      horizonMinutes: defaultHorizon,
      subscribers: new Map(),
      listeners: new Set(),
      abortController: null,
      pollTimer: null,
      graceTimer: null,
      priceFlushTimer: null,
      healthTimer: null,
      backoffAttempt: 0,
      nextAllowedFetchAtMs: 0,
      lastResyncAtMs: 0,
      lastTouchedMs: Date.now(),
      inputRevision: 0,
      l2Imbalance: null,
      livePrice: null,
      livePriceTimeMs: null,
      lastStreamTickClientMs: null,
      snapshot: null as unknown as MarketHubSnapshot,
    };
    draft.snapshot = Object.freeze({
      keyString,
      key,
      generationId: gen,
      candles: [],
      health,
      price: derivePriceSlice([], null, null, health),
      quant: createEmptyQuantModel(gen, 'NOT_READY'),
      horizonMinutes: defaultHorizon,
      subscribers: 0,
    });
    this.entries.set(keyString, draft);
    this.pruneInactiveCache();
    return draft;
  }

  private pruneInactiveCache() {
    const inactive: FeedEntry[] = [];
    for (const e of this.entries.values()) {
      if (e.subscribers.size === 0 && e.graceTimer === null) {
        inactive.push(e);
      }
    }
    if (inactive.length <= MAX_INACTIVE_CACHE_KEYS) return;
    inactive.sort((a, b) => a.lastTouchedMs - b.lastTouchedMs);
    const toDrop = inactive.length - MAX_INACTIVE_CACHE_KEYS;
    for (let i = 0; i < toDrop; i++) {
      this.teardownEntryTimers(inactive[i]);
      this.entries.delete(inactive[i].keyString);
    }
  }

  private teardownEntryTimers(entry: FeedEntry) {
    if (entry.pollTimer !== null) {
      window.clearTimeout(entry.pollTimer);
      entry.pollTimer = null;
    }
    if (entry.graceTimer !== null) {
      window.clearTimeout(entry.graceTimer);
      entry.graceTimer = null;
    }
    if (entry.priceFlushTimer !== null) {
      window.clearTimeout(entry.priceFlushTimer);
      entry.priceFlushTimer = null;
    }
    if (entry.healthTimer !== null) {
      window.clearInterval(entry.healthTimer);
      entry.healthTimer = null;
    }
    if (entry.abortController) {
      entry.abortController.abort();
      entry.abortController = null;
    }
  }

  private hasLivestreamSubscriber(entry: FeedEntry): boolean {
    for (const profile of entry.subscribers.values()) {
      if (profile === 'LIVESTREAM') return true;
    }
    return false;
  }

  private emit(entry: FeedEntry) {
    for (const listener of entry.listeners) {
      try {
        listener();
      } catch {
        // Isolate subscriber listener errors
      }
    }
  }

  private commitImmediate(entry: FeedEntry) {
    entry.snapshot = buildSnapshot(entry);
    this.emit(entry);
  }

  private schedulePriceFlush(entry: FeedEntry) {
    if (entry.priceFlushTimer !== null) return;
    entry.priceFlushTimer = window.setTimeout(() => {
      entry.priceFlushTimer = null;
      if (entry.subscribers.size === 0) return;
      this.commitImmediate(entry);
    }, PRICE_NOTIFY_THROTTLE_MS);
  }

  private scheduleNextPoll(entry: FeedEntry, explicitDelayMs?: number) {
    if (entry.pollTimer !== null) {
      window.clearTimeout(entry.pollTimer);
      entry.pollTimer = null;
    }
    if (entry.subscribers.size === 0) return;

    const nowMs = Date.now();
    const hasStreamTicks =
      entry.lastStreamTickClientMs !== null && nowMs - entry.lastStreamTickClientMs < 10_000;
    const baseDelay =
      explicitDelayMs ??
      (hasStreamTicks ? STREAM_ACTIVE_POLL_INTERVAL_MS : BASE_POLL_INTERVAL_MS);

    entry.pollTimer = window.setTimeout(() => {
      entry.pollTimer = null;
      if (entry.subscribers.size === 0) return;
      if (
        typeof document !== 'undefined' &&
        document.hidden &&
        !this.hasLivestreamSubscriber(entry)
      ) {
        this.scheduleNextPoll(entry, 10_000);
        return;
      }
      void this.fetchSnapshot(entry, false);
    }, Math.max(500, baseDelay));
  }

  private ensureHealthTicker(entry: FeedEntry) {
    if (entry.healthTimer !== null || typeof window === 'undefined') return;
    entry.healthTimer = window.setInterval(() => {
      if (entry.subscribers.size === 0) return;
      const nowMs = Date.now();
      const freshness = computeFreshness(entry, nowMs);
      const feedAgeMs =
        entry.health.lastUpdatedAtClientMs !== null
          ? Math.max(0, nowMs - entry.health.lastUpdatedAtClientMs)
          : null;
      const priceAgeMs =
        entry.livePriceTimeMs !== null
          ? Math.max(0, nowMs + entry.health.serverClockOffsetMs - entry.livePriceTimeMs)
          : feedAgeMs;
      const shouldNotify =
        freshness !== entry.health.freshness ||
        (entry.health.connection === 'synced' && freshness !== 'fresh');
      entry.health = Object.freeze({
        ...entry.health,
        freshness,
        feedAgeMs,
        priceAgeMs,
      });
      if (shouldNotify) {
        this.commitImmediate(entry);
      }
    }, 1_000);
  }

  private async fetchSnapshot(entry: FeedEntry, isManualResync: boolean): Promise<void> {
    if (entry.subscribers.size === 0) return;
    const nowMs = Date.now();
    if (!isManualResync && nowMs < entry.nextAllowedFetchAtMs) {
      this.scheduleNextPoll(entry, entry.nextAllowedFetchAtMs - nowMs);
      return;
    }
    if (entry.abortController) {
      // Single in-flight request per key
      return;
    }

    const requestGen = entry.generationId;
    const controller = new AbortController();
    entry.abortController = controller;

    if (isManualResync || entry.candles.length === 0) {
      entry.health = Object.freeze({
        ...entry.health,
        connection: entry.candles.length > 0 ? 'resyncing' : 'connecting',
        lastError: null,
      });
      this.commitImmediate(entry);
    }

    const reqStartMs = Date.now();
    const limit = Math.max(LIVE_ANKER_WARMUP_TARGET + 30, 280);
    const url = `/api/market/ohlc?symbol=${encodeURIComponent(entry.key.instrumentId)}&timeframe=1m&limit=${limit}`;

    try {
      const res = await fetch(url, { signal: controller.signal });
      const reqEndMs = Date.now();

      if (entry.generationId !== requestGen) return;

      if (res.status === 429 || res.status >= 500) {
        const retryAfter = parseRetryAfterMs(res.headers.get('Retry-After'));
        entry.backoffAttempt += 1;
        const expDelay = Math.min(
          MAX_BACKOFF_MS,
          INITIAL_BACKOFF_MS * Math.pow(2, entry.backoffAttempt - 1)
        );
        const jittered = Math.round(expDelay * (0.85 + Math.random() * 0.3));
        const waitMs = retryAfter ?? jittered;
        entry.nextAllowedFetchAtMs = reqEndMs + waitMs;
        entry.health = Object.freeze({
          ...entry.health,
          connection: 'reconnecting',
          freshness: computeFreshness(entry, reqEndMs),
          lastError: `HTTP ${res.status} — erneuter Versuch in ${(waitMs / 1000).toFixed(1)}s`,
        });
        this.commitImmediate(entry);
        this.scheduleNextPoll(entry, waitMs);
        return;
      }

      const data = await res.json();
      if (entry.generationId !== requestGen) return;

      if (!res.ok || !data?.success || !Array.isArray(data.candles)) {
        throw new Error(data?.error || 'Ungültige OHLCV-Antwort für 1m-Feed.');
      }

      // Clock offset sample anchored to midpoint of round-trip
      const serverTimeMs =
        typeof data.serverTimeMs === 'number' && Number.isFinite(data.serverTimeMs)
          ? data.serverTimeMs
          : reqEndMs;
      const midpointMs = Math.round((reqStartMs + reqEndMs) / 2);
      const rawOffset = serverTimeMs - midpointMs;
      const serverClockOffsetMs =
        entry.health.lastServerTimeMs === null
          ? rawOffset
          : Math.round(entry.health.serverClockOffsetMs * 0.7 + rawOffset * 0.3);

      const providerId = String(data.activeProvider || 'UNKNOWN');
      const incomingOrigin: CanonicalOrigin =
        data.origin === 'synthetic' || data.isSynthetic === true ? 'synthetic' : 'observed';
      const sourceTier =
        data.sourceTier === 'fallback' || data.dataSource === 'FALLBACK' ? 'fallback' : 'primary';
      const incomingEpoch =
        typeof data.streamEpoch === 'string' ? data.streamEpoch : entry.health.streamEpoch;
      const incomingSeq = typeof data.lastSeq === 'number' ? data.lastSeq : entry.health.lastSeq;

      const epochChanged =
        entry.health.streamEpoch !== null &&
        incomingEpoch !== null &&
        entry.health.streamEpoch !== incomingEpoch;

      entry.inputRevision += 1;
      const rev = entry.inputRevision;

      let rejectedCount = 0;
      const validCandles: CanonicalCandle[] = [];
      for (const raw of data.candles as Record<string, unknown>[]) {
        const validated = validateRawCandle(raw, incomingOrigin, providerId, serverTimeMs, rev);
        if (!validated) {
          rejectedCount += 1;
          continue;
        }
        validCandles.push(validated);
      }

      const { merged, gapCount } = epochChanged
        ? mergeCandlesDeterministic([], validCandles) // Atomic swap on epoch/provider failover
        : mergeCandlesDeterministic(entry.candles, validCandles);

      const origins = new Set(merged.map((c) => c.origin));
      const aggregateOrigin =
        origins.size === 0
          ? 'unknown'
          : origins.size > 1
          ? 'mixed'
          : origins.has('synthetic')
          ? 'synthetic'
          : 'observed';

      entry.candles = merged;
      entry.backoffAttempt = 0;
      entry.nextAllowedFetchAtMs = reqEndMs + 1_000;

      // Sync livePrice if no fresher stream tick arrived in the last 3s
      const hasFreshStreamTick =
        entry.lastStreamTickClientMs !== null && reqEndMs - entry.lastStreamTickClientMs < 3_000;
      if (!hasFreshStreamTick && merged.length > 0) {
        entry.livePrice = merged[merged.length - 1].close;
        entry.livePriceTimeMs = serverTimeMs;
      }

      const transport = hasFreshStreamTick ? 'stream' : 'poll';
      entry.health = Object.freeze({
        transport,
        origin: aggregateOrigin,
        sourceTier,
        connection: 'synced',
        freshness: 'fresh',
        feedAgeMs: 0,
        priceAgeMs: 0,
        lastSeq: incomingSeq,
        streamEpoch: incomingEpoch,
        providerId,
        gapCount,
        rejectedCount: entry.health.rejectedCount + rejectedCount,
        cacheHit: false,
        lastError: null,
        lastServerTimeMs: serverTimeMs,
        serverClockOffsetMs,
        clockApprox: typeof data.serverTimeMs !== 'number',
        lastUpdatedAtClientMs: reqEndMs,
      });

      this.commitImmediate(entry);
      this.scheduleNextPoll(entry);
    } catch (err: any) {
      if (err?.name === 'AbortError' || entry.generationId !== requestGen) return;
      const errTimeMs = Date.now();
      entry.backoffAttempt += 1;
      const expDelay = Math.min(
        MAX_BACKOFF_MS,
        INITIAL_BACKOFF_MS * Math.pow(2, entry.backoffAttempt - 1)
      );
      const jittered = Math.round(expDelay * (0.85 + Math.random() * 0.3));
      entry.nextAllowedFetchAtMs = errTimeMs + jittered;

      entry.health = Object.freeze({
        ...entry.health,
        connection:
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'error',
        freshness: computeFreshness(entry, errTimeMs),
        lastError: err?.message || '1m-Marktdaten konnten nicht abgerufen werden.',
      });
      this.commitImmediate(entry);
      this.scheduleNextPoll(entry, jittered);
    } finally {
      if (entry.abortController === controller) {
        entry.abortController = null;
      }
    }
  }

  /**
   * Acquires a ref-counted lease on a canonical 1m MarketKey.
   * Returns an unsubscribe function that releases the lease cleanly after a grace period.
   */
  public acquire(
    key: CanonicalMarketKey,
    subscriberId: string,
    hostProfile: LiveAnkerHostProfile,
    initialHorizon: LiveAnkerHorizonMinutes,
    listener: () => void
  ): () => void {
    this.ensureVisibilityListener();
    const entry = this.getOrCreateEntry(key, initialHorizon);
    if (entry.graceTimer !== null) {
      window.clearTimeout(entry.graceTimer);
      entry.graceTimer = null;
    }

    const hadCache = entry.candles.length > 0;
    entry.subscribers.set(subscriberId, hostProfile);
    entry.listeners.add(listener);
    entry.lastTouchedMs = Date.now();

    if (hadCache && entry.subscribers.size === 1) {
      entry.health = Object.freeze({
        ...entry.health,
        cacheHit: true,
        freshness: computeFreshness(entry, Date.now()),
      });
      entry.snapshot = buildSnapshot(entry);
    }

    this.ensureHealthTicker(entry);
    if (entry.subscribers.size === 1 || entry.candles.length === 0) {
      void this.fetchSnapshot(entry, false);
    } else if (entry.pollTimer === null && !entry.abortController) {
      this.scheduleNextPoll(entry, 500);
    }

    return () => {
      entry.listeners.delete(listener);
      entry.subscribers.delete(subscriberId);
      entry.lastTouchedMs = Date.now();
      if (entry.subscribers.size === 0 && typeof window !== 'undefined') {
        if (entry.graceTimer !== null) window.clearTimeout(entry.graceTimer);
        entry.graceTimer = window.setTimeout(() => {
          entry.graceTimer = null;
          if (entry.subscribers.size === 0) {
            this.teardownEntryTimers(entry);
            this.pruneInactiveCache();
          }
        }, RELEASE_GRACE_MS);
      }
    };
  }

  public getSnapshot(key: CanonicalMarketKey, fallbackHorizon: LiveAnkerHorizonMinutes): MarketHubSnapshot {
    const keyString = serializeMarketKey(key);
    const existing = this.entries.get(keyString);
    if (existing) return existing.snapshot;
    const cacheKey = `${keyString}|${fallbackHorizon}`;
    const cachedEmpty = this.emptySnapshots.get(cacheKey);
    if (cachedEmpty) return cachedEmpty;
    const initialHealth = makeInitialHealth();
    const emptySnapshot: MarketHubSnapshot = Object.freeze({
      keyString,
      key,
      generationId: 0,
      candles: Object.freeze([]),
      health: initialHealth,
      price: derivePriceSlice([], null, null, initialHealth),
      quant: createEmptyQuantModel(0, 'NOT_READY'),
      horizonMinutes: fallbackHorizon,
      subscribers: 0,
    });
    if (this.emptySnapshots.size >= 32) {
      const oldestKey = this.emptySnapshots.keys().next().value;
      if (oldestKey !== undefined) this.emptySnapshots.delete(oldestKey);
    }
    this.emptySnapshots.set(cacheKey, emptySnapshot);
    return emptySnapshot;
  }

  public setHorizon(key: CanonicalMarketKey, horizon: LiveAnkerHorizonMinutes): void {
    const entry = this.entries.get(serializeMarketKey(key));
    if (!entry || entry.horizonMinutes === horizon) return;
    entry.horizonMinutes = horizon;
    this.commitImmediate(entry);
  }

  public requestResync(key: CanonicalMarketKey): boolean {
    const entry = this.entries.get(serializeMarketKey(key));
    if (!entry) return false;
    const nowMs = Date.now();
    if (nowMs - entry.lastResyncAtMs < MIN_RESYNC_COOLDOWN_MS) return false;
    entry.lastResyncAtMs = nowMs;
    entry.nextAllowedFetchAtMs = 0;
    if (entry.abortController) {
      entry.abortController.abort();
      entry.abortController = null;
    }
    void this.fetchSnapshot(entry, true);
    return true;
  }

  /**
   * Optional real-time tick ingestion from an existing WS/SSE stream (e.g. Kraken orderbook).
   * Strictly updates display price and preview forming bar ONLY when origin is observed
   * and matching symbol; NEVER mutates finalized closed candles!
   */
  public ingestLiveTick(
    key: CanonicalMarketKey,
    price: number,
    l2Imbalance: number | null,
    isVerifiedLiveStream: boolean,
    eventTimeMs?: number
  ): void {
    const entry = this.entries.get(serializeMarketKey(key));
    if (!entry || entry.subscribers.size === 0) return;
    if (!Number.isFinite(price) || price <= 0) return;

    const nowMs = Date.now();
    entry.l2Imbalance =
      l2Imbalance !== null && Number.isFinite(l2Imbalance)
        ? Math.max(-1, Math.min(1, l2Imbalance))
        : entry.l2Imbalance;

    if (!isVerifiedLiveStream || entry.health.origin === 'synthetic') return;

    const serverNowMs = eventTimeMs ?? nowMs + entry.health.serverClockOffsetMs;
    entry.livePrice = price;
    entry.livePriceTimeMs = serverNowMs;
    entry.lastStreamTickClientMs = nowMs;

    // Update reversible preview forming candle if it belongs to current minute
    if (entry.candles.length > 0) {
      const last = entry.candles[entry.candles.length - 1];
      if (!last.isFinal && serverNowMs >= last.openTimeMs && serverNowMs < last.closeTimeMsExclusive) {
        const nextForming: CanonicalCandle = Object.freeze({
          ...last,
          close: price,
          high: Math.max(last.high, price),
          low: Math.min(last.low, price),
          revision: last.revision + 1,
        });
        entry.candles = [...entry.candles.slice(0, -1), nextForming];
      }
    }

    entry.health = Object.freeze({
      ...entry.health,
      transport: 'stream',
      freshness: 'fresh',
      priceAgeMs: 0,
      lastUpdatedAtClientMs: nowMs,
    });

    this.schedulePriceFlush(entry);
  }

  /**
   * Optional Smart-Reuse helper when the parent chart is already displaying verified 1m bars.
   * Never mixes synthetic parent data with observed Hub data.
   */
  public seedFromParent1m(
    key: CanonicalMarketKey,
    parentCandles: readonly { time: number; open: number; high: number; low: number; close: number; volume?: number }[],
    providerId: string,
    isSynthetic: boolean
  ): void {
    const entry = this.entries.get(serializeMarketKey(key));
    if (!entry || entry.candles.length > 0 || parentCandles.length < 10) return;

    const nowMs = Date.now();
    const serverNow = nowMs + entry.health.serverClockOffsetMs;
    const origin: CanonicalOrigin = isSynthetic ? 'synthetic' : 'observed';
    const validated: CanonicalCandle[] = [];
    for (const c of parentCandles.slice(-MAX_BARS_PER_KEY)) {
      const norm = validateRawCandle(c as Record<string, unknown>, origin, providerId, serverNow, 1);
      if (norm) validated.push(norm);
    }
    if (validated.length === 0) return;
    entry.candles = validated;
    entry.health = Object.freeze({
      ...entry.health,
      providerId,
      origin,
      cacheHit: true,
    });
    this.commitImmediate(entry);
  }

  public getDiagnosticsJson(key: CanonicalMarketKey): string {
    const entry = this.entries.get(serializeMarketKey(key));
    if (!entry) return JSON.stringify({ status: 'NO_ACTIVE_ENTRY' }, null, 2);
    const snap = entry.snapshot;
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        algorithmVersion: snap.quant.algorithmVersion,
        marketKey: snap.key,
        generationId: snap.generationId,
        subscribers: snap.subscribers,
        candlesCount: snap.candles.length,
        warmupClosedCount: snap.quant.warmupClosedCount,
        blockedReason: snap.quant.blockedReason,
        regime: snap.quant.regime,
        health: snap.health,
        cone: snap.quant.cone
          ? {
              mode: snap.quant.cone.mode,
              horizonMinutes: snap.quant.cone.horizonMinutes,
              atrPct: snap.quant.cone.atrPct,
              upperFinal: snap.quant.cone.upperFinal,
              lowerFinal: snap.quant.cone.lowerFinal,
            }
          : null,
        bias: snap.quant.bias
          ? {
              mode: snap.quant.bias.mode,
              score: snap.quant.bias.score,
              label: snap.quant.bias.label,
              activeWeightRatio: snap.quant.bias.activeWeightRatio,
            }
          : null,
      },
      null,
      2
    );
  }
}

export const marketDataHub = new MarketDataHub();
