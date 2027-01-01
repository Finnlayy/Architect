import assert from 'node:assert/strict';
import {
  buildChartRuleSpec,
  buildPlainGermanRuleText,
  buildStrategyDefinitionFromChartRule,
  computeChartRuleEconomics,
  evaluateChartRuleReference,
  generateChartRulePineV6,
  parseChartRuleJson,
  validateChartRuleDraft,
  type ChartRuleDirection,
  type ChartRuleDistanceUnit,
  type ChartRuleDraft,
  type ChartRuleFilterKind,
  type ChartRuleTriggerKind,
} from '../src/features/strategy-builder/chartRuleEngine';
import { runPineBacktest } from '../src/server/pineRunner';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal';

function approxEqual(actual: number, expected: number, eps = 1e-8, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`
  );
}

function makeTestCandles(count: number, basePrice = 65000): OHLCVCandle[] {
  const startMs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const stepMs = 15 * 60 * 1000;
  const out: OHLCVCandle[] = [];
  let price = basePrice;
  for (let i = 0; i < count; i++) {
    // Oscillating wave with clear EMA crosses and 20-bar breakouts
    const drift = Math.sin(i * 0.22) * 180 + Math.cos(i * 0.08) * 120;
    const open = price;
    const close = Math.max(1000, open + drift);
    const high = Math.max(open, close) + 95;
    const low = Math.min(open, close) - 95;
    const volume = 100 + (i % 7 === 0 ? 280 : (i * 19) % 120);
    out.push({
      time: startMs + i * stepMs,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return out;
}

const dummyBaseStrategy: StrategyDefinition = {
  id: 'base',
  name: 'Base',
  templateType: 'CUSTOM',
  idea: '',
  symbol: 'BTC/USDT',
  timeframe: '15m',
  lookbackBars: 500,
  direction: 'BOTH',
  initialCapital: 1000,
  maxConcurrentTrades: 1,
  riskPerTradePct: 2,
  leverage: 10,
  feePct: 0.05,
  slippageBps: 0,
  slAtrMult: 1.5,
  tpRMultiple: 2.0,
  exitMode: 'TP_LADDER',
  advanced: {
    fastPeriod: 20,
    slowPeriod: 50,
    zScoreThreshold: 1.5,
    cosPhiThreshold: 0.5,
    profitLockGivebackR: 0.5,
    mfeQuantileWindow: 40,
    mfeQuantileTarget: 0.7,
    enableShadowEngine: false,
    maxSpreadBpsGuard: 25,
  },
  updatedAt: Date.now(),
};

async function main() {
  console.log('1) Verifying exact Futures 10x decimal arithmetic...');
  for (const [lev, expectedMargin] of [
    [5, 130],
    [10, 65],
    [20, 32.5],
  ] as const) {
    const econ = computeChartRuleEconomics({
      direction: 'Long',
      entryPrice: 65000,
      stopPrice: 64750,
      targetPrice: 65500,
      quantity: 0.01,
      leverage: lev,
      feePercentPerSide: 0.05,
    });
    approxEqual(econ.notionalUsd, 650, 1e-8, `notional @${lev}x`);
    approxEqual(econ.marginUsd, expectedMargin, 1e-8, `margin @${lev}x`);
    approxEqual(econ.stopLossEstUsd, 3.14875, 1e-8, `stopLoss @${lev}x (leverage independent)`);
    approxEqual(econ.targetProfitEstUsd, 4.3475, 1e-8, `targetProfit @${lev}x (leverage independent)`);
  }

  console.log('2) Verifying exact Spot decimal arithmetic...');
  const spot = computeChartRuleEconomics({
    direction: 'Long',
    entryPrice: 64900,
    stopPrice: 64650,
    targetPrice: 65400,
    quantity: 0.01,
    leverage: 1,
    feePercentPerSide: 0.1,
  });
  approxEqual(spot.notionalUsd, 649, 1e-8, 'spot notional');
  approxEqual(spot.targetProfitEstUsd, 3.697, 1e-8, 'spot net target profit');
  approxEqual(spot.stopLossEstUsd, 3.7955, 1e-8, 'spot net stop loss');

  console.log('3) Verifying validation guards (minQty, ordering, fee coverage)...');
  const baseDraft: ChartRuleDraft = {
    symbol: 'BTC/USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    timeframe: '15m',
    barSeconds: 900,
    direction: 'Long',
    triggerKind: 'break',
    filters: ['trend'],
    entryPrice: 65000,
    stopPrice: 64750,
    targetPrice: 65500,
    quantity: 0.01,
    minQty: 0.001,
    qtyStep: 0.001,
    tickSize: 1,
    leverage: 10,
    initialCapitalUSDT: 1000,
    feePercentPerSide: 0.05,
    distanceUnit: 'percent',
  };
  assert.equal(validateChartRuleDraft(baseDraft).valid, true);
  assert.equal(validateChartRuleDraft({ ...baseDraft, quantity: 0.0005 }).valid, false, 'Must reject < minQty');
  assert.equal(
    validateChartRuleDraft({ ...baseDraft, direction: 'Long', stopPrice: 65100 }).valid,
    false,
    'Must reject Long with stop >= entry'
  );
  assert.equal(
    validateChartRuleDraft({ ...baseDraft, direction: 'Short', stopPrice: 64750, targetPrice: 65500 }).valid,
    false,
    'Must reject Short with target > entry'
  );
  const tightTargetVal = validateChartRuleDraft({ ...baseDraft, targetPrice: 65020 });
  assert.equal(tightTargetVal.valid, true);
  assert.ok(tightTargetVal.warnings.length > 0, 'Must warn when target does not cover fees');

  console.log('4) Testing all 48 valid combinations + JSON roundtrip + deterministic exports...');
  const triggers: ChartRuleTriggerKind[] = ['fixed', 'break', 'ema'];
  const directions: ChartRuleDirection[] = ['Long', 'Short'];
  const filterSets: ChartRuleFilterKind[][] = [[], ['trend'], ['vol'], ['trend', 'vol']];
  const units: ChartRuleDistanceUnit[] = ['percent', 'points'];
  const fixedNow = Date.UTC(2026, 5, 1, 12, 0, 0);
  let combos = 0;

  for (const triggerKind of triggers) {
    for (const direction of directions) {
      for (const filters of filterSets) {
        for (const distanceUnit of units) {
          const d: ChartRuleDraft = {
            ...baseDraft,
            direction,
            triggerKind,
            filters,
            stopPrice: direction === 'Long' ? 64750 : 65250,
            targetPrice: direction === 'Long' ? 65500 : 64500,
            distanceUnit,
          };
          assert.equal(validateChartRuleDraft(d).valid, true);
          const specA = buildChartRuleSpec(d, fixedNow);
          const specB = buildChartRuleSpec(d, fixedNow);
          assert.deepEqual(specA, specB, 'Spec must be deterministic');
          assert.equal(specA.allowLive, false, 'allowLive must always be false');

          const jsonA = JSON.stringify(specA, null, 2);
          const parsed = parseChartRuleJson(jsonA);
          assert.equal(parsed.ok, true, 'JSON roundtrip must succeed');
          if (parsed.ok) {
            assert.deepEqual(parsed.spec, specA, 'Parsed JSON must match original spec');
          }

          const pineA = generateChartRulePineV6(specA, { includeStrictSymbolGuard: true });
          const pineB = generateChartRulePineV6(specB, { includeStrictSymbolGuard: true });
          assert.equal(pineA, pineB, 'Pine generation must be deterministic');
          assert.ok(pineA.startsWith('//@version=6'), 'Pine must target v6');
          const german = buildPlainGermanRuleText(specA);
          assert.ok(german.length > 40, 'German rule preview must be non-empty');
          combos++;
        }
      }
    }
  }
  assert.equal(combos, 48, 'Expected exactly 48 combinations');

  console.log('5) Verifying reference evaluator invariants (crossing-only, earliestBarOpenMs, zero-lookahead, intrabar ambiguity)...');
  const candles150 = makeTestCandles(150);
  const emaSpec = buildChartRuleSpec({ ...baseDraft, triggerKind: 'ema', filters: [] }, fixedNow);
  const eval120 = evaluateChartRuleReference(candles150.slice(0, 120), emaSpec);
  const eval150 = evaluateChartRuleReference(candles150, emaSpec);
  const sigsBefore119In120 = eval120.signals.filter((s) => s.barIndex < 118).map((s) => s.barIndex);
  const sigsBefore119In150 = eval150.signals.filter((s) => s.barIndex < 118).map((s) => s.barIndex);
  assert.deepEqual(sigsBefore119In120, sigsBefore119In150, 'Appending future bars must NEVER alter earlier signals');

  // Fixed trigger activation timestamp check: no retroactive signals before earliestBarOpenMs
  const futureCutoffMs = candles150[candles150.length - 1].time + 60_000;
  const fixedSpec = buildChartRuleSpec({ ...baseDraft, triggerKind: 'fixed', filters: [] }, futureCutoffMs);
  const fixedEval = evaluateChartRuleReference(candles150, fixedSpec);
  assert.equal(fixedEval.totalTrades, 0, 'Fixed price trigger must NOT fire retroactively before creation time');

  // Intrabar ambiguity detection check: bar hits both SL and TP
  const synthBars = makeTestCandles(70, 65000);
  // Force a clear crossover at bar 55 and huge ambiguous candle at bar 57
  synthBars[54].close = 64900;
  synthBars[55].close = 65100;
  synthBars[56].open = 65100;
  synthBars[56].high = 65150;
  synthBars[56].low = 65050;
  synthBars[56].close = 65100;
  synthBars[57].open = 65100;
  synthBars[57].high = 66500; // hits TP
  synthBars[57].low = 63500; // hits SL on the SAME bar!
  synthBars[57].close = 65100;
  const ambSpec = buildChartRuleSpec(
    { ...baseDraft, triggerKind: 'fixed', filters: [], entryPrice: 65000, stopPrice: 64750, targetPrice: 65500 },
    synthBars[0].time
  );
  const ambEval = evaluateChartRuleReference(synthBars, ambSpec);
  assert.ok(ambEval.ambiguousIntrabarCount >= 1, 'Must flag ambiguous SL+TP intrabar collision');

  console.log('6) Testing REAL pinets execution (runPineBacktest) on generated Pine Script v6...');
  const candles220 = makeTestCandles(220, 65000);
  const pineCases: Array<{ trig: ChartRuleTriggerKind; filters: ChartRuleFilterKind[]; dir: ChartRuleDirection }> = [
    { trig: 'break', filters: [], dir: 'Long' },
    { trig: 'ema', filters: ['trend'], dir: 'Long' },
    { trig: 'ema', filters: ['trend', 'vol'], dir: 'Short' },
    { trig: 'fixed', filters: [], dir: 'Long' },
  ];
  for (const tc of pineCases) {
    const spec = buildChartRuleSpec(
      {
        ...baseDraft,
        direction: tc.dir,
        triggerKind: tc.trig,
        filters: tc.filters,
        stopPrice: tc.dir === 'Long' ? 64750 : 65250,
        targetPrice: tc.dir === 'Long' ? 65500 : 64500,
      },
      candles220[0].time
    );
    const stratDef = buildStrategyDefinitionFromChartRule(spec, dummyBaseStrategy, `Test ${tc.trig}`);
    const pineResult = await runPineBacktest(stratDef, candles220, 'KRAKEN', 'BTC/USDT');
    assert.ok(Array.isArray(pineResult.trades), `pinets ${tc.trig}: trades array returned`);
    assert.ok(pineResult.equityCurve.length > 0, `pinets ${tc.trig}: equity curve returned`);
    console.log(
      `   pinets [${tc.trig}/${tc.dir}/filters=${tc.filters.join('+') || 'none'}] -> trades: ${pineResult.trades.length}, netProfitUsd: ${pineResult.metrics.netProfitUsd.toFixed(2)}`
    );
  }

  console.log('ALL CHART-RULE STRATEGY BUILDER SELFTESTS PASSED!');
}

main().catch((err) => {
  console.error('SELFTEST FAILED:', err);
  process.exit(1);
});
