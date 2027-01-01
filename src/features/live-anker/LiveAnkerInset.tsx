import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  GripHorizontal,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CanonicalMarketKey,
  DataHealth,
  LIVE_ANKER_VISIBLE_CANDLES,
  LIVE_ANKER_ZOOM_STEPS,
  LiveAnkerHostProfile,
  ONE_MINUTE_MS,
  QuantBlockReason,
  buildCanonicalKey,
  formatCountdownMmSs,
  formatLiveAnkerDelta,
  formatLiveAnkerPrice,
  serializeMarketKey,
} from '../../shared/liveAnkerContracts';
import { computeLiveAnkerCandleGeometry } from './liveAnkerChartGeometry';
import { marketDataHub } from '../../shared/marketDataHub';
import {
  loadLiveAnkerPreferences,
  saveLiveAnkerPreferences,
} from './liveAnkerPreferences';

export type LiveAnkerOrderAction = 'buy' | 'sell' | 'reversal';

export interface LiveAnkerOpenPosition {
  pair: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  unrealizedPnl: number;
  qty: number;
}

export interface LiveAnkerOrderRequest {
  action: LiveAnkerOrderAction;
  symbol: string;
  price?: number;
  sizeUsd?: number;
  leverage?: number;
  orderKind?: 'MARKET' | 'LIMIT' | 'STOP';
}

interface PendingAnkerOrder {
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  kind: 'LIMIT' | 'STOP';
  price: number;
  sizeUsd: number;
  leverage: number;
  createdAt: number;
}

interface ActiveDragState {
  mode: 'new' | 'move';
  side: 'buy' | 'sell';
  orderId?: string;
  startClientX: number;
  startClientY: number;
  isDragging: boolean;
  hoverPrice: number | null;
  hoverY: number | null;
  overChart: boolean;
}

export interface LiveAnkerInsetProps {
  symbol: string;
  timeframe: string;
  provider: string;
  hostProfile: LiveAnkerHostProfile;
  parentCandles1m?: readonly {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  }[];
  parentIsSynthetic?: boolean;
  onClose: () => void;
  chartHeightPx: number;
  openPositions?: readonly LiveAnkerOpenPosition[];
  defaultOrderSizeUsd?: number;
  /** Answers false when the order was refused. */
  onExecuteOrder?: (req: LiveAnkerOrderRequest) => Promise<boolean | void> | void;
}

const ORDER_SIZE_PRESETS = [1, 2, 3.5, 10, 25, 50, 100] as const;
const LEVERAGE_OPTIONS = [1, 2, 3, 5, 10, 20, 25, 50, 100] as const;
const LEVERAGE_STORAGE_KEY = 'liveAnker:leverage:v1';

