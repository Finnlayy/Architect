import type { StrategyDefinition } from '../../types/terminal';
import {
  OPTIMIZER_CONTRACT_VERSION,
  type CostConfig,
  type CostLedgerSummary,
  type CostPresetId,
  type FundingModelId,
  type InstrumentMarketType,
} from '../../types/optimizerContracts';

export const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

export const COST_PRESET_DEFAULTS: Record<
  Exclude<CostPresetId, 'STRATEGY' | 'MANUAL'>,
  { feePctPerSide: number; slippageBpsPerSide: number; perpFundingBpsPer8h: number; label: string }
> = {
  CONSERVATIVE: {
    feePctPerSide: 0.10,
    slippageBpsPerSide: 8,
    perpFundingBpsPer8h: 1.0,
    label: 'Konservativ (0,10% Fee / 8 bps Slip / 1,0 bps 8h-Funding)',
  },
  STANDARD: {
    feePctPerSide: 0.06,
    slippageBpsPerSide: 5,
    perpFundingBpsPer8h: 0.5,
    label: 'Standard (0,06% Fee / 5 bps Slip / 0,5 bps 8h-Funding)',
  },
};

function deterministicHashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 0) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `cost_${p1}${p2}`;
}

export function computeCostHash(config: Omit<CostConfig, 'costHash'>): string {
  const canonical = [
    config.schemaVersion,
    config.preset,
    config.instrumentType,
    config.feePctPerSide.toFixed(6),
    config.slippageBpsPerSide.toFixed(4),
    config.fundingBpsPer8h.toFixed(6),
    config.fundingModel,
  ].join('|');
  return deterministicHashString(canonical);
}

export function buildCostConfig(params: {
  preset: CostPresetId;
  instrumentType: InstrumentMarketType;
  strategy?: Pick<StrategyDefinition, 'feePct' | 'slippageBps' | 'fundingRateBpsPer8h'>;
  manual?: {
    feePctPerSide?: number;
    slippageBpsPerSide?: number;
    fundingBpsPer8h?: number;
    fundingModel?: FundingModelId;
  };
}): CostConfig {
  const { preset, instrumentType, strategy, manual } = params;
  let feePctPerSide = 0.06;
  let slippageBpsPerSide = 5;
  let fundingBpsPer8h = 0;
  let fundingModel: FundingModelId = 'NONE';

  const clampNonNeg = (val: unknown, fallback = 0): number => {
    const num = Number(val);
    return Number.isFinite(num) ? Math.max(0, num) : fallback;
  };

  if (preset === 'CONSERVATIVE' || preset === 'STANDARD') {
    const base = COST_PRESET_DEFAULTS[preset];
    feePctPerSide = base.feePctPerSide;
    slippageBpsPerSide = base.slippageBpsPerSide;
    fundingBpsPer8h = instrumentType === 'PERP' ? base.perpFundingBpsPer8h : 0;
    fundingModel = fundingBpsPer8h > 0 ? 'STRESS_TIME_PROPORTIONAL' : 'NONE';
  } else if (preset === 'STRATEGY') {
    feePctPerSide = clampNonNeg(strategy?.feePct ?? 0.05, 0.05);
    slippageBpsPerSide = clampNonNeg(strategy?.slippageBps ?? 2.0, 2.0);
    const stratFunding = clampNonNeg(strategy?.fundingRateBpsPer8h ?? 0, 0);
    fundingBpsPer8h = instrumentType === 'PERP' ? stratFunding : 0;
    fundingModel = fundingBpsPer8h > 0 ? 'STRESS_TIME_PROPORTIONAL' : 'NONE';
  } else {
    feePctPerSide = clampNonNeg(manual?.feePctPerSide ?? strategy?.feePct ?? 0.06, 0);
    slippageBpsPerSide = clampNonNeg(manual?.slippageBpsPerSide ?? strategy?.slippageBps ?? 5, 0);
    const rawFund = clampNonNeg(manual?.fundingBpsPer8h ?? 0, 0);
    fundingBpsPer8h = instrumentType === 'SPOT' && manual?.fundingBpsPer8h === undefined ? 0 : rawFund;
    fundingModel =
      manual?.fundingModel ??
      (fundingBpsPer8h > 0 ? 'STRESS_TIME_PROPORTIONAL' : 'NONE');
  }

  const baseObj: Omit<CostConfig, 'costHash'> = {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    preset,
    instrumentType,
    feePctPerSide,
    slippageBpsPerSide,
    fundingBpsPer8h,
    fundingModel,
  };
  return {
    ...baseObj,
    costHash: computeCostHash(baseObj),
  };
}

