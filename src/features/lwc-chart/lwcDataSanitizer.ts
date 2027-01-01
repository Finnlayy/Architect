import type { UTCTimestamp, SeriesMarker, Time } from 'lightweight-charts';
import type { BacktestTrade,
  PinePlotShape, EquityCurvePoint, OHLCVCandle } from '../../types/terminal';
import type { LiveAnkerHostProfile } from '../../shared/liveAnkerContracts';

export type LwcPaneLayout = '3_PANES' | '2_PANES' | 'FOCUS';
export type LwcOscillatorMode = 'RSI_14' | 'COS_PHI';

export interface LwcProfilePrefs {
  paneLayout: LwcPaneLayout;
  oscillatorMode: LwcOscillatorMode;
  showBenchmark: boolean;
  showShadowEquity: boolean;
}

const LWC_PREFS_STORAGE_KEY = 'omega_lwc_prefs_v1';

export function defaultLwcProfilePrefs(profile: LiveAnkerHostProfile): LwcProfilePrefs {
  if (profile === 'LIVESTREAM') {
    return {
      paneLayout: '2_PANES',
      oscillatorMode: 'RSI_14',
      showBenchmark: true,
      showShadowEquity: false,
    };
  }
  return {
    paneLayout: '3_PANES',
    oscillatorMode: 'RSI_14',
    showBenchmark: true,
    showShadowEquity: true,
  };
}

