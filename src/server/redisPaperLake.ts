import fs from 'fs';
import path from 'path';
import { randomUUID } from 'node:crypto';
import { getRedisError, isRedisReady, redisCommand, startRedis } from './redisClient';

export const PAPER_BOOK_DEFAULT_CAPITAL = 100.0;
const LAKE_KEY_PREFIX = 'omega:paper_book:';
const TXID_KEY_PREFIX = 'omega:paper_txids:';
/** Closed trades per book. Only ever appended, so they outlive restarts, resets and the 100-fill limit. */
const TRADES_KEY_PREFIX = 'omega:paper_trades:';
const TRADES_READ_LIMIT = 500;
const LAKE_SNAPSHOT_PATH = path.resolve(process.cwd(), '.omega_redis_paper_lake.json');

export interface PaperBookPosition {
  pair: string;
  type: 'buy' | 'sell';
  side?: 'LONG' | 'SHORT';
  vol: number;
  volume?: number;
  cost: number;
  entry_price: number;
  current_price: number;
  unrealized_pnl: number;
  unrealized_pnl_pct: number;
  opened_at?: number;
  opened_at_formatted?: string;
  txid?: string;
  leverage?: number;
}

export interface PaperBookHistoryEntry {
  txid: string;
  time: number;
  pair: string;
  type: 'buy' | 'sell';
  price: number;
  vol: number;
  cost: number;
  fee: number;
  leverage?: number;
  status: 'filled';
  /** Only on fills that close a position: what the whole trade was. */
  closed?: PaperClosedTradeInfo;
}

export interface PaperClosedTradeInfo {
  side: 'LONG' | 'SHORT';
  entry_price: number;
  opened_at?: number;
  realized_pnl: number;
  realized_pnl_pct: number;
  reason: string;
}

export interface PaperClosedTrade extends PaperBookHistoryEntry {
  strategyId: string;
  closed: PaperClosedTradeInfo;
}

export interface PaperBookBracket {
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  isBreakEven: boolean;
  side: 'LONG' | 'SHORT';
}

/** Waits for a price and then increases or reduces the open position of its pair. */
export interface PaperScaleOrder {
  id: string;
  pair: string;
  side: 'LONG' | 'SHORT';
  action: 'increase' | 'reduce';
  vol: number;
  price: number;
  /** Side from which the price arrives: filled at or above, or at or below `price`. */
  trigger: 'above' | 'below';
  createdAt: number;
  /** Why the order could not be filled when its price was reached. It is not tried again. */
  problem?: string;
}

export interface StrategyPaperBook {
  strategyId: string;
  redisKey: string;
  current_value: number;
  initial_balance: number;
  cash: number;
  unrealized_pnl: number;
  realized_pnl: number;
  total_pnl: number;
  trades_count: number;
  positions: PaperBookPosition[];
  history: PaperBookHistoryEntry[];
  openOrders: PaperScaleOrder[];
  brackets: Record<string, PaperBookBracket>;
  updatedAt: number;
  /** Version in Redis that this book is based on. */
  rev?: number;
  /** App start that wrote this version. */
  writer?: string;
}

export function sanitizeStrategyId(rawId?: string): string {
  const cleaned = String(rawId || 'default')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return cleaned || 'default';
}

function buildRedisKey(strategyId: string): string {
  return `${LAKE_KEY_PREFIX}${sanitizeStrategyId(strategyId)}`;
}

function clampInitialCapital(val?: number): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 10) return PAPER_BOOK_DEFAULT_CAPITAL;
  return Math.round(num * 100) / 100;
}

function createEmptyBook(strategyId: string, initialBalance: number = PAPER_BOOK_DEFAULT_CAPITAL): StrategyPaperBook {
  const sid = sanitizeStrategyId(strategyId);
  const cap = clampInitialCapital(initialBalance);
  return {
    strategyId: sid,
    redisKey: buildRedisKey(sid),
    current_value: cap,
    initial_balance: cap,
    cash: cap,
    unrealized_pnl: 0.0,
    realized_pnl: 0.0,
    total_pnl: 0.0,
    trades_count: 0,
    positions: [],
    history: [],
    openOrders: [],
    brackets: {},
    updatedAt: Date.now(),
  };
}

