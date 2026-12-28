import type { PineParamRange } from '../engine/pineParameterGrid';
import type { LossLimits } from '../engine/propLimitCheck';
import {
  TimeframeId,
  DataProviderId,
  DataSourceQuality,
  OHLCVCandle,
  ProviderAttemptTrace,
  PineLiveSession,
  PineOptimizeJob,
  StrategyDefinition,
  BacktestResult,
  ScreenerScheduleStatus,
  CmcIntelligencePayload,
  CommentaryGenerateRequest,
  CommentaryGenerateResponse,
  PionexUniversePayload,
  FinanceNewsPayload,
  TtsBackendStatus,
  KeyTakeawayReport,
  StudioChatMessage,
  StudioLiveChatState,
  DualLoopTrigger,
  MultiAgentDualLoopConfig,
  MultiAgentDualLoopState,
  NewsDebateDecision,
  MissedOpportunityAudit,
  AgentLessonRule,
  VoiceAgentMemoryState,
  VoiceAgentCoachState,
  VoiceCoachFeedbackEntry,
  VoiceCoachRating,
  ExternalVoiceLogEntry,
  OptimizerBenchmarkReport,
  WalkForwardAiAuditResponse,
} from '../types/terminal';
import {
  cachedDeduplicatedGet,
  invalidateMicroCache,
} from './microFrontendTransport';

const LOCAL_STORAGE_KEY = 'omega_nio_terminal_store_v5';

export interface PersistentTerminalStore {
  strategies: StrategyDefinition[];
  lastResults: Record<string, BacktestResult>;
  activeStrategyId: string;
  capitalMigratedTo100V1?: boolean;
}

