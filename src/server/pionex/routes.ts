import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z, ZodError } from 'zod';
import { D, ensure, modeSchema, PionexError, symbolSchema } from './contracts';
import type { OrderService } from './orderService';

export function createPionexRouter(service: OrderService, authorize: RequestHandler): Router {
  const router = Router();
  router.use(authorize);
  const owner = (res: Response): string => res.locals.tradingOwner;
  const route = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => async (req, res) => {
    try { res.json({ ok: true, data: await fn(req, res) }); }
    catch (err) {
      const error = err instanceof PionexError ? err
        : err instanceof ZodError ? new PionexError('INVALID_INPUT', 'Invalid request fields, decimal values, or upstream data.')
          : new PionexError('PIONEX_UNAVAILABLE', 'Pionex operation unavailable. No replacement order was submitted.', 503);
      // No raw error, credential, upstream body, SQL, or request-header logging.
      console.warn(`[Pionex] ${error.code}`);
      res.status(error.status).json({ ok: false, error: { code: error.code, message: error.message } });
    }
  };
  router.get('/status', route(async (_req, res) => service.status(owner(res))));
  router.post('/connection/verify', route(async (req) => {
    z.object({}).strict().parse(req.body || {});
    await service.wallet.balances();
    return { readVerified: true, tradingPermission: 'not_probed', lastVerifiedAt: service.wallet.lastVerifiedAt };
  }));
  router.get('/wallet', route(async () => service.wallet.wallet()));
  router.get('/symbols', route(async () => service.wallet.symbols()));
  router.get('/quote', route(async (req) => service.wallet.quote(symbolSchema.parse(req.query.symbol))));
  router.post('/execution-mode', route(async (req, res) => {
    const input = z.object({ mode: modeSchema, confirmed: z.literal(true) }).strict().parse(req.body);
    return service.setMode(owner(res), input.mode);
  }));
  router.post('/orders/preview', route(async (req, res) => service.preview(owner(res), req.body)));
  router.post('/orders', route(async (req, res) => service.submit(owner(res), req.body)));
  router.get('/orders', route(async (req, res) => {
    const query = z.object({
      mode: modeSchema, symbol: symbolSchema.optional(), cursor: z.string().uuid().optional(),
    }).strict().parse(req.query);
    const orders = await service.list(owner(res), query.mode, query.symbol);
    const start = query.cursor ? orders.findIndex((o) => o.id === query.cursor) + 1 : 0;
    ensure(!query.cursor || start > 0, 'INVALID_CURSOR', 'Unknown order cursor.');
    const page = orders.slice(start, start + 50);
    return { orders: page, nextCursor: start + 50 < orders.length ? page.at(-1)?.id : null };
  }));
  router.get('/orders/:id', route(async (req, res) => service.get(owner(res), z.string().uuid().parse(req.params.id))));
  router.get('/orders/:id/fills', route(async (req, res) =>
    (await service.get(owner(res), z.string().uuid().parse(req.params.id))).fills));
  router.post('/orders/:id/cancel', route(async (req, res) => {
    z.object({ confirmed: z.literal(true) }).strict().parse(req.body);
    return service.cancel(owner(res), z.string().uuid().parse(req.params.id), true);
  }));
  router.get('/paper/account', route(async (_req, res) => {
    const account = (await service.store.read()).paper[owner(res)] || null;
    if (!account) return { account: null, navUsdt: null, unpriced: [] };
    let nav = D(0);
    const unpriced: string[] = [];
    for (const [coin, b] of Object.entries(account.balances)) {
      const total = D(b.free).plus(b.frozen);
      if (!total.gt(0)) continue;
      if (coin === 'USDT') nav = nav.plus(total);
      else {
        try { nav = nav.plus(total.mul((await service.wallet.quote(`${coin}_USDT`)).bids[0][0])); }
        catch { unpriced.push(coin); }
      }
    }
    return { account, navUsdt: unpriced.length ? null : nav.toFixed(), unpriced };
  }));
  router.post('/paper/reset', route(async (req, res) => service.resetPaper(owner(res), req.body)));
  // Read-only exchange history is separate from this application's owned/cancellable orders.
  router.get('/exchange/orders', route(async (req) => {
    const input = z.object({ symbol: symbolSchema, state: z.enum(['open', 'all']),
      startTime: z.string().regex(/^\d{13}$/).optional(), endTime: z.string().regex(/^\d{13}$/).optional(),
    }).strict().parse(req.query);
    const result = await service.wallet.client.request('GET',
      input.state === 'open' ? '/api/v1/trade/openOrders' : '/api/v1/trade/allOrders',
      { symbol: input.symbol, ...(input.state === 'all' ? {
        limit: '100', ...(input.startTime ? { startTime: input.startTime } : {}),
        ...(input.endTime ? { endTime: input.endTime } : {}),
      } : {}) });
    const value = z.union([z.string(), z.number().finite()]).transform(String);
    return z.object({ orders: z.array(z.object({
      orderId: value, symbol: z.string(), type: z.string(), side: z.string(), status: z.string(),
      filledSize: value, filledAmount: value, price: value.optional(), size: value.optional(),
    })) }).parse(result);
  }));
  return router;
}
