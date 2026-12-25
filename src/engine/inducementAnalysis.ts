import { OHLCVCandle } from '../types/terminal';

export type InducementSensitivity = 'KONSERVATIV' | 'AUSGEWOGEN' | 'SENSITIV';

export type InducementLayerKey = 'smc' | 'wicks' | 'rsiEma' | 'patterns' | 'fib';

export interface InducementLayersState {
  smc: boolean;
  wicks: boolean;
  rsiEma: boolean;
  patterns: boolean;
  fib: boolean;
}

export interface SensitivityProfile {
  label: string;
  pivotWindow: number;
  internalPivotWindow: number;
  requireCloseForSweep: boolean;
  allowLiveUnconfirmed: boolean;
  minWickRatio: number;
  minAdvancingBodyRatio: number;
  patternTolerancePct: number;
  shoulderTolerancePct: number;
  minRsiDelta: number;
  emaTouchTolerancePct: number;
  minImpulseAtrMult: number;
}

export const SENSITIVITY_PROFILES: Record<InducementSensitivity, SensitivityProfile> = {
  KONSERVATIV: {
    label: 'Konservativ',
    pivotWindow: 4,
    internalPivotWindow: 2,
    requireCloseForSweep: true,
    allowLiveUnconfirmed: false,
    minWickRatio: 0.56,
    minAdvancingBodyRatio: 0.28,
    patternTolerancePct: 0.0085,
    shoulderTolerancePct: 0.012,
    minRsiDelta: 4.5,
    emaTouchTolerancePct: 0.0018,
    minImpulseAtrMult: 1.5,
  },
  AUSGEWOGEN: {
    label: 'Ausgewogen',
    pivotWindow: 3,
    internalPivotWindow: 2,
    requireCloseForSweep: false,
    allowLiveUnconfirmed: false,
    minWickRatio: 0.45,
    minAdvancingBodyRatio: 0.22,
    patternTolerancePct: 0.013,
    shoulderTolerancePct: 0.018,
    minRsiDelta: 2.8,
    emaTouchTolerancePct: 0.0028,
    minImpulseAtrMult: 1.15,
  },
  SENSITIV: {
    label: 'Sensitiv',
    pivotWindow: 2,
    internalPivotWindow: 1,
    requireCloseForSweep: false,
    allowLiveUnconfirmed: true,
    minWickRatio: 0.34,
    minAdvancingBodyRatio: 0.16,
    patternTolerancePct: 0.02,
    shoulderTolerancePct: 0.026,
    minRsiDelta: 1.6,
    emaTouchTolerancePct: 0.0042,
    minImpulseAtrMult: 0.85,
  },
};

export interface ExtractedPivot {
  visibleIndex: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
  rsi: number | null;
}

export interface SmcEventMarker {
  id: string;
  kind: 'IDM' | 'SWEEP' | 'BOS' | 'CHOCH';
  direction: 'BULLISH' | 'BEARISH';
  price: number;
  startIndex: number;
  eventIndex: number;
  status: 'OPEN' | 'SWEPT' | 'CONFIRMED' | 'EARLY';
  label: string;
  detail: string;
}

export interface WickSetupMarker {
  id: string;
  kind: 'ADVANCING' | 'RETRACING';
  direction: 'BULLISH' | 'BEARISH';
  candleIndex: number;
  wickStart: number;
  wickEnd: number;
  ratio: number;
  label: string;
  detail: string;
}

export interface RsiDivergenceMarker {
  id: string;
  divergenceType: 'REGULAR' | 'HIDDEN';
  direction: 'BULLISH' | 'BEARISH';
  pivotAIndex: number;
  pivotAPrice: number;
  pivotARsi: number;
  pivotBIndex: number;
  pivotBPrice: number;
  pivotBRsi: number;
  rsiDelta: number;
  label: string;
  detail: string;
}

export interface EmaBounceMarker {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  candleIndex: number;
  bouncePrice: number;
  emaPeriod: number;
  emaKind: 'FAST' | 'SLOW';
  label: string;
  detail: string;
}

export interface ChartPatternPoint {
  index: number;
  price: number;
  role: string;
}

export interface ChartPatternMarker {
  id: string;
  pattern: 'DOUBLE_TOP' | 'DOUBLE_BOTTOM' | 'HEAD_SHOULDERS' | 'INV_HEAD_SHOULDERS';
  direction: 'BULLISH' | 'BEARISH';
  points: ChartPatternPoint[];
  necklinePrice: number;
  necklineStartIndex: number;
  necklineEndIndex: number;
  targetPrice: number;
  confirmed: boolean;
  label: string;
  detail: string;
}

export interface FibLevel {
  ratio: number;
  price: number;
  kind: 'RETRACEMENT' | 'EXTENSION';
  label: string;
}

export interface FibonacciZoneSet {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  anchorStartIndex: number;
  anchorStartPrice: number;
  anchorEndIndex: number;
  anchorEndPrice: number;
  oteLow: number;
  oteHigh: number;
  levels: FibLevel[];
  detail: string;
}

export interface InducementHoverInfo {
  id: string;
  category: 'SMC' | 'WICK' | 'RSI' | 'EMA' | 'MUSTER' | 'FIB';
  title: string;
  price: number;
  status: string;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  detail: string;
}

export interface InducementAnalysisResult {
  hasEnoughData: boolean;
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sensitivity: InducementSensitivity;
  smcEvents: SmcEventMarker[];
  wickSetups: WickSetupMarker[];
  rsiDivergences: RsiDivergenceMarker[];
  emaBounces: EmaBounceMarker[];
  patterns: ChartPatternMarker[];
  fibonacci: FibonacciZoneSet | null;
  rawCounts: {
    smc: number;
    wicks: number;
    rsiEma: number;
    patterns: number;
    fib: number;
  };
  latestHighlight: string | null;
}