export const INITIAL_CLIENT_STRATEGIES: StrategyDefinition[] = [
  {
    id: 'strat_sniper_fusion_v31',
    name: 'SniperFusion v3.1 Long/Short',
    templateType: 'SNIPER_FUSION',
    idea: 'Multi-Source EMA Crossover & VWAP Alignment mit adaptivem Auto-TP MFE-Quantil und cos(φ) Phasen-Wächter',
    symbol: 'BTC/USD',
    timeframe: '15m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.6,
    tpRMultiple: 2.4,
    exitMode: 'AUTO_TP_MFE',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.35,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_mtf_cisd_breakout',
    name: 'MTF CISD Structure Break',
    templateType: 'MTF_CISD',
    idea: 'Change in State of Delivery (CISD) Pullback-Fortsetzung mit Trailing Stop from Top',
    symbol: 'PEPEUSDT.P',
    timeframe: '5m',
    lookbackBars: 300,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 2.5,
    leverage: 10,
    feePct: 0.05,
    slippageBps: 3,
    slAtrMult: 1.8,
    tpRMultiple: 3.0,
    exitMode: 'TRAILING_STOP',
    advanced: {
      fastPeriod: 8,
      slowPeriod: 24,
      zScoreThreshold: 1.6,
      cosPhiThreshold: 0.4,
      profitLockGivebackR: 0.6,
      mfeQuantileWindow: 25,
      mfeQuantileTarget: 0.75,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 15,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_1m_flip_sensor',
    name: '1m Flip-Sensor Microstructure',
    templateType: 'FLIP_SENSOR_1M',
    idea: 'Hochfrequenter VWAP-Flip-Sensor mit Fractal-TP Gewinnmitnahme bei Momentum-Umkehr',
    symbol: 'SOL/USD',
    timeframe: '1m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 1.5,
    leverage: 5,
    feePct: 0.04,
    slippageBps: 1.5,
    slAtrMult: 1.4,
    tpRMultiple: 2.0,
    exitMode: 'FRACTAL_TP',
    advanced: {
      fastPeriod: 6,
      slowPeriod: 18,
      zScoreThreshold: 1.3,
      cosPhiThreshold: 0.3,
      profitLockGivebackR: 0.5,
      mfeQuantileWindow: 15,
      mfeQuantileTarget: 0.68,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 10,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_sigma_zscore_reversion',
    name: 'Sigma Z-Score Mean Reversion',
    templateType: 'SIGMA_ZSCORE',
    idea: 'Statistische Mean-Reversion bei ±1.4σ Z-Score Auslenkungen gegen VWAP mit TP-Ladder',
    symbol: 'ZECUSDT.P',
    timeframe: '15m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.5,
    tpRMultiple: 2.2,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 10,
      slowPeriod: 20,
      zScoreThreshold: 1.4,
      cosPhiThreshold: 0.25,
      profitLockGivebackR: 0.7,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.7,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 14,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_atr_volatility_breakout',
    name: 'ATR Volatility Breakout Trend',
    templateType: 'ATR_BREAKOUT',
    idea: 'Volatilitäts-Ausbruch über Mehrkerzen-Struktur mit hartem 20-Trade-Cap und 100 $ Paper-Basis',
    symbol: 'ETH/USD',
    timeframe: '1h',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.7,
    tpRMultiple: 2.8,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.38,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 10,
      slFirstStrictMode: true,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_knn_supertrend_fractal',
    name: 'KNN SuperTrend + Fractal AI',
    templateType: 'KNN_SUPERTREND_FRACTAL',
    idea: '4-Regime Adaptive RSI + 5-Bar Williams Fraktale + ATR-Perzentil-Filter + Euklidisches KNN SuperTrend Voting mit 2R 50% Partial & Anti-Martingale',
    symbol: 'ETH/USD',
    timeframe: '5m',
    lookbackBars: 420,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 1.5,
    leverage: 10,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.5,
    tpRMultiple: 3.4,
    exitMode: 'TRAILING_STOP',
    advanced: {
      fastPeriod: 7,
      slowPeriod: 21,
      zScoreThreshold: 1.4,
      cosPhiThreshold: 0.28,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
      slFirstStrictMode: true,
      knnLookback: 140,
      knnK: 7,
      rsiFastPeriod: 7,
      atrPercentileLow: 30,
      atrPercentileHigh: 70,
      fractalBars: 5,
      partialTp1R: 2.0,
      trailingAtrMult: 1.5,
      antiMartingale: true,
      minConfidenceScore: 5,
      volumeMultiplier: 1.2,
      atrMinPct: 0.12,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_story_zone_liquidity',
    name: 'STRAT-001: Story-Zone Liquidity Breakout',
    templateType: 'STORY_ZONE_LIQUIDITY',
    idea: 'Intra-Session Story-Zone Liquidity Sweep auf bestätigten 5-Bar Williams Fraktalen mit VWAP & RVOL-Bestätigung',
    symbol: 'BTC/USD',
    timeframe: '5m',
    lookbackBars: 360,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 1.5,
    leverage: 5,
    feePct: 0.04,
    slippageBps: 2,
    slAtrMult: 1.4,
    tpRMultiple: 2.6,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.3,
      profitLockGivebackR: 0.6,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.7,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 10,
      slFirstStrictMode: true,
      volumeMultiplier: 1.2,
      atrMinPct: 0.12,
      rsiFastPeriod: 7,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_neural_scoring_trend',
    name: 'STRAT-002: Neural Scoring Trend Breakout',
    templateType: 'NEURAL_SCORING_TREND',
    idea: 'Multi-Faktor Scoring-Matrix (EMA50/200, SuperTrend, Volumen, ATR %, Komprimierter RSI) optimierbar durch 5-Algo-Optimizer',
    symbol: 'SOL/USD',
    timeframe: '1h',
    lookbackBars: 360,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.6,
    tpRMultiple: 3.0,
    exitMode: 'TRAILING_STOP',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.25,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
      slFirstStrictMode: true,
      minConfidenceScore: 5,
      volumeMultiplier: 1.2,
      rsiFastPeriod: 8,
      atrMinPct: 0.15,
      trailingAtrMult: 1.5,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_rsi_cos_phi',
    name: 'RSI 30/70 + Cosinus Phi 0.6',
    templateType: 'RSI_COS_PHI',
    idea: 'Long wenn RSI(14) unter 30 und signed cos(φ) über 0.6. Short wenn RSI(14) über 70 und signed cos(φ) unter -0.6. Paper only.',
    symbol: 'STRKUSDT.P',
    timeframe: '1m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 20,
    riskPerTradePct: 2.0,
    leverage: 1,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.6,
    tpRMultiple: 2.4,
    exitMode: 'AUTO_TP_MFE',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.0,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
      rsiFastPeriod: 14,
    },
    updatedAt: Date.now(),
  },
];

export interface SystemMemoryTelemetry {
  timestamp: number;
  uptimeSec: number;
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  heapLimitMb: number;
  externalMb: number;
  arrayBuffersMb: number;
  wsClientsCount: number;
  swarmWsClientsCount: number;
  sseClientsCount: number;
  krakenWsStatus: string;
  autoSweepsCount: number;
  lastSweepAt: number | null;
  status: 'HEALTHY' | 'ELEVATED' | 'CRITICAL';
  history: Array<{
    timestamp: number;
    timeFormatted: string;
    rssMb: number;
    heapUsedMb: number;
  }>;
}

export async function fetchSystemMemoryStatus(): Promise<SystemMemoryTelemetry> {
  return cachedDeduplicatedGet<SystemMemoryTelemetry>(
    'sys:memory',
    '/api/system/memory',
    { ttlMs: 8000, timeoutMs: 4000, errorMessage: 'Memory status fetch failed' }
  );
}

export async function triggerSystemGcSweep(): Promise<SystemMemoryTelemetry> {
  const res = await fetch('/api/system/gc-sweep', {
    method: 'POST',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error('Memory GC sweep failed');
  }
  invalidateMicroCache('sys:memory');
  return res.json();
}

function mergeMissingClientDefaults(strategies: StrategyDefinition[]): StrategyDefinition[] {
  const existingIds = new Set(strategies.map((s) => s.id));
  const missing = INITIAL_CLIENT_STRATEGIES.filter((t) => !existingIds.has(t.id));
  return missing.length > 0 ? [...strategies, ...missing] : strategies;
}

export function loadLocalStore(): PersistentTerminalStore | null {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistentTerminalStore;
    if (parsed && Array.isArray(parsed.strategies) && parsed.strategies.length > 0) {
      const mergedList = mergeMissingClientDefaults(parsed.strategies);
      if (!parsed.capitalMigratedTo100V1 || mergedList.length !== parsed.strategies.length) {
        const migrated: PersistentTerminalStore = {
          ...parsed,
          strategies: parsed.capitalMigratedTo100V1
            ? mergedList
            : mergedList.map((s) => ({
                ...s,
                initialCapital: 100,
                updatedAt: Date.now(),
              })),
          capitalMigratedTo100V1: true,
        };
        saveLocalStore(migrated);
        return migrated;
      }
      return parsed;
    }
  } catch {
    // ignore storage parse issue
  }
  return null;
}

export function saveLocalStore(store: PersistentTerminalStore): void {
  try {
    const cappedStrategies = (store.strategies || []).slice(0, 20);
    const keepIds = new Set(cappedStrategies.slice(0, 8).map((s) => s.id));
    if (store.activeStrategyId) keepIds.add(store.activeStrategyId);

    const prunedResults: Record<string, BacktestResult> = {};
    for (const [id, res] of Object.entries(store.lastResults || {})) {
      if (keepIds.has(id) && res) {
        prunedResults[id] = {
          ...res,
          candles: Array.isArray(res.candles) ? res.candles.slice(-240) : [],
          equityCurve: Array.isArray(res.equityCurve) ? res.equityCurve.slice(-240) : [],
          trades: Array.isArray(res.trades) ? res.trades.slice(-100) : [],
          pipelineEvents: Array.isArray(res.pipelineEvents) ? res.pipelineEvents.slice(0, 30) : [],
        };
      }
    }

    localStorage.setItem(
      LOCAL_STORAGE_KEY,
      JSON.stringify({
        strategies: cappedStrategies,
        lastResults: prunedResults,
        activeStrategyId: store.activeStrategyId,
        capitalMigratedTo100V1: true,
      })
    );
  } catch {
    // ignore quota error
  }
}

export async function fetchStrategyStore(): Promise<PersistentTerminalStore> {
  const local = loadLocalStore();
  try {
    const res = await fetch('/api/strategies');
    if (res.ok) {
      const serverStore: PersistentTerminalStore = await res.json();
      if (local && local.strategies.length > 0) {
        const mergedMap = new Map<string, StrategyDefinition>();
        for (const s of serverStore.strategies) mergedMap.set(s.id, s);
        for (const s of local.strategies) {
          const existing = mergedMap.get(s.id);
          if (!existing || (s.updatedAt || 0) >= (existing.updatedAt || 0)) {
            mergedMap.set(s.id, s);
          }
        }
        const merged: PersistentTerminalStore = {
          strategies: mergeMissingClientDefaults(Array.from(mergedMap.values())),
          lastResults: { ...serverStore.lastResults, ...local.lastResults },
          activeStrategyId: local.activeStrategyId || serverStore.activeStrategyId,
          capitalMigratedTo100V1: true,
        };
        saveLocalStore(merged);
        return merged;
      }
      const hydrated: PersistentTerminalStore = {
        ...serverStore,
        strategies: mergeMissingClientDefaults(serverStore.strategies || []),
        capitalMigratedTo100V1: true,
      };
      saveLocalStore(hydrated);
      return hydrated;
    }
  } catch {
    // Server offline fallback to local
  }

  if (local) return local;
  return {
    strategies: INITIAL_CLIENT_STRATEGIES,
    lastResults: {},
    activeStrategyId: INITIAL_CLIENT_STRATEGIES[0].id,
    capitalMigratedTo100V1: true,
  };
}

export async function persistStrategyToBackend(
  strategy: StrategyDefinition,
  lastResult?: BacktestResult,
  currentStore?: PersistentTerminalStore,
  options?: { keepPaperBook?: boolean }
): Promise<PersistentTerminalStore> {
  const baseStore = currentStore || loadLocalStore() || {
    strategies: INITIAL_CLIENT_STRATEGIES,
    lastResults: {},
    activeStrategyId: strategy.id,
  };

  const idx = baseStore.strategies.findIndex((s) => s.id === strategy.id);
  const updatedStrategies = [...baseStore.strategies];
  const stamped = { ...strategy, updatedAt: Date.now() };
  if (idx >= 0) {
    updatedStrategies[idx] = stamped;
  } else {
    updatedStrategies.unshift(stamped);
  }

  const updatedResults = { ...baseStore.lastResults };
  if (lastResult) {
    updatedResults[strategy.id] = lastResult;
  }

  const nextStore: PersistentTerminalStore = {
    strategies: updatedStrategies,
    lastResults: updatedResults,
    activeStrategyId: strategy.id,
  };
  saveLocalStore(nextStore);

  try {
    const res = await fetch('/api/strategies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        strategy: stamped,
        lastResult,
        activeStrategyId: strategy.id,
        keepPaperBook: options?.keepPaperBook,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.store) {
        saveLocalStore(data.store);
        return data.store;
      }
    }
  } catch {
    // LocalStorage already persisted
  }

  return nextStore;
}

export async function deleteStrategyFromBackend(
  strategyId: string,
  currentStore?: PersistentTerminalStore
): Promise<PersistentTerminalStore> {
  const baseStore = currentStore || loadLocalStore() || {
    strategies: INITIAL_CLIENT_STRATEGIES,
    lastResults: {},
    activeStrategyId: INITIAL_CLIENT_STRATEGIES[0].id,
  };

  const filtered = baseStore.strategies.filter((s) => s.id !== strategyId);
  const nextStrategies = filtered.length > 0 ? filtered : [INITIAL_CLIENT_STRATEGIES[0]];
  const updatedResults = { ...baseStore.lastResults };
  delete updatedResults[strategyId];

  const nextStore: PersistentTerminalStore = {
    strategies: nextStrategies,
    lastResults: updatedResults,
    activeStrategyId: nextStrategies[0].id,
  };
  saveLocalStore(nextStore);

  try {
    await fetch(`/api/strategies/${encodeURIComponent(strategyId)}`, { method: 'DELETE' });
  } catch {
    // LocalStorage already updated
  }

  return nextStore;
}

export type BookLevel = { price: number; size: number };

export async function fetchOrderBook(symbol: string): Promise<{ bids: BookLevel[]; asks: BookLevel[] }> {
  const res = await fetch(`/api/market/depth?symbol=${encodeURIComponent(symbol)}`);
  if (!res.ok) throw new Error(`Orderbuch für ${symbol} nicht verfügbar.`);
  return res.json();
}

export async function fetchOhlcvCascade(
  symbol: string,
  timeframe: TimeframeId,
  limit: number = 240,
  signal?: AbortSignal
): Promise<{
  symbol: string;
  activeProvider: DataProviderId;
  dataSource: DataSourceQuality;
  isSynthetic: boolean;
  candles: OHLCVCandle[];
  cascadeTrace: ProviderAttemptTrace[];
}> {
  const cappedLimit = Math.min(2000, Math.max(40, Math.round(limit)));
  const url = `/api/market/ohlc?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&limit=${cappedLimit}`;
  const res = await fetch(url, { signal });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || `Marktdaten für ${symbol} (${timeframe}) nicht verfügbar.`);
  }
  return data;
}

