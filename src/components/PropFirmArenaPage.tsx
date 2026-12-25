import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  StepForward,
  Download,
  Volume2,
  ShieldCheck,
  AlertTriangle,
  Shuffle,
  Save,
  Check,
  Trash2,
  Rocket,
  Activity,
  XCircle,
  CheckCircle2,
  ArrowUpRight,
  ArrowDownRight,
  RefreshCw,
  Plus,
  Lock,
  Unlock,
  Link2,
  ShieldAlert,
  Cpu,
  LogOut,
  Zap,
} from 'lucide-react';
import {
  BacktestResult,
  CtraderEnvironment,
  CtraderExecutionMode,
  CtraderPropStatusPayload,
  LivePaperChallengeSession,
  PropFirmAutotestBatchResult,
  PropFirmAutotestRunSummary,
  PropFirmDrawdownMode,
  PropFirmEvaluationModel,
  PropFirmExecutionBroker,
  PropFirmFrictionConfig,
  PropFirmLiveAttempt,
  PropFirmPersistentState,
  PropFirmPreset,
  PropFirmSimulationResult,
  PropFirmStrategySnapshot,
  PropFirmValidationStatus,
  StrategyDefinition,
  TimeframeId,
  VerifiedPropFirmSetup,
} from '../types/terminal';
import {
  DEFAULT_PROP_FIRM_FRICTION,
  PROP_FIRM_PRESETS,
  createInitialLiveAttempt,
  evaluatePropFirmSanityChecks,
  extractOosStrategyStats,
  runPropFirmAutotestBatchAsync,
  runPropFirmMonteCarlo,
  sanitizePropFirmPreset,
  stepLiveAttemptOneDay,
} from '../engine/propFirmSimulator';
import {
  bindCtraderChallengeApi,
  closeCtraderPositionApi,
  closeLivePaperPositionApi,
  controlLivePaperChallengeApi,
  fetchCtraderPropStatusApi,
  fetchPropFirmState,
  flattenAllCtraderApi,
  getCtraderAuthUrlApi,
  logoutCtraderApi,
  openManualLivePaperOrderApi,
  persistVerifiedPropFirmSetup,
  placeManualCtraderOrderApi,
  removeVerifiedPropFirmSetup,
  selectCtraderAccountApi,
  setCtraderEnvApi,
  startLivePaperChallengeApi,
  syncCtraderChallengeApi,
  tickLivePaperChallengeApi,
  toggleCtraderArmApi,
} from '../services/propFirmClient';

interface PropFirmArenaPageProps {
  backtestResult: BacktestResult | null;
  activeStrategy?: StrategyDefinition | null;
  savedStrategies?: StrategyDefinition[];
  activeSymbol: string;
  activeTimeframe: string;
  dataSource?: import('../types/terminal').DataSourceQuality;
  isSynthetic?: boolean;
  onVoiceBriefing: (
    firmName: string,
    challengeName: string,
    passPct: number,
    optimalRiskPct: number,
    expectedEvUsd: number
  ) => void;
}

const PROP_FIRM_STORAGE_KEY = 'omega_prop_firm_arena_settings_v1';

interface SavedPropFirmSettings {
  selectedPresetId: string;
  customPreset: PropFirmPreset;
  winRatePct: number;
  avgWinR: number;
  avgLossR: number;
  riskPerTradePct: number;
  tradesPerDay: number;
  numPaths: number;
  mcSeed: number;
  outerRunsN?: number;
  friction?: PropFirmFrictionConfig;
  statsSourceLabel: string;
}

function loadSavedPropFirmSettings(): SavedPropFirmSettings | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PROP_FIRM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.customPreset) return null;
    return {
      ...(parsed as SavedPropFirmSettings),
      customPreset: sanitizePropFirmPreset(parsed.customPreset as PropFirmPreset),
    };
  } catch {
    return null;
  }
}

type ArenaTab = 'AUTOTEST' | 'VERIFIED_SETUPS' | 'LIVE_COCKPIT' | 'CTRADER_LIVE';
type ChartTab = 'PATHS' | 'RISK_SWEEP' | 'SANDBOX';
type FeeTierFilter = 'ALL' | 'MICRO' | 'STARTER' | 'STANDARD';
type CategoryFilter = 'ALL' | 'CFD' | 'FUTURES' | 'CRYPTO';

const FEE_TIER_OPTIONS: Array<{ id: FeeTierFilter; label: string }> = [
  { id: 'ALL', label: 'ALLE' },
  { id: 'MICRO', label: '$1–$15' },
  { id: 'STARTER', label: '$20–$100' },
  { id: 'STANDARD', label: '$100–$500' },
];

const CATEGORY_OPTIONS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'ALL', label: 'ALLE' },
  { id: 'CFD', label: 'CFD' },
  { id: 'FUTURES', label: 'FUTURES' },
  { id: 'CRYPTO', label: 'CRYPTO' },
];

const OUTER_RUN_PRESETS = [10, 30, 50, 100, 500, 1000];

function matchesFeeTier(feeUsd: number, tier: FeeTierFilter): boolean {
  if (tier === 'ALL') return true;
  if (tier === 'MICRO') return feeUsd <= 15;
  if (tier === 'STARTER') return feeUsd > 15 && feeUsd <= 100;
  return feeUsd > 100 && feeUsd <= 500;
}

function formatKSize(usd: number): string {
  if (usd < 1000) return `$${usd}`;
  const k = usd / 1000;
  return Number.isInteger(k) ? `$${k}K` : `$${k.toFixed(1)}K`;
}

function evalModelLabel(model?: PropFirmEvaluationModel, phase2Pct = 0, activationFee = 0): string {
  const m =
    model ||
    (activationFee > 0 ? 'PAY_AFTER_PASS' : phase2Pct > 0 ? '2_STEP' : '1_STEP');
  if (m === 'INSTANT') return 'Instant';
  if (m === 'PAY_AFTER_PASS') return 'Pay-After-Pass';
  return m === '2_STEP' ? '2-Step' : '1-Step';
}

function validationStatusText(status: PropFirmValidationStatus): {
  label: string;
  colorClass: string;
  bgClass: string;
} {
  if (status === 'VALIDIERT_ROBUST') {
    return {
      label: 'VALIDIERT / ROBUST',
      colorClass: 'text-[#089981]',
      bgClass: 'border-[#089981]/60 bg-[#089981]/10',
    };
  }
  if (status === 'HOHES_RISIKO') {
    return {
      label: 'HOHES RISIKO',
      colorClass: 'text-[#F59E0B]',
      bgClass: 'border-[#F59E0B]/60 bg-[#F59E0B]/10',
    };
  }
  return {
    label: 'NICHT BESTANDEN',
    colorClass: 'text-[#F23645]',
    bgClass: 'border-[#F23645]/60 bg-[#F23645]/10',
  };
}

function liveStatusMeta(status: LivePaperChallengeSession['status']): {
  label: string;
  colorClass: string;
} {
  switch (status) {
    case 'ACTIVE':
      return { label: 'AKTIV · LIVE-OHLC', colorClass: 'text-[#089981]' };
    case 'PAUSED':
      return { label: 'PAUSIERT', colorClass: 'text-[#F59E0B]' };
    case 'PASSED_FUNDED':
      return { label: 'BESTANDEN · FUNDED', colorClass: 'text-[#089981]' };
    case 'FAILED_DAILY_LOSS':
      return { label: 'GESCHEITERT · DAILY LOSS', colorClass: 'text-[#F23645]' };
    case 'FAILED_MAX_DRAWDOWN':
      return { label: 'GESCHEITERT · MAX DRAWDOWN', colorClass: 'text-[#F23645]' };
    default:
      return { label: 'ABGELAUFEN · TIMEOUT', colorClass: 'text-[#F59E0B]' };
  }
}

