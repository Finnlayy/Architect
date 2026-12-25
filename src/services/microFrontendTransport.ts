/**
 * Client-side Micro-Frontend Transport Layer:
 * - Deduplicates concurrent identical GET requests (1 network roundtrip instead of N)
 * - Serves short-TTL in-memory cache hits to offload the Express backend
 * - Exposes visibility guard so background tabs pause redundant polling
 */

interface CacheEntry<T = unknown> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 64;
const responseCache = new Map<string, CacheEntry>();
const inflightRequests = new Map<string, Promise<unknown>>();

export function isDocumentVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return !document.hidden;
}

export function invalidateMicroCache(keyPrefix?: string): void {
  if (!keyPrefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(keyPrefix)) {
      responseCache.delete(key);
    }
  }
}

function pruneCacheIfNeeded(): void {
  if (responseCache.size <= MAX_CACHE_ENTRIES) return;
  const now = Date.now();
  for (const [k, entry] of responseCache.entries()) {
    if (entry.expiresAt <= now) {
      responseCache.delete(k);
    }
  }
  // Evict oldest keys if still above cap
  while (responseCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) break;
    responseCache.delete(oldestKey);
  }
}

export interface MicroGetOptions {
  ttlMs?: number;
  force?: boolean;
  timeoutMs?: number;
  errorMessage?: string;
}

export async function cachedDeduplicatedGet<T>(
  cacheKey: string,
  url: string,
  options: MicroGetOptions = {}
): Promise<T> {
  const {
    ttlMs = 4000,
    force = false,
    timeoutMs,
    errorMessage = `Request failed (${url})`,
  } = options;

  const now = Date.now();
  if (!force && ttlMs > 0) {
    const hit = responseCache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return hit.value as T;
    }
  }

  const existing = inflightRequests.get(cacheKey);
  if (existing && !force) {
    return existing as Promise<T>;
  }

  const reqPromise = (async () => {
    try {
      const init: RequestInit | undefined =
        typeof timeoutMs === 'number' && timeoutMs > 0
          ? { signal: AbortSignal.timeout(timeoutMs) }
          : undefined;
      const res = await fetch(url, init);
      if (!res.ok) {
        throw new Error(errorMessage);
      }
      const data = (await res.json()) as T;
      if (ttlMs > 0) {
        responseCache.set(cacheKey, { value: data, expiresAt: Date.now() + ttlMs });
        pruneCacheIfNeeded();
      }
      return data;
    } finally {
      inflightRequests.delete(cacheKey);
    }
  })();

  inflightRequests.set(cacheKey, reqPromise);
  return reqPromise;
}
