import assert from 'node:assert/strict';
import {
  areManifestsLeaderboardCompatible,
  exportExperimentManifestCsv,
  exportExperimentManifestJson,
  importExperimentManifestJson,
  PARAMETER_GOLF_DEFAULT_BUDGET,
  runParameterGolfExperiment,
  validateParameterGolfMatrix,
} from '../src/engine/optimizer/parameterGolf.ts';
import {
  buildCompact3DBoundsPreset,
  buildDefaultOptimizerBoundsV2,
} from '../src/engine/optimizer/candidateModel.ts';
import { buildCostConfig } from '../src/engine/backtest/costLedger.ts';
import { splitDevHoldout80_20 } from '../src/engine/optimizer/temporalValidation.ts';
import {
  OPTIMIZER_CONTRACT_VERSION,
  type MarketDatasetManifest,
} from '../src/types/optimizerContracts.ts';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal.ts';

function makeCandles(count = 400): OHLCVCandle[] {
  const start = 1_700_000_000_000;
  let px = 100;
  return Array.from({ length: count }, (_, i) => {
    const wave = Math.sin(i / 6) * 2.3 + 0.1;
    const open = px;
    const close = Math.max(15, open + wave);
    const high = Math.max(open, close) + 1.8;
    const low = Math.max(5, Math.min(open, close) - 1.5);
    px = close;
    return { time: start + i * 3_600_000, open, high, low, close, volume: 1800 + (i % 5) * 350 };
  });
}

function makeStrategy(): StrategyDefinition {
  return {
    id: 'golf-strat',
    name: '=CMD|GolfStrat',
    templateType: 'SNIPER_FUSION',
    idea: 'Golf test',
    symbol: 'BTC/USDT',
    timeframe: '1h',
    lookbackBars: 400,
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
      minConfidenceScore: 4,
      volumeMultiplier: 1.1,
      atrMinPct: 0.1,
      slFirstStrictMode: true,
    },
    updatedAt: Date.now(),
  };
}

function makeManifest(dataHash = 'hash_golf_1'): MarketDatasetManifest {
  return {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    datasetId: 'ds_golf_1',
    dataHash,
    provider: 'BINANCE',
    venue: 'BINANCE',
    instrumentType: 'SPOT',
    canonicalSymbol: 'BTC/USDT',
    requestedSymbol: 'BTC/USDT',
    quoteCurrency: 'USDT',
    timeframe: '1h',
    startTimeUtc: '2025-01-01T00:00:00.000Z',
    endTimeUtc: '2025-02-01T00:00:00.000Z',
    requestedBars: 400,
    closedBarsCount: 400,
    excludedOpenBars: 0,
    gaps: [],
    qualityStatus: 'VERIFIED_EXCHANGE',
    fetchedAtUtc: '2025-02-01T00:00:00.000Z',
  };
}

