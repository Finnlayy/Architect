import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { TimeframeId } from '../../../types/terminal.ts';
import {
  areCtraderCredentialsConfigured,
  disconnectCtraderSession,
  fetchCtraderAccountsByToken,
} from '../../ctraderOpenApiEngine.ts';
import {
  bindCtraderPropChallenge,
  closeSingleCtraderPosition,
  emergencyFlattenCtraderChallenge,
  executeManualCtraderOrder,
  getCtraderPropStatus,
  resetCtraderConnectionState,
  selectCtraderAccount,
  setActiveCtraderOAuthToken,
  setCtraderEnvironmentAndAccounts,
  setCtraderEnvironmentOnly,
  setCtraderExecutionMode,
  syncCtraderChallengeNow,
} from '../../ctraderPropEngine.ts';
import {
  CTRADER_SESSION_COOKIE_NAME,
  CTRADER_STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteCtraderSessionToken,
  getCtraderSessionToken,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveCtraderSessionToken,
} from '../../oauthHelpers.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';

function getValidatedCtraderSession(req: Request) {
  const sid = req.cookies?.[CTRADER_SESSION_COOKIE_NAME] as string | undefined;
  const entry = getCtraderSessionToken(sid);
  if (entry) {
    setActiveCtraderOAuthToken(entry.accessToken, entry.environment);
  }
  return entry;
}

function assertAllowedOrigin(req: Request, res: Response): boolean {
  if (!isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
    res.status(403).json({ success: false, error: 'Ungültige Anfrage-Herkunft (Origin Check).' });
    return false;
  }
  return true;
}

