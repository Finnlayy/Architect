import { z } from 'zod';
import { D, ensure, PionexError, symbolSchema } from './contracts';
import type { DepthQuote, ReadResult, SpotBalance, SymbolRule, WalletOverview, WalletResponse } from '../../types/pionex';
import type { PionexClient } from './client';

const nonnegative = z.string().max(80).regex(/^\d+(\.\d+)?$/);
const balanceSchema = z.object({ balances: z.array(z.object({
  coin: z.string().regex(/^[A-Z0-9]{1,30}$/), free: nonnegative, frozen: nonnegative,
})) });
const groupSchema = z.object({ title: z.string().max(100), totalInUsdt: nonnegative });
const overviewSchema = z.object({
  totalInUsdt: nonnegative, totalInBtc: nonnegative,
  botAccount: z.object({ totalInUsdt: nonnegative, detail: z.array(groupSchema).optional() }).optional(),
  traderAccount: groupSchema.optional(),
});
export class WalletService {
  lastVerifiedAt: number | null = null;
  constructor(public client: PionexClient, private now: () => number = Date.now) {}
  async balances(): Promise<SpotBalance[]> {
    const parsed = balanceSchema.parse(await this.client.request('GET', '/api/v1/account/balances'));
    this.lastVerifiedAt = this.now();
    return parsed.balances.map((b) => ({ ...b, total: D(b.free).plus(b.frozen).toFixed() }));
  }
  async overview(): Promise<WalletOverview> {
    const parsed = overviewSchema.parse(await this.client.request('GET', '/api/v1/wallet/balancesFull'));
    const groups = parsed.botAccount?.detail?.length ? parsed.botAccount.detail
      : parsed.botAccount ? [{ title: 'Bot / spot account', totalInUsdt: parsed.botAccount.totalInUsdt }] : [];
    return { totalInUsdt: parsed.totalInUsdt, totalInBtc: parsed.totalInBtc,
      groups: [...groups, ...(parsed.traderAccount ? [parsed.traderAccount] : [])] };
  }
  async wallet(): Promise<WalletResponse> {
    const capture = async <T>(fn: () => Promise<T>): Promise<ReadResult<T>> => {
      try { return { data: await fn(), fetchedAt: this.now() }; }
      catch (err) { return { data: null, fetchedAt: null, error: err instanceof PionexError ? err.message : 'Unexpected Pionex data format.' }; }
    };
    const [overview, spot] = await Promise.all([
      capture(() => this.overview()), capture(() => this.balances()),
    ]);
    return { overview, spot };
  }
  private cachedRules: { fetchedAt: number; rules: SymbolRule[] } | null = null;
  async symbols(): Promise<SymbolRule[]> {
    if (this.cachedRules && this.now() - this.cachedRules.fetchedAt < 60_000) return this.cachedRules.rules;
    const precision = z.coerce.number().int().min(0).max(18);
    const schema = z.object({ symbols: z.array(z.object({
      symbol: z.string(), type: z.string(), enable: z.boolean(), baseCurrency: z.string(),
      quoteCurrency: z.string(), basePrecision: precision, quotePrecision: precision,
      amountPrecision: precision, minTradeSize: nonnegative, maxTradeSize: nonnegative.optional(),
      minAmount: nonnegative.optional(), minNotional: nonnegative.optional(),
    })) });
    const data = schema.parse(await this.client.request('GET', '/api/v1/common/symbols', { type: 'SPOT' }));
    const rules: SymbolRule[] = data.symbols.filter((r) => r.enable && r.type === 'SPOT'
      && r.quoteCurrency === 'USDT' && symbolSchema.safeParse(r.symbol).success)
      .map((r) => ({ symbol: r.symbol, base: r.baseCurrency, quote: 'USDT',
        basePrecision: r.basePrecision, quotePrecision: r.quotePrecision, amountPrecision: r.amountPrecision,
        minSize: r.minTradeSize, maxSize: r.maxTradeSize && D(r.maxTradeSize).gt(0) ? r.maxTradeSize : null,
        minAmount: r.minAmount || r.minNotional || '0',
      }));
    this.cachedRules = { fetchedAt: this.now(), rules };
    return rules;
  }
  async rule(symbol: string): Promise<SymbolRule> {
    const rule = (await this.symbols()).find((r) => r.symbol === symbol);
    ensure(rule, 'UNSUPPORTED_SYMBOL', 'Select an enabled Pionex USDT spot pair.');
    return rule;
  }
  async quote(symbol: string): Promise<DepthQuote> {
    symbolSchema.parse(symbol);
    const levels = z.array(z.tuple([nonnegative, nonnegative])).max(100);
    const data = z.object({ bids: levels, asks: levels, updateTime: z.coerce.number().finite() })
      .parse(await this.client.request('GET', '/api/v1/market/depth', { symbol, limit: '20' }));
    ensure(this.now() - data.updateTime <= 5000 && data.updateTime <= this.now() + 1000,
      'STALE_QUOTE', 'Pionex order book is stale. Retry after prices recover.', 409);
    ensure(data.bids.length && data.asks.length
      && [...data.bids, ...data.asks].every(([p, s]) => D(p).gt(0) && D(s).gt(0)),
    'EMPTY_BOOK', 'No executable Pionex order book is available.', 409);
    return { symbol, timestamp: data.updateTime,
      bids: data.bids.map(([price, size]): [string, string] => [price, size]),
      asks: data.asks.map(([price, size]): [string, string] => [price, size]),
    };
  }
}
