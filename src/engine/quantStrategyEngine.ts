import {
  BacktestPerformanceMetrics,
  BacktestTrade,
  DataProviderId,
  EquityCurvePoint,
  MonteCarloBucket,
  OHLCVCandle,
  OptimizerAlgoResult,
  OptimizerAlgorithmId,
  OptimizerBenchmarkConfig,
  OptimizerBenchmarkReport,
  OptimizerParamKey,
  OptimizerParamSpaceBound,
  PineV6AuditCheck,
  PineV6AuditResult,
  PipelineLogEvent,
  ShadowEngineSummary,
  SlTpHeatmapCell,
  StrategyDefinition,
  WalkForwardSummary,
  WalkForwardWindowResult,
} from '../types/terminal';
import {
  computeSignedCosPhi,
  evaluateRsiCosPhiSignal,
} from './rsiCosPhiStrategy';
import {
  computeBarFundingUsd,
  computeEntryFillPrice,
  computeExitFillPrice,
  computeReportedSlippageUsd,
  computeRoundTripFeeUsd,
} from './backtest/costLedger';

export const MAX_CONCURRENT_TRADES_HARD_CAP = 20;
export const OPTIMIZER_SENTINEL = -999.0;
export const OPTIMIZER_MIN_TRADES = 5;

export const DEFAULT_OPTIMIZER_BOUNDS: OptimizerParamSpaceBound[] = [
  { key: 'slAtrMult', label: 'SL ATR Mult', min: 0.6, max: 3.2, step: 0.1, defaultValue: 1.5 },
  { key: 'tpRMultiple', label: 'TP R-Multiple', min: 1.2, max: 5.5, step: 0.2, defaultValue: 2.6 },
  { key: 'minConfidenceScore', label: 'Min Confidence', min: 3, max: 8, step: 1, defaultValue: 5 },
  { key: 'volumeMultiplier', label: 'Vol Multiplier', min: 1.0, max: 2.4, step: 0.1, defaultValue: 1.2 },
  { key: 'rsiFastPeriod', label: 'Fast RSI Len', min: 4, max: 14, step: 1, defaultValue: 7 },
  { key: 'atrMinPct', label: 'Min ATR %', min: 0.05, max: 0.55, step: 0.05, defaultValue: 0.15 },
];

export interface EnrichedQuantCandle extends OHLCVCandle {
  emaFast: number;
  emaSlow: number;
  ema50: number;
  ema200: number;
  atr: number;
  atrFast: number;
  atrRatio: number;
  atrPercentile: number;
  rsiFast: number;
  zScore: number;
  cosPhi: number;
  signedCosPhi: number;
  volMa20: number;
  superTrendValue: number;
  superTrendDir: 1 | -1;
  confirmedFractalHigh: number | null;
  confirmedFractalLow: number | null;
  knnBiasScore: number; // -1..+1 weighted distance vote
}

export interface SimulationRunOutput {
  candles: EnrichedQuantCandle[];
  trades: BacktestTrade[]; // chronologically newest-first for UI parity
  pipelineEvents: PipelineLogEvent[];
  equityCurve: EquityCurvePoint[];
  metrics: BacktestPerformanceMetrics;
  shadow: ShadowEngineSummary;
  sharpeRatio: number;
  profitEfficiencyRatio: number;
}

export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function snapToStep(value: number, min: number, max: number, step: number): number {
  if (step <= 0) return clamp(value, min, max);
  const snapped = Math.round((value - min) / step) * step + min;
  return Number(clamp(snapped, min, max).toFixed(6));
}

/**
 * Parses CSV OHLCV data (Timestamp/Date, Open, High, Low, Close, Volume) safely on client/worker.
 */
