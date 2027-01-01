import crypto from 'node:crypto';
import type {
  PionexMarketType,
  PionexOrderIntent,
  PionexOrderValidationResult,
  PionexPositionSide,
  PionexSymbolRules,
} from '../../../types/pionexExecution.ts';

const UNSUPPORTED_NON_CRYPTO_SYMBOLS = new Set([
  'AAPL',
  'NVDA',
  'MSFT',
  'TSLA',
  'SPY',
  'QQQ',
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'XAUUSD',
  'US500',
  'NAS100',
  'GER40',
]);

/**
 * Normalizes any app symbol (BTC/USD, BTC/USDT, BTCUSDT.P, BTC_USDT_PERP, ETH-USD)
 * into a Pionex symbol matching the requested marketType (SPOT -> BASE_USDT, PERP -> BASE_USDT_PERP).
 */
export function resolvePionexTradeSymbol(
  rawSymbol: string,
  marketType: PionexMarketType
): { ok: true; pionexSymbol: string; baseAsset: string } | { ok: false; error: string } {
  const cleaned = String(rawSymbol || '').trim().toUpperCase();
  if (!cleaned) {
    return { ok: false, error: 'Symbol fehlt.' };
  }

  const compact = cleaned.replace(/[/\-:\s]/g, '');
  if (UNSUPPORTED_NON_CRYPTO_SYMBOLS.has(compact)) {
    return {
      ok: false,
      error: `Instrument "${rawSymbol}" wird auf Pionex Spot/Perp nicht gehandelt (Aktien/FX/Indizes sind nicht verfügbar).`,
    };
  }

  let base = cleaned
    .replace(/_USDT_PERP$/i, '')
    .replace(/USDT\.P$/i, '')
    .replace(/\/USDT$/i, '')
    .replace(/\/USD$/i, '')
    .replace(/_USDT$/i, '')
    .replace(/_USD$/i, '')
    .replace(/-USDT$/i, '')
    .replace(/-USD$/i, '')
    .replace(/USDT$/i, '')
    .replace(/USD$/i, '');

  if (base === 'XBT') base = 'BTC';
  base = base.replace(/[^A-Z0-9]/g, '');
  if (!base || base.length > 16 || UNSUPPORTED_NON_CRYPTO_SYMBOLS.has(base)) {
    return {
      ok: false,
      error: `Ungültiges oder nicht unterstütztes Pionex-Symbol: "${rawSymbol}".`,
    };
  }

  const pionexSymbol = marketType === 'PERP' ? `${base}_USDT_PERP` : `${base}_USDT`;
  return { ok: true, pionexSymbol, baseAsset: base };
}

/**
 * Deterministic floor rounding to `precision` decimal places using string/numeric scaling
 * so orders never overshoot available balance or precision rules.
 */
export function floorDecimalString(value: number, precision: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const p = Math.max(0, Math.min(10, Math.floor(precision)));
  const factor = Math.pow(10, p);
  const floored = Math.floor(value * factor + 1e-12) / factor;
  if (p === 0) return String(Math.floor(floored));
  return floored.toFixed(p).replace(/\.?0+$/, (m) => (m.startsWith('.') ? '' : m));
}

export function buildDeterministicClientOrderId(prefix: string, seed?: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'OMEGA';
  const suffix = seed
    ? crypto.createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 24)
    : `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}`;
  return `${cleanPrefix}-${suffix}`.slice(0, 64);
}

export function buildFallbackSymbolRules(
  pionexSymbol: string,
  marketType: PionexMarketType,
  baseAsset: string
): PionexSymbolRules {
  const isLowPriceMeme = baseAsset === 'PEPE' || baseAsset === 'BONK' || baseAsset === 'SHIB';
  return {
    symbol: pionexSymbol,
    marketType,
    baseCurrency: baseAsset,
    quoteCurrency: 'USDT',
    basePrecision: isLowPriceMeme ? 0 : 4,
    quotePrecision: isLowPriceMeme ? 8 : 2,
    minTradeSize: isLowPriceMeme ? '1000' : '0.0001',
    minAmount: marketType === 'PERP' ? '5' : '10',
    enable: true,
    fetchedAtUtc: new Date().toISOString(),
    source: 'FALLBACK_ESTIMATE',
  };
}