export function applyCostConfigToStrategy(
  strategy: StrategyDefinition,
  costConfig: CostConfig
): StrategyDefinition {
  return {
    ...strategy,
    feePct: costConfig.feePctPerSide,
    slippageBps: costConfig.slippageBpsPerSide,
    fundingRateBpsPer8h: costConfig.fundingBpsPer8h,
    instrumentType: costConfig.instrumentType,
  };
}

export function computeEntryFillPrice(
  rawPrice: number,
  side: 'LONG' | 'SHORT',
  slippageBpsPerSide: number
): { fillPrice: number; slipRate: number } {
  const slipRate = Math.max(0, slippageBpsPerSide) / 10_000;
  const fillPrice = side === 'LONG' ? rawPrice * (1 + slipRate) : rawPrice * (1 - slipRate);
  return { fillPrice, slipRate };
}

export function computeExitFillPrice(
  rawPrice: number,
  side: 'LONG' | 'SHORT',
  slippageBpsPerSide: number,
  multiplier = 1.0
): { fillPrice: number; slipRate: number } {
  const slipRate = (Math.max(0, slippageBpsPerSide) / 10_000) * Math.max(0, multiplier);
  const fillPrice = side === 'LONG' ? rawPrice * (1 - slipRate) : rawPrice * (1 + slipRate);
  return { fillPrice, slipRate };
}

/**
 * Period-accurate funding stress charge on open notional for a single bar interval.
 * Applied to remaining open notional (so partial exits reduce future funding basis).
 * Spot defaults to 0 unless explicitly configured in manual mode.
 */
export function computeBarFundingUsd(params: {
  openNotionalUsd: number;
  elapsedMs: number;
  fundingBpsPer8h: number;
  instrumentType: InstrumentMarketType;
}): number {
  const { openNotionalUsd, elapsedMs, fundingBpsPer8h, instrumentType } = params;
  if (openNotionalUsd <= 0 || elapsedMs <= 0 || fundingBpsPer8h <= 0) return 0;
  if (instrumentType === 'SPOT' && fundingBpsPer8h <= 0) return 0;
  const ratePer8h = fundingBpsPer8h / 10_000;
  return openNotionalUsd * ratePer8h * (elapsedMs / EIGHT_HOURS_MS);
}

/**
 * Round-trip fee calculation (entry + exit on position notional).
 * Matches legacy `notionalUsd * (feePct / 100) * 2` when feePctPerSide === strategy.feePct.
 */
export function computeRoundTripFeeUsd(notionalUsd: number, feePctPerSide: number): number {
  const feeRate = Math.max(0, feePctPerSide) / 100;
  return Math.max(0, notionalUsd) * feeRate * 2;
}

/**
 * Slippage is already embedded inside execution fill prices (entry & exit).
 * This value is strictly for separated cost reporting and MUST NOT be subtracted again from PnL.
 */
export function computeReportedSlippageUsd(notionalUsd: number, slippageBpsPerSide: number): number {
  const slipRate = Math.max(0, slippageBpsPerSide) / 10_000;
  return Math.max(0, notionalUsd) * slipRate;
}

/**
 * Reconciles gross PnL, fees, funding, and net PnL without double-subtracting slippage.
 */
export function reconcileTradeCosts(trades: Array<{
  grossPnlUsd: number;
  feeUsd: number;
  slippageUsd: number;
  fundingUsd?: number;
  netPnlUsd: number;
}>): CostLedgerSummary {
  let grossPnlUsd = 0;
  let totalFeesUsd = 0;
  let totalSlippageReportedUsd = 0;
  let totalFundingUsd = 0;
  let netPnlUsd = 0;

  for (const t of trades) {
    grossPnlUsd += t.grossPnlUsd;
    totalFeesUsd += t.feeUsd;
    totalSlippageReportedUsd += t.slippageUsd;
    totalFundingUsd += t.fundingUsd ?? 0;
    netPnlUsd += t.netPnlUsd;
  }

  const expectedNet = grossPnlUsd - totalFeesUsd - totalFundingUsd;
  const discrepancyUsd = Math.abs(expectedNet - netPnlUsd);
  // Tolerance accounts for per-trade 2-decimal display rounding
  const tolerance = Math.max(0.05, trades.length * 0.02);

  return {
    grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
    totalFeesUsd: Number(totalFeesUsd.toFixed(4)),
    totalSlippageReportedUsd: Number(totalSlippageReportedUsd.toFixed(4)),
    totalFundingUsd: Number(totalFundingUsd.toFixed(4)),
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    reconciled: discrepancyUsd <= tolerance,
    discrepancyUsd: Number(discrepancyUsd.toFixed(4)),
  };
}
