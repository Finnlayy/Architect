import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 2000;

interface PendingStateEntry {
  nonceHash: string;
  environment: 'DEMO' | 'LIVE';
  expiresAt: number;
}

export interface CtraderOAuthSessionEntry {
  accessToken: string;
  refreshToken?: string;
  environment: 'DEMO' | 'LIVE';
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __ctraderOAuthPendingStates?: Map<string, PendingStateEntry>;
  __ctraderOAuthSessions?: Map<string, CtraderOAuthSessionEntry>;
};

const pendingStates = (globalStore.__ctraderOAuthPendingStates ??= new Map());
const sessions = (globalStore.__ctraderOAuthSessions ??= new Map());

export const CTRADER_STATE_COOKIE_NAME = 'ctrader_oauth_state_nonce';
export const CTRADER_SESSION_COOKIE_NAME = 'ctrader_oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  requestHost?: string
): boolean {
  if (!originHeader) return false;
  const expected = getExpectedOrigin();
  if (originHeader === expected) return true;
  if (expected === 'http://localhost:3000' && originHeader === 'http://127.0.0.1:3000') {
    return true;
  }
  if (requestHost) {
    try {
      const parsed = new URL(originHeader);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.host === requestHost
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function getRedirectUri(callbackPath = '/auth/ctrader/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(environment: 'DEMO' | 'LIVE'): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    environment,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; environment: 'DEMO' | 'LIVE' } {
  if (!incomingState || !cookieNonce) {
    return { valid: false, environment: 'DEMO' };
  }
  const entry = pendingStates.get(incomingState);
  if (!entry) {
    return { valid: false, environment: 'DEMO' };
  }
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) {
    return { valid: false, environment: entry.environment };
  }

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  return { valid, environment: entry.environment };
}

export function saveCtraderSessionToken(
  sessionId: string,
  entry: Omit<CtraderOAuthSessionEntry, 'expiresAt'>,
  ttlSec?: number
): void {
  const now = Date.now();
  for (const [key, existing] of sessions.entries()) {
    if (existing.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const ttlMs = ttlSec && ttlSec > 60 ? Math.min(SESSION_TTL_MS, ttlSec * 1000) : SESSION_TTL_MS;
  sessions.set(sessionId, {
    ...entry,
    expiresAt: now + ttlMs,
  });
}

export function getCtraderSessionToken(sessionId: string | undefined): CtraderOAuthSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteCtraderSessionToken(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'cTrader Verbindung erfolgreich. Dieses Fenster wird automatisch geschlossen.'
    : 'cTrader Authentifizierung fehlgeschlagen. Du kannst dieses Fenster schließen.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>cTrader OAuth Callback</title></head>
  <body style="background:#07090E;color:#E6EDF3;font-family:monospace;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