export function parseCsvOhlcvCandles(csvText: string): {
  candles: OHLCVCandle[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 10) {
    throw new Error('CSV-Datei enthält zu wenige Zeilen (mindestens 10 OHLCV-Kerzen benötigt).');
  }

  const delimiter = lines[0].includes(';') ? ';' : lines[0].includes('\t') ? '\t' : ',';
  const headerCols = lines[0].split(delimiter).map((c) => c.trim().toLowerCase().replace(/['"]/g, ''));

  const hasHeader = headerCols.some((h) =>
    ['open', 'high', 'low', 'close', 'time', 'timestamp', 'date'].includes(h)
  );

  let idxTime = 0;
  let idxOpen = 1;
  let idxHigh = 2;
  let idxLow = 3;
  let idxClose = 4;
  let idxVol = 5;

  if (hasHeader) {
    const findCol = (aliases: string[], fallback: number) => {
      const i = headerCols.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));
      return i >= 0 ? i : fallback;
    };
    idxTime = findCol(['time', 'timestamp', 'date', 'datetime'], 0);
    idxOpen = findCol(['open'], 1);
    idxHigh = findCol(['high'], 2);
    idxLow = findCol(['low'], 3);
    idxClose = findCol(['close', 'last'], 4);
    idxVol = findCol(['volume', 'vol'], 5);
  }

  const startRow = hasHeader ? 1 : 0;
  const parsed: OHLCVCandle[] = [];
  let skipped = 0;

  for (let r = startRow; r < lines.length; r++) {
    const parts = lines[r].split(delimiter).map((s) => s.trim().replace(/['"]/g, ''));
    if (parts.length < 5) {
      skipped++;
      continue;
    }

    const rawTime = parts[idxTime];
    let timeMs = Number(rawTime);
    if (Number.isFinite(timeMs) && timeMs > 0) {
      if (timeMs < 1e11) timeMs *= 1000; // Convert Unix seconds to ms
    } else {
      const dt = Date.parse(rawTime);
      timeMs = Number.isFinite(dt) ? dt : Date.now() - (lines.length - r) * 60000;
    }

    const open = parseFloat(parts[idxOpen]);
    const high = parseFloat(parts[idxHigh]);
    const low = parseFloat(parts[idxLow]);
    const close = parseFloat(parts[idxClose]);
    const volume = parts[idxVol] !== undefined ? Math.max(0, parseFloat(parts[idxVol]) || 0) : 100;

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      close <= 0 ||
      high <= 0 ||
      low <= 0
    ) {
      skipped++;
      continue;
    }

    parsed.push({
      time: timeMs,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume: Math.max(1, volume),
    });
  }

  parsed.sort((a, b) => a.time - b.time);

  if (parsed.length < 40) {
    throw new Error(
      `Nur ${parsed.length} gültige OHLCV-Bars geparst (mindestens 40 Bars erforderlich).`
    );
  }
  if (skipped > 0) {
    warnings.push(`${skipped} ungültige oder leere CSV-Zeilen wurden übersprungen.`);
  }

  return { candles: parsed, warnings };
}

/**
 * Enriches OHLCV candles with VWAP, EMAs, Dual ATR + Empirical Percentile, Adaptive Fast RSI,
 * SuperTrend, non-repainting 5-Bar Williams Fractals (strict < / >, 2-bar delay), and KNN voting.
 */
export function enrichCandlesQuant(
  candles: OHLCVCandle[],
  fastPeriod: number = 9,
  slowPeriod: number = 21,
  rsiFastPeriod: number = 7,
  knnLookback: number = 140,
  knnK: number = 7
): EnrichedQuantCandle[] {
  if (candles.length === 0) return [];

  const n = candles.length;
  const kFast = 2 / (Math.max(2, fastPeriod) + 1);
  const kSlow = 2 / (Math.max(3, slowPeriod) + 1);
  const k50 = 2 / 51;
  const k200 = 2 / 201;
  const kVol = 2 / 21;
  const rsiLen = Math.max(2, Math.round(rsiFastPeriod));

  let emaFast = candles[0].close;
  let emaSlow = candles[0].close;
  let ema50 = candles[0].close;
  let ema200 = candles[0].close;
  let volMa20 = Math.max(1, candles[0].volume);

  let cumTypVol = 0;
  let cumVol = 0;
  let prevDay = new Date(candles[0].time).getUTCDate();

  let atr = Math.max(1e-6, candles[0].high - candles[0].low);
  let atrFast = atr;
  let avgGain = 0;
  let avgLoss = 0;

  // SuperTrend state
  const stFactor = 2.6;
  let upperBand = candles[0].close;
  let lowerBand = candles[0].close;
  let stDir: 1 | -1 = 1;
  let stVal = candles[0].close;

  const atrRatioHist: number[] = [];
  const featureHistory: Array<{
    fVol: number;
    fRsi: number;
    fTrend: number;
    fSt: number;
    label: 1 | -1;
  }> = [];

  const result: EnrichedQuantCandle[] = new Array(n);

  // Rolling non-repainting fractal confirmation memory (maxFractalAge = 100 bars)
  let latestFractalHigh: number | null = null;
  let latestFractalHighBar = -1;
  let latestFractalLow: number | null = null;
  let latestFractalLowBar = -1;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const day = new Date(c.time).getUTCDate();
    if (day !== prevDay) {
      cumTypVol = 0;
      cumVol = 0;
      prevDay = day;
    }

    const typPrice = (c.high + c.low + c.close) / 3;
    cumTypVol += typPrice * Math.max(1, c.volume);
    cumVol += Math.max(1, c.volume);
    const vwap = cumVol > 0 ? cumTypVol / cumVol : c.close;

    if (i > 0) {
      emaFast = c.close * kFast + emaFast * (1 - kFast);
      emaSlow = c.close * kSlow + emaSlow * (1 - kSlow);
      ema50 = c.close * k50 + ema50 * (1 - k50);
      ema200 = c.close * k200 + ema200 * (1 - k200);
      volMa20 = Math.max(1, c.volume) * kVol + volMa20 * (1 - kVol);
    }

    const prevClose = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    atr = i === 0 ? tr : (atr * 13 + tr) / 14;
    atrFast = i === 0 ? tr : (atrFast * 4 + tr) / 5;
    const atrRatio = atr > 1e-9 ? atrFast / atr : 1.0;

    atrRatioHist.push(atrRatio);
    const pWindowStart = Math.max(0, atrRatioHist.length - 100);
    let belowCount = 0;
    const pCount = atrRatioHist.length - pWindowStart;
    for (let k = pWindowStart; k < atrRatioHist.length; k++) {
      if (atrRatioHist[k] <= atrRatio) belowCount++;
    }
    const atrPercentile = (belowCount / Math.max(1, pCount)) * 100;

    // Wilder RSI on compressed period
    const delta = i > 0 ? c.close - candles[i - 1].close : 0;
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    if (i === 0) {
      avgGain = 0;
      avgLoss = 0;
    } else if (i <= rsiLen) {
      avgGain = ((avgGain * (i - 1)) + gain) / i;
      avgLoss = ((avgLoss * (i - 1)) + loss) / i;
    } else {
      avgGain = (avgGain * (rsiLen - 1) + gain) / rsiLen;
      avgLoss = (avgLoss * (rsiLen - 1) + loss) / rsiLen;
    }
    const rs = avgLoss > 1e-12 ? avgGain / avgLoss : avgGain > 0 ? 100 : 1;
    const rsiFast = avgGain === 0 && avgLoss === 0 ? 50 : 100 - 100 / (1 + rs);

    // SuperTrend band calculation
    const hl2 = (c.high + c.low) / 2;
    const rawUpper = hl2 + stFactor * atr;
    const rawLower = hl2 - stFactor * atr;
    if (i === 0) {
      upperBand = rawUpper;
      lowerBand = rawLower;
      stDir = 1;
      stVal = lowerBand;
    } else {
      upperBand = rawUpper < upperBand || prevClose > upperBand ? rawUpper : upperBand;
      lowerBand = rawLower > lowerBand || prevClose < lowerBand ? rawLower : lowerBand;
      if (stDir === -1 && c.close > upperBand) {
        stDir = 1;
      } else if (stDir === 1 && c.close < lowerBand) {
        stDir = -1;
      }
      stVal = stDir === 1 ? lowerBand : upperBand;
    }

    // Rolling 20-bar Z-Score
    const zStart = Math.max(0, i - 19);
    const zLen = i - zStart + 1;
    let sumClose = 0;
    for (let k = zStart; k <= i; k++) sumClose += candles[k].close;
    const mean20 = sumClose / zLen;
    let sumSq = 0;
    for (let k = zStart; k <= i; k++) {
      const d = candles[k].close - mean20;
      sumSq += d * d;
    }
    const std20 = Math.sqrt(sumSq / Math.max(1, zLen)) || atr * 0.5 || 1e-6;
    const zScore = (c.close - mean20) / std20;

    // Power-factor phase alignment cos(phi)
    const dirSpread = Math.abs(emaFast - emaSlow);
    const noiseFloor = Math.max(atr * 1.15, c.close * 0.0005);
    const cosPhi = clamp(
      dirSpread / Math.sqrt(dirSpread * dirSpread + noiseFloor * noiseFloor),
      0.08,
      0.99
    );
    const signedCosPhi = computeSignedCosPhi(emaFast, emaSlow, atr);

    // Non-repainting 5-Bar Williams Fractal confirmation (pivot at idx = i - 2, strictly confirmed on bar i)
    if (i >= 4) {
      const pIdx = i - 2;
      const pHigh = candles[pIdx].high;
      const pLow = candles[pIdx].low;
      if (
        pHigh > candles[pIdx - 2].high &&
        pHigh > candles[pIdx - 1].high &&
        pHigh > candles[pIdx + 1].high &&
        pHigh > candles[pIdx + 2].high
      ) {
        latestFractalHigh = pHigh;
        latestFractalHighBar = pIdx;
      }
      if (
        pLow < candles[pIdx - 2].low &&
        pLow < candles[pIdx - 1].low &&
        pLow < candles[pIdx + 1].low &&
        pLow < candles[pIdx + 2].low
      ) {
        latestFractalLow = pLow;
        latestFractalLowBar = pIdx;
      }
    }

    // maxFractalAge (100 bars) purge
    if (latestFractalHigh !== null && i - latestFractalHighBar > 100) {
      latestFractalHigh = null;
    }
    if (latestFractalLow !== null && i - latestFractalLowBar > 100) {
      latestFractalLow = null;
    }

    // Euclidean distance-weighted KNN voting on confirmed historical states (no lookahead)
    const fVol = clamp(atrRatio, 0.2, 3.0) / 3.0;
    const fRsi = rsiFast / 100.0;
    const fTrend = clamp((c.close - ema200) / Math.max(1e-6, ema200), -0.15, 0.15) / 0.15;
    const fSt = stDir === 1 ? 1 : 0;

    let knnBiasScore = 0;
    if (featureHistory.length >= Math.max(12, knnK + 2)) {
      const lbStart = Math.max(0, featureHistory.length - knnLookback);
      const bestDist: number[] = [];
      const bestLabel: number[] = [];
      const kLimit = Math.max(3, Math.min(15, knnK));

      for (let h = lbStart; h < featureHistory.length - 2; h++) {
        const fh = featureHistory[h];
        const dv = fVol - fh.fVol;
        const dr = fRsi - fh.fRsi;
        const dt = fTrend - fh.fTrend;
        const ds = fSt - fh.fSt;
        const dist = Math.sqrt(dv * dv + dr * dr + dt * dt + ds * ds);

        if (bestDist.length < kLimit) {
          bestDist.push(dist);
          bestLabel.push(fh.label);
        } else {
          let maxIdx = 0;
          for (let m = 1; m < bestDist.length; m++) {
            if (bestDist[m] > bestDist[maxIdx]) maxIdx = m;
          }
          if (dist < bestDist[maxIdx]) {
            bestDist[maxIdx] = dist;
            bestLabel[maxIdx] = fh.label;
          }
        }
      }

      let bullW = 0;
      let bearW = 0;
      for (let m = 0; m < bestDist.length; m++) {
        const w = 1.0 / (bestDist[m] + 1e-4);
        if (bestLabel[m] > 0) bullW += w;
        else bearW += w;
      }
      const totalW = bullW + bearW;
      knnBiasScore = totalW > 0 ? (bullW - bearW) / totalW : 0;
    }

    // Store confirmed closed bar outcome for future neighbors (shift label backward by 2 bars: outcome known at i)
    if (i >= 2) {
      const pastBar = result[i - 2];
      const pastOutcome: 1 | -1 = c.close >= pastBar.close ? 1 : -1;
      featureHistory.push({
        fVol: clamp(pastBar.atrRatio, 0.2, 3.0) / 3.0,
        fRsi: pastBar.rsiFast / 100.0,
        fTrend: clamp((pastBar.close - pastBar.ema200) / Math.max(1e-6, pastBar.ema200), -0.15, 0.15) / 0.15,
        fSt: pastBar.superTrendDir === 1 ? 1 : 0,
        label: pastOutcome,
      });
    }

    result[i] = {
      ...c,
      vwap: Number(vwap.toPrecision(10)),
      emaFast: Number(emaFast.toPrecision(10)),
      emaSlow: Number(emaSlow.toPrecision(10)),
      ema50: Number(ema50.toPrecision(10)),
      ema200: Number(ema200.toPrecision(10)),
      atr: Number(atr.toPrecision(10)),
      atrFast: Number(atrFast.toPrecision(10)),
      atrRatio: Number(atrRatio.toFixed(4)),
      atrPercentile: Number(atrPercentile.toFixed(1)),
      rsiFast: Number(rsiFast.toFixed(2)),
      zScore: Number(zScore.toFixed(3)),
      cosPhi: Number(cosPhi.toFixed(3)),
      signedCosPhi: Number(signedCosPhi.toFixed(4)),
      volMa20: Number(volMa20.toFixed(2)),
      superTrendValue: Number(stVal.toPrecision(10)),
      superTrendDir: stDir,
      confirmedFractalHigh: latestFractalHigh,
      confirmedFractalLow: latestFractalLow,
      knnBiasScore: Number(knnBiasScore.toFixed(3)),
    };
  }

  return result;
}

/**
 * 10,000-iteration Monte Carlo Trade Sequence Permutation Simulator
 * Computes P50 / P95 / P99 Expected Maximum Drawdown % & USD + Distribution Histogram
 */
export function runMonteCarloDrawdown(
  tradeNetPnls: number[],
  initialCapital: number,
  runs: number = 10000,
  seed: number = 1337
): {
  p50Pct: number;
  p95Pct: number;
  p99Pct: number;
  p95Usd: number;
  runsExecuted: number;
  histogram: MonteCarloBucket[];
} {
  if (tradeNetPnls.length < 2 || initialCapital <= 0) {
    return {
      p50Pct: 0,
      p95Pct: 0,
      p99Pct: 0,
      p95Usd: 0,
      runsExecuted: 0,
      histogram: [],
    };
  }

  const rng = createSeededRng(seed);
  const nTrades = tradeNetPnls.length;
  const maxDdsPct = new Float64Array(runs);
  const maxDdsUsd = new Float64Array(runs);
  const baseWork = new Float64Array(nTrades);

  for (let r = 0; r < runs; r++) {
    for (let i = 0; i < nTrades; i++) baseWork[i] = tradeNetPnls[i];
    // Fisher-Yates permutation
    for (let i = nTrades - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = baseWork[i];
      baseWork[i] = baseWork[j];
      baseWork[j] = tmp;
    }

    let eq = initialCapital;
    let peak = initialCapital;
    let maxDdUsd = 0;
    let maxDdPct = 0;
    for (let i = 0; i < nTrades; i++) {
      eq = Math.max(1, eq + baseWork[i]);
      if (eq > peak) peak = eq;
      const ddUsd = peak - eq;
      const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
      if (ddUsd > maxDdUsd) maxDdUsd = ddUsd;
      if (ddPct > maxDdPct) maxDdPct = ddPct;
    }
    maxDdsPct[r] = maxDdPct;
    maxDdsUsd[r] = maxDdUsd;
  }

  const sortedPct = Array.from(maxDdsPct).sort((a, b) => a - b);
  const sortedUsd = Array.from(maxDdsUsd).sort((a, b) => a - b);

  const q = (arr: number[], p: number) => arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] || 0;
  const p50Pct = Number(q(sortedPct, 0.5).toFixed(2));
  const p95Pct = Number(q(sortedPct, 0.95).toFixed(2));
  const p99Pct = Number(q(sortedPct, 0.99).toFixed(2));
  const p95Usd = Number(q(sortedUsd, 0.95).toFixed(2));

  // Build 10-bucket histogram between min and max drawdown
  const minVal = sortedPct[0];
  const maxVal = Math.max(minVal + 0.5, sortedPct[sortedPct.length - 1]);
  const bucketsCount = 10;
  const step = (maxVal - minVal) / bucketsCount;
  const histogram: MonteCarloBucket[] = [];

  for (let b = 0; b < bucketsCount; b++) {
    const bMin = minVal + b * step;
    const bMax = b === bucketsCount - 1 ? maxVal + 0.01 : minVal + (b + 1) * step;
    let count = 0;
    for (let k = 0; k < sortedPct.length; k++) {
      if (sortedPct[k] >= bMin && sortedPct[k] < bMax) count++;
    }
    histogram.push({
      bucketLabel: `${bMin.toFixed(1)}%`,
      minPct: Number(bMin.toFixed(2)),
      maxPct: Number(bMax.toFixed(2)),
      count,
    });
  }

  return {
    p50Pct,
    p95Pct,
    p99Pct,
    p95Usd,
    runsExecuted: runs,
    histogram,
  };
}

/**
 * Shared deterministic backtest execution engine (used identically on Server and Web Worker).
 * Enforces SL-first intrabar collision realism, Max 20 Concurrent Trades cap, 2R partial TP +
 * unidirectional trailing stop, Anti-Martingale sizing, Profit Efficiency Ratio (PER), and Monte Carlo.
 */
/** One fill of the built-in logic, unrounded. A partial take-profit is a row of its own. */
export interface BuiltinTrade {
  side: 'LONG' | 'SHORT';
  entryTime: number;
  entryPrice: number;
  quantity: number;
  fee: number;
  exitTime?: number;
  exitPrice?: number;
  netPnl?: number;
}

export function simulateStrategyDeterministic(
  rawCandles: OHLCVCandle[],
  strategy: StrategyDefinition,
  activeProvider: DataProviderId = 'KRAKEN',
  symbolOverride?: string,
  options?: {
    skipMonteCarlo?: boolean;
    monteCarloRuns?: number;
    preEnriched?: EnrichedQuantCandle[];
    fastMode?: boolean;
    /** Live run on closed candles only: the last bar may open trades, and open ones stay open. */
    liveTrades?: BuiltinTrade[];
    /** Explicit warm-up boundary: bars before this index feed indicators only and never open trades. */
    evaluationStartIndex?: number;
    /** Close any remaining open positions at final bar with costs tagged as FOLD_END. */
    closeOpenAtEndAsFoldEnd?: boolean;
    /** Optional unified Cost Ledger override (otherwise falls back to strategy fields). */
    costOverride?: {
      feePctPerSide: number;
      slippageBpsPerSide: number;
      fundingBpsPer8h: number;
      instrumentType: 'SPOT' | 'PERP';
    };
  }
): SimulationRunOutput {
  const symbol = symbolOverride || strategy.symbol;
  const maxConcurrentCap = Math.min(
    MAX_CONCURRENT_TRADES_HARD_CAP,
    Math.max(1, Math.round(strategy.maxConcurrentTrades || MAX_CONCURRENT_TRADES_HARD_CAP))
  );

  const fastPeriod = strategy.advanced.fastPeriod || 9;
  const slowPeriod = strategy.advanced.slowPeriod || 21;
  const rsiFastPeriod = strategy.advanced.rsiFastPeriod || 7;
  const knnLookback = strategy.advanced.knnLookback || 140;
  const knnK = strategy.advanced.knnK || 7;
  const slFirstStrict = strategy.advanced.slFirstStrictMode ?? true;

  const candles: EnrichedQuantCandle[] = options?.preEnriched
    ? options.preEnriched
    : enrichCandlesQuant(rawCandles, fastPeriod, slowPeriod, rsiFastPeriod, knnLookback, knnK);

  interface OpenSimPosition {
    slot: number;
    side: 'LONG' | 'SHORT';
    entryTime: number;
    entryBarIdx: number;
    entryPrice: number;
    initialStopLoss: number;
    stopLossPrice: number;
    takeProfitPrice: number;
    highestPrice: number;
    lowestPrice: number;
    quantity: number;
    remainingFraction: number;
    realizedPartialUsd: number;
    partialTime?: number;
    notionalUsd: number;
    sizePctEquity: number;
    cosPhiAtEntry: number;
    partialTaken: boolean;
    breakevenArmed: boolean;
    accruedFundingUsd: number;
  }

  let equity = strategy.initialCapital;
  let peakEquity = equity;
  let maxDrawdownUsd = 0;
  let maxDrawdownPct = 0;
  let totalNotionalTradedUsd = 0;

  let shadowEquity = strategy.initialCapital;
  let shadowWins = 0;
  let shadowTotal = 0;
  let shadowStopsBroken = 0;

  let currentLossStreak = 0;
  let currentWinStreak = 0;

  const openPositions: OpenSimPosition[] = [];
  const completedTrades: BacktestTrade[] = [];
  const pipelineEvents: PipelineLogEvent[] = [];
  const equityCurve: EquityCurvePoint[] = [];
  const recentMfeRs: number[] = [];

  let peakConcurrentTrades = 0;
  let filteredSignalsCount = 0;
  let filteredByMax20Cap = 0;
  let filteredByCosPhiChop = 0;

  const exitDistribution = {
    TP: 0,
    SL: 0,
    TRAIL: 0,
    EARLY_OPP: 0,
    END_OF_DATA: 0,
    FOLD_END: 0,
  };

  const effectiveFeePct = Math.max(0, options?.costOverride?.feePctPerSide ?? strategy.feePct);
  const effectiveSlipBps = Math.max(0, options?.costOverride?.slippageBpsPerSide ?? strategy.slippageBps);
  const effectiveFundingBpsPer8h = Math.max(
    0,
    options?.costOverride?.fundingBpsPer8h ?? strategy.fundingRateBpsPer8h ?? 0
  );
  const effectiveInstrumentType: 'SPOT' | 'PERP' =
    options?.costOverride?.instrumentType ?? strategy.instrumentType ?? 'SPOT';
  const evaluationStartIndex = Math.max(2, Math.floor(options?.evaluationStartIndex ?? 2));
  const feeRate = effectiveFeePct / 100;
  const slipRate = effectiveSlipBps / 10000;
  const partialTp1R = strategy.advanced.partialTp1R ?? 2.0;
  const trailingAtrMult = strategy.advanced.trailingAtrMult ?? 1.5;
  const atrPctLow = strategy.advanced.atrPercentileLow ?? 30;
  const atrPctHigh = strategy.advanced.atrPercentileHigh ?? 70;
  const minConfidenceScore = strategy.advanced.minConfidenceScore ?? 5;
  const volumeMult = strategy.advanced.volumeMultiplier ?? 1.2;
  const atrMinPct = strategy.advanced.atrMinPct ?? 0.12;
  const antiMartingale = Boolean(strategy.advanced.antiMartingale);

  const live = options?.liveTrades;
  const recordLive = (pos: OpenSimPosition, exitTime?: number, exitPrice?: number) => {
    const row = (quantity: number, time?: number, price?: number) => {
      const oneFee = quantity * pos.entryPrice * feeRate;
      const base = { side: pos.side, entryTime: pos.entryTime, entryPrice: pos.entryPrice, quantity };
      if (time === undefined || price === undefined) return live!.push({ ...base, fee: oneFee });
      const gross = (price - pos.entryPrice) * quantity * (pos.side === 'LONG' ? 1 : -1);
      return live!.push({ ...base, fee: oneFee * 2, exitTime: time, exitPrice: price, netPnl: gross - oneFee * 2 });
    };
    if (pos.partialTime !== undefined) {
      const partialQty = pos.quantity * (1 - pos.remainingFraction);
      const move = (pos.realizedPartialUsd / partialQty) * (pos.side === 'LONG' ? 1 : -1);
      row(partialQty, pos.partialTime, pos.entryPrice + move);
    }
    row(pos.quantity * pos.remainingFraction, exitTime, exitPrice);
  };

  // Track RSI-50 momentum state machine for Adaptive RSI
  let recentOversoldBar = -999;
  let recentOverboughtBar = -999;

  for (let i = 2; i < candles.length; i++) {
    const bar = candles[i];
    const prevBar = candles[i - 1];
    const atr = bar.atr || Math.max(0.0001, bar.high - bar.low);
    const cosPhi = bar.cosPhi ?? 0.65;
    const zScore = bar.zScore ?? 0;

    // 1. Accrue period-accurate funding & check exits for open positions
    const barElapsedMs = Math.max(0, bar.time - prevBar.time);
    for (let pIdx = openPositions.length - 1; pIdx >= 0; pIdx--) {
      const pos = openPositions[pIdx];
      const openNotional = pos.notionalUsd * pos.remainingFraction;
      const barFundingUsd = computeBarFundingUsd({
        openNotionalUsd: openNotional,
        elapsedMs: barElapsedMs,
        fundingBpsPer8h: effectiveFundingBpsPer8h,
        instrumentType: effectiveInstrumentType,
      });
      if (barFundingUsd > 0) {
        pos.accruedFundingUsd += barFundingUsd;
        equity = Math.max(5, equity - barFundingUsd);
      }

      pos.highestPrice = Math.max(pos.highestPrice, bar.high);
      pos.lowestPrice = Math.min(pos.lowestPrice, bar.low);

      let exitTriggered = false;
      let exitPrice = bar.close;
      let exitReason: BacktestTrade['exitReason'] = 'TP';
      let reasonDetail = '';

      const riskDist = Math.max(1e-7, Math.abs(pos.entryPrice - pos.initialStopLoss));

      if (pos.side === 'LONG') {
        const hitSl = bar.low <= pos.stopLossPrice;
        const hitTp = bar.high >= pos.takeProfitPrice;

        // Strict SL-first collision policy when both levels are crossed inside the same OHLCV bar
        if (hitSl && (slFirstStrict || !hitTp || bar.open <= pos.stopLossPrice)) {
          exitTriggered = true;
          exitPrice = pos.stopLossPrice * (1 - slipRate);
          exitReason = pos.breakevenArmed && pos.stopLossPrice >= pos.entryPrice ? 'TRAIL' : 'SL';
          reasonDetail = pos.breakevenArmed
            ? `Unidirectional Trailing/BE Stop ausgelöst`
            : `SL-zuerst Stop-Loss (${strategy.slAtrMult}x ATR)`;
        } else {
          // 1R Breakeven + 2R 50% Partial Profit Extraction for KNN / Trailing strategies
          if (
            (strategy.templateType === 'KNN_SUPERTREND_FRACTAL' ||
              strategy.exitMode === 'TRAILING_STOP') &&
            !pos.breakevenArmed &&
            bar.high >= pos.entryPrice + riskDist
          ) {
            pos.breakevenArmed = true;
            if (pos.entryPrice > pos.stopLossPrice) {
              pos.stopLossPrice = pos.entryPrice;
            }
          }

          if (
            strategy.templateType === 'KNN_SUPERTREND_FRACTAL' &&
            !pos.partialTaken &&
            partialTp1R > 0 &&
            bar.high >= pos.entryPrice + riskDist * partialTp1R
          ) {
            const partialPx = pos.entryPrice + riskDist * partialTp1R;
            const partialQty = pos.quantity * 0.5;
            pos.realizedPartialUsd += (partialPx - pos.entryPrice) * partialQty;
            pos.remainingFraction = 0.5;
            pos.partialTaken = true;
            pos.partialTime = bar.time;
            pos.breakevenArmed = true;
            pos.stopLossPrice = Math.max(pos.stopLossPrice, pos.entryPrice);
          }

          // Unidirectional Trailing Ratchet (stopLossPrice can NEVER widen downward)
          if (
            (strategy.templateType === 'KNN_SUPERTREND_FRACTAL' ||
              strategy.exitMode === 'TRAILING_STOP') &&
            pos.breakevenArmed
          ) {
            const candidateTrail = pos.highestPrice - atr * trailingAtrMult;
            if (candidateTrail > pos.stopLossPrice) {
              pos.stopLossPrice = candidateTrail;
            }
          }

          if (hitTp) {
            exitTriggered = true;
            exitPrice = pos.takeProfitPrice * (1 - slipRate * 0.5);
            exitReason = 'TP';
            reasonDetail =
              strategy.exitMode === 'AUTO_TP_MFE'
                ? `Auto-TP MFE Quantil erreicht`
                : `Take-Profit ${strategy.tpRMultiple}R Ziel erreicht`;
          } else if (
            strategy.exitMode === 'TRAILING_STOP' &&
            pos.highestPrice - pos.entryPrice >= riskDist * 1.1 &&
            bar.close <=
              pos.highestPrice - riskDist * (strategy.advanced.profitLockGivebackR || 0.7)
          ) {
            exitTriggered = true;
            exitPrice = bar.close * (1 - slipRate);
            exitReason = 'TRAIL';
            reasonDetail = `Trailing-Stop vom Hoch (${strategy.advanced.profitLockGivebackR}R Giveback)`;
          } else if (
            strategy.exitMode === 'FRACTAL_TP' &&
            i - pos.entryBarIdx >= 4 &&
            bar.close < bar.emaFast &&
            prevBar.close >= prevBar.emaFast &&
            bar.close > pos.entryPrice
          ) {
            exitTriggered = true;
            exitPrice = bar.close;
            exitReason = 'EARLY_OPP';
            reasonDetail = `Fraktal Momentum-Flip Gewinnsicherung`;
          }
        }
      } else {
        // SHORT
        const hitSl = bar.high >= pos.stopLossPrice;
        const hitTp = bar.low <= pos.takeProfitPrice;

        if (hitSl && (slFirstStrict || !hitTp || bar.open >= pos.stopLossPrice)) {
          exitTriggered = true;
          exitPrice = pos.stopLossPrice * (1 + slipRate);
          exitReason = pos.breakevenArmed && pos.stopLossPrice <= pos.entryPrice ? 'TRAIL' : 'SL';
          reasonDetail = pos.breakevenArmed
            ? `Unidirectional Trailing/BE Stop ausgelöst`
            : `SL-zuerst Stop-Loss (${strategy.slAtrMult}x ATR)`;
        } else {
          if (
            (strategy.templateType === 'KNN_SUPERTREND_FRACTAL' ||
              strategy.exitMode === 'TRAILING_STOP') &&
            !pos.breakevenArmed &&
            bar.low <= pos.entryPrice - riskDist
          ) {
            pos.breakevenArmed = true;
            if (pos.entryPrice < pos.stopLossPrice) {
              pos.stopLossPrice = pos.entryPrice;
            }
          }

          if (
            strategy.templateType === 'KNN_SUPERTREND_FRACTAL' &&
            !pos.partialTaken &&
            partialTp1R > 0 &&
            bar.low <= pos.entryPrice - riskDist * partialTp1R
          ) {
            const partialPx = pos.entryPrice - riskDist * partialTp1R;
            const partialQty = pos.quantity * 0.5;
            pos.realizedPartialUsd += (pos.entryPrice - partialPx) * partialQty;
            pos.remainingFraction = 0.5;
            pos.partialTaken = true;
            pos.partialTime = bar.time;
            pos.breakevenArmed = true;
            pos.stopLossPrice = Math.min(pos.stopLossPrice, pos.entryPrice);
          }

          if (
            (strategy.templateType === 'KNN_SUPERTREND_FRACTAL' ||
              strategy.exitMode === 'TRAILING_STOP') &&
            pos.breakevenArmed
          ) {
            const candidateTrail = pos.lowestPrice + atr * trailingAtrMult;
            if (candidateTrail < pos.stopLossPrice) {
              pos.stopLossPrice = candidateTrail;
            }
          }

          if (hitTp) {
            exitTriggered = true;
            exitPrice = pos.takeProfitPrice * (1 + slipRate * 0.5);
            exitReason = 'TP';
            reasonDetail =
              strategy.exitMode === 'AUTO_TP_MFE'
                ? `Auto-TP MFE Quantil erreicht`
                : `Take-Profit ${strategy.tpRMultiple}R Ziel erreicht`;
          } else if (
            strategy.exitMode === 'TRAILING_STOP' &&
            pos.entryPrice - pos.lowestPrice >= riskDist * 1.1 &&
            bar.close >=
              pos.lowestPrice + riskDist * (strategy.advanced.profitLockGivebackR || 0.7)
          ) {
            exitTriggered = true;
            exitPrice = bar.close * (1 + slipRate);
            exitReason = 'TRAIL';
            reasonDetail = `Trailing-Stop vom Tief (${strategy.advanced.profitLockGivebackR}R Giveback)`;
          } else if (
            strategy.exitMode === 'FRACTAL_TP' &&
            i - pos.entryBarIdx >= 4 &&
            bar.close > bar.emaFast &&
            prevBar.close <= prevBar.emaFast &&
            bar.close < pos.entryPrice
          ) {
            exitTriggered = true;
            exitPrice = bar.close;
            exitReason = 'EARLY_OPP';
            reasonDetail = `Fraktal Momentum-Flip Gewinnsicherung`;
          }
        }
      }

      if (!exitTriggered && i === candles.length - 1 && !live) {
        exitTriggered = true;
        if (options?.closeOpenAtEndAsFoldEnd) {
          exitPrice = computeExitFillPrice(bar.close, pos.side, effectiveSlipBps, 1.0).fillPrice;
          exitReason = 'FOLD_END';
          reasonDetail = 'Fensterende (FOLD_END mit Kosten geschlossen)';
        } else {
          exitPrice = bar.close;
          exitReason = 'END_OF_DATA';
          reasonDetail = 'Ende des Backtest-Zeitraums (Mark-to-Market)';
        }
      }

      if (exitTriggered) {
        openPositions.splice(pIdx, 1);
        if (live) recordLive(pos, bar.time, exitPrice);

        const priceDelta =
          pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
        const remainingQty = pos.quantity * pos.remainingFraction;
        const grossPnlUsd = pos.realizedPartialUsd + priceDelta * remainingQty;
        const feeUsd = computeRoundTripFeeUsd(pos.notionalUsd, effectiveFeePct);
        const slippageUsd = computeReportedSlippageUsd(pos.notionalUsd, effectiveSlipBps);
        const fundingUsd = pos.accruedFundingUsd;
        const netPnlUsd = grossPnlUsd - feeUsd - fundingUsd;
        const marginAllocated = Math.max(1, pos.notionalUsd / Math.max(1, strategy.leverage));
        const returnPct = (netPnlUsd / marginAllocated) * 100;
        const rMultiple = netPnlUsd / Math.max(0.01, riskDist * pos.quantity);

        if (netPnlUsd > 0) {
          currentWinStreak++;
          currentLossStreak = 0;
        } else {
          currentLossStreak++;
          currentWinStreak = 0;
        }

        const mfePriceDelta =
          pos.side === 'LONG'
            ? Math.max(0, pos.highestPrice - pos.entryPrice)
            : Math.max(0, pos.entryPrice - pos.lowestPrice);
        const maePriceDelta =
          pos.side === 'LONG'
            ? Math.max(0, pos.entryPrice - pos.lowestPrice)
            : Math.max(0, pos.highestPrice - pos.entryPrice);

        const mfePct = (mfePriceDelta / pos.entryPrice) * 100;
        const maePct = (maePriceDelta / pos.entryPrice) * 100;
        recentMfeRs.push(mfePriceDelta / riskDist);

        // Funding was already deducted period-by-period from equity during holding; do not double-deduct here.
        equity = Math.max(5, equity + (grossPnlUsd - feeUsd));

        const shadowNetPnl = -grossPnlUsd - feeUsd;
        shadowEquity = Math.max(5, shadowEquity + shadowNetPnl);
        shadowTotal++;
        if (shadowNetPnl > 0) shadowWins++;
        if (exitReason === 'SL') shadowStopsBroken++;

        if (exitReason in exitDistribution) {
          exitDistribution[exitReason as keyof typeof exitDistribution]++;
        }

        const tradeNum = completedTrades.length + 1;
        const decimals = bar.close < 0.05 ? 6 : bar.close < 2 ? 4 : 2;

        completedTrades.push({
          id: `TRD-${tradeNum}`,
          tradeNumber: tradeNum,
          symbol,
          provider: activeProvider,
          side: pos.side,
          entryTime: pos.entryTime,
          exitTime: bar.time,
          entryPrice: Number(pos.entryPrice.toFixed(decimals)),
          exitPrice: Number(exitPrice.toFixed(decimals)),
          stopLossPrice: Number(pos.stopLossPrice.toFixed(decimals)),
          takeProfitPrice: Number(pos.takeProfitPrice.toFixed(decimals)),
          quantity: Number(pos.quantity.toFixed(4)),
          notionalUsd: Number(pos.notionalUsd.toFixed(2)),
          sizePctEquity: Number(pos.sizePctEquity.toFixed(1)),
          grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
          feeUsd: Number(feeUsd.toFixed(2)),
          slippageUsd: Number(slippageUsd.toFixed(2)),
          fundingUsd: Number(fundingUsd.toFixed(4)),
          netPnlUsd: Number(netPnlUsd.toFixed(2)),
          returnPct: Number(returnPct.toFixed(2)),
          rMultiple: Number(rMultiple.toFixed(2)),
          mfePct: Number(mfePct.toFixed(2)),
          maePct: Number(maePct.toFixed(2)),
          exitReason,
          reasonDetail,
          cosPhiAtEntry: pos.cosPhiAtEntry,
          concurrentSlot: pos.slot,
        });

        if (!options?.fastMode && pipelineEvents.length < 160) {
          pipelineEvents.unshift({
            id: `EVT-EXIT-${tradeNum}-${bar.time}`,
            timestamp: bar.time,
            action: 'EXIT',
            symbol,
            side: pos.side,
            price: Number(exitPrice.toFixed(decimals)),
            sizePctEquity: Number(pos.sizePctEquity.toFixed(1)),
            pnlUsd: Number(netPnlUsd.toFixed(2)),
            returnPct: Number(returnPct.toFixed(2)),
            reason: reasonDetail,
            stage: 'LOGGER',
            activeSlots: openPositions.length,
          });
        }
      }
    }

    // Track Adaptive RSI Regime thresholds
    const bullMacro = bar.close >= bar.ema200;
    const atrExpanding = bar.atrRatio >= 1.15;
    let rsiOsThresh = 25;
    let rsiObThresh = 75;
    if (bullMacro && atrExpanding) {
      rsiOsThresh = 40;
      rsiObThresh = 85;
    } else if (!bullMacro && atrExpanding) {
      rsiOsThresh = 15;
      rsiObThresh = 60;
    } else if (!bullMacro) {
      rsiOsThresh = 20;
      rsiObThresh = 80;
    }
    if (bar.rsiFast <= rsiOsThresh) recentOversoldBar = i;
    if (bar.rsiFast >= rsiObThresh) recentOverboughtBar = i;

    // 2. Evaluate Strategy Entry Signal on closed bar
    let rawSignalSide: 'LONG' | 'SHORT' | null = null;
    let entryReasonText = '';

    const emaFast = bar.emaFast;
    const emaSlow = bar.emaSlow;
    const prevFast = prevBar.emaFast;
    const prevSlow = prevBar.emaSlow;
    const vwap = bar.vwap || bar.close;

    if (strategy.templateType === 'KNN_SUPERTREND_FRACTAL') {
      // 4-Regime Adaptive RSI-50 confirmation + ATR Percentile Filter + KNN Voting + Williams Fractal Structure
      const atrPctOkLong = bar.atrPercentile <= atrPctLow || bar.atrPercentile >= atrPctHigh;
      const rsiConfirmLong =
        i - recentOversoldBar <= 16 && bar.rsiFast >= 50 && prevBar.rsiFast < 55;
      const rsiConfirmShort =
        i - recentOverboughtBar <= 16 && bar.rsiFast <= 50 && prevBar.rsiFast > 45;

      const fractalBreakLong =
        bar.confirmedFractalHigh !== null &&
        bar.close > bar.confirmedFractalHigh &&
        prevBar.close <= bar.confirmedFractalHigh;
      const fractalBreakShort =
        bar.confirmedFractalLow !== null &&
        bar.close < bar.confirmedFractalLow &&
        prevBar.close >= bar.confirmedFractalLow;

      const longKnnOk = bar.knnBiasScore >= 0.05 && bar.superTrendDir === 1;
      const shortKnnOk = bar.knnBiasScore <= -0.05 && bar.superTrendDir === -1;

      if ((rsiConfirmLong || fractalBreakLong) && longKnnOk && atrPctOkLong) {
        rawSignalSide = 'LONG';
        entryReasonText = `KNN SuperTrend (+${(bar.knnBiasScore * 100).toFixed(0)}%) · RSI(${rsiFastPeriod})=${bar.rsiFast.toFixed(1)} · ATR-Pctl ${bar.atrPercentile.toFixed(0)}%`;
      } else if (
        (rsiConfirmShort || fractalBreakShort) &&
        shortKnnOk &&
        bar.atrPercentile >= Math.min(60, atrPctHigh)
      ) {
        rawSignalSide = 'SHORT';
        entryReasonText = `KNN SuperTrend (${(bar.knnBiasScore * 100).toFixed(0)}%) · RSI(${rsiFastPeriod})=${bar.rsiFast.toFixed(1)} · ATR-Pctl ${bar.atrPercentile.toFixed(0)}%`;
      }
    } else if (strategy.templateType === 'STORY_ZONE_LIQUIDITY') {
      // STRAT-001: Intra-Session Story-Zone Liquidity Breakout (Sweep of confirmed Williams Fractal + BOS close)
      const atrPctOk = (atr / bar.close) * 100 >= atrMinPct;
      if (
        atrPctOk &&
        bar.confirmedFractalHigh !== null &&
        bar.close > bar.confirmedFractalHigh &&
        bar.close > vwap &&
        bar.volume >= bar.volMa20 * Math.max(1.0, volumeMult * 0.9)
      ) {
        rawSignalSide = 'LONG';
        entryReasonText = `Story-Zone Liquidity Sweep High (${bar.confirmedFractalHigh.toFixed(2)}) + BOS`;
      } else if (
        atrPctOk &&
        bar.confirmedFractalLow !== null &&
        bar.close < bar.confirmedFractalLow &&
        bar.close < vwap &&
        bar.volume >= bar.volMa20 * Math.max(1.0, volumeMult * 0.9)
      ) {
        rawSignalSide = 'SHORT';
        entryReasonText = `Story-Zone Liquidity Sweep Low (${bar.confirmedFractalLow.toFixed(2)}) + BOS`;
      }
    } else if (strategy.templateType === 'NEURAL_SCORING_TREND') {
      // STRAT-002 / Optimizer Neural Scoring Strategy (Score sum matching advanced_optimizer.py)
      let longScore = 0;
      let shortScore = 0;
      if (bar.close > bar.ema50) longScore += 2;
      else shortScore += 2;
      if (bar.ema50 > bar.ema200) longScore += 2;
      else shortScore += 2;
      if (bar.volume > bar.volMa20 * volumeMult) {
        longScore += 1;
        shortScore += 1;
      }
      if ((atr / bar.close) * 100 >= atrMinPct) {
        longScore += 1;
        shortScore += 1;
      }
      if (bar.rsiFast < 80 && bar.rsiFast > 45) longScore += 1;
      if (bar.rsiFast > 20 && bar.rsiFast < 55) shortScore += 1;
      if (bar.superTrendDir === 1) longScore += 1;
      else shortScore += 1;

      if (longScore >= minConfidenceScore && bar.close > bar.ema200 && prevBar.close <= prevBar.ema50) {
        rawSignalSide = 'LONG';
        entryReasonText = `Neural Scoring Trend LONG (Score ${longScore}/8 ≥ ${minConfidenceScore})`;
      } else if (
        shortScore >= minConfidenceScore &&
        bar.close < bar.ema200 &&
        prevBar.close >= prevBar.ema50
      ) {
        rawSignalSide = 'SHORT';
        entryReasonText = `Neural Scoring Trend SHORT (Score ${shortScore}/8 ≥ ${minConfidenceScore})`;
      } else if (longScore >= minConfidenceScore + 1 && bar.superTrendDir === 1 && prevBar.superTrendDir === -1) {
        rawSignalSide = 'LONG';
        entryReasonText = `Neural Scoring SuperTrend Flip LONG (${longScore}/8)`;
      } else if (shortScore >= minConfidenceScore + 1 && bar.superTrendDir === -1 && prevBar.superTrendDir === 1) {
        rawSignalSide = 'SHORT';
        entryReasonText = `Neural Scoring SuperTrend Flip SHORT (${shortScore}/8)`;
      }
    } else if (strategy.templateType === 'SIGMA_ZSCORE') {
      const zThresh = strategy.advanced.zScoreThreshold || 1.4;
      if (zScore <= -zThresh && bar.close > bar.open) {
        rawSignalSide = 'LONG';
        entryReasonText = `Z-Score oversold reversion (Z=${zScore.toFixed(2)})`;
      } else if (zScore >= zThresh && bar.close < bar.open) {
        rawSignalSide = 'SHORT';
        entryReasonText = `Z-Score overbought reversion (Z=${zScore.toFixed(2)})`;
      }
    } else if (strategy.templateType === 'ATR_BREAKOUT') {
      const prevHigh = Math.max(prevBar.high, candles[i - 2].high);
      const prevLow = Math.min(prevBar.low, candles[i - 2].low);
      if (bar.close > prevHigh && emaFast >= emaSlow) {
        rawSignalSide = 'LONG';
        entryReasonText = `ATR structure breakout above 2-bar high + VWAP`;
      } else if (bar.close < prevLow && emaFast <= emaSlow) {
        rawSignalSide = 'SHORT';
        entryReasonText = `ATR structure breakdown below 2-bar low`;
      }
    } else if (strategy.templateType === 'RSI_COS_PHI') {
      const signal = evaluateRsiCosPhiSignal(bar.rsiFast, bar.signedCosPhi, {
        rsi: prevBar.rsiFast,
        signedCosPhi: prevBar.signedCosPhi,
      });
      if (signal === 'LONG') {
        rawSignalSide = 'LONG';
        entryReasonText = `RSI(14)=${bar.rsiFast.toFixed(1)} < 30 + cos(φ)=${bar.signedCosPhi.toFixed(2)} > 0.60`;
      } else if (signal === 'SHORT') {
        rawSignalSide = 'SHORT';
        entryReasonText = `RSI(14)=${bar.rsiFast.toFixed(1)} > 70 + cos(φ)=${bar.signedCosPhi.toFixed(2)} < -0.60`;
      }
    } else if (strategy.templateType === 'FLIP_SENSOR_1M') {
      if (
        bar.close > vwap &&
        prevBar.close <= (prevBar.vwap || prevBar.close) &&
        emaFast >= emaSlow * 0.999
      ) {
        rawSignalSide = 'LONG';
        entryReasonText = `VWAP microstructure flip + positive delta`;
      } else if (
        bar.close < vwap &&
        prevBar.close >= (prevBar.vwap || prevBar.close) &&
        emaFast <= emaSlow * 1.001
      ) {
        rawSignalSide = 'SHORT';
        entryReasonText = `VWAP microstructure rejection + negative delta`;
      }
    } else {
      // SNIPER_FUSION / MTF_CISD / CUSTOM
      const crossUp = emaFast > emaSlow && prevFast <= prevSlow;
      const crossDown = emaFast < emaSlow && prevFast >= prevSlow;
      const trendPullbackLong =
        emaFast > emaSlow &&
        prevBar.low <= emaFast &&
        bar.close > emaFast &&
        bar.close > prevBar.high &&
        i % 3 === 0;
      const trendPullbackShort =
        emaFast < emaSlow &&
        prevBar.high >= emaFast &&
        bar.close < emaFast &&
        bar.close < prevBar.low &&
        i % 3 === 0;

      if (crossUp || trendPullbackLong) {
        rawSignalSide = 'LONG';
        entryReasonText = crossUp
          ? `EMA(${fastPeriod}/${slowPeriod}) crossover + cos(φ)=${cosPhi.toFixed(2)}`
          : `MTF CISD pullback continuation above EMA(${fastPeriod})`;
      } else if (crossDown || trendPullbackShort) {
        rawSignalSide = 'SHORT';
        entryReasonText = crossDown
          ? `EMA(${fastPeriod}/${slowPeriod}) crossunder + cos(φ)=${cosPhi.toFixed(2)}`
          : `MTF CISD breakdown continuation below EMA(${fastPeriod})`;
      }
    }

    if (rawSignalSide === 'LONG' && strategy.direction === 'SHORT') rawSignalSide = null;
    if (rawSignalSide === 'SHORT' && strategy.direction === 'LONG') rawSignalSide = null;

    if (i >= evaluationStartIndex && rawSignalSide && (live || i < candles.length - 1)) {
      const decimals = bar.close < 0.05 ? 6 : bar.close < 2 ? 4 : 2;

      if (openPositions.length >= maxConcurrentCap) {
        filteredSignalsCount++;
        filteredByMax20Cap++;
        if (!options?.fastMode && pipelineEvents.length < 160) {
          pipelineEvents.unshift({
            id: `EVT-FILT-CAP-${i}-${bar.time}`,
            timestamp: bar.time,
            action: 'FILTERED',
            symbol,
            side: rawSignalSide,
            price: Number(bar.close.toFixed(decimals)),
            sizePctEquity: 0,
            reason: `Max ${maxConcurrentCap} gleichzeitige Trades erreicht (${openPositions.length}/${maxConcurrentCap})`,
            stage: 'CHECK',
            activeSlots: openPositions.length,
          });
        }
      } else if (
        strategy.templateType !== 'RSI_COS_PHI' &&
        cosPhi < (strategy.advanced.cosPhiThreshold || 0.25)
      ) {
        filteredSignalsCount++;
        filteredByCosPhiChop++;
        if (!options?.fastMode && pipelineEvents.length < 160) {
          pipelineEvents.unshift({
            id: `EVT-FILT-PHI-${i}-${bar.time}`,
            timestamp: bar.time,
            action: 'FILTERED',
            symbol,
            side: rawSignalSide,
            price: Number(bar.close.toFixed(decimals)),
            sizePctEquity: 0,
            reason: `cos(φ)=${cosPhi.toFixed(2)} unter Chop-Schwelle ${strategy.advanced.cosPhiThreshold}`,
            stage: 'CHECK',
            activeSlots: openPositions.length,
          });
        }
      } else {
        const entryPrice = computeEntryFillPrice(bar.close, rawSignalSide, effectiveSlipBps).fillPrice;
        const slDistance = Math.max(entryPrice * 0.0025, atr * strategy.slAtrMult);

        let effectiveTpR = strategy.tpRMultiple;
        if (strategy.exitMode === 'AUTO_TP_MFE' && recentMfeRs.length >= 5) {
          const windowSlice = recentMfeRs
            .slice(-(strategy.advanced.mfeQuantileWindow || 20))
            .sort((a, b) => a - b);
          const qIdx = Math.min(
            windowSlice.length - 1,
            Math.floor(windowSlice.length * (strategy.advanced.mfeQuantileTarget || 0.7))
          );
          effectiveTpR = Math.max(1.1, Math.min(6.0, Number(windowSlice[qIdx].toFixed(2))));
        }

        const tpDistance = slDistance * effectiveTpR;
        const stopLossPrice =
          rawSignalSide === 'LONG' ? entryPrice - slDistance : entryPrice + slDistance;
        const takeProfitPrice =
          rawSignalSide === 'LONG' ? entryPrice + tpDistance : entryPrice - tpDistance;

        // Anti-Martingale Scaling: reduce risk on loss streak, modestly compound on win streak
        let antiMartingaleMult = 1.0;
        if (antiMartingale) {
          if (currentLossStreak >= 2) {
            antiMartingaleMult = Math.max(0.45, Math.pow(0.75, currentLossStreak - 1));
          } else if (currentWinStreak >= 2) {
            antiMartingaleMult = Math.min(1.4, 1 + Math.log1p(currentWinStreak - 1) * 0.22);
          }
        }

        // Square-root volatility scaling penalty when ATR expands
        const volScaling = 1 / Math.sqrt(Math.max(0.75, bar.atrRatio));

        const riskBudgetUsd =
          equity * (strategy.riskPerTradePct / 100) * antiMartingaleMult * volScaling;
        const rawNotional =
          (riskBudgetUsd / (slDistance / entryPrice)) * Math.min(1.4, cosPhi + 0.35);
        const maxNotionalPerSlot =
          (equity * strategy.leverage) / Math.max(2, Math.min(8, maxConcurrentCap / 2));
        const notionalUsd = Math.max(10, Math.min(rawNotional, maxNotionalPerSlot));
        const marginUsedUsd = notionalUsd / Math.max(1, strategy.leverage);
        const sizePctEquity = Math.min(100, (marginUsedUsd / Math.max(1, equity)) * 100);
        const quantity = notionalUsd / entryPrice;
        totalNotionalTradedUsd += notionalUsd;

        const slotNumber = openPositions.length + 1;
        openPositions.push({
          slot: slotNumber,
          side: rawSignalSide,
          entryTime: bar.time,
          entryBarIdx: i,
          entryPrice,
          initialStopLoss: stopLossPrice,
          stopLossPrice,
          takeProfitPrice,
          highestPrice: bar.high,
          lowestPrice: bar.low,
          quantity,
          remainingFraction: 1.0,
          realizedPartialUsd: 0,
          notionalUsd,
          sizePctEquity,
          cosPhiAtEntry: cosPhi,
          partialTaken: false,
          breakevenArmed: false,
          accruedFundingUsd: 0,
        });

        peakConcurrentTrades = Math.max(peakConcurrentTrades, openPositions.length);

        if (!options?.fastMode && pipelineEvents.length < 160) {
          pipelineEvents.unshift({
            id: `EVT-ENT-${i}-${bar.time}`,
            timestamp: bar.time,
            action: 'ENTER',
            symbol,
            side: rawSignalSide,
            price: Number(entryPrice.toFixed(decimals)),
            sizePctEquity: Number(sizePctEquity.toFixed(1)),
            reason: entryReasonText,
            stage: 'EXECUTOR',
            activeSlots: openPositions.length,
          });
        }
      }
    }

    // 3. Record Equity & Drawdown Curve
    let floatingPnl = 0;
    for (const pos of openPositions) {
      const diff = pos.side === 'LONG' ? bar.close - pos.entryPrice : pos.entryPrice - bar.close;
      floatingPnl += pos.realizedPartialUsd + diff * pos.quantity * pos.remainingFraction;
    }
    const markEquity = Math.max(5, equity + floatingPnl);
    peakEquity = Math.max(peakEquity, markEquity);
    const ddUsd = Math.max(0, peakEquity - markEquity);
    const ddPct = peakEquity > 0 ? (ddUsd / peakEquity) * 100 : 0;
    maxDrawdownUsd = Math.max(maxDrawdownUsd, ddUsd);
    maxDrawdownPct = Math.max(maxDrawdownPct, ddPct);

    if (!options?.fastMode) {
      equityCurve.push({
        time: bar.time,
        equity: Number(markEquity.toFixed(2)),
        drawdownPct: Number(ddPct.toFixed(2)),
        drawdownUsd: Number(ddUsd.toFixed(2)),
        shadowEquity: Number(shadowEquity.toFixed(2)),
        openTradesCount: openPositions.length,
        price: bar.close,
      });
    }
  }

  if (live) for (const pos of openPositions) recordLive(pos);

  // Aggregate metrics
  const winningList = completedTrades.filter((t) => t.netPnlUsd > 0);
  const losingList = completedTrades.filter((t) => t.netPnlUsd <= 0);
  const grossProfitUsd = winningList.reduce((acc, t) => acc + t.netPnlUsd, 0);
  const grossLossUsd = Math.abs(losingList.reduce((acc, t) => acc + t.netPnlUsd, 0));
  const totalFeesUsd = completedTrades.reduce((acc, t) => acc + t.feeUsd, 0);
  const netProfitUsd = equity - strategy.initialCapital;
  const netReturnPct = (netProfitUsd / Math.max(1, strategy.initialCapital)) * 100;
  const profitFactor =
    grossLossUsd > 0 ? grossProfitUsd / grossLossUsd : grossProfitUsd > 0 ? 9.99 : 0;
  const winRatePct =
    completedTrades.length > 0 ? (winningList.length / completedTrades.length) * 100 : 0;

  const avgWinUsd = winningList.length > 0 ? grossProfitUsd / winningList.length : 0;
  const avgLossUsd = losingList.length > 0 ? -grossLossUsd / losingList.length : 0;
  const expectancyUsd =
    completedTrades.length > 0 ? netProfitUsd / completedTrades.length : 0;

  // Profit Efficiency Ratio (PER) = Net Profit / Total Notional Volume Traded (%)
  const profitEfficiencyRatio =
    totalNotionalTradedUsd > 0 ? (netProfitUsd / totalNotionalTradedUsd) * 100 : 0;

  const returnsList = completedTrades.map((t) => t.returnPct);
  const meanRet =
    returnsList.length > 0
      ? returnsList.reduce((a, b) => a + b, 0) / returnsList.length
      : 0;
  const varianceRet =
    returnsList.length > 1
      ? returnsList.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / (returnsList.length - 1)
      : 1;
  const stdRet = Math.sqrt(varianceRet) || 1e-6;
  const downsideVariance =
    returnsList.length > 1
      ? returnsList
          .filter((r) => r < 0)
          .reduce((a, b) => a + Math.pow(b, 2), 0) / Math.max(1, returnsList.length)
      : 1;
  const downsideStd = Math.sqrt(downsideVariance) || 1e-6;

  const sharpeRatio =
    returnsList.length > 1 && stdRet > 1e-6
      ? (meanRet / stdRet) * Math.sqrt(Math.min(252, returnsList.length))
      : 0;
  const sortinoRatio =
    returnsList.length > 1 && downsideStd > 1e-6
      ? (meanRet / downsideStd) * Math.sqrt(Math.min(252, returnsList.length))
      : 0;
  const tradeQualityMuSigma = returnsList.length > 1 && stdRet > 1e-6 ? meanRet / stdRet : 0;
  const recoveryFactor =
    maxDrawdownUsd > 0 ? netProfitUsd / maxDrawdownUsd : netProfitUsd > 0 ? 5.0 : 0;

  const avgMfePct =
    completedTrades.length > 0
      ? completedTrades.reduce((a, t) => a + t.mfePct, 0) / completedTrades.length
      : 0;
  const avgMaePct =
    completedTrades.length > 0
      ? completedTrades.reduce((a, t) => a + t.maePct, 0) / completedTrades.length
      : 0;

  const mc = options?.skipMonteCarlo
    ? {
        p50Pct: maxDrawdownPct,
        p95Pct: maxDrawdownPct,
        p99Pct: maxDrawdownPct,
        p95Usd: maxDrawdownUsd,
        runsExecuted: 0,
        histogram: [] as MonteCarloBucket[],
      }
    : runMonteCarloDrawdown(
        completedTrades.map((t) => t.netPnlUsd),
        strategy.initialCapital,
        options?.monteCarloRuns ?? 10000
      );

  const lastCandle = candles[candles.length - 1];
  const currentCosPhi = lastCandle?.cosPhi ?? 0.72;
  const sortedMfe = [...recentMfeRs].sort((a, b) => a - b);
  const adaptiveMfeQuantileR =
    sortedMfe.length > 0
      ? Number(sortedMfe[Math.floor(sortedMfe.length * 0.7)].toFixed(2))
      : strategy.tpRMultiple;

  const inverseNetPnlUsd = Number((shadowEquity - strategy.initialCapital).toFixed(2));
  const inverseReturnPct = Number(
    ((inverseNetPnlUsd / Math.max(1, strategy.initialCapital)) * 100).toFixed(2)
  );
  const inverseWinRatePct =
    shadowTotal > 0 ? Number(((shadowWins / shadowTotal) * 100).toFixed(1)) : 0;

  const shadow: ShadowEngineSummary = {
    enabled: strategy.advanced.enableShadowEngine,
    currentCosPhi,
    phaseState:
      currentCosPhi >= 0.65
        ? 'ACTIVE_POWER'
        : currentCosPhi <= 0.35
        ? 'REACTIVE_CHOP'
        : 'REGIME_FLIP',
    inverseNetPnlUsd,
    inverseReturnPct,
    inverseWinRatePct,
    shadowStopsBrokenCount: shadowStopsBroken,
    adaptiveMfeQuantileR,
    recommendation:
      inverseNetPnlUsd > netProfitUsd
        ? 'Shadow-Gegenlauf übertrifft Primärstrategie – Regime-Inversion aktiv prüfen.'
        : `Primärstrategie dominiert (+${netReturnPct.toFixed(1)}% vs. Shadow ${inverseReturnPct.toFixed(1)}%). Auto-TP Quantil: ${adaptiveMfeQuantileR}R.`,
  };

  const metrics: BacktestPerformanceMetrics = {
    initialCapital: strategy.initialCapital,
    finalEquity: Number(equity.toFixed(2)),
    netProfitUsd: Number(netProfitUsd.toFixed(2)),
    netReturnPct: Number(netReturnPct.toFixed(2)),
    grossProfitUsd: Number(grossProfitUsd.toFixed(2)),
    grossLossUsd: Number(grossLossUsd.toFixed(2)),
    totalFeesUsd: Number(totalFeesUsd.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    totalTrades: completedTrades.length,
    winningTrades: winningList.length,
    losingTrades: losingList.length,
    winRatePct: Number(winRatePct.toFixed(1)),
    avgWinUsd: Number(avgWinUsd.toFixed(2)),
    avgLossUsd: Number(avgLossUsd.toFixed(2)),
    expectancyUsd: Number(expectancyUsd.toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
    sortinoRatio: Number(sortinoRatio.toFixed(2)),
    tradeQualityMuSigma: Number(tradeQualityMuSigma.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    maxDrawdownUsd: Number(maxDrawdownUsd.toFixed(2)),
    recoveryFactor: Number(recoveryFactor.toFixed(2)),
    avgMfePct: Number(avgMfePct.toFixed(2)),
    avgMaePct: Number(avgMaePct.toFixed(2)),
    peakConcurrentTrades,
    maxConcurrentLimit: maxConcurrentCap,
    filteredSignalsCount,
    filteredByMax20Cap,
    filteredByCosPhiChop,
    profitEfficiencyRatio: Number(profitEfficiencyRatio.toFixed(3)),
    totalNotionalTradedUsd: Number(totalNotionalTradedUsd.toFixed(2)),
    monteCarloP50DrawdownPct: mc.p50Pct,
    monteCarloP95DrawdownPct: mc.p95Pct,
    monteCarloP99DrawdownPct: mc.p99Pct,
    monteCarloP95DrawdownUsd: mc.p95Usd,
    monteCarloRuns: mc.runsExecuted,
    monteCarloHistogram: mc.histogram,
    slFirstStrictUsed: slFirstStrict,
    exitDistribution,
  };

  return {
    candles,
    trades: completedTrades.reverse(),
    pipelineEvents: pipelineEvents.slice(0, 120),
    equityCurve,
    metrics,
    shadow,
    sharpeRatio: Number(sharpeRatio.toFixed(4)),
    profitEfficiencyRatio: Number(profitEfficiencyRatio.toFixed(4)),
  };
}

export function applyOptimizerParamsToStrategy(
  strategy: StrategyDefinition,
  params: Partial<Record<OptimizerParamKey, number>>
): StrategyDefinition {
  return {
    ...strategy,
    slAtrMult: params.slAtrMult ?? strategy.slAtrMult,
    tpRMultiple: params.tpRMultiple ?? strategy.tpRMultiple,
    advanced: {
      ...strategy.advanced,
      minConfidenceScore: params.minConfidenceScore ?? strategy.advanced.minConfidenceScore,
      volumeMultiplier: params.volumeMultiplier ?? strategy.advanced.volumeMultiplier,
      rsiFastPeriod: params.rsiFastPeriod ?? strategy.advanced.rsiFastPeriod,
      atrMinPct: params.atrMinPct ?? strategy.advanced.atrMinPct,
    },
    updatedAt: Date.now(),
  };
}

// ============================================================================
// 5-ALGORITHM OPTIMIZER SUITE (ESG, GA, SA, PSO, BO) + WALK-FORWARD + HEATMAP
// Ported faithfully from advanced_optimizer_025f32cf.py with real OHLCV caches
// ============================================================================

interface InternalOptResult {
  name: OptimizerAlgorithmId;
  bestVec: number[];
  bestFitness: number;
  history: number[];
  elapsedMs: number;
  nEvals: number;
}

type FitnessFn = (vec: number[]) => number;

function vectorToParams(
  vec: number[],
  bounds: OptimizerParamSpaceBound[]
): Record<OptimizerParamKey, number> {
  const out = {} as Record<OptimizerParamKey, number>;
  for (let i = 0; i < bounds.length; i++) {
    out[bounds[i].key] = Number(vec[i].toFixed(4));
  }
  return out;
}

function snapVec(vec: number[], bounds: OptimizerParamSpaceBound[]): number[] {
  return vec.map((v, i) => snapToStep(v, bounds[i].min, bounds[i].max, bounds[i].step));
}

function randomVec(rng: () => number, bounds: OptimizerParamSpaceBound[]): number[] {
  return bounds.map((b) => {
    const nSteps = Math.max(1, Math.floor((b.max - b.min) / b.step));
    const stepIdx = Math.floor(rng() * (nSteps + 1));
    return Number(clamp(b.min + stepIdx * b.step, b.min, b.max).toFixed(6));
  });
}

function optimizeESG(
  fitnessFn: FitnessFn,
  bounds: OptimizerParamSpaceBound[],
  nEvals: number,
  rng: () => number,
  popSize = 40,
  nGroups = 8,
  groupRadius = 0.15
): InternalOptResult {
  const t0 = Date.now();
  const actualPop = Math.max(nGroups * 2, Math.min(popSize, Math.max(16, Math.floor(nEvals / 4))));
  const nEpochs = Math.max(1, Math.floor(nEvals / actualPop));
  const ranges = bounds.map((b) => b.max - b.min);

  const population = Array.from({ length: actualPop }, () => randomVec(rng, bounds));
  const fitness = population.map((p) => fitnessFn(p));

  let bestIdx = 0;
  for (let i = 1; i < fitness.length; i++) if (fitness[i] > fitness[bestIdx]) bestIdx = i;
  let bestVec = [...population[bestIdx]];
  let bestFitness = fitness[bestIdx];
  const history = [bestFitness];

  const groupSize = Math.floor(actualPop / nGroups);

  for (let ep = 0; ep < nEpochs; ep++) {
    for (let g = 0; g < nGroups; g++) {
      const start = g * groupSize;
      const end = g < nGroups - 1 ? start + groupSize : actualPop;

      let localBestIdx = start;
      for (let j = start + 1; j < end; j++) {
        if (fitness[j] > fitness[localBestIdx]) localBestIdx = j;
      }
      const localBest = population[localBestIdx];

      for (let j = start; j < end; j++) {
        const candidate = snapVec(
          population[j].map((val, k) => {
            const dir = localBest[k] - val;
            const noise = (rng() * 2 - 1) * groupRadius * ranges[k];
            return val + 0.5 * dir + noise;
          }),
          bounds
        );
        const fCand = fitnessFn(candidate);
        if (fCand > fitness[j]) {
          population[j] = candidate;
          fitness[j] = fCand;
        }
      }
    }

    for (let i = 0; i < fitness.length; i++) {
      if (fitness[i] > bestFitness) {
        bestFitness = fitness[i];
        bestVec = [...population[i]];
      }
    }
    history.push(bestFitness);
  }

  return {
    name: 'ESG',
    bestVec,
    bestFitness,
    history,
    elapsedMs: Math.max(1, Date.now() - t0),
    nEvals,
  };
}

function optimizeGA(
  fitnessFn: FitnessFn,
  bounds: OptimizerParamSpaceBound[],
  nEvals: number,
  rng: () => number,
  popSize = 40,
  mutationRate = 0.15,
  crossoverRate = 0.7
): InternalOptResult {
  const t0 = Date.now();
  const actualPop = Math.max(12, Math.min(popSize, Math.max(12, Math.floor(nEvals / 4))));
  const nEpochs = Math.max(1, Math.floor(nEvals / actualPop));
  const d = bounds.length;

  let population = Array.from({ length: actualPop }, () => randomVec(rng, bounds));
  let fitness = population.map((p) => fitnessFn(p));

  let bestIdx = 0;
  for (let i = 1; i < fitness.length; i++) if (fitness[i] > fitness[bestIdx]) bestIdx = i;
  let bestVec = [...population[bestIdx]];
  let bestFitness = fitness[bestIdx];
  const history = [bestFitness];

  const tournamentPick = () => {
    let win = Math.floor(rng() * actualPop);
    for (let t = 0; t < 2; t++) {
      const idx = Math.floor(rng() * actualPop);
      if (fitness[idx] > fitness[win]) win = idx;
    }
    return population[win];
  };

  for (let ep = 0; ep < nEpochs; ep++) {
    const newPop: number[][] = [[...bestVec]]; // Elitism
    while (newPop.length < actualPop) {
      const p1 = tournamentPick();
      const p2 = tournamentPick();
      const child = [...p1];
      if (rng() < crossoverRate) {
        for (let k = 0; k < d; k++) {
          if (rng() < 0.5) child[k] = p2[k];
        }
      }
      for (let k = 0; k < d; k++) {
        if (rng() < mutationRate) {
          const b = bounds[k];
          const nSteps = Math.max(1, Math.round((b.max - b.min) / b.step));
          child[k] = b.min + Math.floor(rng() * (nSteps + 1)) * b.step;
        }
      }
      newPop.push(snapVec(child, bounds));
    }

    population = newPop;
    const nextFitness = new Array<number>(actualPop);
    nextFitness[0] = bestFitness;
    for (let i = 1; i < actualPop; i++) {
      nextFitness[i] = fitnessFn(population[i]);
    }
    fitness = nextFitness;

    for (let i = 0; i < fitness.length; i++) {
      if (fitness[i] > bestFitness) {
        bestFitness = fitness[i];
        bestVec = [...population[i]];
      }
    }
    history.push(bestFitness);
  }

  return {
    name: 'GA',
    bestVec,
    bestFitness,
    history,
    elapsedMs: Math.max(1, Date.now() - t0),
    nEvals,
  };
}

function optimizeSA(
  fitnessFn: FitnessFn,
  bounds: OptimizerParamSpaceBound[],
  nEvals: number,
  rng: () => number,
  tStart = 3.0,
  tEnd = 0.05,
  cooling = 0.996,
  nRestarts = 3
): InternalOptResult {
  const t0 = Date.now();
  const restarts = Math.max(1, nRestarts);
  const evalsPerRestart = Math.max(10, Math.floor(nEvals / restarts));
  const d = bounds.length;

  let globalBestVec: number[] = randomVec(rng, bounds);
  let globalBestFit = -Infinity;
  const globalHistory: number[] = [];

  for (let r = 0; r < restarts; r++) {
    let current = randomVec(rng, bounds);
    let currentFit = fitnessFn(current);
    let localBest = [...current];
    let localFit = currentFit;
    let temp = tStart;

    const recordStride = Math.max(1, Math.floor(evalsPerRestart / 15));
    for (let i = 0; i < evalsPerRestart; i++) {
      const k = Math.floor(rng() * d);
      const b = bounds[k];
      const nMax = Math.max(1, Math.round((b.max - b.min) / b.step));
      const deltaSteps = rng() < 0.8 ? 1 : Math.min(3, nMax);
      const dir = rng() < 0.5 ? -1 : 1;
      const neighbor = [...current];
      neighbor[k] = snapToStep(neighbor[k] + dir * deltaSteps * b.step, b.min, b.max, b.step);

      const neighborFit = fitnessFn(neighbor);
      const deltaF = neighborFit - currentFit;
      let accept = false;
      if (deltaF > 0) {
        accept = true;
      } else {
        const exponent = clamp(deltaF / (temp + 1e-12), -500.0, 0.0);
        accept = rng() < Math.exp(exponent);
      }

      if (accept) {
        current = neighbor;
        currentFit = neighborFit;
      }
      if (currentFit > localFit) {
        localFit = currentFit;
        localBest = [...current];
      }
      if (localFit > globalBestFit) {
        globalBestFit = localFit;
        globalBestVec = [...localBest];
      }

      temp = Math.max(temp * cooling, tEnd);
      if (i % recordStride === 0) {
        globalHistory.push(globalBestFit);
      }
    }
  }

  return {
    name: 'SA',
    bestVec: globalBestVec,
    bestFitness: globalBestFit,
    history: globalHistory,
    elapsedMs: Math.max(1, Date.now() - t0),
    nEvals,
  };
}

function optimizePSO(
  fitnessFn: FitnessFn,
  bounds: OptimizerParamSpaceBound[],
  nEvals: number,
  rng: () => number,
  popSize = 30,
  w = 0.7,
  c1 = 1.5,
  c2 = 1.5
): InternalOptResult {
  const t0 = Date.now();
  const actualPop = Math.max(10, Math.min(popSize, Math.max(10, Math.floor(nEvals / 4))));
  const nEpochs = Math.max(1, Math.floor(nEvals / actualPop));
  const d = bounds.length;
  const vMax = 0.2;

  const toParams = (pos: number[]) =>
    snapVec(
      pos.map((u, k) => bounds[k].min + clamp(u, 0, 1) * (bounds[k].max - bounds[k].min)),
      bounds
    );

  const positions = Array.from({ length: actualPop }, () =>
    Array.from({ length: d }, () => rng())
  );
  const velocities = Array.from({ length: actualPop }, () =>
    Array.from({ length: d }, () => (rng() - 0.5) * 0.1)
  );

  const pBestPos = positions.map((p) => [...p]);
  const pBestFit = positions.map((p) => fitnessFn(toParams(p)));

  let gBestIdx = 0;
  for (let i = 1; i < pBestFit.length; i++) if (pBestFit[i] > pBestFit[gBestIdx]) gBestIdx = i;
  let gBestPos = [...pBestPos[gBestIdx]];
  let gBestFit = pBestFit[gBestIdx];
  const history = [gBestFit];

  for (let ep = 0; ep < nEpochs; ep++) {
    for (let i = 0; i < actualPop; i++) {
      for (let k = 0; k < d; k++) {
        const r1 = rng();
        const r2 = rng();
        const vel =
          w * velocities[i][k] +
          c1 * r1 * (pBestPos[i][k] - positions[i][k]) +
          c2 * r2 * (gBestPos[k] - positions[i][k]);
        velocities[i][k] = clamp(vel, -vMax, vMax);
        positions[i][k] = clamp(positions[i][k] + velocities[i][k], 0, 1);
      }

      const f = fitnessFn(toParams(positions[i]));
      if (f > pBestFit[i]) {
        pBestFit[i] = f;
        pBestPos[i] = [...positions[i]];
      }
      if (f > gBestFit) {
        gBestFit = f;
        gBestPos = [...positions[i]];
      }
    }
    history.push(gBestFit);
  }

  return {
    name: 'PSO',
    bestVec: toParams(gBestPos),
    bestFitness: gBestFit,
    history,
    elapsedMs: Math.max(1, Date.now() - t0),
    nEvals,
  };
}

function choleskyLower(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  const L: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;
      for (let k = 0; k < j; k++) sum += L[i][k] * L[j][k];
      if (i === j) {
        const val = matrix[i][i] - sum;
        if (val <= 1e-12 || !Number.isFinite(val)) return null;
        L[i][j] = Math.sqrt(val);
      } else {
        L[i][j] = (matrix[i][j] - sum) / L[j][j];
      }
    }
  }
  return L;
}

function solveLowerTriangular(L: number[][], b: number[]): number[] {
  const n = L.length;
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let sum = b[i];
    for (let k = 0; k < i; k++) sum -= L[i][k] * y[k];
    y[i] = sum / L[i][i];
  }
  return y;
}

function solveUpperTriangularFromLower(L: number[][], y: number[]): number[] {
  const n = L.length;
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let k = i + 1; k < n; k++) sum -= L[k][i] * x[k];
    x[i] = sum / L[i][i];
  }
  return x;
}