export async function executeBacktestJob(
  strategy: StrategyDefinition,
  signal?: AbortSignal,
  customCandles?: OHLCVCandle[] | null
): Promise<BacktestResult> {
  const res = await fetch('/api/backtest/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      strategy,
      ...(customCandles && customCandles.length >= 10 ? { customCandles } : {}),
    }),
    signal,
  });
  const data = await res.json();
  if (!res.ok || !data.success) {
    throw new Error(data.error || 'Backtest-Job fehlgeschlagen.');
  }
  return data.result;
}

export async function requestWalkForwardAiAudit(
  report: OptimizerBenchmarkReport,
  model: 'gemini-4-hydrogen' | 'gemini-4-neon' = 'gemini-4-hydrogen'
): Promise<WalkForwardAiAuditResponse> {
  const res = await fetch('/api/backtest/walk-forward-audit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ report, model }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success || !data.audit) {
    throw new Error(data.error || 'Walk-Forward Diagnose fehlgeschlagen.');
  }
  return data.audit as WalkForwardAiAuditResponse;
}

export async function fetchScreenerSchedule(): Promise<ScreenerScheduleStatus> {
  return cachedDeduplicatedGet<ScreenerScheduleStatus>(
    'screener:schedule',
    '/api/screener/schedule',
    { ttlMs: 5000, errorMessage: 'Screener-Status konnte nicht abgerufen werden.' }
  );
}

