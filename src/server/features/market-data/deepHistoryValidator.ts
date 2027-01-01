import crypto from 'node:crypto';
import type { DataProviderId, OHLCVCandle, TimeframeId } from '../../../types/terminal.ts';
import {
  OPTIMIZER_CONTRACT_VERSION,
  type DatasetGapEntry,
  type InstrumentMarketType,
  type MarketDatasetManifest,
} from '../../../types/optimizerContracts.ts';

export const ALLOWED_TIMEFRAMES: Record<TimeframeId, { ms: number; binance: string; mexc: string }> = {
  '1m': { ms: 60_000, binance: '1m', mexc: '1m' },
  '5m': { ms: 300_000, binance: '5m', mexc: '5m' },
  '15m': { ms: 900_000, binance: '15m', mexc: '15m' },
  '1h': { ms: 3_600_000, binance: '1h', mexc: '60m' },
  '4h': { ms: 14_400_000, binance: '4h', mexc: '4h' },
  '1d': { ms: 86_400_000, binance: '1d', mexc: '1d' },
};

const ALLOWED_ENDPOINTS: ReadonlyArray<{ host: string; pathPrefix: string; provider: DataProviderId }> = [
  { host: 'data-api.binance.vision', pathPrefix: '/api/v3/klines', provider: 'BINANCE' },
  { host: 'api.mexc.com', pathPrefix: '/api/v3/klines', provider: 'MEXC' },
];

export type DeepHistoryErrorCode =
  | 'INVALID_PARAMS'
  | 'UNSUPPORTED_INSTRUMENT'
  | 'ALLOWLIST_VIOLATION'
  | 'CONFLICTING_DUPLICATE_CANDLE'
  | 'INVALID_CANDLE_DATA'
  | 'CURSOR_STALLED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'UPSTREAM_ERROR';

export class DeepHistoryError extends Error {
  readonly code: DeepHistoryErrorCode;
  readonly httpStatus: number;

  constructor(code: DeepHistoryErrorCode, message: string, httpStatus = 400) {
    super(message);
    this.name = 'DeepHistoryError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function isAllowedUpstreamUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_ENDPOINTS.some(
      (ep) => ep.host === parsed.hostname && parsed.pathname.startsWith(ep.pathPrefix)
    );
  } catch {
    return false;
  }
}

export function parseCanonicalInstrument(
  rawSymbol: string,
  explicitType?: InstrumentMarketType
): {
  requestedSymbol: string;
  base: string;
  quote: string;
  canonicalSymbol: string;
  instrumentType: InstrumentMarketType;
  exchangePair: string;
} {
  const cleaned = String(rawSymbol || '').trim().toUpperCase();
  if (!cleaned || !/^[A-Z0-9/_:.-]{3,32}$/.test(cleaned)) {
    throw new DeepHistoryError('INVALID_PARAMS', `Ungültiges Instrument: "${rawSymbol}".`, 400);
  }
  const looksPerp =
    explicitType === 'PERP' ||
    cleaned.includes('PERP') ||
    cleaned.includes(':USDT') ||
    cleaned.includes('-SWAP') ||
    cleaned.endsWith('.P');
  const instrumentType: InstrumentMarketType = looksPerp ? 'PERP' : 'SPOT';

  const stripped = cleaned
    .replace(/\.P$/i, '')
    .replace(/-PERP$/i, '')
    .replace(/PERP$/i, '')
    .replace(/-SWAP$/i, '')
    .replace(/:USDT$/i, '/USDT');

  let base = '';
  let quote = '';
  if (stripped.includes('/')) {
    [base, quote] = stripped.split('/');
  } else if (stripped.includes('-')) {
    [base, quote] = stripped.split('-');
  } else if (stripped.includes('_')) {
    [base, quote] = stripped.split('_');
  } else if (stripped.endsWith('USDT') && stripped.length > 4) {
    base = stripped.slice(0, -4);
    quote = 'USDT';
  } else if (stripped.endsWith('USD') && stripped.length > 3) {
    base = stripped.slice(0, -3);
    quote = 'USD';
  } else {
    throw new DeepHistoryError('UNSUPPORTED_INSTRUMENT', `Symbolformat nicht zuordenbar: ${cleaned}`, 422);
  }

  if (base === 'XBT') base = 'BTC';
  if (!base || !quote) {
    throw new DeepHistoryError('UNSUPPORTED_INSTRUMENT', `Unvollständiges Symbol: ${cleaned}`, 422);
  }
  const exchangeQuote = quote === 'USD' ? 'USDT' : quote;
  return {
    requestedSymbol: cleaned,
    base,
    quote,
    canonicalSymbol: `${base}/${quote}`,
    instrumentType,
    exchangePair: `${base}${exchangeQuote}`,
  };
}