function optimizeBO(
  fitnessFn: FitnessFn,
  bounds: OptimizerParamSpaceBound[],
  nEvals: number,
  rng: () => number,
  nInitDefault = 20,
  kappa = 2.576
): InternalOptResult {
  const t0 = Date.now();
  const cappedEvals = Math.min(180, Math.max(20, nEvals));
  const nInit = Math.max(8, Math.min(nInitDefault, Math.floor(cappedEvals / 2)));
  const ranges = bounds.map((b) => Math.max(1e-9, b.max - b.min));

  const X: number[][] = Array.from({ length: nInit }, () => randomVec(rng, bounds));
  const y: number[] = X.map((p) => fitnessFn(p));

  let bestIdx = 0;
  for (let i = 1; i < y.length; i++) if (y[i] > y[bestIdx]) bestIdx = i;
  let bestVec = [...X[bestIdx]];
  let bestFitness = y[bestIdx];
  const history = [bestFitness];

  const rbfVal = (a: number[], b: number[], lengthScale = 1.0) => {
    let distSq = 0;
    for (let k = 0; k < a.length; k++) {
      const diff = (a[k] - b[k]) / ranges[k];
      distSq += diff * diff;
    }
    return Math.exp((-0.5 * distSq) / (lengthScale * lengthScale));
  };

  for (let step = 0; step < cappedEvals - nInit; step++) {
    const m = X.length;
    const K: number[][] = Array.from({ length: m }, () => new Array(m).fill(0));
    for (let i = 0; i < m; i++) {
      for (let j = i; j < m; j++) {
        const kv = rbfVal(X[i], X[j]);
        K[i][j] = kv;
        K[j][i] = kv;
      }
    }

    let L: number[][] | null = null;
    let jitter = 1e-5;
    for (let attempt = 0; attempt < 6; attempt++) {
      const Kj = K.map((row, r) => row.map((v, c) => (r === c ? v + jitter : v)));
      L = choleskyLower(Kj);
      if (L) break;
      jitter *= 10;
    }

    let alphaGp: number[] | null = null;
    if (L) {
      const z = solveLowerTriangular(L, y);
      alphaGp = solveUpperTriangularFromLower(L, z);
    }

    const candidates = Array.from({ length: 64 }, () => randomVec(rng, bounds));
    let bestCandIdx = 0;
    let bestUcb = -Infinity;

    for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
      const cand = candidates[cIdx];
      const kStar = new Array<number>(m);
      for (let j = 0; j < m; j++) kStar[j] = rbfVal(cand, X[j]);

      let mu = 0;
      let variance = 0.25;

      if (alphaGp && L) {
        for (let j = 0; j < m; j++) mu += kStar[j] * alphaGp[j];
        const vVec = solveLowerTriangular(L, kStar);
        let vSq = 0;
        for (let j = 0; j < m; j++) vSq += vVec[j] * vVec[j];
        variance = Math.max(0, 1.0 - vSq);
      } else {
        // Inverse distance weighted fallback
        let wSum = 0;
        let wySum = 0;
        for (let j = 0; j < m; j++) {
          const w = kStar[j] + 1e-4;
          wSum += w;
          wySum += w * y[j];
        }
        mu = wSum > 0 ? wySum / wSum : 0;
      }

      const ucb = mu + kappa * Math.sqrt(variance);
      if (ucb > bestUcb) {
        bestUcb = ucb;
        bestCandIdx = cIdx;
      }
    }

    const nextX = candidates[bestCandIdx];
    const nextY = fitnessFn(nextX);
    X.push(nextX);
    y.push(nextY);
    if (nextY > bestFitness) {
      bestFitness = nextY;
      bestVec = [...nextX];
    }
    history.push(bestFitness);
  }

  return {
    name: 'BO',
    bestVec,
    bestFitness,
    history,
    elapsedMs: Math.max(1, Date.now() - t0),
    nEvals: cappedEvals,
  };
}

