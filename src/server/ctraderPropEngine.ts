import fs from 'node:fs';
import path from 'node:path';
import type {
  CtraderAccountSummary,
  CtraderConnectionState,
  CtraderDealRecord,
  CtraderEnvironment,
  CtraderEquityPoint,
  CtraderExecutionMode,
  CtraderOpenPosition,
  CtraderPropChallengeBinding,
  CtraderPropChallengeMetrics,
  CtraderPropStatusPayload,
  CtraderSafetyAuditLog,
  PropFirmPreset,
  PropFirmStrategySnapshot,
  TimeframeId,
} from '../types/terminal.ts';
import {
  PROP_FIRM_PRESETS,
  sanitizePropFirmPreset,
} from '../engine/propFirmSimulator.ts';
import {
  enrichCandlesWithIndicators,
  fetchCascadedMarketData,
} from './terminalEngine.ts';
import {
  evaluateStrategyEntrySignal,
  sanitizeStrategySnapshot,
} from './propFirmLiveEngine.ts';
import {
  areCtraderCredentialsConfigured,
  closeCtraderPosition,
  placeCtraderMarketOrder,
  resolveCtraderSymbolSpec,
  syncCtraderAccountSnapshot,
} from './ctraderOpenApiEngine.ts';
import { getAppUrl, getRedirectUri } from './oauthHelpers.ts';

const CTRADER_STORE_PATH = path.resolve(process.cwd(), '.omega_ctrader_prop_store.json');
const MAX_EQUITY_POINTS = 500;
const MAX_AUDIT_LOGS = 200;
const DEV_CALLBACK_URL =
  'https://ais-dev-h2cilgqkjlfvxiap5tyktf-240906819449.europe-west3.run.app/auth/ctrader/callback';
const SHARED_CALLBACK_URL =
  'https://ais-pre-h2cilgqkjlfvxiap5tyktf-240906819449.europe-west3.run.app/auth/ctrader/callback';

interface PersistentCtraderPropStore {
  environment: CtraderEnvironment;
  selectedAccountId: string | null;
  accounts: CtraderAccountSummary[];
  connectionState: CtraderConnectionState;
  lastSyncAt: number | null;
  lastError: string | null;
  binding: CtraderPropChallengeBinding | null;
  metrics: CtraderPropChallengeMetrics | null;
  openPositions: CtraderOpenPosition[];
  recentDeals: CtraderDealRecord[];
  equityHistory: CtraderEquityPoint[];
  auditLogs: CtraderSafetyAuditLog[];
  dayTracking: {
    utcDayKey: string;
    dayStartBalanceUsd: number;
    dayStartEquityUsd: number;
    highWaterMarkUsd: number;
    initialBalanceUsd: number;
  } | null;
}

function getDefaultUpcomersPreset(): PropFirmPreset {
  return (
    PROP_FIRM_PRESETS.find((p) => p.id === 'upcomers-thunderbolt-50k') ||
    PROP_FIRM_PRESETS[0]
  );
}

function getUtcDayKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function clampNum(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

let storeLoaded = false;
let storeCache: PersistentCtraderPropStore = {
  environment: 'DEMO',
  selectedAccountId: null,
  accounts: [],
  connectionState: 'DISCONNECTED',
  lastSyncAt: null,
  lastError: null,
  binding: null,
  metrics: null,
  openPositions: [],
  recentDeals: [],
  equityHistory: [],
  auditLogs: [],
  dayTracking: null,
};

// Isolated Serialized Priority Queue (preempts all Paper loops & avoids race conditions)
let priorityTail: Promise<unknown> = Promise.resolve();
function enqueuePriorityTask<T>(fn: () => Promise<T>): Promise<T> {
  const run = priorityTail.then(fn, fn);
  priorityTail = run.catch(() => undefined);
  return run;
}

// Active authenticated OAuth token reference (stored in RAM only, never written to disk)
let activeServerOAuthToken: { accessToken: string; environment: CtraderEnvironment } | null = null;

export function setActiveCtraderOAuthToken(
  token: string | null,
  environment?: CtraderEnvironment
): void {
  if (!token) {
    activeServerOAuthToken = null;
    return;
  }
  activeServerOAuthToken = {
    accessToken: token,
    environment: environment || loadStore().environment,
  };
}

export function getActiveCtraderOAuthToken(): {
  accessToken: string;
  environment: CtraderEnvironment;
} | null {
  return activeServerOAuthToken;
}

function loadStore(): PersistentCtraderPropStore {
  if (storeLoaded) return storeCache;
  storeLoaded = true;
  try {
    if (fs.existsSync(CTRADER_STORE_PATH)) {
      const raw = fs.readFileSync(CTRADER_STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        storeCache = {
          environment: parsed.environment === 'LIVE' ? 'LIVE' : 'DEMO',
          selectedAccountId: parsed.selectedAccountId ? String(parsed.selectedAccountId) : null,
          accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
          connectionState: parsed.connectionState || 'DISCONNECTED',
          lastSyncAt: typeof parsed.lastSyncAt === 'number' ? parsed.lastSyncAt : null,
          lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
          binding: parsed.binding || null,
          metrics: parsed.metrics || null,
          openPositions: Array.isArray(parsed.openPositions) ? parsed.openPositions : [],
          recentDeals: Array.isArray(parsed.recentDeals) ? parsed.recentDeals : [],
          equityHistory: Array.isArray(parsed.equityHistory) ? parsed.equityHistory : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
          dayTracking: parsed.dayTracking || null,
        };
      }
    }
  } catch (err) {
    console.warn('[cTrader Prop Store] Failed to read disk store:', err);
  }
  // Always ensure safe boot defaults: never auto-arm live execution on cold boot
  if (storeCache.binding) {
    storeCache.binding.executionMode = 'SAFE_DISARMED';
  }
  return storeCache;
}

function persistStore(): void {
  try {
    const tmpPath = `${CTRADER_STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(storeCache, null, 2), 'utf-8');
    fs.renameSync(tmpPath, CTRADER_STORE_PATH);
  } catch (err) {
    console.warn('[cTrader Prop Store] Failed to flush disk store:', err);
  }
}

function pushAudit(
  action: CtraderSafetyAuditLog['action'],
  symbol: string,
  passed: boolean,
  reason: string,
  detail: string,
  side?: 'LONG' | 'SHORT'
): void {
  const store = loadStore();
  store.auditLogs.unshift({
    id: `ct_aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
    timestamp: Date.now(),
    action,
    symbol,
    side,
    passed,
    reason,
    detail,
  });
  if (store.auditLogs.length > MAX_AUDIT_LOGS) {
    store.auditLogs.length = MAX_AUDIT_LOGS;
  }
}