export function loadLwcProfilePrefs(profile: LiveAnkerHostProfile): LwcProfilePrefs {
  const def = defaultLwcProfilePrefs(profile);
  if (typeof window === 'undefined') return def;
  try {
    const raw = window.localStorage.getItem(LWC_PREFS_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Record<string, Partial<LwcProfilePrefs>>;
    const p = parsed?.[profile];
    if (!p || typeof p !== 'object') return def;
    return {
      paneLayout:
        p.paneLayout === '3_PANES' || p.paneLayout === '2_PANES' || p.paneLayout === 'FOCUS'
          ? p.paneLayout
          : def.paneLayout,
      oscillatorMode:
        p.oscillatorMode === 'RSI_14' || p.oscillatorMode === 'COS_PHI'
          ? p.oscillatorMode
          : def.oscillatorMode,
      showBenchmark: typeof p.showBenchmark === 'boolean' ? p.showBenchmark : def.showBenchmark,
      showShadowEquity:
        typeof p.showShadowEquity === 'boolean' ? p.showShadowEquity : def.showShadowEquity,
    };
  } catch {
    return def;
  }
}

export function saveLwcProfilePrefs(profile: LiveAnkerHostProfile, prefs: LwcProfilePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(LWC_PREFS_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, LwcProfilePrefs>) : {};
    map[profile] = prefs;
    window.localStorage.setItem(LWC_PREFS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export interface SanitizedBar {
  time: UTCTimestamp;
  originalTimeMs: number;
  originalIndex: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap?: number;
  cosPhi?: number;
}

export interface LwcLinePoint {
  time: UTCTimestamp;
  value: number;
}

export interface LwcVolumePoint {
  time: UTCTimestamp;
  value: number;
  color: string;
}

export interface LwcWhitespacePoint {
  time: UTCTimestamp;
}

export interface OscillatorBundle {
  mode: LwcOscillatorMode;
  points: LwcLinePoint[];
  latestValue: number | null;
  hasNativeCosPhi: boolean;
  thresholds: {
    price: number;
    color: string;
    label: string;
    dashed?: boolean;
  }[];
  minValue: number;
  maxValue: number;
}

export interface EquityBundle {
  equityPoints: LwcLinePoint[];
  benchmarkPoints: LwcLinePoint[];
  shadowPoints: LwcLinePoint[];
  drawdownPoints: LwcLinePoint[];
  latestEquity: number;
  latestBenchmark: number;
  latestDrawdownPct: number;
  maxDrawdownPct: number;
  totalReturnPct: number;
}

/**
 * Converts a timeframe string (e.g. '1m', '5m', '15m', '1h', '4h', '1d')
 * into seconds per bar.
 */
export function timeframeToSeconds(tf: string): number {
  const norm = tf.trim().toLowerCase();
  if (norm === '1m') return 60;
  if (norm === '3m') return 180;
  if (norm === '5m') return 300;
  if (norm === '15m') return 900;
  if (norm === '30m') return 1800;
  if (norm === '1h') return 3600;
  if (norm === '2h') return 7200;
  if (norm === '4h') return 14400;
  if (norm === '1d') return 86400;
  return 60;
}

/**
 * Normalizes any millisecond or second timestamp into UNIX seconds (UTCTimestamp).
 */
export function toUtcSeconds(rawTime: number): UTCTimestamp {
  const secs = rawTime > 1e12 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
  return secs as UTCTimestamp;
}

/**
 * Strictly sanitizes OHLCV candles for Lightweight Charts:
 * - Drops NaN/Infinity or non-positive price bars
 * - Fixes inverted high/low wicks
 * - Sorts ascending by UNIX seconds
 * - Deduplicates identical seconds (keeping the latest candle)
 */
export function sanitizeCandlesForLwc(candles: OHLCVCandle[]): SanitizedBar[] {
  if (!candles || candles.length === 0) return [];
  const bySec = new Map<number, SanitizedBar>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c) continue;
    const rawT = Number(c.time);
    const o = Number(c.open);
    const h = Number(c.high);
    const l = Number(c.low);
    const cl = Number(c.close);
    const v = Number.isFinite(Number(c.volume)) ? Math.max(0, Number(c.volume)) : 0;

    if (
      !Number.isFinite(rawT) ||
      rawT <= 0 ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(cl) ||
      o <= 0 ||
      cl <= 0
    ) {
      continue;
    }

    const sec = Number(toUtcSeconds(rawT));
    const safeHigh = Math.max(h, o, cl);
    const safeLow = Math.min(l, o, cl);

    bySec.set(sec, {
      time: sec as UTCTimestamp,
      originalTimeMs: rawT > 1e12 ? rawT : rawT * 1000,
      originalIndex: i,
      open: o,
      high: safeHigh,
      low: safeLow,
      close: cl,
      volume: v,
      vwap: Number.isFinite(Number(c.vwap)) && Number(c.vwap) > 0 ? Number(c.vwap) : undefined,
      cosPhi: Number.isFinite(Number(c.cosPhi)) ? Number(c.cosPhi) : undefined,
    });
  }

  const sorted = Array.from(bySec.values()).sort((a, b) => Number(a.time) - Number(b.time));
  return sorted;
}

/**
 * Generates future whitespace bars (+30 minutes minimum) so Lightweight Charts
 * provides real scrollable space to the right of the live candle for the 30m forecast cone.
 */
export function buildFutureWhitespaceBars(
  lastBar: SanitizedBar | undefined,
  timeframe: string,
  forecastHorizonMinutes = 30
): { bars: LwcWhitespacePoint[]; barStepSec: number; futureBarsCount: number } {
  const barStepSec = timeframeToSeconds(timeframe);
  if (!lastBar) {
    return { bars: [], barStepSec, futureBarsCount: 0 };
  }
  const horizonSec = forecastHorizonMinutes * 60;
  // Guarantee a comfortable visual span even on 1h/4h/1d timeframes
  const minBars = 6;
  const maxBars = 36;
  const rawBars = Math.ceil(horizonSec / barStepSec);
  const futureBarsCount = Math.max(minBars, Math.min(maxBars, rawBars));

  const bars: LwcWhitespacePoint[] = [];
  const startSec = Number(lastBar.time);
  for (let i = 1; i <= futureBarsCount; i++) {
    bars.push({ time: (startSec + i * barStepSec) as UTCTimestamp });
  }
  return { bars, barStepSec, futureBarsCount };
}

export function computeEmaSeries(bars: SanitizedBar[], period: number): LwcLinePoint[] {
  if (bars.length === 0) return [];
  const safePeriod = Math.max(2, Math.round(period));
  const k = 2 / (safePeriod + 1);
  let ema = bars[0].close;
  const out: LwcLinePoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const close = bars[i].close;
    ema = i === 0 ? close : close * k + ema * (1 - k);
    if (Number.isFinite(ema)) {
      out.push({ time: bars[i].time, value: ema });
    }
  }
  return out;
}

export function computeVwapSeries(bars: SanitizedBar[]): LwcLinePoint[] {
  if (bars.length === 0) return [];
  const out: LwcLinePoint[] = [];
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.vwap !== undefined) {
      out.push({ time: b.time, value: b.vwap });
      continue;
    }
    const typical = (b.high + b.low + b.close) / 3;
    const vol = b.volume > 0 ? b.volume : 1;
    cumPV += typical * vol;
    cumV += vol;
    out.push({ time: b.time, value: cumPV / Math.max(1e-9, cumV) });
  }
  return out;
}

