import type { StrategyDefinition } from '../../../types/terminal.ts';
import { applyLiveToBook, getPineLiveSession, stopPineLive } from '../../pineLive.ts';
import {
  listAllStrategyPaperBooks,
  paperStoreProblem,
  saveStrategyPaperBook,
  type StrategyPaperBook,
} from '../../redisPaperLake.ts';
import { fetchCascadedMarketData } from '../../terminalEngine.ts';
import { getKrakenMarketPrice, markPriceOf } from '../market-data/marketState.ts';
import { mirrorBookToCliLedger, pushJournalEntry } from '../kraken-cli/cliState.ts';

export interface PaperSanityCheckResult {
  ok: boolean;
  code?:
    | 'STORE_OFFLINE'
    | 'NO_LIVE_PRICE'
    | 'INVALID_PRICE'
    | 'PRICE_SANITY_GUARD'
    | 'SIZE_SANITY_GUARD'
    | 'PHANTOM_JUMP_GUARD';
  reason?: string;
  referencePrice: number;
}

export interface PaperExecutionBridgeState {
  enabled: boolean;
  totalOrdersBridged: number;
  totalVolumeBridgedUsd: number;
  lastExecution: {
    txid: string;
    signalId?: string;
    symbol: string;
    side: string;
    vol: number;
    price: number;
    cost: number;
    fee: number;
    executedAt: string;
    route: string;
  } | null;
  avgLatencyMs: number;
}

export const paperExecutionBridge: PaperExecutionBridgeState = {
  enabled: true,
  totalOrdersBridged: 0,
  totalVolumeBridgedUsd: 0,
  lastExecution: null,
  avgLatencyMs: 1.1,
};

export function enablePaperExecutionBridge() {
  paperExecutionBridge.enabled = true;
  return {
    totalOrdersBridged: paperExecutionBridge.totalOrdersBridged,
    avgLatencyMs: paperExecutionBridge.avgLatencyMs,
  };
}

export const fetchPineCandles = (
  symbol: string,
  timeframe: StrategyDefinition['timeframe'],
  limit: number
) => fetchCascadedMarketData(symbol, timeframe, limit, getKrakenMarketPrice);

export async function stopPineLiveAtMarket(strategyId: string) {
  const session = getPineLiveSession(strategyId);
  if (!session?.running) return session;
  const latest = await fetchPineCandles(session.symbol, session.timeframe, 50).catch(() => null);
  const price =
    latest && !latest.isSynthetic ? latest.candles[latest.candles.length - 1]?.close : undefined;
  return stopPineLive(strategyId, Date.now(), price);
}