export const PropFirmArenaPage: React.FC<PropFirmArenaPageProps> = ({
  backtestResult,
  activeStrategy,
  savedStrategies = [],
  activeSymbol,
  activeTimeframe,
  dataSource,
  isSynthetic,
  onVoiceBriefing,
}) => {
  const [initialSaved] = useState<SavedPropFirmSettings | null>(() =>
    loadSavedPropFirmSettings()
  );

  // Active workspace tab
  const [arenaTab, setArenaTab] = useState<ArenaTab>('AUTOTEST');
  const [chartTab, setChartTab] = useState<ChartTab>('PATHS');

  // Preset catalog & filters
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    initialSaved?.selectedPresetId &&
      PROP_FIRM_PRESETS.some((p) => p.id === initialSaved.selectedPresetId)
      ? initialSaved.selectedPresetId
      : PROP_FIRM_PRESETS[0].id
  );
  const [customPreset, setCustomPreset] = useState<PropFirmPreset>(
    initialSaved?.customPreset || PROP_FIRM_PRESETS[0]
  );
  const [feeTierFilter, setFeeTierFilter] = useState<FeeTierFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [firmFilter, setFirmFilter] = useState<string>('ALL');
  const [presetSearch, setPresetSearch] = useState<string>('');
  const [executionBroker, setExecutionBroker] = useState<PropFirmExecutionBroker>('PAPER_SIMULATOR');

  // Strategy parameters + realism friction
  const [winRatePct, setWinRatePct] = useState<number>(initialSaved?.winRatePct ?? 48.0);
  const [avgWinR, setAvgWinR] = useState<number>(initialSaved?.avgWinR ?? 1.8);
  const [avgLossR, setAvgLossR] = useState<number>(initialSaved?.avgLossR ?? 1.0);
  const [riskPerTradePct, setRiskPerTradePct] = useState<number>(
    initialSaved?.riskPerTradePct ?? 0.75
  );
  const [tradesPerDay, setTradesPerDay] = useState<number>(initialSaved?.tradesPerDay ?? 3.0);
  const [numPaths, setNumPaths] = useState<number>(initialSaved?.numPaths ?? 1000);
  const [outerRunsN, setOuterRunsN] = useState<number>(initialSaved?.outerRunsN ?? 100);
  const [mcSeed, setMcSeed] = useState<number>(initialSaved?.mcSeed ?? 2026);
  const [statsSourceLabel, setStatsSourceLabel] = useState<string>(
    initialSaved?.statsSourceLabel || 'Manuelle Studio-Parameter'
  );
  const [friction, setFriction] = useState<PropFirmFrictionConfig>(
    initialSaved?.friction || DEFAULT_PROP_FIRM_FRICTION
  );

  const [savedNotice, setSavedNotice] = useState<boolean>(false);
  const savedTimerRef = useRef<number | null>(null);

  // Configurable Autotest batch execution state
  const [autotestResult, setAutotestResult] = useState<PropFirmAutotestBatchResult | null>(null);
  const [isAutotestRunning, setIsAutotestRunning] = useState<boolean>(false);
  const [autotestProgress, setAutotestProgress] = useState<{
    pct: number;
    completed: number;
    total: number;
  }>({ pct: 0, completed: 0, total: 0 });
  const [autotestError, setAutotestError] = useState<string | null>(null);
  const [inspectedRunIdx, setInspectedRunIdx] = useState<number | null>(null);
  const [runOutcomeFilter, setRunOutcomeFilter] = useState<'ALL' | 'PASSED' | 'FAILED'>('ALL');
  const autotestAbortRef = useRef<AbortController | null>(null);

  // Persistent Server & Local Store State (Verified Setups + Multi-Session Live-Paper Cockpit)
  const [persistentState, setPersistentState] = useState<PropFirmPersistentState>({
    setups: [],
    liveSessions: [],
    activeLive: null,
    history: [],
    maxConcurrentLiveSessions: 10,
  });
  const [focusedSessionId, setFocusedSessionId] = useState<string | null>(null);
  const [isLaunchPanelOpen, setIsLaunchPanelOpen] = useState<boolean>(false);
  const [launchPresetId, setLaunchPresetId] = useState<string>('CURRENT_SIDEBAR');
  const [launchStrategySource, setLaunchStrategySource] = useState<string>('CURRENT_SIDEBAR');
  const [launchSymbol, setLaunchSymbol] = useState<string>(activeSymbol || 'BTC/USD');
  const [launchTimeframe, setLaunchTimeframe] = useState<PropFirmStrategySnapshot['timeframe']>(
    (activeTimeframe as PropFirmStrategySnapshot['timeframe']) || '15m'
  );
  const [launchRiskPct, setLaunchRiskPct] = useState<number>(initialSaved?.riskPerTradePct ?? 0.75);
  const [launchAutoTrade, setLaunchAutoTrade] = useState<boolean>(true);
  const [setupSaveNotice, setSetupSaveNotice] = useState<string | null>(null);
  const [setupSearch, setSetupSearch] = useState<string>('');
  const [compareSetupIds, setCompareSetupIds] = useState<string[]>([]);
  const [liveActionBusy, setLiveActionBusy] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [manualRiskPct, setManualRiskPct] = useState<number>(0.75);

  // Spotware cTrader Open API v2.0 Dedicated Live Prop Challenge State (Isolated & Priority)
  const [ctraderStatus, setCtraderStatus] = useState<CtraderPropStatusPayload | null>(null);
  const [ctraderBusy, setCtraderBusy] = useState<boolean>(false);
  const [ctraderError, setCtraderError] = useState<string | null>(null);
  const [ctPresetId, setCtPresetId] = useState<string>('upcomers-thunderbolt-50k');
  const [ctPhase, setCtPhase] = useState<1 | 2 | 3>(1);
  const [ctStrategySource, setCtStrategySource] = useState<string>('CURRENT_SIDEBAR');
  const [ctSymbol, setCtSymbol] = useState<string>('EUR/USD');
  const [ctTimeframe, setCtTimeframe] = useState<TimeframeId>(
    (activeTimeframe as TimeframeId) || '15m'
  );
  const [ctRiskPct, setCtRiskPct] = useState<number>(0.5);
  const [ctMaxPositions, setCtMaxPositions] = useState<number>(2);
  const [ctDailyStopPct, setCtDailyStopPct] = useState<number>(80);
  const [ctMaxDdStopPct, setCtMaxDdStopPct] = useState<number>(85);
  const [ctManualRiskPct, setCtManualRiskPct] = useState<number>(0.5);
  const [ctArmConfirmOpen, setCtArmConfirmOpen] = useState<boolean>(false);

  // Quick interactive sandbox attempt (non-server preview)
  const [liveAttempt, setLiveAttempt] = useState<PropFirmLiveAttempt>(() =>
    createInitialLiveAttempt(initialSaved?.customPreset || PROP_FIRM_PRESETS[0], 4201)
  );
  const [isAutoStepping, setIsAutoStepping] = useState<boolean>(false);
  const [hoveredTradeIdx, setHoveredTradeIdx] = useState<number | null>(null);

  const refreshPersistentState = useCallback(async () => {
    const next = await fetchPropFirmState();
    setPersistentState(next);
  }, []);

  const refreshCtraderStatus = useCallback(async () => {
    try {
      const st = await fetchCtraderPropStatusApi();
      setCtraderStatus(st);
    } catch {
      // Ignore silent polling errors on early boot
    }
  }, []);

  useEffect(() => {
    void refreshPersistentState();
    void refreshCtraderStatus();
  }, [refreshPersistentState, refreshCtraderStatus]);

  // Hydrate cTrader binding inputs on initial load if server has saved binding
  const ctHydratedRef = useRef<boolean>(false);
  useEffect(() => {
    if (ctHydratedRef.current || !ctraderStatus?.binding) return;
    ctHydratedRef.current = true;
    const b = ctraderStatus.binding;
    if (PROP_FIRM_PRESETS.some((p) => p.id === b.preset.id)) {
      setCtPresetId(b.preset.id);
    }
    setCtPhase(b.phase);
    setCtSymbol(b.symbol);
    setCtTimeframe(b.timeframe);
    setCtRiskPct(b.riskPerTradePct);
    setCtMaxPositions(b.maxConcurrentPositions);
    setCtDailyStopPct(b.safetyDailyStopPct);
    setCtMaxDdStopPct(b.safetyMaxDdStopPct);
  }, [ctraderStatus?.binding]);

  const hasAnyActiveLiveSession = persistentState.liveSessions.some((s) => s.status === 'ACTIVE');

  // Poll live paper cockpit & active challenges every 3 seconds when cockpit tab or any active session runs
  useEffect(() => {
    const shouldPoll = arenaTab === 'LIVE_COCKPIT' || hasAnyActiveLiveSession;
    if (!shouldPoll) return;
    const timer = window.setInterval(() => {
      void refreshPersistentState();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [arenaTab, hasAnyActiveLiveSession, refreshPersistentState]);

  // Poll dedicated cTrader Challenge Metrics when tab active or OAuth session connected
  useEffect(() => {
    const shouldPoll = arenaTab === 'CTRADER_LIVE' || Boolean(ctraderStatus?.oauthAuthorized);
    if (!shouldPoll) return;
    const timer = window.setInterval(() => {
      void refreshCtraderStatus();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [arenaTab, ctraderStatus?.oauthAuthorized, refreshCtraderStatus]);

  // Keep focusedSessionId valid when sessions are added, removed, or polled
  useEffect(() => {
    const sessions = persistentState.liveSessions;
    if (sessions.length === 0) {
      if (focusedSessionId !== null) setFocusedSessionId(null);
      return;
    }
    if (!focusedSessionId || !sessions.some((s) => s.id === focusedSessionId)) {
      setFocusedSessionId(sessions[0].id);
    }
  }, [persistentState.liveSessions, focusedSessionId]);

  const availableFirms = useMemo(() => {
    const names = new Set<string>();
    for (const p of PROP_FIRM_PRESETS) {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) continue;
      if (!matchesFeeTier(p.feeUsd, feeTierFilter)) continue;
      names.add(p.firmName);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [categoryFilter, feeTierFilter]);

  const filteredPresets = useMemo(() => {
    const q = presetSearch.trim().toLowerCase();
    return PROP_FIRM_PRESETS.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (!matchesFeeTier(p.feeUsd, feeTierFilter)) return false;
      if (firmFilter !== 'ALL' && p.firmName !== firmFilter) return false;
      if (q) {
        const hay = [
          p.firmName,
          p.challengeName,
          p.ruleHighlights || '',
          ...(p.aliases || []),
          ...(p.supportedBrokers || []),
          formatKSize(p.accountSizeUsd),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, feeTierFilter, firmFilter, presetSearch]);

  useEffect(() => {
    if (firmFilter !== 'ALL' && !availableFirms.includes(firmFilter)) {
      setFirmFilter('ALL');
    }
  }, [availableFirms, firmFilter]);

  useEffect(() => {
    if (
      filteredPresets.length > 0 &&
      !filteredPresets.some((p) => p.id === selectedPresetId)
    ) {
      const first = filteredPresets[0];
      setSelectedPresetId(first.id);
      setCustomPreset({ ...first });
    }
  }, [filteredPresets, selectedPresetId]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      autotestAbortRef.current?.abort();
    };
  }, []);

  const oosStats = useMemo(() => extractOosStrategyStats(backtestResult), [backtestResult]);
  const effectiveIsSynthetic = Boolean(
    isSynthetic ||
      backtestResult?.isSynthetic ||
      backtestResult?.dataSource === 'SYNTHETIC' ||
      dataSource === 'SYNTHETIC'
  );

  const sanityCheck = useMemo(
    () =>
      evaluatePropFirmSanityChecks(
        customPreset,
        riskPerTradePct,
        winRatePct,
        avgWinR,
        avgLossR,
        friction,
        oosStats?.oosTradesCount ?? 0,
        oosStats?.avgStopDistPct ?? 1.0
      ),
    [customPreset, riskPerTradePct, winRatePct, avgWinR, avgLossR, friction, oosStats]
  );

  const updateRuleField = <K extends keyof PropFirmPreset>(
    key: K,
    val: PropFirmPreset[K]
  ) => {
    setCustomPreset((prev) => ({
      ...prev,
      [key]: val,
    }));
  };

  const handleChangeEvalModel = (nextModel: PropFirmEvaluationModel) => {
    setCustomPreset((prev) => {
      if (nextModel === 'INSTANT') {
        return {
          ...prev,
          evaluationModel: 'INSTANT',
          phase1TargetPct: 0,
          phase2TargetPct: 0,
        };
      }
      return {
        ...prev,
        evaluationModel: nextModel,
        phase1TargetPct: prev.phase1TargetPct <= 0 ? 8 : prev.phase1TargetPct,
        phase2TargetPct:
          nextModel === '2_STEP'
            ? prev.phase2TargetPct <= 0
              ? 5
              : prev.phase2TargetPct
            : nextModel === '1_STEP'
              ? 0
              : prev.phase2TargetPct,
      };
    });
  };

  const handleResetFilters = () => {
    setFeeTierFilter('ALL');
    setCategoryFilter('ALL');
    setFirmFilter('ALL');
    setPresetSearch('');
  };

  const handleSavePropSettings = () => {
    if (typeof window !== 'undefined') {
      try {
        const payload: SavedPropFirmSettings = {
          selectedPresetId,
          customPreset,
          winRatePct,
          avgWinR,
          avgLossR,
          riskPerTradePct,
          tradesPerDay,
          numPaths,
          outerRunsN,
          friction,
          mcSeed,
          statsSourceLabel,
        };
        window.localStorage.setItem(PROP_FIRM_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    }
    setSavedNotice(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      setSavedNotice(false);
      savedTimerRef.current = null;
    }, 2000);
  };

  const handleSelectPreset = (id: string) => {
    const found = PROP_FIRM_PRESETS.find((p) => p.id === id) || PROP_FIRM_PRESETS[0];
    setSelectedPresetId(found.id);
    setCustomPreset({ ...found });
  };

  const handleLoadFromBacktest = () => {
    if (!oosStats) return;
    setWinRatePct(oosStats.winRatePct);
    setAvgWinR(oosStats.avgWinR);
    setAvgLossR(oosStats.avgLossR);
    setTradesPerDay(oosStats.tradesPerDay);
    setStatsSourceLabel(oosStats.sourceNote);
  };

  const simConfig = useMemo(
    () => ({
      preset: customPreset,
      winRatePct,
      avgWinR,
      avgLossR,
      riskPerTradePct,
      tradesPerDay,
      numPaths: Math.max(1000, numPaths),
      seed: mcSeed,
    }),
    [customPreset, winRatePct, avgWinR, avgLossR, riskPerTradePct, tradesPerDay, numPaths, mcSeed]
  );

  // Instant baseline Monte Carlo preview (for risk sweep & fast preview before/alongside batch)
  const simResult: PropFirmSimulationResult = useMemo(
    () => runPropFirmMonteCarlo({ ...simConfig, numPaths: Math.min(2000, simConfig.numPaths) }),
    [simConfig]
  );

  // Build current Strategy Snapshot for saving & Live-Paper-Mode
  const buildCurrentStrategySnapshot = useCallback((): PropFirmStrategySnapshot => {
    return {
      name: activeStrategy?.name || `${activeSymbol} ${activeTimeframe} Studio`,
      symbol: activeStrategy?.symbol || activeSymbol || 'BTC/USD',
      timeframe: activeStrategy?.timeframe || (activeTimeframe as PropFirmStrategySnapshot['timeframe']) || '15m',
      templateType: activeStrategy?.templateType || 'SNIPER_FUSION',
      direction: activeStrategy?.direction || 'BOTH',
      winRatePct,
      avgWinR,
      avgLossR,
      riskPerTradePct,
      tradesPerDay,
      slAtrMult: activeStrategy?.slAtrMult ?? 1.6,
      tpRMultiple: activeStrategy?.tpRMultiple ?? Math.max(1.2, avgWinR),
      leverage: activeStrategy?.leverage ?? 5,
      fastPeriod: activeStrategy?.advanced.fastPeriod ?? 9,
      slowPeriod: activeStrategy?.advanced.slowPeriod ?? 21,
      zScoreThreshold: activeStrategy?.advanced.zScoreThreshold ?? 1.5,
      cosPhiThreshold: activeStrategy?.advanced.cosPhiThreshold ?? 0.25,
      friction: { ...friction },
      statsSourceLabel,
      oosTradesCount: oosStats?.oosTradesCount ?? 0,
    };
  }, [
    activeStrategy,
    activeSymbol,
    activeTimeframe,
    winRatePct,
    avgWinR,
    avgLossR,
    riskPerTradePct,
    tradesPerDay,
    friction,
    statsSourceLabel,
    oosStats,
  ]);

  // Run configurable N-Run Monte-Carlo Autotest asynchronously
  const handleRunAutotest = async () => {
    if (isAutotestRunning) {
      autotestAbortRef.current?.abort();
      return;
    }
    setAutotestError(null);
    setInspectedRunIdx(null);
    setIsAutotestRunning(true);
    setAutotestProgress({ pct: 1, completed: 0, total: outerRunsN });
    const controller = new AbortController();
    autotestAbortRef.current = controller;

    try {
      const result = await runPropFirmAutotestBatchAsync(
        {
          simConfig,
          friction,
          outerRunsN,
          innerPathsM: Math.max(1000, numPaths),
          oosStats,
        },
        (pct, completed, total) => {
          setAutotestProgress({ pct, completed, total });
        },
        controller.signal
      );
      setAutotestResult(result);
      setChartTab('PATHS');
    } catch (err: any) {
      if (err?.message && !err.message.includes('abgebrochen')) {
        setAutotestError(err.message);
      }
    } finally {
      setIsAutotestRunning(false);
      autotestAbortRef.current = null;
    }
  };

  // Save verified setup + autotest metrics to persistent server JSON store
  const handleSaveVerifiedSetup = async () => {
    if (!autotestResult) return;
    const strategySnap = buildCurrentStrategySnapshot();
    const safePreset = sanitizePropFirmPreset(customPreset);
    const setup: VerifiedPropFirmSetup = {
      id: `setup_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      label: `${strategySnap.name} × ${safePreset.firmName} (${safePreset.challengeName})`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      preset: safePreset,
      strategy: strategySnap,
      validation: {
        outerRunsN: autotestResult.outerRunsN,
        innerPathsM: autotestResult.innerPathsM,
        rawPassRatePct: autotestResult.rawPassRatePct,
        wilsonLowerPct: autotestResult.wilsonLowerPct,
        wilsonUpperPct: autotestResult.wilsonUpperPct,
        expectedEvUsd: autotestResult.expectedEvUsd,
        avgDaysToPass: autotestResult.avgDaysToPass,
        avgTradesToPass: autotestResult.avgTradesToPass,
        dd95Pct: autotestResult.dd95Pct,
        dailyBreachRatePct: autotestResult.dailyBreachRatePct,
        dsrProbability: autotestResult.dsrProbability,
        pboProbability: autotestResult.pboProbability,
        validationStatus: autotestResult.validationStatus,
        gates: autotestResult.gates,
      },
    };
    const setups = await persistVerifiedPropFirmSetup(setup);
    setPersistentState((prev) => ({ ...prev, setups }));
    setSetupSaveNotice(`Setup gespeichert (${autotestResult.rawPassRatePct.toFixed(1)}% · LCB95 ${autotestResult.wilsonLowerPct.toFixed(1)}%)`);
    window.setTimeout(() => setSetupSaveNotice(null), 3500);
  };

  const handleLoadSetupIntoSimulator = (setup: VerifiedPropFirmSetup) => {
    setCustomPreset(sanitizePropFirmPreset(setup.preset));
    if (PROP_FIRM_PRESETS.some((p) => p.id === setup.preset.id)) {
      setSelectedPresetId(setup.preset.id);
    }
    setWinRatePct(setup.strategy.winRatePct);
    setAvgWinR(setup.strategy.avgWinR);
    setAvgLossR(setup.strategy.avgLossR);
    setRiskPerTradePct(setup.strategy.riskPerTradePct);
    setTradesPerDay(setup.strategy.tradesPerDay);
    setFriction({ ...setup.strategy.friction });
    setStatsSourceLabel(`Gespeichertes Setup: ${setup.strategy.name}`);
    setArenaTab('AUTOTEST');
  };

  const handleDeleteSetup = async (id: string) => {
    const setups = await removeVerifiedPropFirmSetup(id);
    setPersistentState((prev) => ({ ...prev, setups }));
    setCompareSetupIds((prev) => prev.filter((x) => x !== id));
  };

  const handleStartLivePaperFromCurrent = async (
    overridePreset?: PropFirmPreset,
    overrideStrategy?: Partial<PropFirmStrategySnapshot>,
    setupId?: string,
    setupLabel?: string,
    autoTradeEnabled = true
  ) => {
    setLiveActionBusy(true);
    setLiveError(null);
    try {
      const strategy = overrideStrategy || buildCurrentStrategySnapshot();
      const preset = sanitizePropFirmPreset(overridePreset || customPreset);
      const { state: nextState, sessionId } = await startLivePaperChallengeApi({
        preset,
        strategy,
        setupId,
        setupLabel,
        autoTradeEnabled,
      });
      setPersistentState(nextState);
      if (sessionId) {
        setFocusedSessionId(sessionId);
      }
      setManualRiskPct(strategy.riskPerTradePct ?? riskPerTradePct);
      setIsLaunchPanelOpen(false);
      setArenaTab('LIVE_COCKPIT');
    } catch (err: any) {
      setLiveError(err?.message || 'Live-Paper-Challenge Start fehlgeschlagen.');
    } finally {
      setLiveActionBusy(false);
    }
  };

  const handleSelectLaunchSource = (sourceValue: string) => {
    setLaunchStrategySource(sourceValue);
    if (sourceValue === 'CURRENT_SIDEBAR') {
      setLaunchSymbol(activeStrategy?.symbol || activeSymbol || 'BTC/USD');
      setLaunchTimeframe(
        (activeStrategy?.timeframe as PropFirmStrategySnapshot['timeframe']) ||
          (activeTimeframe as PropFirmStrategySnapshot['timeframe']) ||
          '15m'
      );
      setLaunchRiskPct(riskPerTradePct);
      return;
    }
    if (sourceValue.startsWith('VERIFIED_SETUP:')) {
      const id = sourceValue.slice('VERIFIED_SETUP:'.length);
      const setup = persistentState.setups.find((s) => s.id === id);
      if (setup) {
        setLaunchSymbol(setup.strategy.symbol);
        setLaunchTimeframe(setup.strategy.timeframe);
        setLaunchRiskPct(setup.strategy.riskPerTradePct);
        if (launchPresetId === 'CURRENT_SIDEBAR' && PROP_FIRM_PRESETS.some((p) => p.id === setup.preset.id)) {
          setLaunchPresetId(setup.preset.id);
        }
      }
      return;
    }
    if (sourceValue.startsWith('SAVED_STRATEGY:')) {
      const id = sourceValue.slice('SAVED_STRATEGY:'.length);
      const strat = savedStrategies.find((s) => s.id === id);
      if (strat) {
        setLaunchSymbol(strat.symbol || activeSymbol || 'BTC/USD');
        setLaunchTimeframe(strat.timeframe || '15m');
        setLaunchRiskPct(strat.riskPerTradePct || 0.75);
      }
    }
  };

  const handleLaunchCustomParallelSession = async () => {
    const basePreset =
      launchPresetId === 'CURRENT_SIDEBAR'
        ? customPreset
        : PROP_FIRM_PRESETS.find((p) => p.id === launchPresetId) || customPreset;

    const cleanSymbol = launchSymbol.trim().toUpperCase() || 'BTC/USD';
    const cleanRisk = Math.min(5, Math.max(0.1, Number(launchRiskPct) || 0.75));
    let strategySnap: Partial<PropFirmStrategySnapshot>;
    let setupId: string | undefined;
    let setupLabel: string | undefined;

    if (launchStrategySource.startsWith('VERIFIED_SETUP:')) {
      const id = launchStrategySource.slice('VERIFIED_SETUP:'.length);
      const found = persistentState.setups.find((s) => s.id === id);
      if (found) {
        strategySnap = {
          ...found.strategy,
          symbol: cleanSymbol,
          timeframe: launchTimeframe,
          riskPerTradePct: cleanRisk,
        };
        setupId = found.id;
        setupLabel = `${found.strategy.name} × ${basePreset.firmName} (${basePreset.challengeName})`;
      } else {
        strategySnap = {
          ...buildCurrentStrategySnapshot(),
          symbol: cleanSymbol,
          timeframe: launchTimeframe,
          riskPerTradePct: cleanRisk,
        };
      }
    } else if (launchStrategySource.startsWith('SAVED_STRATEGY:')) {
      const id = launchStrategySource.slice('SAVED_STRATEGY:'.length);
      const strat = savedStrategies.find((s) => s.id === id);
      if (strat) {
        strategySnap = {
          name: strat.name,
          symbol: cleanSymbol,
          timeframe: launchTimeframe,
          templateType: strat.templateType,
          direction: strat.direction,
          winRatePct,
          avgWinR,
          avgLossR,
          riskPerTradePct: cleanRisk,
          tradesPerDay,
          slAtrMult: strat.slAtrMult,
          tpRMultiple: strat.tpRMultiple,
          leverage: strat.leverage,
          fastPeriod: strat.advanced.fastPeriod,
          slowPeriod: strat.advanced.slowPeriod,
          zScoreThreshold: strat.advanced.zScoreThreshold,
          cosPhiThreshold: strat.advanced.cosPhiThreshold,
          friction: {
            ...friction,
            commissionPctPerSide: strat.feePct ?? friction.commissionPctPerSide,
            slippageBps: strat.slippageBps ?? friction.slippageBps,
          },
          statsSourceLabel: `Strategie-Pool: ${strat.name}`,
          oosTradesCount: 0,
        };
        setupLabel = `${strat.name} × ${basePreset.firmName} (${basePreset.challengeName})`;
      } else {
        strategySnap = {
          ...buildCurrentStrategySnapshot(),
          symbol: cleanSymbol,
          timeframe: launchTimeframe,
          riskPerTradePct: cleanRisk,
        };
      }
    } else {
      strategySnap = {
        ...buildCurrentStrategySnapshot(),
        symbol: cleanSymbol,
        timeframe: launchTimeframe,
        riskPerTradePct: cleanRisk,
      };
      setupLabel = `${strategySnap.name} × ${basePreset.firmName} (${basePreset.challengeName})`;
    }

    await handleStartLivePaperFromCurrent(
      basePreset,
      strategySnap,
      setupId,
      setupLabel,
      launchAutoTrade
    );
  };

  const handleLiveControl = async (
    action: 'PAUSE' | 'RESUME' | 'RESET' | 'TOGGLE_AUTO' | 'CLEAR_ACTIVE' | 'REMOVE',
    targetSessionId?: string
  ) => {
    const sid = targetSessionId || focusedSessionId || persistentState.liveSessions[0]?.id;
    if (!sid) return;
    setLiveActionBusy(true);
    setLiveError(null);
    try {
      const next = await controlLivePaperChallengeApi(action, sid);
      setPersistentState(next);
    } catch (err: any) {
      setLiveError(err?.message || 'Live-Paper Aktion fehlgeschlagen.');
    } finally {
      setLiveActionBusy(false);
    }
  };

  const handleLiveManualOrder = async (side: 'LONG' | 'SHORT') => {
    const sid = focusedSessionId || persistentState.liveSessions[0]?.id;
    if (!sid) return;
    setLiveActionBusy(true);
    setLiveError(null);
    try {
      const next = await openManualLivePaperOrderApi({
        sessionId: sid,
        side,
        riskPct: manualRiskPct,
      });
      setPersistentState(next);
    } catch (err: any) {
      setLiveError(err?.message || 'Live-Order fehlgeschlagen.');
    } finally {
      setLiveActionBusy(false);
    }
  };

  const handleCloseLivePosition = async (positionId: string) => {
    const sid = focusedSessionId || persistentState.liveSessions[0]?.id;
    if (!sid) return;
    setLiveActionBusy(true);
    setLiveError(null);
    try {
      const next = await closeLivePaperPositionApi(positionId, sid);
      setPersistentState(next);
    } catch (err: any) {
      setLiveError(err?.message || 'Position konnte nicht geschlossen werden.');
    } finally {
      setLiveActionBusy(false);
    }
  };

  const handleManualTick = async (targetSessionId?: string) => {
    setLiveActionBusy(true);
    setLiveError(null);
    try {
      const next = await tickLivePaperChallengeApi(targetSessionId);
      setPersistentState(next);
    } catch (err: any) {
      setLiveError(err?.message || 'Live-OHLC Tick fehlgeschlagen.');
    } finally {
      setLiveActionBusy(false);
    }
  };

  // ============================================================================
  // SPOTWARE cTRADER OPEN API v2.0 HANDLERS (ISOLATED & PRIORITY OVER PAPER)
  // ============================================================================

  const isTrustedOAuthOrigin = useCallback(
    (origin: string): boolean => {
      if (typeof window === 'undefined' || !origin) return false;
      if (origin === window.location.origin) return true;
      try {
        const activeUrl = ctraderStatus?.callbackUrls?.active;
        if (activeUrl && origin === new URL(activeUrl).origin) return true;
      } catch {
        // ignore invalid URL
      }
      return false;
    },
    [ctraderStatus?.callbackUrls?.active]
  );

  const handleConnectCtraderOAuth = async () => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const env: CtraderEnvironment = ctraderStatus?.environment || 'DEMO';
      const { authUrl } = await getCtraderAuthUrlApi(env);
      const popup = window.open(authUrl, 'ctrader_oauth', 'width=600,height=740');
      if (!popup) {
        setCtraderError('Pop-up blockiert. Bitte Pop-ups für dieses Terminal erlauben.');
        setCtraderBusy(false);
        return;
      }

      const cleanup = () => {
        window.removeEventListener('message', onMsg);
        window.clearInterval(pollTimer);
      };

      const onMsg = (event: MessageEvent) => {
        if (!isTrustedOAuthOrigin(event.origin)) return;
        if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
          cleanup();
          setCtraderBusy(false);
          void refreshCtraderStatus();
        } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
          cleanup();
          setCtraderBusy(false);
          setCtraderError(String(event.data?.error || 'cTrader OAuth fehlgeschlagen.'));
        }
      };

      const pollTimer = window.setInterval(() => {
        if (popup.closed) {
          cleanup();
          setCtraderBusy(false);
          void refreshCtraderStatus();
        }
      }, 600);

      window.addEventListener('message', onMsg);
    } catch (err: any) {
      setCtraderError(err?.message || 'cTrader OAuth Start fehlgeschlagen.');
      setCtraderBusy(false);
    }
  };

  const handleCtraderLogout = async () => {
    setCtraderBusy(true);
    setCtraderError(null);
    setCtArmConfirmOpen(false);
    try {
      const st = await logoutCtraderApi();
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'Abmeldung fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleCtraderEnvSwitch = async (env: CtraderEnvironment) => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const st = await setCtraderEnvApi(env);
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'Umgebungswechsel fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleCtraderAccountSelect = async (accountId: string) => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const st = await selectCtraderAccountApi(accountId);
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'Kontoauswahl fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const buildStrategyFromSource = useCallback(
    (source: string, overrideSym: string, overrideTf: TimeframeId, overrideRisk: number): {
      strategy: Partial<PropFirmStrategySnapshot>;
      strategyId?: string;
    } => {
      const cleanSym = overrideSym.trim().toUpperCase() || 'EUR/USD';
      if (source.startsWith('SAVED_STRATEGY:')) {
        const id = source.slice('SAVED_STRATEGY:'.length);
        const strat = savedStrategies.find((s) => s.id === id);
        if (strat) {
          return {
            strategyId: strat.id,
            strategy: {
              name: strat.name,
              symbol: cleanSym,
              timeframe: overrideTf,
              templateType: strat.templateType,
              direction: strat.direction,
              winRatePct,
              avgWinR,
              avgLossR,
              riskPerTradePct: overrideRisk,
              tradesPerDay,
              slAtrMult: strat.slAtrMult,
              tpRMultiple: strat.tpRMultiple,
              leverage: strat.leverage,
              fastPeriod: strat.advanced.fastPeriod,
              slowPeriod: strat.advanced.slowPeriod,
              zScoreThreshold: strat.advanced.zScoreThreshold,
              cosPhiThreshold: strat.advanced.cosPhiThreshold,
              friction: {
                ...friction,
                commissionPctPerSide: strat.feePct ?? friction.commissionPctPerSide,
                slippageBps: strat.slippageBps ?? friction.slippageBps,
              },
              statsSourceLabel: `Strategie-Pool: ${strat.name}`,
              oosTradesCount: 0,
            },
          };
        }
      }
      if (source.startsWith('VERIFIED_SETUP:')) {
        const id = source.slice('VERIFIED_SETUP:'.length);
        const setup = persistentState.setups.find((s) => s.id === id);
        if (setup) {
          return {
            strategyId: setup.id,
            strategy: {
              ...setup.strategy,
              symbol: cleanSym,
              timeframe: overrideTf,
              riskPerTradePct: overrideRisk,
            },
          };
        }
      }
      return {
        strategyId: activeStrategy?.id,
        strategy: {
          ...buildCurrentStrategySnapshot(),
          symbol: cleanSym,
          timeframe: overrideTf,
          riskPerTradePct: overrideRisk,
        },
      };
    },
    [
      savedStrategies,
      persistentState.setups,
      activeStrategy?.id,
      buildCurrentStrategySnapshot,
      winRatePct,
      avgWinR,
      avgLossR,
      tradesPerDay,
      friction,
    ]
  );

  const handleBindCtraderChallenge = async (overridePreset?: PropFirmPreset) => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const targetPreset =
        overridePreset ||
        PROP_FIRM_PRESETS.find((p) => p.id === ctPresetId) ||
        customPreset;
      const { strategy, strategyId } = buildStrategyFromSource(
        ctStrategySource,
        ctSymbol,
        ctTimeframe,
        ctRiskPct
      );
      const st = await bindCtraderChallengeApi({
        preset: targetPreset,
        strategy,
        strategyId,
        symbol: ctSymbol.trim().toUpperCase() || 'EUR/USD',
        timeframe: ctTimeframe,
        riskPerTradePct: ctRiskPct,
        maxConcurrentPositions: ctMaxPositions,
        safetyDailyStopPct: ctDailyStopPct,
        safetyMaxDdStopPct: ctMaxDdStopPct,
        phase: ctPhase,
      });
      setCtraderStatus(st);
      setCtArmConfirmOpen(false);
    } catch (err: any) {
      setCtraderError(err?.message || 'Challenge-Bindung fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleToggleCtraderArm = async (mode: CtraderExecutionMode) => {
    setCtraderBusy(true);
    setCtraderError(null);
    setCtArmConfirmOpen(false);
    try {
      const st = await toggleCtraderArmApi(mode);
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'Umschaltung fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleSyncCtraderNow = async () => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const st = await syncCtraderChallengeApi();
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'cTrader Sync fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleManualCtraderOrder = async (side: 'LONG' | 'SHORT') => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const st = await placeManualCtraderOrderApi({ side, riskPct: ctManualRiskPct });
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'cTrader Order fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleCloseCtraderPosition = async (positionId: string) => {
    setCtraderBusy(true);
    setCtraderError(null);
    try {
      const st = await closeCtraderPositionApi(positionId);
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'Position konnte nicht geschlossen werden.');
    } finally {
      setCtraderBusy(false);
    }
  };

  const handleEmergencyFlattenCtrader = async () => {
    setCtraderBusy(true);
    setCtraderError(null);
    setCtArmConfirmOpen(false);
    try {
      const st = await flattenAllCtraderApi();
      setCtraderStatus(st);
    } catch (err: any) {
      setCtraderError(err?.message || 'Notfall-Glattstellung fehlgeschlagen.');
    } finally {
      setCtraderBusy(false);
    }
  };

  // Sandbox auto-stepping timer
  useEffect(() => {
    if (!isAutoStepping || liveAttempt.outcome !== 'ACTIVE') {
      if (isAutoStepping && liveAttempt.outcome !== 'ACTIVE') {
        setIsAutoStepping(false);
      }
      return;
    }
    const timer = window.setInterval(() => {
      setLiveAttempt((prev) => stepLiveAttemptOneDay(prev, simConfig));
    }, 450);
    return () => window.clearInterval(timer);
  }, [isAutoStepping, liveAttempt.outcome, simConfig]);

  const handleNewLiveAttempt = () => {
    setIsAutoStepping(false);
    setHoveredTradeIdx(null);
    setLiveAttempt(
      createInitialLiveAttempt(customPreset, Math.floor(Math.random() * 900000) + 1000)
    );
  };

  const primaryMcTargetPct =
    customPreset.evaluationModel === 'INSTANT' || customPreset.phase1TargetPct <= 0
      ? customPreset.payoutTargetPct
      : customPreset.phase1TargetPct;

  // Fan/Monte-Carlo SVG Geometry
  const MC_W = 760;
  const MC_H = 220;
  const PAD_L = 14;
  const PAD_R = 82;
  const PAD_T = 16;
  const PAD_B = 22;
  const MC_PW = MC_W - PAD_L - PAD_R;
  const MC_PH = MC_H - PAD_T - PAD_B;

  const mcChartBounds = useMemo(() => {
    const acc = customPreset.accountSizeUsd;
    let minEq = acc * (1 - customPreset.maxTotalLossPct / 100) * 0.992;
    let maxEq = acc * (1 + primaryMcTargetPct / 100) * 1.015;
    let maxDays = 10;

    if (autotestResult) {
      maxDays = Math.max(maxDays, autotestResult.percentileCurves.p50.length);
      for (const arr of [
        autotestResult.percentileCurves.p10,
        autotestResult.percentileCurves.p50,
        autotestResult.percentileCurves.p90,
      ]) {
        for (const v of arr) {
          if (v < minEq) minEq = v;
          if (v > maxEq) maxEq = v;
        }
      }
      if (inspectedRunIdx !== null && autotestResult.runs[inspectedRunIdx]) {
        const inspected = autotestResult.runs[inspectedRunIdx];
        maxDays = Math.max(maxDays, inspected.equitySeries.length);
        for (const v of inspected.equitySeries) {
          if (v < minEq) minEq = v;
          if (v > maxEq) maxEq = v;
        }
      }
    } else {
      for (const sp of simResult.samplePaths) {
        maxDays = Math.max(maxDays, sp.equitySeries.length);
        for (const v of sp.equitySeries) {
          if (v < minEq) minEq = v;
          if (v > maxEq) maxEq = v;
        }
      }
    }
    return { minEq, maxEq, maxDays };
  }, [autotestResult, inspectedRunIdx, simResult.samplePaths, customPreset, primaryMcTargetPct]);

  const yForMcEq = (eq: number) => {
    const ratio =
      (eq - mcChartBounds.minEq) /
      Math.max(1, mcChartBounds.maxEq - mcChartBounds.minEq);
    return PAD_T + MC_PH - ratio * MC_PH;
  };
  const xForMcDay = (dayIdx: number, total: number) =>
    PAD_L + (total <= 1 ? 0 : (dayIdx / (total - 1)) * MC_PW);

  // Live Sandbox chart geometry
  const liveSnap = liveAttempt.presetSnapshot || customPreset;
  const liveStepBounds = useMemo(() => {
    const acc = liveSnap.accountSizeUsd;
    let minEq = Math.min(
      acc * (1 - liveSnap.maxTotalLossPct / 100),
      liveAttempt.drawdownFloorUsd,
      liveAttempt.dailyFloorUsd
    );
    let maxEq = Math.max(acc * 1.005, liveAttempt.phaseTargetUsd);
    for (const v of liveAttempt.equityHistory) {
      if (v < minEq) minEq = v;
      if (v > maxEq) maxEq = v;
    }
    for (const v of liveAttempt.floorHistory) {
      if (v < minEq) minEq = v;
      if (v > maxEq) maxEq = v;
    }
    const pad = Math.max(acc * 0.01, (maxEq - minEq) * 0.06);
    return {
      minEq: minEq - pad,
      maxEq: maxEq + pad,
      totalSteps: Math.max(2, liveAttempt.equityHistory.length),
    };
  }, [liveAttempt, liveSnap]);

  const LIVE_W = 760;
  const LIVE_H = 160;
  const LIVE_PAD_T = 12;
  const LIVE_PAD_B = 20;
  const LIVE_PH = LIVE_H - LIVE_PAD_T - LIVE_PAD_B;
  const LIVE_PW = LIVE_W - PAD_L - PAD_R;

  const yForLiveEq = (eq: number) => {
    const ratio =
      (eq - liveStepBounds.minEq) /
      Math.max(1, liveStepBounds.maxEq - liveStepBounds.minEq);
    return LIVE_PAD_T + LIVE_PH - ratio * LIVE_PH;
  };
  const xForLiveStep = (stepIdx: number) =>
    PAD_L + (liveStepBounds.totalSteps <= 1 ? 0 : (stepIdx / (liveStepBounds.totalSteps - 1)) * LIVE_PW);

  const drawdownModeLabel = (mode: PropFirmDrawdownMode) =>
    mode === 'STATIC'
      ? 'Static Balance'
      : mode === 'TRAILING_INTRADAY'
        ? 'Trailing Intraday'
        : 'Trailing EOD';

  const filteredRuns = useMemo(() => {
    if (!autotestResult) return [];
    return autotestResult.runs.filter((r) => {
      if (runOutcomeFilter === 'PASSED') return r.passed;
      if (runOutcomeFilter === 'FAILED') return !r.passed;
      return true;
    });
  }, [autotestResult, runOutcomeFilter]);

  const filteredSetups = useMemo(() => {
    const q = setupSearch.trim().toLowerCase();
    if (!q) return persistentState.setups;
    return persistentState.setups.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.preset.firmName.toLowerCase().includes(q) ||
        s.strategy.name.toLowerCase().includes(q) ||
        s.strategy.symbol.toLowerCase().includes(q)
    );
  }, [persistentState.setups, setupSearch]);

  const comparedSetups = useMemo(
    () => persistentState.setups.filter((s) => compareSetupIds.includes(s.id)),
    [persistentState.setups, compareSetupIds]
  );

  const liveSessions = persistentState.liveSessions;
  const maxConcurrentLiveSessions = persistentState.maxConcurrentLiveSessions || 10;
  const activeLiveSessionsCount = liveSessions.filter((s) => s.status === 'ACTIVE').length;
  const focusedSession = useMemo(
    () => liveSessions.find((s) => s.id === focusedSessionId) || liveSessions[0] || null,
    [liveSessions, focusedSessionId]
  );

  // Live Paper Cockpit SVG chart bounds (for currently focused session)
  const cockpitChartBounds = useMemo(() => {
    if (!focusedSession) return { minEq: 0, maxEq: 100, ptsCount: 2 };
    const acc = focusedSession.preset.accountSizeUsd;
    let minEq = Math.min(
      focusedSession.dailyFloorUsd,
      focusedSession.drawdownFloorUsd,
      acc * 0.94
    );
    let maxEq = Math.max(focusedSession.phaseTargetUsd, acc * 1.02);
    for (const pt of focusedSession.equityHistory) {
      minEq = Math.min(minEq, pt.equityUsd, pt.dailyFloorUsd, pt.drawdownFloorUsd);
      maxEq = Math.max(maxEq, pt.equityUsd);
    }
    const pad = Math.max(acc * 0.005, (maxEq - minEq) * 0.08);
    return {
      minEq: minEq - pad,
      maxEq: maxEq + pad,
      ptsCount: Math.max(2, focusedSession.equityHistory.length),
    };
  }, [focusedSession]);

  const yForCockpit = (val: number) => {
    const ratio =
      (val - cockpitChartBounds.minEq) /
      Math.max(1, cockpitChartBounds.maxEq - cockpitChartBounds.minEq);
    return LIVE_PAD_T + LIVE_PH - ratio * LIVE_PH;
  };
  const xForCockpit = (idx: number) =>
    PAD_L +
    (cockpitChartBounds.ptsCount <= 1
      ? 0
      : (idx / (cockpitChartBounds.ptsCount - 1)) * LIVE_PW);

  const ctraderChartBounds = useMemo(() => {
    const m = ctraderStatus?.metrics;
    const eqPts = ctraderStatus?.equityHistory || [];
    const acc = m?.initialBalanceUsd || 50_000;
    let minEq = m
      ? Math.min(m.dailyFloorUsd, m.drawdownFloorUsd, acc * 0.94)
      : acc * 0.94;
    let maxEq = m ? Math.max(m.phaseTargetUsd, acc * 1.02) : acc * 1.06;
    for (const pt of eqPts) {
      minEq = Math.min(minEq, pt.equityUsd, pt.dailyFloorUsd, pt.drawdownFloorUsd);
      maxEq = Math.max(maxEq, pt.equityUsd);
    }
    const pad = Math.max(acc * 0.004, (maxEq - minEq) * 0.08);
    return {
      minEq: minEq - pad,
      maxEq: maxEq + pad,
      ptsCount: Math.max(2, eqPts.length),
    };
  }, [ctraderStatus?.metrics, ctraderStatus?.equityHistory]);

  const yForCtraderChart = (val: number) => {
    const ratio =
      (val - ctraderChartBounds.minEq) /
      Math.max(1, ctraderChartBounds.maxEq - ctraderChartBounds.minEq);
    return LIVE_PAD_T + LIVE_PH - ratio * LIVE_PH;
  };
  const xForCtraderChart = (idx: number) =>
    PAD_L +
    (ctraderChartBounds.ptsCount <= 1
      ? 0
      : (idx / (ctraderChartBounds.ptsCount - 1)) * LIVE_PW);

  const expectancyGrossR =
    (winRatePct / 100) * avgWinR - (1 - winRatePct / 100) * avgLossR;
  const expectancyNetR = expectancyGrossR - sanityCheck.frictionInR;

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#07090E]">
      {/* Left Column: Prop Firm Rule Config, Strategy OOS Stats & Market Friction */}
      <aside className="w-[340px] xl:w-[375px] bg-[#0B0F15] border-r border-[#263042] flex flex-col min-h-0 overflow-y-auto shrink-0 p-3 space-y-3">
        <div className="flex items-center justify-between border-b border-[#1E2634] pb-2">
          <div>
            <div className="text-[11px] font-bold tracking-wider uppercase text-[#F59E0B]">
              PROP FIRM ARENA · QUANT SUITE
            </div>
            <div className="text-[10px] font-mono text-[#8B95A5]">
              {outerRunsN}× Autotest · {Math.max(1000, numPaths).toLocaleString('de-DE')} MC-Pfade · Live-OHLC
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onVoiceBriefing(
                customPreset.firmName,
                customPreset.challengeName,
                autotestResult ? autotestResult.rawPassRatePct : simResult.passAllPct,
                simResult.optimalRiskPct,
                autotestResult ? autotestResult.expectedEvUsd : simResult.expectedNetEvUsd
              )
            }
            title="Live Voice-Briefing dieser Prop-Firm-Auswertung abspielen"
            className="px-2 py-1 border border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B] text-[10px] font-mono font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-3 h-3" />
            <span>BRIEFING</span>
          </button>
        </div>

        {/* Preset Filters & Selector */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="uppercase text-[#8B95A5]">Prop Firm Regelwerk</span>
            <span className="text-[#8B95A5] tabular-nums">
              {filteredPresets.length} / {PROP_FIRM_PRESETS.length}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-1 bg-[#07090E] border border-[#1E2634] p-0.5 text-[9px] font-mono tabular-nums">
            {FEE_TIER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFeeTierFilter(opt.id)}
                className={`py-1 font-bold whitespace-nowrap transition-colors ${
                  feeTierFilter === opt.id
                    ? 'bg-[#F59E0B]/20 text-[#F59E0B] border border-[#F59E0B]/60'
                    : 'text-[#8B95A5] hover:text-[#E6EDF3] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-4 gap-1 bg-[#07090E] border border-[#1E2634] p-0.5 text-[9px] font-mono">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCategoryFilter(opt.id)}
                className={`py-1 font-bold whitespace-nowrap transition-colors ${
                  categoryFilter === opt.id
                    ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/50'
                    : 'text-[#8B95A5] hover:text-[#E6EDF3] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={presetSearch}
              onChange={(e) => setPresetSearch(e.target.value)}
              placeholder="Suche: Upcomers / Upcamas / 50K..."
              className="flex-1 bg-[#07090E] border border-[#263042] px-2.5 py-1 text-[11px] font-mono text-[#E6EDF3] placeholder:text-[#566173]"
            />
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('ALL');
                setFeeTierFilter('ALL');
                setFirmFilter('Upcomers');
                setPresetSearch('');
                handleSelectPreset('upcomers-thunderbolt-50k');
              }}
              className="px-2 py-1 border border-[#00E5FF]/60 bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 text-[#00E5FF] text-[10px] font-mono font-bold whitespace-nowrap"
              title="Upcomers (Upcamas) 50K Challenge direkt auswählen"
            >
              Upcomers 50K
            </button>
          </div>

          <select
            aria-label="Firma filtern"
            value={firmFilter}
            onChange={(e) => setFirmFilter(e.target.value)}
            className="w-full bg-[#07090E] border border-[#263042] px-2.5 py-1 text-[11px] font-mono text-[#E6EDF3]"
          >
            <option value="ALL">Alle Prop Firms ({availableFirms.length})</option>
            {availableFirms.map((firm) => (
              <option key={firm} value={firm}>
                {firm}
              </option>
            ))}
          </select>

          {filteredPresets.length === 0 ? (
            <div className="p-2.5 bg-[#07090E] border border-[#263042] text-[10px] font-mono text-[#8B95A5] flex items-center justify-between gap-2">
              <span>Keine Regelwerke für diese Filter.</span>
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-[#F59E0B] font-bold hover:underline whitespace-nowrap shrink-0"
              >
                Zurücksetzen
              </button>
            </div>
          ) : (
            <select
              aria-label="Challenge Regelwerk auswählen"
              value={selectedPresetId}
              onChange={(e) => handleSelectPreset(e.target.value)}
              className="w-full bg-[#07090E] border border-[#263042] px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#E6EDF3]"
            >
              {filteredPresets.map((p) => {
                const act = p.activationFeeUsd ?? 0;
                const feeLabel = act > 0 ? `$${p.feeUsd}+$${act} PA` : `$${p.feeUsd}`;
                return (
                  <option key={p.id} value={p.id}>
                    {p.firmName} — {p.challengeName} ({formatKSize(p.accountSizeUsd)} · {feeLabel})
                  </option>
                );
              })}
            </select>
          )}

          {/* Execution Broker / Provider Selector */}
          <div className="p-2 bg-[#07090E] border border-[#263042] space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-[#8B95A5] uppercase">Broker / Execution Provider</span>
              {customPreset.supportedBrokers?.includes('CTRADER') && (
                <span className="text-[#00E5FF] font-bold">cTrader kompatibel</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
              <button
                type="button"
                onClick={() => setExecutionBroker('PAPER_SIMULATOR')}
                className={`py-1 px-2 border font-bold whitespace-nowrap ${
                  executionBroker === 'PAPER_SIMULATOR'
                    ? 'border-[#089981] bg-[#089981]/15 text-[#089981]'
                    : 'border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                Paper Simulator
              </button>
              <button
                type="button"
                onClick={() => setExecutionBroker('CTRADER_OPEN_API')}
                className={`py-1 px-2 border font-bold whitespace-nowrap ${
                  executionBroker === 'CTRADER_OPEN_API'
                    ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                cTrader Open API
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums">
            <div className="p-1.5 bg-[#07090E] border border-[#1E2634]">
              <div className="text-[#8B95A5]">
                {customPreset.evaluationModel === 'INSTANT' || customPreset.phase1TargetPct <= 0
                  ? 'Funded Ziel'
                  : 'Phase 1 / 2'}
              </div>
              <div className="text-[#089981] font-bold">
                {customPreset.evaluationModel === 'INSTANT' || customPreset.phase1TargetPct <= 0
                  ? `Instant (+${customPreset.payoutTargetPct}%)`
                  : `+${customPreset.phase1TargetPct}% / ${
                      customPreset.phase2TargetPct > 0 ? `+${customPreset.phase2TargetPct}%` : '1-Step'
                    }`}
              </div>
            </div>
            <div className="p-1.5 bg-[#07090E] border border-[#1E2634]">
              <div className="text-[#8B95A5]">Daily / Max</div>
              <div className="text-[#F23645] font-bold">
                {customPreset.maxDailyLossPct > 0 ? `-${customPreset.maxDailyLossPct}%` : 'Kein Daily'} / -
                {customPreset.maxTotalLossPct}%
              </div>
            </div>
            <div className="p-1.5 bg-[#07090E] border border-[#1E2634]">
              <div className="text-[#8B95A5]">Drawdown Typ</div>
              <div className="text-[#F59E0B] font-bold truncate">
                {drawdownModeLabel(customPreset.drawdownMode)}
              </div>
            </div>
          </div>

          <div className="text-[10px] font-mono text-[#8B95A5] leading-snug">
            <span>{customPreset.category}</span>
            <span aria-hidden="true"> · </span>
            <span className="text-[#E6EDF3]">
              {evalModelLabel(
                customPreset.evaluationModel,
                customPreset.phase2TargetPct,
                customPreset.activationFeeUsd
              )}
            </span>
            <span aria-hidden="true"> · </span>
            <span>Entry ${customPreset.feeUsd}</span>
            {(customPreset.activationFeeUsd ?? 0) > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="text-[#F59E0B]">Activation ${customPreset.activationFeeUsd}</span>
              </>
            )}
            {customPreset.ruleHighlights && (
              <div className="text-[#64748B] mt-0.5">{customPreset.ruleHighlights}</div>
            )}
          </div>
        </div>

        {/* Editable Prop Firm Rules Grid */}
        <div className="pt-1.5 border-t border-[#1E2634] space-y-2">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#E6EDF3]">
            <span>Editierbare Challenge-Regeln</span>
            <span className="text-[#8B95A5] font-normal">
              {evalModelLabel(
                customPreset.evaluationModel,
                customPreset.phase2TargetPct,
                customPreset.activationFeeUsd
              )}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono tabular-nums">
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Konto ($)</span>
              <input
                type="number"
                min={500}
                max={5000000}
                step={500}
                value={customPreset.accountSizeUsd}
                onChange={(e) =>
                  updateRuleField('accountSizeUsd', Number(e.target.value) || 5000)
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Evaluierungs-Modell</span>
              <select
                value={
                  customPreset.evaluationModel ||
                  (customPreset.phase1TargetPct <= 0
                    ? 'INSTANT'
                    : (customPreset.activationFeeUsd ?? 0) > 0
                      ? 'PAY_AFTER_PASS'
                      : customPreset.phase2TargetPct > 0
                        ? '2_STEP'
                        : '1_STEP')
                }
                onChange={(e) => handleChangeEvalModel(e.target.value as PropFirmEvaluationModel)}
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              >
                <option value="2_STEP">2-Step Eval</option>
                <option value="1_STEP">1-Step Eval</option>
                <option value="INSTANT">Instant Funded</option>
                <option value="PAY_AFTER_PASS">Pay-After-Pass</option>
              </select>
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Upfront Fee ($)</span>
              <input
                type="number"
                min={0}
                max={50000}
                step={1}
                value={customPreset.feeUsd}
                onChange={(e) => updateRuleField('feeUsd', Math.max(0, Number(e.target.value) || 0))}
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Activation Fee ($)</span>
              <input
                type="number"
                min={0}
                max={50000}
                step={1}
                value={customPreset.activationFeeUsd ?? 0}
                onChange={(e) =>
                  updateRuleField('activationFeeUsd', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#F59E0B]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Phase 1 % (0=Instant)</span>
              <input
                type="number"
                min={0}
                max={50}
                step={0.5}
                disabled={customPreset.evaluationModel === 'INSTANT'}
                value={customPreset.phase1TargetPct}
                onChange={(e) =>
                  updateRuleField('phase1TargetPct', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#089981] disabled:opacity-50"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Phase 2 % (0=1-Step)</span>
              <input
                type="number"
                min={0}
                max={50}
                step={0.5}
                disabled={customPreset.evaluationModel === 'INSTANT'}
                value={customPreset.phase2TargetPct}
                onChange={(e) =>
                  updateRuleField('phase2TargetPct', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#089981] disabled:opacity-50"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Daily Loss % (0=Aus)</span>
              <input
                type="number"
                min={0}
                max={50}
                step={0.25}
                value={customPreset.maxDailyLossPct}
                onChange={(e) =>
                  updateRuleField('maxDailyLossPct', Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#F23645]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Max Total DD (%)</span>
              <input
                type="number"
                min={0.5}
                max={80}
                step={0.5}
                value={customPreset.maxTotalLossPct}
                onChange={(e) =>
                  updateRuleField('maxTotalLossPct', Math.max(0.5, Number(e.target.value) || 0.5))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#F23645]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Min. Handelstage</span>
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                value={customPreset.minTradingDays}
                onChange={(e) =>
                  updateRuleField('minTradingDays', Math.max(0, Math.round(Number(e.target.value) || 0)))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Max. Handelstage</span>
              <input
                type="number"
                min={1}
                max={365}
                step={1}
                value={customPreset.maxTradingDays}
                onChange={(e) =>
                  updateRuleField('maxTradingDays', Math.max(1, Math.round(Number(e.target.value) || 1)))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Consistency % (0=Aus)</span>
              <input
                type="number"
                min={0}
                max={100}
                step={5}
                value={customPreset.consistencyMaxDayPct}
                onChange={(e) =>
                  updateRuleField(
                    'consistencyMaxDayPct',
                    Math.max(0, Math.min(100, Number(e.target.value) || 0))
                  )
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#F59E0B]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Funded Payout (%)</span>
              <input
                type="number"
                min={0.5}
                max={50}
                step={0.5}
                value={customPreset.payoutTargetPct}
                onChange={(e) =>
                  updateRuleField('payoutTargetPct', Math.max(0.5, Number(e.target.value) || 0.5))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#00E5FF]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Drawdown Mechanik</span>
              <select
                value={customPreset.drawdownMode}
                onChange={(e) =>
                  updateRuleField('drawdownMode', e.target.value as PropFirmDrawdownMode)
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              >
                <option value="STATIC">Static Balance</option>
                <option value="TRAILING_EOD">Trailing EOD</option>
                <option value="TRAILING_INTRADAY">Trailing Intraday</option>
              </select>
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Inner MC-Pfade (M)</span>
              <select
                value={Math.max(1000, numPaths)}
                onChange={(e) => setNumPaths(Number(e.target.value))}
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              >
                <option value={1000}>1.000 Pfade (Min)</option>
                <option value={2000}>2.000 Pfade</option>
                <option value={5000}>5.000 Pfade</option>
                <option value={10000}>10.000 Pfade</option>
              </select>
            </label>
          </div>
        </div>

        {/* Strategy Stats Import from Active Terminal Backtest (with OOS Split) */}
        <div className="pt-2 border-t border-[#1E2634] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#E6EDF3]">
              Strategie-Statistik (OOS)
            </span>
            <button
              type="button"
              disabled={!oosStats}
              onClick={handleLoadFromBacktest}
              className={`px-2 py-1 border text-[10px] font-mono font-bold flex items-center gap-1 whitespace-nowrap ${
                oosStats
                  ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF] hover:bg-[#00E5FF]/25'
                  : 'border-[#1E2634] text-[#566173] cursor-not-allowed'
              }`}
            >
              <Download className="w-2.5 h-2.5" />
              <span>BACKTEST OOS LADEN</span>
            </button>
          </div>
          <div className="text-[10px] font-mono text-[#8B95A5] truncate">
            Quelle: <span className="text-[#E6EDF3]">{statsSourceLabel}</span>
            {' · '}
            {activeSymbol} ({activeTimeframe})
          </div>

          <div className="space-y-2 text-[11px] font-mono tabular-nums">
            <div>
              <div className="flex justify-between text-[#8B95A5]">
                <span>Winrate</span>
                <span className="text-[#E6EDF3] font-bold">{winRatePct.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={20}
                max={80}
                step={0.5}
                value={winRatePct}
                onChange={(e) => setWinRatePct(Number(e.target.value))}
                className="w-full accent-[#089981]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[#8B95A5]">
                <span>Avg Win R-Multiple</span>
                <span className="text-[#089981] font-bold">{avgWinR.toFixed(2)}R</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={4.5}
                step={0.05}
                value={avgWinR}
                onChange={(e) => setAvgWinR(Number(e.target.value))}
                className="w-full accent-[#089981]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[#8B95A5]">
                <span>Risiko pro Trade</span>
                <span className="text-[#F59E0B] font-bold">{riskPerTradePct.toFixed(2)}%</span>
              </div>
              <input
                type="range"
                min={0.25}
                max={2.5}
                step={0.05}
                value={riskPerTradePct}
                onChange={(e) => setRiskPerTradePct(Number(e.target.value))}
                className="w-full accent-[#F59E0B]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[#8B95A5]">
                <span>Trades / Tag (Poisson Ø)</span>
                <span className="text-[#E6EDF3] font-bold">{tradesPerDay.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                step={0.5}
                value={tradesPerDay}
                onChange={(e) => setTradesPerDay(Number(e.target.value))}
                className="w-full accent-[#00E5FF]"
              />
            </div>

            <div className="p-2 bg-[#07090E] border border-[#1E2634] flex items-center justify-between text-[10px]">
              <span className="text-[#8B95A5]">Netto EV / Trade (nach Kosten)</span>
              <span className={expectancyNetR >= 0 ? 'text-[#089981] font-bold' : 'text-[#F23645] font-bold'}>
                {expectancyNetR >= 0 ? '+' : ''}
                {expectancyNetR.toFixed(3)}R
              </span>
            </div>
          </div>
        </div>

        {/* Market Friction & Overfit Trial Settings */}
        <div className="pt-2 border-t border-[#1E2634] space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#E6EDF3]">
            Marktfriktion &amp; Validierungs-Gate
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono tabular-nums">
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Spread (bps)</span>
              <input
                type="number"
                min={0}
                max={50}
                step={0.5}
                value={friction.spreadBps}
                onChange={(e) =>
                  setFriction((f) => ({ ...f, spreadBps: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Kommission (%/Seite)</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                value={friction.commissionPctPerSide}
                onChange={(e) =>
                  setFriction((f) => ({
                    ...f,
                    commissionPctPerSide: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Slippage (bps/Seite)</span>
              <input
                type="number"
                min={0}
                max={50}
                step={0.5}
                value={friction.slippageBps}
                onChange={(e) =>
                  setFriction((f) => ({ ...f, slippageBps: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[#8B95A5] block">Getestete Varianten K</span>
              <input
                type="number"
                min={1}
                max={5000}
                step={1}
                value={friction.trialCountK}
                onChange={(e) =>
                  setFriction((f) => ({
                    ...f,
                    trialCountK: Math.max(1, Math.round(Number(e.target.value) || 1)),
                  }))
                }
                className="w-full bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3]"
              />
            </label>
          </div>

          <div className="flex flex-col gap-1 text-[10px] font-mono text-[#8B95A5]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={friction.enableFatTails}
                onChange={(e) =>
                  setFriction((f) => ({ ...f, enableFatTails: e.target.checked }))
                }
                className="accent-[#00E5FF]"
              />
              <span>Fat-Tails (Student-t) &amp; Verlustserien-Cluster</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={friction.strictTrailingGate}
                onChange={(e) =>
                  setFriction((f) => ({ ...f, strictTrailingGate: e.target.checked }))
                }
                className="accent-[#F59E0B]"
              />
              <span>Strenger Trailing-Gate (LCB95 ≥ 75% statt 65%)</span>
            </label>
          </div>
        </div>

        {/* Pre-Run Sanity Warnings */}
        {sanityCheck.warnings.length > 0 && (
          <div className="space-y-1">
            {sanityCheck.warnings.map((w, idx) => (
              <div
                key={`san-${idx}`}
                className={`px-2 py-1.5 border text-[10px] font-mono leading-snug ${
                  w.level === 'ERROR'
                    ? 'bg-[#251115] border-[#F23645]/60 text-[#FCA5A5]'
                    : 'bg-[#231B0E] border-[#F59E0B]/50 text-[#F59E0B]'
                }`}
              >
                {w.message}
              </div>
            ))}
          </div>
        )}

        {/* Save & Seed Controls */}
        <div className="space-y-1.5 pt-1">
          <button
            type="button"
            onClick={handleSavePropSettings}
            className={`w-full py-1.5 border text-[10px] font-mono font-bold flex items-center justify-center gap-1.5 transition-colors ${
              savedNotice
                ? 'border-[#10B981] bg-[#10B981]/20 text-[#10B981]'
                : 'border-[#F59E0B]/60 bg-[#F59E0B]/10 hover:bg-[#F59E0B]/20 text-[#F59E0B]'
            }`}
          >
            {savedNotice ? <Check className="w-3 h-3" /> : <Save className="w-3 h-3" />}
            <span>{savedNotice ? 'WERTE GESPEICHERT' : 'EINGESTELLTE WERTE SPEICHERN'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMcSeed((s) => s + 17)}
            className="w-full py-1.5 bg-[#07090E] hover:bg-[#131924] border border-[#263042] text-[#E6EDF3] text-[10px] font-mono font-bold flex items-center justify-center gap-1.5"
          >
            <Shuffle className="w-3 h-3 text-[#00E5FF]" />
            <span>MONTE-CARLO NEU WÜRFELN (SEED #{mcSeed})</span>
          </button>
        </div>
      </aside>

      {/* Right Workspace with 4 Dedicated Tabs */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {/* Top Navigation Tab Bar */}
        <div className="px-3 py-1.5 bg-[#0B0F15] border-b border-[#263042] flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setArenaTab('AUTOTEST')}
              className={`px-3 py-1.5 text-[11px] font-mono font-bold border whitespace-nowrap transition-colors ${
                arenaTab === 'AUTOTEST'
                  ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                  : 'border-[#1E2634] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              AUTOTEST &amp; MONTE CARLO
            </button>
            <button
              type="button"
              onClick={() => setArenaTab('VERIFIED_SETUPS')}
              className={`px-3 py-1.5 text-[11px] font-mono font-bold border whitespace-nowrap transition-colors ${
                arenaTab === 'VERIFIED_SETUPS'
                  ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
                  : 'border-[#1E2634] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              VERIFIZIERTE SETUPS ({persistentState.setups.length})
            </button>
            <button
              type="button"
              onClick={() => setArenaTab('LIVE_COCKPIT')}
              className={`px-3 py-1.5 text-[11px] font-mono font-bold border whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                arenaTab === 'LIVE_COCKPIT'
                  ? 'border-[#089981] bg-[#089981]/15 text-[#089981]'
                  : 'border-[#1E2634] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>
                LIVE-PAPER-COCKPIT ({liveSessions.length}/{maxConcurrentLiveSessions})
                {activeLiveSessionsCount > 0 ? ` · ${activeLiveSessionsCount} AKTIV` : ''}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setArenaTab('CTRADER_LIVE')}
              className={`px-3 py-1.5 text-[11px] font-mono font-bold border whitespace-nowrap flex items-center gap-1.5 transition-colors ${
                arenaTab === 'CTRADER_LIVE'
                  ? 'border-[#00E5FF] bg-[#00E5FF]/20 text-[#00E5FF]'
                  : 'border-[#1E2634] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>
                cTRADER CHALLENGE METRICS
                {ctraderStatus?.oauthAuthorized
                  ? ctraderStatus.binding?.executionMode === 'LIVE_ARMED'
                    ? ' · LIVE ARMED'
                    : ' · VERBUNDEN'
                  : ''}
              </span>
            </button>
          </div>

          <div className="hidden 2xl:flex items-center gap-3 text-[10px] font-mono tabular-nums text-[#8B95A5]">
            <span>
              {customPreset.firmName} · {customPreset.challengeName}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-[#E6EDF3]">
              Konto ${customPreset.accountSizeUsd.toLocaleString('en-US')}
            </span>
            <span aria-hidden="true">·</span>
            <span className={executionBroker === 'CTRADER_OPEN_API' ? 'text-[#00E5FF]' : 'text-[#089981]'}>
              Broker: {executionBroker === 'CTRADER_OPEN_API' ? 'cTrader Open API' : 'Paper Sim'}
            </span>
          </div>
        </div>

        {/* =================================================================
            TAB 1: AUTOTEST & MONTE CARLO
        ================================================================= */}
        {arenaTab === 'AUTOTEST' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
            {/* Autotest Control Bar */}
            <div className="px-3 py-2 bg-[#090D14] border-b border-[#263042] flex items-center justify-between gap-3 flex-wrap shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-mono font-bold uppercase text-[#8B95A5] whitespace-nowrap">
                  Durchläufe (N):
                </span>
                <div className="flex items-center gap-1">
                  {OUTER_RUN_PRESETS.map((nVal) => (
                    <button
                      key={nVal}
                      type="button"
                      disabled={isAutotestRunning}
                      onClick={() => setOuterRunsN(nVal)}
                      className={`px-2 py-1 text-[10px] font-mono font-bold border whitespace-nowrap tabular-nums ${
                        outerRunsN === nVal
                          ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                          : 'border-[#263042] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {nVal}×
                    </button>
                  ))}
                  <input
                    type="number"
                    aria-label="Benutzerdefinierte Durchlauf-Anzahl N"
                    min={1}
                    max={5000}
                    disabled={isAutotestRunning}
                    value={outerRunsN}
                    onChange={(e) =>
                      setOuterRunsN(Math.max(1, Math.min(5000, Math.round(Number(e.target.value) || 1))))
                    }
                    className="w-16 bg-[#07090E] border border-[#263042] px-2 py-1 text-[10px] font-mono tabular-nums text-[#E6EDF3]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleRunAutotest()}
                  className={`px-3 py-1.5 border text-[11px] font-mono font-bold flex items-center gap-1.5 whitespace-nowrap ${
                    isAutotestRunning
                      ? 'border-[#F23645] bg-[#F23645]/15 text-[#F23645]'
                      : 'border-[#00E5FF] bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 text-[#00E5FF]'
                  }`}
                >
                  {isAutotestRunning ? (
                    <>
                      <XCircle className="w-3.5 h-3.5" />
                      <span>ABBRECHEN ({autotestProgress.pct}%)</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>AUTOTEST STARTEN ({outerRunsN}×)</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={!autotestResult || isAutotestRunning}
                  onClick={() => void handleSaveVerifiedSetup()}
                  className="px-3 py-1.5 border border-[#F59E0B]/70 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#F59E0B] text-[11px] font-mono font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>ERGEBNIS &amp; SETUP SPEICHERN</span>
                </button>

                {executionBroker === 'CTRADER_OPEN_API' ? (
                  <button
                    type="button"
                    disabled={ctraderBusy}
                    onClick={() => {
                      if (PROP_FIRM_PRESETS.some((p) => p.id === customPreset.id)) {
                        setCtPresetId(customPreset.id);
                      }
                      void handleBindCtraderChallenge(customPreset).then(() => {
                        setArenaTab('CTRADER_LIVE');
                      });
                    }}
                    className="px-3 py-1.5 border border-[#00E5FF] bg-[#00E5FF]/20 hover:bg-[#00E5FF]/30 text-[#00E5FF] text-[11px] font-mono font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                  >
                    <Cpu className="w-3.5 h-3.5" />
                    <span>AN cTRADER CHALLENGE BINDEN</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={liveActionBusy}
                    onClick={() => void handleStartLivePaperFromCurrent()}
                    className="px-3 py-1.5 border border-[#089981] bg-[#089981]/20 hover:bg-[#089981]/30 text-[#089981] text-[11px] font-mono font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    <span>IM LIVE-PAPER-MODUS STARTEN</span>
                  </button>
                )}
              </div>
            </div>

            {/* Non-blocking Progress Bar */}
            {isAutotestRunning && (
              <div className="px-3 py-1.5 bg-[#07090E] border-b border-[#263042] shrink-0">
                <div className="flex justify-between text-[10px] font-mono tabular-nums text-[#00E5FF] mb-1">
                  <span>
                    Asynchroner Monte-Carlo Autotest läuft (nicht-blockierend) · Durchlauf{' '}
                    {autotestProgress.completed} / {autotestProgress.total}
                  </span>
                  <span>{autotestProgress.pct}%</span>
                </div>
                <div className="w-full h-1.5 bg-[#131924] overflow-hidden">
                  <div
                    className="h-full bg-[#00E5FF] transition-all duration-150"
                    style={{ width: `${autotestProgress.pct}%` }}
                  />
                </div>
              </div>
            )}

            {setupSaveNotice && (
              <div className="px-3 py-1.5 bg-[#089981]/15 border-b border-[#089981]/50 text-[11px] font-mono text-[#089981] flex items-center justify-between shrink-0">
                <span>{setupSaveNotice}</span>
                <button
                  type="button"
                  onClick={() => setArenaTab('VERIFIED_SETUPS')}
                  className="underline font-bold whitespace-nowrap"
                >
                  Zu Verifizierte Setups →
                </button>
              </div>
            )}

            {autotestError && (
              <div className="px-3 py-1.5 bg-[#F23645]/15 border-b border-[#F23645]/50 text-[11px] font-mono text-[#FCA5A5] shrink-0">
                {autotestError}
              </div>
            )}

            {effectiveIsSynthetic && (
              <div className="px-3 py-2 bg-[#F23645]/15 border-b border-[#F23645] text-[#FCA5A5] font-mono text-[11px] flex items-center justify-between gap-2 shrink-0">
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#F23645] shrink-0" />
                  <span>
                    <strong className="text-[#F23645]">SYNTHETISCHE INPUT-DATEN ({backtestResult?.activeProvider || activeSymbol}):</strong>{' '}
                    Monte-Carlo- &amp; Prop-Firm-Auswertung basiert auf künstlichen Kerzen und ist{' '}
                    <strong className="text-[#F23645] underline">nicht aussagekräftig</strong>.
                  </span>
                </span>
                <span className="px-1.5 py-0.5 bg-[#F23645] text-white text-[9px] font-bold uppercase shrink-0">
                  NICHT AUSSAGEKRÄFTIG
                </span>
              </div>
            )}

            {/* 4-Layer Validation Gate Banner (when Autotest Result exists) */}
            {autotestResult && (
              <div className="p-3 bg-[#0B0F15] border-b border-[#263042] space-y-2 shrink-0">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    {autotestResult.validationStatus === 'VALIDIERT_ROBUST' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#089981]" />
                    ) : (
                      <AlertTriangle
                        className={`w-4 h-4 ${
                          autotestResult.validationStatus === 'HOHES_RISIKO'
                            ? 'text-[#F59E0B]'
                            : 'text-[#F23645]'
                        }`}
                      />
                    )}
                    <span
                      className={`px-2 py-0.5 border text-[11px] font-mono font-bold ${
                        validationStatusText(autotestResult.validationStatus).bgClass
                      } ${validationStatusText(autotestResult.validationStatus).colorClass}`}
                    >
                      {validationStatusText(autotestResult.validationStatus).label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#E6EDF3]">
                      {autotestResult.passedCount} / {autotestResult.outerRunsN} Challenges bestanden (
                      {autotestResult.rawPassRatePct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                    Wilson 95%-KI: [{autotestResult.wilsonLowerPct.toFixed(1)}% ..{' '}
                    {autotestResult.wilsonUpperPct.toFixed(1)}%] · Inner MC: M=
                    {autotestResult.innerPathsM.toLocaleString('de-DE')}
                  </div>
                </div>

                {/* 4 Quantitative Gates */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 font-mono tabular-nums text-[10px]">
                  <div
                    className={`p-2 border bg-[#07090E] ${
                      autotestResult.gates.sampleVolumePassed
                        ? 'border-[#089981]/50'
                        : 'border-[#F23645]/40'
                    }`}
                  >
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">1. STICHPROBE</span>
                      <span
                        className={
                          autotestResult.gates.sampleVolumePassed
                            ? 'text-[#089981] font-bold'
                            : 'text-[#F23645] font-bold'
                        }
                      >
                        {autotestResult.gates.sampleVolumePassed ? 'OK' : 'OFFEN'}
                      </span>
                    </div>
                    <div className="text-[#E6EDF3] mt-0.5">
                      N={autotestResult.gates.outerRunsN}/30 · M={autotestResult.gates.innerPathsM}/1000
                    </div>
                    <div className="text-[#64748B]">
                      OOS-Trades: {autotestResult.gates.oosTradesCount} / 100
                    </div>
                  </div>

                  <div
                    className={`p-2 border bg-[#07090E] ${
                      autotestResult.gates.wilsonPassed
                        ? 'border-[#089981]/50'
                        : 'border-[#F23645]/40'
                    }`}
                  >
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">2. WILSON LCB95</span>
                      <span
                        className={
                          autotestResult.gates.wilsonPassed
                            ? 'text-[#089981] font-bold'
                            : 'text-[#F23645] font-bold'
                        }
                      >
                        {autotestResult.gates.wilsonPassed ? 'OK' : 'UNTER BAR'}
                      </span>
                    </div>
                    <div className="text-[#E6EDF3] mt-0.5">
                      LCB95: {autotestResult.wilsonLowerPct.toFixed(1)}% (Ziel ≥{' '}
                      {autotestResult.gates.requiredLcbPct}%)
                    </div>
                    <div className="text-[#64748B]">
                      Rohquote: {autotestResult.rawPassRatePct.toFixed(1)}%
                    </div>
                  </div>

                  <div
                    className={`p-2 border bg-[#07090E] ${
                      autotestResult.gates.tailSurvivalPassed
                        ? 'border-[#089981]/50'
                        : 'border-[#F23645]/40'
                    }`}
                  >
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">3. TAIL &amp; REGELN</span>
                      <span
                        className={
                          autotestResult.gates.tailSurvivalPassed
                            ? 'text-[#089981] font-bold'
                            : 'text-[#F23645] font-bold'
                        }
                      >
                        {autotestResult.gates.tailSurvivalPassed ? 'OK' : 'RISIKO'}
                      </span>
                    </div>
                    <div className="text-[#E6EDF3] mt-0.5">
                      DD95: {autotestResult.dd95Pct.toFixed(1)}% / Cap{' '}
                      {autotestResult.gates.dd95LimitCapPct}%
                    </div>
                    <div className="text-[#64748B]">
                      Daily Breach: {autotestResult.dailyBreachRatePct.toFixed(1)}% · P5 $
                      {autotestResult.p5TerminalEquityUsd.toFixed(0)}
                    </div>
                  </div>

                  <div
                    className={`p-2 border bg-[#07090E] ${
                      autotestResult.gates.antiOverfitPassed
                        ? 'border-[#089981]/50'
                        : 'border-[#F23645]/40'
                    }`}
                  >
                    <div className="flex justify-between">
                      <span className="text-[#8B95A5]">4. ANTI-OVERFIT</span>
                      <span
                        className={
                          autotestResult.gates.antiOverfitPassed
                            ? 'text-[#089981] font-bold'
                            : 'text-[#F23645] font-bold'
                        }
                      >
                        {autotestResult.gates.antiOverfitPassed ? 'OK' : 'OFFEN'}
                      </span>
                    </div>
                    <div className="text-[#E6EDF3] mt-0.5">
                      DSR: {autotestResult.dsrProbability.toFixed(3)} (≥ 0.95)
                    </div>
                    <div className="text-[#64748B]">
                      PBO: {autotestResult.pboProbability.toFixed(3)} (≤ 0.50 · K={friction.trialCountK})
                    </div>
                  </div>
                </div>

                {autotestResult.validationReasons.length > 0 && (
                  <div className="text-[10px] font-mono text-[#F59E0B]">
                    Hinweise: {autotestResult.validationReasons.join(' · ')}
                  </div>
                )}
              </div>
            )}

            {/* Top 5 KPI Strip (displays Autotest Batch stats when run, else baseline MC preview) */}
            <div className="grid grid-cols-5 border-b border-[#263042] bg-[#0B0F15] font-mono tabular-nums shrink-0 divide-x divide-[#1E2634]">
              <div className="px-3 py-2">
                <div className="text-[9px] text-[#8B95A5] uppercase">
                  {autotestResult ? `Pass-Rate (${autotestResult.outerRunsN}×)` : 'MC Vorschau Pass %'}
                </div>
                <div
                  className={`text-lg font-bold ${
                    (autotestResult ? autotestResult.rawPassRatePct : simResult.passAllPct) >= 65
                      ? 'text-[#089981]'
                      : (autotestResult ? autotestResult.rawPassRatePct : simResult.passAllPct) >= 35
                        ? 'text-[#F59E0B]'
                        : 'text-[#F23645]'
                  }`}
                >
                  {(autotestResult ? autotestResult.rawPassRatePct : simResult.passAllPct).toFixed(1)}%
                </div>
                <div className="text-[9px] text-[#8B95A5]">
                  {autotestResult
                    ? `LCB95: ${autotestResult.wilsonLowerPct.toFixed(1)}%`
                    : `P1: ${simResult.passPhase1Pct}% · P2: ${simResult.passPhase2Pct}%`}
                </div>
              </div>

              <div className="px-3 py-2">
                <div className="text-[9px] text-[#8B95A5] uppercase">Abbruchursachen</div>
                <div className="text-lg font-bold text-[#F23645]">
                  {autotestResult
                    ? (autotestResult.failDailyLossPct + autotestResult.failMaxDrawdownPct).toFixed(1)
                    : (simResult.failDailyLossPct + simResult.failMaxLossPct).toFixed(1)}
                  %
                </div>
                <div className="text-[9px] text-[#8B95A5]">
                  Daily {autotestResult ? autotestResult.failDailyLossPct : simResult.failDailyLossPct}% · MaxDD{' '}
                  {autotestResult ? autotestResult.failMaxDrawdownPct : simResult.failMaxLossPct}%
                </div>
              </div>

              <div className="px-3 py-2">
                <div className="text-[9px] text-[#8B95A5] uppercase">Ø Tage / Trades</div>
                <div className="text-lg font-bold text-[#E6EDF3]">
                  {(autotestResult ? autotestResult.avgDaysToPass : simResult.avgDaysToPass) || '—'}d
                </div>
                <div className="text-[9px] text-[#8B95A5]">
                  {autotestResult && autotestResult.avgTradesToPass > 0
                    ? `Ø ${autotestResult.avgTradesToPass} Trades bis Funded`
                    : `${simResult.expectedAttempts.toFixed(1)}× Versuche Ø`}
                </div>
              </div>

              <div className="px-3 py-2">
                <div className="text-[9px] text-[#8B95A5] uppercase">Erw. Netto-EV (Fees)</div>
                <div
                  className={`text-lg font-bold ${
                    (autotestResult ? autotestResult.expectedEvUsd : simResult.expectedNetEvUsd) >= 0
                      ? 'text-[#089981]'
                      : 'text-[#F23645]'
                  }`}
                >
                  {(autotestResult ? autotestResult.expectedEvUsd : simResult.expectedNetEvUsd) >= 0
                    ? '+'
                    : '-'}
                  $
                  {Math.abs(
                    autotestResult ? autotestResult.expectedEvUsd : simResult.expectedNetEvUsd
                  ).toLocaleString('en-US')}
                </div>
                <div className="text-[9px] text-[#8B95A5] truncate">
                  {autotestResult
                    ? `Ø/Run: ${autotestResult.avgNetProfitAfterFeeUsd >= 0 ? '+' : '-'}$${Math.abs(
                        autotestResult.avgNetProfitAfterFeeUsd
                      ).toFixed(0)}`
                    : `Ø Fee: $${simResult.expectedTotalFeeUsd.toLocaleString('en-US')}`}
                </div>
              </div>

              <div className="px-3 py-2">
                <div className="text-[9px] text-[#8B95A5] uppercase">Optimal Risk / Trade</div>
                <div className="text-lg font-bold text-[#00E5FF]">
                  {simResult.optimalRiskPct.toFixed(2)}%
                </div>
                <button
                  type="button"
                  onClick={() => setRiskPerTradePct(simResult.optimalRiskPct)}
                  className="text-[9px] text-[#F59E0B] hover:underline"
                >
                  Auf {simResult.optimalRiskPct.toFixed(2)}% übernehmen
                </button>
              </div>
            </div>

            {/* Chart Section Tabs: P10/P50/P90 Fan Chart vs Risk Sweep vs Interactive Step Sandbox */}
            <div className="flex flex-col border-b border-[#263042] bg-[#07090E] shrink-0">
              <div className="px-3 py-1.5 bg-[#090D14] border-b border-[#1E2634] flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setChartTab('PATHS')}
                    className={`px-2.5 py-1 text-[10px] font-mono font-bold border whitespace-nowrap ${
                      chartTab === 'PATHS'
                        ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                        : 'border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {autotestResult ? 'PERZENTIL FAN-CHART (P10 / P50 / P90)' : 'MONTE CARLO PFADE'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartTab('RISK_SWEEP')}
                    className={`px-2.5 py-1 text-[10px] font-mono font-bold border whitespace-nowrap ${
                      chartTab === 'RISK_SWEEP'
                        ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
                        : 'border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    RISIKO-OPTIMIERUNG (0.25% – 2.50%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartTab('SANDBOX')}
                    className={`px-2.5 py-1 text-[10px] font-mono font-bold border whitespace-nowrap ${
                      chartTab === 'SANDBOX'
                        ? 'border-[#089981] bg-[#089981]/15 text-[#089981]'
                        : 'border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    TRADE-STEP SANDBOX
                  </button>
                </div>

                <div className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                  {autotestResult ? (
                    <span>
                      <span className="text-[#089981]">P90</span> ·{' '}
                      <span className="text-[#00E5FF]">P50 Median</span> ·{' '}
                      <span className="text-[#F59E0B]">P10</span>
                      {inspectedRunIdx !== null && (
                        <>
                          {' · '}
                          <span className="text-[#E6EDF3]">Run #{inspectedRunIdx + 1}</span>
                        </>
                      )}
                    </span>
                  ) : (
                    <span>
                      MaxDD -{customPreset.maxTotalLossPct}% ({customPreset.drawdownMode})
                    </span>
                  )}
                </div>
              </div>

              {chartTab === 'PATHS' && (
                <div className="h-[220px] w-full p-1">
                  <svg viewBox={`0 0 ${MC_W} ${MC_H}`} className="w-full h-full">
                    {/* Account Baseline */}
                    <line
                      x1={PAD_L}
                      y1={yForMcEq(customPreset.accountSizeUsd)}
                      x2={MC_W - PAD_R}
                      y2={yForMcEq(customPreset.accountSizeUsd)}
                      stroke="#334155"
                      strokeDasharray="3 3"
                      strokeWidth="1"
                    />
                    {/* Target */}
                    <line
                      x1={PAD_L}
                      y1={yForMcEq(customPreset.accountSizeUsd * (1 + primaryMcTargetPct / 100))}
                      x2={MC_W - PAD_R}
                      y2={yForMcEq(customPreset.accountSizeUsd * (1 + primaryMcTargetPct / 100))}
                      stroke="#089981"
                      strokeDasharray="4 2"
                      strokeWidth="1.2"
                    />
                    <text
                      x={MC_W - PAD_R + 4}
                      y={yForMcEq(customPreset.accountSizeUsd * (1 + primaryMcTargetPct / 100)) + 3}
                      fill="#089981"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      +${((customPreset.accountSizeUsd * primaryMcTargetPct) / 100).toFixed(0)}
                    </text>

                    {/* Max DD Floor */}
                    <line
                      x1={PAD_L}
                      y1={yForMcEq(
                        customPreset.accountSizeUsd * (1 - customPreset.maxTotalLossPct / 100)
                      )}
                      x2={MC_W - PAD_R}
                      y2={yForMcEq(
                        customPreset.accountSizeUsd * (1 - customPreset.maxTotalLossPct / 100)
                      )}
                      stroke="#F23645"
                      strokeDasharray="4 2"
                      strokeWidth="1.2"
                    />
                    <text
                      x={MC_W - PAD_R + 4}
                      y={
                        yForMcEq(
                          customPreset.accountSizeUsd * (1 - customPreset.maxTotalLossPct / 100)
                        ) + 3
                      }
                      fill="#F23645"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      -${((customPreset.accountSizeUsd * customPreset.maxTotalLossPct) / 100).toFixed(0)}
                    </text>

                    {autotestResult ? (
                      <>
                        {/* Background sample of runs */}
                        {autotestResult.runs.slice(0, 35).map((r) => {
                          if (r.equitySeries.length < 2) return null;
                          const pts = r.equitySeries
                            .map(
                              (v, idx) =>
                                `${xForMcDay(idx, mcChartBounds.maxDays).toFixed(1)},${yForMcEq(v).toFixed(1)}`
                            )
                            .join(' ');
                          return (
                            <polyline
                              key={`bg-run-${r.runIndex}`}
                              fill="none"
                              stroke={r.passed ? '#089981' : '#F23645'}
                              strokeOpacity="0.16"
                              strokeWidth="0.9"
                              points={pts}
                            />
                          );
                        })}

                        {/* P10, P50, P90 Quantile Curves */}
                        {autotestResult.percentileCurves.p10.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#F59E0B"
                            strokeWidth="1.8"
                            strokeDasharray="4 2"
                            points={autotestResult.percentileCurves.p10
                              .map(
                                (v, idx) =>
                                  `${xForMcDay(idx, mcChartBounds.maxDays).toFixed(1)},${yForMcEq(v).toFixed(1)}`
                              )
                              .join(' ')}
                          />
                        )}
                        {autotestResult.percentileCurves.p50.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#00E5FF"
                            strokeWidth="2.4"
                            points={autotestResult.percentileCurves.p50
                              .map(
                                (v, idx) =>
                                  `${xForMcDay(idx, mcChartBounds.maxDays).toFixed(1)},${yForMcEq(v).toFixed(1)}`
                              )
                              .join(' ')}
                          />
                        )}
                        {autotestResult.percentileCurves.p90.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#089981"
                            strokeWidth="1.8"
                            points={autotestResult.percentileCurves.p90
                              .map(
                                (v, idx) =>
                                  `${xForMcDay(idx, mcChartBounds.maxDays).toFixed(1)},${yForMcEq(v).toFixed(1)}`
                              )
                              .join(' ')}
                          />
                        )}

                        {/* Inspected Run Highlight */}
                        {inspectedRunIdx !== null &&
                          autotestResult.runs[inspectedRunIdx] &&
                          autotestResult.runs[inspectedRunIdx].equitySeries.length > 1 && (
                            <polyline
                              fill="none"
                              stroke="#FFFFFF"
                              strokeWidth="2.2"
                              points={autotestResult.runs[inspectedRunIdx].equitySeries
                                .map(
                                  (v, idx) =>
                                    `${xForMcDay(idx, mcChartBounds.maxDays).toFixed(1)},${yForMcEq(v).toFixed(1)}`
                                )
                                .join(' ')}
                            />
                          )}
                      </>
                    ) : (
                      simResult.samplePaths.map((sp) => {
                        if (sp.equitySeries.length < 2) return null;
                        const pts = sp.equitySeries
                          .map(
                            (val, idx) =>
                              `${xForMcDay(idx, mcChartBounds.maxDays).toFixed(1)},${yForMcEq(val).toFixed(1)}`
                          )
                          .join(' ');
                        const stroke =
                          sp.outcome === 'PASSED_FUNDED'
                            ? '#089981'
                            : sp.outcome === 'TIMED_OUT'
                              ? '#F59E0B'
                              : '#F23645';
                        return (
                          <polyline
                            key={`mc-path-${sp.id}`}
                            fill="none"
                            stroke={stroke}
                            strokeOpacity={sp.outcome === 'PASSED_FUNDED' ? 0.5 : 0.24}
                            strokeWidth="1"
                            points={pts}
                          />
                        );
                      })
                    )}

                    <text x={PAD_L} y={MC_H - 5} fill="#64748B" fontSize="8.5" fontFamily="JetBrains Mono, monospace">
                      Tag 0
                    </text>
                    <text
                      x={MC_W - PAD_R}
                      y={MC_H - 5}
                      textAnchor="end"
                      fill="#64748B"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      Tag {Math.max(1, mcChartBounds.maxDays - 1)}
                    </text>
                  </svg>
                </div>
              )}

              {chartTab === 'RISK_SWEEP' && (
                <div className="h-[220px] overflow-y-auto p-3">
                  <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                    <thead>
                      <tr className="border-b border-[#263042] text-[10px] text-[#8B95A5]">
                        <th className="py-1.5 pr-3">RISK / TRADE</th>
                        <th className="py-1.5 pr-3 text-right">PASS %</th>
                        <th className="py-1.5 pr-3 text-right">DAILY BREACH</th>
                        <th className="py-1.5 pr-3 text-right">MAX DD BREACH</th>
                        <th className="py-1.5 pr-3 text-right">ERW. VERSUCHE</th>
                        <th className="py-1.5 text-right">NETTO EV ($)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2634]">
                      {simResult.riskSweep.map((row) => {
                        const isOptimal = row.riskPct === simResult.optimalRiskPct;
                        const isSelected = Math.abs(row.riskPct - riskPerTradePct) < 0.03;
                        return (
                          <tr
                            key={row.riskPct}
                            onClick={() => setRiskPerTradePct(row.riskPct)}
                            className={`cursor-pointer ${
                              isSelected
                                ? 'bg-[#00E5FF]/15'
                                : isOptimal
                                  ? 'bg-[#089981]/10'
                                  : 'hover:bg-[#131924]'
                            }`}
                          >
                            <td className="py-1.5 pr-3 font-bold text-[#E6EDF3]">
                              {row.riskPct.toFixed(2)}%
                              {isOptimal && (
                                <span className="ml-2 text-[9px] text-[#089981]">OPTIMAL</span>
                              )}
                            </td>
                            <td className="py-1.5 pr-3 text-right font-bold text-[#089981]">
                              {row.passPct.toFixed(1)}%
                            </td>
                            <td className="py-1.5 pr-3 text-right text-[#F59E0B]">
                              {row.breachDailyPct.toFixed(1)}%
                            </td>
                            <td className="py-1.5 pr-3 text-right text-[#F23645]">
                              {row.breachTotalPct.toFixed(1)}%
                            </td>
                            <td className="py-1.5 pr-3 text-right text-[#E6EDF3]">
                              {row.expectedAttempts.toFixed(1)}×
                            </td>
                            <td
                              className={`py-1.5 text-right font-bold ${
                                row.expectedNetEvUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {row.expectedNetEvUsd >= 0 ? '+' : '-'}$
                              {Math.abs(row.expectedNetEvUsd).toLocaleString('en-US')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {chartTab === 'SANDBOX' && (
                <div className="p-3 space-y-2 bg-[#0B0F15]">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[11px] font-mono tabular-nums text-[#E6EDF3]">
                      Test-Sandbox #{liveAttempt.seed} · Phase{' '}
                      {liveAttempt.phase === 3 ? 'FUNDED' : liveAttempt.phase} · Tag{' '}
                      {liveAttempt.phaseDay}/{liveSnap.maxTradingDays} · Equity $
                      {liveAttempt.equityUsd.toLocaleString('en-US')}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={liveAttempt.outcome !== 'ACTIVE'}
                        onClick={() => setIsAutoStepping((v) => !v)}
                        className="px-2.5 py-1 border border-[#089981] bg-[#089981]/15 text-[#089981] text-[10px] font-mono font-bold flex items-center gap-1 disabled:opacity-40"
                      >
                        {isAutoStepping ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                        <span>{isAutoStepping ? 'PAUSE' : 'AUTO'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={liveAttempt.outcome !== 'ACTIVE'}
                        onClick={() =>
                          setLiveAttempt((prev) => stepLiveAttemptOneDay(prev, simConfig))
                        }
                        className="px-2.5 py-1 border border-[#263042] bg-[#07090E] text-[#E6EDF3] text-[10px] font-mono font-bold flex items-center gap-1 disabled:opacity-40"
                      >
                        <StepForward className="w-3 h-3" />
                        <span>+1 TAG</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleNewLiveAttempt}
                        className="px-2.5 py-1 border border-[#263042] bg-[#07090E] text-[#8B95A5] text-[10px] font-mono font-bold flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>NEU</span>
                      </button>
                    </div>
                  </div>
                  <svg viewBox={`0 0 ${LIVE_W} ${LIVE_H}`} className="w-full h-[155px] block bg-[#07090E] border border-[#1E2634]">
                    <line
                      x1={PAD_L}
                      y1={yForLiveEq(liveAttempt.phaseTargetUsd)}
                      x2={LIVE_W - PAD_R}
                      y2={yForLiveEq(liveAttempt.phaseTargetUsd)}
                      stroke="#089981"
                      strokeDasharray="4 2"
                      strokeWidth="1.1"
                    />
                    {liveAttempt.floorHistory.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#F59E0B"
                        strokeWidth="1.5"
                        strokeDasharray="4 2"
                        points={liveAttempt.floorHistory
                          .map((val, idx) => `${xForLiveStep(idx).toFixed(1)},${yForLiveEq(val).toFixed(1)}`)
                          .join(' ')}
                      />
                    )}
                    {liveAttempt.equityHistory.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#00E5FF"
                        strokeWidth="2.1"
                        points={liveAttempt.equityHistory
                          .map((val, idx) => `${xForLiveStep(idx).toFixed(1)},${yForLiveEq(val).toFixed(1)}`)
                          .join(' ')}
                      />
                    )}
                    {hoveredTradeIdx !== null && liveAttempt.trades[hoveredTradeIdx] && (
                      <text x={PAD_L + 4} y={LIVE_PAD_T + 10} fill="#00E5FF" fontSize="9" fontFamily="JetBrains Mono, monospace">
                        Trade #{liveAttempt.trades[hoveredTradeIdx].tradeNum}: ${liveAttempt.trades[hoveredTradeIdx].equityAfterUsd}
                      </text>
                    )}
                  </svg>
                </div>
              )}
            </div>

            {/* Run-by-Run Inspector Table */}
            <div className="flex-1 flex flex-col min-h-[200px] bg-[#0B0F15]">
              <div className="px-3 py-1.5 bg-[#090D14] border-b border-[#1E2634] flex items-center justify-between gap-2 shrink-0">
                <div className="text-[10px] font-mono font-bold uppercase text-[#8B95A5]">
                  EINZELDURCHLAUF-INSPEKTOR{' '}
                  {autotestResult
                    ? `(${filteredRuns.length} von ${autotestResult.outerRunsN} Durchläufen · Klick hebt Pfad im Chart hervor)`
                    : '(Starte Autotest, um N Durchläufe zu analysieren)'}
                </div>
                {autotestResult && (
                  <div className="flex items-center gap-1 text-[10px] font-mono">
                    {(['ALL', 'PASSED', 'FAILED'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setRunOutcomeFilter(f)}
                        className={`px-2 py-0.5 border ${
                          runOutcomeFilter === f
                            ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                            : 'border-[#1E2634] text-[#8B95A5]'
                        }`}
                      >
                        {f === 'ALL' ? 'ALLE' : f === 'PASSED' ? 'BESTANDEN' : 'GESCHEITERT'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto px-3 py-1.5">
                {!autotestResult ? (
                  <div className="py-10 text-center text-xs font-mono text-[#8B95A5]">
                    Wähle oben N (z. B. 100×) und klicke auf{' '}
                    <span className="text-[#00E5FF] font-bold">AUTOTEST STARTEN</span>. Jeder Lauf generiert
                    einen frischen Monte-Carlo-Pfad inklusive Spread, Kommission, Slippage &amp; Intraday-MAE-Check.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                    <thead>
                      <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                        <th className="py-1 pr-2">RUN</th>
                        <th className="py-1 pr-2">SEED</th>
                        <th className="py-1 pr-2">ERGEBNIS</th>
                        <th className="py-1 pr-2 text-right">TAGE</th>
                        <th className="py-1 pr-2 text-right">TRADES</th>
                        <th className="py-1 pr-2 text-right">MAX DD</th>
                        <th className="py-1 text-right">NETTO-PNL ($)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2634]/60">
                      {filteredRuns.slice(0, 250).map((run: PropFirmAutotestRunSummary) => {
                        const isInspected = inspectedRunIdx === run.runIndex - 1;
                        return (
                          <tr
                            key={run.runIndex}
                            onClick={() => {
                              setInspectedRunIdx(isInspected ? null : run.runIndex - 1);
                              setChartTab('PATHS');
                            }}
                            className={`cursor-pointer ${
                              isInspected ? 'bg-[#00E5FF]/15' : 'hover:bg-[#131924]'
                            }`}
                          >
                            <td className="py-1 pr-2 font-bold text-[#E6EDF3]">#{run.runIndex}</td>
                            <td className="py-1 pr-2 text-[#8B95A5]">{run.seed}</td>
                            <td
                              className={`py-1 pr-2 font-bold ${
                                run.passed ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {run.passed
                                ? 'PASSED FUNDED'
                                : `${run.outcome} (${run.failReason})`}
                            </td>
                            <td className="py-1 pr-2 text-right text-[#E6EDF3]">{run.daysToEnd}d</td>
                            <td className="py-1 pr-2 text-right text-[#E6EDF3]">{run.tradesCount}</td>
                            <td className="py-1 pr-2 text-right text-[#F59E0B]">
                              -{run.maxDrawdownPct.toFixed(2)}%
                            </td>
                            <td
                              className={`py-1 text-right font-bold ${
                                run.netProfitUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {run.netProfitUsd >= 0 ? '+' : '-'}$
                              {Math.abs(run.netProfitUsd).toFixed(0)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}

        {/* =================================================================
            TAB 2: VERIFIZIERTE SETUPS
        ================================================================= */}
        {arenaTab === 'VERIFIED_SETUPS' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[#1E2634] pb-2">
              <div>
                <div className="text-xs font-mono font-bold uppercase text-[#F59E0B]">
                  PERSISTENT GESPEICHERTE STRATEGIE × PROP-FIRM SETUPS
                </div>
                <div className="text-[10px] font-mono text-[#8B95A5]">
                  Server-JSON + lokaler Spiegel · Klicke 2+ Checkboxen für den direkten Seitenvergleich
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={setupSearch}
                  onChange={(e) => setSetupSearch(e.target.value)}
                  placeholder="Strategie, Firm oder Symbol filtern..."
                  className="bg-[#0B0F15] border border-[#263042] px-2.5 py-1 text-[11px] font-mono text-[#E6EDF3] w-56"
                />
                <button
                  type="button"
                  onClick={() => setArenaTab('AUTOTEST')}
                  className="px-2.5 py-1 border border-[#00E5FF]/60 bg-[#00E5FF]/10 text-[#00E5FF] text-[10px] font-mono font-bold whitespace-nowrap"
                >
                  + NEUER AUTOTEST
                </button>
              </div>
            </div>

            {/* Comparison Matrix if 2+ setups selected */}
            {comparedSetups.length >= 2 && (
              <div className="p-3 bg-[#0B0F15] border border-[#F59E0B]/50 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-mono font-bold text-[#F59E0B]">
                  <span>SEITENVERGLEICH ({comparedSetups.length} SETUPS)</span>
                  <button
                    type="button"
                    onClick={() => setCompareSetupIds([])}
                    className="text-[#8B95A5] hover:text-[#E6EDF3]"
                  >
                    Auswahl leeren
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                    <thead>
                      <tr className="border-b border-[#263042] text-[10px] text-[#8B95A5]">
                        <th className="py-1 pr-3">KENNZAHL</th>
                        {comparedSetups.map((s) => (
                          <th key={s.id} className="py-1 pr-3 text-[#E6EDF3]">
                            {s.strategy.name} × {s.preset.firmName}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2634]">
                      <tr>
                        <td className="py-1 pr-3 text-[#8B95A5]">Pass-Rate (N)</td>
                        {comparedSetups.map((s) => (
                          <td key={s.id} className="py-1 pr-3 font-bold text-[#089981]">
                            {s.validation.rawPassRatePct.toFixed(1)}% ({s.validation.outerRunsN}×)
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1 pr-3 text-[#8B95A5]">Wilson LCB95</td>
                        {comparedSetups.map((s) => (
                          <td key={s.id} className="py-1 pr-3 text-[#00E5FF]">
                            {s.validation.wilsonLowerPct.toFixed(1)}%
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1 pr-3 text-[#8B95A5]">DD95 / Daily Breach</td>
                        {comparedSetups.map((s) => (
                          <td key={s.id} className="py-1 pr-3 text-[#F59E0B]">
                            {s.validation.dd95Pct.toFixed(1)}% / {s.validation.dailyBreachRatePct.toFixed(1)}%
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1 pr-3 text-[#8B95A5]">DSR / PBO</td>
                        {comparedSetups.map((s) => (
                          <td key={s.id} className="py-1 pr-3 text-[#E6EDF3]">
                            {s.validation.dsrProbability.toFixed(2)} / {s.validation.pboProbability.toFixed(2)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1 pr-3 text-[#8B95A5]">Erw. Netto-EV ($)</td>
                        {comparedSetups.map((s) => (
                          <td
                            key={s.id}
                            className={`py-1 pr-3 font-bold ${
                              s.validation.expectedEvUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            {s.validation.expectedEvUsd >= 0 ? '+' : '-'}$
                            {Math.abs(s.validation.expectedEvUsd).toLocaleString('en-US')}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {filteredSetups.length === 0 ? (
              <div className="p-8 bg-[#0B0F15] border border-[#263042] text-center space-y-2">
                <div className="text-xs font-mono text-[#E6EDF3] font-bold">
                  Noch keine verifizierten Setups gespeichert
                </div>
                <div className="text-[11px] font-mono text-[#8B95A5]">
                  Führe im Tab &bdquo;AUTOTEST &amp; MONTE CARLO&ldquo; einen N-Durchlauf-Test aus und klicke
                  auf &bdquo;ERGEBNIS &amp; SETUP SPEICHERN&ldquo;.
                </div>
                <button
                  type="button"
                  onClick={() => setArenaTab('AUTOTEST')}
                  className="px-3 py-1.5 border border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF] text-[11px] font-mono font-bold"
                >
                  ZUM AUTOTEST WECHSELN
                </button>
              </div>
            ) : (
              <div className="bg-[#0B0F15] border border-[#263042] overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                  <thead>
                    <tr className="border-b border-[#263042] bg-[#090D14] text-[10px] text-[#8B95A5]">
                      <th className="py-2 px-2 w-8">VGL</th>
                      <th className="py-2 px-2">STRATEGIE × CHALLENGE</th>
                      <th className="py-2 px-2">STATUS</th>
                      <th className="py-2 px-2 text-right">PASS % (N)</th>
                      <th className="py-2 px-2 text-right">LCB95</th>
                      <th className="py-2 px-2 text-right">DD95 / DAILY</th>
                      <th className="py-2 px-2 text-right">DSR / PBO</th>
                      <th className="py-2 px-2 text-right">NETTO-EV</th>
                      <th className="py-2 px-2 text-right">AKTIONEN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]">
                    {filteredSetups.map((setup) => {
                      const stMeta = validationStatusText(setup.validation.validationStatus);
                      const checked = compareSetupIds.includes(setup.id);
                      return (
                        <tr key={setup.id} className="hover:bg-[#131924]">
                          <td className="py-2 px-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setCompareSetupIds((prev) =>
                                  checked
                                    ? prev.filter((x) => x !== setup.id)
                                    : [...prev, setup.id]
                                )
                              }
                              className="accent-[#F59E0B]"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <div className="font-bold text-[#E6EDF3]">
                              {setup.strategy.name} × {setup.preset.firmName} ({setup.preset.challengeName})
                            </div>
                            <div className="text-[10px] text-[#8B95A5]">
                              {setup.strategy.symbol} {setup.strategy.timeframe} · Risk{' '}
                              {setup.strategy.riskPerTradePct}% · Konto{' '}
                              {formatKSize(setup.preset.accountSizeUsd)} · Ø {setup.validation.avgDaysToPass}d
                            </div>
                          </td>
                          <td className="py-2 px-2">
                            <span className={`px-1.5 py-0.5 border text-[9px] font-bold ${stMeta.bgClass} ${stMeta.colorClass}`}>
                              {stMeta.label}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right font-bold text-[#089981]">
                            {setup.validation.rawPassRatePct.toFixed(1)}% ({setup.validation.outerRunsN}×)
                          </td>
                          <td className="py-2 px-2 text-right text-[#00E5FF]">
                            {setup.validation.wilsonLowerPct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-2 text-right text-[#F59E0B]">
                            {setup.validation.dd95Pct.toFixed(1)}% / {setup.validation.dailyBreachRatePct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-2 text-right text-[#E6EDF3]">
                            {setup.validation.dsrProbability.toFixed(2)} / {setup.validation.pboProbability.toFixed(2)}
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-bold ${
                              setup.validation.expectedEvUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            {setup.validation.expectedEvUsd >= 0 ? '+' : '-'}$
                            {Math.abs(setup.validation.expectedEvUsd).toLocaleString('en-US')}
                          </td>
                          <td className="py-2 px-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleLoadSetupIntoSimulator(setup)}
                                className="px-2 py-1 border border-[#263042] bg-[#07090E] hover:border-[#00E5FF] text-[#00E5FF] text-[10px] whitespace-nowrap"
                              >
                                Simulator
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleStartLivePaperFromCurrent(
                                    setup.preset,
                                    setup.strategy,
                                    setup.id,
                                    setup.label
                                  )
                                }
                                className="px-2 py-1 border border-[#089981]/60 bg-[#089981]/15 hover:bg-[#089981]/25 text-[#089981] text-[10px] whitespace-nowrap"
                              >
                                Live-Paper
                              </button>
                              <button
                                type="button"
                                title="Setup löschen"
                                onClick={() => void handleDeleteSetup(setup.id)}
                                className="p-1 border border-[#263042] hover:border-[#F23645] text-[#8B95A5] hover:text-[#F23645]"
                              >
                                <Trash2 className="w-3 h-3" />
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
        )}

        {/* =================================================================
            TAB 3: MULTI-SESSION LIVE-PAPER-COCKPIT (100% LIVE OHLC + 24/7 SERVER WATCHER)
        ================================================================= */}
        {arenaTab === 'LIVE_COCKPIT' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3">
            {/* Top Multi-Session Control & Capacity Bar */}
            <div className="p-3 bg-[#0B0F15] border border-[#263042] flex items-center justify-between gap-3 flex-wrap">
              <div>
                <div className="text-xs font-mono font-bold text-[#089981] uppercase">
                  PARALLELES LIVE-PAPER-COCKPIT (100% LIVE-OHLC · 24/7 WATCHER)
                </div>
                <div className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                  Sessions: <span className="text-[#E6EDF3] font-bold">{liveSessions.length}</span> /{' '}
                  {maxConcurrentLiveSessions} ·{' '}
                  <span className="text-[#089981] font-bold">{activeLiveSessionsCount} aktiv</span> ·
                  Shared Live-OHLC Cache pro Symbol/Timeframe · 00:00 UTC Reset &amp; MAE-Prüfung
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {activeLiveSessionsCount > 0 && (
                  <button
                    type="button"
                    disabled={liveActionBusy}
                    onClick={() => void handleManualTick()}
                    className="px-2.5 py-1.5 border border-[#00E5FF]/60 bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 text-[#00E5FF] text-[10px] font-mono font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>ALLE AKTIVEN TICKEN ({activeLiveSessionsCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={liveActionBusy}
                  onClick={() => setIsLaunchPanelOpen((prev) => !prev)}
                  className={`px-3 py-1.5 border text-[10px] font-mono font-bold flex items-center gap-1.5 whitespace-nowrap ${
                    isLaunchPanelOpen
                      ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]'
                      : 'border-[#089981] bg-[#089981]/20 hover:bg-[#089981]/30 text-[#089981]'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isLaunchPanelOpen ? 'LAUNCH-PANEL SCHLIESSEN' : 'NEUE LIVE-SESSION'}</span>
                </button>
              </div>
            </div>

            {liveError && (
              <div className="px-3 py-2 bg-[#251115] border border-[#F23645]/60 text-[11px] font-mono text-[#FCA5A5]">
                {liveError}
              </div>
            )}

            {liveSessions.length >= maxConcurrentLiveSessions && (
              <div className="px-3 py-2 bg-[#221A0E] border border-[#F59E0B]/60 text-[11px] font-mono text-[#F59E0B]">
                Maximale Kapazität erreicht ({maxConcurrentLiveSessions}/{maxConcurrentLiveSessions} parallele Live-Paper-Sessions). Entferne unten eine abgeschlossene oder pausierte Session, um eine neue anzulegen.
              </div>
            )}

            {/* Parallel Session Launch Builder */}
            {(isLaunchPanelOpen || liveSessions.length === 0) && (
              <div className="p-3 bg-[#0B0F15] border border-[#263042] space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[#1E2634] pb-2">
                  <div className="text-[11px] font-mono font-bold text-[#E6EDF3] uppercase">
                    NEUE PARALLELE LIVE-PAPER-CHALLENGE ANLEGEN
                  </div>
                  <div className="text-[10px] font-mono text-[#8B95A5]">
                    Keine echte Broker-Orderausführung · Unabhängige Kontoführung pro Plattform &amp; Strategie
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 font-mono text-[11px]">
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase text-[#8B95A5]">
                      1. Prop-Firm Regelwerk / Challenge
                    </span>
                    <select
                      value={launchPresetId}
                      onChange={(e) => setLaunchPresetId(e.target.value)}
                      className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                    >
                      <option value="CURRENT_SIDEBAR">
                        Aktuelle Sidebar-Regeln ({customPreset.firmName} · {customPreset.challengeName})
                      </option>
                      {PROP_FIRM_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.firmName} · {p.challengeName} (${p.feeUsd} / {formatKSize(p.accountSizeUsd)})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase text-[#8B95A5]">
                      2. Strategie / Verifiziertes Setup
                    </span>
                    <select
                      value={launchStrategySource}
                      onChange={(e) => handleSelectLaunchSource(e.target.value)}
                      className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                    >
                      <option value="CURRENT_SIDEBAR">
                        Aktuelle Arena/Terminal-Konfiguration ({activeStrategy?.name || `${activeSymbol} Studio`})
                      </option>
                      {savedStrategies.length > 0 && (
                        <optgroup label="Gespeicherte Terminal-Strategien">
                          {savedStrategies.map((st) => (
                            <option key={st.id} value={`SAVED_STRATEGY:${st.id}`}>
                              {st.name} ({st.symbol} {st.timeframe} · {st.templateType})
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {persistentState.setups.length > 0 && (
                        <optgroup label="Verifizierte Prop-Firm Setups">
                          {persistentState.setups.map((su) => (
                            <option key={su.id} value={`VERIFIED_SETUP:${su.id}`}>
                              {su.strategy.name} × {su.preset.firmName} ({su.validation.rawPassRatePct.toFixed(0)}%)
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[10px] uppercase text-[#8B95A5]">3. Symbol</span>
                      <input
                        type="text"
                        value={launchSymbol}
                        onChange={(e) => setLaunchSymbol(e.target.value.toUpperCase())}
                        placeholder="BTC/USD"
                        className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10px] uppercase text-[#8B95A5]">Timeframe</span>
                      <select
                        value={launchTimeframe}
                        onChange={(e) =>
                          setLaunchTimeframe(e.target.value as PropFirmStrategySnapshot['timeframe'])
                        }
                        className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                      >
                        {(['1m', '5m', '15m', '1h', '4h', '1d'] as const).map((tf) => (
                          <option key={tf} value={tf}>
                            {tf}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2 items-end">
                    <label className="block space-y-1">
                      <span className="text-[10px] uppercase text-[#8B95A5]">Risk % / Trade</span>
                      <input
                        type="number"
                        min={0.1}
                        max={5}
                        step={0.05}
                        value={launchRiskPct}
                        onChange={(e) =>
                          setLaunchRiskPct(Math.min(5, Math.max(0.1, Number(e.target.value) || 0.75)))
                        }
                        className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3] tabular-nums"
                      />
                    </label>

                    <label className="flex items-center gap-2 pb-1.5 cursor-pointer text-[10px] text-[#E6EDF3]">
                      <input
                        type="checkbox"
                        checked={launchAutoTrade}
                        onChange={(e) => setLaunchAutoTrade(e.target.checked)}
                        className="accent-[#089981]"
                      />
                      <span>Auto-Strategie</span>
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  <div className="text-[10px] font-mono text-[#8B95A5]">
                    Tipp: Du kannst z. B. BTC/USD auf Kraken Funded, ETH/USD auf FTMO und SOL/USD auf Apex gleichzeitig testen.
                  </div>
                  <button
                    type="button"
                    disabled={liveActionBusy || liveSessions.length >= maxConcurrentLiveSessions}
                    onClick={() => void handleLaunchCustomParallelSession()}
                    className="px-4 py-1.5 border border-[#089981] bg-[#089981]/20 hover:bg-[#089981]/30 text-[#089981] text-xs font-mono font-bold flex items-center gap-2 whitespace-nowrap disabled:opacity-40"
                  >
                    <Rocket className="w-4 h-4" />
                    <span>
                      PARALLEL STARTEN ({liveSessions.length}/{maxConcurrentLiveSessions})
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Overview Grid of all concurrent Live-Paper Sessions */}
            {liveSessions.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase text-[#8B95A5]">
                  <span>
                    PARALLELE LIVE-SESSIONS ÜBERSICHT ({liveSessions.length}) — KLICKEN FÜR DETAIL-COCKPIT
                  </span>
                  <span>Unabhängige Kontostände, Daily-Limits &amp; Positionen</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {liveSessions.map((sess) => {
                    const isFocused = focusedSession?.id === sess.id;
                    const stMeta = liveStatusMeta(sess.status);
                    const netPnlUsd = sess.equityUsd - sess.preset.accountSizeUsd;
                    const dailyBufferUsd =
                      sess.preset.maxDailyLossPct > 0
                        ? Math.max(0, sess.equityUsd - sess.dailyFloorUsd)
                        : null;
                    const maxDdBufferUsd = Math.max(0, sess.equityUsd - sess.drawdownFloorUsd);

                    return (
                      <div
                        key={sess.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setFocusedSessionId(sess.id);
                          setManualRiskPct(sess.strategy.riskPerTradePct);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setFocusedSessionId(sess.id);
                            setManualRiskPct(sess.strategy.riskPerTradePct);
                          }
                        }}
                        className={`p-2.5 bg-[#0B0F15] border text-left cursor-pointer transition-colors space-y-2 ${
                          isFocused
                            ? 'border-[#00E5FF]'
                            : 'border-[#263042] hover:border-[#3A475E]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[11px] font-mono font-bold text-[#E6EDF3] truncate">
                              {sess.preset.firmName} · {sess.preset.challengeName}
                            </div>
                            <div className="text-[10px] font-mono text-[#00E5FF] truncate">
                              {sess.strategy.name}
                            </div>
                            <div className="text-[10px] font-mono text-[#8B95A5] tabular-nums">
                              {sess.strategy.symbol} · {sess.strategy.timeframe} · {sess.lastProvider} · Phase{' '}
                              {sess.phase === 3 ? 'FUNDED' : sess.phase}
                            </div>
                          </div>
                          <span
                            className={`text-[9px] font-mono font-bold whitespace-nowrap shrink-0 ${stMeta.colorClass}`}
                          >
                            {stMeta.label}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[#1E2634] font-mono tabular-nums text-[10px]">
                          <div>
                            <div className="text-[9px] text-[#8B95A5] uppercase">Equity / P&amp;L</div>
                            <div className="font-bold text-[#E6EDF3]">
                              ${sess.equityUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                            </div>
                            <div className={netPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'}>
                              {netPnlUsd >= 0 ? '+' : '-'}${Math.abs(netPnlUsd).toFixed(2)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9px] text-[#8B95A5] uppercase">Daily / Max DD</div>
                            <div className="text-[#F59E0B]">
                              {dailyBufferUsd !== null ? `$${dailyBufferUsd.toFixed(0)}` : '∞'}
                            </div>
                            <div className="text-[#F23645]">${maxDdBufferUsd.toFixed(0)}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[9px] text-[#8B95A5] uppercase">Pos / Trades</div>
                            <div className="text-[#E6EDF3] font-bold">
                              {sess.openPositions.length} offen
                            </div>
                            <div className="text-[#8B95A5]">{sess.trades.length} closed</div>
                          </div>
                        </div>

                        <div
                          className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#1E2634]"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="text-[9px] font-mono text-[#8B95A5] truncate">
                            {isFocused ? 'IM FOKUS' : 'Klicken für Detail'} · Tag {sess.phaseDay}/
                            {sess.preset.maxTradingDays}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {(sess.status === 'ACTIVE' || sess.status === 'PAUSED') && (
                              <button
                                type="button"
                                disabled={liveActionBusy}
                                onClick={() =>
                                  void handleLiveControl(
                                    sess.status === 'ACTIVE' ? 'PAUSE' : 'RESUME',
                                    sess.id
                                  )
                                }
                                className="px-1.5 py-0.5 border border-[#F59E0B]/50 text-[#F59E0B] text-[9px] font-mono font-bold whitespace-nowrap hover:bg-[#F59E0B]/15"
                              >
                                {sess.status === 'ACTIVE' ? 'Pause' : 'Start'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={liveActionBusy}
                              onClick={() => void handleLiveControl('REMOVE', sess.id)}
                              className="px-1.5 py-0.5 border border-[#F23645]/50 text-[#F23645] text-[9px] font-mono font-bold whitespace-nowrap hover:bg-[#F23645]/15"
                            >
                              Entfernen
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Focused Session Detail Cockpit */}
            {focusedSession && (
              <>
                {/* Live Session Header & Actions */}
                <div className="p-3 bg-[#0B0F15] border border-[#00E5FF]/50 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-mono font-bold uppercase text-[#00E5FF]">
                        DETAIL-ANSICHT ·
                      </span>
                      <span className="text-xs font-mono font-bold text-[#E6EDF3]">
                        {focusedSession.setupLabel ||
                          `${focusedSession.preset.firmName} · ${focusedSession.preset.challengeName}`}
                      </span>
                      <span className="text-[10px] font-mono text-[#00E5FF]">
                        · Phase {focusedSession.phase === 3 ? 'FUNDED' : focusedSession.phase}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold ${
                          liveStatusMeta(focusedSession.status).colorClass
                        }`}
                      >
                        · {liveStatusMeta(focusedSession.status).label}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-[#8B95A5] mt-0.5">
                      Feed: <span className="text-[#E6EDF3]">{focusedSession.lastProvider}</span> ·{' '}
                      {focusedSession.strategy.symbol} ({focusedSession.strategy.timeframe}) @{' '}
                      <span className="text-[#00E5FF] font-bold">
                        $
                        {focusedSession.lastLivePrice.toLocaleString('en-US', {
                          maximumFractionDigits: 4,
                        })}
                      </span>{' '}
                      · Strategie: <span className="text-[#E6EDF3]">{focusedSession.strategy.name}</span> ·{' '}
                      {focusedSession.lastSignalNote}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      disabled={liveActionBusy}
                      onClick={() => void handleLiveControl('TOGGLE_AUTO', focusedSession.id)}
                      className={`px-2.5 py-1 border text-[10px] font-mono font-bold whitespace-nowrap ${
                        focusedSession.autoTradeEnabled
                          ? 'border-[#089981] bg-[#089981]/15 text-[#089981]'
                          : 'border-[#263042] bg-[#07090E] text-[#8B95A5]'
                      }`}
                    >
                      AUTO-STRATEGIE: {focusedSession.autoTradeEnabled ? 'AN' : 'AUS'}
                    </button>
                    <button
                      type="button"
                      disabled={liveActionBusy || focusedSession.status !== 'ACTIVE'}
                      onClick={() => void handleManualTick(focusedSession.id)}
                      className="px-2.5 py-1 border border-[#00E5FF]/60 bg-[#00E5FF]/10 text-[#00E5FF] text-[10px] font-mono font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>SESSION TICK</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        liveActionBusy ||
                        (focusedSession.status !== 'ACTIVE' && focusedSession.status !== 'PAUSED')
                      }
                      onClick={() =>
                        void handleLiveControl(
                          focusedSession.status === 'ACTIVE' ? 'PAUSE' : 'RESUME',
                          focusedSession.id
                        )
                      }
                      className="px-2.5 py-1 border border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[#F59E0B] text-[10px] font-mono font-bold whitespace-nowrap disabled:opacity-40"
                    >
                      {focusedSession.status === 'ACTIVE' ? 'PAUSE' : 'FORTSETZEN'}
                    </button>
                    <button
                      type="button"
                      disabled={liveActionBusy}
                      onClick={() => void handleLiveControl('RESET', focusedSession.id)}
                      className="px-2.5 py-1 border border-[#263042] bg-[#07090E] text-[#E6EDF3] text-[10px] font-mono font-bold whitespace-nowrap"
                    >
                      RESET
                    </button>
                    <button
                      type="button"
                      disabled={liveActionBusy}
                      onClick={() => void handleLiveControl('REMOVE', focusedSession.id)}
                      className="px-2.5 py-1 border border-[#F23645]/50 bg-[#F23645]/10 text-[#F23645] text-[10px] font-mono font-bold whitespace-nowrap"
                    >
                      ENTFERNEN
                    </button>
                  </div>
                </div>

                {focusedSession.breachReason && (
                  <div
                    className={`px-3 py-2 border text-xs font-mono font-bold ${
                      focusedSession.status === 'PASSED_FUNDED'
                        ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
                        : 'border-[#F23645]/60 bg-[#F23645]/15 text-[#FCA5A5]'
                    }`}
                  >
                    {focusedSession.breachReason}
                  </div>
                )}

                {/* Live Buffer KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 font-mono tabular-nums">
                  <div className="p-2.5 bg-[#0B0F15] border border-[#263042]">
                    <div className="text-[9px] text-[#8B95A5] uppercase">Balance / Live Equity</div>
                    <div className="text-base font-bold text-[#E6EDF3]">
                      ${focusedSession.equityUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                    </div>
                    <div className="text-[10px] text-[#8B95A5]">
                      Bal: ${focusedSession.balanceUsd.toFixed(2)} · Float:{' '}
                      <span
                        className={
                          focusedSession.unrealizedPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                        }
                      >
                        {focusedSession.unrealizedPnlUsd >= 0 ? '+' : '-'}$
                        {Math.abs(focusedSession.unrealizedPnlUsd).toFixed(2)}
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 bg-[#0B0F15] border border-[#263042]">
                    <div className="text-[9px] text-[#8B95A5] uppercase">
                      Daily Buffer (00:00 UTC)
                    </div>
                    <div className="text-base font-bold text-[#F59E0B]">
                      {focusedSession.preset.maxDailyLossPct > 0
                        ? `$${Math.max(0, focusedSession.equityUsd - focusedSession.dailyFloorUsd).toFixed(2)}`
                        : 'Kein Limit'}
                    </div>
                    <div className="text-[10px] text-[#8B95A5]">
                      Basis max(Bal,Eq): ${focusedSession.dailyBaselineUsd.toFixed(0)} · Floor $
                      {focusedSession.dailyFloorUsd.toFixed(0)}
                    </div>
                  </div>

                  <div className="p-2.5 bg-[#0B0F15] border border-[#263042]">
                    <div className="text-[9px] text-[#8B95A5] uppercase">
                      Max DD Buffer ({focusedSession.preset.drawdownMode})
                    </div>
                    <div className="text-base font-bold text-[#F23645]">
                      ${Math.max(0, focusedSession.equityUsd - focusedSession.drawdownFloorUsd).toFixed(2)}
                    </div>
                    <div className="text-[10px] text-[#8B95A5]">
                      Floor: ${focusedSession.drawdownFloorUsd.toFixed(0)} · HWM $
                      {focusedSession.highWaterMarkUsd.toFixed(0)}
                    </div>
                  </div>

                  <div className="p-2.5 bg-[#0B0F15] border border-[#263042]">
                    <div className="text-[9px] text-[#8B95A5] uppercase">Phase-Ziel &amp; Tage</div>
                    <div className="text-base font-bold text-[#089981]">
                      ${focusedSession.phaseTargetUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </div>
                    <div className="text-[10px] text-[#8B95A5]">
                      Tag {focusedSession.phaseDay}/{focusedSession.preset.maxTradingDays} (Min{' '}
                      {focusedSession.preset.minTradingDays}) · Fees ${focusedSession.totalFeesPaidUsd.toFixed(2)}
                    </div>
                  </div>
                </div>

                {/* Live Equity & Drawdown Floor Chart + Manual Live-OHLC Order Bar */}
                <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[10px] font-mono text-[#8B95A5]">
                      LIVE-OHLC EQUITY &amp; FLOOR VERLAUF ·{' '}
                      <span className="text-[#00E5FF]">Equity</span> ·{' '}
                      <span className="text-[#F59E0B]">DD-Floor</span> ·{' '}
                      <span className="text-[#F23645]">Daily-Floor</span> ·{' '}
                      <span className="text-[#089981]">Phase-Ziel</span>
                    </div>
                    <div className="flex items-center gap-1.5 font-mono tabular-nums text-[10px]">
                      <span className="text-[#8B95A5]">Risk %:</span>
                      <input
                        type="number"
                        min={0.1}
                        max={5}
                        step={0.05}
                        value={manualRiskPct}
                        onChange={(e) => setManualRiskPct(Math.max(0.1, Number(e.target.value) || 0.5))}
                        className="w-14 bg-[#07090E] border border-[#263042] px-1.5 py-0.5 text-[#E6EDF3]"
                      />
                      <button
                        type="button"
                        disabled={liveActionBusy || focusedSession.status !== 'ACTIVE'}
                        onClick={() => void handleLiveManualOrder('LONG')}
                        className="px-2.5 py-1 border border-[#089981] bg-[#089981]/20 text-[#089981] font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <ArrowUpRight className="w-3 h-3" />
                        <span>LONG MARKET</span>
                      </button>
                      <button
                        type="button"
                        disabled={liveActionBusy || focusedSession.status !== 'ACTIVE'}
                        onClick={() => void handleLiveManualOrder('SHORT')}
                        className="px-2.5 py-1 border border-[#F23645] bg-[#F23645]/20 text-[#F23645] font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                      >
                        <ArrowDownRight className="w-3 h-3" />
                        <span>SHORT MARKET</span>
                      </button>
                    </div>
                  </div>

                  <svg viewBox={`0 0 ${LIVE_W} ${LIVE_H}`} className="w-full h-[155px] block bg-[#07090E] border border-[#1E2634]">
                    <line
                      x1={PAD_L}
                      y1={yForCockpit(focusedSession.phaseTargetUsd)}
                      x2={LIVE_W - PAD_R}
                      y2={yForCockpit(focusedSession.phaseTargetUsd)}
                      stroke="#089981"
                      strokeDasharray="4 2"
                      strokeWidth="1.2"
                    />
                    <text
                      x={LIVE_W - PAD_R + 4}
                      y={yForCockpit(focusedSession.phaseTargetUsd) + 3}
                      fill="#089981"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      ${Math.round(focusedSession.phaseTargetUsd).toLocaleString('en-US')}
                    </text>

                    {focusedSession.equityHistory.length > 1 && (
                      <>
                        <polyline
                          fill="none"
                          stroke="#F23645"
                          strokeOpacity="0.55"
                          strokeWidth="1"
                          strokeDasharray="2 2"
                          points={focusedSession.equityHistory
                            .map((pt, idx) => `${xForCockpit(idx).toFixed(1)},${yForCockpit(pt.dailyFloorUsd).toFixed(1)}`)
                            .join(' ')}
                        />
                        <polyline
                          fill="none"
                          stroke="#F59E0B"
                          strokeWidth="1.5"
                          strokeDasharray="4 2"
                          points={focusedSession.equityHistory
                            .map((pt, idx) => `${xForCockpit(idx).toFixed(1)},${yForCockpit(pt.drawdownFloorUsd).toFixed(1)}`)
                            .join(' ')}
                        />
                        <polyline
                          fill="none"
                          stroke="#00E5FF"
                          strokeWidth="2.2"
                          points={focusedSession.equityHistory
                            .map((pt, idx) => `${xForCockpit(idx).toFixed(1)},${yForCockpit(pt.equityUsd).toFixed(1)}`)
                            .join(' ')}
                        />
                      </>
                    )}
                  </svg>
                </div>

                {/* Open Live Positions */}
                <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
                  <div className="text-[10px] font-mono font-bold uppercase text-[#E6EDF3]">
                    OFFENE LIVE-OHLC POSITIONEN ({focusedSession.openPositions.length})
                  </div>
                  {focusedSession.openPositions.length === 0 ? (
                    <div className="text-[11px] font-mono text-[#8B95A5] py-2">
                      Keine offenen Positionen. Strategie scannt automatisch jede neue Live-OHLC Kerze —
                      oder eröffne oben direkt eine manuelle Test-Order.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                      <thead>
                        <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                          <th className="py-1 pr-2">SYMBOL / SIDE</th>
                          <th className="py-1 pr-2 text-right">ENTRY</th>
                          <th className="py-1 pr-2 text-right">MARK</th>
                          <th className="py-1 pr-2 text-right">SL / TP</th>
                          <th className="py-1 pr-2 text-right">NOTIONAL</th>
                          <th className="py-1 pr-2 text-right">FLOAT PNL</th>
                          <th className="py-1 text-right">AKTION</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E2634]/60">
                        {focusedSession.openPositions.map((pos) => (
                          <tr key={pos.id}>
                            <td className="py-1.5 pr-2 font-bold">
                              <span className="text-[#E6EDF3]">{pos.symbol}</span>{' '}
                              <span className={pos.side === 'LONG' ? 'text-[#089981]' : 'text-[#F23645]'}>
                                {pos.side}
                              </span>
                            </td>
                            <td className="py-1.5 pr-2 text-right text-[#E6EDF3]">{pos.entryPrice}</td>
                            <td className="py-1.5 pr-2 text-right text-[#00E5FF]">{pos.currentPrice}</td>
                            <td className="py-1.5 pr-2 text-right text-[#8B95A5]">
                              {pos.stopLossPrice} / {pos.takeProfitPrice}
                            </td>
                            <td className="py-1.5 pr-2 text-right text-[#E6EDF3]">
                              ${pos.notionalUsd.toFixed(0)}
                            </td>
                            <td
                              className={`py-1.5 pr-2 text-right font-bold ${
                                pos.unrealizedPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {pos.unrealizedPnlUsd >= 0 ? '+' : '-'}$
                              {Math.abs(pos.unrealizedPnlUsd).toFixed(2)}
                            </td>
                            <td className="py-1.5 text-right">
                              <button
                                type="button"
                                disabled={liveActionBusy}
                                onClick={() => void handleCloseLivePosition(pos.id)}
                                className="px-2 py-0.5 border border-[#F23645]/60 text-[#F23645] text-[10px] hover:bg-[#F23645]/15"
                              >
                                Schließen
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Live Paper Trade Ledger */}
                <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
                  <div className="text-[10px] font-mono font-bold uppercase text-[#E6EDF3]">
                    ABGESCHLOSSENE LIVE-PAPER TRADES ({focusedSession.trades.length})
                  </div>
                  {focusedSession.trades.length === 0 ? (
                    <div className="text-[11px] font-mono text-[#8B95A5] py-2">
                      Noch keine abgeschlossenen Live-Paper-Trades in dieser Session.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                      <thead>
                        <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                          <th className="py-1 pr-2">ZEIT / PHASE</th>
                          <th className="py-1 pr-2">SIDE</th>
                          <th className="py-1 pr-2 text-right">ENTRY → EXIT</th>
                          <th className="py-1 pr-2 text-right">FEES/SLIP</th>
                          <th className="py-1 pr-2 text-right">R-MULT</th>
                          <th className="py-1 pr-2 text-right">NETTO PNL</th>
                          <th className="py-1 text-right">GRUND</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1E2634]/60">
                        {focusedSession.trades.slice(0, 60).map((t) => (
                          <tr key={t.id}>
                            <td className="py-1 pr-2 text-[#8B95A5]">
                              {new Date(t.exitTime).toLocaleTimeString('de-DE')} · P{t.phase}
                            </td>
                            <td
                              className={`py-1 pr-2 font-bold ${
                                t.side === 'LONG' ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {t.side}
                            </td>
                            <td className="py-1 pr-2 text-right text-[#E6EDF3]">
                              {t.entryPrice} → {t.exitPrice}
                            </td>
                            <td className="py-1 pr-2 text-right text-[#F59E0B]">
                              -${t.feesAndSlippageUsd.toFixed(2)}
                            </td>
                            <td
                              className={`py-1 pr-2 text-right font-bold ${
                                t.rMultiple >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {t.rMultiple >= 0 ? '+' : ''}
                              {t.rMultiple.toFixed(2)}R
                            </td>
                            <td
                              className={`py-1 pr-2 text-right font-bold ${
                                t.netPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              {t.netPnlUsd >= 0 ? '+' : '-'}${Math.abs(t.netPnlUsd).toFixed(2)}
                            </td>
                            <td className="py-1 text-right text-[#8B95A5]">{t.exitReason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}

            {/* Completed Live-Paper History Archive */}
            {persistentState.history.length > 0 && (
              <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
                <div className="text-[10px] font-mono font-bold uppercase text-[#8B95A5]">
                  ARCHIV ABGESCHLOSSENER LIVE-CHALLENGES ({persistentState.history.length})
                </div>
                <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                  <thead>
                    <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                      <th className="py-1 pr-2">CHALLENGE</th>
                      <th className="py-1 pr-2">STATUS</th>
                      <th className="py-1 pr-2 text-right">TAGE / TRADES</th>
                      <th className="py-1 text-right">NETTO-PNL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]/60">
                    {persistentState.history.slice(0, 20).map((h) => (
                      <tr key={h.id}>
                        <td className="py-1 pr-2 text-[#E6EDF3]">
                          {h.firmName} · {h.challengeName} ({h.symbol} {h.timeframe})
                        </td>
                        <td
                          className={`py-1 pr-2 font-bold ${
                            h.status === 'PASSED_FUNDED' ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {h.status}
                        </td>
                        <td className="py-1 pr-2 text-right text-[#8B95A5]">
                          {h.totalDays}d · {h.tradesCount} Trades
                        </td>
                        <td
                          className={`py-1 text-right font-bold ${
                            h.netPnlUsd >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {h.netPnlUsd >= 0 ? '+' : '-'}${Math.abs(h.netPnlUsd).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* =================================================================
            TAB 4: DEDICATED cTRADER PROP CHALLENGE METRICS & PRIORITY EXECUTION
        ================================================================= */}
        {arenaTab === 'CTRADER_LIVE' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-3 space-y-3">
            {/* 1. OAuth & Broker Connection Strip */}
            <div className="p-3 bg-[#0B0F15] border border-[#263042] flex items-center justify-between gap-3 flex-wrap">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-mono font-bold text-[#00E5FF] uppercase">
                    cTRADER OPEN API v2.0 · PROP CHALLENGE METRICS
                  </span>
                  <span
                    className={`px-2 py-0.5 border text-[9px] font-mono font-bold ${
                      ctraderStatus?.connectionState === 'CONNECTED'
                        ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
                        : ctraderStatus?.connectionState === 'ERROR'
                          ? 'border-[#F23645]/60 bg-[#F23645]/15 text-[#F23645]'
                          : 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                    }`}
                  >
                    {ctraderStatus?.oauthAuthorized
                      ? `OAUTH AKTIV · ${ctraderStatus.environment}`
                      : ctraderStatus?.credentialsConfigured
                        ? 'OAUTH BEREIT · NICHT VERBUNDEN'
                        : 'SERVER SECRETS ERFORDERLICH'}
                  </span>
                  <span className="px-2 py-0.5 border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF] text-[9px] font-mono font-bold">
                    ISOLIERT VOM PAPER-TRADING · PRIORITÄT
                  </span>
                </div>
                <div className="text-[10px] font-mono text-[#8B95A5] tabular-nums">
                  Spotware TLS Protobuf Endpoint ({ctraderStatus?.environment === 'LIVE' ? 'live.ctraderapi.com:5035' : 'demo.ctraderapi.com:5035'})
                  {ctraderStatus?.lastSyncAt
                    ? ` · Letzter Sync: ${new Date(ctraderStatus.lastSyncAt).toLocaleTimeString('de-DE')}`
                    : ' · Noch kein Kontosync'}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap font-mono text-[10px]">
                {/* Demo vs Live Environment Toggle */}
                <div className="flex border border-[#263042] bg-[#07090E]">
                  {(['DEMO', 'LIVE'] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      disabled={ctraderBusy}
                      onClick={() => void handleCtraderEnvSwitch(env)}
                      className={`px-2.5 py-1.5 font-bold ${
                        (ctraderStatus?.environment || 'DEMO') === env
                          ? env === 'LIVE'
                            ? 'bg-[#F23645]/20 text-[#F23645]'
                            : 'bg-[#00E5FF]/20 text-[#00E5FF]'
                          : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {env}
                    </button>
                  ))}
                </div>

                {ctraderStatus?.accounts && ctraderStatus.accounts.length > 0 && (
                  <select
                    aria-label="cTrader Konto auswählen"
                    value={ctraderStatus.selectedAccountId || ''}
                    disabled={ctraderBusy}
                    onChange={(e) => void handleCtraderAccountSelect(e.target.value)}
                    className="bg-[#07090E] border border-[#263042] px-2.5 py-1.5 text-[11px] font-mono text-[#E6EDF3] tabular-nums"
                  >
                    {ctraderStatus.accounts.map((acc) => (
                      <option key={acc.ctidTraderAccountId} value={acc.ctidTraderAccountId}>
                        #{acc.traderLogin} ({acc.brokerName}) · ${acc.balance.toLocaleString('en-US')} ·{' '}
                        {acc.accessRights}
                      </option>
                    ))}
                  </select>
                )}

                {!ctraderStatus?.oauthAuthorized ? (
                  <button
                    type="button"
                    disabled={ctraderBusy || !ctraderStatus?.credentialsConfigured}
                    onClick={() => void handleConnectCtraderOAuth()}
                    className="px-3 py-1.5 border border-[#00E5FF] bg-[#00E5FF]/20 hover:bg-[#00E5FF]/30 text-[#00E5FF] font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>MIT cTRADER VERBINDEN (OAUTH)</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={ctraderBusy}
                      onClick={() => void handleSyncCtraderNow()}
                      className="px-2.5 py-1.5 border border-[#00E5FF]/60 bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 text-[#00E5FF] font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>SYNC</span>
                    </button>
                    <button
                      type="button"
                      disabled={ctraderBusy}
                      onClick={() => void handleCtraderLogout()}
                      className="px-2.5 py-1.5 border border-[#F23645]/60 bg-[#F23645]/10 hover:bg-[#F23645]/20 text-[#F23645] font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>TRENNEN</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {!ctraderStatus?.credentialsConfigured && (
              <div className="p-3 bg-[#1E170A] border border-[#F59E0B]/60 text-[11px] font-mono text-[#F59E0B] space-y-1">
                <div className="font-bold">
                  cTrader Open API Portal Einrichtung erforderlich (nur einmalig in Server-Secrets)
                </div>
                <div className="text-[#E6EDF3]">
                  Registriere im Spotware Open API Portal eine App mit der Redirect-URI{' '}
                  <span className="text-[#00E5FF] select-all">
                    {ctraderStatus?.callbackUrls.active || 'https://.../auth/ctrader/callback'}
                  </span>{' '}
                  und hinterlege <span className="text-[#00E5FF]">CTRADER_CLIENT_ID</span> sowie{' '}
                  <span className="text-[#00E5FF]">CTRADER_CLIENT_SECRET</span> als Server-Secrets.
                </div>
              </div>
            )}

            {(ctraderError || ctraderStatus?.lastError) && (
              <div className="px-3 py-2 bg-[#251115] border border-[#F23645]/60 text-[11px] font-mono text-[#FCA5A5]">
                {ctraderError || ctraderStatus?.lastError}
              </div>
            )}

            {/* 2. Strategy & Challenge Binder + Two-Stage LIVE_ARMED Priority Controls */}
            <div className="p-3 bg-[#0B0F15] border border-[#263042] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[#1E2634] pb-2">
                <div className="text-[11px] font-mono font-bold text-[#E6EDF3] uppercase flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#089981]" />
                  <span>CHALLENGE-REGELWERK, STRATEGIE-BINDUNG &amp; SICHERHEITS-SCHALTER</span>
                </div>
                <div className="text-[10px] font-mono text-[#8B95A5]">
                  Pflicht-Stop-Loss · Pre-Trade DD-Guard · Getrennt von allen Paper-Ledgern
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 font-mono text-[11px]">
                <label className="block space-y-1">
                  <span className="text-[10px] uppercase text-[#8B95A5]">1. Prop Challenge (z.B. Upcomers 50K)</span>
                  <select
                    value={ctPresetId}
                    onChange={(e) => setCtPresetId(e.target.value)}
                    className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                  >
                    {PROP_FIRM_PRESETS.filter((p) => p.firmName === 'Upcomers').map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.firmName} · {p.challengeName} (${p.feeUsd})
                      </option>
                    ))}
                    <optgroup label="Weitere Prop Firms">
                      {PROP_FIRM_PRESETS.filter((p) => p.firmName !== 'Upcomers').map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.firmName} · {p.challengeName} ({formatKSize(p.accountSizeUsd)})
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] uppercase text-[#8B95A5]">2. Ausführende Strategie</span>
                  <select
                    value={ctStrategySource}
                    onChange={(e) => setCtStrategySource(e.target.value)}
                    className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                  >
                    <option value="CURRENT_SIDEBAR">
                      Aktive Arena/Terminal Strategie ({activeStrategy?.name || `${activeSymbol} Studio`})
                    </option>
                    {savedStrategies.length > 0 && (
                      <optgroup label="Gespeicherte Strategien">
                        {savedStrategies.map((st) => (
                          <option key={st.id} value={`SAVED_STRATEGY:${st.id}`}>
                            {st.name} ({st.symbol} {st.timeframe})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {persistentState.setups.length > 0 && (
                      <optgroup label="Verifizierte Prop Setups">
                        {persistentState.setups.map((su) => (
                          <option key={su.id} value={`VERIFIED_SETUP:${su.id}`}>
                            {su.strategy.name} × {su.preset.firmName} ({su.validation.rawPassRatePct.toFixed(0)}%)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>

                <div className="grid grid-cols-3 gap-1.5">
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase text-[#8B95A5]">Symbol</span>
                    <input
                      type="text"
                      value={ctSymbol}
                      onChange={(e) => setCtSymbol(e.target.value.toUpperCase())}
                      placeholder="EUR/USD"
                      className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase text-[#8B95A5]">TF</span>
                    <select
                      value={ctTimeframe}
                      onChange={(e) => setCtTimeframe(e.target.value as TimeframeId)}
                      className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                    >
                      {(['1m', '5m', '15m', '1h', '4h', '1d'] as const).map((tf) => (
                        <option key={tf} value={tf}>
                          {tf}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase text-[#8B95A5]">Phase</span>
                    <select
                      value={ctPhase}
                      onChange={(e) => setCtPhase(Number(e.target.value) as 1 | 2 | 3)}
                      className="w-full bg-[#07090E] border border-[#263042] px-2 py-1.5 text-[#E6EDF3]"
                    >
                      <option value={1}>Phase 1</option>
                      <option value={2}>Phase 2</option>
                      <option value={3}>Funded</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-1.5 tabular-nums">
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[#8B95A5]">Risk %</span>
                    <input
                      type="number"
                      min={0.1}
                      max={3}
                      step={0.05}
                      value={ctRiskPct}
                      onChange={(e) => setCtRiskPct(Math.min(3, Math.max(0.1, Number(e.target.value) || 0.5)))}
                      className="w-full bg-[#07090E] border border-[#263042] px-1.5 py-1.5 text-[#F59E0B]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[#8B95A5]">MaxPos</span>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      step={1}
                      value={ctMaxPositions}
                      onChange={(e) => setCtMaxPositions(Math.min(5, Math.max(1, Math.round(Number(e.target.value) || 1))))}
                      className="w-full bg-[#07090E] border border-[#263042] px-1.5 py-1.5 text-[#E6EDF3]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[#8B95A5]">DayStop%</span>
                    <input
                      type="number"
                      min={25}
                      max={95}
                      step={5}
                      value={ctDailyStopPct}
                      onChange={(e) => setCtDailyStopPct(Math.min(95, Math.max(25, Number(e.target.value) || 80)))}
                      className="w-full bg-[#07090E] border border-[#263042] px-1.5 py-1.5 text-[#F23645]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] text-[#8B95A5]">DDStop%</span>
                    <input
                      type="number"
                      min={25}
                      max={95}
                      step={5}
                      value={ctMaxDdStopPct}
                      onChange={(e) => setCtMaxDdStopPct(Math.min(95, Math.max(25, Number(e.target.value) || 85)))}
                      className="w-full bg-[#07090E] border border-[#263042] px-1.5 py-1.5 text-[#F23645]"
                    />
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-[#1E2634]">
                <div className="text-[10px] font-mono text-[#8B95A5] truncate max-w-xl">
                  {ctraderStatus?.binding ? (
                    <>
                      Gebunden:{' '}
                      <span className="text-[#E6EDF3] font-bold">
                        {ctraderStatus.binding.strategy.name}
                      </span>{' '}
                      → {ctraderStatus.binding.preset.firmName} {ctraderStatus.binding.preset.challengeName} ·{' '}
                      <span className="text-[#00E5FF]">
                        {ctraderStatus.binding.symbol} ({ctraderStatus.binding.timeframe})
                      </span>{' '}
                      · {ctraderStatus.binding.lastSignalNote}
                    </>
                  ) : (
                    'Noch keine Strategie an cTrader Challenge gebunden.'
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap font-mono text-[10px]">
                  <button
                    type="button"
                    disabled={ctraderBusy}
                    onClick={() => void handleBindCtraderChallenge()}
                    className="px-3 py-1.5 border border-[#00E5FF]/70 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 text-[#00E5FF] font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>STRATEGIE &amp; CHALLENGE BINDEN</span>
                  </button>

                  {ctraderStatus?.binding?.executionMode === 'LIVE_ARMED' ? (
                    <button
                      type="button"
                      disabled={ctraderBusy}
                      onClick={() => void handleToggleCtraderArm('SAFE_DISARMED')}
                      className="px-3 py-1.5 border border-[#089981] bg-[#089981]/20 hover:bg-[#089981]/30 text-[#089981] font-bold flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      <span>LIVE_ARMED (PRIORITÄT) · ENTSCHÄRFEN</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={ctraderBusy || !ctraderStatus?.binding || !ctraderStatus?.oauthAuthorized}
                      onClick={() => setCtArmConfirmOpen((v) => !v)}
                      className="px-3 py-1.5 border border-[#F59E0B]/70 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#F59E0B] font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>SAFE_DISARMED · SCHARFSCHALTEN</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={ctraderBusy || !ctraderStatus?.oauthAuthorized}
                    onClick={() => void handleEmergencyFlattenCtrader()}
                    className="px-3 py-1.5 border border-[#F23645] bg-[#F23645]/20 hover:bg-[#F23645]/30 text-[#F23645] font-bold flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>NOTFALL: ALLE POSITIONEN SCHLIESSEN</span>
                  </button>
                </div>
              </div>

              {ctArmConfirmOpen && ctraderStatus?.binding?.executionMode !== 'LIVE_ARMED' && (
                <div className="p-2.5 bg-[#231B0E] border border-[#F59E0B] flex items-center justify-between gap-3 flex-wrap font-mono text-[11px]">
                  <div className="text-[#F59E0B]">
                    <span className="font-bold">Bestätigung erforderlich:</span> LIVE_ARMED sendet echte
                    Market-Orders mit Pflicht-Stop-Loss direkt an dein cTrader Konto (#
                    {ctraderStatus?.selectedAccountId}), vorrangig und unabhängig vom Paper-Trading.
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCtArmConfirmOpen(false)}
                      className="px-2.5 py-1 border border-[#263042] bg-[#07090E] text-[#8B95A5] text-[10px]"
                    >
                      Abbrechen
                    </button>
                    <button
                      type="button"
                      disabled={ctraderBusy}
                      onClick={() => void handleToggleCtraderArm('LIVE_ARMED')}
                      className="px-3 py-1 border border-[#089981] bg-[#089981]/25 text-[#089981] font-bold text-[10px]"
                    >
                      JA, PRIORITY LIVE_ARMED AKTIVIEREN
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 3. Dedicated Prop Challenge Metrics KPI Grid */}
            {(() => {
              const m = ctraderStatus?.metrics;
              const activePreset =
                ctraderStatus?.binding?.preset ||
                PROP_FIRM_PRESETS.find((p) => p.id === ctPresetId) ||
                customPreset;
              const initBal = m?.initialBalanceUsd ?? activePreset.accountSizeUsd;
              const equityVal = m?.equityUsd ?? initBal;
              const balanceVal = m?.balanceUsd ?? initBal;
              const floatPnl = m?.unrealizedPnlUsd ?? 0;
              const progressPct = m?.targetProgressPct ?? 0;
              const dailyBuffer =
                m?.remainingDailyBufferUsd ??
                (activePreset.maxDailyLossPct > 0
                  ? initBal * (activePreset.maxDailyLossPct / 100)
                  : initBal * (activePreset.maxTotalLossPct / 100));
              const maxDdBuffer =
                m?.remainingMaxDdBufferUsd ?? initBal * (activePreset.maxTotalLossPct / 100);

              return (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 font-mono tabular-nums">
                    <div className="p-3 bg-[#0B0F15] border border-[#263042] space-y-1">
                      <div className="text-[10px] text-[#8B95A5] uppercase">
                        Live Equity &amp; Balance
                      </div>
                      <div className="text-xl font-bold text-[#E6EDF3]">
                        ${equityVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-[#8B95A5] flex items-center justify-between">
                        <span>Bal: ${balanceVal.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                        <span className={floatPnl >= 0 ? 'text-[#089981] font-bold' : 'text-[#F23645] font-bold'}>
                          Float {floatPnl >= 0 ? '+' : '-'}${Math.abs(floatPnl).toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div className="p-3 bg-[#0B0F15] border border-[#263042] space-y-1.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-[#8B95A5] uppercase">
                          Profit Ziel (Phase {m?.phase ?? ctPhase})
                        </span>
                        <span className="text-[#089981] font-bold">{progressPct.toFixed(1)}%</span>
                      </div>
                      <div className="text-xl font-bold text-[#089981]">
                        ${(m?.phaseTargetUsd ?? initBal * (1 + (activePreset.phase1TargetPct || activePreset.payoutTargetPct) / 100)).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </div>
                      <div className="w-full h-1.5 bg-[#07090E] border border-[#1E2634] overflow-hidden">
                        <div
                          className="h-full bg-[#089981]"
                          style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
                        />
                      </div>
                      <div className="text-[10px] text-[#8B95A5]">
                        Profit: {(m?.currentProfitUsd ?? 0) >= 0 ? '+' : '-'}$
                        {Math.abs(m?.currentProfitUsd ?? 0).toFixed(2)} / $
                        {(m?.targetProfitNeededUsd ?? initBal * ((activePreset.phase1TargetPct || activePreset.payoutTargetPct) / 100)).toFixed(0)}
                      </div>
                    </div>

                    <div className="p-3 bg-[#0B0F15] border border-[#263042] space-y-1">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-[#8B95A5] uppercase">Daily DD Buffer (00:00 UTC)</span>
                        <span className="text-[#F59E0B] font-bold">
                          {m ? `${m.dailyLossUsedPct.toFixed(1)}% genutzt` : 'Bereit'}
                        </span>
                      </div>
                      <div className="text-xl font-bold text-[#F59E0B]">
                        ${dailyBuffer.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-[#8B95A5]">
                        Basis ${(m?.dailyBaselineUsd ?? initBal).toFixed(0)} · Floor $
                        {(m?.dailyFloorUsd ?? initBal * (1 - activePreset.maxDailyLossPct / 100)).toFixed(0)}
                      </div>
                    </div>

                    <div className="p-3 bg-[#0B0F15] border border-[#263042] space-y-1">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-[#8B95A5] uppercase">
                          Max DD ({activePreset.drawdownMode === 'STATIC' ? 'Static' : 'Risk Shield'})
                        </span>
                        {m?.dynamicRiskShieldLocked ? (
                          <span className="text-[#089981] font-bold">SHIELD LOCKED</span>
                        ) : (
                          <span className="text-[#F23645] font-bold">
                            {m ? `${m.maxDdUsedPct.toFixed(1)}% genutzt` : `-${activePreset.maxTotalLossPct}%`}
                          </span>
                        )}
                      </div>
                      <div className="text-xl font-bold text-[#F23645]">
                        ${maxDdBuffer.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="text-[10px] text-[#8B95A5]">
                        Floor ${(m?.drawdownFloorUsd ?? initBal * (1 - activePreset.maxTotalLossPct / 100)).toFixed(0)} · HWM $
                        {(m?.highWaterMarkUsd ?? initBal).toFixed(0)}
                      </div>
                    </div>
                  </div>

                  {/* Secondary Prop Performance Strip */}
                  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 bg-[#0B0F15] border border-[#263042] divide-x divide-y xl:divide-y-0 divide-[#1E2634] font-mono tabular-nums text-[10px]">
                    <div className="p-2.5">
                      <div className="text-[#8B95A5] uppercase">Win-Rate / Trades</div>
                      <div className="text-sm font-bold text-[#E6EDF3]">
                        {m ? `${m.winRatePct.toFixed(1)}%` : '—'} · {m?.closedTradesCount ?? 0} Deals
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="text-[#8B95A5] uppercase">Profit Factor</div>
                      <div className="text-sm font-bold text-[#00E5FF]">
                        {m && m.profitFactor > 0 ? m.profitFactor.toFixed(2) : '—'}
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="text-[#8B95A5] uppercase">Realized PnL</div>
                      <div
                        className={`text-sm font-bold ${
                          (m?.realizedPnlUsd ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                        }`}
                      >
                        {(m?.realizedPnlUsd ?? 0) >= 0 ? '+' : '-'}$
                        {Math.abs(m?.realizedPnlUsd ?? 0).toFixed(2)}
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="text-[#8B95A5] uppercase">Kommission / Swaps</div>
                      <div className="text-sm font-bold text-[#F59E0B]">
                        ${(m?.totalCommissionsUsd ?? 0).toFixed(2)} / ${(m?.totalSwapsUsd ?? 0).toFixed(2)}
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="text-[#8B95A5] uppercase">Free Margin / Level</div>
                      <div className="text-sm font-bold text-[#E6EDF3]">
                        ${(m?.freeMarginUsd ?? initBal).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                        {m?.marginLevelPct != null ? ` (${m.marginLevelPct}%)` : ''}
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="text-[#8B95A5] uppercase">Tage &amp; Challenge-Status</div>
                      <div
                        className={`text-sm font-bold ${
                          m?.status === 'TARGET_REACHED'
                            ? 'text-[#089981]'
                            : m?.status === 'BREACHED'
                              ? 'text-[#F23645]'
                              : m?.status === 'DAILY_GUARD_HALTED'
                                ? 'text-[#F59E0B]'
                                : 'text-[#00E5FF]'
                        }`}
                      >
                        {m?.tradingDaysCount ?? 0}/{activePreset.minTradingDays}d · {m?.status || 'STANDBY'}
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}

            {/* 4. cTrader Equity & Floor Chart + Protected Manual Test Execution */}
            <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-[10px] font-mono text-[#8B95A5]">
                  cTRADER LIVE EQUITY &amp; FLOOR ·{' '}
                  <span className="text-[#00E5FF]">Equity</span> ·{' '}
                  <span className="text-[#F59E0B]">DD-Floor</span> ·{' '}
                  <span className="text-[#F23645]">Daily-Floor</span> ·{' '}
                  <span className="text-[#089981]">Phase-Ziel</span>
                </div>

                <div className="flex items-center gap-1.5 font-mono tabular-nums text-[10px]">
                  <span className="text-[#8B95A5]">Manual Risk %:</span>
                  <input
                    type="number"
                    min={0.1}
                    max={3}
                    step={0.05}
                    value={ctManualRiskPct}
                    onChange={(e) =>
                      setCtManualRiskPct(Math.min(3, Math.max(0.1, Number(e.target.value) || 0.5)))
                    }
                    className="w-14 bg-[#07090E] border border-[#263042] px-1.5 py-0.5 text-[#E6EDF3]"
                  />
                  <button
                    type="button"
                    disabled={
                      ctraderBusy ||
                      !ctraderStatus?.oauthAuthorized ||
                      ctraderStatus?.binding?.executionMode !== 'LIVE_ARMED'
                    }
                    onClick={() => void handleManualCtraderOrder('LONG')}
                    className="px-2.5 py-1 border border-[#089981] bg-[#089981]/20 text-[#089981] font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                  >
                    <ArrowUpRight className="w-3 h-3" />
                    <span>LONG cTRADER</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      ctraderBusy ||
                      !ctraderStatus?.oauthAuthorized ||
                      ctraderStatus?.binding?.executionMode !== 'LIVE_ARMED'
                    }
                    onClick={() => void handleManualCtraderOrder('SHORT')}
                    className="px-2.5 py-1 border border-[#F23645] bg-[#F23645]/20 text-[#F23645] font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40"
                  >
                    <ArrowDownRight className="w-3 h-3" />
                    <span>SHORT cTRADER</span>
                  </button>
                </div>
              </div>

              <svg
                viewBox={`0 0 ${LIVE_W} ${LIVE_H}`}
                className="w-full h-[155px] block bg-[#07090E] border border-[#1E2634]"
              >
                {ctraderStatus?.metrics && (
                  <>
                    <line
                      x1={PAD_L}
                      y1={yForCtraderChart(ctraderStatus.metrics.phaseTargetUsd)}
                      x2={LIVE_W - PAD_R}
                      y2={yForCtraderChart(ctraderStatus.metrics.phaseTargetUsd)}
                      stroke="#089981"
                      strokeDasharray="4 2"
                      strokeWidth="1.2"
                    />
                    <text
                      x={LIVE_W - PAD_R + 4}
                      y={yForCtraderChart(ctraderStatus.metrics.phaseTargetUsd) + 3}
                      fill="#089981"
                      fontSize="8.5"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      ${Math.round(ctraderStatus.metrics.phaseTargetUsd).toLocaleString('en-US')}
                    </text>
                  </>
                )}

                {ctraderStatus?.equityHistory && ctraderStatus.equityHistory.length > 1 && (
                  <>
                    <polyline
                      fill="none"
                      stroke="#F23645"
                      strokeOpacity="0.6"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                      points={ctraderStatus.equityHistory
                        .map(
                          (pt, idx) =>
                            `${xForCtraderChart(idx).toFixed(1)},${yForCtraderChart(pt.dailyFloorUsd).toFixed(1)}`
                        )
                        .join(' ')}
                    />
                    <polyline
                      fill="none"
                      stroke="#F59E0B"
                      strokeWidth="1.5"
                      strokeDasharray="4 2"
                      points={ctraderStatus.equityHistory
                        .map(
                          (pt, idx) =>
                            `${xForCtraderChart(idx).toFixed(1)},${yForCtraderChart(pt.drawdownFloorUsd).toFixed(1)}`
                        )
                        .join(' ')}
                    />
                    <polyline
                      fill="none"
                      stroke="#00E5FF"
                      strokeWidth="2.2"
                      points={ctraderStatus.equityHistory
                        .map(
                          (pt, idx) =>
                            `${xForCtraderChart(idx).toFixed(1)},${yForCtraderChart(pt.equityUsd).toFixed(1)}`
                        )
                        .join(' ')}
                    />
                  </>
                )}
              </svg>
            </div>

            {/* 5. Open cTrader Positions */}
            <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
              <div className="text-[10px] font-mono font-bold uppercase text-[#E6EDF3]">
                OFFENE cTRADER POSITIONEN ({ctraderStatus?.openPositions.length ?? 0})
              </div>
              {!ctraderStatus?.openPositions || ctraderStatus.openPositions.length === 0 ? (
                <div className="text-[11px] font-mono text-[#8B95A5] py-1.5">
                  Keine offenen Positionen auf dem verbundenen cTrader Konto.
                </div>
              ) : (
                <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                  <thead>
                    <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                      <th className="py-1 pr-2">SYMBOL / SIDE</th>
                      <th className="py-1 pr-2 text-right">LOT</th>
                      <th className="py-1 pr-2 text-right">ENTRY</th>
                      <th className="py-1 pr-2 text-right">SL / TP</th>
                      <th className="py-1 pr-2 text-right">COMM / SWAP</th>
                      <th className="py-1 pr-2 text-right">NETTO FLOAT</th>
                      <th className="py-1 text-right">AKTION</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]/60">
                    {ctraderStatus.openPositions.map((pos) => (
                      <tr key={pos.positionId}>
                        <td className="py-1.5 pr-2 font-bold">
                          <span className="text-[#E6EDF3]">{pos.symbolName}</span>{' '}
                          <span className={pos.side === 'LONG' ? 'text-[#089981]' : 'text-[#F23645]'}>
                            {pos.side}
                          </span>
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#E6EDF3]">{pos.lots.toFixed(2)}</td>
                        <td className="py-1.5 pr-2 text-right text-[#E6EDF3]">{pos.entryPrice}</td>
                        <td className="py-1.5 pr-2 text-right text-[#8B95A5]">
                          {pos.stopLoss ?? '—'} / {pos.takeProfit ?? '—'}
                        </td>
                        <td className="py-1.5 pr-2 text-right text-[#F59E0B]">
                          ${pos.commission.toFixed(2)} / ${pos.swap.toFixed(2)}
                        </td>
                        <td
                          className={`py-1.5 pr-2 text-right font-bold ${
                            pos.netUnrealizedPnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {pos.netUnrealizedPnl >= 0 ? '+' : '-'}$
                          {Math.abs(pos.netUnrealizedPnl).toFixed(2)}
                        </td>
                        <td className="py-1.5 text-right">
                          <button
                            type="button"
                            disabled={ctraderBusy}
                            onClick={() => void handleCloseCtraderPosition(pos.positionId)}
                            className="px-2 py-0.5 border border-[#F23645]/60 text-[#F23645] text-[10px] hover:bg-[#F23645]/15"
                          >
                            Schließen
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* 6. Closed Deals & Pre-Trade Safety Audit Split */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
                <div className="text-[10px] font-mono font-bold uppercase text-[#E6EDF3]">
                  LETZTE cTRADER DEALS ({ctraderStatus?.recentDeals.length ?? 0})
                </div>
                {!ctraderStatus?.recentDeals || ctraderStatus.recentDeals.length === 0 ? (
                  <div className="text-[11px] font-mono text-[#8B95A5] py-1.5">
                    Noch keine ausgeführten cTrader Deals geladen.
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse font-mono tabular-nums text-[10px]">
                    <thead>
                      <tr className="border-b border-[#1E2634] text-[#8B95A5]">
                        <th className="py-1 pr-2">ZEIT</th>
                        <th className="py-1 pr-2">SYMBOL / SIDE</th>
                        <th className="py-1 pr-2 text-right">LOT</th>
                        <th className="py-1 pr-2 text-right">EXEC PREIS</th>
                        <th className="py-1 text-right">NETTO PNL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2634]/60">
                      {ctraderStatus.recentDeals.slice(0, 25).map((d) => (
                        <tr key={d.dealId}>
                          <td className="py-1 pr-2 text-[#8B95A5]">
                            {new Date(d.executionTimestamp).toLocaleTimeString('de-DE')}
                          </td>
                          <td className="py-1 pr-2 font-bold">
                            <span className="text-[#E6EDF3]">{d.symbolName}</span>{' '}
                            <span className={d.side === 'LONG' ? 'text-[#089981]' : 'text-[#F23645]'}>
                              {d.side}
                            </span>
                          </td>
                          <td className="py-1 pr-2 text-right text-[#E6EDF3]">{d.volumeLots.toFixed(2)}</td>
                          <td className="py-1 pr-2 text-right text-[#00E5FF]">{d.executionPrice}</td>
                          <td
                            className={`py-1 text-right font-bold ${
                              d.netPnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                            }`}
                          >
                            {d.netPnl >= 0 ? '+' : '-'}${Math.abs(d.netPnl).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
                <div className="text-[10px] font-mono font-bold uppercase text-[#E6EDF3]">
                  PRE-TRADE SAFETY &amp; PRIORITY EXECUTION LOG ({ctraderStatus?.auditLogs.length ?? 0})
                </div>
                {!ctraderStatus?.auditLogs || ctraderStatus.auditLogs.length === 0 ? (
                  <div className="text-[11px] font-mono text-[#8B95A5] py-1.5">
                    Noch keine Sicherheits- oder Ausführungsereignisse protokolliert.
                  </div>
                ) : (
                  <div className="space-y-1 max-h-[240px] overflow-y-auto font-mono text-[10px]">
                    {ctraderStatus.auditLogs.slice(0, 30).map((log) => (
                      <div
                        key={log.id}
                        className={`p-1.5 border bg-[#07090E] flex items-start justify-between gap-2 ${
                          log.passed ? 'border-[#1E2634]' : 'border-[#F23645]/50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[#8B95A5] tabular-nums">
                              {new Date(log.timestamp).toLocaleTimeString('de-DE')}
                            </span>
                            <span
                              className={`font-bold ${
                                log.passed ? 'text-[#089981]' : 'text-[#F23645]'
                              }`}
                            >
                              [{log.action}]
                            </span>
                            <span className="text-[#E6EDF3] font-bold truncate">{log.reason}</span>
                          </div>
                          <div className="text-[#8B95A5] truncate">{log.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
