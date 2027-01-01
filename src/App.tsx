import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  DataProviderId,
  DataSourceQuality,
  TimeframeId,
  TradeDirectionMode,
  ExitModeId,
  PineLiveSession,
  StrategyDefinition,
  BacktestResult,
  BacktestTrade,
  ScreenerTickerRow,
  ChronicleAnomalyEvent,
  ScreenerScheduleStatus,
  OHLCVCandle,
  ProviderAttemptTrace,
  CmcIntelligencePayload,
  VoiceCommandBinding,
  PionexUniversePayload,
  FinanceNewsPayload,
  DualLoopTrigger,
  MultiAgentDualLoopConfig,
  MultiAgentDualLoopState,
  NewsDebateDecision,
} from './types/terminal';
import {
  INITIAL_CLIENT_STRATEGIES,
  loadLocalStore,
  saveLocalStore,
  fetchStrategyStore,
  persistStrategyToBackend,
  deleteStrategyFromBackend,
  executeBacktestJob,
  fetchOhlcvCascade,
  fetchOrderBook,
  type BookLevel,
  fetchScreenerSchedule,
  updateScreenerSchedule,
  triggerScreenerRunNow,
  triggerEmergencyFlatten,
  fetchCmcIntelligence,
  refreshCmcIntelligence,
  fetchPionexUniverse,
  scanPionexUniverseNow,
  fetchFinanceNews,
  exportTradesToCsv,
  exportStrategyAndResultToJson,
  exportPineScriptFile,
  fetchPineLive,
  looksLikePine,
  startPineLive,
  stopPineLive,
  fetchSystemMemoryStatus,
  triggerSystemGcSweep,
  SystemMemoryTelemetry,
  fetchMultiAgentDualLoopState,
  updateMultiAgentDualLoopConfig,
  runDualLoopDebateNow,
  runDualLoopHindsightAuditNow,
  toggleDualLoopLessonArmed,
  deleteDualLoopLessonRule,
} from './services/terminalClient';
import type { PositionScaleAmount } from './features/lwc-chart/TerminalRadialContextMenu';
import { usePaperTrades } from './features/paper-positions/usePaperTrades';
import { PaperPositionBar, type PositionAction } from './features/paper-positions/PaperPositionBar';
import { PaperTradeHistory } from './features/paper-positions/PaperTradeHistory';
import {
  fetchPaperBridgeStatus,
  executePaperBridgeOrder,
  paperReset,
  syncStrategyPaperBookCapital,
  cancelPaperScaleOrders,
  savePaperScaleOrder,
  saveStrategyPaperBracket,
  PaperBridgeStatus,
  PaperBookBracketDto,
  OpenPaperPositionDto,
} from './services/krakenCliProxyRegistry';
import { useKrakenStream } from './hooks/useKrakenStream';
import { PineControls } from './components/PineControls';
import { TerminalWorkspaceChart, ChartOpenPaperPosition } from './components/TerminalWorkspaceChart';
import {
  MTF_LAYER_PALETTE,
  type MtfShadowLayerConfig,
  type MtfTimeframeId,
  normalizeSym,
} from './features/lwc-chart/proChartContracts';
import { enrichCandlesQuant, generatePineScriptV6Strict } from './engine/quantStrategyEngine';
import { MicroFrontendBoundary } from './components/MicroFrontendBoundary';
import { isDocumentVisible } from './services/microFrontendTransport';
import type { StudioPaperPositionItem } from './components/BacktestStudioWindow';
import { ThemeSwitcherMenu } from './components/ThemeSwitcherMenu';
import {
  AppThemeId,
  applyAppTheme,
  loadSavedThemeId,
} from './theme/themeStore';
import { SymbolQuickSearch } from './components/SymbolQuickSearch';
import { ArcadeAudioControl } from './components/ArcadeAudioControl';
import { ShadingOpacityPopover } from './components/ShadingOpacityPopover';
import { loadOverlayOpacity } from './theme/overlayOpacityStore';
import { PionexTerminalOrderPanel } from './features/pionex-execution/PionexTerminalOrderPanel';
import {
  PionexOrderConfirmModal,
  type PionexOrderDraft,
} from './features/pionex-execution/PionexOrderConfirmModal';
import { cancelAllPionexOrders } from './features/pionex-execution/pionexExecutionClient';
import type { PionexExecutionStatus } from './types/pionexExecution';

import { lazyWithRetry } from './utils/lazyWithRetry';
import { resolveStrategySelection } from './utils/strategySelection';

// Isolated lazy-loaded micro-frontend chunks (with automatic retry & stale-chunk reload recovery)
const TerminalDiagnosticsDrawer = lazyWithRetry(() =>
  import('./components/TerminalDiagnosticsDrawer').then((m) => ({ default: m.TerminalDiagnosticsDrawer }))
);
const PaperLedgersDrawer = lazyWithRetry(() =>
  import('./components/PaperLedgersDrawer').then((m) => ({ default: m.PaperLedgersDrawer }))
);
const TerminalCmcIntelligenceTab = lazyWithRetry(() =>
  import('./components/TerminalCmcIntelligenceTab').then((m) => ({ default: m.TerminalCmcIntelligenceTab }))
);
const TerminalPionexUniverseTab = lazyWithRetry(() =>
  import('./components/TerminalPionexUniverseTab').then((m) => ({ default: m.TerminalPionexUniverseTab }))
);
const EquityDrawdownHeatmap = lazyWithRetry(() =>
  import('./components/EquityDrawdownHeatmap').then((m) => ({ default: m.EquityDrawdownHeatmap }))
);
const DriveBlueprintModal = lazyWithRetry(() =>
  import('./components/DriveBlueprintModal').then((m) => ({ default: m.DriveBlueprintModal }))
);
const LiveCommentatorDesk = lazyWithRetry(() =>
  import('./components/LiveCommentatorDesk').then((m) => ({ default: m.LiveCommentatorDesk }))
);
const VoiceTeachModal = lazyWithRetry(() =>
  import('./components/VoiceTeachModal').then((m) => ({ default: m.VoiceTeachModal }))
);
const BroadcastStreamFullscreen = lazyWithRetry(() =>
  import('./components/BroadcastStreamFullscreen').then((m) => ({ default: m.BroadcastStreamFullscreen }))
);
const BacktestStudioWindow = lazyWithRetry(() =>
  import('./components/BacktestStudioWindow').then((m) => ({ default: m.BacktestStudioWindow }))
);
const OptimizerBenchmarkWindow = lazyWithRetry(() =>
  import('./components/OptimizerBenchmarkWindow').then((m) => ({ default: m.OptimizerBenchmarkWindow }))
);
const PropFirmStudioWindow = lazyWithRetry(() =>
  import('./components/PropFirmStudioWindow').then((m) => ({ default: m.PropFirmStudioWindow }))
);
const MultiAgentDualLoopPanel = lazyWithRetry(() =>
  import('./components/MultiAgentDualLoopPanel').then((m) => ({ default: m.MultiAgentDualLoopPanel }))
);
const VisualStrategyBuilderModal = lazyWithRetry(() =>
  import('./features/strategy-builder/VisualStrategyBuilderModal').then((m) => ({
    default: m.VisualStrategyBuilderModal,
  }))
);
const OAuthIntegrationsModal = lazyWithRetry(() =>
  import('./features/oauth/OAuthIntegrationsModal').then((m) => ({
    default: m.OAuthIntegrationsModal,
  }))
);
import type {
  ChartRuleSpecV1,
  DrawnPositionStrategySeed,
} from './features/strategy-builder/chartRuleEngine';
import {
  TerminalNotificationBell,
  LiveEventToastStack,
  TerminalNotificationItem,
} from './components/TerminalNotificationCenter';
import { arcadeSoundEngine, SoundEventType } from './services/arcadeSoundEngine';
import {
  voiceCommentatorService,
  VoiceCommentatorSnapshot,
} from './services/voiceCommentatorService';
import {
  voiceCommandListener,
  VoiceListenerSnapshot,
} from './services/voiceCommandListener';
import { loadVoiceTeachData } from './services/voiceTeachStore';
import { initAuth, googleSignIn, logout, getAccessToken } from './services/firebase';
import { searchDriveFiles, fetchFileContent } from './services/googleDrive';
import { User } from 'firebase/auth';
import { DriveBlueprintItem } from './types/trading';
import {
  Activity,
  Cpu,
  Play,
  Square,
  Save,
  Plus,
  Trash2,
  Download,
  Upload,
  RefreshCw,
  ShieldAlert,
  Shield,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Check,
  AlertTriangle,
  Terminal,
  Sliders,
  Code2,
  HardDrive,
  KeyRound,
  Search,
  Zap,
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  RotateCcw,
  Globe,
  Flame,
  Volume2,
  Radar,
  Radio,
  Bot,
  Layers,
  PanelLeft,
  PanelRight,
  MousePointerClick,
  Wallet,
  X,
} from 'lucide-react';
import type { WorkspaceMode } from './shared/workspaceMode';
import { RadialMenuConfigTab } from './components/RadialMenuConfigTab';
import { PionexWalletWorkspace } from './features/pionex-wallet/PionexWalletWorkspace';
import {
  classifyTerminalOrderKind,
  shouldTriggerTerminalPendingOrder,
  type TerminalPendingOrder,
} from './features/lwc-chart/radialMenuConfig';

const PROVIDER_BADGE_STYLES: Record<DataProviderId, string> = {
  KRAKEN: 'text-[#00E5FF] border-[#00E5FF]/40 bg-[#00E5FF]/10',
  CCXT: 'text-[#10B981] border-[#10B981]/40 bg-[#10B981]/10',
  MEXC: 'text-[#00C087] border-[#00C087]/50 bg-[#00C087]/15',
  CMC: 'text-[#60A5FA] border-[#3861FB]/50 bg-[#3861FB]/15',
  PIONEX: 'text-[#F97316] border-[#F97316]/50 bg-[#F97316]/15',
  GAINIUM: 'text-[#A855F7] border-[#A855F7]/40 bg-[#A855F7]/10',
  BINANCE: 'text-[#F59E0B] border-[#F59E0B]/40 bg-[#F59E0B]/10',
  ALPACA: 'text-[#3B82F6] border-[#3B82F6]/40 bg-[#3B82F6]/10',
  ALPHAVANTAGE: 'text-[#EC4899] border-[#EC4899]/40 bg-[#EC4899]/10',
  YAHOO_FINANCE: 'text-[#C084FC] border-[#A855F7]/50 bg-[#A855F7]/15',
  MSN_FINANCE: 'text-[#38BDF8] border-[#38BDF8]/50 bg-[#38BDF8]/15',
};

