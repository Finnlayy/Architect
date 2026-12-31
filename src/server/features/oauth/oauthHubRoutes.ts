import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { areCtraderCredentialsConfigured } from '../../ctraderOpenApiEngine.ts';
import {
  CTRADER_SESSION_COOKIE_NAME,
  getCtraderSessionToken,
  getRedirectUri,
  isAllowedRequestOrigin,
} from '../../oauthHelpers.ts';
import {
  OAUTH_PROVIDERS,
  buildProviderCallbackUrls,
  consumeProviderOAuthState,
  createProviderOAuthState,
  deleteProviderOAuthSession,
  getProviderOAuthSession,
  getProviderSessionCookieName,
  getProviderStateCookieName,
  isManagedOAuthProvider,
  isProviderConfigured,
  renderProviderOAuthCallbackHtml,
  saveProviderOAuthSession,
  type ManagedOAuthProviderId,
} from './oauthProviderRegistry.ts';

const BASE_SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

function getStateCookieOptions(callbackPath: string) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: callbackPath,
  };
}

function setNoStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
}

function assertAllowedOrigin(req: Request, res: Response): boolean {
  if (!isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
    res.status(403).json({
      success: false,
      error: 'Ungültige Anfrage-Herkunft (Origin-Prüfung fehlgeschlagen).',
    });
    return false;
  }
  return true;
}

async function fetchProviderAccountLabel(
  provider: ManagedOAuthProviderId,
  accessToken: string
): Promise<string | undefined> {
  try {
    if (provider === 'alpaca') {
      const res = await fetch('https://paper-api.alpaca.markets/v2/account', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = (await res.json()) as { account_number?: string; status?: string };
        if (data.account_number) {
          return `Alpaca #${data.account_number}${data.status ? ` (${data.status})` : ''}`;
        }
      }
      return 'Alpaca OAuth Verbunden';
    }
    if (provider === 'youtube') {
      const res = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{ snippet?: { title?: string } }>;
        };
        const title = data.items?.[0]?.snippet?.title;
        if (title) return `YouTube: ${title}`;
      }
      return 'YouTube Read-Only Verbunden';
    }
  } catch {
    // Non-fatal metadata lookup; OAuth token itself remains valid.
  }
  return undefined;
}

