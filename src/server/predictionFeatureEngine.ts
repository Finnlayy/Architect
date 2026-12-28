import type { MtfConfluenceItem, Prediction30mBias, QuantumBandsReadout } from '../shared/prediction30mContracts';
import type { OHLCVCandle } from '../types/terminal';
import { computeInducementAnalysis, type InducementAnalysisResult } from '../engine/inducementAnalysis';
import {
  computeVolumeFootprint,
  detectActiveFVGs,
  detectActiveOrderBlocks,
} from '../engine/chartMicrostructure';
import {
  buildCandleTensor21At,
  computeSimpleAtrSeries,
} from '../shared/candlePatternTensorContracts';
import {
  CANDLE_SEQ_BAR_FEATURES,
  CANDLE_SEQ_STEPS,
  XGB_30M_FEATURE_COUNT,
  mlSymbolIdOf,
} from '../shared/mlContracts';

/**
 * Single source of truth for the 30m feature math.
 *
 * `prediction30mEngine.ts` calls these functions for the live snapshot and
 * `scripts/ml/build_dataset.ts` calls the exact same functions to produce
 * training rows, so training and live inference can never drift apart.
 */

export type TimeframeKey = '1m' | '5m' | '15m';

const TIMEFRAME_MS: Record<TimeframeKey, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
};

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, val));
}

export function calcEma(values: number[], period: number): number[] {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function calcWilderRsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) avgGain += d;
    else avgLoss -= d;
  }
  avgGain /= period;
  avgLoss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export function calcWilderAtr(candles: OHLCVCandle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  let trSum = 0;
  for (let i = 1; i <= period; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trSum += Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
  }
  let atr = trSum / period;
  for (let i = period + 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    atr = (atr * (period - 1) + tr) / period;
  }
  return Number.isFinite(atr) && atr > 0 ? atr : null;
}

export function calcVwap(candles: OHLCVCandle[], window = 40): number | null {
  const slice = candles.slice(-window);
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const v = Math.max(0, Number(c.volume) || 0);
    if (v <= 0) continue;
    pv += ((c.high + c.low + c.close) / 3) * v;
    vol += v;
  }
  return vol > 0 ? pv / vol : null;
}

export function biasFromScore(score: number): Prediction30mBias {
  if (score >= 0.14) return 'BULLISH';
  if (score <= -0.14) return 'BEARISH';
  return 'NEUTRAL';
}

export function evaluateTimeframe(candles: OHLCVCandle[], tf: TimeframeKey): MtfConfluenceItem {
  if (!candles || candles.length < 18) {
    return {
      timeframe: tf,
      bias: 'NEUTRAL',
      score: 0,
      rsi14: null,
      emaSlopePct: null,
      vwapDistPct: null,
      atrPct: null,
      barsCount: candles?.length || 0,
    };
  }
  const closes = candles.map((c) => c.close);
  const last = closes[closes.length - 1];
  const emaFast = calcEma(closes, 9);
  const emaSlow = calcEma(closes, 21);
  const slopeRef = emaFast[Math.max(0, emaFast.length - 5)];
  const emaSlopePct = slopeRef > 0 ? ((emaFast[emaFast.length - 1] - slopeRef) / slopeRef) * 100 : 0;
  const emaSpreadPct =
    emaSlow[emaSlow.length - 1] > 0
      ? ((emaFast[emaFast.length - 1] - emaSlow[emaSlow.length - 1]) / emaSlow[emaSlow.length - 1]) * 100
      : 0;
  const rsi14 = calcWilderRsi(closes, 14);
  const atr = calcWilderAtr(candles, 14);
  const atrPct = atr && last > 0 ? (atr / last) * 100 : null;
  const vwap = calcVwap(candles, 48);
  const vwapDistPct = vwap && vwap > 0 ? ((last - vwap) / vwap) * 100 : null;

  // Body pressure of last 3 candles
  const tail = candles.slice(-3);
  let bodySum = 0;
  let rangeSum = 0;
  for (const c of tail) {
    bodySum += c.close - c.open;
    rangeSum += Math.max(c.high - c.low, 1e-9);
  }
  const bodyPressure = clamp(bodySum / rangeSum, -1, 1);

  const normSlope = clamp(emaSlopePct / Math.max(0.08, (atrPct || 0.25) * 0.9), -1, 1);
  const normSpread = clamp(emaSpreadPct / Math.max(0.12, (atrPct || 0.25) * 1.4), -1, 1);
  const normRsi = rsi14 !== null ? clamp((rsi14 - 50) / 28, -1, 1) : 0;
  const normVwap =
    vwapDistPct !== null ? clamp(vwapDistPct / Math.max(0.18, (atrPct || 0.25) * 1.8), -1, 1) : 0;

  const score = clamp(
    normSlope * 0.3 + normSpread * 0.25 + normRsi * 0.22 + normVwap * 0.13 + bodyPressure * 0.1,
    -1,
    1
  );

  return {
    timeframe: tf,
    bias: biasFromScore(score),
    score: Number(score.toFixed(3)),
    rsi14: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
    emaSlopePct: Number(emaSlopePct.toFixed(3)),
    vwapDistPct: vwapDistPct !== null ? Number(vwapDistPct.toFixed(3)) : null,
    atrPct: atrPct !== null ? Number(atrPct.toFixed(3)) : null,
    barsCount: candles.length,
  };
}

