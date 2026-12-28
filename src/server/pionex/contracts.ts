import { z } from 'zod';
import Decimal from 'decimal.js';
import type { OrderIntent } from '../../types/pionex';

Decimal.set({ precision: 40, rounding: Decimal.ROUND_DOWN });
export const D = (value: Decimal.Value) => new Decimal(value);
export class PionexError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
export function ensure(condition: unknown, code: string, message: string, status = 400): asserts condition {
  if (!condition) throw new PionexError(code, message, status);
}
export const decimal = z.string().max(50).regex(/^(0|[1-9]\d*)(\.\d+)?$/)
  .refine((value) => {
    try { return D(value).gt(0) && D(value).lte('1000000000000000000'); }
    catch { return false; }
  }, 'Positive decimal required');
export const symbolSchema = z.string().regex(/^[A-Z0-9]{2,20}_USDT$/);
export const modeSchema = z.enum(['PAPER', 'LIVE']);
export const intentSchema = z.object({
  mode: modeSchema,
  symbol: symbolSchema,
  side: z.enum(['BUY', 'SELL']),
  type: z.enum(['MARKET', 'LIMIT']),
  amount: decimal.optional(),
  size: decimal.optional(),
  price: decimal.optional(),
  IOC: z.boolean().optional(),
}).strict().superRefine((v, ctx) => {
  const marketBuy = v.type === 'MARKET' && v.side === 'BUY';
  if (marketBuy ? (!v.amount || !!v.size || !!v.price) : (!v.size || !!v.amount)) {
    ctx.addIssue({ code: 'custom', message: 'MARKET BUY requires amount only; other orders require size' });
  }
  if ((v.type === 'LIMIT' && !v.price) || (v.type === 'MARKET' && (v.price || v.IOC))) {
    ctx.addIssue({ code: 'custom', message: 'Only LIMIT accepts price/IOC and requires price' });
  }
});
export const resetSchema = z.object({
  confirmed: z.literal(true),
  balances: z.record(z.string().regex(/^[A-Z0-9]{2,20}$/), decimal).refine(
    (v) => Object.keys(v).length > 0 && Object.keys(v).length <= 30, 'Provide 1–30 virtual coin balances'),
}).strict();
export const submitSchema = z.object({
  intent: intentSchema,
  token: z.string().uuid(),
  idempotencyKey: z.string().uuid(),
}).strict();
export const fingerprint = (v: OrderIntent) => JSON.stringify([
  v.mode, v.symbol, v.side, v.type, v.amount ?? null, v.size ?? null, v.price ?? null, !!v.IOC,
]);
export const activeStatus = (s: string) =>
  ['SUBMITTING', 'OPEN', 'PARTIALLY_FILLED', 'CANCEL_PENDING', 'UNKNOWN'].includes(s);