function buildIntegrationCatalog(req: Request) {
  const ctraderSid = req.cookies?.[CTRADER_SESSION_COOKIE_NAME] as string | undefined;
  const ctraderSession = getCtraderSessionToken(ctraderSid);

  const alpacaSid = req.cookies?.[getProviderSessionCookieName('alpaca')] as string | undefined;
  const alpacaSession = getProviderOAuthSession('alpaca', alpacaSid);

  const ytSid = req.cookies?.[getProviderSessionCookieName('youtube')] as string | undefined;
  const ytSession = getProviderOAuthSession('youtube', ytSid);

  const oauthProviders = [
    {
      id: 'ctrader',
      displayName: 'Spotware cTrader Open API',
      authMode: 'OAUTH_2_0',
      description: 'Live/Demo Prop-Firm-Ausführung & Kontosync per OAuth 2.0',
      configured: areCtraderCredentialsConfigured(),
      connected: Boolean(ctraderSession),
      accountLabel: ctraderSession ? `cTrader (${ctraderSession.environment})` : undefined,
      connectedAt: null,
      expiresAt: ctraderSession?.expiresAt ?? null,
      authUrlEndpoint: '/api/ctrader/auth/url?env=DEMO',
      statusEndpoint: '/api/ctrader/prop/status',
      logoutEndpoint: '/api/ctrader/auth/logout',
      callbackUrls: buildProviderCallbackUrls('/auth/ctrader/callback'),
      requiredEnvVars: ['CTRADER_CLIENT_ID', 'CTRADER_CLIENT_SECRET'],
      dashboardUrl: 'https://openapi.ctrader.com/apps',
    },
    {
      id: 'alpaca',
      displayName: OAUTH_PROVIDERS.alpaca.displayName,
      authMode: 'OAUTH_2_0',
      description: OAUTH_PROVIDERS.alpaca.description,
      configured: isProviderConfigured('alpaca'),
      connected: Boolean(alpacaSession),
      accountLabel: alpacaSession?.accountLabel,
      connectedAt: alpacaSession?.connectedAt ?? null,
      expiresAt: alpacaSession?.expiresAt ?? null,
      authUrlEndpoint: '/api/oauth/alpaca/url',
      statusEndpoint: '/api/oauth/alpaca/status',
      logoutEndpoint: '/api/oauth/alpaca/logout',
      callbackUrls: buildProviderCallbackUrls(OAUTH_PROVIDERS.alpaca.callbackPath),
      requiredEnvVars: [
        OAUTH_PROVIDERS.alpaca.clientIdEnv,
        OAUTH_PROVIDERS.alpaca.clientSecretEnv,
      ],
      dashboardUrl: OAUTH_PROVIDERS.alpaca.dashboardUrl,
    },
    {
      id: 'youtube',
      displayName: OAUTH_PROVIDERS.youtube.displayName,
      authMode: 'OAUTH_2_0_PKCE',
      description: OAUTH_PROVIDERS.youtube.description,
      configured: isProviderConfigured('youtube'),
      connected: Boolean(ytSession),
      accountLabel: ytSession?.accountLabel,
      connectedAt: ytSession?.connectedAt ?? null,
      expiresAt: ytSession?.expiresAt ?? null,
      authUrlEndpoint: '/api/oauth/youtube/url',
      statusEndpoint: '/api/oauth/youtube/status',
      logoutEndpoint: '/api/oauth/youtube/logout',
      callbackUrls: buildProviderCallbackUrls(OAUTH_PROVIDERS.youtube.callbackPath),
      requiredEnvVars: [
        OAUTH_PROVIDERS.youtube.clientIdEnv,
        OAUTH_PROVIDERS.youtube.clientSecretEnv,
      ],
      dashboardUrl: OAUTH_PROVIDERS.youtube.dashboardUrl,
    },
    {
      id: 'google_drive',
      displayName: 'Google Drive Blueprints',
      authMode: 'GOOGLE_WORKSPACE_OAUTH',
      description: 'Read-Only Blueprint-Synchronisation über Google OAuth im Drive-Modal',
      configured: true,
      connected: false,
      clientManaged: true,
      requiredEnvVars: [],
      dashboardUrl: 'https://console.cloud.google.com/apis/credentials',
    },
  ];

  const nonOAuthIntegrations = [
    {
      id: 'pionex_wallet',
      displayName: 'Pionex Wallet (Read-Only)',
      authCategory: 'HMAC_OR_API_KEY_ONLY',
      configured: Boolean(process.env['PIONEX_API_KEY'] && process.env['PIONEX_API_SECRET']),
      reason: 'Pionex unterstützt upstream kein OAuth 2.0 — ausschließlich serverseitiges HMAC-SHA256 (Read-Only).',
    },
    {
      id: 'kraken_private',
      displayName: 'Kraken Private CLI / Account',
      authCategory: 'HMAC_OR_API_KEY_ONLY',
      configured: Boolean(process.env['KRAKEN_API_KEY'] && process.env['KRAKEN_API_SECRET']),
      reason: 'Kraken Developer API nutzt serverseitiges HMAC-SHA512 (kein Self-Serve OAuth 2.0).',
    },
    {
      id: 'coinmarketcap',
      displayName: 'CoinMarketCap Pro',
      authCategory: 'HMAC_OR_API_KEY_ONLY',
      configured: Boolean(process.env['CMC_PRO_API_KEY']),
      reason: 'CoinMarketCap bietet kein OAuth 2.0 (Keyless Public v3 aktiv; optional X-CMC_PRO_API_KEY auf dem Server).',
    },
    {
      id: 'alphavantage',
      displayName: 'Alpha Vantage FX & Makro',
      authCategory: 'HMAC_OR_API_KEY_ONLY',
      configured: Boolean(process.env['ALPHAVANTAGE_API_KEY']),
      reason: 'Alpha Vantage nutzt ausschließlich serverseitige API-Keys (kein OAuth 2.0).',
    },
    {
      id: 'gainium',
      displayName: 'Gainium Bot Router',
      authCategory: 'HMAC_OR_API_KEY_ONLY',
      configured: Boolean(process.env['GAINIUM_API_KEY']),
      reason: 'Gainium bietet kein OAuth 2.0 (serverseitiger API-Key optional).',
    },
    {
      id: 'public_feeds',
      displayName: 'Kraken / Binance Vision / MEXC / Pionex Public Feeds',
      authCategory: 'PUBLIC_KEYLESS',
      configured: true,
      reason: 'Öffentliche Marktdaten-Feeds (OHLCV, Orderbuch, RSS) benötigen keine Authentifizierung.',
    },
  ];

  return { oauthProviders, nonOAuthIntegrations };
}