export async function updateScreenerSchedule(options: {
  enabled?: boolean;
  intervalSec?: number;
}): Promise<ScreenerScheduleStatus> {
  const res = await fetch('/api/screener/schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  if (!res.ok) {
    throw new Error('Screener-Schedule konnte nicht aktualisiert werden.');
  }
  invalidateMicroCache('screener:schedule');
  return res.json();
}

export async function triggerScreenerRunNow(): Promise<ScreenerScheduleStatus> {
  const res = await fetch('/api/screener/run-now', { method: 'POST' });
  if (!res.ok) {
    throw new Error('Screener-Lauf konnte nicht ausgelöst werden.');
  }
  invalidateMicroCache('screener:schedule');
  return res.json();
}

export async function triggerEmergencyFlatten(strategyId?: string): Promise<any> {
  const res = await fetch('/api/terminal/emergency-flatten', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ strategyId }),
  });
  if (!res.ok) {
    throw new Error('Emergency Flatten fehlgeschlagen.');
  }
  return res.json();
}

export async function fetchCmcIntelligence(force = false): Promise<CmcIntelligencePayload> {
  return cachedDeduplicatedGet<CmcIntelligencePayload>(
    'cmc:intelligence',
    `/api/cmc/intelligence${force ? '?force=1' : ''}`,
    { ttlMs: 20_000, force, errorMessage: 'CoinMarketCap Intelligence konnte nicht geladen werden.' }
  );
}