function computePropMetricsFromSnapshot(params: {
  store: PersistentCtraderPropStore;
  account: CtraderAccountSummary;
  equity: number;
  unrealizedPnl: number;
  usedMargin: number;
  freeMargin: number;
  positions: CtraderOpenPosition[];
  deals: CtraderDealRecord[];
  now: number;
}): CtraderPropChallengeMetrics {
  const { store, account, equity, unrealizedPnl, usedMargin, freeMargin, positions, deals, now } =
    params;
  const preset = store.binding?.preset || getDefaultUpcomersPreset();
  const phase: 1 | 2 | 3 = store.binding?.phase || 1;
  const todayKey = getUtcDayKey(now);

  const initialBalanceUsd =
    store.dayTracking?.initialBalanceUsd && store.dayTracking.initialBalanceUsd > 0
      ? store.dayTracking.initialBalanceUsd
      : preset.accountSizeUsd > 0
        ? preset.accountSizeUsd
        : account.balance > 0
          ? account.balance
          : 50_000;

  if (!store.dayTracking) {
    store.dayTracking = {
      utcDayKey: todayKey,
      dayStartBalanceUsd: account.balance,
      dayStartEquityUsd: equity,
      highWaterMarkUsd: Math.max(initialBalanceUsd, account.balance, equity),
      initialBalanceUsd,
    };
  } else if (store.dayTracking.utcDayKey !== todayKey) {
    store.dayTracking.utcDayKey = todayKey;
    store.dayTracking.dayStartBalanceUsd = account.balance;
    store.dayTracking.dayStartEquityUsd = equity;
  }

  // Trailing HWM check
  if (equity > store.dayTracking.highWaterMarkUsd) {
    store.dayTracking.highWaterMarkUsd = equity;
  }

  const dayStartBalanceUsd = store.dayTracking.dayStartBalanceUsd;
  const dayStartEquityUsd = store.dayTracking.dayStartEquityUsd;
  const dailyBaselineUsd = Number(Math.max(dayStartBalanceUsd, dayStartEquityUsd).toFixed(2));
  const dailyMaxLossDollars =
    preset.maxDailyLossPct > 0 ? initialBalanceUsd * (preset.maxDailyLossPct / 100) : 0;
  const maxTotalLossDollars = initialBalanceUsd * (preset.maxTotalLossPct / 100);

  // Upcomers Dynamic Risk Shield locks trailing floor at initialBalance once profit >= maxTotalLossPct
  const rawTrailFloor =
    preset.drawdownMode === 'STATIC'
      ? initialBalanceUsd - maxTotalLossDollars
      : Math.min(initialBalanceUsd, store.dayTracking.highWaterMarkUsd - maxTotalLossDollars);
  const drawdownFloorUsd = Number(rawTrailFloor.toFixed(2));
  const dynamicRiskShieldLocked =
    preset.drawdownMode !== 'STATIC' && drawdownFloorUsd >= initialBalanceUsd - 0.01;

  const dailyFloorUsd =
    preset.maxDailyLossPct > 0
      ? Number((dailyBaselineUsd - dailyMaxLossDollars).toFixed(2))
      : drawdownFloorUsd;

  const remainingDailyBufferUsd = Number(Math.max(0, equity - dailyFloorUsd).toFixed(2));
  const dailyLossUsedPct =
    dailyMaxLossDollars > 0
      ? Number(
          clampNum(((dailyBaselineUsd - equity) / dailyMaxLossDollars) * 100, 0, 100, 0).toFixed(1)
        )
      : 0;

  const remainingMaxDdBufferUsd = Number(Math.max(0, equity - drawdownFloorUsd).toFixed(2));
  const maxDdUsedPct =
    maxTotalLossDollars > 0
      ? Number(
          clampNum(
            ((drawdownFloorUsd + maxTotalLossDollars - equity) / maxTotalLossDollars) * 100,
            0,
            100,
            0
          ).toFixed(1)
        )
      : 0;

  const targetPct =
    phase === 1
      ? preset.phase1TargetPct > 0
        ? preset.phase1TargetPct
        : preset.payoutTargetPct
      : phase === 2 && preset.phase2TargetPct > 0
        ? preset.phase2TargetPct
        : preset.payoutTargetPct;
  const phaseTargetUsd = Number((initialBalanceUsd * (1 + targetPct / 100)).toFixed(2));
  const targetProfitNeededUsd = Number((phaseTargetUsd - initialBalanceUsd).toFixed(2));
  const currentProfitUsd = Number((equity - initialBalanceUsd).toFixed(2));
  const targetProgressPct =
    targetProfitNeededUsd > 0
      ? Number(clampNum((currentProfitUsd / targetProfitNeededUsd) * 100, -100, 200, 0).toFixed(1))
      : 0;

  const closingDeals = deals.filter((d) => d.isClosingDeal);
  const wins = closingDeals.filter((d) => d.netPnl > 0);
  const losses = closingDeals.filter((d) => d.netPnl < 0);
  const grossWin = wins.reduce((acc, d) => acc + d.netPnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, d) => acc + d.netPnl, 0));
  const winRatePct =
    closingDeals.length > 0
      ? Number(((wins.length / closingDeals.length) * 100).toFixed(1))
      : 0;
  const profitFactor =
    grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
        ? 99.0
        : 0;

  const totalCommissionsUsd = Number(
    deals.reduce((acc, d) => acc + Math.abs(d.commission), 0).toFixed(2)
  );
  const totalSwapsUsd = Number(deals.reduce((acc, d) => acc + d.swap, 0).toFixed(2));
  const tradingDaysSet = new Set<string>(
    deals.map((d) => getUtcDayKey(d.executionTimestamp))
  );
  for (const pos of positions) {
    tradingDaysSet.add(getUtcDayKey(pos.openTimestamp));
  }

  const marginLevelPct =
    usedMargin > 0 ? Number(((equity / usedMargin) * 100).toFixed(1)) : null;

  let status: CtraderPropChallengeMetrics['status'] = 'ACTIVE';
  const safetyDailyStop = store.binding?.safetyDailyStopPct ?? 80;
  const safetyMaxDdStop = store.binding?.safetyMaxDdStopPct ?? 85;

  if ((preset.maxDailyLossPct > 0 && equity <= dailyFloorUsd) || equity <= drawdownFloorUsd) {
    status = 'BREACHED';
  } else if (equity >= phaseTargetUsd && tradingDaysSet.size >= preset.minTradingDays) {
    status = 'TARGET_REACHED';
  } else if (dailyLossUsedPct >= safetyDailyStop || maxDdUsedPct >= safetyMaxDdStop) {
    status = 'DAILY_GUARD_HALTED';
  }

  return {
    phase,
    utcDayKey: todayKey,
    initialBalanceUsd,
    balanceUsd: Number(account.balance.toFixed(2)),
    equityUsd: Number(equity.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnl.toFixed(2)),
    realizedPnlUsd: Number((account.balance - initialBalanceUsd).toFixed(2)),
    usedMarginUsd: Number(usedMargin.toFixed(2)),
    freeMarginUsd: Number(freeMargin.toFixed(2)),
    marginLevelPct,
    dayStartBalanceUsd,
    dayStartEquityUsd,
    dailyBaselineUsd,
    dailyFloorUsd,
    remainingDailyBufferUsd,
    dailyLossUsedPct,
    highWaterMarkUsd: Number(store.dayTracking.highWaterMarkUsd.toFixed(2)),
    drawdownFloorUsd,
    dynamicRiskShieldLocked,
    remainingMaxDdBufferUsd,
    maxDdUsedPct,
    phaseTargetUsd,
    targetProfitNeededUsd,
    currentProfitUsd,
    targetProgressPct,
    winRatePct,
    profitFactor,
    closedTradesCount: closingDeals.length,
    totalCommissionsUsd,
    totalSwapsUsd,
    tradingDaysCount: tradingDaysSet.size,
    status,
  };
}

