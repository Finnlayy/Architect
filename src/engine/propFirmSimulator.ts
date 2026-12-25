/**
 * OMEGA NIO — Prop Firm Challenge Monte Carlo & Step Tester
 * Modeled after LuxAlgo/prop-firm-sim mechanics:
 *  - Exact Static vs. Trailing EOD vs. Trailing Intraday Drawdown Floors
 *  - Prior-day Daily Loss Limit enforcement
 *  - Multi-phase Evaluation (Phase 1 -> Phase 2 -> Funded Payout Gate)
 *  - Consistency rule tracking & Risk-per-Trade EV optimization sweep
 */
import {
  BacktestResult,
  PropFirmAttemptTrade,
  PropFirmAutotestBatchResult,
  PropFirmAutotestRunSummary,
  PropFirmFrictionConfig,
  PropFirmLiveAttempt,
  PropFirmPreset,
  PropFirmRiskSweepPoint,
  PropFirmSamplePath,
  PropFirmSimConfig,
  PropFirmSimulationResult,
  PropFirmValidationGates,
  PropFirmValidationStatus,
} from '../types/terminal';

import { UPCOMERS_PRESETS } from './upcomersPresets';

export const PROP_FIRM_PRESETS: PropFirmPreset[] = [
  // ── $1 – $15 Micro, Trial & Pay-After-Pass Tiers ─────────────────────────
  {
    id: 'propscholar-1k-micro',
    firmName: 'PropScholar',
    challengeName: '1K $1 Micro Trial (2-Step)',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 1_000,
    feeUsd: 1,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 2,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '1 USD Einstieg · Strenges 3% Daily / 6% Max Static Limit',
  },
  {
    id: 'goatfunded-2500-pap',
    firmName: 'Goat Funded Trader',
    challengeName: '2.5K $1 Start (Pay-After-Pass)',
    category: 'CFD',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 2_500,
    feeUsd: 1,
    activationFeeUsd: 39,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalLossPct: 8,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '$1 Start-Up · $39 Activation Fee erst nach Bestehen fällig',
  },
  {
    id: 'aquafunded-5k-micro',
    firmName: 'AquaFunded',
    challengeName: '5K $5 Micro Entry',
    category: 'CFD',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 5_000,
    feeUsd: 5,
    activationFeeUsd: 29,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '$5 Entry-Promo · $29 Funded Activation · Static Balance DD',
  },
  {
    id: 'hyrotrader-5k-micro',
    firmName: 'HyroTrader',
    challengeName: '5K Crypto Micro Core',
    category: 'CRYPTO',
    evaluationModel: '2_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 9,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 3,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 40,
    payoutTargetPct: 4,
    ruleHighlights: 'Crypto Perpetuals (Bybit/BloFin) · Max 40% Consistency Rule',
  },
  {
    id: 'maven-2k-mini',
    firmName: 'Maven Trading',
    challengeName: '2K Mini 2-Step',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 2_000,
    feeUsd: 13,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '0 Min Trading Days · Trailing EOD Drawdown · Ultra-Low Entry',
  },

  // ── $20 – $100 Starter, Instant & Pay-After-Pass Tiers ───────────────────
  {
    id: 'maven-5k-standard',
    firmName: 'Maven Trading',
    challengeName: '5K 2-Step Standard',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 19,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalLossPct: 8,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Keine Mindest-Handelstage · Static 8% Max DD · 80% Split',
  },
  {
    id: 'kraken-funded-1k',
    firmName: 'Kraken Funded',
    challengeName: '1K Kraken Funded (1-Step)',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 1_000,
    feeUsd: 20,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Kraken App / Pro · Kein Daily Limit · 5% Static Max DD · 80%–90% Split',
  },
  {
    id: 'breakout-5k-turbo',
    firmName: 'Breakout (Kraken)',
    challengeName: '5K 1-Step Turbo',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 20,
    activationFeeUsd: 0,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 3,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Kraken-Infrastruktur · 9% Target · 3% Static Max DD · On-Demand USDC',
  },
  {
    id: 'forrealfunding-10k-pap',
    firmName: 'For Real Funding',
    challengeName: '10K Pay-After-Pass',
    category: 'CFD',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 10_000,
    feeUsd: 24,
    activationFeeUsd: 129,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 4,
    maxTotalLossPct: 8,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 35,
    payoutTargetPct: 4,
    ruleHighlights: '$24 Upfront + $129 Activation erst nach P2 · 35% Consistency',
  },
  {
    id: 'fundednext-5k-lite',
    firmName: 'FundedNext',
    challengeName: '5K Stellar Lite',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 32,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 4,
    maxDailyLossPct: 4,
    maxTotalLossPct: 8,
    drawdownMode: 'STATIC',
    minTradingDays: 5,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    ruleHighlights: 'Niedrige Phase-2 Hürde (4%) · 5 Min-Tage pro Phase · 80% Split',
  },
  {
    id: 'breakout-5k-pro',
    firmName: 'Breakout (Kraken)',
    challengeName: '5K 1-Step Pro',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 33,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 12% Target · 5% Static Max DD · 0 Min-Tage',
  },
  {
    id: 'fundingpips-5k-2step',
    firmName: 'FundingPips',
    challengeName: '5K 2-Step Standard',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 36,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    ruleHighlights: '3% Max-Risk pro Idee (<50K) · News +/-5m Regel · 80%–100% Split',
  },
  {
    id: 'the5ers-5k-highstakes',
    firmName: 'The5ers',
    challengeName: '5K High Stakes',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 39,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Daily Reset 00:00 UTC+3 auf max(Balance, Equity) · Fee Refund',
  },
  {
    id: 'breakout-10k-turbo',
    firmName: 'Breakout (Kraken)',
    challengeName: '10K 1-Step Turbo',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 40,
    activationFeeUsd: 0,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 3,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 9% Target · 3% Daily / 3% Static Max DD',
  },
  {
    id: 'topstep-50k-combine',
    firmName: 'Topstep',
    challengeName: '50K Combine (EOD + PA)',
    category: 'FUTURES',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 50_000,
    feeUsd: 49,
    activationFeeUsd: 149,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 2,
    maxTradingDays: 30,
    consistencyMaxDayPct: 50,
    payoutTargetPct: 4,
    ruleHighlights: '$49/Mo + $149 XFA Activation · EOD Trailing · 50% Consistency',
  },
  {
    id: 'kraken-funded-5k',
    firmName: 'Kraken Funded',
    challengeName: '5K Kraken Funded (1-Step)',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 5_000,
    feeUsd: 50,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Kraken Pro Crypto Perps · Kein Daily Limit · 5% Static Max DD',
  },
  {
    id: 'fundednext-10k-lite',
    firmName: 'FundedNext',
    challengeName: '10K Stellar Lite',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 59,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 4,
    maxDailyLossPct: 4,
    maxTotalLossPct: 8,
    drawdownMode: 'STATIC',
    minTradingDays: 5,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    ruleHighlights: 'Stellar Lite 10K · 8%/4% Targets · 5 Min Trading Days',
  },
  {
    id: 'breakout-10k-pro',
    firmName: 'Breakout (Kraken)',
    challengeName: '10K 1-Step Pro',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 65,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 12% Target · 5% Static DD · USDC Payout',
  },
  {
    id: 'fundingpips-10k-2step',
    firmName: 'FundingPips',
    challengeName: '10K 2-Step Standard',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 66,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    ruleHighlights: 'Standard Balance-DD · Bi-Weekly / On-Demand Payouts',
  },
  {
    id: 'fundingpips-5k-zero',
    firmName: 'FundingPips',
    challengeName: '5K Zero Instant',
    category: 'CFD',
    evaluationModel: 'INSTANT',
    accountSizeUsd: 5_000,
    feeUsd: 69,
    activationFeeUsd: 0,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 5,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 5,
    maxTradingDays: 60,
    consistencyMaxDayPct: 45,
    payoutTargetPct: 3,
    ruleHighlights: 'Instant Funded ab Tag 1 (keine P1/P2) · 45% Consistency Rule',
  },
  {
    id: 'fundednext-5k-instant',
    firmName: 'FundedNext',
    challengeName: '5K Stellar Instant',
    category: 'CFD',
    evaluationModel: 'INSTANT',
    accountSizeUsd: 5_000,
    feeUsd: 79,
    activationFeeUsd: 0,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 5,
    ruleHighlights: 'Direkt Funded · 5% Erst-Payout Hürde · EOD Trailing Floor',
  },
  {
    id: 'myfundedfutures-50k-starter',
    firmName: 'MyFundedFutures',
    challengeName: '50K Starter (No Activation Fee)',
    category: 'FUTURES',
    evaluationModel: '1_STEP',
    accountSizeUsd: 50_000,
    feeUsd: 80,
    activationFeeUsd: 0,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 2.5,
    maxTotalLossPct: 4,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 3,
    maxTradingDays: 30,
    consistencyMaxDayPct: 40,
    payoutTargetPct: 4,
    ruleHighlights: 'CME Futures · Keine Activation Fee ($0 PA) · EOD Trailing',
  },
  {
    id: 'breakout-10k-classic',
    firmName: 'Breakout (Kraken)',
    challengeName: '10K 1-Step Classic',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 85,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 10% Target · Static 6% Max DD · On-Demand USDC',
  },
  {
    id: 'kraken-funded-10k',
    firmName: 'Kraken Funded',
    challengeName: '10K Kraken Funded (1-Step)',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 90,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Kraken App / Pro · 12% Target · Kein Daily Limit · 5% Static DD',
  },
  {
    id: 'breakout-25k-turbo',
    firmName: 'Breakout (Kraken)',
    challengeName: '25K 1-Step Turbo',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 95,
    activationFeeUsd: 0,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 3,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 9% Target · 3% Static Max DD · Unter $100',
  },
  {
    id: 'the5ers-20k-bootcamp',
    firmName: 'The5ers',
    challengeName: '20K Bootcamp (Pay-After-Pass)',
    category: 'CFD',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 20_000,
    feeUsd: 95,
    activationFeeUsd: 205,
    phase1TargetPct: 6,
    phase2TargetPct: 6,
    maxDailyLossPct: 2.5,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 90,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '$95 Entry + $205 nach Bestehen · Niedrige 6% Phase-Ziele',
  },

  // ── $100 – $500 Standard, Pro & High-Capacity Tiers ──────────────────────
  {
    id: 'instantfunding-12k-ifzero',
    firmName: 'Instant Funding',
    challengeName: '12.5K IF Zero (Direct Funded)',
    category: 'CFD',
    evaluationModel: 'INSTANT',
    accountSizeUsd: 12_500,
    feeUsd: 119,
    activationFeeUsd: 0,
    phase1TargetPct: 0,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 35,
    payoutTargetPct: 4,
    ruleHighlights: 'Kein Evaluation-Test · 35% Consistency · 80%–90% Payout Split',
  },
  {
    id: 'fundingpips-25k-2step',
    firmName: 'FundingPips',
    challengeName: '25K 2-Step Evaluation',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 139,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    ruleHighlights: '8% / 5% Targets · Static Balance Drawdown · On-Demand Reward',
  },
  {
    id: 'ftmo-10k-2step',
    firmName: 'FTMO',
    challengeName: '10K 2-Step Standard',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 10_000,
    feeUsd: 160,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 4,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'FTMO Classic · Fee-Refund bei erstem Payout · 4 Min-Tage/Phase',
  },
  {
    id: 'the5ers-25k-highstakes',
    firmName: 'The5ers',
    challengeName: '25K High Stakes',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 165,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Skalierung bis $500K · UTC+3 Equity-Baseline Daily Check',
  },
  {
    id: 'apex-50k-trailing',
    firmName: 'Apex Trader Funding',
    challengeName: '50K Intraday Trailing (+PA)',
    category: 'FUTURES',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 50_000,
    feeUsd: 167,
    activationFeeUsd: 140,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 2.5,
    maxTotalLossPct: 5,
    drawdownMode: 'TRAILING_INTRADAY',
    minTradingDays: 7,
    maxTradingDays: 45,
    consistencyMaxDayPct: 30,
    payoutTargetPct: 4,
    ruleHighlights: 'Intraday Unrealized Peak Trailing · $140 PA Activation · 30% Rule',
  },
  {
    id: 'breakout-25k-pro',
    firmName: 'Breakout (Kraken)',
    challengeName: '25K 1-Step Pro',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 150,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 12% Target · Static 5% DD · On-Demand USDC',
  },
  {
    id: 'breakout-25k-classic',
    firmName: 'Breakout (Kraken)',
    challengeName: '25K 1-Step Classic',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 215,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 10% Target · 6% Static Max DD Buffer',
  },
  {
    id: 'hyrotrader-25k-1step',
    firmName: 'HyroTrader',
    challengeName: '25K 1-Step Crypto Perp',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 229,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 0,
    maxDailyLossPct: 4,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 5,
    maxTradingDays: 60,
    consistencyMaxDayPct: 40,
    payoutTargetPct: 4,
    ruleHighlights: 'Direkte API Execution · 5 Min-Tage · 40% Consistency Score',
  },
  {
    id: 'kraken-funded-25k',
    firmName: 'Kraken Funded',
    challengeName: '25K Kraken Funded (1-Step)',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 250,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 0,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Kraken Pro 25K Funded · Kein Daily Limit · 5% Static Max DD',
  },
  {
    id: 'ftmo-25k-2step',
    firmName: 'FTMO',
    challengeName: '25K 2-Step Standard',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 25_000,
    feeUsd: 270,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 4,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Klassisches 10%/5% Regelwerk · 80%–90% Scaling Split',
  },
  {
    id: 'breakout-50k-pro',
    firmName: 'Breakout (Kraken)',
    challengeName: '50K 1-Step Pro',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 50_000,
    feeUsd: 280,
    activationFeeUsd: 0,
    phase1TargetPct: 12,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 5,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 50K Pro · 5% Static DD · 24/7 USDC Payout',
  },
  {
    id: 'fundednext-50k-stellar',
    firmName: 'FundedNext',
    challengeName: '50K Stellar 2-Step',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 50_000,
    feeUsd: 299,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 5,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '15% Profit Share aus Evaluation-Phase nach erstem Payout',
  },
  {
    id: 'topstep-100k-eod',
    firmName: 'Topstep',
    challengeName: '100K Combine (EOD + PA)',
    category: 'FUTURES',
    evaluationModel: 'PAY_AFTER_PASS',
    accountSizeUsd: 100_000,
    feeUsd: 325,
    activationFeeUsd: 149,
    phase1TargetPct: 6,
    phase2TargetPct: 0,
    maxDailyLossPct: 2,
    maxTotalLossPct: 3,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 2,
    maxTradingDays: 45,
    consistencyMaxDayPct: 50,
    payoutTargetPct: 4,
    ruleHighlights: '$3K Max Loss Limit (3%) · 50% Best-Day Rule · $149 XFA Fee',
  },
  {
    id: 'breakout-100k-turbo',
    firmName: 'Breakout (Kraken)',
    challengeName: '100K 1-Step Turbo',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 100_000,
    feeUsd: 330,
    activationFeeUsd: 0,
    phase1TargetPct: 9,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 3,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 100K Account für $330 · 3% Static Max DD',
  },
  {
    id: 'ftmo-50k-1step',
    firmName: 'FTMO',
    challengeName: '50K 1-Step Challenge',
    category: 'CFD',
    evaluationModel: '1_STEP',
    accountSizeUsd: 50_000,
    feeUsd: 390,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 10,
    drawdownMode: 'TRAILING_EOD',
    minTradingDays: 4,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: '1-Phase 10% Target · Strengeres 3% Daily Loss Limit',
  },
  {
    id: 'fundingpips-100k-2step',
    firmName: 'FundingPips',
    challengeName: '100K 2-Step Evaluation',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 100_000,
    feeUsd: 399,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 3,
    ruleHighlights: 'Flagship 100K 2-Step · 8%/5% Targets · On-Demand Rewards',
  },
  {
    id: 'breakout-50k-crypto',
    firmName: 'Breakout (Kraken)',
    challengeName: '50K 1-Step Classic',
    category: 'CRYPTO',
    evaluationModel: '1_STEP',
    accountSizeUsd: 50_000,
    feeUsd: 400,
    activationFeeUsd: 0,
    phase1TargetPct: 10,
    phase2TargetPct: 0,
    maxDailyLossPct: 3,
    maxTotalLossPct: 6,
    drawdownMode: 'STATIC',
    minTradingDays: 0,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Breakout by Kraken · 50K Classic · 6% Static DD · 80%–90% Split',
  },
  {
    id: 'the5ers-100k-highstakes',
    firmName: 'The5ers',
    challengeName: '100K High Stakes',
    category: 'CFD',
    evaluationModel: '2_STEP',
    accountSizeUsd: 100_000,
    feeUsd: 495,
    activationFeeUsd: 0,
    phase1TargetPct: 8,
    phase2TargetPct: 5,
    maxDailyLossPct: 5,
    maxTotalLossPct: 10,
    drawdownMode: 'STATIC',
    minTradingDays: 3,
    maxTradingDays: 60,
    consistencyMaxDayPct: 0,
    payoutTargetPct: 4,
    ruleHighlights: 'Unter $500 100K Benchmark · 8%/5% Targets · Refund bei Payout 1',
  },

  // ── Upcomers (upcomers.com/de/start#challenges) — Vollständiger Katalog ────
  // CFDs / cTrader · Perpetuals / Crypto (Hyperliquid) · Futures (Upcomers X)
  // Inkl. 5K, 10K, 25K, 50K, 100K, 150K (Futures), 200K & Instant Funding
  ...UPCOMERS_PRESETS,
];

