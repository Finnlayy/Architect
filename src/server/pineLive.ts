import fs from 'fs';
import path from 'path';
import {
  DataProviderId,
  DataSourceQuality,
  OHLCVCandle,
  PineInputValue,
  PineLiveSession,
  PineLiveTrade,
  StrategyDefinition,
} from '../types/terminal';
import { BuiltinTrade, simulateStrategyDeterministic } from '../engine/quantStrategyEngine';
import { executePine, LoadSymbol, PINE_TIMEFRAMES, RawPineResult } from './pineRunner';
import { fetchSymbolBars, SymbolBars } from './pineSymbols';
import {
  getOrCreateStrategyPaperBook,
  sanitizeStrategyId,
  saveStrategyPaperBook,
  type PaperBookHistoryEntry,
  type PaperBookPosition,
  type StrategyPaperBook,
} from './redisPaperLake';

import type { PionexStrategySignalPayload } from '../types/pionexExecution';

/**
 * Closed-candle execution of Pine strategies and of the built-in logic with the settings from the form.
 * Paper bookkeeping stays authoritative; optional signal listeners (e.g. explicitly armed Pionex strategy execution)
 * receive deterministic OPEN/CLOSE events on newly closed candles only.
 *
 * A session keeps its own closed candles, so every run starts at the same bar and past signals cannot
 * change. Its trades and the paper book are both derived from that run. Repeating a run, or restarting
 * the server, therefore can never execute a signal twice.
 */

const STORE_PATH = path.resolve(process.cwd(), '.omega_pine_live.json');
const MAX_CANDLES = 10_000;
const LIVE_TIMEOUT_MS = 120_000;

export type PineLiveSignalListener = (signal: PionexStrategySignalPayload) => void | Promise<unknown>;
const signalListeners = new Set<PineLiveSignalListener>();

export function registerPineLiveSignalListener(listener: PineLiveSignalListener): () => void {
  signalListeners.add(listener);
  return () => {
    signalListeners.delete(listener);
  };
}

function emitTradeTransitions(
  s: StoredSession,
  prevTrades: PineLiveTrade[],
  nextTrades: PineLiveTrade[],
  fallbackPrice: number
): void {
  if (!signalListeners.size) return;
  const prevByKey = new Map(prevTrades.map((t) => [t.key, t]));
  const events: PionexStrategySignalPayload[] = [];

  for (const t of nextTrades) {
    const prev = prevByKey.get(t.key);
    if (!prev) {
      events.push({
        signalId: `pine_${s.strategyId}_${t.key}_OPEN`,
        strategyId: s.strategyId,
        symbol: s.symbol,
        kind: 'OPEN',
        side: t.side === 'LONG' ? 'BUY' : 'SELL',
        referencePrice: t.entryPrice || fallbackPrice,
        reduceOnly: false,
        barTimeMs: t.entryTime,
      });
    }
    if (t.exitTime !== undefined && (!prev || prev.exitTime === undefined)) {
      events.push({
        signalId: `pine_${s.strategyId}_${t.key}_CLOSE`,
        strategyId: s.strategyId,
        symbol: s.symbol,
        kind: 'CLOSE',
        side: t.side === 'LONG' ? 'SELL' : 'BUY',
        referencePrice: t.exitPrice || fallbackPrice,
        reduceOnly: true,
        barTimeMs: t.exitTime,
      });
    }
  }

  for (const evt of events) {
    for (const listener of signalListeners) {
      try {
        Promise.resolve(listener(evt)).catch((err) => {
          console.error('[PineLive Signal Listener] Error:', err?.message || err);
        });
      } catch (err: any) {
        console.error('[PineLive Signal Listener] Sync error:', err?.message || err);
      }
    }
  }
}