export function getCtraderPropStatus(hasOAuthSession: boolean): CtraderPropStatusPayload {
  const store = loadStore();
  const credentialsConfigured = areCtraderCredentialsConfigured();
  const activeCallback = getRedirectUri('/auth/ctrader/callback');
  const appUrl = getAppUrl();

  let connectionState: CtraderConnectionState = store.connectionState;
  if (!hasOAuthSession) {
    connectionState = credentialsConfigured ? 'AWAITING_OAUTH' : 'DISCONNECTED';
  } else if (store.selectedAccountId && store.lastSyncAt) {
    connectionState = store.lastError ? 'ERROR' : 'CONNECTED';
  } else if (hasOAuthSession) {
    connectionState = 'CONNECTED';
  }

  return {
    credentialsConfigured,
    oauthAuthorized: hasOAuthSession,
    environment: store.environment,
    callbackUrls: {
      dev: DEV_CALLBACK_URL,
      shared: SHARED_CALLBACK_URL,
      active: appUrl.includes('localhost') ? DEV_CALLBACK_URL : activeCallback,
    },
    accounts: [...store.accounts],
    selectedAccountId: store.selectedAccountId,
    connectionState,
    lastSyncAt: store.lastSyncAt,
    lastError: store.lastError,
    binding: store.binding ? { ...store.binding } : null,
    metrics: store.metrics ? { ...store.metrics } : null,
    openPositions: [...store.openPositions],
    recentDeals: [...store.recentDeals],
    equityHistory: [...store.equityHistory],
    auditLogs: [...store.auditLogs],
    priorityIsolatedFromPaper: true,
  };
}

