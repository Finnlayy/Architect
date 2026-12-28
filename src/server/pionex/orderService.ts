import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DepthQuote, OrderIntent, OrderPreview, OrderRecord, PionexMode, PionexStatus, SpotBalance } from '../../types/pionex';
import { D, activeStatus, decimal, ensure, fingerprint, intentSchema, modeSchema, PionexError, resetSchema, submitSchema } from './contracts';
import type { TradingConfig } from './credentials';
import { accountFor, matchPaper, releasePaper, validateOrder } from './paperBroker';
import type { PionexState, PionexStore } from './store';
import type { WalletService } from './walletService';

const numeric = z.union([z.string().regex(/^\d+(\.\d+)?$/), z.number().nonnegative().finite()])
  .transform((v) => String(v));
const exchangeId = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative().refine(Number.isSafeInteger)])
  .transform((v) => String(v));
const definitiveRejections = new Set([
  'TRADE_INVALID_SYMBOL', 'TRADE_PARAMETER_ERROR', 'TRADE_NOT_ENOUGH_MONEY',
  'TRADE_PRICE_FILTER_DENIED', 'TRADE_SIZE_FILTER_DENIED', 'TRADE_AMOUNT_FILTER_DENIED',
  'TRADE_OPEN_ORDER_EXCEED_LIMIT', 'TRADE_OPERATION_DENIED', 'PERMISSION_DENIED',
  'INVALID_SIGNATURE', 'INVALIE_APIKEY', 'APIKEY_EXPIRED', 'IP_NOT_WHITELISTED',
]);