export async function refreshCmcIntelligence(): Promise<CmcIntelligencePayload> {
  const res = await fetch('/api/cmc/refresh', { method: 'POST' });
  if (!res.ok) {
    throw new Error('CoinMarketCap Refresh fehlgeschlagen.');
  }
  invalidateMicroCache('cmc:intelligence');
  return res.json();
}

export async function fetchPionexUniverse(force = false): Promise<PionexUniversePayload> {
  return cachedDeduplicatedGet<PionexUniversePayload>(
    'pionex:universe',
    `/api/pionex/universe${force ? '?force=1' : ''}`,
    { ttlMs: 12_000, force, errorMessage: 'Pionex USDT-Universum konnte nicht geladen werden.' }
  );
}

export async function scanPionexUniverseNow(): Promise<PionexUniversePayload> {
  const res = await fetch('/api/pionex/scan', { method: 'POST' });
  if (!res.ok) {
    throw new Error('Pionex Universum-Scan fehlgeschlagen.');
  }
  invalidateMicroCache('pionex:universe');
  return res.json();
}

export async function fetchFinanceNews(force = false): Promise<FinanceNewsPayload> {
  return cachedDeduplicatedGet<FinanceNewsPayload>(
    'news:finance',
    `/api/news/finance${force ? '?force=1' : ''}`,
    { ttlMs: 25_000, force, errorMessage: 'Yahoo & MSN Finance News konnten nicht geladen werden.' }
  );
}

