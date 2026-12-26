import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  CALIBRATION_MIN_SAMPLES,
  DEFAULT_TENSOR_WEIGHTS,
  DebateVerdictDigest,
  DeepTensorAnalysisResult,
  ForecastHorizonMin,
  HorizonAccuracyBucket,
  MAX_TENSOR_WEIGHT,
  MIN_TENSOR_WEIGHT,
  MWU_LEARNING_RATE,
  MtfConfluenceItem,
  Prediction30mAccuracyStats,
  Prediction30mAutoConfig,
  Prediction30mBias,
  Prediction30mPathPoint,
  Prediction30mSnapshot,
  QuantumBandsReadout,
  TENSOR_FACTOR_LABELS,
  TensorFactorId,
  TensorFactorReading,
  WeightAdjustmentEvent,
} from '../shared/prediction30mContracts';
import { OHLCVCandle, TimeframeId } from '../types/terminal';
import { baseAssetOf } from './liveQuotes';
import { fetchCascadedMarketData, getScreenerScheduleStatus, getCmcIntelligenceData } from './terminalEngine';
import { computeInducementAnalysis } from '../engine/inducementAnalysis';
import {
  detectActiveFVGs,
  detectActiveOrderBlocks,
  computeVolumeFootprint,
} from '../engine/chartMicrostructure';
import { getSnapshotForSymbol } from './ccxtLeadLagWatcher';
import { getMultiAgentDualLoopState } from './multiAgentStore';
import { isDebateQuotaBlocked, runLoop1NewsDebate } from './multiAgentDebateEngine';
import { fetchFinanceNewsFeed, scanPionexUniverse } from './pionexAndNewsEngine';

const STORE_PATH = path.resolve(process.cwd(), 'data', 'prediction-30m-state.json');
const GEMINI_DEEP_MODEL = 'gemini-helium';
const MAX_TRACKED_RECORDS = 160;
const MAX_ADJUSTMENT_LOG = 18;
const SNAPSHOT_EMIT_COOLDOWN_MS = 180_000; // emit max 1 tracked forecast per 3 min per symbol
const QUOTA_BLOCK_MS = 10 * 60_000;
const HORIZONS: ForecastHorizonMin[] = [5, 15, 30];

interface SettledHorizonEval {
  actualPrice: number;
  directionHit: boolean;
  bandHit: boolean;
  absErrorPct: number;
  settledAt: number;
}

interface TrackedForecastRecord {
  id: string;
  symbol: string;
  createdAt: number;
  anchorPrice: number;
  bias: Prediction30mBias;
  score: number;
  factorValues: Record<TensorFactorId, number>;
  factorAvailable: Record<TensorFactorId, boolean>;
  targets: Record<ForecastHorizonMin, { mid: number; upper: number; lower: number }>;
  evals: Partial<Record<ForecastHorizonMin, SettledHorizonEval>>;
}

interface PersistedPredictionState {
  weights: Record<TensorFactorId, number>;
  autoConfig: Prediction30mAutoConfig;
  tracked: TrackedForecastRecord[];
  adjustments: WeightAdjustmentEvent[];
  lastDeepBySymbol: Record<string, DeepTensorAnalysisResult>;
}

const DEFAULT_AUTO_CONFIG: Prediction30mAutoConfig = {
  autoDebateEnabled: false,
  debateCooldownSec: 600,
  outlierZTrigger: 2.2,
  autoTrackEnabled: true,
  autoTuneWeights: true,
};

let store: PersistedPredictionState | null = null;
let sharedAi: GoogleGenAI | null = null;
let sharedApiKey = '';
let geminiQuotaBlockedUntilMs = 0;

const lastAutoDebateBySymbol = new Map<string, number>();
const inflightAutoDebateBySymbol = new Set<string>();
const lastTrackedEmitBySymbol = new Map<string, number>();
const latestSnapshotBySymbol = new Map<string, { snap: Prediction30mSnapshot; at: number }>();

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, val));
}

function normalizeWeights(raw: Record<TensorFactorId, number>): Record<TensorFactorId, number> {
  const keys = Object.keys(DEFAULT_TENSOR_WEIGHTS) as TensorFactorId[];
  const bounded = {} as Record<TensorFactorId, number>;
  let sum = 0;
  for (const k of keys) {
    const v = Number(raw[k]);
    const safe = Number.isFinite(v) ? clamp(v, MIN_TENSOR_WEIGHT, MAX_TENSOR_WEIGHT) : DEFAULT_TENSOR_WEIGHTS[k];
    bounded[k] = safe;
    sum += safe;
  }
  if (sum <= 0) return { ...DEFAULT_TENSOR_WEIGHTS };
  for (const k of keys) {
    bounded[k] = Number((bounded[k] / sum).toFixed(4));
  }
  return bounded;
}