const TIMEFRAMES: TimeframeId[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

type BottomDockTab = 'TRADES' | 'AGENTS' | 'CMC' | 'PIONEX' | 'METRICS' | 'EXECUTION' | 'PINE';

function deriveDataQualityFromBacktest(
  res: BacktestResult | null | undefined
): { dataSource: DataSourceQuality; isSynthetic: boolean } {
  if (!res) return { dataSource: 'LIVE', isSynthetic: false };
  if (typeof res.isSynthetic === 'boolean') {
    const src: DataSourceQuality = res.isSynthetic
      ? 'SYNTHETIC'
      : res.dataSource || 'LIVE';
    return { dataSource: src, isSynthetic: res.isSynthetic };
  }
  const trace = res.cascadeTrace || [];
  if (trace.some((t) => t.status === 'SYNTHETIC')) {
    return { dataSource: 'SYNTHETIC', isSynthetic: true };
  }
  const hasRealFallback = trace.some((t) => t.status === 'FALLBACK_NEXT');
  return {
    dataSource: res.dataSource || (hasRealFallback ? 'FALLBACK' : 'LIVE'),
    isSynthetic: false,
  };
}

const chartPositionId = (p: OpenPaperPositionDto) => `${p.strategyId}|${p.pair}`;

export function App() {
  // 1. Persistent Store Initialization
  const initialLocal = useMemo(() => loadLocalStore(), []);
  const [strategies, setStrategies] = useState<StrategyDefinition[]>(
    initialLocal?.strategies?.length ? initialLocal.strategies : INITIAL_CLIENT_STRATEGIES
  );
  const [activeStrategy, setActiveStrategy] = useState<StrategyDefinition>(() => {
    if (initialLocal?.strategies?.length) {
      const found = initialLocal.strategies.find((s) => s.id === initialLocal.activeStrategyId);
      return found || initialLocal.strategies[0];
    }
    return INITIAL_CLIENT_STRATEGIES[0];
  });

  // 2. Backtest & Market Data State
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(
    initialLocal?.lastResults?.[activeStrategy.id] || null
  );
  const [candles, setCandles] = useState<OHLCVCandle[]>(
    initialLocal?.lastResults?.[activeStrategy.id]?.candles || []
  );
  const [activeProvider, setActiveProvider] = useState<DataProviderId>(
    initialLocal?.lastResults?.[activeStrategy.id]?.activeProvider || 'KRAKEN'
  );
  const [chartDataSource, setChartDataSource] = useState<DataSourceQuality>(
    () => deriveDataQualityFromBacktest(initialLocal?.lastResults?.[activeStrategy.id]).dataSource
  );
  const [chartIsSynthetic, setChartIsSynthetic] = useState<boolean>(
    () => deriveDataQualityFromBacktest(initialLocal?.lastResults?.[activeStrategy.id]).isSynthetic
  );
  const [cascadeTrace, setCascadeTrace] = useState<ProviderAttemptTrace[]>(
    initialLocal?.lastResults?.[activeStrategy.id]?.cascadeTrace || []
  );
  const [lastDataTimestamp, setLastDataTimestamp] = useState<number>(
    initialLocal?.lastResults?.[activeStrategy.id]?.executedAt || Date.now()
  );

  // 3. Job Lifecycle, Validation & Error State
  const [isJobRunning, setIsJobRunning] = useState<boolean>(false);
  const [jobStageLabel, setJobStageLabel] = useState<string>('BEREIT');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // 4. Screener, CoinMarketCap Intelligence & Chronicle State (7 Providers)
  const [screenerStatus, setScreenerStatus] = useState<ScreenerScheduleStatus | null>(null);
  const [screenerFilter, setScreenerFilter] = useState<'ALL' | 'ANOMALIES' | DataProviderId>('ALL');
  const [screenerSearch, setScreenerSearch] = useState<string>('');
  const [isScreenerRefreshing, setIsScreenerRefreshing] = useState<boolean>(false);
  const [cmcData, setCmcData] = useState<CmcIntelligencePayload | null>(null);
  const [isCmcLoading, setIsCmcLoading] = useState<boolean>(false);
  const [pionexData, setPionexData] = useState<PionexUniversePayload | null>(null);
  const [isPionexLoading, setIsPionexLoading] = useState<boolean>(false);
  const [newsData, setNewsData] = useState<FinanceNewsPayload | null>(null);
  const [isNewsLoading, setIsNewsLoading] = useState<boolean>(false);

  // 5. Kraken Paper Bridge (Isolated Paper Book per Strategy, $100.00 Default) & Live WebSocket Stream
  const [paperBridge, setPaperBridge] = useState<PaperBridgeStatus | null>(null);
  const [executionEnvironment, setExecutionEnvironment] = useState<'PAPER' | 'LIVE_ARMED'>('PAPER');
  const [liveConfirmStep, setLiveConfirmStep] = useState<boolean>(false);
  const [orderSizeUsd, setOrderSizeUsd] = useState<number>(25);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState<boolean>(false);

  const { markets: wsMarkets, streamStatus, isRealKrakenData } = useKrakenStream();
  const wsConnected = streamStatus === 'LIVE';

  // 6. UI Workspace Navigation State
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('TERMINAL');
  const [mtfEnabled, setMtfEnabled] = useState<boolean>(false);
  // Shadow candles stay selected after a reload
  const [mtfLayers, setMtfLayers] = useState<MtfShadowLayerConfig[]>(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('omega:mtf_layers') || '[]');
      return Array.isArray(saved) ? saved.filter((l) => l && l.timeframe in MTF_LAYER_PALETTE) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem('omega:mtf_layers', JSON.stringify(mtfLayers));
    } catch {
      // storage blocked: the selection lasts until the next reload
    }
  }, [mtfLayers]);
  const mtfResetTo15mRef = useRef<(() => void) | null>(null);

  const handleToggleMtfEnabled = useCallback(() => {
    const turningOff = mtfEnabled;
    setMtfEnabled(!turningOff);
    if (turningOff && mtfResetTo15mRef.current) {
      mtfResetTo15mRef.current();
    }
  }, [mtfEnabled]);

  const handleToggleMtfShadowTimeframe = useCallback((tf: MtfTimeframeId) => {
    setMtfLayers((prev) => {
      const exists = prev.some((l) => l.timeframe === tf);
      if (exists) {
        return prev.filter((l) => l.timeframe !== tf);
      }
      const defaultOpacity = loadOverlayOpacity().defaultMtfOpacity;
      return [...prev, { timeframe: tf, visible: true, opacity: defaultOpacity }];
    });
  }, []);

  const handleToggleMtfLayerVisible = useCallback((tf: MtfTimeframeId) => {
    setMtfLayers((prev) =>
      prev.map((l) => (l.timeframe === tf ? { ...l, visible: !l.visible } : l))
    );
  }, []);

  const handleSetMtfLayerOpacity = useCallback((tf: MtfTimeframeId, opacity: number) => {
    const clamped = Math.round(Math.max(0, Math.min(1, opacity)) * 100) / 100;
    setMtfLayers((prev) =>
      prev.map((l) => (l.timeframe === tf ? { ...l, opacity: clamped } : l))
    );
  }, []);

  const handleSetMtfLayerCandleStyle = useCallback(
    (tf: MtfTimeframeId, candleStyle: MtfShadowLayerConfig['candleStyle']) => {
      setMtfLayers((prev) =>
        prev.map((l) => (l.timeframe === tf ? { ...l, candleStyle } : l))
      );
    },
    []
  );

  const handleRemoveMtfLayer = useCallback((tf: MtfTimeframeId) => {
    setMtfLayers((prev) => prev.filter((l) => l.timeframe !== tf));
  }, []);

  const [customCsvCandles, setCustomCsvCandles] = useState<{
    fileName: string;
    candles: OHLCVCandle[];
  } | null>(null);
  const candleLoadRef = useRef<AbortController | null>(null);
  const quietChartLoadRef = useRef(false);
  const customCsvCandlesRef = useRef<{ fileName: string; candles: OHLCVCandle[] } | null>(null);
  customCsvCandlesRef.current = customCsvCandles;
  const [bottomTab, setBottomTab] = useState<BottomDockTab>('TRADES');
  const [tradeSource, setTradeSource] = useState<'PAPER' | 'BACKTEST'>('PAPER');
  const {
    openPositions: allOpenPaperPositions,
    closedTrades: closedPaperTrades,
    storeProblem: paperStoreProblem,
    refresh: refreshPaperTrades,
  } = usePaperTrades();
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [tradeFilter, setTradeFilter] = useState<'ALL' | 'LONG' | 'SHORT' | 'WIN' | 'LOSS'>('ALL');
  const [editablePineScript, setEditablePineScript] = useState<string>(
    initialLocal?.lastResults?.[activeStrategy.id]?.pineScriptV6 || ''
  );
  const [pineCopied, setPineCopied] = useState<boolean>(false);
  const [pineLive, setPineLive] = useState<PineLiveSession | null>(null);
  // Last script put into the editor by the app, so a recalculation never overwrites typed text
  const lastPineRef = useRef({ strategyId: activeStrategy.id, code: editablePineScript });
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState<boolean>(false);
  const [isPaperLedgersOpen, setIsPaperLedgersOpen] = useState<boolean>(false);
  const [isStrategyBuilderOpen, setIsStrategyBuilderOpen] = useState<boolean>(false);
  const [strategyBuilderSeed, setStrategyBuilderSeed] = useState<DrawnPositionStrategySeed | null>(null);
  const [appTheme, setAppTheme] = useState<AppThemeId>(() => loadSavedThemeId());

  useEffect(() => {
    applyAppTheme(appTheme);
  }, [appTheme]);

  // Persistent calm layout toggles (default collapsed for TradingView-style chart focus)
  const [layoutPrefs, setLayoutPrefs] = useState<{
    leftSidebarOpen: boolean;
    rightSidebarOpen: boolean;
    bottomDockOpen: boolean;
  }>(() => {
    try {
      const raw = localStorage.getItem('omega_terminal_layout_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          leftSidebarOpen: Boolean(parsed?.leftSidebarOpen),
          rightSidebarOpen: Boolean(parsed?.rightSidebarOpen),
          bottomDockOpen: Boolean(parsed?.bottomDockOpen),
        };
      }
    } catch {
      // Ignore storage errors
    }
    return {
      leftSidebarOpen: false,
      rightSidebarOpen: false,
      bottomDockOpen: false,
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem('omega_terminal_layout_v1', JSON.stringify(layoutPrefs));
    } catch {
      // Ignore storage errors
    }
  }, [layoutPrefs]);
  const [memoryTelemetry, setMemoryTelemetry] = useState<SystemMemoryTelemetry | null>(null);
  const [isDriveModalOpen, setIsDriveModalOpen] = useState<boolean>(false);
  const [isOAuthModalOpen, setIsOAuthModalOpen] = useState<boolean>(false);
  const [executionVenue, setExecutionVenue] = useState<'PAPER' | 'PIONEX'>('PAPER');
  const [pionexOwnerToken, setPionexOwnerToken] = useState<string | null>(null);
  const [pionexExecutionStatus, setPionexExecutionStatus] = useState<PionexExecutionStatus | null>(
    null
  );
  const [pionexOrderDraft, setPionexOrderDraft] = useState<PionexOrderDraft | null>(null);
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveBlueprintItem[]>([]);
  const [isDriveLoading, setIsDriveLoading] = useState<boolean>(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [systemLogs, setSystemLogs] = useState<string[]>([
    `[${new Date().toLocaleTimeString('de-DE')}] OMEGA NIO Terminal initialisiert · Isolierte Paper Books ($100.00 Basis / Strategie · Redis Data Lake) · Max Concurrent Trades Cap: 20`,
  ]);

  const [isStoreLoaded, setIsStoreLoaded] = useState(false);
  const activeStrategyRef = useRef<StrategyDefinition>(activeStrategy);
  activeStrategyRef.current = activeStrategy;
  const knownAnomaliesRef = useRef<Set<string>>(new Set());
  const initialScreenerSeededRef = useRef<boolean>(false);
  const isPollingRef = useRef<boolean>(false);
  const pollCycleCountRef = useRef<number>(0);
  const lastRealizedPnlRef = useRef<number | null>(null);
  const lastExecutionTxidRef = useRef<string | null>(null);
  const autoClosingPairsRef = useRef<Set<string>>(new Set());
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  // 7. Live Event Toasts (6s Auto-Dismiss) & Header Notification Bell History
  const [notifications, setNotifications] = useState<TerminalNotificationItem[]>([]);
  const [activeToasts, setActiveToasts] = useState<TerminalNotificationItem[]>([]);

  // 7b. Live Voice-Out Commentator, Teachable Voice Commands & Fullscreen Stream State
  const isBroadcastFullscreen = workspaceMode === 'LIVESTREAM';
  const setIsBroadcastFullscreen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setWorkspaceMode((prev) => {
        const cur = prev === 'LIVESTREAM';
        const resolved = typeof next === 'function' ? next(cur) : next;
        return resolved ? 'LIVESTREAM' : 'TERMINAL';
      });
    },
    []
  );
  const [isVoiceTeachModalOpen, setIsVoiceTeachModalOpen] = useState<boolean>(false);
  const [voiceSnap, setVoiceSnap] = useState<VoiceCommentatorSnapshot>(() =>
    voiceCommentatorService.getSnapshot()
  );
  const [listenerSnap, setListenerSnap] = useState<VoiceListenerSnapshot>(() =>
    voiceCommandListener.getSnapshot()
  );
  const [voiceCommands, setVoiceCommands] = useState<VoiceCommandBinding[]>(
    () => loadVoiceTeachData().commands
  );
  const isBroadcastFullscreenRef = useRef<boolean>(false);
  isBroadcastFullscreenRef.current = isBroadcastFullscreen;
  const cmcDataRef = useRef<CmcIntelligencePayload | null>(null);
  cmcDataRef.current = cmcData;
  const screenerStatusRef = useRef<ScreenerScheduleStatus | null>(null);
  screenerStatusRef.current = screenerStatus;
  const pionexDataRef = useRef<PionexUniversePayload | null>(null);
  pionexDataRef.current = pionexData;
  const newsDataRef = useRef<FinanceNewsPayload | null>(null);
  newsDataRef.current = newsData;

  // 7c. Dual-Loop Multi-Agent News Debate & CCXT-vs-Pionex Lead-Lag State
  const [dualLoopState, setDualLoopState] =
    useState<MultiAgentDualLoopState | null>(null);
  const [isRunningDebate, setIsRunningDebate] = useState<boolean>(false);
  const [isRunningHindsight, setIsRunningHindsight] = useState<boolean>(false);
  const [dualLoopError, setDualLoopError] = useState<string | null>(null);
  const debateInflightRef = useRef<boolean>(false);
  const lastDebateAtRef = useRef<number>(0);
  const debatedContentMapRef = useRef<Map<string, number>>(new Map());
  const lastSpokenDebateIdRef = useRef<string>('');
  const newsSeededRef = useRef<boolean>(false);
  const chronicleSeededRef = useRef<boolean>(false);

  // 8. Auto-SL/TP Risk Brackets scoped per Strategy Book (`strategyId::PAIR`)
  const [paperBrackets, setPaperBrackets] = useState<Record<string, PaperBookBracketDto>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem('omega_paper_brackets_v2');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setActiveToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushNotification = useCallback(
    (category: SoundEventType, title: string, detail: string, symbol?: string) => {
      if (isBroadcastFullscreenRef.current) return;
      const now = Date.now();
      const id = `notif_${now}_${Math.random().toString(36).slice(2, 6)}`;
      const item: TerminalNotificationItem = {
        id,
        timestamp: now,
        timeFormatted: new Date(now).toLocaleTimeString('de-DE', { hour12: false }),
        category,
        title,
        detail,
        symbol,
        read: false,
      };
      setNotifications((prev) => [item, ...prev.slice(0, 29)]);
      setActiveToasts((prev) => [item, ...prev.slice(0, 2)]);

      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setActiveToasts((prev) => prev.filter((t) => t.id !== id));
      }, 6000);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  useEffect(() => {
    const unsubVoice = voiceCommentatorService.subscribe((snap) => setVoiceSnap(snap));
    const unsubListener = voiceCommandListener.subscribe((snap) => setListenerSnap(snap));
    return () => {
      unsubVoice();
      unsubListener();
      voiceCommandListener.stop();
    };
  }, []);

  useEffect(() => {
    voiceCommentatorService.setStreamingModeActive(isBroadcastFullscreen);
  }, [isBroadcastFullscreen]);

  useEffect(() => {
    voiceCommandListener.setCommands(voiceCommands);
  }, [voiceCommands]);

  useEffect(() => {
    const timersMap = toastTimersRef.current;
    return () => {
      timersMap.forEach((t) => window.clearTimeout(t));
      timersMap.clear();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const entries = Object.entries(paperBrackets).slice(-80);
      window.localStorage.setItem('omega_paper_brackets_v2', JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // ignore storage errors
    }
  }, [paperBrackets]);

  const appendLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString('de-DE');
    setSystemLogs((prev) => [`[${ts}] ${msg}`, ...prev.slice(0, 79)]);
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (u) => setDriveUser(u),
      () => {
        setDriveUser(null);
        setDriveFiles([]);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleDriveSignIn = async () => {
    setDriveError(null);
    setIsDriveLoading(true);
    try {
      const { user, accessToken } = await googleSignIn();
      setDriveUser(user);
      const files = await searchDriveFiles(accessToken, 'OMEGA');
      setDriveFiles(files);
      arcadeSoundEngine.play('UI_FEEDBACK');
      appendLog(`Google Drive verbunden (${user.email}): ${files.length} Blueprints gefunden.`);
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setDriveError(err.message || 'Google Drive Anmeldung fehlgeschlagen.');
    } finally {
      setIsDriveLoading(false);
    }
  };

  const handleDriveSignOut = async () => {
    await logout();
    setDriveUser(null);
    setDriveFiles([]);
  };

  const handleDriveSearch = async (query: string) => {
    setDriveError(null);
    setIsDriveLoading(true);
    try {
      let token = getAccessToken();
      if (!token) {
        const res = await googleSignIn();
        token = res.accessToken;
        setDriveUser(res.user);
      }
      const files = await searchDriveFiles(token, query);
      setDriveFiles(files);
    } catch (err: any) {
      setDriveError(err.message || 'Google Drive Suche fehlgeschlagen.');
    } finally {
      setIsDriveLoading(false);
    }
  };

  const handleDriveSelectFile = async (file: DriveBlueprintItem) => {
    setDriveError(null);
    setIsDriveLoading(true);
    try {
      const token = getAccessToken();
      if (!token) throw new Error('Bitte erneut mit Google Drive verbinden.');
      const content = await fetchFileContent(token, file.id, file.mimeType);
      const newStrat: StrategyDefinition = {
        ...activeStrategy,
        id: `drive-${file.id.slice(0, 8)}`,
        name: file.name.replace(/\.[^/.]+$/, ''),
        pineSource: looksLikePine(content) ? content : undefined,
        pineInputs: undefined,
        idea: content.slice(0, 180).replace(/\s+/g, ' ').trim() || `Drive Blueprint: ${file.name}`,
        initialCapital: 100,
        maxConcurrentTrades: 20,
        updatedAt: Date.now(),
      };
      setStrategies((prev) => [newStrat, ...prev.filter((s) => s.id !== newStrat.id)]);
      selectStrategy(newStrat);
      setIsDriveModalOpen(false);
      arcadeSoundEngine.play('SUCCESS_FANFARE');
      setStatusNotice(`Google Drive Blueprint "${file.name}" als Strategie geladen.`);
      appendLog(`Google Drive Blueprint "${file.name}" importiert.`);
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setDriveError(err.message || 'Datei konnte nicht geladen werden.');
    } finally {
      setIsDriveLoading(false);
    }
  };

  // Persist to LocalStorage whenever strategies or backtestResult change
  useEffect(() => {
    // Before the saved selection is known, the default one must not be stored over it
    if (!isStoreLoaded) return;
    const existing = loadLocalStore();
    const map = existing?.lastResults || {};
    if (backtestResult?.strategyId === activeStrategy.id) {
      map[activeStrategy.id] = backtestResult;
    }
    saveLocalStore({
      activeStrategyId: activeStrategy.id,
      strategies,
      lastResults: map,
    });
  }, [activeStrategy.id, strategies, backtestResult, isStoreLoaded]);

  // Initial Load: Fetch strategies, scheduled screener, CMC intelligence, isolated paper bridge, memory watchdog
  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        // The saved selection comes first and does not wait for the slower feeds
        const storeRequest = fetchStrategyStore()
          .catch(() => null)
          .then((storeData) => {
            if (!mounted) return;
            if (storeData?.strategies?.length) {
              const current = activeStrategyRef.current;
              if (current === activeStrategy) {
                setStrategies(storeData.strategies);
                setActiveStrategy(
                  storeData.strategies.find((s) => s.id === storeData.activeStrategyId) ||
                    storeData.strategies[0]
                );
              } else {
                // The user already chose or edited a strategy: keep it
                setStrategies([current, ...storeData.strategies.filter((s) => s.id !== current.id)]);
              }
            }
            setIsStoreLoaded(true);
          });
        const [, screenerData, cmcPayload, memData, pionexPayload, newsPayload, convPayload] =
          await Promise.all([
            storeRequest,
            fetchScreenerSchedule().catch(() => null),
            fetchCmcIntelligence().catch(() => null),
            fetchSystemMemoryStatus().catch(() => null),
            fetchPionexUniverse().catch(() => null),
            fetchFinanceNews().catch(() => null),
            fetchMultiAgentDualLoopState().catch(() => null),
          ]);
        if (!mounted) return;

        const targetStrat = activeStrategyRef.current;
        const bridgeData = await fetchPaperBridgeStatus(
          targetStrat.id,
          targetStrat.initialCapital
        ).catch(() => null);
        if (!mounted) return;

        if (bridgeData && activeStrategyRef.current.id === targetStrat.id) {
          setPaperBridge(bridgeData);
          lastRealizedPnlRef.current = bridgeData.paperLedger?.realized_pnl ?? null;
          lastExecutionTxidRef.current = bridgeData.lastExecution?.txid ?? null;
        }
        if (screenerData) {
          setScreenerStatus(screenerData);
          voiceCommentatorService.seedRecentChronicleContext(screenerData.chronicle || []);
        }
        if (cmcPayload) {
          setCmcData(cmcPayload);
        }
        if (memData) {
          setMemoryTelemetry(memData);
        }
        if (pionexPayload) {
          setPionexData(pionexPayload);
        }
        if (newsPayload) {
          setNewsData(newsPayload);
        }
        if (convPayload) {
          setDualLoopState(convPayload);
          const nowTs = Date.now();
          for (const d of convPayload.debateHistory || []) {
            if (nowTs - d.timestamp <= 15 * 60 * 1000) {
              const maskNumeric = d.trigger === 'RVOL_SPIKE' || d.trigger === 'TELEPROMPTER';
              const rawHead = (d.headline || '').toLowerCase();
              const clean = (maskNumeric ? rawHead.replace(/[$€£+-]?\d+(?:[.,]\d+)?%?/g, '#') : rawHead)
                .replace(/[^a-z0-9äöüß#/ ]+/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 140);
              debatedContentMapRef.current.set(`SIG:${d.symbol.toUpperCase()}::${clean}`, d.timestamp);
            }
          }
          if (convPayload.latestDebate?.id) {
            lastSpokenDebateIdRef.current = convPayload.latestDebate.id;
          }
        }
        voiceCommentatorService.ingestLiveFeedSnapshot({
          screenerStatus: screenerData || null,
          pionexData: pionexPayload || null,
          newsData: newsPayload || null,
          cmcData: cmcPayload || null,
        });
      } catch (err: any) {
        appendLog(`Bootstrap-Hinweis: ${err.message}`);
      }
    }
    bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Immediately load the isolated Paper Book when switching strategies
  useEffect(() => {
    let active = true;
    lastRealizedPnlRef.current = null;
    lastExecutionTxidRef.current = null;
    fetchPaperBridgeStatus(activeStrategy.id, activeStrategy.initialCapital)
      .then((bridgeData) => {
        if (!active || !bridgeData) return;
        setPaperBridge(bridgeData);
        lastRealizedPnlRef.current = bridgeData.paperLedger?.realized_pnl ?? null;
        lastExecutionTxidRef.current = bridgeData.lastExecution?.txid ?? null;
      })
      .catch(() => {
        // ignore transient error
      });
    return () => {
      active = false;
    };
  }, [activeStrategy.id]);

  // Periodic polling of the Automated Scheduled Screener, CoinMarketCap, Strategy Paper Book & 24/7 Memory Watchdog
  // Guarded with an in-flight lock (isPollingRef) so overlapping requests never accumulate over 24/7 operation.
  useEffect(() => {
    const timer = setInterval(async () => {
      if (!isDocumentVisible() || isPollingRef.current) return;
      isPollingRef.current = true;
      pollCycleCountRef.current += 1;
      const shouldPollPionex = pollCycleCountRef.current % 2 === 0;
      const shouldPollCmc = pollCycleCountRef.current % 3 === 0;
      const currentStrat = activeStrategyRef.current;

      try {
        const [screenerData, bridgeData, memData, cmcPayload, pionexPayload, newsPayload] =
          await Promise.all([
            fetchScreenerSchedule().catch(() => null),
            fetchPaperBridgeStatus(currentStrat.id, currentStrat.initialCapital).catch(() => null),
            fetchSystemMemoryStatus().catch(() => null),
            shouldPollCmc ? fetchCmcIntelligence().catch(() => null) : Promise.resolve(null),
            shouldPollPionex ? fetchPionexUniverse().catch(() => null) : Promise.resolve(null),
            shouldPollCmc ? fetchFinanceNews().catch(() => null) : Promise.resolve(null),
          ]);
        if (screenerData) {
          setScreenerStatus(screenerData);
          const currentAnomalies = (screenerData.tickers || []).filter(
            (t) =>
              (t.signalTag && t.signalTag !== 'NORMAL') ||
              t.rvol >= 2.0 ||
              Math.abs(t.zScore) >= 2.0
          );
          if (!initialScreenerSeededRef.current) {
            currentAnomalies.forEach((t) =>
              knownAnomaliesRef.current.add(`${t.symbol}:${t.signalTag || 'ANOMALY'}`)
            );
            initialScreenerSeededRef.current = true;
          } else {
            let hasNewAnomaly = false;
            let firstNewAnomalyTicker: ScreenerTickerRow | null = null;
            const nextSet = new Set<string>();
            for (const t of currentAnomalies) {
              const key = `${t.symbol}:${t.signalTag || 'ANOMALY'}`;
              nextSet.add(key);
              if (!knownAnomaliesRef.current.has(key)) {
                hasNewAnomaly = true;
                if (!firstNewAnomalyTicker) firstNewAnomalyTicker = t;
              }
            }
            knownAnomaliesRef.current = nextSet;
            if (hasNewAnomaly && firstNewAnomalyTicker) {
              arcadeSoundEngine.play('SCREENER_ALERT', { isBackground: true });
              pushNotification(
                'SCREENER_ALERT',
                `Screener Anomalie: ${firstNewAnomalyTicker.symbol} (${firstNewAnomalyTicker.signalTag})`,
                `RVOL ${firstNewAnomalyTicker.rvol.toFixed(2)}x · Z-Score ${firstNewAnomalyTicker.zScore.toFixed(2)} · Quelle: ${firstNewAnomalyTicker.provider}`,
                firstNewAnomalyTicker.symbol
              );
            }
          }
        }
        if (bridgeData && (!bridgeData.strategyId || bridgeData.strategyId === activeStrategyRef.current.id || bridgeData.strategyId === activeStrategyRef.current.id.replace(/[^a-zA-Z0-9_-]/g, '_'))) {
          setPaperBridge(bridgeData);
          if (bridgeData.paperLedger && lastRealizedPnlRef.current !== null) {
            const currentRealized = bridgeData.paperLedger.realized_pnl;
            const diff = currentRealized - lastRealizedPnlRef.current;
            if (diff > 0.01) {
              arcadeSoundEngine.play('TAKE_PROFIT', { isBackground: true });
              pushNotification(
                'TAKE_PROFIT',
                `Take-Profit Realisiert (+$${diff.toFixed(2)})`,
                `Realisierter Gewinn im Paper-Book "${currentStrat.name}" verbucht · Gesamt Realized PnL: $${currentRealized.toFixed(2)}`,
                bridgeData.lastExecution?.symbol
              );
            } else if (diff < -0.01) {
              arcadeSoundEngine.play('STOP_LOSS', { isBackground: true });
              pushNotification(
                'STOP_LOSS',
                `Stop-Loss / Verlust Realisiert (-$${Math.abs(diff).toFixed(2)})`,
                `Risikobegrenzung im Paper-Book "${currentStrat.name}" verbucht · Gesamt Realized PnL: $${currentRealized.toFixed(2)}`,
                bridgeData.lastExecution?.symbol
              );
            }
          }
          if (
            bridgeData.lastExecution?.txid &&
            lastExecutionTxidRef.current !== null &&
            bridgeData.lastExecution.txid !== lastExecutionTxidRef.current
          ) {
            arcadeSoundEngine.play('ORDER_FILL', { isBackground: true });
            pushNotification(
              'ORDER_FILL',
              `Order-Fill: ${bridgeData.lastExecution.side.toUpperCase()} ${bridgeData.lastExecution.symbol}`,
              `Ausgeführt @ $${bridgeData.lastExecution.price.toFixed(2)} (${bridgeData.lastExecution.txid.slice(-8)})`,
              bridgeData.lastExecution.symbol
            );
          }
          lastRealizedPnlRef.current = bridgeData.paperLedger?.realized_pnl ?? null;
          lastExecutionTxidRef.current = bridgeData.lastExecution?.txid ?? null;
        }
        if (memData) {
          setMemoryTelemetry(memData);
        }
        if (cmcPayload) {
          setCmcData(cmcPayload);
        }
        if (pionexPayload) {
          setPionexData(pionexPayload);
        }
        if (newsPayload) {
          setNewsData(newsPayload);
        }
        if (screenerData || cmcPayload || pionexPayload || newsPayload) {
          voiceCommentatorService.ingestLiveFeedSnapshot({
            screenerStatus: screenerData || screenerStatusRef.current,
            pionexData: pionexPayload || pionexDataRef.current,
            newsData: newsPayload || newsDataRef.current,
            cmcData: cmcPayload || cmcDataRef.current,
          });
        }
      } catch {
        // Silent background refresh
      } finally {
        isPollingRef.current = false;
      }
    }, 8000);
    return () => clearInterval(timer);
  }, []);

  const handleTriggerGcSweep = useCallback(async () => {
    try {
      const updated = await triggerSystemGcSweep();
      if (updated) {
        setMemoryTelemetry(updated);
        arcadeSoundEngine.play('UI_FEEDBACK');
        appendLog(
          `24/7 Memory Hygiene Sweep ausgeführt: Heap ${updated.heapUsedMb} MB · RSS ${updated.rssMb} MB · Sweeps: ${updated.autoSweepsCount}`
        );
      }
    } catch {
      // Ignore sweep error
    }
  }, [appendLog]);

  // Loop 1 Polarized News Debate (<3s) + Isolated Paper-Book Auto-Execution
  const handleRunDualLoopDebate = useCallback(
    async (
      trigger: DualLoopTrigger,
      headlineOverride?: string,
      symbolOverride?: string,
      newsSourceOverride?: string
    ) => {
      if (debateInflightRef.current) return;
      debateInflightRef.current = true;
      setIsRunningDebate(true);
      setDualLoopError(null);

      const currentStrat = activeStrategyRef.current;
      const targetSym = (symbolOverride || currentStrat.symbol || 'BTC/USD').trim();
      const latestVoice = voiceCommentatorService.getSnapshot();
      const fallbackHeadline =
        headlineOverride ||
        newsDataRef.current?.items?.[0]?.title ||
        latestVoice.currentItem?.headline ||
        screenerStatusRef.current?.chronicle?.[0]?.headline ||
        `Echtzeit-News & Orderflow Check für ${targetSym}`;

      try {
        const res = await runDualLoopDebateNow({
          activeSymbol: targetSym,
          headline: fallbackHeadline,
          newsSource: newsSourceOverride || newsDataRef.current?.items?.[0]?.sourceLabel,
          trigger,
          strategyId: currentStrat.id,
          initialCapital: currentStrat.initialCapital,
        });
        lastDebateAtRef.current = Date.now();
        setDualLoopState(res.state);

        const dec = res.decision;
        const maskNumeric = dec.trigger === 'RVOL_SPIKE' || dec.trigger === 'TELEPROMPTER';
        const rawDecHead = (dec.headline || '').toLowerCase();
        const decClean = (
          maskNumeric ? rawDecHead.replace(/[$€£+-]?\d+(?:[.,]\d+)?%?/g, '#') : rawDecHead
        )
          .replace(/[^a-z0-9äöüß#/ ]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140);
        debatedContentMapRef.current.set(
          `SIG:${dec.symbol.toUpperCase()}::${decClean}`,
          Date.now()
        );

        if (!res.deduplicated) {
          if (dec.executionRecord?.status === 'EXECUTED') {
            arcadeSoundEngine.play('ORDER_FILL', { isBackground: true });
            const ex = dec.executionRecord;
            setPaperBrackets((prev) => ({
              ...prev,
              [`${currentStrat.id}::${ex.symbol}`]: {
                strategyId: currentStrat.id,
                pair: ex.symbol,
                stopLossPrice: ex.stopLoss,
                takeProfitPrice: ex.takeProfit,
                isBreakEven: false,
                updatedAt: Date.now(),
              },
            }));
            const refreshedBridge = await fetchPaperBridgeStatus(
              currentStrat.id,
              currentStrat.initialCapital
            ).catch(() => null);
            if (refreshedBridge) {
              setPaperBridge(refreshedBridge);
              lastExecutionTxidRef.current = refreshedBridge.lastExecution?.txid ?? null;
            }
            pushNotification(
              'ORDER_FILL',
              `Loop-1 Paper Fill: ${ex.direction} ${ex.symbol}`,
              `Judge ${Math.round(dec.judge.confidence * 100)}% (${ex.targetExchange}) · Fee $${ex.feeUsd.toFixed(2)} + Slip $${ex.slippageUsd.toFixed(2)}`,
              ex.symbol
            );
            appendLog(
              `[LOOP-1 JUDGE EXEC] ${ex.direction} ${ex.symbol} @ $${ex.price.toFixed(2)} auf ${ex.targetExchange} (Fee $${ex.feeUsd.toFixed(2)}, ${dec.totalLatencyMs}ms)`
            );
          } else if (dec.bear.vetoRecommendation || dec.judge.decision === 'NO_TRADE') {
            arcadeSoundEngine.play('STOP_LOSS', { isBackground: true });
            appendLog(
              `[LOOP-1 NO_TRADE] ${dec.symbol}: ${dec.judge.reasoning_summary} (${dec.totalLatencyMs}ms)`
            );
          }
        }

        const shouldSpeak =
          res.state.config.autoSpeakDebate &&
          (isBroadcastFullscreenRef.current || voiceCommentatorService.isVoiceModeEnabled()) &&
          (trigger === 'MANUAL' || (!res.deduplicated && dec.id !== lastSpokenDebateIdRef.current));

        if (shouldSpeak) {
          lastSpokenDebateIdRef.current = dec.id;
          voiceCommentatorService.announceDualLoopDebate(dec, trigger === 'MANUAL');
        }
      } catch (err: any) {
        setDualLoopError(err?.message || 'Loop-1 News-Debatte fehlgeschlagen.');
      } finally {
        debateInflightRef.current = false;
        setIsRunningDebate(false);
      }
    },
    [appendLog, pushNotification]
  );

  const handleRunHindsightAudit = useCallback(
    async (symbolOverride?: string) => {
      if (isRunningHindsight) return;
      setIsRunningHindsight(true);
      setDualLoopError(null);
      try {
        const targetSym = symbolOverride || activeStrategyRef.current.symbol || 'BTC/USD';
        const res = await runDualLoopHindsightAuditNow(targetSym);
        setDualLoopState(res.state);
        arcadeSoundEngine.play('UI_FEEDBACK');
        appendLog(
          `[LOOP-2 HINDSIGHT] ${res.audit.symbol}: ${res.audit.was_profitable_opportunity ? 'PROFITABEL' : 'GEBÜHREN-FALLE'} (${res.audit.net_edge_percent.toFixed(2)}%) — Regel gespeichert (Disarmed)`
        );
      } catch (err: any) {
        setDualLoopError(err?.message || 'Hindsight-Audit fehlgeschlagen.');
      } finally {
        setIsRunningHindsight(false);
      }
    },
    [appendLog, isRunningHindsight]
  );

  const handleToggleRuleArmed = useCallback(async (lessonId: string, armed: boolean) => {
    try {
      const res = await toggleDualLoopLessonArmed(lessonId, armed);
      setDualLoopState(res.state);
      arcadeSoundEngine.play('UI_FEEDBACK');
    } catch (err: any) {
      setDualLoopError(err?.message || 'Regel-Status konnte nicht geändert werden.');
    }
  }, []);

  const handleDeleteRule = useCallback(async (lessonId: string) => {
    try {
      const res = await deleteDualLoopLessonRule(lessonId);
      setDualLoopState(res.state);
    } catch (err: any) {
      setDualLoopError(err?.message || 'Regel konnte nicht gelöscht werden.');
    }
  }, []);

  const handleUpdateDualLoopConfig = useCallback(
    async (patch: Partial<MultiAgentDualLoopConfig>) => {
      try {
        const res = await updateMultiAgentDualLoopConfig(patch);
        setDualLoopState(res.state);
        arcadeSoundEngine.play('UI_FEEDBACK');
      } catch (err: any) {
        setDualLoopError(err?.message || 'Konfiguration konnte nicht gespeichert werden.');
      }
    },
    []
  );

  // Background poll for live CCXT vs. Pionex Lead-Lag matrix & Loop-2 Hindsight audits
  useEffect(() => {
    const intervalMs = bottomTab === 'AGENTS' || isBroadcastFullscreen ? 5000 : 15000;
    const timer = window.setInterval(() => {
      if (!isDocumentVisible()) return;
      fetchMultiAgentDualLoopState()
        .then((s) => setDualLoopState(s))
        .catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [bottomTab, isBroadcastFullscreen]);

  // Event-triggered Loop-1 News Debate watcher on genuine breaking headlines / RVOL anomalies
  useEffect(() => {
    const latestChronicle = screenerStatus?.chronicle?.[0];
    const latestNews = newsData?.items?.[0];
    const now = Date.now();
    const DEDUPE_TTL_MS = 15 * 60 * 1000;

    const toSig = (sym: string, text: string, maskNumeric: boolean) => {
      const rawText = (text || '').toLowerCase();
      const normalized = (
        maskNumeric ? rawText.replace(/[$€£+-]?\d+(?:[.,]\d+)?%?/g, '#') : rawText
      )
        .replace(/[^a-z0-9äöüß#/ ]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
      return `SIG:${sym.toUpperCase()}::${normalized}`;
    };

    const chronicleIsAnomaly = Boolean(
      latestChronicle &&
        /RVOL|BREAKOUT|SPIKE|ANOMAL|SURGE|WHALE/i.test(
          `${latestChronicle.headline} ${latestChronicle.detail}`
        )
    );
    const chronicleHeadline = latestChronicle
      ? `${latestChronicle.headline} — ${latestChronicle.detail}`
      : '';
    const chronicleKeys =
      latestChronicle && chronicleIsAnomaly
        ? [
            `CHR:${latestChronicle.symbol.toUpperCase()}:${latestChronicle.eventType}`,
            toSig(latestChronicle.symbol, chronicleHeadline, true),
          ]
        : [];

    const newsSym =
      latestNews?.symbol &&
      !['MACRO', 'GLOBAL', 'MARKET', 'CRYPTO'].includes(latestNews.symbol.toUpperCase())
        ? latestNews.symbol.toUpperCase()
        : (activeStrategyRef.current.symbol || 'BTC/USD').toUpperCase();
    const newsKeys = latestNews
      ? [`NWS:${latestNews.id}`, toSig(newsSym, latestNews.title, false)]
      : [];

    // Seed each feed independently on first arrival so existing feed items do not trigger startup debates
    let seededAny = false;
    if (!newsSeededRef.current && newsKeys.length > 0) {
      newsSeededRef.current = true;
      for (const k of newsKeys) {
        debatedContentMapRef.current.set(k, now);
      }
      seededAny = true;
    }
    if (!chronicleSeededRef.current && latestChronicle) {
      chronicleSeededRef.current = true;
      for (const k of chronicleKeys) {
        debatedContentMapRef.current.set(k, now);
      }
      seededAny = true;
    }
    if (seededAny && newsKeys.length + chronicleKeys.length === 0) return;
    if (seededAny && !latestNews && !chronicleIsAnomaly) return;

    if (dualLoopState?.config && !dualLoopState.config.autoDebateOnNews) return;
    if (now - lastDebateAtRef.current < 60_000) return;

    const isFresh = (keys: string[]) =>
      keys.length > 0 &&
      keys.every((k) => {
        const prevAt = debatedContentMapRef.current.get(k);
        return !prevAt || now - prevAt > DEDUPE_TTL_MS;
      });

    let chosenTrigger: DualLoopTrigger | null = null;
    let chosenHeadline = '';
    let chosenSource = '';
    let chosenSym: string | undefined;
    let chosenKeys: string[] = [];

    if (latestNews && isFresh(newsKeys)) {
      chosenTrigger = 'NEWS';
      chosenHeadline = latestNews.title;
      chosenSource = latestNews.sourceLabel;
      if (
        latestNews.symbol &&
        !['MACRO', 'GLOBAL', 'MARKET', 'CRYPTO'].includes(latestNews.symbol.toUpperCase())
      ) {
        chosenSym = latestNews.symbol;
      }
      chosenKeys = newsKeys;
    } else if (latestChronicle && chronicleIsAnomaly && isFresh(chronicleKeys)) {
      chosenTrigger = 'RVOL_SPIKE';
      chosenHeadline = chronicleHeadline;
      chosenSource = 'Chronicle Feed';
      chosenSym = latestChronicle.symbol;
      chosenKeys = chronicleKeys;
    }

    if (!chosenTrigger || chosenKeys.length === 0) return;

    for (const k of chosenKeys) {
      debatedContentMapRef.current.set(k, now);
    }
    while (debatedContentMapRef.current.size > 120) {
      const oldest = debatedContentMapRef.current.keys().next().value;
      if (!oldest) break;
      debatedContentMapRef.current.delete(oldest);
    }

    void handleRunDualLoopDebate(chosenTrigger, chosenHeadline, chosenSym, chosenSource);
  }, [
    screenerStatus?.chronicle,
    newsData?.items,
    dualLoopState?.config,
    handleRunDualLoopDebate,
  ]);

  const handleRefreshCmc = async () => {
    if (isCmcLoading) return;
    setIsCmcLoading(true);
    try {
      const payload = await refreshCmcIntelligence();
      setCmcData(payload);
      arcadeSoundEngine.play('UI_FEEDBACK');
      appendLog(
        `CoinMarketCap Intelligence & DEXscan synchronisiert (${payload.rankedAssets.length} Assets, ${payload.dexPairs.length} DEX Pools).`
      );
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`CMC-Refresh Fehler: ${err.message}`);
    } finally {
      setIsCmcLoading(false);
    }
  };

  const handleScanPionex = async () => {
    if (isPionexLoading) return;
    setIsPionexLoading(true);
    try {
      const payload = await scanPionexUniverseNow();
      setPionexData(payload);
      arcadeSoundEngine.play('UI_FEEDBACK');
      appendLog(
        `Pionex USDT-Universum gescannt: ${payload.totalUsdtMarkets} Märkte (${payload.spotCount} Spot / ${payload.perpCount} Perp, ${payload.anomaliesCount} Anomalien).`
      );
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`Pionex-Scan Fehler: ${err.message}`);
    } finally {
      setIsPionexLoading(false);
    }
  };

  const handleRefreshFinanceNews = async () => {
    if (isNewsLoading) return;
    setIsNewsLoading(true);
    try {
      const payload = await fetchFinanceNews(true);
      setNewsData(payload);
      arcadeSoundEngine.play('UI_FEEDBACK');
      appendLog(
        `Yahoo & MSN Finance News aktualisiert: ${payload.yahooCount} Yahoo, ${payload.msnCount} MSN Artikel.`
      );
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`News-Refresh Fehler: ${err.message}`);
    } finally {
      setIsNewsLoading(false);
    }
  };

  // Input Validation for Strategy Parameters
  const validateStrategyInput = (strat: StrategyDefinition): string | null => {
    if (!strat.symbol || strat.symbol.trim().length < 2) {
      return 'Bitte ein gültiges Handelssymbol eingeben (z. B. BTC/USD, PEPEUSDT.P, NVDA, EUR/USD).';
    }
    if (isNaN(strat.initialCapital) || strat.initialCapital < 10 || strat.initialCapital > 10000000) {
      return 'Startkapital muss zwischen $10.00 und $10,000,000.00 liegen (Standard Paper Book: $100.00).';
    }
    if (isNaN(strat.riskPerTradePct) || strat.riskPerTradePct <= 0 || strat.riskPerTradePct > 25) {
      return 'Risiko pro Trade muss zwischen 0.1% und 25.0% liegen.';
    }
    if (
      isNaN(strat.maxConcurrentTrades) ||
      strat.maxConcurrentTrades < 1 ||
      strat.maxConcurrentTrades > 20
    ) {
      return 'Max. gleichzeitige Trades darf das Hard-Limit von 20 Trades nicht überschreiten (1 bis 20).';
    }
    if (isNaN(strat.slAtrMult) || strat.slAtrMult <= 0.1 || strat.slAtrMult > 20) {
      return 'Stop-Loss ATR-Multiplikator muss zwischen 0.1 und 20.0 liegen.';
    }
    if (isNaN(strat.feePct) || strat.feePct < 0 || strat.feePct > 5) {
      return 'Handelsgebühr muss zwischen 0.00% und 5.00% liegen.';
    }
    return null;
  };

  // Run Backtest (with Double-Start Lock & AbortController Cancel)
  const handleRunBacktest = async (
    strategyOverride?: StrategyDefinition,
    options?: { silent?: boolean; forceRestart?: boolean }
  ) => {
    if (options?.forceRestart && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    } else if (isJobRunning) {
      return;
    }
    const targetStrat = strategyOverride || activeStrategyRef.current;

    const validationMsg = validateStrategyInput(targetStrat);
    if (validationMsg) {
      if (!options?.silent) {
        arcadeSoundEngine.play('WARNING_MEME');
        setValidationError(validationMsg);
        setErrorBanner(validationMsg);
      }
      appendLog(`Validierungsfehler: ${validationMsg}`);
      return;
    }

    setValidationError(null);
    setErrorBanner(null);
    setIsJobRunning(true);
    setJobStageLabel(`KASKADEN-ABRUF ${targetStrat.symbol} (${targetStrat.timeframe})...`);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      appendLog(
        `Starte Backtest "${targetStrat.name}" auf ${targetStrat.symbol} (${targetStrat.timeframe}) · Kapital: $${targetStrat.initialCapital.toFixed(2)} · Max Trades: ${targetStrat.maxConcurrentTrades}/20`
      );
      const result = await executeBacktestJob(
        targetStrat,
        controller.signal,
        customCsvCandlesRef.current?.candles
      );
      if (abortControllerRef.current !== controller) return;

      const resolvedStrat =
        result.symbol && result.symbol !== targetStrat.symbol
          ? { ...targetStrat, symbol: result.symbol }
          : targetStrat;

      const quality = customCsvCandlesRef.current
        ? { dataSource: 'LIVE' as DataSourceQuality, isSynthetic: false }
        : deriveDataQualityFromBacktest(result);

      setBacktestResult(result);
      if (!options?.silent) setTradeSource('BACKTEST');
      setCandles(result.candles);
      setActiveProvider(result.activeProvider);
      setChartDataSource(quality.dataSource);
      setChartIsSynthetic(quality.isSynthetic);
      voiceCommentatorService.setActiveChartDataQuality(
        resolvedStrat.symbol,
        quality.dataSource,
        quality.isSynthetic
      );
      setCascadeTrace(result.cascadeTrace);
      setLastDataTimestamp(result.executedAt);
      const lastPine = lastPineRef.current;
      setEditablePineScript((prev) =>
        prev && prev !== lastPine.code && lastPine.strategyId === targetStrat.id ? prev : result.pineScriptV6
      );
      lastPineRef.current = { strategyId: targetStrat.id, code: result.pineScriptV6 };
      setSelectedTradeId(null);
      if (resolvedStrat !== targetStrat) {
        setActiveStrategy(resolvedStrat);
      }

      setStrategies((prev) => {
        const exists = prev.some((s) => s.id === resolvedStrat.id);
        return exists
          ? prev.map((s) => (s.id === resolvedStrat.id ? resolvedStrat : s))
          : [resolvedStrat, ...prev];
      });

      if (!options?.silent) {
        // A backtest never trades: its notice must not look or sound like a filled order
        arcadeSoundEngine.play('UI_FEEDBACK');
        if (result.metrics.netProfitUsd >= 0) {
          pushNotification(
            'UI_FEEDBACK',
            `Backtest Gewinn: ${targetStrat.symbol} (${targetStrat.timeframe})`,
            `Net PnL: +$${result.metrics.netProfitUsd.toFixed(2)} (+${result.metrics.netReturnPct.toFixed(2)}%) · Win-Rate: ${result.metrics.winRatePct}%`,
            targetStrat.symbol
          );
        } else {
          pushNotification(
            'UI_FEEDBACK',
            `Backtest Drawdown: ${targetStrat.symbol} (${targetStrat.timeframe})`,
            `Net PnL: -$${Math.abs(result.metrics.netProfitUsd).toFixed(2)} (${result.metrics.netReturnPct.toFixed(2)}%) · Win-Rate: ${result.metrics.winRatePct}%`,
            targetStrat.symbol
          );
        }
      }

      appendLog(
        `Backtest abgeschlossen [${result.activeProvider} · ${quality.dataSource}]: ${result.metrics.totalTrades} Trades · Net PnL: $${result.metrics.netProfitUsd.toFixed(2)} (${result.metrics.netReturnPct.toFixed(2)}%) · Gefiltert (Max 20 Cap): ${result.metrics.filteredByMax20Cap}`
      );
    } catch (err: any) {
      if (err.name === 'AbortError') {
        if (abortControllerRef.current !== controller) {
          return;
        }
        if (!options?.silent) {
          arcadeSoundEngine.play('WARNING_MEME');
          setStatusNotice('Laufender Backtest-Job wurde vom Benutzer abgebrochen.');
        }
        appendLog('Job durch Benutzer abgebrochen (AbortController).');
      } else {
        // Trades of another logic must not stay on the chart as if the script had made them
        if (targetStrat.pineSource && !options?.silent) setBacktestResult(null);
        if (!options?.silent) {
          arcadeSoundEngine.play('CRITICAL_ALARM');
          const msg = err.message || 'Unbekannter Fehler bei Backtest-Ausführung.';
          setErrorBanner(msg);
        }
        appendLog(`FEHLER: ${err.message || 'Unbekannter Fehler bei Backtest-Ausführung.'}`);
      }
    } finally {
      if (abortControllerRef.current === controller) {
        setIsJobRunning(false);
        setJobStageLabel('BEREIT');
        abortControllerRef.current = null;
      }
    }
  };

  // Switching strategy, symbol or timeframe only loads candles. Backtests start on request, never from here.
  const loadChartCandles = async (strat: StrategyDefinition, options?: { silent?: boolean }) => {
    candleLoadRef.current?.abort();
    const controller = new AbortController();
    candleLoadRef.current = controller;
    if (!options?.silent) setErrorBanner(null);
    try {
      const custom = customCsvCandlesRef.current;
      const data = custom
        ? null
        : await fetchOhlcvCascade(
            strat.symbol,
            strat.timeframe,
            strat.lookbackBars || 300,
            controller.signal
          );
      if (candleLoadRef.current !== controller) return;
      setCandles(
        enrichCandlesQuant(
          data?.candles ?? custom?.candles ?? [],
          strat.advanced.fastPeriod,
          strat.advanced.slowPeriod
        )
      );
      setLastDataTimestamp(Date.now());
      if (!data) return;
      setActiveProvider(data.activeProvider);
      setChartDataSource(data.isSynthetic ? 'SYNTHETIC' : data.dataSource || 'LIVE');
      setChartIsSynthetic(data.isSynthetic);
      setCascadeTrace(data.cascadeTrace || []);
    } catch (err: any) {
      if (candleLoadRef.current !== controller || err?.name === 'AbortError') return;
      if (!options?.silent) setErrorBanner(err.message);
      appendLog(`FEHLER: ${err.message}`);
    }
  };

  useEffect(() => {
    const strat = activeStrategyRef.current;
    const silent = quietChartLoadRef.current;
    quietChartLoadRef.current = false;
    // Trades of another symbol or timeframe do not belong on this chart
    setBacktestResult((prev) =>
      prev &&
      prev.strategyId === strat.id &&
      prev.timeframe === strat.timeframe &&
      normalizeSym(prev.symbol) === normalizeSym(strat.symbol)
        ? prev
        : null
    );
    setSelectedTradeId(null);
    const code = strat.pineSource || generatePineScriptV6Strict(strat);
    const lastPine = lastPineRef.current;
    setEditablePineScript((prev) =>
      prev && prev !== lastPine.code && lastPine.strategyId === strat.id ? prev : code
    );
    lastPineRef.current = { strategyId: strat.id, code };
    const timer = window.setTimeout(() => void loadChartCandles(strat, { silent }), 120);
    return () => {
      clearTimeout(timer);
      candleLoadRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStrategy.id, activeStrategy.symbol, activeStrategy.timeframe, customCsvCandles]);

  const selectStrategy = (
    strat: StrategyDefinition,
    options?: { preserveChartMarket?: boolean }
  ) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
      setIsJobRunning(false);
      setJobStageLabel('BEREIT');
    }
    const nextStrat = resolveStrategySelection(strat, activeStrategyRef.current, options);
    activeStrategyRef.current = nextStrat;
    setActiveStrategy(nextStrat);
    // Keep the stored template's default symbol untouched when only switching strategies on the current chart
    void persistStrategyToBackend(
      options?.preserveChartMarket ? strat : nextStrat,
      undefined,
      undefined,
      { keepPaperBook: true }
    );
  };

  // Own Pine script: it generates the signals of the active strategy
  const applyPineSource = (
    pineSource: string | undefined,
    pineInputs?: StrategyDefinition['pineInputs'],
    extra?: Partial<
      Pick<
        StrategyDefinition,
        'name' | 'pineFilePath' | 'pineFileHash' | 'pineExecutionMode' | 'pineSignalMapping'
      >
    >
  ) => {
    const base = activeStrategyRef.current;
    const isClearing = pineSource === undefined;
    const updated: StrategyDefinition = {
      ...base,
      ...(extra?.name ? { name: extra.name } : {}),
      pineSource,
      pineInputs,
      pineFilePath: isClearing ? undefined : extra?.pineFilePath ?? base.pineFilePath,
      pineFileHash: isClearing ? undefined : extra?.pineFileHash ?? base.pineFileHash,
      pineExecutionMode: isClearing ? undefined : extra?.pineExecutionMode ?? base.pineExecutionMode,
      pineSignalMapping: isClearing
        ? undefined
        : extra && 'pineSignalMapping' in extra
          ? extra.pineSignalMapping
          : base.pineSignalMapping,
      updatedAt: Date.now(),
    };
    lastPineRef.current = { strategyId: updated.id, code: pineSource || '' };
    setEditablePineScript(pineSource || '');
    setActiveStrategy(updated);
    setStrategies((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    void handleRunBacktest(updated, { forceRestart: true });
  };

  const handleImportPineLibraryFiles = async (
    items: Array<{ file: import('./types/terminal').PineLibraryFile; source: string }>
  ) => {
    if (!items.length) return;
    const base = activeStrategyRef.current;
    const nextList = [...strategies];
    const touched: StrategyDefinition[] = [];

    for (const { file, source } of items) {
      const existingIdx = nextList.findIndex((s) => s.pineFilePath === file.relativePath);
      if (existingIdx >= 0) {
        const updated: StrategyDefinition = {
          ...nextList[existingIdx],
          name: file.title || nextList[existingIdx].name,
          pineSource: source,
          pineFilePath: file.relativePath,
          pineFileHash: file.hash,
          updatedAt: Date.now(),
        };
        nextList[existingIdx] = updated;
        touched.push(updated);
      } else {
        const created: StrategyDefinition = {
          ...base,
          id: `pine-file-${file.relativePath.replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
          name: file.title || file.fileName.replace(/\.pine$/i, ''),
          templateType: 'CUSTOM',
          idea: `Direkt importiertes .pine-Skript (${file.relativePath})`,
          pineSource: source,
          pineInputs: {},
          pineFilePath: file.relativePath,
          pineFileHash: file.hash,
          pineExecutionMode: 'AUTO',
          pineSignalMapping: undefined,
          updatedAt: Date.now(),
        };
        nextList.unshift(created);
        touched.push(created);
      }
    }

    setStrategies(nextList);
    for (const strat of touched) {
      try {
        await persistStrategyToBackend(strat, undefined, undefined, { keepPaperBook: true });
      } catch {
        // Keep local strategy list updated even if backend persistence fails transiently
      }
    }
    appendLog(`${touched.length} .pine-Skript(e) in die Strategie-Bibliothek synchronisiert.`);
  };

  const handleOpenPineLibraryFile = (
    file: import('./types/terminal').PineLibraryFile,
    source: string
  ) => {
    const existing = strategies.find((s) => s.pineFilePath === file.relativePath);
    const base = existing || activeStrategyRef.current;
    const target: StrategyDefinition = existing
      ? {
          ...existing,
          name: file.title || existing.name,
          symbol: activeStrategyRef.current.symbol,
          timeframe: activeStrategyRef.current.timeframe,
          pineSource: source,
          pineFilePath: file.relativePath,
          pineFileHash: file.hash,
          updatedAt: Date.now(),
        }
      : {
          ...base,
          id: `pine-file-${file.relativePath.replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
          name: file.title || file.fileName.replace(/\.pine$/i, ''),
          templateType: 'CUSTOM',
          idea: `Direkt importiertes .pine-Skript (${file.relativePath})`,
          pineSource: source,
          pineInputs: {},
          pineFilePath: file.relativePath,
          pineFileHash: file.hash,
          pineExecutionMode: 'AUTO',
          pineSignalMapping: undefined,
          updatedAt: Date.now(),
        };

    lastPineRef.current = { strategyId: target.id, code: source };
    setEditablePineScript(source);
    setActiveStrategy(target);
    setStrategies((prev) => {
      const idx = prev.findIndex((s) => s.id === target.id);
      return idx >= 0 ? prev.map((s) => (s.id === target.id ? target : s)) : [target, ...prev];
    });
    void handleRunBacktest(target, { forceRestart: true });
  };

  const handleOpenStrategyBuilder = (seed?: DrawnPositionStrategySeed | null) => {
    setStrategyBuilderSeed(seed ?? null);
    setIsStrategyBuilderOpen(true);
  };

  const handleSaveBuilderStrategy = async (strat: StrategyDefinition, spec: ChartRuleSpecV1) => {
    setStrategies((prev) => {
      const exists = prev.some((s) => s.id === strat.id);
      return exists ? prev.map((s) => (s.id === strat.id ? strat : s)) : [strat, ...prev];
    });
    try {
      const nextStore = await persistStrategyToBackend(strat, undefined, undefined, {
        keepPaperBook: true,
      });
      setStrategies(nextStore.strategies);
    } catch {
      // Local state + chartRuleLibrary already retain the saved strategy version
    }
    arcadeSoundEngine.play('UI_FEEDBACK');
    setStatusNotice(
      `Strategie „${strat.name}“ gespeichert (Hash ${spec.versionHash.slice(0, 8)} · Paper/Live unberührt).`
    );
    appendLog(
      `Chart-Rule gespeichert: "${strat.name}" (${spec.market.symbol} ${spec.market.timeframe} · ${spec.direction} · ${spec.model.leverage}× · allowLive: false).`
    );
  };

  const handleOpenBuilderInBacktest = (strat: StrategyDefinition, spec: ChartRuleSpecV1) => {
    void handleSaveBuilderStrategy(strat, spec);
    const pine = strat.pineSource || '';
    lastPineRef.current = { strategyId: strat.id, code: pine };
    setEditablePineScript(pine);
    setActiveStrategy(strat);
    setWorkspaceMode('BACKTEST');
    void handleRunBacktest(strat, { forceRestart: true });
  };

  const handleLoadPineFile = async (file: File) => {
    const text = await file.text();
    if (!looksLikePine(text)) {
      setErrorBanner(`"${file.name}" enthält kein Pine-Skript (strategy() oder indicator() fehlt).`);
      return;
    }
    applyPineSource(text);
  };

  const handleTogglePineLive = async () => {
    const strat = activeStrategyRef.current;
    try {
      const session = pineLive?.running ? await stopPineLive(strat.id) : await startPineLive(strat);
      setPineLive(session);
      const bridge = await fetchPaperBridgeStatus(strat.id, strat.initialCapital).catch(() => null);
      if (bridge) setPaperBridge(bridge);
      appendLog(
        session?.running
          ? `Pine-Ausführung gestartet (Papier): "${strat.name}" auf ${session.symbol} (${session.timeframe}).`
          : `Pine-Ausführung gestoppt: "${strat.name}".`
      );
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(err.message);
    }
  };

  // Follow the running Pine strategy and load the chart candles after each new candle
  useEffect(() => {
    let active = true;
    let lastBar: number | null = null;
    setPineLive(null);
    const check = async () => {
      const session = await fetchPineLive(activeStrategy.id).catch(() => undefined);
      if (!active || session === undefined) return;
      setPineLive(session);
      if (session?.running && lastBar !== null && session.lastBarTime !== lastBar) {
        void loadChartCandles(activeStrategyRef.current, { silent: true });
      }
      lastBar = session?.lastBarTime ?? null;
    };
    void check();
    const timer = setInterval(() => void check(), 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStrategy.id]);

  // While a Pine strategy runs, the chart shows its real paper executions instead of simulated ones
  const chartTrades = useMemo<BacktestTrade[]>(() => {
    const simulated = backtestResult?.trades || [];
    if (
      !pineLive?.running ||
      pineLive.timeframe !== activeStrategy.timeframe ||
      normalizeSym(pineLive.symbol) !== normalizeSym(activeStrategy.symbol)
    ) {
      return simulated;
    }
    const last = candles[candles.length - 1];
    const executed = pineLive.trades.map((t, i): BacktestTrade => {
      const exitPrice = t.exitPrice ?? last?.close ?? t.entryPrice;
      const gross = (exitPrice - t.entryPrice) * t.quantity * (t.side === 'LONG' ? 1 : -1);
      const net = t.netPnl ?? gross - t.fee;
      const notional = t.entryPrice * t.quantity;
      return {
        id: `live-${t.key}`,
        tradeNumber: i + 1,
        symbol: pineLive.symbol,
        provider: activeProvider,
        side: t.side,
        entryTime: t.entryTime,
        exitTime: t.exitTime ?? Math.max(t.entryTime, last?.time ?? 0),
        entryPrice: t.entryPrice,
        exitPrice,
        stopLossPrice: 0,
        takeProfitPrice: 0,
        quantity: t.quantity,
        notionalUsd: notional,
        sizePctEquity: 0,
        grossPnlUsd: gross,
        feeUsd: t.fee,
        slippageUsd: 0,
        netPnlUsd: net,
        returnPct: notional ? (net / notional) * 100 : 0,
        rMultiple: 0,
        mfePct: 0,
        maePct: 0,
        exitReason: t.exitTime === undefined ? 'END_OF_DATA' : 'SIGNAL',
        reasonDetail: 'Papier-Ausführung',
        cosPhiAtEntry: 0,
        concurrentSlot: 1,
      };
    });
    return [...simulated.filter((t) => t.exitTime <= pineLive.startedAt), ...executed];
  }, [backtestResult, pineLive, candles, activeStrategy.symbol, activeStrategy.timeframe, activeProvider]);

  const pineControls = (
    <PineControls
      isApplied={Boolean(activeStrategy.pineSource)}
      isDirty={
        editablePineScript !==
        (activeStrategy.pineSource ||
          // Without an own script the editor shows the generated one
          (lastPineRef.current.strategyId === activeStrategy.id ? lastPineRef.current.code : ''))
      }
      isBusy={isJobRunning || !isStoreLoaded}
      pine={backtestResult?.strategyId === activeStrategy.id ? backtestResult.pine : undefined}
      tradesCount={backtestResult?.trades.length ?? 0}
      inputs={activeStrategy.pineInputs || {}}
      executionMode={activeStrategy.pineExecutionMode ?? 'AUTO'}
      signalMapping={activeStrategy.pineSignalMapping}
      live={pineLive}
      onApply={() => applyPineSource(editablePineScript)}
      onLoadFile={(file) => void handleLoadPineFile(file)}
      onReset={() => applyPineSource(undefined)}
      onChangeInput={(id, value) =>
        applyPineSource(activeStrategy.pineSource, { ...activeStrategy.pineInputs, [id]: value })
      }
      onChangeExecutionMode={(mode) =>
        applyPineSource(activeStrategy.pineSource, activeStrategy.pineInputs, {
          pineExecutionMode: mode,
        })
      }
      onChangeSignalMapping={(mapping) =>
        applyPineSource(activeStrategy.pineSource, activeStrategy.pineInputs, {
          pineSignalMapping: mapping,
        })
      }
      onToggleLive={() => void handleTogglePineLive()}
    />
  );

  // Cancel Running Job
  const handleCancelJob = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  // Dynamic Symbol or Timeframe Change
  const handleSymbolOrTimeframeChange = async (
    newSymbol: string,
    newTimeframe: TimeframeId,
    options?: { silent?: boolean; forceRestart?: boolean }
  ) => {
    const baseStrat = activeStrategyRef.current;
    const normalizedSym = newSymbol.toUpperCase().trim();
    if (!normalizedSym) return;
    if (normalizedSym !== baseStrat.symbol.toUpperCase() && customCsvCandlesRef.current) {
      setCustomCsvCandles(null);
      customCsvCandlesRef.current = null;
    }
    const updated: StrategyDefinition = {
      ...baseStrat,
      symbol: normalizedSym,
      timeframe: newTimeframe,
      updatedAt: Date.now(),
    };
    quietChartLoadRef.current = Boolean(options?.silent);
    selectStrategy(updated);
    setStrategies((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  };

  mtfResetTo15mRef.current = () => {
    const current = activeStrategyRef.current;
    if (current.timeframe !== '15m') {
      void handleSymbolOrTimeframeChange(current.symbol, '15m');
    }
  };

  // Voice Command Action Dispatcher (Teachable Commands via STT or Audio Signature Fallback)
  const executeVoiceCommandAction = useCallback((cmd: VoiceCommandBinding) => {
    switch (cmd.actionId) {
      case 'TOGGLE_PAUSE':
        voiceCommentatorService.togglePause();
        break;
      case 'SKIP_EVENT':
        voiceCommentatorService.skipCurrent();
        break;
      case 'REPLAY_LAST':
        voiceCommentatorService.replayLast();
        break;
      case 'TOGGLE_FULLSCREEN':
        setIsBroadcastFullscreen((prev) => !prev);
        break;
      case 'READ_CMC_PULSE':
        voiceCommentatorService.announceCmcMarketPulse(
          cmcDataRef.current,
          activeStrategyRef.current.symbol
        );
        break;
      case 'FOCUS_LATEST_SYMBOL': {
        const latestChronicleSym = screenerStatusRef.current?.chronicle?.[0]?.symbol;
        const targetSym =
          voiceCommentatorService.getSnapshot().currentItem?.symbol ||
          latestChronicleSym ||
          activeStrategyRef.current.symbol;
        if (targetSym && targetSym !== 'DESK') {
          void handleSymbolOrTimeframeChange(targetSym, activeStrategyRef.current.timeframe);
        }
        break;
      }
      case 'CUSTOM_SPEAK':
        if (cmd.customResponseText) {
          voiceCommentatorService.speakDirectSentence(cmd.customResponseText, cmd.label);
        }
        break;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    voiceCommandListener.setOnMatch((cmd) => {
      executeVoiceCommandAction(cmd);
    });
    voiceCommandListener.setOnPromptTranscript((transcript) => {
      voiceCommentatorService.submitUserVoicePrompt(transcript);
    });
    return () => {
      voiceCommandListener.setOnMatch(null);
      voiceCommandListener.setOnPromptTranscript(null);
    };
  }, [executeVoiceCommandAction]);

  // Save Strategy Persistently (Server + LocalStorage) and sync Capital to Strategy's Paper Book
  const handleSaveStrategy = async () => {
    const validationMsg = validateStrategyInput(activeStrategy);
    if (validationMsg) {
      arcadeSoundEngine.play('WARNING_MEME');
      setValidationError(validationMsg);
      return;
    }
    setValidationError(null);
    const updated = { ...activeStrategy, updatedAt: Date.now() };
    setActiveStrategy(updated);

    try {
      const [nextStore] = await Promise.all([
        persistStrategyToBackend(updated, backtestResult || undefined),
        syncStrategyPaperBookCapital(updated.id, updated.initialCapital).catch(() => null),
      ]);
      setStrategies(nextStore.strategies);
      const updatedBridge = await fetchPaperBridgeStatus(updated.id, updated.initialCapital).catch(
        () => null
      );
      if (updatedBridge) setPaperBridge(updatedBridge);
      arcadeSoundEngine.play('UI_FEEDBACK');
      setStatusNotice(
        `Strategie "${updated.name}" gespeichert · Paper Book Basis: $${updated.initialCapital.toFixed(2)}.`
      );
      appendLog(
        `Strategie "${updated.name}" gespeichert (Startkapital & Paper Book: $${updated.initialCapital.toFixed(2)}).`
      );
      setTimeout(() => setStatusNotice(null), 3500);
    } catch (err: any) {
      arcadeSoundEngine.play('UI_FEEDBACK');
      setStatusNotice(`Lokal gespeichert (Server-Sync Hinweis: ${err.message})`);
      setTimeout(() => setStatusNotice(null), 3500);
    }
  };

  // Apply Startkapital directly to active Strategy Paper Book in Redis Data Lake
  const handleApplyCapitalToBook = async () => {
    const cap = Number(activeStrategy.initialCapital);
    if (!Number.isFinite(cap) || cap < 10 || cap > 10000000) {
      setValidationError('Startkapital muss zwischen $10.00 und $10,000,000.00 liegen.');
      return;
    }
    setValidationError(null);
    try {
      await syncStrategyPaperBookCapital(activeStrategy.id, cap);
      const updatedBridge = await fetchPaperBridgeStatus(activeStrategy.id, cap).catch(() => null);
      if (updatedBridge) setPaperBridge(updatedBridge);
      arcadeSoundEngine.play('UI_FEEDBACK');
      setStatusNotice(`Paper Book "${activeStrategy.name}" auf $${cap.toFixed(2)} Startkapital angepasst.`);
      appendLog(`Paper Book Kapital angepasst (${activeStrategy.id}): $${cap.toFixed(2)}.`);
      setTimeout(() => setStatusNotice(null), 3500);
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`Kapital-Update fehlgeschlagen: ${err.message}`);
    }
  };

  // Create New Strategy
  const handleCreateNewStrategy = () => {
    const newId = `strat_${Date.now().toString(36)}`;
    const fresh: StrategyDefinition = {
      ...activeStrategy,
      id: newId,
      name: `Quant Strategie ${strategies.length + 1}`,
      templateType: 'CUSTOM',
      initialCapital: 100,
      maxConcurrentTrades: 20,
      updatedAt: Date.now(),
    };
    setStrategies((prev) => [fresh, ...prev]);
    setActiveStrategy(fresh);
    arcadeSoundEngine.play('UI_FEEDBACK');
    setStatusNotice(`Neue Strategie "${fresh.name}" ($100.00 Paper Book, Max 20 Trades) angelegt.`);
    setTimeout(() => setStatusNotice(null), 3500);
  };

  // Delete Active Strategy
  const handleDeleteStrategy = async () => {
    if (strategies.length <= 1) return;
    const idToDelete = activeStrategy.id;
    const nextStore = await deleteStrategyFromBackend(idToDelete);
    setStrategies(nextStore.strategies);
    selectStrategy(nextStore.strategies[0], {
      preserveChartMarket: workspaceMode === 'BACKTEST',
    });
    arcadeSoundEngine.play('WARNING_MEME');
    appendLog(`Strategie "${activeStrategy.name}" gelöscht.`);
  };

  // Import Strategy JSON File
  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || '{}'));
        const importedStrat: StrategyDefinition = parsed.strategy || parsed;
        if (!importedStrat.symbol || !importedStrat.name) {
          throw new Error('Ungültiges Strategie-JSON: Felder "name" und "symbol" fehlen.');
        }
        const normalized: StrategyDefinition = {
          ...INITIAL_CLIENT_STRATEGIES[0],
          ...importedStrat,
          id: importedStrat.id || `imp_${Date.now().toString(36)}`,
          initialCapital: Number(importedStrat.initialCapital) || 100,
          maxConcurrentTrades: Math.min(20, Number(importedStrat.maxConcurrentTrades) || 20),
          advanced: {
            ...INITIAL_CLIENT_STRATEGIES[0].advanced,
            ...(importedStrat.advanced || {}),
          },
          updatedAt: Date.now(),
        };
        const nextStore = await persistStrategyToBackend(normalized);
        setStrategies(nextStore.strategies);
        setActiveStrategy(normalized);
        arcadeSoundEngine.play('SUCCESS_FANFARE');
        setStatusNotice(`Strategie "${normalized.name}" erfolgreich importiert.`);
      } catch (err: any) {
        arcadeSoundEngine.play('WARNING_MEME');
        setErrorBanner(`JSON-Import fehlgeschlagen: ${err.message}`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleApplyOptimizedStrategy = (
    updatedStrategy: StrategyDefinition,
    generatedPineV6: string,
    noticeMsg: string
  ) => {
    setActiveStrategy(updatedStrategy);
    setEditablePineScript(generatedPineV6);
    setStrategies((prev) =>
      prev.some((s) => s.id === updatedStrategy.id)
        ? prev.map((s) => (s.id === updatedStrategy.id ? updatedStrategy : s))
        : [updatedStrategy, ...prev]
    );
    void persistStrategyToBackend(updatedStrategy);
    arcadeSoundEngine.play('SUCCESS_FANFARE');
    setStatusNotice(noticeMsg);
    appendLog(`[OPTIMIZER TRANSFER] ${noticeMsg}`);
  };

  // Screener Manual Scan & Schedule Toggle
  const handleManualScreenerRefresh = async () => {
    if (isScreenerRefreshing) return;
    setIsScreenerRefreshing(true);
    try {
      const status = await triggerScreenerRunNow();
      setScreenerStatus(status);
      const hasAnomalies = (status.tickers || []).some(
        (t) =>
          (t.signalTag && t.signalTag !== 'NORMAL') ||
          t.rvol >= 2.0 ||
          Math.abs(t.zScore) >= 2.0
      );
      arcadeSoundEngine.play(hasAnomalies ? 'SCREENER_ALERT' : 'UI_FEEDBACK');
      appendLog(
        `Multi-Source Screener aktualisiert: ${status.tickers.length} Symbole über 8 Quellen gescannt.`
      );
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`Screener-Scan Fehler: ${err.message}`);
    } finally {
      setIsScreenerRefreshing(false);
    }
  };

  const handleConfigureScreenerSchedule = async (enabled: boolean, intervalSec: number) => {
    try {
      const status = await updateScreenerSchedule({ enabled, intervalSec });
      setScreenerStatus(status);
      arcadeSoundEngine.play('UI_FEEDBACK');
      appendLog(`Screener-Schedule geändert: ${enabled ? `AKTIV (${intervalSec}s)` : 'PAUSIERT'}`);
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`Schedule-Konfiguration fehlgeschlagen: ${err.message}`);
    }
  };

  // Live-Anker Quick Execution & Drag-and-Drop Limit/Stop Bridge (Paper or Pionex Confirmation Modal)
  const handleLiveAnkerOrder = async (req: {
    action: 'buy' | 'sell' | 'reversal';
    symbol: string;
    price?: number;
    sizeUsd?: number;
    leverage?: number;
  }) => {
    if (executionVenue === 'PIONEX') {
      const side: 'BUY' | 'SELL' =
        req.action === 'sell'
          ? 'SELL'
          : req.action === 'buy'
          ? 'BUY'
          : paperBridge?.lastExecution?.side === 'buy'
          ? 'SELL'
          : 'BUY';
      setPionexOrderDraft({
        symbol: req.symbol,
        marketType: 'SPOT',
        side,
        type: 'MARKET',
        notionalUsd: Math.max(5, Math.round((req.sizeUsd ?? orderSizeUsd) * 100) / 100),
        source: 'RADIAL_MENU',
      });
      return;
    }
    const norm = (s: string) => s.replace(/[/\-_:\s]/g, '').toUpperCase().replace(/^XBT/, 'BTC');
    if (req.action === 'reversal') {
      const existing = chartOpenPaperPositions.find((p) => norm(p.pair) === norm(req.symbol));
      if (existing) {
        const flipSide: 'buy' | 'sell' = existing.side === 'LONG' ? 'sell' : 'buy';
        return handleExecutePaperOrder(flipSide, existing.pair, req.sizeUsd, req.price, req.leverage, {
          positionEffect: 'reverse',
        });
      }
      setErrorBanner(
        `REVERSAL dreht eine offene Position. Für ${req.symbol} ist keine offen: BUY eröffnet einen Long, SELL einen Short.`
      );
      return false;
    }
    return handleExecutePaperOrder(req.action, req.symbol, req.sizeUsd, req.price, req.leverage);
  };

  // Paper Account Order Execution (Enforces Max 20 Concurrent Trades & Strategy-Isolated Redis Paper Book)
  const handleExecutePaperOrder = async (
    side: 'buy' | 'sell',
    symbolOverride?: string,
    sizeUsdOverride?: number,
    priceOverride?: number,
    leverageOverride?: number,
    options: {
      positionEffect?: 'auto' | 'close' | 'reverse';
      closeFraction?: number;
      /** Position of another paper book than the one of the active strategy */
      position?: OpenPaperPositionDto;
    } = {}
  ): Promise<boolean> => {
    if (isSubmittingOrder) return false;
    const targetSymbol = symbolOverride || activeStrategy.symbol;
    const positionEffect = options.positionEffect || 'auto';
    const currentStratId = options.position?.strategyId || activeStrategy.id;
    const currentStratName = options.position?.strategyName || activeStrategy.name;
    const currentCap = activeStrategy.initialCapital || 100;
    const openPositionsCount = paperBridge?.paperLedger?.positions?.length || 0;
    const prevPositionSnapshot =
      options.position ||
      paperOpenPositions.find((p) => p.pair.toUpperCase() === targetSymbol.toUpperCase());
    const prevSide: 'LONG' | 'SHORT' | null = prevPositionSnapshot
      ? prevPositionSnapshot.side === 'SHORT' || prevPositionSnapshot.type === 'sell'
        ? 'SHORT'
        : 'LONG'
      : null;
    const orderSide: 'LONG' | 'SHORT' = side === 'buy' ? 'LONG' : 'SHORT';
    const closesPosition = positionEffect !== 'auto' || (prevSide !== null && prevSide !== orderSide);
    const opensPosition = positionEffect === 'reverse' || !closesPosition;
    if (!prevPositionSnapshot && opensPosition && openPositionsCount >= 20) {
      arcadeSoundEngine.play('CRITICAL_ALARM');
      setErrorBanner(
        'M2 HARD-CAP BLOCKADE: Maximal 20 gleichzeitige Trades erlaubt (20/20 aktiv). Bitte zuerst Positionen schließen.'
      );
      return false;
    }

    setIsSubmittingOrder(true);
    setErrorBanner(null);
    try {
      const fallbackPrice =
        priceOverride ||
        (targetSymbol === activeStrategy.symbol ? candles[candles.length - 1]?.close : undefined) ||
        activeTickerDossier?.price ||
        undefined;
      const res = await executePaperBridgeOrder({
        signalId: `TERM-${Date.now().toString(36).toUpperCase()}`,
        symbol: targetSymbol,
        side,
        sizeUsd: Math.max(1, sizeUsdOverride ?? orderSizeUsd),
        leverage: leverageOverride && leverageOverride > 1 ? leverageOverride : 1,
        price: fallbackPrice,
        executionRoute: 'TERMINAL_MANUAL_TICKET',
        strategyId: currentStratId,
        strategyName: currentStratName,
        initialCapital: currentCap,
        positionEffect,
        closeFraction: options.closeFraction,
      });
      void refreshPaperTrades();
      const updatedBridge = await fetchPaperBridgeStatus(activeStrategy.id, currentCap).catch(() => null);
      if (updatedBridge) {
        setPaperBridge(updatedBridge);
        lastRealizedPnlRef.current = updatedBridge.paperLedger?.realized_pnl ?? null;
        lastExecutionTxidRef.current = updatedBridge.lastExecution?.txid ?? null;
      }
      const dispVol = res.volume ?? (res as any).vol ?? 0;
      const execPrice = Number(res.price || fallbackPrice || 100);

      // Compute and persist SL/TP bracket scoped to strategy book
      if (opensPosition) {
        const direction = orderSide === 'LONG' ? 1 : -1;
        const riskPct = Math.max(0.008, Math.min(0.08, (activeStrategy.slAtrMult || 1.8) * 0.008));
        const rewardPct = riskPct * Math.max(1.2, activeStrategy.tpRMultiple || 2.4);
        const slPrice = Number((execPrice * (1 - direction * riskPct)).toPrecision(7));
        const tpPrice = Number((execPrice * (1 + direction * rewardPct)).toPrecision(7));
        const targetPair = (res.symbol || targetSymbol).toUpperCase();
        const nextBracket: PaperBookBracketDto = {
          entryPrice: execPrice,
          stopLossPrice: slPrice,
          takeProfitPrice: tpPrice,
          isBreakEven: false,
          side: orderSide,
        };
        setPaperBrackets((prev) => ({
          ...prev,
          [`${currentStratId}::${targetPair}`]: nextBracket,
        }));
        void saveStrategyPaperBracket(currentStratId, targetPair, nextBracket).then(refreshPaperTrades);
      }
      if (closesPosition && prevPositionSnapshot && prevPositionSnapshot.entry_price > 0) {
        const entryPx = Number(prevPositionSnapshot.entry_price);
        const closedQty =
          positionEffect === 'reverse'
            ? Number(prevPositionSnapshot.vol ?? prevPositionSnapshot.volume ?? 0)
            : Number(dispVol);
        const move = (execPrice - entryPx) * (prevSide === 'SHORT' ? -1 : 1);
        const pnlUsd = move * closedQty;
        const pnlPct = (move / entryPx) * 100;
        voiceCommentatorService.announceClosedTradeFazit({
          closeId: res.txid || `MANUAL-${Date.now()}`,
          symbol: res.symbol || targetSymbol,
          side: prevSide || 'LONG',
          entryPrice: entryPx,
          exitPrice: execPrice,
          qty: closedQty,
          pnlUsd,
          pnlPct,
          closeReason: 'MANUAL_EXIT',
          strategyName: currentStratName,
          timeframe: activeStrategy.timeframe,
        });
      }

      arcadeSoundEngine.play('ORDER_FILL');
      pushNotification(
        'ORDER_FILL',
        `Paper ${side.toUpperCase()} ausgeführt: ${res.symbol || targetSymbol}`,
        `${dispVol} ${res.symbol || targetSymbol} @ $${formatPrice(execPrice)} (${res.txid})`,
        res.symbol || targetSymbol
      );
      setStatusNotice(
        `Paper ${side.toUpperCase()} ausgeführt: ${dispVol} ${res.symbol} @ $${formatPrice(res.price)} (${res.txid})`
      );
      appendLog(res.journalText);
      setTimeout(() => setStatusNotice(null), 4000);
      return true;
    } catch (err: any) {
      arcadeSoundEngine.play('CRITICAL_ALARM');
      setErrorBanner(`Order-Ausführung abgelehnt: ${err.message}`);
      return false;
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  // Emergency Kill Switch (Flatten Open Trades on Active Strategy Paper Book + Cancel/Disarm Pionex)
  const handleEmergencyFlattenAll = async () => {
    arcadeSoundEngine.play('CRITICAL_ALARM', { force: true });
    const preFlattenPositions = [...paperOpenPositions];
    try {
      if (pionexOwnerToken) {
        const pxKill = await cancelAllPionexOrders(pionexOwnerToken, {
          disarm: true,
          source: 'KILL_SWITCH',
        }).catch(() => null);
        if (pxKill?.status) {
          setPionexExecutionStatus(pxKill.status);
          appendLog(
            `PIONEX KILL SWITCH: ${pxKill.canceledCount} offene Orders storniert · Live- & Strategie-Arming deaktiviert.`
          );
        }
      }
      const res = await triggerEmergencyFlatten(activeStrategy.id);
      const updatedBridge = await fetchPaperBridgeStatus(
        activeStrategy.id,
        activeStrategy.initialCapital
      ).catch(() => null);
      if (updatedBridge) setPaperBridge(updatedBridge);
      setPaperBrackets((prev) => {
        const next: Record<string, PaperBookBracketDto> = {};
        const prefix = `${activeStrategy.id}::`;
        for (const k of Object.keys(prev)) {
          if (!k.startsWith(prefix)) next[k] = prev[k];
        }
        return next;
      });
      for (const pos of preFlattenPositions.slice(0, 3)) {
        const entryPx = Number(pos.entry_price || 0);
        const exitPx = Number(wsMarkets[pos.pair]?.lastPrice || pos.current_price || entryPx);
        const qty = Number(pos.vol ?? pos.volume ?? 0);
        if (entryPx > 0 && exitPx > 0) {
          const pnlUsd = (exitPx - entryPx) * qty;
          const pnlPct = ((exitPx - entryPx) / entryPx) * 100;
          voiceCommentatorService.announceClosedTradeFazit({
            closeId: `FLATTEN-${pos.pair}-${Date.now()}`,
            symbol: pos.pair,
            side: 'LONG',
            entryPrice: entryPx,
            exitPrice: exitPx,
            qty,
            pnlUsd,
            pnlPct,
            closeReason: 'EMERGENCY_FLATTEN',
            strategyName: activeStrategy.name,
            timeframe: activeStrategy.timeframe,
          });
        }
      }
      pushNotification(
        'CRITICAL_ALARM',
        'EMERGENCY KILL SWITCH AUSGEFÜHRT',
        res.message || 'Alle offenen Positionen & Orders wurden sofort glattgestellt.'
      );
      setStatusNotice(res.message || 'Alle Positionen glattgestellt (Kill Switch ausgeführt).');
      appendLog(`EMERGENCY KILL SWITCH (${activeStrategy.name}): ${res.message || 'Flatten All ausgeführt'}`);
      setTimeout(() => setStatusNotice(null), 4500);
    } catch (err: any) {
      setErrorBanner(`Kill-Switch Fehler: ${err.message}`);
    }
  };

  // Reset Active Strategy's Isolated Paper Book to configured Startkapital (Default $100.00)
  const handleResetStrategyPaperBook = async () => {
    const resetCap = activeStrategy.initialCapital >= 10 ? activeStrategy.initialCapital : 100;
    try {
      await paperReset(resetCap, activeStrategy.id);
      const updatedBridge = await fetchPaperBridgeStatus(activeStrategy.id, resetCap).catch(() => null);
      if (updatedBridge) setPaperBridge(updatedBridge);
      setPaperBrackets((prev) => {
        const next: Record<string, PaperBookBracketDto> = {};
        const prefix = `${activeStrategy.id}::`;
        for (const k of Object.keys(prev)) {
          if (!k.startsWith(prefix)) next[k] = prev[k];
        }
        return next;
      });
      arcadeSoundEngine.play('UI_FEEDBACK');
      setStatusNotice(
        `Paper Book "${activeStrategy.name}" auf $${resetCap.toFixed(2)} Startkapital zurückgesetzt.`
      );
      appendLog(`Paper Book (${activeStrategy.id}) auf $${resetCap.toFixed(2)} zurückgesetzt.`);
      setTimeout(() => setStatusNotice(null), 3500);
    } catch (err: any) {
      arcadeSoundEngine.play('WARNING_MEME');
      setErrorBanner(`Paper-Reset Fehler: ${err.message}`);
    }
  };

  // Derived Telemetry & Screener Rows
  const filteredScreenerRows = useMemo(() => {
    const rows = screenerStatus?.tickers || [];
    return rows.filter((r) => {
      if (screenerFilter === 'ANOMALIES' && r.signalTag === 'NORMAL') return false;
      if (
        screenerFilter !== 'ALL' &&
        screenerFilter !== 'ANOMALIES' &&
        r.provider !== screenerFilter
      ) {
        return false;
      }
      if (
        screenerSearch.trim() &&
        !r.symbol.toLowerCase().includes(screenerSearch.toLowerCase()) &&
        !r.name.toLowerCase().includes(screenerSearch.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [screenerStatus, screenerFilter, screenerSearch]);

  const activeTickerDossier: ScreenerTickerRow | null = useMemo(() => {
    const rows = screenerStatus?.tickers || [];
    return (
      rows.find((r) => r.symbol.toUpperCase() === activeStrategy.symbol.toUpperCase()) || null
    );
  }, [screenerStatus, activeStrategy.symbol]);

  const compactRailSymbols = useMemo(() => {
    const seen = new Set<string>();
    const items: Array<{
      symbol: string;
      price: number | null;
      change24hPct: number | null;
      provider: string;
    }> = [];

    for (const row of screenerStatus?.tickers || []) {
      const key = row.symbol.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        symbol: row.symbol,
        price: row.price,
        change24hPct: row.change24hPct,
        provider: row.provider,
      });
    }

    const fallbackSymbols = [
      activeStrategy.symbol,
      ...strategies.map((s) => s.symbol),
      'BTC/USD',
      'ETH/USD',
      'SOL/USD',
      'XRP/USD',
      'NVDA',
      'AAPL',
      'EUR/USD',
    ];
    for (const sym of fallbackSymbols) {
      const clean = (sym || '').trim();
      if (!clean) continue;
      const key = clean.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        symbol: clean,
        price: null,
        change24hPct: null,
        provider: activeProvider,
      });
    }

    return items;
  }, [screenerStatus, activeStrategy.symbol, strategies, activeProvider]);

  const filteredTrades = useMemo(() => {
    const list = backtestResult?.trades || [];
    return list.filter((t) => {
      if (tradeFilter === 'LONG') return t.side === 'LONG';
      if (tradeFilter === 'SHORT') return t.side === 'SHORT';
      if (tradeFilter === 'WIN') return t.netPnlUsd >= 0;
      if (tradeFilter === 'LOSS') return t.netPnlUsd < 0;
      return true;
    });
  }, [backtestResult, tradeFilter]);

  const filteredPaperTrades = useMemo(
    () =>
      closedPaperTrades.filter((t) => {
        if (tradeFilter === 'LONG' || tradeFilter === 'SHORT') return t.closed.side === tradeFilter;
        if (tradeFilter === 'WIN') return t.closed.realized_pnl >= 0;
        if (tradeFilter === 'LOSS') return t.closed.realized_pnl < 0;
        return true;
      }),
    [closedPaperTrades, tradeFilter]
  );

  // Order book of symbols that the price stream does not carry
  const [polledBook, setPolledBook] = useState<{ symbol: string; bids: BookLevel[]; asks: BookLevel[] } | null>(null);
  const streamHasBook = Boolean(wsMarkets[activeStrategy.symbol]?.bids?.length);
  useEffect(() => {
    if (streamHasBook) return;
    const symbol = activeStrategy.symbol;
    let stopped = false;
    const load = async () => {
      const book = await fetchOrderBook(symbol).catch(() => null);
      if (!stopped) setPolledBook(book ? { symbol, ...book } : null);
    };
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [activeStrategy.symbol, streamHasBook]);

  // Live L2 Orderbook & Beam of Absorption Calculation (Right Pane)
  const orderbookDepth = useMemo(() => {
    const streamBook = wsMarkets[activeStrategy.symbol];
    const wsBook = streamBook?.bids?.length
      ? streamBook
      : polledBook?.symbol === activeStrategy.symbol
        ? polledBook
        : null;

    const bids: Array<{ price: number; size: number; total: number }> = [];
    const asks: Array<{ price: number; size: number; total: number }> = [];

    if (wsBook && wsBook.bids?.length && wsBook.asks?.length) {
      let bCum = 0;
      wsBook.bids.slice(0, 7).forEach((b) => {
        bCum += b.size;
        bids.push({ price: b.price, size: b.size, total: bCum });
      });
      let aCum = 0;
      wsBook.asks.slice(0, 7).forEach((a) => {
        aCum += a.size;
        asks.push({ price: a.price, size: a.size, total: aCum });
      });
    }

    const totalBidVol = bids[bids.length - 1]?.total || 1;
    const totalAskVol = asks[asks.length - 1]?.total || 1;
    const bidAbsorptionPct = Math.round((totalBidVol / (totalBidVol + totalAskVol)) * 100);
    return {
      bids,
      asks,
      totalBidVol,
      totalAskVol,
      bidAbsorptionPct,
      askAbsorptionPct: 100 - bidAbsorptionPct,
    };
  }, [wsMarkets, polledBook, activeStrategy.symbol]);

  // Real L2 Orderbook snapshot for Chart Heatmap (WS stream first, then polled real exchange depth)
  const chartLiveOrderbook = useMemo(() => {
    const rawSym = (activeStrategy.symbol || '').toUpperCase().trim();
    const cleaned = rawSym.replace(/[-_:\s]+/g, '/').replace(/^XBT(?=\/|$)/, 'BTC');
    const normalizedUsd = cleaned.includes('/')
      ? cleaned.replace(/\/USDT$/, '/USD')
      : cleaned.endsWith('USDT')
      ? `${cleaned.slice(0, -4)}/USD`
      : cleaned.endsWith('USD')
      ? `${cleaned.slice(0, -3)}/USD`
      : cleaned;
    const normalizedUsdt = normalizedUsd.replace(/\/USD$/, '/USDT');

    let candidate: (typeof wsMarkets)[string] | null = null;

    if (isRealKrakenData) {
      candidate =
        wsMarkets[activeStrategy.symbol] ||
        wsMarkets[rawSym] ||
        wsMarkets[cleaned] ||
        wsMarkets[normalizedUsd] ||
        wsMarkets[normalizedUsdt] ||
        null;

      if (!candidate) {
        const targetCompact = normalizedUsd.replace(/[^A-Z0-9]/g, '');
        const matchKey = Object.keys(wsMarkets).find((k) => {
          const keyNorm = k
            .toUpperCase()
            .replace(/^XBT/, 'BTC')
            .replace(/USDT$/, 'USD')
            .replace(/[^A-Z0-9]/g, '');
          return keyNorm === targetCompact;
        });
        if (matchKey) candidate = wsMarkets[matchKey];
      }
    }

    if (
      (!candidate || !candidate.bids?.length || !candidate.asks?.length) &&
      polledBook?.symbol === activeStrategy.symbol &&
      polledBook.bids.length > 0 &&
      polledBook.asks.length > 0
    ) {
      let bidCum = 0;
      const bids = polledBook.bids.map((b) => {
        bidCum += b.size;
        return { price: b.price, size: b.size, total: Math.round(bidCum * 1000) / 1000 };
      });
      let askCum = 0;
      const asks = polledBook.asks.map((a) => {
        askCum += a.size;
        return { price: a.price, size: a.size, total: Math.round(askCum * 1000) / 1000 };
      });
      const bestBid = bids[0]?.price ?? 0;
      const bestAsk = asks[0]?.price ?? 0;
      const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : bestBid || bestAsk;
      const spread = bestBid > 0 && bestAsk >= bestBid ? bestAsk - bestBid : 0;
      const spreadBps = midPrice > 0 ? Math.round(((spread / midPrice) * 10000) * 10) / 10 : 0;

      candidate = {
        symbol: activeStrategy.symbol,
        lastPrice: midPrice,
        priceChange24h: 0,
        high24h: midPrice,
        low24h: midPrice,
        volume24h: 0,
        spread,
        spreadBps,
        bids,
        asks,
        recentTrades: [],
      };
    }

    if (!candidate || !candidate.bids?.length || !candidate.asks?.length) {
      return null;
    }
    const latestClose = candles[candles.length - 1]?.close;
    if (latestClose && latestClose > 0 && candidate.lastPrice > 0) {
      const driftPct = Math.abs(candidate.lastPrice - latestClose) / latestClose;
      if (driftPct > 0.08) return null;
    }
    return candidate;
  }, [isRealKrakenData, wsMarkets, polledBook, activeStrategy.symbol, candles]);

  const paperInitialBalance =
    paperBridge?.paperLedger?.initial_balance ?? activeStrategy.initialCapital ?? 100.0;
  const paperNav = paperBridge?.paperLedger?.current_value ?? paperInitialBalance;
  const paperCash = paperBridge?.paperLedger?.cash ?? paperInitialBalance;
  const paperOpenPositions = paperBridge?.paperLedger?.positions || [];
  const backtestActivePeak = backtestResult?.metrics.peakConcurrentTrades ?? 0;
  const currentConcurrentCount = paperOpenPositions.length;

  const formatPrice = (val: number) => {
    if (val > 0 && val < 0.0001) return val.toFixed(9);
    if (val < 0.01) return val.toFixed(6);
    if (val < 2) return val.toFixed(4);
    if (val < 100) return val.toFixed(3);
    return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  // Resolve or deterministically compute SL & TP bracket for any open Paper position (scoped to Strategy Book)
  const resolvePaperBracket = useCallback(
    (pos: { pair: string; entry_price: number; side?: string; type?: string; txid?: string }) => {
      // The Pine script decides about the exit, so there is no level to show or to guard
      if (pos.txid?.startsWith('PINE-')) {
        return {
          entryPrice: Number(pos.entry_price),
          stopLossPrice: 0,
          takeProfitPrice: 0,
          isBreakEven: false,
          side: pos.side === 'SHORT' ? ('SHORT' as const) : ('LONG' as const),
        };
      }
      const upperPair = pos.pair.toUpperCase();
      const serverBracket = paperBridge?.paperLedger?.brackets?.[upperPair];
      const localBracket = paperBrackets[`${activeStrategy.id}::${upperPair}`];
      const existing = localBracket || serverBracket;
      const side: 'LONG' | 'SHORT' =
        (pos.side || (pos.type === 'sell' ? 'SHORT' : 'LONG')) === 'SHORT' ? 'SHORT' : 'LONG';
      const entry = Number(pos.entry_price || 100);
      if (existing && existing.side === side && Math.abs(existing.entryPrice - entry) / Math.max(entry, 1e-6) < 0.05) {
        return existing;
      }
      // Adding to a position moves its entry; the server deletes a bracket together with its position
      if (serverBracket?.side === side) return serverBracket;
      const riskPct = Math.max(0.008, Math.min(0.08, (activeStrategy.slAtrMult || 1.8) * 0.008));
      const rewardPct = riskPct * Math.max(1.2, activeStrategy.tpRMultiple || 2.4);
      const stopLossPrice =
        side === 'LONG'
          ? Number((entry * (1 - riskPct)).toPrecision(7))
          : Number((entry * (1 + riskPct)).toPrecision(7));
      const takeProfitPrice =
        side === 'LONG'
          ? Number((entry * (1 + rewardPct)).toPrecision(7))
          : Number((entry * (1 - rewardPct)).toPrecision(7));
      return {
        entryPrice: entry,
        stopLossPrice,
        takeProfitPrice,
        isBreakEven: false,
        side,
      };
    },
    [paperBrackets, paperBridge, activeStrategy.id, activeStrategy.slAtrMult, activeStrategy.tpRMultiple]
  );

  // 1-Click Break-Even for Open Paper Position
  const handleSetPaperBreakEven = useCallback(
    (pos: { pair: string; entry_price: number; side?: string; type?: string }) => {
      const current = resolvePaperBracket(pos);
      const entry = Number(pos.entry_price || current.entryPrice);
      const upperPair = pos.pair.toUpperCase();
      const nextBracket: PaperBookBracketDto = {
        ...current,
        entryPrice: entry,
        stopLossPrice: entry,
        isBreakEven: true,
      };
      setPaperBrackets((prev) => ({
        ...prev,
        [`${activeStrategy.id}::${upperPair}`]: nextBracket,
      }));
      void saveStrategyPaperBracket(activeStrategy.id, upperPair, nextBracket);
      arcadeSoundEngine.play('UI_FEEDBACK');
      setStatusNotice(`Stop-Loss für ${pos.pair} auf Break-Even ($${formatPrice(entry)}) nachgezogen.`);
      appendLog(`Break-Even SL aktiviert für ${pos.pair} (${activeStrategy.name}) @ $${formatPrice(entry)}.`);
      setTimeout(() => setStatusNotice(null), 3500);
    },
    [resolvePaperBracket, activeStrategy.id, activeStrategy.name, appendLog]
  );

  // Terminal Right-Click Pending Limit / Stop Orders (Paper Book)
  const [terminalPendingOrders, setTerminalPendingOrders] = useState<TerminalPendingOrder[]>(() => {
    try {
      const raw = window.localStorage.getItem('omega_terminal_pending_orders_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as TerminalPendingOrder[]) : [];
    } catch {
      return [];
    }
  });
  const pendingOrderInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      window.localStorage.setItem(
        'omega_terminal_pending_orders_v1',
        JSON.stringify(terminalPendingOrders.slice(-40))
      );
    } catch {
      // Ignore storage errors
    }
  }, [terminalPendingOrders]);

  const activeChartPendingOrders = useMemo(() => {
    const activeSym = activeStrategy.symbol.toUpperCase();
    return terminalPendingOrders.filter(
      (o) => o.strategyId === activeStrategy.id && o.symbol.toUpperCase() === activeSym
    );
  }, [terminalPendingOrders, activeStrategy.id, activeStrategy.symbol]);

  const handleCreateTerminalPendingOrder = useCallback(
    (side: 'buy' | 'sell', targetPrice: number, sizeUsd: number) => {
      if (!Number.isFinite(targetPrice) || targetPrice <= 0) return;
      const cleanSize = Math.max(1, Math.round(sizeUsd * 100) / 100);
      if (executionVenue === 'PIONEX') {
        setPionexOrderDraft({
          symbol: activeStrategy.symbol,
          marketType: 'SPOT',
          side: side === 'buy' ? 'BUY' : 'SELL',
          type: 'LIMIT',
          notionalUsd: Math.max(5, cleanSize),
          price: String(Number(targetPrice.toPrecision(8))),
          source: 'RADIAL_MENU',
        });
        return;
      }
      const livePx =
        chartLiveOrderbook?.lastPrice ??
        wsMarkets[activeStrategy.symbol]?.lastPrice ??
        candles[candles.length - 1]?.close ??
        null;
      const kind = classifyTerminalOrderKind(side, targetPrice, livePx);
      const order: TerminalPendingOrder = {
        id: `tpo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        strategyId: activeStrategy.id,
        symbol: activeStrategy.symbol,
        side,
        kind,
        price: Number(targetPrice.toPrecision(8)),
        sizeUsd: cleanSize,
        createdAt: Date.now(),
      };
      setTerminalPendingOrders((prev) => [...prev, order]);
      arcadeSoundEngine.play('UI_FEEDBACK');
      const label = `${kind} ${side === 'buy' ? 'LONG' : 'SHORT'}`;
      setStatusNotice(
        `${label} Paper-Order platziert: ${activeStrategy.symbol} @ $${formatPrice(order.price)} ($${cleanSize})`
      );
      appendLog(
        `Rechtsklick ${label} platziert: ${activeStrategy.symbol} @ $${formatPrice(order.price)} ($${cleanSize})`
      );
      setTimeout(() => setStatusNotice(null), 3500);
    },
    [executionVenue, chartLiveOrderbook, wsMarkets, activeStrategy.symbol, activeStrategy.id, candles, appendLog]
  );

  const handleCancelTerminalPendingOrder = useCallback(
    (orderId: string) => {
      setTerminalPendingOrders((prev) => prev.filter((o) => o.id !== orderId));
      arcadeSoundEngine.play('UI_FEEDBACK');
      setStatusNotice('Pending Limit/Stop-Order storniert.');
      setTimeout(() => setStatusNotice(null), 2500);
    },
    []
  );

  const handleCancelAllTerminalPendingOrders = useCallback(() => {
    const activeSym = activeStrategy.symbol.toUpperCase();
    const count = terminalPendingOrders.filter(
      (o) => o.strategyId === activeStrategy.id && o.symbol.toUpperCase() === activeSym
    ).length;
    if (count === 0) {
      setStatusNotice(`Keine offenen Limit/Stop-Orders für ${activeStrategy.symbol}.`);
      setTimeout(() => setStatusNotice(null), 2500);
      return;
    }
    setTerminalPendingOrders((prev) =>
      prev.filter(
        (o) => !(o.strategyId === activeStrategy.id && o.symbol.toUpperCase() === activeSym)
      )
    );
    arcadeSoundEngine.play('UI_FEEDBACK');
    setStatusNotice(`${count} Pending-Order(s) für ${activeStrategy.symbol} storniert.`);
    setTimeout(() => setStatusNotice(null), 3000);
  }, [terminalPendingOrders, activeStrategy.id, activeStrategy.symbol]);

  // Closes only: when the position is already gone, nothing new is opened
  const handleClosePaperPosition = (pos: { pair: string; side?: string; type?: string; current_price: number }) => {
    const isShort = pos.side === 'SHORT' || pos.type === 'sell';
    void handleExecutePaperOrder(
      isShort ? 'buy' : 'sell',
      pos.pair,
      undefined,
      pos.current_price,
      undefined,
      { positionEffect: 'close' }
    );
  };

  const bracketOfPosition = (pos: OpenPaperPositionDto): PaperBookBracketDto | null =>
    pos.strategyId === activeStrategy.id
      ? resolvePaperBracket(pos)
      : paperBrackets[`${pos.strategyId}::${pos.pair}`]?.side === pos.side
        ? paperBrackets[`${pos.strategyId}::${pos.pair}`]
        : pos.bracket;

  const storePositionBracket = (pos: OpenPaperPositionDto, bracket: PaperBookBracketDto) => {
    setPaperBrackets((prev) => ({ ...prev, [`${pos.strategyId}::${pos.pair}`]: bracket }));
    void saveStrategyPaperBracket(pos.strategyId, pos.pair, bracket).then((saved) => {
      if (!saved.success) setErrorBanner(`Stop/Ziel für ${pos.pair} wurde nicht gespeichert.`);
      void refreshPaperTrades();
    });
    arcadeSoundEngine.play('UI_FEEDBACK');
  };

  const handleSetPositionStop = (pos: OpenPaperPositionDto, kind: 'SL' | 'TP', price: number) => {
    const mustBeBelow = (kind === 'SL') === (pos.side === 'LONG');
    if (mustBeBelow ? price >= pos.current_price : price <= pos.current_price) {
      setErrorBanner(
        `${kind === 'SL' ? 'Stop-Loss' : 'Take-Profit'} für ${pos.pair} ${pos.side} muss ${mustBeBelow ? 'unter' : 'über'} dem aktuellen Kurs ($${formatPrice(pos.current_price)}) liegen.`
      );
      return;
    }
    const current = bracketOfPosition(pos);
    storePositionBracket(pos, {
      entryPrice: pos.entry_price,
      stopLossPrice: kind === 'SL' ? price : current?.stopLossPrice || 0,
      takeProfitPrice: kind === 'TP' ? price : current?.takeProfitPrice || 0,
      isBreakEven: kind === 'SL' ? false : Boolean(current?.isBreakEven),
      side: pos.side,
    });
  };

  const handlePositionAction = (pos: OpenPaperPositionDto, action: PositionAction) => {
    void handleExecutePaperOrder(
      pos.side === 'LONG' ? 'sell' : 'buy',
      pos.pair,
      pos.cost,
      pos.current_price,
      pos.leverage,
      {
        positionEffect: action === 'reverse' ? 'reverse' : 'close',
        closeFraction: action === 'half' ? 0.5 : undefined,
        position: pos,
      }
    );
  };

  const positionOfChart = (position: ChartOpenPaperPosition) =>
    allOpenPaperPositions.find((p) => chartPositionId(p) === position.id);

  const handleMovePositionLevel = (position: ChartOpenPaperPosition, level: string, price: number) => {
    const pos = positionOfChart(position);
    if (!pos) return;
    const cleanPrice = Number(price.toPrecision(8));
    if (level === 'SL' || level === 'TP') {
      handleSetPositionStop(pos, level, cleanPrice);
      return;
    }
    void savePaperScaleOrder({ strategyId: pos.strategyId, pair: pos.pair, id: level, price: cleanPrice })
      .catch((err: Error) => setErrorBanner(err.message))
      .finally(() => void refreshPaperTrades());
  };

  const handleScalePosition = (
    position: ChartOpenPaperPosition,
    action: 'increase' | 'reduce',
    amount: PositionScaleAmount,
    price?: number
  ) => {
    const pos = positionOfChart(position);
    if (!pos) return;
    const verb = action === 'increase' ? 'vergrößern' : 'reduzieren';
    void savePaperScaleOrder({
      strategyId: pos.strategyId,
      pair: pos.pair,
      action,
      price: price && Number(price.toPrecision(8)),
      ...amount,
    })
      .then((res) => {
        arcadeSoundEngine.play('UI_FEEDBACK');
        const size = `${Number(res.vol.toPrecision(6))} ($${(res.vol * res.price).toFixed(2)})`;
        const text = res.filled
          ? `${pos.pair} ${pos.side} ${action === 'increase' ? 'vergrößert' : 'reduziert'}: ${size} @ $${formatPrice(res.price)}`
          : `Wartet auf $${formatPrice(res.price)}: ${pos.pair} ${pos.side} um ${size} ${verb}`;
        setStatusNotice(text);
        appendLog(text);
        setTimeout(() => setStatusNotice(null), 3500);
      })
      .catch((err: Error) => setErrorBanner(err.message))
      .finally(() => void refreshPaperTrades());
  };

  const handleCancelPositionOrder = (pos: OpenPaperPositionDto | undefined, orderId?: string) => {
    if (!pos) return;
    void cancelPaperScaleOrders(pos.strategyId, pos.pair, orderId)
      .catch((err: Error) => setErrorBanner(err.message))
      .finally(() => void refreshPaperTrades());
  };

  const handleSetPositionBreakEven = (pos: OpenPaperPositionDto) =>
    storePositionBracket(pos, {
      entryPrice: pos.entry_price,
      stopLossPrice: pos.entry_price,
      takeProfitPrice: bracketOfPosition(pos)?.takeProfitPrice || 0,
      isBreakEven: true,
      side: pos.side,
    });

  // Automatic Live-Price Trigger Watcher for Terminal Pending Limit/Stop Orders
  useEffect(() => {
    if (terminalPendingOrders.length === 0) return;
    for (const ord of terminalPendingOrders) {
      if (ord.strategyId !== activeStrategy.id) continue;
      if (pendingOrderInFlightRef.current.has(ord.id)) continue;
      const livePx =
        (ord.symbol.toUpperCase() === activeStrategy.symbol.toUpperCase()
          ? chartLiveOrderbook?.lastPrice ?? candles[candles.length - 1]?.close
          : undefined) ?? wsMarkets[ord.symbol]?.lastPrice;
      if (!livePx || !Number.isFinite(livePx) || livePx <= 0) continue;
      if (shouldTriggerTerminalPendingOrder(ord, livePx)) {
        pendingOrderInFlightRef.current.add(ord.id);
        setTerminalPendingOrders((prev) => prev.filter((item) => item.id !== ord.id));
        void handleExecutePaperOrder(ord.side, ord.symbol, ord.sizeUsd, ord.price).finally(() => {
          pendingOrderInFlightRef.current.delete(ord.id);
        });
      }
    }
  }, [
    terminalPendingOrders,
    activeStrategy.id,
    activeStrategy.symbol,
    chartLiveOrderbook?.lastPrice,
    candles,
    wsMarkets,
  ]);

  // Open paper positions on the chart's symbol, with the levels and orders that can be moved there
  const toChartPosition = (p: OpenPaperPositionDto): ChartOpenPaperPosition => {
    const bracket = bracketOfPosition(p);
    return {
      id: chartPositionId(p),
      editable: !p.txid?.startsWith('PINE-'),
      pair: p.pair,
      side: p.side,
      entryPrice: p.entry_price,
      stopLossPrice: bracket?.stopLossPrice || 0,
      takeProfitPrice: bracket?.takeProfitPrice || 0,
      unrealizedPnl: p.unrealized_pnl,
      qty: p.vol,
      isBreakEven: Boolean(bracket?.isBreakEven),
      orders: p.orders,
    };
  };
  const chartPositions = allOpenPaperPositions.filter((p) => p.pair === activeStrategy.symbol.toUpperCase());
  const chartOpenPaperPositions = useMemo<ChartOpenPaperPosition[]>(
    () => chartPositions.filter((p) => p.strategyId === activeStrategy.id).map(toChartPosition),
    [allOpenPaperPositions, activeStrategy.symbol, resolvePaperBracket]
  );
  const otherChartPaperPositions = useMemo<ChartOpenPaperPosition[]>(
    () => chartPositions.filter((p) => p.strategyId !== activeStrategy.id).map(toChartPosition),
    [allOpenPaperPositions, activeStrategy.id, activeStrategy.symbol, paperBrackets]
  );

  // The server fills waiting orders by itself: bring the account view up to date when a size changed
  const ownPositionSizes = allOpenPaperPositions
    .filter((p) => p.strategyId === activeStrategy.id)
    .map((p) => `${p.pair}:${p.vol}`)
    .join('|');
  useEffect(() => {
    void fetchPaperBridgeStatus(activeStrategy.id, activeStrategy.initialCapital)
      .then((bridge) => bridge.strategyId === activeStrategy.id && setPaperBridge(bridge))
      .catch(() => {});
  }, [ownPositionSizes]);

  // All open Paper Positions mapped cleanly for the centralized Backtest-Studio Paper & Account tab
  const studioPaperPositions = useMemo<StudioPaperPositionItem[]>(() => {
    return paperOpenPositions.map((pos) => {
      const bracket = resolvePaperBracket(pos);
      const qty = Number(pos.vol ?? pos.volume ?? 0);
      const timeLabel =
        pos.opened_at_formatted ||
        (pos.opened_at
          ? new Date(pos.opened_at).toLocaleTimeString('de-DE', { hour12: false })
          : new Date().toLocaleTimeString('de-DE', { hour12: false }));
      return {
        pair: pos.pair,
        side: pos.side || (pos.type === 'sell' ? 'SHORT' : 'LONG'),
        qty,
        costUsd: Number(pos.cost || qty * pos.entry_price || 0),
        entryPrice: Number(pos.entry_price || bracket.entryPrice),
        currentPrice: Number(pos.current_price || pos.entry_price || 0),
        stopLossPrice: bracket.stopLossPrice,
        takeProfitPrice: bracket.takeProfitPrice,
        isBreakEven: Boolean(bracket.isBreakEven),
        unrealizedPnl: Number(pos.unrealized_pnl || 0),
        unrealizedPnlPct: Number(pos.unrealized_pnl_pct || 0),
        timeLabel,
        txid: pos.txid,
      };
    });
  }, [paperOpenPositions, resolvePaperBracket]);

  // Background Auto-SL/TP Execution Watcher for Open Paper Positions
  useEffect(() => {
    if (!paperOpenPositions.length) return;

    for (const pos of paperOpenPositions) {
      const pair = pos.pair;
      if (!pair || pos.txid?.startsWith('PINE-') || autoClosingPairsRef.current.has(pair)) continue;

      const bracket = resolvePaperBracket(pos);
      const liveWsPrice = wsMarkets[pair]?.lastPrice;
      const currentPrice = Number(liveWsPrice || pos.current_price || 0);
      if (currentPrice <= 0) continue;

      const isLong = bracket.side === 'LONG';
      const hitTp =
        bracket.takeProfitPrice > 0 &&
        (isLong ? currentPrice >= bracket.takeProfitPrice : currentPrice <= bracket.takeProfitPrice);
      const hitSl =
        bracket.stopLossPrice > 0 &&
        (isLong ? currentPrice <= bracket.stopLossPrice : currentPrice >= bracket.stopLossPrice);

      if (hitTp || hitSl) {
        autoClosingPairsRef.current.add(pair);
        const qty = Number(pos.vol ?? pos.volume ?? 0);
        const closeNotionalUsd = Math.max(10, qty * currentPrice * 1.02);
        const eventType: SoundEventType = hitTp ? 'TAKE_PROFIT' : 'STOP_LOSS';

        executePaperBridgeOrder({
          signalId: `AUTO-${hitTp ? 'TP' : 'SL'}-${Date.now().toString(36).toUpperCase()}`,
          symbol: pair,
          side: isLong ? 'sell' : 'buy',
          positionEffect: 'close',
          sizeUsd: closeNotionalUsd,
          price: currentPrice,
          executionRoute: hitTp ? 'AUTO_TAKE_PROFIT_GUARD' : 'AUTO_STOP_LOSS_GUARD',
          strategyId: activeStrategy.id,
          strategyName: activeStrategy.name,
          initialCapital: activeStrategy.initialCapital,
        })
          .then(async (execRes) => {
            const updatedBridge = await fetchPaperBridgeStatus(
              activeStrategy.id,
              activeStrategy.initialCapital
            ).catch(() => null);
            if (updatedBridge) setPaperBridge(updatedBridge);
            void refreshPaperTrades();
            arcadeSoundEngine.play(eventType);

            const entryPx = Number(pos.entry_price || bracket.entryPrice || currentPrice);
            const rawDiff = isLong ? currentPrice - entryPx : entryPx - currentPrice;
            const pnlUsd = rawDiff * qty;
            const pnlPct = entryPx > 0 ? (rawDiff / entryPx) * 100 : 0;
            voiceCommentatorService.announceClosedTradeFazit({
              closeId: execRes?.txid || `${hitTp ? 'TP' : 'SL'}-${pair}-${Date.now()}`,
              symbol: pair,
              side: bracket.side,
              entryPrice: entryPx,
              exitPrice: currentPrice,
              qty,
              pnlUsd,
              pnlPct,
              closeReason: hitTp ? 'TAKE_PROFIT' : 'STOP_LOSS',
              strategyName: activeStrategy.name,
              timeframe: activeStrategy.timeframe,
            });

            pushNotification(
              eventType,
              `Auto-${hitTp ? 'Take-Profit' : 'Stop-Loss'} ausgelöst: ${pair}`,
              `Position geschlossen @ $${formatPrice(currentPrice)} (Ziel: $${formatPrice(
                hitTp ? bracket.takeProfitPrice : bracket.stopLossPrice
              )})`,
              pair
            );
            appendLog(
              `AUTO-${hitTp ? 'TP' : 'SL'} für ${pair} ausgeführt @ $${formatPrice(currentPrice)}.`
            );
          })
          .catch(() => {
            // Silent guard on transient error
          })
          .finally(() => {
            setTimeout(() => {
              autoClosingPairsRef.current.delete(pair);
            }, 4000);
          });
      }
    }
  }, [
    paperOpenPositions,
    wsMarkets,
    resolvePaperBracket,
    activeStrategy.id,
    activeStrategy.name,
    pushNotification,
    appendLog,
  ]);

  // Closed-Candle Breakout Voice Evaluation (ONLY fires on non-synthetic real data after candle close)
  useEffect(() => {
    const effDataSource: DataSourceQuality = customCsvCandles ? 'LIVE' : chartDataSource;
    const effIsSynthetic = customCsvCandles ? false : chartIsSynthetic;
    voiceCommentatorService.setActiveChartDataQuality(
      activeStrategy.symbol,
      effDataSource,
      effIsSynthetic
    );
    if (!candles || candles.length < 22) return;
    voiceCommentatorService.evaluateClosedCandleBreakout({
      symbol: activeStrategy.symbol,
      timeframe: activeStrategy.timeframe,
      candles,
      provider: activeProvider,
      dataSource: effDataSource,
      isSynthetic: effIsSynthetic,
      cmcData,
    });
  }, [
    candles,
    activeStrategy.symbol,
    activeStrategy.timeframe,
    activeProvider,
    chartDataSource,
    chartIsSynthetic,
    customCsvCandles,
    cmcData,
  ]);

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#07090E] text-[#E6EDF3] flex flex-col select-none">
      {/* ===================================================================
          A. MINIMAL TRADINGVIEW-STYLE TOP BAR (44px, 3 zones, chart-focused)
         =================================================================== */}
      <header className="h-11 bg-[#0C1017] border-b border-[#1B2230] px-3 flex items-center justify-between gap-3 shrink-0 overflow-x-auto">
        {/* Left Zone: Brand dot, Symbol Quick-Search, Timeframes & Minimal Source Status */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 pr-2 border-r border-[#1B2230] shrink-0">
            <div className="w-2 h-2 bg-[#00E5FF]" />
            <span className="text-xs font-bold tracking-wider text-[#E6EDF3] whitespace-nowrap">
              OMEGA NIO
            </span>
          </div>

          <SymbolQuickSearch
            activeSymbol={activeStrategy.symbol}
            activeProvider={activeProvider}
            screenerStatus={screenerStatus}
            pionexData={pionexData}
            cmcData={cmcData}
            strategies={strategies}
            isJobRunning={isJobRunning}
            onSelectSymbol={(sym) =>
              void handleSymbolOrTimeframeChange(sym, activeStrategy.timeframe, {
                forceRestart: true,
              })
            }
          />

          <div className="hidden sm:flex items-center gap-1 shrink-0">
            <div
              className={`flex items-center bg-[#07090E] border p-0.5 shrink-0 transition-colors ${
                mtfEnabled ? 'border-[#A855F7]/60' : 'border-[#1B2230]'
              }`}
            >
              {TIMEFRAMES.map((tf) => {
                const isFront = activeStrategy.timeframe === tf;
                const shadowLayer = mtfLayers.find((l) => l.timeframe === tf);
                const pal = MTF_LAYER_PALETTE[tf as MtfTimeframeId];
                return (
                  <button
                    key={tf}
                    type="button"
                    disabled={isJobRunning && !mtfEnabled}
                    onClick={() => {
                      if (mtfEnabled && !isFront) {
                        handleToggleMtfShadowTimeframe(tf as MtfTimeframeId);
                      } else {
                        handleSymbolOrTimeframeChange(activeStrategy.symbol, tf);
                      }
                    }}
                    title={
                      mtfEnabled
                        ? isFront
                          ? `Front-Timeframe (${tf})`
                          : shadowLayer
                            ? `${tf} Schatten-Layer entfernen`
                            : `${tf} als MTF-Schattenkerzen hinzuladen`
                        : `Timeframe auf ${tf} wechseln`
                    }
                    className={`relative px-1.5 py-0.5 text-[10px] font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer ${
                      isFront
                        ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-bold'
                        : shadowLayer
                          ? shadowLayer.visible
                            ? 'bg-[#131A26] text-[#E6EDF3] font-semibold'
                            : 'bg-[#0C1017] text-[#64748B] line-through'
                          : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {shadowLayer && !isFront && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: shadowLayer.visible ? pal.accent : '#475569',
                        }}
                      />
                    )}
                    <span>{tf}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleToggleMtfEnabled}
              aria-pressed={mtfEnabled}
              title={
                mtfEnabled
                  ? 'MTF-Mehrfachauswahl aktiv: Klicke beliebige Timeframes für Schattenkerzen im Chart (Ausschalten springt zurück auf 15m)'
                  : 'MTF aktivieren, um mehrere Timeframes gleichzeitig als Schattenkerzen zu laden'
              }
              className={`px-2 py-1 text-[10px] font-mono font-bold tracking-wider uppercase border flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                mtfEnabled
                  ? 'border-[#A855F7]/80 bg-[#A855F7]/20 text-[#E9D5FF]'
                  : mtfLayers.length > 0
                    ? 'border-[#A855F7]/45 bg-[#07090E] text-[#C084FC] hover:border-[#A855F7]/75'
                    : 'border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#00E5FF]/45'
              }`}
            >
              <span>MTF</span>
              {mtfLayers.length > 0 && (
                <span className="px-1 text-[9px] tabular-nums bg-[#A855F7]/25 text-[#E9D5FF]">
                  {mtfLayers.filter((l) => l.visible).length}
                </span>
              )}
            </button>

            <ShadingOpacityPopover
              mtfLayers={mtfLayers}
              onSetMtfLayerOpacity={handleSetMtfLayerOpacity}
            />
          </div>

          <button
            type="button"
            onClick={() => setIsDiagnosticsOpen(true)}
            title="Datenquellen-Diagnose & RAM-Watchdog öffnen"
            className="hidden lg:flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono text-[#8B95A5] hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                (customCsvCandles ? 'LIVE' : chartDataSource) === 'LIVE'
                  ? 'bg-[#089981]'
                  : (customCsvCandles ? 'LIVE' : chartDataSource) === 'FALLBACK'
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#F23645]'
              }`}
            />
            <span>{customCsvCandles ? 'CSV' : activeProvider}</span>
          </button>
        </div>

        {/* Center Zone: Persistent Workspace Switcher (Always Visible) */}
        <nav className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 text-[10px] font-mono shrink-0">
          <button
            type="button"
            onClick={() => setWorkspaceMode('TERMINAL')}
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold whitespace-nowrap shrink-0 transition-colors ${
              workspaceMode === 'TERMINAL'
                ? 'bg-[#131924] text-[#E6EDF3]'
                : 'text-[#8B95A5] hover:text-[#E6EDF3]'
            }`}
          >
            TERMINAL
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('BACKTEST')}
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              workspaceMode === 'BACKTEST'
                ? 'bg-[#089981]/20 text-[#089981]'
                : 'text-[#8B95A5] hover:text-[#089981]'
            }`}
          >
            <Activity className="w-3 h-3 shrink-0" />
            <span>BACKTEST-STUDIO</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('OPTIMIZER')}
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              workspaceMode === 'OPTIMIZER'
                ? 'bg-[#00E5FF]/20 text-[#00E5FF]'
                : 'text-[#8B95A5] hover:text-[#00E5FF]'
            }`}
          >
            <Cpu className="w-3 h-3 shrink-0" />
            <span>OPTIMIZER-LAB</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('PROP_FIRM')}
            title="Prop Firm Arena als eigenen Workspace öffnen (Paper-Simulator)"
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              workspaceMode === 'PROP_FIRM'
                ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                : 'text-[#8B95A5] hover:text-[#F59E0B]'
            }`}
          >
            <Shield className="w-3 h-3 shrink-0" />
            <span>PROP-FIRM</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('PIONEX_WALLET')}
            title="Pionex Wallet (Read-Only) & CSV/ZIP Transaktions-Importer"
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              workspaceMode === 'PIONEX_WALLET'
                ? 'bg-[#089981]/20 text-[#089981]'
                : 'text-[#8B95A5] hover:text-[#089981]'
            }`}
          >
            <Wallet className="w-3 h-3 shrink-0" />
            <span>WALLET</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('RADIAL_CONFIG')}
            title="Rechtsklick-Radialmenü für den Terminal-Chart konfigurieren"
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              workspaceMode === 'RADIAL_CONFIG'
                ? 'bg-[#00E5FF]/20 text-[#00E5FF]'
                : 'text-[#8B95A5] hover:text-[#00E5FF]'
            }`}
          >
            <MousePointerClick className="w-3 h-3 shrink-0" />
            <span>RECHTSKLICK</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('LIVESTREAM')}
            title="Fullscreen Live-Stream-Ansicht öffnen"
            className={`px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
              isBroadcastFullscreen
                ? 'bg-[#F23645]/25 text-[#F23645]'
                : 'text-[#F23645]/85 hover:text-[#F23645] hover:bg-[#F23645]/10'
            }`}
          >
            <Radio className="w-3 h-3 shrink-0" />
            <span>STREAM</span>
          </button>
        </nav>

        {/* Right Zone: Active Job Notice (only while running), Compact Icons & Kill Switch */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isJobRunning && (
            <div className="flex items-center gap-1.5 bg-[#00E5FF]/15 border border-[#00E5FF]/50 px-2 py-1 text-[10px] font-mono">
              <RefreshCw className="w-3 h-3 text-[#00E5FF] animate-spin" />
              <span className="text-[#00E5FF] font-semibold hidden sm:inline">{jobStageLabel}</span>
              <button
                type="button"
                onClick={handleCancelJob}
                className="px-1.5 py-0.2 bg-[#F23645] text-white font-bold uppercase hover:bg-[#F23645]/80 flex items-center gap-0.5"
              >
                <Square className="w-2.5 h-2.5" />
                <span>Stop</span>
              </button>
            </div>
          )}

          <ArcadeAudioControl />

          <TerminalNotificationBell
            notifications={notifications}
            onMarkAllRead={() =>
              setNotifications((prev) => prev.map((n) => (n.read ? n : { ...n, read: true })))
            }
            onClearAll={() => {
              setNotifications([]);
              setActiveToasts([]);
            }}
            onSelectNotification={(item) => {
              setNotifications((prev) =>
                prev.map((n) => (n.id === item.id ? { ...n, read: true } : n))
              );
              if (item.symbol && item.symbol.toUpperCase() !== activeStrategy.symbol.toUpperCase()) {
                handleSymbolOrTimeframeChange(item.symbol, activeStrategy.timeframe);
              }
            }}
          />

          <button
            type="button"
            onClick={() => {
              arcadeSoundEngine.play('UI_FEEDBACK');
              setIsOAuthModalOpen(true);
            }}
            title="OAuth 2.0 API-Integrationen verwalten (cTrader, Alpaca, YouTube, Drive)"
            className="px-1.5 py-1 bg-[#07090E] border border-[#1B2230] text-[#8B95A5] hover:text-[#00E5FF] hover:border-[#00E5FF]/40 flex items-center gap-1 text-[10px] font-mono font-bold uppercase"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span className="hidden md:inline">OAUTH</span>
          </button>

          <button
            type="button"
            onClick={() => {
              arcadeSoundEngine.play('UI_FEEDBACK');
              setIsDriveModalOpen(true);
            }}
            title="Strategie-Blueprints aus Google Drive laden"
            className="p-1.5 bg-[#07090E] border border-[#1B2230] text-[#8B95A5] hover:text-[#00E5FF] hover:border-[#00E5FF]/40"
          >
            <HardDrive className="w-3.5 h-3.5" />
          </button>

          <ThemeSwitcherMenu
            activeTheme={appTheme}
            onSelectTheme={setAppTheme}
          />

          <button
            type="button"
            onClick={() => setIsDiagnosticsOpen(true)}
            title="System-Diagnose, 24/7 RAM-Watchdog & Provider-Kaskade öffnen"
            className="p-1.5 bg-[#07090E] border border-[#1B2230] text-[#8B95A5] hover:text-[#00E5FF] hover:border-[#00E5FF]/40"
          >
            <Terminal className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleEmergencyFlattenAll}
            title="Sofort alle offenen Orders stornieren und Positionen glattstellen"
            className="px-2 py-1 bg-[#F23645] hover:bg-[#F23645]/85 text-white text-[10px] font-mono font-bold tracking-wider uppercase flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">KILL</span>
          </button>
        </div>
      </header>

      {/* 6-Second Auto-Dismiss Live Event Toast Stack (Synchronized with Audio Chimes) */}
      <LiveEventToastStack
        toasts={activeToasts}
        onDismissToast={dismissToast}
        onSelectToast={(item) => {
          dismissToast(item.id);
          setNotifications((prev) =>
            prev.map((n) => (n.id === item.id ? { ...n, read: true } : n))
          );
          if (item.symbol && item.symbol.toUpperCase() !== activeStrategy.symbol.toUpperCase()) {
            handleSymbolOrTimeframeChange(item.symbol, activeStrategy.timeframe);
          }
        }}
      />

      {/* Error or Status Notification Strip */}
      {paperStoreProblem && (
        <div
          role="alert"
          data-testid="paper-store-alert"
          className="px-3 py-1.5 bg-[#F23645] text-white text-xs font-bold font-mono shrink-0"
        >
          PAPIERHANDEL STEHT: {paperStoreProblem}
        </div>
      )}
      {(errorBanner || statusNotice) && (
        <div
          className={`px-3 py-1 border-b text-xs font-mono flex items-center justify-between ${
            errorBanner
              ? 'bg-[#F23645]/15 border-[#F23645]/50 text-[#F23645]'
              : 'bg-[#089981]/15 border-[#089981]/50 text-[#089981]'
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{errorBanner || statusNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorBanner(null);
              setStatusNotice(null);
            }}
            className="text-[10px] underline uppercase ml-4"
          >
            Schließen
          </button>
        </div>
      )}

      {/* Dedicated Top-Level Right-Click Radial Config Tab */}
      {workspaceMode === 'RADIAL_CONFIG' && (
        <RadialMenuConfigTab
          variant="workspace"
          activeSymbol={activeStrategy.symbol}
          referencePrice={
            chartLiveOrderbook?.lastPrice ?? candles[candles.length - 1]?.close ?? null
          }
          terminalOrderSizeUsd={orderSizeUsd}
          onReturnToTerminal={() => setWorkspaceMode('TERMINAL')}
        />
      )}

      {/* Dedicated Read-Only Pionex Wallet & CSV/ZIP Importer Workspace */}
      {workspaceMode === 'PIONEX_WALLET' && (
        <PionexWalletWorkspace
          isActive={workspaceMode === 'PIONEX_WALLET'}
          onImportPaperCapitalSnapshot={(payload) => {
            const nextCap = Math.max(10, Math.min(10_000_000, payload.capitalUsd));
            const updatedStrat = { ...activeStrategy, initialCapital: nextCap };
            setActiveStrategy(updatedStrat);
            setStrategies((prev) =>
              prev.map((s) => (s.id === updatedStrat.id ? updatedStrat : s))
            );
            syncStrategyPaperBookCapital(updatedStrat.id, nextCap).catch(() => null);
            setStatusNotice(
              `Einmaliger Paper-Startkapital-Snapshot übernommen: $${nextCap.toFixed(2)} (keine laufende Live-Synchronisierung).`
            );
          }}
        />
      )}

      {/* ===================================================================
          MAIN 3-COLUMN HIGH-DENSITY WORKSPACE (100% VIEWPORT)
         =================================================================== */}
      <div
        className={`flex-1 flex min-h-0 overflow-hidden ${
          workspaceMode === 'RADIAL_CONFIG' || workspaceMode === 'PIONEX_WALLET' ? 'hidden' : ''
        }`}
      >
        {/* -----------------------------------------------------------------
            B. COLLAPSIBLE LEFT SIDEBAR (310px): STRATEGY + SCREENER (Default Closed)
           ----------------------------------------------------------------- */}
        {layoutPrefs.leftSidebarOpen && (
        <aside className="w-[310px] bg-[#0C1017] border-r border-[#1B2230] flex flex-col min-h-0 shrink-0">
          {/* Compact Active Strategy Selector (no duplicate studio launchers or paper counters) */}
          <div className="p-2.5 border-b border-[#1B2230] bg-[#07090E] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#8B95A5]">
                AKTIVE STRATEGIE
              </span>
              <button
                type="button"
                onClick={() => setLayoutPrefs((p) => ({ ...p, leftSidebarOpen: false }))}
                title="Seitenleiste einklappen"
                className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <select
              aria-label="Gespeicherte Strategie auswählen"
              value={activeStrategy.id}
              onChange={(e) => {
                const found = strategies.find((s) => s.id === e.target.value);
                if (found) {
                  selectStrategy(found);
                }
              }}
              className="w-full bg-[#0C1017] border border-[#1B2230] text-[#E6EDF3] px-2 py-1 text-xs font-semibold focus:outline-none focus:border-[#00E5FF]"
            >
              {strategies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.symbol} · {s.timeframe})
                </option>
              ))}
            </select>
          </div>

          {/* MULTI-SOURCE SCREENER (PRIMARY LEFT SIDEBAR) */}
          <div className="flex-1 flex flex-col min-h-0">
            <div className="px-2.5 py-1.5 border-b border-[#1B2230] bg-[#0C1017] flex items-center justify-between">
              <span className="text-[10px] font-bold tracking-wider uppercase text-[#00E5FF] flex items-center gap-1.5">
                <Search className="w-3 h-3" />
                <span>MULTI-SOURCE SCREENER ({screenerStatus?.tickers.length || 16})</span>
              </span>
              <span className="text-[9px] font-mono text-[#8B95A5]">
                {customCsvCandles ? `CSV: ${customCsvCandles.candles.length} Bars` : 'LIVE FEED'}
              </span>
            </div>
              {/* Screener Schedule & Provider Controls */}
              <div className="p-2 border-b border-[#1B2230] bg-[#07090E] space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#00E5FF]" />
                    <span className="text-[10px] font-bold uppercase text-[#E6EDF3]">
                      AUTO-SCHEDULE SCREENER
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[15, 30, 60].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => handleConfigureScreenerSchedule(true, sec)}
                        className={`px-1.5 py-0.5 text-[9px] font-mono border ${
                          screenerStatus?.enabled && screenerStatus?.intervalSec === sec
                            ? 'bg-[#00E5FF]/20 border-[#00E5FF] text-[#00E5FF] font-bold'
                            : 'bg-[#0C1017] border-[#1B2230] text-[#8B95A5]'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={handleManualScreenerRefresh}
                      disabled={isScreenerRefreshing}
                      title="Jetzt alle 6 Börsen-Quellen scannen"
                      className="p-1 bg-[#0C1017] border border-[#1B2230] text-[#00E5FF] hover:border-[#00E5FF]"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${isScreenerRefreshing ? 'animate-spin' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {/* Search Input */}
                <input
                  type="text"
                  value={screenerSearch}
                  onChange={(e) => setScreenerSearch(e.target.value)}
                  placeholder="Symbol oder Name filtern..."
                  className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 text-xs font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
                />

                {/* 7-Provider Filter Pills (Kraken -> CCXT -> CMC -> Gainium -> Binance -> Alpaca -> Alpha Vantage) */}
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      'ALL',
                      'ANOMALIES',
                      'KRAKEN',
                      'CCXT',
                      'MEXC',
                      'CMC',
                      'GAINIUM',
                      'BINANCE',
                      'ALPACA',
                      'ALPHAVANTAGE',
                    ] as const
                  ).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setScreenerFilter(tag)}
                      className={`px-1.5 py-0.5 text-[9px] font-mono border ${
                        screenerFilter === tag
                          ? 'bg-[#00E5FF]/20 border-[#00E5FF] text-[#00E5FF] font-bold'
                          : 'bg-[#0C1017] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              {/* Screener Table */}
              <div className="flex-1 overflow-y-auto">
                <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                  <thead className="sticky top-0 bg-[#0C1017] border-b border-[#1B2230] text-[9px] text-[#8B95A5] uppercase">
                    <tr>
                      <th className="py-1.5 px-2">SYM / QUELLE</th>
                      <th className="py-1.5 px-1.5 text-right">PREIS</th>
                      <th className="py-1.5 px-1.5 text-right">RVOL</th>
                      <th className="py-1.5 px-2 text-right">CHG %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1B2230]/60">
                    {filteredScreenerRows.map((row) => {
                      const isSelected =
                        row.symbol.toUpperCase() === activeStrategy.symbol.toUpperCase();
                      return (
                        <tr
                          key={row.symbol}
                          onClick={() =>
                            handleSymbolOrTimeframeChange(row.symbol, activeStrategy.timeframe)
                          }
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#00E5FF]/15 text-[#E6EDF3]'
                              : 'hover:bg-[#131924] text-[#E6EDF3]'
                          }`}
                        >
                          <td className="py-1.5 px-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[#00E5FF]">{row.symbol}</span>
                              {row.cmcRank && (
                                <span className="text-[8px] px-1 border border-[#3861FB]/40 bg-[#3861FB]/15 text-[#60A5FA]">
                                  #{row.cmcRank}
                                </span>
                              )}
                              <span
                                className={`text-[8px] px-1 border ${
                                  PROVIDER_BADGE_STYLES[row.provider]
                                }`}
                              >
                                {row.provider}
                              </span>
                            </div>
                            {row.signalTag !== 'NORMAL' && (
                              <div className="text-[9px] text-[#F59E0B] truncate mt-0.5">
                                ⚡ {row.signalTag}
                              </div>
                            )}
                          </td>
                          <td className="py-1.5 px-1.5 text-right font-semibold">
                            {formatPrice(row.price)}
                          </td>
                          <td
                            className={`py-1.5 px-1.5 text-right ${
                              row.rvol >= 2.0 ? 'text-[#00E5FF] font-bold' : 'text-[#8B95A5]'
                            }`}
                          >
                            {row.rvol.toFixed(2)}x
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right font-semibold ${
                              row.change24hPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            {row.change24hPct >= 0 ? '+' : ''}
                            {row.change24hPct.toFixed(2)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
        </aside>
        )}

        {/* -----------------------------------------------------------------
            C. CENTER WORKSPACE ZONE (Flex-1): FULL-WIDTH CHART + COLLAPSIBLE DOCK
           ----------------------------------------------------------------- */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto overflow-x-hidden bg-[#07090E]">
          {/* Full-Width TradingView Lightweight Chart (Pipeline strip & 20% dossier rail removed for chart focus) */}
          <div className="shrink-0 w-full min-w-0 flex flex-col bg-[#07090E]">
            <TerminalWorkspaceChart
              symbol={activeStrategy.symbol}
              timeframe={activeStrategy.timeframe}
              provider={activeProvider}
              dataSource={customCsvCandles ? 'LIVE' : chartDataSource}
              isSynthetic={customCsvCandles ? false : chartIsSynthetic}
              candles={candles}
              trades={chartTrades}
              pine={backtestResult?.pine}
              equityCurve={backtestResult?.equityCurve || []}
              initialCapital={
                backtestResult?.pine ? backtestResult.metrics.initialCapital : activeStrategy.initialCapital
              }
              selectedTradeId={selectedTradeId}
              onSelectTrade={setSelectedTradeId}
              fastEmaPeriod={activeStrategy.advanced.fastPeriod}
              slowEmaPeriod={activeStrategy.advanced.slowPeriod}
              openPaperPositions={chartOpenPaperPositions}
              otherPaperPositions={otherChartPaperPositions}
              liveOrderbook={chartLiveOrderbook}
              liveAnkerHostProfile="TERMINAL"
              showCenterQuote
              mtfEnabled={mtfEnabled}
              mtfLayers={mtfLayers}
              onToggleMtfEnabled={handleToggleMtfEnabled}
              onToggleMtfLayerVisible={handleToggleMtfLayerVisible}
              onRemoveMtfLayer={handleRemoveMtfLayer}
              onSetMtfLayerCandleStyle={handleSetMtfLayerCandleStyle}
              defaultOrderSizeUsd={orderSizeUsd}
              onLiveAnkerOrder={handleLiveAnkerOrder}
              onOpenStrategyBuilder={handleOpenStrategyBuilder}
              pendingOrders={activeChartPendingOrders}
              onCreatePendingOrder={handleCreateTerminalPendingOrder}
              onCancelPendingOrder={handleCancelTerminalPendingOrder}
              onCancelAllPendingOrders={() => {
                const withOrders = chartPositions.filter((p) => p.orders.length > 0);
                withOrders.forEach((p) => handleCancelPositionOrder(p));
                if (withOrders.length === 0 || activeChartPendingOrders.length > 0) {
                  handleCancelAllTerminalPendingOrders();
                }
              }}
              onMovePositionLevel={handleMovePositionLevel}
              onScalePosition={handleScalePosition}
              onCancelPositionOrder={(position, orderId) =>
                handleCancelPositionOrder(positionOfChart(position), orderId)
              }
              onSetPositionBreakEven={(position) => {
                const pos = positionOfChart(position);
                if (pos) handleSetPositionBreakEven(pos);
              }}
              onCloseOpenPosition={(position) => {
                const pos = positionOfChart(position);
                if (pos) handlePositionAction(pos, 'close');
              }}
              onOpenRadialConfig={() => setWorkspaceMode('RADIAL_CONFIG')}
              toolbarRightSlot={
                <div className="flex items-center gap-1 pl-1 ml-0.5 border-l border-[#1B2230]">
                  <button
                    type="button"
                    onClick={() =>
                      setLayoutPrefs((p) => ({ ...p, leftSidebarOpen: !p.leftSidebarOpen }))
                    }
                    title={
                      layoutPrefs.leftSidebarOpen
                        ? 'Strategie & Screener einklappen'
                        : 'Strategie & Screener einblenden'
                    }
                    className={`p-1 border transition-colors ${
                      layoutPrefs.leftSidebarOpen
                        ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                        : 'border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <PanelLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLayoutPrefs((p) => ({ ...p, rightSidebarOpen: !p.rightSidebarOpen }))
                    }
                    title={
                      layoutPrefs.rightSidebarOpen
                        ? 'Chronicle & Orderbuch einklappen'
                        : 'Chronicle & Orderbuch einblenden'
                    }
                    className={`p-1 border transition-colors ${
                      layoutPrefs.rightSidebarOpen
                        ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                        : 'border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    <PanelRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              }
            />
          </div>

          <PaperPositionBar
            positions={allOpenPaperPositions}
            busy={isSubmittingOrder}
            formatPrice={formatPrice}
            resolveBracket={bracketOfPosition}
            onAction={handlePositionAction}
            onSetStop={handleSetPositionStop}
            onBreakEven={handleSetPositionBreakEven}
            onCancelOrder={handleCancelPositionOrder}
            onSelectPair={(pair) => void handleSymbolOrTimeframeChange(pair, activeStrategy.timeframe)}
          />

          {/* Collapsible Bottom Order & Blotter Dock (Default Collapsed) */}
          <div
            className={`flex flex-col bg-[#0C1017] ${
              layoutPrefs.bottomDockOpen ? 'flex-1 min-h-[340px]' : 'shrink-0 mt-auto border-t border-[#1B2230]'
            }`}
          >
            {/* Slim Dock Tab Bar */}
            <div className="flex items-center justify-between px-2 border-b border-[#1B2230] bg-[#07090E] shrink-0 overflow-x-auto">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() =>
                    setLayoutPrefs((p) => ({ ...p, bottomDockOpen: !p.bottomDockOpen }))
                  }
                  title={
                    layoutPrefs.bottomDockOpen
                      ? 'Order & Blotter einklappen'
                      : 'Order & Blotter ausklappen'
                  }
                  className="px-2 py-1.5 text-[10px] font-mono font-bold text-[#8B95A5] hover:text-[#E6EDF3] flex items-center gap-1 whitespace-nowrap shrink-0 mr-1 border-r border-[#1B2230]"
                >
                  {layoutPrefs.bottomDockOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">Order &amp; Blotter</span>
                </button>
                {(
                  [
                    { id: 'TRADES' as BottomDockTab, label: `Trades (${tradeSource === 'PAPER' ? closedPaperTrades.length : backtestResult?.trades.length || 0})`, activeCls: 'border-[#00E5FF] text-[#00E5FF] bg-[#0C1017]' },
                    { id: 'EXECUTION' as BottomDockTab, label: `Order (${paperOpenPositions.length}/20)`, activeCls: 'border-[#089981] text-[#089981] bg-[#0C1017]' },
                    { id: 'AGENTS' as BottomDockTab, label: 'News-Debatte', activeCls: 'border-[#00E5FF] text-[#00E5FF] bg-[#0C1017]' },
                    { id: 'CMC' as BottomDockTab, label: 'CMC', activeCls: 'border-[#3861FB] text-[#60A5FA] bg-[#0C1017]' },
                    { id: 'PIONEX' as BottomDockTab, label: 'Pionex & News', activeCls: 'border-[#F97316] text-[#F97316] bg-[#0C1017]' },
                    { id: 'METRICS' as BottomDockTab, label: 'Performance', activeCls: 'border-[#00E5FF] text-[#00E5FF] bg-[#0C1017]' },
                    { id: 'PINE' as BottomDockTab, label: 'Pine v6', activeCls: 'border-[#A855F7] text-[#A855F7] bg-[#0C1017]' },
                  ]
                ).map((t) => {
                  const isActive = layoutPrefs.bottomDockOpen && bottomTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        if (layoutPrefs.bottomDockOpen && bottomTab === t.id) {
                          setLayoutPrefs((p) => ({ ...p, bottomDockOpen: false }));
                        } else {
                          setBottomTab(t.id);
                          setLayoutPrefs((p) => ({ ...p, bottomDockOpen: true }));
                        }
                      }}
                      className={`px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 transition-colors ${
                        isActive
                          ? t.activeCls
                          : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {layoutPrefs.bottomDockOpen && (
                <div className="flex items-center gap-1.5 py-1 shrink-0">
                  {backtestResult && (
                    <button
                      type="button"
                      onClick={() => {
                        arcadeSoundEngine.play('UI_FEEDBACK');
                        exportTradesToCsv(backtestResult);
                      }}
                      className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#8B95A5] hover:text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Download className="w-2.5 h-2.5" />
                      <span>CSV</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      arcadeSoundEngine.play('UI_FEEDBACK');
                      exportStrategyAndResultToJson(activeStrategy, backtestResult);
                    }}
                    className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#8B95A5] hover:text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-2.5 h-2.5" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      arcadeSoundEngine.play('UI_FEEDBACK');
                      exportPineScriptFile(
                        activeStrategy.name,
                        activeStrategy.symbol,
                        editablePineScript || backtestResult?.pineScriptV6 || ''
                      );
                    }}
                    className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#A855F7] hover:border-[#A855F7] flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Code2 className="w-2.5 h-2.5" />
                    <span>.PINE</span>
                  </button>
                </div>
              )}
            </div>

            {layoutPrefs.bottomDockOpen && (
            <>
            {/* TAB 1: TRADE LIST & GROK PIPELINE EXECUTION LOG */}
            {bottomTab === 'TRADES' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-2.5 py-1 border-b border-[#1B2230] flex items-center justify-between text-[10px] font-mono">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['PAPER', `Papier (${closedPaperTrades.length})`],
                        ['BACKTEST', `Backtest (${backtestResult?.trades.length || 0})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTradeSource(id)}
                        className={`px-1.5 py-0.5 border uppercase ${
                          tradeSource === id
                            ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]'
                            : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                    <span className="w-px h-3 bg-[#1B2230] mx-1" />
                    {(['ALL', 'LONG', 'SHORT', 'WIN', 'LOSS'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setTradeFilter(f)}
                        className={`px-1.5 py-0.5 border ${
                          tradeFilter === f
                            ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]'
                            : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <span className="text-[#8B95A5]">
                    {tradeSource === 'PAPER'
                      ? 'Abgeschlossene Papier-Trades aller Strategien'
                      : 'Klicke auf einen Trade, um Entry, Exit, SL & TP im Chart zu fokussieren'}
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto">
                  {tradeSource === 'PAPER' ? (
                    <PaperTradeHistory
                      trades={filteredPaperTrades}
                      formatPrice={formatPrice}
                      onSelectPair={(pair) =>
                        void handleSymbolOrTimeframeChange(pair, activeStrategy.timeframe)
                      }
                    />
                  ) : filteredTrades.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#8B95A5]">
                      Keine abgeschlossenen Round-Trip-Trades für den aktuellen Filter vorhanden.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                      <thead className="sticky top-0 bg-[#07090E] border-b border-[#1B2230] text-[9px] text-[#8B95A5] uppercase">
                        <tr>
                          <th className="py-1 px-2"># / SLOT</th>
                          <th className="py-1 px-1.5">SIDE</th>
                          <th className="py-1 px-2">ENTRY ZEIT / PREIS</th>
                          <th className="py-1 px-2">EXIT ZEIT / PREIS</th>
                          <th className="py-1 px-1.5 text-right">SIZE ($/%)</th>
                          <th className="py-1 px-1.5 text-right">MFE / MAE</th>
                          <th className="py-1 px-1.5 text-right">cos(φ)</th>
                          <th className="py-1 px-1.5 text-center">EXIT-GRUND</th>
                          <th className="py-1 px-2 text-right">NET PNL ($ / %)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1B2230]/50">
                        {filteredTrades.map((t) => {
                          const isWin = t.netPnlUsd >= 0;
                          const isSelected = t.id === selectedTradeId;
                          return (
                            <tr
                              key={t.id}
                              onClick={() => setSelectedTradeId(isSelected ? null : t.id)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? 'bg-[#00E5FF]/20' : 'hover:bg-[#131924]'
                              }`}
                            >
                              <td className="py-1 px-2 text-[#8B95A5]">
                                #{t.tradeNumber} ({t.concurrentSlot}/20)
                              </td>
                              <td className="py-1 px-1.5">
                                <span
                                  className={`px-1.5 py-0.2 text-[9px] font-bold border ${
                                    t.side === 'LONG'
                                      ? 'bg-[#089981]/15 border-[#089981]/50 text-[#089981]'
                                      : 'bg-[#F23645]/15 border-[#F23645]/50 text-[#F23645]'
                                  }`}
                                >
                                  {t.side}
                                </span>
                              </td>
                              <td className="py-1 px-2">
                                <span className="text-[#E6EDF3] font-semibold">
                                  ${formatPrice(t.entryPrice)}
                                </span>{' '}
                                <span className="text-[9px] text-[#8B95A5]">
                                  (
                                  {new Date(t.entryTime).toLocaleTimeString('de-DE', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                  )
                                </span>
                              </td>
                              <td className="py-1 px-2">
                                <span className="text-[#E6EDF3] font-semibold">
                                  ${formatPrice(t.exitPrice)}
                                </span>{' '}
                                <span className="text-[9px] text-[#8B95A5]">
                                  (
                                  {new Date(t.exitTime).toLocaleTimeString('de-DE', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                  )
                                </span>
                              </td>
                              <td className="py-1 px-1.5 text-right text-[#8B95A5]">
                                ${t.notionalUsd.toFixed(0)} ({t.sizePctEquity.toFixed(0)}%)
                              </td>
                              <td className="py-1 px-1.5 text-right text-[10px]">
                                <span className="text-[#089981]">+{t.mfePct.toFixed(1)}%</span> /{' '}
                                <span className="text-[#F23645]">-{t.maePct.toFixed(1)}%</span>
                              </td>
                              <td className="py-1 px-1.5 text-right text-[#00E5FF]">
                                {t.cosPhiAtEntry.toFixed(2)}
                              </td>
                              <td className="py-1 px-1.5 text-center">
                                <span className="px-1 py-0.2 text-[9px] bg-[#07090E] border border-[#263042] text-[#E6EDF3]">
                                  {t.exitReason}
                                </span>
                              </td>
                              <td
                                className={`py-1 px-2 text-right font-bold ${
                                  isWin ? 'text-[#089981]' : 'text-[#F23645]'
                                }`}
                              >
                                {isWin ? '+' : ''}${t.netPnlUsd.toFixed(2)} ({isWin ? '+' : ''}
                                {t.returnPct.toFixed(2)}%)
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}

            {/* TAB 1A: DUAL-LOOP MULTI-AGENT NEWS DEBATE & CCXT-VS-PIONEX LEAD-LAG */}
            {bottomTab === 'AGENTS' && (
              <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <MicroFrontendBoundary name="Multi-Agent Judge">
                <MultiAgentDualLoopPanel
                  mode="TERMINAL"
                  state={
                    dualLoopState || {
                      latestDebate: null,
                      debateHistory: [],
                      leadLagPairs: [],
                      missedOpportunities: [],
                      lessons: [],
                      executions: [],
                      config: {
                        autoDebateOnNews: false,
                        autoExecuteJudge: false,
                        fastTrackGlobalArmed: false,
                        minJudgeConfidence: 0.7,
                        maxRiskPctPerTrade: 2,
                        cooldownSecPerSymbol: 180,
                        leadLagSpikeThresholdPct: 0.35,
                        leadLagWindowSec: 20,
                        maxPionexFollowPct: 0.15,
                        pionexTakerFeePct: 0.1,
                        ccxtTakerFeePct: 0.1,
                        slippageEstPct: 0.06,
                        autoSpeakDebate: false,
                      },
                      watcherStatus: {
                        running: false,
                        activeVenues: [],
                        venueErrors: {},
                        lastPollAt: null,
                        pollLatencyMs: 0,
                        pollCount: 0,
                        spotCount: 0,
                        perpCount: 0,
                      },
                    }
                  }
                  activeSymbol={activeStrategy.symbol}
                  isRunningDebate={isRunningDebate}
                  isRunningHindsight={isRunningHindsight}
                  errorMsg={dualLoopError}
                  onRunDebateNow={(sym, headline) =>
                    void handleRunDualLoopDebate('MANUAL', headline, sym)
                  }
                  onRunHindsightNow={(sym) => void handleRunHindsightAudit(sym)}
                  onToggleRuleArmed={(id, armed) => void handleToggleRuleArmed(id, armed)}
                  onDeleteRule={(id) => void handleDeleteRule(id)}
                  onUpdateConfig={(patch) => void handleUpdateDualLoopConfig(patch)}
                  onSelectSymbol={(sym) =>
                    void handleSymbolOrTimeframeChange(sym, activeStrategy.timeframe)
                  }
                  onSpeakDebate={(dec: NewsDebateDecision) =>
                    voiceCommentatorService.announceDualLoopDebate(dec, true)
                  }
                />
                </MicroFrontendBoundary>
              </div>
            )}

            {/* TAB 1B: COINMARKETCAP INTELLIGENCE, RANKED SCREENER, DEX ON-CHAIN & EXCHANGE LIQUIDITY */}
            {bottomTab === 'CMC' && (
              <div className="flex-1 min-h-0 overflow-hidden">
                <MicroFrontendBoundary name="CMC Intelligence">
                <TerminalCmcIntelligenceTab
                  data={cmcData}
                  isLoading={isCmcLoading}
                  activeSymbol={activeStrategy.symbol}
                  onSelectSymbolAndLoad={(sym, _runImmediately) => {
                    handleSymbolOrTimeframeChange(sym, activeStrategy.timeframe);
                  }}
                  onRefresh={handleRefreshCmc}
                />
                </MicroFrontendBoundary>
              </div>
            )}

            {/* TAB 1C: PIONEX USDT UNIVERSE SCANNER (@pionex/pionex-ai-kit) & YAHOO / MSN FINANCE NEWS */}
            {bottomTab === 'PIONEX' && (
              <div className="flex-1 min-h-0 overflow-hidden">
                <MicroFrontendBoundary name="Pionex Universe">
                <TerminalPionexUniverseTab
                  pionexData={pionexData}
                  newsData={newsData}
                  cmcData={cmcData}
                  isLoadingPionex={isPionexLoading}
                  isLoadingNews={isNewsLoading}
                  activeSymbol={activeStrategy.symbol}
                  onSelectSymbol={(sym) => {
                    handleSymbolOrTimeframeChange(sym, activeStrategy.timeframe);
                  }}
                  onScanPionex={handleScanPionex}
                  onRefreshNews={handleRefreshFinanceNews}
                />
                </MicroFrontendBoundary>
              </div>
            )}

            {/* TAB 2: PERFORMANCE, RISK METRICS & SHADOW ENGINE COUNTER-ANALYSIS */}
            {bottomTab === 'METRICS' && backtestResult && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3 font-mono tabular-nums text-xs">
                {/* Visual Heatmap for Equity Curve with High Drawdown Shading */}
                <MicroFrontendBoundary name="Equity Heatmap" compact>
                <EquityDrawdownHeatmap
                  equityCurve={backtestResult.equityCurve}
                  initialCapital={activeStrategy.initialCapital}
                  symbol={activeStrategy.symbol}
                  timeframe={activeStrategy.timeframe}
                  showShadowCurve={backtestResult.shadow.enabled}
                />
                </MicroFrontendBoundary>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Col 1: Core Return & Quality */}
                  <div className="bg-[#07090E] border border-[#1B2230] p-2.5 space-y-1.5">
                    <div className="text-[10px] font-bold text-[#00E5FF] uppercase border-b border-[#1B2230] pb-1">
                      RENDITE & TRADE-QUALITÄT (${activeStrategy.initialCapital.toFixed(0)} BASIS)
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Startkapital:</span>
                      <span>${activeStrategy.initialCapital.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">End-Equity:</span>
                      <span className="font-bold text-[#E6EDF3]">
                        ${backtestResult.metrics.finalEquity.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Netto-Gewinn (Net PnL):</span>
                      <span
                        className={`font-bold ${
                          backtestResult.metrics.netProfitUsd >= 0
                            ? 'text-[#089981]'
                            : 'text-[#F23645]'
                        }`}
                      >
                        ${backtestResult.metrics.netProfitUsd.toFixed(2)} (
                        {backtestResult.metrics.netReturnPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Profit Factor:</span>
                      <span className="font-bold">{backtestResult.metrics.profitFactor}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Trefferquote (Win Rate):</span>
                      <span className="font-bold">{backtestResult.metrics.winRatePct}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Sharpe / Trade Quality (μ/σ):</span>
                      <span className="text-[#00E5FF] font-bold">
                        {backtestResult.metrics.sharpeRatio} /{' '}
                        {backtestResult.metrics.tradeQualityMuSigma}
                      </span>
                    </div>
                  </div>

                  {/* Col 2: Risk, Drawdown & M2 20-Trade Cap Telemetry */}
                  <div className="bg-[#07090E] border border-[#1B2230] p-2.5 space-y-1.5">
                    <div className="text-[10px] font-bold text-[#F23645] uppercase border-b border-[#1B2230] pb-1">
                      DRAWDOWN, KOSTEN & 20-TRADE-CAP
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Max Drawdown:</span>
                      <span className="text-[#F23645] font-bold">
                        -${backtestResult.metrics.maxDrawdownUsd.toFixed(2)} (-
                        {backtestResult.metrics.maxDrawdownPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Recovery Factor:</span>
                      <span>{backtestResult.metrics.recoveryFactor}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Kommissionen gesamt:</span>
                      <span>${backtestResult.metrics.totalFeesUsd.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Peak gleichzeitige Trades:</span>
                      <span className="text-[#00E5FF] font-bold">
                        {backtestResult.metrics.peakConcurrentTrades} / 20
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Gefiltert (Max 20 Cap):</span>
                      <span className="text-[#F59E0B] font-bold">
                        {backtestResult.metrics.filteredByMax20Cap} Signale
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Gefiltert (CosPhi Chop):</span>
                      <span>{backtestResult.metrics.filteredByCosPhiChop} Signale</span>
                    </div>
                  </div>

                  {/* Col 3: Shadow Engine (Negative Counter-Strategy Comparison) */}
                  <div className="bg-[#07090E] border border-[#A855F7]/40 p-2.5 space-y-1.5">
                    <div className="text-[10px] font-bold text-[#A855F7] uppercase border-b border-[#1B2230] pb-1">
                      SHADOW ENGINE (INVERSE GEGENSTRATEGIE)
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Inverse Net PnL:</span>
                      <span
                        className={`font-bold ${
                          backtestResult.shadow.inverseNetPnlUsd >= 0
                            ? 'text-[#089981]'
                            : 'text-[#F23645]'
                        }`}
                      >
                        ${backtestResult.shadow.inverseNetPnlUsd.toFixed(2)} (
                        {backtestResult.shadow.inverseReturnPct.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Inverse Win Rate:</span>
                      <span>{backtestResult.shadow.inverseWinRatePct}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Shadow Stops gebrochen:</span>
                      <span className="text-[#A855F7] font-bold">
                        {backtestResult.shadow.shadowStopsBrokenCount}x gefeuert
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">Adaptives Auto-TP Quantil:</span>
                      <span className="text-[#00E5FF] font-bold">
                        {backtestResult.shadow.adaptiveMfeQuantileR}R
                      </span>
                    </div>
                    <div className="text-[10px] text-[#8B95A5] pt-1 border-t border-[#1B2230]">
                      {backtestResult.shadow.recommendation}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: STRATEGY-ISOLATED PAPER / PIONEX DIRECT EXECUTION BLOTTER */}
            {bottomTab === 'EXECUTION' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 font-mono tabular-nums text-xs">
                {/* Venue Selector Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#07090E] border border-[#1B2230] px-2.5 py-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setExecutionVenue('PAPER')}
                      className={`px-2.5 py-1 text-[10px] font-bold uppercase border ${
                        executionVenue === 'PAPER'
                          ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                          : 'border-[#1B2230] text-[#8B95A5] hover:text-white'
                      }`}
                    >
                      Paper Book (Isoliert)
                    </button>
                    <button
                      type="button"
                      onClick={() => setExecutionVenue('PIONEX')}
                      className={`px-2.5 py-1 text-[10px] font-bold uppercase border ${
                        executionVenue === 'PIONEX'
                          ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
                          : 'border-[#1B2230] text-[#8B95A5] hover:text-white'
                      }`}
                    >
                      Pionex Direct (Spot & Perp)
                    </button>
                  </div>
                  <div className="text-[10px] text-[#8B95A5]">
                    {executionVenue === 'PIONEX'
                      ? 'Chart-Rechtsklick öffnet Pionex Dry-Run/Bestätigungs-Dialog · Strategie-Auto-Arming im Panel'
                      : 'Standard-Modus: Isoliertes Strategie-Paper-Book'}
                  </div>
                </div>

                {executionVenue === 'PIONEX' ? (
                  <PionexTerminalOrderPanel
                    activeStrategy={activeStrategy}
                    pineLive={pineLive}
                    currentPrice={
                      chartLiveOrderbook?.lastPrice ??
                      wsMarkets[activeStrategy.symbol]?.lastPrice ??
                      candles[candles.length - 1]?.close ??
                      null
                    }
                    orderSizeUsd={orderSizeUsd}
                    onOrderSizeUsdChange={setOrderSizeUsd}
                    ownerToken={pionexOwnerToken}
                    onOwnerTokenChange={setPionexOwnerToken}
                    status={pionexExecutionStatus}
                    onStatusChange={setPionexExecutionStatus}
                    onOpenOrderConfirm={(draft) => setPionexOrderDraft(draft)}
                    onNotice={(msg) => {
                      setStatusNotice(msg);
                      appendLog(`Pionex: ${msg}`);
                      setTimeout(() => setStatusNotice(null), 4000);
                    }}
                    onError={(msg) => {
                      setErrorBanner(msg);
                      appendLog(`Pionex Fehler: ${msg}`);
                    }}
                  />
                ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Direct Order Ticket */}
                <div className="bg-[#07090E] border border-[#1B2230] p-2.5 space-y-2">
                  <div className="flex items-center justify-between border-b border-[#1B2230] pb-1">
                    <span className="text-[10px] font-bold text-[#00E5FF] uppercase truncate">
                      PAPER BOOK · {activeStrategy.name}
                    </span>
                    <span className="text-[10px] text-[#089981] whitespace-nowrap ml-2">
                      Cash: ${paperCash.toFixed(2)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-[#8B95A5] block">Symbol</span>
                      <div className="bg-[#0C1017] border border-[#1B2230] px-2 py-1 font-bold text-[#E6EDF3]">
                        {activeStrategy.symbol}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-[#8B95A5] block">
                        Positionsgröße ($ USD)
                      </span>
                      <input
                        type="number"
                        min={10}
                        max={Math.max(100, Math.round(paperInitialBalance * 2))}
                        step={5}
                        value={orderSizeUsd}
                        onChange={(e) => setOrderSizeUsd(Number(e.target.value))}
                        className="w-full bg-[#0C1017] border border-[#1B2230] px-2 py-1 font-bold text-[#00E5FF]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isSubmittingOrder || paperOpenPositions.length >= 20}
                      onClick={() => handleExecutePaperOrder('buy')}
                      className="py-1.5 bg-[#089981] hover:bg-[#089981]/90 disabled:opacity-40 text-white font-bold uppercase text-[11px]"
                    >
                      BUY / LONG
                    </button>
                    <button
                      type="button"
                      disabled={isSubmittingOrder}
                      onClick={() => handleExecutePaperOrder('sell')}
                      className="py-1.5 bg-[#F23645] hover:bg-[#F23645]/90 disabled:opacity-40 text-white font-bold uppercase text-[11px]"
                    >
                      SELL / SHORT
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-[#1B2230]">
                    <span className="text-[10px] text-[#8B95A5]">
                      Slots: {paperOpenPositions.length} / 20
                    </span>
                    <button
                      type="button"
                      onClick={handleResetStrategyPaperBook}
                      className="text-[10px] text-[#00E5FF] hover:underline flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Book auf ${(activeStrategy.initialCapital || 100).toFixed(2)} Reset</span>
                    </button>
                  </div>
                </div>

                {/* Open Paper Positions Table */}
                <div className="md:col-span-2 bg-[#07090E] border border-[#1B2230] p-2.5 flex flex-col">
                  <div className="flex items-center justify-between border-b border-[#1B2230] pb-1 mb-1.5 gap-2">
                    <span className="text-[10px] font-bold text-[#E6EDF3] uppercase truncate">
                      AKTIVES PAPER BOOK: {activeStrategy.name} ({paperOpenPositions.length} / 20 MAX)
                    </span>
                    <span className="text-[10px] text-[#8B95A5] whitespace-nowrap">
                      {paperBridge?.lakeInfo?.backend === 'REDIS_OFFLINE' ? 'Redis nicht verbunden' : 'Redis'} ·{' '}
                      <span className="text-[#00E5FF]">
                        {paperBridge?.redisKey || `omega:paper_book:${activeStrategy.id}`}
                      </span>{' '}
                      · Basis: ${paperInitialBalance.toFixed(2)}
                    </span>
                  </div>

                  {paperOpenPositions.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center text-[#8B95A5] text-xs py-6 text-center">
                      Keine offenen Positionen im Paper Book "{activeStrategy.name}" (0 / 20 belegt · $
                      {paperCash.toFixed(2)} verfügbar).
                    </div>
                  ) : (
                    <div className="overflow-y-auto max-h-40">
                      <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                        <thead className="text-[9px] text-[#8B95A5] uppercase border-b border-[#1B2230]">
                          <tr>
                            <th className="py-1 px-1.5">ZEIT / TXID</th>
                            <th className="py-1 px-1.5">PAIR</th>
                            <th className="py-1 px-1.5">SIDE</th>
                            <th className="py-1 px-1.5 text-right">VOLUMEN (QTY / $)</th>
                            <th className="py-1 px-1.5 text-right">ENTRY / MARKT</th>
                            <th className="py-1 px-1.5 text-right">AUTO-SL / AUTO-TP</th>
                            <th className="py-1 px-1.5 text-right">UNREAL. PNL</th>
                            <th className="py-1 px-1.5 text-right">AKTION</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1B2230]/50">
                          {paperOpenPositions.map((pos, idx) => {
                            const qty = Number(pos.vol ?? pos.volume ?? 0);
                            const sideLabel = pos.side || (pos.type === 'sell' ? 'SHORT' : 'LONG');
                            const bracket = resolvePaperBracket(pos);
                            const timeLabel =
                              pos.opened_at_formatted ||
                              (pos.opened_at
                                ? new Date(pos.opened_at).toLocaleTimeString('de-DE', {
                                    hour12: false,
                                  })
                                : new Date().toLocaleTimeString('de-DE', { hour12: false }));
                            return (
                              <tr key={`${pos.pair}-${idx}`} className="hover:bg-[#111722]">
                                <td className="py-1 px-1.5 text-[10px] text-[#8B95A5]">
                                  <div>{timeLabel}</div>
                                  {pos.txid && (
                                    <div className="text-[8px] text-[#566173]">
                                      {pos.txid.slice(-8)}
                                    </div>
                                  )}
                                </td>
                                <td
                                  className="py-1 px-1.5 font-bold text-[#00E5FF] cursor-pointer hover:underline"
                                  onClick={() =>
                                    handleSymbolOrTimeframeChange(pos.pair, activeStrategy.timeframe)
                                  }
                                >
                                  {pos.pair}
                                </td>
                                <td className="py-1 px-1.5">
                                  <span
                                    className={`px-1 py-0.2 text-[9px] font-bold border ${
                                      sideLabel === 'LONG'
                                        ? 'border-[#089981]/50 bg-[#089981]/15 text-[#089981]'
                                        : 'border-[#F23645]/50 bg-[#F23645]/15 text-[#F23645]'
                                    }`}
                                  >
                                    {sideLabel}
                                  </span>
                                </td>
                                <td className="py-1 px-1.5 text-right">
                                  <span className="font-semibold text-[#E6EDF3]">{qty}</span>
                                  <span className="text-[9px] text-[#8B95A5] ml-1">
                                    (${(pos.cost || qty * pos.entry_price).toFixed(2)})
                                  </span>
                                </td>
                                <td className="py-1 px-1.5 text-right">
                                  <div className="text-[#E6EDF3]">${formatPrice(pos.entry_price)}</div>
                                  <div className="text-[10px] text-[#8B95A5]">
                                    Now: ${formatPrice(pos.current_price)}
                                  </div>
                                </td>
                                <td className="py-1 px-1.5 text-right text-[10px]">
                                  <div
                                    className={
                                      bracket.isBreakEven
                                        ? 'text-[#00E5FF] font-bold'
                                        : 'text-[#F59E0B]'
                                    }
                                  >
                                    SL: {bracket.stopLossPrice > 0 ? `$${formatPrice(bracket.stopLossPrice)}` : 'laut Skript'}
                                    {bracket.isBreakEven ? ' (BE)' : ''}
                                  </div>
                                  <div className="text-[#089981]">
                                    TP: {bracket.takeProfitPrice > 0 ? `$${formatPrice(bracket.takeProfitPrice)}` : 'laut Skript'}
                                  </div>
                                </td>
                                <td
                                  className={`py-1 px-1.5 text-right font-bold ${
                                    pos.unrealized_pnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                                  }`}
                                >
                                  {pos.unrealized_pnl >= 0 ? '+' : ''}${pos.unrealized_pnl.toFixed(2)}{' '}
                                  ({pos.unrealized_pnl >= 0 ? '+' : ''}
                                  {pos.unrealized_pnl_pct.toFixed(2)}%)
                                </td>
                                <td className="py-1 px-1.5 text-right">
                                  <div className="flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      disabled={bracket.isBreakEven}
                                      onClick={() => handleSetPaperBreakEven(pos)}
                                      title="Stop-Loss auf Einstiegskurs (Break-Even) nachziehen"
                                      className={`px-1.5 py-0.5 border text-[9px] font-bold uppercase whitespace-nowrap ${
                                        bracket.isBreakEven
                                          ? 'border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF] opacity-60'
                                          : 'border-[#00E5FF]/60 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/30 text-[#00E5FF]'
                                      }`}
                                    >
                                      {bracket.isBreakEven ? 'BE AKTIV' : 'SL → BE'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSubmittingOrder}
                                      onClick={() => handleClosePaperPosition(pos)}
                                      className="px-1.5 py-0.5 bg-[#F23645]/20 hover:bg-[#F23645]/40 border border-[#F23645]/60 text-[#F23645] text-[9px] font-bold uppercase whitespace-nowrap"
                                    >
                                      CLOSE
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
                )}
              </div>
            )}

            {/* TAB 4: PINE SCRIPT V6 EDITOR & ONE-CLICK COPY / .PINE EXPORT */}
            {bottomTab === 'PINE' && (
              <div className="flex-1 flex flex-col min-h-0 p-2.5 bg-[#07090E]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-mono text-[#8B95A5]">
                    TradingView Pine Script v6 · Synchronisiert mit "{activeStrategy.name}" (
                    {activeStrategy.symbol} · {activeStrategy.timeframe} · ${activeStrategy.initialCapital.toFixed(0)} Kapital · Max 20
                    Trades)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(editablePineScript);
                        arcadeSoundEngine.play('UI_FEEDBACK');
                        setPineCopied(true);
                        setTimeout(() => setPineCopied(false), 2000);
                      }}
                      className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#00E5FF] hover:border-[#00E5FF] flex items-center gap-1"
                    >
                      {pineCopied ? (
                        <Check className="w-3 h-3 text-[#089981]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{pineCopied ? 'KOPIERT' : 'CODE KOPIEREN'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        arcadeSoundEngine.play('UI_FEEDBACK');
                        exportPineScriptFile(
                          activeStrategy.name,
                          activeStrategy.symbol,
                          editablePineScript
                        );
                      }}
                      className="px-2 py-0.5 bg-[#A855F7]/20 border border-[#A855F7] text-[10px] font-mono text-[#A855F7] font-bold flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>.PINE DATEI SPEICHERN</span>
                    </button>
                  </div>
                </div>
                {pineControls}
                <textarea
                  aria-label="Pine Script v6 Code Editor"
                  value={editablePineScript}
                  onChange={(e) => setEditablePineScript(e.target.value)}
                  className="flex-1 w-full bg-[#0C1017] border border-[#1B2230] p-2.5 font-mono text-[11px] text-[#E6EDF3] focus:outline-none focus:border-[#A855F7] resize-none"
                />
              </div>
            )}
            </>
            )}
          </div>
        </main>

        {/* -----------------------------------------------------------------
            D. COLLAPSIBLE RIGHT SIDEBAR (295px): CHRONICLE & L2 BOOK (Default Closed)
           ----------------------------------------------------------------- */}
        {layoutPrefs.rightSidebarOpen && (
        <aside className="w-[295px] bg-[#0C1017] border-l border-[#1B2230] flex flex-col min-h-0 shrink-0">
          {/* Top Half: Chronicle of Events + Integrated Live Voice Commentator Desk */}
          <div className="flex-1 flex flex-col min-h-0 border-b border-[#1B2230]">
            <div className="px-2.5 py-1.5 bg-[#07090E] border-b border-[#1B2230] flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-[#00E5FF]" />
                <span className="text-[10px] font-bold tracking-wider uppercase text-[#E6EDF3]">
                  CHRONICLE OF EVENTS
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLayoutPrefs((p) => ({ ...p, rightSidebarOpen: false }))}
                title="Rechte Leiste einklappen"
                className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <MicroFrontendBoundary name="Live Commentator" compact>
              <LiveCommentatorDesk
                voiceSnap={voiceSnap}
                listenerSnap={listenerSnap}
                cmcData={cmcData}
                activeSymbol={activeStrategy.symbol}
                onOpenTeachModal={() => setIsVoiceTeachModalOpen(true)}
                onEnterFullscreenStream={() => setIsBroadcastFullscreen(true)}
              />
            </MicroFrontendBoundary>

            <div className="flex-1 overflow-y-auto divide-y divide-[#1B2230]/50 font-mono tabular-nums text-[10px]">
              {(screenerStatus?.chronicle || []).map((ev: ChronicleAnomalyEvent) => (
                <div
                  key={ev.id}
                  onClick={() =>
                    handleSymbolOrTimeframeChange(ev.symbol, activeStrategy.timeframe)
                  }
                  className="px-2.5 py-1.5 hover:bg-[#131924] cursor-pointer transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[#8B95A5]">{ev.timeFormatted}</span>
                      <span className="font-bold text-[#00E5FF]">{ev.symbol}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          voiceCommentatorService.enqueueChronicleEvent(ev, cmcData, true);
                        }}
                        title="Dieses Event jetzt vom Live-Kommentator vorlesen lassen"
                        className="p-0.5 text-[#8B95A5] hover:text-[#00E5FF]"
                      >
                        <Volume2 className="w-2.5 h-2.5" />
                      </button>
                      <span
                        className={`text-[8px] px-1 border ${PROVIDER_BADGE_STYLES[ev.provider]}`}
                      >
                        {ev.provider}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`mt-0.5 leading-tight ${
                      ev.severity === 'BULLISH'
                        ? 'text-[#089981]'
                        : ev.severity === 'BEARISH'
                        ? 'text-[#F23645]'
                        : ev.severity === 'WARNING'
                        ? 'text-[#F59E0B]'
                        : 'text-[#8B95A5]'
                    }`}
                  >
                    {ev.headline} — {ev.detail}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom Half: The Beam of Absorption & L2 Orderbook Depth */}
          <div className="h-[275px] flex flex-col bg-[#07090E] shrink-0">
            <div className="px-2.5 py-1.5 bg-[#0C1017] border-b border-[#1B2230] flex items-center justify-between">
              <span className="text-[10px] font-bold tracking-wider uppercase text-[#E6EDF3]">
                BEAM OF ABSORPTION · L2 BOOK
              </span>
              <span className="text-[9px] font-mono text-[#00E5FF]">
                {activeStrategy.symbol}
              </span>
            </div>

            {/* Horizontal Bid/Ask Absorption Beam */}
            <div className="px-2.5 py-2 border-b border-[#1B2230]">
              <div className="flex justify-between text-[10px] font-mono tabular-nums mb-1">
                <span className="text-[#089981] font-bold">
                  BID {orderbookDepth.bids.length ? `${orderbookDepth.bidAbsorptionPct}%` : '—'}
                </span>
                <span className="text-[#8B95A5] text-[9px]">ABSORPTION</span>
                <span className="text-[#F23645] font-bold">
                  {orderbookDepth.asks.length ? `${orderbookDepth.askAbsorptionPct}%` : '—'} ASK
                </span>
              </div>
              <div className="w-full h-2 bg-[#F23645]/40 flex overflow-hidden border border-[#1B2230]">
                <div
                  className="h-full bg-[#089981] transition-all duration-300"
                  style={{ width: `${orderbookDepth.bidAbsorptionPct}%` }}
                />
              </div>
            </div>

            {/* L2 Depth Ladder (Bids vs Asks) */}
            <div className="flex-1 overflow-y-auto px-2 py-1 grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[10px]">
              {/* Bids Column */}
              <div>
                <div className="flex justify-between text-[8px] text-[#8B95A5] uppercase border-b border-[#1B2230] pb-0.5 mb-0.5">
                  <span>BID PREIS</span>
                  <span>VOL</span>
                </div>
                {orderbookDepth.bids.map((b, i) => (
                  <div key={i} className="relative flex justify-between py-0.5">
                    <div
                      className="absolute inset-y-0 right-0 bg-[#089981]/15 pointer-events-none"
                      style={{
                        width: `${Math.min(100, (b.total / orderbookDepth.totalBidVol) * 100)}%`,
                      }}
                    />
                    <span className="text-[#089981] relative z-10">{formatPrice(b.price)}</span>
                    <span className="text-[#E6EDF3] relative z-10">{b.size.toFixed(2)}</span>
                  </div>
                ))}
              </div>

              {/* Asks Column */}
              <div>
                <div className="flex justify-between text-[8px] text-[#8B95A5] uppercase border-b border-[#1B2230] pb-0.5 mb-0.5">
                  <span>ASK PREIS</span>
                  <span>VOL</span>
                </div>
                {orderbookDepth.asks.map((a, i) => (
                  <div key={i} className="relative flex justify-between py-0.5">
                    <div
                      className="absolute inset-y-0 left-0 bg-[#F23645]/15 pointer-events-none"
                      style={{
                        width: `${Math.min(100, (a.total / orderbookDepth.totalAskVol) * 100)}%`,
                      }}
                    />
                    <span className="text-[#F23645] relative z-10">{formatPrice(a.price)}</span>
                    <span className="text-[#E6EDF3] relative z-10">{a.size.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>
        )}
      </div>

      {/* Collapsible Diagnostics, 24/7 Memory Watchdog & 8-Provider Cascade Drawer */}
      {isDiagnosticsOpen && (
        <MicroFrontendBoundary name="Diagnostics Drawer" compact>
          <TerminalDiagnosticsDrawer
            isOpen={isDiagnosticsOpen}
            onClose={() => setIsDiagnosticsOpen(false)}
            activeProvider={activeProvider}
            dataSource={customCsvCandles ? 'LIVE' : chartDataSource}
            isSynthetic={customCsvCandles ? false : chartIsSynthetic}
            cascadeTrace={cascadeTrace}
            screenerStatus={screenerStatus}
            backtestResult={backtestResult}
            wsConnected={wsConnected}
            systemLogs={systemLogs}
            memoryTelemetry={memoryTelemetry}
            onTriggerGcSweep={handleTriggerGcSweep}
          />
        </MicroFrontendBoundary>
      )}

      {/* Separate Strategy & Prop Paper Ledgers Drawer */}
      {isPaperLedgersOpen && (
        <MicroFrontendBoundary name="Paper Ledgers" compact>
          <PaperLedgersDrawer
            isOpen={isPaperLedgersOpen}
            onClose={() => setIsPaperLedgersOpen(false)}
            activeStrategyId={activeStrategy.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default'}
            onSelectStrategyLedger={(sid) => {
              const found = strategies.find(
                (s) =>
                  s.id === sid ||
                  (s.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default') === sid
              );
              if (found) {
                selectStrategy(found);
                arcadeSoundEngine.play('UI_FEEDBACK');
                setStatusNotice(`Paper Ledger gewechselt auf "${found.name}".`);
                setTimeout(() => setStatusNotice(null), 3000);
              }
            }}
            onResetStrategyLedger={async (sid, cap) => {
              const resetCap = cap >= 10 ? cap : 100;
              await paperReset(resetCap, sid);
              const sanitizedActive =
                activeStrategy.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
              if (sid === activeStrategy.id || sid === sanitizedActive) {
                const updatedBridge = await fetchPaperBridgeStatus(activeStrategy.id, resetCap).catch(
                  () => null
                );
                if (updatedBridge) setPaperBridge(updatedBridge);
                setPaperBrackets((prev) => {
                  const next: Record<string, PaperBookBracketDto> = {};
                  const prefix = `${sid}::`;
                  for (const k of Object.keys(prev)) {
                    if (!k.startsWith(prefix)) next[k] = prev[k];
                  }
                  return next;
                });
              }
              arcadeSoundEngine.play('UI_FEEDBACK');
              appendLog(`Paper Book (${sid}) auf $${resetCap.toFixed(2)} zurückgesetzt.`);
            }}
            onOpenPropArena={() => setWorkspaceMode('PROP_FIRM')}
          />
        </MicroFrontendBoundary>
      )}

      {/* Google Drive Blueprint Modal */}
      {isDriveModalOpen && (
        <MicroFrontendBoundary name="Google Drive" compact>
          <DriveBlueprintModal
            isOpen={isDriveModalOpen}
            onClose={() => setIsDriveModalOpen(false)}
            user={driveUser}
            onSignIn={handleDriveSignIn}
            onSignOut={handleDriveSignOut}
            onSearch={handleDriveSearch}
            driveFiles={driveFiles}
            isLoading={isDriveLoading}
            error={driveError}
            onSelectFile={handleDriveSelectFile}
          />
        </MicroFrontendBoundary>
      )}

      {/* Unified OAuth 2.0 API Integrations Modal */}
      {isOAuthModalOpen && (
        <MicroFrontendBoundary name="OAuth Integrationen" compact>
          <OAuthIntegrationsModal
            isOpen={isOAuthModalOpen}
            onClose={() => setIsOAuthModalOpen(false)}
            driveConnected={Boolean(driveUser && getAccessToken())}
            onOpenDriveModal={() => setIsDriveModalOpen(true)}
          />
        </MicroFrontendBoundary>
      )}

      {/* Fullscreen YouTube Live Commentator Stream (Zero Backtest / Paper Views) */}
      {isBroadcastFullscreen && (
        <MicroFrontendBoundary name="Broadcast Studio">
          <BroadcastStreamFullscreen
            isOpen={isBroadcastFullscreen}
            onExit={() => setIsBroadcastFullscreen(false)}
            symbol={activeStrategy.symbol}
            timeframe={activeStrategy.timeframe}
            provider={activeProvider}
            dataSource={customCsvCandles ? 'LIVE' : chartDataSource}
            isSynthetic={customCsvCandles ? false : chartIsSynthetic}
            candles={candles}
            fastEmaPeriod={activeStrategy.advanced.fastPeriod}
            slowEmaPeriod={activeStrategy.advanced.slowPeriod}
            liveOrderbook={chartLiveOrderbook}
            screenerStatus={screenerStatus}
            cmcData={cmcData}
            newsData={newsData}
            pionexData={pionexData}
            backtestResult={backtestResult}
            activeStrategy={activeStrategy}
            savedStrategies={strategies}
            voiceSnap={voiceSnap}
            listenerSnap={listenerSnap}
            onSelectSymbol={(sym) =>
              void handleSymbolOrTimeframeChange(sym, activeStrategyRef.current.timeframe, {
                silent: true,
                forceRestart: true,
              })
            }
            onOpenTeachModal={() => setIsVoiceTeachModalOpen(true)}
            dualLoopState={dualLoopState}
            isRunningDebate={isRunningDebate}
            isRunningHindsight={isRunningHindsight}
            dualLoopError={dualLoopError}
            onRunDebateNow={(sym, headline) =>
              void handleRunDualLoopDebate('MANUAL', headline, sym)
            }
            onRunHindsightNow={(sym) => void handleRunHindsightAudit(sym)}
            onToggleRuleArmed={(id, armed) => void handleToggleRuleArmed(id, armed)}
            onDeleteRule={(id) => void handleDeleteRule(id)}
            onUpdateDualLoopConfig={(patch) => void handleUpdateDualLoopConfig(patch)}
          />
        </MicroFrontendBoundary>
      )}

      {/* Teachable Voice Commands & Custom Event Audio Clips Modal */}
      {isVoiceTeachModalOpen && (
        <MicroFrontendBoundary name="Voice Commands" compact>
          <VoiceTeachModal
            isOpen={isVoiceTeachModalOpen}
            onClose={() => setIsVoiceTeachModalOpen(false)}
            commands={voiceCommands}
            onCommandsChange={setVoiceCommands}
            onExecuteCommandTest={executeVoiceCommandAction}
          />
        </MicroFrontendBoundary>
      )}

      {/* Dedicated Fullscreen Backtest & Strategy Studio Window */}
      {workspaceMode === 'BACKTEST' && (
        <MicroFrontendBoundary name="Backtest Studio">
          <BacktestStudioWindow
            isOpen={workspaceMode === 'BACKTEST'}
            onClose={() => setWorkspaceMode('TERMINAL')}
            onOpenOptimizer={() => setWorkspaceMode('OPTIMIZER')}
            onOpenPaperLedgers={() => setIsPaperLedgersOpen(true)}
            strategies={strategies}
            activeStrategy={activeStrategy}
            backtestResult={backtestResult}
            candles={candles}
            activeProvider={activeProvider}
            dataSource={customCsvCandles ? 'LIVE' : chartDataSource}
            isSynthetic={customCsvCandles ? false : chartIsSynthetic}
            paperCash={paperCash}
            paperInitialBalance={paperInitialBalance}
            paperNav={paperNav}
            openPaperPositions={chartOpenPaperPositions}
            liveOrderbook={chartLiveOrderbook}
            isJobRunning={isJobRunning}
            jobStageLabel={jobStageLabel}
            validationError={validationError}
            customCsvCandles={customCsvCandles}
            editablePineScript={editablePineScript}
            onChangeEditablePineScript={setEditablePineScript}
            pineControls={pineControls}
            onOpenPineLibraryFile={handleOpenPineLibraryFile}
            onImportPineLibraryFiles={handleImportPineLibraryFiles}
            onSelectStrategy={(strat) => selectStrategy(strat, { preserveChartMarket: true })}
            onUpdateStrategy={setActiveStrategy}
            onCreateNewStrategy={handleCreateNewStrategy}
            onSaveStrategy={handleSaveStrategy}
            onDeleteStrategy={handleDeleteStrategy}
            onImportStrategyJson={handleImportJsonFile}
            onApplyCapitalToBook={handleApplyCapitalToBook}
            onRunBacktest={(strat) => void handleRunBacktest(strat)}
            onCancelJob={handleCancelJob}
            onSetCustomCsvCandles={setCustomCsvCandles}
            onCsvError={(msg) => setErrorBanner(msg)}
            executionEnvironment={executionEnvironment}
            onChangeExecutionEnvironment={(env) => {
              setExecutionEnvironment(env);
              arcadeSoundEngine.play(env === 'LIVE_ARMED' ? 'CRITICAL_ALARM' : 'UI_FEEDBACK');
              appendLog(
                env === 'LIVE_ARMED'
                  ? 'WARNUNG: Modus auf LIVE EXECUTION geschaltet (M8 Gate aktiv).'
                  : `Modus gewechselt auf PAPER BOOK ("${activeStrategy.name}" · $${paperInitialBalance.toFixed(2)}).`
              );
            }}
            orderSizeUsd={orderSizeUsd}
            onChangeOrderSizeUsd={setOrderSizeUsd}
            isSubmittingOrder={isSubmittingOrder}
            allPaperPositions={studioPaperPositions}
            backtestActivePeak={backtestActivePeak}
            paperBooksCount={paperBridge?.lakeInfo?.booksCount || 1}
            paperRedisKey={paperBridge?.redisKey}
            onExecutePaperOrder={(side, pair, amountUsd, limitPrice) =>
              void handleExecutePaperOrder(side, pair, amountUsd, limitPrice)
            }
            onClosePaperPosition={(pair) => {
              const found = paperOpenPositions.find((p) => p.pair === pair);
              if (found) handleClosePaperPosition(found);
            }}
            onResetPaperBook={handleResetStrategyPaperBook}
            onSetPaperBreakEvenByPair={(pair) => {
              const found = paperOpenPositions.find(
                (p) => (p.pair || '').toUpperCase() === pair.toUpperCase()
              );
              if (found) handleSetPaperBreakEven(found);
            }}
            onSelectSymbol={(sym) => {
              void handleSymbolOrTimeframeChange(sym, activeStrategyRef.current.timeframe, {
                forceRestart: true,
              });
            }}
            onSelectTimeframe={(tf) => {
              void handleSymbolOrTimeframeChange(activeStrategyRef.current.symbol, tf, {
                forceRestart: true,
              });
            }}
            screenerStatus={screenerStatus}
            pionexData={pionexData}
            cmcData={cmcData}
            onEmergencyFlattenAll={handleEmergencyFlattenAll}
            onOpenPropFirm={() => setWorkspaceMode('PROP_FIRM')}
            onOpenStream={() => setWorkspaceMode('LIVESTREAM')}
          />
        </MicroFrontendBoundary>
      )}

      {/* Dedicated Fullscreen Prop Firm Challenge Arena Window */}
      {workspaceMode === 'PROP_FIRM' && (
        <MicroFrontendBoundary name="Prop Firm Studio">
          <PropFirmStudioWindow
            isOpen={workspaceMode === 'PROP_FIRM'}
            onClose={() => setWorkspaceMode('TERMINAL')}
            onOpenBacktest={() => setWorkspaceMode('BACKTEST')}
            onRunBacktest={() => void handleRunBacktest(activeStrategy)}
            isJobRunning={isJobRunning}
            onOpenOptimizer={() => setWorkspaceMode('OPTIMIZER')}
            onOpenStream={() => setWorkspaceMode('LIVESTREAM')}
            backtestResult={backtestResult}
            activeStrategy={activeStrategy}
            savedStrategies={strategies}
            activeSymbol={activeStrategy.symbol}
            activeTimeframe={activeStrategy.timeframe}
            dataSource={customCsvCandles ? 'LIVE' : chartDataSource}
            isSynthetic={customCsvCandles ? false : chartIsSynthetic}
            onVoiceBriefing={(firmName, challengeName, passPct, optRisk, evUsd) => {
              voiceCommentatorService.announcePropFirmBriefing(
                firmName,
                challengeName,
                passPct,
                optRisk,
                evUsd
              );
            }}
          />
        </MicroFrontendBoundary>
      )}

      {/* Dedicated Fullscreen Optimizer & 6-Panel Benchmark Lab Window */}
      {workspaceMode === 'OPTIMIZER' && (
        <MicroFrontendBoundary name="Optimizer Lab">
          <OptimizerBenchmarkWindow
            isOpen={workspaceMode === 'OPTIMIZER'}
            onClose={() => setWorkspaceMode('TERMINAL')}
            onOpenBacktestStudio={() => setWorkspaceMode('BACKTEST')}
            onOpenPropFirm={() => setWorkspaceMode('PROP_FIRM')}
            onOpenStream={() => setWorkspaceMode('LIVESTREAM')}
            activeStrategy={activeStrategy}
            candles={candles}
            activeProvider={activeProvider}
            dataSource={customCsvCandles ? 'LIVE' : chartDataSource}
            isSynthetic={customCsvCandles ? false : chartIsSynthetic}
            customCsvCandles={customCsvCandles}
            onSetCustomCsvCandles={setCustomCsvCandles}
            onApplyOptimizedStrategy={handleApplyOptimizedStrategy}
            pineInputs={backtestResult?.strategyId === activeStrategy.id ? backtestResult.pine?.inputs : undefined}
            isPineLive={Boolean(pineLive?.running)}
            onApplyPineInputs={(inputs) => {
              applyPineSource(activeStrategy.pineSource, inputs);
              setStatusNotice('Eingaben übernommen. Backtest läuft mit den neuen Werten.');
            }}
          />
        </MicroFrontendBoundary>
      )}

      {/* Visual Futures Strategy Builder Modal (strictly isolated from Livestream & active Paper/Live orders) */}
      {isStrategyBuilderOpen && workspaceMode !== 'LIVESTREAM' && (
        <MicroFrontendBoundary name="Strategie-Builder">
          <VisualStrategyBuilderModal
            isOpen={isStrategyBuilderOpen}
            onClose={() => setIsStrategyBuilderOpen(false)}
            symbol={activeStrategy.symbol}
            timeframe={activeStrategy.timeframe}
            candles={candles}
            dataOrigin={
              customCsvCandles
                ? `CSV (${customCsvCandles.fileName})`
                : `${activeProvider} · ${chartDataSource}`
            }
            baseStrategy={activeStrategy}
            initialSeed={strategyBuilderSeed}
            onSaveStrategy={handleSaveBuilderStrategy}
            onOpenInBacktestStudio={handleOpenBuilderInBacktest}
          />
        </MicroFrontendBoundary>
      )}
      {/* Pionex Direct Order Confirmation & Dry-Run Modal */}
      <PionexOrderConfirmModal
        isOpen={Boolean(pionexOrderDraft)}
        draft={pionexOrderDraft}
        referencePrice={
          chartLiveOrderbook?.lastPrice ??
          wsMarkets[pionexOrderDraft?.symbol || activeStrategy.symbol]?.lastPrice ??
          candles[candles.length - 1]?.close ??
          null
        }
        ownerToken={pionexOwnerToken}
        status={pionexExecutionStatus}
        onClose={() => setPionexOrderDraft(null)}
        onOrderComplete={(res, nextStatus) => {
          if (nextStatus) setPionexExecutionStatus(nextStatus);
          if (res.accepted) {
            arcadeSoundEngine.play('ORDER_FILL');
            setStatusNotice(res.message);
            appendLog(`Pionex LIVE: ${res.message}`);
            setTimeout(() => setStatusNotice(null), 4500);
          } else {
            arcadeSoundEngine.play('WARNING_MEME');
            setErrorBanner(res.message);
          }
        }}
      />
    </div>
  );
}

export default App;