// ============================================================================
// REDIS: EVERY BOOKING IS WRITTEN BY ONE LUA SCRIPT
// ============================================================================
/**
 * Writes a book only when it builds on the stored version and none of its new fills was booked before.
 * KEYS: book, set of booked txids, list of closed trades.
 * ARGV: base version, book JSON, number of new txids, new txids..., closed trades as JSON...
 * Returns {'OK', version} | {'CONFLICT', stored book} | {'DUPLICATE', txid}.
 */
const SAVE_BOOK_LUA = `
local stored = redis.call('GET', KEYS[1])
local rev = 0
if stored then rev = tonumber(cjson.decode(stored).rev) or 0 end
if rev ~= tonumber(ARGV[1]) then return {'CONFLICT', stored or ''} end
local lastTxid = 3 + tonumber(ARGV[3])
for i = 4, lastTxid do
  if redis.call('SISMEMBER', KEYS[2], ARGV[i]) == 1 then return {'DUPLICATE', ARGV[i]} end
end
redis.call('SET', KEYS[1], ARGV[2])
for i = 4, lastTxid do redis.call('SADD', KEYS[2], ARGV[i]) end
for i = lastTxid + 1, #ARGV do redis.call('RPUSH', KEYS[3], ARGV[i]) end
return {'OK', rev + 1}
`;

const WRITER = randomUUID();
const dirtyKeys = new Set<string>();
/** Fills that Redis already holds, per book. */
const bookedTxids = new Map<string, Set<string>>();
let saving = false;
let synced = false;

/** Pine books are recomputed from their candles, so their fills repeat by design and are not checked. */
const txidsOf = (book: StrategyPaperBook) =>
  (book.history || []).map((h) => h.txid).filter((id) => id && !id.startsWith('PINE-'));

const closedTradesOf = (book: StrategyPaperBook): PaperClosedTrade[] =>
  (book.history || []).flatMap((h) => (h.closed ? [{ ...h, closed: h.closed, strategyId: book.strategyId }] : []));

/** All closed paper trades, newest first: the stored list plus what the books in memory still hold. */
export async function listClosedPaperTrades(): Promise<PaperClosedTrade[]> {
  const byTxid = new Map<string, PaperClosedTrade>();
  for (const book of listAllStrategyPaperBooks()) {
    for (const trade of closedTradesOf(book)) byTxid.set(`${trade.strategyId}|${trade.txid}`, trade);
  }
  if (isRedisReady()) {
    let cursor = '0';
    do {
      const [next, keys] = (await redisCommand('SCAN', cursor, 'MATCH', `${TRADES_KEY_PREFIX}*`, 'COUNT', 200)) as [string, string[]];
      cursor = next;
      for (const key of keys) {
        const rows = (await redisCommand('LRANGE', key, -TRADES_READ_LIMIT, -1)) as string[];
        for (const row of rows) {
          const trade = JSON.parse(row) as PaperClosedTrade;
          byTxid.set(`${trade.strategyId}|${trade.txid}`, trade);
        }
      }
    } while (cursor !== '0');
  }
  return [...byTxid.values()].sort((a, b) => b.time - a.time).slice(0, TRADES_READ_LIMIT);
}

function queueRedisSave(key: string): void {
  dirtyKeys.add(key);
  void flushRedisSaves();
}

async function flushRedisSaves(): Promise<void> {
  if (saving || !synced || !isRedisReady()) return;
  saving = true;
  try {
    while (dirtyKeys.size > 0) {
      const key = dirtyKeys.values().next().value as string;
      dirtyKeys.delete(key);
      const book = lakeStore.get(key);
      if (!book) continue;
      try {
        await saveBookToRedis(key, book);
      } catch (err: any) {
        dirtyKeys.add(key);
        console.error(`[Redis] Buch "${book.strategyId}" nicht gespeichert: ${err?.message || err}`);
        if (isRedisReady()) setTimeout(() => void flushRedisSaves(), 2_000);
        return;
      }
    }
  } finally {
    saving = false;
  }
}