/**
 * Adaptive Ornstein-Uhlenbeck / EWMA statistical bands around price equilibrium
 * to identify outliers (|Z| >= 2.0σ) and mean-reversion pullback potential.
 */
export function computeQuantumBands(
  candles: OHLCVCandle[],
  btcCandles: OHLCVCandle[] | null,
  anchorPrice: number
): QuantumBandsReadout {
  const calcZStats = (series: OHLCVCandle[]) => {
    const window = series.slice(-60);
    if (window.length < 15) {
      return { eq: anchorPrice, sigma: anchorPrice * 0.004, z: 0, halfLife: null as number | null };
    }
    const closes = window.map((c) => c.close);
    // EWMA equilibrium (lambda ~ 0.91 => ~21-bar responsive center)
    let eq = closes[0];
    const alpha = 0.11;
    for (let i = 1; i < closes.length; i++) {
      eq = eq * (1 - alpha) + closes[i] * alpha;
    }
    let varSum = 0;
    let wSum = 0;
    for (let i = 0; i < closes.length; i++) {
      const w = Math.pow(0.96, closes.length - 1 - i);
      const d = closes[i] - eq;
      varSum += w * d * d;
      wSum += w;
    }
    const lastPrice = closes[closes.length - 1];
    const rawStd = Math.sqrt(varSum / Math.max(wSum, 1e-9));
    const atr = calcWilderAtr(window, 14) || lastPrice * 0.003;
    const sigma = Math.max(rawStd, atr * 0.72, lastPrice * 0.0012);
    const z = clamp((lastPrice - eq) / sigma, -4, 4);

    // Ornstein-Uhlenbeck AR(1) fit on deviations x_t = c_t - eq
    const devs = closes.map((p) => p - eq);
    let num = 0;
    let den = 0;
    for (let i = 1; i < devs.length; i++) {
      num += devs[i] * devs[i - 1];
      den += devs[i - 1] * devs[i - 1];
    }
    let halfLife: number | null = null;
    if (den > 1e-12) {
      const phi = num / den;
      if (phi > 0.05 && phi < 0.995) {
        const hl = -Math.log(2) / Math.log(phi);
        if (Number.isFinite(hl) && hl > 0.5 && hl < 120) {
          halfLife = Number(hl.toFixed(1));
        }
      }
    }
    return { eq, sigma, z, halfLife };
  };

  const mainStats = calcZStats(candles);
  const btcStats = btcCandles && btcCandles.length >= 18 ? calcZStats(btcCandles) : null;
  const absZ = Math.abs(mainStats.z);
  const state = absZ >= 2.0 ? 'OUTLIER' : absZ >= 1.35 ? 'STRETCH' : 'INNER';

  // Mean-reversion pressure pulls counter to extreme Z-score, boosted by faster OU half-life
  const speedBoost = mainStats.halfLife ? clamp(12 / Math.max(3, mainStats.halfLife), 0.7, 1.35) : 1.0;
  const reversionPressure = absZ < 0.65 ? 0 : clamp((-mainStats.z / 2.4) * speedBoost, -1, 1);

  return {
    equilibrium: mainStats.eq,
    sigma: mainStats.sigma,
    zScore: Number(mainStats.z.toFixed(2)),
    halfLifeBars: mainStats.halfLife,
    reversionPressure: Number(reversionPressure.toFixed(3)),
    upper1s: mainStats.eq + mainStats.sigma,
    lower1s: mainStats.eq - mainStats.sigma,
    upper2s: mainStats.eq + mainStats.sigma * 2,
    lower2s: mainStats.eq - mainStats.sigma * 2,
    upper25s: mainStats.eq + mainStats.sigma * 2.5,
    lower25s: mainStats.eq - mainStats.sigma * 2.5,
    state,
    btcRefZScore: btcStats ? Number(btcStats.z.toFixed(2)) : null,
    btcRefSymbol: 'BTC/USD',
  };
}

