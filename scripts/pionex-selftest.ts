import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import express from 'express';
import { createHmac } from 'node:crypto';

// Removing strict validation or the transaction lock must break these tests.
const contractsPath = '../src/server/pionex/contracts.ts';
const storePath = '../src/server/pionex/store.ts';
const { intentSchema } = await import(contractsPath);
const { PionexStore } = await import(storePath);
const buy = { mode: 'PAPER', symbol: 'BTC_USDT', side: 'BUY', type: 'MARKET', amount: '100' };
assert.equal(intentSchema.parse(buy).amount, '100');
for (const bad of [
  { ...buy, amount: '-1' }, { ...buy, amount: 'NaN' },
  { ...buy, amount: '1e4' }, { ...buy, size: '1' },
  { ...buy, symbol: 'BTC/USD' }, { ...buy, symbol: 'BTC_USD' },
  { ...buy, venue: 'Kraken' }, { ...buy, type: 'LIMIT' },
]) assert.equal(intentSchema.safeParse(bad).success, false);

const db = new PGlite();
await db.exec(await readFile(new URL('./migrations/001-pionex.sql', import.meta.url), 'utf8'));
const store = new PionexStore({
  connect: async () => ({ query: (sql: string, args?: unknown[]) => db.query(sql, args), release() {} }),
});
await store.transaction((state: any) => { state.paper.owner = { balances: {}, initialized: true }; });
assert.equal((await store.read()).paper.owner.initialized, true);
await assert.rejects(store.transaction((state: any) => {
  state.paper.owner.initialized = false;
  throw new Error('rollback');
}));
assert.equal((await store.read()).paper.owner.initialized, true);
await Promise.all(Array.from({ length: 10 }, () => store.transaction(async (state: any) => {
  const current = state.paper.owner.counter || 0;
  await new Promise((resolve) => setTimeout(resolve, 1));
  state.paper.owner.counter = current + 1;
})));
assert.equal((await store.read()).paper.owner.counter, 10);
await db.close();
console.log('Pionex validation and PostgreSQL transaction tests passed');

const clientPath = '../src/server/pionex/client.ts';
const authPath = '../src/server/requireTradingOwner.ts';
const { PionexClient } = await import(clientPath);
let requestSeen = false;
const client = new PionexClient({ key: 'synthetic-key', secret: 'synthetic-secret' }, {
  now: () => 1655896754515,
  budget: async () => {},
  fetch: async (url: string, options: RequestInit) => {
    requestSeen = true;
    assert.equal(url, 'https://api.pionex.com/api/v1/trade/order?timestamp=1655896754515');
    assert.equal(options.body, '{"symbol":"BTC_USDT","side":"BUY","type":"MARKET","amount":"100"}');
    const signingInput = 'POST/api/v1/trade/order?timestamp=1655896754515'
      + '{"symbol":"BTC_USDT","side":"BUY","type":"MARKET","amount":"100"}';
    const expected = createHmac('sha256', 'synthetic-secret').update(signingInput).digest('hex');
    assert.equal((options.headers as Record<string, string>)['PIONEX-SIGNATURE'], expected);
    return new Response('{"result":true,"data":{"orderId":11000614011208411}}');
  },
});
const placed = await client.request('POST', '/api/v1/trade/order', {}, {
  symbol: 'BTC_USDT', side: 'BUY', type: 'MARKET', amount: '100',
});
assert.equal(placed.orderId, '11000614011208411');
assert.equal(requestSeen, true);
const rejected = new PionexClient(null, { budget: async () => {}, fetch: async () => {
  throw new Error('must never fetch');
}});
await assert.rejects(rejected.request('POST', '/api/v1/trade/order'), /credentials/i);

