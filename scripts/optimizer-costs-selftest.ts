import assert from 'node:assert/strict';
import {
  applyCostConfigToStrategy,
  buildCostConfig,
  computeBarFundingUsd,
  computeEntryFillPrice,
  computeExitFillPrice,
  reconcileTradeCosts,
  EIGHT_HOURS_MS,
} from '../src/engine/backtest/costLedger.ts';
import { simulateStrategyDeterministic } from '../src/engine/quantStrategyEngine.ts';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal.ts';

function makeTrendingCandles(count = 240, stepMs = 3_600_000): OHLCVCandle[] {
  const start = 1_700_000_000_000;
  let price = 100;
  const out: OHLCVCandle[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 7) * 2.2 + (i % 23 === 0 ? 3.5 : 0.15);
    const open = price;
    const close = Math.max(10, open + wave);
    const high = Math.max(open, close) + 1.8;
    const low = Math.max(5, Math.min(open, close) - 1.6);
    out.push({
      time: start + i * stepMs,
      open,
      high,
      low,
      close,
      volume: 1500 + (i % 5) * 400,
    });
    price = close;
  }
  return out;
}

function makeBaseStrategy(overrides: Partial<StrategyDefinition> = {}): StrategyDefinition {
  return {
    id: 'test-cost-strat',
    name: 'Cost Test Strategy',
    templateType: 'SNIPER_FUSION',
    idea: 'Deterministic cost test',
    symbol: 'BTC/USDT',
    timeframe: '1h',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 1000,
    maxConcurrentTrades: 4,
    riskPerTradePct: 2.0,
    leverage: 3,
    feePct: 0.06,
    slippageBps: 5,
    slAtrMult: 1.4,
    tpRMultiple: 2.0,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.1,
      profitLockGivebackR: 0.5,
      mfeQuantileWindow: 40,
      mfeQuantileTarget: 0.65,
      enableShadowEngine: false,
      maxSpreadBpsGuard: 25,
      rsiFastPeriod: 7,
      slFirstStrictMode: true,
    },
    updatedAt: Date.now(),
    ...overrides,
  };
}

