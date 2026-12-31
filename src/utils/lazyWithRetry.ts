import React from 'react';

const RELOAD_GUARD_KEY = 'omega_lazy_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;

export function isDynamicImportError(err: unknown): boolean {
  const msg = String((err as { message?: string } | null)?.message || err || '');
  return /failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|chunkloaderror|loading chunk/i.test(
    msg
  );
}

/**
 * Detects dual-React / stale Vite pre-bundled React dispatcher crashes that occur
 * when a browser tab spans a dev-server restart or dependency re-optimization and
 * a lazily loaded chunk imports a newer React module hash than the root tree.
 */
export function isReactDispatcherMismatchError(err: unknown): boolean {
  const msg = String((err as { message?: string } | null)?.message || err || '');
  return /cannot read properties of null \(reading ['"]use(id|state|effect|ref|memo|callback|context|syncexternalstore|layouteffect|reducer|transition|deferredvalue|imperativehandle|debugvalue|insertioneffect)['"]\)|invalid hook call/i.test(
    msg
  );
}

export function tryGuardedReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastReload = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    const now = Date.now();
    if (Number.isFinite(lastReload) && now - lastReload < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

/**
 * Resilient React.lazy wrapper that retries transient dynamic-import failures
 * (e.g., dev-server restart or Vite dep re-optimization) before React caches
 * a rejected lazy promise, and performs a single guarded reload on stale chunk hashes.
 */
export function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  maxRetries = 2
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await loader();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportError(err)) {
          throw err;
        }
        if (attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
          continue;
        }
      }
    }

    if (isDynamicImportError(lastError) && tryGuardedReload()) {
      // Keep Suspense fallback visible while the browser reloads fresh module graph
      return new Promise<{ default: T }>(() => {});
    }
    throw lastError;
  });
}