export class OrderService {
  private modes = new Map<string, { mode: PionexMode; revision: number }>();
  constructor(
    public store: PionexStore, public wallet: WalletService,
    private config: () => TradingConfig, public now: () => number = Date.now,
  ) {}
  private workspace(owner: string) {
    return this.modes.get(owner) || { mode: 'PAPER' as PionexMode, revision: 0 };
  }
  private blockers(): string[] {
    const c = this.config();
    const reasons: string[] = [];
    if (!c.liveEnabled) reasons.push('LIVE is disabled by server configuration (and always in previews).');
    if (!this.wallet.client.configured) reasons.push('Pionex API credentials are missing.');
    if (!c.allowedSymbols.length) reasons.push('Configure an allowed symbol list.');
    if (!decimal.safeParse(c.maxOrder).success || !decimal.safeParse(c.maxExposure).success) reasons.push('Configure positive order/exposure caps.');
    if (!decimal.safeParse(c.feeBps).success || D(c.feeBps || 0).gt(100)) reasons.push('Configure a conservative live fee allowance (0 < bps ≤ 100).');
    return reasons;
  }
  async status(owner: string): Promise<PionexStatus> {
    const storageReady = await this.store.read().then(() => true, () => false);
    const liveBlockers = this.blockers();
    if (!storageReady) liveBlockers.push('PostgreSQL is unavailable or migration is missing.');
    if (!this.wallet.lastVerifiedAt || this.now() - this.wallet.lastVerifiedAt > 15000) liveBlockers.push('Verify authenticated balance reading before arming LIVE.');
    return { configured: this.wallet.client.configured, storageReady, mode: this.workspace(owner).mode,
      lastVerifiedAt: this.wallet.lastVerifiedAt, liveEnabled: liveBlockers.length === 0, liveBlockers };
  }
  private assertNoUnresolved(state: PionexState) {
    ensure(!state.orders.some((o) => o.intent.mode === 'LIVE' && ['UNKNOWN', 'SUBMITTING', 'CANCEL_PENDING'].includes(o.status)),
      'RECONCILIATION_REQUIRED', 'An exchange order needs reconciliation; new LIVE orders are blocked.', 409);
  }
  async setMode(owner: string, rawMode: unknown) {
    const mode = modeSchema.parse(rawMode);
    if (mode === 'LIVE') {
      ensure(!this.blockers().length, 'LIVE_DISABLED', `LIVE unavailable: ${this.blockers().join(' ')}`, 409);
      await this.wallet.balances();
    }
    const current = this.workspace(owner);
    await this.store.transaction((state, audit) => {
      if (mode === 'LIVE') this.assertNoUnresolved(state);
      audit({ owner, type: 'MODE_CHANGED', mode, at: this.now() });
    });
    this.modes.set(owner, { mode, revision: current.revision + 1 });
    return this.status(owner);
  }
  private assertMode(owner: string, intent: OrderIntent) {
    ensure(this.workspace(owner).mode === intent.mode, 'MODE_CHANGED', 'Execution mode changed. Preview again.', 409);
    if (intent.mode === 'LIVE') {
      ensure(!this.blockers().length, 'LIVE_DISABLED', 'LIVE is disabled or its required limits are missing.', 409);
      ensure(this.config().allowedSymbols.includes(intent.symbol), 'SYMBOL_DENIED', 'Pair is not on the LIVE allowlist.', 403);
    }
  }
  async resetPaper(owner: string, input: unknown) {
    const parsed = resetSchema.parse(input);
    await this.store.transaction((state, audit) => {
      for (const order of state.orders.filter((o) => o.owner === owner && o.intent.mode === 'PAPER' && activeStatus(o.status))) {
        order.status = 'CANCELLED'; order.reservation.remaining = '0'; order.updatedAt = this.now();
      }
      state.paper[owner] = { initialized: true, balances: Object.fromEntries(
        Object.entries(parsed.balances).map(([coin, amount]) => [coin, { free: D(amount).toFixed(), frozen: '0' }])) };
      for (const [key, p] of Object.entries(state.previews)) if (p.owner === owner && p.preview.intent.mode === 'PAPER') delete state.previews[key];
      audit({ owner, type: 'PAPER_RESET', balances: parsed.balances, at: this.now() });
    });
    return (await this.store.read()).paper[owner];
  }
  private async inputs(intent: OrderIntent) {
    const rule = await this.wallet.rule(intent.symbol);
    const quote = await this.wallet.quote(intent.symbol);
    const validated = validateOrder(intent, rule, quote, this.now());
    const feeBps = intent.mode === 'LIVE' ? this.config().feeBps : this.config().paperFeeBps;
    ensure(decimal.safeParse(feeBps).success && D(feeBps).lte(100), 'INVALID_FEES', 'Configure simulation/live fees between 0 and 100 bps.');
    const fee = validated.notional.mul(feeBps).div(10000);
    return { rule, quote, ...validated, feeBps, fee,
      coin: intent.side === 'BUY' ? 'USDT' : rule.base,
      reserve: intent.side === 'BUY' ? validated.notional.plus(fee) : D(intent.size!) };
  }
  private async liveBalances(intent: OrderIntent) {
    if (intent.mode === 'PAPER') return null;
    const balances = await this.wallet.balances();
    const at = this.now();
    let exposure = D(0);
    // Conservatively value every non-USDT trading-account holding, not just this ticket.
    for (const asset of balances.filter((b) => b.coin !== 'USDT' && D(b.total).gt(0))) {
      await this.wallet.rule(`${asset.coin}_USDT`);
      const q = await this.wallet.quote(`${asset.coin}_USDT`);
      exposure = exposure.plus(D(asset.total).mul(q.asks[0][0]));
    }
    return { balances, exposure, at };
  }
  private checkFunds(state: PionexState, owner: string, intent: OrderIntent,
    inputs: Awaited<ReturnType<OrderService['inputs']>>, live: Awaited<ReturnType<OrderService['liveBalances']>>) {
    let available = D(0);
    if (intent.mode === 'PAPER') available = D(accountFor(state, owner).balances[inputs.coin]?.free || '0');
    else {
      this.assertNoUnresolved(state);
      ensure(live && this.now() - live.at <= 15000, 'STALE_BALANCE', 'LIVE balance snapshot expired.', 409);
      // Conservative: do not permit a second live order until the first has a terminal, reconciled state.
      // This avoids counting an exchange-frozen reservation twice and prevents stale balance overspend.
      ensure(!state.orders.some((o) => o.intent.mode === 'LIVE' && activeStatus(o.status)),
        'LIVE_ORDER_PENDING', 'Wait for the active LIVE order to finish or cancel and reconcile it.', 409);
      available = D(live.balances.find((b) => b.coin === inputs.coin)?.free || '0');
      ensure(inputs.notional.lte(this.config().maxOrder), 'ORDER_CAP', 'Order exceeds the configured LIVE cap.', 409);
      if (intent.side === 'BUY') ensure(live.exposure.plus(inputs.notional).lte(this.config().maxExposure),
        'EXPOSURE_CAP', 'Order exceeds the configured account exposure cap.', 409);
    }
    ensure(available.gte(inputs.reserve), 'INSUFFICIENT_FUNDS', `Insufficient available ${inputs.coin}, including fee allowance.`, 409);
    return available;
  }
  async preview(owner: string, rawIntent: unknown): Promise<OrderPreview> {
    const intent = intentSchema.parse(rawIntent) as OrderIntent;
    this.assertMode(owner, intent);
    const live = await this.liveBalances(intent);
    const inputs = await this.inputs(intent);
    return this.store.transaction((state) => {
      this.assertMode(owner, intent);
      const available = this.checkFunds(state, owner, intent, inputs, live);
      const preview: OrderPreview = { token: randomUUID(), expiresAt: this.now() + 30000, intent,
        estimatedPrice: inputs.price.toFixed(), estimatedNotional: inputs.notional.toFixed(),
        estimatedFee: inputs.fee.toFixed(), feeBps: inputs.feeBps, available: available.toFixed(),
        warning: intent.mode === 'PAPER' ? 'Virtual funds only. Depth/queue simulation is approximate.'
          : 'REAL FUNDS. Market price/slippage and fees are estimates, not guaranteed execution bounds.' };
      for (const [key, p] of Object.entries(state.previews)) if (p.preview.expiresAt < this.now()) delete state.previews[key];
      state.previews[preview.token] = { owner, preview, fingerprint: fingerprint(intent), revision: this.workspace(owner).revision };
      return preview;
    });
  }
  async submit(owner: string, rawInput: unknown): Promise<OrderRecord> {
    const input = submitSchema.parse(rawInput);
    const intent = input.intent as OrderIntent;
    // Check idempotency before expiration/mode checks: a retry never creates a replacement.
    const existing = (await this.store.read()).orders.find((o) => o.owner === owner
      && o.intent.mode === intent.mode && o.idempotencyKey === input.idempotencyKey);
    if (existing) {
      ensure(fingerprint(existing.intent) === fingerprint(intent), 'IDEMPOTENCY_CONFLICT', 'Idempotency key was used for another order.', 409);
      return existing;
    }
    this.assertMode(owner, intent);
    const live = await this.liveBalances(intent);
    const inputs = await this.inputs(intent);
    let created = false;
    const order = await this.store.transaction((state, audit) => {
      const duplicate = state.orders.find((o) => o.owner === owner && o.intent.mode === intent.mode && o.idempotencyKey === input.idempotencyKey);
      if (duplicate) {
        ensure(fingerprint(duplicate.intent) === fingerprint(intent), 'IDEMPOTENCY_CONFLICT', 'Idempotency key conflict.', 409);
        return duplicate;
      }
      this.assertMode(owner, intent);
      const stored = state.previews[input.token];
      ensure(stored && stored.owner === owner && !stored.used && stored.fingerprint === fingerprint(intent),
        'CONFIRMATION_REQUIRED', 'A fresh confirmation for this exact order is required.', 409);
      ensure(stored.preview.expiresAt >= this.now(), 'PREVIEW_EXPIRED', 'Order preview expired. Preview again.', 409);
      ensure(stored.revision === this.workspace(owner).revision, 'MODE_CHANGED', 'Mode changed since preview.', 409);
      // Fees/market estimates may change after preview: never increase the confirmed spend.
      ensure(inputs.notional.lte(stored.preview.estimatedNotional)
        && inputs.fee.lte(stored.preview.estimatedFee), 'QUOTE_CHANGED', 'Estimated spend/fee increased. Preview again.', 409);
      this.checkFunds(state, owner, intent, inputs, live);
      const order: OrderRecord = { id: randomUUID(), owner, clientOrderId: `omega-${randomUUID()}`,
        idempotencyKey: input.idempotencyKey, intent, status: intent.mode === 'PAPER' ? 'OPEN' : 'SUBMITTING',
        createdAt: this.now(), updatedAt: this.now(), filledSize: '0', filledAmount: '0', fills: [],
        reservation: { coin: inputs.coin, remaining: inputs.reserve.toFixed() }, feeBps: inputs.feeBps };
      stored.used = true;
      state.orders.push(order);
      if (intent.mode === 'PAPER') {
        const b = accountFor(state, owner).balances[inputs.coin];
        b.free = D(b.free).minus(inputs.reserve).toFixed();
        b.frozen = D(b.frozen).plus(inputs.reserve).toFixed();
        matchPaper(state, order, inputs.quote, inputs.rule, this.now());
      }
      audit({ type: 'ORDER_CREATED', owner, order, at: this.now() });
      created = true;
      return order;
    });
    // Intent is committed before any private exchange write. Never retry this write.
    if (created && intent.mode === 'LIVE') {
      try {
        const result = await this.wallet.client.request('POST', '/api/v1/trade/order', {}, {
          symbol: intent.symbol, side: intent.side, type: intent.type, clientOrderId: order.clientOrderId,
          ...(intent.amount ? { amount: intent.amount } : { size: intent.size }),
          ...(intent.price ? { price: intent.price } : {}), ...(intent.IOC ? { IOC: true } : {}),
        }, () => {
          this.assertMode(owner, intent);
          ensure(this.now() - inputs.quote.timestamp <= 5000 && live && this.now() - live.at <= 15000,
            'PRE_DISPATCH_EXPIRED', 'Quote/balance expired before dispatch; reconcile this intent.', 409);
        });
        const id = exchangeId.parse(result.orderId);
        await this.update(order.id, (o) => { o.exchangeOrderId = id; o.status = 'OPEN'; });
      } catch (err) {
        const rejected = err instanceof PionexError && definitiveRejections.has(err.code);
        await this.update(order.id, (o) => {
          o.status = rejected ? 'REJECTED' : 'UNKNOWN';
          o.error = err instanceof PionexError ? err.message : 'Exchange result is unknown; reconciliation required.';
          if (rejected) o.reservation.remaining = '0';
        });
      }
    }
    return this.get(owner, order.id);
  }
  private update(id: string, fn: (order: OrderRecord) => void) {
    return this.store.transaction((state, audit) => {
      const order = state.orders.find((o) => o.id === id);
      ensure(order, 'ORDER_NOT_FOUND', 'Order not found.', 404);
      fn(order); order.updatedAt = this.now();
      audit({ type: 'ORDER_UPDATED', id, owner: order.owner, order, at: this.now() });
      return order;
    });
  }
  async list(owner: string, mode: PionexMode, symbol?: string): Promise<OrderRecord[]> {
    return (await this.store.read()).orders.filter((o) => o.owner === owner && o.intent.mode === mode
      && (!symbol || o.intent.symbol === symbol)).reverse();
  }
  async get(owner: string, id: string): Promise<OrderRecord> {
    const order = (await this.store.read()).orders.find((o) => o.id === id && o.owner === owner);
    ensure(order, 'ORDER_NOT_FOUND', 'Order not found.', 404);
    return order;
  }
  async cancel(owner: string, id: string, confirmed: boolean): Promise<OrderRecord> {
    ensure(confirmed === true, 'CONFIRMATION_REQUIRED', 'Confirm cancellation of this exact order.');
    const order = await this.get(owner, id);
    if (!activeStatus(order.status)) return order;
    if (order.intent.mode === 'PAPER') {
      return this.store.transaction((state, audit) => {
        const found = state.orders.find((o) => o.id === id && o.owner === owner)!;
        if (activeStatus(found.status)) {
          releasePaper(accountFor(state, owner), found); found.status = 'CANCELLED'; found.updatedAt = this.now();
          audit({ owner, type: 'PAPER_CANCELLED', id, at: this.now() });
        }
        return found;
      });
    }
    ensure(order.exchangeOrderId, 'RECONCILIATION_REQUIRED', 'Resolve the exchange order ID before cancelling.', 409);
    await this.update(id, (o) => { o.status = 'CANCEL_PENDING'; });
    try {
      await this.wallet.client.request('DELETE', '/api/v1/trade/order', {},
        { symbol: order.intent.symbol, orderId: BigInt(order.exchangeOrderId) });
      await this.update(id, (o) => { o.cancelAcknowledged = true; });
    } catch {
      await this.update(id, (o) => { o.error = 'Cancellation result uncertain. Waiting for exchange reconciliation.'; });
    }
    await this.reconcile(id);
    return this.get(owner, id);
  }
  async reconcile(id: string): Promise<void> {
    const order = (await this.store.read()).orders.find((o) => o.id === id);
    if (!order || !activeStatus(order.status)) return;
    if (order.intent.mode === 'PAPER') {
      const rule = await this.wallet.rule(order.intent.symbol);
      const quote = await this.wallet.quote(order.intent.symbol);
      await this.store.transaction((state, audit) => {
        const found = state.orders.find((o) => o.id === id)!;
        const old = `${found.status}:${found.filledSize}`;
        matchPaper(state, found, quote, rule, this.now());
        if (`${found.status}:${found.filledSize}` !== old) audit({ type: 'PAPER_MATCHED', id, owner: found.owner, order: found, at: this.now() });
      });
      return;
    }
    // A recently SUBMITTING order may still be in-flight in the HTTP handler.
    if (order.status === 'SUBMITTING' && this.now() - order.updatedAt < 15000) return;
    const result = await this.wallet.client.request('GET',
      order.exchangeOrderId ? '/api/v1/trade/order' : '/api/v1/trade/orderByClientOrderId',
      { symbol: order.intent.symbol, ...(order.exchangeOrderId ? { orderId: order.exchangeOrderId } : { clientOrderId: order.clientOrderId }) });
    const parsed = z.object({
      orderId: exchangeId, symbol: z.string(), side: z.string(), type: z.string(),
      status: z.enum(['OPEN', 'CLOSED']), filledSize: numeric, filledAmount: numeric,
    }).parse(result);
    ensure(parsed.symbol === order.intent.symbol && parsed.side === order.intent.side && parsed.type === order.intent.type,
      'RECONCILIATION_MISMATCH', 'Exchange order identity does not match the stored intent.', 502);
    // Fetch/validate all fill pages before committing a terminal status. A failed fill read
    // must leave reconciliation active rather than permanently lose fees/trades.
    const schema = z.object({ fills: z.array(z.object({
      id: exchangeId, orderId: exchangeId, symbol: z.string(), side: z.string(),
      price: numeric, size: numeric, fee: numeric,
      feeCoin: z.string().max(30), timestamp: z.coerce.number().finite(),
    })) });
    const fills: z.infer<typeof schema>['fills'] = [];
    let fromId: string | undefined;
    for (let page = 0; page < 10; page++) {
      const data = await this.wallet.client.request('GET', '/api/v1/trade/fillsByOrderId',
        { symbol: order.intent.symbol, orderId: parsed.orderId, ...(fromId ? { fromId } : {}) });
      const batch = schema.parse(data).fills;
      for (const fill of batch) {
        ensure(fill.orderId === parsed.orderId && fill.symbol === order.intent.symbol && fill.side === order.intent.side,
          'FILL_IDENTITY_MISMATCH', 'Exchange fill identity mismatch; reconciliation remains required.', 502);
        if (!fills.some((f) => f.id === fill.id)) fills.push(fill);
      }
      if (batch.length < 100) break;
      const next = batch.at(-1)!.id;
      ensure(next !== fromId && page < 9, 'FILL_PAGINATION_INCOMPLETE', 'Fill history needs further reconciliation.', 502);
      fromId = next;
    }
    await this.update(id, (o) => {
      o.exchangeOrderId = parsed.orderId;
      if (D(parsed.filledSize).lt(o.filledSize) || D(parsed.filledAmount).lt(o.filledAmount)) return;
      o.filledSize = parsed.filledSize;
      o.filledAmount = parsed.filledAmount;
      for (const fill of fills) if (!o.fills.some((f) => f.id === fill.id)) o.fills.push({
        id: fill.id, price: fill.price, size: fill.size, fee: fill.fee, feeCoin: fill.feeCoin, timestamp: fill.timestamp,
      });
      const fillTotal = o.fills.reduce((sum, f) => sum.plus(f.size), D(0));
      const complete = o.intent.size ? D(o.filledSize).gte(o.intent.size)
        : D(o.filledAmount).gte(o.intent.amount!);
      o.status = parsed.status === 'OPEN'
        ? (D(o.filledSize).gt(0) ? 'PARTIALLY_FILLED' : 'OPEN')
        : !fillTotal.eq(o.filledSize) ? 'UNKNOWN'
          : complete ? 'FILLED' : o.cancelAcknowledged ? 'CANCELLED' : 'UNKNOWN';
      if (!activeStatus(o.status)) { o.reservation.remaining = '0'; o.error = undefined; }
    });
  }
}