const { requireTradingOwner, rejectClientOutboundPreview } = await import(authPath);
const app = express();
app.post('/legacy-outbound', rejectClientOutboundPreview);
app.get('/private', requireTradingOwner({
  owners: ['owner'], origins: ['http://localhost:3000'],
  verify: async (token: string) => {
    if (token === 'valid-owner') return 'owner';
    if (token === 'valid-other') return 'other';
    throw new Error('invalid');
  },
}), (_req, res) => res.json({ ok: true }));
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const address = server.address() as { port: number };
const privateUrl = `http://127.0.0.1:${address.port}/private`;
const forged = await fetch(`http://127.0.0.1:${address.port}/legacy-outbound`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'LIVE', transmitted: true }),
});
assert.equal(forged.status, 410);
assert.equal((await forged.json()).transmitted, false);
assert.equal((await fetch(privateUrl)).status, 401);
assert.equal((await fetch(privateUrl, { headers: { Authorization: 'Bearer bad' } })).status, 401);
assert.equal((await fetch(privateUrl, { headers: { Authorization: 'Bearer valid-other' } })).status, 403);
assert.equal((await fetch(privateUrl, { headers: {
  Authorization: 'Bearer valid-owner', Origin: 'https://untrusted.example',
} })).status, 403);
const authorized = await fetch(privateUrl, { headers: { Authorization: 'Bearer valid-owner' } });
assert.equal(authorized.status, 200);
assert.equal(authorized.headers.get('cache-control'), 'no-store');
await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
console.log('Pionex protocol, lossless IDs, and owner authorization tests passed');

const orderPath = '../src/server/pionex/orderService.ts';
const { OrderService } = await import(orderPath);
const { WalletService } = await import('../src/server/pionex/walletService.ts');
const tradingDb = new PGlite();
await tradingDb.exec(await readFile(new URL('./migrations/001-pionex.sql', import.meta.url), 'utf8'));
const pool = {
  connect: async () => ({ query: (sql: string, args?: unknown[]) => tradingDb.query(sql, args), release() {} }),
};
const tradingStore = new PionexStore(pool);
let now = 1_800_000_000_000;
let privateWrites = 0;
const upstream = new PionexClient(null, {
  now: () => now, budget: async () => {},
  fetch: async (url: string, options: RequestInit) => {
    if (options.method !== 'GET') { privateWrites++; throw new Error('No exchange writes in PAPER'); }
    if (url.includes('/common/symbols')) return Response.json({ result: true, data: { symbols: [{
      symbol: 'BTC_USDT', type: 'SPOT', enable: true, baseCurrency: 'BTC', quoteCurrency: 'USDT',
      basePrecision: 4, quotePrecision: 2, amountPrecision: 2, minTradeSize: '0.0001',
      maxTradeSize: '100', minAmount: '5',
    }] } });
    if (url.includes('/market/depth')) return Response.json({ result: true, data: {
      bids: [['99', '1']], asks: [['100', '1']], updateTime: now,
    } });
    throw new Error('Unexpected endpoint');
  },
});
const wallet = new WalletService(upstream, () => now);
const config = { liveEnabled: false, allowedSymbols: [], maxOrder: '', maxExposure: '', feeBps: '', paperFeeBps: '10' };
const service = new OrderService(tradingStore, wallet, () => config, () => now);
await service.resetPaper('owner', { confirmed: true, balances: { USDT: '1000' } });
const intent = intentSchema.parse(buy);
const preview = await service.preview('owner', intent);
const key = crypto.randomUUID();
const order = await service.submit('owner', { intent, token: preview.token, idempotencyKey: key });
assert.equal(order.status, 'FILLED');
assert.equal(order.filledSize, '1');
assert.equal(order.fills[0].fee, '0.1');
let account = (await tradingStore.read()).paper.owner;
assert.equal(account.balances.USDT.free, '899.9');
assert.equal(account.balances.USDT.frozen, '0');
assert.equal(account.balances.BTC.free, '1');
assert.equal((await service.submit('owner', { intent, token: preview.token, idempotencyKey: key })).id, order.id);
assert.equal((await tradingStore.read()).orders.length, 1);
const secondPreview = await service.preview('owner', intent);
const second = await service.submit('owner', { intent, token: secondPreview.token, idempotencyKey: crypto.randomUUID() });
assert.equal(second.status, 'CANCELLED'); // Same snapshot liquidity cannot be reused.
assert.equal(second.filledSize, '0');
await assert.rejects(service.setMode('owner', 'LIVE'), /LIVE/);
assert.equal(privateWrites, 0);

