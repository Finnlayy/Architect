export type LiveAnkerHostProfile = 'TERMINAL' | 'LIVESTREAM' | 'BACKTEST';
export type LiveAnkerHorizonMinutes = 1 | 3 | 5 | 10 | 15;
export type LiveAnkerSizeMode = 'full' | 'mini';

export const LIVE_ANKER_HORIZONS: readonly LiveAnkerHorizonMinutes[] = [1, 3, 5, 10, 15];
export const LIVE_ANKER_VISIBLE_CANDLES = 20;
export const LIVE_ANKER_ZOOM_STEPS: readonly number[] = [
  5, 7, 10, 13, 16, 20, 25, 30, 40, 50, 65, 80, 100, 130, 165, 200, 240,
];
export const LIVE_ANKER_WARMUP_TARGET = 250;
export const LIVE_ANKER_MIN_WARMUP_BARS = 35;
export const LIVE_ANKER_ALGORITHM_VERSION = 'la-quant-v2.0.0';
export const ONE_MINUTE_MS = 60_000;

export const LIVE_ANKER_FEATURE_FLAGS = Object.freeze({
  liveAnkerEnabled: true,
  liveAnkerSharedHub: true,
  liveAnkerRange: true,
  liveAnkerCalibratedOdds: false, // Locked until walk-forward/OOS calibration exists
});

export type CanonicalMarketKey = Readonly<{
  venue: string;
  instrumentId: string;
  timeframe: '1m';
  priceType: 'trade' | 'mark' | 'index';
  barType: 'OHLC';
}>;

export type CanonicalOrigin = 'observed' | 'synthetic';
export type HealthOrigin = 'observed' | 'synthetic' | 'mixed' | 'unknown';
export type HealthSourceTier = 'primary' | 'fallback';
export type HealthTransport = 'stream' | 'poll';
export type HealthConnection =
  | 'connecting'
  | 'synced'
  | 'reconnecting'
  | 'resyncing'
  | 'offline'
  | 'error';
export type HealthFreshness = 'fresh' | 'delayed' | 'stale' | 'unknown';

export type CanonicalCandle = Readonly<{
  openTimeMs: number;
  closeTimeMsExclusive: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
  isFinal: boolean;
  revision: number;
  sourceId: string;
  origin: CanonicalOrigin;
}>;

export type DataHealth = Readonly<{
  transport: HealthTransport;
  origin: HealthOrigin;
  sourceTier: HealthSourceTier;
  connection: HealthConnection;
  freshness: HealthFreshness;
  feedAgeMs: number | null;
  priceAgeMs: number | null;
  lastSeq: number | null;
  streamEpoch: string | null;
  providerId: string | null;
  gapCount: number;
  rejectedCount: number;
  cacheHit: boolean;
  lastError: string | null;
  lastServerTimeMs: number | null;
  serverClockOffsetMs: number;
  clockApprox: boolean;
  lastUpdatedAtClientMs: number | null;
}>;

export type RegimeKind = 'TREND_UP' | 'TREND_DOWN' | 'RANGE' | 'VOLATILE' | 'UNKNOWN';

export type BiasFactor = Readonly<{
  id: 'ema_slope' | 'rsi_momentum' | 'vwap_dist' | 'body_pressure' | 'l2_imbalance';
  label: string;
  rawValue: number | null;
  normalized: number | null; // clipped [-1, +1]
  weight: number;
  contribution: number | null;
  sourceNote: string;
}>;

export type RangeCone = Readonly<{
  mode: 'HEURISTIC';
  horizonMinutes: LiveAnkerHorizonMinutes;
  anchorTimeMs: number;
  anchorPrice: number;
  atrValue: number;
  atrPct: number;
  kMultiplier: number;
  upper: readonly number[]; // one value per minute for 15 minutes (index 0 = P0)
  mid: readonly number[]; // expected path: P0 shifted within the band by the directional bias
  lower: readonly number[];
  upperFinal: number;
  lowerFinal: number;
  upperFinalPct: number;
  lowerFinalPct: number;
  midFinalPct: number; // expected move at the chosen horizon
}>;

export type DirectionalBias = Readonly<{
  mode: 'UNCALIBRATED_BIAS';
  score: number; // [-1.00, +1.00]
  label: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
  activeWeightRatio: number; // ratio of valid weights vs total possible weights
  factors: readonly BiasFactor[];
}>;

export type QuantBlockReason =
  | 'NONE'
  | 'SYNTHETIC_ORIGIN'
  | 'MIXED_ORIGIN'
  | 'NOT_READY'
  | 'WARMING_UP'
  | 'DATA_STALE'
  | 'DATA_DELAYED'
  | 'RESYNCING'
  | 'INVALID_CANDLES';

export type QuantReadModel = Readonly<{
  algorithmVersion: string;
  mode: 'final' | 'preview';
  asOfMs: number | null;
  inputRevision: number;
  generationId: number;
  warmupClosedCount: number;
  warmupTargetCount: number;
  warmupReady: boolean;
  blockedReason: QuantBlockReason;
  lastPrice: number | null;
  lastCandleOpen: number | null;
  prevClose: number | null;
  openToLiveDelta: number | null;
  openToLiveDeltaPct: number | null;
  prevCloseDelta: number | null;
  prevCloseDeltaPct: number | null;
  wickPressure: number | null; // [-1, +1], upper vs lower rejection
  bodyRatio: number | null; // [0, 1]
  relativeVolume: number | null; // provisional when intrabar
  relativeVolumeProvisional: boolean;
  atr14: number | null;
  atrPct: number | null;
  emaFast: number | null;
  emaSlow: number | null;
  rsi14: number | null;
  vwapApprox: number | null;
  regime: RegimeKind;
  cone: RangeCone | null;
  bias: DirectionalBias | null;
  gapIndices: readonly number[]; // indices in visible 20 candles after a >1m gap
}>;