export function validatePaperExecutionPlausibility(params: {
  symbol: string;
  execPrice: number;
  cost: number;
  expectedBudgetUsd?: number;
  book: StrategyPaperBook;
  isClosingExisting?: boolean;
  existingEntryPrice?: number;
}): PaperSanityCheckResult {
  const cleanPair = params.symbol.toUpperCase().trim();
  const refPrice = getKrakenMarketPrice(cleanPair);

  const storeProblem = paperStoreProblem();
  if (storeProblem) {
    return { ok: false, code: 'STORE_OFFLINE', reason: storeProblem, referencePrice: refPrice };
  }

  if (refPrice <= 0) {
    return {
      ok: false,
      code: 'NO_LIVE_PRICE',
      reason: `Kein Live-Kurs für ${cleanPair}. Ohne echten Kurs wird keine Order ausgeführt.`,
      referencePrice: 0,
    };
  }

  if (!Number.isFinite(params.execPrice) || params.execPrice <= 0) {
    return {
      ok: false,
      code: 'INVALID_PRICE',
      reason: `Plausibilitäts-Guard: Ungültiger Ausführungspreis ($${params.execPrice}) für ${cleanPair}.`,
      referencePrice: refPrice,
    };
  }

  if (Number.isFinite(refPrice) && refPrice > 0) {
    const deviationPct = Math.abs(params.execPrice - refPrice) / refPrice;
    if (deviationPct > 0.35) {
      return {
        ok: false,
        code: 'PRICE_SANITY_GUARD',
        reason: `Plausibilitäts-Guard: Preis $${params.execPrice} weicht um ${(deviationPct * 100).toFixed(1)}% vom Referenzkurs $${refPrice} für ${cleanPair} ab (Max ±35%).`,
        referencePrice: refPrice,
      };
    }
  }

  if (!Number.isFinite(params.cost) || params.cost <= 0) {
    return {
      ok: false,
      code: 'SIZE_SANITY_GUARD',
      reason: `Plausibilitäts-Guard: Ungültiges Order-Volumen ($${params.cost}) für ${cleanPair}.`,
      referencePrice: refPrice,
    };
  }

  if (params.isClosingExisting && typeof params.existingEntryPrice === 'number') {
    if (!Number.isFinite(params.existingEntryPrice) || params.existingEntryPrice <= 0) {
      return {
        ok: false,
        code: 'PHANTOM_JUMP_GUARD',
        reason: `Plausibilitäts-Guard: Bestehende Position für ${cleanPair} hat ungültigen Entry-Preis ($${params.existingEntryPrice}).`,
        referencePrice: refPrice,
      };
    }
    const jumpRatio = params.execPrice / params.existingEntryPrice;
    if (jumpRatio > 20 || jumpRatio < 0.05) {
      return {
        ok: false,
        code: 'PHANTOM_JUMP_GUARD',
        reason: `Plausibilitäts-Guard: Anomaler Preissprung (${jumpRatio.toFixed(2)}x) von Entry $${params.existingEntryPrice} auf $${params.execPrice} für ${cleanPair} blockiert.`,
        referencePrice: refPrice,
      };
    }
  } else {
    const maxBudgetAllowed =
      typeof params.expectedBudgetUsd === 'number' && params.expectedBudgetUsd > 0
        ? params.expectedBudgetUsd * 1.25
        : Math.max(params.book.initial_balance, params.book.current_value) * 1.05;
    if (
      params.cost > maxBudgetAllowed ||
      params.cost > Math.max(params.book.initial_balance, params.book.current_value) * 1.05
    ) {
      return {
        ok: false,
        code: 'SIZE_SANITY_GUARD',
        reason: `Plausibilitäts-Guard: Positionsgröße $${params.cost.toFixed(2)} überschreitet Budget-/Ledger-Limit ($${maxBudgetAllowed.toFixed(2)}) für ${cleanPair}.`,
        referencePrice: refPrice,
      };
    }
  }

  return { ok: true, referencePrice: refPrice };
}

const PAPER_TAKER_FEE = 0.0016;

/** Books the exit of a paper position (all of it or `vol`) into cash, realized result and history. */
export function closePaperPosition(
  book: StrategyPaperBook,
  pos: StrategyPaperBook['positions'][number],
  vol: number,
  price: number,
  txid: string,
  reason = 'MANUELL'
): { vol: number; cost: number; fee: number } {
  const isShort = pos.type === 'sell' || pos.side === 'SHORT';
  const isLeveraged = (pos.leverage ?? 1) > 1;
  const share = pos.vol > 0 ? vol / pos.vol : 1;
  const proceeds = Number((vol * price).toFixed(2));
  const fee = Number((proceeds * PAPER_TAKER_FEE).toFixed(4));
  const gross = (price - pos.entry_price) * vol * (isShort ? -1 : 1);
  const credit = isShort || isLeveraged ? Math.max(0, pos.cost * share + gross) : proceeds;

  book.cash = Number((book.cash + credit - fee).toFixed(2));
  book.realized_pnl = Number((book.realized_pnl + gross - fee).toFixed(2));

  const entryValue = pos.cost * share;
  const realized = Number((gross - fee).toFixed(2));
  const remaining = Number((pos.vol - vol).toPrecision(12));
  if (remaining <= pos.vol * 1e-6) {
    book.positions = book.positions.filter((p) => p !== pos);
    delete book.brackets[pos.pair];
    book.openOrders = (book.openOrders || []).filter((o) => o.pair !== pos.pair);
  } else {
    pos.vol = remaining;
    pos.volume = remaining;
    pos.cost = isLeveraged
      ? Number((pos.cost * Math.max(0, 1 - share)).toFixed(2))
      : Number((remaining * pos.entry_price).toFixed(2));
  }

  book.trades_count++;
  book.history.unshift({
    txid,
    time: Date.now(),
    pair: pos.pair,
    type: isShort ? 'buy' : 'sell',
    price,
    vol,
    cost: proceeds,
    fee,
    leverage: pos.leverage,
    status: 'filled',
    closed: {
      side: isShort ? 'SHORT' : 'LONG',
      entry_price: pos.entry_price,
      opened_at: pos.opened_at,
      realized_pnl: realized,
      realized_pnl_pct: entryValue > 0 ? Number(((realized / entryValue) * 100).toFixed(2)) : 0,
      reason,
    },
  });
  if (book.history.length > 100) book.history.length = 100;
  return { vol, cost: proceeds, fee };
}

