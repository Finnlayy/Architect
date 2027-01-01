import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  OHLCVCandle,
  BacktestTrade,
  EquityCurvePoint,
  DataProviderId,
  DataSourceQuality,
  PineRunInfo,
} from '../types/terminal';
import { OrderbookData } from '../types/trading';
import {
  computeVolumeFootprint,
  compute1hPremiumAndSellZones,
  detectLatestSwingPoints,
  detectActiveFVGs,
  detectActiveOrderBlocks,
  buildOrderbookHeatmapBands,
  formatCompactVolume,
} from '../engine/chartMicrostructure';
import { Activity, AlertCircle, ChevronDown, Eye, EyeOff, Layers, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { DrawnPositionStrategySeed } from '../features/strategy-builder/chartRuleEngine';
import {
  LIVE_ANKER_FEATURE_FLAGS,
  LiveAnkerHostProfile,
  buildCanonicalKey,
} from '../shared/liveAnkerContracts';
import { marketDataHub } from '../shared/marketDataHub';
import {
  loadLiveAnkerPreferences,
  updateLiveAnkerProfileEnabled,
} from '../features/live-anker/liveAnkerPreferences';
import { LiveAnkerErrorBoundary } from '../features/live-anker/LiveAnkerErrorBoundary';
import {
  InducementHoverInfo,
  InducementLayerKey,
  InducementSensitivity,
  computeInducementAnalysis,
  formatCompactPrice,
} from '../engine/inducementAnalysis';
import {
  InducementProfilePrefs,
  loadInducementPreferences,
  saveInducementProfilePrefs,
  toggleInducementLayer,
} from '../features/inducement/inducementPreferences';
import {
  InducementBackgroundSvg,
  InducementForegroundSvg,
} from '../features/inducement/InducementOverlaySvg';
import {
  DeepTensorAnalysisResult,
  Prediction30mPrefs,
  Prediction30mSnapshot,
} from '../shared/prediction30mContracts';
import { Prediction30mOverlaySvg } from '../features/prediction-30m/Prediction30mOverlaySvg';
import { Prediction30mFloatingPanel } from '../features/prediction-30m/Prediction30mFloatingPanel';
import {
  LwcThreePaneTerminal,
  type ChartOpenPaperPositionLike,
  type LwcCrosshairReadout,
} from '../features/lwc-chart/LwcThreePaneTerminal';
import type { PositionLevelId } from '../features/lwc-chart/PaperPositionLayer';
import { LwcSingleSeriesView } from '../features/lwc-chart/LwcSingleSeriesView';
import {
  loadLwcProfilePrefs,
  saveLwcProfilePrefs,
  sanitizeCandlesForLwc,
  type LwcOscillatorMode,
  type LwcPaneLayout,
  type LwcProfilePrefs,
} from '../features/lwc-chart/lwcDataSanitizer';
import { fetchTensorLoopState } from '../services/tensorLoopClient';
import type { TensorLoopStateResponse } from '../shared/tensorLoopContracts';
import { PionexDrawingToolbar } from '../features/lwc-chart/PionexDrawingToolbar';
import { toolLabel } from '../features/lwc-chart/ChartDrawingLayer';
import { setDrawings, useDrawings } from '../features/lwc-chart/drawingStore';
import {
  ChartObjectTreePanel,
  type ObjectTreeIndicatorEntry,
} from '../features/lwc-chart/ChartObjectTreePanel';
import {
  ChartStyleDropdown,
  IndicatorsSearchModal,
  PriceBasisDropdown,
} from '../features/lwc-chart/PionexToolbarControls';
import {
  MTF_LAYER_PALETTE,
  MTF_TIMEFRAME_SECONDS,
  PIONEX_DRAWING_TOOL_GROUPS,
  PIONEX_INDICATOR_CATALOG,
  mapPendingConfirmationsToChartMarkers,
  mapTensorSamplesToChartMarkers,
  type DrawingStampKind,
  type ChartPriceBasis,
  type DrawingToolId,
  type DrawingToolbarFlags,
  type MtfShadowLayerConfig,
  type MtfTimeframeId,
  type PionexChartStyle,
} from '../features/lwc-chart/proChartContracts';

import {
  voiceCommentatorService,
  type PendingConfirmationItem,
} from '../services/voiceCommentatorService';
import LiveAnkerInset, { type LiveAnkerOrderRequest } from '../features/live-anker/LiveAnkerInset';
import {
  RADIAL_ACTION_MAP,
  useRadialMenuConfig,
  type RadialActionId,
  type TerminalPendingOrder,
} from '../features/lwc-chart/radialMenuConfig';
import {
  TerminalRadialContextMenu,
  formatRadialPrice,
  type PositionScaleAmount,
} from '../features/lwc-chart/TerminalRadialContextMenu';

const PREDICTION30M_PREFS_KEY = 'omega_prediction30m_prefs_v1';

function defaultPrediction30mPrefs(profile: LiveAnkerHostProfile): Prediction30mPrefs {
  return {
    enabled: profile === 'TERMINAL' || profile === 'LIVESTREAM',
    sizeMode: profile === 'LIVESTREAM' ? 'mini' : 'full',
    showChartShadow: true,
    showQuantumBands: true,
  };
}

function loadPrediction30mPrefs(profile: LiveAnkerHostProfile): Prediction30mPrefs {
  const def = defaultPrediction30mPrefs(profile);
  if (typeof window === 'undefined') return def;
  try {
    const raw = window.localStorage.getItem(PREDICTION30M_PREFS_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Record<string, Partial<Prediction30mPrefs>>;
    const p = parsed?.[profile];
    if (!p || typeof p !== 'object') return def;
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : def.enabled,
      sizeMode: p.sizeMode === 'mini' || p.sizeMode === 'full' ? p.sizeMode : def.sizeMode,
      showChartShadow: typeof p.showChartShadow === 'boolean' ? p.showChartShadow : def.showChartShadow,
      showQuantumBands: typeof p.showQuantumBands === 'boolean' ? p.showQuantumBands : def.showQuantumBands,
    };
  } catch {
    return def;
  }
}

function savePrediction30mPrefs(profile: LiveAnkerHostProfile, prefs: Prediction30mPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(PREDICTION30M_PREFS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, Prediction30mPrefs>) : {};
    map[profile] = prefs;
    window.localStorage.setItem(PREDICTION30M_PREFS_KEY, JSON.stringify(map));
  } catch {
    // Ignore sandbox storage errors
  }
}


function normalizePairForMatch(raw: string): string {
  return raw.replace(/[/\-_:\s]/g, '').toUpperCase().replace(/^XBT/, 'BTC');
}

export type ChartViewMode = 'PRICE' | 'EQUITY' | 'DRAWDOWN';

const DEFAULT_SVG_W = 960;
const DEFAULT_SVG_H = 445;
const BROADCAST_SVG_H = 295;
const PAD_LEFT = 12;
const PAD_RIGHT = 96;
const PAD_TOP = 16;
const PAD_BOTTOM = 30;
const FOOTPRINT_GAP = 8;
const DEFAULT_VISIBLE_BARS = 140;
const MIN_VISIBLE_BARS = 8;

export type ChartOpenPaperPosition = ChartOpenPaperPositionLike;

interface TerminalWorkspaceChartProps {
  symbol: string;
  timeframe: string;
  provider: DataProviderId;
  candles: OHLCVCandle[];
  trades: BacktestTrade[];
  pine?: PineRunInfo;
  equityCurve: EquityCurvePoint[];
  initialCapital: number;
  selectedTradeId: string | null;
  onSelectTrade: (tradeId: string | null) => void;
  fastEmaPeriod: number;
  slowEmaPeriod: number;
  openPaperPositions?: ChartOpenPaperPosition[];
  /** Positions of other strategies on this symbol. The order tools use the first editable position. */
  otherPaperPositions?: ChartOpenPaperPosition[];
  liveOrderbook?: OrderbookData | null;
  broadcastMode?: boolean;
  /** Fill the height of the parent flex column instead of using the fixed chart height. */
  fillHeight?: boolean;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  liveAnkerHostProfile?: LiveAnkerHostProfile;
  showCenterQuote?: boolean;
  toolbarRightSlot?: React.ReactNode;
  mtfEnabled?: boolean;
  mtfLayers?: MtfShadowLayerConfig[];
  onToggleMtfEnabled?: () => void;
  onToggleMtfLayerVisible?: (tf: MtfTimeframeId) => void;
  onRemoveMtfLayer?: (tf: MtfTimeframeId) => void;
  onSetMtfLayerCandleStyle?: (tf: MtfTimeframeId, style: PionexChartStyle) => void;
  defaultOrderSizeUsd?: number;
  onLiveAnkerOrder?: (req: LiveAnkerOrderRequest) => Promise<boolean | void> | void;
  onOpenStrategyBuilder?: (seed?: DrawnPositionStrategySeed | null) => void;
  pendingOrders?: readonly TerminalPendingOrder[];
  onCreatePendingOrder?: (side: 'buy' | 'sell', price: number, sizeUsd: number) => void;
  onCancelPendingOrder?: (orderId: string) => void;
  onCancelAllPendingOrders?: () => void;
  /** `level` is 'SL', 'TP' or the id of a waiting order. */
  onMovePositionLevel?: (position: ChartOpenPaperPosition, level: PositionLevelId, price: number) => void;
  /** Without a price the change is made at the market price. */
  onScalePosition?: (
    position: ChartOpenPaperPosition,
    action: 'increase' | 'reduce',
    amount: PositionScaleAmount,
    price?: number
  ) => void;
  onCancelPositionOrder?: (position: ChartOpenPaperPosition, orderId: string) => void;
  onSetPositionBreakEven?: (position: ChartOpenPaperPosition) => void;
  onCloseOpenPosition?: (position: ChartOpenPaperPosition) => void;
  onOpenRadialConfig?: () => void;
}

function calcEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const ema: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    ema.push(values[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

const STAMP_OPTIONS: { kind: DrawingStampKind; icon: string; title: string }[] = [
  { kind: 'arrow_up', icon: '▲', title: 'Pfeil hoch' },
  { kind: 'arrow_down', icon: '▼', title: 'Pfeil runter' },
  { kind: 'dot', icon: '●', title: 'Punkt' },
  { kind: 'star', icon: '★', title: 'Stern' },
];

export const TerminalWorkspaceChart: React.FC<TerminalWorkspaceChartProps> = React.memo(({
  symbol,
  timeframe,
  provider,
  candles,
  trades,
  pine,
  equityCurve,
  initialCapital,
  selectedTradeId,
  onSelectTrade,
  fastEmaPeriod,
  slowEmaPeriod,
  openPaperPositions = [],
  otherPaperPositions,
  liveOrderbook = null,
  broadcastMode = false,
  fillHeight = false,
  dataSource,
  isSynthetic = false,
  liveAnkerHostProfile,
  showCenterQuote,
  toolbarRightSlot,
  mtfEnabled: externalMtfEnabled,
  mtfLayers: externalMtfLayers,
  onToggleMtfEnabled: externalOnToggleMtfEnabled,
  onToggleMtfLayerVisible: externalOnToggleMtfLayerVisible,
  onRemoveMtfLayer: externalOnRemoveMtfLayer,
  onSetMtfLayerCandleStyle: externalOnSetMtfLayerCandleStyle,
  defaultOrderSizeUsd,
  onLiveAnkerOrder,
  onOpenStrategyBuilder,
  pendingOrders = [],
  onCreatePendingOrder,
  onCancelPendingOrder,
  onCancelAllPendingOrders,
  onMovePositionLevel,
  onScalePosition,
  onCancelPositionOrder,
  onSetPositionBreakEven,
  onCloseOpenPosition,
  onOpenRadialConfig,
}) => {
  const effectiveHostProfile: LiveAnkerHostProfile =
    liveAnkerHostProfile ?? (broadcastMode ? 'LIVESTREAM' : 'TERMINAL');
  const effectiveDataSource: DataSourceQuality =
    isSynthetic || dataSource === 'SYNTHETIC' ? 'SYNTHETIC' : dataSource || 'LIVE';
  const drawnPaperPositions = useMemo(
    () => (otherPaperPositions?.length ? [...openPaperPositions, ...otherPaperPositions] : openPaperPositions),
    [openPaperPositions, otherPaperPositions]
  );
  const managedPosition = drawnPaperPositions.find((p) => p.editable) ?? null;
  const [viewModeState, setViewMode] = useState<ChartViewMode>('PRICE');
  const viewMode: ChartViewMode = broadcastMode ? 'PRICE' : viewModeState;
  const [overlaysOpen, setOverlaysOpen] = useState<boolean>(false);
  const overlaysPopoverRef = useRef<HTMLDivElement | null>(null);
  const [showLiveAnker, setShowLiveAnker] = useState<boolean>(() => {
    if (!LIVE_ANKER_FEATURE_FLAGS.liveAnkerEnabled) return false;
    return loadLiveAnkerPreferences().enabledByProfile[effectiveHostProfile];
  });
  const liveAnkerToggleRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!overlaysOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (overlaysPopoverRef.current && !overlaysPopoverRef.current.contains(e.target as Node)) {
        setOverlaysOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverlaysOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [overlaysOpen]);

  useEffect(() => {
    if (!LIVE_ANKER_FEATURE_FLAGS.liveAnkerEnabled) return;
    setShowLiveAnker(loadLiveAnkerPreferences().enabledByProfile[effectiveHostProfile]);
  }, [effectiveHostProfile]);

  const handleToggleLiveAnker = useCallback(() => {
    setShowLiveAnker((prev) => {
      const next = !prev;
      updateLiveAnkerProfileEnabled(effectiveHostProfile, next);
      return next;
    });
  }, [effectiveHostProfile]);

  const handleCloseLiveAnker = useCallback(() => {
    setShowLiveAnker(false);
    updateLiveAnkerProfileEnabled(effectiveHostProfile, false);
    window.setTimeout(() => {
      liveAnkerToggleRef.current?.focus();
    }, 0);
  }, [effectiveHostProfile]);

  const liveAnkerCanonicalKey = useMemo(
    () => buildCanonicalKey(symbol, 'CASCADE', 'trade'),
    [symbol]
  );

  // Forward verified real-time orderbook ticks & L2 imbalance into the shared Market Data Hub
  useEffect(() => {
    if (!showLiveAnker || effectiveDataSource === 'SYNTHETIC' || !liveOrderbook) return;
    if (!Number.isFinite(liveOrderbook.lastPrice) || liveOrderbook.lastPrice <= 0) return;
    const obSym = liveOrderbook.symbol ? normalizePairForMatch(liveOrderbook.symbol) : '';
    const chartSym = normalizePairForMatch(symbol);
    if (obSym && chartSym && obSym !== chartSym && !obSym.includes(chartSym) && !chartSym.includes(obSym)) {
      return;
    }

    let bidSum = 0;
    let askSum = 0;
    const depth = 10;
    const bidCount = Math.min(depth, liveOrderbook.bids?.length ?? 0);
    const askCount = Math.min(depth, liveOrderbook.asks?.length ?? 0);
    for (let i = 0; i < bidCount; i++) {
      bidSum += liveOrderbook.bids[i]?.size || 0;
    }
    for (let i = 0; i < askCount; i++) {
      askSum += liveOrderbook.asks[i]?.size || 0;
    }
    const denom = bidSum + askSum;
    const imbalance = denom > 0 ? (bidSum - askSum) / denom : null;

    marketDataHub.ingestLiveTick(
      liveAnkerCanonicalKey,
      liveOrderbook.lastPrice,
      imbalance,
      true
    );
  }, [showLiveAnker, effectiveDataSource, liveOrderbook, symbol, liveAnkerCanonicalKey]);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [hoveredBinIndex, setHoveredBinIndex] = useState<number | null>(null);
  const [showEma, setShowEma] = useState<boolean>(true);
  const [showVwap, setShowVwap] = useState<boolean>(true);
  const [showTradeMarkers, setShowTradeMarkers] = useState<boolean>(true);
  const [showPaperPositionLines, setShowPaperPositionLines] = useState<boolean>(true);
  const [showShadowEquity, setShowShadowEquity] = useState<boolean>(true);

  // Orderflow, POC, 1h Zones, Volume Bars & Smart Money Concepts Toggles
  const [showVolumeBars, setShowVolumeBars] = useState<boolean>(true);
  const [showFootprint, setShowFootprint] = useState<boolean>(true);

  // Live Inducement & Bootcamp Analysis State (Default ON in TERMINAL & LIVESTREAM)
  const [inducementPrefs, setInducementPrefs] = useState<InducementProfilePrefs>(
    () => loadInducementPreferences()[effectiveHostProfile]
  );
  const [hoveredInducement, setHoveredInducement] = useState<InducementHoverInfo | null>(null);

  // TradingView Lightweight Charts v5 3-Pane Preferences & Sync State
  const [lwcPrefs, setLwcPrefs] = useState<LwcProfilePrefs>(() =>
    loadLwcProfilePrefs(effectiveHostProfile)
  );
  const [lwcResetSignal, setLwcResetSignal] = useState<number>(0);
  const [lwcIsZoomed, setLwcIsZoomed] = useState<boolean>(false);
  const [lwcReadout, setLwcReadout] = useState<LwcCrosshairReadout | null>(null);

  // Sub-Design A: Closed-Loop 3-Bar Chart Markers & Detail Popover State
  const [tensorLoopState, setTensorLoopState] = useState<TensorLoopStateResponse | null>(null);
  const [step2Pending, setStep2Pending] = useState<PendingConfirmationItem[]>([]);
  const [showClosedLoopDots, setShowClosedLoopDots] = useState<boolean>(true);
  const [selectedClosedLoopMarkerId, setSelectedClosedLoopMarkerId] = useState<string | null>(null);
  const closedLoopHistoryIdRef = useRef<string>('');

  // Sub-Design B: Local Fallback MTF State (when external App topbar props aren't passed)
  const [localMtfEnabled, setLocalMtfEnabled] = useState<boolean>(false);
  const [localMtfLayers, setLocalMtfLayers] = useState<MtfShadowLayerConfig[]>([]);
  const effectiveMtfEnabled = externalMtfEnabled ?? localMtfEnabled;
  const effectiveMtfLayers = externalMtfLayers ?? localMtfLayers;

  const handleToggleMtfEnabled = useCallback(() => {
    if (externalOnToggleMtfEnabled) {
      externalOnToggleMtfEnabled();
    } else {
      setLocalMtfEnabled((v) => !v);
    }
  }, [externalOnToggleMtfEnabled]);

  const [mtfCandleStyleMode, setMtfCandleStyleMode] = useState<'UNIFIED' | 'INDIVIDUAL'>(() => {
    try {
      const saved = window.localStorage.getItem('terminal.mtfCandleStyleMode.v1');
      if (saved === 'UNIFIED' || saved === 'INDIVIDUAL') return saved;
    } catch {
      // ignore storage errors
    }
    return 'UNIFIED';
  });

  const handleSetMtfLayerCandleStyle = useCallback(
    (tf: MtfTimeframeId, style: PionexChartStyle) => {
      if (externalOnSetMtfLayerCandleStyle) {
        externalOnSetMtfLayerCandleStyle(tf, style);
      } else {
        setLocalMtfLayers((prev) =>
          prev.map((l) => (l.timeframe === tf ? { ...l, candleStyle: style } : l))
        );
      }
    },
    [externalOnSetMtfLayerCandleStyle]
  );

  const handleChangeMtfCandleStyleMode = useCallback(
    (mode: 'UNIFIED' | 'INDIVIDUAL') => {
      setMtfCandleStyleMode(mode);
      try {
        window.localStorage.setItem('terminal.mtfCandleStyleMode.v1', mode);
      } catch {
        // ignore storage errors
      }
    },
    []
  );

  const handleToggleMtfLayerVisible = useCallback(
    (tf: MtfTimeframeId) => {
      if (externalOnToggleMtfLayerVisible) {
        externalOnToggleMtfLayerVisible(tf);
      } else {
        setLocalMtfLayers((prev) =>
          prev.map((l) => (l.timeframe === tf ? { ...l, visible: !l.visible } : l))
        );
      }
    },
    [externalOnToggleMtfLayerVisible]
  );

  const handleRemoveMtfLayer = useCallback(
    (tf: MtfTimeframeId) => {
      if (externalOnRemoveMtfLayer) {
        externalOnRemoveMtfLayer(tf);
      } else {
        setLocalMtfLayers((prev) => prev.filter((l) => l.timeframe !== tf));
      }
    },
    [externalOnRemoveMtfLayer]
  );

  // Sub-Design C: Pionex / TradingView 15-Tool Drawing Bar + Object Tree State
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingToolId>('cursor_crosshair');
  const [drawingFlags, setDrawingFlags] = useState<DrawingToolbarFlags>({
    magnetEnabled: false,
    stayInDrawingMode: false,
    drawingsLocked: false,
    drawingsVisible: true,
  });
  const [stampKind, setStampKind] = useState<DrawingStampKind>('arrow_up');
  const drawings = useDrawings(symbol);
  const [objectTreeOpen, setObjectTreeOpen] = useState<boolean>(false);

  // Sub-Design D: Pionex Chart Style, Indicators Modal & Mark/Last Price State
  const [chartStyle, setChartStyle] = useState<PionexChartStyle>('candles');
  const [priceBasis, setPriceBasis] = useState<ChartPriceBasis>('last');
  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState<boolean>(false);
  const [blueprintIndicators, setBlueprintIndicators] = useState<Record<string, boolean>>({});

  // Poll real `/api/tensor-loop/state` for live 3-bar Closed-Loop chart dots
  useEffect(() => {
    if (viewMode !== 'PRICE') return;
    let alive = true;
    const load = async () => {
      const st = await fetchTensorLoopState();
      if (alive && st) setTensorLoopState(st);
    };
    void load();
    const id = window.setInterval(() => void load(), 5_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [viewMode, symbol]);

  // Running 3-bar checks with bar 2 confirmed -> faded 2/3 arrow
  useEffect(
    () =>
      voiceCommentatorService.subscribe((snap) => {
        const next = snap.pendingConfirmations.filter((p) => p.validBars === 2);
        setStep2Pending((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
        const latestHistoryId = snap.confirmationHistory[0]?.id || '';
        if (latestHistoryId && latestHistoryId !== closedLoopHistoryIdRef.current) {
          closedLoopHistoryIdRef.current = latestHistoryId;
          void fetchTensorLoopState().then((st) => {
            if (st) setTensorLoopState(st);
          });
        }
      }),
    []
  );

  // A finished check is scored on the server: fetch it right away instead of on the next 15 s poll
  const step2Ids = step2Pending.map((p) => p.id).join(',');
  useEffect(() => {
    if (viewMode !== 'PRICE') return;
    const id = window.setTimeout(async () => {
      const st = await fetchTensorLoopState();
      if (st) setTensorLoopState(st);
    }, 1_500);
    return () => window.clearTimeout(id);
  }, [step2Ids, viewMode]);

  useEffect(() => {
    setSelectedClosedLoopMarkerId(null);
  }, [symbol, timeframe]);

  useEffect(() => {
    setLwcPrefs(loadLwcProfilePrefs(effectiveHostProfile));
  }, [effectiveHostProfile]);

  const updateLwcPrefs = useCallback(
    (updater: (prev: LwcProfilePrefs) => LwcProfilePrefs) => {
      setLwcPrefs((prev) => {
        const next = updater(prev);
        saveLwcProfilePrefs(effectiveHostProfile, next);
        return next;
      });
    },
    [effectiveHostProfile]
  );

  const handleSetLwcLayout = useCallback(
    (paneLayout: LwcPaneLayout) => {
      updateLwcPrefs((prev) => ({ ...prev, paneLayout }));
    },
    [updateLwcPrefs]
  );

  const handleSetLwcOscillator = useCallback(
    (oscillatorMode: LwcOscillatorMode) => {
      updateLwcPrefs((prev) => ({ ...prev, oscillatorMode }));
    },
    [updateLwcPrefs]
  );

  const sanitizedLwcBars = useMemo(
    () => sanitizeCandlesForLwc(candles || []),
    [candles]
  );

  const candlesLengthRef = useRef<number>(candles.length);
  candlesLengthRef.current = candles.length;

  const handleLwcRangeChange = useCallback(
    (sIdx: number, eIdx: number, isZoomed: boolean) => {
      setLwcIsZoomed((prev) => (prev === isZoomed ? prev : isZoomed));
      const len = candlesLengthRef.current;
      if (eIdx > sIdx && len > 0) {
        const nextWin = Math.max(MIN_VISIBLE_BARS, eIdx - sIdx);
        const nextRight = Math.max(0, len - eIdx);
        setWindowBars((prev) => (Math.abs(prev - nextWin) <= 1 ? prev : nextWin));
        setRightOffsetBars((prev) => (Math.abs(prev - nextRight) <= 1 ? prev : nextRight));
      }
    },
    []
  );

  useEffect(() => {
    setInducementPrefs(loadInducementPreferences()[effectiveHostProfile]);
    setHoveredInducement(null);
  }, [effectiveHostProfile]);

  const updateInducementPrefs = useCallback(
    (updater: (prev: InducementProfilePrefs) => InducementProfilePrefs) => {
      setInducementPrefs((prev) => {
        const next = updater(prev);
        saveInducementProfilePrefs(effectiveHostProfile, next);
        return next;
      });
    },
    [effectiveHostProfile]
  );

  const handleSetInducementSensitivity = useCallback(
    (sensitivity: InducementSensitivity) => {
      updateInducementPrefs((prev) => ({ ...prev, sensitivity }));
    },
    [updateInducementPrefs]
  );

  const handleToggleInducementLayer = useCallback(
    (layer: InducementLayerKey) => {
      updateInducementPrefs((prev) => toggleInducementLayer(prev, layer));
    },
    [updateInducementPrefs]
  );

  // 30m Bar-Prediction & Adaptive Tensor Engine State
  const [predPrefs, setPredPrefs] = useState<Prediction30mPrefs>(() =>
    loadPrediction30mPrefs(effectiveHostProfile)
  );
  const [predSnapshot, setPredSnapshot] = useState<Prediction30mSnapshot | null>(null);
  const [predLoading, setPredLoading] = useState<boolean>(false);
  const [predError, setPredError] = useState<string | null>(null);
  const [predDeepLoading, setPredDeepLoading] = useState<boolean>(false);
  const [predDeepResult, setPredDeepResult] = useState<DeepTensorAnalysisResult | null>(null);

  useEffect(() => {
    setPredPrefs(loadPrediction30mPrefs(effectiveHostProfile));
  }, [effectiveHostProfile]);

  const updatePredPrefs = useCallback(
    (updater: (prev: Prediction30mPrefs) => Prediction30mPrefs) => {
      setPredPrefs((prev) => {
        const next = updater(prev);
        savePrediction30mPrefs(effectiveHostProfile, next);
        return next;
      });
    },
    [effectiveHostProfile]
  );

  const fetchPrediction30m = useCallback(
    async (force = false, signal?: AbortSignal) => {
      try {
        setPredLoading(true);
        const qs = new URLSearchParams({ symbol });
        if (force) qs.set('force', '1');
        const res = await fetch(`/api/prediction/30m?${qs.toString()}`, { signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json?.ok && json.snapshot) {
          setPredSnapshot(json.snapshot);
          setPredError(null);
        } else {
          setPredError(json?.error || 'Prognose derzeit nicht verfügbar.');
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setPredError(err?.message || 'Verbindungsfehler zur 30m-Engine.');
      } finally {
        setPredLoading(false);
      }
    },
    [symbol]
  );

  useEffect(() => {
    setPredDeepResult(null);
  }, [symbol]);

  useEffect(() => {
    if (!predPrefs.enabled || viewMode !== 'PRICE') return;
    const controller = new AbortController();
    fetchPrediction30m(false, controller.signal);
    const id = window.setInterval(() => {
      fetchPrediction30m(false, controller.signal);
    }, 60_000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [predPrefs.enabled, viewMode, fetchPrediction30m]);

  const handleRunDeepTensorAnalysis = useCallback(async () => {
    setPredDeepLoading(true);
    try {
      const res = await fetch('/api/prediction/30m/deep-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol }),
      });
      const json = await res.json();
      if (json?.ok && json.analysis) {
        setPredDeepResult(json.analysis);
      }
    } catch {
      // Keep UI calm; fallback error already shown on server response
    } finally {
      setPredDeepLoading(false);
    }
  }, [symbol]);

  const handleToggleAutoDebate = useCallback(
    async (nextEnabled: boolean) => {
      try {
        const res = await fetch('/api/prediction/30m/auto-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ autoDebateEnabled: nextEnabled }),
        });
        const json = await res.json();
        if (json?.ok) {
          fetchPrediction30m(true);
        }
      } catch {
        // Non-fatal
      }
    },
    [fetchPrediction30m]
  );

  const handleResetPredictionWeights = useCallback(async () => {
    try {
      const res = await fetch('/api/prediction/30m/weights/reset', { method: 'POST' });
      if (res.ok) {
        fetchPrediction30m(true);
      }
    } catch {
      // Non-fatal
    }
  }, [fetchPrediction30m]);
  const [showPoc, setShowPoc] = useState<boolean>(true);
  const [show1hZones, setShow1hZones] = useState<boolean>(true);
  const [showSwings, setShowSwings] = useState<boolean>(true);
  const [showFvg, setShowFvg] = useState<boolean>(true);
  const [showOrderblocks, setShowOrderblocks] = useState<boolean>(true);
  const [showOrderbookHeatmap, setShowOrderbookHeatmap] = useState<boolean>(true);

  // Viewport Zoom & Pan State (X-Axis Window + Right-Edge Offset + Y-Axis Zoom)
  const [windowBars, setWindowBars] = useState<number>(DEFAULT_VISIBLE_BARS);
  const [rightOffsetBars, setRightOffsetBars] = useState<number>(0);
  const [yZoomScale, setYZoomScale] = useState<number>(1);
  const [interactionMode, setInteractionMode] = useState<'NONE' | 'PAN' | 'Y_ZOOM' | 'INSPECT'>('NONE');
  const [isShiftHover, setIsShiftHover] = useState<boolean>(false);

  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const panStartRef = useRef<{
    clientX: number;
    startRightOffset: number;
    windowCount: number;
    totalCount: number;
  } | null>(null);
  const yZoomStartRef = useRef<{
    clientY: number;
    startScale: number;
  } | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);

  const [svgViewport, setSvgViewport] = useState<{ width: number; height: number }>(() => ({
    width: DEFAULT_SVG_W,
    height: broadcastMode ? BROADCAST_SVG_H : DEFAULT_SVG_H,
  }));

  const [inspectState, setInspectState] = useState<{
    index: number;
    relX: number;
    relY: number;
    wrapW: number;
    wrapH: number;
  } | null>(null);

  const hasCandles = Boolean(candles && candles.length > 0);
  useEffect(() => {
    const wrapEl = chartWrapRef.current;
    if (!wrapEl) return;

    let rafId: number | null = null;
    const updateSize = () => {
      const rect = wrapEl.getBoundingClientRect();
      const nextW = Math.max(460, Math.round(rect.width));
      const nextH = Math.max(260, Math.round(rect.height));
      if (nextW > 0 && nextH > 0) {
        setSvgViewport((prev) =>
          Math.abs(prev.width - nextW) <= 1 && Math.abs(prev.height - nextH) <= 1
            ? prev
            : { width: nextW, height: nextH }
        );
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }

    const observer = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateSize();
      });
    });
    observer.observe(wrapEl);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [broadcastMode, fillHeight, hasCandles]);

  // Reset Zoom & Pan when switching Symbol or Timeframe
  useEffect(() => {
    setWindowBars(DEFAULT_VISIBLE_BARS);
    setRightOffsetBars(0);
    setYZoomScale(1);
    setInspectState(null);
    setInteractionMode('NONE');
  }, [symbol, timeframe]);

  const totalBars = candles ? candles.length : 0;
  const defaultWindowBars = totalBars > 0 ? Math.min(DEFAULT_VISIBLE_BARS, totalBars) : DEFAULT_VISIBLE_BARS;
  const minWindowBars = totalBars > 0 ? Math.min(MIN_VISIBLE_BARS, totalBars) : MIN_VISIBLE_BARS;
  const effectiveWindow =
    totalBars === 0 ? 0 : Math.max(minWindowBars, Math.min(windowBars, totalBars));
  const maxRightOffset = Math.max(0, totalBars - effectiveWindow);
  const effectiveRightOffset = Math.max(0, Math.min(maxRightOffset, Math.round(rightOffsetBars)));
  const endIndex = totalBars - effectiveRightOffset;
  const startIndex = Math.max(0, endIndex - effectiveWindow);

  const visibleCandles = useMemo(() => {
    if (!candles || candles.length === 0) return [];
    return candles.slice(startIndex, endIndex);
  }, [candles, startIndex, endIndex]);

  const offsetIndex = startIndex;

  const { fastEma, slowEma } = useMemo(() => {
    const closes = candles.map((c) => c.close);
    const f = calcEMA(closes, Math.max(2, fastEmaPeriod));
    const s = calcEMA(closes, Math.max(3, slowEmaPeriod));
    return {
      fastEma: f.slice(startIndex, endIndex),
      slowEma: s.slice(startIndex, endIndex),
    };
  }, [candles, fastEmaPeriod, slowEmaPeriod, startIndex, endIndex]);

  const visibleTrades = useMemo(() => {
    if (!visibleCandles.length) return [];
    const minTime = visibleCandles[0].time;
    const maxTime = visibleCandles[visibleCandles.length - 1].time;
    return trades.filter((t) => t.exitTime >= minTime && t.entryTime <= maxTime);
  }, [trades, visibleCandles]);

  const selectedTrade = useMemo(
    () => trades.find((t) => t.id === selectedTradeId) || null,
    [trades, selectedTradeId]
  );

  const formatPrice = (val: number) => {
    if (val > 0 && val < 0.0001) return val.toFixed(9);
    if (val < 0.01) return val.toFixed(6);
    if (val < 2) return val.toFixed(4);
    if (val < 100) return val.toFixed(3);
    return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  // Price Mode Bounds (Auto-Fit on visible candles + Y-Axis Zoom scaling)
  const priceBounds = useMemo(() => {
    if (!visibleCandles.length) return { min: 0, max: 100 };
    let min = Infinity;
    let max = -Infinity;
    for (const c of visibleCandles) {
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
    }
    if (!broadcastMode && selectedTrade && selectedTrade.stopLossPrice > 0) {
      min = Math.min(min, selectedTrade.stopLossPrice, selectedTrade.takeProfitPrice);
      max = Math.max(max, selectedTrade.stopLossPrice, selectedTrade.takeProfitPrice);
    }
    if (!broadcastMode && showPaperPositionLines && openPaperPositions.length > 0) {
      for (const pos of openPaperPositions) {
        if (pos.entryPrice > 0 && pos.stopLossPrice > 0) {
          min = Math.min(min, pos.entryPrice, pos.stopLossPrice, pos.takeProfitPrice);
          max = Math.max(max, pos.entryPrice, pos.stopLossPrice, pos.takeProfitPrice);
        }
      }
    }
    const range = Math.max(max - min, min * 0.005, 0.000001);
    const bottomPad = showVolumeBars ? 0.16 : 0.06;
    const baseMin = min - range * bottomPad;
    const baseMax = max + range * 0.06;
    if (Math.abs(yZoomScale - 1) < 0.001) {
      return { min: baseMin, max: baseMax };
    }
    const mid = (baseMin + baseMax) / 2;
    const halfSpan = ((baseMax - baseMin) / 2) / Math.max(0.25, Math.min(4, yZoomScale));
    return { min: mid - halfSpan, max: mid + halfSpan };
  }, [
    broadcastMode,
    visibleCandles,
    selectedTrade,
    showPaperPositionLines,
    openPaperPositions,
    showVolumeBars,
    yZoomScale,
  ]);

  const maxCandleVolume = useMemo(() => {
    let maxVol = 0;
    for (const c of visibleCandles) {
      if (c.volume > maxVol) maxVol = c.volume;
    }
    return maxVol;
  }, [visibleCandles]);

  // Microstructure & SMC Computations (Volume Footprint over all loaded candles, Swings, Active FVG & OB, Orderbook Heatmap)
  const fullCandlePriceBounds = useMemo(() => {
    if (!candles.length) return priceBounds;
    let min = Infinity;
    let max = -Infinity;
    for (const c of candles) {
      if (Number.isFinite(c.low) && c.low < min) min = c.low;
      if (Number.isFinite(c.high) && c.high > max) max = c.high;
    }
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return priceBounds;
    return { min, max };
  }, [candles, priceBounds]);

  const footprintData = useMemo(
    () => computeVolumeFootprint(candles, fullCandlePriceBounds.min, fullCandlePriceBounds.max, 56),
    [candles, fullCandlePriceBounds.min, fullCandlePriceBounds.max]
  );

  const swingPoints = useMemo(
    () => detectLatestSwingPoints(visibleCandles, 3),
    [visibleCandles]
  );

  const activeFvgs = useMemo(
    () => detectActiveFVGs(visibleCandles, 6),
    [visibleCandles]
  );

  const activeOrderBlocks = useMemo(
    () => detectActiveOrderBlocks(visibleCandles, 4),
    [visibleCandles]
  );

  const oneHourZones = useMemo(
    () => compute1hPremiumAndSellZones(visibleCandles, activeOrderBlocks),
    [visibleCandles, activeOrderBlocks]
  );

  const inducementWarmupCandles = useMemo(() => {
    if (!candles || candles.length === 0 || startIndex <= 0) return [];
    const warmStart = Math.max(0, startIndex - 42);
    return candles.slice(warmStart, startIndex);
  }, [candles, startIndex]);

  const inducementAnalysis = useMemo(
    () =>
      inducementPrefs.enabled
        ? computeInducementAnalysis({
            visibleCandles,
            warmupCandles: inducementWarmupCandles,
            fastEma,
            slowEma,
            fastEmaPeriod: Math.max(2, fastEmaPeriod),
            slowEmaPeriod: Math.max(3, slowEmaPeriod),
            sensitivity: inducementPrefs.sensitivity,
            compactMode: broadcastMode || effectiveHostProfile === 'LIVESTREAM',
          })
        : null,
    [
      inducementPrefs.enabled,
      inducementPrefs.sensitivity,
      visibleCandles,
      inducementWarmupCandles,
      fastEma,
      slowEma,
      fastEmaPeriod,
      slowEmaPeriod,
      broadcastMode,
      effectiveHostProfile,
    ]
  );

  const svgW = svgViewport.width;
  const svgH = svgViewport.height;
  const plotW = Math.max(260, svgW - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(160, svgH - PAD_TOP - PAD_BOTTOM);
  const rightAxisX = svgW - PAD_RIGHT;
  const xAxisY = PAD_TOP + plotH;
  const footprintGutterW = Math.min(136, Math.max(88, Math.round(plotW * 0.2)));

  const hasFootprintGutter = viewMode === 'PRICE' && showFootprint;
  const candlePlotW = hasFootprintGutter
    ? Math.max(180, plotW - footprintGutterW - FOOTPRINT_GAP)
    : plotW;
  const candlePlotRightX = PAD_LEFT + candlePlotW;
  const footprintLeftX = candlePlotRightX + FOOTPRINT_GAP;
  const footprintRightX = rightAxisX - 2;
  const footprintMaxW = Math.max(40, footprintRightX - footprintLeftX - 4);

  const hasLiveOrderbook = Boolean(
    liveOrderbook && liveOrderbook.bids?.length > 0 && liveOrderbook.asks?.length > 0
  );

  const heatmapBands = useMemo(() => {
    if (!hasLiveOrderbook) return [];
    return buildOrderbookHeatmapBands(liveOrderbook);
  }, [hasLiveOrderbook, liveOrderbook]);

  // Equity Mode Bounds
  const equityBounds = useMemo(() => {
    if (!equityCurve.length) return { min: initialCapital * 0.9, max: initialCapital * 1.1 };
    let min = initialCapital;
    let max = initialCapital;
    for (const pt of equityCurve) {
      min = Math.min(min, pt.equity);
      max = Math.max(max, pt.equity);
      if (showShadowEquity) {
        min = Math.min(min, pt.shadowEquity);
        max = Math.max(max, pt.shadowEquity);
      }
    }
    const range = Math.max(max - min, initialCapital * 0.02);
    return { min: min - range * 0.08, max: max + range * 0.08 };
  }, [equityCurve, initialCapital, showShadowEquity]);

  // Drawdown Mode Bounds
  const ddBounds = useMemo(() => {
    if (!equityCurve.length) return { maxDd: 5 };
    let maxDd = 1;
    for (const pt of equityCurve) {
      if (pt.drawdownPct > maxDd) maxDd = pt.drawdownPct;
    }
    return { maxDd: maxDd * 1.15 };
  }, [equityCurve]);

  const resolveSvgCoordsFromClient = useCallback(
    (clientX: number, clientY: number): { svgX: number; svgY: number } => {
      const svgEl = svgRef.current;
      if (!svgEl) return { svgX: PAD_LEFT, svgY: PAD_TOP };
      const ctm = svgEl.getScreenCTM();
      if (ctm) {
        const pt = svgEl.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const transformed = pt.matrixTransform(ctm.inverse());
        return { svgX: transformed.x, svgY: transformed.y };
      }
      const rect = svgEl.getBoundingClientRect();
      return {
        svgX: ((clientX - rect.left) / Math.max(rect.width, 1)) * svgW,
        svgY: ((clientY - rect.top) / Math.max(rect.height, 1)) * svgH,
      };
    },
    [svgW, svgH]
  );

  const resolveCandleIndexFromClientX = useCallback(
    (clientX: number, clientY: number): number => {
      if (!visibleCandles.length) return 0;
      const { svgX } = resolveSvgCoordsFromClient(clientX, clientY);
      const clampedX = Math.max(PAD_LEFT, Math.min(candlePlotRightX, svgX));
      const ratio = (clampedX - PAD_LEFT) / Math.max(candlePlotW, 1);
      const idx = Math.round(ratio * Math.max(visibleCandles.length - 1, 0));
      return Math.max(0, Math.min(visibleCandles.length - 1, idx));
    },
    [visibleCandles.length, resolveSvgCoordsFromClient, candlePlotRightX, candlePlotW]
  );

  const handleResetChartZoom = useCallback(() => {
    setWindowBars(DEFAULT_VISIBLE_BARS);
    setRightOffsetBars(0);
    setYZoomScale(1);
    setInspectState(null);
    setLwcResetSignal((v) => v + 1);
    setLwcIsZoomed(false);
  }, []);

  // Native wheel zoom, pan, pinch, and Y-axis scaling are handled natively by Lightweight Charts v5.

  // Global Window Mousemove/Mouseup for Pan, Y-Axis Zoom, and Shift+Click Inspector
  useEffect(() => {
    if (interactionMode === 'NONE') return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (interactionMode === 'INSPECT') {
        const wrap = chartWrapRef.current;
        if (!wrap) return;
        const rect = wrap.getBoundingClientRect();
        const idx = resolveCandleIndexFromClientX(e.clientX, e.clientY);
        setInspectState({
          index: idx,
          relX: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
          relY: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
          wrapW: rect.width,
          wrapH: rect.height,
        });
        return;
      }

      if (interactionMode === 'PAN' && panStartRef.current) {
        const svgEl = svgRef.current;
        if (!svgEl) return;
        const rect = svgEl.getBoundingClientRect();
        const plotPixelW = Math.max(1, (candlePlotW / svgW) * rect.width);
        const { clientX, startRightOffset, windowCount, totalCount } = panStartRef.current;
        const deltaX = e.clientX - clientX;
        if (Math.abs(deltaX) > 4) {
          suppressNextClickRef.current = true;
        }
        const pxPerBar = plotPixelW / Math.max(1, windowCount - 1);
        const shiftBars = Math.round(deltaX / Math.max(2, pxPerBar));
        const maxOffset = Math.max(0, totalCount - windowCount);
        setRightOffsetBars(Math.max(0, Math.min(maxOffset, startRightOffset + shiftBars)));
        return;
      }

      if (interactionMode === 'Y_ZOOM' && yZoomStartRef.current) {
        const { clientY, startScale } = yZoomStartRef.current;
        const deltaY = clientY - e.clientY; // drag up -> stretch candles vertically -> zoom in
        if (Math.abs(deltaY) > 3) {
          suppressNextClickRef.current = true;
        }
        const nextScale = Math.max(
          0.25,
          Math.min(4.0, Number((startScale * Math.exp(deltaY * 0.008)).toFixed(3)))
        );
        setYZoomScale(nextScale);
      }
    };

    const handleWindowMouseUp = () => {
      setInspectState(null);
      setInteractionMode('NONE');
      panStartRef.current = null;
      yZoomStartRef.current = null;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 40);
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('blur', handleWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('blur', handleWindowMouseUp);
    };
  }, [interactionMode, resolveCandleIndexFromClientX, candlePlotW, svgW]);

  const formatXAxisLabel = useCallback((tsMs: number, prevTsMs: number | null): string => {
    const d = new Date(tsMs);
    if (timeframe === '1d') {
      return d.toLocaleDateString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: '2-digit',
      });
    }
    const prevD = prevTsMs !== null ? new Date(prevTsMs) : null;
    const dayChanged =
      !prevD ||
      prevD.getDate() !== d.getDate() ||
      prevD.getMonth() !== d.getMonth() ||
      prevD.getFullYear() !== d.getFullYear();

    if (timeframe === '4h' || dayChanged) {
      const dayPart = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
      const timePart = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
      return `${dayPart} ${timePart}`;
    }
    return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  }, [timeframe]);

  const xAxisTicks = useMemo(() => {
    const n =
      viewMode === 'PRICE'
        ? visibleCandles.length
        : equityCurve.length > 0
          ? equityCurve.length
          : visibleCandles.length;
    if (n === 0) return [] as Array<{ idx: number; time: number; label: string }>;
    const desiredTicks = Math.min(7, n);
    const indices: number[] = [];
    if (desiredTicks === 1) {
      indices.push(0);
    } else {
      for (let i = 0; i < desiredTicks; i++) {
        const idx = Math.round((i / (desiredTicks - 1)) * (n - 1));
        if (!indices.includes(idx)) indices.push(idx);
      }
    }
    const out: Array<{ idx: number; time: number; label: string }> = [];
    let prevTime: number | null = null;
    for (const idx of indices) {
      const ts =
        viewMode === 'PRICE'
          ? visibleCandles[idx]?.time
          : equityCurve[idx]?.time ?? visibleCandles[idx]?.time;
      if (!ts) continue;
      out.push({
        idx,
        time: ts,
        label: formatXAxisLabel(ts, prevTime),
      });
      prevTime = ts;
    }
    return out;
  }, [viewMode, visibleCandles, equityCurve, formatXAxisLabel]);

  // SVG coordinate constants aliases for render readability
  const W = svgW;
  const H = svgH;
  const activePlotW = viewMode === 'PRICE' ? candlePlotW : plotW;

  const isZoomedOrPanned =
    effectiveWindow !== defaultWindowBars ||
    effectiveRightOffset !== 0 ||
    Math.abs(yZoomScale - 1) > 0.01;

  const barStep = activePlotW / Math.max(1, visibleCandles.length);
  const adaptiveBarW = Math.max(1.5, Math.min(28, barStep * 0.72));

  const activeIdx =
    inspectState !== null
      ? inspectState.index
      : hoverIndex !== null
        ? hoverIndex
        : visibleCandles.length - 1;
  const activeCandle = visibleCandles[activeIdx] || visibleCandles[visibleCandles.length - 1];
  const inspectedCandle =
    inspectState !== null && visibleCandles[inspectState.index]
      ? visibleCandles[inspectState.index]
      : null;
  const inspectedPrevClose =
    inspectState !== null && inspectedCandle
      ? inspectState.index > 0
        ? visibleCandles[inspectState.index - 1].close
        : inspectedCandle.open
      : 0;

  const xForIdx = (idx: number, total: number) =>
    PAD_LEFT + (total <= 1 ? activePlotW / 2 : (idx / (total - 1)) * activePlotW);

  const findGlobalCandleIdxByTime = (timeMs: number) => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < candles.length; i++) {
      const dist = Math.abs(candles[i].time - timeMs);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const yForPrice = (p: number) => {
    const ratio = (p - priceBounds.min) / Math.max(priceBounds.max - priceBounds.min, 1e-9);
    return PAD_TOP + plotH - ratio * plotH;
  };

  const yForEquity = (eq: number) => {
    const ratio = (eq - equityBounds.min) / Math.max(equityBounds.max - equityBounds.min, 1e-9);
    return PAD_TOP + plotH - ratio * plotH;
  };

  const yForDd = (ddPct: number) => {
    const ratio = ddPct / Math.max(ddBounds.maxDd, 0.1);
    return PAD_TOP + ratio * plotH;
  };

  const buildPolyline = (values: number[], yFn: (v: number) => number) => {
    return values
      .map((v, i) => `${xForIdx(i, values.length).toFixed(1)},${yFn(v).toFixed(1)}`)
      .join(' ');
  };

  const priceGridTicks = [0, 0.25, 0.5, 0.75, 1].map(
    (t) => priceBounds.min + t * (priceBounds.max - priceBounds.min)
  );

  const equityGridTicks = [0, 0.25, 0.5, 0.75, 1].map(
    (t) => equityBounds.min + t * (equityBounds.max - equityBounds.min)
  );

  const liveClosedLoopMarkers = useMemo(() => {
    if (!tensorLoopState?.samples?.length || !sanitizedLwcBars.length) return [];
    return mapTensorSamplesToChartMarkers(
      tensorLoopState.samples,
      symbol,
      sanitizedLwcBars,
      tensorLoopState.config?.minProbabilityThreshold ?? 0.55
    );
  }, [tensorLoopState, symbol, sanitizedLwcBars]);

  const effectiveClosedLoopMarkers = useMemo(() => {
    return [
      ...liveClosedLoopMarkers,
      ...mapPendingConfirmationsToChartMarkers(step2Pending, symbol, sanitizedLwcBars),
    ];
  }, [liveClosedLoopMarkers, step2Pending, sanitizedLwcBars, symbol]);

  const handleToggleDrawingFlag = useCallback((key: keyof DrawingToolbarFlags) => {
    setDrawingFlags((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // After a drawing, or with Esc, the last used cursor comes back
  const lastCursorRef = useRef<DrawingToolId>('cursor_crosshair');
  const handleSelectDrawingTool = useCallback((tool: DrawingToolId) => {
    if (tool.startsWith('cursor_')) lastCursorRef.current = tool;
    setActiveDrawingTool(tool);
  }, []);
  const handleDrawingToolDone = useCallback(() => setActiveDrawingTool(lastCursorRef.current), []);

  // Terminal-only customizable right-click radial menu
  const radialConfig = useRadialMenuConfig();
  const isTerminalRadialEnabled =
    !broadcastMode && effectiveHostProfile === 'TERMINAL' && radialConfig.enabled;
  const [radialMenuAnchor, setRadialMenuAnchor] = useState<{
    x: number;
    y: number;
    containerWidth: number;
    containerHeight: number;
    price: number | null;
    timeSec: number | null;
  } | null>(null);
  const [radialNotice, setRadialNotice] = useState<string | null>(null);

  const showRadialNotice = useCallback((text: string) => {
    setRadialNotice(text);
    window.setTimeout(() => {
      setRadialNotice((prev) => (prev === text ? null : prev));
    }, 2600);
  }, []);

  useEffect(() => {
    setRadialMenuAnchor(null);
  }, [symbol, timeframe, effectiveHostProfile, radialConfig.enabled]);

  const effectiveRadialOrderSizeUsd = radialConfig.useCustomOrderSize
    ? radialConfig.customOrderSizeUsd
    : defaultOrderSizeUsd ?? 50;

  const currentLivePrice = useMemo<number | null>(() => {
    if (liveOrderbook?.lastPrice && liveOrderbook.lastPrice > 0) return liveOrderbook.lastPrice;
    const lastClose = candles[candles.length - 1]?.close;
    return typeof lastClose === 'number' && Number.isFinite(lastClose) && lastClose > 0
      ? lastClose
      : null;
  }, [liveOrderbook, candles]);

  const handlePane1ContextMenu = useCallback(
    (evt: {
      x: number;
      y: number;
      containerWidth: number;
      containerHeight: number;
      price: number | null;
      timeSec: number | null;
    }) => {
      if (!isTerminalRadialEnabled) return;
      setRadialMenuAnchor(evt);
    },
    [isTerminalRadialEnabled]
  );

  const handleExecuteRadialAction = useCallback(
    (actionId: RadialActionId, clickedPrice: number | null, amount?: PositionScaleAmount) => {
      const def = RADIAL_ACTION_MAP[actionId];
      if (!def) return;

      const resolvedPrice =
        clickedPrice !== null && Number.isFinite(clickedPrice) && clickedPrice > 0
          ? clickedPrice
          : currentLivePrice;

      // 1. Direct drawing tool activation
      if (def.drawingToolId) {
        handleSelectDrawingTool(def.drawingToolId);
        showRadialNotice(`Werkzeug aktiv: ${def.label}`);
        return;
      }

      switch (actionId) {
        case 'draw_drop_hline': {
          if (resolvedPrice === null) {
            showRadialNotice('Kein gültiger Kurs am Klickpunkt');
            return;
          }
          const lastBarTime =
            radialMenuAnchor?.timeSec ??
            (candles.length > 0 ? Math.floor(candles[candles.length - 1].time / 1000) : Math.floor(Date.now() / 1000));
          setDrawings(symbol, (prev) => [
            ...prev,
            {
              id: `hline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              toolId: 'trend_horizontal',
              label: `H-Linie $${formatRadialPrice(resolvedPrice)}`,
              symbol,
              timeframe,
              anchors: [{ timeSec: lastBarTime, price: resolvedPrice }],
              color: '#00E5FF',
              visible: true,
              locked: false,
              createdAtMs: Date.now(),
            },
          ]);
          showRadialNotice(`Horizontale Linie @ $${formatRadialPrice(resolvedPrice)}`);
          return;
        }

        case 'flag_magnet':
          handleToggleDrawingFlag('magnetEnabled');
          showRadialNotice(
            `Magnet ${drawingFlags.magnetEnabled ? 'ausgeschaltet' : 'aktiviert'}`
          );
          return;

        case 'flag_stay_in_mode':
          handleToggleDrawingFlag('stayInDrawingMode');
          showRadialNotice(
            `Zeichen-Dauermodus ${drawingFlags.stayInDrawingMode ? 'aus' : 'an'}`
          );
          return;

        case 'flag_lock_drawings':
          handleToggleDrawingFlag('drawingsLocked');
          showRadialNotice(
            `Zeichnungen ${drawingFlags.drawingsLocked ? 'entsperrt' : 'gesperrt'}`
          );
          return;

        case 'flag_toggle_visibility':
          handleToggleDrawingFlag('drawingsVisible');
          showRadialNotice(
            `Zeichnungen ${drawingFlags.drawingsVisible ? 'ausgeblendet' : 'eingeblendet'}`
          );
          return;

        case 'draw_clear_all':
          setDrawings(symbol, () => []);
          showRadialNotice(`Alle Zeichnungen für ${symbol} gelöscht`);
          return;

        case 'chart_reset_zoom':
          handleResetChartZoom();
          showRadialNotice('Chart-Zoom zurückgesetzt');
          return;

        case 'chart_copy_price':
          if (resolvedPrice !== null) {
            const text = formatRadialPrice(resolvedPrice).replace(/,/g, '');
            if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(text).catch(() => {});
            }
            showRadialNotice(`Kurs $${formatRadialPrice(resolvedPrice)} kopiert`);
          }
          return;

        case 'chart_toggle_object_tree':
          setObjectTreeOpen((v) => !v);
          return;

        case 'chart_open_strategy_builder':
          onOpenStrategyBuilder?.(null);
          return;

        case 'chart_open_radial_config':
          onOpenRadialConfig?.();
          return;

        case 'order_limit_long':
          if (resolvedPrice === null) {
            showRadialNotice('Kein gültiger Kurs für Limit Long');
            return;
          }
          onCreatePendingOrder?.('buy', resolvedPrice, effectiveRadialOrderSizeUsd);
          return;

        case 'order_limit_short':
          if (resolvedPrice === null) {
            showRadialNotice('Kein gültiger Kurs für Limit Short');
            return;
          }
          onCreatePendingOrder?.('sell', resolvedPrice, effectiveRadialOrderSizeUsd);
          return;

        case 'order_set_sl':
          if (resolvedPrice === null) {
            showRadialNotice('Kein gültiger Kurs für Stop-Loss');
            return;
          }
          if (managedPosition) onMovePositionLevel?.(managedPosition, 'SL', resolvedPrice);
          else showRadialNotice('Keine offene Position für einen Stop-Loss');
          return;

        case 'order_set_tp':
          if (resolvedPrice === null) {
            showRadialNotice('Kein gültiger Kurs für Take-Profit');
            return;
          }
          if (managedPosition) onMovePositionLevel?.(managedPosition, 'TP', resolvedPrice);
          else showRadialNotice('Keine offene Position für einen Take-Profit');
          return;

        case 'position_increase':
        case 'position_reduce':
        case 'position_increase_now':
        case 'position_reduce_now': {
          if (!managedPosition || !amount) {
            showRadialNotice('Die Position ist nicht mehr offen');
            return;
          }
          const atMarket = actionId.endsWith('_now');
          if (!atMarket && resolvedPrice === null) {
            showRadialNotice('Kein gültiger Kurs am Klickpunkt');
            return;
          }
          onScalePosition?.(
            managedPosition,
            actionId.startsWith('position_increase') ? 'increase' : 'reduce',
            amount,
            atMarket ? undefined : resolvedPrice ?? undefined
          );
          return;
        }

        case 'order_market_long':
          void onLiveAnkerOrder?.({
            action: 'buy',
            symbol,
            sizeUsd: effectiveRadialOrderSizeUsd,
            orderKind: 'MARKET',
          });
          return;

        case 'order_market_short':
          void onLiveAnkerOrder?.({
            action: 'sell',
            symbol,
            sizeUsd: effectiveRadialOrderSizeUsd,
            orderKind: 'MARKET',
          });
          return;

        case 'order_break_even':
          if (managedPosition) onSetPositionBreakEven?.(managedPosition);
          else showRadialNotice('Keine offene Position');
          return;

        case 'order_close_position':
          if (managedPosition) onCloseOpenPosition?.(managedPosition);
          else showRadialNotice('Keine offene Position');
          return;

        case 'order_cancel_pending':
          onCancelAllPendingOrders?.();
          return;
      }
    },
    [
      candles,
      currentLivePrice,
      drawingFlags.drawingsLocked,
      drawingFlags.drawingsVisible,
      drawingFlags.magnetEnabled,
      drawingFlags.stayInDrawingMode,
      effectiveRadialOrderSizeUsd,
      handleResetChartZoom,
      handleSelectDrawingTool,
      handleToggleDrawingFlag,
      onCancelAllPendingOrders,
      onCloseOpenPosition,
      onCreatePendingOrder,
      onLiveAnkerOrder,
      onOpenRadialConfig,
      onOpenStrategyBuilder,
      managedPosition,
      onMovePositionLevel,
      onScalePosition,
      onSetPositionBreakEven,
      radialMenuAnchor?.timeSec,
      showRadialNotice,
      symbol,
      timeframe,
    ]
  );

  const indicatorActiveMap = useMemo<Record<string, boolean>>(
    () => ({
      ema: showEma,
      vwap: showVwap,
      volume: showVolumeBars,
      closed_loop_3bar: showClosedLoopDots,
      pred_30m: predPrefs.enabled,
      footprint: showFootprint,
      fvg: showFvg,
      orderblocks: showOrderblocks,
      zones_1h: show1hZones,
      inducement: inducementPrefs.enabled,
      ...blueprintIndicators,
    }),
    [
      showEma,
      showVwap,
      showVolumeBars,
      showClosedLoopDots,
      predPrefs.enabled,
      showFootprint,
      showFvg,
      showOrderblocks,
      show1hZones,
      inducementPrefs.enabled,
      blueprintIndicators,
    ]
  );

  const handleToggleCatalogIndicator = useCallback(
    (id: string) => {
      switch (id) {
        case 'ema':
          setShowEma((v) => !v);
          return;
        case 'vwap':
          setShowVwap((v) => !v);
          return;
        case 'volume':
          setShowVolumeBars((v) => !v);
          return;
        case 'closed_loop_3bar':
          setShowClosedLoopDots((v) => !v);
          return;
        case 'pred_30m':
          updatePredPrefs((prev) => ({ ...prev, enabled: !prev.enabled }));
          return;
        case 'footprint':
          setShowFootprint((v) => !v);
          return;
        case 'fvg':
          setShowFvg((v) => !v);
          return;
        case 'orderblocks':
          setShowOrderblocks((v) => !v);
          return;
        case 'zones_1h':
          setShow1hZones((v) => !v);
          return;
        case 'inducement':
          updateInducementPrefs((prev) => ({ ...prev, enabled: !prev.enabled }));
          return;
        default:
          setBlueprintIndicators((prev) => ({ ...prev, [id]: !prev[id] }));
      }
    },
    [updatePredPrefs, updateInducementPrefs]
  );

  const objectTreeIndicators = useMemo<ObjectTreeIndicatorEntry[]>(() => {
    return PIONEX_INDICATOR_CATALOG.filter(
      (item) => item.wiredStatus === 'LIVE' || Boolean(blueprintIndicators[item.id])
    )
      .filter((item) => item.id !== 'closed_loop_3bar')
      .map((item) => ({
        id: item.id,
        label: item.name.split(' (')[0],
        visible: Boolean(indicatorActiveMap[item.id]),
        accentColor: item.accentColor,
        wiredStatus: item.wiredStatus,
        onToggle: () => handleToggleCatalogIndicator(item.id),
      }));
  }, [blueprintIndicators, indicatorActiveMap, handleToggleCatalogIndicator]);

  if (!visibleCandles.length) {
    return (
      <div
        className={`flex-1 bg-[#07090E] border-b border-[#1B2230] flex flex-col items-center justify-center p-6 text-center ${
          broadcastMode ? 'min-h-[295px]' : 'min-h-[445px]'
        }`}
      >
        <AlertCircle className="w-6 h-6 text-[#8B95A5] mb-2" />
        <div className="text-xs font-semibold text-[#E6EDF3]">
          Keine OHLCV-Kerzendaten für {symbol} ({timeframe}) geladen
        </div>
        <div className="text-[11px] text-[#8B95A5] mt-1">
          Wähle links ein Symbol aus der Schnellauswahl oder dem Screener aus.
        </div>
      </div>
    );
  }

  const activeOverlayCount =
    (showEma ? 1 : 0) +
    (showVwap ? 1 : 0) +
    (showVolumeBars ? 1 : 0) +
    (showFootprint ? 1 : 0) +
    (showPoc ? 1 : 0) +
    (showSwings ? 1 : 0) +
    (showFvg ? 1 : 0) +
    (showOrderblocks ? 1 : 0) +
    (show1hZones ? 1 : 0) +
    (hasLiveOrderbook && showOrderbookHeatmap ? 1 : 0) +
    (inducementPrefs.enabled ? 1 : 0) +
    (predPrefs.enabled ? 1 : 0) +
    (showClosedLoopDots ? 1 : 0);

  return (
    <div
      className={`flex flex-col bg-[#07090E] border-b border-[#1B2230] select-none ${
        fillHeight ? 'flex-1 min-h-0' : ''
      }`}
    >
      {/* Compact Single-Row TradingView-Style Chart Toolbar */}
      <div className="h-9 flex items-center justify-between px-2.5 bg-[#0C1017] border-b border-[#1B2230] gap-2 min-w-0">
        {/* Left: View Switch + Live OHLCV Readout */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('PRICE')}
              className={`px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'PRICE'
                  ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                  : 'text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              {broadcastMode ? `LIVE · ${symbol}` : 'PREIS'}
            </button>
            {!broadcastMode && (
              <>
                <button
                  type="button"
                  onClick={() => setViewMode('EQUITY')}
                  className={`px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap shrink-0 transition-colors ${
                    viewMode === 'EQUITY'
                      ? 'bg-[#089981]/15 text-[#089981]'
                      : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  EQUITY
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('DRAWDOWN')}
                  className={`px-2 py-0.5 text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap shrink-0 transition-colors ${
                    viewMode === 'DRAWDOWN'
                      ? 'bg-[#F23645]/15 text-[#F23645]'
                      : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  DD %
                </button>
              </>
            )}
          </div>

          {effectiveDataSource !== 'LIVE' && (
            <span
              className={`px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase border whitespace-nowrap shrink-0 ${
                effectiveDataSource === 'FALLBACK'
                  ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                  : 'border-[#F23645] bg-[#F23645]/20 text-[#F23645]'
              }`}
            >
              {effectiveDataSource === 'SYNTHETIC' ? 'DEMO' : effectiveDataSource}
            </span>
          )}

          {/* Synced OHLCV Readout */}
          {(lwcReadout || activeCandle) && (() => {
            const tsMs = lwcReadout ? lwcReadout.timeSec * 1000 : activeCandle!.time;
            const o = lwcReadout ? lwcReadout.open : activeCandle!.open;
            const h = lwcReadout ? lwcReadout.high : activeCandle!.high;
            const l = lwcReadout ? lwcReadout.low : activeCandle!.low;
            const c = lwcReadout ? lwcReadout.close : activeCandle!.close;
            return (
              <div className="hidden sm:flex items-center gap-2 text-[10px] font-mono tabular-nums truncate">
                <span className="text-[#64748B]">
                  {new Date(tsMs).toLocaleTimeString('de-DE', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <span className="hidden md:inline">
                  <span className="text-[#566173]">O </span>
                  <span className="text-[#CBD5E1]">{formatPrice(o)}</span>
                </span>
                <span className="hidden md:inline">
                  <span className="text-[#566173]">H </span>
                  <span className="text-[#089981]">{formatPrice(h)}</span>
                </span>
                <span className="hidden md:inline">
                  <span className="text-[#566173]">L </span>
                  <span className="text-[#F23645]">{formatPrice(l)}</span>
                </span>
                <span>
                  <span className="text-[#566173]">C </span>
                  <span className={`font-semibold ${c >= o ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                    {formatPrice(c)}
                  </span>
                </span>
              </div>
            );
          })()}

          {hoveredInducement && inducementPrefs.enabled && (
            <span
              className={`hidden xl:inline text-[10px] font-mono truncate max-w-[260px] ${
                hoveredInducement.direction === 'BULLISH'
                  ? 'text-[#10B981]'
                  : hoveredInducement.direction === 'BEARISH'
                    ? 'text-[#FCA5A5]'
                    : 'text-[#8B95A5]'
              }`}
            >
              · {hoveredInducement.title} ({hoveredInducement.status})
            </span>
          )}
        </div>

        {/* Right: Pionex Style/Indicators/Mark, Pane Switch, Overlays Popover, Object Tree, Live Anker, Reset */}
        <div className="flex items-center gap-1.5 shrink-0">
          {viewMode === 'PRICE' && (
            <>
              {!broadcastMode && (
                <>
                  <ChartStyleDropdown value={chartStyle} onChange={setChartStyle} />
                  <div
                    className="flex items-center border border-[#1B2230] bg-[#07090E] text-[9.5px] font-mono shrink-0"
                    title="Kerzen-Stil für MTF-Timeframes: Alle einheitlich (Uni) oder je Timeframe einzeln"
                  >
                    <button
                      type="button"
                      onClick={() => handleChangeMtfCandleStyleMode('UNIFIED')}
                      className={`px-1.5 py-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                        mtfCandleStyleMode === 'UNIFIED'
                          ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-semibold'
                          : 'text-[#64748B] hover:text-[#CBD5E1]'
                      }`}
                    >
                      Alle
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        for (const layer of effectiveMtfLayers) {
                          if (!layer.candleStyle) {
                            handleSetMtfLayerCandleStyle(layer.timeframe, chartStyle);
                          }
                        }
                        handleChangeMtfCandleStyleMode('INDIVIDUAL');
                      }}
                      className={`px-1.5 py-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                        mtfCandleStyleMode === 'INDIVIDUAL'
                          ? 'bg-[#A855F7]/20 text-[#E9D5FF] font-semibold'
                          : 'text-[#64748B] hover:text-[#CBD5E1]'
                      }`}
                    >
                      Einzeln
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIndicatorsModalOpen(true)}
                    title="Indikatoren & Strategien durchsuchen"
                    className="px-1.5 py-0.5 text-[10px] font-mono border border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50 flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <Activity className="w-3 h-3 text-[#00E5FF]" />
                    <span className="hidden lg:inline">Indicators</span>
                  </button>
                  <PriceBasisDropdown value={priceBasis} onChange={setPriceBasis} />
                </>
              )}

              <div
                className="flex items-center border border-[#1B2230] bg-[#07090E] shrink-0"
                title="Pane-Layout"
              >
                {(
                  [
                    { id: '3_PANES' as LwcPaneLayout, label: '3P', title: '3 Panes: Candles + Oszillator + Equity' },
                    { id: '2_PANES' as LwcPaneLayout, label: '2P', title: '2 Panes: Candles + Oszillator' },
                    { id: 'FOCUS' as LwcPaneLayout, label: '1P', title: 'Fokus: Nur Hauptchart' },
                  ]
                ).map((item) => {
                  const active = lwcPrefs.paneLayout === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSetLwcLayout(item.id)}
                      title={item.title}
                      className={`px-1.5 py-0.5 text-[9px] font-mono transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#1E293B] text-[#00E5FF] font-semibold'
                          : 'text-[#64748B] hover:text-[#CBD5E1]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {/* Consolidated Overlays & Indicators Popover */}
              <div ref={overlaysPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setOverlaysOpen((v) => !v)}
                  aria-expanded={overlaysOpen}
                  className={`px-2 py-0.5 text-[10px] font-mono border flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                    overlaysOpen
                      ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                      : 'border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>Overlays</span>
                  <span className="text-[#00E5FF] tabular-nums">({activeOverlayCount})</span>
                  <ChevronDown className="w-3 h-3 opacity-75" />
                </button>

                {overlaysOpen && (
                  <div className="absolute right-0 top-full mt-1.5 z-50 w-[330px] max-w-[92vw] bg-[#0C1017] border border-[#263042] shadow-2xl p-3 space-y-3 text-[10px] font-mono">
                    {/* Basis-Indikatoren */}
                    <div className="space-y-1.5">
                      <div className="text-[9px] text-[#8B95A5] uppercase tracking-wider">
                        Basis &amp; Marken
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setShowEma((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showEma
                              ? 'border-[#00E5FF]/60 text-[#00E5FF] bg-[#00E5FF]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          EMA {fastEmaPeriod}/{slowEmaPeriod}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowVwap((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showVwap
                              ? 'border-[#A855F7]/60 text-[#C084FC] bg-[#A855F7]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          VWAP
                        </button>
                        {lwcPrefs.paneLayout === '3_PANES' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateLwcPrefs((prev) => ({
                                ...prev,
                                showBenchmark: !prev.showBenchmark,
                              }))
                            }
                            className={`px-2 py-0.5 border ${
                              lwcPrefs.showBenchmark
                                ? 'border-[#64748B]/70 text-[#E6EDF3] bg-[#1E293B]'
                                : 'border-[#1B2230] text-[#64748B]'
                            }`}
                          >
                            Benchmark
                          </button>
                        )}
                        {!broadcastMode && (
                          <>
                            <button
                              type="button"
                              onClick={() => setShowTradeMarkers((v) => !v)}
                              className={`px-2 py-0.5 border flex items-center gap-1 ${
                                showTradeMarkers
                                  ? 'border-[#089981]/60 text-[#10B981] bg-[#089981]/15'
                                  : 'border-[#1B2230] text-[#64748B]'
                              }`}
                            >
                              {showTradeMarkers ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                              Trades ({visibleTrades.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowPaperPositionLines((v) => !v)}
                              className={`px-2 py-0.5 border ${
                                showPaperPositionLines
                                  ? 'border-[#00E5FF]/60 text-[#00E5FF] bg-[#00E5FF]/15'
                                  : 'border-[#1B2230] text-[#64748B]'
                              }`}
                            >
                              Paper-Pos ({openPaperPositions.length})
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Orderflow & SMC */}
                    <div className="space-y-1.5 pt-2 border-t border-[#1B2230]">
                      <div className="flex items-center justify-between">
                        <span className="text-[9px] text-[#8B95A5] uppercase tracking-wider">
                          Orderflow &amp; SMC
                        </span>
                        {footprintData.pocBin && (
                          <span className="text-[9px] text-[#F59E0B] tabular-nums">
                            POC {formatPrice(footprintData.pocBin.midPrice)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setShowVolumeBars((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showVolumeBars
                              ? 'border-[#00E5FF]/55 text-[#00E5FF] bg-[#00E5FF]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          Volumen
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowFootprint((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showFootprint
                              ? 'border-[#089981]/60 text-[#10B981] bg-[#089981]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          Footprint
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowPoc((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showPoc
                              ? 'border-[#F59E0B]/60 text-[#F59E0B] bg-[#F59E0B]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          POC / LVN
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSwings((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showSwings
                              ? 'border-[#00E5FF]/50 text-[#00E5FF] bg-[#00E5FF]/10'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          Swing H/L
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowFvg((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showFvg
                              ? 'border-[#38BDF8]/50 text-[#38BDF8] bg-[#38BDF8]/10'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          FVG ({activeFvgs.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowOrderblocks((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            showOrderblocks
                              ? 'border-[#10B981]/50 text-[#10B981] bg-[#10B981]/10'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          Orderblocks ({activeOrderBlocks.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setShow1hZones((v) => !v)}
                          className={`px-2 py-0.5 border ${
                            show1hZones
                              ? 'border-[#F23645]/60 text-[#FCA5A5] bg-[#F23645]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          1H Zones
                        </button>
                        <button
                          type="button"
                          disabled={!hasLiveOrderbook}
                          onClick={() => {
                            if (hasLiveOrderbook) setShowOrderbookHeatmap((v) => !v);
                          }}
                          className={`px-2 py-0.5 border ${
                            !hasLiveOrderbook
                              ? 'border-[#1B2230] text-[#3B4454] cursor-not-allowed'
                              : showOrderbookHeatmap
                                ? 'border-[#A855F7]/60 text-[#C084FC] bg-[#A855F7]/15'
                                : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          {hasLiveOrderbook ? 'OB Heatmap' : 'OB Heatmap (N/V)'}
                        </button>
                      </div>
                    </div>

                    {/* Inducement & Bootcamp */}
                    <div className="space-y-1.5 pt-2 border-t border-[#1B2230]">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateInducementPrefs((prev) => ({ ...prev, enabled: !prev.enabled }))
                          }
                          className={`px-2 py-0.5 border font-semibold ${
                            inducementPrefs.enabled
                              ? 'border-[#F59E0B]/70 text-[#F59E0B] bg-[#F59E0B]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          Inducement: {inducementPrefs.enabled ? 'AN' : 'AUS'}
                        </button>
                        <div className="flex items-center border border-[#1B2230] bg-[#07090E]">
                          {(['KONSERVATIV', 'AUSGEWOGEN', 'SENSITIV'] as InducementSensitivity[]).map(
                            (mode) => {
                              const active = inducementPrefs.sensitivity === mode;
                              const shortLabel =
                                mode === 'KONSERVATIV' ? 'KONS' : mode === 'AUSGEWOGEN' ? 'AUSG' : 'SENS';
                              return (
                                <button
                                  key={mode}
                                  type="button"
                                  disabled={!inducementPrefs.enabled}
                                  onClick={() => handleSetInducementSensitivity(mode)}
                                  className={`px-1.5 py-0.5 text-[9px] ${
                                    !inducementPrefs.enabled
                                      ? 'text-[#3B4454]'
                                      : active
                                        ? 'bg-[#1E293B] text-[#E6EDF3] font-semibold'
                                        : 'text-[#64748B] hover:text-[#CBD5E1]'
                                  }`}
                                >
                                  {shortLabel}
                                </button>
                              );
                            }
                          )}
                        </div>
                      </div>

                      {inducementPrefs.enabled && (
                        <div className="flex flex-wrap gap-1">
                          {(
                            [
                              {
                                key: 'smc' as InducementLayerKey,
                                label: 'SMC/IDM',
                                count: inducementAnalysis?.rawCounts.smc ?? 0,
                                activeClass: 'border-[#F59E0B]/55 text-[#F59E0B] bg-[#F59E0B]/10',
                              },
                              {
                                key: 'wicks' as InducementLayerKey,
                                label: 'Wicks',
                                count: inducementAnalysis?.rawCounts.wicks ?? 0,
                                activeClass: 'border-[#089981]/55 text-[#10B981] bg-[#089981]/10',
                              },
                              {
                                key: 'rsiEma' as InducementLayerKey,
                                label: 'RSI/EMA',
                                count: inducementAnalysis?.rawCounts.rsiEma ?? 0,
                                activeClass: 'border-[#00E5FF]/55 text-[#00E5FF] bg-[#00E5FF]/10',
                              },
                              {
                                key: 'patterns' as InducementLayerKey,
                                label: 'Muster',
                                count: inducementAnalysis?.rawCounts.patterns ?? 0,
                                activeClass: 'border-[#38BDF8]/55 text-[#38BDF8] bg-[#38BDF8]/10',
                              },
                              {
                                key: 'fib' as InducementLayerKey,
                                label: 'Fib',
                                count: inducementAnalysis?.rawCounts.fib ?? 0,
                                activeClass: 'border-[#A855F7]/55 text-[#C084FC] bg-[#A855F7]/10',
                              },
                            ]
                          ).map((item) => (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() => handleToggleInducementLayer(item.key)}
                              className={`px-1.5 py-0.5 text-[9px] border tabular-nums ${
                                inducementPrefs.layers[item.key]
                                  ? item.activeClass
                                  : 'border-[#1B2230] text-[#64748B]'
                              }`}
                            >
                              {item.label} ({item.count})
                            </button>
                          ))}
                        </div>
                      )}
                      {inducementPrefs.enabled && inducementAnalysis?.hasEnoughData && (
                        <div className="text-[9px] text-[#8B95A5] truncate">
                          Bias:{' '}
                          <span
                            className={
                              inducementAnalysis.bias === 'BULLISH'
                                ? 'text-[#10B981]'
                                : inducementAnalysis.bias === 'BEARISH'
                                  ? 'text-[#F23645]'
                                  : 'text-[#8B95A5]'
                            }
                          >
                            {inducementAnalysis.bias}
                          </span>
                          {inducementAnalysis.fibonacci
                            ? ` · OTE ${formatCompactPrice(inducementAnalysis.fibonacci.oteLow)}–${formatCompactPrice(inducementAnalysis.fibonacci.oteHigh)}`
                            : ''}
                        </div>
                      )}
                    </div>

                    {/* 30m Prognose */}
                    <div className="space-y-1.5 pt-2 border-t border-[#1B2230]">
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updatePredPrefs((prev) => ({ ...prev, enabled: !prev.enabled }))
                          }
                          className={`px-2 py-0.5 border font-semibold ${
                            predPrefs.enabled
                              ? 'border-[#00E5FF]/65 text-[#00E5FF] bg-[#00E5FF]/15'
                              : 'border-[#1B2230] text-[#64748B]'
                          }`}
                        >
                          30m Prognose: {predPrefs.enabled ? 'AN' : 'AUS'}
                        </button>
                        {predPrefs.enabled && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                updatePredPrefs((prev) => ({
                                  ...prev,
                                  showChartShadow: !prev.showChartShadow,
                                }))
                              }
                              className={`px-1.5 py-0.5 border ${
                                predPrefs.showChartShadow
                                  ? 'border-[#089981]/55 text-[#10B981] bg-[#089981]/10'
                                  : 'border-[#1B2230] text-[#64748B]'
                              }`}
                            >
                              Schatten
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updatePredPrefs((prev) => ({
                                  ...prev,
                                  showQuantumBands: !prev.showQuantumBands,
                                }))
                              }
                              className={`px-1.5 py-0.5 border ${
                                predPrefs.showQuantumBands
                                  ? 'border-[#A855F7]/55 text-[#C084FC] bg-[#A855F7]/10'
                                  : 'border-[#1B2230] text-[#64748B]'
                              }`}
                            >
                              Q-Bänder
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {!broadcastMode && onOpenStrategyBuilder && (
                <button
                  type="button"
                  onClick={() => onOpenStrategyBuilder(null)}
                  title="Visueller Futures Strategie-Builder (Drag & Drop · Pine v6 · Backtest)"
                  className="px-1.5 py-0.5 text-[9px] font-mono font-semibold border border-[#00E5FF]/55 bg-[#00E5FF]/12 hover:bg-[#00E5FF]/22 text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>Strategie-Builder</span>
                </button>
              )}

              {!broadcastMode && (
                <button
                  type="button"
                  onClick={() => setObjectTreeOpen((v) => !v)}
                  aria-pressed={objectTreeOpen}
                  title="Object tree (MTF-Layer, Strategien & Zeichnungen)"
                  className={`px-1.5 py-0.5 text-[9px] font-mono border flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    objectTreeOpen
                      ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                      : 'border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  <span className="hidden xl:inline">Objekte</span>
                </button>
              )}

              {LIVE_ANKER_FEATURE_FLAGS.liveAnkerEnabled && (
                <button
                  ref={liveAnkerToggleRef}
                  type="button"
                  onClick={handleToggleLiveAnker}
                  aria-pressed={showLiveAnker}
                  title="Live Anker (1m Mini-Fenster)"
                  className={`px-1.5 py-0.5 text-[9px] font-mono font-semibold uppercase border flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    showLiveAnker
                      ? 'border-[#089981]/70 bg-[#089981]/15 text-[#10B981]'
                      : 'border-[#1B2230] bg-[#07090E] text-[#64748B] hover:text-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      showLiveAnker ? 'bg-[#089981]' : 'bg-[#475569]'
                    }`}
                  />
                  <span>Anker</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleResetChartZoom}
                disabled={!isZoomedOrPanned && !lwcIsZoomed}
                title="Zoom & Pan zurücksetzen"
                className={`px-1.5 py-0.5 text-[9px] font-mono tabular-nums border flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  isZoomedOrPanned || lwcIsZoomed
                    ? 'border-[#00E5FF]/60 text-[#00E5FF] bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 cursor-pointer'
                    : 'border-[#1B2230] text-[#566173] bg-[#07090E] cursor-default'
                }`}
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            </>
          )}

          {viewMode === 'EQUITY' && (
            <button
              type="button"
              onClick={() => setShowShadowEquity((v) => !v)}
              className={`px-2 py-0.5 text-[9px] font-mono border whitespace-nowrap shrink-0 ${
                showShadowEquity
                  ? 'border-[#A855F7]/50 text-[#A855F7] bg-[#A855F7]/15'
                  : 'border-[#1B2230] text-[#566173]'
              }`}
            >
              Shadow Engine
            </button>
          )}

          {selectedTrade && (
            <button
              type="button"
              onClick={() => onSelectTrade(null)}
              className="px-1.5 py-0.5 text-[9px] font-mono border border-[#F59E0B]/50 text-[#F59E0B] bg-[#F59E0B]/10 whitespace-nowrap shrink-0"
            >
              Fokus lösen (#{selectedTrade.tradeNumber})
            </button>
          )}

          {toolbarRightSlot}
        </div>
      </div>

      {/* Compact Inline MTF Layer Eye-Toggle Strip & Armed Drawing Tool Bar (only shown when active) */}
      {!broadcastMode &&
        viewMode === 'PRICE' &&
        (effectiveMtfLayers.length > 0 || !activeDrawingTool.startsWith('cursor_')) && (
          <div className="px-2.5 py-1 bg-[#090D14] border-b border-[#1B2230] flex items-center justify-between gap-2 flex-wrap text-[9px] font-mono">
            <div className="flex items-center gap-1.5 flex-wrap">
              {effectiveMtfLayers.length > 0 && (
                <>
                  <span className="text-[#64748B] uppercase tracking-wider">MTF-Layer:</span>
                  {effectiveMtfLayers.map((layer) => {
                    const pal = MTF_LAYER_PALETTE[layer.timeframe];
                    const frontSec = MTF_TIMEFRAME_SECONDS[timeframe as MtfTimeframeId] ?? 900;
                    const layerSec = MTF_TIMEFRAME_SECONDS[layer.timeframe] ?? 0;
                    const isLowerThanFront = layerSec <= frontSec;
                    return (
                      <div
                        key={layer.timeframe}
                        className={`flex items-center gap-1 px-1.5 py-0.5 border tabular-nums ${
                          layer.visible
                            ? 'bg-[#0C1017] border-[#263042] text-[#E6EDF3]'
                            : 'bg-[#07090E] border-[#1B2230] text-[#566173]'
                        }`}
                      >
                        <span
                          className="w-2 h-2 border shrink-0"
                          style={{
                            backgroundColor: layer.visible ? pal.bullFill : 'transparent',
                            borderColor: pal.accent,
                          }}
                        />
                        <span className="font-semibold">{layer.timeframe.toUpperCase()}</span>
                        <span className="text-[8px] text-[#94A3B8]">
                          {Math.round(layer.opacity * 100)}%
                        </span>
                        {mtfCandleStyleMode === 'INDIVIDUAL' ? (
                          <select
                            value={layer.candleStyle ?? chartStyle}
                            onChange={(e) =>
                              handleSetMtfLayerCandleStyle(
                                layer.timeframe,
                                e.target.value as PionexChartStyle
                              )
                            }
                            title={`Kerzen-Variante für ${layer.timeframe.toUpperCase()}`}
                            className="bg-[#07090E] border border-[#263042] text-[8.5px] text-[#E9D5FF] px-1 py-0 cursor-pointer focus:outline-none focus:border-[#A855F7]"
                          >
                            <option value="candles">Candles</option>
                            <option value="hollow_candles">Hollow</option>
                            <option value="heikin_ashi">Heikin Ashi</option>
                            <option value="bars">Bars</option>
                          </select>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              for (const l of effectiveMtfLayers) {
                                if (!l.candleStyle) {
                                  handleSetMtfLayerCandleStyle(l.timeframe, chartStyle);
                                }
                              }
                              handleChangeMtfCandleStyleMode('INDIVIDUAL');
                            }}
                            title="Einheitlicher Stil (Uni) – klicken für eigene Kerzen je Timeframe"
                            className="text-[8px] px-1 border border-[#1B2230] text-[#64748B] hover:text-[#E9D5FF] hover:border-[#A855F7]/50 cursor-pointer"
                          >
                            {chartStyle === 'heikin_ashi'
                              ? 'HA'
                              : chartStyle === 'hollow_candles'
                              ? 'HC'
                              : chartStyle === 'bars'
                              ? 'BR'
                              : 'C'}
                          </button>
                        )}
                        {isLowerThanFront && (
                          <span
                            className="text-[8px] text-[#F59E0B]"
                            title="Wähle ein höheres Timeframe als den Front-Chart für breitere Schattenkerzen"
                          >
                            (≤Front)
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleMtfLayerVisible(layer.timeframe)}
                          title={layer.visible ? 'MTF-Schatten ausblenden' : 'MTF-Schatten einblenden'}
                          className="text-[#8B95A5] hover:text-[#E6EDF3] cursor-pointer"
                        >
                          {layer.visible ? (
                            <Eye className="w-2.5 h-2.5" />
                          ) : (
                            <EyeOff className="w-2.5 h-2.5 text-[#566173]" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveMtfLayer(layer.timeframe)}
                          title="MTF-Layer entfernen"
                          className="text-[#64748B] hover:text-[#F23645] cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {!activeDrawingTool.startsWith('cursor_') && (
              <div className="flex items-center gap-1.5">
                <span className="text-[#00E5FF]">
                  Werkzeug: <strong>{toolLabel(activeDrawingTool)}</strong>
                </span>
                {drawingFlags.magnetEnabled && (
                  <span className="px-1 border border-[#F59E0B]/50 text-[#F59E0B]">MAGNET</span>
                )}
                {activeDrawingTool === 'marker_stamp' &&
                  STAMP_OPTIONS.map((o) => (
                    <button
                      key={o.kind}
                      type="button"
                      onClick={() => setStampKind(o.kind)}
                      aria-pressed={stampKind === o.kind}
                      title={o.title}
                      className={`px-1.5 py-0.5 border cursor-pointer ${
                        stampKind === o.kind
                          ? 'border-[#00E5FF]/50 bg-[#00E5FF]/10 text-[#00E5FF]'
                          : 'border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {o.icon}
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={handleDrawingToolDone}
                  className="px-1.5 py-0.5 border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3] cursor-pointer"
                >
                  Esc
                </button>
              </div>
            )}
          </div>
        )}

      {/* TradingView Lightweight Charts v5 + Left Pionex Drawing Rail + Right Collapsible Object Tree */}
      <div className={`flex w-full bg-[#07090E] min-w-0 ${fillHeight ? 'flex-1 min-h-0' : ''}`}>
        {!broadcastMode && viewMode === 'PRICE' && (
          <PionexDrawingToolbar
            activeTool={activeDrawingTool}
            onSelectTool={handleSelectDrawingTool}
            onLeaveTool={handleDrawingToolDone}
            flags={drawingFlags}
            onToggleFlag={handleToggleDrawingFlag}
            drawingsCount={drawings.length}
            onClearAllDrawings={() => setDrawings(symbol, () => [])}
          />
        )}

        <div
          ref={chartWrapRef}
          className={`relative flex-1 min-w-0 bg-[#07090E] ${fillHeight ? 'overflow-hidden' : ''}`}
        >
          {viewMode === 'PRICE' ? (
            <LwcThreePaneTerminal
              symbol={symbol}
              timeframe={timeframe}
              bars={sanitizedLwcBars}
              trades={trades}
              pine={pine}
              equityCurve={equityCurve}
              initialCapital={initialCapital}
              selectedTradeId={selectedTradeId}
              onSelectTrade={onSelectTrade}
              fastEmaPeriod={fastEmaPeriod}
              slowEmaPeriod={slowEmaPeriod}
              openPaperPositions={drawnPaperPositions}
              liveOrderbook={liveOrderbook}
              effectiveDataSource={effectiveDataSource}
              paneLayout={lwcPrefs.paneLayout}
              oscillatorMode={lwcPrefs.oscillatorMode}
              onChangeOscillatorMode={handleSetLwcOscillator}
              overlayConfig={{
                showEma,
                showVwap,
                showVolumeBars,
                showTradeMarkers,
                showPaperPositionLines,
                showFootprint,
                showPoc,
                showFvg,
                showOrderblocks,
                show1hZones,
                showOrderbookHeatmap: hasLiveOrderbook && showOrderbookHeatmap,
                showInducement: inducementPrefs.enabled,
                inducementLayers: inducementPrefs.layers,
                showPredShadow: predPrefs.enabled && predPrefs.showChartShadow,
                showQuantumBands: predPrefs.enabled && predPrefs.showQuantumBands,
                showBenchmark: lwcPrefs.showBenchmark,
                showShadowEquity: lwcPrefs.showShadowEquity,
              }}
              inducementAnalysis={inducementAnalysis}
              inducementStartIndex={startIndex}
              inducementVisibleCount={visibleCandles.length}
              hoveredInducement={hoveredInducement}
              onHoverInducement={setHoveredInducement}
              predSnapshot={predPrefs.enabled ? predSnapshot : null}
              footprintData={footprintData}
              activeFvgs={activeFvgs}
              activeOrderBlocks={activeOrderBlocks}
              oneHourZones={oneHourZones}
              heatmapBands={heatmapBands}
              broadcastMode={broadcastMode}
              fillHeightPx={fillHeight ? svgViewport.height : undefined}
              compactMode={broadcastMode || effectiveHostProfile === 'LIVESTREAM'}
              showCenterQuote={showCenterQuote}
              resetSignal={lwcResetSignal}
              drawing={
                broadcastMode
                  ? undefined
                  : {
                      tool: activeDrawingTool,
                      flags: drawingFlags,
                      stamp: stampKind,
                      onToolDone: handleDrawingToolDone,
                      onSavePositionAsStrategy: onOpenStrategyBuilder
                        ? (seed) => onOpenStrategyBuilder(seed)
                        : undefined,
                    }
              }
              onRangeChange={handleLwcRangeChange}
              onCrosshairReadout={setLwcReadout}
              chartStyle={chartStyle}
              priceBasis={priceBasis}
              mtfLayers={effectiveMtfLayers}
              mtfCandleStyleMode={mtfCandleStyleMode}
              closedLoopMarkers={effectiveClosedLoopMarkers}
              showClosedLoopDots={showClosedLoopDots}
              selectedClosedLoopMarkerId={selectedClosedLoopMarkerId}
              onSelectClosedLoopMarker={setSelectedClosedLoopMarkerId}
              pendingOrders={effectiveHostProfile === 'TERMINAL' ? pendingOrders : []}
              onMovePositionLevel={onMovePositionLevel}
              onCancelPositionOrder={onCancelPositionOrder}
              onPane1ContextMenu={isTerminalRadialEnabled ? handlePane1ContextMenu : undefined}
              floatingChildren={
                <>
                  {/* Terminal Right-Click Compact Radial Menu */}
                  {isTerminalRadialEnabled && radialMenuAnchor && (
                    <TerminalRadialContextMenu
                      x={radialMenuAnchor.x}
                      y={radialMenuAnchor.y}
                      containerWidth={radialMenuAnchor.containerWidth}
                      containerHeight={radialMenuAnchor.containerHeight}
                      config={radialConfig}
                      context={{
                        symbol,
                        clickedPrice: radialMenuAnchor.price,
                        livePrice: currentLivePrice,
                        effectiveOrderSizeUsd: effectiveRadialOrderSizeUsd,
                        hasOpenPosition: managedPosition !== null,
                        openPositionSide: managedPosition?.side ?? null,
                        openPositionQty: onScalePosition ? managedPosition?.qty : undefined,
                        pendingOrdersCount: pendingOrders.length + (managedPosition?.orders?.length ?? 0),
                        activeDrawingTool,
                        drawingFlags,
                      }}
                      onExecuteAction={handleExecuteRadialAction}
                      onClose={() => setRadialMenuAnchor(null)}
                    />
                  )}

                  {/* Active Terminal Pending Limit/Stop Orders Strip (1-Click Cancel) */}
                  {!broadcastMode &&
                    effectiveHostProfile === 'TERMINAL' &&
                    pendingOrders.length > 0 && (
                      <div
                        data-chart-floating="true"
                        onMouseDown={(e) => e.stopPropagation()}
                        onWheel={(e) => e.stopPropagation()}
                        className="absolute top-2 right-20 z-30 flex flex-wrap items-center justify-end gap-1.5 max-w-[60%]"
                      >
                        {pendingOrders.map((ord) => (
                          <div
                            key={ord.id}
                            className={`flex items-center gap-1.5 px-2 py-1 bg-[#07090E]/92 border text-[10px] font-mono tabular-nums ${
                              ord.side === 'buy'
                                ? 'border-[#089981]/60 text-[#34D399]'
                                : 'border-[#F23645]/60 text-[#FB7185]'
                            }`}
                          >
                            <span>
                              {ord.kind} {ord.side === 'buy' ? 'LONG' : 'SHORT'} @ $
                              {formatRadialPrice(ord.price)} · ${Math.round(ord.sizeUsd)}
                            </span>
                            {onCancelPendingOrder && (
                              <button
                                type="button"
                                onClick={() => onCancelPendingOrder(ord.id)}
                                title="Pending-Order stornieren"
                                className="text-[#94A3B8] hover:text-[#E6EDF3] cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                  {/* Brief Radial Action Feedback Toast */}
                  {radialNotice && (
                    <div
                      data-chart-floating="true"
                      className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1 bg-[#0C1017]/95 border border-[#00E5FF]/50 text-[11px] font-mono text-[#E6EDF3] shadow-lg whitespace-nowrap"
                    >
                      {radialNotice}
                    </div>
                  )}

                  {/* Live Anker v2 floating 1m inset (statically bound to root React instance) */}
                  {showLiveAnker && LIVE_ANKER_FEATURE_FLAGS.liveAnkerEnabled && (
                    <LiveAnkerErrorBoundary onClose={handleCloseLiveAnker}>
                      <LiveAnkerInset
                        symbol={symbol}
                        timeframe={timeframe}
                        provider={provider}
                        hostProfile={effectiveHostProfile}
                        parentCandles1m={timeframe === '1m' ? candles : undefined}
                        parentIsSynthetic={effectiveDataSource === 'SYNTHETIC'}
                        onClose={handleCloseLiveAnker}
                        chartHeightPx={svgViewport.height}
                        openPositions={openPaperPositions}
                        defaultOrderSizeUsd={defaultOrderSizeUsd}
                        onExecuteOrder={onLiveAnkerOrder}
                      />
                    </LiveAnkerErrorBoundary>
                  )}

                  {/* Dedicated 30m Bar-Prediction Floating Panel (bottom-left) */}
                  {predPrefs.enabled && (
                    <div
                      onMouseDown={(e) => e.stopPropagation()}
                      onWheel={(e) => e.stopPropagation()}
                      className="absolute bottom-8 left-3 z-30 max-h-[calc(100%-2.5rem)]"
                    >
                      <Prediction30mFloatingPanel
                        symbol={symbol}
                        snapshot={predSnapshot}
                        loading={predLoading}
                        error={predError}
                        sizeMode={predPrefs.sizeMode}
                        deepLoading={predDeepLoading}
                        deepResult={predDeepResult}
                        onToggleSize={() =>
                          updatePredPrefs((prev) => ({
                            ...prev,
                            sizeMode: prev.sizeMode === 'full' ? 'mini' : 'full',
                          }))
                        }
                        onClose={() => updatePredPrefs((prev) => ({ ...prev, enabled: false }))}
                        onRunDeepAnalysis={handleRunDeepTensorAnalysis}
                        onToggleAutoDebate={handleToggleAutoDebate}
                        onResetWeights={handleResetPredictionWeights}
                      />
                    </div>
                  )}
                </>
              }
            />
          ) : (
            <LwcSingleSeriesView
              mode={viewMode === 'DRAWDOWN' ? 'DRAWDOWN' : 'EQUITY'}
              bars={sanitizedLwcBars}
              equityCurve={equityCurve}
              initialCapital={initialCapital}
              showShadowEquity={showShadowEquity}
              height={broadcastMode ? 295 : 445}
            />
          )}
        </div>

        {!broadcastMode && viewMode === 'PRICE' && objectTreeOpen && (
          <ChartObjectTreePanel
            symbol={symbol}
            frontTimeframe={timeframe}
            chartStyle={chartStyle}
            priceBasis={priceBasis}
            mtfEnabled={effectiveMtfEnabled}
            mtfLayers={effectiveMtfLayers}
            onToggleMtfEnabled={handleToggleMtfEnabled}
            onToggleMtfLayerVisible={handleToggleMtfLayerVisible}
            onRemoveMtfLayer={handleRemoveMtfLayer}
            showClosedLoopDots={showClosedLoopDots}
            onToggleClosedLoopDots={() => setShowClosedLoopDots((v) => !v)}
            closedLoopLiveCount={effectiveClosedLoopMarkers.length}
            indicators={objectTreeIndicators}
            onOpenIndicatorsModal={() => setIndicatorsModalOpen(true)}
            drawings={drawings}
            drawingsVisible={drawingFlags.drawingsVisible}
            onToggleDrawingVisible={(id) =>
              setDrawings(symbol, (prev) =>
                prev.map((d) => (d.id === id ? { ...d, visible: !d.visible } : d))
              )
            }
            onToggleDrawingLocked={(id) =>
              setDrawings(symbol, (prev) =>
                prev.map((d) => (d.id === id ? { ...d, locked: !d.locked } : d))
              )
            }
            onDeleteDrawing={(id) =>
              setDrawings(symbol, (prev) => prev.filter((d) => d.id !== id))
            }
            onClose={() => setObjectTreeOpen(false)}
          />
        )}
      </div>

      {/* Pionex Indicators Search Modal */}
      {!broadcastMode && (
        <IndicatorsSearchModal
          open={indicatorsModalOpen}
          onClose={() => setIndicatorsModalOpen(false)}
          activeMap={indicatorActiveMap}
          onToggleIndicator={handleToggleCatalogIndicator}
        />
      )}

      {/* Dedicated Bottom Legend & Source Strip below SVG (Zero Overlap with X-Axis Time Labels) */}
      <div className="px-2.5 py-1 bg-[#090D14] border-t border-[#1B2230] flex items-center justify-between text-[9px] font-mono tabular-nums text-[#8B95A5]">
        <div className="flex items-center gap-3 flex-wrap">
          {!broadcastMode && (
            <>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#00E5FF] inline-block" />
                ENTER
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#089981] inline-block" />
                EXIT WIN / TP
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#F23645] inline-block" />
                EXIT LOSS / SL
              </span>
            </>
          )}
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-[#A855F7] inline-block" />
            {viewMode === 'EQUITY' ? 'SHADOW ENGINE (INVERS)' : 'VWAP'}
          </span>
          {viewMode === 'PRICE' && (
            <button
              type="button"
              onClick={() => setShowClosedLoopDots((v) => !v)}
              title="Live Closed-Loop 3-Bar Punkte ein- oder ausblenden"
              className={`flex items-center gap-1.5 px-1.5 py-0.2 border transition-colors cursor-pointer ${
                showClosedLoopDots
                  ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#86EFAC]'
                  : 'border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E] shadow-[0_0_5px_rgba(34,197,94,0.85)]" />
              <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />
              <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B]" />
              <span>
                3-BAR CL ({effectiveClosedLoopMarkers.length}
                {showClosedLoopDots ? '' : ' AUS'})
              </span>
            </button>
          )}
          {viewMode === 'PRICE' && (
            <span className="text-[#566173] hidden xl:inline">
              Mausrad: Zoom · Drag: Pan · Alle Panes gekoppelt
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span
            className={`px-1 py-0.2 border text-[9px] font-bold ${
              effectiveDataSource === 'LIVE'
                ? 'border-[#089981]/50 text-[#089981]'
                : effectiveDataSource === 'FALLBACK'
                ? 'border-[#F59E0B]/50 text-[#F59E0B]'
                : 'border-[#F23645] bg-[#F23645]/15 text-[#F23645]'
            }`}
          >
            {effectiveDataSource}
          </span>
          <span>
            QUELLE:{' '}
            <span
              className={
                effectiveDataSource === 'SYNTHETIC'
                  ? 'text-[#F23645] font-semibold'
                  : 'text-[#00E5FF] font-semibold'
              }
            >
              {provider}
            </span>{' '}
            · {visibleCandles.length}/{candles.length} BARS ({timeframe})
          </span>
        </div>
      </div>
    </div>
  );
});