export type HubPriceSlice = Readonly<{
  lastPrice: number | null;
  priceTimeMs: number | null;
  openPrice: number | null;
  prevClose: number | null;
  openToLiveDelta: number | null;
  openToLiveDeltaPct: number | null;
  prevCloseDelta: number | null;
  prevCloseDeltaPct: number | null;
  sourceId: string | null;
  origin: HealthOrigin;
}>;

export type MarketHubSnapshot = Readonly<{
  keyString: string;
  key: CanonicalMarketKey;
  generationId: number;
  candles: readonly CanonicalCandle[];
  health: DataHealth;
  price: HubPriceSlice;
  quant: QuantReadModel;
  horizonMinutes: LiveAnkerHorizonMinutes;
  subscribers: number;
}>;

export interface LiveAnkerPreferencesV2 {
  version: 2;
  enabledByProfile: Record<LiveAnkerHostProfile, boolean>;
  horizon: LiveAnkerHorizonMinutes;
  sizeMode: LiveAnkerSizeMode;
  visibleCandles: number;
  showFactorDetails: boolean;
  showHealthInspector: boolean;
}

export function buildCanonicalKey(
  symbol: string,
  venueHint: string = 'CASCADE',
  priceType: 'trade' | 'mark' | 'index' = 'trade'
): CanonicalMarketKey {
  return Object.freeze({
    venue: (venueHint || 'CASCADE').toUpperCase(),
    instrumentId: symbol.trim().toUpperCase(),
    timeframe: '1m' as const,
    priceType,
    barType: 'OHLC' as const,
  });
}

export function serializeMarketKey(key: CanonicalMarketKey): string {
  return `${key.venue}|${key.instrumentId}|${key.timeframe}|${key.priceType}|${key.barType}`;
}

export function validateRawCandle(
  raw: Record<string, unknown>,
  fallbackOrigin: CanonicalOrigin,
  fallbackSourceId: string,
  serverTimeMs: number,
  revision: number
): CanonicalCandle | null {
  const openTimeMs = Number(raw.openTimeMs ?? raw.time);
  const open = Number(raw.open);
  const high = Number(raw.high);
  const low = Number(raw.low);
  const close = Number(raw.close);
  if (
    !Number.isFinite(openTimeMs) ||
    openTimeMs <= 0 ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close) ||
    open <= 0 ||
    high <= 0 ||
    low <= 0 ||
    close <= 0
  ) {
    return null;
  }

  const maxOC = Math.max(open, close);
  const minOC = Math.min(open, close);
  if (high + 1e-12 < maxOC || low - 1e-12 > minOC || high < low) {
    return null;
  }

  const rawVol = raw.volume;
  let volume: number | null = null;
  if (rawVol !== null && rawVol !== undefined && rawVol !== '') {
    const parsedVol = Number(rawVol);
    if (Number.isFinite(parsedVol) && parsedVol >= 0) {
      volume = parsedVol;
    }
  }

  const closeTimeMsExclusive =
    Number.isFinite(Number(raw.closeTimeMsExclusive)) &&
    Number(raw.closeTimeMsExclusive) > openTimeMs
      ? Number(raw.closeTimeMsExclusive)
      : openTimeMs + ONE_MINUTE_MS;

  const isFinal =
    typeof raw.isFinal === 'boolean'
      ? raw.isFinal
      : closeTimeMsExclusive <= serverTimeMs;

  const origin: CanonicalOrigin =
    raw.origin === 'synthetic' || raw.origin === 'observed'
      ? raw.origin
      : fallbackOrigin;

  const sourceId =
    typeof raw.sourceId === 'string' && raw.sourceId.trim().length > 0
      ? raw.sourceId
      : fallbackSourceId;

  return Object.freeze({
    openTimeMs,
    closeTimeMsExclusive,
    open,
    high,
    low,
    close,
    volume,
    isFinal,
    revision,
    sourceId,
    origin,
  });
}

export function formatLiveAnkerPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (abs === 0) return '0.00';
  if (abs >= 10_000) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 100) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 1) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  }
  if (abs >= 0.01) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 5 });
  }
  return price.toLocaleString('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 7 });
}

export function formatLiveAnkerDelta(delta: number | null | undefined, refPrice: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return '—';
  const sign = delta > 0 ? '+' : delta < 0 ? '-' : '';
  const abs = Math.abs(delta);
  const refAbs = Math.abs(refPrice ?? abs);
  let decimals = 2;
  if (refAbs > 0 && refAbs < 0.01) decimals = 6;
  else if (refAbs > 0 && refAbs < 1) decimals = 5;
  else if (refAbs > 0 && refAbs < 10) decimals = 4;
  return `${sign}${abs.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatCountdownMmSs(remainingMs: number | null): string {
  if (remainingMs === null || !Number.isFinite(remainingMs)) return '--:--';
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