export interface SmcScoreResult {
  result: InducementAnalysisResult;
  score: number;
  available: boolean;
}

/** SMC / inducement score on the 5m structure, identical to the live factor. */
export function computeSmcScore(candles5m: OHLCVCandle[]): SmcScoreResult {
  const indCandles = candles5m.length >= 24 ? candles5m : [];
  if (!indCandles.length) {
    // Keep the caller's fallback contract (analysis object) intact.
    const empty = computeInducementAnalysis({
      visibleCandles: candles5m,
      fastEma: calcEma(candles5m.map((c) => c.close), 9),
      slowEma: calcEma(candles5m.map((c) => c.close), 21),
      fastEmaPeriod: 9,
      slowEmaPeriod: 21,
      sensitivity: 'AUSGEWOGEN',
      compactMode: false,
    });
    return { result: empty, score: 0, available: false };
  }

  const indFast = calcEma(indCandles.map((c) => c.close), 9);
  const indSlow = calcEma(indCandles.map((c) => c.close), 21);
  const result = computeInducementAnalysis({
    visibleCandles: indCandles,
    fastEma: indFast,
    slowEma: indSlow,
    fastEmaPeriod: 9,
    slowEmaPeriod: 21,
    sensitivity: 'AUSGEWOGEN',
    compactMode: false,
  });

  let score = 0;
  if (result.hasEnoughData) {
    if (result.bias === 'BULLISH') score += 0.42;
    else if (result.bias === 'BEARISH') score -= 0.42;
    for (const ev of result.smcEvents.slice(-3)) {
      const sign = ev.direction === 'BULLISH' ? 1 : -1;
      if (ev.kind === 'CHOCH' || ev.kind === 'SWEEP') score += sign * 0.28;
      else if (ev.kind === 'BOS') score += sign * 0.22;
      else if (ev.kind === 'IDM' && ev.status === 'SWEPT') score += sign * 0.25;
    }
    for (const d of result.rsiDivergences.slice(-1)) {
      score += (d.direction === 'BULLISH' ? 1 : -1) * (d.divergenceType === 'REGULAR' ? 0.24 : 0.14);
    }
    for (const p of result.patterns.slice(-1)) {
      score += (p.direction === 'BULLISH' ? 1 : -1) * (p.confirmed ? 0.26 : 0.1);
    }
  }

  return { result, score: clamp(score, -1, 1), available: result.hasEnoughData };
}

export interface OrderflowScoreResult {
  score: number;
  available: boolean;
}

/** FVG / OB / volume-footprint POC distance score, identical to the live factor. */
export function computeOrderflowScore(
  candles: OHLCVCandle[],
  anchorPrice: number
): OrderflowScoreResult {
  let score = 0;
  const microCandles = candles;
  if (microCandles.length >= 12 && anchorPrice > 0) {
    const fvgs = detectActiveFVGs(microCandles, 6);
    const obs = detectActiveOrderBlocks(microCandles, 4);
    const minP = Math.min(...microCandles.map((c) => c.low));
    const maxP = Math.max(...microCandles.map((c) => c.high));
    const fp = computeVolumeFootprint(microCandles, minP, maxP, 20);

    const bullFvg = fvgs.filter((z) => z.direction === 'BULLISH').length;
    const bearFvg = fvgs.filter((z) => z.direction === 'BEARISH').length;
    const bullOb = obs.filter((z) => z.direction === 'BULLISH').length;
    const bearOb = obs.filter((z) => z.direction === 'BEARISH').length;
    score += clamp((bullFvg - bearFvg) * 0.14 + (bullOb - bearOb) * 0.2, -0.65, 0.65);

    if (fp.pocBin && fp.pocBin.midPrice > 0) {
      const pocDistPct = ((anchorPrice - fp.pocBin.midPrice) / fp.pocBin.midPrice) * 100;
      score += clamp(pocDistPct * 0.5, -0.35, 0.35);
    }
  }
  return { score: clamp(score, -1, 1), available: microCandles.length >= 12 };
}