function loadStore(): PersistedPredictionState {
  if (store) return store;
  const fallback: PersistedPredictionState = {
    weights: { ...DEFAULT_TENSOR_WEIGHTS },
    autoConfig: { ...DEFAULT_AUTO_CONFIG },
    tracked: [],
    adjustments: [],
    lastDeepBySymbol: {},
  };
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8')) as Partial<PersistedPredictionState>;
      store = {
        weights: normalizeWeights({ ...DEFAULT_TENSOR_WEIGHTS, ...(raw.weights || {}) }),
        autoConfig: {
          autoDebateEnabled:
            typeof raw.autoConfig?.autoDebateEnabled === 'boolean'
              ? raw.autoConfig.autoDebateEnabled
              : DEFAULT_AUTO_CONFIG.autoDebateEnabled,
          debateCooldownSec:
            typeof raw.autoConfig?.debateCooldownSec === 'number' && Number.isFinite(raw.autoConfig.debateCooldownSec)
              ? clamp(Math.round(raw.autoConfig.debateCooldownSec), 90, 1800)
              : DEFAULT_AUTO_CONFIG.debateCooldownSec,
          outlierZTrigger:
            typeof raw.autoConfig?.outlierZTrigger === 'number' && Number.isFinite(raw.autoConfig.outlierZTrigger)
              ? clamp(Number(raw.autoConfig.outlierZTrigger.toFixed(1)), 1.2, 3.5)
              : DEFAULT_AUTO_CONFIG.outlierZTrigger,
          autoTrackEnabled:
            typeof raw.autoConfig?.autoTrackEnabled === 'boolean'
              ? raw.autoConfig.autoTrackEnabled
              : DEFAULT_AUTO_CONFIG.autoTrackEnabled,
          autoTuneWeights:
            typeof raw.autoConfig?.autoTuneWeights === 'boolean'
              ? raw.autoConfig.autoTuneWeights
              : DEFAULT_AUTO_CONFIG.autoTuneWeights,
        },
        tracked: Array.isArray(raw.tracked) ? raw.tracked.slice(-MAX_TRACKED_RECORDS) : [],
        adjustments: Array.isArray(raw.adjustments) ? raw.adjustments.slice(0, MAX_ADJUSTMENT_LOG) : [],
        lastDeepBySymbol: raw.lastDeepBySymbol && typeof raw.lastDeepBySymbol === 'object' ? raw.lastDeepBySymbol : {},
      };
      return store;
    }
  } catch {
    // Fall back to clean defaults on corrupt JSON
  }
  store = fallback;
  return store;
}

function saveStore(): void {
  const s = loadStore();
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf-8');
    fs.renameSync(tmp, STORE_PATH);
  } catch {
    // Non-fatal persistence guard
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!sharedAi || sharedApiKey !== apiKey) {
    sharedApiKey = apiKey;
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAi;
}