export function registerOAuthHubRoutes(app: Express): void {
  // Unified catalog of all API integrations & OAuth connection states
  app.get('/api/oauth/integrations', (req: Request, res: Response) => {
    setNoStore(res);
    res.json({
      success: true,
      ...buildIntegrationCatalog(req),
    });
  });

  // 1. Return provider's authorization URL directly & set browser-bound state nonce cookie
  app.get('/api/oauth/:provider/url', (req: Request, res: Response) => {
    setNoStore(res);
    const providerParam = String(req.params.provider || '').toLowerCase();
    if (!isManagedOAuthProvider(providerParam)) {
      res.status(404).json({ success: false, error: 'Unbekannter OAuth-Provider.' });
      return;
    }

    const cfg = OAUTH_PROVIDERS[providerParam];
    const clientId = String(process.env[cfg.clientIdEnv] || '').trim();
    const clientSecret = String(process.env[cfg.clientSecretEnv] || '').trim();
    if (!clientId || !clientSecret) {
      res.status(500).json({
        success: false,
        error: `${cfg.clientIdEnv} und ${cfg.clientSecretEnv} fehlen in Settings > Secrets.`,
        requiredEnvVars: [cfg.clientIdEnv, cfg.clientSecretEnv],
        callbackUrls: buildProviderCallbackUrls(cfg.callbackPath),
      });
      return;
    }

    const { state, nonce, codeChallenge } = createProviderOAuthState(providerParam);
    const redirectUri = getRedirectUri(cfg.callbackPath);

    res.cookie(getProviderStateCookieName(providerParam), nonce, {
      ...getStateCookieOptions(cfg.callbackPath),
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: cfg.scope,
      state,
      ...(cfg.extraAuthParams || {}),
    });

    if (cfg.usePkce && codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }

    res.json({
      success: true,
      provider: providerParam,
      url: `${cfg.authorizeUrl}?${params.toString()}`,
      redirectUri,
    });
  });

  // 2. Callback handler for each managed OAuth provider (BOTH with and without trailing slash)
  for (const provider of Object.keys(OAUTH_PROVIDERS) as ManagedOAuthProviderId[]) {
    const cfg = OAUTH_PROVIDERS[provider];
    const stateCookieName = getProviderStateCookieName(provider);
    const sessionCookieName = getProviderSessionCookieName(provider);
    const stateCookieBase = getStateCookieOptions(cfg.callbackPath);

    app.get([cfg.callbackPath, `${cfg.callbackPath}/`], async (req: Request, res: Response) => {
      setNoStore(res);
      const oauthError =
        typeof req.query['error_description'] === 'string'
          ? req.query['error_description']
          : typeof req.query['error'] === 'string'
            ? req.query['error']
            : undefined;
      const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
      const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
      const stateNonce = req.cookies?.[stateCookieName] as string | undefined;

      res.clearCookie(stateCookieName, stateCookieBase);

      if (oauthError) {
        res
          .status(400)
          .type('html')
          .send(renderProviderOAuthCallbackHtml(provider, false, oauthError));
        return;
      }

      const stateCheck = consumeProviderOAuthState(provider, state, stateNonce);
      if (!stateCheck.valid || !code) {
        res
          .status(400)
          .type('html')
          .send(
            renderProviderOAuthCallbackHtml(
              provider,
              false,
              'Ungültiger oder abgelaufener OAuth-State.'
            )
          );
        return;
      }

      try {
        const clientId = String(process.env[cfg.clientIdEnv] || '').trim();
        const clientSecret = String(process.env[cfg.clientSecretEnv] || '').trim();
        const redirectUri = getRedirectUri(cfg.callbackPath);

        const tokenParams = new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
        });
        if (cfg.usePkce && stateCheck.codeVerifier) {
          tokenParams.set('code_verifier', stateCheck.codeVerifier);
        }

        const tokenRes = await fetch(cfg.tokenUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: tokenParams.toString(),
          signal: AbortSignal.timeout(10000),
        });

        const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
        const accessToken = String(tokenJson['access_token'] || '').trim();
        const refreshToken =
          typeof tokenJson['refresh_token'] === 'string' ? tokenJson['refresh_token'] : undefined;
        const scope = typeof tokenJson['scope'] === 'string' ? tokenJson['scope'] : cfg.scope;
        const expiresIn = Number(tokenJson['expires_in'] || 0) || undefined;

        if (!tokenRes.ok || !accessToken) {
          const providerMsg = String(
            tokenJson['error_description'] ||
              tokenJson['error'] ||
              tokenJson['message'] ||
              'Token-Austausch fehlgeschlagen.'
          );
          throw new Error(providerMsg);
        }

        const accountLabel = await fetchProviderAccountLabel(provider, accessToken);
        const sessionId = crypto.randomBytes(32).toString('hex');
        saveProviderOAuthSession(
          sessionId,
          {
            provider,
            accessToken,
            refreshToken,
            scope,
            accountLabel,
          },
          expiresIn
        );

        res.cookie(sessionCookieName, sessionId, {
          ...BASE_SESSION_COOKIE_OPTIONS,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });

        res.status(200).type('html').send(renderProviderOAuthCallbackHtml(provider, true));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Token-Austausch fehlgeschlagen.';
        console.error(`[OAuth ${provider}] Callback error:`, message);
        // Never return 502/503/504 from OAuth callback (Nginx intercepts with warmup.html).
        res.status(500).type('html').send(renderProviderOAuthCallbackHtml(provider, false, message));
      }
    });
  }

  // 3. Per-provider OAuth status endpoint
  app.get('/api/oauth/:provider/status', (req: Request, res: Response) => {
    setNoStore(res);
    const providerParam = String(req.params.provider || '').toLowerCase();
    if (!isManagedOAuthProvider(providerParam)) {
      res.status(404).json({ success: false, error: 'Unbekannter OAuth-Provider.' });
      return;
    }

    const cfg = OAUTH_PROVIDERS[providerParam];
    const sid = req.cookies?.[getProviderSessionCookieName(providerParam)] as string | undefined;
    const session = getProviderOAuthSession(providerParam, sid);

    res.json({
      success: true,
      provider: providerParam,
      configured: isProviderConfigured(providerParam),
      connected: Boolean(session),
      accountLabel: session?.accountLabel ?? null,
      scope: session?.scope ?? null,
      connectedAt: session?.connectedAt ?? null,
      expiresAt: session?.expiresAt ?? null,
      callbackUrls: buildProviderCallbackUrls(cfg.callbackPath),
    });
  });

  // 4. Cookie-authenticated logout mutation with strict Origin CSRF check
  app.post('/api/oauth/:provider/logout', (req: Request, res: Response) => {
    setNoStore(res);
    if (!assertAllowedOrigin(req, res)) return;

    const providerParam = String(req.params.provider || '').toLowerCase();
    if (!isManagedOAuthProvider(providerParam)) {
      res.status(404).json({ success: false, error: 'Unbekannter OAuth-Provider.' });
      return;
    }

    const sessionCookieName = getProviderSessionCookieName(providerParam);
    const sid = req.cookies?.[sessionCookieName] as string | undefined;
    deleteProviderOAuthSession(providerParam, sid);
    res.clearCookie(sessionCookieName, BASE_SESSION_COOKIE_OPTIONS);

    res.json({ success: true, provider: providerParam, connected: false });
  });
}