/**
 * Drops the still-forming candle. Candle objects occasionally carry an `isFinal`
 * flag; when the field is absent we drop the last bar while its close is in the future.
 */
export function closedBarsOnly(
  candles: OHLCVCandle[],
  tf: TimeframeKey,
  nowMs: number
): OHLCVCandle[] {
  if (!candles || !candles.length) return [];
  const withFlag = candles.filter((c) => {
    const flag = (c as OHLCVCandle & { isFinal?: unknown }).isFinal;
    return typeof flag === 'boolean' ? flag : true;
  });
  if (!withFlag.length) return [];
  const carriesFlag = candles.some(
    (c) => typeof (c as OHLCVCandle & { isFinal?: unknown }).isFinal === 'boolean'
  );
  if (carriesFlag) return withFlag;
  const tfMs = TIMEFRAME_MS[tf];
  const last = withFlag[withFlag.length - 1];
  if (Number.isFinite(last.time) && last.time + tfMs > nowMs) {
    return withFlag.slice(0, -1);
  }
  return withFlag;
}

/** Telemetry phase 0..1 with the exact formula of `buildTensorVectorFromSignal`. */
export function hourPhaseOf(nowMs: number): number {
  const dt = new Date(nowMs);
  const utcHours = dt.getUTCHours() + dt.getUTCMinutes() / 60;
  return (Math.sin(((utcHours - 8) / 24) * Math.PI * 2) + 1) / 2;
}

function percentReturn(candles: OHLCVCandle[]): number {
  if (candles.length < 2) return 0;
  const prev = candles[candles.length - 2].close;
  const last = candles[candles.length - 1].close;
  if (!(prev > 0) || !Number.isFinite(last)) return 0;
  return ((last - prev) / prev) * 100;
}

function relativeVolume(candles: OHLCVCandle[], lookback = 20): number {
  if (!candles.length) return 1;
  const last = candles[candles.length - 1];
  const lastVol = Number(last.volume);
  if (!Number.isFinite(lastVol) || lastVol <= 0) return 1;
  const start = Math.max(0, candles.length - 1 - lookback);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length - 1; i++) {
    const v = Number(candles[i].volume);
    if (Number.isFinite(v) && v > 0) {
      sum += v;
      count += 1;
    }
  }
  if (count === 0 || sum <= 0) return 1;
  const avg = sum / count;
  return clamp(lastVol / avg, 0, 10);
}

export interface Xgb30mFeatureInput {
  symbol: string;
  c1: OHLCVCandle[];
  c5: OHLCVCandle[];
  c15: OHLCVCandle[];
  btc5m: OHLCVCandle[] | null;
  nowMs: number;
}

/**
 * Builds the locked 24-value `XGB_30M_FEATURE_NAMES` vector.
 * Returns `null` (fail closed) whenever the window is not scoreable.
 */
