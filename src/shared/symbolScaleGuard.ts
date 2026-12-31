/**
 * Shared Symbol-Isolation & Unit-Scale Guard for OMEGA NIO.
 * Prevents cross-symbol debate/news leakage (e.g. XAU/USD leaking into PEPEUSDT.P)
 * and enforces canonical 1000PEPE Perpetual scale consistency across all feeds and AI engines.
 */

export interface SymbolIdentity {
  raw: string;
  canonicalKey: string;
  baseAsset: string;
  quoteAsset: string;
  isPerp: boolean;
  unitMultiplier: number;
}

/**
 * Instruments whose canonical quote is denominated per 1,000 base tokens (e.g. Bybit 1000PEPEUSDT).
 */
const THOUSAND_UNIT_PERP_BASES = new Set(['PEPE']);

/**
 * Threshold below which a PEPE price is unambiguously 1x-spot quoted (~0.000003–0.00005)
 * rather than 1000PEPE-perpetual quoted (~0.003–0.05).
 */
const PEPE_1X_SPOT_PRICE_CEILING = 0.0005;

export function extractSymbolIdentity(rawSymbol: string): SymbolIdentity {
  const raw = String(rawSymbol || '').trim().toUpperCase();
  if (!raw) {
    return {
      raw: '',
      canonicalKey: '',
      baseAsset: '',
      quoteAsset: '',
      isPerp: false,
      unitMultiplier: 1,
    };
  }

  const isPerp =
    raw.endsWith('.P') ||
    raw.includes(':USDT') ||
    raw.includes(':USD') ||
    raw.includes('-PERP') ||
    raw.includes('_PERP');

  let cleaned = raw
    .replace(/\.P$/i, '')
    .replace(/:USDT$/i, '')
    .replace(/:USD$/i, '')
    .replace(/-PERP$/i, '')
    .replace(/_PERP$/i, '');

  // Strip leading 1000 prefix for canonical base extraction (e.g. 1000PEPEUSDT -> PEPE)
  const had1000Prefix = /^1000[A-Z]/.test(cleaned);
  if (had1000Prefix) {
    cleaned = cleaned.slice(4);
  }

  let baseAsset = cleaned;
  let quoteAsset = 'USD';

  if (cleaned.includes('/')) {
    const parts = cleaned.split('/');
    baseAsset = parts[0] || '';
    quoteAsset = parts[1] || 'USD';
  } else if (cleaned.includes('_')) {
    const parts = cleaned.split('_');
    baseAsset = parts[0] || '';
    quoteAsset = parts[1] || 'USDT';
  } else if (cleaned.includes('-')) {
    const parts = cleaned.split('-');
    baseAsset = parts[0] || '';
    quoteAsset = parts[1] || 'USD';
  } else {
    const knownQuotes = ['USDT', 'USDC', 'WETH', 'USD', 'BTC', 'ETH', 'SOL', 'BNB', 'EUR'];
    for (const q of knownQuotes) {
      if (cleaned.length > q.length && cleaned.endsWith(q)) {
        baseAsset = cleaned.slice(0, -q.length);
        quoteAsset = q;
        break;
      }
    }
  }

  if (baseAsset === 'XBT' || baseAsset === 'XXBT') baseAsset = 'BTC';
  if (baseAsset === 'XETH') baseAsset = 'ETH';

  const unitMultiplier =
    (isPerp || had1000Prefix) && THOUSAND_UNIT_PERP_BASES.has(baseAsset) ? 1000 : 1;

  // Canonical identity key distinguishes Perp vs Spot AND Quote asset (so BONK/SOL != SOL/USD and PEPEUSDT.P != PEPE/WETH)
  const canonicalKey = isPerp
    ? `${baseAsset}:${quoteAsset}:PERP${unitMultiplier > 1 ? `:${unitMultiplier}X` : ''}`
    : `${baseAsset}:${quoteAsset}:SPOT`;

  return {
    raw,
    canonicalKey,
    baseAsset,
    quoteAsset,
    isPerp,
    unitMultiplier,
  };
}

/**
 * Strict symbol match for debates, ML samples, and broadcast context.
 * Distinguishes:
 *  - PEPEUSDT.P (1000x Perp) vs PEPE/WETH (Spot DEX) vs XAU/USD
 *  - BONK/SOL vs SOL/USD
 *  - Allows BTC/USD <-> BTC/USDT spot equivalence only when both are non-DEX USD/USDT spots of the same base and unitMultiplier.
 */
export function isExactSymbolMatch(symbolA: string, symbolB: string): boolean {
  const a = extractSymbolIdentity(symbolA);
  const b = extractSymbolIdentity(symbolB);
  if (!a.baseAsset || !b.baseAsset) return false;
  if (a.canonicalKey === b.canonicalKey) return true;
  if (a.baseAsset !== b.baseAsset) return false;
  if (a.isPerp !== b.isPerp) return false;
  if (a.unitMultiplier !== b.unitMultiplier) return false;

  const isUsdQuote = (q: string) => q === 'USD' || q === 'USDT' || q === 'USDC';
  return isUsdQuote(a.quoteAsset) && isUsdQuote(b.quoteAsset);
}

