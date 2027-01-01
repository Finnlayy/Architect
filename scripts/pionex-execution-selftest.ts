import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import {
  buildSignedPionexTradeRequest,
} from '../src/server/features/pionex-execution/pionexTradeClient.ts';
import {
  resolvePionexTradeSymbol,
  validateAndBuildPionexOrder,
} from '../src/server/features/pionex-execution/pionexOrderValidator.ts';
import {
  createPionexExecutionContext,
  registerPionexExecutionRoutes,
} from '../src/server/features/pionex-execution/pionexExecutionRoutes.ts';
import {
  createPionexWalletContext,
  registerPionexWalletRoutes,
} from '../src/server/features/pionex-wallet/pionexWalletRoutes.ts';
import {
  buildSignedReadOnlyGetRequest,
  readPionexCredentialsFromEnv,
} from '../src/server/features/pionex-wallet/pionexReadOnlyClient.ts';

async function httpJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  body?: unknown,
  token?: string | null
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function run() {
  console.log('=== Pionex Direct Execution & Autonomous Strategy Self-Test ===');

  // 1. Exact HMAC-SHA256 signature verification (GET, POST, DELETE + sorted query + body + allowlist)
  {
    const creds = { apiKey: 'test-trade-key-123', apiSecret: 'test-trade-secret-123' };
    const postReq = buildSignedPionexTradeRequest({
      method: 'POST',
      path: '/api/v1/trade/order',
      creds,
      timestampMs: 1700000000000,
      body: { symbol: 'BTC_USDT', side: 'BUY', type: 'MARKET', amount: '25.00' },
    });
    const expectedPost = crypto
      .createHmac('sha256', creds.apiSecret)
      .update(
        'POST/api/v1/trade/order?timestamp=1700000000000{"symbol":"BTC_USDT","side":"BUY","type":"MARKET","amount":"25.00"}'
      )
      .digest('hex');
    assert.equal(postReq.headers['PIONEX-SIGNATURE'], expectedPost, 'POST HMAC signature mismatch');

    const getReq = buildSignedPionexTradeRequest({
      method: 'GET',
      path: '/api/v1/trade/openOrders',
      creds,
      timestampMs: 1700000000000,
      query: { symbol: 'BTC_USDT' },
    });
    const expectedGet = crypto
      .createHmac('sha256', creds.apiSecret)
      .update('GET/api/v1/trade/openOrders?symbol=BTC_USDT&timestamp=1700000000000')
      .digest('hex');
    assert.equal(getReq.headers['PIONEX-SIGNATURE'], expectedGet, 'GET sorted-query HMAC signature mismatch');

    const delReq = buildSignedPionexTradeRequest({
      method: 'DELETE',
      path: '/uapi/v1/trade/order',
      creds,
      timestampMs: 1700000000000,
      body: { symbol: 'BTC_USDT_PERP', orderId: '9988' },
    });
    const expectedDel = crypto
      .createHmac('sha256', creds.apiSecret)
      .update(
        'DELETE/uapi/v1/trade/order?timestamp=1700000000000{"symbol":"BTC_USDT_PERP","orderId":"9988"}'
      )
      .digest('hex');
    assert.equal(delReq.headers['PIONEX-SIGNATURE'], expectedDel, 'DELETE HMAC signature mismatch');

    assert.throws(
      () =>
        buildSignedPionexTradeRequest({
          method: 'POST',
          path: '/api/v1/wallet/withdraw',
          creds,
          body: { coin: 'USDT', amount: '100' },
        }),
      /blockiert/i,
      'Trade client must strictly block withdrawal endpoints'
    );
    console.log('[PASS 1/7] Pionex HMAC-SHA256 signing (GET/POST/DELETE + ASCII query sort + withdrawal block)');
  }

  // 2. Symbol mapping, precision flooring, Perp reduceOnly guard & Read-Only isolation
  {
    const spot = resolvePionexTradeSymbol('BTC/USD', 'SPOT');
    assert.equal(spot.ok, true);
    if (spot.ok) assert.equal(spot.pionexSymbol, 'BTC_USDT');

    const perp = resolvePionexTradeSymbol('ETH-USD', 'PERP');
    assert.equal(perp.ok, true);
    if (perp.ok) assert.equal(perp.pionexSymbol, 'ETH_USDT_PERP');

    const equity = resolvePionexTradeSymbol('AAPL', 'SPOT');
    assert.equal(equity.ok, false, 'Non-crypto equity symbol must be rejected');
    const fx = resolvePionexTradeSymbol('EUR/USD', 'SPOT');
    assert.equal(fx.ok, false, 'FX symbol must be rejected');

    const hedgeReduce = validateAndBuildPionexOrder({
      intent: {
        symbol: 'BTC/USDT',
        marketType: 'PERP',
        side: 'BUY',
        type: 'MARKET',
        notionalUsd: 25,
        positionSide: 'LONG',
        reduceOnly: true,
      },
      liveRules: null,
      referencePrice: 50000,
      maxOrderNotionalUsd: 100,
    });
    assert.equal(hedgeReduce.valid, false, 'reduceOnly in Hedge mode (LONG) must be rejected');

    // Read-Only wallet isolation check
    assert.throws(
      () => buildSignedReadOnlyGetRequest('/api/v1/trade/order', { apiKey: 'k', apiSecret: 's' }),
      /blockiert/i
    );
    assert.equal(
      readPionexCredentialsFromEnv({
        PIONEX_TRADE_API_KEY: 'trade-only-key',
        PIONEX_TRADE_API_SECRET: 'trade-only-secret',
      }),
      null,
      'Read-only wallet client must NOT read PIONEX_TRADE_API_KEY'
    );
    console.log('[PASS 2/7] Symbol mapping, Perp Hedge reduceOnly guard & Read-Only key isolation');
  }

  // Spin up isolated Express server with mocked Pionex upstream
  const upstreamCalls: Array<{ method: string; url: string; body: string }> = [];
  let fakeNowMs = 1_700_000_000_000;
  let orderCounter = 1000;
  const mockOpenSpot: any[] = [];
  const mockOpenPerp: any[] = [];

  const mockFetch = async (url: string, init: RequestInit): Promise<Response> => {
    const method = (init.method || 'GET').toUpperCase();
    const rawBody = typeof init.body === 'string' ? init.body : '';
    upstreamCalls.push({ method, url, body: rawBody });

    if (url.includes('/api/v1/common/symbols')) {
      const isPerp = url.includes('type=PERP');
      return new Response(
        JSON.stringify({
          result: true,
          data: {
            symbols: [
              {
                symbol: isPerp ? 'BTC_USDT_PERP' : 'BTC_USDT',
                baseCurrency: 'BTC',
                quoteCurrency: 'USDT',
                basePrecision: 4,
                quotePrecision: 2,
                minTradeSize: '0.0001',
                minAmount: '5',
                enable: true,
              },
            ],
          },
        }),
        { status: 200 }
      );
    }

    if (method === 'POST' && (url.includes('/api/v1/trade/order') || url.includes('/uapi/v1/trade/order'))) {
      const parsed = JSON.parse(rawBody || '{}');
      const id = String(++orderCounter);
      const entry = {
        orderId: id,
        clientOrderId: parsed.clientOrderId,
        symbol: parsed.symbol,
        side: parsed.side,
        type: parsed.type,
        price: parsed.price || '50000',
        size: parsed.size || '0.0005',
        filledSize: '0',
        status: 'OPEN',
        createTime: fakeNowMs,
      };
      if (url.includes('/uapi/')) mockOpenPerp.push(entry);
      else mockOpenSpot.push(entry);
      return new Response(
        JSON.stringify({ result: true, data: { orderId: id, clientOrderId: parsed.clientOrderId } }),
        { status: 200 }
      );
    }

    if (method === 'GET' && url.includes('/api/v1/trade/openOrders')) {
      return new Response(JSON.stringify({ result: true, data: { orders: mockOpenSpot } }), { status: 200 });
    }
    if (method === 'GET' && url.includes('/uapi/v1/trade/openOrders')) {
      return new Response(JSON.stringify({ result: true, data: { orders: mockOpenPerp } }), { status: 200 });
    }

    if (method === 'DELETE' && (url.includes('/api/v1/trade/order') || url.includes('/uapi/v1/trade/order'))) {
      const parsed = JSON.parse(rawBody || '{}');
      const list = url.includes('/uapi/') ? mockOpenPerp : mockOpenSpot;
      const idx = list.findIndex((o) => String(o.orderId) === String(parsed.orderId));
      if (idx >= 0) list.splice(idx, 1);
      return new Response(JSON.stringify({ result: true, data: {} }), { status: 200 });
    }

    return new Response(JSON.stringify({ result: false, message: 'Unexpected URL' }), { status: 404 });
  };

  const mockEnv: NodeJS.ProcessEnv = {
    PIONEX_TRADE_API_KEY: 'px-trade-key-test',
    PIONEX_TRADE_API_SECRET: 'px-trade-secret-test',
    PIONEX_WALLET_OWNER_ID: 'owner-primary',
    PIONEX_WALLET_OWNER_PASSCODE: 'StrongTestPass99!',
  };

  const app = express();
  app.use(express.json());
  const walletCtx = createPionexWalletContext({
    envGetter: () => mockEnv,
    nowFn: () => fakeNowMs,
  });
  registerPionexWalletRoutes(app, walletCtx);

  const execCtx = createPionexExecutionContext({
    fetchFn: mockFetch,
    envGetter: () => mockEnv,
    nowFn: () => fakeNowMs,
    hookPineLive: false,
  });
  registerPionexExecutionRoutes(app, walletCtx.auth, execCtx);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 3. Dry-Run & Fail-Closed guards before auth / arming
    const unauthOrder = await httpJson(baseUrl, 'POST', '/api/pionex-execution/order', {
      intent: { symbol: 'BTC/USDT', marketType: 'SPOT', side: 'BUY', type: 'MARKET', notionalUsd: 20, confirmedLive: true },
    });
    assert.equal(unauthOrder.status, 401, 'Unauthenticated live order must return 401');

    const dryRun = await httpJson(baseUrl, 'POST', '/api/pionex-execution/preview', {
      intent: { symbol: 'BTC/USDT', marketType: 'SPOT', side: 'BUY', type: 'MARKET', notionalUsd: 25 },
      referencePrice: 50000,
    });
    assert.equal(dryRun.status, 200);
    assert.equal(dryRun.json.result.mode, 'DRY_RUN');
    assert.equal(dryRun.json.result.accepted, true);
    assert.equal(
      upstreamCalls.filter((c) => c.method === 'POST').length,
      0,
      'Dry-Run must never POST to Pionex'
    );

    // Owner login
    const login = await httpJson(baseUrl, 'POST', '/api/pionex-wallet/auth/login', {
      ownerId: 'owner-primary',
      passcode: 'StrongTestPass99!',
    });
    assert.equal(login.status, 200);
    const token: string = login.json.token;

    // Live order while SAFE_DISARMED must be blocked (403)
    const disarmedOrder = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/order',
      {
        intent: { symbol: 'BTC/USDT', marketType: 'SPOT', side: 'BUY', type: 'MARKET', notionalUsd: 25, confirmedLive: true },
        referencePrice: 50000,
      },
      token
    );
    assert.equal(disarmedOrder.status, 403, 'Live order while SAFE_DISARMED must be blocked');
    console.log('[PASS 3/7] Dry-Run pre-flight & fail-closed guards (401 unauth, 403 SAFE_DISARMED)');

    // 4. Arm LIVE_ARMED + check confirmedLive & maxOrderNotionalUsd cap + Spot & Perp execution
    const armed = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/arm',
      { mode: 'LIVE_ARMED', maxOrderNotionalUsd: 100 },
      token
    );
    assert.equal(armed.status, 200);
    assert.equal(armed.json.status.safetyMode, 'LIVE_ARMED');

    const missingConfirm = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/order',
      {
        intent: { symbol: 'BTC/USDT', marketType: 'SPOT', side: 'BUY', type: 'MARKET', notionalUsd: 25, confirmedLive: false },
        referencePrice: 50000,
      },
      token
    );
    assert.equal(missingConfirm.status, 403, 'Manual live order without confirmedLive must be rejected');

    const overCap = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/order',
      {
        intent: { symbol: 'BTC/USDT', marketType: 'SPOT', side: 'BUY', type: 'MARKET', notionalUsd: 250, confirmedLive: true },
        referencePrice: 50000,
      },
      token
    );
    assert.equal(overCap.status, 422, 'Order exceeding maxOrderNotionalUsd must be rejected');

    const spotLive = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/order',
      {
        intent: { symbol: 'BTC/USDT', marketType: 'SPOT', side: 'BUY', type: 'MARKET', notionalUsd: 25, confirmedLive: true },
        referencePrice: 50000,
      },
      token
    );
    assert.equal(spotLive.status, 200);
    assert.equal(spotLive.json.result.accepted, true);
    assert.ok(spotLive.json.result.orderId, 'Spot orderId expected');

    const perpLive = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/order',
      {
        intent: {
          symbol: 'BTC/USDT',
          marketType: 'PERP',
          side: 'SELL',
          type: 'LIMIT',
          notionalUsd: 50,
          price: '51000',
          positionSide: 'BOTH',
          reduceOnly: false,
          confirmedLive: true,
        },
        referencePrice: 50000,
      },
      token
    );
    assert.equal(perpLive.status, 200);
    assert.equal(perpLive.json.result.accepted, true);
    assert.equal(perpLive.json.result.pionexSymbol, 'BTC_USDT_PERP');
    console.log('[PASS 4/7] LIVE_ARMED Spot Market & Perp Limit orders + confirmedLive & notional cap guards');

    // 5. Open orders listing + single cancel
    const openRes = await httpJson(baseUrl, 'GET', '/api/pionex-execution/open-orders', undefined, token);
    assert.equal(openRes.status, 200);
    assert.equal(openRes.json.orders.length, 2, 'Expected 1 Spot + 1 Perp open order');

    const cancelOne = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/cancel',
      { marketType: 'SPOT', symbol: 'BTC_USDT', orderId: spotLive.json.result.orderId },
      token
    );
    assert.equal(cancelOne.status, 200);
    assert.equal(cancelOne.json.ok, true);
    console.log('[PASS 5/7] Open orders listing & single order cancellation');

    // 6. Autonomous Strategy Auto-Execution (Unarmed -> DRY_RUN -> LIVE_AUTO + Dedupe + Cooldown + Rate cap)
    const sigUnarmed = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-signal',
      {
        signal: {
          signalId: 'sig_unarmed_1',
          strategyId: 'strat-alpha',
          symbol: 'BTC/USDT',
          kind: 'OPEN',
          side: 'BUY',
          referencePrice: 50000,
        },
      },
      token
    );
    assert.equal(sigUnarmed.json.outcome.dispatched, false);
    assert.equal(sigUnarmed.json.outcome.reason, 'NO_ARMED_STRATEGY_MATCH');

    // LIVE_AUTO without acknowledgeAutonomousRisk must fail
    const badAutoArm = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-arm',
      {
        enabled: true,
        mode: 'LIVE_AUTO',
        strategyId: 'strat-alpha',
        strategyName: 'Alpha Trend',
        symbol: 'BTC/USDT',
        marketType: 'PERP',
        orderNotionalUsd: 30,
        maxOrdersPerHour: 2,
        cooldownSec: 30,
        acknowledgeAutonomousRisk: false,
      },
      token
    );
    assert.equal(badAutoArm.status, 400, 'LIVE_AUTO without explicit risk ack must fail');

    // Arm strategy for LIVE_AUTO properly
    const goodAutoArm = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-arm',
      {
        enabled: true,
        mode: 'LIVE_AUTO',
        strategyId: 'strat-alpha',
        strategyName: 'Alpha Trend',
        symbol: 'BTC/USDT',
        marketType: 'PERP',
        orderNotionalUsd: 30,
        maxOrdersPerHour: 2,
        cooldownSec: 30,
        acknowledgeAutonomousRisk: true,
      },
      token
    );
    assert.equal(goodAutoArm.status, 200);
    assert.equal(goodAutoArm.json.status.strategyAutoArm.enabled, true);
    assert.equal(goodAutoArm.json.status.strategyAutoArm.mode, 'LIVE_AUTO');

    // Autonomous LIVE signal fires a real Perp Market order!
    const autoFire1 = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-signal',
      {
        signal: {
          signalId: 'sig_live_1',
          strategyId: 'strat-alpha',
          symbol: 'BTC/USD',
          kind: 'OPEN',
          side: 'BUY',
          referencePrice: 50000,
        },
      },
      token
    );
    assert.equal(autoFire1.status, 200);
    assert.equal(autoFire1.json.outcome.dispatched, true);
    assert.equal(autoFire1.json.outcome.mode, 'LIVE');
    assert.equal(autoFire1.json.outcome.reason, 'STRATEGY_LIVE_EXECUTED');
    assert.ok(autoFire1.json.outcome.result.orderId, 'Autonomous strategy orderId expected');

    // Duplicate signalId must be ignored
    const autoDup = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-signal',
      {
        signal: {
          signalId: 'sig_live_1',
          strategyId: 'strat-alpha',
          symbol: 'BTC/USD',
          kind: 'OPEN',
          side: 'BUY',
          referencePrice: 50000,
        },
      },
      token
    );
    assert.equal(autoDup.json.outcome.dispatched, false);
    assert.equal(autoDup.json.outcome.reason, 'DUPLICATE_SIGNAL_IGNORED');

    // Immediate second signal within cooldown must be blocked
    const autoCooldown = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-signal',
      {
        signal: {
          signalId: 'sig_live_2',
          strategyId: 'strat-alpha',
          symbol: 'BTC/USD',
          kind: 'CLOSE',
          side: 'SELL',
          referencePrice: 50500,
        },
      },
      token
    );
    assert.equal(autoCooldown.json.outcome.dispatched, false);
    assert.equal(autoCooldown.json.outcome.reason, 'COOLDOWN_ACTIVE');

    // Advance time past cooldown -> CLOSE signal executes with reduceOnly=true on PERP
    fakeNowMs += 35_000;
    const autoFire2 = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-signal',
      {
        signal: {
          signalId: 'sig_live_2',
          strategyId: 'strat-alpha',
          symbol: 'BTC/USD',
          kind: 'CLOSE',
          side: 'SELL',
          referencePrice: 50500,
        },
      },
      token
    );
    assert.equal(autoFire2.json.outcome.dispatched, true);
    assert.equal(autoFire2.json.outcome.result.validation.reduceOnly, true);

    // Third signal hits maxOrdersPerHour (2)
    fakeNowMs += 35_000;
    const autoCap = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/strategy-signal',
      {
        signal: {
          signalId: 'sig_live_3',
          strategyId: 'strat-alpha',
          symbol: 'BTC/USD',
          kind: 'OPEN',
          side: 'BUY',
          referencePrice: 50200,
        },
      },
      token
    );
    assert.equal(autoCap.json.outcome.dispatched, false);
    assert.equal(autoCap.json.outcome.reason, 'HOURLY_RATE_LIMIT_REACHED');
    console.log('[PASS 6/7] Autonomous Strategy Auto-Execution (LIVE_AUTO, dedupe, cooldown, reduceOnly close, hourly cap)');

    // 7. Kill-Switch cancel-all with disarm=true immediately cancels all open orders & disarms both manual & strategy
    const killRes = await httpJson(
      baseUrl,
      'POST',
      '/api/pionex-execution/cancel-all',
      { disarm: true, source: 'KILL_SWITCH' },
      token
    );
    assert.equal(killRes.status, 200);
    assert.ok(killRes.json.canceledCount >= 1);
    assert.equal(killRes.json.status.safetyMode, 'SAFE_DISARMED');
    assert.equal(killRes.json.status.strategyAutoArm.enabled, false);

    // Re-arm and verify owner logout also disarms immediately
    await httpJson(baseUrl, 'POST', '/api/pionex-execution/arm', { mode: 'LIVE_ARMED' }, token);
    await httpJson(baseUrl, 'POST', '/api/pionex-wallet/auth/logout', {}, token);
    const postLogout = await httpJson(baseUrl, 'GET', '/api/pionex-execution/status');
    assert.equal(postLogout.json.status.safetyMode, 'SAFE_DISARMED');
    console.log('[PASS 7/7] Kill-Switch cancel-all/disarm & owner logout immediate disarm');

    console.log('ALL 7 PIONEX EXECUTION SELF-TESTS PASSED.');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

run().catch((err) => {
  console.error('Pionex execution self-test failed:', err);
  process.exit(1);
});
