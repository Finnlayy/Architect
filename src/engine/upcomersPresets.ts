import { PropFirmDrawdownMode, PropFirmEvaluationModel, PropFirmPreset } from '../types/terminal';

type UpcomersCoreSize = 5_000 | 10_000 | 25_000 | 50_000 | 100_000 | 150_000 | 200_000;

const SIZE_LABEL: Record<UpcomersCoreSize, string> = {
  5_000: '5K',
  10_000: '10K',
  25_000: '25K',
  50_000: '50K',
  100_000: '100K',
  150_000: '150K',
  200_000: '200K',
};

const CORE_SIZES_5_TO_200: readonly UpcomersCoreSize[] = [
  5_000,
  10_000,
  25_000,
  50_000,
  100_000,
  200_000,
];

const CORE_SIZES_10_TO_200: readonly UpcomersCoreSize[] = [
  10_000,
  25_000,
  50_000,
  100_000,
  200_000,
];

const FUTURES_SIZES_25_TO_200: readonly UpcomersCoreSize[] = [
  25_000,
  50_000,
  100_000,
  150_000,
  200_000,
];

const FUTURES_SIZES_25_TO_150: readonly UpcomersCoreSize[] = [
  25_000,
  50_000,
  100_000,
  150_000,
];

interface UpcomersSeriesSpec {
  idPrefix: string;
  nameTemplate: (label: string) => string;
  category: 'CFD' | 'FUTURES' | 'CRYPTO';
  evaluationModel: PropFirmEvaluationModel;
  sizes: readonly UpcomersCoreSize[];
  fees: Partial<Record<UpcomersCoreSize, number>>;
  phase1TargetPct: number;
  phase2TargetPct: number;
  maxDailyLossPct: number | ((size: UpcomersCoreSize) => number);
  maxTotalLossPct: number | ((size: UpcomersCoreSize) => number);
  drawdownMode: PropFirmDrawdownMode;
  minTradingDays: number;
  maxTradingDays: number;
  consistencyMaxDayPct: number;
  payoutTargetPct: number;
  supportedBrokers?: Array<'CTRADER' | 'MT5' | 'MATCH_TRADER' | 'TRADELOCKER' | 'CRYPTO_API'>;
  extraAliases?: string[];
  ruleSummary: string;
  /** Optional explicit ID overrides to preserve backward compatibility with existing presets */
  idOverrides?: Partial<Record<UpcomersCoreSize, string>>;
}

function buildSeries(spec: UpcomersSeriesSpec): PropFirmPreset[] {
  return spec.sizes.map((size) => {
    const label = SIZE_LABEL[size];
    const id = spec.idOverrides?.[size] ?? `${spec.idPrefix}-${label.toLowerCase()}`;
    const maxDailyLossPct =
      typeof spec.maxDailyLossPct === 'function'
        ? spec.maxDailyLossPct(size)
        : spec.maxDailyLossPct;
    const maxTotalLossPct =
      typeof spec.maxTotalLossPct === 'function'
        ? spec.maxTotalLossPct(size)
        : spec.maxTotalLossPct;
    const feeUsd = spec.fees[size] ?? Math.round((size / 50_000) * 299);
    const ddText =
      maxDailyLossPct > 0
        ? `${maxDailyLossPct}% Daily / ${maxTotalLossPct}%`
        : `Kein Daily DD / ${maxTotalLossPct}%`;
    const ddModeText =
      spec.drawdownMode === 'STATIC'
        ? 'Static'
        : spec.drawdownMode === 'TRAILING_EOD'
          ? 'EOD Trailing'
          : 'Dynamic Risk Shield';
    const consistencyText =
      spec.consistencyMaxDayPct > 0
        ? `${spec.consistencyMaxDayPct}% Best-Day-Rule`
        : 'Keine Consistency Rule';

    return {
      id,
      firmName: 'Upcomers',
      challengeName: spec.nameTemplate(label),
      category: spec.category,
      evaluationModel: spec.evaluationModel,
      accountSizeUsd: size,
      feeUsd,
      activationFeeUsd: 0,
      phase1TargetPct: spec.phase1TargetPct,
      phase2TargetPct: spec.phase2TargetPct,
      maxDailyLossPct,
      maxTotalLossPct,
      drawdownMode: spec.drawdownMode,
      minTradingDays: spec.minTradingDays,
      maxTradingDays: spec.maxTradingDays,
      consistencyMaxDayPct: spec.consistencyMaxDayPct,
      payoutTargetPct: spec.payoutTargetPct,
      ...(spec.supportedBrokers ? { supportedBrokers: spec.supportedBrokers } : {}),
      aliases: [
        'Upcamas',
        'upcomers.com',
        `Upcomers ${label}`,
        ...(spec.extraAliases ?? []),
      ],
      ruleHighlights: `Upcomers (${spec.category}) · ${ddText} ${ddModeText} · ${consistencyText} · ${spec.ruleSummary}`,
    };
  });
}