export interface StoredSession extends PineLiveSession {
  /** Empty for the built-in logic, which runs with the settings saved in `builtin`. */
  source: string;
  builtin?: StrategyDefinition;
  inputs: StrategyDefinition['pineInputs'];
  provider: DataProviderId;
  initialCapital: number;
  /** Fills before this time belong to signals from before the start. */
  tradeFrom: number;
  candles: OHLCVCandle[];
  lastPrice: number;
  /** Equity of the script after its last run. */
  equity?: number;
  /** Names and values of the script's inputs, for display. */
  inputList?: { title: string; value: PineInputValue }[];
  /** Prices of other symbols as the script saw them. They stay as they are, like the session's candles. */
  symbolBars?: SymbolBars;
  /** Open of the bar the last run filled orders at. The exchange may still correct it afterwards. */
  fillBar?: { time: number; open: number };
}

/** Runs the script, or the built-in logic that the backtest uses. Both report trades in the same form. */
async function runLogic(
  source: string,
  builtin: StrategyDefinition | undefined,
  candles: OHLCVCandle[],
  opts: Parameters<typeof executePine>[2] & { now: number }
): Promise<{ raw: Pick<RawPineResult, 'strategy'> & Partial<Pick<RawPineResult, 'inputs'>>; closedCandles: OHLCVCandle[] }> {
  if (!builtin) return executePine(source, candles, opts);
  const closedCandles = candles.filter((c) => c.time + PINE_TIMEFRAMES[opts.timeframe].ms <= opts.now);
  if (closedCandles.length < 40) throw new Error('Zu wenige abgeschlossene Kerzen für die Strategie.');
  const trades: BuiltinTrade[] = [];
  const run = simulateStrategyDeterministic(closedCandles, builtin, undefined, opts.symbol, {
    skipMonteCarlo: true,
    fastMode: true,
    liveTrades: trades,
  });
  const rows = trades.map((t) => ({
    entry_id: t.side,
    entry_price: t.entryPrice,
    entry_bar_index: 0,
    entry_time: t.entryTime,
    exit_price: t.exitPrice,
    exit_time: t.exitTime,
    size: t.side === 'LONG' ? t.quantity : -t.quantity,
    profit: t.netPnl,
    commission: t.fee,
  }));
  return {
    closedCandles,
    raw: {
      strategy: {
        initialCapital: builtin.initialCapital,
        equity: run.metrics.finalEquity,
        processOrdersOnClose: true, // signals fill at the close of their own candle
        closed: rows.filter((r) => r.exit_time !== undefined),
        open: rows.filter((r) => r.exit_time === undefined),
      },
    },
  };
}

/** Loads prices of other symbols. Bars the session already used are taken from `known`. */
export function symbolLoader(
  timeframe: StrategyDefinition['timeframe'],
  fetchCandles: FetchCandles,
  known: SymbolBars = {},
  used: SymbolBars = {}
): LoadSymbol {
  return async (ticker, chart) => {
    const fresh = await fetchSymbolBars(ticker, timeframe, chart, fetchCandles);
    const old = known[ticker] || [];
    const last = old.length ? old[old.length - 1].time : -Infinity;
    return (used[ticker] = [...old, ...fresh.filter((c) => c.time > last)]);
  };
}

/** Same for a backtest: while the strategy is live on these candles it sees the session's prices. */
export function backtestSymbolLoader(
  strategy: StrategyDefinition,
  candles: OHLCVCandle[],
  fetchCandles: FetchCandles
): LoadSymbol {
  const s = store().get(sanitizeStrategyId(strategy.id));
  const sameRun = s?.running && s.candles[0].time === candles[0]?.time && s.timeframe === strategy.timeframe;
  return symbolLoader(strategy.timeframe, fetchCandles, sameRun ? s.symbolBars : undefined);
}

export type FetchCandles = (
  symbol: string,
  timeframe: StrategyDefinition['timeframe'],
  limit: number
) => Promise<{
  symbol: string;
  activeProvider: DataProviderId;
  dataSource: DataSourceQuality;
  isSynthetic: boolean;
  candles: OHLCVCandle[];
}>;

let sessions: Map<string, StoredSession> | null = null;

function store(): Map<string, StoredSession> {
  if (!sessions) {
    sessions = new Map();
    if (fs.existsSync(STORE_PATH)) {
      // An unreadable file must not be mistaken for "nothing was running", so this throws.
      for (const s of JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as StoredSession[]) {
        sessions.set(sanitizeStrategyId(s.strategyId), s);
      }
    }
  }
  return sessions;
}