/**
 * Full 5-Algorithm Benchmark + Rolling Walk-Forward OOS Validation + SL × TP Heatmap
 * Operates exclusively on real historical OHLCV candles with indicator caching.
 */
export function runOptimizerBenchmarkSuite(
  rawCandles: OHLCVCandle[],
  strategy: StrategyDefinition,
  provider: DataProviderId,
  config: OptimizerBenchmarkConfig,
  onProgress?: (progress: {
    stage: string;
    pct: number;
    currentAlgo?: OptimizerAlgorithmId;
    completedAlgo?: OptimizerAlgoResult;
  }) => void,
  isAborted?: () => boolean
): OptimizerBenchmarkReport {
  const suiteStart = Date.now();
  const bounds = config.bounds.length > 0 ? config.bounds : DEFAULT_OPTIMIZER_BOUNDS;
  const baseRng = createSeededRng(42);
  const fastPeriod = strategy.advanced.fastPeriod || 9;
  const slowPeriod = strategy.advanced.slowPeriod || 21;
  const knnLookback = strategy.advanced.knnLookback || 140;
  const knnK = strategy.advanced.knnK || 7;

  // Build indicator cache by rounded rsiFastPeriod on any candle slice
  const buildEvaluator = (candlesSlice: OHLCVCandle[]) => {
    const cache = new Map<number, EnrichedQuantCandle[]>();
    const getEnriched = (rsiLen: number) => {
      const key = Math.max(2, Math.round(rsiLen));
      let cached = cache.get(key);
      if (!cached) {
        cached = enrichCandlesQuant(candlesSlice, fastPeriod, slowPeriod, key, knnLookback, knnK);
        cache.set(key, cached);
      }
      return cached;
    };

    const evaluateRaw = (vec: number[]): SimulationRunOutput => {
      const pMap = vectorToParams(vec, bounds);
      const patched = applyOptimizerParamsToStrategy(strategy, pMap);
      const enriched = getEnriched(pMap.rsiFastPeriod ?? 7);
      return simulateStrategyDeterministic(candlesSlice, patched, provider, strategy.symbol, {
        skipMonteCarlo: true,
        preEnriched: enriched,
        fastMode: true,
      });
    };

    const fitnessFn: FitnessFn = (vec: number[]) => {
      const sim = evaluateRaw(vec);
      if (sim.metrics.totalTrades < OPTIMIZER_MIN_TRADES) {
        return OPTIMIZER_SENTINEL;
      }
      const rawScore =
        config.fitnessMetric === 'PER' ? sim.profitEfficiencyRatio : sim.sharpeRatio;
      return Number.isFinite(rawScore) ? rawScore : OPTIMIZER_SENTINEL;
    };

    return { evaluateRaw, fitnessFn };
  };

  const fullEval = buildEvaluator(rawCandles);
  const algoMeta: Record<OptimizerAlgorithmId, string> = {
    ESG: 'Evolution of Social Groups',
    GA: 'Genetischer Algorithmus',
    SA: 'Simulated Annealing (Multi-Restart)',
    PSO: 'Particle Swarm Optimization',
    BO: 'Bayesian GP Surrogate',
  };

  const runners: Array<{ id: OptimizerAlgorithmId; run: () => InternalOptResult }> = [
    { id: 'ESG', run: () => optimizeESG(fullEval.fitnessFn, bounds, config.nEvals, baseRng) },
    { id: 'GA', run: () => optimizeGA(fullEval.fitnessFn, bounds, config.nEvals, baseRng) },
    { id: 'SA', run: () => optimizeSA(fullEval.fitnessFn, bounds, config.nEvals, baseRng) },
    { id: 'PSO', run: () => optimizePSO(fullEval.fitnessFn, bounds, config.nEvals, baseRng) },
    { id: 'BO', run: () => optimizeBO(fullEval.fitnessFn, bounds, config.nEvals, baseRng) },
  ];

  const algoResults: OptimizerAlgoResult[] = [];
  for (let idx = 0; idx < runners.length; idx++) {
    if (isAborted?.()) break;
    const item = runners[idx];
    onProgress?.({
      stage: `Optimiere mit ${item.id} (${algoMeta[item.id]})...`,
      pct: Math.round((idx / 7) * 100),
      currentAlgo: item.id,
    });

    const optRes = item.run();
    const sim = fullEval.evaluateRaw(optRes.bestVec);
    const completed: OptimizerAlgoResult = {
      name: item.id,
      algoTypeLabel: algoMeta[item.id],
      bestParams: vectorToParams(optRes.bestVec, bounds),
      bestSharpe: sim.metrics.sharpeRatio,
      bestNetReturnPct: sim.metrics.netReturnPct,
      bestPerPct: sim.metrics.profitEfficiencyRatio ?? 0,
      bestWinRatePct: sim.metrics.winRatePct,
      bestMaxDrawdownPct: sim.metrics.maxDrawdownPct,
      bestTradesCount: sim.metrics.totalTrades,
      history: optRes.history.map((h) => (h <= OPTIMIZER_SENTINEL + 1 ? -1 : Number(h.toFixed(3)))),
      elapsedMs: optRes.elapsedMs,
      nEvals: optRes.nEvals,
    };
    algoResults.push(completed);
    onProgress?.({
      stage: `${item.id} abgeschlossen (Sharpe ${completed.bestSharpe.toFixed(2)})`,
      pct: Math.round(((idx + 1) / 7) * 100),
      completedAlgo: completed,
    });
  }

  // Rolling Walk-Forward OOS Validation for ESG & GA (like benchmark_visualization.py)
  const walkForwardByAlgo: Partial<Record<OptimizerAlgorithmId, WalkForwardSummary>> = {};
  const nWf = Math.max(2, Math.min(8, config.nWfWindows));
  const wfEvals = Math.max(120, Math.min(400, Math.floor(config.nEvals * 0.35)));
  const totalBars = rawCandles.length;

  onProgress?.({
    stage: `Walk-Forward Out-of-Sample Validierung (${nWf} Fenster)...`,
    pct: 76,
  });

  if (!isAborted?.() && totalBars >= 120) {
    const minWindowTrain = Math.max(70, Math.floor(totalBars * 0.38));
    const minWindowTest = Math.max(35, Math.floor((totalBars - minWindowTrain) / nWf));

    for (const wfAlgo of ['ESG', 'GA'] as const) {
      if (isAborted?.()) break;
      const windows: WalkForwardWindowResult[] = [];
      const wfRng = createSeededRng(wfAlgo === 'ESG' ? 101 : 202);

      for (let w = 0; w < nWf; w++) {
        const maxStart = Math.max(0, totalBars - (minWindowTrain + minWindowTest));
        const trainStart = nWf > 1 ? Math.floor((w / (nWf - 1)) * maxStart) : 0;
        const trainEnd = Math.min(totalBars - 35, trainStart + minWindowTrain);
        const testEnd = Math.min(totalBars, trainEnd + minWindowTest);

        const trainSlice = rawCandles.slice(trainStart, trainEnd);
        const testSlice = rawCandles.slice(trainEnd, testEnd);
        if (trainSlice.length < 50 || testSlice.length < 25) continue;

        const trainEv = buildEvaluator(trainSlice);
        const testEv = buildEvaluator(testSlice);

        const res =
          wfAlgo === 'ESG'
            ? optimizeESG(trainEv.fitnessFn, bounds, wfEvals, wfRng, 28, 7)
            : optimizeGA(trainEv.fitnessFn, bounds, wfEvals, wfRng, 28);

        const oosSim = testEv.evaluateRaw(res.bestVec);
        const oosValid = oosSim.metrics.totalTrades >= OPTIMIZER_MIN_TRADES;
        const rawTrainSharpe = res.bestFitness <= OPTIMIZER_SENTINEL + 1 ? 0 : res.bestFitness;
        const testSharpe = oosValid ? oosSim.metrics.sharpeRatio : 0;

        windows.push({
          window: w + 1,
          trainStartTime: trainSlice[0].time,
          trainEndTime: trainSlice[trainSlice.length - 1].time,
          testStartTime: testSlice[0].time,
          testEndTime: testSlice[testSlice.length - 1].time,
          trainSharpe: Number(rawTrainSharpe.toFixed(3)),
          testSharpe: Number(testSharpe.toFixed(3)),
          testNetReturnPct: oosSim.metrics.netReturnPct,
          testTradesCount: oosSim.metrics.totalTrades,
          overfittingDelta: Number((rawTrainSharpe - testSharpe).toFixed(3)),
          oosValid,
          bestParams: vectorToParams(res.bestVec, bounds),
        });
      }

      const avgTrain =
        windows.length > 0
          ? windows.reduce((s, w) => s + w.trainSharpe, 0) / windows.length
          : 0;
      const avgOos =
        windows.length > 0
          ? windows.reduce((s, w) => s + w.testSharpe, 0) / windows.length
          : 0;
      const avgOverfit =
        windows.length > 0
          ? windows.reduce((s, w) => s + w.overfittingDelta, 0) / windows.length
          : 0;
      const oosVar =
        windows.length > 1
          ? windows.reduce((s, w) => s + Math.pow(w.testSharpe - avgOos, 2), 0) /
            windows.length
          : 0;
      const validCount = windows.filter((w) => w.oosValid).length;

      walkForwardByAlgo[wfAlgo] = {
        algorithm: wfAlgo,
        windows,
        avgTrainSharpe: Number(avgTrain.toFixed(3)),
        avgOosSharpe: Number(avgOos.toFixed(3)),
        avgOverfitDelta: Number(avgOverfit.toFixed(3)),
        oosStabilityStd: Number(Math.sqrt(oosVar).toFixed(3)),
        validWindowsCount: validCount,
        pctValidWindows: windows.length > 0 ? Math.round((validCount / windows.length) * 100) : 0,
      };
    }
  }

  // SL × TP Sensitivity Grid Scan on real OHLCV candles
  onProgress?.({
    stage: 'Berechne SL × TP ATR Sensitivitäts-Matrix...',
    pct: 90,
  });

  const slBound = bounds.find((b) => b.key === 'slAtrMult') || DEFAULT_OPTIMIZER_BOUNDS[0];
  const tpBound = bounds.find((b) => b.key === 'tpRMultiple') || DEFAULT_OPTIMIZER_BOUNDS[1];

  const heatmapSlValues: number[] = [];
  const heatmapTpValues: number[] = [];
  const slRows = 8;
  const tpCols = 9;
  for (let i = 0; i < slRows; i++) {
    const v = slBound.min + (i / (slRows - 1)) * (slBound.max - slBound.min);
    heatmapSlValues.push(Number(v.toFixed(2)));
  }
  for (let j = 0; j < tpCols; j++) {
    const v = tpBound.min + (j / (tpCols - 1)) * (tpBound.max - tpBound.min);
    heatmapTpValues.push(Number(v.toFixed(2)));
  }

  // Rank winner algorithm by primary fitness metric (Sharpe or PER)
  const sortedAlgos = [...algoResults].sort((a, b) =>
    config.fitnessMetric === 'PER'
      ? b.bestPerPct - a.bestPerPct
      : b.bestSharpe - a.bestSharpe
  );
  const winnerAlgo: OptimizerAlgorithmId = sortedAlgos[0]?.name || 'ESG';
  const anchorParams = sortedAlgos[0]?.bestParams || {
    slAtrMult: strategy.slAtrMult,
    tpRMultiple: strategy.tpRMultiple,
    minConfidenceScore: strategy.advanced.minConfidenceScore ?? 5,
    volumeMultiplier: strategy.advanced.volumeMultiplier ?? 1.2,
    rsiFastPeriod: strategy.advanced.rsiFastPeriod ?? 7,
    atrMinPct: strategy.advanced.atrMinPct ?? 0.15,
  };

  const heatmapCells: SlTpHeatmapCell[] = [];
  if (!isAborted?.()) {
    for (const slVal of heatmapSlValues) {
      for (const tpVal of heatmapTpValues) {
        const vec = bounds.map((b) => {
          if (b.key === 'slAtrMult') return slVal;
          if (b.key === 'tpRMultiple') return tpVal;
          return anchorParams[b.key] ?? b.defaultValue;
        });
        const sim = fullEval.evaluateRaw(vec);
        const valid = sim.metrics.totalTrades >= 3;
        heatmapCells.push({
          slAtrMult: slVal,
          tpRMultiple: tpVal,
          sharpe: valid ? sim.metrics.sharpeRatio : null,
          netReturnPct: sim.metrics.netReturnPct,
          perPct: sim.metrics.profitEfficiencyRatio ?? 0,
          tradesCount: sim.metrics.totalTrades,
          winRatePct: sim.metrics.winRatePct,
        });
      }
    }
  }

  onProgress?.({
    stage: 'Benchmark & Walk-Forward abgeschlossen.',
    pct: 100,
  });

  return {
    runId: `OPT-${Date.now()}`,
    strategyId: strategy.id,
    strategyName: strategy.name,
    symbol: strategy.symbol,
    timeframe: strategy.timeframe,
    provider,
    candlesCount: rawCandles.length,
    slFirstStrictMode: strategy.advanced.slFirstStrictMode ?? true,
    executedAt: Date.now(),
    totalDurationMs: Math.max(1, Date.now() - suiteStart),
    algoResults,
    winnerAlgo,
    walkForwardByAlgo,
    heatmapSlValues,
    heatmapTpValues,
    heatmapCells,
  };
}