const CFD_BROKERS: Array<'CTRADER' | 'MT5' | 'MATCH_TRADER' | 'TRADELOCKER'> = [
  'CTRADER',
  'MATCH_TRADER',
  'TRADELOCKER',
  'MT5',
];

const PERP_BROKERS: Array<'CRYPTO_API'> = ['CRYPTO_API'];

// Standard pre-promo reference fee curves aligned to existing Upcomers presets on upcomers.com/de/start#challenges
// (Upcomers frequently applies dynamic 80–90% promotional discounts at checkout.)
const FEES_THUNDERBOLT: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 49,
  10_000: 79,
  25_000: 169,
  50_000: 319,
  100_000: 549,
  200_000: 999,
};

const FEES_HORIZON_STATIC: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 55,
  10_000: 89,
  25_000: 189,
  50_000: 349,
  100_000: 599,
  200_000: 1099,
};

const FEES_HORIZON_TRAIL: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 45,
  10_000: 75,
  25_000: 159,
  50_000: 299,
  100_000: 519,
  200_000: 949,
};

const FEES_ODYSSEY: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 39,
  10_000: 69,
  25_000: 149,
  50_000: 279,
  100_000: 489,
  200_000: 899,
};

const FEES_PHOENIX: Partial<Record<UpcomersCoreSize, number>> = {
  10_000: 79,
  25_000: 169,
  50_000: 319,
  100_000: 559,
  200_000: 1029,
};

const FEES_VANGUARD: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 99,
  10_000: 169,
  25_000: 349,
  50_000: 619,
  100_000: 1099,
  150_000: 1549,
  200_000: 1999,
};

const FEES_ORACLE: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 59,
  10_000: 99,
  25_000: 219,
  50_000: 389,
  100_000: 699,
  200_000: 1299,
};

const FEES_APEX: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 79,
  10_000: 129,
  25_000: 279,
  50_000: 499,
  100_000: 899,
  150_000: 1299,
  200_000: 1649,
};

const FEES_NOVA_SESSION: Partial<Record<UpcomersCoreSize, number>> = {
  5_000: 29,
  10_000: 49,
  25_000: 99,
  50_000: 179,
  100_000: 329,
  200_000: 599,
};

const FEES_FUTURES_EVAL: Partial<Record<UpcomersCoreSize, number>> = {
  25_000: 99,
  50_000: 149,
  100_000: 249,
  150_000: 349,
  200_000: 449,
};

/**
 * Full Upcomers (upcomers.com/de/start#challenges) catalog across:
 * - CFDs / cTrader (1-Step, 2-Step, Instant Funding, Session-based Nova specials)
 * - Perpetuals / Crypto (Hyperliquid live pricing)
 * - Futures (Upcomers X — Classic, Legacy no-daily-DD, Instant)
 */
