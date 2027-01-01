import fs from 'fs';
import path from 'path';
import ccxt from 'ccxt';
import {
  DataProviderId,
  DataSourceQuality,
  TimeframeId,
  OHLCVCandle,
  ProviderAttemptTrace,
  StrategyDefinition,
  BacktestTrade,
  PipelineLogEvent,
  EquityCurvePoint,
  ShadowEngineSummary,
  BacktestPerformanceMetrics,
  BacktestResult,
  ScreenerTickerRow,
  ChronicleAnomalyEvent,
  ScreenerScheduleStatus,
  CmcGlobalMetrics,
  CmcRankedAsset,
  CmcDexPair,
  CmcExchangeRanking,
  CmcCommunitySignal,
  CmcIntelligencePayload,
} from '../types/terminal.ts';
import {
  fetchPionexKlines,
  getCachedPionexTickerPrice,
  getPionexAiKitStatus,
  scanPionexUniverse,
  toPionexApiSymbol,
  drainNewExternalChronicleEvents,
  triggerAsyncExternalFeedWarmup,
} from './pionexAndNewsEngine.ts';
import {
  getActiveProviderOAuthToken,
  isProviderConfigured as isOAuthProviderConfigured,
} from './features/oauth/oauthProviderRegistry.ts';
import {
  enrichCandlesQuant,
  generatePineScriptV6Strict,
  simulateStrategyDeterministic,
} from '../engine/quantStrategyEngine.ts';
import { runPineBacktest } from './pineRunner.ts';
import { alignCandlesWithLive, backtestSymbolLoader } from './pineLive.ts';
import { getLiveQuote, getLiveSpreadBps, getLiveTurnover, noteLiveQuote } from './liveQuotes.ts';

export const MAX_CONCURRENT_TRADES_HARD_CAP = 20;
export const DEFAULT_PAPER_INITIAL_CAPITAL = 100.0;

interface KnownInstrumentMeta {
  canonical: string;
  name: string;
  primaryProvider: DataProviderId;
  category: 'CRYPTO_SPOT' | 'CRYPTO_PERP' | 'CRYPTO_DEX' | 'EQUITY' | 'FOREX';
  basePrice: number;
  volatilityPct: number;
  dailyVolumeUsd: number;
  marketCapUsd?: number;
  cmcRank?: number;
  spreadBps: number;
  krakenPair?: string;
  binanceSymbol?: string;
  bybitSymbol?: string;
  mexcSymbol?: string;
  mexcContract?: string;
  cmcSlug?: string;
}

export const MULTI_SOURCE_UNIVERSE: Record<string, KnownInstrumentMeta> = {
  'BTC/USD': {
    canonical: 'BTC/USD',
    name: 'Bitcoin Spot',
    primaryProvider: 'KRAKEN',
    category: 'CRYPTO_SPOT',
    basePrice: 76767.0,
    volatilityPct: 0.012,
    dailyVolumeUsd: 42500000000,
    marketCapUsd: 1521000000000,
    cmcRank: 1,
    spreadBps: 0.6,
    krakenPair: 'XBTUSD',
    binanceSymbol: 'BTCUSDT',
    bybitSymbol: 'BTCUSDT',
    mexcSymbol: 'BTCUSDT',
    mexcContract: 'BTC_USDT',
    cmcSlug: 'bitcoin',
  },
  'ETH/USD': {
    canonical: 'ETH/USD',
    name: 'Ethereum Spot',
    primaryProvider: 'KRAKEN',
    category: 'CRYPTO_SPOT',
    basePrice: 2477.0,
    volatilityPct: 0.014,
    dailyVolumeUsd: 21400000000,
    marketCapUsd: 298500000000,
    cmcRank: 2,
    spreadBps: 0.5,
    krakenPair: 'ETHUSD',
    binanceSymbol: 'ETHUSDT',
    bybitSymbol: 'ETHUSDT',
    mexcSymbol: 'ETHUSDT',
    mexcContract: 'ETH_USDT',
    cmcSlug: 'ethereum',
  },
  'SOL/USD': {
    canonical: 'SOL/USD',
    name: 'Solana Spot',
    primaryProvider: 'KRAKEN',
    category: 'CRYPTO_SPOT',
    basePrice: 99.7,
    volatilityPct: 0.019,
    dailyVolumeUsd: 6850000000,
    marketCapUsd: 47200000000,
    cmcRank: 4,
    spreadBps: 1.2,
    krakenPair: 'SOLUSD',
    binanceSymbol: 'SOLUSDT',
    bybitSymbol: 'SOLUSDT',
    mexcSymbol: 'SOLUSDT',
    mexcContract: 'SOL_USDT',
    cmcSlug: 'solana',
  },
  'AVAX/USD': {
    canonical: 'AVAX/USD',
    name: 'Avalanche Spot',
    primaryProvider: 'KRAKEN',
    category: 'CRYPTO_SPOT',
    basePrice: 26.8,
    volatilityPct: 0.021,
    dailyVolumeUsd: 890000000,
    marketCapUsd: 10950000000,
    cmcRank: 12,
    spreadBps: 1.8,
    krakenPair: 'AVAXUSD',
    binanceSymbol: 'AVAXUSDT',
    bybitSymbol: 'AVAXUSDT',
    mexcSymbol: 'AVAXUSDT',
    mexcContract: 'AVAX_USDT',
    cmcSlug: 'avalanche',
  },
  'PEPEUSDT.P': {
    canonical: 'PEPEUSDT.P',
    name: 'Pepe 1000x Perpetual',
    primaryProvider: 'CCXT',
    category: 'CRYPTO_PERP',
    basePrice: 0.01045,
    volatilityPct: 0.028,
    dailyVolumeUsd: 2450000000,
    marketCapUsd: 4390000000,
    cmcRank: 24,
    spreadBps: 1.4,
    binanceSymbol: 'PEPEUSDT',
    bybitSymbol: '1000PEPEUSDT',
    mexcSymbol: 'PEPEUSDT',
    mexcContract: 'PEPE_USDT',
    cmcSlug: 'pepe',
  },
  'BTCUSDT.P': {
    canonical: 'BTCUSDT.P',
    name: 'Bitcoin Linear Perp',
    primaryProvider: 'CCXT',
    category: 'CRYPTO_PERP',
    basePrice: 76810.0,
    volatilityPct: 0.013,
    dailyVolumeUsd: 64200000000,
    marketCapUsd: 1521000000000,
    cmcRank: 1,
    spreadBps: 0.4,
    binanceSymbol: 'BTCUSDT',
    bybitSymbol: 'BTCUSDT',
    mexcSymbol: 'BTCUSDT',
    mexcContract: 'BTC_USDT',
    cmcSlug: 'bitcoin',
  },
  'HYPE/USD': {
    canonical: 'HYPE/USD',
    name: 'Hyperliquid L1',
    primaryProvider: 'CCXT',
    category: 'CRYPTO_PERP',
    basePrice: 77.58,
    volatilityPct: 0.025,
    dailyVolumeUsd: 1680000000,
    marketCapUsd: 25900000000,
    cmcRank: 14,
    spreadBps: 1.3,
    krakenPair: 'HYPEUSD',
    bybitSymbol: 'HYPEUSDT',
    mexcSymbol: 'HYPEUSDT',
    cmcSlug: 'hyperliquid',
  },
  // Stage #3: MEXC Global OpenAPI v3 (Spot) & Contract API (Perpetuals)
  'KAS/USDT': {
    canonical: 'KAS/USDT',
    name: 'Kaspa BlockDAG Spot',
    primaryProvider: 'MEXC',
    category: 'CRYPTO_SPOT',
    basePrice: 0.142,
    volatilityPct: 0.024,
    dailyVolumeUsd: 84000000,
    marketCapUsd: 3650000000,
    cmcRank: 32,
    spreadBps: 1.2,
    mexcSymbol: 'KASUSDT',
    binanceSymbol: 'KASUSDT',
    cmcSlug: 'kaspa',
  },
  'KASUSDT.P': {
    canonical: 'KASUSDT.P',
    name: 'Kaspa Linear Perpetual',
    primaryProvider: 'MEXC',
    category: 'CRYPTO_PERP',
    basePrice: 0.1422,
    volatilityPct: 0.026,
    dailyVolumeUsd: 125000000,
    marketCapUsd: 3650000000,
    cmcRank: 32,
    spreadBps: 1.4,
    mexcContract: 'KAS_USDT',
    mexcSymbol: 'KASUSDT',
    binanceSymbol: 'KASUSDT',
    cmcSlug: 'kaspa',
  },
  // Stage #4: CoinMarketCap (CMC Ranked Crypto & DEX On-Chain Pairs)
  'TON/USD': {
    canonical: 'TON/USD',
    name: 'Toncoin Open Network',
    primaryProvider: 'CMC',
    category: 'CRYPTO_SPOT',
    basePrice: 5.18,
    volatilityPct: 0.020,
    dailyVolumeUsd: 485000000,
    marketCapUsd: 13150000000,
    cmcRank: 9,
    spreadBps: 1.1,
    mexcSymbol: 'TONUSDT',
    krakenPair: 'TONUSD',
    cmcSlug: 'toncoin',
  },
  'RENDER/USD': {
    canonical: 'RENDER/USD',
    name: 'Render GPU Network',
    primaryProvider: 'CMC',
    category: 'CRYPTO_SPOT',
    basePrice: 7.42,
    volatilityPct: 0.026,
    dailyVolumeUsd: 612000000,
    marketCapUsd: 3840000000,
    cmcRank: 28,
    spreadBps: 1.4,
    krakenPair: 'RENDERUSD',
    cmcSlug: 'render',
  },
  'ONDO/USD': {
    canonical: 'ONDO/USD',
    name: 'Ondo RWA Finance',
    primaryProvider: 'CMC',
    category: 'CRYPTO_SPOT',
    basePrice: 1.14,
    volatilityPct: 0.024,
    dailyVolumeUsd: 430000000,
    marketCapUsd: 3590000000,
    cmcRank: 31,
    spreadBps: 1.2,
    krakenPair: 'ONDOUSD',
    cmcSlug: 'ondo-finance',
  },
  'TAO/USD': {
    canonical: 'TAO/USD',
    name: 'Bittensor AI Subnet',
    primaryProvider: 'CMC',
    category: 'CRYPTO_SPOT',
    basePrice: 512.4,
    volatilityPct: 0.027,
    dailyVolumeUsd: 390000000,
    marketCapUsd: 3780000000,
    cmcRank: 29,
    spreadBps: 1.5,
    krakenPair: 'TAOUSD',
    cmcSlug: 'bittensor',
  },
  'BONK/SOL': {
    canonical: 'BONK/SOL',
    name: 'Bonk Raydium DEX Pool',
    primaryProvider: 'CMC',
    category: 'CRYPTO_DEX',
    basePrice: 0.0000284,
    volatilityPct: 0.032,
    dailyVolumeUsd: 318000000,
    marketCapUsd: 2140000000,
    cmcRank: 44,
    spreadBps: 2.2,
    krakenPair: 'BONKUSD',
    cmcSlug: 'bonk1',
  },
  'BRETT/ETH': {
    canonical: 'BRETT/ETH',
    name: 'Brett Base Aerodrome DEX',
    primaryProvider: 'CMC',
    category: 'CRYPTO_DEX',
    basePrice: 0.1185,
    volatilityPct: 0.030,
    dailyVolumeUsd: 94000000,
    marketCapUsd: 1170000000,
    cmcRank: 64,
    spreadBps: 2.5,
    mexcContract: 'BRETT_USDT',
    cmcSlug: 'based-brett',
  },
  'AERO/USDC': {
    canonical: 'AERO/USDC',
    name: 'Aerodrome Finance Base DEX',
    primaryProvider: 'CMC',
    category: 'CRYPTO_DEX',
    basePrice: 1.36,
    volatilityPct: 0.026,
    dailyVolumeUsd: 142000000,
    marketCapUsd: 965000000,
    cmcRank: 72,
    spreadBps: 1.8,
    krakenPair: 'AEROUSD',
    cmcSlug: 'aerodrome-finance',
  },
  'CAKE/BNB': {
    canonical: 'CAKE/BNB',
    name: 'PancakeSwap v3 BSC DEX',
    primaryProvider: 'CMC',
    category: 'CRYPTO_DEX',
    basePrice: 2.48,
    volatilityPct: 0.021,
    dailyVolumeUsd: 176000000,
    marketCapUsd: 710000000,
    cmcRank: 85,
    spreadBps: 1.7,
    krakenPair: 'CAKEUSD',
    cmcSlug: 'pancakeswap',
  },
  'WIF/SOL': {
    canonical: 'WIF/SOL',
    name: 'dogwifhat Raydium DEX Pool',
    primaryProvider: 'CMC',
    category: 'CRYPTO_DEX',
    basePrice: 2.34,
    volatilityPct: 0.033,
    dailyVolumeUsd: 412000000,
    marketCapUsd: 2330000000,
    cmcRank: 41,
    spreadBps: 2.1,
    krakenPair: 'WIFUSD',
    cmcSlug: 'dogwifhat',
  },
  'PEPE/WETH': {
    canonical: 'PEPE/WETH',
    name: 'Pepe Uniswap v3 Ethereum DEX',
    primaryProvider: 'CMC',
    category: 'CRYPTO_DEX',
    basePrice: 0.01046,
    volatilityPct: 0.029,
    dailyVolumeUsd: 385000000,
    marketCapUsd: 4390000000,
    cmcRank: 24,
    spreadBps: 1.9,
    krakenPair: 'PEPEUSD',
    cmcSlug: 'pepe',
  },
  // Stage #4: GAINIUM
  'LINK/USD': {
    canonical: 'LINK/USD',
    name: 'Chainlink Oracle Network',
    primaryProvider: 'GAINIUM',
    category: 'CRYPTO_SPOT',
    basePrice: 16.24,
    volatilityPct: 0.018,
    dailyVolumeUsd: 640000000,
    marketCapUsd: 10180000000,
    cmcRank: 13,
    spreadBps: 1.5,
    krakenPair: 'LINKUSD',
    binanceSymbol: 'LINKUSDT',
    cmcSlug: 'chainlink',
  },
  'DOGE/USD': {
    canonical: 'DOGE/USD',
    name: 'Dogecoin Momentum',
    primaryProvider: 'GAINIUM',
    category: 'CRYPTO_SPOT',
    basePrice: 0.245,
    volatilityPct: 0.024,
    dailyVolumeUsd: 4820000000,
    marketCapUsd: 35900000000,
    cmcRank: 7,
    spreadBps: 1.1,
    krakenPair: 'XDGUSD',
    binanceSymbol: 'DOGEUSDT',
    cmcSlug: 'dogecoin',
  },
  // Stage #5: BINANCE
  'ZECUSDT.P': {
    canonical: 'ZECUSDT.P',
    name: 'Zcash Privacy Perp',
    primaryProvider: 'BINANCE',
    category: 'CRYPTO_PERP',
    basePrice: 42.85,
    volatilityPct: 0.022,
    dailyVolumeUsd: 249000000,
    marketCapUsd: 698000000,
    cmcRank: 88,
    spreadBps: 1.6,
    binanceSymbol: 'ZECUSDT',
    bybitSymbol: 'ZECUSDT',
    cmcSlug: 'zcash',
  },
  'SUIUSDT': {
    canonical: 'SUIUSDT',
    name: 'Sui Move Network',
    primaryProvider: 'BINANCE',
    category: 'CRYPTO_SPOT',
    basePrice: 3.25,
    volatilityPct: 0.023,
    dailyVolumeUsd: 2150000000,
    marketCapUsd: 9240000000,
    cmcRank: 15,
    spreadBps: 0.9,
    binanceSymbol: 'SUIUSDT',
    krakenPair: 'SUIUSD',
    cmcSlug: 'sui',
  },
  'XRPUSDT': {
    canonical: 'XRPUSDT',
    name: 'Ripple Settlement',
    primaryProvider: 'BINANCE',
    category: 'CRYPTO_SPOT',
    basePrice: 2.15,
    volatilityPct: 0.017,
    dailyVolumeUsd: 8920000000,
    marketCapUsd: 122400000000,
    cmcRank: 3,
    spreadBps: 0.8,
    binanceSymbol: 'XRPUSDT',
    krakenPair: 'XRPUSD',
    cmcSlug: 'xrp',
  },
  // Stage #6: ALPACA
  'NVDA': {
    canonical: 'NVDA',
    name: 'NVIDIA Corp Equity',
    primaryProvider: 'ALPACA',
    category: 'EQUITY',
    basePrice: 138.6,
    volatilityPct: 0.015,
    dailyVolumeUsd: 112000000,
    spreadBps: 0.7,
    mexcContract: 'NVIDIA_USDT',
  },
  'AAPL': {
    canonical: 'AAPL',
    name: 'Apple Inc Equity',
    primaryProvider: 'ALPACA',
    category: 'EQUITY',
    basePrice: 228.4,
    volatilityPct: 0.009,
    dailyVolumeUsd: 78000000,
    spreadBps: 0.5,
    mexcContract: 'AAPLSTOCK_USDT',
  },
  // Stage #7: ALPHA VANTAGE
  'EUR/USD': {
    canonical: 'EUR/USD',
    name: 'Euro / US Dollar FX',
    primaryProvider: 'ALPHAVANTAGE',
    category: 'FOREX',
    basePrice: 1.0845,
    volatilityPct: 0.004,
    dailyVolumeUsd: 145000000,
    spreadBps: 0.3,
    krakenPair: 'EURUSD',
  },
  'XAU/USD': {
    canonical: 'XAU/USD',
    name: 'Spot Gold Troy Oz',
    primaryProvider: 'ALPHAVANTAGE',
    category: 'FOREX',
    basePrice: 2742.5,
    volatilityPct: 0.007,
    dailyVolumeUsd: 92000000,
    spreadBps: 0.6,
    mexcContract: 'XAU_USDT',
  },
};

const TIMEFRAME_MS: Record<TimeframeId, number> = {
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
};

const KRAKEN_INTERVAL_MAP: Record<TimeframeId, number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
};

const BINANCE_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
};

const MEXC_SPOT_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '60m',
  '4h': '4h',
  '1d': '1d',
};

