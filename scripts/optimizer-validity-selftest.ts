import assert from 'node:assert/strict';
import {
  buildCompact3DBoundsPreset,
  buildDefaultOptimizerBoundsV2,
  computeAutoMinTrades,
  extractStrategyBaselineParams,
  validateBoundsV2,
} from '../src/engine/optimizer/candidateModel.ts';
import {
  compareCandidateTuples,
  selectBestFeasible,
} from '../src/engine/optimizer/feasibilityOrder.ts';
import { runLockedSearchAlgorithm } from '../src/engine/optimizer/searchAlgorithms.ts';
import { evaluateLockedHeatmap } from '../src/engine/optimizer/heatmapEvaluator.ts';
import { buildCostConfig } from '../src/engine/backtest/costLedger.ts';
import type { CandidateScoreTuple, OptimizerParamBoundV2 } from '../src/types/optimizerContracts.ts';
import type { OHLCVCandle, OptimizerAlgorithmId, StrategyDefinition } from '../src/types/terminal.ts';

function makeTuple(overrides: Partial<CandidateScoreTuple>): CandidateScoreTuple {
  return {
    feasible: true,
    status: 'FEASIBLE',
    regularTrades: 30,
    foldEndTrades: 0,
    totalTrades: 30,
    minTradesRequired: 20,
    feasibilityProgress: 1,
    objectiveMetric: 'SHARPE',
    objectiveScore: 1.0,
    diagnosticSharpe: 1.0,
    netReturnPct: 5.0,
    perPct: 0.4,
    maxDrawdownPct: 4.0,
    winRatePct: 55,
    totalFeesUsd: 1,
    totalFundingUsd: 0,
    totalSlippageReportedUsd: 0.5,
    ...overrides,
  };
}

function makeStrategy(): StrategyDefinition {
  return {
    id: 'val-strat',
    name: 'Validity Strat',
    templateType: 'SNIPER_FUSION',
    idea: 'Test',
    symbol: 'BTC/USDT',
    timeframe: '1h',
    lookbackBars: 240,
    direction: 'BOTH',
    initialCapital: 1000,
    maxConcurrentTrades: 5,
    riskPerTradePct: 2,
    leverage: 3,
    feePct: 0.06,
    slippageBps: 5,
    slAtrMult: 1.5,
    tpRMultiple: 2.6,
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
      minConfidenceScore: 5,
      volumeMultiplier: 1.2,
      atrMinPct: 0.15,
      slFirstStrictMode: true,
    },
    updatedAt: Date.now(),
  };
}

function makeCandles(count = 220): OHLCVCandle[] {
  const start = 1_700_000_000_000;
  let px = 100;
  return Array.from({ length: count }, (_, i) => {
    const move = Math.sin(i / 6) * 2.1 + 0.1;
    const open = px;
    const close = Math.max(10, open + move);
    const high = Math.max(open, close) + 1.7;
    const low = Math.max(5, Math.min(open, close) - 1.5);
    px = close;
    return { time: start + i * 3_600_000, open, high, low, close, volume: 1200 + (i % 4) * 300 };
  });
}

