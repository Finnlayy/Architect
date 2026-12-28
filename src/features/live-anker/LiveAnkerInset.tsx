import React, { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  CanonicalMarketKey,
  DataHealth,
  LIVE_ANKER_VISIBLE_CANDLES,
  LiveAnkerHostProfile,
  LiveAnkerSizeMode,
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
}) => {
  const gradId = useId().replace(/:/g, '');
  const subIdRef = useRef<string>(`la_${Math.random().toString(36).slice(2, 9)}`);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isLivestream = hostProfile === 'LIVESTREAM';

  const [prefs, setPrefs] = useState(() => loadLiveAnkerPreferences());
  const [copiedDiag, setCopiedDiag] = useState(false);

  const marketKey: CanonicalMarketKey = useMemo(
    () => buildCanonicalKey(symbol, 'CASCADE', 'trade'),
    [symbol]
  );
  const keyString = serializeMarketKey(marketKey);

  // Sync preferences update helper
  const updatePrefs = (patch: Partial<typeof prefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveLiveAnkerPreferences(next);
      return next;
    });
  };

  const getSnapshot = React.useCallback(
    () => marketDataHub.getSnapshot(marketKey, prefs.horizon),
    [marketKey, prefs.horizon]
  );

  // Subscribe cleanly via useSyncExternalStore to the singleton Shared Market Data Hub
  const snapshot = useSyncExternalStore(
    React.useCallback(
      (onStoreChange: () => void) => {
        const unsub = marketDataHub.acquire(
          marketKey,
          subIdRef.current,
          hostProfile,
          prefs.horizon,
          onStoreChange
        );
        // Smart-reuse: seed only if main chart is already on 1m & hub has no candles yet
        if (timeframe === '1m' && parentCandles1m && parentCandles1m.length >= 10) {
          marketDataHub.seedFromParent1m(marketKey, parentCandles1m, provider, parentIsSynthetic);
        }
        return unsub;
      },
      // Re-subscribe strictly when canonical key or host profile changes
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [keyString, hostProfile]
    ),
    getSnapshot,
    getSnapshot
  );

  // Push horizon updates into the Hub without re-subscribing
  useEffect(() => {
    marketDataHub.setHorizon(marketKey, prefs.horizon);
  }, [marketKey, prefs.horizon]);

  // Escape key closes Live Anker cleanly when focus is inside
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  };

  // Event isolation strictly inside the inset so main chart keeps pan/zoom outside
  const stopBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const { health, price, quant, candles } = snapshot;
  const badge = resolveBadge(health);
  const visibleCandles = useMemo(
    () => candles.slice(-LIVE_ANKER_VISIBLE_CANDLES),
    [candles]
  );

  const isMini = prefs.sizeMode === 'mini' || chartHeightPx < 250;
  const svgW = isMini ? 248 : 306;
  const svgH = isMini ? 96 : isLivestream ? 128 : 156;
  const chartGeometry = useMemo(
    () => computeLiveAnkerCandleGeometry(visibleCandles, svgW, svgH),
    [visibleCandles, svgW, svgH]
  );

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
        isMini ? 'w-[266px]' : 'w-[324px]'
      }`}
    >
      {/* Top cyan highlight rule matching reference mockup */}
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
            className="text-[9px] font-mono text-[#8B95A5] uppercase truncate max-w-[90px]"
            title={`Symbol: ${symbol} · Quelle: ${health.providerId || '—'}`}
          >
            {symbol}
          </span>
        )}
      </div>

      {/* Honest Data-Guard / Warning Banner (only shown when non-live/blocked) */}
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

      {/* 3. Mini 1m Candlestick Chart: last 20 candles, zoomed to visible range */}
      <div className="mx-2.5 bg-[#07090E]/90 border border-[#1B2230] p-1.5">
        <div className="flex items-center justify-between text-[8px] font-mono uppercase tracking-wider text-[#566173] px-0.5 pb-1">
          <span>
            {visibleCandles.length} CANDLES
            {quant.prevCloseDeltaPct !== null && !isMini && (
              <span className="ml-1.5 text-[#8B95A5]">
                · PREV {quant.prevCloseDeltaPct >= 0 ? '+' : ''}
                {quant.prevCloseDeltaPct.toFixed(2)}%
              </span>
            )}
          </span>
          <span className="text-[#8B95A5]">
            {chartGeometry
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
            width="100%"
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="block overflow-visible"
            role="img"
            aria-label={`1-Minuten Kerzenchart der letzten 20 Kerzen für ${symbol}`}
          >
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

            {/* Gap markers (never invent missing 1m candles) */}
            {quant.gapIndices.map((idx) => {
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

            {/* Last 20 canonical 1m candles, scaled to the visible high/low */}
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
              const isForming = !c.isFinal;

              return (
                <g key={c.openTimeMs} opacity={isForming ? 0.88 : 1}>
                  <line
                    x1={cx}
                    y1={yHigh}
                    x2={cx}
                    y2={yLow}
                    stroke={color}
                    strokeWidth="1.25"
                  />
                  <rect
                    x={cx - chartGeometry.bodyW / 2}
                    y={bodyTop}
                    width={chartGeometry.bodyW}
                    height={bodyH}
                    fill={color}
                    stroke={isForming ? '#00E5FF' : 'none'}
                    strokeWidth={isForming ? 0.7 : 0}
                  />
                </g>
              );
            })}

            {(() => {
              const last = visibleCandles[visibleCandles.length - 1];
              const lastPrice = price.lastPrice ?? last.close;
              const yLast = chartGeometry.toY(lastPrice);
              const yHigh = chartGeometry.toY(chartGeometry.maxP);
              const yLow = chartGeometry.toY(chartGeometry.minP);
              return (
                <g>
                  <line
                    x1={chartGeometry.padLeft}
                    y1={yLast}
                    x2={svgW - chartGeometry.padRight}
                    y2={yLast}
                    stroke="#00E5FF"
                    strokeWidth="0.8"
                    strokeDasharray="2 2"
                    opacity="0.7"
                  />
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
            <span className="text-[8px] font-mono text-[#566173] uppercase">letzte 20 × 1m</span>
          </div>
        )}
      </div>

      {/* 4. Directional Bias Track (-1.00 .. 0.00 .. +1.00) matching reference mockup */}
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

        {/* Track */}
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
          {/* Center 0.00 tick */}
          <div className="absolute inset-y-0 left-1/2 w-[1px] bg-[#334155]" />
          {/* Crisp needle marker */}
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

        {/* Expandable Factor Breakdown (Terminal only) */}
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

      {/* 5. Compact Data Health Footer Strip (collapsible Developer Inspector) */}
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
