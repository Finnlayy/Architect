import crypto from 'node:crypto';
import { getAppUrl, getRedirectUri } from '../../oauthHelpers.ts';

export type ManagedOAuthProviderId = 'alpaca' | 'youtube';
export type OAuthCatalogProviderId = 'ctrader' | 'alpaca' | 'youtube' | 'google_drive';

export interface OAuthProviderConfig {
  id: ManagedOAuthProviderId;
  displayName: string;
  description: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  authorizeUrl: string;
  tokenUrl: string;
  callbackPath: string;
  scope: string;
  usePkce: boolean;
  dashboardUrl: string;
  extraAuthParams?: Record<string, string>;
}

export interface ManagedOAuthSession {
  provider: ManagedOAuthProviderId;
  accessToken: string;
  refreshToken?: string;
  scope?: string;
  accountLabel?: string;
  connectedAt: number;
  expiresAt: number;
}

interface PendingProviderState {
  provider: ManagedOAuthProviderId;
  nonceHash: string;
  codeVerifier?: string;
  expiresAt: number;
}

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;

export const DEV_APP_ORIGIN =
  'https://ais-dev-h2cilgqkjlfvxiap5tyktf-240906819449.europe-west3.run.app';
export const SHARED_APP_ORIGIN =
  'https://ais-pre-h2cilgqkjlfvxiap5tyktf-240906819449.europe-west3.run.app';

export const OAUTH_PROVIDERS: Record<ManagedOAuthProviderId, OAuthProviderConfig> = {
  alpaca: {
    id: 'alpaca',
    displayName: 'Alpaca Markets',
    description: 'Aktien- & Marktdaten v2 (Authorization: Bearer via OAuth 2.0)',
    clientIdEnv: 'ALPACA_CLIENT_ID',
    clientSecretEnv: 'ALPACA_CLIENT_SECRET',
    authorizeUrl: 'https://app.alpaca.markets/oauth/authorize',
    tokenUrl: 'https://api.alpaca.markets/oauth/token',
    callbackPath: '/auth/alpaca/callback',
    scope: 'account:read data',
    usePkce: false,
    dashboardUrl: 'https://app.alpaca.markets/oauth/apps',
  },
  youtube: {
    id: 'youtube',
    displayName: 'YouTube Data API v3',
    description: 'Livestream-Chat-Abruf im Broadcast-Studio via OAuth 2.0 + PKCE',
    clientIdEnv: 'YOUTUBE_CLIENT_ID',
    clientSecretEnv: 'YOUTUBE_CLIENT_SECRET',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    callbackPath: '/auth/youtube/callback',
    scope: 'https://www.googleapis.com/auth/youtube.readonly',
    usePkce: true,
    dashboardUrl: 'https://console.cloud.google.com/apis/credentials',
    extraAuthParams: {
      access_type: 'online',
      include_granted_scopes: 'true',
      prompt: 'consent',
    },
  },
};

export function getProviderStateCookieName(provider: ManagedOAuthProviderId): string {
  return `${provider}_oauth_state_nonce`;
}

export function getProviderSessionCookieName(provider: ManagedOAuthProviderId): string {
  return `${provider}_oauth_session`;
}

export function isManagedOAuthProvider(value: string): value is ManagedOAuthProviderId {
  return value === 'alpaca' || value === 'youtube';
}

export function isProviderConfigured(provider: ManagedOAuthProviderId): boolean {
  const cfg = OAUTH_PROVIDERS[provider];
  const clientId = String(process.env[cfg.clientIdEnv] || '').trim();
  const clientSecret = String(process.env[cfg.clientSecretEnv] || '').trim();
  return Boolean(clientId && clientSecret);
}

const globalOAuthStore = globalThis as typeof globalThis & {
  __omegaOAuthPendingStates?: Map<string, PendingProviderState>;
  __omegaOAuthSessions?: Map<string, ManagedOAuthSession>;
  __omegaActiveProviderTokens?: Partial<Record<ManagedOAuthProviderId, { accessToken: string; expiresAt: number }>>;
};

const pendingStates = (globalOAuthStore.__omegaOAuthPendingStates ??= new Map());
const sessions = (globalOAuthStore.__omegaOAuthSessions ??= new Map());
const activeTokens = (globalOAuthStore.__omegaActiveProviderTokens ??= {});

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
}

export function createProviderOAuthState(provider: ManagedOAuthProviderId): {
  state: string;
  nonce: string;
  codeChallenge?: string;
} {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const cfg = OAUTH_PROVIDERS[provider];
  const codeVerifier = cfg.usePkce ? crypto.randomBytes(32).toString('base64url') : undefined;
  const codeChallenge = codeVerifier ? sha256Base64Url(codeVerifier) : undefined;

  pendingStates.set(state, {
    provider,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeProviderOAuthState(
  provider: ManagedOAuthProviderId,
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: boolean; codeVerifier?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry || entry.provider !== provider) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  return valid ? { valid: true, codeVerifier: entry.codeVerifier } : { valid: false };
}

export function saveProviderOAuthSession(
  sessionId: string,
  entry: Omit<ManagedOAuthSession, 'connectedAt' | 'expiresAt'>,
  ttlSec?: number
): ManagedOAuthSession {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }

  const ttlMs = ttlSec && ttlSec > 60 ? Math.min(SESSION_TTL_MS, ttlSec * 1000) : SESSION_TTL_MS;
  const saved: ManagedOAuthSession = {
    ...entry,
    connectedAt: now,
    expiresAt: now + ttlMs,
  };
  sessions.set(sessionId, saved);
  activeTokens[entry.provider] = {
    accessToken: entry.accessToken,
    expiresAt: saved.expiresAt,
  };
  return saved;
}

export function getProviderOAuthSession(
  provider: ManagedOAuthProviderId,
  sessionId: string | undefined
): ManagedOAuthSession | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry || entry.provider !== provider) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function getActiveProviderOAuthToken(provider: ManagedOAuthProviderId): string | null {
  const entry = activeTokens[provider];
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    delete activeTokens[provider];
    return null;
  }
  return entry.accessToken;
}

export function deleteProviderOAuthSession(
  provider: ManagedOAuthProviderId,
  sessionId: string | undefined
): void {
  if (sessionId) {
    const entry = sessions.get(sessionId);
    if (entry && entry.provider === provider) {
      sessions.delete(sessionId);
    }
  }
  delete activeTokens[provider];
}

export function buildProviderCallbackUrls(callbackPath: string): {
  active: string;
  dev: string;
  shared: string;
} {
  const active = getRedirectUri(callbackPath);
  const appOrigin = getAppUrl();
  return {
    active,
    dev: appOrigin.includes('ais-dev-') ? active : `${DEV_APP_ORIGIN}${callbackPath}`,
    shared: appOrigin.includes('ais-pre-') ? active : `${SHARED_APP_ORIGIN}${callbackPath}`,
  };
}

export function renderProviderOAuthCallbackHtml(
  provider: ManagedOAuthProviderId,
  success: boolean,
  errorMessage?: string
): string {
  const cfg = OAUTH_PROVIDERS[provider];
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider,
        error: errorMessage || `${cfg.displayName} Authentifizierung fehlgeschlagen`,
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? `${cfg.displayName} erfolgreich per OAuth 2.0 verbunden. Dieses Fenster schließt automatisch.`
    : `${cfg.displayName} OAuth-Verbindung fehlgeschlagen. Du kannst dieses Fenster schließen.`;

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>${cfg.displayName} OAuth Callback</title></head>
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