async function saveBookToRedis(key: string, book: StrategyPaperBook): Promise<void> {
  const base = book.rev || 0;
  const booked = bookedTxids.get(key) || new Set<string>();
  const fresh = [...new Set(txidsOf(book))].filter((id) => !booked.has(id));
  const freshIds = new Set(fresh);
  const closedTrades = closedTradesOf(book)
    .filter((t) => freshIds.has(t.txid))
    .reverse()
    .map((t) => JSON.stringify(t));
  const reply = (await redisCommand(
    'EVAL', SAVE_BOOK_LUA, 3, key, `${TXID_KEY_PREFIX}${book.strategyId}`, `${TRADES_KEY_PREFIX}${book.strategyId}`,
    base, JSON.stringify({ ...book, rev: base + 1, writer: WRITER }), fresh.length, ...fresh, ...closedTrades
  )) as [string, string | number];

  if (reply[0] === 'OK') {
    fresh.forEach((id) => booked.add(id));
    bookedTxids.set(key, booked);
    // The book may have been replaced in memory while Redis was writing.
    const current = lakeStore.get(key);
    if (current) current.rev = base + 1;
    return;
  }
  // Another program changed the book, or the fill exists already: Redis holds the truth.
  console.error(`[Redis] Buchung in "${book.strategyId}" abgelehnt (${reply[0]}), Stand aus Redis übernommen.`);
  await loadBookFromRedis(key);
}

async function loadBookFromRedis(key: string): Promise<void> {
  const raw = await redisCommand('GET', key);
  if (typeof raw !== 'string') {
    // Redis was emptied: write the book again as a new one.
    const book = lakeStore.get(key);
    if (book) {
      book.rev = 0;
      bookedTxids.delete(key);
      await redisCommand('DEL', `${TXID_KEY_PREFIX}${book.strategyId}`);
      dirtyKeys.add(key);
    }
    return;
  }
  const book = hydrateBook(key, JSON.parse(raw));
  bookedTxids.set(key, new Set(txidsOf(book)));
  dirtyKeys.delete(key);
  setLakeBookLru(key, book);
  schedulePersistLakeToDisk();
}

/** Brings memory and Redis together after each connect. */
async function syncWithRedis(): Promise<void> {
  synced = false;
  loadLakeFromDisk();
  const keys = new Set<string>(lakeStore.keys());
  let cursor = '0';
  do {
    const [next, found] = (await redisCommand('SCAN', cursor, 'MATCH', `${LAKE_KEY_PREFIX}*`, 'COUNT', 200)) as [string, string[]];
    cursor = next;
    found.forEach((key) => keys.add(key));
  } while (cursor !== '0');

  for (const key of keys) {
    const local = lakeStore.get(key);
    const raw = await redisCommand('GET', key);
    const stored = typeof raw === 'string' ? JSON.parse(raw) : null;
    const sameLine = stored && local && ((local.rev || 0) === (stored.rev || 0) || stored.writer === WRITER);
    if (sameLine && local.updatedAt > stored.updatedAt) {
      // Bookings made while Redis was away.
      local.rev = stored.rev || 0;
      bookedTxids.set(key, new Set(txidsOf(stored)));
      dirtyKeys.add(key);
    } else {
      await loadBookFromRedis(key);
    }
  }
  synced = true;
  await flushRedisSaves();
}

/** Waits until Redis has answered, then tells whether this fill is part of the stored book. */
export async function isFillStored(strategyId: string, txid: string): Promise<boolean> {
  const key = buildRedisKey(strategyId);
  for (let i = 0; i < 60 && (saving || dirtyKeys.has(key)); i++) await new Promise((r) => setTimeout(r, 50));
  return !dirtyKeys.has(key) && Boolean(lakeStore.get(key)?.history.some((h) => h.txid === txid));
}

export function startPaperRedis(): void {
  startRedis(syncWithRedis);
}

/** Empty when bookings can be stored, otherwise the reason to show. */
export function paperStoreProblem(): string {
  if (isRedisReady() && synced) return '';
  return `Redis ist nicht erreichbar (${getRedisError() || 'wird geladen'}). Ohne Redis werden keine Orders gebucht.`;
}

// ============================================================================
// EMBEDDED REDIS-COMPATIBLE KEY-VALUE DATA LAKE (WITH ATOMIC DISK SNAPSHOT)
// ============================================================================
const MAX_LAKE_BOOKS = 40;
const MAX_BRACKETS_PER_BOOK = 60;
const MAX_POSITIONS_PER_BOOK = 40;
const MAX_OPEN_ORDERS_PER_BOOK = 50;
const MAX_HISTORY_PER_BOOK = 100;

const lakeStore = new Map<string, StrategyPaperBook>();
let lakeLoaded = false;
let persistTimer: NodeJS.Timeout | null = null;
let persistInFlight = false;
let persistQueued = false;