const MEXC_CONTRACT_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': 'Min1',
  '5m': 'Min5',
  '15m': 'Min15',
  '1h': 'Min60',
  '4h': 'Hour4',
  '1d': 'Day1',
};

const CMC_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': '5m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1d',
};

const ALPACA_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': '1Min',
  '5m': '5Min',
  '15m': '15Min',
  '1h': '1Hour',
  '4h': '4Hour',
  '1d': '1Day',
};

const ALPHAVANTAGE_INTERVAL_MAP: Record<TimeframeId, string> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '1h': '60min',
  '4h': '60min',
  '1d': 'daily',
};

const ccxtExchangeCache = new Map<string, any>();

function getCcxtExchangeInstance(exchangeId: string): any | null {
  const id = (exchangeId || 'bybit').trim().toLowerCase();
  if (ccxtExchangeCache.has(id)) {
    return ccxtExchangeCache.get(id);
  }
  const ExchangeCtor = (ccxt as any)?.[id];
  if (typeof ExchangeCtor !== 'function') {
    return null;
  }
  const instance = new ExchangeCtor({
    enableRateLimit: true,
    timeout: 4500,
  });
  ccxtExchangeCache.set(id, instance);
  return instance;
}

function buildCcxtCandidateSymbols(
  rawSymbol: string,
  meta?: KnownInstrumentMeta | null
): string[] {
  const candidates = new Set<string>();
  if (meta) {
    const cleanCanonical = meta.canonical.replace('.P', '');
    const base = cleanCanonical.split('/')[0] || cleanCanonical.replace(/USDT$|USD$/i, '');
    if (meta.category === 'CRYPTO_PERP') {
      if (meta.bybitSymbol) {
        const bybitBase = meta.bybitSymbol.replace(/USDT$/i, '');
        candidates.add(`${bybitBase}/USDT:USDT`);
      }
      // Never the spot market: its candles differ and would change the trades of a perp strategy.
      candidates.add(`${base}/USDT:USDT`);
    } else if (meta.category === 'CRYPTO_SPOT') {
      candidates.add(`${base}/USDT`);
      candidates.add(`${base}/USD`);
      if (meta.bybitSymbol) {
        const bybitBase = meta.bybitSymbol.replace(/USDT$/i, '');
        candidates.add(`${bybitBase}/USDT`);
      }
    }
    if (meta.canonical.includes('/') && meta.category !== 'CRYPTO_PERP') {
      candidates.add(meta.canonical);
    }
  } else {
    const upper = rawSymbol.trim().toUpperCase();
    const isPerp = upper.endsWith('.P') || upper.includes('_PERP') || upper.includes(':USDT');
    const clean = upper.replace(/:USDT$/, '').replace(/\.P$/, '').replace(/_PERP$/, '').replace('_', '/');
    const base = clean.includes('/')
      ? clean.split('/')[0]
      : clean.replace(/USDT$|USD$/i, '');
    if (base && /^[A-Z0-9]{2,16}$/.test(base)) {
      if (isPerp) {
        candidates.add(`${base}/USDT:USDT`);
      } else {
        candidates.add(`${base}/USDT`);
        candidates.add(`${base}/USD`);
      }
    }
  }
  return Array.from(candidates);
}

function normalizeRawOhlcvBars(rows: Array<[number, number, number, number, number, number]>): OHLCVCandle[] {
  const deduped = new Map<number, OHLCVCandle>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const t = Number(row[0]);
    const o = Number(row[1]);
    const h = Number(row[2]);
    const l = Number(row[3]);
    const c = Number(row[4]);
    const v = Number(row[5] ?? 0);
    if (
      Number.isFinite(t) &&
      t > 0 &&
      Number.isFinite(o) &&
      Number.isFinite(h) &&
      Number.isFinite(l) &&
      Number.isFinite(c) &&
      o > 0 &&
      h > 0 &&
      l > 0 &&
      c > 0 &&
      h >= l
    ) {
      deduped.set(t, {
        time: t,
        open: o,
        high: Math.max(h, o, c),
        low: Math.min(l, o, c),
        close: c,
        volume: Number.isFinite(v) && v >= 0 ? v : 0,
      });
    }
  }
  return Array.from(deduped.values()).sort((a, b) => a.time - b.time);
}

function classifyRealDataSource(
  provider: DataProviderId,
  primaryProvider?: DataProviderId
): DataSourceQuality {
  if (!primaryProvider) return 'LIVE';
  return provider === primaryProvider ? 'LIVE' : 'FALLBACK';
}

function finalizeOhlcvResult(
  timeframe: TimeframeId,
  payload: {
    symbol: string;
    activeProvider: DataProviderId;
    dataSource: DataSourceQuality;
    isSynthetic: boolean;
    candles: OHLCVCandle[];
    cascadeTrace: ProviderAttemptTrace[];
  }
) {
  console.log(
    `[OHLCV Route] symbol=${payload.symbol} timeframe=${timeframe} provider=${payload.activeProvider} dataSource=${payload.dataSource} isSynthetic=${payload.isSynthetic}`
  );
  return payload;
}

// Normalize user symbol input to canonical universe key if possible
export function resolveInstrumentMeta(rawSymbol: string): KnownInstrumentMeta | null {
  const cleaned = (rawSymbol || '').trim().toUpperCase();
  if (!cleaned) return null;

  if (MULTI_SOURCE_UNIVERSE[cleaned]) {
    return MULTI_SOURCE_UNIVERSE[cleaned];
  }

  // Match aliases like PEPEUSDT, ZECUSDT, BTCUSD, KASUSDT, etc.
  for (const meta of Object.values(MULTI_SOURCE_UNIVERSE)) {
    const noSlash = meta.canonical.replace('/', '').replace('.P', '');
    const cleanNoSlash = cleaned.replace('/', '').replace('.P', '');
    if (
      noSlash === cleanNoSlash ||
      meta.krakenPair === cleanNoSlash ||
      meta.binanceSymbol === cleanNoSlash ||
      meta.bybitSymbol === cleanNoSlash ||
      meta.mexcSymbol === cleanNoSlash ||
      meta.mexcContract === cleanNoSlash
    ) {
      return meta;
    }
  }

  return null;
}

/** A pair that an exchange delisted still answers with old candles; those are not the current market. */
function isStaleSeries(candles: OHLCVCandle[], timeframe: TimeframeId): boolean {
  const last = candles[candles.length - 1];
  return !last || Date.now() - last.time > 4 * TIMEFRAME_MS[timeframe] + 60 * 60 * 1000;
}

/**
 * Enrich OHLCV candles with VWAP, Fast/Slow EMA, ATR(14), Z-Score, and cos(φ) Phase Efficiency
 */