function persist(): void {
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Array.from(store().values())));
  fs.renameSync(tmp, STORE_PATH);
}

const slim = (c: OHLCVCandle): OHLCVCandle => ({
  time: c.time,
  open: c.open,
  high: c.high,
  low: c.low,
  close: c.close,
  volume: c.volume,
});

/** The session as the UI sees it, without the script and candles. */
export function getPineLiveSession(strategyId: string): PineLiveSession | null {
  const s = store().get(sanitizeStrategyId(strategyId));
  if (!s) return null;
  const { source: _s, builtin: _b, inputs: _i, candles: _c, initialCapital: _k, provider: _p, lastPrice: _l, tradeFrom: _t, fillBar: _f, symbolBars: _y, equity: _q, inputList: _n, ...view } = s;
  return view;
}

/** Orders were filled at the open known at that moment, so that open stays part of the session's candle. */
function withFillOpen(s: StoredSession, c: OHLCVCandle): OHLCVCandle {
  if (s.fillBar?.time !== c.time) return c;
  const { open } = s.fillBar;
  return { ...c, open, high: Math.max(c.high, open), low: Math.min(c.low, open) };
}

/** Turns the engine's trades into paper trades. Trades opened before the start are not executed. */
export function projectTrades(raw: Pick<RawPineResult, 'strategy'>, tradeFrom: number): PineLiveTrade[] {
  const seen = new Map<string, number>();
  return [...(raw.strategy?.closed || []), ...(raw.strategy?.open || [])]
    .filter((t) => t.entry_time >= tradeFrom)
    .sort(
      (a, b) => a.entry_time - b.entry_time || (a.exit_time ?? Infinity) - (b.exit_time ?? Infinity)
    )
    .map((t) => {
      const base = `${t.entry_time}|${t.entry_id}|${t.size >= 0 ? 'L' : 'S'}`;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      return {
        key: `${base}|${n}`,
        side: t.size >= 0 ? 'LONG' : 'SHORT',
        entryTime: t.entry_time,
        entryPrice: t.entry_price,
        quantity: Math.abs(t.size),
        fee: t.commission || 0,
        ...(t.exit_time !== undefined && t.exit_price !== undefined
          ? { exitTime: t.exit_time, exitPrice: t.exit_price, netPnl: t.profit ?? 0 }
          : {}),
      };
    });
}

/** A script that rewrites its own past (repainting) must not silently change the paper account. */
export function findRewrittenTrade(before: PineLiveTrade[], after: PineLiveTrade[]): PineLiveTrade | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-6 + 1e-12;
  const entryId = (t: PineLiveTrade) => t.key.slice(0, t.key.lastIndexOf('|'));
  for (const old of before) {
    const same = after.filter((t) => entryId(t) === entryId(old));
    // A partial exit splits an open trade into several rows, so the quantity is compared per entry.
    const qty = (list: PineLiveTrade[]) => list.reduce((sum, t) => sum + t.quantity, 0);
    const oldQty = qty(before.filter((t) => entryId(t) === entryId(old)));
    if (!same.length || !near(same[0].entryPrice, old.entryPrice) || !near(qty(same), oldQty)) return old;
    if (
      old.exitTime !== undefined &&
      !same.some((t) => t.exitTime === old.exitTime && near(t.exitPrice!, old.exitPrice!) && near(t.quantity, old.quantity))
    ) {
      return old;
    }
  }
  return null;
}

function applyRun(s: StoredSession, raw: Pick<RawPineResult, 'strategy'>): void {
  const next = projectTrades(raw, s.tradeFrom);
  const rewritten = findRewrittenTrade(s.trades, next);
  if (rewritten) {
    throw new Error(
      `Das Skript hat einen bereits ausgeführten Trade nachträglich geändert (${new Date(rewritten.entryTime).toLocaleString('de-DE')}). Ausführung gestoppt.`
    );
  }
  s.trades = next;
}