function capBookStructures(book: StrategyPaperBook): StrategyPaperBook {
  if (Array.isArray(book.history) && book.history.length > MAX_HISTORY_PER_BOOK) {
    book.history.length = MAX_HISTORY_PER_BOOK;
  }
  if (Array.isArray(book.positions) && book.positions.length > MAX_POSITIONS_PER_BOOK) {
    book.positions.length = MAX_POSITIONS_PER_BOOK;
  }
  if (Array.isArray(book.openOrders) && book.openOrders.length > MAX_OPEN_ORDERS_PER_BOOK) {
    book.openOrders.length = MAX_OPEN_ORDERS_PER_BOOK;
  }
  if (book.brackets && typeof book.brackets === 'object') {
    const keys = Object.keys(book.brackets);
    if (keys.length > MAX_BRACKETS_PER_BOOK) {
      const excess = keys.length - MAX_BRACKETS_PER_BOOK;
      for (let i = 0; i < excess; i++) {
        delete book.brackets[keys[i]];
      }
    }
  }
  return book;
}

function setLakeBookLru(key: string, book: StrategyPaperBook): void {
  capBookStructures(book);
  if (lakeStore.has(key)) {
    lakeStore.delete(key);
  }
  lakeStore.set(key, book);
  evictUnusedBooks(MAX_LAKE_BOOKS, key);
}

/** Drops the oldest books that were never traded. A book with trades always stays in memory. */
function evictUnusedBooks(max: number, keepKey = ''): number {
  let evicted = 0;
  for (const [key, book] of lakeStore) {
    if (lakeStore.size <= max) break;
    const used = book.trades_count > 0 || book.positions.length > 0 || book.history.length > 0;
    if (used || key === keepKey || key === `${LAKE_KEY_PREFIX}default`) continue;
    lakeStore.delete(key);
    evicted++;
  }
  return evicted;
}

const KNOWN_NON_MICROCAP_ASSETS =
  /^(AAPL|NVDA|MSFT|TSLA|AMZN|GOOGL|META|SPY|QQQ|BTC|XBT|ETH|SOL|AVAX|LINK|SUI|TON|RENDER|TAO|ONDO|WIF|XAU|XAG|EUR|GBP|ZEC|HYPE|NIO|CAKE|AERO)/;

function detectCorruptedPaperBook(book: StrategyPaperBook): string | null {
  const basis = clampInitialCapital(book.initial_balance);
  if (
    !Number.isFinite(book.current_value) ||
    !Number.isFinite(book.cash) ||
    !Number.isFinite(book.realized_pnl) ||
    book.current_value < 0 ||
    book.cash < 0
  ) {
    return 'Non-finite or negative ledger balance';
  }
  if (
    book.current_value > basis * 1000 ||
    book.cash > basis * 1000 ||
    Math.abs(book.realized_pnl) > basis * 1000
  ) {
    return `Anomalous balance multiplier (${book.current_value} vs basis ${basis})`;
  }
  for (const h of book.history || []) {
    if (!Number.isFinite(h.price) || h.price <= 0 || !Number.isFinite(h.cost)) {
      return `Invalid fill price/cost on ${h.pair}`;
    }
    if (h.cost > basis * 500) {
      return `Anomalous fill notional $${h.cost} on ${h.pair}`;
    }
    const cleanBase = String(h.pair || '')
      .toUpperCase()
      .split('/')[0]
      .replace(/\.P$/, '');
    if (KNOWN_NON_MICROCAP_ASSETS.test(cleanBase) && h.price < 0.01) {
      return `Cross-asset microcap price $${h.price} recorded on ${h.pair}`;
    }
  }
  for (const p of book.positions || []) {
    if (
      !Number.isFinite(p.entry_price) ||
      p.entry_price <= 0 ||
      !Number.isFinite(p.cost) ||
      p.cost > basis * 500
    ) {
      return `Invalid open position on ${p.pair}`;
    }
    if (
      Number.isFinite(p.current_price) &&
      p.current_price > 0 &&
      (p.current_price / p.entry_price > 50 || p.entry_price / p.current_price > 50)
    ) {
      return `Extreme price mismatch (${p.entry_price} -> ${p.current_price}) on ${p.pair}`;
    }
  }
  return null;
}