export function buildVolumeSeries(bars: SanitizedBar[]): LwcVolumePoint[] {
  return bars.map((b) => ({
    time: b.time,
    value: b.volume,
    color: b.close >= b.open ? 'rgba(8, 153, 129, 0.34)' : 'rgba(242, 54, 69, 0.34)',
  }));
}

/**
 * Computes Wilder's RSI-14 strictly aligned to sanitized bar timestamps.
 */
export function computeWilderRsi14(bars: SanitizedBar[], period = 14): LwcLinePoint[] {
  if (bars.length < period + 2) return [];
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const delta = bars[i].close - bars[i - 1].close;
    if (delta >= 0) gainSum += delta;
    else lossSum += -delta;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  const out: LwcLinePoint[] = [];

  const toRsi = (g: number, l: number) => {
    if (l <= 1e-12) return g <= 1e-12 ? 50 : 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  out.push({ time: bars[period].time, value: Number(toRsi(avgGain, avgLoss).toFixed(2)) });

  for (let i = period + 1; i < bars.length; i++) {
    const delta = bars[i].close - bars[i - 1].close;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out.push({ time: bars[i].time, value: Number(toRsi(avgGain, avgLoss).toFixed(2)) });
  }
  return out;
}

/**
 * Builds the Oscillator bundle for Pane 2:
 * - 'RSI_14': Wilder RSI(14) with 30 / 50 / 70 dashed thresholds
 * - 'COS_PHI': Native candle cosPhi if present, otherwise normalized EMA phase-factor proxy in [-1..+1]
 *   with LONG (+0.5), SHORT (-0.5), EXIT (±0.2), and 0 dashed lines (matching Sigma's tv_lightweight_export.py).
 */
export function buildOscillatorBundle(
  bars: SanitizedBar[],
  mode: LwcOscillatorMode,
  fastPeriod: number,
  slowPeriod: number
): OscillatorBundle {
  const hasNativeCosPhi = bars.some((b) => typeof b.cosPhi === 'number' && Number.isFinite(b.cosPhi));

  if (mode === 'COS_PHI') {
    const points: LwcLinePoint[] = [];
    if (hasNativeCosPhi) {
      for (const b of bars) {
        if (typeof b.cosPhi === 'number' && Number.isFinite(b.cosPhi)) {
          points.push({ time: b.time, value: Math.max(-1, Math.min(1, b.cosPhi)) });
        }
      }
    } else if (bars.length > 0) {
      const fast = computeEmaSeries(bars, Math.max(2, fastPeriod));
      const slow = computeEmaSeries(bars, Math.max(5, slowPeriod));
      // Normalized directional phase factor from EMA divergence vs. rolling volatility
      for (let i = 0; i < bars.length; i++) {
        const f = fast[i]?.value ?? bars[i].close;
        const s = slow[i]?.value ?? bars[i].close;
        const start = Math.max(0, i - 14);
        let trSum = 0;
        let cnt = 0;
        for (let j = start; j <= i; j++) {
          const prevClose = j > 0 ? bars[j - 1].close : bars[j].open;
          const tr = Math.max(
            bars[j].high - bars[j].low,
            Math.abs(bars[j].high - prevClose),
            Math.abs(bars[j].low - prevClose)
          );
          trSum += tr;
          cnt++;
        }
        const atr = Math.max(trSum / Math.max(1, cnt), bars[i].close * 0.0005);
        const phase = Math.tanh(((f - s) / atr) * 0.85);
        points.push({ time: bars[i].time, value: Number(phase.toFixed(4)) });
      }
    }
    return {
      mode,
      points,
      latestValue: points.length ? points[points.length - 1].value : null,
      hasNativeCosPhi,
      thresholds: [
        { price: 0.5, color: '#089981', label: 'LONG +0.50', dashed: true },
        { price: 0.2, color: '#566173', label: 'EXIT +0.20', dashed: true },
        { price: 0, color: '#334155', label: '0.00', dashed: false },
        { price: -0.2, color: '#566173', label: 'EXIT -0.20', dashed: true },
        { price: -0.5, color: '#F23645', label: 'SHORT -0.50', dashed: true },
      ],
      minValue: -1.05,
      maxValue: 1.05,
    };
  }

  const rsiPoints = computeWilderRsi14(bars, 14);
  return {
    mode: 'RSI_14',
    points: rsiPoints,
    latestValue: rsiPoints.length ? rsiPoints[rsiPoints.length - 1].value : null,
    hasNativeCosPhi,
    thresholds: [
      { price: 70, color: '#F23645', label: 'OB 70', dashed: true },
      { price: 50, color: '#334155', label: '50', dashed: true },
      { price: 30, color: '#089981', label: 'OS 30', dashed: true },
    ],
    minValue: 0,
    maxValue: 100,
  };
}

/**
 * Aligns Equity, Shadow Equity, Drawdown %, and normalized Buy-and-Hold Benchmark
 * onto the exact sanitized bar timestamps so all 3 panes share locked X-axis alignment.
 */
export function buildEquityBundle(
  bars: SanitizedBar[],
  equityCurve: EquityCurvePoint[],
  initialCapital: number
): EquityBundle {
  const safeInit = Math.max(1, Number.isFinite(initialCapital) && initialCapital > 0 ? initialCapital : 100);
  if (bars.length === 0) {
    return {
      equityPoints: [],
      benchmarkPoints: [],
      shadowPoints: [],
      drawdownPoints: [],
      latestEquity: safeInit,
      latestBenchmark: safeInit,
      latestDrawdownPct: 0,
      maxDrawdownPct: 0,
      totalReturnPct: 0,
    };
  }

  // Sort equity curve chronologically in UNIX seconds
  const sortedEq = (equityCurve || [])
    .filter((pt) => pt && Number.isFinite(pt.time) && Number.isFinite(pt.equity))
    .map((pt) => ({
      sec: Number(toUtcSeconds(pt.time)),
      equity: pt.equity,
      shadowEquity: Number.isFinite(pt.shadowEquity) ? pt.shadowEquity : safeInit,
      drawdownPct: Number.isFinite(pt.drawdownPct) ? pt.drawdownPct : 0,
    }))
    .sort((a, b) => a.sec - b.sec);

  const equityPoints: LwcLinePoint[] = [];
  const shadowPoints: LwcLinePoint[] = [];
  const drawdownPoints: LwcLinePoint[] = [];
  const benchmarkPoints: LwcLinePoint[] = [];

  const firstClose = bars[0].close > 0 ? bars[0].close : 1;
  let eqIdx = 0;
  let currentEq = safeInit;
  let currentShadow = safeInit;
  let currentDd = 0;
  let maxDd = 0;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const barSec = Number(b.time);
    while (eqIdx < sortedEq.length && sortedEq[eqIdx].sec <= barSec) {
      currentEq = sortedEq[eqIdx].equity;
      currentShadow = sortedEq[eqIdx].shadowEquity;
      currentDd = sortedEq[eqIdx].drawdownPct;
      eqIdx++;
    }
    if (currentDd > maxDd) maxDd = currentDd;

    const bmVal = safeInit * (b.close / firstClose);
    equityPoints.push({ time: b.time, value: Number(currentEq.toFixed(4)) });
    shadowPoints.push({ time: b.time, value: Number(currentShadow.toFixed(4)) });
    drawdownPoints.push({ time: b.time, value: Number((-Math.abs(currentDd)).toFixed(3)) });
    benchmarkPoints.push({ time: b.time, value: Number(bmVal.toFixed(4)) });
  }

  const latestEquity = equityPoints[equityPoints.length - 1]?.value ?? safeInit;
  const latestBenchmark = benchmarkPoints[benchmarkPoints.length - 1]?.value ?? safeInit;
  const totalReturnPct = ((latestEquity - safeInit) / safeInit) * 100;

  return {
    equityPoints,
    benchmarkPoints,
    shadowPoints,
    drawdownPoints,
    latestEquity,
    latestBenchmark,
    latestDrawdownPct: currentDd,
    maxDrawdownPct: maxDd,
    totalReturnPct,
  };
}