now += 10_000;
const limit = intentSchema.parse({ mode: 'PAPER', symbol: 'BTC_USDT', side: 'BUY', type: 'LIMIT', size: '1', price: '90' });
const resting = await service.preview('owner', limit);
const restingOrder = await service.submit('owner', { intent: limit, token: resting.token, idempotencyKey: crypto.randomUUID() });
assert.equal(restingOrder.status, 'OPEN');
assert.equal((await tradingStore.read()).paper.owner.balances.USDT.frozen, '90.09');
await service.cancel('owner', restingOrder.id, true);
assert.equal((await tradingStore.read()).paper.owner.balances.USDT.frozen, '0');
const expiring = await service.preview('owner', intent);
now += 31_000;
await assert.rejects(service.submit('owner', { intent, token: expiring.token, idempotencyKey: crypto.randomUUID() }), /expir/i);
const restarted = new OrderService(new PionexStore(pool), wallet, () => config, () => now);
assert.equal((await restarted.list('owner', 'PAPER')).length, 3);
assert.equal((await restarted.status('owner')).mode, 'PAPER');
assert.equal(privateWrites, 0);
let liveWrites = 0;
let uncertain = false;
let exchangeFilled = '0.5';
const liveClient = new PionexClient({ key: 'synthetic', secret: 'synthetic' }, {
  budget: async () => {}, now: () => now,
  fetch: async (url: string, options: RequestInit) => {
    if (options.method === 'POST') {
      liveWrites++;
      if (uncertain) throw new Error('timeout after possible acceptance');
      return Response.json({ result: true, data: { orderId: '11000614011208411' } });
    }
    if (url.includes('/account/balances')) return Response.json({ result: true, data: {
      balances: [{ coin: 'USDT', free: '1000', frozen: '0' }],
    } });
    if (url.includes('/trade/fillsByOrderId')) return Response.json({ result: true, data: {
      fills: (exchangeFilled === '1' ? ['11000614011208412', '11000614011208413'] : ['11000614011208412'])
        .map((id) => ({ id, orderId: '11000614011208411', symbol: 'BTC_USDT', side: 'BUY',
          price: '100', size: '0.5', fee: '0.05', feeCoin: 'USDT', timestamp: now })),
    } });
    if (url.includes('/trade/order')) return Response.json({ result: true, data: {
      orderId: '11000614011208411', symbol: 'BTC_USDT', side: 'BUY', type: 'MARKET',
      status: 'CLOSED', filledSize: exchangeFilled, filledAmount: exchangeFilled === '1' ? '100' : '50', size: '1', amount: '100',
      fee: '0.05', feeCoin: 'USDT',
    } });
    return (upstream as any).options.fetch(url, options);
  },
});
const liveConfig = { ...config, liveEnabled: true, allowedSymbols: ['BTC_USDT'],
  maxOrder: '200', maxExposure: '500', feeBps: '10' };