function hydrateBook(key: string, book: StrategyPaperBook): StrategyPaperBook {
  const sid = sanitizeStrategyId(book.strategyId || key.replace(LAKE_KEY_PREFIX, ''));
  return {
    ...createEmptyBook(sid, book.initial_balance),
    ...book,
    strategyId: sid,
    redisKey: buildRedisKey(sid),
    brackets: book.brackets && typeof book.brackets === 'object' ? book.brackets : {},
    positions: Array.isArray(book.positions) ? book.positions.slice(0, MAX_POSITIONS_PER_BOOK) : [],
    openOrders: Array.isArray(book.openOrders) ? book.openOrders.slice(0, MAX_OPEN_ORDERS_PER_BOOK) : [],
    history: Array.isArray(book.history) ? book.history.slice(0, MAX_HISTORY_PER_BOOK) : [],
  };
}

function loadLakeFromDisk(): void {
  if (lakeLoaded) return;
  lakeLoaded = true;
  let repairedAny = false;
  try {
    if (fs.existsSync(LAKE_SNAPSHOT_PATH)) {
      const raw = fs.readFileSync(LAKE_SNAPSHOT_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.books === 'object' && parsed.books !== null) {
        for (const [k, v] of Object.entries(parsed.books)) {
          if (v && typeof v === 'object') {
            const book = v as StrategyPaperBook;
            const sid = sanitizeStrategyId(book.strategyId || k.replace(LAKE_KEY_PREFIX, ''));
            const hydrated = hydrateBook(k, book);
            const corruptReason = detectCorruptedPaperBook(hydrated);
            if (corruptReason) {
              const basis = clampInitialCapital(hydrated.initial_balance);
              console.warn(
                `[RedisPaperLake] Auto-resetting corrupted ledger "${sid}" (${corruptReason}) to $${basis.toFixed(2)} basis.`
              );
              setLakeBookLru(buildRedisKey(sid), { ...createEmptyBook(sid, basis), rev: hydrated.rev });
              repairedAny = true;
            } else {
              setLakeBookLru(buildRedisKey(sid), hydrated);
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('[RedisPaperLake] Could not read lake snapshot:', err);
  }
  if (repairedAny) {
    schedulePersistLakeToDisk();
  }
}

async function flushLakeToDiskAsync(): Promise<void> {
  if (persistInFlight) {
    persistQueued = true;
    return;
  }
  persistInFlight = true;
  try {
    do {
      persistQueued = false;
      const booksObj: Record<string, StrategyPaperBook> = {};
      for (const [key, book] of lakeStore.entries()) {
        capBookStructures(book);
        booksObj[key] = book;
      }
      const payload = JSON.stringify({
        version: 1,
        updatedAt: Date.now(),
        books: booksObj,
      });
      const tmpPath = `${LAKE_SNAPSHOT_PATH}.tmp`;
      await fs.promises.writeFile(tmpPath, payload, 'utf8');
      await fs.promises.rename(tmpPath, LAKE_SNAPSHOT_PATH);
    } while (persistQueued);
  } catch (err) {
    console.warn('[RedisPaperLake] Could not persist lake snapshot:', err);
  } finally {
    persistInFlight = false;
  }
}

function schedulePersistLakeToDisk(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushLakeToDiskAsync();
  }, 750);
  if (typeof persistTimer.unref === 'function') {
    persistTimer.unref();
  }
}

export function getOrCreateStrategyPaperBook(
  strategyId?: string,
  defaultInitialBalance: number = PAPER_BOOK_DEFAULT_CAPITAL
): StrategyPaperBook {
  loadLakeFromDisk();
  const sid = sanitizeStrategyId(strategyId);
  const key = buildRedisKey(sid);
  let existing = lakeStore.get(key);
  if (!existing) {
    existing = createEmptyBook(sid, defaultInitialBalance);
    setLakeBookLru(key, existing);
    schedulePersistLakeToDisk();
    queueRedisSave(key);
  } else {
    // O(1) LRU touch
    lakeStore.delete(key);
    lakeStore.set(key, existing);
  }
  return existing;
}

export function sanitizeCorruptedPaperBooks(): Array<{ strategyId: string; reason: string; resetBasis: number }> {
  loadLakeFromDisk();
  const repaired: Array<{ strategyId: string; reason: string; resetBasis: number }> = [];
  for (const [key, book] of Array.from(lakeStore.entries())) {
    const reason = detectCorruptedPaperBook(book);
    if (reason) {
      const basis = clampInitialCapital(book.initial_balance);
      const fresh = { ...createEmptyBook(book.strategyId, basis), rev: book.rev };
      setLakeBookLru(key, fresh);
      repaired.push({ strategyId: book.strategyId, reason, resetBasis: basis });
      queueRedisSave(key);
    }
  }
  if (repaired.length > 0) {
    schedulePersistLakeToDisk();
  }
  return repaired;
}

export function saveStrategyPaperBook(book: StrategyPaperBook): StrategyPaperBook {
  loadLakeFromDisk();
  const sid = sanitizeStrategyId(book.strategyId);
  const key = buildRedisKey(sid);
  const normalized: StrategyPaperBook = capBookStructures({
    ...book,
    strategyId: sid,
    redisKey: key,
    history: Array.isArray(book.history) ? book.history.slice(0, MAX_HISTORY_PER_BOOK) : [],
    updatedAt: Date.now(),
    rev: lakeStore.get(key)?.rev ?? book.rev,
  });
  setLakeBookLru(key, normalized);
  schedulePersistLakeToDisk();
  queueRedisSave(key);
  return normalized;
}

export function resetStrategyPaperBook(
  strategyId?: string,
  initialBalance: number = PAPER_BOOK_DEFAULT_CAPITAL
): StrategyPaperBook {
  loadLakeFromDisk();
  const sid = sanitizeStrategyId(strategyId);
  const fresh = { ...createEmptyBook(sid, initialBalance), rev: lakeStore.get(buildRedisKey(sid))?.rev };
  setLakeBookLru(fresh.redisKey, fresh);
  schedulePersistLakeToDisk();
  queueRedisSave(fresh.redisKey);
  return fresh;
}

export function updateStrategyPaperBookCapital(
  strategyId: string | undefined,
  newInitialCapital: number
): StrategyPaperBook {
  const book = getOrCreateStrategyPaperBook(strategyId, newInitialCapital);
  const nextCap = clampInitialCapital(newInitialCapital);
  const oldCap = book.initial_balance;

  if (book.trades_count === 0 && book.positions.length === 0) {
    book.initial_balance = nextCap;
    book.cash = nextCap;
    book.current_value = nextCap;
    book.unrealized_pnl = 0;
    book.realized_pnl = 0;
    book.total_pnl = 0;
  } else if (Math.abs(nextCap - oldCap) > 0.001) {
    const delta = nextCap - oldCap;
    book.initial_balance = nextCap;
    book.cash = Math.max(0, Number((book.cash + delta).toFixed(2)));
    book.current_value = Math.max(0, Number((book.current_value + delta).toFixed(2)));
  }

  return saveStrategyPaperBook(book);
}

export function setStrategyPaperBracket(
  strategyId: string | undefined,
  pair: string,
  bracket: PaperBookBracket
): StrategyPaperBook {
  const book = getOrCreateStrategyPaperBook(strategyId);
  const cleanPair = String(pair || '').toUpperCase().trim().slice(0, 32);
  if (cleanPair) {
    if (Object.prototype.hasOwnProperty.call(book.brackets, cleanPair)) {
      delete book.brackets[cleanPair];
    }
    book.brackets[cleanPair] = bracket;
  }
  return saveStrategyPaperBook(book);
}

export function deleteStrategyPaperBracket(
  strategyId: string | undefined,
  pair: string
): StrategyPaperBook {
  const book = getOrCreateStrategyPaperBook(strategyId);
  const cleanPair = String(pair || '').toUpperCase().trim().slice(0, 32);
  if (cleanPair && book.brackets[cleanPair]) {
    delete book.brackets[cleanPair];
  }
  return saveStrategyPaperBook(book);
}

export function listAllStrategyPaperBooks(): StrategyPaperBook[] {
  loadLakeFromDisk();
  return Array.from(lakeStore.values());
}

export function pruneRedisPaperLakeCache(aggressive = false): number {
  const pruned = evictUnusedBooks(aggressive ? 12 : MAX_LAKE_BOOKS);
  for (const book of lakeStore.values()) {
    capBookStructures(book);
  }
  return pruned;
}

export function getRedisLakeMeta() {
  loadLakeFromDisk();
  return {
    backend: paperStoreProblem() ? 'REDIS_OFFLINE' : 'REDIS_RESP',
    keyPrefix: LAKE_KEY_PREFIX,
    booksCount: lakeStore.size,
    maxBooksInMemory: MAX_LAKE_BOOKS,
    strategyIds: Array.from(lakeStore.values()).map((b) => b.strategyId),
  };
}
