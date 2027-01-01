import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChartDrawingLayer, type ChartDrawingControls } from './ChartDrawingLayer';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Logical,
  type LogicalRange,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { AnimatePresence, motion } from 'motion/react';
import {
  CANDLE_PALETTE_EVENT,
  THEME_CHANGE_EVENT,
  getActiveThemeTokens,
  resolveCandleColors,
} from '../../theme/themeStore';
import {
  OVERLAY_OPACITY_EVENT,
  loadOverlayOpacity,
  updateOverlayOpacity,
  type OverlayOpacityState,
} from '../../theme/overlayOpacityStore';

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(139, 149, 165, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

import type {
  BacktestTrade,
  DataSourceQuality,
  EquityCurvePoint,
  PinePlotLine,
  PineRunInfo,
} from '../../types/terminal';
import type { OrderbookData } from '../../types/trading';
import type {
  InducementAnalysisResult,
  InducementHoverInfo,
  InducementLayersState,
} from '../../engine/inducementAnalysis';
import type {
  Prediction30mSnapshot,
} from '../../shared/prediction30mContracts';
import {
  InducementBackgroundSvg,
  InducementForegroundSvg,
} from '../inducement/InducementOverlaySvg';
import { Prediction30mOverlaySvg } from '../prediction-30m/Prediction30mOverlaySvg';
import type {
  FairValueGapZone,
  OneHourZoneLevels,
  OrderBlockZone,
  OrderbookHeatmapBand,
  VolumeFootprintResult,
} from '../../engine/chartMicrostructure';
import {
  buildEquityBundle,
  buildFutureWhitespaceBars,
  buildOscillatorBundle,
  buildTradeMarkerHitTargets,
  buildTradeSeriesMarkers,
  buildVolumeSeries,
  computeEmaSeries,
  computeVwapSeries,
  formatLwcPrice,
  inferPricePrecision,
  parseTradeMarkerId,
  type LwcOscillatorMode,
  type LwcPaneLayout,
  type ParsedTradeMarkerId,
  type SanitizedBar,
  type TradeMarkerHitTarget,
} from './lwcDataSanitizer';
import { ChevronDown, ChevronUp, Info, Sparkles } from 'lucide-react';
import { MtfShadowOverlaySvg } from './MtfShadowOverlaySvg';
import { ClosedLoopMarkerOverlay } from './ClosedLoopMarkerOverlay';
import { FloatingTradeDetailWindow } from './FloatingTradeDetailWindow';
import { detectVisiblePatternGlowHits, PatternGlowOverlaySvg } from './PatternGlowOverlaySvg';
import {
  buildPatternCandleColorByIndex,
  toPatternAwareCandlePoint,
} from './patternCandleColors';
import { hitTestInducementOverlay } from './chartOverlayHitTest';
import { buildCandleSeqMatrix, closedBarsOnly } from '../../server/predictionFeatureEngine';
import {
  transformBarsToHeikinAshi,
  type ChartPriceBasis,
  type ClosedLoopChartMarker,
  type MtfShadowLayerConfig,
  type PionexChartStyle,
} from './proChartContracts';
import { PaperPositionLayer, type PositionLevelId } from './PaperPositionLayer';
import type { TerminalPendingOrder } from './radialMenuConfig';

export interface ChartOpenPaperPositionLike {
  pair: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  unrealizedPnl: number;
  qty: number;
  isBreakEven?: boolean;
  id?: string;
  /** True when stop, target and orders may be changed in the chart. */
  editable?: boolean;
  /** Waiting orders that increase or reduce the position. */
  orders?: readonly {
    id: string;
    action: 'increase' | 'reduce';
    vol: number;
    price: number;
    problem?: string;
  }[];
}

export interface LwcOverlayConfig {
  showEma: boolean;
  showVwap: boolean;
  showVolumeBars: boolean;
  showTradeMarkers: boolean;
  showPaperPositionLines: boolean;
  showFootprint: boolean;
  showPoc: boolean;
  showFvg: boolean;
  showOrderblocks: boolean;
  show1hZones: boolean;
  showOrderbookHeatmap: boolean;
  showInducement: boolean;
  inducementLayers: InducementLayersState;
  showPredShadow: boolean;
  showQuantumBands: boolean;
  showBenchmark: boolean;
  showShadowEquity: boolean;
}

export interface LwcCrosshairReadout {
  timeSec: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oscValue: number | null;
  equity: number | null;
  benchmark: number | null;
}

interface LwcThreePaneTerminalProps {
  symbol: string;
  timeframe: string;
  bars: SanitizedBar[];
  trades: BacktestTrade[];
  equityCurve: EquityCurvePoint[];
  initialCapital: number;
  selectedTradeId: string | null;
  onSelectTrade?: (tradeId: string | null) => void;
  fastEmaPeriod: number;
  slowEmaPeriod: number;
  openPaperPositions: ChartOpenPaperPositionLike[];
  liveOrderbook: OrderbookData | null;
  effectiveDataSource: DataSourceQuality;
  paneLayout: LwcPaneLayout;
  oscillatorMode: LwcOscillatorMode;
  onChangeOscillatorMode: (mode: LwcOscillatorMode) => void;
  overlayConfig: LwcOverlayConfig;
  inducementAnalysis: InducementAnalysisResult | null;
  inducementStartIndex: number;
  inducementVisibleCount: number;
  hoveredInducement: InducementHoverInfo | null;
  onHoverInducement: (info: InducementHoverInfo | null) => void;
  predSnapshot: Prediction30mSnapshot | null;
  footprintData: VolumeFootprintResult | null;
  activeFvgs: FairValueGapZone[];
  activeOrderBlocks: OrderBlockZone[];
  oneHourZones: OneHourZoneLevels | null;
  heatmapBands: OrderbookHeatmapBand[];
  broadcastMode: boolean;
  /** Total height to fill across all panes; without it the fixed pane heights apply. */
  fillHeightPx?: number;
  compactMode: boolean;
  /** Large symbol and live price at the top center of the chart. */
  showCenterQuote?: boolean;
  resetSignal: number;
  /** Active drawing tool and switches. Without them the saved drawings are only shown. */
  drawing?: ChartDrawingControls;
  onRangeChange?: (visibleStartIdx: number, visibleEndIdx: number, isZoomedOrPanned: boolean) => void;
  onCrosshairReadout?: (readout: LwcCrosshairReadout | null) => void;
  floatingChildren?: React.ReactNode;
  chartStyle?: PionexChartStyle;
  priceBasis?: ChartPriceBasis;
  mtfLayers?: MtfShadowLayerConfig[];
  mtfCandleStyleMode?: 'UNIFIED' | 'INDIVIDUAL';
  pine?: PineRunInfo;
  closedLoopMarkers?: ClosedLoopChartMarker[];
  showClosedLoopDots?: boolean;
  selectedClosedLoopMarkerId?: string | null;
  onSelectClosedLoopMarker?: (id: string | null) => void;
  pendingOrders?: readonly TerminalPendingOrder[];
  onMovePositionLevel?: (position: ChartOpenPaperPositionLike, level: PositionLevelId, price: number) => void;
  onCancelPositionOrder?: (position: ChartOpenPaperPositionLike, orderId: string) => void;
  onPane1ContextMenu?: (evt: {
    x: number;
    y: number;
    containerWidth: number;
    containerHeight: number;
    price: number | null;
    timeSec: number | null;
  }) => void;
}

interface ProjectionState {
  plotW: number;
  plotH: number;
  anchorX: number | null;
  projectionEndX: number | null;
  livePriceY: number | null;
  visibleFrom: number;
  visibleTo: number;
  barSpacing: number;
  priceScaleSig: string; // changes whenever the price scale moves
  version: number;
}

const PRICE_AXIS_MIN_WIDTH = 88;
const DEFAULT_VISIBLE_BARS = 140;

class OverlayErrorBoundary extends React.Component<
  { children: React.ReactNode; name?: string; resetKey?: string },
  { hasError: boolean; failedKey: string | null }
> {
  declare readonly props: Readonly<{ children: React.ReactNode; name?: string; resetKey?: string }>;
  state: { hasError: boolean; failedKey: string | null } = { hasError: false, failedKey: null };

  static getDerivedStateFromError(): Partial<{ hasError: boolean; failedKey: string | null }> {
    return { hasError: true };
  }

  static getDerivedStateFromProps(
    props: { resetKey?: string },
    state: { hasError: boolean; failedKey: string | null }
  ) {
    if (state.hasError && props.resetKey && state.failedKey !== null && state.failedKey !== props.resetKey) {
      return { hasError: false, failedKey: null };
    }
    return null;
  }

  componentDidCatch(error: Error): void {
    console.error(`[OverlayErrorBoundary:${this.props.name || 'overlay'}]`, error);
    const key = this.props.resetKey ?? null;
    if (this.state.failedKey !== key && typeof (this as unknown as { setState?: (s: object) => void }).setState === 'function') {
      (this as unknown as { setState: (s: object) => void }).setState({ failedKey: key });
    }
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

const READ_ONLY_DRAWING: ChartDrawingControls = {
  tool: 'cursor_crosshair',
  flags: { magnetEnabled: false, stayInDrawingMode: false, drawingsLocked: true, drawingsVisible: true },
  stamp: 'arrow_up',
  onToolDone: () => {},
};

export const LwcThreePaneTerminal: React.FC<LwcThreePaneTerminalProps> = React.memo(({
  symbol,
  timeframe,
  bars,
  trades,
  pine,
  equityCurve,
  initialCapital,
  selectedTradeId,
  onSelectTrade,
  fastEmaPeriod,
  slowEmaPeriod,
  openPaperPositions,
  liveOrderbook,
  effectiveDataSource,
  paneLayout,
  oscillatorMode,
  onChangeOscillatorMode,
  overlayConfig,
  inducementAnalysis,
  inducementStartIndex,
  inducementVisibleCount,
  hoveredInducement,
  onHoverInducement,
  predSnapshot,
  footprintData,
  activeFvgs,
  activeOrderBlocks,
  oneHourZones,
  heatmapBands,
  broadcastMode,
  fillHeightPx,
  compactMode,
  showCenterQuote = false,
  resetSignal,
  drawing,
  onRangeChange,
  onCrosshairReadout,
  floatingChildren,
  chartStyle = 'candles',
  priceBasis = 'last',
  mtfLayers = [],
  mtfCandleStyleMode = 'UNIFIED',
  closedLoopMarkers = [],
  showClosedLoopDots = true,
  selectedClosedLoopMarkerId = null,
  onSelectClosedLoopMarker,
  pendingOrders = [],
  onMovePositionLevel,
  onCancelPositionOrder,
  onPane1ContextMenu,
}) => {
  const showPane2 = paneLayout === '3_PANES' || paneLayout === '2_PANES';
  const showPane3 = paneLayout === '3_PANES';
  const [ohlcvLegendCollapsed, setOhlcvLegendCollapsed] = useState<boolean>(false);
  const [showPatternGlow, setShowPatternGlow] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('terminal.patternGlowEnabled.v1');
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const [showPatternHoverCard, setShowPatternHoverCard] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('terminal.patternHoverCardEnabled.v1');
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });

  const [netScorePct, setNetScorePct] = useState<number | null>(null);
  const [netScoreNote, setNetScoreNote] = useState<string | null>(null);
  const netScoreRequestRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  const handleTogglePatternGlow = useCallback(() => {
    setShowPatternGlow((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('terminal.patternGlowEnabled.v1', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const handleTogglePatternHoverCard = useCallback(() => {
    setShowPatternHoverCard((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('terminal.patternHoverCardEnabled.v1', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [heatmapZoom, setHeatmapZoom] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('terminal.heatmapZoom.v1'));
      if (Number.isFinite(saved) && saved >= 0.5 && saved <= 6.0) return saved;
    } catch {
      // ignore storage errors
    }
    return 1.6;
  });
  const [isHoveringHeatmap, setIsHoveringHeatmap] = useState<boolean>(false);
  const [overlayOpacity, setOverlayOpacity] = useState<OverlayOpacityState>(() =>
    loadOverlayOpacity()
  );
  const [activeCandleColors, setActiveCandleColors] = useState<{ up: string; down: string }>(() =>
    resolveCandleColors(getActiveThemeTokens())
  );
  const [wallFlash, setWallFlash] = useState<{ side: 'BID' | 'ASK'; seq: number } | null>(null);
  const lastBarCloseKeyRef = useRef<{ symTf: string; lastTime: number } | null>(null);
  const wallFlashTimerRef = useRef<number | null>(null);
  const heatmapZoneRef = useRef<HTMLDivElement | null>(null);
  const chartStyleRef = useRef<PionexChartStyle>(chartStyle);
  chartStyleRef.current = chartStyle;

  // Candle-net score for the glow hover card. Only 5m bars of this chart are
  // scored; every other timeframe and every failed call stays without a number.
  useEffect(() => {
    if (!showPatternGlow || !showPatternHoverCard) {
      setNetScorePct(null);
      setNetScoreNote(null);
      return;
    }
    if (timeframe !== '5m') {
      setNetScorePct(null);
      setNetScoreNote('Kerzennetz: nur 5m');
      return;
    }
    const currentBars = barsRef.current;
    const nowMs = Date.now();
    // Only closed 5m candles are scored, exactly like the training matrix.
    const closedBars = closedBarsOnly(currentBars, '5m', nowMs);
    if (closedBars.length < 34) {
      setNetScorePct(null);
      setNetScoreNote(null);
      return;
    }
    const lastBarTime = closedBars[closedBars.length - 1]?.time ?? 0;
    const key = `${symbol}::${lastBarTime}::${closedBars.length}`;
    const previous = netScoreRequestRef.current;
    const retryAfterMs = netScorePct === null ? 120_000 : 30_000;
    if (previous.key === key && nowMs - previous.at < retryAfterMs) return;
    netScoreRequestRef.current = { key, at: nowMs };

    const seq = buildCandleSeqMatrix(closedBars);
    if (!seq) {
      setNetScorePct(null);
      setNetScoreNote(null);
      return;
    }

    let cancelled = false;
    fetch('/api/ml/score-candle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, seq }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { ok?: boolean; pUp?: number | null; reason?: string } | null) => {
        if (cancelled) return;
        if (payload?.ok && typeof payload.pUp === 'number' && Number.isFinite(payload.pUp)) {
          setNetScorePct(payload.pUp * 100);
          setNetScoreNote(null);
        } else {
          setNetScorePct(null);
          setNetScoreNote(null);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setNetScorePct(null);
        setNetScoreNote(null);
      });

    return () => {
      cancelled = true;
    };
  }, [showPatternGlow, showPatternHoverCard, timeframe, symbol, bars, netScorePct]);

  useEffect(() => {
    const syncOpacity = (e: Event) => {
      const detail = (e as CustomEvent<OverlayOpacityState>).detail;
      if (detail) setOverlayOpacity(detail);
    };
    const syncCandleColors = () => {
      setActiveCandleColors(resolveCandleColors(getActiveThemeTokens()));
    };
    window.addEventListener(OVERLAY_OPACITY_EVENT, syncOpacity);
    window.addEventListener(THEME_CHANGE_EVENT, syncCandleColors);
    window.addEventListener(CANDLE_PALETTE_EVENT, syncCandleColors);
    return () => {
      window.removeEventListener(OVERLAY_OPACITY_EVENT, syncOpacity);
      window.removeEventListener(THEME_CHANGE_EVENT, syncCandleColors);
      window.removeEventListener(CANDLE_PALETTE_EVENT, syncCandleColors);
    };
  }, []);

  // Flash winning BID WALL (bullish candle close) or ASK WALL (bearish candle close)
  useEffect(() => {
    if (bars.length < 2) return;
    const symTf = `${symbol}::${timeframe}`;
    const latestTime = Number(bars[bars.length - 1].time);
    const prev = lastBarCloseKeyRef.current;
    if (!prev || prev.symTf !== symTf) {
      lastBarCloseKeyRef.current = { symTf, lastTime: latestTime };
      return;
    }
    if (latestTime > prev.lastTime) {
      lastBarCloseKeyRef.current = { symTf, lastTime: latestTime };
      const closedBar = bars[bars.length - 2];
      const winnerSide: 'BID' | 'ASK' = closedBar.close >= closedBar.open ? 'BID' : 'ASK';
      setWallFlash((old) => ({ side: winnerSide, seq: (old?.seq ?? 0) + 1 }));
      if (wallFlashTimerRef.current !== null) {
        window.clearTimeout(wallFlashTimerRef.current);
      }
      wallFlashTimerRef.current = window.setTimeout(() => {
        setWallFlash(null);
        wallFlashTimerRef.current = null;
      }, 1350);
    }
  }, [bars, symbol, timeframe]);

  useEffect(() => {
    return () => {
      if (wallFlashTimerRef.current !== null) {
        window.clearTimeout(wallFlashTimerRef.current);
      }
    };
  }, []);

  const updateHeatmapZoom = useCallback((updater: (prev: number) => number) => {
    setHeatmapZoom((prev) => {
      const next = Math.round(Math.max(0.5, Math.min(6.0, updater(prev))) * 100) / 100;
      try {
        window.localStorage.setItem('terminal.heatmapZoom.v1', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const pane1BoxRef = useRef<HTMLDivElement | null>(null);
  const pane1Ref = useRef<HTMLDivElement | null>(null);
  const pane2Ref = useRef<HTMLDivElement | null>(null);
  const pane3Ref = useRef<HTMLDivElement | null>(null);

  const chart1Ref = useRef<IChartApi | null>(null);
  const chart2Ref = useRef<IChartApi | null>(null);
  const chart3Ref = useRef<IChartApi | null>(null);

  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const futureWhitespaceSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const emaFastSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const emaSlowSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const pineSeriesRef = useRef<ISeriesApi<'Line'>[]>([]);
  const markerPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const positionPriceLinesRef = useRef<IPriceLine[]>([]);

  const oscSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const oscMarkerPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const oscThresholdLinesRef = useRef<IPriceLine[]>([]);

  const eqSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const bmSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const shadowSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const eqBaselineRef = useRef<IPriceLine | null>(null);

  const isSyncingRef = useRef<boolean>(false);
  const projectionRafRef = useRef<number | null>(null);
  const tickRafRef = useRef<number | null>(null);
  const crosshairRafRef = useRef<number | null>(null);
  const pendingLivePriceRef = useRef<number | null>(null);
  const liveBarRef = useRef<SanitizedBar | null>(null);
  const minMoveRef = useRef<number>(0.01);
  const lastSymbolTfRef = useRef<string>('');
  const lastReportedRangeRef = useRef<string>('');
  const lastTickPriceRef = useRef<number | null>(null);
  const barsRef = useRef<SanitizedBar[]>(bars);
  barsRef.current = bars;

  const onRangeChangeRef = useRef(onRangeChange);
  onRangeChangeRef.current = onRangeChange;
  const onCrosshairReadoutRef = useRef(onCrosshairReadout);
  onCrosshairReadoutRef.current = onCrosshairReadout;
  const onSelectTradeRef = useRef(onSelectTrade);
  onSelectTradeRef.current = onSelectTrade;
  const selectedTradeIdRef = useRef<string | null>(selectedTradeId);
  selectedTradeIdRef.current = selectedTradeId;
  const showTradeMarkersRef = useRef<boolean>(overlayConfig.showTradeMarkers);
  showTradeMarkersRef.current = overlayConfig.showTradeMarkers;
  const drawingToolRef = useRef<string>(drawing?.tool ?? 'cursor_crosshair');
  drawingToolRef.current = drawing?.tool ?? 'cursor_crosshair';
  const lastClickedTradeMarkerKeyRef = useRef<string | null>(null);
  const tradeHitTargetsRef = useRef<TradeMarkerHitTarget[]>([]);

  const barBySecMapRef = useRef<Map<number, SanitizedBar>>(new Map());
  const oscBySecMapRef = useRef<Map<number, number>>(new Map());
  const eqBySecMapRef = useRef<Map<number, number>>(new Map());
  const bmBySecMapRef = useRef<Map<number, number>>(new Map());
  const lastSeriesSigRef = useRef<string>('');
  const lastOverlaySigRef = useRef<string>('');
  const oscModeRef = useRef<string>('RSI_14');

  const [projection, setProjection] = useState<ProjectionState>({
    plotW: 640,
    plotH: 360,
    anchorX: null,
    projectionEndX: null,
    livePriceY: null,
    visibleFrom: 0,
    visibleTo: 0,
    barSpacing: 6,
    priceScaleSig: '',
    version: 0,
  });

  const [liveTickPrice, setLiveTickPrice] = useState<number | null>(null);
  const [paneReadout, setPaneReadout] = useState<LwcCrosshairReadout | null>(null);

  // Derived heights matching terminal viewport proportions cleanly
  const heights = useMemo(() => {
    if (fillHeightPx) {
      if (paneLayout === '3_PANES') {
        const p2 = Math.round(fillHeightPx * 0.22);
        const p3 = Math.round(fillHeightPx * 0.21);
        return { p1: fillHeightPx - p2 - p3, p2, p3 };
      }
      if (paneLayout === '2_PANES') {
        const p2 = Math.round(fillHeightPx * 0.27);
        return { p1: fillHeightPx - p2, p2, p3: 0 };
      }
      return { p1: fillHeightPx, p2: 0, p3: 0 };
    }
    if (broadcastMode) {
      if (paneLayout === '3_PANES') return { p1: 230, p2: 88, p3: 84 };
      if (paneLayout === '2_PANES') return { p1: 255, p2: 96, p3: 0 };
      return { p1: 310, p2: 0, p3: 0 };
    }
    if (paneLayout === '3_PANES') return { p1: 380, p2: 126, p3: 122 };
    if (paneLayout === '2_PANES') return { p1: 420, p2: 138, p3: 0 };
    return { p1: 475, p2: 0, p3: 0 };
  }, [broadcastMode, fillHeightPx, paneLayout]);
  // Read by the chart effect, so that a new height resizes the charts instead of rebuilding them
  const heightsRef = useRef(heights);
  heightsRef.current = heights;

  const effectiveBars = useMemo(
    () => (chartStyle === 'heikin_ashi' ? transformBarsToHeikinAshi(bars) : bars),
    [bars, chartStyle]
  );

  const patternCandleHits = useMemo(
    () => detectVisiblePatternGlowHits(bars, inducementAnalysis, inducementStartIndex),
    [bars, inducementAnalysis, inducementStartIndex]
  );
  const patternColorByIndex = useMemo(
    () => buildPatternCandleColorByIndex(patternCandleHits),
    [patternCandleHits]
  );
  const patternColorSig = useMemo(
    () =>
      Array.from(patternColorByIndex.entries())
        .map(([idx, color]) => `${idx}:${color}`)
        .join('|'),
    [patternColorByIndex]
  );

  const priceFormatSpec = useMemo(() => inferPricePrecision(bars), [bars]);

  const futureSpace = useMemo(
    () => buildFutureWhitespaceBars(effectiveBars[effectiveBars.length - 1], timeframe, 30),
    [effectiveBars, timeframe]
  );

  const oscillatorBundle = useMemo(
    () => buildOscillatorBundle(bars, oscillatorMode, fastEmaPeriod, slowEmaPeriod),
    [bars, oscillatorMode, fastEmaPeriod, slowEmaPeriod]
  );

  const equityBundle = useMemo(
    () => buildEquityBundle(bars, equityCurve, initialCapital),
    [bars, equityCurve, initialCapital]
  );

  // Fast timestamp lookup for synchronized crosshair readout
  const barBySecMap = useMemo(() => {
    const map = new Map<number, SanitizedBar>();
    for (const b of bars) map.set(Number(b.time), b);
    return map;
  }, [bars]);

  const oscBySecMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of oscillatorBundle.points) map.set(Number(p.time), p.value);
    return map;
  }, [oscillatorBundle.points]);

  const eqBySecMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of equityBundle.equityPoints) map.set(Number(p.time), p.value);
    return map;
  }, [equityBundle.equityPoints]);

  const bmBySecMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of equityBundle.benchmarkPoints) map.set(Number(p.time), p.value);
    return map;
  }, [equityBundle.benchmarkPoints]);

  // Keep lookup refs fresh without tearing down Lightweight Charts instances
  useEffect(() => {
    barBySecMapRef.current = barBySecMap;
    oscBySecMapRef.current = oscBySecMap;
    eqBySecMapRef.current = eqBySecMap;
    bmBySecMapRef.current = bmBySecMap;
  }, [barBySecMap, oscBySecMap, eqBySecMap, bmBySecMap]);

  const selectedTrade = useMemo(
    () => trades.find((t) => t.id === selectedTradeId) || null,
    [trades, selectedTradeId]
  );

  const tradeHitTargets = useMemo(
    () => buildTradeMarkerHitTargets(bars, trades),
    [bars, trades]
  );
  tradeHitTargetsRef.current = tradeHitTargets;

  useEffect(() => {
    if (!selectedTradeId) {
      lastClickedTradeMarkerKeyRef.current = null;
    }
  }, [selectedTradeId]);

  const futureBarsCountRef = useRef<number>(futureSpace.futureBarsCount);
  futureBarsCountRef.current = futureSpace.futureBarsCount;

  const lastPriceScaleSigRef = useRef<string>('');
  const scheduleProjectionSyncRef = useRef<() => void>(() => {});
  const scheduleProjectionSync = useCallback(() => {
    if (projectionRafRef.current !== null) return;
    projectionRafRef.current = requestAnimationFrame(() => {
      projectionRafRef.current = null;
      const chart = chart1Ref.current;
      const series = candleSeriesRef.current;
      const el = pane1Ref.current;
      if (!chart || !series || !el) return;

      const timeScale = chart.timeScale();
      const plotW = Math.max(120, Math.round(el.clientWidth - PRICE_AXIS_MIN_WIDTH));
      const plotH = Math.max(120, Math.round(el.clientHeight - 28));
      const logicalRange = timeScale.getVisibleLogicalRange();
      const currBars = barsRef.current;
      const lastIdx = Math.max(0, currBars.length - 1);
      const futureCount = Math.max(6, futureBarsCountRef.current);

      const anchorCoord = currBars.length > 0 ? timeScale.logicalToCoordinate(lastIdx as Logical) : null;
      const endCoord = currBars.length > 0 ? timeScale.logicalToCoordinate((lastIdx + futureCount) as Logical) : null;
      const refBar = liveBarRef.current ?? currBars[lastIdx];
      const liveY = refBar ? series.priceToCoordinate(refBar.close) : null;

      const barSpacing =
        logicalRange && logicalRange.to > logicalRange.from
          ? plotW / (logicalRange.to - logicalRange.from)
          : 6;

      const nextAnchorX = anchorCoord !== null && Number.isFinite(anchorCoord) ? anchorCoord : null;
      const nextEndX = endCoord !== null && Number.isFinite(endCoord) ? endCoord : null;
      const nextLiveY = liveY !== null && Number.isFinite(liveY) ? liveY : null;
      const priceScaleSig = [series.coordinateToPrice(0), series.coordinateToPrice(plotH)]
        .map((v) => (v === null ? '-' : Number(v).toPrecision(7)))
        .join(':');
      const nextFrom = logicalRange?.from ?? 0;
      const nextTo = logicalRange?.to ?? currBars.length;

      setProjection((prev) => {
        const same =
          prev.plotW === plotW &&
          prev.plotH === plotH &&
          Math.abs((prev.anchorX ?? -1) - (nextAnchorX ?? -1)) < 0.5 &&
          Math.abs((prev.projectionEndX ?? -1) - (nextEndX ?? -1)) < 0.5 &&
          Math.abs((prev.livePriceY ?? -1) - (nextLiveY ?? -1)) < 0.5 &&
          Math.abs(prev.visibleFrom - nextFrom) < 0.15 &&
          Math.abs(prev.visibleTo - nextTo) < 0.15 &&
          Math.abs(prev.barSpacing - barSpacing) < 0.05 &&
          prev.priceScaleSig === priceScaleSig;
        if (same) return prev;
        return {
          plotW,
          plotH,
          anchorX: nextAnchorX,
          projectionEndX: nextEndX,
          livePriceY: nextLiveY,
          visibleFrom: nextFrom,
          visibleTo: nextTo,
          barSpacing,
          priceScaleSig,
          version: prev.version + 1,
        };
      });

      // The chart fits its price scale while painting, so look again until it stands still
      if (lastPriceScaleSigRef.current !== priceScaleSig) {
        lastPriceScaleSigRef.current = priceScaleSig;
        scheduleProjectionSyncRef.current();
      }

      const cb = onRangeChangeRef.current;
      if (logicalRange && currBars.length > 0 && cb) {
        const startIdx = Math.max(0, Math.min(currBars.length - 1, Math.floor(logicalRange.from)));
        const endIdx = Math.max(startIdx, Math.min(currBars.length, Math.ceil(logicalRange.to)));
        const defaultStart = Math.max(0, currBars.length - DEFAULT_VISIBLE_BARS);
        const isZoomed =
          !chart.priceScale('right').options().autoScale ||
          Math.abs(startIdx - defaultStart) > 4 ||
          endIdx < currBars.length - 2 ||
          (endIdx - startIdx) < Math.min(DEFAULT_VISIBLE_BARS, currBars.length) - 8;
        const sig = `${startIdx}:${endIdx}:${isZoomed ? 1 : 0}`;
        if (lastReportedRangeRef.current !== sig) {
          lastReportedRangeRef.current = sig;
          cb(startIdx, endIdx, isZoomed);
        }
      }
    });
  }, []);
  scheduleProjectionSyncRef.current = scheduleProjectionSync;

  const applyDefaultVisibleRange = useCallback(() => {
    const chart = chart1Ref.current;
    const currBars = barsRef.current;
    if (!chart || currBars.length === 0) return;
    const futurePad = Math.max(8, futureBarsCountRef.current + 3);
    const total = currBars.length;
    const from = Math.max(0, total - Math.min(DEFAULT_VISIBLE_BARS, total));
    const to = total + futurePad;
    const range: LogicalRange = { from: from as Logical, to: to as Logical };
    isSyncingRef.current = true;
    try {
      chart.priceScale('right').setAutoScale(true); // the zoom tool fixes the price range
      chart.timeScale().setVisibleLogicalRange(range);
      chart2Ref.current?.timeScale().setVisibleLogicalRange(range);
      chart3Ref.current?.timeScale().setVisibleLogicalRange(range);
    } finally {
      isSyncingRef.current = false;
    }
    scheduleProjectionSync();
  }, [scheduleProjectionSync]);

  // Create synchronized Lightweight Charts v5 instances
  useEffect(() => {
    const el1 = pane1Ref.current;
    if (!el1) return;

    const theme = getActiveThemeTokens();
    const baseChartOptions = (showTimeAxis: boolean) => ({
      layout: {
        background: { type: ColorType.Solid, color: theme.bgCanvas },
        textColor: theme.textMuted,
        fontFamily: 'JetBrains Mono, ui-monospace, SFMono-Regular, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: theme.gridColor },
        horzLines: { color: theme.gridColor },
      },
      rightPriceScale: {
        borderColor: theme.border,
        minimumWidth: PRICE_AXIS_MIN_WIDTH,
        scaleMargins: { top: 0.1, bottom: showTimeAxis ? 0.18 : 0.12 },
      },
      timeScale: {
        borderColor: theme.border,
        timeVisible: true,
        secondsVisible: false,
        visible: showTimeAxis,
        rightOffset: 4,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: hexToRgba(theme.accentPrimary, 0.45),
          width: 1 as const,
          style: LineStyle.Dashed,
          labelBackgroundColor: theme.bgElevated,
        },
        horzLine: {
          color: hexToRgba(theme.textMuted, 0.35),
          width: 1 as const,
          style: LineStyle.Dashed,
          labelBackgroundColor: theme.bgElevated,
        },
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
    });

    // Pane 1: Main Candlestick + Volume + EMAs + VWAP
    const c1 = createChart(el1, {
      ...baseChartOptions(!showPane2 && !showPane3),
      width: el1.clientWidth || 800,
      height: heightsRef.current.p1,
    });
    const isHollow = chartStyleRef.current === 'hollow_candles';
    const candleCols = resolveCandleColors(theme);
    const candleSeries = c1.addSeries(CandlestickSeries, {
      upColor: isHollow ? 'transparent' : candleCols.up,
      downColor: candleCols.down,
      borderVisible: isHollow,
      borderUpColor: candleCols.up,
      borderDownColor: candleCols.down,
      wickUpColor: candleCols.up,
      wickDownColor: candleCols.down,
      priceLineColor: theme.accentPrimary,
      priceLineStyle: LineStyle.Dotted,
      priceLineWidth: 1,
    });
    const volumeSeries = c1.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    c1.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });
    const emaFastSeries = c1.addSeries(LineSeries, {
      color: theme.emaFast,
      lineWidth: 1,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    const emaSlowSeries = c1.addSeries(LineSeries, {
      color: theme.emaSlow,
      lineWidth: 1,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    const vwapSeries = c1.addSeries(LineSeries, {
      color: theme.vwap,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      lastValueVisible: false,
      priceLineVisible: false,
    });
    const futureWhitespaceSeries = c1.addSeries(LineSeries, {
      visible: false,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
    });
    const markerPlugin = createSeriesMarkers(candleSeries, []);

    chart1Ref.current = c1;
    candleSeriesRef.current = candleSeries;
    futureWhitespaceSeriesRef.current = futureWhitespaceSeries;
    volumeSeriesRef.current = volumeSeries;
    emaFastSeriesRef.current = emaFastSeries;
    emaSlowSeriesRef.current = emaSlowSeries;
    vwapSeriesRef.current = vwapSeries;
    markerPluginRef.current = markerPlugin;

    // Pane 2: Oscillator (RSI-14 or cos phi)
    let c2: IChartApi | null = null;
    if (showPane2 && pane2Ref.current) {
      c2 = createChart(pane2Ref.current, {
        ...baseChartOptions(!showPane3),
        width: pane2Ref.current.clientWidth || 800,
        height: heightsRef.current.p2,
        rightPriceScale: {
          borderColor: theme.border,
          minimumWidth: PRICE_AXIS_MIN_WIDTH,
          scaleMargins: { top: 0.14, bottom: 0.12 },
        },
      });
      const oscSeries = c2.addSeries(LineSeries, {
        color: oscModeRef.current === 'COS_PHI' ? theme.vwap : theme.accentInfo,
        lineWidth: 2,
        lastValueVisible: true,
        priceLineVisible: false,
      });
      const oscMarkers = createSeriesMarkers(oscSeries, []);
      chart2Ref.current = c2;
      oscSeriesRef.current = oscSeries;
      oscMarkerPluginRef.current = oscMarkers;
    } else {
      chart2Ref.current = null;
      oscSeriesRef.current = null;
      oscMarkerPluginRef.current = null;
    }

    // Pane 3: Equity & Benchmark
    let c3: IChartApi | null = null;
    if (showPane3 && pane3Ref.current) {
      c3 = createChart(pane3Ref.current, {
        ...baseChartOptions(true),
        width: pane3Ref.current.clientWidth || 800,
        height: heightsRef.current.p3,
        rightPriceScale: {
          borderColor: theme.border,
          minimumWidth: PRICE_AXIS_MIN_WIDTH,
          scaleMargins: { top: 0.12, bottom: 0.12 },
        },
      });
      const eqSeries = c3.addSeries(AreaSeries, {
        lineColor: theme.accentGold,
        topColor: hexToRgba(theme.accentGold, 0.22),
        bottomColor: hexToRgba(theme.accentGold, 0.01),
        lineWidth: 2,
        lastValueVisible: true,
        priceLineVisible: false,
      });
      const bmSeries = c3.addSeries(LineSeries, {
        color: theme.textMuted,
        lineWidth: 1,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      const shadowSeries = c3.addSeries(LineSeries, {
        color: theme.vwap,
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      chart3Ref.current = c3;
      eqSeriesRef.current = eqSeries;
      bmSeriesRef.current = bmSeries;
      shadowSeriesRef.current = shadowSeries;
    } else {
      chart3Ref.current = null;
      eqSeriesRef.current = null;
      bmSeriesRef.current = null;
      shadowSeriesRef.current = null;
    }

    // Bi-directional logical range sync with loop guard
    const allCharts = [c1, c2, c3].filter((x): x is IChartApi => Boolean(x));
    const syncRange = (source: IChartApi) => (range: LogicalRange | null) => {
      if (!range || isSyncingRef.current) return;
      isSyncingRef.current = true;
      try {
        for (const target of allCharts) {
          if (target !== source) {
            target.timeScale().setVisibleLogicalRange(range);
          }
        }
      } finally {
        isSyncingRef.current = false;
      }
      scheduleProjectionSync();
    };

    const unsubRanges = allCharts.map((ch) => {
      const handler = syncRange(ch);
      ch.timeScale().subscribeVisibleLogicalRangeChange(handler);
      return () => ch.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
    });

    const resolveTradeMarkerAtParam = (param: MouseEventParams<Time>): ParsedTradeMarkerId | null => {
      if (!showTradeMarkersRef.current) return null;
      const tool = drawingToolRef.current;
      if (tool && !tool.startsWith('cursor_')) return null;

      // 1. Pixel-exact Lightweight Charts v5 hit-test (covers arrows, circles, and text labels)
      const direct = parseTradeMarkerId(param.hoveredObjectId);
      if (direct) return direct;

      // 2. Tight coordinate fallback for small TP/SL circles and wide text labels
      const pt = param.point;
      const series = candleSeriesRef.current;
      const targets = tradeHitTargetsRef.current;
      if (!pt || !series || targets.length === 0) return null;

      const timeScale = c1.timeScale();
      let bestHit: ParsedTradeMarkerId | null = null;
      let bestDist = Infinity;

      for (const target of targets) {
        const mx = timeScale.timeToCoordinate(target.barTimeSec as UTCTimestamp);
        if (mx === null || Math.abs(pt.x - mx) > 28) continue;
        const bar = barBySecMapRef.current.get(target.barTimeSec);
        if (!bar) continue;
        const anchorY = series.priceToCoordinate(
          target.position === 'aboveBar' ? bar.high : bar.low
        );
        if (anchorY === null) continue;

        const inVerticalBand =
          target.position === 'aboveBar'
            ? pt.y >= anchorY - 46 && pt.y <= anchorY + 4
            : pt.y >= anchorY - 4 && pt.y <= anchorY + 46;
        if (!inVerticalBand) continue;

        const expectedY = target.position === 'aboveBar' ? anchorY - 18 : anchorY + 18;
        const dist = Math.hypot(pt.x - mx, pt.y - expectedY);
        if (dist < bestDist) {
          bestDist = dist;
          bestHit = { kind: target.kind, tradeId: target.tradeId };
        }
      }

      return bestHit;
    };

    // Synchronized crosshair & throttled HUD readout
    const handleCrosshair = (source: IChartApi) => (param: MouseEventParams<Time>) => {
      if (isSyncingRef.current) return;
      if (source === c1 && pane1Ref.current) {
        const hoveredTrade = onSelectTradeRef.current ? resolveTradeMarkerAtParam(param) : null;
        pane1Ref.current.style.cursor = hoveredTrade ? 'pointer' : '';
      }
      const t = param.time;
      if (t !== undefined && param.point) {
        isSyncingRef.current = true;
        try {
          const tSec = Number(t);
          if (c2 && source !== c2 && oscSeriesRef.current) {
            const val = oscBySecMapRef.current.get(tSec);
            if (val !== undefined) c2.setCrosshairPosition(val, t, oscSeriesRef.current);
          }
          if (c3 && source !== c3 && eqSeriesRef.current) {
            const val = eqBySecMapRef.current.get(tSec);
            if (val !== undefined) c3.setCrosshairPosition(val, t, eqSeriesRef.current);
          }
          if (source !== c1 && candleSeriesRef.current) {
            const b = barBySecMapRef.current.get(tSec);
            if (b) c1.setCrosshairPosition(b.close, t, candleSeriesRef.current);
          }
        } finally {
          isSyncingRef.current = false;
        }
      } else {
        isSyncingRef.current = true;
        try {
          for (const target of allCharts) {
            if (target !== source) target.clearCrosshairPosition();
          }
        } finally {
          isSyncingRef.current = false;
        }
      }

      if (crosshairRafRef.current !== null) cancelAnimationFrame(crosshairRafRef.current);
      crosshairRafRef.current = requestAnimationFrame(() => {
        crosshairRafRef.current = null;
        if (param.time === undefined) {
          setPaneReadout(null);
          onCrosshairReadoutRef.current?.(null);
          return;
        }
        const tSec = Number(param.time);
        const b = barBySecMapRef.current.get(tSec);
        if (!b) return;
        const readout: LwcCrosshairReadout = {
          timeSec: tSec,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
          oscValue: oscBySecMapRef.current.get(tSec) ?? null,
          equity: eqBySecMapRef.current.get(tSec) ?? null,
          benchmark: bmBySecMapRef.current.get(tSec) ?? null,
        };
        setPaneReadout(readout);
        onCrosshairReadoutRef.current?.(readout);
      });
    };

    const unsubCrosshairs = allCharts.map((ch) => {
      const handler = handleCrosshair(ch);
      ch.subscribeCrosshairMove(handler);
      return () => ch.unsubscribeCrosshairMove(handler);
    });

    const handleChart1Click = (param: MouseEventParams<Time>) => {
      const selectTrade = onSelectTradeRef.current;
      if (!selectTrade) return;
      const hit = resolveTradeMarkerAtParam(param);
      if (!hit) return;

      const markerKey = `${hit.kind}::${hit.tradeId}`;
      if (
        selectedTradeIdRef.current === hit.tradeId &&
        lastClickedTradeMarkerKeyRef.current === markerKey
      ) {
        lastClickedTradeMarkerKeyRef.current = null;
        selectTrade(null);
      } else {
        lastClickedTradeMarkerKeyRef.current = markerKey;
        selectTrade(hit.tradeId);
      }
    };
    c1.subscribeClick(handleChart1Click);

    // Responsive ResizeObserver keeping all 3 panes locked in width
    let resizeRaf: number | null = null;
    const handleResize = () => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        if (pane1Ref.current && chart1Ref.current) {
          chart1Ref.current.applyOptions({
            width: Math.max(320, pane1Ref.current.clientWidth),
            height: heightsRef.current.p1,
          });
        }
        if (pane2Ref.current && chart2Ref.current) {
          chart2Ref.current.applyOptions({
            width: Math.max(320, pane2Ref.current.clientWidth),
            height: heightsRef.current.p2,
          });
        }
        if (pane3Ref.current && chart3Ref.current) {
          chart3Ref.current.applyOptions({
            width: Math.max(320, pane3Ref.current.clientWidth),
            height: heightsRef.current.p3,
          });
        }
        scheduleProjectionSync();
      });
    };

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    if (observer) {
      observer.observe(el1);
      if (pane2Ref.current) observer.observe(pane2Ref.current);
      if (pane3Ref.current) observer.observe(pane3Ref.current);
    } else {
      window.addEventListener('resize', handleResize);
    }

    return () => {
      if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
      if (projectionRafRef.current !== null) {
        cancelAnimationFrame(projectionRafRef.current);
        projectionRafRef.current = null;
      }
      if (tickRafRef.current !== null) {
        cancelAnimationFrame(tickRafRef.current);
        tickRafRef.current = null;
      }
      if (crosshairRafRef.current !== null) {
        cancelAnimationFrame(crosshairRafRef.current);
        crosshairRafRef.current = null;
      }
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
      unsubRanges.forEach((fn) => fn());
      unsubCrosshairs.forEach((fn) => fn());
      c1.unsubscribeClick(handleChart1Click);
      if (pane1Ref.current) pane1Ref.current.style.cursor = '';

      positionPriceLinesRef.current = [];
      oscThresholdLinesRef.current = [];
      eqBaselineRef.current = null;

      c1.remove();
      c2?.remove();
      c3?.remove();

      chart1Ref.current = null;
      chart2Ref.current = null;
      chart3Ref.current = null;
      candleSeriesRef.current = null;
      futureWhitespaceSeriesRef.current = null;
      volumeSeriesRef.current = null;
      emaFastSeriesRef.current = null;
      emaSlowSeriesRef.current = null;
      vwapSeriesRef.current = null;
      pineSeriesRef.current = [];
      markerPluginRef.current = null;
      oscSeriesRef.current = null;
      oscMarkerPluginRef.current = null;
      eqSeriesRef.current = null;
      bmSeriesRef.current = null;
      shadowSeriesRef.current = null;
      lastSeriesSigRef.current = '';
      lastOverlaySigRef.current = '';
      lastSymbolTfRef.current = '';
    };
  }, [showPane2, showPane3, scheduleProjectionSync]);

  // Populate historical data across all 3 panes cleanly
  useEffect(() => {
    const c1 = chart1Ref.current;
    const candleSeries = candleSeriesRef.current;
    if (!c1 || !candleSeries) return;

    const lastBar = effectiveBars[effectiveBars.length - 1];
    const firstBar = effectiveBars[0];
    const seriesSig = `${symbol}::${timeframe}::${paneLayout}::${chartStyle}::${priceFormatSpec.precision}::${effectiveBars.length}::${firstBar?.time ?? 0}::${patternColorSig}`;
    const isSameSeriesShape = lastSeriesSigRef.current === seriesSig && effectiveBars.length > 0;

    const activeThemeForStyle = getActiveThemeTokens();
    const styleCandleCols = resolveCandleColors(activeThemeForStyle);
    const isHollowStyle = chartStyle === 'hollow_candles';
    candleSeries.applyOptions({
      upColor: isHollowStyle ? 'transparent' : styleCandleCols.up,
      downColor: styleCandleCols.down,
      borderVisible: isHollowStyle,
      borderUpColor: styleCandleCols.up,
      borderDownColor: styleCandleCols.down,
      wickUpColor: styleCandleCols.up,
      wickDownColor: styleCandleCols.down,
      priceFormat: {
        type: 'price',
        precision: priceFormatSpec.precision,
        minMove: priceFormatSpec.minMove,
      },
    });

    minMoveRef.current = priceFormatSpec.minMove;

    if (isSameSeriesShape && lastBar) {
      // Only update the active tail candle without resetting the whole chart canvas
      const existingLive = liveBarRef.current;
      const mergedTail: SanitizedBar =
        existingLive && existingLive.time === lastBar.time && effectiveDataSource !== 'SYNTHETIC'
          ? {
              ...lastBar,
              close: existingLive.close,
              high: Math.max(lastBar.high, existingLive.high),
              low: Math.min(lastBar.low, existingLive.low),
            }
          : { ...lastBar };
      try {
        candleSeries.update(
          toPatternAwareCandlePoint(
            mergedTail,
            isHollowStyle,
            patternColorByIndex.get(effectiveBars.length - 1) ?? null
          )
        );
      } catch {
        const candleData = effectiveBars.map((b, idx) =>
          toPatternAwareCandlePoint(b, isHollowStyle, patternColorByIndex.get(idx) ?? null)
        );
        candleSeries.setData(candleData);
      }
      futureWhitespaceSeriesRef.current?.setData(futureSpace.bars);
      liveBarRef.current = mergedTail;
      if (lastTickPriceRef.current !== mergedTail.close) {
        lastTickPriceRef.current = mergedTail.close;
        setLiveTickPrice(mergedTail.close);
      }
    } else {
      lastSeriesSigRef.current = seriesSig;
      const candleData = effectiveBars.map((b, idx) =>
        toPatternAwareCandlePoint(b, isHollowStyle, patternColorByIndex.get(idx) ?? null)
      );
      // Keep future whitespace bars in an invisible sibling series so candleSeries.update()
      // always targets the real live tail bar at 60fps without throwing on future timestamps.
      candleSeries.setData(candleData);
      futureWhitespaceSeriesRef.current?.setData(futureSpace.bars);
      liveBarRef.current = lastBar ? { ...lastBar } : null;
      const nextClose = lastBar ? lastBar.close : null;
      if (lastTickPriceRef.current !== nextClose) {
        lastTickPriceRef.current = nextClose;
        setLiveTickPrice(nextClose);
      }
    }

    volumeSeriesRef.current?.setData(
      overlayConfig.showVolumeBars ? buildVolumeSeries(bars) : []
    );
    emaFastSeriesRef.current?.setData(
      overlayConfig.showEma ? computeEmaSeries(bars, fastEmaPeriod) : []
    );
    emaSlowSeriesRef.current?.setData(
      overlayConfig.showEma ? computeEmaSeries(bars, slowEmaPeriod) : []
    );
    vwapSeriesRef.current?.setData(
      overlayConfig.showVwap ? computeVwapSeries(bars) : []
    );

    const markers = overlayConfig.showTradeMarkers
      ? buildTradeSeriesMarkers(bars, trades, selectedTradeId, pine?.shapes)
      : [];
    markerPluginRef.current?.setMarkers(markers);

    // Lines plotted by the user's own Pine script
    const pineLines = pine?.lines || [];
    while (pineSeriesRef.current.length > pineLines.length) {
      c1.removeSeries(pineSeriesRef.current.pop()!);
    }
    pineLines.forEach((line, i) => {
      const series = (pineSeriesRef.current[i] ??= c1.addSeries(LineSeries, {
        lineWidth: 1,
        lastValueVisible: false,
        priceLineVisible: false,
        crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => null,
      }));
      series.applyOptions({ color: line.color });
      const bySec = new Map<number, PinePlotLine['points'][number]>(
        line.points.map((p) => [Math.floor(p.time / 1000), p])
      );
      series.setData(
        bars.flatMap((b) => {
          const p = bySec.get(Number(b.time));
          if (!p) return line.breaks ? [{ time: b.time }] : [];
          return [{ time: b.time, value: p.value, ...(p.color ? { color: p.color } : {}) }];
        })
      );
    });

    // Pane 2 Oscillator + Threshold Lines
    if (oscSeriesRef.current) {
      // The oscillator starts after its warm-up. Empty points keep it under the same candles as pane 1.
      const oscStart = Number(oscillatorBundle.points[0]?.time ?? Infinity);
      const oscWarmup = bars.filter((b) => Number(b.time) < oscStart).map((b) => ({ time: b.time }));
      const oscData = [...oscWarmup, ...oscillatorBundle.points, ...futureSpace.bars];
      oscModeRef.current = oscillatorBundle.mode;
      const activeTheme = getActiveThemeTokens();
      oscSeriesRef.current.setData(oscData);
      oscSeriesRef.current.applyOptions({
        color: oscillatorBundle.mode === 'COS_PHI' ? activeTheme.vwap : activeTheme.accentInfo,
      });

      // Clean old threshold lines before adding fresh ones
      for (const line of oscThresholdLinesRef.current) {
        try {
          oscSeriesRef.current.removePriceLine(line);
        } catch {
          // Ignore already removed lines
        }
      }
      oscThresholdLinesRef.current = oscillatorBundle.thresholds.map((t) =>
        oscSeriesRef.current!.createPriceLine({
          price: t.price,
          color: t.color,
          lineWidth: 1,
          lineStyle: t.dashed === false ? LineStyle.Solid : LineStyle.Dashed,
          axisLabelVisible: true,
          title: t.label,
        })
      );
    }

    // Pane 3 Equity + Benchmark + Shadow
    if (eqSeriesRef.current) {
      eqSeriesRef.current.setData([...equityBundle.equityPoints, ...futureSpace.bars]);
      if (eqBaselineRef.current) {
        try {
          eqSeriesRef.current.removePriceLine(eqBaselineRef.current);
        } catch {
          // Ignore
        }
      }
      eqBaselineRef.current = eqSeriesRef.current.createPriceLine({
        price: initialCapital,
        color: '#475569',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'BASIS',
      });
    }
    bmSeriesRef.current?.setData(
      overlayConfig.showBenchmark ? [...equityBundle.benchmarkPoints, ...futureSpace.bars] : []
    );
    shadowSeriesRef.current?.setData(
      overlayConfig.showShadowEquity ? [...equityBundle.shadowPoints, ...futureSpace.bars] : []
    );

    const key = `${symbol}::${timeframe}::${paneLayout}`;
    if (lastSymbolTfRef.current !== key) {
      lastSymbolTfRef.current = key;
      applyDefaultVisibleRange();
    } else {
      scheduleProjectionSync();
    }
  }, [
    symbol,
    timeframe,
    paneLayout,
    chartStyle,
    bars,
    effectiveBars,
    futureSpace.bars,
    patternColorByIndex,
    patternColorSig,
    trades,
    pine,
    selectedTradeId,
    fastEmaPeriod,
    slowEmaPeriod,
    overlayConfig.showVolumeBars,
    overlayConfig.showEma,
    overlayConfig.showVwap,
    overlayConfig.showTradeMarkers,
    overlayConfig.showBenchmark,
    overlayConfig.showShadowEquity,
    oscillatorBundle,
    equityBundle,
    initialCapital,
    applyDefaultVisibleRange,
    scheduleProjectionSync,
  ]);

  // Live theme sync across all 3 chart panes & series (applyOptions only, never recreate)
  useEffect(() => {
    const onThemeChange = () => {
      const theme = getActiveThemeTokens();
      const chartOpts = {
        layout: {
          background: { type: ColorType.Solid, color: theme.bgCanvas },
          textColor: theme.textMuted,
        },
        grid: {
          vertLines: { color: theme.gridColor },
          horzLines: { color: theme.gridColor },
        },
        rightPriceScale: { borderColor: theme.border },
        timeScale: { borderColor: theme.border },
        crosshair: {
          vertLine: {
            color: hexToRgba(theme.accentPrimary, 0.45),
            labelBackgroundColor: theme.bgElevated,
          },
          horzLine: {
            color: hexToRgba(theme.textMuted, 0.35),
            labelBackgroundColor: theme.bgElevated,
          },
        },
      };
      chart1Ref.current?.applyOptions(chartOpts);
      chart2Ref.current?.applyOptions(chartOpts);
      chart3Ref.current?.applyOptions(chartOpts);
      const isHollow = chartStyleRef.current === 'hollow_candles';
      const nextCandleCols = resolveCandleColors(theme);
      candleSeriesRef.current?.applyOptions({
        upColor: isHollow ? 'transparent' : nextCandleCols.up,
        downColor: nextCandleCols.down,
        borderVisible: isHollow,
        borderUpColor: nextCandleCols.up,
        borderDownColor: nextCandleCols.down,
        wickUpColor: nextCandleCols.up,
        wickDownColor: nextCandleCols.down,
        priceLineColor: theme.accentPrimary,
      });
      emaFastSeriesRef.current?.applyOptions({ color: theme.emaFast });
      emaSlowSeriesRef.current?.applyOptions({ color: theme.emaSlow });
      vwapSeriesRef.current?.applyOptions({ color: theme.vwap });
      oscSeriesRef.current?.applyOptions({
        color: oscModeRef.current === 'COS_PHI' ? theme.vwap : theme.accentInfo,
      });
      eqSeriesRef.current?.applyOptions({
        lineColor: theme.accentGold,
        topColor: hexToRgba(theme.accentGold, 0.22),
        bottomColor: hexToRgba(theme.accentGold, 0.01),
      });
      bmSeriesRef.current?.applyOptions({ color: theme.textMuted });
      shadowSeriesRef.current?.applyOptions({ color: theme.vwap });
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    window.addEventListener(CANDLE_PALETTE_EVENT, onThemeChange);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      window.removeEventListener(CANDLE_PALETTE_EVENT, onThemeChange);
    };
  }, []);

  // Lightweight RSI divergence markers update (never resets candles/oscillator/equity series)
  useEffect(() => {
    const plugin = oscMarkerPluginRef.current;
    if (!plugin) return;
    if (oscillatorBundle.mode === 'RSI_14' && inducementAnalysis?.rsiDivergences?.length) {
      const oscSecs = new Set(oscillatorBundle.points.map((p) => Number(p.time)));
      const divMarkers = inducementAnalysis.rsiDivergences
        .map((div) => {
          const gIdx = inducementStartIndex + div.pivotBIndex;
          const bar = bars[gIdx];
          if (!bar || !oscSecs.has(Number(bar.time))) return null;
          const isBull = div.direction === 'BULLISH';
          return {
            time: bar.time as Time,
            position: (isBull ? 'belowBar' : 'aboveBar') as 'belowBar' | 'aboveBar',
            color: isBull ? '#10B981' : '#F23645',
            shape: (isBull ? 'arrowUp' : 'arrowDown') as 'arrowUp' | 'arrowDown',
            text: isBull ? 'DIV+' : 'DIV-',
            size: 1,
          };
        })
        .filter((m): m is NonNullable<typeof m> => m !== null)
        .sort((a, b) => Number(a.time) - Number(b.time));
      plugin.setMarkers(divMarkers);
    } else {
      plugin.setMarkers([]);
    }
  }, [oscillatorBundle.mode, oscillatorBundle.points, inducementAnalysis, inducementStartIndex, bars]);

  // Active Paper Position & Selected Trade Entry / SL / TP Price Lines (memory-hygienic cleanup)
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const line of positionPriceLinesRef.current) {
      try {
        candleSeries.removePriceLine(line);
      } catch {
        // Ignore already removed handle
      }
    }
    positionPriceLinesRef.current = [];

    const created: IPriceLine[] = [];

    if (!broadcastMode && overlayConfig.showPaperPositionLines) {
      for (const pos of openPaperPositions) {
        if (pos.entryPrice > 0) {
          created.push(
            candleSeries.createPriceLine({
              price: pos.entryPrice,
              color: pos.side === 'LONG' ? '#00E5FF' : '#F59E0B',
              lineWidth: 2,
              lineStyle: LineStyle.Solid,
              axisLabelVisible: true,
              title: `${pos.side} ENTRY${pos.isBreakEven ? ' (BE)' : ''}`,
            })
          );
        }
        if (pos.stopLossPrice > 0) {
          created.push(
            candleSeries.createPriceLine({
              price: pos.stopLossPrice,
              color: '#F23645',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'STOP LOSS',
            })
          );
        }
        if (pos.takeProfitPrice > 0) {
          created.push(
            candleSeries.createPriceLine({
              price: pos.takeProfitPrice,
              color: '#10B981',
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'TAKE PROFIT',
            })
          );
        }
        for (const order of pos.orders ?? []) {
          created.push(
            candleSeries.createPriceLine({
              price: order.price,
              color: order.action === 'increase' ? '#00E5FF' : '#F59E0B',
              lineWidth: 1,
              lineStyle: LineStyle.LargeDashed,
              axisLabelVisible: true,
              title: order.action === 'increase' ? 'VERGRÖSSERN' : 'REDUZIEREN',
            })
          );
        }
      }
    }

    if (!broadcastMode && selectedTrade) {
      created.push(
        candleSeries.createPriceLine({
          price: selectedTrade.entryPrice,
          color: '#38BDF8',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `#${selectedTrade.tradeNumber} ENTRY`,
        })
      );
    }
    if (!broadcastMode && selectedTrade && selectedTrade.stopLossPrice > 0) {
      created.push(
        candleSeries.createPriceLine({
          price: selectedTrade.stopLossPrice,
          color: '#F23645',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: `#${selectedTrade.tradeNumber} SL`,
        }),
        candleSeries.createPriceLine({
          price: selectedTrade.takeProfitPrice,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: `#${selectedTrade.tradeNumber} TP`,
        })
      );
    }

    if (!broadcastMode && pendingOrders.length > 0) {
      for (const ord of pendingOrders) {
        if (!Number.isFinite(ord.price) || ord.price <= 0) continue;
        const sideLabel = ord.side === 'buy' ? 'LONG' : 'SHORT';
        const lineColor =
          ord.kind === 'STOP'
            ? '#F59E0B'
            : ord.side === 'buy'
              ? '#089981'
              : '#F23645';
        created.push(
          candleSeries.createPriceLine({
            price: ord.price,
            color: lineColor,
            lineWidth: 1,
            lineStyle: LineStyle.LargeDashed,
            axisLabelVisible: true,
            title: `${ord.kind} ${sideLabel} · $${Math.round(ord.sizeUsd)}`,
          })
        );
      }
    }

    positionPriceLinesRef.current = created;

    return () => {
      if (!candleSeriesRef.current) return;
      for (const line of created) {
        try {
          candleSeriesRef.current.removePriceLine(line);
        } catch {
          // Ignore unmount cleanup race
        }
      }
      positionPriceLinesRef.current = [];
    };
  }, [broadcastMode, overlayConfig.showPaperPositionLines, openPaperPositions, selectedTrade, pendingOrders]);

  // Explicit reset trigger from parent toolbar
  useEffect(() => {
    if (resetSignal > 0) {
      applyDefaultVisibleRange();
    }
  }, [resetSignal, applyDefaultVisibleRange]);

  // Dot and arrow cursor have no long crosshair lines, the arrow has no axis labels either
  const cursorTool = drawing?.tool.startsWith('cursor_') ? drawing.tool : 'cursor_crosshair';
  useEffect(() => {
    const visible = cursorTool === 'cursor_crosshair';
    const labelVisible = cursorTool !== 'cursor_arrow';
    for (const ref of [chart1Ref, chart2Ref, chart3Ref]) {
      ref.current?.applyOptions({
        crosshair: { vertLine: { visible, labelVisible }, horzLine: { visible, labelVisible } },
      });
    }
  }, [cursorTool, showPane2, showPane3, heights.p1, heights.p2, heights.p3]);

  // Reset pending interpolation target cleanly on symbol/timeframe switch
  useEffect(() => {
    pendingLivePriceRef.current = null;
    if (tickRafRef.current !== null) {
      cancelAnimationFrame(tickRafRef.current);
      tickRafRef.current = null;
    }
  }, [symbol, timeframe]);

  // 60fps smooth candle interpolation for fast live orderbook ticks (never cancels in-flight RAF on rapid ticks)
  useEffect(() => {
    if (effectiveDataSource === 'SYNTHETIC' || !liveOrderbook) return;
    const nextPrice = Number(liveOrderbook.lastPrice);
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) return;

    const obSym = (liveOrderbook.symbol || '').replace(/[/\-_:\s]/g, '').toUpperCase().replace(/^XBT/, 'BTC');
    const chartSym = symbol.replace(/[/\-_:\s]/g, '').toUpperCase().replace(/^XBT/, 'BTC');
    if (obSym && chartSym && obSym !== chartSym && !obSym.includes(chartSym) && !chartSym.includes(obSym)) {
      return;
    }

    pendingLivePriceRef.current = nextPrice;
    if (tickRafRef.current !== null) return;

    const stepLiveCandle = () => {
      tickRafRef.current = null;
      const target = pendingLivePriceRef.current;
      const bar = liveBarRef.current;
      const series = candleSeriesRef.current;
      if (target === null || !bar || !series) return;

      const diff = target - bar.close;
      const snapEps = Math.max(minMoveRef.current * 0.25, Math.abs(target) * 1e-6);
      const nextClose = Math.abs(diff) <= snapEps ? target : bar.close + diff * 0.36;

      const updated: SanitizedBar = {
        ...bar,
        close: nextClose,
        high: Math.max(bar.high, nextClose, target),
        low: Math.min(bar.low, nextClose, target),
      };
      liveBarRef.current = updated;
      try {
        series.update({
          time: updated.time,
          open: updated.open,
          high: updated.high,
          low: updated.low,
          close: updated.close,
        });
      } catch {
        // Guard against transient race during symbol switch
      }

      if (lastTickPriceRef.current !== nextClose) {
        lastTickPriceRef.current = nextClose;
        setLiveTickPrice(nextClose);
        scheduleProjectionSync();
      }

      if (Math.abs(target - nextClose) > snapEps) {
        tickRafRef.current = requestAnimationFrame(stepLiveCandle);
      }
    };

    tickRafRef.current = requestAnimationFrame(stepLiveCandle);
  }, [effectiveDataSource, liveOrderbook, symbol, scheduleProjectionSync]);

  // Projection helpers for coordinate-synced React/Tailwind overlays
  const xForGlobalIdx = useCallback(
    (globalIdx: number): number => {
      const chart = chart1Ref.current;
      if (chart) {
        const coord = chart.timeScale().logicalToCoordinate(globalIdx as Logical);
        if (coord !== null && Number.isFinite(coord)) return coord;
      }
      const span = Math.max(1, projection.visibleTo - projection.visibleFrom);
      return ((globalIdx - projection.visibleFrom) / span) * projection.plotW;
    },
    [projection.plotW, projection.visibleFrom, projection.visibleTo]
  );

  const xForInducementIdx = useCallback(
    (visibleIdx: number): number => xForGlobalIdx(inducementStartIndex + visibleIdx),
    [xForGlobalIdx, inducementStartIndex]
  );

  const yForPrice = useCallback((price: number): number => {
    const series = candleSeriesRef.current;
    if (!series || !Number.isFinite(price)) return -9999;
    const coord = series.priceToCoordinate(price);
    return coord !== null && Number.isFinite(coord) ? coord : -9999;
    // A new function on every scale change makes the memoized overlays draw again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projection.version]);

  // The time scale is linear, so two bars give exact positions between bars
  const logicalScale = () => {
    const ts = chart1Ref.current?.timeScale();
    const x0 = ts?.logicalToCoordinate(0 as Logical) ?? null;
    const x1 = ts?.logicalToCoordinate(1 as Logical) ?? null;
    return x0 === null || x1 === null || x1 === x0 ? null : { x0, step: x1 - x0 };
  };
  const xForLogical = (logical: number) => {
    const s = logicalScale();
    return s && s.x0 + logical * s.step;
  };
  const logicalForX = (x: number) => {
    const s = logicalScale();
    return s && (x - s.x0) / s.step;
  };
  const priceForY = (y: number) => {
    const v = candleSeriesRef.current?.coordinateToPrice(y);
    return v === null || v === undefined ? null : Number(v);
  };
  const drawingBars = useMemo(
    () => effectiveBars.map((b) => ({ time: Number(b.time), open: b.open, high: b.high, low: b.low, close: b.close })),
    [effectiveBars]
  );
  const zoomToBox = (from: number, to: number, low: number, high: number) => {
    const chart = chart1Ref.current;
    if (!chart) return;
    chart.timeScale().setVisibleLogicalRange({ from: from as Logical, to: to as Logical });
    chart.priceScale('right').setVisibleRange({ from: low, to: high });
    scheduleProjectionSync();
  };

  const hasValidProjection =
    projection.plotW > 80 && projection.plotH > 80 && bars.length > 0;

  const anchorX =
    projection.anchorX !== null ? projection.anchorX : xForGlobalIdx(Math.max(0, bars.length - 1));
  const projectionEndX =
    projection.projectionEndX !== null
      ? projection.projectionEndX
      : anchorX + Math.max(60, projection.barSpacing * Math.max(6, futureSpace.futureBarsCount));

  const lastBarClose = liveTickPrice ?? bars[bars.length - 1]?.close ?? null;

  const heatmapMaxBarW = useMemo(
    () => Math.max(48, Math.min(projection.plotW * 0.8, Math.round(130 * heatmapZoom))),
    [projection.plotW, heatmapZoom]
  );

  const footprintMaxBarW = useMemo(
    () => Math.max(36, Math.min(projection.plotW * 0.8, Math.round(115 * heatmapZoom))),
    [projection.plotW, heatmapZoom]
  );

  const hasRightProfileLayer =
    (overlayConfig.showOrderbookHeatmap &&
      (heatmapBands.length > 0 ||
        Boolean(liveOrderbook?.bids?.length && liveOrderbook?.asks?.length))) ||
    (overlayConfig.showFootprint && Boolean(footprintData && footprintData.bins.length > 0));

  const heatmapZoneW = useMemo(
    () => Math.max(76, Math.min(projection.plotW * 0.55, Math.max(heatmapMaxBarW, footprintMaxBarW) + 12)),
    [projection.plotW, heatmapMaxBarW, footprintMaxBarW]
  );

  const lastInducementHoverIdRef = useRef<string | null>(null);
  const passiveOverlayCtxRef = useRef({
    hasValidProjection: false,
    hasRightProfileLayer: false,
    plotW: 0,
    plotH: 0,
    heatmapZoneW: 0,
    showInducement: false,
    inducementAnalysis: null as InducementAnalysisResult | null,
    inducementLayers: overlayConfig.inducementLayers,
    inducementVisibleCount: 0,
    xForInducementIdx,
    yForPrice,
    onHoverInducement,
    updateHeatmapZoom,
  });
  passiveOverlayCtxRef.current = {
    hasValidProjection: projection.plotW > 40 && projection.plotH > 40,
    hasRightProfileLayer,
    plotW: projection.plotW,
    plotH: projection.plotH,
    heatmapZoneW,
    showInducement: overlayConfig.showInducement,
    inducementAnalysis,
    inducementLayers: overlayConfig.inducementLayers,
    inducementVisibleCount,
    xForInducementIdx,
    yForPrice,
    onHoverInducement,
    updateHeatmapZoom,
  };

  // Passive Pane-1 listener: keeps Inducement hover tooltips & Heatmap wheel/dblclick zoom alive
  // while leaving 100% of in-plot overlays pointer-events-none so left-mouse drags always pan Layer 1.
  useEffect(() => {
    const el = pane1BoxRef.current;
    if (!el) return;

    const clearInducementHover = () => {
      if (lastInducementHoverIdRef.current !== null) {
        lastInducementHoverIdRef.current = null;
        passiveOverlayCtxRef.current.onHoverInducement(null);
      }
    };

    const isInsideHeatmapZone = (x: number, y: number): boolean => {
      const ctx = passiveOverlayCtxRef.current;
      return (
        ctx.hasValidProjection &&
        ctx.hasRightProfileLayer &&
        x >= ctx.plotW - ctx.heatmapZoneW &&
        x <= ctx.plotW &&
        y >= 0 &&
        y <= ctx.plotH
      );
    };

    const onPointerMove = (e: PointerEvent) => {
      const ctx = passiveOverlayCtxRef.current;
      const isFloating = e.target instanceof Element && Boolean(e.target.closest('[data-chart-floating]'));
      const isDragging = e.buttons !== 0;

      if (isDragging) {
        clearInducementHover();
        if (!isFloating) setIsHoveringHeatmap(false);
        return;
      }

      if (isFloating) {
        clearInducementHover();
        return;
      }

      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      setIsHoveringHeatmap(isInsideHeatmapZone(x, y));

      if (
        !ctx.hasValidProjection ||
        !ctx.showInducement ||
        !ctx.inducementAnalysis ||
        x < 0 ||
        y < 0 ||
        x > ctx.plotW ||
        y > ctx.plotH
      ) {
        clearInducementHover();
        return;
      }

      const hit = hitTestInducementOverlay(
        { x, y },
        {
          analysis: ctx.inducementAnalysis,
          layers: ctx.inducementLayers,
          visibleCount: ctx.inducementVisibleCount,
          xForIdx: (idx) => ctx.xForInducementIdx(idx),
          yForPrice: ctx.yForPrice,
          plotLeftX: 0,
          plotRightX: ctx.plotW,
          plotTopY: 0,
          plotBottomY: ctx.plotH,
        }
      );
      const nextId = hit?.id ?? null;
      if (nextId !== lastInducementHoverIdRef.current) {
        lastInducementHoverIdRef.current = nextId;
        ctx.onHoverInducement(hit);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const isFloating = e.target instanceof Element && Boolean(e.target.closest('[data-chart-floating]'));
      if (!isFloating) {
        clearInducementHover();
        setIsHoveringHeatmap(false);
      }
    };

    const onPointerLeave = () => {
      clearInducementHover();
      setIsHoveringHeatmap(false);
    };

    // Capture-phase non-passive wheel listener: scrolling over the right heatmap zooms it without zooming candles
    const onWheel = (e: WheelEvent) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (!isInsideHeatmapZone(x, y)) return;
      e.preventDefault();
      e.stopPropagation();
      const delta = -e.deltaY;
      const step = Math.abs(delta) > 40 ? 0.16 : 0.1;
      passiveOverlayCtxRef.current.updateHeatmapZoom((prev) => prev + (delta > 0 ? step : -step));
    };

    const onDblClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('[data-chart-floating]')) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (!isInsideHeatmapZone(x, y)) return;
      passiveOverlayCtxRef.current.updateHeatmapZoom(() => 1.6);
    };

    el.addEventListener('pointermove', onPointerMove, { passive: true });
    el.addEventListener('pointerdown', onPointerDown, { passive: true });
    el.addEventListener('pointerleave', onPointerLeave, { passive: true });
    el.addEventListener('wheel', onWheel, { capture: true, passive: false });
    el.addEventListener('dblclick', onDblClick);
    return () => {
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerleave', onPointerLeave);
      el.removeEventListener('wheel', onWheel, true);
      el.removeEventListener('dblclick', onDblClick);
    };
  }, []);

  const liveObGuides = useMemo(() => {
    if (!overlayConfig.showOrderbookHeatmap) return null;
    const bestBid = liveOrderbook?.bids?.[0]?.price ?? null;
    const bestAsk = liveOrderbook?.asks?.[0]?.price ?? null;
    let maxBidWall: OrderbookHeatmapBand | null = null;
    let maxAskWall: OrderbookHeatmapBand | null = null;
    for (const band of heatmapBands) {
      if (band.side === 'BID') {
        if (!maxBidWall || band.size > maxBidWall.size) maxBidWall = band;
      } else if (!maxAskWall || band.size > maxAskWall.size) {
        maxAskWall = band;
      }
    }
    return { bestBid, bestAsk, maxBidWall, maxAskWall };
  }, [overlayConfig.showOrderbookHeatmap, liveOrderbook, heatmapBands]);

  const fmtObSize = useCallback((v: number) => {
    if (!Number.isFinite(v) || v <= 0) return '0';
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
    if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
    if (v >= 10) return v.toFixed(0);
    return v.toFixed(2);
  }, []);
  const activeOscValue = paneReadout?.oscValue ?? oscillatorBundle.latestValue;
  const activeEqValue = paneReadout?.equity ?? equityBundle.latestEquity;
  const activeBmValue = paneReadout?.benchmark ?? equityBundle.latestBenchmark;

  const oscStatusText =
    oscillatorMode === 'COS_PHI'
      ? activeOscValue === null
        ? 'Neutral'
        : activeOscValue >= 0.5
        ? 'Long-Zone'
        : activeOscValue <= -0.5
        ? 'Short-Zone'
        : Math.abs(activeOscValue) < 0.2
        ? 'Exit / Chop'
        : 'Übergang'
      : activeOscValue === null
      ? '—'
      : activeOscValue >= 70
      ? 'Überkauft'
      : activeOscValue <= 30
      ? 'Überverkauft'
      : 'Neutral';

  const oscStatusColor =
    oscillatorMode === 'COS_PHI'
      ? activeOscValue !== null && activeOscValue >= 0.5
        ? 'text-[#10B981]'
        : activeOscValue !== null && activeOscValue <= -0.5
        ? 'text-[#F23645]'
        : 'text-[#8B95A5]'
      : activeOscValue !== null && activeOscValue >= 70
      ? 'text-[#F23645]'
      : activeOscValue !== null && activeOscValue <= 30
      ? 'text-[#10B981]'
      : 'text-[#8B95A5]';

  return (
    <div className="relative flex flex-col w-full bg-[#07090E]">
      {/* PANE 1: Candles + Volume + EMAs + VWAP + Synced React/Tailwind Overlays */}
      <div
        ref={pane1BoxRef}
        onContextMenu={(e) => {
          if (!onPane1ContextMenu) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-chart-floating]')) return;
          const box = pane1BoxRef.current;
          if (!box) return;
          const rect = box.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          e.preventDefault();
          const rawPrice = candleSeriesRef.current?.coordinateToPrice(y);
          const price =
            typeof rawPrice === 'number' && Number.isFinite(rawPrice) && rawPrice > 0
              ? Number(rawPrice)
              : null;
          const rawTime = chart1Ref.current?.timeScale().coordinateToTime(x);
          const timeSec =
            typeof rawTime === 'number' && Number.isFinite(rawTime) ? Number(rawTime) : null;
          onPane1ContextMenu({
            x,
            y,
            containerWidth: rect.width,
            containerHeight: rect.height,
            price,
            timeSec,
          });
        }}
        className="relative w-full overflow-hidden border-b border-[#1B2230]"
        style={{ height: heights.p1 }}
      >
        <div
          ref={pane1Ref}
          className="absolute inset-0 w-full h-full"
          data-lwc-pane="candles"
        />

        {/* Quiet empty state if no bars loaded yet */}
        {bars.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#07090E]/90 font-mono text-[11px] text-[#8B95A5]">
            Keine Live-Kerzen für {symbol} ({timeframe}) geladen.
          </div>
        )}

        {/* Coordinate-synced SVG + React Overlay Layer (stable DOM, zero remount flicker) */}
        {hasValidProjection && (
          <>
          <OverlayErrorBoundary name="chart-svg" resetKey={`${symbol}::${timeframe}`}>
            <svg
              width={projection.plotW}
              height={projection.plotH}
              viewBox={`0 0 ${projection.plotW} ${projection.plotH}`}
              className="absolute top-0 left-0 z-10 pointer-events-none"
              style={{ overflow: 'hidden' }}
            >
              {/* Multi-Timeframe (MTF) Time-Aligned Shadow Candles behind Front Overlays */}
              {mtfLayers.length > 0 && (
                <MtfShadowOverlaySvg
                  frontTimeframe={timeframe}
                  bars={bars}
                  layers={mtfLayers}
                  frontChartStyle={chartStyle}
                  candleStyleMode={mtfCandleStyleMode}
                  plotW={projection.plotW}
                  plotH={projection.plotH}
                  barSpacing={projection.barSpacing}
                  xForGlobalIdx={xForGlobalIdx}
                  yForPrice={yForPrice}
                />
              )}

              {/* Orderbook L2 Heatmap Bands (balanced BID + ASK, wheel-zoomable) + live moving Bid/Ask & Wall lines */}
              {overlayConfig.showOrderbookHeatmap &&
                overlayOpacity.heatmapOpacity > 0.01 &&
                (heatmapBands.length > 0 || liveObGuides) && (
                <g opacity={overlayOpacity.heatmapOpacity}>
                  {(() => {
                    const maxBandH = Math.max(3, Math.min(9.5, 4.2 * Math.pow(heatmapZoom, 0.45)));
                    const visibleYs: number[] = [];
                    for (const b of heatmapBands) {
                      const yc = yForPrice(b.price);
                      if (yc >= -14 && yc <= projection.plotH + 14) visibleYs.push(yc);
                    }
                    visibleYs.sort((a, b) => a - b);
                    let spacingSum = 0;
                    let spacingCount = 0;
                    for (let k = 1; k < visibleYs.length; k++) {
                      const d = visibleYs[k] - visibleYs[k - 1];
                      if (d > 0.25) {
                        spacingSum += d;
                        spacingCount++;
                      }
                    }
                    const avgPxGap = spacingCount > 0 ? spacingSum / spacingCount : maxBandH;
                    const adaptiveBandH = Math.max(1.5, Math.min(maxBandH, avgPxGap * 0.88));
                    return heatmapBands.map((band, i) => {
                      const yCenter = yForPrice(band.price);
                      if (yCenter < -14 || yCenter > projection.plotH + 14) return null;
                      const w = Math.max(10, Math.min(heatmapMaxBarW, band.intensity * heatmapMaxBarW));
                      const isTopWall =
                        band === liveObGuides?.maxBidWall || band === liveObGuides?.maxAskWall;
                      const color = band.side === 'BID' ? '#089981' : '#F23645';
                      return (
                        <rect
                          key={`ob-${band.side}-${i}`}
                          x={projection.plotW - w}
                          y={yCenter - adaptiveBandH / 2}
                          width={w}
                          height={adaptiveBandH}
                          fill={color}
                          fillOpacity={Math.min(0.58, (isTopWall ? 0.28 : 0.1) + band.intensity * 0.3)}
                          stroke={isTopWall ? color : undefined}
                          strokeOpacity={isTopWall ? 0.85 : undefined}
                          strokeWidth={isTopWall ? 0.8 : undefined}
                        />
                      );
                    });
                  })()}

                  {/* Strongest visible Bid/Ask Liquidity Walls (flash winner once on candle close in active candle color) */}
                  {liveObGuides?.maxBidWall && (() => {
                    const y = yForPrice(liveObGuides.maxBidWall.price);
                    if (y < 2 || y > projection.plotH - 2) return null;
                    const w = Math.max(24, Math.min(heatmapMaxBarW, liveObGuides.maxBidWall.intensity * heatmapMaxBarW));
                    const xLineStart = Math.max(0, projection.plotW - Math.max(heatmapMaxBarW + 120, projection.plotW * 0.45));
                    const isFlashing = wallFlash?.side === 'BID';
                    const flashCol = activeCandleColors.up;
                    const bandH = Math.max(5, Math.min(13, 6.5 * Math.pow(heatmapZoom, 0.45)));
                    return (
                      <g>
                        <line
                          x1={xLineStart}
                          y1={y}
                          x2={projection.plotW}
                          y2={y}
                          stroke="#10B981"
                          strokeWidth="0.9"
                          strokeDasharray="3 3"
                          strokeOpacity={0.55}
                        />
                        <text
                          x={Math.max(4, projection.plotW - w - 4)}
                          y={y - 3}
                          textAnchor="end"
                          fill="#34D399"
                          fontSize="7.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          BID WALL {fmtObSize(liveObGuides.maxBidWall.size)}
                        </text>
                        {isFlashing && (
                          <g
                            key={`bid-wall-flash-${wallFlash.seq}`}
                            className="ob-wall-flash"
                            style={{ filter: `drop-shadow(0 0 6px ${flashCol})` }}
                          >
                            <rect
                              x={projection.plotW - w}
                              y={y - bandH / 2}
                              width={w}
                              height={bandH}
                              fill={flashCol}
                              fillOpacity={0.52}
                              stroke={flashCol}
                              strokeWidth="1.2"
                            />
                            <line
                              x1={xLineStart}
                              y1={y}
                              x2={projection.plotW}
                              y2={y}
                              stroke={flashCol}
                              strokeWidth="2"
                            />
                            <text
                              x={Math.max(4, projection.plotW - w - 4)}
                              y={y - 3}
                              textAnchor="end"
                              fill={flashCol}
                              fontSize="8"
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              ▲ BID WALL {fmtObSize(liveObGuides.maxBidWall.size)}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })()}
                  {liveObGuides?.maxAskWall && (() => {
                    const y = yForPrice(liveObGuides.maxAskWall.price);
                    if (y < 2 || y > projection.plotH - 2) return null;
                    const w = Math.max(24, Math.min(heatmapMaxBarW, liveObGuides.maxAskWall.intensity * heatmapMaxBarW));
                    const xLineStart = Math.max(0, projection.plotW - Math.max(heatmapMaxBarW + 120, projection.plotW * 0.45));
                    const isFlashing = wallFlash?.side === 'ASK';
                    const flashCol = activeCandleColors.down;
                    const bandH = Math.max(5, Math.min(13, 6.5 * Math.pow(heatmapZoom, 0.45)));
                    return (
                      <g>
                        <line
                          x1={xLineStart}
                          y1={y}
                          x2={projection.plotW}
                          y2={y}
                          stroke="#F23645"
                          strokeWidth="0.9"
                          strokeDasharray="3 3"
                          strokeOpacity={0.55}
                        />
                        <text
                          x={Math.max(4, projection.plotW - w - 4)}
                          y={y - 3}
                          textAnchor="end"
                          fill="#FB7185"
                          fontSize="7.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          ASK WALL {fmtObSize(liveObGuides.maxAskWall.size)}
                        </text>
                        {isFlashing && (
                          <g
                            key={`ask-wall-flash-${wallFlash.seq}`}
                            className="ob-wall-flash"
                            style={{ filter: `drop-shadow(0 0 6px ${flashCol})` }}
                          >
                            <rect
                              x={projection.plotW - w}
                              y={y - bandH / 2}
                              width={w}
                              height={bandH}
                              fill={flashCol}
                              fillOpacity={0.52}
                              stroke={flashCol}
                              strokeWidth="1.2"
                            />
                            <line
                              x1={xLineStart}
                              y1={y}
                              x2={projection.plotW}
                              y2={y}
                              stroke={flashCol}
                              strokeWidth="2"
                            />
                            <text
                              x={Math.max(4, projection.plotW - w - 4)}
                              y={y - 3}
                              textAnchor="end"
                              fill={flashCol}
                              fontSize="8"
                              fontWeight="700"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              ▼ ASK WALL {fmtObSize(liveObGuides.maxAskWall.size)}
                            </text>
                          </g>
                        )}
                      </g>
                    );
                  })()}

                  {/* Live moving Best Bid (green) & Best Ask (red) lines */}
                  {liveObGuides?.bestBid !== null && liveObGuides?.bestBid !== undefined && (() => {
                    const y = yForPrice(liveObGuides.bestBid);
                    if (y < 0 || y > projection.plotH) return null;
                    return (
                      <g>
                        <line
                          x1={0}
                          y1={y}
                          x2={projection.plotW}
                          y2={y}
                          stroke="#089981"
                          strokeWidth="1"
                          strokeOpacity={0.78}
                        />
                        <rect
                          x={projection.plotW - 76}
                          y={y + 1.5}
                          width={74}
                          height={11}
                          fill="#052E25"
                          fillOpacity={0.86}
                          stroke="#089981"
                          strokeOpacity={0.65}
                          strokeWidth="0.6"
                        />
                        <text
                          x={projection.plotW - 4}
                          y={y + 9.5}
                          textAnchor="end"
                          fill="#34D399"
                          fontSize="7.2"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          BID {formatLwcPrice(liveObGuides.bestBid, priceFormatSpec.precision)}
                        </text>
                      </g>
                    );
                  })()}
                  {liveObGuides?.bestAsk !== null && liveObGuides?.bestAsk !== undefined && (() => {
                    const y = yForPrice(liveObGuides.bestAsk);
                    if (y < 0 || y > projection.plotH) return null;
                    return (
                      <g>
                        <line
                          x1={0}
                          y1={y}
                          x2={projection.plotW}
                          y2={y}
                          stroke="#F23645"
                          strokeWidth="1"
                          strokeOpacity={0.78}
                        />
                        <rect
                          x={projection.plotW - 76}
                          y={y - 12.5}
                          width={74}
                          height={11}
                          fill="#3B0D12"
                          fillOpacity={0.86}
                          stroke="#F23645"
                          strokeOpacity={0.65}
                          strokeWidth="0.6"
                        />
                        <text
                          x={projection.plotW - 4}
                          y={y - 4.5}
                          textAnchor="end"
                          fill="#FCA5A5"
                          fontSize="7.2"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          ASK {formatLwcPrice(liveObGuides.bestAsk, priceFormatSpec.precision)}
                        </text>
                      </g>
                    );
                  })()}
                </g>
              )}

              {/* Active 1h Premium/Discount Zones & Bearish Sell Zones */}
              {overlayConfig.show1hZones && oneHourZones && (
                <g>
                  {(() => {
                    const yPremTop = yForPrice(oneHourZones.premiumHigh);
                    const yPremBot = yForPrice(oneHourZones.premiumLow);
                    const yDiscTop = yForPrice(oneHourZones.discountHigh);
                    const yDiscBot = yForPrice(oneHourZones.discountLow);
                    const yEq = yForPrice(oneHourZones.equilibrium);
                    const xStart = Math.max(0, xForInducementIdx(oneHourZones.startIndex));
                    const w = Math.max(16, projection.plotW - xStart);
                    return (
                      <>
                        {yPremTop > -400 && yPremBot < projection.plotH + 400 && (
                          <rect
                            x={xStart}
                            y={Math.max(0, Math.min(yPremTop, yPremBot))}
                            width={w}
                            height={Math.max(2, Math.abs(yPremBot - yPremTop))}
                            fill="#F23645"
                            fillOpacity={0.04}
                          />
                        )}
                        {yDiscTop > -400 && yDiscBot < projection.plotH + 400 && (
                          <rect
                            x={xStart}
                            y={Math.max(0, Math.min(yDiscTop, yDiscBot))}
                            width={w}
                            height={Math.max(2, Math.abs(yDiscBot - yDiscTop))}
                            fill="#089981"
                            fillOpacity={0.04}
                          />
                        )}
                        {yEq >= 0 && yEq <= projection.plotH && (
                          <line
                            x1={xStart}
                            y1={yEq}
                            x2={projection.plotW}
                            y2={yEq}
                            stroke="#64748B"
                            strokeWidth="0.7"
                            strokeDasharray="3 4"
                            strokeOpacity={0.5}
                          />
                        )}
                        {oneHourZones.sellZones.map((sz) => {
                          const szTop = yForPrice(sz.high);
                          const szBot = yForPrice(sz.low);
                          if (szTop < -40 || szBot > projection.plotH + 40) return null;
                          const sx = Math.max(0, xForInducementIdx(sz.startIndex));
                          return (
                            <g key={sz.id}>
                              <rect
                                x={sx}
                                y={Math.min(szTop, szBot)}
                                width={Math.max(14, projection.plotW - sx)}
                                height={Math.max(2, Math.abs(szBot - szTop))}
                                fill="#F23645"
                                fillOpacity={0.075}
                                stroke="#F23645"
                                strokeOpacity={0.42}
                                strokeWidth={0.6}
                                strokeDasharray="3 3"
                              />
                              <text
                                x={sx + 4}
                                y={Math.min(szTop, szBot) + 9}
                                fill="#FCA5A5"
                                fillOpacity={0.85}
                                fontSize="7.5"
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {sz.label}
                              </text>
                            </g>
                          );
                        })}
                      </>
                    );
                  })()}
                </g>
              )}

              {/* Active Unmitigated FVGs */}
              {overlayConfig.showFvg && activeFvgs.length > 0 && (
                <g>
                  {activeFvgs.map((fvg) => {
                    const y1 = yForPrice(fvg.high);
                    const y2 = yForPrice(fvg.low);
                    const xStart = Math.max(0, xForInducementIdx(fvg.startIndex));
                    if (y1 < -20 && y2 < -20) return null;
                    if (y1 > projection.plotH + 20 && y2 > projection.plotH + 20) return null;
                    const top = Math.min(y1, y2);
                    const h = Math.max(2, Math.abs(y2 - y1));
                    const col = fvg.direction === 'BULLISH' ? '#38BDF8' : '#F23645';
                    return (
                      <rect
                        key={fvg.id}
                        x={xStart}
                        y={top}
                        width={Math.max(12, projection.plotW - xStart)}
                        height={h}
                        fill={col}
                        fillOpacity={0.08}
                        stroke={col}
                        strokeOpacity={0.32}
                        strokeWidth={0.6}
                      />
                    );
                  })}
                </g>
              )}

              {/* Active Orderblocks */}
              {overlayConfig.showOrderblocks && activeOrderBlocks.length > 0 && (
                <g>
                  {activeOrderBlocks.map((ob) => {
                    const y1 = yForPrice(ob.high);
                    const y2 = yForPrice(ob.low);
                    const xStart = Math.max(0, xForInducementIdx(ob.startIndex));
                    if (y1 < -20 && y2 < -20) return null;
                    if (y1 > projection.plotH + 20 && y2 > projection.plotH + 20) return null;
                    const top = Math.min(y1, y2);
                    const h = Math.max(2, Math.abs(y2 - y1));
                    const col = ob.direction === 'BULLISH' ? '#10B981' : '#F23645';
                    return (
                      <rect
                        key={ob.id}
                        x={xStart}
                        y={top}
                        width={Math.max(14, projection.plotW - xStart)}
                        height={h}
                        fill={col}
                        fillOpacity={0.1}
                        stroke={col}
                        strokeOpacity={0.45}
                        strokeWidth={0.8}
                      />
                    );
                  })}
                </g>
              )}

              {/* Volume Footprint Profile Histogram & POC Line */}
              {overlayConfig.showFootprint &&
                overlayOpacity.footprintOpacity > 0.01 &&
                footprintData &&
                footprintData.bins.length > 0 && (
                <g opacity={overlayOpacity.footprintOpacity}>
                  {footprintData.bins.map((bin, idx) => {
                    const y1 = yForPrice(bin.priceHigh);
                    const y2 = yForPrice(bin.priceLow);
                    if (y1 < -10 && y2 < -10) return null;
                    if (y1 > projection.plotH + 10 && y2 > projection.plotH + 10) return null;
                    const top = Math.min(y1, y2);
                    const h = Math.max(1.5, Math.abs(y2 - y1) - 0.5);
                    const maxW = footprintMaxBarW;
                    const ratio = footprintData.maxBinVolume > 0
                      ? bin.totalVolume / footprintData.maxBinVolume
                      : 0;
                    const barW = Math.max(1, ratio * maxW);
                    const buyW = barW * (bin.buyPct / 100);
                    const sellW = barW - buyW;
                    return (
                      <g key={`fp-${idx}`}>
                        <rect
                          x={projection.plotW - barW}
                          y={top}
                          width={sellW}
                          height={h}
                          fill="#F23645"
                          fillOpacity={bin.isPoc ? 0.48 : 0.24}
                        />
                        <rect
                          x={projection.plotW - buyW}
                          y={top}
                          width={buyW}
                          height={h}
                          fill="#089981"
                          fillOpacity={bin.isPoc ? 0.52 : 0.26}
                        />
                      </g>
                    );
                  })}
                  {overlayConfig.showPoc && footprintData.pocBin && (() => {
                    const yPoc = yForPrice(footprintData.pocBin.midPrice);
                    if (yPoc < 0 || yPoc > projection.plotH) return null;
                    return (
                      <g>
                        <line
                          x1={0}
                          y1={yPoc}
                          x2={projection.plotW}
                          y2={yPoc}
                          stroke="#F59E0B"
                          strokeWidth="0.9"
                          strokeDasharray="4 4"
                          strokeOpacity={0.75}
                        />
                        <text
                          x={Math.max(8, projection.plotW - Math.max(heatmapMaxBarW, footprintMaxBarW) - 6)}
                          y={yPoc - 3}
                          textAnchor="end"
                          fill="#F59E0B"
                          fontSize="7.5"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          POC {formatLwcPrice(footprintData.pocBin.midPrice, priceFormatSpec.precision)}
                        </text>
                      </g>
                    );
                  })()}
                </g>
              )}

              {/* Inducement Background (Fibonacci Retracement / Extensions / OTE / Chart Pattern) */}
              {overlayConfig.showInducement && inducementAnalysis && (
                <g className="pointer-events-none">
                  <InducementBackgroundSvg
                    analysis={inducementAnalysis}
                    layers={overlayConfig.inducementLayers}
                    visibleCount={inducementVisibleCount}
                    xForIdx={(idx) => xForInducementIdx(idx)}
                    yForPrice={yForPrice}
                    plotLeftX={0}
                    plotRightX={projection.plotW}
                    plotTopY={0}
                    plotBottomY={projection.plotH}
                    compactMode={compactMode}
                  />
                </g>
              )}

              {/* 30m Bar-Prediction Shadow Cone & Adaptive Quantum Bands (anchored to live candle close) */}
              {predSnapshot && (overlayConfig.showPredShadow || overlayConfig.showQuantumBands) && (
                <g>
                  <Prediction30mOverlaySvg
                    snapshot={predSnapshot}
                    showShadow={overlayConfig.showPredShadow}
                    showQuantumBands={overlayConfig.showQuantumBands}
                    anchorX={anchorX}
                    projectionEndX={Math.min(projection.plotW - 2, projectionEndX)}
                    yForPrice={yForPrice}
                    plotLeftX={0}
                    plotTopY={0}
                    plotBottomY={projection.plotH}
                    compactMode={compactMode}
                    liveAnchorPrice={liveTickPrice ?? liveBarRef.current?.close ?? null}
                  />
                </g>
              )}

              {/* Inducement Foreground (SMC IDM/SWEEP/BOS/CHoCH, Wicks, RSI-Div/EMA, Double Top/SKS labels) */}
              {overlayConfig.showInducement && inducementAnalysis && (
                <g className="pointer-events-none">
                  <InducementForegroundSvg
                    analysis={inducementAnalysis}
                    layers={overlayConfig.inducementLayers}
                    visibleCount={inducementVisibleCount}
                    xForIdx={(idx) => xForInducementIdx(idx)}
                    yForPrice={yForPrice}
                    plotLeftX={0}
                    plotRightX={projection.plotW}
                    plotTopY={0}
                    plotBottomY={projection.plotH}
                    compactMode={compactMode}
                  />
                </g>
              )}
            </svg>
            {/* Own layer above the pattern labels, so an open trade always stays readable */}
            {!broadcastMode && overlayConfig.showPaperPositionLines && openPaperPositions.length > 0 && (
              <PaperPositionLayer
                positions={openPaperPositions}
                plotW={projection.plotW}
                plotH={projection.plotH}
                containerRef={pane1BoxRef}
                canDrag={!drawing || drawing.tool.startsWith('cursor_')}
                formatPrice={(price) => formatLwcPrice(price, priceFormatSpec.precision)}
                yForPrice={yForPrice}
                priceForY={priceForY}
                onMoveLevel={onMovePositionLevel}
                onCancelOrder={onCancelPositionOrder}
              />
            )}

          </OverlayErrorBoundary>

            {/* Glowing Candle Pattern Overlay (isolated so errors never hide other overlays) */}
            {showPatternGlow && bars.length >= 6 && (
              <OverlayErrorBoundary name="pattern-glow" resetKey={`${symbol}::${timeframe}`}>
                <PatternGlowOverlaySvg
                  sourceBars={bars}
                  displayBars={effectiveBars}
                  inducementAnalysis={inducementAnalysis}
                  inducementStartIndex={inducementStartIndex}
                  plotW={projection.plotW}
                  plotH={projection.plotH}
                  barSpacing={projection.barSpacing}
                  xForGlobalIdx={xForGlobalIdx}
                  yForPrice={yForPrice}
                  showHoverCard={showPatternHoverCard}
                  netScorePct={netScorePct}
                  netScoreNote={netScoreNote}
                  containerRef={pane1BoxRef}
                />
              </OverlayErrorBoundary>
            )}

            {/* Clickable Closed-Loop 3-Bar Breakout Arrow Markers & Detail Popover */}
            {showClosedLoopDots && closedLoopMarkers.length > 0 && onSelectClosedLoopMarker && (
              <OverlayErrorBoundary name="closed-loop-arrows" resetKey={`${symbol}::${timeframe}`}>
                <ClosedLoopMarkerOverlay
                  markers={closedLoopMarkers}
                  bars={bars}
                  plotW={projection.plotW}
                  plotH={projection.plotH}
                  xForGlobalIdx={xForGlobalIdx}
                  yForPrice={yForPrice}
                  selectedMarkerId={selectedClosedLoopMarkerId}
                  onSelectMarker={onSelectClosedLoopMarker}
                  containerRef={pane1BoxRef}
                />
              </OverlayErrorBoundary>
            )}

            {/* Draggable Floating Trade Detail Window (minimal: Trade-ID, Direction, Net PnL) */}
            {!broadcastMode && selectedTrade && onSelectTrade && (
              <OverlayErrorBoundary name="trade-detail" resetKey={`${symbol}::${selectedTrade.id}`}>
                <FloatingTradeDetailWindow
                  trade={selectedTrade}
                  plotW={projection.plotW}
                  plotH={projection.plotH}
                  onClose={() => onSelectTrade(null)}
                />
              </OverlayErrorBoundary>
            )}

            {/* Real Live Tick Pulse positioned precisely on the active candle close coordinate (when 30M shadow is off) */}
            {effectiveDataSource !== 'SYNTHETIC' &&
              !(predSnapshot && overlayConfig.showPredShadow) &&
              projection.livePriceY !== null &&
              projection.livePriceY >= 4 &&
              projection.livePriceY <= projection.plotH - 4 &&
              anchorX >= 4 &&
              anchorX <= projection.plotW - 4 && (
                <div
                  className="absolute z-20 pointer-events-none"
                  style={{
                    transform: `translate3d(${Math.round(anchorX - 5)}px, ${Math.round(projection.livePriceY - 5)}px, 0)`,
                  }}
                >
                  <span className="absolute inset-0 w-2.5 h-2.5 rounded-full bg-[#00E5FF] lwc-live-pulse" />
                  <span className="relative block w-2.5 h-2.5 rounded-full bg-[#00E5FF] shadow-[0_0_8px_rgba(0,229,255,0.85)]" />
                </div>
              )}
          </>
        )}

        {hasValidProjection && (
          <OverlayErrorBoundary name="drawings" resetKey={`${symbol}::${timeframe}`}>
            <ChartDrawingLayer
              {...(drawing ?? READ_ONLY_DRAWING)}
              containerRef={pane1BoxRef}
              symbol={symbol}
              timeframe={timeframe}
              bars={drawingBars}
              stepSec={futureSpace.barStepSec}
              plotW={projection.plotW}
              plotH={projection.plotH}
              xForLogical={xForLogical}
              logicalForX={logicalForX}
              yForPrice={yForPrice}
              priceForY={priceForY}
              formatPrice={(p) => formatLwcPrice(p, priceFormatSpec.precision)}
              onZoomBox={zoomToBox}
            />
          </OverlayErrorBoundary>
        )}

        {/* Visual highlight strip for right-side Orderbook Heatmap / Footprint (100% pan-through; wheel/dblclick handled passively on pane1BoxRef) */}
        {hasValidProjection && hasRightProfileLayer && (
          <div
            ref={heatmapZoneRef}
            className={`absolute top-0 z-20 pointer-events-none transition-colors ${
              isHoveringHeatmap
                ? 'border-l border-[#00E5FF]/45 bg-[#00E5FF]/[0.025]'
                : 'border-l border-transparent'
            }`}
            style={{
              left: Math.max(0, projection.plotW - heatmapZoneW),
              width: heatmapZoneW,
              height: projection.plotH,
            }}
          >
            <div
              data-chart-floating
              onMouseEnter={() => setIsHoveringHeatmap(true)}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              title="Mausrad über Heatmap: größer / kleiner zoomen · Doppelklick: Reset (160%)"
              className={`pointer-events-auto absolute top-1.5 right-1.5 flex flex-col gap-1 px-1.5 py-1 bg-[#07090E]/92 border text-[9px] font-mono tabular-nums transition-opacity ${
                isHoveringHeatmap
                  ? 'opacity-100 border-[#00E5FF]/60 text-[#E6EDF3]'
                  : 'opacity-45 border-[#1B2230] text-[#8B95A5]'
              }`}
            >
              <div className="flex items-center gap-1">
                <span>HM {Math.round(heatmapZoom * 100)}%</span>
                {isHoveringHeatmap && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateHeatmapZoom((prev) => prev - 0.25);
                      }}
                      className="px-1 hover:text-[#00E5FF] cursor-pointer"
                      title="Heatmap verkleinern"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateHeatmapZoom((prev) => prev + 0.25);
                      }}
                      className="px-1 hover:text-[#00E5FF] cursor-pointer"
                      title="Heatmap vergrößern"
                    >
                      +
                    </button>
                  </>
                )}
              </div>
              {isHoveringHeatmap && (
                <div className="space-y-1 pt-1 border-t border-[#1B2230] min-w-[116px]">
                  <label className="flex flex-col gap-0.5 cursor-pointer">
                    <span className="flex items-center justify-between text-[8.5px] text-[#94A3B8]">
                      <span>OB</span>
                      <span className="text-[#00E5FF]">
                        {Math.round(overlayOpacity.heatmapOpacity * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(overlayOpacity.heatmapOpacity * 100)}
                      onChange={(e) =>
                        updateOverlayOpacity({
                          heatmapOpacity: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full h-1 accent-[#00E5FF] bg-[#1B2230] cursor-pointer"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 cursor-pointer">
                    <span className="flex items-center justify-between text-[8.5px] text-[#94A3B8]">
                      <span>FP</span>
                      <span className="text-[#089981]">
                        {Math.round(overlayOpacity.footprintOpacity * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(overlayOpacity.footprintOpacity * 100)}
                      onChange={(e) =>
                        updateOverlayOpacity({
                          footprintOpacity: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full h-1 accent-[#089981] bg-[#1B2230] cursor-pointer"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        )}

        {showCenterQuote && lastBarClose !== null && (
          <div
            data-testid="center-quote"
            className="absolute top-1.5 z-20 -translate-x-1/2 flex items-baseline gap-2 px-2.5 py-0.5 bg-[#07090E]/90 border border-[#1B2230] pointer-events-none font-mono tabular-nums whitespace-nowrap"
            style={{ left: projection.plotW > 0 ? projection.plotW / 2 : '50%' }}
          >
            <span className="text-sm font-semibold text-[#E6EDF3]">{symbol}</span>
            <span className="text-base font-bold text-[#00E5FF]">
              {formatLwcPrice(lastBarClose, priceFormatSpec.precision)}
            </span>
          </div>
        )}

        {/* Collapsible Pionex-Style OHLCV & Engine Legend inside Pane 1 top-left */}
        <div data-chart-floating className="absolute top-1.5 left-2.5 z-20 flex flex-col gap-1 pointer-events-none text-[10px] font-mono tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="text-[#E6EDF3] font-semibold tracking-tight">{symbol}</span>
            <span className="text-[#566173]">·</span>
            <span className="text-[#8B95A5]">{timeframe}</span>
            {priceBasis === 'mark' && (
              <span className="px-1 py-0.2 text-[8px] border border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FBBF24]">
                MARK
              </span>
            )}
            {lastBarClose !== null && (
              <>
                <span className="text-[#566173]">·</span>
                <span className="text-[#00E5FF]">{formatLwcPrice(lastBarClose, priceFormatSpec.precision)}</span>
              </>
            )}
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => setOhlcvLegendCollapsed((v) => !v)}
              title={ohlcvLegendCollapsed ? 'Legende aufklappen' : 'Legende einklappen'}
              className="pointer-events-auto p-0.5 text-[#64748B] hover:text-[#E6EDF3] transition-colors cursor-pointer"
            >
              {ohlcvLegendCollapsed ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronUp className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={handleTogglePatternGlow}
              aria-pressed={showPatternGlow}
              title={
                showPatternGlow
                  ? 'Patterns & Mini-Labels ausblenden (Glow, Kontur, Name & %)'
                  : 'Patterns & Mini-Labels einblenden (Glow, Kontur, Name & %)'
              }
              className={`pointer-events-auto ml-1 px-1.5 py-0.5 border text-[9px] font-mono flex items-center gap-1 transition-colors cursor-pointer ${
                showPatternGlow
                  ? 'border-[#10B981]/60 bg-[#10B981]/15 text-[#6EE7B7]'
                  : 'border-[#1B2230] bg-[#07090E]/70 text-[#64748B] hover:text-[#E6EDF3]'
              }`}
            >
              <Sparkles className="w-2.5 h-2.5" />
              <span>Patterns</span>
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={handleTogglePatternHoverCard}
              aria-pressed={showPatternHoverCard}
              title={
                showPatternHoverCard
                  ? 'Pattern Hover-Infokarte ausblenden'
                  : 'Pattern Hover-Infokarte einblenden'
              }
              className={`pointer-events-auto px-1.5 py-0.5 border text-[9px] font-mono flex items-center gap-1 transition-colors cursor-pointer ${
                !showPatternGlow ? 'opacity-45 ' : ''
              }${
                showPatternHoverCard
                  ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#67E8F9]'
                  : 'border-[#1B2230] bg-[#07090E]/70 text-[#64748B] hover:text-[#E6EDF3]'
              }`}
            >
              <Info className="w-2.5 h-2.5" />
              <span>Info</span>
            </button>
          </div>
          {!ohlcvLegendCollapsed && (paneReadout || bars[bars.length - 1]) && (() => {
            const b = paneReadout ?? bars[bars.length - 1];
            const isUp = b.close >= b.open;
            const deltaPct = b.open > 0 ? ((b.close - b.open) / b.open) * 100 : 0;
            return (
              <div className="flex items-center gap-2 text-[9px] bg-[#07090E]/70 px-1.5 py-0.5 border border-[#1B2230]/70 w-fit">
                <span>
                  <span className="text-[#566173]">O</span>{' '}
                  <span className={isUp ? 'text-[#089981]' : 'text-[#F23645]'}>{formatLwcPrice(b.open, priceFormatSpec.precision)}</span>
                </span>
                <span>
                  <span className="text-[#566173]">H</span>{' '}
                  <span className={isUp ? 'text-[#089981]' : 'text-[#F23645]'}>{formatLwcPrice(b.high, priceFormatSpec.precision)}</span>
                </span>
                <span>
                  <span className="text-[#566173]">L</span>{' '}
                  <span className={isUp ? 'text-[#089981]' : 'text-[#F23645]'}>{formatLwcPrice(b.low, priceFormatSpec.precision)}</span>
                </span>
                <span>
                  <span className="text-[#566173]">C</span>{' '}
                  <span className={isUp ? 'text-[#089981]' : 'text-[#F23645]'}>
                    {formatLwcPrice(b.close, priceFormatSpec.precision)} ({deltaPct >= 0 ? '+' : ''}{deltaPct.toFixed(Math.abs(deltaPct) < 0.1 && deltaPct !== 0 ? 3 : 2)}%)
                  </span>
                </span>
              </div>
            );
          })()}
        </div>

        {/* Smooth animated Inducement Detail Tooltip */}
        <AnimatePresence>
          {hoveredInducement && (
            <motion.div
              key={hoveredInducement.id}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className="absolute top-7 left-2.5 z-30 max-w-[280px] px-2.5 py-1.5 bg-[#0C1017]/95 border border-[#1B2230] text-[10px] font-mono pointer-events-none shadow-lg"
            >
              <div className="flex items-center gap-1.5 text-[#E6EDF3] font-semibold">
                <span className="text-[#F59E0B]">{hoveredInducement.category}</span>
                <span className="text-[#566173]">·</span>
                <span>{hoveredInducement.title}</span>
              </div>
              <div className="mt-0.5 text-[#94A3B8] text-[9px] leading-snug">
                {hoveredInducement.detail}
              </div>
              <div className="mt-1 flex items-center gap-2 text-[9px] tabular-nums text-[#8B95A5]">
                <span>{formatLwcPrice(hoveredInducement.price, priceFormatSpec.precision)}</span>
                <span>·</span>
                <span>{hoveredInducement.status}</span>
                <span>·</span>
                <span
                  className={
                    hoveredInducement.direction === 'BULLISH'
                      ? 'text-[#10B981]'
                      : hoveredInducement.direction === 'BEARISH'
                      ? 'text-[#F23645]'
                      : 'text-[#F59E0B]'
                  }
                >
                  {hoveredInducement.direction}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Slot for floating LiveAnkerInset & Prediction30mFloatingPanel */}
        <div data-chart-floating className="contents">{floatingChildren}</div>
      </div>

      {/* PANE 2: Synchronized Signal & Momentum Oscillator */}
      {showPane2 && (
        <div
          className="relative w-full overflow-hidden border-b border-[#1B2230] bg-[#07090E]"
          style={{ height: heights.p2 }}
        >
          <div
            ref={pane2Ref}
            className="absolute inset-0 w-full h-full"
            data-lwc-pane="oscillator"
          />
          <div className="absolute top-1 left-2.5 z-20 flex items-center gap-2 text-[9px] font-mono tabular-nums">
            <span className="text-[#CBD5E1] font-semibold tracking-wider">
              {oscillatorMode === 'COS_PHI' ? 'COS φ PHASENFAKTOR' : 'RSI (14)'}
            </span>
            <span className={oscStatusColor}>
              {activeOscValue !== null
                ? oscillatorMode === 'COS_PHI'
                  ? `${activeOscValue >= 0 ? '+' : ''}${activeOscValue.toFixed(3)}`
                  : activeOscValue.toFixed(1)
                : '—'}
            </span>
            <span className="text-[#566173]">·</span>
            <span className="text-[#8B95A5]">{oscStatusText}</span>
            {oscillatorMode === 'COS_PHI' && !oscillatorBundle.hasNativeCosPhi && (
              <span className="text-[#64748B]" title="Aus EMA-Divergenz / ATR abgeleitet">
                (EMA-Phase)
              </span>
            )}
            <div className="pointer-events-auto flex items-center border border-[#1B2230] bg-[#090D14] ml-1">
              <button
                type="button"
                onClick={() => onChangeOscillatorMode('RSI_14')}
                className={`px-1.5 py-0.5 text-[9px] transition-colors whitespace-nowrap ${
                  oscillatorMode === 'RSI_14'
                    ? 'bg-[#1E293B] text-[#38BDF8] font-semibold'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                RSI-14
              </button>
              <button
                type="button"
                onClick={() => onChangeOscillatorMode('COS_PHI')}
                className={`px-1.5 py-0.5 text-[9px] transition-colors whitespace-nowrap ${
                  oscillatorMode === 'COS_PHI'
                    ? 'bg-[#1E293B] text-[#A855F7] font-semibold'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                cos φ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PANE 3: Synchronized Equity & Buy-and-Hold Benchmark */}
      {showPane3 && (
        <div
          className="relative w-full overflow-hidden bg-[#07090E]"
          style={{ height: heights.p3 }}
        >
          <div
            ref={pane3Ref}
            className="absolute inset-0 w-full h-full"
            data-lwc-pane="equity"
          />
          <div className="absolute top-1 left-2.5 z-20 flex items-center gap-2 text-[9px] font-mono tabular-nums pointer-events-none">
            <span className="text-[#FBBF24] font-semibold tracking-wider">EQUITY</span>
            <span className="text-[#E6EDF3]">${activeEqValue.toFixed(2)}</span>
            <span className="text-[#566173]">·</span>
            <span
              className={
                equityBundle.totalReturnPct >= 0 ? 'text-[#10B981]' : 'text-[#F23645]'
              }
            >
              {equityBundle.totalReturnPct >= 0 ? '+' : ''}
              {equityBundle.totalReturnPct.toFixed(2)}%
            </span>
            {overlayConfig.showBenchmark && (
              <>
                <span className="text-[#566173]">·</span>
                <span className="text-[#94A3B8]">
                  Benchmark ${activeBmValue.toFixed(2)}
                </span>
              </>
            )}
            <span className="text-[#566173]">·</span>
            <span className="text-[#F23645]">
              Max DD -{equityBundle.maxDrawdownPct.toFixed(2)}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
});