function run(): void {
  console.log('=== Optimizer Validity & Locks Self-Test ===');
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  test('1. FEASIBLE with negative fitness strictly beats INFEASIBLE with high positive fitness', () => {
    const feasibleNegative = makeTuple({ feasible: true, status: 'FEASIBLE', objectiveScore: -4.2, regularTrades: 25 });
    const infeasibleHuge = makeTuple({
      feasible: false,
      status: 'INFEASIBLE',
      objectiveScore: 99.5,
      regularTrades: 19,
      feasibilityProgress: 19 / 20,
    });
    assert.ok(compareCandidateTuples(feasibleNegative, infeasibleHuge) > 0);
    assert.ok(compareCandidateTuples(infeasibleHuge, feasibleNegative) < 0);

    // Inside INFEASIBLE, higher trades/minTrades progress wins
    const infLow = makeTuple({ feasible: false, status: 'INFEASIBLE', regularTrades: 4, feasibilityProgress: 0.2, objectiveScore: 50 });
    const infHigh = makeTuple({ feasible: false, status: 'INFEASIBLE', regularTrades: 15, feasibilityProgress: 0.75, objectiveScore: -1 });
    assert.ok(compareCandidateTuples(infHigh, infLow) > 0);
  });

  test('2. All-infeasible search returns null (NO_FEASIBLE_CANDIDATE)', () => {
    const items = [
      { id: 'a', tuple: makeTuple({ feasible: false, status: 'INFEASIBLE', regularTrades: 3, feasibilityProgress: 0.15 }) },
      { id: 'b', tuple: makeTuple({ feasible: false, status: 'INFEASIBLE', regularTrades: 10, feasibilityProgress: 0.5 }) },
    ];
    assert.equal(selectBestFeasible(items, (x) => x.tuple), null);
  });

  test('3. Parameter locks respected across ALL 5 algorithms (ESG, GA, SA, PSO, BO)', () => {
    const strat = makeStrategy();
    const baseline = extractStrategyBaselineParams(strat);
    const bounds: OptimizerParamBoundV2[] = buildDefaultOptimizerBoundsV2(strat).map((b) =>
      b.key === 'slAtrMult' || b.key === 'volumeMultiplier' || b.key === 'atrMinPct'
        ? { ...b, locked: true, fixedValue: b.key === 'slAtrMult' ? 1.8 : b.defaultValue }
        : b
    );
    assert.equal(validateBoundsV2(bounds).valid, true);

    const algos: OptimizerAlgorithmId[] = ['ESG', 'GA', 'SA', 'PSO', 'BO'];
    for (const algo of algos) {
      const seenParams: Array<Record<string, number>> = [];
      const res = runLockedSearchAlgorithm({
        algorithm: algo,
        allBounds: bounds,
        baselineParams: baseline,
        algoBudget: 24,
        seed: 42,
        ctx: {
          evaluateParams: (p) => {
            seenParams.push({ ...p });
            return makeTuple({
              feasible: p.minConfidenceScore <= 5,
              status: p.minConfidenceScore <= 5 ? 'FEASIBLE' : 'INFEASIBLE',
              regularTrades: p.minConfidenceScore <= 5 ? 30 : 4,
              feasibilityProgress: p.minConfidenceScore <= 5 ? 1 : 0.2,
              objectiveScore: p.tpRMultiple - 0.1 * p.rsiFastPeriod,
            });
          },
          canConsumeEval: () => true,
          shouldAbort: () => false,
        },
      });

      assert.ok(seenParams.length >= 1, `${algo} must evaluate at least once`);
      for (const p of seenParams) {
        assert.equal(p.slAtrMult, 1.8, `${algo} violated locked slAtrMult`);
        assert.equal(p.volumeMultiplier, baseline.volumeMultiplier, `${algo} violated locked volumeMultiplier`);
        assert.equal(p.atrMinPct, baseline.atrMinPct, `${algo} violated locked atrMinPct`);
      }
      assert.equal(res.bestParams.slAtrMult, 1.8);
      assert.equal(res.bestTuple.feasible, true);
    }
  });

  test('4. Zero active dimensions => exactly 1 baseline evaluation, no loop, no div-by-zero', () => {
    const strat = makeStrategy();
    const baseline = extractStrategyBaselineParams(strat);
    const allLocked = buildDefaultOptimizerBoundsV2(strat).map((b) => ({
      ...b,
      locked: true,
      fixedValue: b.defaultValue,
    }));

    for (const algo of ['ESG', 'GA', 'SA', 'PSO', 'BO'] as OptimizerAlgorithmId[]) {
      let evalCalls = 0;
      const res = runLockedSearchAlgorithm({
        algorithm: algo,
        allBounds: allLocked,
        baselineParams: baseline,
        algoBudget: 50,
        seed: 42,
        ctx: {
          evaluateParams: () => {
            evalCalls++;
            return makeTuple({ objectiveScore: 1.25 });
          },
          canConsumeEval: () => true,
          shouldAbort: () => false,
        },
      });
      assert.equal(evalCalls, 1, `${algo} with 0 free dims must run exactly 1 eval, got ${evalCalls}`);
      assert.equal(res.realEvalsAttempted, 1);
      assert.deepEqual(res.bestParams, baseline);
    }
  });

  test('5. Heatmap respects locked SL/TP and keeps infeasible metrics as null (not 0)', () => {
    const strat = makeStrategy();
    const baseline = extractStrategyBaselineParams(strat);
    const bounds = buildDefaultOptimizerBoundsV2(strat).map((b) =>
      b.key === 'slAtrMult' ? { ...b, locked: true, fixedValue: 1.7 } : b
    );
    const cost = buildCostConfig({ preset: 'STANDARD', instrumentType: 'SPOT' });
    const hm = evaluateLockedHeatmap({
      devCandles: makeCandles(200),
      strategy: strat,
      provider: 'BINANCE',
      instrumentType: 'SPOT',
      costConfig: cost,
      bounds,
      anchorParams: baseline,
      baselineParams: baseline,
      minTradesRequired: 999, // deliberately force infeasible
      objectiveMetric: 'SHARPE',
      slSteps: 4,
      tpSteps: 3,
    });
    assert.equal(hm.slLocked, true);
    assert.deepEqual(hm.slValues, [1.7]);
    assert.equal(hm.tpLocked, false);
    assert.equal(hm.cells.length, hm.tpValues.length);
    for (const cell of hm.cells) {
      assert.equal(cell.slAtrMult, 1.7);
      assert.equal(cell.feasible, false);
      assert.equal(cell.sharpe, null, 'Infeasible heatmap cell must keep sharpe=null');
      assert.equal(cell.objectiveScore, null);
    }
  });

  test('6. 3D preset uses minConfidence 3..6 and heuristic auto min-trades scales 20..150 & 8..30', () => {
    const strat = makeStrategy();
    const preset3d = buildCompact3DBoundsPreset(strat);
    const conf = preset3d.find((b) => b.key === 'minConfidenceScore')!;
    assert.equal(conf.min, 3);
    assert.equal(conf.max, 6);
    assert.equal(preset3d.filter((b) => !b.locked).length, 3);

    const shortAuto = computeAutoMinTrades({ totalClosedBars: 720, timeframe: '1h', trainRatio: 0.6, wfWindows: 4, warmupBars: 50 });
    assert.equal(shortAuto.isHeuristicSuggestion, true);
    assert.equal(shortAuto.minTotalTrades, 20);
    const longAuto = computeAutoMinTrades({ totalClosedBars: 15_000, timeframe: '1h', trainRatio: 0.6, wfWindows: 4, warmupBars: 50 });
    assert.equal(longAuto.minTotalTrades, 150);
    assert.equal(longAuto.feasibleDataLength, true);
    assert.ok(longAuto.minOosTrades >= 8 && longAuto.minOosTrades <= 30);
  });

  test('7. Feasibility tie-breakers, UNVERIFIABLE guard, and bounds validation boundaries', () => {
    const strat = makeStrategy();
    const bounds = buildDefaultOptimizerBoundsV2(strat);
    const unverif = makeTuple({ feasible: false, status: 'UNVERIFIABLE', objectiveScore: 0 });
    const infLow = makeTuple({
      feasible: false,
      status: 'INFEASIBLE',
      errorReason: 'INSUFFICIENT_TRADES',
      objectiveScore: 0.5,
      regularTrades: 5,
      feasibilityProgress: 0.25,
    });
    const infHigh = makeTuple({
      feasible: false,
      status: 'INFEASIBLE',
      errorReason: 'INSUFFICIENT_TRADES',
      objectiveScore: 0.5,
      regularTrades: 18,
      feasibilityProgress: 0.9,
    });
    const fLowRet = makeTuple({
      feasible: true,
      objectiveScore: 1.5,
      diagnosticSharpe: 1.5,
      netReturnPct: 10,
      regularTrades: 40,
    });
    const fHighRet = makeTuple({
      feasible: true,
      objectiveScore: 1.5,
      diagnosticSharpe: 1.5,
      netReturnPct: 18,
      regularTrades: 40,
    });
    assert.equal(compareCandidateTuples(unverif, unverif), 0);
    assert.ok(compareCandidateTuples(infLow, unverif) > 0);
    assert.ok(compareCandidateTuples(unverif, infLow) < 0);
    assert.ok(compareCandidateTuples(fHighRet, fLowRet) > 0, 'Higher netReturnPct breaks exact score/sharpe tie');
    assert.ok(compareCandidateTuples(fLowRet, fHighRet) < 0);
    assert.equal(compareCandidateTuples(fHighRet, fHighRet), 0);
    assert.ok(compareCandidateTuples(infHigh, infLow) > 0);
    assert.equal(selectBestFeasible([unverif, infLow, infHigh], (t) => t), null);
    assert.equal(selectBestFeasible([unverif, fLowRet, fHighRet], (t) => t), fHighRet);

    const shortAutoLow = computeAutoMinTrades({
      totalClosedBars: 90,
      timeframe: '15m',
      trainRatio: 0.6,
      wfWindows: 4,
      warmupBars: 50,
    });
    assert.equal(shortAutoLow.feasibleDataLength, false);
    assert.equal(validateBoundsV2(bounds).valid, true);
    assert.equal(
      validateBoundsV2([{ ...bounds[0], min: 5, max: 1, locked: false }, ...bounds.slice(1)]).valid,
      false
    );
  });

  console.log(`\nALL ${passed} VALIDITY & LOCKS CHECKS PASSED.`);
}

run();