export function exportTradesToCsv(result: BacktestResult): void {
  const headers = [
    'Trade_Nr',
    'Symbol',
    'Provider',
    'Side',
    'Entry_Time',
    'Exit_Time',
    'Entry_Price',
    'Exit_Price',
    'Stop_Loss',
    'Take_Profit',
    'Quantity',
    'Notional_USD',
    'Size_Pct_Eq',
    'Gross_PnL_USD',
    'Fee_USD',
    'Net_PnL_USD',
    'Return_Pct',
    'R_Multiple',
    'MFE_Pct',
    'MAE_Pct',
    'Exit_Reason',
    'Reason_Detail',
    'Cos_Phi',
    'Concurrent_Slot',
  ];

  const rows = result.trades.map((t) => [
    t.tradeNumber,
    t.symbol,
    t.provider,
    t.side,
    new Date(t.entryTime).toISOString(),
    new Date(t.exitTime).toISOString(),
    t.entryPrice,
    t.exitPrice,
    t.stopLossPrice,
    t.takeProfitPrice,
    t.quantity,
    t.notionalUsd,
    t.sizePctEquity,
    t.grossPnlUsd,
    t.feeUsd,
    t.netPnlUsd,
    t.returnPct,
    t.rMultiple,
    t.mfePct,
    t.maePct,
    t.exitReason,
    `"${(t.reasonDetail || '').replace(/"/g, '""')}"`,
    t.cosPhiAtEntry,
    t.concurrentSlot,
  ]);

  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `omega_trades_${result.symbol.replace('/', '_')}_${result.timeframe}_${Date.now()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportStrategyAndResultToJson(
  strategy: StrategyDefinition,
  result: BacktestResult | null
): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    terminalVersion: 'OMEGA_NIO_QUANT_TERMINAL',
    strategy,
    backtestResult: result,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `omega_strategy_${strategy.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportPineScriptFile(strategyName: string, symbol: string, pineCode: string): void {
  const blob = new Blob([pineCode], { type: 'text/plain;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${strategyName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${symbol.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_v6.pine`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function generateBroadcastCommentary(
  payload: CommentaryGenerateRequest
): Promise<CommentaryGenerateResponse> {
  const res = await fetch('/api/commentary/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Kommentar-API Fehler (${res.status})`);
  }
  return json as CommentaryGenerateResponse;
}

export async function fetchVoiceAgentMemory(): Promise<VoiceAgentMemoryState | null> {
  try {
    const res = await fetch('/api/commentary/agent-state');
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({}));
    return (json?.agentMemory as VoiceAgentMemoryState) || null;
  } catch {
    return null;
  }
}

export async function fetchVoiceCoachState(): Promise<VoiceAgentCoachState | null> {
  try {
    const res = await fetch('/api/commentary/coach-state');
    if (!res.ok) return null;
    const json = await res.json().catch(() => ({}));
    return (json?.coachState as VoiceAgentCoachState) || null;
  } catch {
    return null;
  }
}

export async function submitVoiceCoachFeedback(payload: {
  eventId?: string;
  symbol?: string;
  spokenText?: string;
  rating: Extract<VoiceCoachRating, 'CORRECT' | 'WRONG' | 'TIP'>;
  tipText?: string;
}): Promise<{
  entry: VoiceCoachFeedbackEntry | null;
  coachState: VoiceAgentCoachState;
  agentMemory: VoiceAgentMemoryState;
}> {
  const res = await fetch('/api/commentary/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Feedback-API Fehler (${res.status})`);
  }
  return {
    entry: (json?.entry as VoiceCoachFeedbackEntry) || null,
    coachState: json.coachState as VoiceAgentCoachState,
    agentMemory: json.agentMemory as VoiceAgentMemoryState,
  };
}

export async function updateVoiceAgentDirective(
  directive: string | null
): Promise<VoiceAgentMemoryState | null> {
  const res = await fetch('/api/commentary/directive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ directive }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Direktive-API Fehler (${res.status})`);
  }
  return (json?.agentMemory as VoiceAgentMemoryState) || null;
}

export async function transcribeVoicePrompt(
  audioBase64: string,
  mimeType = 'audio/webm'
): Promise<string> {
  const res = await fetch('/api/commentary/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64, mimeType }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Transkriptions-API Fehler (${res.status})`);
  }
  return String(json?.transcript || '').trim();
}

export async function fetchExternalVoiceLog(
  consume = true,
  unreadOnly = true
): Promise<{ entries: ExternalVoiceLogEntry[]; unreadCount: number; totalCount: number }> {
  try {
    const res = await fetch(
      `/api/commentary/external-log?consume=${consume ? '1' : '0'}&unreadOnly=${unreadOnly ? '1' : '0'}`
    );
    if (!res.ok) {
      return { entries: [], unreadCount: 0, totalCount: 0 };
    }
    const json = await res.json().catch(() => ({}));
    return {
      entries: Array.isArray(json?.entries) ? (json.entries as ExternalVoiceLogEntry[]) : [],
      unreadCount: Number(json?.unreadCount || 0),
      totalCount: Number(json?.totalCount || 0),
    };
  } catch {
    return { entries: [], unreadCount: 0, totalCount: 0 };
  }
}

export async function pushExternalVoiceLog(payload: {
  text?: string;
  log?: string;
  symbol?: string;
  source?: string;
  priority?: 'NORMAL' | 'CRITICAL';
}): Promise<{ addedCount: number; unreadCount: number; totalCount: number }> {
  const res = await fetch('/api/commentary/external-log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Externer Input-Log Fehler (${res.status})`);
  }
  return {
    addedCount: Number(json?.addedCount || 0),
    unreadCount: Number(json?.unreadCount || 0),
    totalCount: Number(json?.totalCount || 0),
  };
}

export async function clearExternalVoiceLog(): Promise<void> {
  await fetch('/api/commentary/external-log', { method: 'DELETE' }).catch(() => {});
}

export async function fetchTtsBackendStatus(force = false): Promise<TtsBackendStatus> {
  const res = await fetch(`/api/tts/status${force ? '?force=1' : ''}`);
  if (!res.ok) {
    throw new Error('TTS-Bridge Status konnte nicht abgefragt werden.');
  }
  return res.json();
}

export async function synthesizeQwenTtsWav(
  text: string,
  voice = 'ryan',
  language = 'German'
): Promise<Blob | null> {
  try {
    const res = await fetch('/api/tts/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, language }),
    });
    if (!res.ok) {
      return null;
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('audio')) {
      return null;
    }
    return await res.blob();
  } catch {
    return null;
  }
}

export async function synthesizeGoogleNaturalVoiceWav(
  text: string,
  voice = 'Kore',
  style?: string
): Promise<{ blob: Blob | null; error?: string }> {
  try {
    const res = await fetch('/api/tts/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, style }),
    });
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      return {
        blob: null,
        error: payload?.reason || payload?.error || `Google TTS HTTP ${res.status}`,
      };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('audio')) {
      return {
        blob: null,
        error: 'Google TTS lieferte kein Audio-Format zurück.',
      };
    }
    return { blob: await res.blob() };
  } catch (err: any) {
    return {
      blob: null,
      error: err?.message || 'Google Natural Voice Netzwerkfehler.',
    };
  }
}

