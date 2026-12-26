import {
  BiasFactor,
  CanonicalCandle,
  DataHealth,
  DirectionalBias,
  LIVE_ANKER_ALGORITHM_VERSION,
  LIVE_ANKER_MIN_WARMUP_BARS,
  LIVE_ANKER_VISIBLE_CANDLES,
  LIVE_ANKER_WARMUP_TARGET,
  LiveAnkerHorizonMinutes,
  ONE_MINUTE_MS,
  QuantBlockReason,
  QuantReadModel,
  RangeCone,
  RegimeKind,
} from './liveAnkerContracts';

export interface QuantComputeInput {
  candles: readonly CanonicalCandle[];
  health: DataHealth;
  horizonMinutes: LiveAnkerHorizonMinutes;
  generationId: number;
  inputRevision: number;
  l2Imbalance?: number | null; // Optional verified [-1, +1] bid/ask imbalance
  livePriceOverride?: number | null;
  kMultiplier?: number;
}

/** Length of the drawn forecast; equals the longest selectable horizon. */
const CONE_MINUTES = 15;
const DEFAULT_CONE_K = 1.15; // Versioned heuristic volatility band multiplier

function clip(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(min, Math.min(max, value));
}

function calcEmaSeries(values: readonly number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcWilderAtr14(candles: readonly CanonicalCandle[], period: number = 14): number | null {
  if (candles.length < period + 1) return null;
  let trSum = 0;
  for (let i = 1; i <= period; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trSum += tr;
  }
  let atr = trSum / period;
  for (let i = period + 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    atr = (atr * (period - 1) + tr) / period;
  }
  return Number.isFinite(atr) && atr >= 0 ? atr : null;
}

function calcWilderRsi14(closes: readonly number[], period: number = 14): number | null {
  if (closes.length < period + 1) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) avgGain += delta;
    else avgLoss -= delta;
  }
  avgGain /= period;
  avgLoss /= period;

  for (let i = period + 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  const rsi = 100 - 100 / (1 + rs);
  return Number.isFinite(rsi) ? rsi : null;
}

function calcRollingVwapApprox(candles: readonly CanonicalCandle[], window: number = 60): number | null {
  const slice = candles.length > window ? candles.slice(-window) : candles;
  let pvSum = 0;
  let volSum = 0;
  for (let i = 0; i < slice.length; i++) {
    const c = slice[i];
    if (c.volume === null || !Number.isFinite(c.volume) || c.volume <= 0) continue;
    const typical = (c.high + c.low + c.close) / 3;
    pvSum += typical * c.volume;
    volSum += c.volume;
  }
  if (volSum <= 0) return null;
  const vwap = pvSum / volSum;
  return Number.isFinite(vwap) && vwap > 0 ? vwap : null;
}

function computeGapIndices(visible: readonly CanonicalCandle[]): number[] {
  const gaps: number[] = [];
  for (let i = 1; i < visible.length; i++) {
    const diff = visible[i].openTimeMs - visible[i - 1].openTimeMs;
    if (diff > ONE_MINUTE_MS * 1.5) {
      gaps.push(i);
    }
  }
  return gaps;
}

export function createEmptyQuantModel(
  generationId: number = 0,
  reason: QuantBlockReason = 'NOT_READY'
): QuantReadModel {
  return Object.freeze({
    algorithmVersion: LIVE_ANKER_ALGORITHM_VERSION,
    mode: 'final',
    asOfMs: null,
    inputRevision: 0,
    generationId,
    warmupClosedCount: 0,
    warmupTargetCount: LIVE_ANKER_WARMUP_TARGET,
    warmupReady: false,
    blockedReason: reason,
    lastPrice: null,
    lastCandleOpen: null,
    prevClose: null,
    openToLiveDelta: null,
    openToLiveDeltaPct: null,
    prevCloseDelta: null,
    prevCloseDeltaPct: null,
    wickPressure: null,
    bodyRatio: null,
    relativeVolume: null,
    relativeVolumeProvisional: false,
    atr14: null,
    atrPct: null,
    emaFast: null,
    emaSlow: null,
    rsi14: null,
    vwapApprox: null,
    regime: 'UNKNOWN',
    cone: null,
    bias: null,
    gapIndices: [],
  });
}

/**
 * Pure, deterministic Quant Core for Live Anker v2.
 * - Strictly separates finalized (closed) bars from the forming preview candle.
 * - Indicator rolling states (EMA, RSI, ATR, VWAP, Range Cone, Bias) compute on FINAL bars only.
 * - Hard guards prevent emitting any forecast cone or bias on synthetic, mixed, delayed, stale,
 *   resyncing, or insufficiently warmed-up datasets.
 */