function createRng(seed: number): () => number {
  let state = (seed >>> 0) || 1337;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplePoisson(lambda: number, rng: () => number): number {
  if (lambda <= 0.1) return 1;
  const L = Math.exp(-Math.min(12, lambda));
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L && k < 24);
  return Math.max(1, k - 1);
}

export function extractStrategyStatsFromBacktest(result: BacktestResult | null): {
  winRatePct: number;
  avgWinR: number;
  avgLossR: number;
  tradesPerDay: number;
  sourceNote: string;
} | null {
  if (!result || !result.trades || result.trades.length === 0) return null;
  const trades = result.trades;
  const wins = trades.filter((t) => t.netPnlUsd > 0);
  const losses = trades.filter((t) => t.netPnlUsd <= 0);
  const winRatePct = Number(((wins.length / trades.length) * 100).toFixed(1));
  const avgWinR =
    wins.length > 0
      ? Number(
          (
            wins.reduce((acc, t) => acc + Math.max(0.2, Math.abs(t.rMultiple || 1.2)), 0) /
            wins.length
          ).toFixed(2)
        )
      : 1.6;
  const avgLossR =
    losses.length > 0
      ? Number(
          (
            losses.reduce((acc, t) => acc + Math.max(0.3, Math.abs(t.rMultiple || 1.0)), 0) /
            losses.length
          ).toFixed(2)
        )
      : 1.0;

  const spanMs = Math.max(
    86_400_000,
    trades[trades.length - 1].exitTime - trades[0].entryTime
  );
  const days = Math.max(1, spanMs / 86_400_000);
  const tradesPerDay = Number(Math.max(1, Math.min(10, trades.length / days)).toFixed(1));

  return {
    winRatePct,
    avgWinR,
    avgLossR,
    tradesPerDay,
    sourceNote: `${trades.length} Backtest-Trades (${result.symbol} · ${result.timeframe})`,
  };
}