function formatUsdPreset(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(1).replace('.', ',')}`;
}

function loadSavedLeverage(): number {
  if (typeof window === 'undefined') return 1;
  try {
    const raw = Number(window.localStorage.getItem(LEVERAGE_STORAGE_KEY));
    if ((LEVERAGE_OPTIONS as readonly number[]).includes(raw)) return raw;
  } catch {
    // Ignore storage errors
  }
  return 1;
}

const BLOCK_LABELS: Record<QuantBlockReason, string> = {
  NONE: '',
  SYNTHETIC_ORIGIN: 'SYNTHETIC · KEINE PROGNOSE',
  MIXED_ORIGIN: 'MIXED ORIGIN · GESPERRT',
  NOT_READY: 'WARTE AUF 1M-DATEN',
  WARMING_UP: 'WARMUP LÄUFT',
  DATA_STALE: 'VERALTET (STALE)',
  DATA_DELAYED: 'VERZÖGERT (DELAYED)',
  RESYNCING: 'RESYNC LÄUFT',
  INVALID_CANDLES: 'UNGÜLTIGE KERZEN',
};

function normalizeSymKey(raw: string): string {
  return raw.replace(/[/\-_:\s]/g, '').toUpperCase().replace(/^XBT/, 'BTC');
}

function classifyOrderKind(side: 'buy' | 'sell', targetPrice: number, livePrice: number | null): 'LIMIT' | 'STOP' {
  if (livePrice === null || !Number.isFinite(livePrice) || livePrice <= 0) return 'LIMIT';
  if (side === 'buy') return targetPrice <= livePrice ? 'LIMIT' : 'STOP';
  return targetPrice >= livePrice ? 'LIMIT' : 'STOP';
}

/**
 * Isolated 1 Hz countdown component anchored to server clock offset.
 * Re-renders ONLY this span every second — zero re-render of mini-chart or main chart.
 */
const CandleCloseCountdown: React.FC<{
  serverClockOffsetMs: number;
  clockApprox: boolean;
}> = React.memo(({ serverClockOffsetMs, clockApprox }) => {
  const [remainingMs, setRemainingMs] = useState<number>(() => {
    const serverNow = Date.now() + serverClockOffsetMs;
    return ONE_MINUTE_MS - (serverNow % ONE_MINUTE_MS);
  });

  useEffect(() => {
    const tick = () => {
      const serverNow = Date.now() + serverClockOffsetMs;
      setRemainingMs(ONE_MINUTE_MS - (serverNow % ONE_MINUTE_MS));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [serverClockOffsetMs]);

  const urgent = remainingMs <= 10_000;
  return (
    <span
      className={`font-mono tabular-nums text-[11px] font-bold tracking-tight ${
        urgent ? 'text-[#F59E0B]' : 'text-[#00E5FF]'
      }`}
      title={
        clockApprox
          ? 'Countdown basiert auf lokaler Uhrzeit (kein Server-Zeit-Offset)'
          : 'Serverzeit-synchronisierter Countdown bis zum 1m-Kerzenschluss (UTC)'
      }
    >
      {clockApprox ? '≈' : ''}
      {formatCountdownMmSs(remainingMs)}
    </span>
  );
});
CandleCloseCountdown.displayName = 'CandleCloseCountdown';

function resolveBadge(health: DataHealth): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  if (health.origin === 'synthetic') {
    return {
      label: 'SYNTHETIC',
      dotClass: 'bg-[#F23645]',
      badgeClass: 'border-[#F23645]/60 bg-[#F23645]/15 text-[#F23645]',
    };
  }
  if (health.origin === 'mixed') {
    return {
      label: 'MIXED',
      dotClass: 'bg-[#F59E0B]',
      badgeClass: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]',
    };
  }
  if (health.connection === 'offline' || health.connection === 'error') {
    return {
      label: health.connection === 'offline' ? 'OFFLINE' : 'ERROR',
      dotClass: 'bg-[#F23645]',
      badgeClass: 'border-[#F23645]/60 bg-[#F23645]/15 text-[#F23645]',
    };
  }
  if (health.connection === 'resyncing' || health.connection === 'reconnecting') {
    return {
      label: health.connection === 'resyncing' ? 'RESYNC' : 'RETRY',
      dotClass: 'bg-[#F59E0B] animate-pulse',
      badgeClass: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]',
    };
  }
  if (health.freshness === 'stale') {
    return {
      label: 'STALE',
      dotClass: 'bg-[#F23645]',
      badgeClass: 'border-[#F23645]/60 bg-[#F23645]/15 text-[#F23645]',
    };
  }
  if (health.freshness === 'delayed') {
    return {
      label: 'DELAYED',
      dotClass: 'bg-[#F59E0B]',
      badgeClass: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]',
    };
  }
  if (health.sourceTier === 'fallback') {
    return {
      label: 'FALLBACK',
      dotClass: 'bg-[#F59E0B]',
      badgeClass: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]',
    };
  }
  if (health.connection === 'connecting') {
    return {
      label: 'SYNC…',
      dotClass: 'bg-[#00E5FF] animate-pulse',
      badgeClass: 'border-[#00E5FF]/50 bg-[#00E5FF]/10 text-[#00E5FF]',
    };
  }
  if (health.transport === 'poll') {
    return {
      label: 'POLL',
      dotClass: 'bg-[#00E5FF]',
      badgeClass: 'border-[#00E5FF]/50 bg-[#00E5FF]/12 text-[#00E5FF]',
    };
  }
  return {
    label: 'LIVE',
    dotClass: 'bg-[#089981] animate-pulse',
    badgeClass: 'border-[#089981]/55 bg-[#089981]/15 text-[#10B981]',
  };
}

function formatAgeLabel(ageMs: number | null): string {
  if (ageMs === null || !Number.isFinite(ageMs)) return '—';
  if (ageMs < 1000) return `${Math.round(ageMs)}ms`;
  return `${(ageMs / 1000).toFixed(1)}s`;
}

export const LiveAnkerInset: React.FC<LiveAnkerInsetProps> = ({
  symbol,
  timeframe,
  provider,
  hostProfile,
  parentCandles1m,
  parentIsSynthetic = false,
  onClose,
  chartHeightPx,
  openPositions = [],
  defaultOrderSizeUsd = 50,
  onExecuteOrder,
}) => {
  const gradId = useId().replace(/:/g, '');
  const subIdRef = useRef<string>(`la_${Math.random().toString(36).slice(2, 9)}`);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const isLivestream = hostProfile === 'LIVESTREAM';

  const [prefs, setPrefs] = useState(() => loadLiveAnkerPreferences());
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [orderSizeUsd, setOrderSizeUsd] = useState<number>(() =>
    Number.isFinite(defaultOrderSizeUsd) && defaultOrderSizeUsd >= 1 && defaultOrderSizeUsd <= 100
      ? Number(defaultOrderSizeUsd)
      : 10
  );
  const [leverage, setLeverage] = useState<number>(() => loadSavedLeverage());
  const handleLeverageChange = useCallback((nextLev: number) => {
    setLeverage(nextLev);
    try {
      window.localStorage.setItem(LEVERAGE_STORAGE_KEY, String(nextLev));
    } catch {
      // Ignore storage errors
    }
  }, []);
  const [pendingOrders, setPendingOrders] = useState<PendingAnkerOrder[]>([]);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<{ text: string; tone: 'bull' | 'bear' | 'info' } | null>(null);
  const triggeredIdsRef = useRef<Set<string>>(new Set());

  const showFeedback = useCallback((text: string, tone: 'bull' | 'bear' | 'info' = 'info') => {
    setOrderFeedback({ text, tone });
  }, []);

  useEffect(() => {
    if (!orderFeedback) return;
    const id = window.setTimeout(() => setOrderFeedback(null), 2600);
    return () => window.clearTimeout(id);
  }, [orderFeedback]);

  const marketKey: CanonicalMarketKey = useMemo(
    () => buildCanonicalKey(symbol, 'CASCADE', 'trade'),
    [symbol]
  );
  const keyString = serializeMarketKey(marketKey);

  const updatePrefs = useCallback((patch: Partial<typeof prefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveLiveAnkerPreferences(next);
      return next;
    });
  }, []);

  const getSnapshot = useCallback(
    () => marketDataHub.getSnapshot(marketKey, prefs.horizon),
    [marketKey, prefs.horizon]
  );

  // Subscribe cleanly via useSyncExternalStore to the singleton Shared Market Data Hub
  const snapshot = useSyncExternalStore(
    useCallback(
      (onStoreChange: () => void) => {
        const unsub = marketDataHub.acquire(
          marketKey,
          subIdRef.current,
          hostProfile,
          prefs.horizon,
          onStoreChange
        );
        if (timeframe === '1m' && parentCandles1m && parentCandles1m.length >= 10) {
          marketDataHub.seedFromParent1m(marketKey, parentCandles1m, provider, parentIsSynthetic);
        }
        return unsub;
      },
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [keyString, hostProfile]
    ),
    getSnapshot,
    getSnapshot
  );

  useEffect(() => {
    marketDataHub.setHorizon(marketKey, prefs.horizon);
  }, [marketKey, prefs.horizon]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (dragState) {
        setDragState(null);
        return;
      }
      onClose();
    }
  };

  const stopBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const { health, price, quant, candles } = snapshot;
  const badge = resolveBadge(health);

  const requestedCandles = Math.max(5, Math.min(240, prefs.visibleCandles || LIVE_ANKER_VISIBLE_CANDLES));
  const maxAvailableCandles = Math.max(LIVE_ANKER_VISIBLE_CANDLES, Math.min(240, candles.length));

  const visibleCandles = useMemo(() => {
    const sliced = candles.slice(-requestedCandles);
    if (sliced.length === 0) return sliced;
    const live = price.lastPrice;
    if (live === null || !Number.isFinite(live) || live <= 0) return sliced;
    // Keep forming tail candle synchronized with the latest tick immediately
    const last = sliced[sliced.length - 1];
    if (last.close === live && live <= last.high && live >= last.low) return sliced;
    const next = sliced.slice();
    next[next.length - 1] = {
      ...last,
      close: live,
      high: Math.max(last.high, live),
      low: Math.min(last.low, live),
    };
    return next;
  }, [candles, requestedCandles, price.lastPrice]);

  const symbolNorm = normalizeSymKey(symbol);
  const symbolPendingOrders = useMemo(
    () => pendingOrders.filter((o) => normalizeSymKey(o.symbol) === symbolNorm),
    [pendingOrders, symbolNorm]
  );
  const activePosition = useMemo(
    () => openPositions.find((p) => normalizeSymKey(p.pair) === symbolNorm) ?? null,
    [openPositions, symbolNorm]
  );

  const isMini = prefs.sizeMode === 'mini' || chartHeightPx < 250;
  const svgW = isMini ? 248 : 312;
  const svgH = isMini ? 98 : isLivestream ? 128 : 162;

  const extraScalePrices = useMemo(() => {
    const arr: number[] = [];
    if (price.lastPrice !== null && Number.isFinite(price.lastPrice)) arr.push(price.lastPrice);
    if (activePosition?.entryPrice) arr.push(activePosition.entryPrice);
    for (const o of symbolPendingOrders) arr.push(o.price);
    return arr;
  }, [price.lastPrice, activePosition, symbolPendingOrders]);

  const chartGeometry = useMemo(
    () => computeLiveAnkerCandleGeometry(visibleCandles, svgW, svgH, extraScalePrices),
    [visibleCandles, svgW, svgH, extraScalePrices]
  );

  const stepZoom = useCallback(
    (direction: 'in' | 'out') => {
      const steps = LIVE_ANKER_ZOOM_STEPS;
      const current = requestedCandles;
      if (direction === 'out') {
        const next = steps.find((s) => s > current) ?? steps[steps.length - 1];
        updatePrefs({ visibleCandles: Math.min(240, next) });
      } else {
        const rev = [...steps].reverse();
        const next = rev.find((s) => s < current) ?? steps[0];
        updatePrefs({ visibleCandles: Math.max(5, next) });
      }
    },
    [requestedCandles, updatePrefs]
  );

  const fireOrder = useCallback(
    async (req: LiveAnkerOrderRequest, successLabel: string, tone: 'bull' | 'bear' | 'info') => {
      if (!onExecuteOrder || orderBusy) return;
      setOrderBusy(true);
      try {
        if ((await onExecuteOrder(req)) === false) showFeedback('Order abgelehnt', 'bear');
        else showFeedback(successLabel, tone);
      } catch {
        showFeedback('Order fehlgeschlagen', 'bear');
      } finally {
        setOrderBusy(false);
      }
    },
    [onExecuteOrder, orderBusy, showFeedback]
  );

  // Auto-trigger pending drag-and-drop Limit/Stop orders when live price touches them
  useEffect(() => {
    const live = price.lastPrice;
    if (live === null || !Number.isFinite(live) || live <= 0 || !onExecuteOrder) return;
    if (symbolPendingOrders.length === 0) return;

    const triggered = symbolPendingOrders.filter((o) => {
      if (triggeredIdsRef.current.has(o.id)) return false;
      if (o.side === 'buy') {
        return o.kind === 'LIMIT' ? live <= o.price : live >= o.price;
      }
      return o.kind === 'LIMIT' ? live >= o.price : live <= o.price;
    });

    if (triggered.length === 0) return;

    for (const o of triggered) {
      triggeredIdsRef.current.add(o.id);
      setPendingOrders((prev) => prev.filter((item) => item.id !== o.id));
      void fireOrder(
        {
          action: o.side,
          symbol: o.symbol,
          price: live,
          sizeUsd: o.sizeUsd,
          leverage: o.leverage,
          orderKind: o.kind,
        },
        `${o.side.toUpperCase()} ${o.kind}${o.leverage > 1 ? ` ${o.leverage}x` : ''} @ ${formatLiveAnkerPrice(live)}`,
        o.side === 'buy' ? 'bull' : 'bear'
      );
    }
  }, [price.lastPrice, symbolPendingOrders, onExecuteOrder, fireOrder]);

  // Convert pointer clientY into SVG Y + exact price inside Live-Anker chart
  const mapClientToChartPrice = useCallback(
    (clientX: number, clientY: number): { overChart: boolean; y: number; price: number } | null => {
      const svg = svgRef.current;
      if (!svg || !chartGeometry) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const overChart =
        clientX >= rect.left - 18 &&
        clientX <= rect.right + 18 &&
        clientY >= rect.top - 12 &&
        clientY <= rect.bottom + 12;
      const svgY = ((clientY - rect.top) / rect.height) * svgH;
      const clampedY = Math.max(chartGeometry.padY, Math.min(svgH - chartGeometry.padY, svgY));
      const mappedPrice = chartGeometry.fromY(clampedY);
      return { overChart, y: clampedY, price: mappedPrice };
    },
    [chartGeometry, svgH]
  );

  // Global window pointer listeners while dragging a BUY/SELL order onto or inside the mini-chart
  useEffect(() => {
    if (!dragState) return;

    const handleMove = (ev: PointerEvent) => {
      const dist = Math.hypot(ev.clientX - dragState.startClientX, ev.clientY - dragState.startClientY);
      const isDragging = dragState.isDragging || dist >= 6;
      const mapped = mapClientToChartPrice(ev.clientX, ev.clientY);
      setDragState((prev) =>
        prev
          ? {
              ...prev,
              isDragging,
              overChart: Boolean(mapped?.overChart),
              hoverY: mapped ? mapped.y : prev.hoverY,
              hoverPrice: mapped ? mapped.price : prev.hoverPrice,
            }
          : null
      );
    };

    const handleUp = (ev: PointerEvent) => {
      const mapped = mapClientToChartPrice(ev.clientX, ev.clientY);
      const dist = Math.hypot(ev.clientX - dragState.startClientX, ev.clientY - dragState.startClientY);
      const wasDrag = dragState.isDragging || dist >= 6;
      const liveP = price.lastPrice ?? visibleCandles[visibleCandles.length - 1]?.close ?? null;

      if (dragState.mode === 'new') {
        if (wasDrag && mapped?.overChart && Number.isFinite(mapped.price) && mapped.price > 0) {
          const kind = classifyOrderKind(dragState.side, mapped.price, liveP);
          const id = `la_ord_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          setPendingOrders((prev) => [
            ...prev,
            {
              id,
              symbol,
              side: dragState.side,
              kind,
              price: mapped.price,
              sizeUsd: orderSizeUsd,
              leverage,
              createdAt: Date.now(),
            },
          ]);
          showFeedback(
            `${dragState.side.toUpperCase()} ${kind}${leverage > 1 ? ` ${leverage}x` : ''} @ ${formatLiveAnkerPrice(mapped.price)}`,
            dragState.side === 'buy' ? 'bull' : 'bear'
          );
        } else if (!wasDrag) {
          // Simple click on BUY / SELL button executes immediate Market Paper Order
          void fireOrder(
            {
              action: dragState.side,
              symbol,
              price: liveP ?? undefined,
              sizeUsd: orderSizeUsd,
              leverage,
              orderKind: 'MARKET',
            },
            `${dragState.side.toUpperCase()} MARKET · ${formatUsdPreset(orderSizeUsd)}${leverage > 1 ? ` × ${leverage}x` : ''}`,
            dragState.side === 'buy' ? 'bull' : 'bear'
          );
        }
      } else if (dragState.mode === 'move' && dragState.orderId && mapped?.overChart) {
        const nextPrice = mapped.price;
        const kind = classifyOrderKind(dragState.side, nextPrice, liveP);
        setPendingOrders((prev) =>
          prev.map((o) => (o.id === dragState.orderId ? { ...o, price: nextPrice, kind } : o))
        );
        showFeedback(
          `${dragState.side.toUpperCase()} ${kind} → ${formatLiveAnkerPrice(nextPrice)}`,
          dragState.side === 'buy' ? 'bull' : 'bear'
        );
      }

      setDragState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [dragState, mapClientToChartPrice, price.lastPrice, visibleCandles, symbol, orderSizeUsd, leverage, fireOrder, showFeedback]);

  const startButtonDragOrClick = (side: 'buy' | 'sell') => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || orderBusy) return;
    e.stopPropagation();
    e.preventDefault();
    setDragState({
      mode: 'new',
      side,
      startClientX: e.clientX,
      startClientY: e.clientY,
      isDragging: false,
      hoverPrice: null,
      hoverY: null,
      overChart: false,
    });
  };

  const startExistingOrderDrag = (order: PendingAnkerOrder) => (e: React.PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const mapped = mapClientToChartPrice(e.clientX, e.clientY);
    setDragState({
      mode: 'move',
      side: order.side,
      orderId: order.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      isDragging: true,
      hoverPrice: mapped?.price ?? order.price,
      hoverY: mapped?.y ?? (chartGeometry ? chartGeometry.toY(order.price) : null),
      overChart: true,
    });
  };

  const handleReversalClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const liveP = price.lastPrice ?? visibleCandles[visibleCandles.length - 1]?.close ?? undefined;
    void fireOrder(
      {
        action: 'reversal',
        symbol,
        price: liveP,
        sizeUsd: orderSizeUsd,
        leverage,
        orderKind: 'MARKET',
      },
      activePosition
        ? `REVERSAL (${activePosition.side === 'LONG' ? 'LONG → SHORT' : 'SHORT → LONG'})`
        : 'REVERSAL AUSGEFÜHRT',
      'info'
    );
  };

  const deltaColor =
    price.openToLiveDelta === null
      ? 'text-[#8B95A5]'
      : price.openToLiveDelta > 0
      ? 'text-[#10B981]'
      : price.openToLiveDelta < 0
      ? 'text-[#F23645]'
      : 'text-[#8B95A5]';

  const biasScore = quant.bias?.score ?? null;
  const biasNeedlePct = biasScore !== null ? ((biasScore + 1) / 2) * 100 : 50;
  const biasPositive = (biasScore ?? 0) >= 0;

  const handleCopyDiagnostics = async () => {
    try {
      const json = marketDataHub.getDiagnosticsJson(marketKey);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
      }
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const canZoomIn = requestedCandles > LIVE_ANKER_ZOOM_STEPS[0];
  const canZoomOut = requestedCandles < LIVE_ANKER_ZOOM_STEPS[LIVE_ANKER_ZOOM_STEPS.length - 1];
  const canTrade = !isLivestream && Boolean(onExecuteOrder);
  const liveRefPrice = price.lastPrice ?? visibleCandles[visibleCandles.length - 1]?.close ?? null;

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={`Live Anker 1m ${symbol}`}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onMouseDown={stopBubble}
      onMouseMove={stopBubble}
      onWheel={stopBubble}
      onTouchStart={stopBubble}
      onDoubleClick={stopBubble}
      className={`absolute top-2.5 right-[104px] z-30 select-none bg-[#0B1018]/95 backdrop-blur-sm border border-[#1E2A3A] shadow-[0_12px_36px_rgba(0,0,0,0.58)] flex flex-col focus:outline-none focus:border-[#00E5FF]/60 ${
        isMini ? 'w-[266px]' : 'w-[330px]'
      }`}
    >
      {/* Top cyan highlight rule */}
      <div className="h-[1px] w-full bg-gradient-to-r from-[#00E5FF]/70 via-[#089981]/50 to-transparent" />

      {/* 1. Header Bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 border-b border-[#1B2230]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-[3px] h-3.5 bg-[#00E5FF] shrink-0" />
          <span className="text-[11px] font-bold tracking-wider text-[#E6EDF3] whitespace-nowrap">
            LIVE ANKER · 1M
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 border text-[9px] font-mono font-bold uppercase tracking-wide ${badge.badgeClass}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${badge.dotClass}`} />
            {badge.label}
          </span>
          <CandleCloseCountdown
            serverClockOffsetMs={health.serverClockOffsetMs}
            clockApprox={health.clockApprox}
          />
          {!isLivestream && (
            <button
              type="button"
              onClick={() => updatePrefs({ sizeMode: isMini ? 'full' : 'mini' })}
              title={isMini ? 'Vollansicht öffnen' : 'Kompakt-Modus'}
              className="p-0.5 text-[#566173] hover:text-[#E6EDF3] transition-colors"
            >
              {isMini ? <Maximize2 className="w-3 h-3" /> : <Minimize2 className="w-3 h-3" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Live Anker schließen"
            title="Live Anker schließen (Esc)"
            className="p-0.5 text-[#566173] hover:text-[#E6EDF3] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 2. Live Price & Open-to-Live Delta Strip */}
      <div className="px-2.5 pt-2 pb-1.5 flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[19px] leading-none font-bold font-mono tabular-nums text-[#E6EDF3] tracking-tight">
            {formatLiveAnkerPrice(price.lastPrice)}
          </span>
          <span className={`text-[10px] font-mono tabular-nums font-semibold whitespace-nowrap ${deltaColor}`}>
            {formatLiveAnkerDelta(price.openToLiveDelta, price.lastPrice)}
            {price.openToLiveDeltaPct !== null && (
              <>
                {' '}({price.openToLiveDeltaPct >= 0 ? '+' : ''}
                {price.openToLiveDeltaPct.toFixed(2)}%)
              </>
            )}
          </span>
        </div>
        {!isMini && (
          <span
            className="text-[9px] font-mono text-[#8B95A5] uppercase truncate max-w-[96px]"
            title={`Symbol: ${symbol} · Quelle: ${health.providerId || '—'}`}
          >
            {symbol}
          </span>
        )}
      </div>

      {/* Honest Data-Guard / Warning Banner */}
      {quant.blockedReason !== 'NONE' && (
        <div
          className={`mx-2.5 mb-1.5 px-2 py-1 border text-[9px] font-mono flex items-center justify-between gap-1.5 ${
            quant.blockedReason === 'SYNTHETIC_ORIGIN' ||
            quant.blockedReason === 'DATA_STALE' ||
            quant.blockedReason === 'INVALID_CANDLES'
              ? 'border-[#F23645]/60 bg-[#F23645]/12 text-[#FCA5A5]'
              : 'border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#FCD34D]'
          }`}
        >
          <div className="flex items-center gap-1 min-w-0">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            <span className="truncate font-bold">
              {quant.blockedReason === 'WARMING_UP'
                ? `WARMUP ${quant.warmupClosedCount} / 35 CLOSED`
                : BLOCK_LABELS[quant.blockedReason]}
            </span>
          </div>
          {!isLivestream && (
            <button
              type="button"
              onClick={() => marketDataHub.requestResync(marketKey)}
              className="underline hover:text-white shrink-0 uppercase font-bold"
            >
              Resync
            </button>
          )}
        </div>
      )}

      {/* 3. Interactive Zoomable 1m Candlestick Chart + Drag-and-Drop Order Drop Zone */}
      <div
        className={`mx-2.5 bg-[#07090E]/90 border p-1.5 transition-colors ${
          dragState?.overChart
            ? dragState.side === 'buy'
              ? 'border-[#10B981] shadow-[0_0_12px_rgba(16,185,129,0.22)]'
              : 'border-[#F23645] shadow-[0_0_12px_rgba(242,54,69,0.22)]'
            : 'border-[#1B2230]'
        }`}
      >
        <div className="flex items-center justify-between text-[8px] font-mono uppercase tracking-wider text-[#566173] px-0.5 pb-1 gap-1">
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-[#8B95A5] font-semibold tabular-nums">
              {visibleCandles.length}M
            </span>
            {!isLivestream && (
              <div className="inline-flex items-center border border-[#1E2A3A] bg-[#0B1018]">
                <button
                  type="button"
                  disabled={!canZoomIn}
                  onClick={() => stepZoom('in')}
                  title="Reinzoomen (feine Schritte bis 5 Kerzen)"
                  aria-label="Live-Anker reinzoomen"
                  className="px-1.5 py-0.5 text-[#8B95A5] hover:text-[#00E5FF] hover:bg-[#00E5FF]/10 disabled:opacity-30 transition-colors cursor-pointer"
                >
                  <ZoomIn className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={!canZoomOut}
                  onClick={() => stepZoom('out')}
                  title={`Rauszoomen (feine Schritte bis ${maxAvailableCandles} Kerzen)`}
                  aria-label="Live-Anker rauszoomen"
                  className="px-1.5 py-0.5 border-l border-[#1E2A3A] text-[#8B95A5] hover:text-[#00E5FF] hover:bg-[#00E5FF]/10 disabled:opacity-30 transition-colors cursor-pointer"
                >
                  <ZoomOut className="w-3 h-3" />
                </button>
                {requestedCandles !== LIVE_ANKER_VISIBLE_CANDLES && (
                  <button
                    type="button"
                    onClick={() => updatePrefs({ visibleCandles: LIVE_ANKER_VISIBLE_CANDLES })}
                    title="Zurück auf 20 Kerzen"
                    className="px-1.5 py-0.5 border-l border-[#1E2A3A] text-[8px] text-[#00E5FF] hover:bg-[#00E5FF]/10 cursor-pointer"
                  >
                    20
                  </button>
                )}
              </div>
            )}
          </div>
          <span className="text-[#8B95A5] truncate">
            {dragState?.overChart && dragState.hoverPrice
              ? `DROP ${dragState.side.toUpperCase()} @ ${formatLiveAnkerPrice(dragState.hoverPrice)}`
              : chartGeometry
              ? `${formatLiveAnkerPrice(chartGeometry.minP)} – ${formatLiveAnkerPrice(chartGeometry.maxP)}`
              : '1M ZOOM'}
          </span>
        </div>

        {visibleCandles.length === 0 || !chartGeometry ? (
          <div
            style={{ height: svgH }}
            className="flex flex-col items-center justify-center gap-1 text-[10px] font-mono text-[#8B95A5]"
          >
            {health.lastError ? (
              <>
                <span className="text-[#F23645] text-center px-2 truncate max-w-full">
                  {health.lastError}
                </span>
                <button
                  type="button"
                  onClick={() => marketDataHub.requestResync(marketKey)}
                  className="px-2 py-0.5 border border-[#00E5FF]/50 text-[#00E5FF] flex items-center gap-1"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  Retry
                </button>
              </>
            ) : (
              <span className="animate-pulse">Lade 1m-Kerzen für {symbol}…</span>
            )}
          </div>
        ) : (
          <svg
            ref={svgRef}
            width="100%"
            viewBox={`0 0 ${svgW} ${svgH}`}
            className={`block overflow-visible ${dragState?.isDragging ? 'cursor-ns-resize' : 'cursor-crosshair'}`}
            role="img"
            aria-label={`1-Minuten Kerzenchart der letzten ${visibleCandles.length} Kerzen für ${symbol}`}
          >
            <defs>
              <linearGradient id={`la-live-${gradId}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.15" />
                <stop offset="100%" stopColor="#00E5FF" stopOpacity="0.75" />
              </linearGradient>
            </defs>

            {/* Subtle horizontal reference gridlines */}
            <line
              x1={chartGeometry.padLeft}
              y1={svgH * 0.25}
              x2={svgW - chartGeometry.padRight}
              y2={svgH * 0.25}
              stroke="#1B2230"
              strokeWidth="0.6"
            />
            <line
              x1={chartGeometry.padLeft}
              y1={svgH * 0.5}
              x2={svgW - chartGeometry.padRight}
              y2={svgH * 0.5}
              stroke="#1B2230"
              strokeWidth="0.6"
            />
            <line
              x1={chartGeometry.padLeft}
              y1={svgH * 0.75}
              x2={svgW - chartGeometry.padRight}
              y2={svgH * 0.75}
              stroke="#1B2230"
              strokeWidth="0.6"
            />

            {/* Gap markers */}
            {quant.gapIndices.map((idx) => {
              if (idx < 0 || idx >= visibleCandles.length) return null;
              const gx = chartGeometry.padLeft + idx * chartGeometry.stepX;
              return (
                <line
                  key={`gap-${idx}`}
                  x1={gx}
                  y1={chartGeometry.padY}
                  x2={gx}
                  y2={svgH - chartGeometry.padY}
                  stroke="#F59E0B"
                  strokeWidth="0.8"
                  strokeDasharray="2 2"
                  opacity="0.55"
                />
              );
            })}

            {/* Canonical 1m candles (5..240 zoomed) */}
            {visibleCandles.map((c, idx) => {
              const cx = chartGeometry.candleCenterX(idx);
              const isBull = c.close >= c.open;
              const color = isBull ? '#089981' : '#F23645';
              const yHigh = chartGeometry.toY(c.high);
              const yLow = chartGeometry.toY(c.low);
              const yOpen = chartGeometry.toY(c.open);
              const yClose = chartGeometry.toY(c.close);
              const bodyTop = Math.min(yOpen, yClose);
              const bodyH = Math.max(1.4, Math.abs(yClose - yOpen));
              const isForming = idx === visibleCandles.length - 1 || !c.isFinal;

              return (
                <g key={c.openTimeMs} opacity={isForming ? 0.96 : 1}>
                  <line
                    x1={cx}
                    y1={yHigh}
                    x2={cx}
                    y2={yLow}
                    stroke={color}
                    strokeWidth={visibleCandles.length > 120 ? '0.65' : visibleCandles.length > 60 ? '0.9' : '1.25'}
                  />
                  <rect
                    x={cx - chartGeometry.bodyW / 2}
                    y={bodyTop}
                    width={chartGeometry.bodyW}
                    height={bodyH}
                    fill={color}
                    stroke={isForming ? '#00E5FF' : 'none'}
                    strokeWidth={isForming ? 0.75 : 0}
                  />
                </g>
              );
            })}

            {/* Active Open Position Entry Line */}
            {activePosition &&
              Number.isFinite(activePosition.entryPrice) &&
              activePosition.entryPrice >= chartGeometry.minP &&
              activePosition.entryPrice <= chartGeometry.maxP && (() => {
                const yPos = chartGeometry.toY(activePosition.entryPrice);
                const posColor = activePosition.side === 'LONG' ? '#10B981' : '#F23645';
                return (
                  <g>
                    <line
                      x1={chartGeometry.padLeft}
                      y1={yPos}
                      x2={svgW - chartGeometry.padRight}
                      y2={yPos}
                      stroke={posColor}
                      strokeWidth="1"
                      strokeDasharray="4 2"
                    />
                    <rect
                      x={chartGeometry.padLeft + 2}
                      y={Math.max(chartGeometry.padY, yPos - 10)}
                      width={58}
                      height={10}
                      rx={1.5}
                      fill={posColor}
                      fillOpacity={0.9}
                    />
                    <text
                      x={chartGeometry.padLeft + 5}
                      y={Math.max(chartGeometry.padY + 7.5, yPos - 2.5)}
                      fill="#07090E"
                      fontSize="6.8"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      POS {activePosition.side}
                    </text>
                  </g>
                );
              })()}

            {/* Draggable Pending Buy / Sell Limit & Stop Orders */}
            {symbolPendingOrders.map((order) => {
              const isBeingMoved = dragState?.mode === 'move' && dragState.orderId === order.id;
              const displayPrice = isBeingMoved && dragState.hoverPrice ? dragState.hoverPrice : order.price;
              const yOrd = Math.max(
                chartGeometry.padY + 2,
                Math.min(svgH - chartGeometry.padY - 2, chartGeometry.toY(displayPrice))
              );
              const color = order.side === 'buy' ? '#10B981' : '#F23645';
              const tagText = `${order.side === 'buy' ? 'BUY' : 'SELL'} ${order.kind}`;
              const tagW = 54;
              const pillY = Math.max(chartGeometry.padY, Math.min(svgH - chartGeometry.padY - 11, yOrd - 5.5));
              return (
                <g
                  key={order.id}
                  onPointerDown={startExistingOrderDrag(order)}
                  className="cursor-ns-resize"
                >
                  {/* Wide invisible hit target for easy dragging */}
                  <line
                    x1={chartGeometry.padLeft}
                    y1={yOrd}
                    x2={svgW - chartGeometry.padRight}
                    y2={yOrd}
                    stroke="transparent"
                    strokeWidth="10"
                  />
                  <line
                    x1={chartGeometry.padLeft}
                    y1={yOrd}
                    x2={svgW - chartGeometry.padRight}
                    y2={yOrd}
                    stroke={color}
                    strokeWidth={isBeingMoved ? '1.6' : '1.15'}
                    strokeDasharray="3 2"
                  />
                  <rect
                    x={chartGeometry.padLeft + 2}
                    y={pillY}
                    width={tagW}
                    height={11}
                    rx={1.5}
                    fill="#07090E"
                    stroke={color}
                    strokeWidth="0.9"
                  />
                  <text
                    x={chartGeometry.padLeft + 5}
                    y={pillY + 8}
                    fill={color}
                    fontSize="6.8"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {tagText}
                  </text>
                  {/* Cancel X badge */}
                  <g
                    className="cursor-pointer"
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      ev.preventDefault();
                      setPendingOrders((prev) => prev.filter((item) => item.id !== order.id));
                      showFeedback(`${tagText} storniert`, 'info');
                    }}
                  >
                    <rect
                      x={chartGeometry.padLeft + tagW + 4}
                      y={pillY}
                      width={11}
                      height={11}
                      rx={1.5}
                      fill="#131924"
                      stroke={color}
                      strokeOpacity={0.7}
                      strokeWidth="0.8"
                    />
                    <text
                      x={chartGeometry.padLeft + tagW + 9.5}
                      y={pillY + 8.2}
                      textAnchor="middle"
                      fill="#E6EDF3"
                      fontSize="7.5"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      ×
                    </text>
                  </g>
                  <text
                    x={svgW - 4}
                    y={pillY + 8}
                    textAnchor="end"
                    fill={color}
                    fontSize="7.5"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {formatLiveAnkerPrice(displayPrice)}
                  </text>
                </g>
              );
            })}

            {/* Live Drag Preview Line while dragging a new BUY or SELL button over the chart */}
            {dragState?.mode === 'new' &&
              dragState.isDragging &&
              dragState.overChart &&
              dragState.hoverY !== null &&
              dragState.hoverPrice !== null && (() => {
                const yDrag = dragState.hoverY;
                const dragColor = dragState.side === 'buy' ? '#10B981' : '#F23645';
                const kind = classifyOrderKind(dragState.side, dragState.hoverPrice, liveRefPrice);
                const pctDiff =
                  liveRefPrice && liveRefPrice > 0
                    ? ((dragState.hoverPrice - liveRefPrice) / liveRefPrice) * 100
                    : 0;
                const pillY = Math.max(chartGeometry.padY, Math.min(svgH - chartGeometry.padY - 12, yDrag - 6));
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={chartGeometry.padLeft}
                      y1={yDrag}
                      x2={svgW - chartGeometry.padRight}
                      y2={yDrag}
                      stroke={dragColor}
                      strokeWidth="1.6"
                      strokeDasharray="4 2"
                    />
                    <rect
                      x={chartGeometry.padLeft + 2}
                      y={pillY}
                      width={96}
                      height={12}
                      rx={2}
                      fill={dragColor}
                    />
                    <text
                      x={chartGeometry.padLeft + 6}
                      y={pillY + 8.7}
                      fill="#07090E"
                      fontSize="7"
                      fontWeight="800"
                      fontFamily="monospace"
                    >
                      {dragState.side.toUpperCase()} {kind} ({pctDiff >= 0 ? '+' : ''}
                      {pctDiff.toFixed(2)}%)
                    </text>
                    <text
                      x={svgW - 4}
                      y={pillY + 8.7}
                      textAnchor="end"
                      fill={dragColor}
                      fontSize="8"
                      fontWeight="800"
                      fontFamily="monospace"
                    >
                      {formatLiveAnkerPrice(dragState.hoverPrice)}
                    </text>
                  </g>
                );
              })()}

            {/* Live Price Line & Scale Labels */}
            {(() => {
              const last = visibleCandles[visibleCandles.length - 1];
              const lastPrice = price.lastPrice ?? last.close;
              const yLast = chartGeometry.toY(lastPrice);
              const yHigh = chartGeometry.toY(chartGeometry.maxP);
              const yLow = chartGeometry.toY(chartGeometry.minP);
              const lastCx = chartGeometry.candleCenterX(visibleCandles.length - 1);
              return (
                <g className="pointer-events-none">
                  <line
                    x1={chartGeometry.padLeft}
                    y1={yLast}
                    x2={svgW - chartGeometry.padRight}
                    y2={yLast}
                    stroke={`url(#la-live-${gradId})`}
                    strokeWidth="0.95"
                    strokeDasharray="2 2"
                  />
                  <circle cx={lastCx} cy={yLast} r={2.3} fill="#00E5FF" />
                  <text
                    x={svgW - 4}
                    y={Math.max(chartGeometry.padY + 7, yHigh + 8)}
                    textAnchor="end"
                    fill="#8B95A5"
                    fontSize="7.5"
                    fontFamily="monospace"
                  >
                    {formatLiveAnkerPrice(chartGeometry.maxP)}
                  </text>
                  <text
                    x={svgW - 4}
                    y={Math.min(svgH - 3, yLow - 2)}
                    textAnchor="end"
                    fill="#8B95A5"
                    fontSize="7.5"
                    fontFamily="monospace"
                  >
                    {formatLiveAnkerPrice(chartGeometry.minP)}
                  </text>
                  <text
                    x={svgW - 4}
                    y={Math.max(chartGeometry.padY + 8, Math.min(svgH - 4, yLast + 3))}
                    textAnchor="end"
                    fill="#00E5FF"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    {formatLiveAnkerPrice(lastPrice)}
                  </text>
                </g>
              );
            })()}
          </svg>
        )}

        {!isMini && !isLivestream && (
          <div className="flex items-center justify-between pt-1 mt-0.5 border-t border-[#1B2230]/70">
            <span className="text-[8px] font-mono text-[#566173] uppercase">
              {quant.atrPct !== null
                ? `ATR ${quant.atrPct.toFixed(3)}% · ${quant.regime.replace('_', ' ')}`
                : `WARMUP ${quant.warmupClosedCount}/${quant.warmupTargetCount}`}
            </span>
            <span className="text-[8px] font-mono text-[#566173] uppercase">
              {visibleCandles.length} × 1m · + / − Zoom
            </span>
          </div>
        )}
      </div>

      {/* 4. Directional Bias Track (-1.00 .. 0.00 .. +1.00) */}
      <div className="px-2.5 pt-2 pb-1.5 space-y-1">
        <div className="flex items-center justify-between">
          <button
            type="button"
            disabled={isLivestream}
            onClick={() => updatePrefs({ showFactorDetails: !prefs.showFactorDetails })}
            className="flex items-center gap-1 text-[9px] font-mono font-bold tracking-wider text-[#8B95A5] uppercase hover:text-[#E6EDF3] disabled:cursor-default"
            title={isLivestream ? undefined : 'Faktor-Aufschlüsselung anzeigen'}
          >
            <span>DIRECTIONAL BIAS</span>
            {!isLivestream &&
              (prefs.showFactorDetails ? (
                <ChevronUp className="w-2.5 h-2.5" />
              ) : (
                <ChevronDown className="w-2.5 h-2.5" />
              ))}
          </button>
          <span
            className={`text-[11px] font-mono tabular-nums font-bold ${
              biasScore === null
                ? 'text-[#566173]'
                : biasScore >= 0.15
                ? 'text-[#10B981]'
                : biasScore <= -0.15
                ? 'text-[#F23645]'
                : 'text-[#E6EDF3]'
            }`}
          >
            {biasScore === null
              ? '—'
              : `${biasScore > 0 ? '+' : ''}${biasScore.toFixed(2)}`}
          </span>
        </div>

        <div className="relative h-2 bg-[#111824] border border-[#1E2A3A] overflow-hidden">
          {biasScore !== null && (
            <div
              className="absolute inset-y-0 transition-all duration-200"
              style={
                biasPositive
                  ? {
                      left: '50%',
                      width: `${Math.max(0, biasNeedlePct - 50)}%`,
                      background: 'linear-gradient(90deg, rgba(8,153,129,0.35), #10B981)',
                    }
                  : {
                      left: `${Math.min(50, biasNeedlePct)}%`,
                      width: `${Math.max(0, 50 - biasNeedlePct)}%`,
                      background: 'linear-gradient(90deg, #F23645, rgba(242,54,69,0.35))',
                    }
              }
            />
          )}
          <div className="absolute inset-y-0 left-1/2 w-[1px] bg-[#334155]" />
          {biasScore !== null && (
            <div
              className="absolute inset-y-0 w-[2px] bg-[#E6EDF3] shadow-[0_0_6px_rgba(230,237,243,0.9)] transition-all duration-200"
              style={{ left: `calc(${biasNeedlePct}% - 1px)` }}
            />
          )}
        </div>

        <div className="flex items-center justify-between text-[8px] font-mono tabular-nums text-[#566173]">
          <span>-1.00</span>
          <span>0.00</span>
          <span>+1.00</span>
        </div>

        {!isLivestream && !isMini && prefs.showFactorDetails && quant.bias && (
          <div className="mt-1 pt-1.5 border-t border-[#1B2230] space-y-1 text-[9px] font-mono tabular-nums">
            {quant.bias.factors.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2">
                <span className="text-[#8B95A5] truncate">
                  {f.label}{' '}
                  <span className="text-[#475569]">({Math.round(f.weight * 100)}%)</span>
                </span>
                <span
                  className={
                    f.normalized === null
                      ? 'text-[#475569]'
                      : f.normalized > 0.05
                      ? 'text-[#10B981]'
                      : f.normalized < -0.05
                      ? 'text-[#F23645]'
                      : 'text-[#8B95A5]'
                  }
                >
                  {f.normalized === null
                    ? 'n/a'
                    : `${f.normalized > 0 ? '+' : ''}${f.normalized.toFixed(2)}`}
                </span>
              </div>
            ))}
            <div className="pt-0.5 text-[8px] text-[#475569] flex items-center justify-between">
              <span>Unkalibriert · kein %-Forecast</span>
              <span>{quant.algorithmVersion}</span>
            </div>
          </div>
        )}
      </div>

      {/* 5. Quick Paper Order Bar: Drag BUY/SELL onto Chart + Bottom 3 Buttons (BUY · REVERSAL · SELL) */}
      {canTrade && (
        <div className="px-2.5 pb-2 pt-1.5 border-t border-[#1B2230] bg-[#080C12] space-y-1.5">
          {/* Size Presets ($1 .. $100) + Compact Leverage Selector */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center flex-wrap gap-1 min-w-0">
              {ORDER_SIZE_PRESETS.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setOrderSizeUsd(sz)}
                  className={`px-1.5 py-0.5 text-[8.5px] font-mono tabular-nums border transition-colors cursor-pointer whitespace-nowrap ${
                    orderSizeUsd === sz
                      ? 'border-[#00E5FF]/70 bg-[#00E5FF]/15 text-[#00E5FF] font-bold'
                      : 'border-[#1E2A3A] text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  {formatUsdPreset(sz)}
                </button>
              ))}
            </div>

            <label
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 border shrink-0 transition-colors ${
                leverage > 1
                  ? 'border-[#F59E0B]/70 bg-[#F59E0B]/15 text-[#FCD34D]'
                  : 'border-[#1E2A3A] bg-[#0B1018] text-[#8B95A5]'
              }`}
              title="Hebel für Live-Anker Paper-Orders auswählen"
            >
              <span className="text-[7.5px] font-mono uppercase tracking-wider opacity-80">
                Hebel
              </span>
              <select
                aria-label="Hebel auswählen"
                value={leverage}
                onChange={(e) => handleLeverageChange(Number(e.target.value))}
                className="bg-transparent text-[9px] font-mono font-bold tabular-nums focus:outline-none cursor-pointer pr-0.5"
              >
                {LEVERAGE_OPTIONS.map((lv) => (
                  <option key={lv} value={lv} className="bg-[#0B1018] text-[#E6EDF3]">
                    {lv}x
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Exposure / Active Position / Drag Hint Strip */}
          <div className="flex items-center justify-between gap-1.5 text-[8px] font-mono text-[#64748B]">
            <span className="tabular-nums truncate">
              {leverage > 1 ? (
                <>
                  Einsatz <span className="text-[#E6EDF3]">{formatUsdPreset(orderSizeUsd)}</span> ×{' '}
                  <span className="text-[#FCD34D] font-bold">{leverage}x</span> ={' '}
                  <span className="text-[#00E5FF] font-bold">
                    ${(orderSizeUsd * leverage).toLocaleString('de-DE', { maximumFractionDigits: 1 })}
                  </span>
                </>
              ) : (
                <>
                  Einsatz <span className="text-[#E6EDF3]">{formatUsdPreset(orderSizeUsd)}</span> · 1x Spot
                </>
              )}
            </span>
            <span className="truncate flex items-center gap-1 shrink-0">
              {activePosition ? (
                <span
                  className={`font-bold tabular-nums ${
                    activePosition.unrealizedPnl >= 0 ? 'text-[#10B981]' : 'text-[#F23645]'
                  }`}
                >
                  {activePosition.side} {activePosition.unrealizedPnl >= 0 ? '+' : ''}
                  ${activePosition.unrealizedPnl.toFixed(2)}
                </span>
              ) : (
                <>
                  <GripHorizontal className="w-2.5 h-2.5 text-[#475569]" />
                  <span>Ziehen = Limit</span>
                </>
              )}
            </span>
          </div>

          {/* Feedback banner */}
          {orderFeedback && (
            <div
              className={`px-2 py-0.5 text-[8.5px] font-mono font-semibold border truncate ${
                orderFeedback.tone === 'bull'
                  ? 'border-[#10B981]/50 bg-[#10B981]/12 text-[#34D399]'
                  : orderFeedback.tone === 'bear'
                  ? 'border-[#F23645]/50 bg-[#F23645]/12 text-[#FCA5A5]'
                  : 'border-[#00E5FF]/50 bg-[#00E5FF]/12 text-[#67E8F9]'
              }`}
            >
              PAPER · {orderFeedback.text}
            </div>
          )}

          {/* Bottom 3 Action Buttons: BUY · REVERSAL · SELL */}
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={orderBusy}
              onPointerDown={startButtonDragOrClick('buy')}
              title="Klick = Market Buy · In den Chart ziehen = Buy Limit/Stop platzieren"
              className={`py-1.5 px-1.5 border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1 transition-all cursor-grab active:cursor-grabbing disabled:opacity-45 ${
                dragState?.mode === 'new' && dragState.side === 'buy'
                  ? 'border-[#10B981] bg-[#10B981] text-[#07090E]'
                  : 'border-[#089981]/70 bg-[#089981]/20 hover:bg-[#089981]/35 text-[#34D399]'
              }`}
            >
              <ArrowUpRight className="w-3 h-3 shrink-0" />
              <span>BUY</span>
            </button>

            <button
              type="button"
              disabled={orderBusy}
              onClick={handleReversalClick}
              title="Offene Position sofort drehen (Reversal)"
              className="py-1.5 px-1 border border-[#F59E0B]/65 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/28 text-[#FCD34D] text-[9.5px] font-mono font-bold uppercase tracking-wide flex items-center justify-center gap-1 transition-colors disabled:opacity-45"
            >
              <ArrowLeftRight className="w-3 h-3 shrink-0" />
              <span>REVERSAL</span>
            </button>

            <button
              type="button"
              disabled={orderBusy}
              onPointerDown={startButtonDragOrClick('sell')}
              title="Klick = Market Sell · In den Chart ziehen = Sell Limit/Stop platzieren"
              className={`py-1.5 px-1.5 border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1 transition-all cursor-grab active:cursor-grabbing disabled:opacity-45 ${
                dragState?.mode === 'new' && dragState.side === 'sell'
                  ? 'border-[#F23645] bg-[#F23645] text-white'
                  : 'border-[#F23645]/70 bg-[#F23645]/20 hover:bg-[#F23645]/35 text-[#FCA5A5]'
              }`}
            >
              <ArrowDownRight className="w-3 h-3 shrink-0" />
              <span>SELL</span>
            </button>
          </div>
        </div>
      )}

      {/* 6. Compact Data Health Footer Strip */}
      {!isMini && (
        <div className="border-t border-[#1B2230] bg-[#07090E]/95">
          <div className="px-2.5 py-1 flex items-center justify-between text-[8px] font-mono tabular-nums text-[#8B95A5]">
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="inline-flex items-center gap-1">
                <Activity
                  className={`w-2.5 h-2.5 ${
                    health.freshness === 'fresh' && health.origin === 'observed'
                      ? 'text-[#089981]'
                      : health.origin === 'synthetic' || health.freshness === 'stale'
                      ? 'text-[#F23645]'
                      : 'text-[#F59E0B]'
                  }`}
                />
                <span className="text-[#E6EDF3] font-semibold">
                  {health.providerId || '—'}
                </span>
              </span>
              <span className="text-[#334155]">|</span>
              <span>{formatAgeLabel(health.feedAgeMs)}</span>
              <span className="text-[#334155]">|</span>
              <span className="uppercase">{health.transport}</span>
            </div>
            {!isLivestream && (
              <button
                type="button"
                onClick={() => updatePrefs({ showHealthInspector: !prefs.showHealthInspector })}
                className="text-[#566173] hover:text-[#00E5FF] flex items-center gap-0.5 uppercase shrink-0"
              >
                <span>Health</span>
                {prefs.showHealthInspector ? (
                  <ChevronUp className="w-2.5 h-2.5" />
                ) : (
                  <ChevronDown className="w-2.5 h-2.5" />
                )}
              </button>
            )}
          </div>

          {!isLivestream && prefs.showHealthInspector && (
            <div className="px-2.5 pb-2 pt-1 border-t border-[#1B2230]/70 space-y-1 text-[8px] font-mono tabular-nums text-[#8B95A5]">
              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                <span>Origin: <strong className="text-[#E6EDF3]">{health.origin}</strong></span>
                <span>Tier: <strong className="text-[#E6EDF3]">{health.sourceTier}</strong></span>
                <span>Conn: <strong className="text-[#E6EDF3]">{health.connection}</strong></span>
                <span>Fresh: <strong className="text-[#E6EDF3]">{health.freshness}</strong></span>
                <span>Seq: <strong className="text-[#E6EDF3]">{health.lastSeq ?? '—'}</strong></span>
                <span>Gaps: <strong className={health.gapCount > 0 ? 'text-[#F59E0B]' : 'text-[#E6EDF3]'}>{health.gapCount}</strong></span>
                <span>Warmup: <strong className="text-[#E6EDF3]">{quant.warmupClosedCount}/{quant.warmupTargetCount}</strong></span>
                <span>Mode: <strong className="text-[#E6EDF3]">{quant.mode}</strong></span>
              </div>
              <div className="text-[7.5px] text-[#475569] truncate">
                Epoch: {health.streamEpoch || '—'} · Rej: {health.rejectedCount} · Offset: {health.serverClockOffsetMs}ms
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => marketDataHub.requestResync(marketKey)}
                  className="px-1.5 py-0.5 border border-[#00E5FF]/50 bg-[#00E5FF]/10 text-[#00E5FF] font-bold flex items-center gap-1 uppercase"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  Resync
                </button>
                <button
                  type="button"
                  onClick={handleCopyDiagnostics}
                  className="px-1.5 py-0.5 border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3] flex items-center gap-1 uppercase"
                >
                  {copiedDiag ? <Check className="w-2.5 h-2.5 text-[#089981]" /> : <Copy className="w-2.5 h-2.5" />}
                  {copiedDiag ? 'Kopiert' : 'JSON'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default LiveAnkerInset;
