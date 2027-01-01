import type {
  WalletGrandTotalData,
  WalletPartEnvelope,
  WalletSnapshot,
  WalletSpotAssetRow,
  WalletSpotBalancesData,
} from '../../../types/pionexWallet';
import { addDecimal, compareDecimal, isZeroDecimal } from './decimalMath';
import {
  PionexReadOnlyClient,
  type PionexBalancesFullRaw,
  type PionexSpotBalanceRaw,
} from './pionexReadOnlyClient';

interface OwnerSnapshotCacheEntry {
  grandTotal: WalletPartEnvelope<WalletGrandTotalData>;
  spotBalances: WalletPartEnvelope<WalletSpotBalancesData>;
  rateLimitUntilMs: number;
  lastError: string | null;
}

const DEFAULT_MIN_POLL_INTERVAL_MS = 15_000;
const STALE_THRESHOLD_MS = 45_000;

export class WalletSnapshotService {
  private readonly client: PionexReadOnlyClient;
  private readonly nowFn: () => number;
  private readonly ownerCaches = new Map<string, OwnerSnapshotCacheEntry>();
  private readonly inFlightByOwner = new Map<string, Promise<WalletSnapshot>>();

  constructor(client: PionexReadOnlyClient, nowFn: () => number = () => Date.now()) {
    this.client = client;
    this.nowFn = nowFn;
  }

  clearOwnerCache(ownerId: string): void {
    this.ownerCaches.delete(ownerId);
    this.inFlightByOwner.delete(ownerId);
  }

  clearAllCaches(): void {
    this.ownerCaches.clear();
    this.inFlightByOwner.clear();
  }

  async getSnapshot(ownerId: string, forceRefresh = false): Promise<WalletSnapshot> {
    const existingInFlight = this.inFlightByOwner.get(ownerId);
    if (existingInFlight) {
      return existingInFlight;
    }

    const promise = this.fetchOrBuildSnapshot(ownerId, forceRefresh).finally(() => {
      this.inFlightByOwner.delete(ownerId);
    });
    this.inFlightByOwner.set(ownerId, promise);
    return promise;
  }

  private async fetchOrBuildSnapshot(ownerId: string, forceRefresh: boolean): Promise<WalletSnapshot> {
    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();

    if (!this.client.isConfigured()) {
      return {
        schemaVersion: 1,
        readOnly: true,
        accountScope: 'SERVER_CONFIGURED_SINGLE_ACCOUNT',
        ownerId,
        generatedAtUtc: nowIso,
        grandTotal: {
          status: 'NOT_CONFIGURED',
          data: null,
          fetchedAtUtc: null,
          source: 'PIONEX_API_BALANCES_FULL',
          currency: 'USDT',
          error: 'PIONEX_API_KEY / PIONEX_API_SECRET nicht konfiguriert.',
        },
        spotBalances: {
          status: 'NOT_CONFIGURED',
          data: null,
          fetchedAtUtc: null,
          source: 'PIONEX_API_SPOT_BALANCES',
          currency: 'MULTI_ASSET',
          error: 'PIONEX_API_KEY / PIONEX_API_SECRET nicht konfiguriert.',
        },
        rateLimitedUntilUtc: null,
        pollRecommendedMs: DEFAULT_MIN_POLL_INTERVAL_MS,
      };
    }

    const prev = this.ownerCaches.get(ownerId);
    if (prev && nowMs < prev.rateLimitUntilMs) {
      return this.buildFromCacheEntry(ownerId, prev, nowMs, nowIso, true);
    }

    // Respect single-flight / minimum cooldown when not forced and cache is still fresh (< 5s)
    if (
      !forceRefresh &&
      prev &&
      prev.grandTotal.fetchedAtUtc &&
      nowMs - Date.parse(prev.grandTotal.fetchedAtUtc) < 5_000
    ) {
      return this.buildFromCacheEntry(ownerId, prev, nowMs, nowIso, false);
    }

    const [fullRes, spotRes] = await Promise.all([
      this.client.fetchBalancesFull(),
      this.client.fetchSpotBalances(),
    ]);

    let rateLimitUntilMs = prev?.rateLimitUntilMs ?? 0;
    if (fullRes.errorCode === 'RATE_LIMITED' || spotRes.errorCode === 'RATE_LIMITED') {
      const waitMs = Math.max(
        fullRes.retryAfterMs ?? 0,
        spotRes.retryAfterMs ?? 0,
        30_000
      );
      rateLimitUntilMs = nowMs + waitMs;
    }

    const grandTotalEnv = this.resolveGrandTotalEnvelope(fullRes, prev?.grandTotal, nowIso);
    const spotEnv = this.resolveSpotEnvelope(spotRes, prev?.spotBalances, nowIso);

    const nextEntry: OwnerSnapshotCacheEntry = {
      grandTotal: grandTotalEnv,
      spotBalances: spotEnv,
      rateLimitUntilMs,
      lastError: fullRes.errorMessage ?? spotRes.errorMessage ?? null,
    };
    this.ownerCaches.set(ownerId, nextEntry);

    return this.buildFromCacheEntry(
      ownerId,
      nextEntry,
      nowMs,
      nowIso,
      rateLimitUntilMs > nowMs
    );
  }