interface SinglePathRunResult {
  passedPhase1: boolean;
  passedPhase2: boolean;
  passedAll: boolean;
  failType: 'NONE' | 'DAILY_LOSS' | 'MAX_LOSS' | 'TIMEOUT';
  totalDays: number;
  outcome: PropFirmSamplePath['outcome'];
  equitySeries: number[];
}

function clampNum(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

export function sanitizePropFirmPreset(raw: PropFirmPreset): PropFirmPreset {
  const minDays = Math.round(clampNum(raw.minTradingDays, 0, 100, 0));
  const maxDays = Math.round(clampNum(raw.maxTradingDays, Math.max(1, minDays), 365, 60));
  const inferredModel =
    raw.evaluationModel ||
    (raw.phase1TargetPct <= 0
      ? 'INSTANT'
      : (raw.activationFeeUsd ?? 0) > 0
        ? 'PAY_AFTER_PASS'
        : raw.phase2TargetPct > 0
          ? '2_STEP'
          : '1_STEP');
  const isInstant = inferredModel === 'INSTANT' || raw.phase1TargetPct <= 0;
  return {
    ...raw,
    evaluationModel: inferredModel,
    accountSizeUsd: Math.round(clampNum(raw.accountSizeUsd, 500, 5_000_000, 100_000)),
    feeUsd: Number(clampNum(raw.feeUsd, 0, 100_000, 0).toFixed(2)),
    activationFeeUsd: Number(clampNum(raw.activationFeeUsd ?? 0, 0, 100_000, 0).toFixed(2)),
    phase1TargetPct: isInstant ? 0 : Number(clampNum(raw.phase1TargetPct, 0.5, 50, 10).toFixed(2)),
    phase2TargetPct: isInstant ? 0 : Number(clampNum(raw.phase2TargetPct, 0, 50, 0).toFixed(2)),
    maxDailyLossPct: Number(clampNum(raw.maxDailyLossPct, 0, 50, 5).toFixed(2)),
    maxTotalLossPct: Number(clampNum(raw.maxTotalLossPct, 0.5, 80, 10).toFixed(2)),
    minTradingDays: minDays,
    maxTradingDays: maxDays,
    consistencyMaxDayPct: Number(clampNum(raw.consistencyMaxDayPct, 0, 100, 0).toFixed(1)),
    payoutTargetPct: Number(clampNum(raw.payoutTargetPct, 0.5, 50, 4).toFixed(2)),
  };
}

function simulateSingleChallengePath(
  config: PropFirmSimConfig,
  riskPctOverride: number | null,
  rng: () => number,
  recordSeries: boolean
): SinglePathRunResult {
  const preset = sanitizePropFirmPreset(config.preset);
  const acc = preset.accountSizeUsd;
  const riskPct = clampNum(riskPctOverride ?? config.riskPerTradePct, 0.1, 5, 0.75);
  const winProb = clampNum(config.winRatePct / 100, 0.05, 0.95, 0.48);
  const avgWinR = clampNum(config.avgWinR, 0.2, 20, 1.8);
  const avgLossR = clampNum(config.avgLossR, 0.2, 20, 1.0);
  const tradesPerDay = clampNum(config.tradesPerDay, 0.2, 20, 3);

  const isInstant = preset.evaluationModel === 'INSTANT' || preset.phase1TargetPct <= 0;
  const phases: Array<{ phaseNum: 1 | 2 | 3; targetPct: number }> = [];
  if (!isInstant) {
    phases.push({ phaseNum: 1, targetPct: preset.phase1TargetPct });
    if (preset.phase2TargetPct > 0) {
      phases.push({ phaseNum: 2, targetPct: preset.phase2TargetPct });
    }
  }
  phases.push({ phaseNum: 3, targetPct: preset.payoutTargetPct });

  let passedPhase1 = isInstant;
  let passedPhase2 = isInstant;
  let totalDays = 0;
  const series: number[] = recordSeries ? [acc] : [];

  for (const phaseObj of phases) {
    let equity = acc;
    let hwm = acc;
    const maxLossDollars = acc * (preset.maxTotalLossPct / 100);
    let drawdownFloor = acc - maxLossDollars;
    const targetEquity = acc * (1 + phaseObj.targetPct / 100);
    let phaseDays = 0;
    let bestSingleDayProfit = 0;
    let phasePassed = false;

    while (phaseDays < preset.maxTradingDays) {
      phaseDays++;
      totalDays++;
      const dayStartEquity = equity;
      const hasDailyLimit = preset.maxDailyLossPct > 0;
      const dailyFloor = hasDailyLimit
        ? dayStartEquity - acc * (preset.maxDailyLossPct / 100)
        : drawdownFloor;
      const nTrades = samplePoisson(tradesPerDay, rng);

      for (let t = 0; t < nTrades; t++) {
        const isWin = rng() < winProb;
        const jitter = 0.85 + rng() * 0.3;
        const rMult = isWin ? avgWinR * jitter : -avgLossR * jitter;
        const tradeRiskDollars = equity * (riskPct / 100);
        const pnl = tradeRiskDollars * rMult;

        equity = Math.max(0, equity + pnl);

        if (preset.drawdownMode === 'TRAILING_INTRADAY') {
          if (equity > hwm) {
            hwm = equity;
            drawdownFloor = Math.min(acc, hwm - maxLossDollars);
          }
        }

        if (hasDailyLimit && equity <= dailyFloor) {
          if (recordSeries) series.push(equity);
          return {
            passedPhase1,
            passedPhase2,
            passedAll: false,
            failType: 'DAILY_LOSS',
            totalDays,
            outcome:
              phaseObj.phaseNum === 1
                ? 'FAILED_PHASE_1'
                : phaseObj.phaseNum === 2
                  ? 'FAILED_PHASE_2'
                  : 'FAILED_FUNDED',
            equitySeries: series,
          };
        }

        if (equity <= drawdownFloor) {
          if (recordSeries) series.push(equity);
          return {
            passedPhase1,
            passedPhase2,
            passedAll: false,
            failType: 'MAX_LOSS',
            totalDays,
            outcome:
              phaseObj.phaseNum === 1
                ? 'FAILED_PHASE_1'
                : phaseObj.phaseNum === 2
                  ? 'FAILED_PHASE_2'
                  : 'FAILED_FUNDED',
            equitySeries: series,
          };
        }
      }

      if (preset.drawdownMode === 'TRAILING_EOD') {
        if (equity > hwm) {
          hwm = equity;
          drawdownFloor = Math.min(acc, hwm - maxLossDollars);
        }
      }

      const dayProfit = Math.max(0, equity - dayStartEquity);
      if (dayProfit > bestSingleDayProfit) {
        bestSingleDayProfit = dayProfit;
      }

      if (recordSeries) {
        series.push(Number(equity.toFixed(2)));
      }

      const totalProfit = equity - acc;
      const consistencyOk =
        preset.consistencyMaxDayPct <= 0 ||
        totalProfit <= 0 ||
        bestSingleDayProfit / totalProfit <= preset.consistencyMaxDayPct / 100;

      if (equity >= targetEquity && phaseDays >= preset.minTradingDays && consistencyOk) {
        phasePassed = true;
        break;
      }
    }

    if (!phasePassed) {
      return {
        passedPhase1,
        passedPhase2,
        passedAll: false,
        failType: 'TIMEOUT',
        totalDays,
        outcome: 'TIMED_OUT',
        equitySeries: series,
      };
    }

    if (phaseObj.phaseNum === 1) {
      passedPhase1 = true;
      if (preset.phase2TargetPct <= 0) {
        passedPhase2 = true;
      }
    }
    if (phaseObj.phaseNum === 2) passedPhase2 = true;
  }

  return {
    passedPhase1: true,
    passedPhase2: true,
    passedAll: true,
    failType: 'NONE',
    totalDays,
    outcome: 'PASSED_FUNDED',
    equitySeries: series,
  };
}

export function runPropFirmMonteCarlo(config: PropFirmSimConfig): PropFirmSimulationResult {
  const safePreset = sanitizePropFirmPreset(config.preset);
  const safeConfig: PropFirmSimConfig = { ...config, preset: safePreset };
  const paths = Math.max(200, Math.min(10_000, Math.round(safeConfig.numPaths || 2000)));
  const rng = createRng(safeConfig.seed);

  let p1Count = 0;
  let p2Count = 0;
  let allCount = 0;
  let failDaily = 0;
  let failMax = 0;
  let failTimeout = 0;
  let totalPassDays = 0;
  const samplePaths: PropFirmSamplePath[] = [];

  for (let i = 0; i < paths; i++) {
    const record = i < 32;
    const res = simulateSingleChallengePath(safeConfig, null, rng, record);
    if (res.passedPhase1) p1Count++;
    if (res.passedPhase2) p2Count++;
    if (res.passedAll) {
      allCount++;
      totalPassDays += res.totalDays;
    } else if (res.failType === 'DAILY_LOSS') {
      failDaily++;
    } else if (res.failType === 'MAX_LOSS') {
      failMax++;
    } else {
      failTimeout++;
    }

    if (record) {
      samplePaths.push({
        id: i + 1,
        outcome: res.outcome,
        finalEquityUsd:
          res.equitySeries[res.equitySeries.length - 1] ?? safePreset.accountSizeUsd,
        equitySeries: res.equitySeries,
      });
    }
  }

  const passAllPct = (allCount / paths) * 100;
  const payoutDollars = safePreset.accountSizeUsd * (safePreset.payoutTargetPct / 100) * 0.8;
  const expectedAttempts = passAllPct > 0.2 ? 100 / passAllPct : 99;
  const activationFee = safePreset.activationFeeUsd ?? 0;
  const expectedTotalFeeUsd = expectedAttempts * safePreset.feeUsd + activationFee;
  const expectedNetEvUsd = payoutDollars - expectedTotalFeeUsd;

  const riskLevels = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5];
  const sweepPaths = Math.min(1000, paths);
  const riskSweep: PropFirmRiskSweepPoint[] = riskLevels.map((rPct) => {
    const sRng = createRng(safeConfig.seed + Math.round(rPct * 1000));
    let sPass = 0;
    let sDaily = 0;
    let sTotal = 0;
    for (let j = 0; j < sweepPaths; j++) {
      const r = simulateSingleChallengePath(safeConfig, rPct, sRng, false);
      if (r.passedAll) sPass++;
      else if (r.failType === 'DAILY_LOSS') sDaily++;
      else if (r.failType === 'MAX_LOSS') sTotal++;
    }
    const pPct = (sPass / sweepPaths) * 100;
    const att = pPct > 0.3 ? 100 / pPct : 99;
    return {
      riskPct: rPct,
      passPct: Number(pPct.toFixed(1)),
      breachDailyPct: Number(((sDaily / sweepPaths) * 100).toFixed(1)),
      breachTotalPct: Number(((sTotal / sweepPaths) * 100).toFixed(1)),
      expectedAttempts: Number(att.toFixed(1)),
      expectedNetEvUsd: Number((payoutDollars - (att * safePreset.feeUsd + activationFee)).toFixed(0)),
    };
  });

  const bestRisk = riskSweep.reduce(
    (best, cur) => (cur.expectedNetEvUsd > best.expectedNetEvUsd ? cur : best),
    riskSweep[0]
  );

  return {
    passPhase1Pct: Number(((p1Count / paths) * 100).toFixed(1)),
    passPhase2Pct: Number(((p2Count / paths) * 100).toFixed(1)),
    passAllPct: Number(passAllPct.toFixed(1)),
    failDailyLossPct: Number(((failDaily / paths) * 100).toFixed(1)),
    failMaxLossPct: Number(((failMax / paths) * 100).toFixed(1)),
    timeoutPct: Number(((failTimeout / paths) * 100).toFixed(1)),
    avgDaysToPass: allCount > 0 ? Number((totalPassDays / allCount).toFixed(1)) : 0,
    expectedAttempts: Number(expectedAttempts.toFixed(1)),
    expectedTotalFeeUsd: Number(expectedTotalFeeUsd.toFixed(0)),
    expectedNetEvUsd: Number(expectedNetEvUsd.toFixed(0)),
    optimalRiskPct: bestRisk.riskPct,
    samplePaths,
    riskSweep,
    computedAt: Date.now(),
  };
}