export function setCtraderEnvironmentAndAccounts(
  env: CtraderEnvironment,
  accounts: CtraderAccountSummary[]
): CtraderPropStatusPayload {
  const store = loadStore();
  store.environment = env;
  store.accounts = accounts;
  store.connectionState = 'CONNECTED';
  store.lastError = null;

  if (!store.selectedAccountId || !accounts.some((a) => a.ctidTraderAccountId === store.selectedAccountId)) {
    const fiftyK = accounts.find((a) => Math.abs(a.balance - 50_000) < 2500);
    store.selectedAccountId = (fiftyK || accounts[0])?.ctidTraderAccountId || null;
  }

  if (store.selectedAccountId) {
    const acc = accounts.find((a) => a.ctidTraderAccountId === store.selectedAccountId);
    if (acc && !store.dayTracking) {
      const initialBal = store.binding?.preset.accountSizeUsd || (acc.balance > 0 ? acc.balance : 50_000);
      store.dayTracking = {
        utcDayKey: getUtcDayKey(),
        dayStartBalanceUsd: acc.balance,
        dayStartEquityUsd: acc.balance,
        highWaterMarkUsd: Math.max(initialBal, acc.balance),
        initialBalanceUsd: initialBal,
      };
    }
  }

  pushAudit(
    'SYNC',
    store.binding?.symbol || 'SYSTEM',
    true,
    'cTrader OAuth Konten synchronisiert',
    `${env} Umgebung · ${accounts.length} Konten geladen.`
  );
  persistStore();
  return getCtraderPropStatus(true);
}

export function setCtraderEnvironmentOnly(env: CtraderEnvironment): CtraderPropStatusPayload {
  const store = loadStore();
  store.environment = env;
  store.lastError = null;
  persistStore();
  return getCtraderPropStatus(Boolean(activeServerOAuthToken));
}

export function resetCtraderConnectionState(): CtraderPropStatusPayload {
  const store = loadStore();
  setActiveCtraderOAuthToken(null);
  store.accounts = [];
  store.selectedAccountId = null;
  store.connectionState = areCtraderCredentialsConfigured() ? 'AWAITING_OAUTH' : 'DISCONNECTED';
  store.openPositions = [];
  store.lastError = null;
  if (store.binding) {
    store.binding.executionMode = 'SAFE_DISARMED';
    store.binding.lastSignalNote = 'cTrader Sitzung getrennt — SAFE_DISARMED';
  }
  pushAudit(
    'ARM_TOGGLE',
    store.binding?.symbol || 'SYSTEM',
    true,
    'cTrader Sitzung getrennt',
    'OAuth Session geschlossen und Live-Ausführung entschärft.'
  );
  persistStore();
  return getCtraderPropStatus(false);
}

export async function selectCtraderAccount(
  accountId: string,
  accessToken: string
): Promise<CtraderPropStatusPayload> {
  return enqueuePriorityTask(async () => {
    const store = loadStore();
    const cleanId = String(accountId || '').trim();
    if (!cleanId) throw new Error('Ungültige cTrader Account-ID.');

    store.selectedAccountId = cleanId;
    store.equityHistory = [];
    store.dayTracking = null;
    store.lastError = null;
    persistStore();
    return syncCtraderChallengeInternal(accessToken);
  });
}