export type TradeMarkerKind = 'ENTRY' | 'EXIT';

export interface ParsedTradeMarkerId {
  kind: TradeMarkerKind;
  tradeId: string;
}

export interface TradeMarkerHitTarget {
  tradeId: string;
  kind: TradeMarkerKind;
  barTimeSec: number;
  position: 'aboveBar' | 'belowBar';
}

const TRADE_ENTRY_MARKER_PREFIX = 'trade-entry::';
const TRADE_EXIT_MARKER_PREFIX = 'trade-exit::';

export function encodeTradeMarkerId(kind: TradeMarkerKind, tradeId: string): string {
  return `${kind === 'ENTRY' ? TRADE_ENTRY_MARKER_PREFIX : TRADE_EXIT_MARKER_PREFIX}${tradeId}`;
}

export function parseTradeMarkerId(raw: unknown): ParsedTradeMarkerId | null {
  if (typeof raw !== 'string') return null;
  if (raw.startsWith(TRADE_ENTRY_MARKER_PREFIX)) {
    const tradeId = raw.slice(TRADE_ENTRY_MARKER_PREFIX.length);
    return tradeId ? { kind: 'ENTRY', tradeId } : null;
  }
  if (raw.startsWith(TRADE_EXIT_MARKER_PREFIX)) {
    const tradeId = raw.slice(TRADE_EXIT_MARKER_PREFIX.length);
    return tradeId ? { kind: 'EXIT', tradeId } : null;
  }
  return null;
}