export function createInitialLiveAttempt(preset: PropFirmPreset, seed: number): PropFirmLiveAttempt {
  const snap = sanitizePropFirmPreset(preset);
  const acc = snap.accountSizeUsd;
  const maxLossDollars = acc * (snap.maxTotalLossPct / 100);
  const drawdownFloor = acc - maxLossDollars;
  const dailyFloor = snap.maxDailyLossPct > 0 ? acc - acc * (snap.maxDailyLossPct / 100) : drawdownFloor;
  const isInstant = snap.evaluationModel === 'INSTANT' || snap.phase1TargetPct <= 0;
  const startTargetPct = isInstant ? snap.payoutTargetPct : snap.phase1TargetPct;
  const targetUsd = acc * (1 + startTargetPct / 100);
  return {
    seed,
    presetSnapshot: snap,
    phase: isInstant ? 3 : 1,
    day: 1,
    phaseDay: 1,
    equityUsd: acc,
    highWaterMarkUsd: acc,
    drawdownFloorUsd: drawdownFloor,
    dayStartEquityUsd: acc,
    dailyFloorUsd: dailyFloor,
    phaseTargetUsd: targetUsd,
    bestSingleDayProfitUsd: 0,
    consistencyPct: 0,
    outcome: 'ACTIVE',
    breachReason: null,
    trades: [],
    equityHistory: [acc],
    floorHistory: [drawdownFloor],
    dailyFloorHistory: [dailyFloor],
  };
}

export function stepLiveAttemptOneDay(
  prev: PropFirmLiveAttempt,
  config: PropFirmSimConfig
): PropFirmLiveAttempt {
  if (prev.outcome !== 'ACTIVE') return prev;
  // Evaluate against the rule snapshot locked when this live run started
  const preset = sanitizePropFirmPreset(prev.presetSnapshot || config.preset);
  const acc = preset.accountSizeUsd;
  const maxLossDollars = acc * (preset.maxTotalLossPct / 100);
  const rng = createRng(prev.seed + prev.day * 7919 + prev.phase * 104729);
  const winProb = clampNum(config.winRatePct / 100, 0.05, 0.95, 0.48);
  const avgWinR = clampNum(config.avgWinR, 0.2, 20, 1.8);
  const avgLossR = clampNum(config.avgLossR, 0.2, 20, 1.0);
  const riskPct = clampNum(config.riskPerTradePct, 0.1, 5, 0.75);
  const tradesPerDay = clampNum(config.tradesPerDay, 0.2, 20, 3);

  let equity = prev.equityUsd;
  let hwm = prev.highWaterMarkUsd;
  let drawdownFloor = prev.drawdownFloorUsd;
  let phase = prev.phase;
  const day = prev.day;
  let phaseDay = prev.phaseDay;
  let phaseTargetUsd = prev.phaseTargetUsd;
  let bestSingleDayProfitUsd = prev.bestSingleDayProfitUsd;

  const dayStartEquity = equity;
  const hasDailyLimit = preset.maxDailyLossPct > 0;
  const dailyFloor = hasDailyLimit
    ? Number((dayStartEquity - acc * (preset.maxDailyLossPct / 100)).toFixed(2))
    : Number(drawdownFloor.toFixed(2));
  const newTrades: PropFirmAttemptTrade[] = [...prev.trades];
  const eqHist = [...prev.equityHistory];
  const flHist = [...prev.floorHistory];
  const dailyFlHist = [...(prev.dailyFloorHistory || [prev.dailyFloorUsd])];
  let outcome: PropFirmLiveAttempt['outcome'] = 'ACTIVE';
  let breachReason: string | null = null;

  const nTrades = samplePoisson(tradesPerDay, rng);
  for (let i = 0; i < nTrades; i++) {
    const isWin = rng() < winProb;
    const jitter = 0.85 + rng() * 0.3;
    const rMult = Number((isWin ? avgWinR * jitter : -avgLossR * jitter).toFixed(2));
    const pnl = equity * (riskPct / 100) * rMult;
    equity = Number(Math.max(0, equity + pnl).toFixed(2));

    if (preset.drawdownMode === 'TRAILING_INTRADAY' && equity > hwm) {
      hwm = equity;
      drawdownFloor = Number(Math.min(acc, hwm - maxLossDollars).toFixed(2));
    }

    let statusNote = isWin ? `WIN +${rMult.toFixed(2)}R` : `LOSS ${rMult.toFixed(2)}R`;

    if (hasDailyLimit && equity <= dailyFloor) {
      outcome = 'FAILED_DAILY_LOSS';
      breachReason = `Daily Loss Limit (-${preset.maxDailyLossPct}%) an Tag ${day} (Phase ${phase === 3 ? 'Funded' : phase}) unterschritten`;
      statusNote = 'BREACH DAILY LOSS';
    } else if (equity <= drawdownFloor) {
      outcome = 'FAILED_MAX_DRAWDOWN';
      breachReason = `Max Drawdown Floor (${preset.drawdownMode}) an Tag ${day} (Phase ${phase === 3 ? 'Funded' : phase}) durchbrochen`;
      statusNote = 'BREACH MAX DD';
    }

    newTrades.push({
      tradeNum: newTrades.length + 1,
      day,
      phase,
      isWin,
      rMultiple: rMult,
      pnlUsd: Number(pnl.toFixed(2)),
      equityAfterUsd: equity,
      drawdownFloorUsd: Number(drawdownFloor.toFixed(2)),
      dailyFloorUsd: dailyFloor,
      statusNote,
    });
    eqHist.push(equity);
    flHist.push(Number(drawdownFloor.toFixed(2)));
    dailyFlHist.push(dailyFloor);

    if (outcome !== 'ACTIVE') break;
  }

  if (outcome === 'ACTIVE' && preset.drawdownMode === 'TRAILING_EOD' && equity > hwm) {
    hwm = equity;
    drawdownFloor = Number(Math.min(acc, hwm - maxLossDollars).toFixed(2));
  }

  const dayProfit = Math.max(0, equity - dayStartEquity);
  if (dayProfit > bestSingleDayProfitUsd) {
    bestSingleDayProfitUsd = Number(dayProfit.toFixed(2));
  }

  const totalPhaseProfit = equity - acc;
  let consistencyPct =
    totalPhaseProfit > 0
      ? Number(Math.min(100, (bestSingleDayProfitUsd / totalPhaseProfit) * 100).toFixed(1))
      : 0;

  const consistencyOk =
    preset.consistencyMaxDayPct <= 0 ||
    totalPhaseProfit <= 0 ||
    bestSingleDayProfitUsd / totalPhaseProfit <= preset.consistencyMaxDayPct / 100;

  let justPromoted = false;
  if (outcome === 'ACTIVE' && equity >= phaseTargetUsd && phaseDay >= preset.minTradingDays && consistencyOk) {
    if (phase === 1 && preset.phase2TargetPct > 0) {
      phase = 2;
      equity = acc;
      hwm = acc;
      drawdownFloor = acc - maxLossDollars;
      phaseTargetUsd = acc * (1 + preset.phase2TargetPct / 100);
      bestSingleDayProfitUsd = 0;
      consistencyPct = 0;
      justPromoted = true;
      eqHist.push(acc);
      flHist.push(drawdownFloor);
      dailyFlHist.push(
        hasDailyLimit
          ? Number((acc - acc * (preset.maxDailyLossPct / 100)).toFixed(2))
          : drawdownFloor
      );
    } else if (phase === 1 || phase === 2) {
      phase = 3;
      equity = acc;
      hwm = acc;
      drawdownFloor = acc - maxLossDollars;
      phaseTargetUsd = acc * (1 + preset.payoutTargetPct / 100);
      bestSingleDayProfitUsd = 0;
      consistencyPct = 0;
      justPromoted = true;
      eqHist.push(acc);
      flHist.push(drawdownFloor);
      dailyFlHist.push(
        hasDailyLimit
          ? Number((acc - acc * (preset.maxDailyLossPct / 100)).toFixed(2))
          : drawdownFloor
      );
    } else {
      outcome = 'PASSED_FUNDED';
      breachReason = `Funded Payout Target (+${preset.payoutTargetPct}%) an Phase-Tag ${phaseDay} (Gesamt Tag ${day}) erreicht!`;
    }
  } else if (outcome === 'ACTIVE' && phaseDay >= preset.maxTradingDays) {
    outcome = 'TIMED_OUT';
    breachReason = `Maximale Phasen-Dauer (${preset.maxTradingDays} Tage) in ${
      phase === 3 ? 'Funded' : `Phase ${phase}`
    } abgelaufen`;
  }

  return {
    ...prev,
    presetSnapshot: preset,
    phase,
    day: outcome === 'ACTIVE' ? day + 1 : day,
    phaseDay: outcome === 'ACTIVE' ? (justPromoted ? 1 : phaseDay + 1) : phaseDay,
    equityUsd: equity,
    highWaterMarkUsd: hwm,
    drawdownFloorUsd: Number(drawdownFloor.toFixed(2)),
    dayStartEquityUsd: equity,
    dailyFloorUsd: hasDailyLimit
      ? Number((equity - acc * (preset.maxDailyLossPct / 100)).toFixed(2))
      : Number(drawdownFloor.toFixed(2)),
    phaseTargetUsd: Number(phaseTargetUsd.toFixed(2)),
    bestSingleDayProfitUsd,
    consistencyPct,
    outcome,
    breachReason,
    trades: newTrades,
    equityHistory: eqHist,
    floorHistory: flHist,
    dailyFloorHistory: dailyFlHist,
  };
}