// ============================================================================
// STRICT PINE SCRIPT v6 GENERATOR & ZERO-REPAINTING AUTO-AUDITOR
// ============================================================================

export function generatePineScriptV6Strict(strategy: StrategyDefinition): string {
  const dirEnum =
    strategy.direction === 'LONG'
      ? 'strategy.direction.long'
      : strategy.direction === 'SHORT'
      ? 'strategy.direction.short'
      : 'strategy.direction.all';

  const rsiFast = strategy.advanced.rsiFastPeriod ?? 7;
  const knnLb = strategy.advanced.knnLookback ?? 140;
  const knnK = strategy.advanced.knnK ?? 7;
  const atrLow = strategy.advanced.atrPercentileLow ?? 30;
  const atrHigh = strategy.advanced.atrPercentileHigh ?? 70;
  const partialR = strategy.advanced.partialTp1R ?? 2.0;
  const trailMult = strategy.advanced.trailingAtrMult ?? 1.5;
  const minConf = strategy.advanced.minConfidenceScore ?? 5;
  const volMult = strategy.advanced.volumeMultiplier ?? 1.2;
  const atrMinPct = strategy.advanced.atrMinPct ?? 0.15;

  return `//@version=6
strategy("${strategy.name.replace(/"/g, '\\"')} [${strategy.symbol}]", overlay=true, calc_on_every_tick=true, initial_capital=${strategy.initialCapital}, default_qty_type=strategy.cash, commission_type=strategy.commission.percent, commission_value=${strategy.feePct}, slippage=${Math.round(strategy.slippageBps)}, pyramiding=${Math.min(20, strategy.maxConcurrentTrades)})

// --- Strict Pine Script v6 Enums & Inputs ---
enum ExitModeEnum
    TP_LADDER
    AUTO_TP_MFE
    FRACTAL_TP
    TRAILING_STOP

enum TemplateEnum
    KNN_SUPERTREND_FRACTAL
    STORY_ZONE_LIQUIDITY
    NEURAL_SCORING_TREND
    SNIPER_FUSION
    SIGMA_ZSCORE

exitModeOpt     = input.enum(ExitModeEnum.${strategy.exitMode}, "Exit Engine")
templateOpt     = input.enum(TemplateEnum.${
    strategy.templateType === 'KNN_SUPERTREND_FRACTAL' ||
    strategy.templateType === 'STORY_ZONE_LIQUIDITY' ||
    strategy.templateType === 'NEURAL_SCORING_TREND' ||
    strategy.templateType === 'SIGMA_ZSCORE'
      ? strategy.templateType
      : 'SNIPER_FUSION'
  }, "Strategie-Kern")

fastLen         = input.int(${strategy.advanced.fastPeriod}, "Fast EMA Periode", minval=2)
slowLen         = input.int(${strategy.advanced.slowPeriod}, "Slow EMA Periode", minval=3)
rsiFastLen      = input.int(${rsiFast}, "Compressed RSI Periode", minval=2, maxval=21)
slAtrMult       = input.float(${strategy.slAtrMult}, "Stop-Loss ATR Multiplier", step=0.1)
tpRMult         = input.float(${strategy.tpRMultiple}, "Take-Profit R-Multiple", step=0.1)
partialTp1R     = input.float(${partialR}, "Partial 50% Exit R-Multiple", step=0.1)
trailAtrMult    = input.float(${trailMult}, "Unidirectional Trailing ATR Mult", step=0.1)
knnLookback     = input.int(${knnLb}, "KNN Historical Memory Bars", minval=30, maxval=500)
knnNeighbors    = input.int(${knnK}, "KNN K-Neighbors", minval=3, maxval=15)
atrPctlLow      = input.float(${atrLow}, "ATR Percentile Long Max", step=1.0)
atrPctlHigh     = input.float(${atrHigh}, "ATR Percentile Short Min", step=1.0)
minScoreReq     = input.int(${minConf}, "Neural Min Confidence Score", minval=2, maxval=8)
volSurgeMult    = input.float(${volMult}, "Volume Surge Multiplier", step=0.1)
atrMinPercent   = input.float(${atrMinPct}, "Min ATR % Threshold", step=0.05)
cosPhiMin       = input.float(${strategy.advanced.cosPhiThreshold}, "Min cos(phi) Efficiency", step=0.05)
riskPerTradePct = input.float(${strategy.riskPerTradePct}, "Fixed Fractional Risk %", step=0.25)
maxOpenTrades   = input.int(${Math.min(20, strategy.maxConcurrentTrades)}, "Hard Max Concurrent Trades", maxval=20)

strategy.risk.allow_entry_in(${dirEnum})

// --- Pre-Compute Indicators (Strictly Before Any Conditional Branching) ---
emaFast   = ta.ema(close, fastLen)
emaSlow   = ta.ema(close, slowLen)
ema50     = ta.ema(close, 50)
ema200    = ta.ema(close, 200)
atrFast   = ta.atr(5)
atrSlow   = ta.atr(14)
volMa20   = ta.sma(volume, 20)
vwapVal   = ta.vwap(hlc3)
rsiVal    = ta.rsi(close, rsiFastLen)
[stVal, stDir] = ta.supertrend(2.6, 14)

atrRatio  = atrSlow > 0 ? atrFast / atrSlow : 1.0
atrPctl   = ta.percentrank(atrRatio, 100)
dirSpread = math.abs(emaFast - emaSlow)
noiseFlr  = math.max(atrSlow * 1.15, close * 0.0005)
cosPhi    = dirSpread / math.sqrt(dirSpread * dirSpread + noiseFlr * noiseFlr)

// --- Non-Repainting 5-Bar Williams Fractals (Strict < / > with 2-Bar Lag) ---
var float lastFractalHigh = na
var float lastFractalLow  = na
var int   lastFHighBar    = 0
var int   lastFLowBar     = 0

bool isFractalHigh = high[2] > high[4] and high[2] > high[3] and high[2] > high[1] and high[2] > high[0]
bool isFractalLow  = low[2] < low[4] and low[2] < low[3] and low[2] < low[1] and low[2] < low[0]

if isFractalHigh
    lastFractalHigh := high[2]
    lastFHighBar    := bar_index - 2
if isFractalLow
    lastFractalLow := low[2]
    lastFLowBar    := bar_index - 2
if not na(lastFractalHigh) and (bar_index - lastFHighBar > 100)
    lastFractalHigh := na
if not na(lastFractalLow) and (bar_index - lastFLowBar > 100)
    lastFractalLow := na

// --- Neural Scoring & KNN SuperTrend Distance Voting ---
int bullScore = (close > ema50 ? 2 : 0) + (ema50 > ema200 ? 2 : 0) + (volume > volMa20 * volSurgeMult ? 1 : 0) + ((atrSlow / close * 100.0) >= atrMinPercent ? 1 : 0) + (rsiVal > 45 and rsiVal < 80 ? 1 : 0) + (stDir < 0 ? 1 : 0)
int bearScore = (close < ema50 ? 2 : 0) + (ema50 < ema200 ? 2 : 0) + (volume > volMa20 * volSurgeMult ? 1 : 0) + ((atrSlow / close * 100.0) >= atrMinPercent ? 1 : 0) + (rsiVal < 55 and rsiVal > 20 ? 1 : 0) + (stDir > 0 ? 1 : 0)

var array<float> featRsi   = array.new_float()
var array<float> featVol   = array.new_float()
var array<float> featTrend = array.new_float()
var array<int>   featLbl   = array.new_int()

if barstate.isconfirmed and bar_index > 5
    array.push(featRsi, rsiVal[2] / 100.0)
    array.push(featVol, atrRatio[2] / 3.0)
    array.push(featTrend, (close[2] - ema200[2]) / math.max(close[2], 1e-6))
    array.push(featLbl, close >= close[2] ? 1 : -1)
    if array.size(featRsi) > knnLookback
        array.shift(featRsi)
        array.shift(featVol)
        array.shift(featTrend)
        array.shift(featLbl)

float knnVote = 0.0
int memLen = array.size(featRsi)
if memLen >= knnNeighbors
    float sumBull = 0.0
    float sumBear = 0.0
    for idx = 0 to memLen - 1
        float d = math.sqrt(math.pow((rsiVal / 100.0) - array.get(featRsi, idx), 2) + math.pow((atrRatio / 3.0) - array.get(featVol, idx), 2))
        float w = 1.0 / (d + 0.001)
        if array.get(featLbl, idx) > 0
            sumBull += w
        else
            sumBear += w
    knnVote := (sumBull + sumBear) > 0 ? (sumBull - sumBear) / (sumBull + sumBear) : 0.0

// --- Confirmed Non-Repainting Entry Gate (barstate.isconfirmed == true) ---
bool canOpenSlot  = strategy.opentrades < maxOpenTrades and cosPhi >= cosPhiMin and barstate.isconfirmed
bool atrLongGate  = atrPctl <= atrPctlLow or atrPctl >= atrPctlHigh
bool atrShortGate = atrPctl >= atrPctlHigh
bool longSignal   = canOpenSlot and atrLongGate and stDir < 0 and (bullScore >= minScoreReq or knnVote > 0.05) and (ta.crossover(emaFast, emaSlow) or (not na(lastFractalHigh) and close > lastFractalHigh))
bool shortSignal  = canOpenSlot and atrShortGate and stDir > 0 and (bearScore >= minScoreReq or knnVote < -0.05) and (ta.crossunder(emaFast, emaSlow) or (not na(lastFractalLow) and close < lastFractalLow))

float slDist      = math.max(atrSlow * slAtrMult, close * 0.0025)
float riskDollars = strategy.equity * (riskPerTradePct / 100.0)
float posQty      = math.max(0.000001, riskDollars / slDist)

varip float activeTrailStop = na
varip float activeEntryPx   = na
varip float activeRiskDist  = na

if longSignal
    activeEntryPx   := close
    activeRiskDist  := slDist
    activeTrailStop := math.round_to_mintick(close - slDist)
    strategy.entry("LONG", strategy.long, qty=posQty, comment="ENTER LONG | KNN=" + str.tostring(knnVote, "#.##"))

if shortSignal
    activeEntryPx   := close
    activeRiskDist  := slDist
    activeTrailStop := math.round_to_mintick(close + slDist)
    strategy.entry("SHORT", strategy.short, qty=posQty, comment="ENTER SHORT | KNN=" + str.tostring(knnVote, "#.##"))

// --- Dual-Stage Exit: 2R 50% Partial + 1R Breakeven + Unidirectional varip Trailing Stop ---
if strategy.position_size > 0 and not na(activeEntryPx) and not na(activeRiskDist)
    float beLevel   = close >= activeEntryPx + activeRiskDist ? activeEntryPx : activeTrailStop
    float trailCand = math.round_to_mintick(close - atrSlow * trailAtrMult)
    activeTrailStop := math.max(nz(activeTrailStop, close - activeRiskDist), math.max(beLevel, trailCand))
    float tp1Px     = math.round_to_mintick(activeEntryPx + activeRiskDist * partialTp1R)
    float tpFinalPx = math.round_to_mintick(activeEntryPx + activeRiskDist * tpRMult)
    strategy.exit("TP1_LONG", "LONG", qty_percent=50, limit=tp1Px, stop=activeTrailStop)
    strategy.exit("RUNNER_LONG", "LONG", limit=tpFinalPx, stop=activeTrailStop)

if strategy.position_size < 0 and not na(activeEntryPx) and not na(activeRiskDist)
    float beLevel   = close <= activeEntryPx - activeRiskDist ? activeEntryPx : activeTrailStop
    float trailCand = math.round_to_mintick(close + atrSlow * trailAtrMult)
    activeTrailStop := math.min(nz(activeTrailStop, close + activeRiskDist), math.min(beLevel, trailCand))
    float tp1Px     = math.round_to_mintick(activeEntryPx - activeRiskDist * partialTp1R)
    float tpFinalPx = math.round_to_mintick(activeEntryPx - activeRiskDist * tpRMult)
    strategy.exit("TP1_SHORT", "SHORT", qty_percent=50, limit=tp1Px, stop=activeTrailStop)
    strategy.exit("RUNNER_SHORT", "SHORT", limit=tpFinalPx, stop=activeTrailStop)

plot(emaFast, "Fast EMA", color=color.new(#00E5FF, 0), linewidth=1)
plot(emaSlow, "Slow EMA", color=color.new(#FF9800, 0), linewidth=1)
plot(stVal, "SuperTrend", color=stDir < 0 ? color.new(#089981, 20) : color.new(#F23645, 20), linewidth=2)
plot(vwapVal, "VWAP", color=color.new(#8B95A5, 45), linewidth=1)`;
}