/** Checks a strategy on real prices and freezes it as a session. Stores nothing and books nothing. */
export async function createPineSession(
  strategy: StrategyDefinition,
  fetchCandles: FetchCandles,
  now = Date.now()
): Promise<StoredSession> {
  const source = strategy.pineSource?.trim() || '';
  const builtin = source ? undefined : (JSON.parse(JSON.stringify(strategy)) as StrategyDefinition);
  const data = await fetchCandles(strategy.symbol, strategy.timeframe, strategy.lookbackBars || 300);
  if (data.isSynthetic) throw new Error('Keine echten Marktdaten verfügbar. Die Strategie wurde nicht gestartet.');
  const symbolBars: SymbolBars = {};
  const { raw, closedCandles } = await runLogic(source, builtin, data.candles, {
    symbol: data.symbol,
    timeframe: strategy.timeframe,
    inputs: strategy.pineInputs,
    timeoutMs: LIVE_TIMEOUT_MS,
    now,
    loadSymbol: symbolLoader(strategy.timeframe, fetchCandles, undefined, symbolBars),
  });
  if (!raw.strategy) throw new Error('Das Skript ist ein Indikator. Nur strategy()-Skripte können handeln.');
  const lastClosed = closedCandles[closedCandles.length - 1].time;
  return {
    strategyId: strategy.id,
    strategyName: strategy.name,
    symbol: data.symbol,
    timeframe: strategy.timeframe,
    running: true,
    startedAt: now,
    lastBarTime: lastClosed,
    lastCheckedAt: now,
    lastError: null,
    trades: [],
    source,
    builtin,
    inputs: strategy.pineInputs,
    provider: data.activeProvider,
    initialCapital: raw.strategy.initialCapital,
    // The bar forming at the start only fills orders of the bar before it, i.e. older signals.
    tradeFrom:
      lastClosed + 1 + (raw.strategy.processOrdersOnClose ? 0 : PINE_TIMEFRAMES[strategy.timeframe].ms),
    candles: closedCandles.map(slim),
    symbolBars,
    lastPrice: data.candles[data.candles.length - 1].close,
    equity: raw.strategy.equity,
    inputList: raw.inputs?.map((m) => ({ title: m.title, value: strategy.pineInputs?.[m.id] ?? m.defval })),
  };
}

export async function startPineLive(
  strategy: StrategyDefinition,
  fetchCandles: FetchCandles,
  now = Date.now()
): Promise<PineLiveSession> {
  if (store().get(sanitizeStrategyId(strategy.id))?.running) throw new Error('Diese Strategie läuft bereits.');
  const book = getOrCreateStrategyPaperBook(strategy.id);
  if (book.positions.length) {
    throw new Error('Im Papier-Konto dieser Strategie sind noch Positionen offen. Bitte zuerst schließen.');
  }
  const session = await createPineSession(strategy, fetchCandles, now);
  store().set(sanitizeStrategyId(strategy.id), session);
  persist();
  saveStrategyPaperBook(applyLiveToBook(book));
  return getPineLiveSession(strategy.id)!;
}

/** Stops execution. Open paper positions are closed at the last known price. */
export function stopPineLive(
  strategyId: string,
  now = Date.now(),
  price?: number
): PineLiveSession | null {
  const s = store().get(sanitizeStrategyId(strategyId));
  if (!s) return null;
  if (s.running) {
    if (price && price > 0) s.lastPrice = price;
    for (const t of s.trades) {
      if (t.exitTime !== undefined) continue;
      t.exitTime = now;
      t.exitPrice = s.lastPrice;
      t.netPnl = (s.lastPrice - t.entryPrice) * t.quantity * (t.side === 'LONG' ? 1 : -1) - t.fee;
    }
    saveStrategyPaperBook(applyLiveToBook(getOrCreateStrategyPaperBook(strategyId)));
    s.running = false; // from here on the book is no longer driven by the script
    persist();
  }
  return getPineLiveSession(strategyId);
}

/** The strategy itself is fine, only its candles can't be continued. */
const restartNeeded = (message: string) => Object.assign(new Error(message), { restart: true });