export function bindCtraderPropChallenge(params: {
  preset: PropFirmPreset;
  strategy: Partial<PropFirmStrategySnapshot>;
  strategyId?: string;
  symbol?: string;
  timeframe?: TimeframeId;
  riskPerTradePct?: number;
  maxConcurrentPositions?: number;
  safetyDailyStopPct?: number;
  safetyMaxDdStopPct?: number;
  phase?: 1 | 2 | 3;
}): CtraderPropStatusPayload {
  const store = loadStore();
  const safePreset = sanitizePropFirmPreset(params.preset || getDefaultUpcomersPreset());
  const safeStrategy = sanitizeStrategySnapshot({
    ...(params.strategy || {}),
    ...(params.symbol ? { symbol: params.symbol } : {}),
    ...(params.timeframe ? { timeframe: params.timeframe } : {}),
  });

  const cleanSymbol = String(params.symbol || safeStrategy.symbol || 'EURUSD')
    .trim()
    .toUpperCase();
  const cleanTf: TimeframeId = params.timeframe || safeStrategy.timeframe || '15m';
  const riskPct = clampNum(
    Number(params.riskPerTradePct ?? safeStrategy.riskPerTradePct ?? 0.5),
    0.1,
    3.0,
    0.5
  );
  const maxConc = Math.round(clampNum(Number(params.maxConcurrentPositions ?? 2), 1, 5, 2));
  const dailyStop = clampNum(Number(params.safetyDailyStopPct ?? 80), 25, 95, 80);
  const maxDdStop = clampNum(Number(params.safetyMaxDdStopPct ?? 85), 25, 95, 85);
  const phase: 1 | 2 | 3 = params.phase === 2 ? 2 : params.phase === 3 ? 3 : 1;

  // Preserve SAFE_DISARMED unless user already had identical strategy+preset armed
  const keepMode: CtraderExecutionMode =
    store.binding?.executionMode === 'LIVE_ARMED' ? 'SAFE_DISARMED' : 'SAFE_DISARMED';

  store.binding = {
    preset: safePreset,
    strategy: {
      ...safeStrategy,
      symbol: cleanSymbol,
      timeframe: cleanTf,
      riskPerTradePct: riskPct,
    },
    strategyId: params.strategyId ? String(params.strategyId) : undefined,
    symbol: cleanSymbol,
    timeframe: cleanTf,
    executionMode: keepMode,
    riskPerTradePct: riskPct,
    maxConcurrentPositions: maxConc,
    safetyDailyStopPct: dailyStop,
    safetyMaxDdStopPct: maxDdStop,
    phase,
    lastEvaluatedBarTime: store.binding?.lastEvaluatedBarTime || 0,
    lastSignalNote: `Strategie "${safeStrategy.name}" an ${safePreset.firmName} ${safePreset.challengeName} gebunden (SAFE_DISARMED).`,
    lastTickAt: Date.now(),
    boundAt: Date.now(),
  };

  if (store.dayTracking) {
    store.dayTracking.initialBalanceUsd = safePreset.accountSizeUsd;
  }

  pushAudit(
    'ARM_TOGGLE',
    cleanSymbol,
    true,
    'Challenge & Strategie gebunden',
    `${safeStrategy.name} -> ${safePreset.firmName} (${safePreset.challengeName}) · Risk ${riskPct}% · Daily-Stop ${dailyStop}% · Status SAFE_DISARMED (sicher)`
  );

  persistStore();
  return getCtraderPropStatus(Boolean(activeServerOAuthToken));
}

export function setCtraderExecutionMode(mode: CtraderExecutionMode): CtraderPropStatusPayload {
  const store = loadStore();
  if (!store.binding) {
    throw new Error('Bitte binde zuerst eine Strategie und ein Challenge-Regelwerk.');
  }
  if (mode === 'LIVE_ARMED' && !store.selectedAccountId) {
    throw new Error('Bitte verbinde zuerst dein cTrader Konto per OAuth und wähle ein Konto aus.');
  }
  store.binding.executionMode = mode;
  store.binding.lastSignalNote =
    mode === 'LIVE_ARMED'
      ? `PRIORITY LIVE-EXECUTION SCHARF (${store.binding.strategy.name} · ${store.binding.symbol})`
      : 'SAFE_DISARMED — Nur Metrik-Sync & Signal-Beobachtung, keine echten Orders';

  pushAudit(
    'ARM_TOGGLE',
    store.binding.symbol,
    true,
    mode === 'LIVE_ARMED' ? 'LIVE_ARMED aktiviert (Priorität)' : 'SAFE_DISARMED aktiviert',
    mode === 'LIVE_ARMED'
      ? `Echt-Ausführung über cTrader Open API aktiv · Unabhängig vom Paper-Book · Risk ${store.binding.riskPerTradePct}%`
      : 'Ausführung sicher deaktiviert.'
  );
  persistStore();
  return getCtraderPropStatus(Boolean(activeServerOAuthToken));
}

async function syncCtraderChallengeInternal(accessToken: string): Promise<CtraderPropStatusPayload> {
  const store = loadStore();
  if (!store.selectedAccountId) {
    throw new Error('Kein cTrader Konto ausgewählt.');
  }
  const now = Date.now();
  try {
    const snap = await syncCtraderAccountSnapshot(
      store.environment,
      store.selectedAccountId,
      accessToken
    );

    const idx = store.accounts.findIndex(
      (a) => a.ctidTraderAccountId === snap.account.ctidTraderAccountId
    );
    if (idx >= 0) {
      store.accounts[idx] = snap.account;
    } else {
      store.accounts.unshift(snap.account);
    }

    const metrics = computePropMetricsFromSnapshot({
      store,
      account: snap.account,
      equity: snap.equity,
      unrealizedPnl: snap.unrealizedPnl,
      usedMargin: snap.usedMargin,
      freeMargin: snap.freeMargin,
      positions: snap.positions,
      deals: snap.recentDeals,
      now,
    });

    store.openPositions = snap.positions;
    store.recentDeals = snap.recentDeals;
    store.metrics = metrics;
    store.lastSyncAt = now;
    store.lastError = null;
    store.connectionState = 'CONNECTED';

    const prevPt = store.equityHistory[store.equityHistory.length - 1];
    if (
      !prevPt ||
      Math.abs(prevPt.equityUsd - metrics.equityUsd) >= 0.01 ||
      now - prevPt.timestamp >= 20_000
    ) {
      store.equityHistory.push({
        timestamp: now,
        balanceUsd: metrics.balanceUsd,
        equityUsd: metrics.equityUsd,
        dailyFloorUsd: metrics.dailyFloorUsd,
        drawdownFloorUsd: metrics.drawdownFloorUsd,
      });
      if (store.equityHistory.length > MAX_EQUITY_POINTS) {
        store.equityHistory = store.equityHistory.slice(-MAX_EQUITY_POINTS);
      }
    }

    persistStore();
    return getCtraderPropStatus(true);
  } catch (err: any) {
    store.lastError = err?.message || 'cTrader Konto-Sync fehlgeschlagen.';
    store.connectionState = 'ERROR';
    persistStore();
    throw err;
  }
}