/**
 * Automated Pine Script v6 Compliance & Zero-Repainting Auditor
 * Enforces rules from Codex_PineScript_V6_System_Prompt.
 */
export function auditPineScriptV6(code: string): PineV6AuditResult {
  const lines = code.split(/\r?\n/);
  const checks: PineV6AuditCheck[] = [];

  const hasV6Tag = lines.some((l) => l.trim() === '//@version=6');
  checks.push({
    id: 'V6_VERSION_TAG',
    label: '//@version=6 Header vorhanden',
    passed: hasV6Tag,
    severity: 'CRITICAL',
    detail: hasV6Tag
      ? 'Skript startet mit //@version=6.'
      : 'Pflicht-Direktive //@version=6 fehlt.',
  });

  const hasWhenParam = /\bstrategy\.(entry|exit|close|order)\s*\([^)]*\bwhen\s*=/.test(code);
  checks.push({
    id: 'NO_LEGACY_WHEN',
    label: 'Kein veraltetes when= in strategy.*-Aufrufen',
    passed: !hasWhenParam,
    severity: 'CRITICAL',
    detail: !hasWhenParam
      ? 'Alle Order-Logiken sind v6-konform über if-Blöcke gekapselt.'
      : 'Der in Pine v6 entfernte Parameter "when=" wurde erkannt.',
  });

  const hasIsConfirmed = /\bbarstate\.isconfirmed\b/.test(code);
  checks.push({
    id: 'BARSTATE_ISCONFIRMED',
    label: 'Zero-Repainting Gate (barstate.isconfirmed)',
    passed: hasIsConfirmed,
    severity: 'CRITICAL',
    detail: hasIsConfirmed
      ? 'Einstiege & Lern-Updates warten auf bestätigten Kerzenschluss.'
      : 'barstate.isconfirmed fehlt – Risiko von Intrabar-Repainting im Live-Betrieb.',
  });

  const usesReqSecurity = /\brequest\.security\s*\(/.test(code);
  const hasLookaheadOn = /lookahead\s*=\s*barmerge\.lookahead_on/.test(code);
  const hasLookaheadOff = !usesReqSecurity || /lookahead\s*=\s*barmerge\.lookahead_off/.test(code);
  checks.push({
    id: 'NO_FUTURE_LEAK',
    label: 'Kein Future-Leak (lookahead_off)',
    passed: !hasLookaheadOn && hasLookaheadOff,
    severity: 'CRITICAL',
    detail:
      !hasLookaheadOn && hasLookaheadOff
        ? usesReqSecurity
          ? 'request.security nutzt explizit barmerge.lookahead_off.'
          : 'Keine MTF lookahead_on Leaks erkannt.'
        : 'Future-Leak erkannt: request.security ohne lookahead_off oder mit lookahead_on!',
  });

  // Check single-line ternary operator rule
  let multilineTernaryFound = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('//')) continue;
    if (/\?\s*$/.test(trimmed)) {
      multilineTernaryFound = true;
      break;
    }
  }
  checks.push({
    id: 'SINGLE_LINE_TERNARY',
    label: 'Ternäre Operatoren (? :) einzeilig',
    passed: !multilineTernaryFound,
    severity: 'WARNING',
    detail: !multilineTernaryFound
      ? 'Alle ternären Ausdrücke liegen auf einer physischen Zeile.'
      : 'Mehrzeiliger ternärer Operator am Zeilenende erkannt (in v6 fehleranfällig).',
  });

  const usesInputEnum = /\binput\.enum\s*\(/.test(code);
  checks.push({
    id: 'INPUT_ENUM_UI',
    label: 'Native input.enum() Auswahlmenüs',
    passed: usesInputEnum,
    severity: 'INFO',
    detail: usesInputEnum
      ? 'UI-Menüs nutzen typsichere Pine v6 input.enum()-Deklarationen.'
      : 'Tipp: input.enum() statt input.string(..., options=[...]) verwenden.',
  });

  const hasVarip = /\bvarip\b/.test(code);
  checks.push({
    id: 'VARIP_PERSISTENCE',
    label: 'Unidirektionale varip Intrabar-Persistenz',
    passed: hasVarip,
    severity: 'INFO',
    detail: hasVarip
      ? 'Trailing-Stop / State nutzt varip für lückenlose Tick-Persistenz.'
      : 'Kein varip gefunden – Trailing-Stop aktualisiert nur auf Bar-Close.',
  });

  const passedCount = checks.filter((c) => c.passed).length;
  const criticalFailedCount = checks.filter((c) => c.severity === 'CRITICAL' && !c.passed).length;
  const scorePct = Math.round((passedCount / checks.length) * 100);

  return {
    passed: criticalFailedCount === 0,
    scorePct,
    criticalFailedCount,
    checks,
  };
}