export async function tickSession(s: StoredSession, fetchCandles: FetchCandles, now: number): Promise<boolean> {
  const tfMs = PINE_TIMEFRAMES[s.timeframe].ms;
  if (now < s.lastBarTime + 2 * tfMs) return false; // no newly closed bar yet
  const missing = Math.ceil((now - s.lastBarTime) / tfMs);
  const data = await fetchCandles(s.symbol, s.timeframe, Math.max(300, missing + 10));
  s.lastCheckedAt = now;
  if (data.isSynthetic || data.activeProvider !== s.provider) {
    s.lastError = `Warte auf Kursdaten von ${s.provider}.`;
    return false;
  }
  const closed = data.candles.filter((c) => c.time + tfMs <= now);
  const fresh = closed.filter((c) => c.time > s.lastBarTime);
  const forming = data.candles[data.candles.length - 1];
  // Fills happen at the open of the bar that is forming now, so wait until the exchange has it.
  if (!fresh.length || forming.time + tfMs <= now) return false;
  if (!closed.some((c) => c.time === s.lastBarTime)) {
    throw restartNeeded('Die App war zu lange aus, es fehlen Kerzen. Bitte die Strategie neu starten.');
  }
  if (s.candles.length + fresh.length > MAX_CANDLES) {
    throw restartNeeded(`Grenze von ${MAX_CANDLES} Kerzen erreicht. Bitte die Strategie neu starten.`);
  }
  const candles = [...s.candles, ...fresh.map((c) => withFillOpen(s, slim(c)))];
  const symbolBars: SymbolBars = {};
  const { raw } = await runLogic(s.source, s.builtin, [...candles, forming], {
    symbol: s.symbol,
    timeframe: s.timeframe,
    inputs: s.inputs,
    timeoutMs: LIVE_TIMEOUT_MS,
    now,
    loadSymbol: symbolLoader(s.timeframe, fetchCandles, s.symbolBars, symbolBars),
  });
  if (!s.running) return false; // stopped while the script was running
  const prevTrades = s.trades.map((t) => ({ ...t }));
  s.lastPrice = forming.close; // also the closing price if applyRun stops the session
  applyRun(s, raw);
  emitTradeTransitions(s, prevTrades, s.trades, forming.close);
  s.equity = raw.strategy?.equity;
  s.candles = candles;
  s.symbolBars = symbolBars;
  s.lastBarTime = candles[candles.length - 1].time;
  s.fillBar = { time: forming.time, open: forming.open };
  s.lastError = null;
  return true;
}

/** Marks failed downloads, so that they are tried again instead of stopping the strategy. */
export const retryable = (fetchCandles: FetchCandles): FetchCandles => async (...args) => {
  try {
    return await fetchCandles(...args);
  } catch (err: any) {
    throw Object.assign(new Error(err?.message || 'Marktdaten nicht erreichbar.'), { retry: true });
  }
};

/** Checks every running session for a newly closed bar. Returns the ids that changed. */
export async function tickPineLive(fetchCandles: FetchCandles, now = Date.now()): Promise<string[]> {
  const changed: string[] = [];
  for (const s of store().values()) {
    if (!s.running) continue;
    try {
      const updated = await tickSession(
        s,
        retryable(fetchCandles),
        now
      );
      if (updated) {
        saveStrategyPaperBook(applyLiveToBook(getOrCreateStrategyPaperBook(s.strategyId)));
        changed.push(s.strategyId);
      }
    } catch (err: any) {
      s.lastError = err?.message || String(err);
      if (!err?.retry) stopPineLive(s.strategyId, now);
      changed.push(s.strategyId);
    }
  }
  if (changed.length) persist();
  return changed;
}

/** Everything that decides the built-in trades, without name and dates. */
const logicKey = (s: StrategyDefinition) =>
  JSON.stringify([
    s.templateType, s.direction, s.exitMode, s.initialCapital, s.leverage, s.riskPerTradePct, s.feePct,
    s.slippageBps, s.slAtrMult, s.tpRMultiple, s.maxConcurrentTrades, Object.entries(s.advanced).sort(),
  ]);

