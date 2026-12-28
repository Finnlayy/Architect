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

const PROP_FIRM_STORE_PATH = path.resolve(process.cwd(), '.omega_prop_firm_store.json');
export const MAX_CONCURRENT_LIVE_SESSIONS = 10;
const MAX_SETUPS = 100;
const MAX_HISTORY = 150;
const MAX_EQUITY_POINTS = 360;
const MAX_TRADES_PER_SESSION = 500;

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

export function getPropFirmPersistentState(): PropFirmPersistentState {
  const s = loadStore();
  return {
    setups: [...s.setups],
    liveSessions: s.liveSessions.map((sess) => ({ ...sess })),
    activeLive: s.liveSessions[0] ? { ...s.liveSessions[0] } : null,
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
  livePriceGetter?: (sym: string) => number | undefined
): Promise<LivePaperChallengeSession> {
  const safePreset = sanitizePropFirmPreset(params.preset);
  const safeStrategy = sanitizeStrategySnapshot(params.strategy || {});

  // Verify initial live OHLC data availability right at start
  const market = await fetchCascadedMarketData(
    safeStrategy.symbol,
    safeStrategy.timeframe,
    120,
    livePriceGetter
  );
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

export async function startLivePaperChallenge(
  params: {
    preset: PropFirmPreset;
    strategy: Partial<PropFirmStrategySnapshot>;
    setupId?: string;
    setupLabel?: string;
    autoTradeEnabled?: boolean;
  },
  livePriceGetter?: (sym: string) => number | undefined
): Promise<{ state: PropFirmPersistentState; sessionId: string }> {
  const store = loadStore();
  if (store.liveSessions.length >= MAX_CONCURRENT_LIVE_SESSIONS) {
    throw new Error(
      `Maximal ${MAX_CONCURRENT_LIVE_SESSIONS} parallele Live-Paper-Sessions erreicht. Bitte entferne oder archiviere zuerst eine bestehende Session.`
    );
  }

  const session = await buildInitialLiveSession(params, livePriceGetter);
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
  action: 'PAUSE' | 'RESUME' | 'RESET' | 'TOGGLE_AUTO' | 'CLEAR_ACTIVE' | 'REMOVE',
  sessionId?: string,
  livePriceGetter?: (sym: string) => number | undefined
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  const idx = findSessionIndex(store, sessionId);
  if (idx < 0) return getPropFirmPersistentState();
  const cur = store.liveSessions[idx];

  if (action === 'CLEAR_ACTIVE' || action === 'REMOVE') {
    store.liveSessions.splice(idx, 1);
    persistStore();
    return getPropFirmPersistentState();
  }

  if (action === 'RESET') {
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
    fresh.id = cur.id;
    store.liveSessions[idx] = fresh;
    persistStore();
    return getPropFirmPersistentState();
  }

  if (action === 'PAUSE' && cur.status === 'ACTIVE') {
    cur.status = 'PAUSED';
    cur.updatedAt = Date.now();
  } else if (action === 'RESUME' && cur.status === 'PAUSED') {
    cur.status = 'ACTIVE';
    cur.updatedAt = Date.now();
  } else if (action === 'TOGGLE_AUTO') {
    cur.autoTradeEnabled = !cur.autoTradeEnabled;
    cur.updatedAt = Date.now();
  }

  persistStore();
  return getPropFirmPersistentState();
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

function closePositionInternal(
  session: LivePaperChallengeSession,
  pos: LivePaperPosition,
  rawExitMidPrice: number,
  exitReason: LivePaperTradeLog['exitReason'],
  now: number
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
  const riskDist = Math.max(pos.entryPrice * 0.001, Math.abs(pos.entryPrice - pos.stopLossPrice));
  const rMultiple = priceDelta / riskDist;

  session.balanceUsd = Number(Math.max(0, session.balanceUsd + grossPnlUsd - exitFeeUsd).toFixed(2));
  session.realizedPnlUsd = Number((session.realizedPnlUsd + netPnlUsd).toFixed(2));
  session.totalFeesPaidUsd = Number((session.totalFeesPaidUsd + exitFeeUsd).toFixed(2));
  session.dayTradedFlag = true;

  const logEntry: LivePaperTradeLog = {
    id: `lpt_${now}_${Math.floor(Math.random() * 10000)}`,
    symbol: pos.symbol,
    side: pos.side,
    phase: session.phase,
    entryTime: pos.entryTime,
    exitTime: now,
    entryPrice: pos.entryPrice,
    exitPrice: Number(fillExit.toFixed(fillExit < 1 ? 6 : 2)),
    quantity: pos.quantity,
    notionalUsd: Number(pos.notionalUsd.toFixed(2)),
    grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
    feesAndSlippageUsd: Number(totalFrictionUsd.toFixed(2)),
    netPnlUsd: Number(netPnlUsd.toFixed(2)),
    rMultiple: Number(rMultiple.toFixed(2)),
    exitReason,
    equityAfterUsd: session.balanceUsd,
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

  const decimals = fillEntry < 1 ? 6 : 2;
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
  },
  livePriceGetter?: (sym: string) => number | undefined
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  const idx = findSessionIndex(store, params.sessionId);
  const session = idx >= 0 ? store.liveSessions[idx] : null;
  if (!session || session.status !== 'ACTIVE') {
    throw new Error('Keine aktive Live-Paper-Session ausgewählt.');
  }
  if (session.openPositions.length >= 6) {
    throw new Error('Maximal 6 gleichzeitige Positionen pro Live-Paper-Challenge.');
  }

  const market = await fetchCascadedMarketData(
    session.strategy.symbol,
    session.strategy.timeframe,
    120,
    livePriceGetter
  );
  const candles = enrichCandlesWithIndicators(
    market.candles,
    session.strategy.fastPeriod,
    session.strategy.slowPeriod
  );
  const lastBar = candles[candles.length - 1];
  const liveAnchor = livePriceGetter?.(market.symbol);
  const markPrice = liveAnchor && liveAnchor > 0 ? liveAnchor : lastBar.close;
  const atr = lastBar.atr || Math.max(markPrice * 0.005, lastBar.high - lastBar.low);
  const riskPct = clampNum(
    Number(params.riskPct ?? session.strategy.riskPerTradePct),
    0.1,
    10,
    session.strategy.riskPerTradePct
  );
  const now = Date.now();

  openPositionOnLiveOhlc(
    session,
    params.side,
    markPrice,
    atr,
    riskPct,
    `Manuelle Live-OHLC Order (${params.side})`,
    now,
    params.tpRMultiple
  );
  session.lastLivePrice = markPrice;
  session.lastProvider = market.activeProvider;
  session.lastTickAt = now;
  session.updatedAt = now;

  await evaluateSessionAgainstOhlc(session, candles, market.activeProvider, markPrice, now);
  persistStore();
  return getPropFirmPersistentState();
}

export async function closeLivePaperPositionById(
  positionId: string,
  sessionId?: string,
  livePriceGetter?: (sym: string) => number | undefined
): Promise<PropFirmPersistentState> {
  const store = loadStore();
  let session: LivePaperChallengeSession | undefined;
  const cleanSessionId = sanitizeSessionId(sessionId);

  if (cleanSessionId) {
    session = store.liveSessions.find((s) => s.id === cleanSessionId);
  } else {
    session = store.liveSessions.find((s) => s.openPositions.some((p) => p.id === positionId));
  }
  if (!session) throw new Error('Live-Paper-Session nicht gefunden.');

  const idx = session.openPositions.findIndex((p) => p.id === positionId);
  if (idx < 0) throw new Error('Position nicht gefunden.');

  const market = await fetchCascadedMarketData(
    session.strategy.symbol,
    session.strategy.timeframe,
    120,
    livePriceGetter
  );
  const candles = enrichCandlesWithIndicators(
    market.candles,
    session.strategy.fastPeriod,
    session.strategy.slowPeriod
  );
  const lastBar = candles[candles.length - 1];
  const liveAnchor = livePriceGetter?.(market.symbol);
  const markPrice = liveAnchor && liveAnchor > 0 ? liveAnchor : lastBar.close;
  const now = Date.now();

  const [pos] = session.openPositions.splice(idx, 1);
  closePositionInternal(session, pos, markPrice, 'MANUAL', now);
  await evaluateSessionAgainstOhlc(session, candles, market.activeProvider, markPrice, now);
  persistStore();
  return getPropFirmPersistentState();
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

    if (pos.side === 'LONG') {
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
      session.equityHistory = session.equityHistory.slice(-MAX_EQUITY_POINTS);
    }
  }
}

export async function tickLivePaperChallenge(
  livePriceGetter?: (sym: string) => number | undefined,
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
      const market = await fetchCascadedMarketData(
        meta.symbol,
        meta.timeframe,
        120,
        livePriceGetter
      );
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