/** Books an addition to an open position with its leverage. Returns the reason when it is refused. */
export function increasePaperPosition(
  book: StrategyPaperBook,
  pos: StrategyPaperBook['positions'][number],
  vol: number,
  price: number,
  txid: string
): { vol: number; cost: number; fee: number } | string {
  const leverage = Math.max(1, pos.leverage ?? 1);
  const notional = Number((vol * price).toFixed(2));
  const cost = Number((notional / leverage).toFixed(2));
  const fee = Number((notional * PAPER_TAKER_FEE).toFixed(4));
  if (!(cost > 0)) return 'Die Menge ist zu klein.';
  if (cost + fee > book.cash + 0.01) {
    return `Nicht genug Papiergeld: $${book.cash.toFixed(2)} frei, $${(cost + fee).toFixed(2)} nötig.`;
  }
  const total = Number((pos.vol + vol).toPrecision(12));
  book.cash = Math.max(0, Number((book.cash - cost - fee).toFixed(2)));
  pos.entry_price = Number(((pos.vol * pos.entry_price + vol * price) / total).toPrecision(8));
  pos.vol = total;
  pos.volume = total;
  pos.cost = Number((pos.cost + cost).toFixed(2));
  pos.current_price = price;
  if (book.brackets[pos.pair]) {
    book.brackets[pos.pair] = { ...book.brackets[pos.pair], entryPrice: pos.entry_price, isBreakEven: false };
  }
  book.trades_count++;
  book.history.unshift({
    txid,
    time: Date.now(),
    pair: pos.pair,
    type: pos.type,
    price,
    vol,
    cost,
    fee,
    leverage,
    status: 'filled',
  });
  if (book.history.length > 100) book.history.length = 100;
  return { vol, cost, fee };
}

/** Brings price and open result of one position up to date. */
export function markPositionToMarket(pos: StrategyPaperBook['positions'][number]): void {
  pos.current_price = markPriceOf(pos);
  const diff = pos.current_price - pos.entry_price;
  pos.unrealized_pnl = Number((diff * pos.vol * (pos.type === 'buy' ? 1 : -1)).toFixed(2));
  pos.unrealized_pnl_pct =
    pos.cost > 0 ? Number(((pos.unrealized_pnl / pos.cost) * 100).toFixed(2)) : 0;
}

export function syncStrategyBookWithMarket(book: StrategyPaperBook): StrategyPaperBook {
  applyLiveToBook(book);
  book.positions = (book.positions || []).filter(
    (pos) => Number(pos.vol ?? pos.volume ?? 0) > 0
  );

  let totalPositionCurrentValue = 0;
  const nowMs = Date.now();
  for (const pos of book.positions) {
    const validVol = Number(pos.vol ?? pos.volume ?? 0);
    pos.vol = validVol;
    pos.volume = validVol;
    pos.side = pos.side || (pos.type === 'sell' ? 'SHORT' : 'LONG');
    if (!pos.opened_at) pos.opened_at = nowMs;
    if (!pos.opened_at_formatted) {
      pos.opened_at_formatted = new Date(pos.opened_at).toLocaleTimeString('de-DE', {
        hour12: false,
      });
    }

    markPositionToMarket(pos);
    const isLeveraged = (pos.leverage ?? 1) > 1;
    totalPositionCurrentValue +=
      pos.type === 'sell' || isLeveraged
        ? Math.max(0, pos.cost + pos.unrealized_pnl)
        : validVol * pos.current_price;
  }

  const totalUnrealized = book.positions.reduce((acc, p) => acc + p.unrealized_pnl, 0);
  book.unrealized_pnl = Number(totalUnrealized.toFixed(2));
  book.total_pnl = Number((book.realized_pnl + book.unrealized_pnl).toFixed(2));
  book.current_value = Number((book.cash + totalPositionCurrentValue).toFixed(2));
  return saveStrategyPaperBook(book);
}