export function registerCtraderRoutes(app: Express): void {
  app.get('/api/ctrader/auth/url', (req: Request, res: Response) => {
    if (!areCtraderCredentialsConfigured()) {
      return res.status(400).json({
        success: false,
        error:
          'CTRADER_CLIENT_ID und CTRADER_CLIENT_SECRET fehlen in den Server-Umgebungsvariablen (.env / Secrets).',
      });
    }
    const env = req.query.env === 'LIVE' ? 'LIVE' : 'DEMO';
    const clientId = String(process.env['CTRADER_CLIENT_ID'] || '').trim();
    const redirectUri = getRedirectUri('/auth/ctrader/callback');
    const { state, nonce } = createOAuthState(env);

    res.cookie(CTRADER_STATE_COOKIE_NAME, nonce, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/ctrader/callback',
      maxAge: 10 * 60 * 1000,
    });

    const authParams = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: 'trading',
      product: 'web',
      state,
    });

    res.json({
      success: true,
      authUrl: `https://openapi.ctrader.com/apps/auth?${authParams.toString()}`,
      environment: env,
      redirectUri,
    });
  });

  app.get(
    ['/auth/ctrader/callback', '/auth/ctrader/callback/'],
    async (req: Request, res: Response) => {
      const oauthError = req.query.error
        ? String(req.query.error_description || req.query.error)
        : '';
      const stateParam = typeof req.query.state === 'string' ? req.query.state : undefined;
      const codeParam = typeof req.query.code === 'string' ? req.query.code : undefined;
      const cookieNonce = req.cookies?.[CTRADER_STATE_COOKIE_NAME] as string | undefined;

      res.clearCookie(CTRADER_STATE_COOKIE_NAME, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: '/auth/ctrader/callback',
      });

      if (oauthError) {
        res.status(400).send(renderOAuthCallbackHtml(false, oauthError));
        return;
      }

      const stateCheck = consumeOAuthState(stateParam, cookieNonce);
      if (!stateCheck.valid || !codeParam) {
        res
          .status(400)
          .send(renderOAuthCallbackHtml(false, 'Ungültiger OAuth State oder fehlender Code.'));
        return;
      }

      try {
        const clientId = String(process.env['CTRADER_CLIENT_ID'] || '').trim();
        const clientSecret = String(process.env['CTRADER_CLIENT_SECRET'] || '').trim();
        const redirectUri = getRedirectUri('/auth/ctrader/callback');

        const tokenBody = new URLSearchParams({
          grant_type: 'authorization_code',
          code: codeParam,
          redirect_uri: redirectUri,
          client_id: clientId,
          client_secret: clientSecret,
        });

        const tokenRes = await fetch('https://openapi.ctrader.com/apps/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: tokenBody.toString(),
        });
        const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, any>;
        const accessToken = String(tokenJson.accessToken || tokenJson.access_token || '').trim();
        const refreshToken =
          tokenJson.refreshToken || tokenJson.refresh_token
            ? String(tokenJson.refreshToken || tokenJson.refresh_token)
            : undefined;
        const expiresIn = Number(tokenJson.expiresIn || tokenJson.expires_in || 0) || undefined;

        if (!tokenRes.ok || !accessToken) {
          throw new Error(
            String(
              tokenJson.description ||
                tokenJson.error_description ||
                tokenJson.errorCode ||
                'Token-Austausch fehlgeschlagen.'
            )
          );
        }

        const accounts = await fetchCtraderAccountsByToken(stateCheck.environment, accessToken);
        setActiveCtraderOAuthToken(accessToken, stateCheck.environment);
        setCtraderEnvironmentAndAccounts(stateCheck.environment, accounts);

        const sessionId = crypto.randomBytes(32).toString('hex');
        saveCtraderSessionToken(
          sessionId,
          {
            accessToken,
            refreshToken,
            environment: stateCheck.environment,
          },
          expiresIn
        );

        res.cookie(CTRADER_SESSION_COOKIE_NAME, sessionId, {
          httpOnly: true,
          secure: true,
          sameSite: 'none',
          path: '/',
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });

        if (accounts.length > 0) {
          await syncCtraderChallengeNow(accessToken).catch(() => {});
        }

        res.status(200).send(renderOAuthCallbackHtml(true));
      } catch (err: any) {
        // Avoid 502/503/504 from OAuth callbacks (Nginx intercepts them with warmup.html).
        res
          .status(500)
          .type('html')
          .send(
            renderOAuthCallbackHtml(false, err?.message || 'cTrader Token-Austausch fehlgeschlagen.')
          );
      }
    }
  );

  app.post('/api/ctrader/auth/logout', (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    const sid = req.cookies?.[CTRADER_SESSION_COOKIE_NAME] as string | undefined;
    deleteCtraderSessionToken(sid);
    res.clearCookie(CTRADER_SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
    disconnectCtraderSession();
    const status = resetCtraderConnectionState();
    res.json({ success: true, status });
  });

  app.get('/api/ctrader/prop/status', (req: Request, res: Response) => {
    const session = getValidatedCtraderSession(req);
    res.json({ success: true, status: getCtraderPropStatus(Boolean(session)) });
  });

  app.post('/api/ctrader/prop/environment', async (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    try {
      const env = req.body?.environment === 'LIVE' ? 'LIVE' : 'DEMO';
      const session = getValidatedCtraderSession(req);
      if (session) {
        const accounts = await fetchCtraderAccountsByToken(env, session.accessToken);
        setActiveCtraderOAuthToken(session.accessToken, env);
        const status = setCtraderEnvironmentAndAccounts(env, accounts);
        if (accounts.length > 0) {
          const synced = await syncCtraderChallengeNow(session.accessToken).catch(() => status);
          return res.json({ success: true, status: synced });
        }
        return res.json({ success: true, status });
      }
      const status = setCtraderEnvironmentOnly(env);
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Umgebungswechsel fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/select-account', async (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    const session = getValidatedCtraderSession(req);
    if (!session) {
      return res
        .status(401)
        .json({ success: false, error: 'Bitte verbinde zuerst cTrader per OAuth.' });
    }
    try {
      const accountId = String(req.body?.accountId || '').trim();
      const status = await selectCtraderAccount(accountId, session.accessToken);
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Kontoauswahl fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/bind', (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    try {
      const {
        preset,
        strategy,
        strategyId,
        symbol,
        timeframe,
        riskPerTradePct,
        maxConcurrentPositions,
        safetyDailyStopPct,
        safetyMaxDdStopPct,
        phase,
      } = req.body || {};
      if (!preset || typeof preset !== 'object') {
        return res.status(400).json({ success: false, error: 'Challenge-Preset fehlt.' });
      }
      const status = bindCtraderPropChallenge({
        preset,
        strategy: strategy && typeof strategy === 'object' ? strategy : {},
        strategyId: typeof strategyId === 'string' ? strategyId : undefined,
        symbol: typeof symbol === 'string' ? symbol : undefined,
        timeframe: typeof timeframe === 'string' ? (timeframe as TimeframeId) : undefined,
        riskPerTradePct: typeof riskPerTradePct === 'number' ? riskPerTradePct : undefined,
        maxConcurrentPositions:
          typeof maxConcurrentPositions === 'number' ? maxConcurrentPositions : undefined,
        safetyDailyStopPct: typeof safetyDailyStopPct === 'number' ? safetyDailyStopPct : undefined,
        safetyMaxDdStopPct: typeof safetyMaxDdStopPct === 'number' ? safetyMaxDdStopPct : undefined,
        phase: phase === 2 ? 2 : phase === 3 ? 3 : 1,
      });
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Strategie-Bindung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/arm', (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    try {
      const mode = req.body?.executionMode === 'LIVE_ARMED' ? 'LIVE_ARMED' : 'SAFE_DISARMED';
      if (mode === 'LIVE_ARMED' && !getValidatedCtraderSession(req)) {
        return res.status(401).json({
          success: false,
          error: 'OAuth-Sitzung erforderlich bevor LIVE_ARMED aktiviert werden kann.',
        });
      }
      const status = setCtraderExecutionMode(mode);
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Arm-Umschaltung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/sync', async (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    const session = getValidatedCtraderSession(req);
    if (!session) {
      return res.status(401).json({
        success: false,
        error: 'cTrader OAuth-Sitzung abgelaufen oder nicht verbunden.',
      });
    }
    try {
      const status = await syncCtraderChallengeNow(session.accessToken);
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(502).json({
        success: false,
        error: err?.message || 'cTrader Sync fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/order', async (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    const session = getValidatedCtraderSession(req);
    if (!session) {
      return res.status(401).json({ success: false, error: 'cTrader OAuth-Sitzung fehlt.' });
    }
    try {
      const side = req.body?.side === 'SHORT' ? 'SHORT' : req.body?.side === 'LONG' ? 'LONG' : null;
      if (!side) {
        return res
          .status(400)
          .json({ success: false, error: 'Order-Richtung muss LONG oder SHORT sein.' });
      }
      const riskPct = typeof req.body?.riskPct === 'number' ? req.body.riskPct : undefined;
      const status = await executeManualCtraderOrder(
        session.accessToken,
        side,
        getKrakenMarketPrice,
        riskPct
      );
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'cTrader Order fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/close', async (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    const session = getValidatedCtraderSession(req);
    if (!session) {
      return res.status(401).json({ success: false, error: 'cTrader OAuth-Sitzung fehlt.' });
    }
    try {
      const positionId = String(req.body?.positionId || '').trim();
      if (!positionId) {
        return res.status(400).json({ success: false, error: 'Positions-ID fehlt.' });
      }
      const status = await closeSingleCtraderPosition(session.accessToken, positionId);
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Schließen fehlgeschlagen.',
      });
    }
  });

  app.post('/api/ctrader/prop/flatten-all', async (req: Request, res: Response) => {
    if (!assertAllowedOrigin(req, res)) return;
    const session = getValidatedCtraderSession(req);
    if (!session) {
      return res.status(401).json({ success: false, error: 'cTrader OAuth-Sitzung fehlt.' });
    }
    try {
      const status = await emergencyFlattenCtraderChallenge(session.accessToken);
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(502).json({
        success: false,
        error: err?.message || 'Notfall-Glattstellung fehlgeschlagen.',
      });
    }
  });
}