async function run(): Promise<void> {
  console.log('=== Optimizer Cost Ledger Self-Test ===');
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  test('1. Presets enforce exact units (% fee/side, bps slip/side, bps/8h funding) and Spot=0 funding', () => {
    const consSpot = buildCostConfig({ preset: 'CONSERVATIVE', instrumentType: 'SPOT' });
    assert.equal(consSpot.feePctPerSide, 0.10);
    assert.equal(consSpot.slippageBpsPerSide, 8);
    assert.equal(consSpot.fundingBpsPer8h, 0);
    assert.equal(consSpot.fundingModel, 'NONE');

    const consPerp = buildCostConfig({ preset: 'CONSERVATIVE', instrumentType: 'PERP' });
    assert.equal(consPerp.feePctPerSide, 0.10);
    assert.equal(consPerp.slippageBpsPerSide, 8);
    assert.equal(consPerp.fundingBpsPer8h, 1.0);
    assert.equal(consPerp.fundingModel, 'STRESS_TIME_PROPORTIONAL');

    const stdPerp = buildCostConfig({ preset: 'STANDARD', instrumentType: 'PERP' });
    assert.equal(stdPerp.feePctPerSide, 0.06);
    assert.equal(stdPerp.slippageBpsPerSide, 5);
    assert.equal(stdPerp.fundingBpsPer8h, 0.5);
    assert.notEqual(consPerp.costHash, stdPerp.costHash);
  });

  test('2. Entry & Exit fill prices embed slippage once in adverse direction', () => {
    const longIn = computeEntryFillPrice(100, 'LONG', 10); // 10 bps = 0.001
    assert.ok(Math.abs(longIn.fillPrice - 100.1) < 1e-9);
    const longOut = computeExitFillPrice(110, 'LONG', 10);
    assert.ok(Math.abs(longOut.fillPrice - 109.89) < 1e-9);

    const shortIn = computeEntryFillPrice(100, 'SHORT', 10);
    assert.ok(Math.abs(shortIn.fillPrice - 99.9) < 1e-9);
    const shortOut = computeExitFillPrice(90, 'SHORT', 10);
    assert.ok(Math.abs(shortOut.fillPrice - 90.09) < 1e-9);
  });

  test('3. Period-accurate funding scales with open notional and elapsed time (partial exit reduces basis)', () => {
    // $10,000 notional, 1.0 bps/8h over 8 hours = $1.00
    const full8h = computeBarFundingUsd({
      openNotionalUsd: 10_000,
      elapsedMs: EIGHT_HOURS_MS,
      fundingBpsPer8h: 1.0,
      instrumentType: 'PERP',
    });
    assert.ok(Math.abs(full8h - 1.0) < 1e-12);

    // After 50% partial exit, open notional is $5,000 over 4 hours = $0.25
    const half4h = computeBarFundingUsd({
      openNotionalUsd: 5_000,
      elapsedMs: EIGHT_HOURS_MS / 2,
      fundingBpsPer8h: 1.0,
      instrumentType: 'PERP',
    });
    assert.ok(Math.abs(half4h - 0.25) < 1e-12);

    // Zero rate = zero funding
    const zeroFund = computeBarFundingUsd({
      openNotionalUsd: 10_000,
      elapsedMs: EIGHT_HOURS_MS,
      fundingBpsPer8h: 0,
      instrumentType: 'SPOT',
    });
    assert.equal(zeroFund, 0);
  });

  test('4. Backwards compatibility at fundingRate=0 and exact reconciliation without double slippage/funding', () => {
    const candles = makeTrendingCandles(260);
    const stratDefault = makeBaseStrategy();
    const stratZeroFunding = makeBaseStrategy({ fundingRateBpsPer8h: 0, instrumentType: 'SPOT' });

    const simA = simulateStrategyDeterministic(candles, stratDefault, 'BINANCE', 'BTC/USDT', {
      skipMonteCarlo: true,
    });
    const simB = simulateStrategyDeterministic(candles, stratZeroFunding, 'BINANCE', 'BTC/USDT', {
      skipMonteCarlo: true,
    });

    assert.ok(simA.trades.length >= 3, `Expected >= 3 trades, got ${simA.trades.length}`);
    assert.equal(simA.metrics.finalEquity, simB.metrics.finalEquity);
    assert.equal(simA.metrics.totalTrades, simB.metrics.totalTrades);

    const recZero = reconcileTradeCosts(simA.trades);
    assert.equal(recZero.reconciled, true, `Cost ledger discrepancy: ${recZero.discrepancyUsd}`);
    assert.equal(recZero.totalFundingUsd, 0);

    // Now test PERP with high funding stress (5 bps/8h) -> strictly lower net profit & non-zero funding, still reconciled!
    const perpCost = buildCostConfig({
      preset: 'MANUAL',
      instrumentType: 'PERP',
      manual: { feePctPerSide: 0.06, slippageBpsPerSide: 5, fundingBpsPer8h: 5.0 },
    });
    const stratPerp = applyCostConfigToStrategy(stratDefault, perpCost);
    const simPerp = simulateStrategyDeterministic(candles, stratPerp, 'BINANCE', 'BTC/USDT', {
      skipMonteCarlo: true,
      costOverride: {
        feePctPerSide: perpCost.feePctPerSide,
        slippageBpsPerSide: perpCost.slippageBpsPerSide,
        fundingBpsPer8h: perpCost.fundingBpsPer8h,
        instrumentType: perpCost.instrumentType,
      },
    });
    const recPerp = reconcileTradeCosts(simPerp.trades);
    assert.equal(recPerp.reconciled, true, `PERP cost ledger discrepancy: ${recPerp.discrepancyUsd}`);
    assert.ok(recPerp.totalFundingUsd > 0, 'PERP funding must be > 0');
    assert.ok(
      simPerp.metrics.finalEquity < simA.metrics.finalEquity,
      'PERP equity with positive funding stress must be strictly lower than 0-funding baseline'
    );

    // Check equity reconciliation: initialCapital + sum(netPnl) ~= finalEquity (when equity didn't hit $5 floor)
    const sumNet = simPerp.trades.reduce((s, t) => s + t.netPnlUsd, 0);
    const expectedEq = stratPerp.initialCapital + sumNet;
    assert.ok(
      Math.abs(expectedEq - simPerp.metrics.finalEquity) < Math.max(0.5, simPerp.trades.length * 0.05),
      `Equity mismatch: expected ${expectedEq.toFixed(2)}, got ${simPerp.metrics.finalEquity.toFixed(2)} (check double funding deduction!)`
    );
  });

  test('5. Applying tested CostConfig copies identical costHash and parameters to strategy', () => {
    const cost = buildCostConfig({ preset: 'CONSERVATIVE', instrumentType: 'PERP' });
    const strat = applyCostConfigToStrategy(makeBaseStrategy(), cost);
    assert.equal(strat.feePct, 0.10);
    assert.equal(strat.slippageBps, 8);
    assert.equal(strat.fundingRateBpsPer8h, 1.0);
    assert.equal(strat.instrumentType, 'PERP');
    const rebuilt = buildCostConfig({ preset: 'STRATEGY', instrumentType: 'PERP', strategy: strat });
    assert.equal(rebuilt.feePctPerSide, cost.feePctPerSide);
    assert.equal(rebuilt.slippageBpsPerSide, cost.slippageBpsPerSide);
    assert.equal(rebuilt.fundingBpsPer8h, cost.fundingBpsPer8h);
  });

  test('6. Cost ledger handles SHORT slippage, negative/NaN guards, and zero/spot funding windows', () => {
    const shortEntry = computeEntryFillPrice(100, 'SHORT', 10);
    const shortExit = computeExitFillPrice(100, 'SHORT', 10);
    assert.ok(shortEntry.fillPrice < 100 && shortExit.fillPrice > 100);
    assert.equal(computeEntryFillPrice(100, 'LONG', 0).fillPrice, 100);
    assert.equal(computeExitFillPrice(100, 'SHORT', -5).fillPrice, 100);

    const zeroFund = computeBarFundingUsd({
      openNotionalUsd: 5000,
      elapsedMs: 0,
      fundingBpsPer8h: 2,
      instrumentType: 'PERP',
    });
    assert.equal(zeroFund, 0);
    const spotFund = computeBarFundingUsd({
      openNotionalUsd: 5000,
      elapsedMs: EIGHT_HOURS_MS,
      fundingBpsPer8h: 0,
      instrumentType: 'SPOT',
    });
    assert.equal(spotFund, 0);
    const perpFund = computeBarFundingUsd({
      openNotionalUsd: 5000,
      elapsedMs: EIGHT_HOURS_MS,
      fundingBpsPer8h: 2,
      instrumentType: 'PERP',
    });
    assert.ok(perpFund > 0);

    const stratNoFields = buildCostConfig({ preset: 'STRATEGY', instrumentType: 'SPOT' });
    assert.equal(stratNoFields.fundingBpsPer8h, 0);
    assert.ok(stratNoFields.feePctPerSide >= 0 && stratNoFields.slippageBpsPerSide >= 0);

    const manualClamp = buildCostConfig({
      preset: 'MANUAL',
      instrumentType: 'PERP',
      manual: { feePctPerSide: Number.NaN, slippageBpsPerSide: -10, fundingBpsPer8h: Number.NaN },
    });
    assert.equal(manualClamp.slippageBpsPerSide, 0);
    assert.equal(manualClamp.fundingBpsPer8h, 0);
  });

  console.log(`\nALL ${passed} COST LEDGER CHECKS PASSED.`);
}

run().catch((err) => {
  console.error('[FAIL] Cost Ledger self-test failed:', err);
  process.exit(1);
});