export function syncCtraderChallengeNow(accessToken: string): Promise<CtraderPropStatusPayload> {
  return enqueuePriorityTask(() => syncCtraderChallengeInternal(accessToken));
}

function runPreTradeSafetyGate(params: {
  store: PersistentCtraderPropStore;
  hasOAuth: boolean;
  symbol: string;
  side: 'LONG' | 'SHORT';
  riskPerTradePct: number;
}): { ok: boolean; reason: string; riskBudgetUsd: number } {
  const { store, hasOAuth, symbol, side, riskPerTradePct } = params;
  if (!hasOAuth || !store.selectedAccountId) {
    return { ok: false, reason: 'cTrader OAuth oder Konto fehlt.', riskBudgetUsd: 0 };
  }
  const account = store.accounts.find((a) => a.ctidTraderAccountId === store.selectedAccountId);
  if (!account || account.accessRights !== 'FULL_ACCESS') {
    return {
      ok: false,
      reason: `Konto-Zugriffsrecht (${account?.accessRights || 'UNBEKANNT'}) erlaubt keine Order-Ausführung.`,
      riskBudgetUsd: 0,
    };
  }
  if (!store.binding) {
    return { ok: false, reason: 'Keine Strategie gebunden.', riskBudgetUsd: 0 };
  }
  if (store.binding.executionMode !== 'LIVE_ARMED') {
    return {
      ok: false,
      reason: 'SAFE_DISARMED aktiv — Order blockiert bis LIVE_ARMED scharfgeschaltet wird.',
      riskBudgetUsd: 0,
    };
  }
  const metrics = store.metrics;
  if (!metrics) {
    return { ok: false, reason: 'Konto-Metriken noch nicht synchronisiert.', riskBudgetUsd: 0 };
  }
  if (metrics.status === 'BREACHED') {
    return { ok: false, reason: 'Challenge-Limit bereits unterschritten (BREACHED).', riskBudgetUsd: 0 };
  }
  if (metrics.status === 'TARGET_REACHED') {
    return {
      ok: false,
      reason: 'Phase-Profit-Ziel bereits erreicht (Schutz vor Übertrading).',
      riskBudgetUsd: 0,
    };
  }
  if (metrics.status === 'DAILY_GUARD_HALTED') {
    return {
      ok: false,
      reason: `Pre-Trade Safety Guard: Daily/Max-DD-Verbrauch (${metrics.dailyLossUsedPct}% / ${metrics.maxDdUsedPct}%) erreicht Schutzschwelle.`,
      riskBudgetUsd: 0,
    };
  }
  if (store.openPositions.length >= store.binding.maxConcurrentPositions) {
    return {
      ok: false,
      reason: `Maximal ${store.binding.maxConcurrentPositions} gleichzeitige Positionen erreicht.`,
      riskBudgetUsd: 0,
    };
  }

  const riskBudgetUsd = Number((metrics.equityUsd * (riskPerTradePct / 100)).toFixed(2));
  if (metrics.remainingDailyBufferUsd <= riskBudgetUsd * 1.25) {
    return {
      ok: false,
      reason: `Daily Buffer ($${metrics.remainingDailyBufferUsd.toFixed(2)}) unter 1.25× Trade-Risiko ($${(riskBudgetUsd * 1.25).toFixed(2)}).`,
      riskBudgetUsd,
    };
  }
  if (metrics.remainingMaxDdBufferUsd <= riskBudgetUsd * 1.5) {
    return {
      ok: false,
      reason: `Max-DD Buffer ($${metrics.remainingMaxDdBufferUsd.toFixed(2)}) unter 1.5× Trade-Risiko ($${(riskBudgetUsd * 1.5).toFixed(2)}).`,
      riskBudgetUsd,
    };
  }

  // Prevent opposite side hedging on same symbol if close-only risk could arise
  const sameSymbolPos = store.openPositions.find(
    (p) => p.symbolName.replace(/[^A-Z0-9]/gi, '').toUpperCase() === symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase()
  );
  if (sameSymbolPos && sameSymbolPos.side !== side) {
    return {
      ok: false,
      reason: `Gegenläufige offene ${sameSymbolPos.side}-Position auf ${sameSymbolPos.symbolName} vorhanden.`,
      riskBudgetUsd,
    };
  }

  return { ok: true, reason: 'Alle Prop-Firm Pre-Trade Safety-Gates bestanden.', riskBudgetUsd };
}