/**
 * Checks whether a news item or signal actually references the target symbol's base asset
 * using whole-token boundary matching (never falling back to an unrelated asset like XAU/USD).
 */
export function matchesNewsForSymbol(
  targetSymbol: string,
  newsSymbol: string | undefined,
  headline: string | undefined
): boolean {
  const target = extractSymbolIdentity(targetSymbol);
  if (!target.baseAsset) return false;

  if (newsSymbol) {
    const newsId = extractSymbolIdentity(newsSymbol);
    if (newsId.baseAsset && newsId.baseAsset === target.baseAsset) {
      return true;
    }
  }

  const text = String(headline || '').toUpperCase();
  if (!text) return false;

  const escapedBase = target.baseAsset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordRegex = new RegExp(`(?:^|[^A-Z0-9])(?:\\$)?(?:1000)?${escapedBase}(?:$|[^A-Z0-9])`, 'i');
  if (wordRegex.test(text)) return true;

  // Common human names for specific non-ticker headlines
  if (target.baseAsset === 'BTC' && /\bBITCOIN\b/i.test(text)) return true;
  if (target.baseAsset === 'ETH' && /\bETHEREUM\b/i.test(text)) return true;
  if (target.baseAsset === 'SOL' && /\bSOLANA\b/i.test(text)) return true;
  if (target.baseAsset === 'XAU' && /\bGOLD\b/i.test(text)) return true;
  if (target.baseAsset === 'NVDA' && /\bNVIDIA\b/i.test(text)) return true;
  if (target.baseAsset === 'AAPL' && /\bAPPLE\b/i.test(text)) return true;

  return false;
}

export function isThousandUnitPerp(rawSymbol: string): boolean {
  return extractSymbolIdentity(rawSymbol).unitMultiplier === 1000;
}

/**
 * Normalizes a single price onto the canonical scale of `rawSymbol`.
 * For PEPEUSDT.P (1000PEPE Perpetual), any 1x-spot quote (< 0.0005) is deterministically
 * scaled by × 1000 to prevent 1000x basis-price vs band collisions.
 */
export function normalizePriceForSymbolScale(rawSymbol: string, price: number): number {
  if (!Number.isFinite(price) || price <= 0) return price;
  const id = extractSymbolIdentity(rawSymbol);
  if (id.unitMultiplier === 1000 && id.baseAsset === 'PEPE' && price < PEPE_1X_SPOT_PRICE_CEILING) {
    return Number((price * 1000).toPrecision(10));
  }
  return price;
}

export interface ScalableCandleLike {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Normalizes an OHLCV series onto the canonical unit scale of `rawSymbol`.
 * If a 1x-spot provider (MEXC/Binance/Pionex Spot) serves candles for `PEPEUSDT.P` (1000PEPE),
 * OHLC prices are multiplied by 1000 and volumes divided by 1000 so every provider returns
 * identical 1000PEPE Perpetual scale.
 */
export function normalizeCandlesForSymbolScale<T extends ScalableCandleLike>(
  rawSymbol: string,
  candles: T[]
): { candles: T[]; scaleFactorApplied: number } {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { candles, scaleFactorApplied: 1 };
  }
  const id = extractSymbolIdentity(rawSymbol);
  if (id.unitMultiplier !== 1000 || id.baseAsset !== 'PEPE') {
    return { candles, scaleFactorApplied: 1 };
  }

  const lastClose = candles[candles.length - 1]?.close ?? 0;
  if (!Number.isFinite(lastClose) || lastClose <= 0 || lastClose >= PEPE_1X_SPOT_PRICE_CEILING) {
    return { candles, scaleFactorApplied: 1 };
  }

  const scaled = candles.map((c) => ({
    ...c,
    open: Number((c.open * 1000).toPrecision(10)),
    high: Number((c.high * 1000).toPrecision(10)),
    low: Number((c.low * 1000).toPrecision(10)),
    close: Number((c.close * 1000).toPrecision(10)),
    volume: Number((c.volume / 1000).toPrecision(10)),
  }));

  return { candles: scaled, scaleFactorApplied: 1000 };
}

/**
 * Selects a scale-consistent anchor price:
 *  - Prioritizes the observed live candle close so anchorPrice is ALWAYS on the exact same
 *    scale as quantum bands, inducement levels, ATR, and targets.
 *  - Accepts an external ticker price only when it is finite, positive, normalized for the
 *    symbol's scale, and within `maxDeviationRatio` (default ±15%) of the candle close.
 */
