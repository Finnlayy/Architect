import fs from 'fs';
import path from 'path';
import {
  DataProviderId,
  LivePaperChallengeSession,
  LivePaperHistoryItem,
  LivePaperPosition,
  LivePaperTradeLog,
  OHLCVCandle,
  PropFirmPreset,
  PropFirmPersistentState,
  PropFirmStrategySnapshot,
  StrategyDefinition,
  VerifiedPropFirmSetup,
} from '../types/terminal.ts';
import {
  DEFAULT_PROP_FIRM_FRICTION,
  sanitizePropFirmPreset,
} from '../engine/propFirmSimulator.ts';
import {
  enrichCandlesWithIndicators,
  fetchCascadedMarketData,
} from './terminalEngine.ts';
import {
  computeSignedCosPhi,
  computeWilderRsiSeries,
  evaluateRsiCosPhiSignal,
} from '../engine/rsiCosPhiStrategy.ts';
import {
  bookingSteps,
  isChallengeValid,
  markBooked,
  refusedAction,
  usesOldLogic,
  type ChallengeAction,
} from './propChallengeLedger.ts';
import type { FetchCandles, StoredSession } from './pineLive.ts';
import { addRun, getRun, keepOnlyRuns, prepareRun, removeRun, tickRuns, type RunOutcome } from './propPineRunner.ts';
import { PINE_TIMEFRAMES } from './pineRunner.ts';

const PROP_FIRM_STORE_PATH = path.resolve(process.cwd(), '.omega_prop_firm_store.json');
export const MAX_CONCURRENT_LIVE_SESSIONS = 10;
const MAX_SETUPS = 100;
const MAX_HISTORY = 150;
const MAX_EQUITY_POINTS = 360;
const MAX_TRADES_PER_SESSION = 500;
const MAX_EVENTS = 200;
const MAX_REQUEST_IDS = 100;

type LivePriceGetter = (sym: string) => number | undefined;

let fetchMarket = fetchCascadedMarketData;
/** For the self-tests, which run on fixed candles. */
export function setMarketSourceForTests(source: typeof fetchCascadedMarketData): void {
  fetchMarket = source;
}

/** An action that the state of the challenge does not allow. */
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });

/** Challenges with a slow change under way, so that a second click can't interfere. */
const changing = new Set<string>();

function addEvent(session: LivePaperChallengeSession, text: string, time = Date.now()): void {
  session.events = [{ time, text }, ...(session.events || [])].slice(0, MAX_EVENTS);
}

/** Current real price of the challenge's market. Refuses invented and outdated prices. */
async function currentMarket(session: LivePaperChallengeSession, livePriceGetter?: LivePriceGetter) {
  const { symbol, timeframe, fastPeriod, slowPeriod } = session.strategy;
  const market = await fetchMarket(symbol, timeframe, 120, livePriceGetter).catch(() => null);
  const lastBar = market?.candles[market.candles.length - 1];
  const barMs = PINE_TIMEFRAMES[timeframe]?.ms ?? 0;
  if (!market || !lastBar || market.isSynthetic || lastBar.time + 2 * barMs < Date.now()) {
    throw new Error('Kein aktueller Kurs, bitte gleich noch einmal versuchen.');
  }
  const live = livePriceGetter?.(market.symbol);
  return {
    candles: enrichCandlesWithIndicators(market.candles, fastPeriod, slowPeriod),
    provider: market.activeProvider,
    markPrice: live && live > 0 ? live : lastBar.close,
  };
}

let storeLoaded = false;
let stateCache: PropFirmPersistentState = {
  setups: [],
  liveSessions: [],
  activeLive: null,
  history: [],
  maxConcurrentLiveSessions: MAX_CONCURRENT_LIVE_SESSIONS,
};

function getUtcDayKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function clampNum(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeSessionId(raw?: string): string {
  return String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
}

function loadStore(): PropFirmPersistentState {
  if (storeLoaded) return stateCache;
  storeLoaded = true;
  try {
    if (fs.existsSync(PROP_FIRM_STORE_PATH)) {
      const raw = fs.readFileSync(PROP_FIRM_STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        let sessions: LivePaperChallengeSession[] = Array.isArray(parsed.liveSessions)
          ? parsed.liveSessions.slice(0, MAX_CONCURRENT_LIVE_SESSIONS)
          : [];
        // Migrate legacy single activeLive slot seamlessly
        if (sessions.length === 0 && parsed.activeLive && typeof parsed.activeLive === 'object') {
          sessions = [parsed.activeLive as LivePaperChallengeSession];
        }
        stateCache = {
          setups: Array.isArray(parsed.setups) ? parsed.setups.slice(0, MAX_SETUPS) : [],
          liveSessions: sessions,
          activeLive: sessions[0] || null,
          history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [],
          maxConcurrentLiveSessions: MAX_CONCURRENT_LIVE_SESSIONS,
        };
      }
    }
  } catch (err) {
    console.warn('[PropFirm Store] Failed to read disk store:', err);
  }
  return stateCache;
}

function persistStore(): void {
  try {
    stateCache.activeLive = stateCache.liveSessions[0] || null;
    stateCache.maxConcurrentLiveSessions = MAX_CONCURRENT_LIVE_SESSIONS;
    const tmpPath = `${PROP_FIRM_STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(stateCache, null, 2), 'utf-8');
    fs.renameSync(tmpPath, PROP_FIRM_STORE_PATH);
  } catch (err) {
    console.warn('[PropFirm Store] Failed to flush disk store:', err);
  }
}

/** What the browser gets, without the bookkeeping. */
function publicView({ requestIds: _r, ...session }: LivePaperChallengeSession): LivePaperChallengeSession {
  if (!session.run) return session;
  const { booked: _b, ...run } = session.run;
  return { ...session, run };
}

export function getPropFirmPersistentState(): PropFirmPersistentState {
  const s = loadStore();
  return {
    setups: [...s.setups],
    liveSessions: s.liveSessions.map(publicView),
    activeLive: s.liveSessions[0] ? publicView(s.liveSessions[0]) : null,
    history: [...s.history],
    maxConcurrentLiveSessions: MAX_CONCURRENT_LIVE_SESSIONS,
  };
}

export function saveVerifiedPropFirmSetup(rawSetup: VerifiedPropFirmSetup): VerifiedPropFirmSetup[] {
  const store = loadStore();
  if (!rawSetup || typeof rawSetup !== 'object' || !rawSetup.preset || !rawSetup.strategy) {
    throw new Error('Ungültiges Setup-Payload.');
  }
  const cleanId = String(rawSetup.id || `setup_${Date.now()}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  const cleanSetup: VerifiedPropFirmSetup = {
    ...rawSetup,
    id: cleanId,
    label: String(rawSetup.label || `${rawSetup.strategy.name} × ${rawSetup.preset.firmName}`).slice(0, 140),
    createdAt: Number(rawSetup.createdAt) || Date.now(),
    updatedAt: Date.now(),
    preset: sanitizePropFirmPreset(rawSetup.preset),
  };
  const existingIdx = store.setups.findIndex((s) => s.id === cleanSetup.id);
  if (existingIdx >= 0) {
    store.setups[existingIdx] = cleanSetup;
  } else {
    store.setups.unshift(cleanSetup);
  }
  if (store.setups.length > MAX_SETUPS) {
    store.setups = store.setups.slice(0, MAX_SETUPS);
  }
  persistStore();
  return [...store.setups];
}

export function deleteVerifiedPropFirmSetup(id: string): VerifiedPropFirmSetup[] {
  const store = loadStore();
  const cleanId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_');
  store.setups = store.setups.filter((s) => s.id !== cleanId);
  persistStore();
  return [...store.setups];
}

export function sanitizeStrategySnapshot(raw: Partial<PropFirmStrategySnapshot>): PropFirmStrategySnapshot {
  const frictionRaw = raw.friction || DEFAULT_PROP_FIRM_FRICTION;
  return {
    name: String(raw.name || 'Studio Live Strategie').slice(0, 120),
    symbol: String(raw.symbol || 'BTC/USD').trim().toUpperCase().slice(0, 32),
    timeframe: (raw.timeframe || '15m') as PropFirmStrategySnapshot['timeframe'],
    templateType: raw.templateType || 'SNIPER_FUSION',
    direction: raw.direction === 'LONG' || raw.direction === 'SHORT' ? raw.direction : 'BOTH',
    winRatePct: Number(clampNum(Number(raw.winRatePct ?? 50), 5, 95, 50).toFixed(1)),
    avgWinR: Number(clampNum(Number(raw.avgWinR ?? 1.8), 0.2, 20, 1.8).toFixed(2)),
    avgLossR: Number(clampNum(Number(raw.avgLossR ?? 1.0), 0.2, 20, 1.0).toFixed(2)),
    riskPerTradePct: Number(clampNum(Number(raw.riskPerTradePct ?? 0.75), 0.1, 10, 0.75).toFixed(2)),
    tradesPerDay: Number(clampNum(Number(raw.tradesPerDay ?? 3), 0.2, 25, 3).toFixed(1)),
    slAtrMult: Number(clampNum(Number(raw.slAtrMult ?? 1.6), 0.3, 15, 1.6).toFixed(2)),
    tpRMultiple: Number(clampNum(Number(raw.tpRMultiple ?? 2.2), 0.5, 15, 2.2).toFixed(2)),
    leverage: Number(clampNum(Number(raw.leverage ?? 5), 1, 100, 5).toFixed(1)),
    fastPeriod: Math.round(clampNum(Number(raw.fastPeriod ?? 9), 2, 100, 9)),
    slowPeriod: Math.round(clampNum(Number(raw.slowPeriod ?? 21), 5, 250, 21)),
    zScoreThreshold: Number(clampNum(Number(raw.zScoreThreshold ?? 1.5), 0.3, 5, 1.5).toFixed(2)),
    cosPhiThreshold: Number(clampNum(Number(raw.cosPhiThreshold ?? 0.25), 0, 0.99, 0.25).toFixed(2)),
    friction: {
      spreadBps: Number(clampNum(Number(frictionRaw.spreadBps ?? 1.5), 0, 100, 1.5).toFixed(2)),
      commissionPctPerSide: Number(clampNum(Number(frictionRaw.commissionPctPerSide ?? 0.04), 0, 2, 0.04).toFixed(4)),
      slippageBps: Number(clampNum(Number(frictionRaw.slippageBps ?? 2.0), 0, 100, 2.0).toFixed(2)),
      enableFatTails: Boolean(frictionRaw.enableFatTails ?? true),
      trialCountK: Math.max(1, Math.round(clampNum(Number(frictionRaw.trialCountK ?? 1), 1, 10000, 1))),
      strictTrailingGate: Boolean(frictionRaw.strictTrailingGate ?? false),
    },
    statsSourceLabel: String(raw.statsSourceLabel || 'Live-OHLC Studio').slice(0, 120),
    oosTradesCount: Math.max(0, Math.round(Number(raw.oosTradesCount ?? 0))),
  };
}

function recordSessionToHistory(session: LivePaperChallengeSession): void {
  const store = loadStore();
  const already = store.history.some((h) => h.id === session.id);
  if (already) return;
  const item: LivePaperHistoryItem = {
    id: session.id,
    setupLabel: session.setupLabel,
    firmName: session.preset.firmName,
    challengeName: session.preset.challengeName,
    symbol: session.strategy.symbol,
    timeframe: session.strategy.timeframe,
    accountSizeUsd: session.preset.accountSizeUsd,
    status: session.status,
    phaseReached: session.phase,
    totalDays: session.totalDays,
    tradesCount: session.trades.length,
    finalBalanceUsd: Number(session.balanceUsd.toFixed(2)),
    netPnlUsd: Number((session.balanceUsd - session.preset.accountSizeUsd).toFixed(2)),
    breachReason: session.breachReason,
    startedAt: session.startedAt,
    endedAt: session.endedAt || Date.now(),
  };
  store.history.unshift(item);
  if (store.history.length > MAX_HISTORY) {
    store.history = store.history.slice(0, MAX_HISTORY);
  }
}

async function buildInitialLiveSession(
  params: {
    preset: PropFirmPreset;
    strategy: Partial<PropFirmStrategySnapshot>;
    setupId?: string;
    setupLabel?: string;
    autoTradeEnabled?: boolean;
  },
  livePriceGetter?: LivePriceGetter
): Promise<LivePaperChallengeSession> {
  const safePreset = sanitizePropFirmPreset(params.preset);
  const safeStrategy = sanitizeStrategySnapshot(params.strategy || {});

  // Verify initial live OHLC data availability right at start
  const market = await fetchMarket(
    safeStrategy.symbol,
    safeStrategy.timeframe,
    120,
    livePriceGetter
  );
  if (market.isSynthetic) throw new Error('Keine echten Marktdaten verfügbar. Die Challenge wurde nicht gestartet.');
  const candles = enrichCandlesWithIndicators(
    market.candles,
    safeStrategy.fastPeriod,
    safeStrategy.slowPeriod
  );
  const lastBar = candles[candles.length - 1];
  const liveAnchor = livePriceGetter?.(market.symbol);
  const currentPrice = liveAnchor && liveAnchor > 0 ? liveAnchor : lastBar.close;

  const acc = safePreset.accountSizeUsd;
  const maxLossDollars = acc * (safePreset.maxTotalLossPct / 100);
  const drawdownFloorUsd = Number((acc - maxLossDollars).toFixed(2));
  const dailyFloorUsd =
    safePreset.maxDailyLossPct > 0
      ? Number((acc - acc * (safePreset.maxDailyLossPct / 100)).toFixed(2))
      : drawdownFloorUsd;

  const isInstant = safePreset.evaluationModel === 'INSTANT' || safePreset.phase1TargetPct <= 0;
  const startPhase: 1 | 2 | 3 = isInstant ? 3 : 1;
  const startTargetPct = isInstant ? safePreset.payoutTargetPct : safePreset.phase1TargetPct;
  const phaseTargetUsd = Number((acc * (1 + startTargetPct / 100)).toFixed(2));
  const now = Date.now();

  return {
    id: `live_pf_${now}_${Math.floor(Math.random() * 100000)}`,
    setupId: params.setupId,
    setupLabel:
      params.setupLabel || `${safeStrategy.name} × ${safePreset.firmName} (${safePreset.challengeName})`,
    preset: safePreset,
    strategy: {
      ...safeStrategy,
      symbol: market.symbol,
    },
    status: 'ACTIVE',
    phase: startPhase,
    totalDays: 1,
    phaseDay: 1,
    utcDayKey: getUtcDayKey(now),
    startedAt: now,
    updatedAt: now,
    endedAt: null,
    breachReason: null,
    balanceUsd: acc,
    equityUsd: acc,
    unrealizedPnlUsd: 0,
    realizedPnlUsd: 0,
    totalFeesPaidUsd: 0,
    dayStartBalanceUsd: acc,
    dayStartEquityUsd: acc,
    dailyBaselineUsd: acc,
    dailyFloorUsd,
    highWaterMarkUsd: acc,
    drawdownFloorUsd,
    phaseTargetUsd,
    bestSingleDayProfitUsd: 0,
    consistencyPct: 0,
    dayTradedFlag: false,
    autoTradeEnabled: params.autoTradeEnabled ?? true,
    lastOhlcBarTime: lastBar.time,
    lastLivePrice: currentPrice,
    lastProvider: market.activeProvider,
    lastTickAt: now,
    lastSignalNote: `Live-OHLC verbunden (${market.activeProvider} · ${market.symbol} ${safeStrategy.timeframe})`,
    openPositions: [],
    trades: [],
    equityHistory: [
      {
        timestamp: now,
        balanceUsd: acc,
        equityUsd: acc,
        dailyFloorUsd,
        drawdownFloorUsd,
      },
    ],
  };
}

const fetchRunCandles =
  (livePriceGetter?: LivePriceGetter): FetchCandles =>
  (symbol, timeframe, limit) =>
    fetchMarket(symbol, timeframe, limit, livePriceGetter);

type PreparedRun = Awaited<ReturnType<typeof prepareRun>>;

/** Puts a prepared bot on the challenge. It trades from the next candle that closes. */
function attachRun(session: LivePaperChallengeSession, run: PreparedRun, autoTrade: boolean, now = Date.now()): void {
  addRun(run);
  session.run = {
    runId: run.runId,
    strategyId: run.strategy.id,
    strategyName: run.strategy.name,
    isScript: Boolean(run.strategy.pineSource?.trim()),
    inputs: run.session.inputList || [],
    attachedAt: now,
    // The bot trades as if its own capital were what the account holds now
    sizeFactor: session.equityUsd / run.session.equity!,
    booked: {},
  };
  session.autoTradeEnabled = autoTrade;
  session.strategy.name = run.strategy.name;
  session.lastSignalNote = 'Bot eingesetzt, wartet auf die nächste abgeschlossene Kerze.';
}

function requireSlot(store: PropFirmPersistentState): void {
  if (store.liveSessions.length >= MAX_CONCURRENT_LIVE_SESSIONS) {
    throw new Error(
      `Maximal ${MAX_CONCURRENT_LIVE_SESSIONS} Challenges gleichzeitig. Bitte zuerst eine beendete aus dem Cockpit nehmen.`
    );
  }
}

export async function startLivePaperChallenge(
  params: {
    preset: PropFirmPreset;
    /** Costs and labels for the challenge account. */
    strategy: Partial<PropFirmStrategySnapshot>;
    /** The strategy that trades: a script or one of the built-in ones, with its settings. */
    bot: StrategyDefinition;
    setupId?: string;
    setupLabel?: string;
    autoTradeEnabled?: boolean;
  },
  livePriceGetter?: LivePriceGetter
): Promise<{ state: PropFirmPersistentState; sessionId: string }> {
  const store = loadStore();
  requireSlot(store);
  const { bot } = params;
  if (!bot?.id || !bot.symbol || !bot.timeframe) throw new Error('Bitte eine Strategie für die Challenge wählen.');

  const run = await prepareRun(bot, fetchRunCandles(livePriceGetter));
  const session = await buildInitialLiveSession(
    { ...params, strategy: { ...params.strategy, name: bot.name, symbol: run.session.symbol, timeframe: bot.timeframe } },
    livePriceGetter
  );
  requireSlot(store);
  session.engine = 'STRATEGY';
  attachRun(session, run, params.autoTradeEnabled ?? true);
  addEvent(session, `Challenge gestartet mit „${bot.name}“.`);
  store.liveSessions.unshift(session);
  persistStore();
  return {
    state: getPropFirmPersistentState(),
    sessionId: session.id,
  };
}

function findSessionIndex(store: PropFirmPersistentState, sessionId?: string): number {
  if (store.liveSessions.length === 0) return -1;
  const clean = sanitizeSessionId(sessionId);
  if (!clean) return 0;
  return store.liveSessions.findIndex((s) => s.id === clean);
}

export async function controlLivePaperChallenge(
  action: ChallengeAction,
  sessionId?: string,
  livePriceGetter?: LivePriceGetter,
  bot?: StrategyDefinition
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  const idx = findSessionIndex(store, sessionId);
  if (idx < 0) {
    if (!sessionId) return getPropFirmPersistentState();
    throw Object.assign(new Error('Diese Challenge gibt es nicht mehr.'), { status: 404 });
  }
  const cur = store.liveSessions[idx];
  const refused = refusedAction(cur, action);
  if (refused) throw conflict(refused);
  if (changing.has(cur.id)) throw conflict('Für diese Challenge läuft schon eine Änderung.');

  if (action === 'RESET' || action === 'ATTACH_BOT' || action === 'ABANDON') {
    changing.add(cur.id);
    try {
      if (action === 'RESET') await startNewAttempt(cur, livePriceGetter);
      else if (action === 'ATTACH_BOT') await swapBot(cur, bot, livePriceGetter);
      else await endByUser(cur, 'ABANDONED', 'Challenge von Hand abgebrochen.', livePriceGetter);
    } finally {
      changing.delete(cur.id);
    }
    persistStore();
    return getPropFirmPersistentState();
  }

  const now = Date.now();
  if (action === 'CLEAR_ACTIVE' || action === 'REMOVE') {
    store.liveSessions.splice(idx, 1);
    removeRun(cur.run?.runId);
  } else if (action === 'PAUSE') {
    cur.status = 'PAUSED';
    addEvent(cur, 'Challenge pausiert.', now);
  } else if (action === 'RESUME') {
    cur.status = 'ACTIVE';
    addEvent(cur, 'Challenge fortgesetzt.', now);
  } else if (action === 'TOGGLE_AUTO') {
    cur.autoTradeEnabled = !cur.autoTradeEnabled;
    addEvent(cur, cur.autoTradeEnabled ? 'Auto-Strategie an.' : 'Auto-Strategie aus, der Bot öffnet keine neuen Trades.', now);
  } else if (action === 'DETACH_BOT') {
    detachBot(cur, now);
  }
  cur.updatedAt = now;
  persistStore();
  return getPropFirmPersistentState();
}

/** Takes the bot off. The account, its limits and all open positions stay as they are. */
function detachBot(session: LivePaperChallengeSession, now: number): void {
  const name = session.run?.strategyName ?? session.strategy.name;
  const old = session.run?.runId;
  session.engine = 'STRATEGY';
  session.run = null;
  session.autoTradeEnabled = false;
  session.lastSignalNote = 'Kein Bot eingesetzt.';
  addEvent(session, `Bot „${name}“ gelöst. Offene Positionen bleiben bestehen.`, now);
  persistStore();
  removeRun(old);
}

async function swapBot(
  session: LivePaperChallengeSession,
  bot: StrategyDefinition | undefined,
  livePriceGetter?: LivePriceGetter
): Promise<void> {
  if (!bot?.id || !bot.symbol) throw new Error('Bitte eine Strategie auswählen.');
  const { symbol, timeframe } = session.strategy;
  const wrongMarket = conflict(
    `Diese Challenge läuft auf ${symbol} ${timeframe}. Ein anderer Bot muss auf demselben Symbol und Zeitrahmen laufen.`
  );
  if (bot.timeframe !== timeframe) throw wrongMarket;
  const run = await prepareRun(bot, fetchRunCandles(livePriceGetter));
  if (run.session.symbol !== symbol) throw wrongMarket;
  if (!isChallengeValid(session)) throw conflict('Die Challenge ist inzwischen beendet.');
  if (session.run || usesOldLogic(session)) detachBot(session, Date.now());
  attachRun(session, run, true);
  addEvent(session, `Bot „${bot.name}“ eingesetzt.`);
}

/** Ends a valid challenge because the user wants it. This is not a failure. */
async function endByUser(
  session: LivePaperChallengeSession,
  status: 'ABANDONED' | 'RESET_NEW_ATTEMPT',
  reason: string,
  livePriceGetter?: LivePriceGetter
): Promise<void> {
  // Without open positions no price is needed, otherwise the last known real one has to do
  const price = session.openPositions.length
    ? await currentMarket(session, livePriceGetter).then((m) => m.markPrice, () => session.lastLivePrice)
    : session.lastLivePrice;
  if (!isChallengeValid(session)) throw conflict('Die Challenge ist inzwischen beendet.');
  liquidateAllAndTerminate(session, price, status, reason, 'CHALLENGE_ENDED', Date.now());
}

/** Archives the run and starts the same challenge again with a full account. */
async function startNewAttempt(cur: LivePaperChallengeSession, livePriceGetter?: LivePriceGetter): Promise<void> {
  const store = loadStore();
  const bot = getRun(cur.run?.runId)?.strategy;
  const run = bot ? await prepareRun(bot, fetchRunCandles(livePriceGetter)) : null;
  const fresh = await buildInitialLiveSession(
    {
      preset: cur.preset,
      strategy: cur.strategy,
      setupId: cur.setupId,
      setupLabel: cur.setupLabel,
      autoTradeEnabled: cur.autoTradeEnabled,
    },
    livePriceGetter
  );
  if (isChallengeValid(cur)) {
    await endByUser(cur, 'RESET_NEW_ATTEMPT', 'Neuer Versuch gestartet.', livePriceGetter);
  }
  const at = store.liveSessions.indexOf(cur);
  if (at < 0) throw conflict('Diese Challenge gibt es nicht mehr.');
  fresh.engine = cur.engine;
  if (cur.engine) fresh.run = null;
  if (run) attachRun(fresh, run, true);
  addEvent(fresh, 'Neuer Versuch gestartet.');
  store.liveSessions[at] = fresh;
  persistStore();
  removeRun(cur.run?.runId);
}

function computeFillPrice(
  midPrice: number,
  side: 'LONG' | 'SHORT',
  action: 'OPEN' | 'CLOSE',
  spreadBps: number,
  slippageBps: number
): number {
  const halfSpread = Math.max(0, spreadBps) / 20_000;
  const slip = Math.max(0, slippageBps) / 10_000;
  const buyAction =
    (side === 'LONG' && action === 'OPEN') || (side === 'SHORT' && action === 'CLOSE');
  return buyAction ? midPrice * (1 + halfSpread + slip) : midPrice * (1 - halfSpread - slip);
}

/** Prices between 1 and 100 need more than two decimals, or the rounding shows up in the result. */
const priceDigits = (price: number) => (price < 1 ? 8 : price < 100 ? 5 : 2);

function closePositionInternal(
  session: LivePaperChallengeSession,
  pos: LivePaperPosition,
  rawExitMidPrice: number,
  exitReason: LivePaperTradeLog['exitReason'],
  now: number,
  exitTime = now
): void {
  const fillExit = computeFillPrice(
    rawExitMidPrice,
    pos.side,
    'CLOSE',
    session.strategy.friction.spreadBps,
    session.strategy.friction.slippageBps
  );
  const priceDelta =
    pos.side === 'LONG' ? fillExit - pos.entryPrice : pos.entryPrice - fillExit;
  const grossPnlUsd = priceDelta * pos.quantity;
  const exitNotional = fillExit * pos.quantity;
  const exitFeeUsd = exitNotional * (Math.max(0, session.strategy.friction.commissionPctPerSide) / 100);
  const netPnlUsd = grossPnlUsd - pos.entryFeeUsd - exitFeeUsd;
  const totalFrictionUsd =
    pos.entryFeeUsd +
    exitFeeUsd +
    Math.abs(fillExit - rawExitMidPrice) * pos.quantity;
  const rMultiple =
    pos.stopLossPrice === null
      ? null
      : priceDelta / Math.max(pos.entryPrice * 0.001, Math.abs(pos.entryPrice - pos.stopLossPrice));

  session.balanceUsd = Number(Math.max(0, session.balanceUsd + grossPnlUsd - exitFeeUsd).toFixed(2));
  session.realizedPnlUsd = Number((session.realizedPnlUsd + netPnlUsd).toFixed(2));
  session.totalFeesPaidUsd = Number((session.totalFeesPaidUsd + exitFeeUsd).toFixed(2));
  session.dayTradedFlag = true;

  const logEntry: LivePaperTradeLog = {
    id: `lpt_${now}_${Math.floor(Math.random() * 1e9)}`,
    symbol: pos.symbol,
    side: pos.side,
    phase: session.phase,
    entryTime: pos.entryTime,
    exitTime,
    entryPrice: pos.entryPrice,
    exitPrice: Number(fillExit.toFixed(priceDigits(fillExit))),
    quantity: pos.quantity,
    notionalUsd: Number(pos.notionalUsd.toFixed(2)),
    grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
    feesAndSlippageUsd: Number(totalFrictionUsd.toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    rMultiple: rMultiple === null ? null : Number(rMultiple.toFixed(2)),
    exitReason,
    equityAfterUsd: session.balanceUsd,
    source: pos.entryId ? 'STRATEGY' : pos.reason.startsWith('Manuelle') ? 'MANUAL' : 'STRATEGY',
    entryReason: pos.reason,
  };

  session.trades.unshift(logEntry);
  if (session.trades.length > MAX_TRADES_PER_SESSION) {
    session.trades = session.trades.slice(0, MAX_TRADES_PER_SESSION);
  }
}

function liquidateAllAndTerminate(
  session: LivePaperChallengeSession,
  markPrice: number,
  status: LivePaperChallengeSession['status'],
  reason: string,
  exitReason: LivePaperTradeLog['exitReason'],
  now: number
): void {
  const remaining = [...session.openPositions];
  session.openPositions = [];
  for (const pos of remaining) {
    closePositionInternal(session, pos, markPrice, exitReason, now);
  }
  session.unrealizedPnlUsd = 0;
  session.equityUsd = session.balanceUsd;
  session.status = status;
  session.breachReason = reason;
  addEvent(session, reason, now);
  session.endedAt = now;
  session.updatedAt = now;
  session.equityHistory.push({
    timestamp: now,
    balanceUsd: session.balanceUsd,
    equityUsd: session.equityUsd,
    dailyFloorUsd: session.dailyFloorUsd,
    drawdownFloorUsd: session.drawdownFloorUsd,
  });
  recordSessionToHistory(session);
}

export function evaluateStrategyEntrySignal(
  strategy: PropFirmStrategySnapshot,
  candles: OHLCVCandle[]
): { side: 'LONG' | 'SHORT'; reason: string; atr: number } | null {
  if (candles.length < 4) return null;
  const i = candles.length - 1;
  const bar = candles[i];
  const prevBar = candles[i - 1];
  const prevPrevBar = candles[i - 2];
  const atr = bar.atr || Math.max(bar.close * 0.005, bar.high - bar.low);
  const cosPhi = bar.cosPhi ?? 0.65;
  const zScore = bar.zScore ?? 0;

  if (strategy.templateType !== 'RSI_COS_PHI' && cosPhi < strategy.cosPhiThreshold) return null;

  const emaFast = bar.emaFast || bar.close;
  const emaSlow = bar.emaSlow || bar.close;
  const prevFast = prevBar.emaFast || prevBar.close;
  const prevSlow = prevBar.emaSlow || prevBar.close;
  const vwap = bar.vwap || bar.close;

  let side: 'LONG' | 'SHORT' | null = null;
  let reason = '';

  if (strategy.templateType === 'RSI_COS_PHI') {
    const rsiSeries = computeWilderRsiSeries(candles.map((c) => c.close), 14);
    const signedNow = computeSignedCosPhi(emaFast, emaSlow, atr);
    const prevAtr = prevBar.atr || Math.max(prevBar.close * 0.005, prevBar.high - prevBar.low);
    const signedPrev = computeSignedCosPhi(prevFast, prevSlow, prevAtr);
    const signal = evaluateRsiCosPhiSignal(rsiSeries[i], signedNow, {
      rsi: rsiSeries[i - 1],
      signedCosPhi: signedPrev,
    });
    if (signal === 'LONG') {
      side = 'LONG';
      reason = `Live RSI(14)=${rsiSeries[i].toFixed(1)} < 30 + cos(φ)=${signedNow.toFixed(2)} > 0.60`;
    } else if (signal === 'SHORT') {
      side = 'SHORT';
      reason = `Live RSI(14)=${rsiSeries[i].toFixed(1)} > 70 + cos(φ)=${signedNow.toFixed(2)} < -0.60`;
    }
  } else if (strategy.templateType === 'SIGMA_ZSCORE') {
    const zThresh = strategy.zScoreThreshold || 1.4;
    if (zScore <= -zThresh && bar.close > bar.open) {
      side = 'LONG';
      reason = `Live OHLC Z-Score Reversion (Z=${zScore.toFixed(2)})`;
    } else if (zScore >= zThresh && bar.close < bar.open) {
      side = 'SHORT';
      reason = `Live OHLC Z-Score Reversion (Z=${zScore.toFixed(2)})`;
    }
  } else if (strategy.templateType === 'ATR_BREAKOUT') {
    const prevHigh = Math.max(prevBar.high, prevPrevBar.high);
    const prevLow = Math.min(prevBar.low, prevPrevBar.low);
    if (bar.close > prevHigh && emaFast >= emaSlow) {
      side = 'LONG';
      reason = `Live OHLC ATR Breakout über 2-Bar High`;
    } else if (bar.close < prevLow && emaFast <= emaSlow) {
      side = 'SHORT';
      reason = `Live OHLC ATR Breakdown unter 2-Bar Low`;
    }
  } else if (strategy.templateType === 'FLIP_SENSOR_1M') {
    if (bar.close > vwap && prevBar.close <= (prevBar.vwap || prevBar.close) && emaFast >= emaSlow * 0.999) {
      side = 'LONG';
      reason = `Live OHLC VWAP Flip Long`;
    } else if (bar.close < vwap && prevBar.close >= (prevBar.vwap || prevBar.close) && emaFast <= emaSlow * 1.001) {
      side = 'SHORT';
      reason = `Live OHLC VWAP Rejection Short`;
    }
  } else {
    const crossUp = emaFast > emaSlow && prevFast <= prevSlow;
    const crossDown = emaFast < emaSlow && prevFast >= prevSlow;
    const pullbackLong =
      emaFast > emaSlow && prevBar.low <= emaFast && bar.close > emaFast && bar.close > prevBar.high;
    const pullbackShort =
      emaFast < emaSlow && prevBar.high >= emaFast && bar.close < emaFast && bar.close < prevBar.low;

    if (crossUp || pullbackLong) {
      side = 'LONG';
      reason = crossUp
        ? `Live OHLC EMA(${strategy.fastPeriod}/${strategy.slowPeriod}) Cross Long`
        : `Live OHLC Trend-Pullback Long`;
    } else if (crossDown || pullbackShort) {
      side = 'SHORT';
      reason = crossDown
        ? `Live OHLC EMA(${strategy.fastPeriod}/${strategy.slowPeriod}) Cross Short`
        : `Live OHLC Trend-Pullback Short`;
    }
  }

  if (!side) return null;
  if (side === 'LONG' && strategy.direction === 'SHORT') return null;
  if (side === 'SHORT' && strategy.direction === 'LONG') return null;
  return { side, reason, atr };
}

function openPositionOnLiveOhlc(
  session: LivePaperChallengeSession,
  side: 'LONG' | 'SHORT',
  markPrice: number,
  atr: number,
  riskPct: number,
  reason: string,
  now: number,
  customTpR?: number
): LivePaperPosition {
  const fillEntry = computeFillPrice(
    markPrice,
    side,
    'OPEN',
    session.strategy.friction.spreadBps,
    session.strategy.friction.slippageBps
  );
  const slDist = Math.max(fillEntry * 0.0025, atr * session.strategy.slAtrMult);
  const tpMult = customTpR && customTpR > 0 ? customTpR : session.strategy.tpRMultiple;
  const tpDist = slDist * tpMult;
  const stopLossPrice = side === 'LONG' ? fillEntry - slDist : fillEntry + slDist;
  const takeProfitPrice = side === 'LONG' ? fillEntry + tpDist : fillEntry - tpDist;

  const riskBudgetUsd = Math.max(1, session.equityUsd * (riskPct / 100));
  const rawNotional = riskBudgetUsd / (slDist / fillEntry);
  const maxNotional = session.equityUsd * Math.max(1, session.strategy.leverage);
  const notionalUsd = Math.min(rawNotional, maxNotional);
  const quantity = notionalUsd / fillEntry;
  const entryFeeUsd = Number(
    (notionalUsd * (Math.max(0, session.strategy.friction.commissionPctPerSide) / 100)).toFixed(4)
  );

  session.balanceUsd = Number(Math.max(0, session.balanceUsd - entryFeeUsd).toFixed(2));
  session.totalFeesPaidUsd = Number((session.totalFeesPaidUsd + entryFeeUsd).toFixed(2));
  session.dayTradedFlag = true;

  const decimals = priceDigits(fillEntry);
  const pos: LivePaperPosition = {
    id: `lpp_${now}_${Math.floor(Math.random() * 100000)}`,
    symbol: session.strategy.symbol,
    side,
    entryTime: now,
    entryPrice: Number(fillEntry.toFixed(decimals)),
    currentPrice: Number(markPrice.toFixed(decimals)),
    stopLossPrice: Number(stopLossPrice.toFixed(decimals)),
    takeProfitPrice: Number(takeProfitPrice.toFixed(decimals)),
    quantity: Number(quantity.toFixed(6)),
    notionalUsd: Number(notionalUsd.toFixed(2)),
    riskPct,
    entryFeeUsd,
    unrealizedPnlUsd: Number((-Math.abs(fillEntry - markPrice) * quantity).toFixed(2)),
    worstIntraBarEquityDropUsd: 0,
    reason,
  };
  session.openPositions.push(pos);
  return pos;
}

export async function openManualLivePaperOrder(
  params: {
    sessionId?: string;
    side: 'LONG' | 'SHORT';
    riskPct?: number;
    tpRMultiple?: number;
    /** One per click. The same id never opens a second position. */
    requestId?: string;
  },
  livePriceGetter?: LivePriceGetter
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  const idx = findSessionIndex(store, params.sessionId);
  const session = idx >= 0 ? store.liveSessions[idx] : null;
  const check = () => {
    if (!session || session.status !== 'ACTIVE') throw conflict('Diese Challenge läuft gerade nicht.');
    if (session.openPositions.filter((p) => !p.entryId).length >= 6) {
      throw conflict('Maximal 6 gleichzeitige Positionen von Hand pro Challenge.');
    }
    return session;
  };
  if (session && params.requestId && session.requestIds?.includes(params.requestId)) {
    return getPropFirmPersistentState();
  }
  check();
  if (params.requestId) {
    session!.requestIds = [params.requestId, ...(session!.requestIds || [])].slice(0, MAX_REQUEST_IDS);
  }
  try {
    const { candles, provider, markPrice } = await currentMarket(session!, livePriceGetter);
    const active = check(); // the challenge may have ended meanwhile
    const lastBar = candles[candles.length - 1];
    const atr = lastBar.atr || Math.max(markPrice * 0.005, lastBar.high - lastBar.low);
    const riskPct = clampNum(
      Number(params.riskPct ?? active.strategy.riskPerTradePct),
      0.1,
      10,
      active.strategy.riskPerTradePct
    );
    const now = Date.now();
    openPositionOnLiveOhlc(
      active,
      params.side,
      markPrice,
      atr,
      riskPct,
      `Manuelle Live-OHLC Order (${params.side})`,
      now,
      params.tpRMultiple
    );
    await evaluateSessionAgainstOhlc(active, candles, provider, markPrice, now);
  } catch (err) {
    if (params.requestId) session!.requestIds = session!.requestIds?.filter((id) => id !== params.requestId);
    throw err;
  }
  persistStore();
  return getPropFirmPersistentState();
}

export async function closeLivePaperPositionById(
  positionId: string,
  sessionId?: string,
  livePriceGetter?: LivePriceGetter
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  const cleanSessionId = sanitizeSessionId(sessionId);
  const session = store.liveSessions.find((s) =>
    cleanSessionId ? s.id === cleanSessionId : s.openPositions.some((p) => p.id === positionId)
  );
  if (!session) throw new Error('Live-Paper-Session nicht gefunden.');
  if (!session.openPositions.some((p) => p.id === positionId)) throw conflict('Diese Position ist schon geschlossen.');

  const { candles, provider, markPrice } = await currentMarket(session, livePriceGetter);
  // Look it up again: a second click, the strategy or a rule may have closed it meanwhile
  const pos = session.openPositions.find((p) => p.id === positionId);
  if (!pos) return getPropFirmPersistentState();
  const now = Date.now();
  session.openPositions = session.openPositions.filter((p) => p !== pos);
  closePositionInternal(session, pos, markPrice, 'MANUAL', now);
  const entry = pos.entryId && pos.runId === session.run?.runId ? session.run?.booked?.[pos.entryId] : undefined;
  if (entry) entry.closed = entry.quantity; // the strategy's own exit books nothing any more
  if (session.status === 'PAUSED') revalue(session, markPrice);
  await evaluateSessionAgainstOhlc(session, candles, provider, markPrice, now);
  persistStore();
  return getPropFirmPersistentState();
}

/** Values the open positions at a price. */
function revalue(session: LivePaperChallengeSession, markPrice: number): void {
  for (const pos of session.openPositions) {
    pos.currentPrice = markPrice;
    const delta = pos.side === 'LONG' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
    pos.unrealizedPnlUsd = Number((delta * pos.quantity).toFixed(2));
  }
  session.unrealizedPnlUsd = Number(session.openPositions.reduce((sum, p) => sum + p.unrealizedPnlUsd, 0).toFixed(2));
  session.equityUsd = Number((session.balanceUsd + session.unrealizedPnlUsd).toFixed(2));
}

/** Opens a trade of the strategy at the strategy's own price, with the costs of the challenge. */
function openStrategyPosition(
  session: LivePaperChallengeSession,
  step: { entryId: string; side: 'LONG' | 'SHORT'; quantity: number; price: number; time: number }
): void {
  const run = session.run!;
  const { friction } = session.strategy;
  const entryPrice = computeFillPrice(step.price, step.side, 'OPEN', friction.spreadBps, friction.slippageBps);
  const quantity = step.quantity * run.sizeFactor;
  const notionalUsd = entryPrice * quantity;
  const entryFeeUsd = Number((notionalUsd * (Math.max(0, friction.commissionPctPerSide) / 100)).toFixed(4));
  session.balanceUsd = Number(Math.max(0, session.balanceUsd - entryFeeUsd).toFixed(2));
  session.totalFeesPaidUsd = Number((session.totalFeesPaidUsd + entryFeeUsd).toFixed(2));
  session.dayTradedFlag = true;
  session.openPositions.push({
    id: `lpp_${Date.now()}_${Math.floor(Math.random() * 1e9)}`,
    symbol: session.strategy.symbol,
    side: step.side,
    entryTime: step.time,
    entryPrice,
    currentPrice: step.price,
    stopLossPrice: null,
    takeProfitPrice: null,
    quantity,
    notionalUsd,
    riskPct: null,
    entryFeeUsd,
    unrealizedPnlUsd: 0,
    worstIntraBarEquityDropUsd: 0,
    reason: `Signal von „${run.strategyName}“`,
    runId: run.runId,
    entryId: step.entryId,
  });
}

/** Closes a share (0 to 1) of a position. */
function closeShare(
  session: LivePaperChallengeSession,
  pos: LivePaperPosition,
  share: number,
  price: number,
  exitReason: LivePaperTradeLog['exitReason'],
  exitTime: number
): void {
  const rest = 1 - share;
  const part = { ...pos, quantity: pos.quantity * share, notionalUsd: pos.notionalUsd * share, entryFeeUsd: pos.entryFeeUsd * share };
  if (rest < 1e-9) {
    session.openPositions = session.openPositions.filter((p) => p !== pos);
  } else {
    pos.quantity *= rest;
    pos.notionalUsd *= rest;
    pos.entryFeeUsd *= rest;
  }
  closePositionInternal(session, part, price, exitReason, Date.now(), exitTime);
}

/** Closes what the current bot still holds, because its strategy can't go on. */
function closeBotPositions(session: LivePaperChallengeSession, price: number): void {
  const now = Date.now();
  for (const pos of session.openPositions.filter((p) => p.runId === session.run!.runId)) {
    closeShare(session, pos, 1, price, 'STRATEGY_STOPPED', now);
  }
}

const clock = (t: number) => new Date(t).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });

/** Brings the challenge account in line with the run of its bot. */
function bookRun(session: LivePaperChallengeSession, run: StoredSession, outcome: RunOutcome): void {
  const bot = session.run!;
  const before = JSON.stringify([bot.lastError, bot.stoppedReason]);
  bot.booked ||= {};
  bot.lastError = outcome.retry ? outcome.error : null;
  let changed = false;

  if (outcome.restarted) {
    closeBotPositions(session, run.lastPrice);
    bot.booked = {};
    addEvent(session, `Keine Kursprüfung seit ${clock(outcome.from)}. Der Bot hat neu begonnen, verpasste Signale werden nicht nachgehandelt.`);
    changed = true;
    // The new run has its own equity, so the order size must fit it again
    revalue(session, session.lastLivePrice);
    if (run.equity && run.equity > 0) {
      bot.sizeFactor = session.equityUsd / run.equity;
    } else {
      bot.stoppedReason = 'Die Strategie hat im Backtest ihr Kapital verloren.';
      addEvent(session, `Bot gestoppt: ${bot.stoppedReason}`);
    }
  } else if (outcome.error && !outcome.retry) {
    closeBotPositions(session, run.lastPrice);
    bot.stoppedReason = outcome.error;
    addEvent(session, `Bot gestoppt: ${outcome.error}`);
  } else {
    let missed = 0;
    for (const step of bookingSteps(run.trades, bot.booked, run.lastBarTime)) {
      changed = true;
      if (step.type === 'OPEN' && !session.autoTradeEnabled) {
        markBooked(bot.booked, { ...step, type: 'SKIP', entryTime: step.time });
        continue;
      }
      if (step.type === 'SKIP') missed++;
      if (step.type === 'OPEN') openStrategyPosition(session, step);
      if (step.type === 'CLOSE') {
        const entry = bot.booked[step.entryId];
        const pos = session.openPositions.find((p) => p.runId === bot.runId && p.entryId === step.entryId);
        const share = Math.min(1, step.quantity / (entry.quantity - entry.closed));
        if (pos) {
          closeShare(session, pos, share, step.price ?? run.lastPrice, 'STRATEGY', step.price === null ? Date.now() : step.time);
        }
      }
      markBooked(bot.booked, step);
    }
    const barMs = PINE_TIMEFRAMES[run.timeframe].ms;
    if (missed || run.lastBarTime - outcome.from > 2 * barMs) {
      addEvent(
        session,
        `Lücke von ${clock(outcome.from + barMs)} bis ${clock(run.lastBarTime + barMs)} (App aus, Pause oder keine Kurse). ${missed} verpasste Signale wurden nicht nachgehandelt.`
      );
      changed = true;
    }
  }
  if (changed) revalue(session, session.lastLivePrice);
  if (changed || before !== JSON.stringify([bot.lastError, bot.stoppedReason])) {
    session.updatedAt = Date.now();
    persistStore();
  }
}

let checkedRuns = false;

/** Runs the bots of all active challenges once. Separate from the rule watcher, because a script can take long. */
export async function tickChallengeBots(livePriceGetter?: LivePriceGetter, now?: number): Promise<void> {
  const store = loadStore();
  if (!checkedRuns) {
    checkedRuns = true;
    keepOnlyRuns(store.liveSessions.flatMap((s) => (s.run ? [s.run.runId] : [])));
  }
  const sessionOf = (runId: string) =>
    store.liveSessions.find((s) => s.status === 'ACTIVE' && s.run?.runId === runId && !s.run.stoppedReason);
  const active = store.liveSessions.flatMap((s) => (s.run && sessionOf(s.run.runId) ? [s.run.runId] : []));
  await tickRuns(
    active,
    fetchRunCandles(livePriceGetter),
    (runId, run, outcome) => {
      const session = sessionOf(runId);
      if (session) bookRun(session, run, outcome);
    },
    now
  );
}

/** All positions were closed for the next phase. The bot must not close them again and starts at full size. */
function continueBotInNextPhase(session: LivePaperChallengeSession): void {
  const bot = session.run;
  if (!bot) return;
  for (const entry of Object.values(bot.booked || {})) entry.closed = entry.quantity;
  const equity = getRun(bot.runId)?.session.equity;
  if (equity && equity > 0) bot.sizeFactor = session.preset.accountSizeUsd / equity;
}

async function evaluateSessionAgainstOhlc(
  session: LivePaperChallengeSession,
  candles: OHLCVCandle[],
  provider: DataProviderId,
  markPrice: number,
  now: number
): Promise<void> {
  if (session.status !== 'ACTIVE') return;

  const acc = session.preset.accountSizeUsd;
  const maxLossDollars = acc * (session.preset.maxTotalLossPct / 100);
  const hasDailyLimit = session.preset.maxDailyLossPct > 0;
  const lastBar = candles[candles.length - 1];

  // 1. 00:00 Server-Time (UTC) Daily Reset using max(dayStartBalance, dayStartEquity)
  const todayKey = getUtcDayKey(now);
  if (session.utcDayKey !== todayKey) {
    if (session.preset.drawdownMode === 'TRAILING_EOD' && session.equityUsd > session.highWaterMarkUsd) {
      session.highWaterMarkUsd = session.equityUsd;
      session.drawdownFloorUsd = Number(
        Math.min(acc, session.highWaterMarkUsd - maxLossDollars).toFixed(2)
      );
    }
    if (session.dayTradedFlag || session.openPositions.length > 0) {
      session.totalDays += 1;
      session.phaseDay += 1;
    }
    session.utcDayKey = todayKey;
    session.dayStartBalanceUsd = session.balanceUsd;
    session.dayStartEquityUsd = session.equityUsd;
    session.dailyBaselineUsd = Number(Math.max(session.balanceUsd, session.equityUsd).toFixed(2));
    session.dailyFloorUsd = hasDailyLimit
      ? Number((session.dailyBaselineUsd - acc * (session.preset.maxDailyLossPct / 100)).toFixed(2))
      : session.drawdownFloorUsd;
    session.dayTradedFlag = session.openPositions.length > 0;

    if (session.phaseDay > session.preset.maxTradingDays) {
      liquidateAllAndTerminate(
        session,
        markPrice,
        'TIMED_OUT',
        `Maximale Handelstage (${session.preset.maxTradingDays}) in Phase ${session.phase === 3 ? 'Funded' : session.phase} abgelaufen.`,
        'RULE_BREACH',
        now
      );
      return;
    }
  }

  // 2. Check SL/TP exits + intra-bar MAE worst-case equity on all open positions
  let worstIntraBarPortfolioDrop = 0;
  for (let i = session.openPositions.length - 1; i >= 0; i--) {
    const pos = session.openPositions[i];
    const barApplies = lastBar.time >= pos.entryTime - 60_000;
    const intraLow = barApplies ? Math.min(markPrice, lastBar.low) : markPrice;
    const intraHigh = barApplies ? Math.max(markPrice, lastBar.high) : markPrice;

    const worstPrice = pos.side === 'LONG' ? intraLow : intraHigh;
    const worstDelta =
      pos.side === 'LONG' ? worstPrice - pos.entryPrice : pos.entryPrice - worstPrice;
    worstIntraBarPortfolioDrop += worstDelta * pos.quantity;

    if (pos.stopLossPrice === null || pos.takeProfitPrice === null) {
      // The strategy decides the exit
    } else if (pos.side === 'LONG') {
      if (intraLow <= pos.stopLossPrice) {
        session.openPositions.splice(i, 1);
        closePositionInternal(session, pos, pos.stopLossPrice, 'SL', now);
        continue;
      }
      if (intraHigh >= pos.takeProfitPrice) {
        session.openPositions.splice(i, 1);
        closePositionInternal(session, pos, pos.takeProfitPrice, 'TP', now);
        continue;
      }
    } else {
      if (intraHigh >= pos.stopLossPrice) {
        session.openPositions.splice(i, 1);
        closePositionInternal(session, pos, pos.stopLossPrice, 'SL', now);
        continue;
      }
      if (intraLow <= pos.takeProfitPrice) {
        session.openPositions.splice(i, 1);
        closePositionInternal(session, pos, pos.takeProfitPrice, 'TP', now);
        continue;
      }
    }

    pos.currentPrice = markPrice;
    const liveDelta =
      pos.side === 'LONG' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
    pos.unrealizedPnlUsd = Number((liveDelta * pos.quantity).toFixed(2));
  }

  const floatingPnl = session.openPositions.reduce((accSum, p) => accSum + p.unrealizedPnlUsd, 0);
  session.unrealizedPnlUsd = Number(floatingPnl.toFixed(2));
  session.equityUsd = Number((session.balanceUsd + floatingPnl).toFixed(2));
  const intraBarWorstEquity = Number((session.balanceUsd + worstIntraBarPortfolioDrop).toFixed(2));
  const effectiveEquityCheck = Math.min(session.equityUsd, intraBarWorstEquity);

  if (session.preset.drawdownMode === 'TRAILING_INTRADAY' && session.equityUsd > session.highWaterMarkUsd) {
    session.highWaterMarkUsd = session.equityUsd;
    session.drawdownFloorUsd = Number(
      Math.min(acc, session.highWaterMarkUsd - maxLossDollars).toFixed(2)
    );
  }

  const dayProfit = Math.max(0, session.equityUsd - session.dayStartEquityUsd);
  if (dayProfit > session.bestSingleDayProfitUsd) {
    session.bestSingleDayProfitUsd = Number(dayProfit.toFixed(2));
  }
  const totalPhaseProfit = session.equityUsd - acc;
  session.consistencyPct =
    totalPhaseProfit > 0
      ? Number(Math.min(100, (session.bestSingleDayProfitUsd / totalPhaseProfit) * 100).toFixed(1))
      : 0;

  // 3. Enforce Daily Loss & Max Drawdown Rules IMMEDIATELY on touch
  if (hasDailyLimit && effectiveEquityCheck <= session.dailyFloorUsd) {
    liquidateAllAndTerminate(
      session,
      markPrice,
      'FAILED_DAILY_LOSS',
      `Daily Loss Limit (-${session.preset.maxDailyLossPct}% ab Basis $${session.dailyBaselineUsd.toFixed(0)}) berührt ($${effectiveEquityCheck.toFixed(2)} <= $${session.dailyFloorUsd.toFixed(2)})`,
      'RULE_BREACH',
      now
    );
    return;
  }

  if (effectiveEquityCheck <= session.drawdownFloorUsd) {
    liquidateAllAndTerminate(
      session,
      markPrice,
      'FAILED_MAX_DRAWDOWN',
      `Max Drawdown (${session.preset.drawdownMode} -${session.preset.maxTotalLossPct}%) berührt ($${effectiveEquityCheck.toFixed(2)} <= $${session.drawdownFloorUsd.toFixed(2)})`,
      'RULE_BREACH',
      now
    );
    return;
  }

  // 4. Evaluate Phase Target / Promotion / Funded Completion
  const consistencyOk =
    session.preset.consistencyMaxDayPct <= 0 ||
    totalPhaseProfit <= 0 ||
    session.bestSingleDayProfitUsd / totalPhaseProfit <= session.preset.consistencyMaxDayPct / 100;

  if (
    session.equityUsd >= session.phaseTargetUsd &&
    session.phaseDay >= session.preset.minTradingDays &&
    consistencyOk
  ) {
    if (session.phase === 1 && session.preset.phase2TargetPct > 0) {
      const openSnap = [...session.openPositions];
      session.openPositions = [];
      for (const pos of openSnap) closePositionInternal(session, pos, markPrice, 'PHASE_COMPLETE', now);
      session.phase = 2;
      session.phaseDay = 1;
      session.balanceUsd = acc;
      session.equityUsd = acc;
      session.unrealizedPnlUsd = 0;
      session.dayStartBalanceUsd = acc;
      session.dayStartEquityUsd = acc;
      session.dailyBaselineUsd = acc;
      session.highWaterMarkUsd = acc;
      session.drawdownFloorUsd = Number((acc - maxLossDollars).toFixed(2));
      session.dailyFloorUsd = hasDailyLimit
        ? Number((acc - acc * (session.preset.maxDailyLossPct / 100)).toFixed(2))
        : session.drawdownFloorUsd;
      session.phaseTargetUsd = Number((acc * (1 + session.preset.phase2TargetPct / 100)).toFixed(2));
      session.bestSingleDayProfitUsd = 0;
      session.consistencyPct = 0;
      continueBotInNextPhase(session);
      addEvent(session, 'Phase 1 bestanden.', now);
      session.lastSignalNote = `Phase 1 bestanden — Aufstieg in Phase 2 (Ziel +${session.preset.phase2TargetPct}%)`;
    } else if (session.phase === 1 || session.phase === 2) {
      const openSnap = [...session.openPositions];
      session.openPositions = [];
      for (const pos of openSnap) closePositionInternal(session, pos, markPrice, 'PHASE_COMPLETE', now);
      session.phase = 3;
      session.phaseDay = 1;
      session.balanceUsd = acc;
      session.equityUsd = acc;
      session.unrealizedPnlUsd = 0;
      session.dayStartBalanceUsd = acc;
      session.dayStartEquityUsd = acc;
      session.dailyBaselineUsd = acc;
      session.highWaterMarkUsd = acc;
      session.drawdownFloorUsd = Number((acc - maxLossDollars).toFixed(2));
      session.dailyFloorUsd = hasDailyLimit
        ? Number((acc - acc * (session.preset.maxDailyLossPct / 100)).toFixed(2))
        : session.drawdownFloorUsd;
      session.phaseTargetUsd = Number((acc * (1 + session.preset.payoutTargetPct / 100)).toFixed(2));
      session.bestSingleDayProfitUsd = 0;
      session.consistencyPct = 0;
      continueBotInNextPhase(session);
      addEvent(session, 'Evaluation bestanden, Funded-Konto aktiv.', now);
      session.lastSignalNote = `Evaluation bestanden — Funded Account aktiv (Payout-Ziel +${session.preset.payoutTargetPct}%)`;
    } else {
      liquidateAllAndTerminate(
        session,
        markPrice,
        'PASSED_FUNDED',
        `Funded Payout Target (+${session.preset.payoutTargetPct}%) mit Live-OHLC erreicht ($${session.equityUsd.toFixed(2)})!`,
        'PHASE_COMPLETE',
        now
      );
      return;
    }
  }

  // 5. Auto-Execute Strategy Signals on fresh live OHLC bar
  if (
    usesOldLogic(session) &&
    session.autoTradeEnabled &&
    lastBar.time > session.lastOhlcBarTime &&
    session.openPositions.length < 3
  ) {
    const sig = evaluateStrategyEntrySignal(session.strategy, candles);
    if (sig) {
      openPositionOnLiveOhlc(
        session,
        sig.side,
        markPrice,
        sig.atr,
        session.strategy.riskPerTradePct,
        sig.reason,
        now
      );
      session.lastSignalNote = sig.reason;
    } else {
      session.lastSignalNote = `Live-OHLC Scan (${provider} · ${session.strategy.symbol} @ $${markPrice.toFixed(markPrice < 1 ? 5 : 2)}): Kein Entry-Setup`;
    }
  } else {
    session.lastSignalNote = `Live-OHLC Watcher aktiv (${provider} · $${markPrice.toFixed(markPrice < 1 ? 5 : 2)})`;
  }

  session.lastOhlcBarTime = Math.max(session.lastOhlcBarTime, lastBar.time);
  session.lastLivePrice = markPrice;
  session.lastProvider = provider;
  session.lastTickAt = now;
  session.updatedAt = now;

  const prevPt = session.equityHistory[session.equityHistory.length - 1];
  if (
    !prevPt ||
    Math.abs(prevPt.equityUsd - session.equityUsd) >= 0.01 ||
    now - prevPt.timestamp >= 20_000
  ) {
    session.equityHistory.push({
      timestamp: now,
      balanceUsd: session.balanceUsd,
      equityUsd: session.equityUsd,
      dailyFloorUsd: session.dailyFloorUsd,
      drawdownFloorUsd: session.drawdownFloorUsd,
    });
    if (session.equityHistory.length > MAX_EQUITY_POINTS) {
      // Thin out the older half, so that the whole course stays visible
      const half = Math.floor(session.equityHistory.length / 2);
      session.equityHistory = session.equityHistory.filter((_, i) => i === 0 || i >= half || i % 2 === 0);
    }
  }
}

export async function tickLivePaperChallenge(
  livePriceGetter?: LivePriceGetter,
  targetSessionId?: string
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  const cleanTargetId = sanitizeSessionId(targetSessionId);
  const targets = store.liveSessions.filter((s) => {
    if (s.status !== 'ACTIVE') return false;
    if (cleanTargetId) return s.id === cleanTargetId;
    return true;
  });

  if (targets.length === 0) {
    return getPropFirmPersistentState();
  }

  // Shared live OHLC cache keyed by (symbol, timeframe) so parallel sessions share 1 upstream fetch
  const ohlcCache = new Map<
    string,
    { rawCandles: OHLCVCandle[]; provider: DataProviderId; markPrice: number }
  >();

  const uniqueKeys = new Map<string, { symbol: string; timeframe: PropFirmStrategySnapshot['timeframe'] }>();
  for (const s of targets) {
    const key = `${s.strategy.symbol}::${s.strategy.timeframe}`;
    if (!uniqueKeys.has(key)) {
      uniqueKeys.set(key, { symbol: s.strategy.symbol, timeframe: s.strategy.timeframe });
    }
  }

  await Promise.allSettled(
    Array.from(uniqueKeys.entries()).map(async ([key, meta]) => {
      const market = await fetchMarket(
        meta.symbol,
        meta.timeframe,
        120,
        livePriceGetter
      );
      if (market.isSynthetic) return; // rules are only checked on real prices
      const lastBar = market.candles[market.candles.length - 1];
      const liveAnchor = livePriceGetter?.(market.symbol);
      const markPrice = liveAnchor && liveAnchor > 0 ? liveAnchor : lastBar.close;
      ohlcCache.set(key, {
        rawCandles: market.candles,
        provider: market.activeProvider,
        markPrice,
      });
    })
  );

  const now = Date.now();
  for (const session of targets) {
    const key = `${session.strategy.symbol}::${session.strategy.timeframe}`;
    const cached = ohlcCache.get(key);
    if (!cached || cached.rawCandles.length === 0) continue;
    const enriched = enrichCandlesWithIndicators(
      cached.rawCandles,
      session.strategy.fastPeriod,
      session.strategy.slowPeriod
    );
    await evaluateSessionAgainstOhlc(session, enriched, cached.provider, cached.markPrice, now);
  }

  persistStore();
  return getPropFirmPersistentState();
}