export function buildXgb30mFeatureVector(input: Xgb30mFeatureInput): number[] | null {
  const symbolId = mlSymbolIdOf(input.symbol);
  if (symbolId === null) return null;

  const c1 = closedBarsOnly(input.c1, '1m', input.nowMs);
  const c5 = closedBarsOnly(input.c5, '5m', input.nowMs);
  const c15 = closedBarsOnly(input.c15, '15m', input.nowMs);
  if (c1.length < 18 || c5.length < 18 || c15.length < 18) return null;

  const lastClose = c5[c5.length - 1].close;
  if (!(lastClose > 0) || !Number.isFinite(lastClose)) return null;

  const mtf1 = evaluateTimeframe(c1, '1m');
  const mtf5 = evaluateTimeframe(c5, '5m');
  const mtf15 = evaluateTimeframe(c15, '15m');

  const btc = input.btc5m
    ? closedBarsOnly(input.btc5m, '5m', input.nowMs)
    : null;
  const quantum = computeQuantumBands(c5, btc && btc.length >= 18 ? btc : null, lastClose);
  const smc = computeSmcScore(c5);
  const orderflow = computeOrderflowScore(c1, lastClose);

  const candleIdx = c5.length - 1;
  const atrSeries = computeSimpleAtrSeries(
    c5.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })),
    14
  );
  const candle21 = buildCandleTensor21At(
    c5.map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume })),
    candleIdx,
    atrSeries
  );
  if (!candle21) return null;

  const vec = [
    mtf1.score,
    mtf5.score,
    mtf15.score,
    mtf1.rsi14 ?? 50,
    mtf5.rsi14 ?? 50,
    mtf15.rsi14 ?? 50,
    mtf1.emaSlopePct ?? 0,
    mtf5.emaSlopePct ?? 0,
    mtf15.emaSlopePct ?? 0,
    mtf5.atrPct ?? 0,
    quantum.zScore,
    quantum.reversionPressure,
    quantum.halfLifeBars ?? 0,
    smc.score,
    orderflow.score,
    percentReturn(c1),
    percentReturn(c5),
    percentReturn(c15),
    relativeVolume(c1),
    candle21[14], // t0_body_norm
    candle21[17], // t0_range_atr
    candle21[20], // t0_rvol
    hourPhaseOf(input.nowMs),
    symbolId,
  ];

  if (vec.length !== XGB_30M_FEATURE_COUNT) return null;
  return vec.every((v) => Number.isFinite(v)) ? vec : null;
}

/**
 * Builds the `[CANDLE_SEQ_STEPS, CANDLE_SEQ_BAR_FEATURES]` matrix: the last 32
 * closed 5m bars, each as 7 candle-tensor features plus its own return in %.
 * Needs at least 34 bars because the 21D builder always looks three bars back.
 */
export function buildCandleSeqMatrix(c5: OHLCVCandle[]): number[][] | null {
  if (!Array.isArray(c5) || c5.length < CANDLE_SEQ_STEPS + 2) return null;
  const ohlc = c5.map((c) => ({
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
  }));
  const atrSeries = computeSimpleAtrSeries(ohlc, 14);
  const rows: number[][] = [];
  const firstIdx = ohlc.length - CANDLE_SEQ_STEPS;

  for (let i = firstIdx; i < ohlc.length; i++) {
    const tensor = buildCandleTensor21At(ohlc, i, atrSeries);
    if (!tensor) return null;
    const prevClose = ohlc[i - 1]?.close;
    const close = ohlc[i].close;
    if (!(prevClose > 0) || !Number.isFinite(close)) return null;
    const retPct = ((close - prevClose) / prevClose) * 100;
    const row = [
      tensor[14],
      tensor[15],
      tensor[16],
      tensor[17],
      tensor[18],
      tensor[19],
      tensor[20],
      retPct,
    ];
    if (row.length !== CANDLE_SEQ_BAR_FEATURES) return null;
    rows.push(row);
  }

  if (rows.length !== CANDLE_SEQ_STEPS) return null;
  return rows.every((r) => r.every((v) => Number.isFinite(v))) ? rows : null;
}

/** Directional accuracy of a probability against a binary label, ties count as miss. */
export function directionalAccuracy(pairs: Array<{ p: number; y: 0 | 1 }>): number {
  if (!pairs.length) return 0;
  let hits = 0;
  for (const { p, y } of pairs) {
    const pred = p >= 0.5 ? 1 : 0;
    if (pred === y) hits += 1;
  }
  return hits / pairs.length;
}

export function brierScore(pairs: Array<{ p: number; y: 0 | 1 }>): number {
  if (!pairs.length) return 1;
  let sum = 0;
  for (const { p, y } of pairs) {
    const d = p - y;
    sum += d * d;
  }
  return sum / pairs.length;
}