export function computeCandlesHash(candles: OHLCVCandle[]): string {
  const hash = crypto.createHash('sha256');
  for (const c of candles) {
    hash.update(`${c.time},${c.open},${c.high},${c.low},${c.close},${c.volume};`);
  }
  return hash.digest('hex').slice(0, 24);
}

export function validateAndFinalizeCandles(
  rawCandles: OHLCVCandle[],
  timeframe: TimeframeId,
  nowMs: number
): { candles: OHLCVCandle[]; excludedOpenBars: number; gaps: DatasetGapEntry[] } {
  const tfMs = ALLOWED_TIMEFRAMES[timeframe].ms;
  const byTime = new Map<number, OHLCVCandle>();

  for (const c of rawCandles) {
    const validNums =
      Number.isFinite(c.time) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      Number.isFinite(c.volume);
    if (!validNums || c.open <= 0 || c.high <= 0 || c.low <= 0 || c.close <= 0 || c.volume < 0) {
      throw new DeepHistoryError('INVALID_CANDLE_DATA', `Ungültige OHLCV-Werte bei Zeitstempel ${c.time}.`, 422);
    }
    if (c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.low > c.high) {
      throw new DeepHistoryError('INVALID_CANDLE_DATA', `OHLC-Konsistenz verletzt bei Zeitstempel ${c.time}.`, 422);
    }
    const existing = byTime.get(c.time);
    if (existing) {
      const same =
        existing.open === c.open &&
        existing.high === c.high &&
        existing.low === c.low &&
        existing.close === c.close &&
        existing.volume === c.volume;
      if (!same) {
        throw new DeepHistoryError(
          'CONFLICTING_DUPLICATE_CANDLE',
          `Widersprüchliche Kerze bei Zeitstempel ${new Date(c.time).toISOString()}.`,
          422
        );
      }
      continue;
    }
    byTime.set(c.time, { ...c });
  }

  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  const closed: OHLCVCandle[] = [];
  let excludedOpenBars = 0;
  for (const c of sorted) {
    if (c.time + tfMs > nowMs) {
      excludedOpenBars++;
    } else {
      closed.push(c);
    }
  }

  const gaps: DatasetGapEntry[] = [];
  for (let i = 1; i < closed.length; i++) {
    const delta = closed[i].time - closed[i - 1].time;
    if (delta <= 0) {
      throw new DeepHistoryError('INVALID_CANDLE_DATA', 'Nicht streng aufsteigende Zeitstempel.', 422);
    }
    if (delta > tfMs) {
      const missingBars = Math.max(1, Math.round(delta / tfMs) - 1);
      gaps.push({
        fromTimeUtc: new Date(closed[i - 1].time).toISOString(),
        toTimeUtc: new Date(closed[i].time).toISOString(),
        missingBars,
      });
    }
  }

  return { candles: closed, excludedOpenBars, gaps };
}

export function validateImportedCsvCandles(
  candles: OHLCVCandle[],
  symbol: string,
  timeframe: TimeframeId,
  instrumentType: InstrumentMarketType = 'SPOT',
  nowMs = Date.now()
): { candles: OHLCVCandle[]; manifest: MarketDatasetManifest } {
  if (!ALLOWED_TIMEFRAMES[timeframe]) {
    throw new DeepHistoryError('INVALID_PARAMS', `Ungültiger Timeframe: ${timeframe}`, 400);
  }
  const inst = parseCanonicalInstrument(symbol, instrumentType);
  const finalized = validateAndFinalizeCandles(candles, timeframe, nowMs);
  if (finalized.candles.length === 0) {
    throw new DeepHistoryError('INVALID_CANDLE_DATA', 'CSV-Import enthält keine abgeschlossenen Kerzen.', 422);
  }
  const dataHash = computeCandlesHash(finalized.candles);
  return {
    candles: finalized.candles,
    manifest: {
      schemaVersion: OPTIMIZER_CONTRACT_VERSION,
      datasetId: `ds_csv_${dataHash.slice(0, 12)}`,
      dataHash,
      provider: 'USER_CSV',
      venue: 'USER_IMPORT',
      instrumentType: inst.instrumentType,
      canonicalSymbol: inst.canonicalSymbol,
      requestedSymbol: inst.requestedSymbol,
      quoteCurrency: inst.quote,
      timeframe,
      startTimeUtc: new Date(finalized.candles[0].time).toISOString(),
      endTimeUtc: new Date(finalized.candles[finalized.candles.length - 1].time).toISOString(),
      requestedBars: candles.length,
      closedBarsCount: finalized.candles.length,
      excludedOpenBars: finalized.excludedOpenBars,
      gaps: finalized.gaps,
      qualityStatus: 'USER_IMPORT',
      fetchedAtUtc: new Date(nowMs).toISOString(),
    },
  };
}
