import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import type { DepthQuote, OrderIntent, OrderRecord, PaperAccount, SymbolRule } from '../../types/pionex';
import { D, ensure } from './contracts';
import type { PionexState } from './store';

export function validateOrder(intent: OrderIntent, rule: SymbolRule, quote: DepthQuote, now: number) {
  ensure(now - quote.timestamp <= 5000 && quote.timestamp <= now + 1000,
    'STALE_QUOTE', 'Pionex quote is stale.', 409);
  const price = D(intent.price || (intent.side === 'BUY' ? quote.asks[0][0] : quote.bids[0][0]));
  const notional = intent.amount ? D(intent.amount) : D(intent.size!).mul(price);
  for (const [value, precision, name] of [
    [intent.size, rule.basePrecision, 'size'], [intent.price, rule.quotePrecision, 'price'],
    [intent.amount, rule.amountPrecision, 'amount'],
  ] as const) if (value) ensure(D(value).decimalPlaces() <= precision, 'PRECISION', `${name} exceeds the pair precision.`);
  if (intent.size) {
    ensure(D(intent.size).gte(rule.minSize) && (!rule.maxSize || D(intent.size).lte(rule.maxSize)),
      'SIZE_FILTER', 'Quantity is outside the pair limits.');
  }
  ensure(notional.gte(rule.minAmount), 'MIN_NOTIONAL', `Minimum order value is ${rule.minAmount} USDT.`);
  // Protect against accidental fat-finger limits; never silently move an order price.
  const market = D(intent.side === 'BUY' ? quote.asks[0][0] : quote.bids[0][0]);
  ensure(price.div(market).minus(1).abs().lte('0.2'), 'PRICE_DEVIATION', 'Limit price differs by more than 20% from the book.');
  return { price, notional };
}
export function accountFor(state: PionexState, owner: string): PaperAccount {
  const account = state.paper[owner];
  ensure(account?.initialized, 'PAPER_NOT_INITIALIZED', 'Initialize virtual PAPER balances first.', 409);
  return account;
}
function balance(account: PaperAccount, coin: string) {
  return account.balances[coin] ||= { free: '0', frozen: '0' };
}
export function releasePaper(account: PaperAccount, order: OrderRecord): void {
  const remaining = D(order.reservation.remaining);
  const b = balance(account, order.reservation.coin);
  ensure(D(b.frozen).gte(remaining), 'LEDGER_INVARIANT', 'Paper reservation mismatch; order blocked.', 503);
  b.frozen = D(b.frozen).minus(remaining).toFixed();
  b.free = D(b.free).plus(remaining).toFixed();
  order.reservation.remaining = '0';
}
export function matchPaper(
  state: PionexState, order: OrderRecord, quote: DepthQuote, rule: SymbolRule, now: number,
): void {
  ensure(order.intent.mode === 'PAPER', 'WRONG_BROKER', 'Only paper orders can reach the simulator.');
  if (!['OPEN', 'PARTIALLY_FILLED'].includes(order.status)) return;
  ensure(now - quote.timestamp <= 5000 && quote.timestamp <= now + 1000, 'STALE_QUOTE', 'Paper matching paused: stale quote.', 409);
  const account = accountFor(state, order.owner);
  const intent = order.intent;
  let liquidity = state.liquidity[intent.symbol];
  if (!liquidity || quote.timestamp > liquidity.timestamp) {
    liquidity = state.liquidity[intent.symbol] = { timestamp: quote.timestamp, used: {} };
  }
  if (quote.timestamp < liquidity.timestamp) return;
  const feeRate = D(order.feeBps).div(10000);
  const levels = intent.side === 'BUY' ? quote.asks : quote.bids;
  for (const [rawPrice, rawSize] of levels) {
    const price = D(rawPrice);
    if (intent.type === 'LIMIT' && (intent.side === 'BUY' ? price.gt(intent.price!) : price.lt(intent.price!))) continue;
    const key = `${intent.side}:${rawPrice}`;
    const available = Decimal.max(0, D(rawSize).minus(liquidity.used[key] || '0'));
    const remaining = intent.amount
      ? Decimal.max(0, D(intent.amount).minus(order.filledAmount)).div(price)
      : Decimal.max(0, D(intent.size!).minus(order.filledSize));
    const size = Decimal.min(available, remaining).toDecimalPlaces(rule.basePrecision, Decimal.ROUND_DOWN);
    if (!size.gt(0)) continue;
    const cost = size.mul(price);
    const fee = cost.mul(feeRate);
    const debit = intent.side === 'BUY' ? cost.plus(fee) : size;
    ensure(debit.lte(order.reservation.remaining), 'LEDGER_INVARIANT', 'Paper fill exceeds reserved balance.', 503);
    const reserved = balance(account, order.reservation.coin);
    reserved.frozen = D(reserved.frozen).minus(debit).toFixed();
    order.reservation.remaining = D(order.reservation.remaining).minus(debit).toFixed();
    const received = balance(account, intent.side === 'BUY' ? rule.base : 'USDT');
    received.free = D(received.free).plus(intent.side === 'BUY' ? size : cost.minus(fee)).toFixed();
    order.filledSize = D(order.filledSize).plus(size).toFixed();
    order.filledAmount = D(order.filledAmount).plus(cost).toFixed();
    order.fills.push({ id: `paper-fill-${randomUUID()}`, price: price.toFixed(), size: size.toFixed(),
      fee: fee.toFixed(), feeCoin: 'USDT', timestamp: now });
    liquidity.used[key] = D(liquidity.used[key] || '0').plus(size).toFixed();
  }
  const done = intent.amount
    ? D(intent.amount).minus(order.filledAmount).lt(D(10).pow(-rule.basePrecision).mul(quote.asks[0][0]))
    : D(order.filledSize).gte(intent.size!);
  order.status = done ? 'FILLED' : intent.type === 'MARKET' || intent.IOC ? 'CANCELLED'
    : D(order.filledSize).gt(0) ? 'PARTIALLY_FILLED' : 'OPEN';
  if (order.status === 'FILLED' || order.status === 'CANCELLED') releasePaper(account, order);
  order.updatedAt = now;
}