async function submitProtectedCtraderOrderInternal(params: {
  accessToken: string;
  side: 'LONG' | 'SHORT';
  markPrice: number;
  atr: number;
  riskPerTradePct: number;
  reason: string;
}): Promise<void> {
  const store = loadStore();
  if (!store.binding || !store.selectedAccountId) {
    throw new Error('Challenge/Konto nicht gebunden.');
  }

  const gate = runPreTradeSafetyGate({
    store,
    hasOAuth: Boolean(params.accessToken),
    symbol: store.binding.symbol,
    side: params.side,
    riskPerTradePct: params.riskPerTradePct,
  });

  if (!gate.ok) {
    pushAudit(
      'SAFETY_BLOCK',
      store.binding.symbol,
      false,
      'Pre-Trade Guard Block',
      gate.reason,
      params.side
    );
    persistStore();
    throw new Error(gate.reason);
  }

  const spec = await resolveCtraderSymbolSpec(
    store.environment,
    store.selectedAccountId,
    params.accessToken,
    store.binding.symbol
  );

  const slDist = Math.max(params.markPrice * 0.0018, params.atr * store.binding.strategy.slAtrMult);
  const tpDist = slDist * Math.max(1.0, store.binding.strategy.tpRMultiple);

  // relativeStopLoss / relativeTakeProfit must be in integers of 1/100000 of a price unit
  const relativeStopLoss = Math.max(20, Math.round(slDist * 100_000));
  const relativeTakeProfit = Math.max(20, Math.round(tpDist * 100_000));

  // Position size in base units derived strictly from riskBudgetUsd / slDist
  const rawUnits = gate.riskBudgetUsd / Math.max(1e-6, slDist);
  const account = store.accounts.find((a) => a.ctidTraderAccountId === store.selectedAccountId);
  const leverage = Math.max(1, account?.leverage || 30);
  const freeMargin = store.metrics?.freeMarginUsd ?? gate.riskBudgetUsd * 10;
  const maxUnitsByMargin = (freeMargin * leverage * 0.65) / Math.max(1e-6, params.markPrice);
  const safeUnits = Math.max(0.0001, Math.min(rawUnits, maxUnitsByMargin));

  // Protocol volume uses 0.01 of base asset unit (100 protocol cents = 1 base unit)
  const rawVolumeCents = Math.round(safeUnits * 100);
  const step = Math.max(1, spec.stepVolumeCents);
  const volumeProtocolCents = Math.max(
    spec.minVolumeCents,
    Math.min(spec.maxVolumeCents, Math.round(rawVolumeCents / step) * step)
  );

  const exec = await placeCtraderMarketOrder({
    env: store.environment,
    accountId: store.selectedAccountId,
    accessToken: params.accessToken,
    symbolName: spec.symbolName,
    side: params.side,
    volumeProtocolCents,
    relativeStopLoss,
    relativeTakeProfit,
    label: `OMEGA_PROP_${store.binding.strategy.templateType}`.slice(0, 48),
    comment: `${params.reason} | Risk $${gate.riskBudgetUsd.toFixed(2)}`,
  });

  const lotDiv = Math.max(1, spec.lotSizeCents || 10_000_000);
  pushAudit(
    'ORDER_EXEC',
    spec.symbolName,
    true,
    `cTrader Market ${params.side} ausgeführt`,
    `Pos #${exec.positionId || '?'} @ ${exec.executionPrice ?? params.markPrice} · Vol ${(volumeProtocolCents / lotDiv).toFixed(2)} Lot · SL ${slDist.toFixed(4)} · TP ${tpDist.toFixed(4)}`,
    params.side
  );

  await syncCtraderChallengeInternal(params.accessToken);
}

export async function tickCtraderPriorityRunner(
  accessToken: string,
  livePriceGetter?: (sym: string) => number | undefined
): Promise<CtraderPropStatusPayload> {
  return enqueuePriorityTask(async () => {
    const store = loadStore();
    if (!store.selectedAccountId) {
      return getCtraderPropStatus(Boolean(accessToken));
    }

    await syncCtraderChallengeInternal(accessToken);
    if (!store.binding) {
      return getCtraderPropStatus(true);
    }

    const now = Date.now();
    const market = await fetchCascadedMarketData(
      store.binding.symbol,
      store.binding.timeframe,
      120,
      livePriceGetter
    );
    const candles = enrichCandlesWithIndicators(
      market.candles,
      store.binding.strategy.fastPeriod,
      store.binding.strategy.slowPeriod
    );
    const lastBar = candles[candles.length - 1];
    const liveAnchor = livePriceGetter?.(market.symbol);
    const markPrice = liveAnchor && liveAnchor > 0 ? liveAnchor : lastBar.close;

    store.binding.lastTickAt = now;

    if (
      store.binding.executionMode === 'LIVE_ARMED' &&
      lastBar.time > store.binding.lastEvaluatedBarTime
    ) {
      store.binding.lastEvaluatedBarTime = lastBar.time;
      const sig = evaluateStrategyEntrySignal(store.binding.strategy, candles);
      if (sig) {
        try {
          await submitProtectedCtraderOrderInternal({
            accessToken,
            side: sig.side,
            markPrice,
            atr: sig.atr,
            riskPerTradePct: store.binding.riskPerTradePct,
            reason: sig.reason,
          });
          store.binding.lastSignalNote = `LIVE EXECUTED: ${sig.reason}`;
        } catch (err: any) {
          store.binding.lastSignalNote = `SIGNAL BLOCKED: ${err?.message || 'Safety Guard'}`;
        }
      } else {
        store.binding.lastSignalNote = `Live-Priority Scan (${store.binding.symbol} ${store.binding.timeframe} @ ${markPrice}): Kein Entry-Setup`;
      }
    } else {
      store.binding.lastEvaluatedBarTime = Math.max(store.binding.lastEvaluatedBarTime, lastBar.time);
      store.binding.lastSignalNote =
        store.binding.executionMode === 'LIVE_ARMED'
          ? `Priority Live-Watch aktiv (${store.binding.symbol} @ ${markPrice})`
          : `SAFE_DISARMED · Live-Metrik Sync (${store.binding.symbol} @ ${markPrice})`;
    }

    persistStore();
    return getCtraderPropStatus(true);
  });
}