function createBarTimeSnapper(bars: SanitizedBar[]): (targetSec: number) => UTCTimestamp | null {
  const barSecs = bars.map((b) => Number(b.time));
  const minSec = barSecs[0];
  const maxSec = barSecs[barSecs.length - 1];

  return (targetSec: number): UTCTimestamp | null => {
    if (!barSecs.length || targetSec < minSec - 300 || targetSec > maxSec + 300) return null;
    let lo = 0;
    let hi = barSecs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (barSecs[mid] < targetSec) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(barSecs[lo - 1] - targetSec) < Math.abs(barSecs[lo] - targetSec)) {
      return barSecs[lo - 1] as UTCTimestamp;
    }
    return barSecs[lo] as UTCTimestamp;
  };
}

/**
 * Builds snapped bar coordinates for every Backtest trade entry & exit marker so
 * pointer hit-testing can cleanly resolve clicks on arrows, circles, or labels.
 */
export function buildTradeMarkerHitTargets(
  bars: SanitizedBar[],
  trades: BacktestTrade[]
): TradeMarkerHitTarget[] {
  if (!bars.length || !trades.length) return [];
  const snapToBarSec = createBarTimeSnapper(bars);
  const targets: TradeMarkerHitTarget[] = [];

  for (const t of trades) {
    const entrySec = snapToBarSec(Number(toUtcSeconds(t.entryTime)));
    if (entrySec !== null) {
      targets.push({
        tradeId: t.id,
        kind: 'ENTRY',
        barTimeSec: Number(entrySec),
        position: t.side === 'LONG' ? 'belowBar' : 'aboveBar',
      });
    }
    const exitSec = snapToBarSec(Number(toUtcSeconds(t.exitTime)));
    if (exitSec !== null && t.exitReason !== 'END_OF_DATA') {
      targets.push({
        tradeId: t.id,
        kind: 'EXIT',
        barTimeSec: Number(exitSec),
        position: t.side === 'LONG' ? 'aboveBar' : 'belowBar',
      });
    }
  }
  return targets;
}

/**
 * Builds chronologically sorted Lightweight Charts v5 SeriesMarkers for Backtest trades.
 * Ensures every marker timestamp matches an existing bar timestamp to avoid runtime errors.
 */
export function buildTradeSeriesMarkers(
  bars: SanitizedBar[],
  trades: BacktestTrade[],
  selectedTradeId: string | null,
  pineShapes: PinePlotShape[] = []
): SeriesMarker<Time>[] {
  if (!bars.length || (!trades.length && !pineShapes.length)) return [];
  const snapToBarSec = createBarTimeSnapper(bars);

  const markers: SeriesMarker<Time>[] = [];
  for (const t of trades) {
    const isSelected = selectedTradeId === t.id;
    const entrySec = snapToBarSec(Number(toUtcSeconds(t.entryTime)));
    if (entrySec !== null) {
      const isLong = t.side === 'LONG';
      markers.push({
        id: encodeTradeMarkerId('ENTRY', t.id),
        time: entrySec,
        position: isLong ? 'belowBar' : 'aboveBar',
        color: isSelected ? '#F59E0B' : isLong ? '#089981' : '#F23645',
        shape: isLong ? 'arrowUp' : 'arrowDown',
        text: isSelected ? `#${t.tradeNumber} ${t.side}` : t.side,
        size: isSelected ? 2 : 1,
      });
    }

    const exitSec = snapToBarSec(Number(toUtcSeconds(t.exitTime)));
    if (exitSec !== null && t.exitReason !== 'END_OF_DATA') {
      const isWin = t.netPnlUsd >= 0;
      markers.push({
        id: encodeTradeMarkerId('EXIT', t.id),
        time: exitSec,
        position: t.side === 'LONG' ? 'aboveBar' : 'belowBar',
        color: isSelected ? '#F59E0B' : isWin ? '#10B981' : '#F23645',
        shape: 'circle',
        text: isSelected ? `${t.exitReason} ${isWin ? '+' : ''}${t.returnPct.toFixed(1)}%` : t.exitReason,
        size: isSelected ? 1.5 : 0.7,
      });
    }
  }

  for (const shape of pineShapes) {
    const sec = snapToBarSec(Number(toUtcSeconds(shape.time)));
    if (sec === null) continue;
    markers.push({
      time: sec,
      position: shape.position,
      color: shape.color,
      shape: shape.shape,
      text: shape.text,
      size: 0.6,
    });
  }

  markers.sort((a, b) => Number(a.time) - Number(b.time));
  return markers;
}

