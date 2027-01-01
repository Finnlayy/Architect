import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { getPineLiveSession } from '../../pineLive.ts';
import {
  getOrCreateStrategyPaperBook,
  listAllStrategyPaperBooks,
  paperStoreProblem,
  type PaperScaleOrder,
  type StrategyPaperBook,
} from '../../redisPaperLake.ts';
import { mirrorBookToCliLedger, pushJournalEntry, resolveStrategyIdInput } from '../kraken-cli/cliState.ts';
import { requireLivePrice } from '../market-data/marketState.ts';
import {
  closePaperPosition,
  guardPrice,
  increasePaperPosition,
  isBracketHit,
  paperExecutionBridge,
  syncStrategyBookWithMarket,
} from './paperExecutionEngine.ts';

const MAX_ORDERS_PER_POSITION = 20;

const sideOf = (pos: StrategyPaperBook['positions'][number]): 'LONG' | 'SHORT' =>
  pos.side === 'SHORT' || pos.type === 'sell' ? 'SHORT' : 'LONG';

/** Increases or reduces the position at `price`. Returns the reason when that is not possible. */
function fillScaleOrder(
  book: StrategyPaperBook,
  pos: StrategyPaperBook['positions'][number],
  order: Pick<PaperScaleOrder, 'action' | 'vol'>,
  price: number
): string {
  const txid = `PAPER-SCALE-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
  const side = sideOf(pos);
  let fill: { vol: number; cost: number; fee: number };
  if (order.action === 'increase') {
    const result = increasePaperPosition(book, pos, order.vol, price, txid);
    if (typeof result === 'string') return result;
    fill = result;
  } else {
    fill = closePaperPosition(book, pos, Math.min(order.vol, pos.vol), price, txid, 'REDUZIERT');
  }
  const verb = order.action === 'increase' ? 'vergrößert' : 'reduziert';
  const isBuy = (order.action === 'increase') === (side === 'LONG');
  paperExecutionBridge.totalOrdersBridged++;
  paperExecutionBridge.totalVolumeBridgedUsd += fill.cost;
  paperExecutionBridge.lastExecution = {
    txid,
    signalId: `SCALE-${order.action.toUpperCase()}`,
    symbol: pos.pair,
    side: isBuy ? 'buy' : 'sell',
    vol: fill.vol,
    price,
    cost: fill.cost,
    fee: fill.fee,
    executedAt: new Date().toISOString(),
    route: 'POSITION_SCALE',
  };
  pushJournalEntry({
    id: `JRN-${txid}`,
    timestamp: Date.now(),
    text: `[PAPER BOOK: ${book.strategyId}] ${side} ${pos.pair} ${verb}: ${fill.vol} @ $${price}`,
    txid,
  });
  return '';
}

/** Fills the waiting increase and reduce orders whose price has been reached. */
export function runPaperScaleOrders(): void {
  if (!paperExecutionBridge.enabled || paperStoreProblem()) return;
  for (const book of listAllStrategyPaperBooks()) {
    if (!book.openOrders?.length || getPineLiveSession(book.strategyId)?.running) continue;
    let changed = false;
    for (const order of [...book.openOrders]) {
      const pos = book.positions.find((p) => p.pair === order.pair && sideOf(p) === order.side);
      if (!pos) {
        book.openOrders = book.openOrders.filter((o) => o !== order);
        changed = true;
        continue;
      }
      const price = guardPrice(order.pair);
      // While stop or target is being hit, the position is about to close
      if (order.problem || price <= 0 || isBracketHit(book, pos)) continue;
      if (order.trigger === 'above' ? price < order.price : price > order.price) continue;

      const problem = fillScaleOrder(book, pos, order, price);
      if (problem) book.openOrders = book.openOrders.map((o) => (o === order ? { ...o, problem } : o));
      else book.openOrders = book.openOrders.filter((o) => o !== order);
      changed = true;
    }
    if (changed) mirrorBookToCliLedger(syncStrategyBookWithMarket(book));
  }
}

/**
 * Places an order to increase or reduce an open position, moves it (`id` given) or, without a price,
 * fills it at the live price.
 */
export async function handlePaperScaleOrder(req: Request, res: Response) {
  const refuse = (status: number, error: string) => res.status(status).json({ error });
  const sid = resolveStrategyIdInput(req.body?.strategyId);
  const pair = String(req.body?.pair || '').toUpperCase().trim();
  if (!paperExecutionBridge.enabled) return refuse(403, 'Die Papier-Ausführung ist ausgeschaltet.');
  if (getPineLiveSession(sid)?.running) {
    return refuse(409, 'Dieses Papier-Konto wird gerade vom Pine-Skript geführt.');
  }
  const livePrice = await requireLivePrice(pair);
  const storeProblem = paperStoreProblem();
  if (storeProblem) return refuse(503, storeProblem);
  if (livePrice <= 0) return refuse(503, `Kein Live-Kurs für ${pair}.`);

  // Nothing below waits, so book and position cannot change in between
  const book = getOrCreateStrategyPaperBook(sid);
  const pos = book.positions.find((p) => p.pair === pair);
  if (!pos || pos.txid?.startsWith('PINE-')) return refuse(400, `Keine offene Position für ${pair}.`);
  const side = sideOf(pos);
  book.openOrders = book.openOrders || [];

  const id = req.body?.id ? String(req.body.id) : '';
  const moved = id ? book.openOrders.find((o) => o.id === id && o.pair === pair) : undefined;
  if (id && !moved) return refuse(404, 'Diese Order gibt es nicht mehr.');

  const atMarket = !id && req.body?.price == null;
  const price = atMarket ? livePrice : Number(req.body?.price);
  if (!Number.isFinite(price) || price <= 0) return refuse(400, 'Ungültiger Preis.');

  const action = moved?.action ?? req.body?.action;
  if (action !== 'increase' && action !== 'reduce') return refuse(400, 'Ungültige Aktion.');
  const fraction = Number(req.body?.fraction);
  const sizeUsd = Number(req.body?.sizeUsd);
  const wanted = moved?.vol ?? (fraction > 0 ? pos.vol * Math.min(fraction, 1) : sizeUsd / price);
  const vol = Number((action === 'reduce' ? Math.min(wanted, pos.vol) : wanted).toPrecision(8));
  if (!Number.isFinite(vol) || vol <= 0) return refuse(400, 'Ungültige Menge.');

  if (!atMarket) {
    const direction = side === 'LONG' ? 1 : -1;
    const bracket = book.brackets?.[pair];
    if (bracket?.stopLossPrice && (price - bracket.stopLossPrice) * direction <= 0) {
      return refuse(400, `Der Preis liegt hinter dem Stop ($${bracket.stopLossPrice}). Dort ist die Position schon geschlossen.`);
    }
    if (bracket?.takeProfitPrice && (bracket.takeProfitPrice - price) * direction <= 0) {
      return refuse(400, `Der Preis liegt hinter dem Ziel ($${bracket.takeProfitPrice}). Dort ist die Position schon geschlossen.`);
    }
    const need = (vol * price) / Math.max(1, pos.leverage ?? 1);
    if (action === 'increase' && need > book.cash) {
      return refuse(400, `Nicht genug Papiergeld: $${book.cash.toFixed(2)} frei, $${need.toFixed(2)} nötig.`);
    }
  }

  if (atMarket) {
    const problem = fillScaleOrder(book, pos, { action, vol }, livePrice);
    if (problem) return refuse(400, problem);
  } else {
    const order: PaperScaleOrder = {
      id: moved?.id ?? `scale-${randomUUID()}`,
      pair,
      side,
      action,
      vol,
      price: Number(price.toPrecision(8)),
      trigger: price > livePrice ? 'above' : 'below',
      createdAt: moved?.createdAt ?? Date.now(),
    };
    if (!moved && book.openOrders.filter((o) => o.pair === pair).length >= MAX_ORDERS_PER_POSITION) {
      return refuse(400, `Höchstens ${MAX_ORDERS_PER_POSITION} wartende Orders je Position.`);
    }
    book.openOrders = moved
      ? book.openOrders.map((o) => (o === moved ? order : o))
      : [...book.openOrders, order];
  }
  const synced = syncStrategyBookWithMarket(book);
  mirrorBookToCliLedger(synced);
  res.json({ success: true, filled: atMarket, price: atMarket ? livePrice : price, vol, orders: synced.openOrders });
}

export function handleCancelPaperScaleOrders(req: Request, res: Response) {
  const book = getOrCreateStrategyPaperBook(resolveStrategyIdInput(req.body?.strategyId));
  const pair = String(req.body?.pair || '').toUpperCase().trim();
  const id = req.body?.id ? String(req.body.id) : '';
  const before = book.openOrders?.length || 0;
  book.openOrders = (book.openOrders || []).filter((o) => o.pair !== pair || (id !== '' && o.id !== id));
  const cancelled = before - book.openOrders.length;
  if (cancelled > 0) mirrorBookToCliLedger(syncStrategyBookWithMarket(book));
  res.json({ success: true, cancelled });
}