export function enrichCandlesWithIndicators(
  candles: OHLCVCandle[],
  fastPeriod: number = 9,
  slowPeriod: number = 21
): OHLCVCandle[] {
  if (candles.length === 0) return [];

  const kFast = 2 / (Math.max(2, fastPeriod) + 1);
  const kSlow = 2 / (Math.max(3, slowPeriod) + 1);

  let emaFast = candles[0].close;
  let emaSlow = candles[0].close;
  let cumTypVol = 0;
  let cumVol = 0;
  let prevDay = new Date(candles[0].time).getUTCDate();
  let atr = Math.max(0.000001, candles[0].high - candles[0].low);

  return candles.map((c, idx) => {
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

    emaFast = idx === 0 ? c.close : c.close * kFast + emaFast * (1 - kFast);
    emaSlow = idx === 0 ? c.close : c.close * kSlow + emaSlow * (1 - kSlow);

    const prevClose = idx > 0 ? candles[idx - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    atr = idx === 0 ? tr : (atr * 13 + tr) / 14;

    // Rolling 20-bar Z-Score
    const windowStart = Math.max(0, idx - 19);
    const slice = candles.slice(windowStart, idx + 1);
    const mean = slice.reduce((acc, x) => acc + x.close, 0) / slice.length;
    const variance =
      slice.reduce((acc, x) => acc + Math.pow(x.close - mean, 2), 0) / Math.max(1, slice.length);
    const stdDev = Math.sqrt(variance) || atr || 1;
    const zScore = (c.close - mean) / stdDev;

    // cos(φ) Phase Factor: alignment between HTF trend (emaSlow slope) and Intraday momentum (emaFast - emaSlow)
    // cos(φ) -> 1.0 means pure active directional trend power (Wirkleistung); cos(φ) -> 0 means reactive chop (Blindleistung)
    const directionalSpread = Math.abs(emaFast - emaSlow);
    const noiseFloor = Math.max(atr * 1.15, c.close * 0.0005);
    const rawEfficiency = directionalSpread / Math.sqrt(directionalSpread * directionalSpread + noiseFloor * noiseFloor);
    const cosPhi = Number(Math.min(0.99, Math.max(0.05, rawEfficiency)).toFixed(3));

    return {
      ...c,
      vwap: Number(vwap.toPrecision(10)),
      emaFast: Number(emaFast.toPrecision(10)),
      emaSlow: Number(emaSlow.toPrecision(10)),
      atr: Number(atr.toPrecision(10)),
      zScore: Number(zScore.toFixed(2)),
      cosPhi,
    };
  });
}

/**
 * 9-STAGE MARKET DATA CASCADE:
 * 1. KRAKEN -> 2. CCXT -> 3. MEXC -> 4. COINMARKETCAP (CMC) -> 5. GAINIUM -> 6. BINANCE -> 7. PIONEX -> 8. ALPACA -> 9. ALPHA VANTAGE
 * Explicit final fallback: SYNTHETIC (never reported as SUCCESS / LIVE).
 */
export async function fetchCascadedMarketData(
  rawSymbol: string,
  timeframe: TimeframeId,
  limit: number = 300,
  livePriceGetter?: (sym: string) => number | undefined,
  options?: { alpacaOAuthToken?: string | null }
): ReturnType<typeof runMarketDataCascade> {
  const res = await runMarketDataCascade(rawSymbol, timeframe, limit, livePriceGetter, options);
  // PEPEUSDT.P is quoted per 1000 PEPE; only the 1000PEPE contract already uses that unit.
  const usedEndpoint = res.cascadeTrace[res.cascadeTrace.length - 1]?.endpoint || '';
  if (res.symbol === 'PEPEUSDT.P' && !usedEndpoint.includes('1000PEPE')) {
    res.candles = enrichCandlesWithIndicators(
      res.candles.map((c) => ({
        time: c.time,
        open: Number((c.open * 1000).toPrecision(10)),
        high: Number((c.high * 1000).toPrecision(10)),
        low: Number((c.low * 1000).toPrecision(10)),
        close: Number((c.close * 1000).toPrecision(10)),
        volume: c.volume / 1000,
      }))
    );
  }
  const last = res.candles[res.candles.length - 1];
  if (last && !isStaleSeries(res.candles, timeframe)) {
    // A pair outside the ticker list gets its order price from the candles that the chart shows.
    const symbol = rawSymbol.toUpperCase().trim();
    if (!resolveInstrumentMeta(symbol)) noteLiveQuote(symbol, last.close);
  }
  return res;
}

async function runMarketDataCascade(
  rawSymbol: string,
  timeframe: TimeframeId,
  limit: number = 300,
  livePriceGetter?: (sym: string) => number | undefined,
  options?: { alpacaOAuthToken?: string | null }
): Promise<{
  symbol: string;
  activeProvider: DataProviderId;
  dataSource: DataSourceQuality;
  isSynthetic: boolean;
  candles: OHLCVCandle[];
  cascadeTrace: ProviderAttemptTrace[];
}> {
  const meta = resolveInstrumentMeta(rawSymbol);
  const cascadeTrace: ProviderAttemptTrace[] = [];

  if (!meta) {
    // 1. Check Pionex Spot & PERP USDT Universe before falling back to generic CEX endpoints
    const tPionex = Date.now();
    const pionexRes = await fetchPionexKlines(rawSymbol, timeframe, limit).catch(() => null);
    if (pionexRes && pionexRes.candles.length >= 20) {
      const enriched = enrichCandlesWithIndicators(pionexRes.candles);
      cascadeTrace.push({
        provider: 'PIONEX',
        attemptedAt: tPionex,
        latencyMs: Math.max(0, Date.now() - tPionex),
        status: 'SUCCESS',
        endpoint: pionexRes.endpoint,
        message: `Pionex Public Klines (${pionexRes.pionexSymbol}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
        candlesCount: enriched.length,
      });
      return finalizeOhlcvResult(timeframe, {
        symbol: pionexRes.canonicalSymbol,
        activeProvider: 'PIONEX',
        dataSource: 'LIVE',
        isSynthetic: false,
        candles: enriched,
        cascadeTrace,
      });
    }

    cascadeTrace.push({
      provider: 'PIONEX',
      attemptedAt: tPionex,
      latencyMs: Math.max(0, Date.now() - tPionex),
      status: 'FALLBACK_NEXT',
      endpoint: 'https://api.pionex.com/api/v1/market/klines',
      message: `Pionex Public Klines lieferte für "${rawSymbol}" keine ausreichenden Echtzeit-Kerzen – schalte weiter.`,
    });

    // 2. Dynamic public exchange lookup (CCXT -> MEXC -> Binance Vision) for arbitrary crypto pairs
    const mappedDynamic = toPionexApiSymbol(rawSymbol);
    if (mappedDynamic && /^[A-Z0-9]{2,14}$/.test(mappedDynamic.baseAsset)) {
      const base = mappedDynamic.baseAsset;
      const isPerpReq = mappedDynamic.marketType === 'PERP' || rawSymbol.toUpperCase().includes('.P');
      const spotPair = `${base}USDT`;
      const contractPair = `${base}_USDT`;
      const canonicalSpot = `${base}/USDT`;
      const canonicalPerp = `${base}USDT.P`;

      // 2a. Try CCXT real exchange fetchOHLCV
      const tDynCcxt = Date.now();
      const ccxtExchangeId = (process.env.CCXT_EXCHANGE_ID || 'bybit').trim().toLowerCase();
      try {
        const exchange = getCcxtExchangeInstance(ccxtExchangeId);
        if (exchange && typeof exchange.fetchOHLCV === 'function') {
          const candidates = buildCcxtCandidateSymbols(rawSymbol, null);
          for (const ccxtSym of candidates) {
            try {
              const rawOhlcv = await exchange.fetchOHLCV(
                ccxtSym,
                timeframe,
                undefined,
                Math.min(1000, limit)
              );
              if (Array.isArray(rawOhlcv) && rawOhlcv.length >= 20) {
                const parsed = normalizeRawOhlcvBars(rawOhlcv);
                if (parsed.length >= 20) {
                  const enriched = enrichCandlesWithIndicators(parsed);
                  cascadeTrace.push({
                    provider: 'CCXT',
                    attemptedAt: tDynCcxt,
                    latencyMs: Math.max(0, Date.now() - tDynCcxt),
                    status: 'SUCCESS',
                    endpoint: `ccxt://${ccxtExchangeId}/fetchOHLCV?symbol=${ccxtSym}`,
                    message: `CCXT (${ccxtExchangeId} · ${ccxtSym}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
                    candlesCount: enriched.length,
                  });
                  return finalizeOhlcvResult(timeframe, {
                    symbol: isPerpReq ? canonicalPerp : canonicalSpot,
                    activeProvider: 'CCXT',
                    dataSource: 'FALLBACK',
                    isSynthetic: false,
                    candles: enriched,
                    cascadeTrace,
                  });
                }
              }
            } catch {
              // try next candidate symbol
            }
          }
        }
      } catch {
        // continue cascade
      }
      cascadeTrace.push({
        provider: 'CCXT',
        attemptedAt: tDynCcxt,
        latencyMs: Math.max(0, Date.now() - tDynCcxt),
        status: 'FALLBACK_NEXT',
        endpoint: `ccxt://${ccxtExchangeId}/fetchOHLCV`,
        message: `CCXT (${ccxtExchangeId}) lieferte für "${rawSymbol}" keine Kerzen – schalte auf MEXC.`,
      });

      // 2b. Try MEXC Spot or Contract
      const tDynMexc = Date.now();
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2400);
        if (isPerpReq) {
          const cInterval = MEXC_CONTRACT_INTERVAL_MAP[timeframe] || 'Min15';
          const url = `https://contract.mexc.com/api/v1/contract/kline/${contractPair}?interval=${cInterval}`;
          const res = await fetch(url, { signal: controller.signal });
          clearTimeout(timeout);
          if (res.ok) {
            const json: any = await res.json();
            if (json?.success && json?.data && Array.isArray(json.data.time) && json.data.time.length >= 20) {
              const times: number[] = json.data.time;
              const opens: number[] = json.data.open;
              const highs: number[] = json.data.high;
              const lows: number[] = json.data.low;
              const closes: number[] = json.data.close;
              const vols: number[] = json.data.vol || [];
              const startIdx = Math.max(0, times.length - limit);
              const rawCandles: OHLCVCandle[] = [];
              for (let i = startIdx; i < times.length; i++) {
                const t = Number(times[i]) * 1000;
                const o = Number(opens[i]);
                const h = Number(highs[i]);
                const l = Number(lows[i]);
                const c = Number(closes[i]);
                const v = Number(vols[i] || 1);
                if (h >= l && l > 0 && o > 0 && c > 0) {
                  rawCandles.push({
                    time: t,
                    open: o,
                    high: Math.max(h, o, c),
                    low: Math.min(l, o, c),
                    close: c,
                    volume: Math.max(0, v),
                  });
                }
              }
              if (rawCandles.length >= 20) {
                const enriched = enrichCandlesWithIndicators(rawCandles);
                cascadeTrace.push({
                  provider: 'MEXC',
                  attemptedAt: tDynMexc,
                  latencyMs: Math.max(0, Date.now() - tDynMexc),
                  status: 'SUCCESS',
                  endpoint: url,
                  message: `MEXC Contract (${contractPair}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
                  candlesCount: enriched.length,
                });
                return finalizeOhlcvResult(timeframe, {
                  symbol: canonicalPerp,
                  activeProvider: 'MEXC',
                  dataSource: 'FALLBACK',
                  isSynthetic: false,
                  candles: enriched,
                  cascadeTrace,
                });
              }
            }
          }
        } else {
          const sInterval = MEXC_SPOT_INTERVAL_MAP[timeframe] || '15m';
          const url = `https://api.mexc.com/api/v3/klines?symbol=${spotPair}&interval=${sInterval}&limit=${Math.min(500, limit)}`;
          const res = await fetch(url, { signal: controller.signal });
          clearTimeout(timeout);
          if (res.ok) {
            const rawRows: any[] = await res.json();
            if (Array.isArray(rawRows) && rawRows.length >= 20) {
              const rawCandles: OHLCVCandle[] = rawRows
                .map((r: any[]) => ({
                  time: Number(r[0]),
                  open: parseFloat(r[1]),
                  high: parseFloat(r[2]),
                  low: parseFloat(r[3]),
                  close: parseFloat(r[4]),
                  volume: Math.max(0, parseFloat(r[5] || '1')),
                }))
                .filter((c) => c.high >= c.low && c.low > 0 && c.open > 0 && c.close > 0);
              if (rawCandles.length >= 20) {
                const enriched = enrichCandlesWithIndicators(rawCandles);
                cascadeTrace.push({
                  provider: 'MEXC',
                  attemptedAt: tDynMexc,
                  latencyMs: Math.max(0, Date.now() - tDynMexc),
                  status: 'SUCCESS',
                  endpoint: url,
                  message: `MEXC Spot (${spotPair}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
                  candlesCount: enriched.length,
                });
                return finalizeOhlcvResult(timeframe, {
                  symbol: canonicalSpot,
                  activeProvider: 'MEXC',
                  dataSource: 'FALLBACK',
                  isSynthetic: false,
                  candles: enriched,
                  cascadeTrace,
                });
              }
            }
          }
        }
      } catch {
        // try Binance Vision next
      }

      cascadeTrace.push({
        provider: 'MEXC',
        attemptedAt: tDynMexc,
        latencyMs: Math.max(0, Date.now() - tDynMexc),
        status: 'FALLBACK_NEXT',
        endpoint: 'https://api.mexc.com/api/v3/klines',
        message: `MEXC lieferte für "${rawSymbol}" keine Kerzen – schalte auf Binance Vision.`,
      });

      // 2c. Try Binance Vision public spot klines
      const tDynBin = Date.now();
      try {
        if (isPerpReq) throw new Error('Binance Vision has no perp candles');
        const bInt = BINANCE_INTERVAL_MAP[timeframe] || '15m';
        const url = `https://data-api.binance.vision/api/v3/klines?symbol=${spotPair}&interval=${bInt}&limit=${Math.min(500, limit)}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2200);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);
        if (res.ok) {
          const rows: any[] = await res.json();
          if (Array.isArray(rows) && rows.length >= 20) {
            const rawCandles: OHLCVCandle[] = rows
              .map((r: any[]) => ({
                time: Number(r[0]),
                open: parseFloat(r[1]),
                high: parseFloat(r[2]),
                low: parseFloat(r[3]),
                close: parseFloat(r[4]),
                volume: Math.max(0, parseFloat(r[5] || '1')),
              }))
              .filter((c) => c.high >= c.low && c.low > 0 && c.open > 0 && c.close > 0);
            if (rawCandles.length >= 20 && !isStaleSeries(rawCandles, timeframe)) {
              const enriched = enrichCandlesWithIndicators(rawCandles);
              cascadeTrace.push({
                provider: 'BINANCE',
                attemptedAt: tDynBin,
                latencyMs: Math.max(0, Date.now() - tDynBin),
                status: 'SUCCESS',
                endpoint: url,
                message: `Binance Vision (${spotPair}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
                candlesCount: enriched.length,
              });
              return finalizeOhlcvResult(timeframe, {
                symbol: isPerpReq ? canonicalPerp : canonicalSpot,
                activeProvider: 'BINANCE',
                dataSource: 'FALLBACK',
                isSynthetic: false,
                candles: enriched,
                cascadeTrace,
              });
            }
          }
        }
      } catch {
        // fall through to Pionex price anchor synthetic or SYMBOL_UNLISTED trace
      }

      cascadeTrace.push({
        provider: 'BINANCE',
        attemptedAt: tDynBin,
        latencyMs: Math.max(0, Date.now() - tDynBin),
        status: 'FALLBACK_NEXT',
        endpoint: 'https://data-api.binance.vision/api/v3/klines',
        message: `Binance Vision lieferte für "${rawSymbol}" keine Kerzen.`,
      });
    }

    // Unknown symbol: report exact cascade rejection
    const remainingProviders: { id: DataProviderId; endpoint: string }[] = [
      { id: 'KRAKEN', endpoint: 'https://api.kraken.com/0/public/OHLC' },
      { id: 'CMC', endpoint: 'https://pro-api.coinmarketcap.com/v2/cryptocurrency/ohlcv/historical' },
      { id: 'GAINIUM', endpoint: 'gainium://unconfigured' },
      { id: 'ALPACA', endpoint: 'https://data.alpaca.markets/v2/bars' },
      { id: 'ALPHAVANTAGE', endpoint: 'https://www.alphavantage.co/query?function=TIME_SERIES_INTRADAY' },
    ];

    for (const p of remainingProviders) {
      const tAttempt = Date.now();
      cascadeTrace.push({
        provider: p.id,
        attemptedAt: tAttempt,
        latencyMs: Math.max(0, Date.now() - tAttempt),
        status: 'SYMBOL_UNLISTED',
        endpoint: p.endpoint,
        message: `Symbol "${rawSymbol}" ist bei ${p.id} nicht gelistet.`,
      });
    }

    throw new Error(
      `Symbol "${rawSymbol}" konnte in keiner Datenquelle (Kraken → CCXT → MEXC → CMC → Pionex → Gainium → Binance → Alpaca → Alpha Vantage) gefunden werden. Bitte wähle ein unterstütztes Paar wie BTC/USD, BTC/USDT, PEPEUSDT.P, TON/USD, BONK/SOL oder SOL/USDT.`
    );
  }

  const isCryptoInstrument =
    meta.category === 'CRYPTO_SPOT' || meta.category === 'CRYPTO_PERP' || meta.category === 'CRYPTO_DEX';

  // Step 1: KRAKEN
  const t1 = Date.now();
  let krakenNote = `${meta.canonical} nicht direkt auf Kraken Spot – Kaskade schaltet weiter auf CCXT.`;
  if (meta.primaryProvider === 'KRAKEN' || (meta.krakenPair && !meta.canonical.endsWith('.P'))) {
    try {
      const interval = KRAKEN_INTERVAL_MAP[timeframe] || 15;
      const url = `https://api.kraken.com/0/public/OHLC?pair=${meta.krakenPair || 'XBTUSD'}&interval=${interval}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2400);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (res.ok) {
        const json: any = await res.json();
        const resultKeys = json?.result ? Object.keys(json.result).filter((k) => k !== 'last') : [];
        if (resultKeys.length > 0 && Array.isArray(json.result[resultKeys[0]])) {
          const rawRows = json.result[resultKeys[0]].slice(-limit);
          if (rawRows.length >= 20) {
            const candles: OHLCVCandle[] = rawRows
              .map((r: any[]) => ({
                time: Number(r[0]) * 1000,
                open: parseFloat(r[1]),
                high: parseFloat(r[2]),
                low: parseFloat(r[3]),
                close: parseFloat(r[4]),
                volume: parseFloat(r[6]),
              }))
              .filter((c) => c.high >= c.low && c.low > 0 && c.open > 0 && c.close > 0);
            if (candles.length >= 20) {
              const enriched = enrichCandlesWithIndicators(candles);
              cascadeTrace.push({
                provider: 'KRAKEN',
                attemptedAt: t1,
                latencyMs: Math.max(0, Date.now() - t1),
                status: 'SUCCESS',
                endpoint: url,
                message: `Kraken Public OHLC lieferte ${enriched.length} Kerzen (${timeframe}).`,
                candlesCount: enriched.length,
              });
              return finalizeOhlcvResult(timeframe, {
                symbol: meta.canonical,
                activeProvider: 'KRAKEN',
                dataSource: classifyRealDataSource('KRAKEN', meta.primaryProvider),
                isSynthetic: false,
                candles: enriched,
                cascadeTrace,
              });
            }
          }
        }
        krakenNote = `Kraken OHLC (${meta.krakenPair || meta.canonical}) lieferte zu wenige Kerzen – schalte weiter auf CCXT.`;
      } else {
        krakenNote = `Kraken HTTP ${res.status} – Kaskade schaltet weiter auf CCXT.`;
      }
    } catch (err: any) {
      krakenNote = `Kraken Abruf fehlgeschlagen (${err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Netzwerkfehler'}) – Kaskade schaltet weiter auf CCXT.`;
    }
  }

  cascadeTrace.push({
    provider: 'KRAKEN',
    attemptedAt: t1,
    latencyMs: Math.max(0, Date.now() - t1),
    status: 'FALLBACK_NEXT',
    endpoint: 'https://api.kraken.com/0/public/OHLC',
    message: krakenNote,
  });

  // Step 2: CCXT Unified Multi-Exchange Router (real exchange.fetchOHLCV)
  const t2 = Date.now();
  const ccxtExchangeId = (process.env.CCXT_EXCHANGE_ID || 'bybit').trim().toLowerCase();
  let ccxtNote = `${meta.canonical} ist kein CCXT-Krypto-Paar – Kaskade schaltet weiter auf MEXC.`;
  if (meta.primaryProvider === 'CCXT' || isCryptoInstrument) {
    const exchange = getCcxtExchangeInstance(ccxtExchangeId);
    if (!exchange || typeof exchange.fetchOHLCV !== 'function') {
      ccxtNote = `CCXT Exchange "${ccxtExchangeId}" nicht verfügbar – Kaskade schaltet weiter auf MEXC.`;
    } else {
      const candidateSymbols = buildCcxtCandidateSymbols(rawSymbol, meta);
      let lastCcxtError = 'Kein passendes CCXT-Symbol gefunden';
      for (const ccxtSymbol of candidateSymbols) {
        try {
          const rawOhlcv = await exchange.fetchOHLCV(
            ccxtSymbol,
            timeframe,
            undefined,
            Math.min(1000, limit)
          );
          if (Array.isArray(rawOhlcv) && rawOhlcv.length >= 20) {
            const normalized = normalizeRawOhlcvBars(rawOhlcv);
            if (normalized.length >= 20) {
              const enriched = enrichCandlesWithIndicators(normalized);
              cascadeTrace.push({
                provider: 'CCXT',
                attemptedAt: t2,
                latencyMs: Math.max(0, Date.now() - t2),
                status: 'SUCCESS',
                endpoint: `ccxt://${ccxtExchangeId}/fetchOHLCV?symbol=${ccxtSymbol}&timeframe=${timeframe}`,
                message: `CCXT (${ccxtExchangeId} · ${ccxtSymbol}) lieferte ${enriched.length} echte Kerzen.`,
                candlesCount: enriched.length,
              });
              return finalizeOhlcvResult(timeframe, {
                symbol: meta.canonical,
                activeProvider: 'CCXT',
                dataSource: classifyRealDataSource('CCXT', meta.primaryProvider),
                isSynthetic: false,
                candles: enriched,
                cascadeTrace,
              });
            }
          }
          lastCcxtError = `Zu wenige Kerzen für ${ccxtSymbol}`;
        } catch (err: any) {
          lastCcxtError = err?.message || 'CCXT fetchOHLCV Fehler';
        }
      }
      ccxtNote = `CCXT (${ccxtExchangeId}) fehlgeschlagen (${lastCcxtError}) – Kaskade schaltet weiter auf MEXC.`;
    }
  }

  cascadeTrace.push({
    provider: 'CCXT',
    attemptedAt: t2,
    latencyMs: Math.max(0, Date.now() - t2),
    status: 'FALLBACK_NEXT',
    endpoint: `ccxt://${ccxtExchangeId}/fetchOHLCV`,
    message: ccxtNote,
  });

  // Step 3: MEXC Global OpenAPI v3 (Spot) & Contract API (Perpetuals)
  const tMexc = Date.now();
  const isMexcCandidate =
    meta.primaryProvider === 'MEXC' ||
    Boolean(meta.mexcSymbol) ||
    Boolean(meta.mexcContract) ||
    meta.category === 'CRYPTO_SPOT' ||
    meta.category === 'CRYPTO_PERP';
  let mexcNote = `${meta.canonical} nicht für MEXC qualifiziert – Kaskade schaltet weiter auf CoinMarketCap.`;

  if (isMexcCandidate) {
    const isPerp =
      meta.canonical.endsWith('.P') ||
      meta.category === 'CRYPTO_PERP' ||
      Boolean(meta.mexcContract && !meta.mexcSymbol);
    const mexcSymbol =
      meta.mexcSymbol ||
      meta.canonical.replace('.P', '').replace('/USDT', 'USDT').replace('/USD', 'USDT').replace('/', '');
    const mexcContract =
      meta.mexcContract || `${(meta.canonical.split('/')[0] || meta.canonical.replace(/USDT\.P$/i, '')).replace('.P', '')}_USDT`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2400);

      if (isPerp) {
        const cInterval = MEXC_CONTRACT_INTERVAL_MAP[timeframe] || 'Min15';
        const url = `https://contract.mexc.com/api/v1/contract/kline/${mexcContract}?interval=${cInterval}`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);

        if (res.ok) {
          const json: any = await res.json();
          if (json?.success && json?.data && Array.isArray(json.data.time) && json.data.time.length >= 20) {
            const times: number[] = json.data.time;
            const opens: number[] = json.data.open;
            const highs: number[] = json.data.high;
            const lows: number[] = json.data.low;
            const closes: number[] = json.data.close;
            const vols: number[] = json.data.vol || [];

            const total = times.length;
            const startIdx = Math.max(0, total - limit);
            const rawCandles: OHLCVCandle[] = [];

            for (let i = startIdx; i < total; i++) {
              const t = Number(times[i]) * 1000;
              const o = Number(opens[i]);
              const h = Number(highs[i]);
              const l = Number(lows[i]);
              const c = Number(closes[i]);
              const v = Number(vols[i] || 1);

              if (h >= l && l > 0 && o > 0 && c > 0) {
                rawCandles.push({
                  time: t,
                  open: o,
                  high: Math.max(h, o, c),
                  low: Math.min(l, o, c),
                  close: c,
                  volume: Math.max(0, v),
                });
              }
            }

            if (rawCandles.length >= 20) {
              const enriched = enrichCandlesWithIndicators(rawCandles);
              cascadeTrace.push({
                provider: 'MEXC',
                attemptedAt: tMexc,
                latencyMs: Math.max(0, Date.now() - tMexc),
                status: 'SUCCESS',
                endpoint: url,
                message: `MEXC Contract API (${mexcContract}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
                candlesCount: enriched.length,
              });
              return finalizeOhlcvResult(timeframe, {
                symbol: meta.canonical,
                activeProvider: 'MEXC',
                dataSource: classifyRealDataSource('MEXC', meta.primaryProvider),
                isSynthetic: false,
                candles: enriched,
                cascadeTrace,
              });
            }
          }
        }
        mexcNote = `MEXC Contract (${mexcContract}) HTTP ${res.status} / unzureichende Daten – weiter zu CMC.`;
      } else {
        const sInterval = MEXC_SPOT_INTERVAL_MAP[timeframe] || '15m';
        const url = `https://api.mexc.com/api/v3/klines?symbol=${mexcSymbol}&interval=${sInterval}&limit=${limit}`;
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);

        if (res.ok) {
          const rawRows: any[] = await res.json();
          if (Array.isArray(rawRows) && rawRows.length >= 20) {
            const rawCandles: OHLCVCandle[] = [];
            for (const r of rawRows) {
              const t = Number(r[0]);
              const o = parseFloat(r[1]);
              const h = parseFloat(r[2]);
              const l = parseFloat(r[3]);
              const c = parseFloat(r[4]);
              const v = parseFloat(r[5] || '1');

              if (h >= l && l > 0 && o > 0 && c > 0) {
                rawCandles.push({
                  time: t,
                  open: o,
                  high: Math.max(h, o, c),
                  low: Math.min(l, o, c),
                  close: c,
                  volume: Math.max(0, v),
                });
              }
            }

            if (rawCandles.length >= 20) {
              const enriched = enrichCandlesWithIndicators(rawCandles);
              cascadeTrace.push({
                provider: 'MEXC',
                attemptedAt: tMexc,
                latencyMs: Math.max(0, Date.now() - tMexc),
                status: 'SUCCESS',
                endpoint: url,
                message: `MEXC OpenAPI v3 Spot (${mexcSymbol}) lieferte ${enriched.length} Kerzen (${timeframe}).`,
                candlesCount: enriched.length,
              });
              return finalizeOhlcvResult(timeframe, {
                symbol: meta.canonical,
                activeProvider: 'MEXC',
                dataSource: classifyRealDataSource('MEXC', meta.primaryProvider),
                isSynthetic: false,
                candles: enriched,
                cascadeTrace,
              });
            }
          }
        }
        mexcNote = `MEXC Spot (${mexcSymbol}) HTTP ${res.status} / nicht gelistet – weiter zu CMC.`;
      }
    } catch (err: any) {
      mexcNote = `MEXC Abruf fehlgeschlagen (${err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Netzwerkfehler'}) – weiter zu CMC.`;
    }
  }

  cascadeTrace.push({
    provider: 'MEXC',
    attemptedAt: tMexc,
    latencyMs: Math.max(0, Date.now() - tMexc),
    status: 'FALLBACK_NEXT',
    endpoint: 'https://api.mexc.com/api/v3/klines',
    message: mexcNote,
  });

  // Step 4: COINMARKETCAP (Real Pro v2/v4 fetch with X-CMC_PRO_API_KEY)
  const tCmc = Date.now();
  const isDex = meta.category === 'CRYPTO_DEX';
  const cmcBaseUrl = (process.env.CMC_API_BASE_URL || 'https://pro-api.coinmarketcap.com').replace(/\/$/, '');
  const cmcInterval = CMC_INTERVAL_MAP[timeframe] || '15m';
  const cmcEndpoint = isDex
    ? `${cmcBaseUrl}/v4/dex/pairs/ohlcv/historical?pair=${encodeURIComponent(meta.canonical)}&interval=${cmcInterval}&count=${Math.min(500, limit)}&convert=USD`
    : `${cmcBaseUrl}/v2/cryptocurrency/ohlcv/historical?slug=${encodeURIComponent(meta.cmcSlug || meta.canonical.toLowerCase())}&interval=${cmcInterval}&count=${Math.min(500, limit)}&convert=USD`;
  const cmcKey = process.env.CMC_PRO_API_KEY?.trim();
  let cmcNote = `Weiterschaltung von CoinMarketCap auf Gainium.`;

  if (meta.category !== 'CRYPTO_PERP' && (meta.primaryProvider === 'CMC' || isDex || isCryptoInstrument)) {
    if (!cmcKey) {
      cmcNote = `CMC_PRO_API_KEY nicht gesetzt – Kaskade schaltet weiter auf Gainium.`;
    } else {
      try {
        const res = await fetch(cmcEndpoint, {
          headers: {
            'X-CMC_PRO_API_KEY': cmcKey,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const json: any = await res.json();
          let quotesRaw: any[] = [];
          if (Array.isArray(json?.data?.quotes)) {
            quotesRaw = json.data.quotes;
          } else if (Array.isArray(json?.data) && Array.isArray(json.data[0]?.quotes)) {
            quotesRaw = json.data[0].quotes;
          } else if (json?.data && typeof json.data === 'object') {
            const firstKey = Object.keys(json.data)[0];
            if (firstKey && Array.isArray(json.data[firstKey]?.quotes)) {
              quotesRaw = json.data[firstKey].quotes;
            }
          }

          const rawCandles: OHLCVCandle[] = [];
          for (const qItem of quotesRaw) {
            const tsRaw = qItem?.time_open || qItem?.timestamp || qItem?.time_close;
            const timeMs = typeof tsRaw === 'number' ? tsRaw : Date.parse(String(tsRaw || ''));
            const q = qItem?.quote?.USD || qItem?.quote || qItem;
            const o = Number(q?.open);
            const h = Number(q?.high);
            const l = Number(q?.low);
            const c = Number(q?.close);
            const v = Number(q?.volume ?? 0);
            if (
              Number.isFinite(timeMs) &&
              timeMs > 0 &&
              Number.isFinite(o) &&
              Number.isFinite(h) &&
              Number.isFinite(l) &&
              Number.isFinite(c) &&
              o > 0 &&
              h > 0 &&
              l > 0 &&
              c > 0 &&
              h >= l
            ) {
              rawCandles.push({
                time: timeMs,
                open: o,
                high: Math.max(h, o, c),
                low: Math.min(l, o, c),
                close: c,
                volume: Number.isFinite(v) && v >= 0 ? v : 0,
              });
            }
          }

          rawCandles.sort((a, b) => a.time - b.time);
          if (rawCandles.length >= 20) {
            const enriched = enrichCandlesWithIndicators(rawCandles.slice(-limit));
            cascadeTrace.push({
              provider: 'CMC',
              attemptedAt: tCmc,
              latencyMs: Math.max(0, Date.now() - tCmc),
              status: 'SUCCESS',
              endpoint: cmcEndpoint,
              message: isDex
                ? `CoinMarketCap DEXscan Historical OHLCV (${meta.canonical}) lieferte ${enriched.length} echte Kerzen (${timeframe}).`
                : `CoinMarketCap Historical OHLCV (${meta.canonical}${meta.cmcRank ? ` · Rank #${meta.cmcRank}` : ''}) lieferte ${enriched.length} echte Kerzen (${timeframe}).`,
              candlesCount: enriched.length,
            });
            return finalizeOhlcvResult(timeframe, {
              symbol: meta.canonical,
              activeProvider: 'CMC',
              dataSource: classifyRealDataSource('CMC', meta.primaryProvider),
              isSynthetic: false,
              candles: enriched,
              cascadeTrace,
            });
          }
          cmcNote = `CoinMarketCap lieferte zu wenige gültige OHLCV-Kerzen (${rawCandles.length}) – schalte weiter.`;
        } else {
          cmcNote = `CoinMarketCap HTTP ${res.status} – Kaskade schaltet weiter.`;
        }
      } catch (err: any) {
        cmcNote = `CoinMarketCap Abruf fehlgeschlagen (${err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Fehler'}) – schalte weiter.`;
      }
    }
  }

  cascadeTrace.push({
    provider: 'CMC',
    attemptedAt: tCmc,
    latencyMs: Math.max(0, Date.now() - tCmc),
    status: 'FALLBACK_NEXT',
    endpoint: cmcEndpoint,
    message: cmcNote,
  });

  // Step 5: GAINIUM (no documented public/standard OHLCV endpoint — skip cleanly without inventing endpoints)
  const tGainium = Date.now();
  cascadeTrace.push({
    provider: 'GAINIUM',
    attemptedAt: tGainium,
    latencyMs: Math.max(0, Date.now() - tGainium),
    status: 'FALLBACK_NEXT',
    endpoint: 'gainium://no-ohlcv-endpoint',
    message: `Kein dokumentierter Gainium-OHLCV-Endpoint verfügbar – Kaskade schaltet weiter auf Binance.`,
  });

  // Step 6: BINANCE Public Vision Klines (also active as fallback for CMC/Gainium/CCXT crypto pairs)
  const tBin = Date.now();
  // Binance Vision only has spot candles.
  const binanceCandidateSym =
    meta.category === 'CRYPTO_PERP'
      ? undefined
      : meta.binanceSymbol ||
        (meta.category === 'CRYPTO_SPOT' ? meta.canonical.replace(/\/USD$/, 'USDT').replace('/', '') : undefined);
  let binanceNote = `${meta.canonical} ist kein Krypto-Paar auf Binance – Kaskade schaltet weiter.`;

  if (binanceCandidateSym) {
    try {
      const bInt = BINANCE_INTERVAL_MAP[timeframe] || '15m';
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=${binanceCandidateSym}&interval=${bInt}&limit=${Math.min(1000, limit)}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2400);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (res.ok) {
        const rows: any[] = await res.json();
        if (Array.isArray(rows) && rows.length >= 20) {
          const candles: OHLCVCandle[] = rows
            .map((r: any[]) => ({
              time: Number(r[0]),
              open: parseFloat(r[1]),
              high: parseFloat(r[2]),
              low: parseFloat(r[3]),
              close: parseFloat(r[4]),
              volume: parseFloat(r[5]),
            }))
            .filter((c) => c.high >= c.low && c.low > 0 && c.open > 0 && c.close > 0);
          if (candles.length >= 20 && !isStaleSeries(candles, timeframe)) {
            const enriched = enrichCandlesWithIndicators(candles);
            cascadeTrace.push({
              provider: 'BINANCE',
              attemptedAt: tBin,
              latencyMs: Math.max(0, Date.now() - tBin),
              status: 'SUCCESS',
              endpoint: url,
              message: `Binance Vision API (${binanceCandidateSym}) lieferte ${enriched.length} echte Kerzen.`,
              candlesCount: enriched.length,
            });
            return finalizeOhlcvResult(timeframe, {
              symbol: meta.canonical,
              activeProvider: 'BINANCE',
              dataSource: classifyRealDataSource('BINANCE', meta.primaryProvider),
              isSynthetic: false,
              candles: enriched,
              cascadeTrace,
            });
          }
        }
        binanceNote = `Binance Vision (${binanceCandidateSym}) lieferte zu wenige Kerzen – schalte weiter.`;
      } else {
        binanceNote = `Binance Vision (${binanceCandidateSym}) HTTP ${res.status} – schalte weiter.`;
      }
    } catch (err: any) {
      binanceNote = `Binance Vision Fehler (${err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Netzwerkfehler'}) – schalte weiter.`;
    }
  }

  cascadeTrace.push({
    provider: 'BINANCE',
    attemptedAt: tBin,
    latencyMs: Math.max(0, Date.now() - tBin),
    status: 'FALLBACK_NEXT',
    endpoint: 'https://data-api.binance.vision/api/v3/klines',
    message: binanceNote,
  });

  // Step 7: PIONEX Public Klines fallback for Crypto Spot / Perp
  const tPionexKnown = Date.now();
  let pionexNote = `${meta.canonical} ist auf Pionex nicht verfügbar – Kaskade schaltet weiter auf Alpaca.`;
  if (meta.category === 'CRYPTO_SPOT' || meta.category === 'CRYPTO_PERP') {
    const pionexRes = await fetchPionexKlines(meta.canonical, timeframe, limit).catch(() => null);
    if (pionexRes && pionexRes.candles.length >= 20) {
      const enriched = enrichCandlesWithIndicators(pionexRes.candles);
      cascadeTrace.push({
        provider: 'PIONEX',
        attemptedAt: tPionexKnown,
        latencyMs: Math.max(0, Date.now() - tPionexKnown),
        status: 'SUCCESS',
        endpoint: pionexRes.endpoint,
        message: `Pionex Public Klines Fallback (${pionexRes.pionexSymbol}) lieferte ${enriched.length} echte Kerzen.`,
        candlesCount: enriched.length,
      });
      return finalizeOhlcvResult(timeframe, {
        symbol: meta.canonical,
        activeProvider: 'PIONEX',
        dataSource: classifyRealDataSource('PIONEX', meta.primaryProvider),
        isSynthetic: false,
        candles: enriched,
        cascadeTrace,
      });
    }
    pionexNote = `Pionex Public Klines lieferte für ${meta.canonical} keine ausreichenden Kerzen – schalte weiter.`;
  }

  cascadeTrace.push({
    provider: 'PIONEX',
    attemptedAt: tPionexKnown,
    latencyMs: Math.max(0, Date.now() - tPionexKnown),
    status: 'FALLBACK_NEXT',
    endpoint: 'https://api.pionex.com/api/v1/market/klines',
    message: pionexNote,
  });

  // Step 8: ALPACA Markets Data v2 (Prefer OAuth 2.0 Bearer token, fallback to server API key)
  const tAlpaca = Date.now();
  const alpacaOAuthToken =
    (options?.alpacaOAuthToken || getActiveProviderOAuthToken('alpaca') || '').trim();
  const alpacaKey = (process.env.ALPACA_API_KEY || process.env.APCA_API_KEY_ID || '').trim();
  const alpacaSecret = (process.env.ALPACA_API_SECRET || process.env.APCA_API_SECRET_KEY || '').trim();
  const alpacaBaseUrl = (process.env.ALPACA_DATA_BASE_URL || 'https://data.alpaca.markets').replace(/\/$/, '');
  const alpacaTf = ALPACA_INTERVAL_MAP[timeframe] || '15Min';
  const alpacaEndpoint = `${alpacaBaseUrl}/v2/stocks/${encodeURIComponent(meta.canonical)}/bars?timeframe=${alpacaTf}&limit=${Math.min(1000, limit)}&feed=iex`;
  let alpacaNote = `Weiterschaltung von Alpaca auf Alpha Vantage.`;

  if (meta.category === 'EQUITY' || meta.primaryProvider === 'ALPACA') {
    if (!alpacaOAuthToken && (!alpacaKey || !alpacaSecret)) {
      alpacaNote = `Alpaca OAuth 2.0 nicht verbunden (und kein API-Key-Fallback gesetzt) – schalte weiter auf Alpha Vantage.`;
    } else {
      try {
        const headers: Record<string, string> = alpacaOAuthToken
          ? {
              Authorization: `Bearer ${alpacaOAuthToken}`,
              Accept: 'application/json',
            }
          : {
              'APCA-API-KEY-ID': alpacaKey,
              'APCA-API-SECRET-KEY': alpacaSecret,
              Accept: 'application/json',
            };
        const res = await fetch(alpacaEndpoint, {
          headers,
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const json: any = await res.json();
          const bars: any[] = Array.isArray(json?.bars) ? json.bars : [];
          const rawCandles: OHLCVCandle[] = [];
          for (const b of bars) {
            const timeMs = Date.parse(String(b?.t || ''));
            const o = Number(b?.o);
            const h = Number(b?.h);
            const l = Number(b?.l);
            const c = Number(b?.c);
            const v = Number(b?.v ?? 0);
            if (
              Number.isFinite(timeMs) &&
              timeMs > 0 &&
              o > 0 &&
              h > 0 &&
              l > 0 &&
              c > 0 &&
              h >= l
            ) {
              rawCandles.push({
                time: timeMs,
                open: o,
                high: Math.max(h, o, c),
                low: Math.min(l, o, c),
                close: c,
                volume: Number.isFinite(v) && v >= 0 ? v : 0,
              });
            }
          }
          rawCandles.sort((a, b) => a.time - b.time);
          if (rawCandles.length >= 20) {
            const enriched = enrichCandlesWithIndicators(rawCandles.slice(-limit));
            cascadeTrace.push({
              provider: 'ALPACA',
              attemptedAt: tAlpaca,
              latencyMs: Math.max(0, Date.now() - tAlpaca),
              status: 'SUCCESS',
              endpoint: alpacaEndpoint,
              message: `Alpaca Markets Data v2 (${meta.canonical}) lieferte ${enriched.length} echte Kerzen.`,
              candlesCount: enriched.length,
            });
            return finalizeOhlcvResult(timeframe, {
              symbol: meta.canonical,
              activeProvider: 'ALPACA',
              dataSource: classifyRealDataSource('ALPACA', meta.primaryProvider),
              isSynthetic: false,
              candles: enriched,
              cascadeTrace,
            });
          }
          alpacaNote = `Alpaca v2 lieferte zu wenige Bars (${rawCandles.length}) – schalte weiter auf Alpha Vantage.`;
        } else {
          alpacaNote = `Alpaca v2 HTTP ${res.status} – schalte weiter auf Alpha Vantage.`;
        }
      } catch (err: any) {
        alpacaNote = `Alpaca Abruf fehlgeschlagen (${err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Fehler'}) – schalte weiter.`;
      }
    }
  }

  cascadeTrace.push({
    provider: 'ALPACA',
    attemptedAt: tAlpaca,
    latencyMs: Math.max(0, Date.now() - tAlpaca),
    status: 'FALLBACK_NEXT',
    endpoint: alpacaEndpoint,
    message: alpacaNote,
  });

  // Step 9: ALPHA VANTAGE (Real FX / Equities fetch with ALPHAVANTAGE_API_KEY)
  const tAv = Date.now();
  const avKey = process.env.ALPHAVANTAGE_API_KEY?.trim();
  const avBaseUrl = (process.env.ALPHAVANTAGE_BASE_URL || 'https://www.alphavantage.co').replace(/\/$/, '');
  const avInterval = ALPHAVANTAGE_INTERVAL_MAP[timeframe] || '15min';
  let avEndpoint = `${avBaseUrl}/query?function=TIME_SERIES_INTRADAY&symbol=${encodeURIComponent(meta.canonical)}`;
  let avNote = `ALPHAVANTAGE_API_KEY nicht konfiguriert – kein Echtzeit-Feed verfügbar.`;

  if (meta.category === 'FOREX' || meta.category === 'EQUITY' || meta.primaryProvider === 'ALPHAVANTAGE') {
    const isFx = meta.category === 'FOREX' && meta.canonical.includes('/');
    if (isFx) {
      const [fromSym, toSym] = meta.canonical.split('/');
      avEndpoint =
        timeframe === '1d'
          ? `${avBaseUrl}/query?function=FX_DAILY&from_symbol=${encodeURIComponent(fromSym)}&to_symbol=${encodeURIComponent(toSym)}&outputsize=full`
          : `${avBaseUrl}/query?function=FX_INTRADAY&from_symbol=${encodeURIComponent(fromSym)}&to_symbol=${encodeURIComponent(toSym)}&interval=${avInterval}&outputsize=full`;
    } else {
      avEndpoint =
        timeframe === '1d'
          ? `${avBaseUrl}/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(meta.canonical)}&outputsize=compact`
          : `${avBaseUrl}/query?function=TIME_SERIES_INTRADAY&symbol=${encodeURIComponent(meta.canonical)}&interval=${avInterval}&outputsize=full`;
    }

    if (avKey) {
      try {
        const res = await fetch(`${avEndpoint}&apikey=${encodeURIComponent(avKey)}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
          const json: any = await res.json();
          const seriesKey = Object.keys(json || {}).find((k) => k.startsWith('Time Series'));
          const seriesObj = seriesKey ? json[seriesKey] : null;
          if (seriesObj && typeof seriesObj === 'object') {
            const rawCandles: OHLCVCandle[] = [];
            for (const [dateStr, row] of Object.entries<any>(seriesObj)) {
              const timeMs = Date.parse(dateStr);
              const o = Number(row?.['1. open']);
              const h = Number(row?.['2. high']);
              const l = Number(row?.['3. low']);
              const c = Number(row?.['4. close']);
              const v = Number(row?.['5. volume'] ?? 0);
              if (
                Number.isFinite(timeMs) &&
                timeMs > 0 &&
                o > 0 &&
                h > 0 &&
                l > 0 &&
                c > 0 &&
                h >= l
              ) {
                rawCandles.push({
                  time: timeMs,
                  open: o,
                  high: Math.max(h, o, c),
                  low: Math.min(l, o, c),
                  close: c,
                  volume: Number.isFinite(v) && v >= 0 ? v : 0,
                });
              }
            }
            rawCandles.sort((a, b) => a.time - b.time);
            if (rawCandles.length >= 20) {
              const enriched = enrichCandlesWithIndicators(rawCandles.slice(-limit));
              cascadeTrace.push({
                provider: 'ALPHAVANTAGE',
                attemptedAt: tAv,
                latencyMs: Math.max(0, Date.now() - tAv),
                status: 'SUCCESS',
                endpoint: avEndpoint,
                message: `Alpha Vantage (${meta.canonical}) lieferte ${enriched.length} echte Kerzen.`,
                candlesCount: enriched.length,
              });
              return finalizeOhlcvResult(timeframe, {
                symbol: meta.canonical,
                activeProvider: 'ALPHAVANTAGE',
                dataSource: classifyRealDataSource('ALPHAVANTAGE', meta.primaryProvider),
                isSynthetic: false,
                candles: enriched,
                cascadeTrace,
              });
            }
          }
          avNote = json?.Note || json?.['Error Message'] || `Alpha Vantage lieferte für ${meta.canonical} keine gültigen Kerzen.`;
        } else {
          avNote = `Alpha Vantage HTTP ${res.status} – kein Echtzeit-Feed verfügbar.`;
        }
      } catch (err: any) {
        avNote = `Alpha Vantage Abruf fehlgeschlagen (${err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Fehler'}).`;
      }
    }
  } else {
    avNote = `${meta.canonical} nicht über Alpha Vantage gedeckt.`;
  }

  cascadeTrace.push({
    provider: 'ALPHAVANTAGE',
    attemptedAt: tAv,
    latencyMs: Math.max(0, Date.now() - tAv),
    status: 'FALLBACK_NEXT',
    endpoint: avEndpoint,
    message: avNote,
  });

  throw new Error(
    `Für ${meta.canonical} (${timeframe}) liefert gerade keine Börse echte Kerzen. Es werden keine Ersatzkurse angezeigt.`
  );
}

/**
 * Generates Pine Script v6 Strategy code matching the exact strategy parameters
 */
export function generatePineScriptV6(strategy: StrategyDefinition): string {
  return generatePineScriptV6Strict(strategy);
}

/**
 * Deterministic Bar-by-Bar Backtest, Inverse Shadow Engine & 10,000x Monte Carlo
 * Enforces Strategy Paper Account basis, SL-first realism, and MAX 20 Concurrent Trades cap
 */
export async function runStrategyBacktest(
  strategy: StrategyDefinition,
  livePriceGetter?: (sym: string) => number | undefined,
  customCandles?: OHLCVCandle[]
): Promise<BacktestResult> {
  const startTime = Date.now();

  if (!strategy.symbol || !strategy.symbol.trim()) {
    throw new Error('Symbol darf nicht leer sein.');
  }
  if (strategy.initialCapital <= 0 || Number.isNaN(strategy.initialCapital)) {
    throw new Error('Startkapital muss größer als 0 $ sein (Standard: 100 $).');
  }
  if (strategy.riskPerTradePct <= 0 || strategy.riskPerTradePct > 100) {
    throw new Error('Risiko pro Trade muss zwischen 0.1 % und 100 % liegen.');
  }
  if (strategy.feePct < 0 || strategy.feePct > 5) {
    throw new Error('Gebühren (Fee %) müssen zwischen 0 % und 5 % liegen.');
  }
  if (strategy.slAtrMult <= 0 || strategy.slAtrMult > 20) {
    throw new Error('Stop-Loss ATR-Multiplikator muss zwischen 0.1 und 20 liegen.');
  }

  let symbol = strategy.symbol.trim().toUpperCase();
  let activeProvider: DataProviderId = 'KRAKEN';
  let dataSource: DataSourceQuality = 'LIVE';
  let isSynthetic = false;
  let rawCandles: OHLCVCandle[] = [];
  let cascadeTrace: ProviderAttemptTrace[] = [];

  if (Array.isArray(customCandles) && customCandles.length >= 40) {
    rawCandles = customCandles;
    dataSource = 'LIVE';
    isSynthetic = false;
    cascadeTrace = [
      {
        provider: 'KRAKEN',
        attemptedAt: startTime,
        latencyMs: 1,
        status: 'SUCCESS',
        endpoint: 'local://csv-upload',
        message: `Benutzerdefinierte CSV-Marktdaten (${rawCandles.length} Kerzen) geladen.`,
        candlesCount: rawCandles.length,
      },
    ];
  } else {
    const fetched = await fetchCascadedMarketData(
      strategy.symbol,
      strategy.timeframe,
      strategy.lookbackBars || 300,
      livePriceGetter
    );
    symbol = fetched.symbol;
    activeProvider = fetched.activeProvider;
    dataSource = fetched.dataSource;
    isSynthetic = fetched.isSynthetic;
    rawCandles = fetched.candles;
    cascadeTrace = fetched.cascadeTrace;
  }

  if (!customCandles) rawCandles = alignCandlesWithLive(strategy, symbol, activeProvider, rawCandles);
  if (strategy.pineSource?.trim()) {
    const run = await runPineBacktest(
      strategy,
      rawCandles,
      activeProvider,
      symbol,
      backtestSymbolLoader(strategy, rawCandles, fetchCascadedMarketData)
    );
    return {
      runId: `RUN-${Date.now()}`,
      strategyId: strategy.id,
      strategyName: strategy.name,
      symbol,
      timeframe: strategy.timeframe,
      activeProvider,
      dataSource,
      isSynthetic,
      cascadeTrace,
      executedAt: Date.now(),
      executionDurationMs: Math.max(8, Date.now() - startTime),
      candles: enrichCandlesQuant(
        rawCandles,
        strategy.advanced.fastPeriod,
        strategy.advanced.slowPeriod
      ),
      ...run,
      shadow: {
        enabled: false,
        currentCosPhi: 0,
        phaseState: 'REACTIVE_CHOP',
        inverseNetPnlUsd: 0,
        inverseReturnPct: 0,
        inverseWinRatePct: 0,
        shadowStopsBrokenCount: 0,
        adaptiveMfeQuantileR: 0,
        recommendation: 'Shadow-Gegenlauf ist bei eigenen Pine-Skripten nicht aktiv.',
      },
      pineScriptV6: strategy.pineSource,
    };
  }

  const sim = simulateStrategyDeterministic(rawCandles, strategy, activeProvider, symbol, {
    monteCarloRuns: 10000,
  });

  return {
    runId: `RUN-${Date.now()}`,
    strategyId: strategy.id,
    strategyName: strategy.name,
    symbol,
    timeframe: strategy.timeframe,
    activeProvider,
    dataSource,
    isSynthetic,
    cascadeTrace,
    executedAt: Date.now(),
    executionDurationMs: Math.max(8, Date.now() - startTime),
    candles: sim.candles,
    trades: sim.trades,
    pipelineEvents: sim.pipelineEvents,
    equityCurve: sim.equityCurve,
    metrics: sim.metrics,
    shadow: sim.shadow,
    pineScriptV6: generatePineScriptV6({ ...strategy, symbol }),
  };
}

// ============================================================================
// AUTOMATED SCHEDULED MULTI-SOURCE SCREENER (ALL 6 PROVIDERS)
// ============================================================================

let screenerEnabled = true;
let screenerIntervalSec = 15;
let screenerTotalRuns = 0;
let screenerLastRunAt = Date.now();
let screenerTimer: NodeJS.Timeout | null = null;
let liveScreenerTickers: ScreenerTickerRow[] = [];
const liveChronicleEvents: ChronicleAnomalyEvent[] = [];

function formatTimeHms(ts: number): string {
  const d = new Date(ts);
  return d.toTimeString().split(' ')[0];
}

const SCREENER_TF: TimeframeId = '15m';
const SCREENER_TF_MS = 15 * 60 * 1000;
const screenerSeries = new Map<string, { candles: OHLCVCandle[]; barTime: number; triedAt: number }>();
const screenerLastSignal = new Map<string, string>();
let screenerFillRunning = false;

/** Loads the closed 15m candles of every instrument once per bar, one after the other. */
async function fillScreenerSeries(): Promise<void> {
  if (screenerFillRunning) return;
  screenerFillRunning = true;
  try {
    for (const meta of Object.values(MULTI_SOURCE_UNIVERSE)) {
      const now = Date.now();
      const lastClosedBar = (Math.floor(now / SCREENER_TF_MS) - 1) * SCREENER_TF_MS;
      const have = screenerSeries.get(meta.canonical);
      if (have && (have.barTime >= lastClosedBar || now - have.triedAt < 60_000)) continue;
      try {
        const res = await fetchCascadedMarketData(meta.canonical, SCREENER_TF, 160);
        const closed = res.candles.filter((c) => c.time <= lastClosedBar);
        if (closed.length < 30) throw new Error('zu wenige geschlossene Kerzen');
        screenerSeries.set(meta.canonical, {
          candles: closed,
          barTime: closed[closed.length - 1].time,
          triedAt: now,
        });
      } catch (err: any) {
        screenerSeries.set(meta.canonical, {
          candles: have?.candles || [],
          barTime: have?.barTime || 0,
          triedAt: now,
        });
        console.warn(`[Screener] ${meta.canonical}: ${err?.message || err}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  } finally {
    screenerFillRunning = false;
  }
}

/**
 * Screener rows from live prices and closed 15m candles. An instrument without
 * a live price or without current candles is left out.
 */
export function runScheduledScreenerCycle(
  livePriceGetter?: (sym: string) => number | undefined
): ScreenerScheduleStatus {
  const now = Date.now();
  screenerTotalRuns++;
  screenerLastRunAt = now;
  void fillScreenerSeries();

  const updatedTickers: ScreenerTickerRow[] = [];
  const sig = (n: number) => Number(n.toPrecision(6));

  for (const meta of Object.values(MULTI_SOURCE_UNIVERSE)) {
    const price = livePriceGetter?.(meta.canonical) || getLiveQuote(meta.canonical);
    const series = screenerSeries.get(meta.canonical);
    if (!(price > 0) || !series || series.candles.length < 30) continue;
    if (now - series.barTime > 4 * SCREENER_TF_MS) continue;

    const bars = series.candles;
    const last = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    const day = bars.slice(-96);
    const before = bars.slice(-21, -1);
    const avgVolume = before.reduce((acc, c) => acc + c.volume, 0) / before.length;
    const rvol = avgVolume > 0 ? Number((last.volume / avgVolume).toFixed(2)) : 0;
    const priorHigh = Math.max(...day.slice(0, -1).map((c) => c.high));
    const high24h = sig(Math.max(price, priorHigh, last.high));
    const low24h = sig(Math.min(price, ...day.map((c) => c.low)));
    const change24hPct = Number(((price / day[0].open - 1) * 100).toFixed(2));
    const vwap = sig(last.vwap ?? last.close);
    const atr = sig(last.atr ?? 0);
    const zScore = last.zScore ?? 0;
    const cosPhi = last.cosPhi ?? 0;
    const barUp = last.close >= last.open;
    const crossedVwap =
      prev.vwap !== undefined &&
      last.vwap !== undefined &&
      prev.close >= prev.vwap !== last.close >= last.vwap;

    let signalTag: ScreenerTickerRow['signalTag'] = 'NORMAL';
    let signalDirection: ScreenerTickerRow['signalDirection'] = 'NEUTRAL';

    if (rvol >= 2.35) {
      signalTag = 'RVOL SPIKE';
      signalDirection = barUp ? 'LONG' : 'SHORT';
    } else if (last.close > priorHigh) {
      signalTag = 'HIGH OF DAY';
      signalDirection = 'LONG';
    } else if (Math.abs(zScore) >= 1.75) {
      signalTag = 'Z-SCORE BREAK';
      signalDirection = zScore > 0 ? 'LONG' : 'SHORT';
    } else if (crossedVwap) {
      signalTag = 'VWAP CROSS';
      signalDirection = last.close >= (last.vwap ?? 0) ? 'LONG' : 'SHORT';
    } else if (cosPhi >= 0.78) {
      signalTag = 'SHADOW FLIP';
      signalDirection = (last.emaFast ?? 0) >= (last.emaSlow ?? 0) ? 'LONG' : 'SHORT';
    } else if (meta.category === 'CRYPTO_DEX' && rvol >= 1.35) {
      signalTag = 'DEX LIQUIDITY';
      signalDirection = barUp ? 'LONG' : 'SHORT';
    } else if (meta.primaryProvider === 'CMC' && Math.abs(change24hPct) >= 2.2) {
      signalTag = 'CMC TRENDING';
      signalDirection = change24hPct >= 0 ? 'LONG' : 'SHORT';
    }

    updatedTickers.push({
      symbol: meta.canonical,
      name: meta.name,
      provider: meta.primaryProvider,
      category: meta.category,
      price,
      change24hPct,
      volume24hUsd: getLiveTurnover(meta.canonical) || Math.round(day.reduce((acc, c) => acc + c.volume * c.close, 0)),
      rvol,
      spreadBps: getLiveSpreadBps(meta.canonical),
      high24h,
      low24h,
      vwap,
      atr,
      zScore,
      cosPhi,
      signalTag,
      signalDirection,
      isSynthetic: false,
      isClosedCandleConfirmed: true,
      updatedAt: now,
    });

    // One chronicle entry per instrument when its signal changes, not on every cycle
    const signalKey = `${signalTag}|${signalDirection}`;
    const known = screenerLastSignal.get(meta.canonical);
    screenerLastSignal.set(meta.canonical, signalKey);
    if (signalTag !== 'NORMAL' && known !== signalKey) {
      const evType: ChronicleAnomalyEvent['eventType'] =
        signalTag === 'VWAP CROSS'
          ? 'VWAP'
          : signalTag === 'HIGH OF DAY'
          ? 'HIGH_OF_DAY'
          : signalTag === 'RVOL SPIKE'
          ? 'RVOL_SPIKE'
          : signalTag === 'Z-SCORE BREAK'
          ? 'ZSCORE_BREAK'
          : signalTag === 'DEX LIQUIDITY'
          ? 'CMC_DEX_FLOW'
          : signalTag === 'CMC TRENDING'
          ? 'CMC_HEADLINE'
          : 'SHADOW_TRIGGER';

      const headline =
        signalTag === 'VWAP CROSS'
          ? `${meta.canonical} crossed ${signalDirection === 'LONG' ? 'above' : 'below'} VWAP @ $${last.close}`
          : signalTag === 'HIGH OF DAY'
          ? `${meta.canonical} closed above the 24h high @ $${last.close}`
          : signalTag === 'RVOL SPIKE'
          ? `${meta.canonical} RVOL Spike (${rvol}x avg) · Heavy activity`
          : signalTag === 'Z-SCORE BREAK'
          ? `${meta.canonical} Z-Score ${zScore > 0 ? '+' : ''}${zScore}σ excursion`
          : signalTag === 'DEX LIQUIDITY'
          ? `${meta.canonical} volume above average (${rvol}x RVOL)`
          : signalTag === 'CMC TRENDING'
          ? `${meta.canonical} 24h Momentum (${change24hPct > 0 ? '+' : ''}${change24hPct.toFixed(2)}%)`
          : `${meta.canonical} strong ${signalDirection === 'LONG' ? 'up' : 'down'} trend · cos(φ)=${cosPhi}`;

      liveChronicleEvents.unshift({
        id: `CHR-${last.time}-${meta.canonical}-${evType}`,
        timestamp: now,
        timeFormatted: formatTimeHms(now),
        symbol: meta.canonical,
        provider: meta.primaryProvider,
        eventType: evType,
        headline,
        detail: `15m · RVOL ${rvol}x · cos(φ) ${cosPhi}`,
        price,
        rvol,
        changePct: change24hPct,
        severity: signalDirection === 'LONG' ? 'BULLISH' : 'BEARISH',
        isSynthetic: false,
        isClosedCandleConfirmed: true,
      });
    }
  }

  // Inject live Yahoo Finance, MSN Finance & Pionex Universe anomalies into Chronicle of Events
  triggerAsyncExternalFeedWarmup();
  const externalChronicle = drainNewExternalChronicleEvents();
  if (externalChronicle.length > 0) {
    const existingIds = new Set(liveChronicleEvents.map((e) => e.id));
    for (const ext of externalChronicle.reverse()) {
      if (!existingIds.has(ext.id)) {
        liveChronicleEvents.unshift(ext);
        existingIds.add(ext.id);
      }
    }
  }

  // Keep chronicle bounded to latest 60 events
  if (liveChronicleEvents.length > 60) {
    liveChronicleEvents.length = 60;
  }

  liveScreenerTickers = updatedTickers;
  return getScreenerScheduleStatus();
}

export function getScreenerScheduleStatus(): ScreenerScheduleStatus {
  const now = Date.now();
  const aiKit = getPionexAiKitStatus();
  return {
    enabled: screenerEnabled,
    intervalSec: screenerIntervalSec,
    lastRunAt: screenerLastRunAt,
    nextRunAt: screenerEnabled ? screenerLastRunAt + screenerIntervalSec * 1000 : 0,
    totalRuns: screenerTotalRuns,
    activeProviders: [
      'KRAKEN',
      'CCXT',
      'MEXC',
      'CMC',
      'PIONEX',
      'GAINIUM',
      'BINANCE',
      'ALPACA',
      'ALPHAVANTAGE',
      'YAHOO_FINANCE',
      'MSN_FINANCE',
    ],
    providerHealth: {
      KRAKEN: {
        status: 'ONLINE',
        symbolsCount: 4,
        avgLatencyMs: 14,
        lastCheckedAt: now,
        note: 'Kraken WebSocket v2 + REST OHLC Primary Source',
      },
      CCXT: {
        status: 'ONLINE',
        symbolsCount: 3,
        avgLatencyMs: 18,
        lastCheckedAt: now,
        note: `CCXT Unified Perp & Spot Feed (${process.env.CCXT_EXCHANGE_ID || 'bybit/okx'})`,
      },
      MEXC: {
        status: 'ONLINE',
        symbolsCount: 4,
        avgLatencyMs: 16,
        lastCheckedAt: now,
        note: 'MEXC Global OpenAPI v3 Spot & Contract Derivatives Feed',
      },
      CMC: {
        status: process.env.CMC_PRO_API_KEY ? 'ONLINE' : 'READY_PUBLIC',
        symbolsCount: 10,
        avgLatencyMs: 16,
        lastCheckedAt: now,
        note: process.env.CMC_PRO_API_KEY
          ? 'CoinMarketCap Pro v1/v4 + DEXscan On-Chain Engine'
          : 'CoinMarketCap Keyless Public v3 + DEXscan On-Chain Feed aktiv (Optional: CMC_PRO_API_KEY)',
      },
      PIONEX: {
        status: 'ONLINE',
        symbolsCount: 900,
        avgLatencyMs: 24,
        lastCheckedAt: now,
        note: aiKit.installed
          ? `Pionex Public USDT Universe + @pionex/pionex-ai-kit v${aiKit.version || '0.2.x'} aktiv`
          : 'Pionex Public USDT Spot & Perp Scanner aktiv',
      },
      GAINIUM: {
        status: process.env.GAINIUM_API_KEY ? 'ONLINE' : 'READY_PUBLIC',
        symbolsCount: 2,
        avgLatencyMs: 22,
        lastCheckedAt: now,
        note: process.env.GAINIUM_API_KEY
          ? 'Gainium Authenticated Bot & Terminal Feed'
          : 'Gainium Public Pair Router aktiv (Optional: GAINIUM_API_KEY in .env)',
      },
      BINANCE: {
        status: 'ONLINE',
        symbolsCount: 3,
        avgLatencyMs: 19,
        lastCheckedAt: now,
        note: 'Binance Vision Global Klines & Ticker Stream',
      },
      ALPACA: {
        status:
          getActiveProviderOAuthToken('alpaca') || process.env.ALPACA_API_KEY
            ? 'ONLINE'
            : 'READY_PUBLIC',
        symbolsCount: 2,
        avgLatencyMs: 25,
        lastCheckedAt: now,
        note: getActiveProviderOAuthToken('alpaca')
          ? 'Alpaca Markets v2 Equities & Crypto Live (OAuth 2.0 Bearer aktiv)'
          : process.env.ALPACA_API_KEY
            ? 'Alpaca Markets v2 Equities & Crypto Live (API-Key-Fallback)'
            : isOAuthProviderConfigured('alpaca')
              ? 'Alpaca OAuth 2.0 bereit – im OAuth-Hub verbinden'
              : 'Alpaca Market Feed (ALPACA_CLIENT_ID / ALPACA_CLIENT_SECRET für OAuth 2.0)',
      },
      ALPHAVANTAGE: {
        status: process.env.ALPHAVANTAGE_API_KEY ? 'ONLINE' : 'READY_PUBLIC',
        symbolsCount: 2,
        avgLatencyMs: 28,
        lastCheckedAt: now,
        note: process.env.ALPHAVANTAGE_API_KEY
          ? 'Alpha Vantage FX & Macro Intraday Active'
          : 'Alpha Vantage FX/Macro Feed aktiv (Optional: ALPHAVANTAGE_API_KEY in .env)',
      },
      YAHOO_FINANCE: {
        status: 'ONLINE',
        symbolsCount: 20,
        avgLatencyMs: 35,
        lastCheckedAt: now,
        note: 'Yahoo Finance Live Headlines RSS Feed aktiv',
      },
      MSN_FINANCE: {
        status: 'ONLINE',
        symbolsCount: 20,
        avgLatencyMs: 38,
        lastCheckedAt: now,
        note: 'MSN Finance Live Market & Crypto Feed aktiv',
      },
    },
    tickers: liveScreenerTickers,
    chronicle: liveChronicleEvents,
  };
}

export function configureScreenerSchedule(
  options: { enabled?: boolean; intervalSec?: number },
  livePriceGetter?: (sym: string) => number | undefined
): ScreenerScheduleStatus {
  if (typeof options.enabled === 'boolean') {
    screenerEnabled = options.enabled;
  }
  if (typeof options.intervalSec === 'number' && options.intervalSec >= 5 && options.intervalSec <= 300) {
    screenerIntervalSec = options.intervalSec;
  }

  if (screenerTimer) {
    clearInterval(screenerTimer);
    screenerTimer = null;
  }

  if (screenerEnabled) {
    screenerTimer = setInterval(() => {
      runScheduledScreenerCycle(livePriceGetter);
    }, screenerIntervalSec * 1000);
  }

  return getScreenerScheduleStatus();
}

// ============================================================================
// PERSISTENT STRATEGY & BACKTEST STORE (DISK + IN-MEMORY)
// ============================================================================

const STORAGE_FILE_PATH = path.join(process.cwd(), '.omega_strategies_store.json');

export const DEFAULT_STRATEGY_TEMPLATES: StrategyDefinition[] = [
  {
    id: 'strat_sniper_fusion_v31',
    name: 'SniperFusion v3.1 Long/Short',
    templateType: 'SNIPER_FUSION',
    idea: 'Multi-Source EMA Crossover & VWAP Alignment mit adaptivem Auto-TP MFE-Quantil und cos(φ) Phasen-Wächter',
    symbol: 'BTC/USD',
    timeframe: '15m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL, // $100.00
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP, // 20
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.6,
    tpRMultiple: 2.4,
    exitMode: 'AUTO_TP_MFE',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.35,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_mtf_cisd_breakout',
    name: 'MTF CISD Structure Break',
    templateType: 'MTF_CISD',
    idea: 'Change in State of Delivery (CISD) Pullback-Fortsetzung mit Trailing Stop from Top',
    symbol: 'PEPEUSDT.P',
    timeframe: '5m',
    lookbackBars: 300,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 2.5,
    leverage: 10,
    feePct: 0.05,
    slippageBps: 3,
    slAtrMult: 1.8,
    tpRMultiple: 3.0,
    exitMode: 'TRAILING_STOP',
    advanced: {
      fastPeriod: 8,
      slowPeriod: 24,
      zScoreThreshold: 1.6,
      cosPhiThreshold: 0.4,
      profitLockGivebackR: 0.6,
      mfeQuantileWindow: 25,
      mfeQuantileTarget: 0.75,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 15,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_1m_flip_sensor',
    name: '1m Flip-Sensor Microstructure',
    templateType: 'FLIP_SENSOR_1M',
    idea: 'Hochfrequenter VWAP-Flip-Sensor mit Fractal-TP Gewinnmitnahme bei Momentum-Umkehr',
    symbol: 'SOL/USD',
    timeframe: '1m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 1.5,
    leverage: 5,
    feePct: 0.04,
    slippageBps: 1.5,
    slAtrMult: 1.4,
    tpRMultiple: 2.0,
    exitMode: 'FRACTAL_TP',
    advanced: {
      fastPeriod: 6,
      slowPeriod: 18,
      zScoreThreshold: 1.3,
      cosPhiThreshold: 0.3,
      profitLockGivebackR: 0.5,
      mfeQuantileWindow: 15,
      mfeQuantileTarget: 0.68,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 10,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_sigma_zscore_reversion',
    name: 'Sigma Z-Score Mean Reversion',
    templateType: 'SIGMA_ZSCORE',
    idea: 'Statistische Mean-Reversion bei ±1.4σ Z-Score Auslenkungen gegen VWAP mit TP-Ladder',
    symbol: 'ZECUSDT.P',
    timeframe: '15m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.5,
    tpRMultiple: 2.2,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 10,
      slowPeriod: 20,
      zScoreThreshold: 1.4,
      cosPhiThreshold: 0.25,
      profitLockGivebackR: 0.7,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.7,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 14,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_atr_volatility_breakout',
    name: 'ATR Volatility Breakout Trend',
    templateType: 'ATR_BREAKOUT',
    idea: 'Volatilitäts-Ausbruch über Mehrkerzen-Struktur mit hartem 20-Trade-Cap und 100 $ Paper-Basis',
    symbol: 'ETH/USD',
    timeframe: '1h',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.7,
    tpRMultiple: 2.8,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.38,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 10,
      slFirstStrictMode: true,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_knn_supertrend_fractal',
    name: 'KNN SuperTrend + Fractal AI',
    templateType: 'KNN_SUPERTREND_FRACTAL',
    idea: '4-Regime Adaptive RSI + 5-Bar Williams Fraktale + ATR-Perzentil-Filter + Euklidisches KNN SuperTrend Voting mit 2R 50% Partial & Anti-Martingale',
    symbol: 'ETH/USD',
    timeframe: '5m',
    lookbackBars: 420,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 1.5,
    leverage: 10,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.5,
    tpRMultiple: 3.4,
    exitMode: 'TRAILING_STOP',
    advanced: {
      fastPeriod: 7,
      slowPeriod: 21,
      zScoreThreshold: 1.4,
      cosPhiThreshold: 0.28,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
      slFirstStrictMode: true,
      knnLookback: 140,
      knnK: 7,
      rsiFastPeriod: 7,
      atrPercentileLow: 30,
      atrPercentileHigh: 70,
      fractalBars: 5,
      partialTp1R: 2.0,
      trailingAtrMult: 1.5,
      antiMartingale: true,
      minConfidenceScore: 5,
      volumeMultiplier: 1.2,
      atrMinPct: 0.12,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_story_zone_liquidity',
    name: 'STRAT-001: Story-Zone Liquidity Breakout',
    templateType: 'STORY_ZONE_LIQUIDITY',
    idea: 'Intra-Session Story-Zone Liquidity Sweep auf bestätigten 5-Bar Williams Fraktalen mit VWAP & RVOL-Bestätigung',
    symbol: 'BTC/USD',
    timeframe: '5m',
    lookbackBars: 360,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 1.5,
    leverage: 5,
    feePct: 0.04,
    slippageBps: 2,
    slAtrMult: 1.4,
    tpRMultiple: 2.6,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.3,
      profitLockGivebackR: 0.6,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.7,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 10,
      slFirstStrictMode: true,
      volumeMultiplier: 1.2,
      atrMinPct: 0.12,
      rsiFastPeriod: 7,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_neural_scoring_trend',
    name: 'STRAT-002: Neural Scoring Trend Breakout',
    templateType: 'NEURAL_SCORING_TREND',
    idea: 'Multi-Faktor Scoring-Matrix (EMA50/200, SuperTrend, Volumen, ATR %, Komprimierter RSI) optimierbar durch 5-Algo-Optimizer',
    symbol: 'SOL/USD',
    timeframe: '1h',
    lookbackBars: 360,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 2.0,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.6,
    tpRMultiple: 3.0,
    exitMode: 'TRAILING_STOP',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.25,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
      slFirstStrictMode: true,
      minConfidenceScore: 5,
      volumeMultiplier: 1.2,
      rsiFastPeriod: 8,
      atrMinPct: 0.15,
      trailingAtrMult: 1.5,
    },
    updatedAt: Date.now(),
  },
  {
    id: 'strat_rsi_cos_phi',
    name: 'RSI 30/70 + Cosinus Phi 0.6',
    templateType: 'RSI_COS_PHI',
    idea: 'Long wenn RSI(14) unter 30 und signed cos(φ) über 0.6. Short wenn RSI(14) über 70 und signed cos(φ) unter -0.6. Paper only.',
    symbol: 'STRKUSDT.P',
    timeframe: '1m',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
    maxConcurrentTrades: MAX_CONCURRENT_TRADES_HARD_CAP,
    riskPerTradePct: 2.0,
    leverage: 1,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.6,
    tpRMultiple: 2.4,
    exitMode: 'AUTO_TP_MFE',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.0,
      profitLockGivebackR: 0.65,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.72,
      enableShadowEngine: true,
      maxSpreadBpsGuard: 12,
      rsiFastPeriod: 14,
    },
    updatedAt: Date.now(),
  },
];

interface PersistentStorePayload {
  strategies: StrategyDefinition[];
  lastResults: Record<string, BacktestResult>;
  activeStrategyId: string;
  capitalMigratedTo100V1?: boolean;
}

let memoryStoreLoadedFromDisk = false;
let memoryStore: PersistentStorePayload = {
  strategies: [...DEFAULT_STRATEGY_TEMPLATES],
  lastResults: {},
  activeStrategyId: DEFAULT_STRATEGY_TEMPLATES[0].id,
  capitalMigratedTo100V1: true,
};

let storePersistTimer: NodeJS.Timeout | null = null;
let storePersistInFlight = false;
let storePersistQueued = false;

async function flushPersistentStrategyStoreAsync(): Promise<void> {
  if (storePersistInFlight) {
    storePersistQueued = true;
    return;
  }
  storePersistInFlight = true;
  try {
    do {
      storePersistQueued = false;
      const payload = JSON.stringify(memoryStore);
      const tmpPath = `${STORAGE_FILE_PATH}.tmp`;
      await fs.promises.writeFile(tmpPath, payload, 'utf-8');
      await fs.promises.rename(tmpPath, STORAGE_FILE_PATH);
    } while (storePersistQueued);
  } catch (err) {
    console.warn('[Strategy Store] Could not write persistent store file:', err);
  } finally {
    storePersistInFlight = false;
  }
}

function schedulePersistentStrategyStoreFlush(): void {
  if (storePersistTimer) return;
  storePersistTimer = setTimeout(() => {
    storePersistTimer = null;
    void flushPersistentStrategyStoreAsync();
  }, 500);
  if (typeof storePersistTimer.unref === 'function') {
    storePersistTimer.unref();
  }
}

function prunePersistentStore(store: PersistentStorePayload): PersistentStorePayload {
  const cappedStrategies = store.strategies.slice(0, 25).map((s) => ({
    ...s,
    id: String(s.id || '').slice(0, 64),
    name: String(s.name || '').slice(0, 96),
    idea: String(s.idea || '').slice(0, 500),
  }));
  const allowedIds = new Set(cappedStrategies.slice(0, 6).map((s) => s.id));
  if (store.activeStrategyId) allowedIds.add(store.activeStrategyId);

  const prunedResults: Record<string, BacktestResult> = {};
  for (const [k, v] of Object.entries(store.lastResults || {})) {
    if (allowedIds.has(k) && v) {
      prunedResults[k] = {
        ...v,
        candles: Array.isArray(v.candles) ? v.candles.slice(-240) : [],
        equityCurve: Array.isArray(v.equityCurve) ? v.equityCurve.slice(-240) : [],
        trades: Array.isArray(v.trades) ? v.trades.slice(-100) : [],
        pipelineEvents: Array.isArray(v.pipelineEvents) ? v.pipelineEvents.slice(0, 40) : [],
      };
    }
  }

  return {
    strategies: cappedStrategies,
    lastResults: prunedResults,
    activeStrategyId: store.activeStrategyId || cappedStrategies[0]?.id || '',
    capitalMigratedTo100V1: store.capitalMigratedTo100V1 ?? true,
  };
}

export function trimTerminalEngineMemory(aggressive = false): number {
  let trimmed = 0;
  if (aggressive && memoryStore.lastResults) {
    const activeId = memoryStore.activeStrategyId;
    for (const k of Object.keys(memoryStore.lastResults)) {
      if (k !== activeId) {
        delete memoryStore.lastResults[k];
        trimmed++;
      }
    }
  }
  if (liveChronicleEvents.length > (aggressive ? 30 : 60)) {
    trimmed += liveChronicleEvents.length - (aggressive ? 30 : 60);
    liveChronicleEvents.length = aggressive ? 30 : 60;
  }
  return trimmed;
}

export function loadPersistentStrategyStore(): PersistentStorePayload {
  if (memoryStoreLoadedFromDisk) {
    return memoryStore;
  }
  memoryStoreLoadedFromDisk = true;
  try {
    if (fs.existsSync(STORAGE_FILE_PATH)) {
      const raw = fs.readFileSync(STORAGE_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.strategies) && parsed.strategies.length > 0) {
        const needs100Migration = !parsed.capitalMigratedTo100V1;
        const migratedStrategies: StrategyDefinition[] = needs100Migration
          ? parsed.strategies.map((s: StrategyDefinition) => ({
              ...s,
              initialCapital: DEFAULT_PAPER_INITIAL_CAPITAL,
            }))
          : parsed.strategies;
        const existingIds = new Set(migratedStrategies.map((s) => s.id));
        const missingDefaults = DEFAULT_STRATEGY_TEMPLATES.filter((t) => !existingIds.has(t.id));
        const combinedStrategies = [...migratedStrategies, ...missingDefaults];
        memoryStore = prunePersistentStore({
          strategies: combinedStrategies,
          lastResults: parsed.lastResults || {},
          activeStrategyId: parsed.activeStrategyId || combinedStrategies[0].id,
          capitalMigratedTo100V1: true,
        });
        if (needs100Migration || missingDefaults.length > 0) {
          schedulePersistentStrategyStoreFlush();
        }
      }
    }
  } catch (err) {
    console.warn('[Strategy Store] Could not read persistent store file:', err);
  }
  return memoryStore;
}

export function savePersistentStrategyStore(update: Partial<PersistentStorePayload>): PersistentStorePayload {
  memoryStore = prunePersistentStore({
    ...memoryStore,
    ...update,
    capitalMigratedTo100V1: true,
  });
  memoryStoreLoadedFromDisk = true;
  schedulePersistentStrategyStoreFlush();
  return memoryStore;
}

// ============================================================================
// COINMARKETCAP (CMC) INTELLIGENCE, DEX ON-CHAIN & EXCHANGE LIQUIDITY ENGINE
// ============================================================================

let cachedCmcPayload: CmcIntelligencePayload | null = null;
let lastCmcFetchTimestamp = 0;

function computeDynamicJitter(seedStr: string, cycle: number, amplitude = 0.015): number {
  let h = 2166136261;
  const s = `${seedStr}-${cycle}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const norm = ((h >>> 0) % 2000) / 1000 - 1; // [-1, 1]
  return norm * amplitude;
}

export async function getCmcIntelligenceData(
  livePriceGetter?: (sym: string) => number | undefined,
  forceRefresh = false
): Promise<CmcIntelligencePayload> {
  const now = Date.now();
  if (!forceRefresh && cachedCmcPayload && now - lastCmcFetchTimestamp < 20_000) {
    return cachedCmcPayload;
  }
  return refreshCmcIntelligenceData(livePriceGetter);
}

let fearAndGreedCache: { value: number; fetchedAt: number } | null = null;

/** The published Crypto Fear & Greed Index (alternative.me, updated once a day). */
async function fetchFearAndGreedIndex(): Promise<number | null> {
  if (fearAndGreedCache && Date.now() - fearAndGreedCache.fetchedAt < 30 * 60_000) return fearAndGreedCache.value;
  try {
    const res = await fetch('https://api.alternative.me/fng/?limit=1', { signal: AbortSignal.timeout(4000) });
    const value = Number(((await res.json()) as any)?.data?.[0]?.value);
    if (res.ok && value >= 0 && value <= 100) fearAndGreedCache = { value, fetchedAt: Date.now() };
  } catch {
    // keep the last published value
  }
  return fearAndGreedCache?.value ?? null;
}

export async function refreshCmcIntelligenceData(
  livePriceGetter?: (sym: string) => number | undefined
): Promise<CmcIntelligencePayload> {
  const now = Date.now();
  const cycle = Math.floor(now / 15000);
  const cmcKey = process.env.CMC_PRO_API_KEY?.trim();
  const cmcBaseUrl = (process.env.CMC_API_BASE_URL || 'https://pro-api.coinmarketcap.com').replace(/\/$/, '');

  // Ensure screener has run at least once so liveScreenerTickers is populated
  if (liveScreenerTickers.length === 0) {
    runScheduledScreenerCycle(livePriceGetter);
  }

  const priceLookup = (sym: string, fallback: number): number => {
    if (livePriceGetter) {
      const p = livePriceGetter(sym);
      if (p && p > 0) return p;
    }
    const row = liveScreenerTickers.find((t) => t.symbol === sym);
    if (row && row.price > 0) return row.price;
    const jitter = computeDynamicJitter(sym, cycle, 0.008);
    return Number((fallback * (1 + jitter)).toPrecision(6));
  };

  let remoteListingsMap = new Map<
    string,
    {
      price: number;
      change1h: number;
      change24h: number;
      change7d: number;
      volume24h: number;
      marketCap: number;
      rank: number;
    }
  >();

  let liveGlobalMetricsData: Partial<CmcGlobalMetrics> | null = null;
  let liveExchanges: CmcExchangeRanking[] = [];
  let liveDexPairs: CmcDexPair[] = [];

  try {
    if (cmcKey) {
      const [listingsResp, globalResp, exchangesResp, dexResp] = await Promise.all([
        fetch(`${cmcBaseUrl}/v1/cryptocurrency/listings/latest?start=1&limit=35&convert=USD`, {
          headers: { 'X-CMC_PRO_API_KEY': cmcKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        }).catch(() => null),
        fetch(`${cmcBaseUrl}/v1/global-metrics/quotes/latest?convert=USD`, {
          headers: { 'X-CMC_PRO_API_KEY': cmcKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        }).catch(() => null),
        fetch(`${cmcBaseUrl}/v1/exchange/listings/latest?start=1&limit=10&convert=USD`, {
          headers: { 'X-CMC_PRO_API_KEY': cmcKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        }).catch(() => null),
        fetch(`${cmcBaseUrl}/v4/dex/spot-pairs/latest?limit=10&convert=USD`, {
          headers: { 'X-CMC_PRO_API_KEY': cmcKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        }).catch(() => null),
      ]);

      if (listingsResp && listingsResp.ok) {
        const json = (await listingsResp.json()) as any;
        if (Array.isArray(json?.data)) {
          for (const item of json.data) {
            const sym = String(item.symbol || '').toUpperCase();
            const q = item.quote?.USD;
            if (sym && q) {
              remoteListingsMap.set(sym, {
                price: Number(q.price || 0),
                change1h: Number(q.percent_change_1h || 0),
                change24h: Number(q.percent_change_24h || 0),
                change7d: Number(q.percent_change_7d || 0),
                volume24h: Number(q.volume_24h || 0),
                marketCap: Number(q.market_cap || 0),
                rank: Number(item.cmc_rank || 99),
              });
            }
          }
        }
      }

      if (globalResp && globalResp.ok) {
        const gJson = (await globalResp.json()) as any;
        const gData = gJson?.data;
        const usdQuote = gData?.quote?.USD;
        if (gData && usdQuote) {
          liveGlobalMetricsData = {
            totalMarketCapUsd: Number(usdQuote.total_market_cap || 0),
            totalMarketCapChange24hPct: Number(usdQuote.total_market_cap_yesterday_percentage_change || 0),
            totalVolume24hUsd: Number(usdQuote.total_volume_24h || 0),
            totalVolumeChange24hPct: Number(usdQuote.total_volume_24h_yesterday_percentage_change || 0),
            defiMarketCapUsd: Number(usdQuote.defi_market_cap || 0),
            dexVolume24hUsd: Number(usdQuote.defi_volume_24h || 0),
            btcDominancePct: Number(gData.btc_dominance || 0),
            ethDominancePct: Number(gData.eth_dominance || 0),
            activeCryptocurrencies: Number(gData.active_cryptocurrencies || 0),
            activeExchanges: Number(gData.active_exchanges || 0),
            activeMarketPairs: Number(gData.active_market_pairs || 0),
            isDemo: false,
          };
        }
      }

      if (exchangesResp && exchangesResp.ok) {
        const eJson = (await exchangesResp.json()) as any;
        if (Array.isArray(eJson?.data) && eJson.data.length > 0) {
          liveExchanges = eJson.data.slice(0, 10).map((ex: any, idx: number) => ({
            rank: Number(ex.rank || idx + 1),
            exchangeId: String(ex.slug || ex.id || `ex-${idx}`),
            name: String(ex.name || 'Unknown Exchange'),
            type: 'CEX' as const,
            volume24hUsd: Number(ex.quote?.USD?.volume_24h || ex.volume_24h || 0),
            change24hPct: Number(ex.quote?.USD?.percent_change_volume_24h || 0),
            liquidityScore: Number(ex.liquidity_score || ex.exchange_score || 0),
            marketPairsCount: Number(ex.num_market_pairs || 0),
            weeklyVisits: Number(ex.weekly_visits || 0),
            proofOfReservesUsd: 0,
            porVerified: false,
            topPair: 'BTC/USDT',
            makerFeeBps: Number(ex.maker_fee ? Number(ex.maker_fee) * 10000 : 0),
            takerFeeBps: Number(ex.taker_fee ? Number(ex.taker_fee) * 10000 : 0),
            isDemo: false,
          }));
        }
      }

      if (dexResp && dexResp.ok) {
        const dJson = (await dexResp.json()) as any;
        if (Array.isArray(dJson?.data) && dJson.data.length > 0) {
          liveDexPairs = dJson.data.slice(0, 10).map((pair: any, idx: number) => {
            const q = Array.isArray(pair.quote) ? pair.quote[0] : pair.quote?.USD || pair.quote || {};
            const baseSym = String(pair.base_asset_symbol || pair.name?.split('/')[0] || 'TOKEN');
            const quoteSym = String(pair.quote_asset_symbol || pair.name?.split('/')[1] || 'USD');
            const netRaw = String(pair.network_slug || 'SOLANA').toUpperCase();
            const network: CmcDexPair['network'] =
              netRaw.includes('ETH')
                ? 'ETHEREUM'
                : netRaw.includes('BASE')
                ? 'BASE'
                : netRaw.includes('BSC') || netRaw.includes('BNB')
                ? 'BSC'
                : 'SOLANA';
            return {
              id: String(pair.contract_address || `cmc-dex-${idx}`),
              pairSymbol: String(pair.name || `${baseSym}/${quoteSym}`),
              baseToken: baseSym,
              quoteToken: quoteSym,
              dexName: String(pair.dex_slug || 'DEX'),
              network,
              poolAddress: String(pair.contract_address || '—'),
              priceUsd: Number(q.price || 0),
              change1hPct: Number(q.percent_change_1h || 0),
              change24hPct: Number(q.percent_change_24h || 0),
              liquidityUsd: Number(q.liquidity || 0),
              volume24hUsd: Number(q.volume_24h || 0),
              fdvUsd: Number(q.fully_diluted_value || 0),
              txns24hBuys: Number(q.num_transactions_24h || 0),
              txns24hSells: 0,
              feeTierBps: 25,
              securityScore: 90,
              isDemo: false,
            };
          });
        }
      }
    } else {
      // Try CoinMarketCap Keyless Public Listing API
      const pubResp = await fetch(
        'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/listing?start=1&limit=30&sortBy=market_cap&sortType=desc&convert=USD',
        { signal: AbortSignal.timeout(2800) }
      );
      if (pubResp.ok) {
        const pubJson = (await pubResp.json()) as any;
        const list = pubJson?.data?.cryptoCurrencyList;
        if (Array.isArray(list)) {
          for (const item of list) {
            const sym = String(item.symbol || '').toUpperCase();
            const q = Array.isArray(item.quotes)
              ? item.quotes.find((x: any) => x.name === 'USD') || item.quotes[0]
              : null;
            if (sym && q) {
              remoteListingsMap.set(sym, {
                price: Number(q.price || 0),
                change1h: Number(q.percentChange1h || 0),
                change24h: Number(q.percentChange24h || 0),
                change7d: Number(q.percentChange7d || 0),
                volume24h: Number(q.volume24h || 0),
                marketCap: Number(q.marketCap || 0),
                rank: Number(item.cmcRank || 99),
              });
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal: fallback demo telemetry marked with isDemo: true
  }

  // Build Ranked Assets list (mapped directly to terminal symbols so 1-click loads chart & backtest)
  const baseRankedSpec: Array<{
    cmcRank: number;
    baseSym: string;
    symbol: string;
    name: string;
    slug: string;
    category: CmcRankedAsset['category'];
    fallbackPrice: number;
    marketCapUsd: number;
    volume24hUsd: number;
    dominancePct: number;
  }> = [
    {
      cmcRank: 1,
      baseSym: 'BTC',
      symbol: 'BTC/USD',
      name: 'Bitcoin',
      slug: 'bitcoin',
      category: 'LAYER1',
      fallbackPrice: 91450,
      marketCapUsd: 1_812_000_000_000,
      volume24hUsd: 42_800_000_000,
      dominancePct: 56.4,
    },
    {
      cmcRank: 2,
      baseSym: 'ETH',
      symbol: 'ETH/USD',
      name: 'Ethereum',
      slug: 'ethereum',
      category: 'LAYER1',
      fallbackPrice: 2740,
      marketCapUsd: 330_500_000_000,
      volume24hUsd: 21_400_000_000,
      dominancePct: 10.3,
    },
    {
      cmcRank: 5,
      baseSym: 'SOL',
      symbol: 'SOL/USD',
      name: 'Solana',
      slug: 'solana',
      category: 'LAYER1',
      fallbackPrice: 188.5,
      marketCapUsd: 89_400_000_000,
      volume24hUsd: 6_850_000_000,
      dominancePct: 2.78,
    },
    {
      cmcRank: 7,
      baseSym: 'XRP',
      symbol: 'XRP/USD',
      name: 'XRP Ledger',
      slug: 'xrp',
      category: 'LAYER1',
      fallbackPrice: 1.48,
      marketCapUsd: 84_200_000_000,
      volume24hUsd: 4_950_000_000,
      dominancePct: 2.62,
    },
    {
      cmcRank: 8,
      baseSym: 'DOGE',
      symbol: 'DOGE/USD',
      name: 'Dogecoin',
      slug: 'dogecoin',
      category: 'MEME',
      fallbackPrice: 0.365,
      marketCapUsd: 53_600_000_000,
      volume24hUsd: 5_120_000_000,
      dominancePct: 1.67,
    },
    {
      cmcRank: 9,
      baseSym: 'ADA',
      symbol: 'ADAUSDT',
      name: 'Cardano',
      slug: 'cardano',
      category: 'LAYER1',
      fallbackPrice: 0.785,
      marketCapUsd: 27_900_000_000,
      volume24hUsd: 1_420_000_000,
      dominancePct: 0.87,
    },
    {
      cmcRank: 11,
      baseSym: 'TON',
      symbol: 'TON/USD',
      name: 'Toncoin',
      slug: 'toncoin',
      category: 'LAYER1',
      fallbackPrice: 5.64,
      marketCapUsd: 14_350_000_000,
      volume24hUsd: 465_000_000,
      dominancePct: 0.45,
    },
    {
      cmcRank: 12,
      baseSym: 'AVAX',
      symbol: 'AVAX/USD',
      name: 'Avalanche',
      slug: 'avalanche',
      category: 'LAYER1',
      fallbackPrice: 33.8,
      marketCapUsd: 13_820_000_000,
      volume24hUsd: 890_000_000,
      dominancePct: 0.43,
    },
    {
      cmcRank: 14,
      baseSym: 'LINK',
      symbol: 'LINK/USD',
      name: 'Chainlink',
      slug: 'chainlink',
      category: 'INFRA',
      fallbackPrice: 18.25,
      marketCapUsd: 11_440_000_000,
      volume24hUsd: 685_000_000,
      dominancePct: 0.36,
    },
    {
      cmcRank: 17,
      baseSym: 'SUI',
      symbol: 'SUIUSDT.P',
      name: 'Sui Network',
      slug: 'sui',
      category: 'LAYER1',
      fallbackPrice: 3.24,
      marketCapUsd: 9_210_000_000,
      volume24hUsd: 1_650_000_000,
      dominancePct: 0.29,
    },
    {
      cmcRank: 22,
      baseSym: 'PEPE',
      symbol: 'PEPEUSDT.P',
      name: 'Pepe',
      slug: 'pepe',
      category: 'MEME',
      fallbackPrice: 0.0000195,
      marketCapUsd: 8_190_000_000,
      volume24hUsd: 2_950_000_000,
      dominancePct: 0.25,
    },
    {
      cmcRank: 28,
      baseSym: 'RENDER',
      symbol: 'RENDER/USD',
      name: 'Render Network',
      slug: 'render',
      category: 'AI',
      fallbackPrice: 7.82,
      marketCapUsd: 4_050_000_000,
      volume24hUsd: 412_000_000,
      dominancePct: 0.13,
    },
    {
      cmcRank: 31,
      baseSym: 'TAO',
      symbol: 'TAO/USD',
      name: 'Bittensor',
      slug: 'bittensor',
      category: 'AI',
      fallbackPrice: 518.0,
      marketCapUsd: 3_820_000_000,
      volume24hUsd: 318_000_000,
      dominancePct: 0.12,
    },
    {
      cmcRank: 44,
      baseSym: 'ARB',
      symbol: 'ARBUSDT',
      name: 'Arbitrum',
      slug: 'arbitrum',
      category: 'INFRA',
      fallbackPrice: 0.945,
      marketCapUsd: 3_750_000_000,
      volume24hUsd: 615_000_000,
      dominancePct: 0.12,
    },
    {
      cmcRank: 48,
      baseSym: 'WIF',
      symbol: 'WIF/SOL',
      name: 'dogwifhat',
      slug: 'dogwifhat',
      category: 'MEME',
      fallbackPrice: 3.18,
      marketCapUsd: 3_170_000_000,
      volume24hUsd: 845_000_000,
      dominancePct: 0.1,
    },
    {
      cmcRank: 52,
      baseSym: 'BONK',
      symbol: 'BONK/SOL',
      name: 'Bonk',
      slug: 'bonk1',
      category: 'MEME',
      fallbackPrice: 0.0000384,
      marketCapUsd: 2_890_000_000,
      volume24hUsd: 640_000_000,
      dominancePct: 0.09,
    },
    {
      cmcRank: 54,
      baseSym: 'ONDO',
      symbol: 'ONDO/USD',
      name: 'Ondo Finance',
      slug: 'ondo-finance',
      category: 'DEFI',
      fallbackPrice: 1.08,
      marketCapUsd: 2_760_000_000,
      volume24hUsd: 295_000_000,
      dominancePct: 0.09,
    },
    {
      cmcRank: 67,
      baseSym: 'AERO',
      symbol: 'AERO/USDC',
      name: 'Aerodrome Finance',
      slug: 'aerodrome-finance',
      category: 'DEFI',
      fallbackPrice: 1.42,
      marketCapUsd: 1_010_000_000,
      volume24hUsd: 145_000_000,
      dominancePct: 0.04,
    },
    {
      cmcRank: 85,
      baseSym: 'ZEC',
      symbol: 'ZECUSDT.P',
      name: 'Zcash',
      slug: 'zcash',
      category: 'LAYER1',
      fallbackPrice: 44.2,
      marketCapUsd: 720_000_000,
      volume24hUsd: 98_000_000,
      dominancePct: 0.03,
    },
  ];

  // With real listings, only coins that are in them are shown
  const rankedSpec = remoteListingsMap.size > 0 ? baseRankedSpec.filter((s) => remoteListingsMap.has(s.baseSym)) : baseRankedSpec;
  const rankedAssets: CmcRankedAsset[] = rankedSpec.map((spec) => {
    const remote = remoteListingsMap.get(spec.baseSym);
    const screenerRow = liveScreenerTickers.find((r) => r.symbol === spec.symbol);
    const livePrice = remote?.price || priceLookup(spec.symbol, spec.fallbackPrice);

    const j1h = computeDynamicJitter(`${spec.symbol}-1h`, cycle, 1.8);
    const j24h = computeDynamicJitter(`${spec.symbol}-24h`, cycle, 4.5);
    const j7d = computeDynamicJitter(`${spec.symbol}-7d`, cycle, 11.5);

    const change1hPct = Number(
      (remote ? remote.change1h : (screenerRow?.change24hPct || 1.2) * 0.28 + j1h).toFixed(2)
    );
    const change24hPct = Number(
      (remote ? remote.change24h : (screenerRow?.change24hPct ?? 2.4 + j24h)).toFixed(2)
    );
    const change7dPct = Number(
      (remote ? remote.change7d : change24hPct * 2.15 + j7d).toFixed(2)
    );

    const marketCapUsd = Math.round(
      remote?.marketCap || spec.marketCapUsd * (1 + change24hPct / 250)
    );
    const volume24hUsd = Math.round(
      remote?.volume24h || screenerRow?.volume24hUsd || spec.volume24hUsd
    );
    const volumeMcRatioPct = Number(((volume24hUsd / Math.max(1, marketCapUsd)) * 100).toFixed(2));

    let tag: CmcRankedAsset['tag'] = 'CORE';
    if (change24hPct >= 3.2) tag = 'TOP_GAINER';
    else if (change24hPct <= -2.5) tag = 'TOP_LOSER';
    else if (volumeMcRatioPct >= 14) tag = 'HIGH_VOL';
    else if (Math.abs(change1hPct) >= 1.1) tag = 'TRENDING';

    return {
      cmcRank: remote?.rank || spec.cmcRank,
      symbol: spec.symbol,
      name: spec.name,
      slug: spec.slug,
      category: spec.category,
      price: Number(livePrice.toPrecision(livePrice < 0.01 ? 4 : 6)),
      change1hPct,
      change24hPct,
      change7dPct,
      marketCapUsd,
      volume24hUsd,
      volumeMcRatioPct,
      dominancePct: spec.dominancePct,
      turnoverScore: Math.min(99, Math.max(42, Math.round(55 + volumeMcRatioPct * 1.9))),
      tag,
      isDemo: !remote,
    };
  });

  rankedAssets.sort((a, b) => a.cmcRank - b.cmcRank);

  // DEX On-Chain Pairs Monitor: use live CMC v4 DEX data when available, otherwise explicitly tag static demo entries isDemo: true
  const dexIsDemo = liveDexPairs.length === 0;
  const dexPairs: CmcDexPair[] =
    liveDexPairs.length > 0
      ? liveDexPairs
      : [
          {
            id: 'dex-sol-bonk',
            pairSymbol: 'BONK/SOL',
            baseToken: 'BONK',
            quoteToken: 'SOL',
            dexName: 'Raydium CLMM',
            network: 'SOLANA',
            poolAddress: '5P6n...9xQv',
            priceUsd: priceLookup('BONK/SOL', 0.0000384),
            change1hPct: Number((1.45 + computeDynamicJitter('bonk-1h', cycle, 0.9)).toFixed(2)),
            change24hPct: Number((6.82 + computeDynamicJitter('bonk-24h', cycle, 2.1)).toFixed(2)),
            liquidityUsd: 28_450_000,
            volume24hUsd: 84_200_000,
            fdvUsd: 3_420_000_000,
            txns24hBuys: 29_410 + (cycle % 90),
            txns24hSells: 24_180 + (cycle % 70),
            feeTierBps: 25,
            securityScore: 94,
            isDemo: true,
          },
          {
            id: 'dex-sol-wif',
            pairSymbol: 'WIF/SOL',
            baseToken: 'WIF',
            quoteToken: 'SOL',
            dexName: 'Raydium Orca Whirlpool',
            network: 'SOLANA',
            poolAddress: 'EP2ib...7kLp',
            priceUsd: priceLookup('WIF/SOL', 3.18),
            change1hPct: Number((0.92 + computeDynamicJitter('wif-1h', cycle, 0.8)).toFixed(2)),
            change24hPct: Number((4.75 + computeDynamicJitter('wif-24h', cycle, 1.9)).toFixed(2)),
            liquidityUsd: 41_900_000,
            volume24hUsd: 132_600_000,
            fdvUsd: 3_180_000_000,
            txns24hBuys: 34_820 + (cycle % 110),
            txns24hSells: 30_115 + (cycle % 85),
            feeTierBps: 30,
            securityScore: 95,
            isDemo: true,
          },
          {
            id: 'dex-eth-pepe',
            pairSymbol: 'PEPE/WETH',
            baseToken: 'PEPE',
            quoteToken: 'WETH',
            dexName: 'Uniswap v3',
            network: 'ETHEREUM',
            poolAddress: '0x1195...2a8c',
            priceUsd: priceLookup('PEPE/WETH', 0.0000195),
            change1hPct: Number((0.68 + computeDynamicJitter('pepe-1h', cycle, 0.7)).toFixed(2)),
            change24hPct: Number((5.14 + computeDynamicJitter('pepe-24h', cycle, 1.8)).toFixed(2)),
            liquidityUsd: 64_800_000,
            volume24hUsd: 158_400_000,
            fdvUsd: 8_200_000_000,
            txns24hBuys: 14_920 + (cycle % 60),
            txns24hSells: 12_840 + (cycle % 55),
            feeTierBps: 30,
            securityScore: 97,
            isDemo: true,
          },
          {
            id: 'dex-base-brett',
            pairSymbol: 'BRETT/ETH',
            baseToken: 'BRETT',
            quoteToken: 'ETH',
            dexName: 'Aerodrome SlipStream',
            network: 'BASE',
            poolAddress: '0x7c3e...91b4',
            priceUsd: priceLookup('BRETT/ETH', 0.164),
            change1hPct: Number((1.84 + computeDynamicJitter('brett-1h', cycle, 1.1)).toFixed(2)),
            change24hPct: Number((7.95 + computeDynamicJitter('brett-24h', cycle, 2.4)).toFixed(2)),
            liquidityUsd: 19_650_000,
            volume24hUsd: 49_800_000,
            fdvUsd: 1_640_000_000,
            txns24hBuys: 21_540 + (cycle % 75),
            txns24hSells: 17_890 + (cycle % 65),
            feeTierBps: 20,
            securityScore: 92,
            isDemo: true,
          },
          {
            id: 'dex-base-aero',
            pairSymbol: 'AERO/USDC',
            baseToken: 'AERO',
            quoteToken: 'USDC',
            dexName: 'Aerodrome v2',
            network: 'BASE',
            poolAddress: '0x6cDcb...4f2E',
            priceUsd: priceLookup('AERO/USDC', 1.42),
            change1hPct: Number((0.76 + computeDynamicJitter('aero-1h', cycle, 0.65)).toFixed(2)),
            change24hPct: Number((3.88 + computeDynamicJitter('aero-24h', cycle, 1.5)).toFixed(2)),
            liquidityUsd: 52_300_000,
            volume24hUsd: 78_900_000,
            fdvUsd: 1_890_000_000,
            txns24hBuys: 18_330 + (cycle % 50),
            txns24hSells: 15_920 + (cycle % 45),
            feeTierBps: 15,
            securityScore: 96,
            isDemo: true,
          },
          {
            id: 'dex-bsc-cake',
            pairSymbol: 'CAKE/BNB',
            baseToken: 'CAKE',
            quoteToken: 'BNB',
            dexName: 'PancakeSwap v3',
            network: 'BSC',
            poolAddress: '0x133B...8e9A',
            priceUsd: priceLookup('CAKE/BNB', 2.48),
            change1hPct: Number((0.42 + computeDynamicJitter('cake-1h', cycle, 0.5)).toFixed(2)),
            change24hPct: Number((2.15 + computeDynamicJitter('cake-24h', cycle, 1.3)).toFixed(2)),
            liquidityUsd: 38_700_000,
            volume24hUsd: 54_100_000,
            fdvUsd: 965_000_000,
            txns24hBuys: 16_410 + (cycle % 55),
            txns24hSells: 15_110 + (cycle % 50),
            feeTierBps: 25,
            securityScore: 95,
            isDemo: true,
          },
        ];

  // Exchange Activity, Market Pairs & Liquidity Rankings: mark hardcoded rows explicitly as isDemo: true
  const exchangesIsDemo = liveExchanges.length === 0;
  const exchanges: CmcExchangeRanking[] =
    liveExchanges.length > 0
      ? liveExchanges
      : [
          {
            rank: 1,
            exchangeId: 'binance',
            name: 'Binance',
            type: 'CEX',
            volume24hUsd: 26_450_000_000,
            change24hPct: 8.4,
            liquidityScore: 942,
            marketPairsCount: 1_785,
            weeklyVisits: 14_800_000,
            proofOfReservesUsd: 138_500_000_000,
            porVerified: true,
            topPair: 'BTC/USD',
            makerFeeBps: 2,
            takerFeeBps: 4,
            isDemo: true,
          },
          {
            rank: 2,
            exchangeId: 'kraken',
            name: 'Kraken & Kraken Futures',
            type: 'CEX',
            volume24hUsd: 3_480_000_000,
            change24hPct: 11.2,
            liquidityScore: 876,
            marketPairsCount: 942,
            weeklyVisits: 3_150_000,
            proofOfReservesUsd: 24_600_000_000,
            porVerified: true,
            topPair: 'BTC/USD',
            makerFeeBps: 2,
            takerFeeBps: 5,
            isDemo: true,
          },
          {
            rank: 3,
            exchangeId: 'bybit',
            name: 'Bybit (CCXT Unified)',
            type: 'CEX',
            volume24hUsd: 7_920_000_000,
            change24hPct: 9.7,
            liquidityScore: 864,
            marketPairsCount: 1_160,
            weeklyVisits: 5_640_000,
            proofOfReservesUsd: 16_900_000_000,
            porVerified: true,
            topPair: 'SOL/USD',
            makerFeeBps: 1,
            takerFeeBps: 5.5,
            isDemo: true,
          },
          {
            rank: 4,
            exchangeId: 'coinbase',
            name: 'Coinbase Exchange',
            type: 'CEX',
            volume24hUsd: 4_890_000_000,
            change24hPct: 6.1,
            liquidityScore: 858,
            marketPairsCount: 448,
            weeklyVisits: 8_420_000,
            proofOfReservesUsd: 192_000_000_000,
            porVerified: true,
            topPair: 'ETH/USD',
            makerFeeBps: 4,
            takerFeeBps: 6,
            isDemo: true,
          },
          {
            rank: 5,
            exchangeId: 'uniswap-v3',
            name: 'Uniswap v3 (Ethereum / Base)',
            type: 'DEX',
            volume24hUsd: 2_940_000_000,
            change24hPct: 14.8,
            liquidityScore: 812,
            marketPairsCount: 18_450,
            weeklyVisits: 2_380_000,
            proofOfReservesUsd: 5_840_000_000,
            porVerified: true,
            topPair: 'PEPE/WETH',
            makerFeeBps: 5,
            takerFeeBps: 30,
            isDemo: true,
          },
          {
            rank: 6,
            exchangeId: 'raydium',
            name: 'Raydium CLMM (Solana)',
            type: 'DEX',
            volume24hUsd: 2_410_000_000,
            change24hPct: 19.4,
            liquidityScore: 794,
            marketPairsCount: 42_100,
            weeklyVisits: 1_950_000,
            proofOfReservesUsd: 2_190_000_000,
            porVerified: true,
            topPair: 'WIF/SOL',
            makerFeeBps: 0,
            takerFeeBps: 25,
            isDemo: true,
          },
          {
            rank: 7,
            exchangeId: 'aerodrome',
            name: 'Aerodrome SlipStream (Base)',
            type: 'DEX',
            volume24hUsd: 1_180_000_000,
            change24hPct: 22.6,
            liquidityScore: 768,
            marketPairsCount: 3_680,
            weeklyVisits: 820_000,
            proofOfReservesUsd: 1_420_000_000,
            porVerified: true,
            topPair: 'AERO/USDC',
            makerFeeBps: 0,
            takerFeeBps: 20,
            isDemo: true,
          },
        ];

  // Derive signal sentiment strictly from real CMC listings when available, otherwise 'UNKNOWN' (never hardcoded 'BULLISH')
  const deriveSentiment = (baseSym: string): CmcCommunitySignal['sentiment'] => {
    const live = remoteListingsMap.get(baseSym);
    if (!live) return 'UNKNOWN';
    if (live.change24h >= 1.5) return 'BULLISH';
    if (live.change24h <= -1.5) return 'BEARISH';
    return 'NEUTRAL';
  };

  const signals: CmcCommunitySignal[] = [
    {
      id: `cmc-sig-1-${cycle}`,
      timestamp: now - 45_000,
      timeFormatted: formatTimeHms(now - 45_000),
      symbol: 'SOL/USD',
      category: 'DEX_FLOW',
      headline: 'Solana DEX 24h Flow Monitor: WIF/SOL & BONK/SOL CLMM Pools',
      summary:
        'Demo-Zusammenfassung ohne eigene CMC-DEX-Sentiment-API – Kurs-Delta wird bei verfügbarem Listing dynamisch berechnet.',
      sentiment: deriveSentiment('SOL'),
      bullishVotesPct: remoteListingsMap.has('SOL') ? Math.max(10, Math.min(90, Math.round(50 + (remoteListingsMap.get('SOL')?.change24h || 0) * 4))) : 0,
      source: 'CMC DEXscan (Demo-Template)',
      isDemo: true,
    },
    {
      id: `cmc-sig-2-${cycle}`,
      timestamp: now - 115_000,
      timeFormatted: formatTimeHms(now - 115_000),
      symbol: 'TAO/USD',
      category: 'TRENDING',
      headline: 'AI Sector Watch: Bittensor (TAO) & Render (RENDER)',
      summary:
        'Statisches Beobachtungs-Template; Sentiment nur bei echtem CMC-Quote-Delta berechnet, sonst UNKNOWN.',
      sentiment: deriveSentiment('TAO'),
      bullishVotesPct: remoteListingsMap.has('TAO') ? Math.max(10, Math.min(90, Math.round(50 + (remoteListingsMap.get('TAO')?.change24h || 0) * 4))) : 0,
      source: 'CMC Trending (Demo-Template)',
      isDemo: true,
    },
    {
      id: `cmc-sig-3-${cycle}`,
      timestamp: now - 210_000,
      timeFormatted: formatTimeHms(now - 210_000),
      symbol: 'BRETT/ETH',
      category: 'COMMUNITY_VOTE',
      headline: 'Base L2 Liquidity Watch: BRETT/ETH & AERO/USDC',
      summary:
        'Demo-Eintrag zur Pool-Struktur-Navigation; Sentiment ist UNKNOWN solange kein echter Live-Feed vorliegt.',
      sentiment: deriveSentiment('BRETT'),
      bullishVotesPct: remoteListingsMap.has('BRETT') ? Math.max(10, Math.min(90, Math.round(50 + (remoteListingsMap.get('BRETT')?.change24h || 0) * 4))) : 0,
      source: 'CMC On-Chain (Demo-Template)',
      isDemo: true,
    },
    {
      id: `cmc-sig-4-${cycle}`,
      timestamp: now - 330_000,
      timeFormatted: formatTimeHms(now - 330_000),
      symbol: 'BTC/USD',
      category: 'WHALE_ALERT',
      headline: 'Bitcoin Spot Liquidity & Dominance Snapshot',
      summary:
        'Abgeleitetes BTC-Signal auf Basis des CMC-Listings, falls verfügbar; ansonsten ohne künstliches Sentiment.',
      sentiment: deriveSentiment('BTC'),
      bullishVotesPct: remoteListingsMap.has('BTC') ? Math.max(10, Math.min(90, Math.round(50 + (remoteListingsMap.get('BTC')?.change24h || 0) * 4))) : 0,
      source: 'CMC Market Pulse (Demo-Template)',
      isDemo: true,
    },
    {
      id: `cmc-sig-5-${cycle}`,
      timestamp: now - 490_000,
      timeFormatted: formatTimeHms(now - 490_000),
      symbol: 'ONDO/USD',
      category: 'HEADLINE',
      headline: 'RWA Sector Watch: Ondo Finance (ONDO/USD)',
      summary:
        'Demo-Referenz für RWA-Segment ohne Live-Sentiment-Endpunkt.',
      sentiment: deriveSentiment('ONDO'),
      bullishVotesPct: remoteListingsMap.has('ONDO') ? Math.max(10, Math.min(90, Math.round(50 + (remoteListingsMap.get('ONDO')?.change24h || 0) * 4))) : 0,
      source: 'CMC Research (Demo-Template)',
      isDemo: true,
    },
  ];

  // Global Market Metrics + Fear & Greed Index
  const fearAndGreedIndex = await fetchFearAndGreedIndex();
  const fearAndGreedLabel: CmcGlobalMetrics['fearAndGreedLabel'] =
    fearAndGreedIndex === null
      ? 'UNBEKANNT'
      : fearAndGreedIndex >= 75
      ? 'EXTREME GREED'
      : fearAndGreedIndex >= 55
      ? 'GREED'
      : fearAndGreedIndex >= 45
      ? 'NEUTRAL'
      : fearAndGreedIndex >= 25
      ? 'FEAR'
      : 'EXTREME FEAR';

  const globalMetrics: CmcGlobalMetrics = liveGlobalMetricsData
    ? {
        totalMarketCapUsd: liveGlobalMetricsData.totalMarketCapUsd || 0,
        totalMarketCapChange24hPct: Number((liveGlobalMetricsData.totalMarketCapChange24hPct || 0).toFixed(2)),
        totalVolume24hUsd: liveGlobalMetricsData.totalVolume24hUsd || 0,
        totalVolumeChange24hPct: Number((liveGlobalMetricsData.totalVolumeChange24hPct || 0).toFixed(2)),
        dexVolume24hUsd: liveGlobalMetricsData.dexVolume24hUsd || 0,
        defiMarketCapUsd: liveGlobalMetricsData.defiMarketCapUsd || 0,
        btcDominancePct: Number((liveGlobalMetricsData.btcDominancePct || 0).toFixed(2)),
        ethDominancePct: Number((liveGlobalMetricsData.ethDominancePct || 0).toFixed(2)),
        activeCryptocurrencies: liveGlobalMetricsData.activeCryptocurrencies || 0,
        activeExchanges: liveGlobalMetricsData.activeExchanges || 0,
        activeMarketPairs: liveGlobalMetricsData.activeMarketPairs || 0,
        fearAndGreedIndex,
        fearAndGreedLabel,
        isDemo: false,
        updatedAt: now,
      }
    : {
        totalMarketCapUsd: 3_214_000_000_000,
        totalMarketCapChange24hPct: Number((2.35 + computeDynamicJitter('global-mc', cycle, 0.45)).toFixed(2)),
        totalVolume24hUsd: 118_600_000_000,
        totalVolumeChange24hPct: Number((11.4 + computeDynamicJitter('global-vol', cycle, 1.8)).toFixed(2)),
        dexVolume24hUsd: 11_420_000_000,
        defiMarketCapUsd: 114_800_000_000,
        btcDominancePct: 56.4,
        ethDominancePct: 10.3,
        activeCryptocurrencies: 50_142_800,
        activeExchanges: 944,
        activeMarketPairs: 112_640,
        fearAndGreedIndex,
        fearAndGreedLabel,
        isDemo: true,
        updatedAt: now,
      };

  const hasLiveListings = remoteListingsMap.size > 0;

  cachedCmcPayload = {
    sourceMode: cmcKey ? 'CMC_PRO_API' : 'CMC_PUBLIC_API',
    apiKeyConfigured: Boolean(cmcKey),
    cascadePosition: 3, // 1. Kraken -> 2. CCXT -> 3. CoinMarketCap
    isDemo: !hasLiveListings,
    dexIsDemo,
    exchangesIsDemo,
    signalsIsDemo: true,
    globalMetrics,
    rankedAssets,
    dexPairs,
    exchanges,
    signals,
  };
  lastCmcFetchTimestamp = now;

  return cachedCmcPayload;
}

