import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import { createServerApp } from '../server.ts';

const EXPECTED_ROUTE_TABLE: readonly string[] = [
  'GET /api/health', 'GET /api/system/memory', 'POST /api/system/gc-sweep',
  'GET /api/kraken/orderbook', 'GET /api/kraken/status', 'GET /api/kraken/stream',
  'POST /api/kraken/reconnect', 'GET /api/v1/swarm/bots', 'GET /api/v1/swarm/history',
  'POST /api/v1/swarm/stop', 'POST /api/v1/swarm/toggle', 'POST /api/v1/swarm/spawn-from-history',
  'GET /api/cmc/intelligence', 'POST /api/cmc/refresh', 'POST /api/commentary/generate',
  'GET /api/commentary/agent-state', 'GET /api/commentary/coach-state', 'POST /api/commentary/feedback',
  'POST /api/commentary/directive', 'POST /api/commentary/transcribe', 'GET /api/commentary/external-log',
  'POST /api/commentary/external-log', 'DELETE /api/commentary/external-log', 'GET /api/tensor-loop/state',
  'POST /api/tensor-loop/config', 'POST /api/tensor-loop/score', 'POST /api/tensor-loop/outcome',
  'POST /api/tensor-loop/retrain', 'GET /api/tensor-loop/export', 'GET /api/pionex/universe',
  'POST /api/pionex/scan', 'GET /api/news/finance', 'GET /api/tts/status', 'GET /api/tts/voices',
  'POST /api/tts/google', 'POST /api/tts/synthesize', 'POST /api/tts/register-voice',
  'GET /api/studio/key-takeaway', 'POST /api/studio/key-takeaway', 'GET /api/studio/chat',
  'POST /api/studio/chat/message', 'POST /api/studio/chat/youtube/connect',
  'POST /api/studio/chat/youtube/disconnect', 'POST /api/studio/chat/auto-answer',
  'POST /api/studio/chat/reply', 'GET /api/agents/dual-loop', 'POST /api/agents/dual-loop/config',
  'POST /api/agents/dual-loop/debate', 'POST /api/agents/decision-judge',
  'POST /api/agents/dual-loop/hindsight', 'POST /api/agents/dual-loop/lessons/:id/toggle',
  'DELETE /api/agents/dual-loop/lessons/:id', 'GET /api/ml/status', 'POST /api/ml/score-candle',
  'GET /api/prediction/30m', 'POST /api/prediction/30m/auto-config',
  'POST /api/prediction/30m/deep-analysis', 'POST /api/prediction/30m/weights/reset',
  'GET /api/kraken/cli/status', 'GET /api/kraken/cli/summary', 'POST /api/kraken/recalibrate',
  'POST /api/kraken/cli/recalibrate', 'ALL /api/kraken/cli/paper/init',
  'GET /api/kraken/cli/paper/status', 'GET /api/kraken/cli/paper/balance',
  'POST /api/kraken/cli/paper/buy', 'POST /api/kraken/cli/paper/sell',
  'GET /api/kraken/cli/paper/orders', 'POST /api/kraken/cli/paper/cancel',
  'POST /api/kraken/cli/paper/cancel-all', 'POST /api/kraken/cli/paper/reset',
  'GET /api/kraken/cli/paper/positions', 'GET /api/kraken/cli/paper/trades',
  'GET /api/kraken/cli/paper/history', 'GET /api/kraken/cli/paper/fills',
  'POST /api/kraken/cli/paper/amend', 'POST /api/kraken/cli/paper/edit',
  'POST /api/kraken/cli/paper/batch-order', 'POST /api/kraken/cli/paper/cancel-batch',
  'ALL /api/kraken/cli/futures/paper/init', 'GET /api/kraken/cli/futures/paper/status',
  'GET /api/kraken/cli/futures/paper/balance', 'POST /api/kraken/cli/futures/paper/buy',
  'POST /api/kraken/cli/futures/paper/sell', 'GET /api/kraken/cli/futures/paper/positions',
  'GET /api/kraken/cli/futures/paper/history', 'POST /api/kraken/cli/futures/paper/cancel',
  'POST /api/kraken/cli/futures/paper/cancel-all', 'POST /api/kraken/cli/futures/paper/set-leverage',
  'POST /api/kraken/cli/order/buy', 'POST /api/kraken/cli/order/sell',
  'POST /api/kraken/cli/order/cancel', 'POST /api/kraken/cli/order/cancel-all',
  'GET /api/kraken/cli/cmd/:command(*)', 'POST /api/kraken/cli/cmd/:command(*)',
  'GET /api/kraken/cli/endpoints', 'POST /api/kraken/cli/endpoints/test-all',
  'GET /api/kraken/cli/market/pairs', 'GET /api/kraken/cli/market/ticker',
  'POST /api/kraken/cli/execute', 'GET /api/kraken/cli/inventory',
  'POST /api/kraken/cli/situation-cycle', 'GET /api/kraken/cli/journal',
  'GET /api/kraken/cli/tools', 'POST /api/kraken/cli/tools/execute',
  'POST /api/kraken/cli/bot-order', 'GET /api/kraken/cli/paper-bridge/status',
  'GET /api/kraken/cli/paper-bridge/books', 'POST /api/kraken/cli/paper-bridge/toggle',
  'POST /api/kraken/cli/paper-bridge/reset', 'POST /api/kraken/cli/paper-bridge/capital',
  'POST /api/kraken/cli/paper-bridge/bracket', 'POST /api/kraken/cli/paper-bridge/execute',
  'POST /api/kraken/cli/sot/cleanup', 'GET /api/kraken/cli/sot/status',
  'GET /api/kraken/cli/proxy/registry', 'POST /api/kraken/cli/proxy/execute',
  'GET /api/kraken/cli/balance', 'GET /api/kraken/cli/balance/authoritative',
  'POST /api/kraken/cli/balance/migrate', 'POST /api/kraken/cli/tasks/execute-all',
  'POST /api/agent/cycle', 'GET /api/agent/traces', 'GET /api/agent/traces/:id',
  'GET /api/agent/status', 'POST /api/agent/clear', 'GET /api/market/pionex-stream',
  'GET /api/market/depth', 'GET /api/market/ohlc', 'POST /api/backtest/run',
  'POST /api/backtest/walk-forward-audit', 'GET /api/screener/schedule',
  'POST /api/screener/schedule', 'POST /api/screener/run-now', 'GET /api/cmc/intelligence',
  'POST /api/cmc/refresh', 'GET /api/strategies', 'POST /api/strategies',
  'DELETE /api/strategies/:id', 'GET /api/pine/live/:id', 'POST /api/pine/optimize',
  'GET /api/pine/optimize/:id', 'POST /api/pine/optimize/:id/cancel',
  'POST /api/pine/live/start', 'POST /api/pine/live/stop',
  'GET /api/pine/files', 'GET /api/pine/files/read', 'POST /api/pine/files/upload',
  'DELETE /api/pine/files', 'POST /api/pine/batch/start', 'GET /api/pine/batch/:id',
  'POST /api/pine/batch/:id/cancel', 'POST /api/terminal/emergency-flatten',
  'GET /api/prop-firm/state', 'POST /api/prop-firm/setups', 'DELETE /api/prop-firm/setups/:id',
  'POST /api/prop-firm/live/start', 'POST /api/prop-firm/live/control',
  'POST /api/prop-firm/live/order', 'POST /api/prop-firm/live/close', 'POST /api/prop-firm/live/tick',
  'GET /api/ctrader/auth/url', 'GET [/auth/ctrader/callback, /auth/ctrader/callback/]',
  'POST /api/ctrader/auth/logout', 'GET /api/ctrader/prop/status',
  'POST /api/ctrader/prop/environment', 'POST /api/ctrader/prop/select-account',
  'POST /api/ctrader/prop/bind', 'POST /api/ctrader/prop/arm', 'POST /api/ctrader/prop/sync',
  'POST /api/ctrader/prop/order', 'POST /api/ctrader/prop/close', 'POST /api/ctrader/prop/flatten-all',
  'POST /api/optimizer-lab/splits', 'GET /api/optimizer-lab/splits/:splitId',
  'POST /api/optimizer-lab/holdout/open', 'GET /api/optimizer-lab/manifests',
  'POST /api/optimizer-lab/manifests', 'GET /api/optimizer-lab/overrides',
  'POST /api/optimizer-lab/overrides', 'GET /api/pionex-wallet/auth/status',
  'POST /api/pionex-wallet/auth/claim', 'POST /api/pionex-wallet/auth/login',
  'POST /api/pionex-wallet/auth/logout', 'GET /api/pionex-wallet/snapshot',
  'POST /api/pionex-wallet/import/preview', 'POST /api/pionex-wallet/import/commit',
  'GET /api/pionex-wallet/journal', 'DELETE /api/pionex-wallet/batches/:batchId',
  'GET /api/pionex-wallet/reconciliation', 'POST /api/pionex-wallet/paper-snapshot',
  'GET /api/oauth/integrations', 'GET /api/oauth/:provider/url',
  'GET [/auth/alpaca/callback, /auth/alpaca/callback/]',
  'GET [/auth/youtube/callback, /auth/youtube/callback/]',
  'GET /api/oauth/:provider/status', 'POST /api/oauth/:provider/logout',
  'GET /api/pionex-execution/status', 'GET /api/pionex-execution/symbols',
  'POST /api/pionex-execution/arm', 'POST /api/pionex-execution/strategy-arm',
  'POST /api/pionex-execution/preview', 'POST /api/pionex-execution/order',
  'POST /api/pionex-execution/strategy-signal', 'GET /api/pionex-execution/open-orders',
  'POST /api/pionex-execution/cancel', 'POST /api/pionex-execution/cancel-all',
];