/** While a strategy is live, chart and backtest use the session's candles, so all views agree. */
export function alignCandlesWithLive(
  strategy: StrategyDefinition,
  symbol: string,
  provider: DataProviderId,
  candles: OHLCVCandle[]
): OHLCVCandle[] {
  const s = store().get(sanitizeStrategyId(strategy.id));
  if (
    !s?.running ||
    s.symbol !== symbol ||
    s.provider !== provider ||
    s.timeframe !== strategy.timeframe ||
    s.source !== (strategy.pineSource?.trim() || '') ||
    (s.builtin && logicKey(s.builtin) !== logicKey(strategy)) ||
    JSON.stringify(s.inputs || {}) !== JSON.stringify(strategy.pineInputs || {})
  ) {
    return candles;
  }
  const newer = candles.filter((c) => c.time > s.lastBarTime).map((c) => withFillOpen(s, c));
  if (!candles.some((c) => c.time === s.lastBarTime)) return candles;
  return [...s.candles, ...newer];
}

/** Writes a running session's trades into the strategy's paper book. Same trades, same book. */
export function applyLiveToBook(book: StrategyPaperBook): StrategyPaperBook {
  const s = store().get(sanitizeStrategyId(book.strategyId));
  if (!s?.running) return book;
  const cents = (v: number) => Number(v.toFixed(2));
  const open = s.trades.filter((t) => t.exitTime === undefined);
  const realized = s.trades.reduce((sum, t) => sum + (t.exitTime !== undefined ? t.netPnl || 0 : 0), 0);
  const cost = open.reduce((sum, t) => sum + t.quantity * t.entryPrice, 0);

  // One position per direction. Pine never holds both at once, the built-in logic can.
  const position: PaperBookPosition[] = (['LONG', 'SHORT'] as const).flatMap((side) => {
    const legs = open.filter((t) => t.side === side);
    if (!legs.length) return [];
    const legCost = legs.reduce((sum, t) => sum + t.quantity * t.entryPrice, 0);
    const vol = legs.reduce((sum, t) => sum + t.quantity, 0);
    return [
      {
        pair: s.symbol,
        type: side === 'LONG' ? 'buy' : 'sell',
        side,
        vol,
        volume: vol,
        cost: cents(legCost),
        entry_price: legCost / vol,
        current_price: s.lastPrice,
        unrealized_pnl: 0,
        unrealized_pnl_pct: 0,
        opened_at: legs[0].entryTime,
        txid: `PINE-${legs[0].key}`,
      },
    ];
  });
  const fill = (t: PineLiveTrade, exit: boolean): PaperBookHistoryEntry => {
    const price = exit ? t.exitPrice! : t.entryPrice;
    return {
      txid: `PINE-${t.key}-${exit ? 'OUT' : 'IN'}`,
      time: exit ? t.exitTime! : t.entryTime,
      pair: s.symbol,
      type: (t.side === 'LONG') !== exit ? 'buy' : 'sell',
      price,
      vol: t.quantity,
      cost: cents(price * t.quantity),
      fee: cents(t.exitTime !== undefined ? t.fee / 2 : t.fee),
      status: 'filled',
      closed: exit
        ? {
            side: t.side,
            entry_price: t.entryPrice,
            opened_at: t.entryTime,
            realized_pnl: cents(t.netPnl || 0),
            realized_pnl_pct: cents(((t.netPnl || 0) / (t.entryPrice * t.quantity)) * 100),
            reason: 'PINE',
          }
        : undefined,
    };
  };

  book.initial_balance = s.initialCapital;
  book.cash = cents(s.initialCapital + realized - cost - open.reduce((sum, t) => sum + t.fee, 0));
  book.realized_pnl = cents(realized);
  book.positions = position;
  book.openOrders = [];
  book.brackets = {};
  book.history = s.trades
    .flatMap((t) => (t.exitTime !== undefined ? [fill(t, false), fill(t, true)] : [fill(t, false)]))
    .sort((a, b) => b.time - a.time);
  book.trades_count = book.history.length;
  const move = open.reduce(
    (sum, t) => sum + (s.lastPrice - t.entryPrice) * t.quantity * (t.side === 'LONG' ? 1 : -1),
    0
  );
  book.unrealized_pnl = cents(move);
  book.total_pnl = cents(realized + move);
  book.current_value = cents(book.cash + cost + move);
  return book;
}