export const UPCOMERS_PRESETS: PropFirmPreset[] = [
  // ── 1. CFDs / cTrader — Evaluation Challenges ──────────────────────────────
  ...buildSeries({
    idPrefix: 'upcomers-thunderbolt',
    idOverrides: {
      25_000: 'upcomers-thunderbolt-25k',
      50_000: 'upcomers-thunderbolt-50k',
    },
    nameTemplate: (s) => `Thunderbolt 1-Step ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: '1_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_THUNDERBOLT,
    phase1TargetPct: 5,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 4,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Thunderbolt Classic', '1-Step CFD'],
    ruleSummary: '5% Target · Lockt bei Startkapital nach +6% · 0 Min-Tage · Kein Zeitlimit (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-horizon-static',
    idOverrides: {
      50_000: 'upcomers-horizon-static-50k',
    },
    nameTemplate: (s) => `Horizon 1-Step ${s} Static (cTrader)`,
    category: 'CFD',
    evaluationModel: '1_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_HORIZON_STATIC,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Horizon Static', '1-Step CFD'],
    ruleSummary: '9% Target · 2 Min-Tage (≥0.5%) · 80–100% Split (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-horizon-trail',
    idOverrides: {
      50_000: 'upcomers-horizon-trail-50k',
    },
    nameTemplate: (s) => `Horizon 1-Step ${s} Trailing (cTrader)`,
    category: 'CFD',
    evaluationModel: '1_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_HORIZON_TRAIL,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Horizon Trailing', '1-Step CFD'],
    ruleSummary: '9% Target · 2 Min-Tage (≥0.5%) · News & Weekend erlaubt (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-odyssey',
    idOverrides: {
      50_000: 'upcomers-odyssey-50k',
      100_000: 'upcomers-odyssey-100k',
    },
    nameTemplate: (s) => `Odyssey 2-Step ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: '2_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_ODYSSEY,
    phase1TargetPct: 7,
    phase2TargetPct: 7,
    maxDailyLossPct: 4,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Odyssey CFD', '2-Step CFD'],
    ruleSummary: '7%/7% Targets · 2 Min-Tage/Phase · Kein Zeitlimit · EA/cBots erlaubt (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-phoenix',
    idOverrides: {
      50_000: 'upcomers-phoenix-50k',
    },
    nameTemplate: (s) => `Phoenix Classic 2-Step ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: '2_STEP',
    sizes: CORE_SIZES_10_TO_200,
    fees: FEES_PHOENIX,
    phase1TargetPct: 5,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 4,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Phoenix Classic', '2-Step CFD'],
    ruleSummary: '5%/5% Targets · 0 Min-Tage · Soft 20% Best Day (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-phoenix-legacy',
    nameTemplate: (s) => `Phoenix Legacy 2-Step ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: '2_STEP',
    sizes: CORE_SIZES_10_TO_200,
    fees: FEES_PHOENIX,
    phase1TargetPct: 5,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 30,
    payoutTargetPct: 4,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Phoenix Legacy', '2-Step CFD'],
    ruleSummary: '5%/5% Targets · 0 Min-Tage (5 Funded Tage) · 30% Best Day (Richtpreis vor Promo)',
  }),

  // ── 2. CFDs / cTrader — Instant Funding Programs ───────────────────────────
  ...buildSeries({
    idPrefix: 'upcomers-vanguard-cfd',
    nameTemplate: (s) => `Vanguard Instant ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_VANGUARD,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 4,
    maxTotalLossPct: 8,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 6,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Vanguard', 'Instant Funding', 'Sofort-Funding'],
    ruleSummary: 'Sofort funded · 2% Max Single-Trade-Loss · 6% Payout-Ziel (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-oracle-cfd',
    nameTemplate: (s) => `Oracle Instant ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_ORACLE,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 4,
    maxTotalLossPct: 5,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 5,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Oracle', 'Instant Funding', 'Sofort-Funding'],
    ruleSummary: 'Sofort funded · Günstiger Einstieg · 5% Dynamic Shield (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-apex-3-cfd',
    nameTemplate: (s) => `Apex Instant 3% ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_APEX,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalLossPct: 3,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 4,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Apex', 'Apex 3%', 'Instant Funding'],
    ruleSummary: 'Sofort funded · 4 Profittage/Payout · 14d Zyklus (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-apex-4-cfd',
    nameTemplate: (s) => `Apex Instant 4% ${s} (cTrader)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_APEX,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 7,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Apex', 'Apex 4%', 'Instant Funding'],
    ruleSummary: 'Sofort funded · 7 Profittage/Payout · 14d Zyklus (Richtpreis vor Promo)',
  }),

  // ── 3. CFDs — Time-Limited Session Instant Specials (Nova Series) ──────────
  ...buildSeries({
    idPrefix: 'upcomers-supernova-cfd',
    nameTemplate: (s) => `Supernova 24h Instant ${s} (CFD)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_NOVA_SESSION,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalLossPct: 3,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 1,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Supernova', '24h Instant', 'Nova'],
    ruleSummary: '24h Session-Fenster · 3% Payout-Ziel · Nonstop Dynamic Shield (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-hypernova-cfd',
    nameTemplate: (s) => `Hypernova 4h Instant ${s} (CFD)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_NOVA_SESSION,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalLossPct: 3,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 1,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 2,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Hypernova', '4h Instant', 'Nova'],
    ruleSummary: '4h Session-Fenster · 2% Payout-Ziel · Nonstop Dynamic Shield (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-ultranova-cfd',
    nameTemplate: (s) => `Ultranova 1h Instant ${s} (CFD)`,
    category: 'CFD',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_NOVA_SESSION,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 2,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 1,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 2,
    supportedBrokers: CFD_BROKERS,
    extraAliases: ['Ultranova', '1h Instant', 'Nova'],
    ruleSummary: '1h Session-Fenster · 2% Payout-Ziel · Nonstop Dynamic Shield (Richtpreis vor Promo)',
  }),

  // ── 4. Perpetuals / Crypto (Hyperliquid Live Pricing) ──────────────────────
  ...buildSeries({
    idPrefix: 'upcomers-thunderbolt-perp',
    nameTemplate: (s) => `Thunderbolt 1-Step ${s} (Perps)`,
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_THUNDERBOLT,
    phase1TargetPct: 5,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 4,
    supportedBrokers: PERP_BROKERS,
    extraAliases: ['Perpetuals', 'Hyperliquid', 'Crypto', 'Thunderbolt Perps'],
    ruleSummary: '5% Target · Hyperliquid Live Pricing · 0 Min-Tage (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-horizon-perp',
    nameTemplate: (s) => `Horizon 1-Step ${s} (Perps)`,
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_HORIZON_TRAIL,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    supportedBrokers: PERP_BROKERS,
    extraAliases: ['Perpetuals', 'Hyperliquid', 'Crypto', 'Horizon Perps'],
    ruleSummary: '9% Target · Hyperliquid Live Pricing · 2 Min-Tage (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-odyssey-perp',
    nameTemplate: (s) => `Odyssey 2-Step ${s} (Perps)`,
    category: 'CRYPTO',
    evaluationModel: '2_STEP',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_ODYSSEY,
    phase1TargetPct: 7,
    phase2TargetPct: 7,
    maxDailyLossPct: 4,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    supportedBrokers: PERP_BROKERS,
    extraAliases: ['Perpetuals', 'Hyperliquid', 'Crypto', 'Odyssey Perps'],
    ruleSummary: '7%/7% Targets · Hyperliquid Live Pricing · 10% Static Max DD (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-phoenix-perp',
    nameTemplate: (s) => `Phoenix Classic 2-Step ${s} (Perps)`,
    category: 'CRYPTO',
    evaluationModel: '2_STEP',
    sizes: CORE_SIZES_10_TO_200,
    fees: FEES_PHOENIX,
    phase1TargetPct: 5,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 4,
    supportedBrokers: PERP_BROKERS,
    extraAliases: ['Perpetuals', 'Hyperliquid', 'Crypto', 'Phoenix Perps'],
    ruleSummary: '5%/5% Targets · Hyperliquid Live Pricing · 6% Static Max DD (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-apex-3-perp',
    nameTemplate: (s) => `Apex Instant 3% ${s} (Perps)`,
    category: 'CRYPTO',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_APEX,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalLossPct: 3,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 4,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    supportedBrokers: PERP_BROKERS,
    extraAliases: ['Perpetuals', 'Hyperliquid', 'Apex Perps', 'Instant Funding'],
    ruleSummary: 'Sofort funded · 4 Profittage/Payout · Hyperliquid Live (Richtpreis vor Promo)',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-apex-4-perp',
    nameTemplate: (s) => `Apex Instant 4% ${s} (Perps)`,
    category: 'CRYPTO',
    evaluationModel: 'INSTANT',
    sizes: CORE_SIZES_5_TO_200,
    fees: FEES_APEX,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 7,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    supportedBrokers: PERP_BROKERS,
    extraAliases: ['Perpetuals', 'Hyperliquid', 'Apex Perps', 'Instant Funding'],
    ruleSummary: 'Sofort funded · 7 Profittage/Payout · Hyperliquid Live (Richtpreis vor Promo)',
  }),

  // ── 5. Futures (Upcomers X) ────────────────────────────────────────────────
  ...buildSeries({
    idPrefix: 'upcomers-thunderbolt-futures',
    nameTemplate: (s) => `Thunderbolt Classic ${s} (Futures)`,
    category: 'FUTURES',
    evaluationModel: '1_STEP',
    sizes: FUTURES_SIZES_25_TO_200,
    fees: FEES_FUTURES_EVAL,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    extraAliases: ['Upcomers X', 'Futures', 'Thunderbolt Futures'],
    ruleSummary: '6% Target · EOD Rollover 17:00 ET (Funded: 2% Daily) · Kein Overnight',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-thunderbolt-legacy-futures',
    nameTemplate: (s) => `Thunderbolt Legacy ${s} (Futures)`,
    category: 'FUTURES',
    evaluationModel: '1_STEP',
    sizes: FUTURES_SIZES_25_TO_150,
    fees: FEES_FUTURES_EVAL,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    extraAliases: ['Upcomers X', 'Futures', 'Thunderbolt Legacy', 'No Daily DD'],
    ruleSummary: '6% Target · Ohne Daily Loss Limit · Lockt bei Startkapital · Kein Overnight',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-horizon-futures',
    nameTemplate: (s) => `Horizon Classic ${s} (Futures)`,
    category: 'FUTURES',
    evaluationModel: '1_STEP',
    sizes: FUTURES_SIZES_25_TO_200,
    fees: FEES_FUTURES_EVAL,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    extraAliases: ['Upcomers X', 'Futures', 'Horizon Futures'],
    ruleSummary: '6% Target · 2 Min-Tage (Funded: 2% Daily, 5 Tage) · Auto-Close 16:50 ET',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-horizon-legacy-futures',
    nameTemplate: (s) => `Horizon Legacy ${s} (Futures)`,
    category: 'FUTURES',
    evaluationModel: '1_STEP',
    sizes: FUTURES_SIZES_25_TO_150,
    fees: FEES_FUTURES_EVAL,
    phase1TargetPct: 5,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 2,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    extraAliases: ['Upcomers X', 'Futures', 'Horizon Legacy', 'No Daily DD'],
    ruleSummary: '5% Target · Ohne Daily Loss Limit · 2 Min-Tage · Auto-Close 16:50 ET',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-vanguard-futures',
    nameTemplate: (s) => `Vanguard Instant ${s} (Futures)`,
    category: 'FUTURES',
    evaluationModel: 'INSTANT',
    sizes: FUTURES_SIZES_25_TO_150,
    fees: FEES_VANGUARD,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: (sz) => (sz === 25_000 ? 0 : sz === 150_000 ? 2 : 2.5),
    maxTotalLossPct: (sz) => (sz === 150_000 ? 3.5 : 4),
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 20,
    payoutTargetPct: 6,
    extraAliases: ['Upcomers X', 'Futures', 'Vanguard Futures', 'Instant Funding'],
    ruleSummary: 'Sofort funded · EOD Rollover 17:00 ET · 6% Payout-Ziel · 0 Min-Tage',
  }),
  ...buildSeries({
    idPrefix: 'upcomers-apex-futures',
    nameTemplate: (s) => `Apex Instant ${s} (Futures)`,
    category: 'FUTURES',
    evaluationModel: 'INSTANT',
    sizes: FUTURES_SIZES_25_TO_200,
    fees: FEES_APEX,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: (sz) => (sz === 25_000 ? 0 : sz >= 150_000 ? 1.8 : 2),
    maxTotalLossPct: 3,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 0,
    maxTradingDays: 365,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    extraAliases: ['Upcomers X', 'Futures', 'Apex Futures', 'Instant Funding'],
    ruleSummary: 'Sofort funded · 3% EOD Trailing · On-Demand Payouts ab 3% Profit',
  }),
];