export interface InferredPriceFormat {
  precision: number;
  minMove: number;
}

/**
 * Infers appropriate display precision & minMove from real sanitized OHLCV bars
 * so stablecoin/tight-tick pairs (e.g. USDC/USDT at 1.0007/1.0008) never collapse
 * into identical rounded readouts like "1.001".
 */
export function inferPricePrecision(bars: SanitizedBar[]): InferredPriceFormat {
  if (!bars.length) return { precision: 2, minMove: 0.01 };
  const sample = bars.slice(-160);
  const lastClose = Math.abs(sample[sample.length - 1].close);

  // Measure actual smallest non-zero decimal step seen in raw OHLC values
  let maxDecimalsSeen = 0;
  let minNonZeroDelta = Infinity;
  let maxRangePct = 0;

  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    const vals = [b.open, b.high, b.low, b.close];
    for (const v of vals) {
      if (!Number.isFinite(v) || v <= 0) continue;
      const s = v.toString();
      if (!s.includes('e') && !s.includes('E')) {
        const dot = s.indexOf('.');
        if (dot >= 0) {
          maxDecimalsSeen = Math.max(maxDecimalsSeen, Math.min(8, s.length - dot - 1));
        }
      }
    }
    const barRange = b.high - b.low;
    if (barRange > 1e-12) {
      minNonZeroDelta = Math.min(minNonZeroDelta, barRange);
      if (b.close > 0) maxRangePct = Math.max(maxRangePct, barRange / b.close);
    }
    if (i > 0) {
      const diff = Math.abs(b.close - sample[i - 1].close);
      if (diff > 1e-12) minNonZeroDelta = Math.min(minNonZeroDelta, diff);
    }
  }

  let precision = 2;
  if (lastClose < 0.0001) precision = 8;
  else if (lastClose < 0.01) precision = 6;
  else if (lastClose < 2) precision = 4;
  else if (lastClose < 100) precision = 3;
  else precision = 2;

  // Ensure ultra-tight pairs (e.g. USDC/USDT moving 0.0001) show real tick levels
  if (Number.isFinite(minNonZeroDelta) && minNonZeroDelta > 0) {
    const tickPrecision = Math.max(0, Math.min(8, Math.ceil(-Math.log10(minNonZeroDelta) - 1e-9)));
    if (maxRangePct < 0.005 || lastClose < 2) {
      precision = Math.max(precision, tickPrecision);
    }
  }

  if (maxDecimalsSeen > precision && (maxRangePct < 0.005 || lastClose < 2)) {
    precision = Math.min(6, maxDecimalsSeen);
  }

  precision = Math.max(2, Math.min(8, precision));
  const minMove = Number(Math.pow(10, -precision).toFixed(precision));
  return { precision, minMove };
}

export function formatLwcPrice(val: number, overridePrecision?: number): string {
  if (!Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs === 0) return '0.00';
  if (typeof overridePrecision === 'number' && Number.isFinite(overridePrecision)) {
    const p = Math.max(0, Math.min(8, Math.round(overridePrecision)));
    if (abs >= 1000) {
      return val.toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: p });
    }
    return val.toFixed(p);
  }
  if (abs < 0.01) return val.toFixed(6);
  if (abs < 2) return val.toFixed(4);
  if (abs < 100) return val.toFixed(3);
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