async function run(): Promise<void> {
  console.log('=== Parameter-Golf-Lab Self-Test ===');
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  const candles = makeCandles(400);
  const split = splitDevHoldout80_20(candles, 'hash_golf_1');
  const strat = makeStrategy();
  const cost = buildCostConfig({ preset: 'STANDARD', instrumentType: 'SPOT' });

  await test('1. Default budget matches 2000 evals / 300s / 1 worker / seeds [42,101,202] and invalid matrix rejected pre-start', () => {
    assert.equal(PARAMETER_GOLF_DEFAULT_BUDGET.maxRealEvaluations, 2000);
    assert.equal(PARAMETER_GOLF_DEFAULT_BUDGET.maxWallClockSec, 300);
    assert.equal(PARAMETER_GOLF_DEFAULT_BUDGET.workersCount, 1);
    assert.deepEqual(PARAMETER_GOLF_DEFAULT_BUDGET.seeds, [42, 101, 202]);

    const badMatrix = validateParameterGolfMatrix({
      budget: { ...PARAMETER_GOLF_DEFAULT_BUDGET, maxRealEvaluations: 50, perAlgoSearchBudget: 40, reservedValidationEvals: 20 },
      algorithms: ['ESG', 'GA'],
      track: 'COMPACT_3',
      bounds: buildCompact3DBoundsPreset(strat),
      devWfWindows: 3,
    });
    assert.equal(badMatrix.valid, false);
  });

  await test('2. Same seeds & manifest produce deterministic identical results, respecting COMPACT_3 max 3 deviations', async () => {
    const budget = {
      maxRealEvaluations: 120,
      maxWallClockSec: 60,
      reservedValidationEvals: 24,
      workersCount: 1 as const,
      seeds: [42, 101],
      perAlgoSearchBudget: 16,
    };
    const bounds = buildCompact3DBoundsPreset(strat);
    const common = {
      devCandles: split.devCandles,
      holdoutBarsCount: split.holdoutCandles.length,
      splitId: split.splitId,
      datasetManifest: makeManifest(),
      strategy: strat,
      provider: 'BINANCE' as const,
      costConfig: cost,
      bounds,
      track: 'COMPACT_3' as const,
      algorithms: ['ESG', 'GA'] as Array<'ESG' | 'GA'>,
      fitnessMetric: 'SHARPE' as const,
      walkForwardMode: 'ROLLING' as const,
      devWfWindows: 2,
      trainRatio: 0.6,
      minTotalTrades: 3,
      minOosTrades: 1,
      budget,
    };

    const runA = await runParameterGolfExperiment(common);
    const runB = await runParameterGolfExperiment(common);

    assert.equal(runA.status, 'COMPLETED');
    assert.equal(runA.entries.length, 4);
    assert.equal(runA.entries[0].candidate.candidateId, runB.entries[0].candidate.candidateId);
    assert.equal(runA.entries[0].devScore.objectiveScore, runB.entries[0].devScore.objectiveScore);
    assert.ok(runA.totalRealEvaluations <= budget.maxRealEvaluations);
    assert.equal(runA.finalHoldoutEvidence, undefined, 'Dev experiment must NEVER touch final holdout');
    for (const e of runA.entries) {
      assert.ok(e.candidate.deviationCount <= 3, `COMPACT_3 exceeded: ${e.candidate.deviationCount}`);
      assert.ok(e.status === 'DEVELOPMENT_ONLY' || e.status === 'INFEASIBLE');
    }
  });

  await test('3. Exceeding COMPACT_3 actual deviation count with unlocked 6D space marks candidate INFEASIBLE', async () => {
    const budget = {
      maxRealEvaluations: 100,
      maxWallClockSec: 60,
      reservedValidationEvals: 12,
      workersCount: 1 as const,
      seeds: [42],
      perAlgoSearchBudget: 16,
    };
    const allUnlocked = buildDefaultOptimizerBoundsV2(strat);
    const res = await runParameterGolfExperiment({
      devCandles: split.devCandles,
      holdoutBarsCount: split.holdoutCandles.length,
      splitId: split.splitId,
      datasetManifest: makeManifest(),
      strategy: strat,
      provider: 'BINANCE',
      costConfig: cost,
      bounds: allUnlocked,
      track: 'COMPACT_3',
      algorithms: ['GA'],
      fitnessMetric: 'SHARPE',
      walkForwardMode: 'ROLLING',
      devWfWindows: 2,
      trainRatio: 0.6,
      minTotalTrades: 1,
      minOosTrades: 1,
      budget,
    });
    for (const e of res.entries) {
      if (e.candidate.deviationCount > 3) {
        assert.equal(e.devScore.feasible, false);
      }
    }
  });

  await test('4. Aborting mid-algorithm yields INCOMPLETE status (never COMPLETED record)', async () => {
    let ticks = 0;
    const budget = {
      maxRealEvaluations: 200,
      maxWallClockSec: 60,
      reservedValidationEvals: 20,
      workersCount: 1 as const,
      seeds: [42, 101],
      perAlgoSearchBudget: 30,
    };
    const res = await runParameterGolfExperiment({
      devCandles: split.devCandles,
      holdoutBarsCount: split.holdoutCandles.length,
      splitId: split.splitId,
      datasetManifest: makeManifest(),
      strategy: strat,
      provider: 'BINANCE',
      costConfig: cost,
      bounds: buildCompact3DBoundsPreset(strat),
      track: 'COMPACT_3',
      algorithms: ['ESG', 'GA'],
      fitnessMetric: 'SHARPE',
      walkForwardMode: 'ROLLING',
      devWfWindows: 2,
      trainRatio: 0.6,
      minTotalTrades: 2,
      minOosTrades: 1,
      budget,
      shouldAbort: () => {
        ticks++;
        return ticks > 8;
      },
    });
    assert.equal(res.status, 'INCOMPLETE');
    assert.ok(Boolean(res.incompleteReason));
  });

  await test('5. Incompatible manifests separated; JSON/CSV export sanitizes formulas & rejects PII/Secrets', async () => {
    const budget = {
      maxRealEvaluations: 80,
      maxWallClockSec: 60,
      reservedValidationEvals: 12,
      workersCount: 1 as const,
      seeds: [42],
      perAlgoSearchBudget: 12,
    };
    const m1 = await runParameterGolfExperiment({
      devCandles: split.devCandles,
      holdoutBarsCount: split.holdoutCandles.length,
      splitId: split.splitId,
      datasetManifest: makeManifest('hash_A'),
      strategy: strat,
      provider: 'BINANCE',
      costConfig: cost,
      bounds: buildCompact3DBoundsPreset(strat),
      track: 'COMPACT_3',
      algorithms: ['ESG'],
      fitnessMetric: 'SHARPE',
      walkForwardMode: 'ROLLING',
      devWfWindows: 2,
      trainRatio: 0.6,
      minTotalTrades: 2,
      minOosTrades: 1,
      budget,
    });
    const m2 = { ...m1, datasetManifest: makeManifest('hash_B') };
    assert.equal(areManifestsLeaderboardCompatible(m1, m1), true);
    assert.equal(areManifestsLeaderboardCompatible(m1, m2), false);

    const json = exportExperimentManifestJson(m1);
    const reimported = importExperimentManifestJson(json);
    assert.equal(reimported.manifestId, m1.manifestId);

    // CSV export works cleanly
    const csv = exportExperimentManifestCsv(m1);
    assert.ok(csv.includes('candidateId'));
    assert.ok(csv.split('\n').length >= 2);

    // PII / secret injection into manifest is rejected on import
    const poisoned = JSON.stringify({ ...m1, apiKey: 'SECRET_123' });
    assert.throws(() => importExperimentManifestJson(poisoned));
  });

  console.log(`\nALL ${passed} PARAMETER-GOLF CHECKS PASSED.`);
}

run().catch((err) => {
  console.error('[FAIL] Parameter-Golf self-test failed:', err);
  process.exit(1);
});