const live = new OrderService(tradingStore, new WalletService(liveClient, () => now), () => liveConfig, () => now);
await live.setMode('owner', 'LIVE');
const liveIntent = intentSchema.parse({ ...buy, mode: 'LIVE' });
const livePreview = await live.preview('owner', liveIntent);
const liveKey = crypto.randomUUID();
const accepted = await live.submit('owner', { intent: liveIntent, token: livePreview.token, idempotencyKey: liveKey });
assert.equal(accepted.status, 'OPEN'); // Acceptance is not a fill.
assert.equal(accepted.filledSize, '0');
assert.equal(accepted.exchangeOrderId, '11000614011208411');
assert.equal(liveWrites, 1);
await live.submit('owner', { intent: liveIntent, token: livePreview.token, idempotencyKey: liveKey });
assert.equal(liveWrites, 1);
// A final-looking status with only a partial fill must not be called FILLED.
await live.reconcile(accepted.id);
assert.equal((await live.get('owner', accepted.id)).status, 'UNKNOWN');
await assert.rejects(live.preview('owner', liveIntent), /reconcil/i);
await live.setMode('owner', 'PAPER');
assert.equal((await live.status('owner')).mode, 'PAPER');
// A second owner cannot bypass unresolved exposure on the same exchange account.
await assert.rejects(live.setMode('other', 'LIVE'), /reconcil/i);
assert.equal(uncertain, false);
exchangeFilled = '1';
await live.reconcile(accepted.id);
assert.equal((await live.get('owner', accepted.id)).status, 'FILLED');
await live.setMode('owner', 'LIVE');
uncertain = true;
const uncertainPreview = await live.preview('owner', liveIntent);
const uncertainKey = crypto.randomUUID();
const unknownOrder = await live.submit('owner', { intent: liveIntent, token: uncertainPreview.token, idempotencyKey: uncertainKey });
assert.equal(unknownOrder.status, 'UNKNOWN');
assert.equal(liveWrites, 2);
await live.submit('owner', { intent: liveIntent, token: uncertainPreview.token, idempotencyKey: uncertainKey });
assert.equal(liveWrites, 2);
await assert.rejects(live.preview('owner', liveIntent), /reconcil/i);

const cancelClient = new PionexClient({ key: 'synthetic', secret: 'synthetic' }, {
  budget: async () => {},
  fetch: async (_url: string, options: RequestInit) => {
    assert.equal(options.method, 'DELETE');
    assert.equal(options.body, '{"symbol":"BTC_USDT","orderId":11000614011208411}');
    return Response.json({ result: true });
  },
});
await cancelClient.request('DELETE', '/api/v1/trade/order', {}, { symbol: 'BTC_USDT', orderId: 11000614011208411n });

// Removing an owner filter, validation, or the reset confirmation must fail these HTTP checks.
const routesPath = '../src/server/pionex/routes.ts';
const { createPionexRouter } = await import(routesPath);
const api = express();
api.use(express.json());
api.use('/api/pionex', createPionexRouter(service, requireTradingOwner({
  owners: ['owner', 'other'], origins: [],
  verify: async (token: string) => {
    if (['owner', 'other'].includes(token)) return token;
    throw new Error('invalid');
  },
})));
const apiServer = api.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => apiServer.once('listening', resolve));
const apiRoot = `http://127.0.0.1:${(apiServer.address() as { port: number }).port}/api/pionex`;
const apiCall = (route: string, body?: object, owner = 'owner') => fetch(apiRoot + route, {
  method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
assert.equal((await fetch(apiRoot + '/wallet')).status, 401);
assert.equal((await apiCall('/status')).status, 200);
assert.equal((await apiCall('/paper/reset', { balances: { USDT: '1000' } })).status, 400);
assert.equal((await apiCall('/orders/preview', { ...buy, owner: 'other' })).status, 400);
assert.equal((await apiCall(`/orders/${order.id}`, undefined, 'other')).status, 404);
const listed = await (await apiCall('/orders?mode=PAPER')).json();
assert.equal(listed.data.orders.length, 3);
assert.equal((await apiCall('/execution-mode', { mode: 'LIVE', confirmed: true })).status, 409);
assert.equal(privateWrites, 0);
await new Promise<void>((resolve) => apiServer.close(() => resolve()));

// An uninitialized account cannot oversell; a complete preview is single-use even with a fresh key.
await service.resetPaper('poor', { confirmed: true, balances: { USDT: '10' } });
await assert.rejects(service.preview('poor', intent), /Insufficient/);
await assert.rejects(service.preview('poor', { mode: 'PAPER', symbol: 'BTC_USDT', type: 'MARKET', side: 'SELL', size: '1' }), /Insufficient/);
await assert.rejects(service.submit('owner', { intent, token: preview.token, idempotencyKey: crypto.randomUUID() }), /confirmation/i);
await tradingDb.close();
console.log('Pionex paper fills, fee accounting, reservations, restart, and idempotency tests passed');