export function computeLiveAnkerQuantModel(input: QuantComputeInput): QuantReadModel {
  const {
    candles,
    health,
    horizonMinutes,
    generationId,
    inputRevision,
    l2Imbalance = null,
    livePriceOverride = null,
    kMultiplier = DEFAULT_CONE_K,
  } = input;

  if (!candles || candles.length === 0) {
    return createEmptyQuantModel(generationId, 'NOT_READY');
  }

  const finalBars = candles.filter((c) => c.isFinal);
  const formingBar = candles[candles.length - 1]?.isFinal ? null : candles[candles.length - 1];
  const visibleSlice = candles.slice(-LIVE_ANKER_VISIBLE_CANDLES);
  const gapIndices = computeGapIndices(visibleSlice);

  const activeBar = formingBar || finalBars[finalBars.length - 1];
  const lastFinal = finalBars[finalBars.length - 1] || null;
  const prevClosed =
    formingBar
      ? lastFinal
      : finalBars.length >= 2
      ? finalBars[finalBars.length - 2]
      : null;

  const lastPrice =
    livePriceOverride !== null && Number.isFinite(livePriceOverride) && livePriceOverride > 0
      ? livePriceOverride
      : activeBar.close;

  const lastCandleOpen = activeBar.open;
  const openToLiveDelta = lastCandleOpen > 0 ? lastPrice - lastCandleOpen : null;
  const openToLiveDeltaPct =
    lastCandleOpen > 0 && openToLiveDelta !== null
      ? (openToLiveDelta / lastCandleOpen) * 100
      : null;

  const prevClose = prevClosed ? prevClosed.close : null;
  const prevCloseDelta = prevClose !== null && prevClose > 0 ? lastPrice - prevClose : null;
  const prevCloseDeltaPct =
    prevClose !== null && prevClose > 0 && prevCloseDelta !== null
      ? (prevCloseDelta / prevClose) * 100
      : null;

  // Candle microstructure of active bar (display preview)
  const barRange = activeBar.high - activeBar.low;
  const bodyRatio = barRange > 0 ? Math.abs(lastPrice - activeBar.open) / barRange : null;
  const upperWick = Math.max(0, activeBar.high - Math.max(activeBar.open, lastPrice));
  const lowerWick = Math.max(0, Math.min(activeBar.open, lastPrice) - activeBar.low);
  const wickPressure =
    barRange > 0 ? clip((lowerWick - upperWick) / barRange, -1, 1) : null;

  // Check origin homogeneity across finalBars used for calculations
  const hasSyntheticFinal = finalBars.some((c) => c.origin === 'synthetic');
  const hasObservedFinal = finalBars.some((c) => c.origin === 'observed');

  let blockedReason: QuantBlockReason = 'NONE';
  if (health.origin === 'synthetic' || (hasSyntheticFinal && !hasObservedFinal)) {
    blockedReason = 'SYNTHETIC_ORIGIN';
  } else if (health.origin === 'mixed' || (hasSyntheticFinal && hasObservedFinal)) {
    blockedReason = 'MIXED_ORIGIN';
  } else if (health.connection === 'resyncing' || health.connection === 'reconnecting') {
    blockedReason = 'RESYNCING';
  } else if (health.freshness === 'stale' || health.connection === 'offline' || health.connection === 'error') {
    blockedReason = 'DATA_STALE';
  } else if (health.freshness === 'delayed') {
    blockedReason = 'DATA_DELAYED';
  } else if (finalBars.length < LIVE_ANKER_MIN_WARMUP_BARS) {
    blockedReason = 'WARMING_UP';
  }

  // Relative volume (always uses finalized baseline; provisional if intrabar)
  let relativeVolume: number | null = null;
  let relativeVolumeProvisional = false;
  if (finalBars.length >= 10 && activeBar.volume !== null) {
    const baselineSlice = finalBars.slice(-21, formingBar ? undefined : -1);
    const vols = baselineSlice
      .map((c) => c.volume)
      .filter((v): v is number => v !== null && v > 0);
    if (vols.length >= 5) {
      const avgVol = vols.reduce((a, b) => a + b, 0) / vols.length;
      if (avgVol > 0) {
        relativeVolume = activeBar.volume / avgVol;
        relativeVolumeProvisional = Boolean(formingBar);
      }
    }
  }

  const baseModel = {
    algorithmVersion: LIVE_ANKER_ALGORITHM_VERSION,
    mode: formingBar ? ('preview' as const) : ('final' as const),
    asOfMs: lastFinal ? lastFinal.closeTimeMsExclusive : activeBar.openTimeMs,
    inputRevision,
    generationId,
    warmupClosedCount: finalBars.length,
    warmupTargetCount: LIVE_ANKER_WARMUP_TARGET,
    warmupReady: finalBars.length >= LIVE_ANKER_MIN_WARMUP_BARS,
    lastPrice,
    lastCandleOpen,
    prevClose,
    openToLiveDelta,
    openToLiveDeltaPct,
    prevCloseDelta,
    prevCloseDeltaPct,
    wickPressure,
    bodyRatio,
    relativeVolume,
    relativeVolumeProvisional,
    gapIndices,
  };

  if (blockedReason !== 'NONE' || !lastFinal) {
    return Object.freeze({
      ...baseModel,
      blockedReason,
      atr14: null,
      atrPct: null,
      emaFast: null,
      emaSlow: null,
      rsi14: null,
      vwapApprox: null,
      regime: 'UNKNOWN',
      cone: null,
      bias: null,
    });
  }

  // All rolling indicators computed STRICTLY on closed (final) observed bars
  const closes = finalBars.map((c) => c.close);
  const emaFastSeries = calcEmaSeries(closes, 9);
  const emaSlowSeries = calcEmaSeries(closes, 21);
  const emaFast = emaFastSeries[emaFastSeries.length - 1] ?? null;
  const emaSlow = emaSlowSeries[emaSlowSeries.length - 1] ?? null;
  const emaFastPrev = emaFastSeries.length >= 4 ? emaFastSeries[emaFastSeries.length - 4] : null;
  const atr14 = calcWilderAtr14(finalBars, 14);
  const rsi14 = calcWilderRsi14(closes, 14);
  const vwapApprox = calcRollingVwapApprox(finalBars, 60);

  const p0 = lastFinal.close;
  const atrPct = atr14 !== null && p0 > 0 ? atr14 / p0 : null;

  // Guard invalid indicator outputs
  if (p0 <= 0 || atr14 === null || atrPct === null || !Number.isFinite(atrPct)) {
    return Object.freeze({
      ...baseModel,
      blockedReason: 'INVALID_CANDLES',
      atr14,
      atrPct: null,
      emaFast,
      emaSlow,
      rsi14,
      vwapApprox,
      regime: 'UNKNOWN',
      cone: null,
      bias: null,
    });
  }

  // Transparent Directional Bias [-1.00, +1.00] (uncalibrated; zero fake % odds)
  const atrFloor = Math.max(p0 * 0.0001, atr14);

  const emaSlopeRaw =
    emaFast !== null && emaFastPrev !== null ? (emaFast - emaFastPrev) / (atrFloor * 1.5) : null;
  const emaNorm = emaSlopeRaw !== null ? clip(emaSlopeRaw, -1, 1) : null;

  const rsiRaw = rsi14 !== null ? (rsi14 - 50) / 25 : null;
  const rsiNorm = rsiRaw !== null ? clip(rsiRaw, -1, 1) : null;

  const vwapRaw = vwapApprox !== null ? (p0 - vwapApprox) / (atrFloor * 2.5) : null;
  const vwapNorm = vwapRaw !== null ? clip(vwapRaw, -1, 1) : null;

  const finalBarRange = lastFinal.high - lastFinal.low;
  const bodyRaw =
    finalBarRange > 0 ? (lastFinal.close - lastFinal.open) / finalBarRange : 0;
  const bodyNorm = clip(bodyRaw, -1, 1);

  const hasValidL2 =
    l2Imbalance !== null && l2Imbalance !== undefined && Number.isFinite(l2Imbalance);
  const l2Norm = hasValidL2 ? clip(l2Imbalance as number, -1, 1) : null;

  const factorSpecs: BiasFactor[] = [
    {
      id: 'ema_slope',
      label: 'EMA 9 Slope / ATR',
      rawValue: emaSlopeRaw,
      normalized: emaNorm,
      weight: 0.30,
      contribution: emaNorm !== null ? emaNorm * 0.30 : null,
      sourceNote: 'closed 1m',
    },
    {
      id: 'rsi_momentum',
      label: 'RSI 14 Momentum',
      rawValue: rsi14,
      normalized: rsiNorm,
      weight: 0.25,
      contribution: rsiNorm !== null ? rsiNorm * 0.25 : null,
      sourceNote: 'closed 1m',
    },
    {
      id: 'vwap_dist',
      label: 'VWAP-60 Distance',
      rawValue: vwapApprox !== null ? ((p0 - vwapApprox) / p0) * 100 : null,
      normalized: vwapNorm,
      weight: 0.20,
      contribution: vwapNorm !== null ? vwapNorm * 0.20 : null,
      sourceNote: vwapApprox !== null ? 'bar-approx 60m' : 'unavailable',
    },
    {
      id: 'body_pressure',
      label: 'Last Closed Body',
      rawValue: bodyRaw,
      normalized: bodyNorm,
      weight: 0.15,
      contribution: bodyNorm * 0.15,
      sourceNote: 'closed 1m',
    },
    {
      id: 'l2_imbalance',
      label: 'L2 Orderbook Pressure',
      rawValue: hasValidL2 ? (l2Imbalance as number) : null,
      normalized: l2Norm,
      weight: 0.10,
      contribution: l2Norm !== null ? l2Norm * 0.10 : null,
      sourceNote: hasValidL2 ? 'verified L2' : 'unavailable',
    },
  ];

  let weightedSum = 0;
  let validWeightSum = 0;
  let totalWeightSum = 0;
  for (const f of factorSpecs) {
    totalWeightSum += Math.abs(f.weight);
    if (f.normalized !== null) {
      weightedSum += f.weight * f.normalized;
      validWeightSum += Math.abs(f.weight);
    }
  }

  const biasScore =
    validWeightSum > 0 ? Number(clip(weightedSum / validWeightSum, -1, 1).toFixed(2)) : 0;

  const bias: DirectionalBias = Object.freeze({
    mode: 'UNCALIBRATED_BIAS',
    score: biasScore,
    label: biasScore >= 0.15 ? 'BULLISH' : biasScore <= -0.15 ? 'BEARISH' : 'NEUTRAL',
    activeWeightRatio: totalWeightSum > 0 ? validWeightSum / totalWeightSum : 0,
    factors: factorSpecs,
  });

  // Heuristic log-space Target Range Cone (NOT a calibrated confidence interval)
  const upper: number[] = [p0];
  const mid: number[] = [p0];
  const lower: number[] = [p0];
  const safeAtrPct = Math.max(0.00015, Math.min(0.08, atrPct));
  // Drawn for the longest horizon; the chosen one only picks the values that are shown as text
  for (let h = 1; h <= CONE_MINUTES; h++) {
    const w = kMultiplier * safeAtrPct * Math.sqrt(h);
    const u = p0 * Math.exp(w);
    const l = p0 * Math.exp(-w);
    upper.push(u);
    // Expected path: the bias decides how far it leaves the center of the band
    mid.push(p0 * Math.exp(w * biasScore));
    lower.push(Math.max(Number.EPSILON, l));
  }
  const upperFinal = upper[horizonMinutes];
  const lowerFinal = lower[horizonMinutes];

  const cone: RangeCone = Object.freeze({
    mode: 'HEURISTIC',
    horizonMinutes,
    anchorTimeMs: lastFinal.closeTimeMsExclusive,
    anchorPrice: p0,
    atrValue: atr14,
    atrPct: atrPct * 100,
    kMultiplier,
    upper,
    mid,
    lower,
    upperFinal,
    lowerFinal,
    upperFinalPct: ((upperFinal - p0) / p0) * 100,
    lowerFinalPct: ((lowerFinal - p0) / p0) * 100,
    midFinalPct: ((mid[horizonMinutes] - p0) / p0) * 100,
  });

  // Deterministic Regime classification
  let regime: RegimeKind = 'RANGE';
  const medianAtrPct = (() => {
    const windowAtrs: number[] = [];
    for (let i = Math.max(1, finalBars.length - 30); i < finalBars.length; i++) {
      const r = (finalBars[i].high - finalBars[i].low) / Math.max(1e-9, finalBars[i].close);
      windowAtrs.push(r);
    }
    windowAtrs.sort((a, b) => a - b);
    return windowAtrs[Math.floor(windowAtrs.length / 2)] || atrPct;
  })();

  if (atrPct > medianAtrPct * 1.9) {
    regime = 'VOLATILE';
  } else if (emaFast !== null && emaSlow !== null) {
    const spreadRatio = (emaFast - emaSlow) / atrFloor;
    if (spreadRatio >= 0.65) regime = 'TREND_UP';
    else if (spreadRatio <= -0.65) regime = 'TREND_DOWN';
    else regime = 'RANGE';
  }

  return Object.freeze({
    ...baseModel,
    blockedReason: 'NONE',
    atr14,
    atrPct: atrPct * 100,
    emaFast,
    emaSlow,
    rsi14,
    vwapApprox,
    regime,
    cone,
    bias,
  });
}