export function validateAndBuildPionexOrder(params: {
  intent: PionexOrderIntent;
  liveRules: PionexSymbolRules | null;
  referencePrice?: number | null;
  maxOrderNotionalUsd: number;
}): PionexOrderValidationResult {
  const { intent, maxOrderNotionalUsd } = params;
  const errors: string[] = [];
  const warnings: string[] = [];

  const marketType: PionexMarketType = intent.marketType === 'PERP' ? 'PERP' : 'SPOT';
  const side = intent.side === 'SELL' ? 'SELL' : 'BUY';
  const type = intent.type === 'LIMIT' ? 'LIMIT' : 'MARKET';

  const resolved = resolvePionexTradeSymbol(intent.symbol, marketType);
  const pionexSymbol = 'error' in resolved ? String(intent.symbol || '').toUpperCase() : resolved.pionexSymbol;
  if ('error' in resolved) {
    errors.push(resolved.error);
  }

  const rules: PionexSymbolRules | null = params.liveRules
    ? params.liveRules
    : 'error' in resolved
      ? null
      : buildFallbackSymbolRules(resolved.pionexSymbol, marketType, resolved.baseAsset);

  if (rules && rules.source === 'FALLBACK_ESTIMATE') {
    warnings.push(
      'Pionex-Symbolregeln konnten gerade nicht live abgerufen werden — konservative Schätzpräzision aktiv (für Live-Order wird Live-Symbolregel empfohlen).'
    );
  }
  if (rules && !rules.enable) {
    errors.push(`Handel für ${pionexSymbol} ist laut Pionex aktuell deaktiviert.`);
  }

  const quotePrecision = rules?.quotePrecision ?? 2;
  const basePrecision = rules?.basePrecision ?? 4;
  const minTradeSize = Number(rules?.minTradeSize ?? 0.0001);
  const minAmount = Number(rules?.minAmount ?? 10);

  const explicitPrice = intent.price !== undefined ? Number(intent.price) : NaN;
  const refPrice =
    Number.isFinite(explicitPrice) && explicitPrice > 0
      ? explicitPrice
      : params.referencePrice && Number.isFinite(params.referencePrice) && params.referencePrice > 0
        ? params.referencePrice
        : null;

  let roundedPrice: string | null = null;
  if (type === 'LIMIT') {
    if (!Number.isFinite(explicitPrice) || explicitPrice <= 0) {
      errors.push('Für eine LIMIT-Order muss ein gültiger Limit-Preis (> 0) angegeben werden.');
    } else {
      roundedPrice = floorDecimalString(explicitPrice, quotePrecision);
      if (Number(roundedPrice) <= 0) {
        errors.push('Limit-Preis fällt nach Pionex-Tick-Rundung auf 0.');
      }
    }
  }

  const explicitSize = intent.size !== undefined && intent.size !== '' ? Number(intent.size) : NaN;
  const notionalUsdInput =
    intent.notionalUsd !== undefined && Number.isFinite(intent.notionalUsd)
      ? Number(intent.notionalUsd)
      : NaN;

  let roundedSize: string | null = null;
  let roundedAmount: string | null = null;
  let estimatedNotionalUsd: number | null = null;

  if (marketType === 'SPOT' && type === 'MARKET' && side === 'BUY') {
    // Pionex Spot Market BUY uses `amount` (quote USDT) per official API docs
    let quoteAmt = notionalUsdInput;
    if ((!Number.isFinite(quoteAmt) || quoteAmt <= 0) && Number.isFinite(explicitSize) && explicitSize > 0 && refPrice) {
      quoteAmt = explicitSize * refPrice;
    }
    if (!Number.isFinite(quoteAmt) || quoteAmt <= 0) {
      errors.push('Für Spot Market BUY wird ein gültiger Kaufbetrag in USDT (> 0) benötigt.');
    } else {
      roundedAmount = floorDecimalString(quoteAmt, quotePrecision);
      estimatedNotionalUsd = Number(roundedAmount);
      if (estimatedNotionalUsd < minAmount) {
        errors.push(
          `Mindestbetrag unterschritten: ${estimatedNotionalUsd} USDT < ${minAmount} USDT (${pionexSymbol}).`
        );
      }
    }
  } else {
    // Spot LIMIT, Spot Market SELL, and ALL Perpetual Futures orders specify `size` (base qty)
    let rawSize = explicitSize;
    if ((!Number.isFinite(rawSize) || rawSize <= 0) && Number.isFinite(notionalUsdInput) && notionalUsdInput > 0) {
      const denom = type === 'LIMIT' && roundedPrice ? Number(roundedPrice) : refPrice;
      if (!denom || denom <= 0) {
        errors.push('Referenzkurs fehlt, um USDT-Betrag in Ordermenge umzurechnen.');
      } else {
        rawSize = notionalUsdInput / denom;
      }
    }
    if (!Number.isFinite(rawSize) || rawSize <= 0) {
      errors.push('Ordermenge (size) oder gültiger USDT-Betrag (> 0) fehlt.');
    } else {
      roundedSize = floorDecimalString(rawSize, basePrecision);
      const sizeNum = Number(roundedSize);
      if (sizeNum <= 0 || sizeNum < minTradeSize) {
        errors.push(
          `Mindestmenge unterschritten: ${roundedSize} < ${minTradeSize} ${rules?.baseCurrency || ''}.`
        );
      }
      const pxForNotional = type === 'LIMIT' && roundedPrice ? Number(roundedPrice) : refPrice;
      if (pxForNotional && pxForNotional > 0) {
        estimatedNotionalUsd = Number((sizeNum * pxForNotional).toFixed(4));
        if (!intent.reduceOnly && estimatedNotionalUsd < minAmount) {
          errors.push(
            `Mindest-Notional unterschritten: ~$${estimatedNotionalUsd.toFixed(2)} < $${minAmount} USDT.`
          );
        }
      }
    }
  }

  // Risk cap check (applies even to Dry-Run so users see limit violations immediately)
  if (
    estimatedNotionalUsd !== null &&
    Number.isFinite(maxOrderNotionalUsd) &&
    maxOrderNotionalUsd > 0 &&
    estimatedNotionalUsd > maxOrderNotionalUsd
  ) {
    errors.push(
      `Order-Notional ($${estimatedNotionalUsd.toFixed(2)}) überschreitet dein Max-Order-Limit ($${maxOrderNotionalUsd.toFixed(2)} USDT).`
    );
  }

  // Perpetual Futures specific positionSide & reduceOnly guard (official Pionex rules)
  let positionSide: PionexPositionSide | undefined;
  let reduceOnly: boolean | undefined;
  if (marketType === 'PERP') {
    positionSide =
      intent.positionSide === 'LONG' || intent.positionSide === 'SHORT'
        ? intent.positionSide
        : 'BOTH';
    reduceOnly = Boolean(intent.reduceOnly);
    if (reduceOnly && positionSide !== 'BOTH') {
      errors.push(
        'Auf Pionex Perpetuals ist reduceOnly nur im One-Way-Modus (positionSide="BOTH") erlaubt — im Hedge-Modus (LONG/SHORT) bitte deaktivieren.'
      );
    }
  }

  const clientOrderId =
    intent.clientOrderId && intent.clientOrderId.trim().length > 0
      ? intent.clientOrderId.trim().slice(0, 64)
      : buildDeterministicClientOrderId(intent.source === 'STRATEGY_AUTO' ? 'OMGAUTO' : 'OMGMNL');

  const endpointPath = marketType === 'PERP' ? '/uapi/v1/trade/order' : '/api/v1/trade/order';
  const body: Record<string, unknown> = {
    symbol: pionexSymbol,
    side,
    type,
    clientOrderId,
  };
  if (roundedPrice !== null) body['price'] = roundedPrice;
  if (roundedSize !== null) body['size'] = roundedSize;
  if (roundedAmount !== null) body['amount'] = roundedAmount;
  if (marketType === 'PERP') {
    body['positionSide'] = positionSide;
    if (positionSide === 'BOTH' && reduceOnly) {
      body['reduceOnly'] = true;
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    marketType,
    pionexSymbol,
    side,
    type,
    roundedPrice,
    roundedSize,
    roundedAmount,
    estimatedNotionalUsd,
    referencePriceUsed: refPrice,
    positionSide,
    reduceOnly,
    clientOrderId,
    rules,
    requestPreview: {
      method: 'POST',
      endpointPath,
      body,
    },
  };
}