export async function executeManualCtraderOrder(
  accessToken: string,
  side: 'LONG' | 'SHORT',
  livePriceGetter?: (sym: string) => number | undefined,
  riskPctOverride?: number
): Promise<CtraderPropStatusPayload> {
  return enqueuePriorityTask(async () => {
    const store = loadStore();
    if (!store.binding) {
      throw new Error('Bitte binde zuerst ein Challenge-Regelwerk & eine Strategie.');
    }
    if (!store.selectedAccountId) {
      throw new Error('Kein cTrader Konto verbunden.');
    }

    await syncCtraderChallengeInternal(accessToken);

    const market = await fetchCascadedMarketData(
      store.binding.symbol,
      store.binding.timeframe,
      120,
      livePriceGetter
    );
    const candles = enrichCandlesWithIndicators(
      market.candles,
      store.binding.strategy.fastPeriod,
      store.binding.strategy.slowPeriod
    );
    const lastBar = candles[candles.length - 1];
    const liveAnchor = livePriceGetter?.(market.symbol);
    const markPrice = liveAnchor && liveAnchor > 0 ? liveAnchor : lastBar.close;
    const atr = lastBar.atr || Math.max(markPrice * 0.004, lastBar.high - lastBar.low);
    const riskPct = clampNum(
      Number(riskPctOverride ?? store.binding.riskPerTradePct),
      0.1,
      3.0,
      store.binding.riskPerTradePct
    );

    await submitProtectedCtraderOrderInternal({
      accessToken,
      side,
      markPrice,
      atr,
      riskPerTradePct: riskPct,
      reason: `Manuelle Priority-Order (${side})`,
    });

    return getCtraderPropStatus(true);
  });
}

export async function closeSingleCtraderPosition(
  accessToken: string,
  positionId: string
): Promise<CtraderPropStatusPayload> {
  return enqueuePriorityTask(async () => {
    const store = loadStore();
    if (!store.selectedAccountId) {
      throw new Error('Kein cTrader Konto ausgewählt.');
    }
    const pos = store.openPositions.find((p) => p.positionId === String(positionId));
    if (!pos) {
      throw new Error(`Position #${positionId} nicht gefunden.`);
    }

    await closeCtraderPosition({
      env: store.environment,
      accountId: store.selectedAccountId,
      accessToken,
      positionId: pos.positionId,
      volumeProtocolCents: pos.volumeProtocolCents,
    });

    pushAudit(
      'CLOSE_POS',
      pos.symbolName,
      true,
      `Position #${pos.positionId} manuell geschlossen`,
      `${pos.side} ${pos.lots} Lot @ Entry ${pos.entryPrice}`,
      pos.side
    );

    return syncCtraderChallengeInternal(accessToken);
  });
}

export async function emergencyFlattenCtraderChallenge(
  accessToken: string
): Promise<CtraderPropStatusPayload> {
  return enqueuePriorityTask(async () => {
    const store = loadStore();
    // 1. Disarm immediately before sending closes
    if (store.binding) {
      store.binding.executionMode = 'SAFE_DISARMED';
      store.binding.lastSignalNote = 'NOTFALL-GLATTSTELLUNG AUSGELÖST — Ausführung entschärft.';
    }
    persistStore();

    if (!store.selectedAccountId) {
      pushAudit(
        'EMERGENCY_FLATTEN',
        'ALL',
        true,
        'Ausführung entschärft',
        'Kein cTrader Konto aktiv; SAFE_DISARMED gesetzt.'
      );
      persistStore();
      return getCtraderPropStatus(Boolean(accessToken));
    }

    // Refresh authoritative position list first
    const snap = await syncCtraderAccountSnapshot(
      store.environment,
      store.selectedAccountId,
      accessToken
    );

    let closed = 0;
    const errors: string[] = [];
    for (const pos of snap.positions) {
      try {
        await closeCtraderPosition({
          env: store.environment,
          accountId: store.selectedAccountId,
          accessToken,
          positionId: pos.positionId,
          volumeProtocolCents: pos.volumeProtocolCents,
        });
        closed += 1;
      } catch (err: any) {
        errors.push(`#${pos.positionId}: ${err?.message || 'Fehler'}`);
      }
    }

    pushAudit(
      'EMERGENCY_FLATTEN',
      'ALL',
      errors.length === 0,
      `Notfall-Glattstellung (${closed}/${snap.positions.length} geschlossen)`,
      errors.length > 0 ? `Fehler: ${errors.join('; ')}` : 'Alle Positionen geschlossen & SAFE_DISARMED gesetzt.'
    );

    return syncCtraderChallengeInternal(accessToken);
  });
}