export function selectScaleConsistentAnchorPrice(params: {
  symbol: string;
  candleClose: number | undefined;
  externalTickerPrice: number | undefined;
  maxDeviationRatio?: number;
}): {
  anchorPrice: number;
  source: 'CANDLE_CLOSE' | 'EXTERNAL_TICKER_VALIDATED' | 'EXTERNAL_TICKER_ONLY';
  rejectedExternalPrice: number | null;
} {
  const maxDev = params.maxDeviationRatio ?? 0.15;
  const rawCandle =
    typeof params.candleClose === 'number' && Number.isFinite(params.candleClose) && params.candleClose > 0
      ? normalizePriceForSymbolScale(params.symbol, params.candleClose)
      : 0;
  const rawExt =
    typeof params.externalTickerPrice === 'number' &&
    Number.isFinite(params.externalTickerPrice) &&
    params.externalTickerPrice > 0
      ? normalizePriceForSymbolScale(params.symbol, params.externalTickerPrice)
      : 0;

  if (rawCandle > 0) {
    if (rawExt > 0) {
      const dev = Math.abs(rawExt - rawCandle) / rawCandle;
      if (dev <= maxDev) {
        return {
          anchorPrice: rawExt,
          source: 'EXTERNAL_TICKER_VALIDATED',
          rejectedExternalPrice: null,
        };
      }
      return {
        anchorPrice: rawCandle,
        source: 'CANDLE_CLOSE',
        rejectedExternalPrice: params.externalTickerPrice ?? null,
      };
    }
    return {
      anchorPrice: rawCandle,
      source: 'CANDLE_CLOSE',
      rejectedExternalPrice: null,
    };
  }

  return {
    anchorPrice: rawExt,
    source: 'EXTERNAL_TICKER_ONLY',
    rejectedExternalPrice: null,
  };
}

/**
 * Adaptive decimal precision so sub-cent coins (e.g. 0.003886 or 0.0000384)
 * are never truncated to `0.00` or `0.0000` in AI prompts or UI fallbacks.
 */
export function getAdaptivePriceDecimals(price: number): number {
  const abs = Math.abs(price);
  if (!Number.isFinite(abs) || abs === 0) return 4;
  if (abs >= 100) return 2;
  if (abs >= 1) return 4;
  if (abs >= 0.001) return 6;
  return 8;
}

export function roundAdaptivePrice(price: number): number {
  if (!Number.isFinite(price)) return 0;
  const decimals = getAdaptivePriceDecimals(price);
  return Number(price.toFixed(decimals));
}

export function formatAdaptivePrice(price: number): string {
  if (!Number.isFinite(price)) return '0';
  return price.toFixed(getAdaptivePriceDecimals(price));
}

export interface TensorConsistencyCheckResult {
  consistent: boolean;
  issues: string[];
  sanitizedDebateDropped: boolean;
}

/**
 * Pre-AI consistency gate ensuring that anchorPrice, equilibrium/bands, targets, and
 * attached Bull/Bear/Judge debate all belong to the exact same symbol and price scale.
 */
export function checkPredictionTensorConsistency(params: {
  symbol: string;
  anchorPrice: number;
  equilibriumPrice: number;
  invalidationPrice: number;
  debateSymbol: string | null;
}): TensorConsistencyCheckResult {
  const issues: string[] = [];
  let sanitizedDebateDropped = false;

  if (!Number.isFinite(params.anchorPrice) || params.anchorPrice <= 0) {
    issues.push('Basispreis ist ungültig oder <= 0.');
  } else {
    if (Number.isFinite(params.equilibriumPrice) && params.equilibriumPrice > 0) {
      const eqDev = Math.abs(params.anchorPrice - params.equilibriumPrice) / params.equilibriumPrice;
      if (eqDev > 0.25) {
        issues.push(
          `Skalenkonflikt erkannt: Basispreis ${formatAdaptivePrice(params.anchorPrice)} weicht ${(eqDev * 100).toFixed(1)}% vom Band-Equilibrium ${formatAdaptivePrice(params.equilibriumPrice)} ab.`
        );
      }
    }
    if (Number.isFinite(params.invalidationPrice) && params.invalidationPrice > 0) {
      const invDev = Math.abs(params.anchorPrice - params.invalidationPrice) / params.anchorPrice;
      if (invDev > 0.35) {
        issues.push(
          `Skalenkonflikt erkannt: Invalidation ${formatAdaptivePrice(params.invalidationPrice)} weicht ${(invDev * 100).toFixed(1)}% vom Basispreis ${formatAdaptivePrice(params.anchorPrice)} ab.`
        );
      }
    }
  }

  if (params.debateSymbol && !isExactSymbolMatch(params.symbol, params.debateSymbol)) {
    sanitizedDebateDropped = true;
    issues.push(
      `Fremde Debatte (${params.debateSymbol}) für ${params.symbol} wurde vom Symbol-Guard verworfen.`
    );
  }

  return {
    consistent: issues.length === 0,
    issues,
    sanitizedDebateDropped,
  };
}