const bracketHitSince = new Map<string, number>();
const BRACKET_GRACE_MS = 5_000;
const bracketKey = (book: StrategyPaperBook, pos: StrategyPaperBook['positions'][number]) =>
  `${book.strategyId}|${pos.pair}|${pos.txid || pos.opened_at}`;

/** True while stop or target was reached and the position is about to be closed. */
export const isBracketHit = (book: StrategyPaperBook, pos: StrategyPaperBook['positions'][number]) =>
  bracketHitSince.has(bracketKey(book, pos));

const candlePrices = new Map<string, { price: number; askedAt: number }>();

/**
 * Live price for stops and waiting orders. When no ticker covers the pair (no chart open), the close
 * of the running 1m candle is asked for every 10 s. 0 without a current price.
 */
export function guardPrice(pair: string): number {
  const live = getKrakenMarketPrice(pair);
  if (live > 0) return live;
  const known = candlePrices.get(pair);
  const isOld = !known || Date.now() - known.askedAt > 10_000;
  if (isOld) {
    candlePrices.set(pair, { price: 0, askedAt: Date.now() });
    void fetchPineCandles(pair, '1m', 40)
      .then((data) => {
        const last = data.candles[data.candles.length - 1];
        if (data.isSynthetic || !last || Date.now() - last.time > 180_000) return;
        candlePrices.set(pair, { price: last.close, askedAt: Date.now() });
      })
      .catch(() => {});
  }
  return isOld ? 0 : known.price;
}

export function guardPaperBrackets(): void {
  for (const book of listAllStrategyPaperBooks()) {
    if (getPineLiveSession(book.strategyId)?.running) continue;
    let changed = false;
    for (const pos of [...book.positions]) {
      const key = bracketKey(book, pos);
      const bracket = book.brackets?.[pos.pair];
      const price = bracket ? guardPrice(pos.pair) : 0;
      if (!bracket || pos.txid?.startsWith('PINE-') || price <= 0) continue;

      const isLong = bracket.side !== 'SHORT';
      const hitTp =
        bracket.takeProfitPrice > 0 &&
        (isLong ? price >= bracket.takeProfitPrice : price <= bracket.takeProfitPrice);
      const hitSl =
        bracket.stopLossPrice > 0 &&
        (isLong ? price <= bracket.stopLossPrice : price >= bracket.stopLossPrice);
      if (!hitTp && !hitSl && !bracketHitSince.has(key)) continue;

      const since = bracketHitSince.get(key) ?? Date.now();
      bracketHitSince.set(key, since);
      if (Date.now() - since < BRACKET_GRACE_MS) continue;
      bracketHitSince.delete(key);

      const reason = price >= pos.entry_price === isLong ? 'TP' : 'SL';
      const txid = `PAPER-${reason}-${Date.now()}-${pos.pair.replace(/[^A-Z0-9]/g, '')}`;
      const fill = closePaperPosition(book, pos, pos.vol, price, txid, reason);
      changed = true;
      paperExecutionBridge.totalOrdersBridged++;
      paperExecutionBridge.totalVolumeBridgedUsd += fill.cost;
      paperExecutionBridge.lastExecution = {
        txid,
        signalId: `AUTO-${reason}`,
        symbol: pos.pair,
        side: isLong ? 'sell' : 'buy',
        vol: fill.vol,
        price,
        cost: fill.cost,
        fee: fill.fee,
        executedAt: new Date().toISOString(),
        route: reason === 'TP' ? 'AUTO_TAKE_PROFIT_GUARD' : 'AUTO_STOP_LOSS_GUARD',
      };
      pushJournalEntry({
        id: `JRN-${txid}`,
        timestamp: Date.now(),
        text: `[PAPER BOOK: ${book.strategyId}] ${reason === 'TP' ? 'Take-Profit' : 'Stop-Loss'} ${pos.pair} ${fill.vol} @ $${price}`,
        txid,
      });
    }
    if (changed) mirrorBookToCliLedger(syncStrategyBookWithMarket(book));
  }
}