// ============================================================================
// REALISTIC FRICTION, HEAVY-TAIL CLUSTERING, WILSON LCB95, DSR/PBO & ASYNC AUTOTEST
// ============================================================================

export const DEFAULT_PROP_FIRM_FRICTION: PropFirmFrictionConfig = {
  spreadBps: 1.5,
  commissionPctPerSide: 0.04,
  slippageBps: 2.0,
  enableFatTails: true,
  trialCountK: 1,
  strictTrailingGate: false,
};

function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

function inverseNormalCdf(p: number): number {
  if (p <= 0) return -6;
  if (p >= 1) return 6;
  // Acklam rational approximation
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];
  const plow = 0.02425;
  const phigh = 1 - plow;
  if (p < plow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= phigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function sampleStudentT4(rng: () => number): number {
  const z = sampleStandardNormal(rng);
  let chi2 = 0;
  for (let i = 0; i < 4; i++) {
    const g = sampleStandardNormal(rng);
    chi2 += g * g;
  }
  const t = z / Math.sqrt(Math.max(0.25, chi2 / 4));
  return Math.max(-3.5, Math.min(3.5, t));
}

export function computeWilsonConfidenceInterval(
  passes: number,
  total: number,
  z = 1.96
): { rawPct: number; lowerPct: number; upperPct: number } {
  if (total <= 0) return { rawPct: 0, lowerPct: 0, upperPct: 0 };
  const pHat = Math.max(0, Math.min(1, passes / total));
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (pHat + z2 / (2 * total)) / denom;
  const half =
    (z * Math.sqrt((pHat * (1 - pHat)) / total + z2 / (4 * total * total))) / denom;
  return {
    rawPct: Number((pHat * 100).toFixed(1)),
    lowerPct: Number((Math.max(0, center - half) * 100).toFixed(1)),
    upperPct: Number((Math.min(1, center + half) * 100).toFixed(1)),
  };
}

export interface ExtractedOosStats {
  totalTrades: number;
  oosTradesCount: number;
  winRatePct: number;
  avgWinR: number;
  avgLossR: number;
  tradesPerDay: number;
  avgStopDistPct: number;
  isRMultiples: number[];
  oosRMultiples: number[];
  sourceNote: string;
}

export function extractOosStrategyStats(result: BacktestResult | null): ExtractedOosStats | null {
  if (!result || !result.trades || result.trades.length === 0) return null;
  const allTrades = result.trades;
  const splitIdx = allTrades.length >= 20 ? Math.floor(allTrades.length / 2) : 0;
  const isTrades = allTrades.slice(0, splitIdx);
  const oosTrades = allTrades.slice(splitIdx);

  const wins = oosTrades.filter((t) => t.netPnlUsd > 0);
  const losses = oosTrades.filter((t) => t.netPnlUsd <= 0);
  const winRatePct = Number(((wins.length / Math.max(1, oosTrades.length)) * 100).toFixed(1));
  const avgWinR =
    wins.length > 0
      ? Number(
          (
            wins.reduce((acc, t) => acc + Math.max(0.2, Math.abs(t.rMultiple || 1.2)), 0) /
            wins.length
          ).toFixed(2)
        )
      : 1.6;
  const avgLossR =
    losses.length > 0
      ? Number(
          (
            losses.reduce((acc, t) => acc + Math.max(0.3, Math.abs(t.rMultiple || 1.0)), 0) /
            losses.length
          ).toFixed(2)
        )
      : 1.0;

  const spanMs = Math.max(
    86_400_000,
    oosTrades[oosTrades.length - 1].exitTime - oosTrades[0].entryTime
  );
  const days = Math.max(1, spanMs / 86_400_000);
  const tradesPerDay = Number(Math.max(1, Math.min(12, oosTrades.length / days)).toFixed(1));

  const avgStopDistPct =
    oosTrades.reduce((acc, t) => {
      const dist =
        t.entryPrice > 0
          ? (Math.abs(t.entryPrice - t.stopLossPrice) / t.entryPrice) * 100
          : 1.0;
      return acc + Math.max(0.15, Math.min(8.0, dist));
    }, 0) / Math.max(1, oosTrades.length);

  return {
    totalTrades: allTrades.length,
    oosTradesCount: oosTrades.length,
    winRatePct,
    avgWinR,
    avgLossR,
    tradesPerDay,
    avgStopDistPct: Number(avgStopDistPct.toFixed(3)),
    isRMultiples: isTrades.map((t) => t.rMultiple || (t.netPnlUsd > 0 ? 1.2 : -1.0)),
    oosRMultiples: oosTrades.map((t) => t.rMultiple || (t.netPnlUsd > 0 ? 1.2 : -1.0)),
    sourceNote: `${oosTrades.length} OOS-Trades von ${allTrades.length} (${result.symbol} · ${result.timeframe})`,
  };
}

export function computeDeflatedSharpeAndPbo(
  oosReturns: number[],
  isReturns: number[],
  trialCountK: number
): { dsrProbability: number; pboProbability: number } {
  const kTrials = Math.max(1, Math.round(trialCountK || 1));
  if (oosReturns.length < 15) {
    return { dsrProbability: 0, pboProbability: 1.0 };
  }

  const n = oosReturns.length;
  const mean = oosReturns.reduce((a, b) => a + b, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const r of oosReturns) {
    const d = r - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  const variance = m2 / Math.max(1, n - 1);
  const std = Math.sqrt(Math.max(1e-9, variance));
  const sr = mean / std;
  const gamma3 = m3 / n / Math.pow(std, 3);
  const gamma4 = Math.max(1.5, m4 / n / Math.pow(std, 4));

  // Bailey & López de Prado (2014) Expected Maximum Sharpe under K independent trials
  const eulerGamma = 0.5772156649;
  const sr0 =
    kTrials > 1
      ? Math.sqrt(1 / Math.max(2, n - 1)) *
        ((1 - eulerGamma) * inverseNormalCdf(1 - 1 / kTrials) +
          eulerGamma * inverseNormalCdf(1 - 1 / (kTrials * Math.E)))
      : 0;

  const srVar = Math.max(
    1e-6,
    (1 - gamma3 * sr + ((gamma4 - 1) / 4) * sr * sr) / Math.max(1, n - 1)
  );
  const dsrZ = (sr - sr0) / Math.sqrt(srVar);
  const dsrProbability = Number(Math.max(0, Math.min(1, normalCdf(dsrZ))).toFixed(3));

  // Walk-Forward / CSCV-style block PBO estimation across OOS & IS splits
  const blockCount = oosReturns.length >= 40 ? 8 : 4;
  const blockSize = Math.floor(oosReturns.length / blockCount);
  const blockMeans: number[] = [];
  for (let b = 0; b < blockCount; b++) {
    const slice = oosReturns.slice(b * blockSize, (b + 1) * blockSize);
    const bMean = slice.reduce((acc, v) => acc + v, 0) / Math.max(1, slice.length);
    blockMeans.push(bMean);
  }
  const overallMedian = [...blockMeans].sort((a, b) => a - b)[Math.floor(blockMeans.length / 2)];
  const underperformingBlocks = blockMeans.filter((m) => m <= 0 || m < overallMedian * 0.25).length;

  const isMean =
    isReturns.length > 0
      ? isReturns.reduce((a, b) => a + b, 0) / isReturns.length
      : mean;
  const degradationPenalty = isMean > 0 && mean < isMean * 0.5 ? 0.2 : 0;
  const multiTrialInflation = kTrials > 1 ? Math.min(0.35, Math.log(kTrials) * 0.06) : 0;
  const rawPbo = underperformingBlocks / Math.max(1, blockCount) + degradationPenalty + multiTrialInflation;

  return {
    dsrProbability,
    pboProbability: Number(Math.max(0.01, Math.min(0.99, rawPbo)).toFixed(3)),
  };
}

export interface PropFirmSanityCheck {
  hasBlockingError: boolean;
  warnings: Array<{ level: 'ERROR' | 'WARNING'; message: string }>;
  roundTripFrictionPct: number;
  frictionInR: number;
}

export function evaluatePropFirmSanityChecks(
  preset: PropFirmPreset,
  riskPerTradePct: number,
  winRatePct: number,
  avgWinR: number,
  avgLossR: number,
  friction: PropFirmFrictionConfig,
  oosTradesCount: number,
  avgStopDistPct = 1.0
): PropFirmSanityCheck {
  const warnings: Array<{ level: 'ERROR' | 'WARNING'; message: string }> = [];
  const roundTripFrictionPct =
    Math.max(0, friction.spreadBps) / 100 +
    Math.max(0, friction.commissionPctPerSide) * 2 +
    (Math.max(0, friction.slippageBps) * 2) / 100;
  const safeStopPct = Math.max(0.2, avgStopDistPct);
  const frictionInR = roundTripFrictionPct / safeStopPct;
  const singleLossRiskPct = riskPerTradePct * (avgLossR + frictionInR);

  if (preset.maxDailyLossPct > 0 && singleLossRiskPct >= preset.maxDailyLossPct) {
    warnings.push({
      level: 'ERROR',
      message: `Warnung: 1 Verlust-Trade (~${singleLossRiskPct.toFixed(2)}% inkl. Kosten/Slippage) verletzt bereits das Daily Loss Limit (${preset.maxDailyLossPct}%).`,
    });
  }
  if (singleLossRiskPct >= preset.maxTotalLossPct) {
    warnings.push({
      level: 'ERROR',
      message: `Warnung: 1 Verlust-Trade (~${singleLossRiskPct.toFixed(2)}%) überschreitet den Max Total Drawdown (${preset.maxTotalLossPct}%).`,
    });
  }
  if (preset.maxDailyLossPct > 0 && preset.maxDailyLossPct > preset.maxTotalLossPct) {
    warnings.push({
      level: 'ERROR',
      message: `Regelkonflikt: Daily Loss Limit (${preset.maxDailyLossPct}%) ist größer als Max Total Drawdown (${preset.maxTotalLossPct}%).`,
    });
  }
  if (preset.minTradingDays > preset.maxTradingDays) {
    warnings.push({
      level: 'ERROR',
      message: `Regelkonflikt: Mindest-Handelstage (${preset.minTradingDays}) überschreiten Max. Handelstage (${preset.maxTradingDays}).`,
    });
  }

  const netWinR = avgWinR - frictionInR;
  const netLossR = avgLossR + frictionInR;
  const p = Math.max(0, Math.min(1, winRatePct / 100));
  const netExpectancyR = p * netWinR - (1 - p) * netLossR;
  if (netExpectancyR <= 0) {
    warnings.push({
      level: 'WARNING',
      message: `Warnung: Nach Spread/Kommission/Slippage (${frictionInR.toFixed(2)}R Kosten/Trade) ist der Netto-Erwartungswert negativ (${netExpectancyR.toFixed(3)}R).`,
    });
  }
  if (oosTradesCount < 100) {
    warnings.push({
      level: 'WARNING',
      message: `Stichprobe: Nur ${oosTradesCount} Out-of-Sample Trades (< 100 erforderlich). Für das Siegel „Validiert / Robust“ sind mindestens 100 OOS-Trades nötig.`,
    });
  }

  return {
    hasBlockingError: warnings.some((w) => w.level === 'ERROR'),
    warnings,
    roundTripFrictionPct: Number(roundTripFrictionPct.toFixed(4)),
    frictionInR: Number(frictionInR.toFixed(3)),
  };
}

interface RealisticSinglePathResult {
  passed: boolean;
  outcome: PropFirmAutotestRunSummary['outcome'];
  failReason: PropFirmAutotestRunSummary['failReason'];
  daysToEnd: number;
  tradesCount: number;
  finalEquityUsd: number;
  maxDrawdownPct: number;
  dailyBreached: boolean;
  equitySeries: number[];
}

function simulateRealisticChallengePath(
  config: PropFirmSimConfig,
  friction: PropFirmFrictionConfig,
  oosRMultiples: number[] | null,
  avgStopDistPct: number,
  rng: () => number,
  recordSeries: boolean
): RealisticSinglePathResult {
  const preset = sanitizePropFirmPreset(config.preset);
  const acc = preset.accountSizeUsd;
  const riskPct = clampNum(config.riskPerTradePct, 0.1, 10, 0.75);
  const baseWinProb = clampNum(config.winRatePct / 100, 0.05, 0.95, 0.48);
  const avgWinR = clampNum(config.avgWinR, 0.2, 20, 1.8);
  const avgLossR = clampNum(config.avgLossR, 0.2, 20, 1.0);
  const tradesPerDay = clampNum(config.tradesPerDay, 0.2, 25, 3);

  const roundTripFixedCostPct =
    Math.max(0, friction.spreadBps) / 100 + Math.max(0, friction.commissionPctPerSide) * 2;
  const baseSlippagePct = (Math.max(0, friction.slippageBps) * 2) / 100;
  const safeStopPct = Math.max(0.2, avgStopDistPct || 1.0);

  const isInstant = preset.evaluationModel === 'INSTANT' || preset.phase1TargetPct <= 0;
  const phases: Array<{ phaseNum: 1 | 2 | 3; targetPct: number }> = [];
  if (!isInstant) {
    phases.push({ phaseNum: 1, targetPct: preset.phase1TargetPct });
    if (preset.phase2TargetPct > 0) {
      phases.push({ phaseNum: 2, targetPct: preset.phase2TargetPct });
    }
  }
  phases.push({ phaseNum: 3, targetPct: preset.payoutTargetPct });

  let totalDays = 0;
  let tradesCount = 0;
  let maxObservedDdPct = 0;
  const series: number[] = recordSeries ? [acc] : [];

  for (const phaseObj of phases) {
    let balance = acc;
    let equity = acc;
    let hwm = acc;
    const maxLossDollars = acc * (preset.maxTotalLossPct / 100);
    let drawdownFloor = acc - maxLossDollars;
    const targetEquity = acc * (1 + phaseObj.targetPct / 100);
    let phaseDays = 0;
    let bestSingleDayProfit = 0;
    let phasePassed = false;
    let consecutiveLosses = 0;

    while (phaseDays < preset.maxTradingDays) {
      phaseDays++;
      totalDays++;
      // Prop-firm 00:00 Server Time Daily Reset: higher of day-start Balance or day-start Equity
      const dayStartBalance = balance;
      const dayStartEquity = equity;
      const dailyBaseline = Math.max(dayStartBalance, dayStartEquity);
      const hasDailyLimit = preset.maxDailyLossPct > 0;
      const dailyFloor = hasDailyLimit
        ? dailyBaseline - acc * (preset.maxDailyLossPct / 100)
        : drawdownFloor;

      const nTrades = samplePoisson(tradesPerDay, rng);

      for (let t = 0; t < nTrades; t++) {
        tradesCount++;
        const slipMultiplier = friction.enableFatTails
          ? Math.max(0.5, 1 + Math.abs(sampleStudentT4(rng)) * 0.45)
          : 0.8 + rng() * 0.4;
        const totalTradeFrictionPct = roundTripFixedCostPct + baseSlippagePct * slipMultiplier;
        const frictionR = totalTradeFrictionPct / safeStopPct;

        let rawR: number;
        if (oosRMultiples && oosRMultiples.length >= 20 && rng() < 0.85) {
          // Non-parametric block-aware bootstrap from real OOS trades
          const pickIdx = Math.floor(rng() * oosRMultiples.length);
          const tailNoise = friction.enableFatTails ? sampleStudentT4(rng) * 0.08 : 0;
          rawR = oosRMultiples[pickIdx] + tailNoise;
        } else {
          // Regime-clustered losing streaks + fat-tailed Student-t payout variance
          const streakPenalty = Math.min(0.08, consecutiveLosses * 0.02);
          const effWinProb = Math.max(0.05, Math.min(0.95, baseWinProb - streakPenalty));
          const isWin = rng() < effWinProb;
          const tailSpread = friction.enableFatTails
            ? 1 + sampleStudentT4(rng) * 0.16
            : 0.85 + rng() * 0.3;
          rawR = isWin
            ? avgWinR * Math.max(0.35, tailSpread)
            : -avgLossR * Math.max(0.45, tailSpread);
        }

        const isWinTrade = rawR > 0;
        consecutiveLosses = isWinTrade ? 0 : consecutiveLosses + 1;

        const tradeRiskDollars = equity * (riskPct / 100);
        // Intra-trade MAE excursion check BEFORE trade closes (even winning trades pull back first)
        const intraMaeR = isWinTrade
          ? (0.12 + rng() * 0.65) * avgLossR + frictionR * 0.5
          : Math.abs(rawR) * (1 + rng() * 0.18) + frictionR;
        const intraMinEquity = Math.max(0, equity - tradeRiskDollars * intraMaeR);
        const intraDdPct = Math.max(0, ((hwm - intraMinEquity) / acc) * 100);
        if (intraDdPct > maxObservedDdPct) maxObservedDdPct = intraDdPct;

        if (hasDailyLimit && intraMinEquity <= dailyFloor) {
          if (recordSeries) series.push(Number(intraMinEquity.toFixed(2)));
          return {
            passed: false,
            outcome:
              phaseObj.phaseNum === 1
                ? 'FAILED_PHASE_1'
                : phaseObj.phaseNum === 2
                  ? 'FAILED_PHASE_2'
                  : 'FAILED_FUNDED',
            failReason: 'DAILY_LOSS',
            daysToEnd: totalDays,
            tradesCount,
            finalEquityUsd: Number(intraMinEquity.toFixed(2)),
            maxDrawdownPct: Number(maxObservedDdPct.toFixed(2)),
            dailyBreached: true,
            equitySeries: series,
          };
        }

        if (intraMinEquity <= drawdownFloor) {
          if (recordSeries) series.push(Number(intraMinEquity.toFixed(2)));
          return {
            passed: false,
            outcome:
              phaseObj.phaseNum === 1
                ? 'FAILED_PHASE_1'
                : phaseObj.phaseNum === 2
                  ? 'FAILED_PHASE_2'
                  : 'FAILED_FUNDED',
            failReason: 'MAX_DRAWDOWN',
            daysToEnd: totalDays,
            tradesCount,
            finalEquityUsd: Number(intraMinEquity.toFixed(2)),
            maxDrawdownPct: Number(maxObservedDdPct.toFixed(2)),
            dailyBreached: false,
            equitySeries: series,
          };
        }

        // Trade realization after friction (spread + commission + slippage)
        const netR = rawR - frictionR;
        const pnl = tradeRiskDollars * netR;
        balance = Math.max(0, balance + pnl);
        equity = balance;

        if (preset.drawdownMode === 'TRAILING_INTRADAY' && equity > hwm) {
          hwm = equity;
          drawdownFloor = Math.min(acc, hwm - maxLossDollars);
        }

        const realizedDdPct = Math.max(0, ((hwm - equity) / acc) * 100);
        if (realizedDdPct > maxObservedDdPct) maxObservedDdPct = realizedDdPct;

        if (hasDailyLimit && equity <= dailyFloor) {
          if (recordSeries) series.push(Number(equity.toFixed(2)));
          return {
            passed: false,
            outcome:
              phaseObj.phaseNum === 1
                ? 'FAILED_PHASE_1'
                : phaseObj.phaseNum === 2
                  ? 'FAILED_PHASE_2'
                  : 'FAILED_FUNDED',
            failReason: 'DAILY_LOSS',
            daysToEnd: totalDays,
            tradesCount,
            finalEquityUsd: Number(equity.toFixed(2)),
            maxDrawdownPct: Number(maxObservedDdPct.toFixed(2)),
            dailyBreached: true,
            equitySeries: series,
          };
        }

        if (equity <= drawdownFloor) {
          if (recordSeries) series.push(Number(equity.toFixed(2)));
          return {
            passed: false,
            outcome:
              phaseObj.phaseNum === 1
                ? 'FAILED_PHASE_1'
                : phaseObj.phaseNum === 2
                  ? 'FAILED_PHASE_2'
                  : 'FAILED_FUNDED',
            failReason: 'MAX_DRAWDOWN',
            daysToEnd: totalDays,
            tradesCount,
            finalEquityUsd: Number(equity.toFixed(2)),
            maxDrawdownPct: Number(maxObservedDdPct.toFixed(2)),
            dailyBreached: false,
            equitySeries: series,
          };
        }
      }

      if (preset.drawdownMode === 'TRAILING_EOD' && equity > hwm) {
        hwm = equity;
        drawdownFloor = Math.min(acc, hwm - maxLossDollars);
      }

      const dayProfit = Math.max(0, equity - dayStartEquity);
      if (dayProfit > bestSingleDayProfit) {
        bestSingleDayProfit = dayProfit;
      }

      if (recordSeries) {
        series.push(Number(equity.toFixed(2)));
      }

      const totalProfit = equity - acc;
      const consistencyOk =
        preset.consistencyMaxDayPct <= 0 ||
        totalProfit <= 0 ||
        bestSingleDayProfit / totalProfit <= preset.consistencyMaxDayPct / 100;

      if (equity >= targetEquity && phaseDays >= preset.minTradingDays && consistencyOk) {
        phasePassed = true;
        break;
      }
    }

    if (!phasePassed) {
      return {
        passed: false,
        outcome: 'TIMED_OUT',
        failReason: 'TIMEOUT',
        daysToEnd: totalDays,
        tradesCount,
        finalEquityUsd: Number(equity.toFixed(2)),
        maxDrawdownPct: Number(maxObservedDdPct.toFixed(2)),
        dailyBreached: false,
        equitySeries: series,
      };
    }
  }

  return {
    passed: true,
    outcome: 'PASSED_FUNDED',
    failReason: 'NONE',
    daysToEnd: totalDays,
    tradesCount,
    finalEquityUsd: Number((acc * (1 + preset.payoutTargetPct / 100)).toFixed(2)),
    maxDrawdownPct: Number(maxObservedDdPct.toFixed(2)),
    dailyBreached: false,
    equitySeries: series,
  };
}

export interface RunPropFirmAutotestOptions {
  simConfig: PropFirmSimConfig;
  friction: PropFirmFrictionConfig;
  outerRunsN: number;
  innerPathsM: number;
  oosStats: ExtractedOosStats | null;
}

export async function runPropFirmAutotestBatchAsync(
  options: RunPropFirmAutotestOptions,
  onProgress?: (progressPct: number, completedRuns: number, totalRuns: number) => void,
  abortSignal?: AbortSignal
): Promise<PropFirmAutotestBatchResult> {
  const safePreset = sanitizePropFirmPreset(options.simConfig.preset);
  const safeConfig: PropFirmSimConfig = { ...options.simConfig, preset: safePreset };
  const outerN = Math.max(1, Math.min(5000, Math.round(options.outerRunsN || 100)));
  const innerM = Math.max(200, Math.min(10_000, Math.round(options.innerPathsM || 1000)));
  const friction = options.friction || DEFAULT_PROP_FIRM_FRICTION;
  const oosR = options.oosStats?.oosRMultiples ?? null;
  const isR = options.oosStats?.isRMultiples ?? [];
  const oosTradesCount = options.oosStats?.oosTradesCount ?? 0;
  const avgStopDistPct = options.oosStats?.avgStopDistPct ?? 1.0;

  const runs: PropFirmAutotestRunSummary[] = [];
  const baseSeed = Math.max(1, Math.round(safeConfig.seed || 2026));
  const chunkSize = outerN >= 100 ? 20 : 10;

  // 1. Execute N independent outer evaluation runs asynchronously (non-blocking UI)
  for (let i = 0; i < outerN; i++) {
    if (abortSignal?.aborted) {
      throw new Error('Autotest wurde vom Benutzer abgebrochen.');
    }
    const runSeed = baseSeed + (i + 1) * 7919;
    const rng = createRng(runSeed);
    const res = simulateRealisticChallengePath(
      safeConfig,
      friction,
      oosR,
      avgStopDistPct,
      rng,
      true
    );
    const payoutShare = res.passed
      ? safePreset.accountSizeUsd * (safePreset.payoutTargetPct / 100) * 0.8
      : 0;
    const totalFeePaid =
      safePreset.feeUsd + (res.passed ? (safePreset.activationFeeUsd ?? 0) : 0);

    runs.push({
      runIndex: i + 1,
      seed: runSeed,
      passed: res.passed,
      outcome: res.outcome,
      failReason: res.failReason,
      daysToEnd: res.daysToEnd,
      tradesCount: res.tradesCount,
      finalEquityUsd: res.finalEquityUsd,
      netProfitUsd: Number((payoutShare - totalFeePaid).toFixed(2)),
      maxDrawdownPct: res.maxDrawdownPct,
      dailyBreached: res.dailyBreached,
      equitySeries: res.equitySeries,
    });

    if ((i + 1) % chunkSize === 0 || i === outerN - 1) {
      const progress = Math.min(70, Math.round(((i + 1) / outerN) * 70));
      onProgress?.(progress, i + 1, outerN);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  // 2. Execute M >= 1000 inner Monte Carlo convergence paths for stable DD95 & P5 equity
  const tailDds: number[] = [];
  const tailProfits: number[] = [];
  let dailyBreachInner = 0;
  const innerChunk = 250;

  for (let m = 0; m < innerM; m++) {
    if (abortSignal?.aborted) {
      throw new Error('Autotest wurde vom Benutzer abgebrochen.');
    }
    const mRng = createRng(baseSeed + 999_983 + m * 104729);
    const res = simulateRealisticChallengePath(
      safeConfig,
      friction,
      oosR,
      avgStopDistPct,
      mRng,
      false
    );
    tailDds.push(res.maxDrawdownPct);
    if (res.dailyBreached) dailyBreachInner++;
    const payoutShare = res.passed
      ? safePreset.accountSizeUsd * (safePreset.payoutTargetPct / 100) * 0.8
      : 0;
    const feeCost =
      safePreset.feeUsd + (res.passed ? (safePreset.activationFeeUsd ?? 0) : 0);
    tailProfits.push(payoutShare - feeCost);

    if ((m + 1) % innerChunk === 0 || m === innerM - 1) {
      const progress = 70 + Math.round(((m + 1) / innerM) * 30);
      onProgress?.(progress, outerN, outerN);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  tailDds.sort((a, b) => a - b);
  tailProfits.sort((a, b) => a - b);
  const dd95Pct = Number(
    (tailDds[Math.min(tailDds.length - 1, Math.floor(tailDds.length * 0.95))] ?? 0).toFixed(2)
  );
  const p5TerminalEquityUsd = Number(
    (tailProfits[Math.max(0, Math.floor(tailProfits.length * 0.05))] ?? 0).toFixed(2)
  );
  const dailyBreachRatePct = Number(((dailyBreachInner / innerM) * 100).toFixed(1));

  const passedRuns = runs.filter((r) => r.passed);
  const passedCount = passedRuns.length;
  const wilson = computeWilsonConfidenceInterval(passedCount, outerN, 1.96);

  const failDailyLossPct = Number(
    ((runs.filter((r) => r.failReason === 'DAILY_LOSS').length / outerN) * 100).toFixed(1)
  );
  const failMaxDrawdownPct = Number(
    ((runs.filter((r) => r.failReason === 'MAX_DRAWDOWN').length / outerN) * 100).toFixed(1)
  );
  const failTimeoutPct = Number(
    ((runs.filter((r) => r.failReason === 'TIMEOUT').length / outerN) * 100).toFixed(1)
  );

  const avgDaysToPass =
    passedCount > 0
      ? Number(
          (passedRuns.reduce((acc, r) => acc + r.daysToEnd, 0) / passedCount).toFixed(1)
        )
      : 0;
  const avgTradesToPass =
    passedCount > 0
      ? Number(
          (passedRuns.reduce((acc, r) => acc + r.tradesCount, 0) / passedCount).toFixed(1)
        )
      : 0;
  const avgNetProfitAfterFeeUsd = Number(
    (runs.reduce((acc, r) => acc + r.netProfitUsd, 0) / outerN).toFixed(2)
  );
  const passRateFrac = passedCount / outerN;
  const payoutUsd = safePreset.accountSizeUsd * (safePreset.payoutTargetPct / 100) * 0.8;
  const expectedAttempts = passRateFrac > 0.005 ? 1 / passRateFrac : 99;
  const expectedEvUsd = Number(
    (
      payoutUsd -
      (expectedAttempts * safePreset.feeUsd + (safePreset.activationFeeUsd ?? 0))
    ).toFixed(0)
  );

  // Representative P10 / P50 / P90 equity curves across outer N runs
  const maxSeriesLen = Math.max(
    2,
    Math.min(180, ...runs.map((r) => Math.max(2, r.equitySeries.length)))
  );
  const actualMaxLen = Math.min(
    180,
    runs.reduce((mx, r) => Math.max(mx, r.equitySeries.length), 2)
  );
  const p10: number[] = [];
  const p50: number[] = [];
  const p90: number[] = [];
  for (let step = 0; step < Math.max(maxSeriesLen, actualMaxLen); step++) {
    const vals = runs
      .map((r) => r.equitySeries[Math.min(step, r.equitySeries.length - 1)] ?? safePreset.accountSizeUsd)
      .sort((a, b) => a - b);
    p10.push(Number((vals[Math.floor(vals.length * 0.1)] ?? safePreset.accountSizeUsd).toFixed(2)));
    p50.push(Number((vals[Math.floor(vals.length * 0.5)] ?? safePreset.accountSizeUsd).toFixed(2)));
    p90.push(Number((vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.9))] ?? safePreset.accountSizeUsd).toFixed(2)));
  }

  // Bailey & López de Prado DSR + PBO
  const dsrPbo =
    oosR && oosR.length >= 20
      ? computeDeflatedSharpeAndPbo(oosR, isR, friction.trialCountK)
      : { dsrProbability: 0, pboProbability: 1 };

  // Composite 4-Layer Quantitative Validation Gates
  const requiredLcbPct = friction.strictTrailingGate ? 75 : 65;
  const dd95LimitCapPct = Number((safePreset.maxTotalLossPct * 0.8).toFixed(2));
  const sampleVolumePassed = outerN >= 30 && innerM >= 1000 && oosTradesCount >= 100;
  const wilsonPassed = wilson.lowerPct >= requiredLcbPct;
  const tailSurvivalPassed =
    dd95Pct <= dd95LimitCapPct && dailyBreachRatePct <= 5.0 && p5TerminalEquityUsd > 0;
  const antiOverfitPassed =
    oosTradesCount >= 100 && dsrPbo.dsrProbability >= 0.95 && dsrPbo.pboProbability <= 0.5;

  const gates: PropFirmValidationGates = {
    sampleVolumePassed,
    outerRunsN: outerN,
    innerPathsM: innerM,
    oosTradesCount,
    wilsonPassed,
    rawPassRatePct: wilson.rawPct,
    wilsonLowerPct: wilson.lowerPct,
    wilsonUpperPct: wilson.upperPct,
    requiredLcbPct,
    tailSurvivalPassed,
    dd95Pct,
    dd95LimitCapPct,
    dailyBreachRatePct,
    p5TerminalProfitUsd: p5TerminalEquityUsd,
    antiOverfitPassed,
    dsrProbability: dsrPbo.dsrProbability,
    pboProbability: dsrPbo.pboProbability,
    isOosValidated: oosTradesCount >= 100,
  };

  const validationReasons: string[] = [];
  if (!sampleVolumePassed) {
    validationReasons.push(
      `Stichprobe unzureichend (N=${outerN}/30, M=${innerM}/1000, OOS=${oosTradesCount}/100)`
    );
  }
  if (!wilsonPassed) {
    validationReasons.push(
      `Wilson LCB95 (${wilson.lowerPct}%) unter Schwelle ${requiredLcbPct}%`
    );
  }
  if (!tailSurvivalPassed) {
    validationReasons.push(
      `Tail-Risiko verletzt (DD95 ${dd95Pct}% vs Cap ${dd95LimitCapPct}%, Daily Breach ${dailyBreachRatePct}%, P5 ${p5TerminalEquityUsd}$)`
    );
  }
  if (!antiOverfitPassed) {
    validationReasons.push(
      `Anti-Overfit Gate offen (DSR ${dsrPbo.dsrProbability.toFixed(2)} >= 0.95, PBO ${dsrPbo.pboProbability.toFixed(2)} <= 0.50, OOS >= 100)`
    );
  }

  let validationStatus: PropFirmValidationStatus;
  if (sampleVolumePassed && wilsonPassed && tailSurvivalPassed && antiOverfitPassed) {
    validationStatus = 'VALIDIERT_ROBUST';
  } else if (wilson.rawPct >= 50 && expectedEvUsd > 0 && dailyBreachRatePct <= 15) {
    validationStatus = 'HOHES_RISIKO';
  } else {
    validationStatus = 'NICHT_BESTANDEN';
  }

  return {
    outerRunsN: outerN,
    innerPathsM: innerM,
    passedCount,
    rawPassRatePct: wilson.rawPct,
    wilsonLowerPct: wilson.lowerPct,
    wilsonUpperPct: wilson.upperPct,
    failDailyLossPct,
    failMaxDrawdownPct,
    failTimeoutPct,
    avgDaysToPass,
    avgTradesToPass,
    avgNetProfitAfterFeeUsd,
    expectedEvUsd,
    dd95Pct,
    dailyBreachRatePct,
    p5TerminalEquityUsd,
    dsrProbability: dsrPbo.dsrProbability,
    pboProbability: dsrPbo.pboProbability,
    validationStatus,
    validationReasons,
    gates,
    percentileCurves: { p10, p50, p90 },
    runs,
    computedAt: Date.now(),
  };
}