export async function fetchKeyTakeawayState(): Promise<{
  latest: KeyTakeawayReport | null;
  history: KeyTakeawayReport[];
  intervalMs: number;
}> {
  const res = await fetch('/api/studio/key-takeaway');
  if (!res.ok) {
    throw new Error(`Key Takeaway Abruf fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

export async function generateKeyTakeawayNow(activeSymbol: string): Promise<{
  report: KeyTakeawayReport;
  latest: KeyTakeawayReport | null;
  history: KeyTakeawayReport[];
  intervalMs: number;
}> {
  const res = await fetch('/api/studio/key-takeaway', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ activeSymbol }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Key Takeaway Generierung fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function fetchStudioChatState(forcePoll = false): Promise<StudioLiveChatState> {
  const res = await fetch(`/api/studio/chat${forcePoll ? '?poll=1' : ''}`);
  if (!res.ok) {
    throw new Error(`Live-Chat Abruf fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

export async function postStudioChatMessage(
  author: string,
  text: string
): Promise<{ message: StudioChatMessage; state: StudioLiveChatState }> {
  const res = await fetch('/api/studio/chat/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ author, text }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Nachricht konnte nicht gesendet werden (${res.status})`);
  }
  return json;
}

export async function connectYoutubeChat(urlOrId: string): Promise<StudioLiveChatState> {
  const res = await fetch('/api/studio/chat/youtube/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ urlOrId }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `YouTube Verbindung fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function disconnectYoutubeChat(): Promise<StudioLiveChatState> {
  const res = await fetch('/api/studio/chat/youtube/disconnect', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`YouTube Trennung fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

export async function toggleStudioAutoAnswer(enabled: boolean): Promise<StudioLiveChatState> {
  const res = await fetch('/api/studio/chat/auto-answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) {
    throw new Error(`Auto-Q&A Umschalten fehlgeschlagen (${res.status})`);
  }
  return res.json();
}

export async function replyStudioChatQuestion(
  messageId: string,
  activeSymbol: string,
  options?: {
    focusMode?: 'AUTO' | 'CHART' | 'AGENTS' | 'NEWS';
    chartContext?: import('../types/terminal').StudioChartQaContext | null;
  }
): Promise<{ message: import('../types/terminal').StudioChatMessage; state: StudioLiveChatState }> {
  const res = await fetch('/api/studio/chat/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messageId,
      activeSymbol,
      focusMode: options?.focusMode || 'AUTO',
      chartContext: options?.chartContext || null,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Chat-Antwort fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function fetchMultiAgentDualLoopState(): Promise<MultiAgentDualLoopState> {
  return cachedDeduplicatedGet<MultiAgentDualLoopState>(
    'agents:dual-loop',
    '/api/agents/dual-loop',
    { ttlMs: 3000, errorMessage: 'Dual-Loop Status Abruf fehlgeschlagen.' }
  );
}

export async function updateMultiAgentDualLoopConfig(
  patch: Partial<MultiAgentDualLoopConfig>
): Promise<{ config: MultiAgentDualLoopConfig; state: MultiAgentDualLoopState }> {
  const res = await fetch('/api/agents/dual-loop/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Konfiguration fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function runDualLoopDebateNow(payload: {
  activeSymbol: string;
  headline?: string;
  newsSource?: string;
  trigger: DualLoopTrigger;
  strategyId?: string;
  initialCapital?: number;
}): Promise<{ decision: NewsDebateDecision; state: MultiAgentDualLoopState; deduplicated?: boolean }> {
  const res = await fetch('/api/agents/dual-loop/debate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `News-Debatte fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function runDualLoopHindsightAuditNow(
  activeSymbol: string
): Promise<{ audit: MissedOpportunityAudit; state: MultiAgentDualLoopState }> {
  const res = await fetch('/api/agents/dual-loop/hindsight', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ activeSymbol }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Hindsight-Audit fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function toggleDualLoopLessonArmed(
  lessonId: string,
  armed?: boolean
): Promise<{ lesson: AgentLessonRule; state: MultiAgentDualLoopState }> {
  const res = await fetch(`/api/agents/dual-loop/lessons/${encodeURIComponent(lessonId)}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(typeof armed === 'boolean' ? { armed } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Regel-Toggle fehlgeschlagen (${res.status})`);
  }
  return json;
}

export async function deleteDualLoopLessonRule(
  lessonId: string
): Promise<{ deleted: boolean; state: MultiAgentDualLoopState }> {
  const res = await fetch(`/api/agents/dual-loop/lessons/${encodeURIComponent(lessonId)}`, {
    method: 'DELETE',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || `Regel-Löschung fehlgeschlagen (${res.status})`);
  }
  return json;
}



/** True when a text file is a Pine strategy or indicator. */
export const looksLikePine = (text: string): boolean =>
  /^\s*(strategy|indicator|study)\s*\(/m.test(text);

async function pineLiveRequest(path: string, body?: unknown): Promise<PineLiveSession | null> {
  const res = await fetch(`/api/pine/live/${path}`, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || 'Pine-Ausführung nicht erreichbar.');
  return data.session;
}

export const fetchPineLive = (strategyId: string) => pineLiveRequest(encodeURIComponent(strategyId));
export const startPineLive = (strategy: StrategyDefinition) => pineLiveRequest('start', { strategy });
export const stopPineLive = (strategyId: string) => pineLiveRequest('stop', { strategyId });

async function pineOptimizeRequest(path: string, body?: unknown): Promise<PineOptimizeJob> {
  const res = await fetch(`/api/pine/optimize${path}`, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    throw Object.assign(new Error(data.error || 'Optimierung nicht erreichbar.'), { gone: res.status === 404 });
  }
  return data.job;
}

export const startPineOptimize = (request: {
  strategy: StrategyDefinition;
  ranges: PineParamRange[];
  maxRuns: number;
  customCandles?: OHLCVCandle[];
  limits?: LossLimits;
}) => pineOptimizeRequest('', request);
export const fetchPineOptimize = (id: string) => pineOptimizeRequest(`/${encodeURIComponent(id)}`);
export const cancelPineOptimize = (id: string) => pineOptimizeRequest(`/${encodeURIComponent(id)}/cancel`, {});