  private resolveGrandTotalEnvelope(
    res: Awaited<ReturnType<PionexReadOnlyClient['fetchBalancesFull']>>,
    previous: WalletPartEnvelope<WalletGrandTotalData> | undefined,
    nowIso: string
  ): WalletPartEnvelope<WalletGrandTotalData> {
    if (res.ok && res.data) {
      return {
        status: 'OK',
        data: mapGrandTotalData(res.data),
        fetchedAtUtc: nowIso,
        source: 'PIONEX_API_BALANCES_FULL',
        currency: 'USDT',
      };
    }
    if (previous?.data) {
      return {
        ...previous,
        status: 'STALE',
        error: res.errorMessage ?? 'Aktualisierung fehlgeschlagen (Stale-Cache aktiv).',
      };
    }
    // Never invent synthetic 0 on failure
    return {
      status: res.errorCode === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'UNAVAILABLE',
      data: null,
      fetchedAtUtc: null,
      source: 'PIONEX_API_BALANCES_FULL',
      currency: 'USDT',
      error: res.errorMessage ?? 'Gesamtvermögen aktuell nicht verfügbar.',
    };
  }

  private resolveSpotEnvelope(
    res: Awaited<ReturnType<PionexReadOnlyClient['fetchSpotBalances']>>,
    previous: WalletPartEnvelope<WalletSpotBalancesData> | undefined,
    nowIso: string
  ): WalletPartEnvelope<WalletSpotBalancesData> {
    if (res.ok && res.data) {
      return {
        status: 'OK',
        data: mapSpotBalancesData(res.data),
        fetchedAtUtc: nowIso,
        source: 'PIONEX_API_SPOT_BALANCES',
        currency: 'MULTI_ASSET',
      };
    }
    if (previous?.data) {
      return {
        ...previous,
        status: 'STALE',
        error: res.errorMessage ?? 'Spot-Bestände veraltet (Stale-Cache aktiv).',
      };
    }
    // Never invent synthetic 0 on failure
    return {
      status: res.errorCode === 'NOT_CONFIGURED' ? 'NOT_CONFIGURED' : 'UNAVAILABLE',
      data: null,
      fetchedAtUtc: null,
      source: 'PIONEX_API_SPOT_BALANCES',
      currency: 'MULTI_ASSET',
      error: res.errorMessage ?? 'Spot-Bestände aktuell nicht verfügbar.',
    };
  }

  private buildFromCacheEntry(
    ownerId: string,
    entry: OwnerSnapshotCacheEntry,
    nowMs: number,
    nowIso: string,
    isRateLimited: boolean
  ): WalletSnapshot {
    const markAgeStale = <T,>(part: WalletPartEnvelope<T>): WalletPartEnvelope<T> => {
      if (part.status === 'OK' && part.fetchedAtUtc) {
        const age = nowMs - Date.parse(part.fetchedAtUtc);
        if (age > STALE_THRESHOLD_MS) {
          return { ...part, status: 'STALE' };
        }
      }
      return part;
    };

    const retryWaitMs = isRateLimited
      ? Math.max(DEFAULT_MIN_POLL_INTERVAL_MS, entry.rateLimitUntilMs - nowMs)
      : DEFAULT_MIN_POLL_INTERVAL_MS;

    return {
      schemaVersion: 1,
      readOnly: true,
      accountScope: 'SERVER_CONFIGURED_SINGLE_ACCOUNT',
      ownerId,
      generatedAtUtc: nowIso,
      grandTotal: markAgeStale(entry.grandTotal),
      spotBalances: markAgeStale(entry.spotBalances),
      rateLimitedUntilUtc:
        entry.rateLimitUntilMs > nowMs ? new Date(entry.rateLimitUntilMs).toISOString() : null,
      pollRecommendedMs: retryWaitMs,
    };
  }
}

function mapGrandTotalData(raw: PionexBalancesFullRaw): WalletGrandTotalData {
  // Official Grand Total is strictly taken from /api/v1/wallet/balancesFull.
  // We NEVER add Spot balances on top of Grand Total.
  return {
    grandTotalUsdt: raw.grandTotalUsdt,
    grandTotalBtc: raw.grandTotalBtc,
    groups: raw.groups.map((g) => ({
      groupKey: g.groupKey,
      label: g.label,
      totalUsdt: g.totalUsdt,
      totalBtc: g.totalBtc,
      isKnownGroup: g.isKnownGroup,
    })),
  };
}

function mapSpotBalancesData(raw: PionexSpotBalanceRaw[]): WalletSpotBalancesData {
  const assets: WalletSpotAssetRow[] = raw.map((r) => {
    const total = addDecimal(r.free, r.frozen);
    return {
      coin: r.coin,
      free: r.free,
      frozen: r.frozen,
      total,
    };
  });

  // Sort non-zero first, descending by total string comparison, then alphabetically
  assets.sort((a, b) => {
    const aZero = isZeroDecimal(a.total);
    const bZero = isZeroDecimal(b.total);
    if (aZero !== bZero) return aZero ? 1 : -1;
    const cmp = compareDecimal(b.total, a.total);
    if (cmp !== 0) return cmp;
    return a.coin.localeCompare(b.coin);
  });

  const nonZeroCount = assets.filter((a) => !isZeroDecimal(a.total)).length;
  return {
    assets,
    nonZeroCount,
    totalCount: assets.length,
  };
}