export interface ComputeInducementInput {
  visibleCandles: OHLCVCandle[];
  warmupCandles?: OHLCVCandle[];
  fastEma: number[];
  slowEma: number[];
  fastEmaPeriod: number;
  slowEmaPeriod: number;
  sensitivity: InducementSensitivity;
  compactMode?: boolean;
}

const MIN_REQUIRED_BARS = 24;

function isValidCandle(c: OHLCVCandle | undefined): c is OHLCVCandle {
  return Boolean(
    c &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      c.high >= c.low &&
      c.close > 0
  );
}

/**
 * Wilder RSI(14) computed over warmup + visible closes, returning values aligned strictly
 * to the visibleCandles indices.
 */
export function computeWilderRsi(closes: number[], period: number = 14): Array<number | null> {
  const n = closes.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gainSum += delta;
    else lossSum += -delta;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const delta = closes[i] - closes[i - 1];
    const gain = delta > 0 ? delta : 0;
    const loss = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return out;
}

function computeAvgRange(candles: OHLCVCandle[]): number {
  if (candles.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (const c of candles) {
    if (!isValidCandle(c)) continue;
    sum += Math.max(0, c.high - c.low);
    count++;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Shared fractal Swing High/Low extractor feeding SMC, Divergences, Patterns & Fibonacci
 * so all modules anchor to identical structure points.
 */
export function extractFractalPivots(
  candles: OHLCVCandle[],
  rsiSeries: Array<number | null>,
  pivotWindow: number
): ExtractedPivot[] {
  const n = candles.length;
  if (n < pivotWindow * 2 + 1) return [];

  const pivots: ExtractedPivot[] = [];
  for (let i = pivotWindow; i < n - pivotWindow; i++) {
    const curr = candles[i];
    if (!isValidCandle(curr)) continue;

    let isHigh = true;
    let isLow = true;
    let strictHighCount = 0;
    let strictLowCount = 0;

    for (let j = i - pivotWindow; j <= i + pivotWindow; j++) {
      if (j === i) continue;
      const other = candles[j];
      if (!isValidCandle(other)) continue;

      if (other.high > curr.high) isHigh = false;
      else if (other.high < curr.high) strictHighCount++;

      if (other.low < curr.low) isLow = false;
      else if (other.low > curr.low) strictLowCount++;
    }

    const minStrict = Math.max(1, Math.min(2, pivotWindow));
    if (isHigh && strictHighCount >= minStrict) {
      pivots.push({
        visibleIndex: i,
        time: curr.time,
        price: curr.high,
        type: 'HIGH',
        rsi: rsiSeries[i] ?? null,
      });
    }
    if (isLow && strictLowCount >= minStrict) {
      pivots.push({
        visibleIndex: i,
        time: curr.time,
        price: curr.low,
        type: 'LOW',
        rsi: rsiSeries[i] ?? null,
      });
    }
  }

  return pivots.sort((a, b) => a.visibleIndex - b.visibleIndex || (a.type === 'LOW' ? -1 : 1));
}

function detectSmcStructure(
  candles: OHLCVCandle[],
  externalPivots: ExtractedPivot[],
  internalPivots: ExtractedPivot[],
  profile: SensitivityProfile,
  compactMode: boolean
): {
  events: SmcEventMarker[];
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  totalCount: number;
} {
  const n = candles.length;
  const highs = externalPivots.filter((p) => p.type === 'HIGH');
  const lows = externalPivots.filter((p) => p.type === 'LOW');

  if (highs.length < 1 || lows.length < 1) {
    return { events: [], bias: 'NEUTRAL', totalCount: 0 };
  }

  let bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (highs.length >= 2 && lows.length >= 2) {
    const hPrev = highs[highs.length - 2].price;
    const hLast = highs[highs.length - 1].price;
    const lPrev = lows[lows.length - 2].price;
    const lLast = lows[lows.length - 1].price;
    if (hLast > hPrev && lLast >= lPrev) bias = 'BULLISH';
    else if (lLast < lPrev && hLast <= hPrev) bias = 'BEARISH';
    else if (hLast > hPrev) bias = 'BULLISH';
    else if (lLast < lPrev) bias = 'BEARISH';
  } else {
    const lastPivot = externalPivots[externalPivots.length - 1];
    bias = lastPivot.type === 'HIGH' ? 'BULLISH' : 'BEARISH';
  }

  const allEvents: SmcEventMarker[] = [];

  // 1) Detect BOS & CHoCH from confirmed candle-close breaks of external swings
  let runningTrend: 'BULLISH' | 'BEARISH' | null = null;
  let activeHigh: ExtractedPivot | null = null;
  let activeLow: ExtractedPivot | null = null;
  let highBroken = false;
  let lowBroken = false;
  let pIdx = 0;

  for (let i = 0; i < n; i++) {
    while (pIdx < externalPivots.length && externalPivots[pIdx].visibleIndex + profile.pivotWindow <= i) {
      const p = externalPivots[pIdx++];
      if (p.type === 'HIGH') {
        activeHigh = p;
        highBroken = false;
      } else {
        activeLow = p;
        lowBroken = false;
      }
    }

    const c = candles[i];
    if (!isValidCandle(c)) continue;

    if (activeHigh && !highBroken && i > activeHigh.visibleIndex) {
      if (c.close > activeHigh.price) {
        highBroken = true;
        const kind = runningTrend === 'BEARISH' ? 'CHOCH' : 'BOS';
        allEvents.push({
          id: `smc-${kind}-bull-${activeHigh.time}-${i}`,
          kind,
          direction: 'BULLISH',
          price: activeHigh.price,
          startIndex: activeHigh.visibleIndex,
          eventIndex: i,
          status: 'CONFIRMED',
          label: kind === 'CHOCH' ? 'CHoCH↑' : 'BOS↑',
          detail:
            kind === 'CHOCH'
              ? `Bullischer Strukturwechsel (CHoCH): Schlusskurs über Hoch ${formatCompactPrice(activeHigh.price)}.`
              : `Bullischer Strukturbruch (BOS): Fortsetzung über ${formatCompactPrice(activeHigh.price)}.`,
        });
        runningTrend = 'BULLISH';
      } else if (c.high > activeHigh.price && c.close < activeHigh.price) {
        const isConfirmedSweep = !profile.requireCloseForSweep || i < n - 1;
        if (isConfirmedSweep || profile.allowLiveUnconfirmed) {
          highBroken = true;
          allEvents.push({
            id: `smc-sweep-bear-${activeHigh.time}-${i}`,
            kind: 'SWEEP',
            direction: 'BEARISH',
            price: activeHigh.price,
            startIndex: activeHigh.visibleIndex,
            eventIndex: i,
            status: isConfirmedSweep ? 'SWEPT' : 'EARLY',
            label: isConfirmedSweep ? 'SWEEP↓' : 'SWEEP?↓',
            detail: `Buy-Side-Liquidität bei ${formatCompactPrice(activeHigh.price)} mit Docht abgegriffen (Close darunter).`,
          });
        }
      }
    }

    if (activeLow && !lowBroken && i > activeLow.visibleIndex) {
      if (c.close < activeLow.price) {
        lowBroken = true;
        const kind = runningTrend === 'BULLISH' ? 'CHOCH' : 'BOS';
        allEvents.push({
          id: `smc-${kind}-bear-${activeLow.time}-${i}`,
          kind,
          direction: 'BEARISH',
          price: activeLow.price,
          startIndex: activeLow.visibleIndex,
          eventIndex: i,
          status: 'CONFIRMED',
          label: kind === 'CHOCH' ? 'CHoCH↓' : 'BOS↓',
          detail:
            kind === 'CHOCH'
              ? `Bärischer Strukturwechsel (CHoCH): Schlusskurs unter Tief ${formatCompactPrice(activeLow.price)}.`
              : `Bärischer Strukturbruch (BOS): Fortsetzung unter ${formatCompactPrice(activeLow.price)}.`,
        });
        runningTrend = 'BEARISH';
      } else if (c.low < activeLow.price && c.close > activeLow.price) {
        const isConfirmedSweep = !profile.requireCloseForSweep || i < n - 1;
        if (isConfirmedSweep || profile.allowLiveUnconfirmed) {
          lowBroken = true;
          allEvents.push({
            id: `smc-sweep-bull-${activeLow.time}-${i}`,
            kind: 'SWEEP',
            direction: 'BULLISH',
            price: activeLow.price,
            startIndex: activeLow.visibleIndex,
            eventIndex: i,
            status: isConfirmedSweep ? 'SWEPT' : 'EARLY',
            label: isConfirmedSweep ? 'SWEEP↑' : 'SWEEP?↑',
            detail: `Sell-Side-Liquidität bei ${formatCompactPrice(activeLow.price)} mit Docht abgegriffen (Close darüber).`,
          });
        }
      }
    }
  }

  if (runningTrend) bias = runningTrend;

  // 2) Detect Open & Recently Swept Inducement (IDM) levels:
  //    In BULLISH bias: first internal pullback LOW before the latest high.
  //    In BEARISH bias: first internal pullback HIGH before the latest low.
  const idmCandidates: SmcEventMarker[] = [];
  const latestHigh = highs[highs.length - 1];
  const latestLow = lows[lows.length - 1];

  const evalInternalIdm = (
    pivot: ExtractedPivot,
    direction: 'BULLISH' | 'BEARISH',
    roleLabel: string
  ) => {
    let status: 'OPEN' | 'SWEPT' | 'EARLY' = 'OPEN';
    let sweptIdx = n - 1;
    const endCheck = profile.allowLiveUnconfirmed ? n : Math.max(pivot.visibleIndex + 1, n - 1);

    for (let j = pivot.visibleIndex + 1; j < endCheck; j++) {
      const bar = candles[j];
      if (!isValidCandle(bar)) continue;
      if (direction === 'BULLISH' && bar.low < pivot.price) {
        const closedBelow = bar.close < pivot.price;
        if (profile.requireCloseForSweep && closedBelow) {
          status = 'SWEPT';
          sweptIdx = j;
          break;
        }
        if (!profile.requireCloseForSweep) {
          status = 'SWEPT';
          sweptIdx = j;
          break;
        }
      } else if (direction === 'BEARISH' && bar.high > pivot.price) {
        const closedAbove = bar.close > pivot.price;
        if (profile.requireCloseForSweep && closedAbove) {
          status = 'SWEPT';
          sweptIdx = j;
          break;
        }
        if (!profile.requireCloseForSweep) {
          status = 'SWEPT';
          sweptIdx = j;
          break;
        }
      }
    }

    if (status === 'OPEN' && profile.allowLiveUnconfirmed && pivot.visibleIndex >= n - 4) {
      status = 'EARLY';
    }

    idmCandidates.push({
      id: `smc-idm-${direction}-${pivot.time}`,
      kind: 'IDM',
      direction,
      price: pivot.price,
      startIndex: pivot.visibleIndex,
      eventIndex: status === 'SWEPT' ? sweptIdx : n - 1,
      status,
      label:
        status === 'SWEPT'
          ? `${roleLabel} SWEPT`
          : status === 'EARLY'
            ? `${roleLabel} (FRÜH)`
            : roleLabel,
      detail:
        direction === 'BULLISH'
          ? status === 'SWEPT'
            ? `Bullisches Inducement bei ${formatCompactPrice(pivot.price)} bereits abgegriffen — Orderblock darunter beobachten.`
            : `Offenes bullisches Inducement (Sell-Side-Falle) bei ${formatCompactPrice(pivot.price)}.`
          : status === 'SWEPT'
            ? `Bärisches Inducement bei ${formatCompactPrice(pivot.price)} bereits abgegriffen — Supply-Zone darüber beobachten.`
            : `Offenes bärisches Inducement (Buy-Side-Falle) bei ${formatCompactPrice(pivot.price)}.`,
    });
  };

  if (bias === 'BULLISH' || bias === 'NEUTRAL') {
    const internalLowsBeforeHigh = internalPivots.filter(
      (p) => p.type === 'LOW' && p.visibleIndex < latestHigh.visibleIndex
    );
    const firstIdmLow = internalLowsBeforeHigh[internalLowsBeforeHigh.length - 1];
    if (firstIdmLow) {
      evalInternalIdm(firstIdmLow, 'BULLISH', 'BULL IDM');
    }
    const recentInternalLow = internalPivots
      .filter((p) => p.type === 'LOW' && p.visibleIndex > latestHigh.visibleIndex)
      .slice(-1)[0];
    if (recentInternalLow && (!firstIdmLow || recentInternalLow.time !== firstIdmLow.time)) {
      evalInternalIdm(recentInternalLow, 'BULLISH', 'IDM');
    }
  }

  if (bias === 'BEARISH' || bias === 'NEUTRAL') {
    const internalHighsBeforeLow = internalPivots.filter(
      (p) => p.type === 'HIGH' && p.visibleIndex < latestLow.visibleIndex
    );
    const firstIdmHigh = internalHighsBeforeLow[internalHighsBeforeLow.length - 1];
    if (firstIdmHigh) {
      evalInternalIdm(firstIdmHigh, 'BEARISH', 'BEAR IDM');
    }
    const recentInternalHigh = internalPivots
      .filter((p) => p.type === 'HIGH' && p.visibleIndex > latestLow.visibleIndex)
      .slice(-1)[0];
    if (recentInternalHigh && (!firstIdmHigh || recentInternalHigh.time !== firstIdmHigh.time)) {
      evalInternalIdm(recentInternalHigh, 'BEARISH', 'IDM');
    }
  }

  const openIdms = idmCandidates.filter((e) => e.status === 'OPEN' || e.status === 'EARLY').slice(-(compactMode ? 1 : 2));
  const sweptIdms = idmCandidates.filter((e) => e.status === 'SWEPT').slice(-1);
  const maxStructureEvents = compactMode ? 2 : 3;
  const recentStructure = allEvents.slice(-maxStructureEvents);

  const combined = [...openIdms, ...sweptIdms, ...recentStructure];
  const uniqueMap = new Map<string, SmcEventMarker>();
  for (const ev of combined) uniqueMap.set(ev.id, ev);

  return {
    events: Array.from(uniqueMap.values()),
    bias,
    totalCount: idmCandidates.length + allEvents.length,
  };
}

function detectWickSetups(
  candles: OHLCVCandle[],
  fastEma: number[],
  bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL',
  profile: SensitivityProfile,
  avgRange: number,
  compactMode: boolean
): { setups: WickSetupMarker[]; totalCount: number } {
  const n = candles.length;
  if (n < 6 || avgRange <= 0) return { setups: [], totalCount: 0 };

  const lastIdx = profile.allowLiveUnconfirmed ? n : n - 1;
  const found: WickSetupMarker[] = [];

  for (let i = 2; i < lastIdx; i++) {
    const c = candles[i];
    if (!isValidCandle(c)) continue;
    const range = c.high - c.low;
    if (range < avgRange * profile.minImpulseAtrMult * 0.7) continue;

    const bodyTop = Math.max(c.open, c.close);
    const bodyBottom = Math.min(c.open, c.close);
    const body = bodyTop - bodyBottom;
    const upperWick = c.high - bodyTop;
    const lowerWick = bodyBottom - c.low;
    const upperRatio = upperWick / range;
    const lowerRatio = lowerWick / range;
    const bodyRatio = body / range;

    const emaVal = fastEma[i];
    const isBullBar = c.close >= c.open;
    const nearEma =
      Number.isFinite(emaVal) &&
      emaVal > 0 &&
      Math.min(Math.abs(c.low - emaVal), Math.abs(c.high - emaVal)) / emaVal <=
        profile.emaTouchTolerancePct * 2.2;

    // Retracing Wick: dominant rejection wick pulling back into structure/EMA with tight close
    if (lowerRatio >= profile.minWickRatio && bodyRatio <= 0.42 && (nearEma || bias !== 'BEARISH')) {
      found.push({
        id: `wick-retrace-bull-${c.time}`,
        kind: 'RETRACING',
        direction: 'BULLISH',
        candleIndex: i,
        wickStart: bodyBottom,
        wickEnd: c.low,
        ratio: lowerRatio,
        label: 'RW↑',
        detail: `Retracing Wick (bullish): ${(lowerRatio * 100).toFixed(0)}% Ablehnungsdocht nach unten bei ${formatCompactPrice(c.low)}.`,
      });
    } else if (upperRatio >= profile.minWickRatio && bodyRatio <= 0.42 && (nearEma || bias !== 'BULLISH')) {
      found.push({
        id: `wick-retrace-bear-${c.time}`,
        kind: 'RETRACING',
        direction: 'BEARISH',
        candleIndex: i,
        wickStart: bodyTop,
        wickEnd: c.high,
        ratio: upperRatio,
        label: 'RW↓',
        detail: `Retracing Wick (bärisch): ${(upperRatio * 100).toFixed(0)}% Ablehnungsdocht nach oben bei ${formatCompactPrice(c.high)}.`,
      });
    } else if (
      isBullBar &&
      bodyRatio >= profile.minAdvancingBodyRatio &&
      upperRatio >= profile.minWickRatio * 0.68 &&
      range >= avgRange * profile.minImpulseAtrMult &&
      bias !== 'BEARISH'
    ) {
      // Advancing Wick: momentum candle leaving upper push wick in trend direction
      found.push({
        id: `wick-adv-bull-${c.time}`,
        kind: 'ADVANCING',
        direction: 'BULLISH',
        candleIndex: i,
        wickStart: bodyTop,
        wickEnd: c.high,
        ratio: upperRatio,
        label: 'AW↑',
        detail: `Advancing Wick (bullisch): Impuls mit ${(upperRatio * 100).toFixed(0)}% Vorstoßdocht bis ${formatCompactPrice(c.high)}.`,
      });
    } else if (
      !isBullBar &&
      bodyRatio >= profile.minAdvancingBodyRatio &&
      lowerRatio >= profile.minWickRatio * 0.68 &&
      range >= avgRange * profile.minImpulseAtrMult &&
      bias !== 'BULLISH'
    ) {
      found.push({
        id: `wick-adv-bear-${c.time}`,
        kind: 'ADVANCING',
        direction: 'BEARISH',
        candleIndex: i,
        wickStart: bodyBottom,
        wickEnd: c.low,
        ratio: lowerRatio,
        label: 'AW↓',
        detail: `Advancing Wick (bärisch): Abwärtsimpuls mit ${(lowerRatio * 100).toFixed(0)}% Docht bis ${formatCompactPrice(c.low)}.`,
      });
    }
  }

  return {
    setups: found.slice(-(compactMode ? 2 : 3)),
    totalCount: found.length,
  };
}

function detectRsiDivergences(
  pivots: ExtractedPivot[],
  profile: SensitivityProfile,
  compactMode: boolean
): { divergences: RsiDivergenceMarker[]; totalCount: number } {
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.rsi !== null);
  const lows = pivots.filter((p) => p.type === 'LOW' && p.rsi !== null);
  const found: RsiDivergenceMarker[] = [];

  for (let i = 1; i < highs.length; i++) {
    const a = highs[i - 1];
    const b = highs[i];
    if (b.visibleIndex - a.visibleIndex < 4 || b.visibleIndex - a.visibleIndex > 65) continue;
    const rsiA = a.rsi as number;
    const rsiB = b.rsi as number;
    const delta = rsiB - rsiA;

    if (b.price > a.price && rsiB <= rsiA - profile.minRsiDelta) {
      found.push({
        id: `rsi-reg-bear-${a.time}-${b.time}`,
        divergenceType: 'REGULAR',
        direction: 'BEARISH',
        pivotAIndex: a.visibleIndex,
        pivotAPrice: a.price,
        pivotARsi: rsiA,
        pivotBIndex: b.visibleIndex,
        pivotBPrice: b.price,
        pivotBRsi: rsiB,
        rsiDelta: delta,
        label: `RSI-DIV↓`,
        detail: `Reguläre bärische RSI-Divergenz: Preis höheres Hoch, RSI ${rsiA.toFixed(1)} → ${rsiB.toFixed(1)}.`,
      });
    } else if (b.price < a.price && rsiB >= rsiA + profile.minRsiDelta) {
      found.push({
        id: `rsi-hid-bear-${a.time}-${b.time}`,
        divergenceType: 'HIDDEN',
        direction: 'BEARISH',
        pivotAIndex: a.visibleIndex,
        pivotAPrice: a.price,
        pivotARsi: rsiA,
        pivotBIndex: b.visibleIndex,
        pivotBPrice: b.price,
        pivotBRsi: rsiB,
        rsiDelta: delta,
        label: `H-DIV↓`,
        detail: `Versteckte bärische Divergenz: Preis tieferes Hoch, RSI ${rsiA.toFixed(1)} → ${rsiB.toFixed(1)}.`,
      });
    }
  }

  for (let i = 1; i < lows.length; i++) {
    const a = lows[i - 1];
    const b = lows[i];
    if (b.visibleIndex - a.visibleIndex < 4 || b.visibleIndex - a.visibleIndex > 65) continue;
    const rsiA = a.rsi as number;
    const rsiB = b.rsi as number;
    const delta = rsiB - rsiA;

    if (b.price < a.price && rsiB >= rsiA + profile.minRsiDelta) {
      found.push({
        id: `rsi-reg-bull-${a.time}-${b.time}`,
        divergenceType: 'REGULAR',
        direction: 'BULLISH',
        pivotAIndex: a.visibleIndex,
        pivotAPrice: a.price,
        pivotARsi: rsiA,
        pivotBIndex: b.visibleIndex,
        pivotBPrice: b.price,
        pivotBRsi: rsiB,
        rsiDelta: delta,
        label: `RSI-DIV↑`,
        detail: `Reguläre bullische RSI-Divergenz: Preis tieferes Tief, RSI ${rsiA.toFixed(1)} → ${rsiB.toFixed(1)}.`,
      });
    } else if (b.price > a.price && rsiB <= rsiA - profile.minRsiDelta) {
      found.push({
        id: `rsi-hid-bull-${a.time}-${b.time}`,
        divergenceType: 'HIDDEN',
        direction: 'BULLISH',
        pivotAIndex: a.visibleIndex,
        pivotAPrice: a.price,
        pivotARsi: rsiA,
        pivotBIndex: b.visibleIndex,
        pivotBPrice: b.price,
        pivotBRsi: rsiB,
        rsiDelta: delta,
        label: `H-DIV↑`,
        detail: `Versteckte bullische Divergenz: Preis höheres Tief, RSI ${rsiA.toFixed(1)} → ${rsiB.toFixed(1)}.`,
      });
    }
  }

  found.sort((a, b) => a.pivotBIndex - b.pivotBIndex);
  return {
    divergences: found.slice(-(compactMode ? 1 : 2)),
    totalCount: found.length,
  };
}

function detectEmaBounces(
  candles: OHLCVCandle[],
  fastEma: number[],
  slowEma: number[],
  fastEmaPeriod: number,
  slowEmaPeriod: number,
  profile: SensitivityProfile,
  compactMode: boolean
): { bounces: EmaBounceMarker[]; totalCount: number } {
  const n = candles.length;
  const lastIdx = profile.allowLiveUnconfirmed ? n : n - 1;
  const found: EmaBounceMarker[] = [];

  for (let i = 3; i < lastIdx; i++) {
    const c = candles[i];
    const prev = candles[i - 1];
    if (!isValidCandle(c) || !isValidCandle(prev)) continue;

    const candidates: Array<{ val: number; period: number; kind: 'FAST' | 'SLOW' }> = [
      { val: slowEma[i], period: slowEmaPeriod, kind: 'SLOW' },
      { val: fastEma[i], period: fastEmaPeriod, kind: 'FAST' },
    ];

    const range = Math.max(c.high - c.low, c.close * 1e-6);

    for (const ema of candidates) {
      if (!Number.isFinite(ema.val) || ema.val <= 0) continue;
      const tol = ema.val * profile.emaTouchTolerancePct;

      // Bullish EMA bounce: prior close above EMA, wick dips to/through EMA, closes back above
      const dippedToEma = c.low <= ema.val + tol && c.low >= ema.val - range * 1.1;
      const closedBullish = c.close > ema.val && c.close >= c.open;
      const lowerWick = Math.min(c.open, c.close) - c.low;
      if (prev.close > ema.val && dippedToEma && closedBullish && lowerWick / range >= 0.25) {
        found.push({
          id: `ema-bounce-bull-${ema.kind}-${c.time}`,
          direction: 'BULLISH',
          candleIndex: i,
          bouncePrice: c.low,
          emaPeriod: ema.period,
          emaKind: ema.kind,
          label: `EMA${ema.period}+`,
          detail: `Bullischer Bounce an EMA ${ema.period} (${formatCompactPrice(ema.val)}): Test & Schlusskurs darüber.`,
        });
        break;
      }

      // Bearish EMA bounce: prior close below EMA, wick spikes to/through EMA, closes back below
      const spikedToEma = c.high >= ema.val - tol && c.high <= ema.val + range * 1.1;
      const closedBearish = c.close < ema.val && c.close <= c.open;
      const upperWick = c.high - Math.max(c.open, c.close);
      if (prev.close < ema.val && spikedToEma && closedBearish && upperWick / range >= 0.25) {
        found.push({
          id: `ema-bounce-bear-${ema.kind}-${c.time}`,
          direction: 'BEARISH',
          candleIndex: i,
          bouncePrice: c.high,
          emaPeriod: ema.period,
          emaKind: ema.kind,
          label: `EMA${ema.period}-`,
          detail: `Bärischer Bounce an EMA ${ema.period} (${formatCompactPrice(ema.val)}): Test & Schlusskurs darunter.`,
        });
        break;
      }
    }
  }

  // Keep only spaced bounces so adjacent bars don't double-label
  const spaced: EmaBounceMarker[] = [];
  for (const b of found) {
    if (spaced.length === 0 || b.candleIndex - spaced[spaced.length - 1].candleIndex >= 4) {
      spaced.push(b);
    } else {
      spaced[spaced.length - 1] = b;
    }
  }

  return {
    bounces: spaced.slice(-(compactMode ? 1 : 2)),
    totalCount: spaced.length,
  };
}

function detectChartPatterns(
  candles: OHLCVCandle[],
  pivots: ExtractedPivot[],
  profile: SensitivityProfile
): { patterns: ChartPatternMarker[]; totalCount: number } {
  const n = candles.length;
  const highs = pivots.filter((p) => p.type === 'HIGH');
  const lows = pivots.filter((p) => p.type === 'LOW');
  const candidates: ChartPatternMarker[] = [];

  // 1) Head & Shoulders (Bearish)
  if (highs.length >= 3) {
    for (let i = Math.max(2, highs.length - 6); i < highs.length; i++) {
      const ls = highs[i - 2];
      const head = highs[i - 1];
      const rs = highs[i];
      if (head.price <= ls.price || head.price <= rs.price) continue;
      const shoulderDiff = Math.abs(ls.price - rs.price) / head.price;
      if (shoulderDiff > profile.shoulderTolerancePct) continue;
      const leftLow = lows.find((l) => l.visibleIndex > ls.visibleIndex && l.visibleIndex < head.visibleIndex);
      const rightLow = lows.find((l) => l.visibleIndex > head.visibleIndex && l.visibleIndex < rs.visibleIndex);
      if (!leftLow || !rightLow) continue;
      const neckline = (leftLow.price + rightLow.price) / 2;
      const height = head.price - neckline;
      if (height <= head.price * 0.0025) continue;
      const confirmed = candles.slice(rs.visibleIndex + 1).some((c) => c.close < neckline);

      candidates.push({
        id: `pat-hs-${ls.time}-${head.time}-${rs.time}`,
        pattern: 'HEAD_SHOULDERS',
        direction: 'BEARISH',
        points: [
          { index: ls.visibleIndex, price: ls.price, role: 'LS' },
          { index: leftLow.visibleIndex, price: leftLow.price, role: 'NL' },
          { index: head.visibleIndex, price: head.price, role: 'KOPF' },
          { index: rightLow.visibleIndex, price: rightLow.price, role: 'NL' },
          { index: rs.visibleIndex, price: rs.price, role: 'RS' },
        ],
        necklinePrice: neckline,
        necklineStartIndex: leftLow.visibleIndex,
        necklineEndIndex: n - 1,
        targetPrice: neckline - height,
        confirmed,
        label: confirmed ? 'SKS↓' : 'SKS?↓',
        detail: `Schulter-Kopf-Schulter (${confirmed ? 'bestätigt' : 'in Bildung'}) · Nackenlinie ${formatCompactPrice(neckline)} · Ziel ${formatCompactPrice(neckline - height)}.`,
      });
    }
  }

  // 2) Inverse Head & Shoulders (Bullish)
  if (lows.length >= 3) {
    for (let i = Math.max(2, lows.length - 6); i < lows.length; i++) {
      const ls = lows[i - 2];
      const head = lows[i - 1];
      const rs = lows[i];
      if (head.price >= ls.price || head.price >= rs.price) continue;
      const shoulderDiff = Math.abs(ls.price - rs.price) / Math.max(ls.price, 1e-9);
      if (shoulderDiff > profile.shoulderTolerancePct) continue;
      const leftHigh = highs.find((h) => h.visibleIndex > ls.visibleIndex && h.visibleIndex < head.visibleIndex);
      const rightHigh = highs.find((h) => h.visibleIndex > head.visibleIndex && h.visibleIndex < rs.visibleIndex);
      if (!leftHigh || !rightHigh) continue;
      const neckline = (leftHigh.price + rightHigh.price) / 2;
      const height = neckline - head.price;
      if (height <= neckline * 0.0025) continue;
      const confirmed = candles.slice(rs.visibleIndex + 1).some((c) => c.close > neckline);

      candidates.push({
        id: `pat-ihs-${ls.time}-${head.time}-${rs.time}`,
        pattern: 'INV_HEAD_SHOULDERS',
        direction: 'BULLISH',
        points: [
          { index: ls.visibleIndex, price: ls.price, role: 'LS' },
          { index: leftHigh.visibleIndex, price: leftHigh.price, role: 'NL' },
          { index: head.visibleIndex, price: head.price, role: 'KOPF' },
          { index: rightHigh.visibleIndex, price: rightHigh.price, role: 'NL' },
          { index: rs.visibleIndex, price: rs.price, role: 'RS' },
        ],
        necklinePrice: neckline,
        necklineStartIndex: leftHigh.visibleIndex,
        necklineEndIndex: n - 1,
        targetPrice: neckline + height,
        confirmed,
        label: confirmed ? 'iSKS↑' : 'iSKS?↑',
        detail: `Inverses Schulter-Kopf-Schulter (${confirmed ? 'bestätigt' : 'in Bildung'}) · Nackenlinie ${formatCompactPrice(neckline)} · Ziel ${formatCompactPrice(neckline + height)}.`,
      });
    }
  }

  // 3) Double Top (Bearish)
  if (highs.length >= 2) {
    for (let i = Math.max(1, highs.length - 5); i < highs.length; i++) {
      const h1 = highs[i - 1];
      const h2 = highs[i];
      if (h2.visibleIndex - h1.visibleIndex < 5) continue;
      const diffPct = Math.abs(h1.price - h2.price) / Math.max(h1.price, h2.price, 1e-9);
      if (diffPct > profile.patternTolerancePct) continue;
      const midLow = lows
        .filter((l) => l.visibleIndex > h1.visibleIndex && l.visibleIndex < h2.visibleIndex)
        .sort((a, b) => a.price - b.price)[0];
      if (!midLow) continue;
      const topPrice = Math.max(h1.price, h2.price);
      const height = topPrice - midLow.price;
      if (height <= topPrice * 0.0025) continue;
      const confirmed = candles.slice(h2.visibleIndex + 1).some((c) => c.close < midLow.price);

      candidates.push({
        id: `pat-dt-${h1.time}-${h2.time}`,
        pattern: 'DOUBLE_TOP',
        direction: 'BEARISH',
        points: [
          { index: h1.visibleIndex, price: h1.price, role: 'T1' },
          { index: midLow.visibleIndex, price: midLow.price, role: 'NL' },
          { index: h2.visibleIndex, price: h2.price, role: 'T2' },
        ],
        necklinePrice: midLow.price,
        necklineStartIndex: midLow.visibleIndex,
        necklineEndIndex: n - 1,
        targetPrice: midLow.price - height,
        confirmed,
        label: confirmed ? 'DT↓' : 'DT?↓',
        detail: `Double Top (${confirmed ? 'Ausbruch' : 'in Bildung'}) · Nackenlinie ${formatCompactPrice(midLow.price)} · Ziel ${formatCompactPrice(midLow.price - height)}.`,
      });
    }
  }

  // 4) Double Bottom (Bullish)
  if (lows.length >= 2) {
    for (let i = Math.max(1, lows.length - 5); i < lows.length; i++) {
      const l1 = lows[i - 1];
      const l2 = lows[i];
      if (l2.visibleIndex - l1.visibleIndex < 5) continue;
      const diffPct = Math.abs(l1.price - l2.price) / Math.max(l1.price, l2.price, 1e-9);
      if (diffPct > profile.patternTolerancePct) continue;
      const midHigh = highs
        .filter((h) => h.visibleIndex > l1.visibleIndex && h.visibleIndex < l2.visibleIndex)
        .sort((a, b) => b.price - a.price)[0];
      if (!midHigh) continue;
      const bottomPrice = Math.min(l1.price, l2.price);
      const height = midHigh.price - bottomPrice;
      if (height <= midHigh.price * 0.0025) continue;
      const confirmed = candles.slice(l2.visibleIndex + 1).some((c) => c.close > midHigh.price);

      candidates.push({
        id: `pat-db-${l1.time}-${l2.time}`,
        pattern: 'DOUBLE_BOTTOM',
        direction: 'BULLISH',
        points: [
          { index: l1.visibleIndex, price: l1.price, role: 'B1' },
          { index: midHigh.visibleIndex, price: midHigh.price, role: 'NL' },
          { index: l2.visibleIndex, price: l2.price, role: 'B2' },
        ],
        necklinePrice: midHigh.price,
        necklineStartIndex: midHigh.visibleIndex,
        necklineEndIndex: n - 1,
        targetPrice: midHigh.price + height,
        confirmed,
        label: confirmed ? 'DB↑' : 'DB?↑',
        detail: `Double Bottom (${confirmed ? 'Ausbruch' : 'in Bildung'}) · Nackenlinie ${formatCompactPrice(midHigh.price)} · Ziel ${formatCompactPrice(midHigh.price + height)}.`,
      });
    }
  }

  // Pick single dominant (most recent; prefer confirmed & SKS on tie)
  candidates.sort((a, b) => {
    const aLast = a.points[a.points.length - 1].index;
    const bLast = b.points[b.points.length - 1].index;
    if (a.confirmed !== b.confirmed && Math.abs(aLast - bLast) <= 8) {
      return a.confirmed ? 1 : -1;
    }
    if (aLast !== bLast) return aLast - bLast;
    const aIsHs = a.pattern.includes('HEAD');
    const bIsHs = b.pattern.includes('HEAD');
    if (aIsHs !== bIsHs) return aIsHs ? 1 : -1;
    return 0;
  });

  return {
    patterns: candidates.slice(-1),
    totalCount: candidates.length,
  };
}

function detectFibonacciZones(
  pivots: ExtractedPivot[]
): FibonacciZoneSet | null {
  const highs = pivots.filter((p) => p.type === 'HIGH');
  const lows = pivots.filter((p) => p.type === 'LOW');
  if (highs.length === 0 || lows.length === 0) return null;

  const latestHigh = highs[highs.length - 1];
  const latestLow = lows[lows.length - 1];
  if (latestHigh.visibleIndex === latestLow.visibleIndex) return null;

  const isBullImpulse = latestLow.visibleIndex < latestHigh.visibleIndex;
  const start = isBullImpulse ? latestLow : latestHigh;
  const end = isBullImpulse ? latestHigh : latestLow;
  const span = Math.abs(end.price - start.price);
  if (span <= Math.max(end.price, start.price) * 0.002) return null;

  const retracementRatios = [0.382, 0.5, 0.618, 0.786];
  const extensionRatios = [1.272, 1.618];

  const levels: FibLevel[] = [];
  for (const r of retracementRatios) {
    const price = isBullImpulse ? end.price - span * r : end.price + span * r;
    levels.push({
      ratio: r,
      price,
      kind: 'RETRACEMENT',
      label: r === 0.5 ? '0.5 EQ' : `${r.toFixed(3)}`,
    });
  }
  for (const r of extensionRatios) {
    const price = isBullImpulse ? start.price + span * r : start.price - span * r;
    levels.push({
      ratio: r,
      price,
      kind: 'EXTENSION',
      label: `${r.toFixed(3)} EXT`,
    });
  }

  const r618 = levels.find((l) => l.ratio === 0.618)!.price;
  const r786 = levels.find((l) => l.ratio === 0.786)!.price;

  return {
    id: `fib-${isBullImpulse ? 'bull' : 'bear'}-${start.time}-${end.time}`,
    direction: isBullImpulse ? 'BULLISH' : 'BEARISH',
    anchorStartIndex: start.visibleIndex,
    anchorStartPrice: start.price,
    anchorEndIndex: end.visibleIndex,
    anchorEndPrice: end.price,
    oteLow: Math.min(r618, r786),
    oteHigh: Math.max(r618, r786),
    levels,
    detail: `Fib ${isBullImpulse ? 'Impuls↑' : 'Impuls↓'} · OTE ${formatCompactPrice(Math.min(r618, r786))}–${formatCompactPrice(Math.max(r618, r786))}`,
  };
}

export function formatCompactPrice(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (Math.abs(val) < 0.01) return val.toFixed(6);
  if (Math.abs(val) < 1) return val.toFixed(4);
  if (Math.abs(val) < 100) return val.toFixed(3);
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function computeInducementAnalysis(input: ComputeInducementInput): InducementAnalysisResult {
  const {
    visibleCandles,
    warmupCandles = [],
    fastEma,
    slowEma,
    fastEmaPeriod,
    slowEmaPeriod,
    sensitivity,
    compactMode = false,
  } = input;

  if (!visibleCandles || visibleCandles.length < MIN_REQUIRED_BARS) {
    return {
      hasEnoughData: false,
      bias: 'NEUTRAL',
      sensitivity,
      smcEvents: [],
      wickSetups: [],
      rsiDivergences: [],
      emaBounces: [],
      patterns: [],
      fibonacci: null,
      rawCounts: { smc: 0, wicks: 0, rsiEma: 0, patterns: 0, fib: 0 },
      latestHighlight: null,
    };
  }

  const profile = SENSITIVITY_PROFILES[sensitivity];
  const combinedCloses = [...warmupCandles.map((c) => c.close), ...visibleCandles.map((c) => c.close)];
  const fullRsi = computeWilderRsi(combinedCloses, 14);
  const visibleRsi = fullRsi.slice(warmupCandles.length);

  const avgRange = computeAvgRange(visibleCandles);
  const externalPivots = extractFractalPivots(visibleCandles, visibleRsi, profile.pivotWindow);
  const internalPivots = extractFractalPivots(visibleCandles, visibleRsi, profile.internalPivotWindow);

  const smc = detectSmcStructure(visibleCandles, externalPivots, internalPivots, profile, compactMode);
  const wicks = detectWickSetups(visibleCandles, fastEma, smc.bias, profile, avgRange, compactMode);
  const rsiDivs = detectRsiDivergences(externalPivots, profile, compactMode);
  const emaBounces = detectEmaBounces(
    visibleCandles,
    fastEma,
    slowEma,
    fastEmaPeriod,
    slowEmaPeriod,
    profile,
    compactMode
  );
  const patterns = detectChartPatterns(visibleCandles, externalPivots, profile);
  const fibonacci = detectFibonacciZones(externalPivots);

  const latestSmc = smc.events[smc.events.length - 1];
  const latestPattern = patterns.patterns[0];
  const latestHighlight = latestSmc
    ? `${latestSmc.label} ${formatCompactPrice(latestSmc.price)}`
    : latestPattern
      ? latestPattern.label
      : fibonacci
        ? `OTE ${formatCompactPrice(fibonacci.oteLow)}–${formatCompactPrice(fibonacci.oteHigh)}`
        : null;

  return {
    hasEnoughData: true,
    bias: smc.bias,
    sensitivity,
    smcEvents: smc.events,
    wickSetups: wicks.setups,
    rsiDivergences: rsiDivs.divergences,
    emaBounces: emaBounces.bounces,
    patterns: patterns.patterns,
    fibonacci,
    rawCounts: {
      smc: smc.events.length,
      wicks: wicks.setups.length,
      rsiEma: rsiDivs.divergences.length + emaBounces.bounces.length,
      patterns: patterns.patterns.length,
      fib: fibonacci ? fibonacci.levels.length : 0,
    },
    latestHighlight,
  };
}