function extractExpressRoutes(app: Express): string[] {
  const stack: any[] = (app as any)._router?.stack || (app as any).router?.stack || [];
  const routes: string[] = [];
  for (const layer of stack) {
    if (!layer.route) continue;
    const rawPath = layer.route.path;
    const pathStr = Array.isArray(rawPath) ? `[${rawPath.join(', ')}]` : String(rawPath);
    const methodsObj = layer.route.methods || {};
    const activeMethods = Object.keys(methodsObj)
      .filter((k) => k !== '_all' && methodsObj[k])
      .map((k) => k.toUpperCase());
    const method = methodsObj._all || activeMethods.length > 10 ? 'ALL' : activeMethods[0] || 'UNKNOWN';
    routes.push(`${method} ${pathStr}`);
  }
  return routes;
}

async function reqJson(baseUrl: string, path: string, init?: RequestInit) {
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { _raw: text };
  }
  return { status: res.status, headers: res.headers, json };
}

async function run(): Promise<void> {
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  console.log('=== Server Refactor Regression Self-Test ===');
  const app = createServerApp();

  await check('1. Exact 166-route Express registration order & duplicate CMC parity', () => {
    const actual = extractExpressRoutes(app);
    assert.equal(
      actual.length,
      EXPECTED_ROUTE_TABLE.length,
      `Expected ${EXPECTED_ROUTE_TABLE.length} routes, got ${actual.length}`
    );
    for (let i = 0; i < EXPECTED_ROUTE_TABLE.length; i++) {
      assert.equal(
        actual[i],
        EXPECTED_ROUTE_TABLE[i],
        `Route mismatch at index ${i}: expected "${EXPECTED_ROUTE_TABLE[i]}", got "${actual[i]}"`
      );
    }
    const cmcIndices = actual
      .map((r, i) => (r === 'GET /api/cmc/intelligence' ? i : -1))
      .filter((i) => i >= 0);
    assert.deepEqual(cmcIndices, [12, 134], 'Both identical CMC registrations must stay at original positions');
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await check('2. System Health & Memory endpoints', async () => {
      const h = await reqJson(baseUrl, '/api/health');
      assert.equal(h.status, 200);
      assert.equal(h.json.status, 'ok');
      assert.equal(typeof h.json.memory?.uptimeSec, 'number');
      assert.equal(typeof h.json.memory?.rssMb, 'number');

      const m = await reqJson(baseUrl, '/api/system/memory');
      assert.equal(m.status, 200);
      assert.equal(typeof m.json.rssMb, 'number');
      assert.equal(typeof m.json.heapUsedMb, 'number');
    });

    await check('3. Kraken Orderbook & Status endpoints', async () => {
      const ob = await reqJson(baseUrl, '/api/kraken/orderbook');
      assert.equal(ob.status, 200);
      assert.ok(ob.json.markets && ob.json.markets['BTC/USD']);

      const st = await reqJson(baseUrl, '/api/kraken/status');
      assert.equal(st.status, 200);
      assert.equal(typeof st.json.wsStatus, 'string');
      assert.equal(st.json.endpoint, 'wss://ws.kraken.com/v2');
    });

    await check('4. Swarm Bots list, spawn, toggle, stop lifecycle', async () => {
      const hist = await reqJson(baseUrl, '/api/v1/swarm/history');
      assert.equal(hist.status, 200);
      assert.ok(Array.isArray(hist.json) && hist.json.length > 0);
      const sourceId = hist.json[0].id;

      const badSpawn = await reqJson(baseUrl, '/api/v1/swarm/spawn-from-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(badSpawn.status, 400);

      const missingSpawn = await reqJson(baseUrl, '/api/v1/swarm/spawn-from-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historicalBotId: 'DOES-NOT-EXIST' }),
      });
      assert.equal(missingSpawn.status, 404);

      const spawned = await reqJson(baseUrl, '/api/v1/swarm/spawn-from-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ historicalBotId: sourceId }),
      });
      assert.equal(spawned.status, 200);
      assert.equal(spawned.json.success, true);
      const newBotId = spawned.json.bot.id;

      const toggled = await reqJson(baseUrl, '/api/v1/swarm/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: newBotId }),
      });
      assert.equal(toggled.status, 200);
      assert.equal(toggled.json.status, 'paused');

      const stopped = await reqJson(baseUrl, '/api/v1/swarm/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botId: newBotId, reason: 'REGRESSION_TEST_CLEANUP' }),
      });
      assert.equal(stopped.status, 200);
      assert.equal(stopped.json.success, true);
    });

    await check('5. Kraken CLI status, inventory, M8-Gate & Live-Lock governance', async () => {
      const status = await reqJson(baseUrl, '/api/kraken/cli/status');
      assert.equal(status.status, 200);
      assert.equal(status.json.tradingMode, 'paper');

      const inv = await reqJson(baseUrl, '/api/kraken/cli/inventory');
      assert.equal(inv.status, 200);
      assert.equal(inv.json.three_layers?.layer_2_leaf_commands?.total, 181);

      const execMissing = await reqJson(baseUrl, '/api/kraken/cli/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(execMissing.status, 400);

      const blockedLive = await reqJson(baseUrl, '/api/kraken/cli/proxy/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'order', args: ['buy'] }),
      });
      assert.equal(blockedLive.status, 403);
      assert.equal(blockedLive.json.code, 'BOOK_GUARD_BLOCKED');

      const blockedMigrate = await reqJson(baseUrl, '/api/kraken/cli/balance/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetMode: 'live' }),
      });
      assert.equal(blockedMigrate.status, 403);
      assert.equal(blockedMigrate.json.code, 'LIVE_LOCKED');
    });

    await check('6. Paper Bridge toggle guard & input validation', async () => {
      const off = await reqJson(baseUrl, '/api/kraken/cli/paper-bridge/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      assert.equal(off.status, 200);
      assert.equal(off.json.enabled, false);

      const blockedExec = await reqJson(baseUrl, '/api/kraken/cli/paper-bridge/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol: 'BTC/USD', side: 'buy', sizeUsd: 50 }),
      });
      assert.equal(blockedExec.status, 403);
      assert.equal(blockedExec.json.code, 'BRIDGE_DISABLED');

      const on = await reqJson(baseUrl, '/api/kraken/cli/paper-bridge/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      assert.equal(on.status, 200);
      assert.equal(on.json.enabled, true);

      const badCap = await reqJson(baseUrl, '/api/kraken/cli/paper-bridge/capital', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialCapital: 2 }),
      });
      assert.equal(badCap.status, 400);

      const badBracket = await reqJson(baseUrl, '/api/kraken/cli/paper-bridge/bracket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pair: 'BTC/USD', bracket: { entryPrice: 'NaN' } }),
      });
      assert.equal(badBracket.status, 400);
    });

    await check('7. Route-local text/plain commentary log, ML & Agent validation', async () => {
      const textPost = await reqJson(baseUrl, '/api/commentary/external-log', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'REGRESSION_TEXT_PLAIN_PING',
      });
      assert.equal(textPost.status, 200);
      assert.equal(textPost.json.ok, true);

      const delLog = await reqJson(baseUrl, '/api/commentary/external-log', { method: 'DELETE' });
      assert.equal(delLog.status, 200);

      const badMl = await reqJson(baseUrl, '/api/ml/score-candle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ features: [[1, 2]] }),
      });
      assert.equal(badMl.status, 400);

      const badAgent = await reqJson(baseUrl, '/api/agent/cycle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(badAgent.status, 400);
    });

    await check('8. cTrader Origin CSRF guard & OAuth session enforcement', async () => {
      const st = await reqJson(baseUrl, '/api/ctrader/prop/status');
      assert.equal(st.status, 200);
      assert.equal(st.json.success, true);

      const evilOrigin = await reqJson(baseUrl, '/api/ctrader/prop/order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ side: 'LONG' }),
      });
      assert.equal(evilOrigin.status, 403);

      const unauthOrder = await reqJson(baseUrl, '/api/ctrader/prop/order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
        },
        body: JSON.stringify({ side: 'LONG' }),
      });
      assert.equal(unauthOrder.status, 401);
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nALL ${passed} REGRESSION CHECKS PASSED (0 failures).`);
}

run().catch((err) => {
  console.error('[FAIL] Regression self-test failed:', err);
  process.exit(1);
});