function calcEma(values: number[], period: number): number[] {
  if (!values.length) return [];
  const k = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcWilderRsi(closes: number[], period = 14): number | null {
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

function calcWilderAtr(candles: OHLCVCandle[], period = 14): number | null {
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

function calcVwap(candles: OHLCVCandle[], window = 40): number | null {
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

function biasFromScore(score: number): Prediction30mBias {
  if (score >= 0.14) return 'BULLISH';
  if (score <= -0.14) return 'BEARISH';
  return 'NEUTRAL';
}

function evaluateTimeframe(candles: OHLCVCandle[], tf: '1m' | '5m' | '15m'): MtfConfluenceItem {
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
  const emaSpreadPct = emaSlow[emaSlow.length - 1] > 0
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
  const normVwap = vwapDistPct !== null ? clamp(vwapDistPct / Math.max(0.18, (atrPct || 0.25) * 1.8), -1, 1) : 0;

  const score = clamp(
    normSlope * 0.30 + normSpread * 0.25 + normRsi * 0.22 + normVwap * 0.13 + bodyPressure * 0.10,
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
function computeQuantumBands(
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
  const reversionPressure =
    absZ < 0.65
      ? 0
      : clamp((-mainStats.z / 2.4) * speedBoost, -1, 1);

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

function buildAccuracyStats(s: PersistedPredictionState): Prediction30mAccuracyStats {
  const byHorizon = {} as Record<ForecastHorizonMin, HorizonAccuracyBucket>;
  const symMap = new Map<string, { settled: number; h15: number; n15: number; h30: number; n30: number }>();

  for (const h of HORIZONS) {
    let totalSettled = 0;
    let directionHits = 0;
    let bandHits = 0;
    let errSum = 0;
    for (const rec of s.tracked) {
      const ev = rec.evals[h];
      if (!ev) continue;
      totalSettled++;
      if (ev.directionHit) directionHits++;
      if (ev.bandHit) bandHits++;
      errSum += ev.absErrorPct;

      let entry = symMap.get(rec.symbol);
      if (!entry) {
        entry = { settled: 0, h15: 0, n15: 0, h30: 0, n30: 0 };
        symMap.set(rec.symbol, entry);
      }
      entry.settled++;
      if (h === 15) {
        entry.n15++;
        if (ev.directionHit) entry.h15++;
      }
      if (h === 30) {
        entry.n30++;
        if (ev.directionHit) entry.h30++;
      }
    }
    byHorizon[h] = {
      horizonMin: h,
      totalSettled,
      directionHits,
      bandHits,
      directionHitRatePct: totalSettled > 0 ? Number(((directionHits / totalSettled) * 100).toFixed(1)) : 0,
      bandHitRatePct: totalSettled > 0 ? Number(((bandHits / totalSettled) * 100).toFixed(1)) : 0,
      avgAbsErrorPct: totalSettled > 0 ? Number((errSum / totalSettled).toFixed(3)) : 0,
    };
  }

  const pendingCount = s.tracked.filter((r) => !r.evals[30]).length;
  const calibrationState =
    byHorizon[15].totalSettled >= CALIBRATION_MIN_SAMPLES || byHorizon[30].totalSettled >= CALIBRATION_MIN_SAMPLES
      ? 'KALIBRIERT'
      : 'HEURISTISCH';

  const symbolStats = Array.from(symMap.entries())
    .map(([symbol, st]) => ({
      symbol,
      totalSettled: st.settled,
      hitRate15mPct: st.n15 > 0 ? Number(((st.h15 / st.n15) * 100).toFixed(1)) : null,
      hitRate30mPct: st.n30 > 0 ? Number(((st.h30 / st.n30) * 100).toFixed(1)) : null,
    }))
    .sort((a, b) => b.totalSettled - a.totalSettled)
    .slice(0, 8);

  return {
    totalTracked: s.tracked.length,
    pendingCount,
    calibrationState,
    byHorizon,
    symbolStats,
    recentAdjustments: s.adjustments.slice(0, 10),
  };
}

/**
 * Settles mature tracked forecasts (+5m, +15m, +30m) against live observed price
 * and performs bounded Multiplicative Weights Update (MWU) on factor weights.
 */
function settleForecastsAndTuneWeights(
  symbol: string,
  currentPrice: number,
  now: number,
  dataOrigin: 'OBSERVED' | 'SYNTHETIC'
): boolean {
  if (dataOrigin !== 'OBSERVED' || !Number.isFinite(currentPrice) || currentPrice <= 0) return false;
  const s = loadStore();
  let changed = false;

  for (const rec of s.tracked) {
    if (rec.symbol !== symbol) continue;
    const elapsedMin = (now - rec.createdAt) / 60_000;

    for (const h of HORIZONS) {
      if (rec.evals[h]) continue;
      if (elapsedMin < h) continue;
      // Avoid settling stale forecasts older than 6x the horizon
      if (elapsedMin > Math.max(h * 6, 180)) {
        rec.evals[h] = {
          actualPrice: currentPrice,
          directionHit: false,
          bandHit: false,
          absErrorPct: Math.abs((currentPrice - rec.targets[h].mid) / currentPrice) * 100,
          settledAt: now,
        };
        changed = true;
        continue;
      }

      const actualMovePct = ((currentPrice - rec.anchorPrice) / rec.anchorPrice) * 100;
      const target = rec.targets[h];
      const absErrorPct = Math.abs((currentPrice - target.mid) / currentPrice) * 100;
      const bandHit = currentPrice >= target.lower && currentPrice <= target.upper;
      const directionHit =
        rec.bias === 'BULLISH'
          ? actualMovePct > 0.01
          : rec.bias === 'BEARISH'
            ? actualMovePct < -0.01
            : Math.abs(actualMovePct) <= Math.max(0.18, absErrorPct);

      rec.evals[h] = {
        actualPrice: currentPrice,
        directionHit,
        bandHit,
        absErrorPct: Number(absErrorPct.toFixed(4)),
        settledAt: now,
      };
      changed = true;

      // Online bounded MWU weight update on 15m and 30m settlements
      if (s.autoConfig.autoTuneWeights && (h === 15 || h === 30) && Math.abs(actualMovePct) >= 0.04) {
        const moveSign = actualMovePct > 0 ? 1 : -1;
        const keys = Object.keys(DEFAULT_TENSOR_WEIGHTS) as TensorFactorId[];
        const nextWeights = { ...s.weights };
        let strongestDelta = '';
        let bestAbs = 0;

        for (const k of keys) {
          if (!rec.factorAvailable[k]) continue;
          const fv = rec.factorValues[k];
          if (Math.abs(fv) < 0.08) continue;
          const alignment = fv * moveSign; // +1 if right, -1 if wrong
          const mult = Math.exp(MWU_LEARNING_RATE * alignment * (h === 30 ? 1 : 0.7));
          const updated = clamp(s.weights[k] * mult, MIN_TENSOR_WEIGHT, MAX_TENSOR_WEIGHT);
          const diff = updated - s.weights[k];
          nextWeights[k] = updated;
          if (Math.abs(diff) > bestAbs) {
            bestAbs = Math.abs(diff);
            strongestDelta = `${TENSOR_FACTOR_LABELS[k]} ${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(2)}%`;
          }
        }
        s.weights = normalizeWeights(nextWeights);
        s.adjustments.unshift({
          timestamp: now,
          symbol,
          horizonMin: h,
          directionHit,
          deltaSummary: strongestDelta || (directionHit ? 'Gewichte bestätigt' : 'Minimale Dämpfung'),
        });
        if (s.adjustments.length > MAX_ADJUSTMENT_LOG) {
          s.adjustments.length = MAX_ADJUSTMENT_LOG;
        }
      }
    }
  }

  return changed;
}

function summarizeDebateDigest(symbol: string, now: number): DebateVerdictDigest | null {
  const dual = getMultiAgentDualLoopState();
  const match = dual.debateHistory.find((d) => baseAssetOf(d.symbol) === baseAssetOf(symbol));

  if (!match) return null;
  const ageSec = (now - match.timestamp) / 1000;
  const bias: Prediction30mBias =
    match.judge.decision === 'EXECUTE_LONG'
      ? 'BULLISH'
      : match.judge.decision === 'EXECUTE_SHORT'
        ? 'BEARISH'
        : 'NEUTRAL';

  return {
    timestamp: match.timestamp,
    symbol: match.symbol,
    bias,
    action: match.judge.decision,
    confidence: match.judge.confidence,
    bullSummary: Array.isArray(match.bull.thesis) ? match.bull.thesis.join(' · ') : String(match.bull.thesis || ''),
    bearSummary: Array.isArray(match.bear.counterThesis)
      ? match.bear.counterThesis.join(' · ')
      : String(match.bear.counterThesis || ''),
    judgeReasoning: match.judge.reasoning_summary || '',
    source: ageSec < 180 ? 'LIVE_AUTO' : 'CACHED',
  };
}

function maybeTriggerAutoDebate(
  symbol: string,
  headlineHint: string,
  quantum: QuantumBandsReadout,
  dataOrigin: 'OBSERVED' | 'SYNTHETIC',
  now: number,
  getKrakenPrice: (sym: string) => number | undefined
): void {
  const s = loadStore();
  if (!s.autoConfig.autoDebateEnabled) return;
  if (dataOrigin !== 'OBSERVED') return;
  if (!process.env.GEMINI_API_KEY) return;
  if (now < geminiQuotaBlockedUntilMs || isDebateQuotaBlocked()) return;
  if (inflightAutoDebateBySymbol.has(symbol)) return;

  const lastAt = lastAutoDebateBySymbol.get(symbol) || 0;
  const elapsedSec = (now - lastAt) / 1000;
  const minCooldown = Math.max(600, s.autoConfig.debateCooldownSec);
  const isOutlierTrigger = Math.abs(quantum.zScore) >= s.autoConfig.outlierZTrigger && elapsedSec >= 300;
  if (elapsedSec < minCooldown && !isOutlierTrigger) return;

  lastAutoDebateBySymbol.set(symbol, now);
  inflightAutoDebateBySymbol.add(symbol);

  (async () => {
    try {
      const [pionex, news, cmc] = await Promise.all([
        scanPionexUniverse(false),
        fetchFinanceNewsFeed(false),
        getCmcIntelligenceData(getKrakenPrice, false),
      ]);
      const screener = getScreenerScheduleStatus();
      await runLoop1NewsDebate({
        activeSymbol: symbol,
        headline: headlineHint,
        newsSource: isOutlierTrigger ? 'OMEGA QUANTUM OUTLIER' : 'OMEGA 30M SCHEDULER',
        newsTimestamp: now,
        trigger: isOutlierTrigger ? 'RVOL_SPIKE' : 'MANUAL',
        screener,
        cmc,
        pionex,
        news,
        livePriceGetter: (sym: string) => getKrakenPrice(sym) ?? 0,
      });
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (/429|RESOURCE_EXHAUSTED|quota|rate.?limit|rate.?exceeded|too many requests/i.test(msg)) {
        geminiQuotaBlockedUntilMs = Date.now() + QUOTA_BLOCK_MS;
      }
    } finally {
      inflightAutoDebateBySymbol.delete(symbol);
    }
  })();
}

export async function getPrediction30mSnapshot(
  rawSymbol: string,
  getKrakenPrice: (sym: string) => number | undefined,
  options?: { forceRefresh?: boolean; skipAutoDebate?: boolean }
): Promise<Prediction30mSnapshot> {
  const symbol = (rawSymbol || 'BTC/USD').trim().toUpperCase();
  const now = Date.now();
  const cached = latestSnapshotBySymbol.get(symbol);
  if (!options?.forceRefresh && cached && now - cached.at < 45_000) {
    return cached.snap;
  }

  const s = loadStore();
  const isBtc = symbol.startsWith('BTC') || symbol.startsWith('XBT');

  const [m1Res, m5Res, m15Res, btcRes] = await Promise.all([
    fetchCascadedMarketData(symbol, '1m' as TimeframeId, 90, getKrakenPrice).catch(() => null),
    fetchCascadedMarketData(symbol, '5m' as TimeframeId, 90, getKrakenPrice).catch(() => null),
    fetchCascadedMarketData(symbol, '15m' as TimeframeId, 90, getKrakenPrice).catch(() => null),
    isBtc
      ? Promise.resolve(null)
      : fetchCascadedMarketData('BTC/USD', '5m' as TimeframeId, 60, getKrakenPrice).catch(() => null),
  ]);

  const c1 = m1Res?.candles || [];
  const c5 = m5Res?.candles || [];
  const c15 = m15Res?.candles || [];
  const btcCandles = isBtc ? c5 : btcRes?.candles || null;

  const dataOrigin: 'OBSERVED' | 'SYNTHETIC' =
    (m1Res && !m1Res.isSynthetic) || (m5Res && !m5Res.isSynthetic) ? 'OBSERVED' : 'SYNTHETIC';

  // Same candles as the chart, so the analysis and the chart always show one price
  const anchorPrice =
    c1[c1.length - 1]?.close || c5[c5.length - 1]?.close || c15[c15.length - 1]?.close || 0;
  if (!(anchorPrice > 0)) {
    throw new Error(`Für ${symbol} gibt es gerade keine echten Kursdaten. Es wird keine Analyse erstellt.`);
  }

  // 1) MTF Confluence
  const mtf1 = evaluateTimeframe(c1, '1m');
  const mtf5 = evaluateTimeframe(c5, '5m');
  const mtf15 = evaluateTimeframe(c15, '15m');

  // 2) Dynamic Quantum / Ornstein-Uhlenbeck Mean-Reversion Bands
  const quantumBands = computeQuantumBands(c5.length >= 20 ? c5 : c1, btcCandles, anchorPrice);

  // 3) Inducement & SMC Analysis on 5m structure (aligned with chart logic)
  const indCandles = c5.length >= 24 ? c5 : c1;
  const indFast = calcEma(indCandles.map((c) => c.close), 9);
  const indSlow = calcEma(indCandles.map((c) => c.close), 21);
  const indRes = computeInducementAnalysis({
    visibleCandles: indCandles,
    fastEma: indFast,
    slowEma: indSlow,
    fastEmaPeriod: 9,
    slowEmaPeriod: 21,
    sensitivity: 'AUSGEWOGEN',
    compactMode: false,
  });

  let smcScore = 0;
  if (indRes.hasEnoughData) {
    if (indRes.bias === 'BULLISH') smcScore += 0.42;
    else if (indRes.bias === 'BEARISH') smcScore -= 0.42;
    for (const ev of indRes.smcEvents.slice(-3)) {
      const sign = ev.direction === 'BULLISH' ? 1 : -1;
      if (ev.kind === 'CHOCH' || ev.kind === 'SWEEP') smcScore += sign * 0.28;
      else if (ev.kind === 'BOS') smcScore += sign * 0.22;
      else if (ev.kind === 'IDM' && ev.status === 'SWEPT') smcScore += sign * 0.25;
    }
    for (const d of indRes.rsiDivergences.slice(-1)) {
      smcScore += (d.direction === 'BULLISH' ? 1 : -1) * (d.divergenceType === 'REGULAR' ? 0.24 : 0.14);
    }
    for (const p of indRes.patterns.slice(-1)) {
      smcScore += (p.direction === 'BULLISH' ? 1 : -1) * (p.confirmed ? 0.26 : 0.1);
    }
  }
  smcScore = clamp(smcScore, -1, 1);

  // 4) Microstructure & Orderflow (FVG, OB, Volume Footprint POC distance)
  let orderflowScore = 0;
  const microCandles = c1.length >= 20 ? c1 : c5;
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
    orderflowScore += clamp((bullFvg - bearFvg) * 0.14 + (bullOb - bearOb) * 0.2, -0.65, 0.65);

    if (fp.pocBin && fp.pocBin.midPrice > 0) {
      const pocDistPct = ((anchorPrice - fp.pocBin.midPrice) / fp.pocBin.midPrice) * 100;
      orderflowScore += clamp(pocDistPct * 0.5, -0.35, 0.35);
    }
  }
  orderflowScore = clamp(orderflowScore, -1, 1);

  // 5) CCXT Cross-Exchange Lead-Lag
  const leadLag = getSnapshotForSymbol(symbol);
  let leadLagScore = 0;
  let leadLagAvailable = false;
  if (leadLag && Number.isFinite(leadLag.leadVenueMoveWindowPct)) {
    leadLagAvailable = true;
    leadLagScore = clamp(
      (leadLag.leadVenueMoveWindowPct / 0.5) * 0.65 + (leadLag.spreadBps / 18) * 0.35,
      -1,
      1
    );
  }

  // 6) Multi-Agent Bull/Bear/Judge Verdict
  const debate = summarizeDebateDigest(symbol, now);
  let aiDebateScore = 0;
  let aiDebateAvailable = false;
  if (debate) {
    aiDebateAvailable = true;
    const sign = debate.bias === 'BULLISH' ? 1 : debate.bias === 'BEARISH' ? -1 : 0;
    const freshDecay = clamp(1 - (now - debate.timestamp) / (45 * 60_000), 0.25, 1);
    aiDebateScore = clamp(sign * clamp(debate.confidence, 0.2, 1) * freshDecay, -1, 1);
  }

  const w = s.weights;
  const rawFactors: Array<{
    id: TensorFactorId;
    value: number;
    available: boolean;
    summary: string;
  }> = [
    {
      id: 'mtf_1m_momentum',
      value: mtf1.score,
      available: mtf1.barsCount >= 18,
      summary: `1m ${mtf1.bias} · RSI ${mtf1.rsi14 ?? '—'}`,
    },
    {
      id: 'mtf_5m_structure',
      value: mtf5.score,
      available: mtf5.barsCount >= 18,
      summary: `5m ${mtf5.bias} · Slope ${mtf5.emaSlopePct ?? 0}%`,
    },
    {
      id: 'mtf_15m_regime',
      value: mtf15.score,
      available: mtf15.barsCount >= 18,
      summary: `15m ${mtf15.bias} · ATR ${mtf15.atrPct ?? 0}%`,
    },
    {
      id: 'quantum_mean_reversion',
      value: quantumBands.reversionPressure,
      available: anchorPrice > 0,
      summary: `Z=${quantumBands.zScore >= 0 ? '+' : ''}${quantumBands.zScore}σ (${quantumBands.state})`,
    },
    {
      id: 'smc_inducement',
      value: smcScore,
      available: indRes.hasEnoughData,
      summary: indRes.latestHighlight || `Bias ${indRes.bias}`,
    },
    {
      id: 'orderflow_microstructure',
      value: orderflowScore,
      available: microCandles.length >= 12,
      summary: `Flow ${orderflowScore >= 0 ? '+' : ''}${orderflowScore.toFixed(2)}`,
    },
    {
      id: 'ccxt_lead_lag',
      value: leadLagScore,
      available: leadLagAvailable,
      summary: leadLagAvailable
        ? `Spread ${leadLag?.spreadBps.toFixed(1)} bps`
        : 'Kein Lead-Lag-Tick',
    },
    {
      id: 'ai_debate_judge',
      value: aiDebateScore,
      available: aiDebateAvailable,
      summary: debate ? `${debate.action} (${Math.round(debate.confidence * 100)}%)` : 'Ausstehend',
    },
  ];

  // Re-normalize across available factors so missing feeds never dilute real score
  let activeW = 0;
  let weightedSum = 0;
  for (const rf of rawFactors) {
    if (!rf.available) continue;
    activeW += w[rf.id];
    weightedSum += rf.value * w[rf.id];
  }
  const compositeScore = activeW > 0 ? clamp(weightedSum / activeW, -1, 1) : 0;
  const bias = biasFromScore(compositeScore);

  const factors: TensorFactorReading[] = rawFactors.map((rf) => ({
    id: rf.id,
    label: TENSOR_FACTOR_LABELS[rf.id],
    value: Number(rf.value.toFixed(3)),
    weight: w[rf.id],
    contribution: Number((rf.value * w[rf.id]).toFixed(4)),
    available: rf.available,
    summary: rf.summary,
  }));

  // 7) 30-Minute Forecast Path & Dynamic Uncertainty Envelope
  const atr5 = calcWilderAtr(c5.length >= 18 ? c5 : c1, 14) || anchorPrice * 0.003;
  const stepPerMinSigma = Math.max((atr5 / Math.sqrt(5)) * 0.85, anchorPrice * 0.0007);
  const driftRatePerMin = (atr5 / 5) * 0.48 * compositeScore;
  const minuteOffsets: Array<0 | 1 | 5 | 10 | 15 | 30> = [0, 1, 5, 10, 15, 30];

  const pathPoints: Prediction30mPathPoint[] = minuteOffsets.map((m) => {
    const spread = stepPerMinSigma * Math.sqrt(m);
    const dampedDrift = driftRatePerMin * (m <= 15 ? m : 15 + (m - 15) * 0.65);
    const mid = Math.max(anchorPrice * 0.2, anchorPrice + dampedDrift);
    return {
      minuteOffset: m,
      timestamp: now + m * 60_000,
      mid,
      upper1s: mid + spread,
      lower1s: Math.max(anchorPrice * 0.2, mid - spread),
      upper2s: mid + spread * 1.9,
      lower2s: Math.max(anchorPrice * 0.2, mid - spread * 1.9),
    };
  });

  const pt5 = pathPoints.find((p) => p.minuteOffset === 5)!;
  const pt15 = pathPoints.find((p) => p.minuteOffset === 15)!;
  const pt30 = pathPoints.find((p) => p.minuteOffset === 30)!;
  const invalidationPrice =
    bias === 'BULLISH'
      ? Math.max(anchorPrice * 0.2, anchorPrice - atr5 * 1.15)
      : bias === 'BEARISH'
        ? anchorPrice + atr5 * 1.15
        : quantumBands.lower1s;

  // Settle mature forecasts & auto-tune weights on observed live data
  let dirty = settleForecastsAndTuneWeights(symbol, anchorPrice, now, dataOrigin);

  // Record a new tracked forecast at most every 3 min per symbol (observed live data only!)
  const lastEmit = lastTrackedEmitBySymbol.get(symbol) || 0;
  if (s.autoConfig.autoTrackEnabled && dataOrigin === 'OBSERVED' && anchorPrice > 0 && now - lastEmit >= SNAPSHOT_EMIT_COOLDOWN_MS) {
    lastTrackedEmitBySymbol.set(symbol, now);
    const factorValues = {} as Record<TensorFactorId, number>;
    const factorAvailable = {} as Record<TensorFactorId, boolean>;
    for (const f of rawFactors) {
      factorValues[f.id] = f.value;
      factorAvailable[f.id] = f.available;
    }
    s.tracked.push({
      id: `p30-${symbol}-${now}`,
      symbol,
      createdAt: now,
      anchorPrice,
      bias,
      score: Number(compositeScore.toFixed(3)),
      factorValues,
      factorAvailable,
      targets: {
        5: { mid: pt5.mid, upper: pt5.upper2s, lower: pt5.lower2s },
        15: { mid: pt15.mid, upper: pt15.upper2s, lower: pt15.lower2s },
        30: { mid: pt30.mid, upper: pt30.upper2s, lower: pt30.lower2s },
      },
      evals: {},
    });
    if (s.tracked.length > MAX_TRACKED_RECORDS) {
      s.tracked = s.tracked.slice(-MAX_TRACKED_RECORDS);
    }
    dirty = true;
  }

  if (dirty) saveStore();

  // Trigger protected background Bull/Bear/Judge debate on cooldown / outlier
  if (!options?.skipAutoDebate) {
    maybeTriggerAutoDebate(
      symbol,
      `${symbol} 30m Tensor ${bias} (${(compositeScore * 100).toFixed(0)}%) · Z=${quantumBands.zScore}σ · ${indRes.latestHighlight || 'Live Konfluenz'}`,
      quantumBands,
      dataOrigin,
      now,
      getKrakenPrice
    );
  }

  const accuracy = buildAccuracyStats(s);
  const confluenceAlignedCount = [mtf1, mtf5, mtf15].filter((m) => m.bias === bias && bias !== 'NEUTRAL').length;
  const confidencePct = Math.round(
    clamp(36 + Math.abs(compositeScore) * 44 + confluenceAlignedCount * 6, 30, 92)
  );
  const aiQuotaBlockedMinutes =
    now < geminiQuotaBlockedUntilMs ? Math.max(1, Math.ceil((geminiQuotaBlockedUntilMs - now) / 60_000)) : 0;

  const snap: Prediction30mSnapshot = {
    id: `snap-${symbol}-${now}`,
    symbol,
    createdAt: now,
    anchorPrice,
    dataOrigin,
    bias,
    score: Number(compositeScore.toFixed(3)),
    confidencePct,
    calibrationState: accuracy.calibrationState,
    mtf: [mtf1, mtf5, mtf15],
    quantumBands,
    pathPoints,
    target15m: pt15.mid,
    target30m: pt30.mid,
    invalidationPrice,
    factors,
    weights: { ...s.weights },
    debate,
    deepAnalysis: s.lastDeepBySymbol[symbol] || null,
    accuracy,
    autoConfig: { ...s.autoConfig },
    aiQuotaBlockedMinutes,
    activeInducementSummary: indRes.latestHighlight,
  };

  latestSnapshotBySymbol.set(symbol, { snap, at: now });
  return snap;
}

/**
 * On-demand Advanced Gemini AI Deep Analysis of ALL NIO Tensors using Interactions API (`gemini-helium`).
 */
export async function runDeepTensorAnalysis(
  rawSymbol: string,
  getKrakenPrice: (sym: string) => number | undefined
): Promise<DeepTensorAnalysisResult> {
  const snapshot = await getPrediction30mSnapshot(rawSymbol, getKrakenPrice, {
    forceRefresh: true,
    skipAutoDebate: true,
  });
  const now = Date.now();
  const s = loadStore();

  const buildFallback = (errNote: string): DeepTensorAnalysisResult => {
    const dirLabel = snapshot.bias === 'BULLISH' ? 'Long-Konfluenz' : snapshot.bias === 'BEARISH' ? 'Short-Konfluenz' : 'Abwarten / Range';
    const res: DeepTensorAnalysisResult = {
      generatedAt: now,
      symbol: snapshot.symbol,
      model: GEMINI_DEEP_MODEL,
      mode: 'FALLBACK',
      headline: `${dirLabel} (deterministischer Tensor-Stand)`,
      bias: snapshot.bias,
      entryWindow1to15m: `Beobachte Rücklauf an ${Number(snapshot.quantumBands.equilibrium.toPrecision(6))} mit ${snapshot.activeInducementSummary || 'Struktur-Bestätigung'}.`,
      targetZone15m: `${Number(snapshot.target15m.toPrecision(6))}`,
      targetZone30m: `${Number(snapshot.target30m.toPrecision(6))}`,
      invalidationNote: `Ungültig unter/über ${Number(snapshot.invalidationPrice.toPrecision(6))}`,
      meanReversionTakeaway: `Z=${snapshot.quantumBands.zScore}σ (${snapshot.quantumBands.state}), Half-Life ${snapshot.quantumBands.halfLifeBars ?? '—'} Bars.`,
      conflictWarning: snapshot.mtf.some((m) => m.bias !== snapshot.bias && m.bias !== 'NEUTRAL')
        ? 'Uneinheitliche 1m/5m/15m-Signale — Positionsgröße konservativ wählen.'
        : null,
      confidenceLabel: `${snapshot.confidencePct}% · ${snapshot.calibrationState}`,
      errorNote: errNote,
    };
    s.lastDeepBySymbol[snapshot.symbol] = res;
    saveStore();
    return res;
  };

  if (now < geminiQuotaBlockedUntilMs) {
    const mins = Math.max(1, Math.ceil((geminiQuotaBlockedUntilMs - now) / 60_000));
    return buildFallback(`Gemini Spar-Pause aktiv (${mins} Min nach 429/Quota).`);
  }

  const ai = getGeminiClient();
  if (!ai) {
    return buildFallback('GEMINI_API_KEY fehlt unter Settings > Secrets.');
  }

  const compactTensor = {
    symbol: snapshot.symbol,
    preis: snapshot.anchorPrice,
    datenquelle: snapshot.dataOrigin,
    bias: snapshot.bias,
    score: snapshot.score,
    konfidenz_pct: snapshot.confidencePct,
    kalibrierung: snapshot.calibrationState,
    mtf: snapshot.mtf,
    quanten_baender: snapshot.quantumBands,
    inducement: snapshot.activeInducementSummary,
    ziel_15m: Number(snapshot.target15m.toPrecision(7)),
    ziel_30m: Number(snapshot.target30m.toPrecision(7)),
    invalidation: Number(snapshot.invalidationPrice.toPrecision(7)),
    faktoren: snapshot.factors.map((f) => ({
      id: f.id,
      v: f.value,
      w: f.weight,
      s: f.summary,
    })),
    debatte: snapshot.debate
      ? {
          action: snapshot.debate.action,
          conf: snapshot.debate.confidence,
          bull: snapshot.debate.bullSummary.slice(0, 140),
          bear: snapshot.debate.bearSummary.slice(0, 140),
        }
      : null,
    trefferquote_15m: snapshot.accuracy.byHorizon[15].directionHitRatePct,
    trefferquote_30m: snapshot.accuracy.byHorizon[30].directionHitRatePct,
  };

  try {
    const interaction = await (ai as any).interactions.create({
      model: GEMINI_DEEP_MODEL,
      store: false,
      system_instruction:
        'Du bist ein präziser deutscher Intraday-Quant-Analyst für 1–15-Minuten-Trades mit 30-Minuten-Horizont. Analysiere ausschließlich die gelieferten NIO-Tensor-Daten, erfinde keine Kurse oder News und antworte strikt knapp im JSON-Schema.',
      input: `Erstelle eine kompakte 30-Minuten-Prognose aus diesem NIO-Tensor-Vektor:\n${JSON.stringify(compactTensor)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            headline: { type: 'string' },
            bias: { type: 'string', enum: ['BULLISH', 'NEUTRAL', 'BEARISH'] },
            entryWindow1to15m: { type: 'string' },
            targetZone15m: { type: 'string' },
            targetZone30m: { type: 'string' },
            invalidationNote: { type: 'string' },
            meanReversionTakeaway: { type: 'string' },
            conflictWarning: { type: 'string' },
            confidenceLabel: { type: 'string' },
          },
          required: [
            'headline',
            'bias',
            'entryWindow1to15m',
            'targetZone15m',
            'targetZone30m',
            'invalidationNote',
            'meanReversionTakeaway',
            'confidenceLabel',
          ],
        },
      },
    });

    const rawText = String(interaction?.output_text || interaction?.outputs?.[0]?.text || '{}').trim();
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const biasRaw = String(parsed.bias || snapshot.bias).toUpperCase();
    const parsedBias: Prediction30mBias =
      biasRaw === 'BULLISH' || biasRaw === 'BEARISH' ? biasRaw : 'NEUTRAL';

    const result: DeepTensorAnalysisResult = {
      generatedAt: now,
      symbol: snapshot.symbol,
      model: GEMINI_DEEP_MODEL,
      mode: 'GEMINI',
      headline: String(parsed.headline || `${parsedBias} 30m Analyse`).slice(0, 140),
      bias: parsedBias,
      entryWindow1to15m: String(parsed.entryWindow1to15m || '—').slice(0, 260),
      targetZone15m: String(parsed.targetZone15m || Number(snapshot.target15m.toPrecision(6))).slice(0, 90),
      targetZone30m: String(parsed.targetZone30m || Number(snapshot.target30m.toPrecision(6))).slice(0, 90),
      invalidationNote: String(parsed.invalidationNote || Number(snapshot.invalidationPrice.toPrecision(6))).slice(0, 180),
      meanReversionTakeaway: String(parsed.meanReversionTakeaway || '').slice(0, 220),
      conflictWarning: parsed.conflictWarning ? String(parsed.conflictWarning).slice(0, 200) : null,
      confidenceLabel: String(parsed.confidenceLabel || `${snapshot.confidencePct}%`).slice(0, 60),
      errorNote: null,
    };

    s.lastDeepBySymbol[snapshot.symbol] = result;
    saveStore();
    return result;
  } catch (err: any) {
    const msg = String(err?.message || err || 'Unbekannter Gemini-Fehler');
    if (/429|RESOURCE_EXHAUSTED|quota|rate.?limit|rate.?exceeded|too many requests/i.test(msg)) {
      geminiQuotaBlockedUntilMs = Date.now() + QUOTA_BLOCK_MS;
    }
    return buildFallback(msg.slice(0, 160));
  }
}

export function updatePrediction30mAutoConfig(
  patch: Partial<Prediction30mAutoConfig>
): Prediction30mAutoConfig {
  const s = loadStore();
  if (typeof patch.autoDebateEnabled === 'boolean') s.autoConfig.autoDebateEnabled = patch.autoDebateEnabled;
  if (typeof patch.autoTrackEnabled === 'boolean') s.autoConfig.autoTrackEnabled = patch.autoTrackEnabled;
  if (typeof patch.autoTuneWeights === 'boolean') s.autoConfig.autoTuneWeights = patch.autoTuneWeights;
  if (typeof patch.debateCooldownSec === 'number' && Number.isFinite(patch.debateCooldownSec)) {
    s.autoConfig.debateCooldownSec = clamp(Math.round(patch.debateCooldownSec), 90, 1800);
  }
  if (typeof patch.outlierZTrigger === 'number' && Number.isFinite(patch.outlierZTrigger)) {
    s.autoConfig.outlierZTrigger = clamp(Number(patch.outlierZTrigger.toFixed(1)), 1.2, 3.5);
  }
  saveStore();
  return { ...s.autoConfig };
}

export function resetPrediction30mWeights(): Record<TensorFactorId, number> {
  const s = loadStore();
  s.weights = { ...DEFAULT_TENSOR_WEIGHTS };
  s.adjustments.unshift({
    timestamp: Date.now(),
    symbol: 'ALLE',
    horizonMin: 30,
    directionHit: true,
    deltaSummary: 'Gewichte auf Basiswerte zurückgesetzt',
  });
  saveStore();
  latestSnapshotBySymbol.clear();
  return { ...s.weights };
}
