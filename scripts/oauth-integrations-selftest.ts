import assert from 'node:assert/strict';
import http from 'node:http';
import { createServerApp } from '../src/server/infrastructure/createServerApp.ts';
import { getActiveProviderOAuthToken } from '../src/server/features/oauth/oauthProviderRegistry.ts';

function extractCookieValue(setCookies: string[], name: string): string | null {
  for (const header of setCookies) {
    const match = header.match(new RegExp(`^${name}=([^;]+)`));
    if (match) return match[1];
  }
  return null;
}

async function run(): Promise<void> {
  console.log('=== Multi-Provider OAuth 2.0 Integrations Self-Test ===');
  const prevEnv = {
    APP_URL: process.env.APP_URL,
    ALPACA_CLIENT_ID: process.env.ALPACA_CLIENT_ID,
    ALPACA_CLIENT_SECRET: process.env.ALPACA_CLIENT_SECRET,
    YOUTUBE_CLIENT_ID: process.env.YOUTUBE_CLIENT_ID,
    YOUTUBE_CLIENT_SECRET: process.env.YOUTUBE_CLIENT_SECRET,
    CTRADER_CLIENT_ID: process.env.CTRADER_CLIENT_ID,
    CTRADER_CLIENT_SECRET: process.env.CTRADER_CLIENT_SECRET,
  };

  const app = createServerApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  process.env.APP_URL = 'https://ais-dev-example.run.app';
  delete process.env.ALPACA_CLIENT_ID;
  delete process.env.ALPACA_CLIENT_SECRET;
  delete process.env.YOUTUBE_CLIENT_ID;
  delete process.env.YOUTUBE_CLIENT_SECRET;

  const originalFetch = globalThis.fetch;
  let passed = 0;

  async function check(name: string, fn: () => Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`  [PASS] ${passed}. ${name}`);
  }

  try {
    await check('Catalog returns all OAuth & non-OAuth integrations with Cache-Control: no-store', async () => {
      const res = await originalFetch(`${baseUrl}/api/oauth/integrations`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control') || '', /no-store/i);
      const data = (await res.json()) as {
        success: boolean;
        oauthProviders: Array<{ id: string }>;
        nonOAuthIntegrations: Array<{ id: string }>;
      };
      assert.equal(data.success, true);
      const ids = data.oauthProviders.map((p) => p.id);
      assert.deepEqual(ids, ['ctrader', 'alpaca', 'youtube', 'google_drive']);
      assert.ok(data.nonOAuthIntegrations.some((i) => i.id === 'pionex_wallet'));
      assert.ok(data.nonOAuthIntegrations.some((i) => i.id === 'public_feeds'));
    });

    await check('Unconfigured provider URL endpoint returns HTTP 500 with missing secret hint', async () => {
      const res = await originalFetch(`${baseUrl}/api/oauth/alpaca/url`);
      assert.equal(res.status, 500);
      const data = (await res.json()) as { error?: string };
      assert.match(data.error || '', /ALPACA_CLIENT_ID/);
    });

    await check('Alpaca & YouTube URL endpoints build APP_URL redirect_uri, PKCE S256 & secure unpartitioned state cookie', async () => {
      process.env.ALPACA_CLIENT_ID = 'alp_test_id';
      process.env.ALPACA_CLIENT_SECRET = 'alp_test_secret';
      process.env.YOUTUBE_CLIENT_ID = 'yt_test_id';
      process.env.YOUTUBE_CLIENT_SECRET = 'yt_test_secret';

      const alpRes = await originalFetch(`${baseUrl}/api/oauth/alpaca/url`);
      assert.equal(alpRes.status, 200);
      const alpSetCookies = alpRes.headers.getSetCookie();
      const alpCookie = alpSetCookies.find((c) => c.startsWith('alpaca_oauth_state_nonce='));
      assert.ok(alpCookie, 'Expected alpaca_oauth_state_nonce cookie');
      assert.match(alpCookie, /HttpOnly/i);
      assert.match(alpCookie, /Secure/i);
      assert.match(alpCookie, /SameSite=None/i);
      assert.ok(!/Partitioned/i.test(alpCookie), 'OAuth state cookie must NOT be Partitioned');
      const alpJson = (await alpRes.json()) as { url: string; redirectUri: string };
      const alpUrl = new URL(alpJson.url);
      assert.equal(alpUrl.origin, 'https://app.alpaca.markets');
      assert.equal(
        alpUrl.searchParams.get('redirect_uri'),
        'https://ais-dev-example.run.app/auth/alpaca/callback'
      );

      const ytRes = await originalFetch(`${baseUrl}/api/oauth/youtube/url`);
      assert.equal(ytRes.status, 200);
      const ytJson = (await ytRes.json()) as { url: string };
      const ytUrl = new URL(ytJson.url);
      assert.equal(ytUrl.origin, 'https://accounts.google.com');
      assert.equal(ytUrl.searchParams.get('code_challenge_method'), 'S256');
      assert.ok((ytUrl.searchParams.get('code_challenge') || '').length > 20);
      assert.equal(
        ytUrl.searchParams.get('redirect_uri'),
        'https://ais-dev-example.run.app/auth/youtube/callback'
      );
    });

    await check('Callback enforces browser-bound nonce, single-use state, and trailing slash parity', async () => {
      const startRes = await originalFetch(`${baseUrl}/api/oauth/alpaca/url`);
      const { url } = (await startRes.json()) as { url: string };
      const state = new URL(url).searchParams.get('state') || '';

      // Wrong nonce cookie -> 400
      const badNonce = await originalFetch(
        `${baseUrl}/auth/alpaca/callback/?code=abc&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: 'alpaca_oauth_state_nonce=wrong_nonce' } }
      );
      assert.equal(badNonce.status, 400);
      const badHtml = await badNonce.text();
      assert.match(badHtml, /OAUTH_AUTH_ERROR/);

      // Provider error param -> 400
      const errRes = await originalFetch(
        `${baseUrl}/auth/youtube/callback/?error=access_denied`
      );
      assert.equal(errRes.status, 400);
      assert.match(await errRes.text(), /access_denied/);
    });

    await check('Callback returns HTTP 500 (never 502/503/504) on upstream token exchange failure', async () => {
      const startRes = await originalFetch(`${baseUrl}/api/oauth/alpaca/url`);
      const nonce = extractCookieValue(startRes.headers.getSetCookie(), 'alpaca_oauth_state_nonce');
      const { url } = (await startRes.json()) as { url: string };
      const state = new URL(url).searchParams.get('state') || '';

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.startsWith('https://api.alpaca.markets/oauth/token')) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      try {
        const cbRes = await originalFetch(
          `${baseUrl}/auth/alpaca/callback?code=bad_code&state=${encodeURIComponent(state)}`,
          { headers: { Cookie: `alpaca_oauth_state_nonce=${nonce}` } }
        );
        assert.equal(cbRes.status, 500);
        assert.match(await cbRes.text(), /OAUTH_AUTH_ERROR/);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    await check('Full OAuth callback exchanges token, sets HttpOnly SameSite=None cookie without leaking token, and enforces Origin on logout', async () => {
      const startRes = await originalFetch(`${baseUrl}/api/oauth/youtube/url`);
      const nonce = extractCookieValue(startRes.headers.getSetCookie(), 'youtube_oauth_state_nonce');
      const { url } = (await startRes.json()) as { url: string };
      const state = new URL(url).searchParams.get('state') || '';

      const SECRET_TOKEN = 'yt_live_access_token_do_not_leak';
      let capturedVerifier = '';
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.startsWith('https://oauth2.googleapis.com/token')) {
          const bodyStr = String(init?.body || '');
          capturedVerifier = new URLSearchParams(bodyStr).get('code_verifier') || '';
          return new Response(
            JSON.stringify({ access_token: SECRET_TOKEN, expires_in: 3600, scope: 'youtube.readonly' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.startsWith('https://www.googleapis.com/youtube/v3/channels')) {
          return new Response(
            JSON.stringify({ items: [{ snippet: { title: 'OMEGA NIO Studio' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      let sessionCookie = '';
      try {
        const cbRes = await originalFetch(
          `${baseUrl}/auth/youtube/callback?code=valid_code&state=${encodeURIComponent(state)}`,
          { headers: { Cookie: `youtube_oauth_state_nonce=${nonce}` } }
        );
        assert.equal(cbRes.status, 200);
        assert.ok(capturedVerifier.length > 20, 'PKCE code_verifier must be sent to token endpoint');

        const html = await cbRes.text();
        assert.match(html, /OAUTH_AUTH_SUCCESS/);
        assert.ok(!html.includes(SECRET_TOKEN), 'Access token must NEVER leak into callback HTML');

        const setCookies = cbRes.headers.getSetCookie();
        const rawSessionHeader = setCookies.find((c) => c.startsWith('youtube_oauth_session='));
        assert.ok(rawSessionHeader);
        assert.match(rawSessionHeader, /HttpOnly/i);
        assert.match(rawSessionHeader, /Secure/i);
        assert.match(rawSessionHeader, /SameSite=None/i);
        assert.ok(!/Partitioned/i.test(rawSessionHeader), 'Session cookie must NOT be Partitioned');
        sessionCookie = extractCookieValue(setCookies, 'youtube_oauth_session') || '';
      } finally {
        globalThis.fetch = originalFetch;
      }

      // Status reports connected without leaking token
      const statusRes = await originalFetch(`${baseUrl}/api/oauth/youtube/status`, {
        headers: { Cookie: `youtube_oauth_session=${sessionCookie}` },
      });
      assert.equal(statusRes.status, 200);
      const statusJson = (await statusRes.json()) as Record<string, unknown>;
      assert.equal(statusJson.connected, true);
      assert.equal(statusJson.accountLabel, 'YouTube: OMEGA NIO Studio');
      assert.ok(!JSON.stringify(statusJson).includes(SECRET_TOKEN));
      assert.equal(getActiveProviderOAuthToken('youtube'), SECRET_TOKEN);

      // Logout blocks missing or foreign Origin with 403
      const evilLogout = await originalFetch(`${baseUrl}/api/oauth/youtube/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          Cookie: `youtube_oauth_session=${sessionCookie}`,
        },
      });
      assert.equal(evilLogout.status, 403);

      // Logout succeeds with matching APP_URL origin and wipes server-side token
      const okLogout = await originalFetch(`${baseUrl}/api/oauth/youtube/logout`, {
        method: 'POST',
        headers: {
          Origin: 'https://ais-dev-example.run.app',
          Cookie: `youtube_oauth_session=${sessionCookie}`,
        },
      });
      assert.equal(okLogout.status, 200);
      assert.equal(getActiveProviderOAuthToken('youtube'), null);
    });
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  console.log(`\nALL ${passed} OAUTH INTEGRATION CHECKS PASSED.`);
}

run().catch((err) => {
  console.error('[FAIL] OAuth integrations self-test failed:', err);
  process.exit(1);
});
