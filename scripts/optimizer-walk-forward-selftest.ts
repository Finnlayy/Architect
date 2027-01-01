import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCandidateSpec,
  buildEvaluationKey,
  extractStrategyBaselineParams,
} from '../src/engine/optimizer/candidateModel.ts';
import {
  evaluateCandidateOnSlice,
  evaluateFrozenCandidateOnHoldout,
  planWalkForwardWindows,
  splitDevHoldout80_20,
} from '../src/engine/optimizer/temporalValidation.ts';
import {
  createResearchOverrideAudit,
  evaluateApplyGate,
} from '../src/engine/optimizer/applyGate.ts';
import { buildCostConfig } from '../src/engine/backtest/costLedger.ts';
import { OptimizerLabStore } from '../src/server/features/optimizer-lab/optimizerLabService.ts';
import {
  OPTIMIZER_CONTRACT_VERSION,
  OPTIMIZER_RULE_VERSION,
  type MarketDatasetManifest,
  type ValidationEvidence,
} from '../src/types/optimizerContracts.ts';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal.ts';

function makeCandles(count: number, shockAfterIdx?: number): OHLCVCandle[] {
  const start = 1_700_000_000_000;
  let px = 100;
  return Array.from({ length: count }, (_, i) => {
    const wave =
      shockAfterIdx !== undefined && i >= shockAfterIdx
        ? (i % 2 === 0 ? 18 : -16)
        : Math.sin(i / 5) * 2.4 + 0.12;
    const open = px;
    const close = Math.max(15, open + wave);
    const high = Math.max(open, close) + 1.8;
    const low = Math.max(5, Math.min(open, close) - 1.5);
    px = close;
    return { time: start + i * 3_600_000, open, high, low, close, volume: 2000 + (i % 5) * 400 };
  });
}

function makeStrategy(): StrategyDefinition {
  return {
    id: 'wf-strat',
    name: 'WF Strat',
    templateType: 'SNIPER_FUSION',
    idea: 'WF test',
    symbol: 'BTC/USDT',
    timeframe: '1h',
    lookbackBars: 600,
    direction: 'BOTH',
    initialCapital: 1000,
    maxConcurrentTrades: 5,
    riskPerTradePct: 2,
    leverage: 3,
    feePct: 0.06,
    slippageBps: 5,
    slAtrMult: 1.4,
    tpRMultiple: 2.2,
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

function makeManifest(overrides: Partial<MarketDatasetManifest> = {}): MarketDatasetManifest {
  return {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    datasetId: 'ds_test_1',
    dataHash: 'hash_abc123456789',
    provider: 'BINANCE',
    venue: 'BINANCE',
    instrumentType: 'SPOT',
    canonicalSymbol: 'BTC/USDT',
    requestedSymbol: 'BTC/USDT',
    quoteCurrency: 'USDT',
    timeframe: '1h',
    startTimeUtc: '2025-01-01T00:00:00.000Z',
    endTimeUtc: '2025-03-01T00:00:00.000Z',
    requestedBars: 1000,
    closedBarsCount: 1000,
    excludedOpenBars: 0,
    gaps: [],
    qualityStatus: 'VERIFIED_EXCHANGE',
    fetchedAtUtc: '2025-03-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEvidence(
  evalKey: ReturnType<typeof buildEvaluationKey>,
  overrides: Partial<ValidationEvidence> = {}
): ValidationEvidence {
  return {
    schemaVersion: OPTIMIZER_CONTRACT_VERSION,
    evaluationKey: evalKey,
    phase: 'FINAL_HOLDOUT',
    holdoutState: 'OPENED',
    status: 'FEASIBLE',
    datasetQualityStatus: 'VERIFIED_EXCHANGE',
    evaluatedStartUtc: '2025-02-15T00:00:00.000Z',
    evaluatedEndUtc: '2025-03-01T00:00:00.000Z',
    totalWindowsPlanned: 10,
    validWindowsCount: 7,
    requiredValidWindows: 7,
    pctValidWindowsExact: 70,
    avgOosSharpeExact: 0.85,
    avgOosObjectiveExact: 0.85,
    avgOverfitDeltaExact: 0.2,
    oosStabilityStdExact: 0.15,
    minOosTradesRequired: 8,
    windows: [],
    evaluatedAtUtc: '2025-03-01T00:00:00.000Z',
    ...overrides,
  };
}

function run(): void {
  console.log('=== Optimizer Walk-Forward & 70% Holdout Gate Self-Test ===');
  let passed = 0;
  const test = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  const strat = makeStrategy();
  const baseline = extractStrategyBaselineParams(strat);
  const cost = buildCostConfig({ preset: 'STANDARD', instrumentType: 'SPOT' });
  const candidate = buildCandidateSpec({
    params: baseline,
    baselineParams: baseline,
    strategy: strat,
    instrumentType: 'SPOT',
    costConfig: cost,
  });

  test('1. Appending extreme future bars causes ZERO change in earlier slice signals/trades', () => {
    const baseCandles = makeCandles(300);
    const extendedCandles = makeCandles(450, 300); // huge shock starting at index 300
    // Verify prefix [0..299] is identical
    assert.equal(baseCandles[299].close, extendedCandles[299].close);

    const runA = evaluateCandidateOnSlice({
      fullCandles: baseCandles,
      warmupStart: 0,
      evalStart: 60,
      evalEndExclusive: 300,
      strategy: strat,
      candidate,
      provider: 'BINANCE',
      minTradesRequired: 1,
      objectiveMetric: 'SHARPE',
    });
    const runB = evaluateCandidateOnSlice({
      fullCandles: extendedCandles,
      warmupStart: 0,
      evalStart: 60,
      evalEndExclusive: 300,
      strategy: strat,
      candidate,
      provider: 'BINANCE',
      minTradesRequired: 1,
      objectiveMetric: 'SHARPE',
    });

    assert.equal(runA.sim.trades.length, runB.sim.trades.length);
    assert.equal(runA.sim.metrics.finalEquity, runB.sim.metrics.finalEquity);
    assert.deepEqual(runA.sim.trades, runB.sim.trades);
  });

  test('2. Warm-up bars produce ZERO graded trades & open positions at fold end are tagged FOLD_END', () => {
    const candles = makeCandles(260);
    const warmupBoundaryIdx = 80;
    const evalStartTime = candles[warmupBoundaryIdx].time;
    const res = evaluateCandidateOnSlice({
      fullCandles: candles,
      warmupStart: 0,
      evalStart: warmupBoundaryIdx,
      evalEndExclusive: 260,
      strategy: strat,
      candidate,
      provider: 'BINANCE',
      minTradesRequired: 1,
      objectiveMetric: 'SHARPE',
    });

    for (const tr of res.sim.trades) {
      assert.ok(tr.entryTime >= evalStartTime, `Warm-up leak: trade entered at ${tr.entryTime} < ${evalStartTime}`);
    }
    const foldEndCount = res.sim.trades.filter((t) => t.exitReason === 'FOLD_END').length;
    assert.equal(res.tuple.foldEndTrades, foldEndCount);
    assert.equal(res.tuple.regularTrades + res.tuple.foldEndTrades, res.sim.trades.length);
  });

  test('3. Rolling & Anchored WF window planner enforces >= warmup+80 train & >= 40 OOS else INSUFFICIENT_DATA', () => {
    const shortPlan = planWalkForwardWindows({ devBarsCount: 150, trainRatio: 0.6, kWindows: 4, mode: 'ROLLING', warmupBars: 50 });
    assert.equal(shortPlan.ok, false);
    if (!shortPlan.ok) assert.equal(shortPlan.status, 'INSUFFICIENT_DATA');

    const rolling = planWalkForwardWindows({ devBarsCount: 800, trainRatio: 0.6, kWindows: 4, mode: 'ROLLING', warmupBars: 50 });
    assert.equal(rolling.ok, true);
    if (rolling.ok) {
      assert.equal(rolling.windows.length, 4);
      // Contiguous, non-overlapping OOS blocks; no training uses its OOS bars
      for (let i = 0; i < rolling.windows.length; i++) {
        const w = rolling.windows[i];
        assert.equal(w.trainEndExclusive, w.oosStart);
        if (i > 0) assert.equal(w.oosStart, rolling.windows[i - 1].oosEndExclusive);
      }
      assert.ok(rolling.windows[1].trainStart > rolling.windows[0].trainStart);
    }

    const anchored = planWalkForwardWindows({ devBarsCount: 800, trainRatio: 0.6, kWindows: 4, mode: 'ANCHORED', warmupBars: 50 });
    assert.equal(anchored.ok, true);
    if (anchored.ok) {
      for (const w of anchored.windows) assert.equal(w.trainStart, 0);
    }
  });

  test('4. Unified 70% Apply-Gate edge cases: 0 windows, NaN, Sharpe 0, <70%, exact 70%, unrounded 69.57%, hash mismatch, PROXY, structural block', () => {
    const manifest = makeManifest();
    const evalKey = buildEvaluationKey(candidate, manifest.dataHash, 'split_1', OPTIMIZER_RULE_VERSION);

    // Exact 70% (7/10) + Sharpe > 0 => APPROVED
    const ok = evaluateApplyGate({ candidate, expectedEvaluationKey: evalKey, datasetManifest: manifest, evidence: makeEvidence(evalKey) });
    assert.equal(ok.decision, 'APPROVED');
    assert.equal(ok.canApplyNormal, true);
    assert.equal(ok.liveTradingAllowed, false);

    // 0 windows => NOT green
    const zeroWin = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence(evalKey, { totalWindowsPlanned: 0, validWindowsCount: 0, pctValidWindowsExact: 0 }),
    });
    assert.equal(zeroWin.canApplyNormal, false);

    // NaN Sharpe => NOT green
    const nanSharpe = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence(evalKey, { avgOosSharpeExact: Number.NaN }),
    });
    assert.equal(nanSharpe.canApplyNormal, false);

    // Sharpe === 0 => NOT green
    const zeroSharpe = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence(evalKey, { avgOosSharpeExact: 0 }),
    });
    assert.equal(zeroSharpe.canApplyNormal, false);

    // Unrounded 16/23 = 69.565% (rounds to 70% in integer display!) MUST FAIL normal green approval because ceil(0.7*23) = 17!
    const unroundedFail = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence(evalKey, {
        totalWindowsPlanned: 23,
        validWindowsCount: 16,
        requiredValidWindows: 17,
        pctValidWindowsExact: (16 / 23) * 100,
      }),
    });
    assert.equal(Math.round(unroundedFail.pctValidWindowsExact), 70);
    assert.equal(unroundedFail.canApplyNormal, false, '69.57% must NOT pass 70% gate due to rounding!');

    // Wrong candidate / cost / data hash => NOT green
    const wrongCand = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence({ ...evalKey, candidateId: 'cand_other' }),
    });
    assert.equal(wrongCand.canApplyNormal, false);
    const wrongCost = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence({ ...evalKey, costHash: 'cost_other' }),
    });
    assert.equal(wrongCost.canApplyNormal, false);

    // PROXY_DATASET => cannot be green normal approval
    const proxyGate = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: evalKey,
      datasetManifest: makeManifest({ qualityStatus: 'PROXY_DATASET' }),
      evidence: makeEvidence(evalKey, { datasetQualityStatus: 'PROXY_DATASET' }),
    });
    assert.equal(proxyGate.canApplyNormal, false);
    assert.equal(proxyGate.canApplyWithResearchOverride, true);

    // Research Override audit works for statistical warnings, scoped LOCAL_PAPER_ONLY
    const audit = createResearchOverrideAudit({
      sourcePath: 'HEATMAP_CELL',
      candidateId: candidate.candidateId,
      evaluationKey: evalKey,
      gateDecision: unroundedFail,
      userAcknowledgedNote: 'Paper-Test',
    });
    assert.equal(audit.tag, 'RESEARCH_OVERRIDE');
    assert.equal(audit.scope, 'LOCAL_PAPER_ONLY');

    // Structural error (NaN param or UNSUPPORTED_INSTRUMENT) => BLOCKED & NOT overridable
    const brokenCand = { ...candidate, params: { ...candidate.params, slAtrMult: Number.NaN } };
    const blocked = evaluateApplyGate({
      candidate: brokenCand,
      expectedEvaluationKey: evalKey,
      datasetManifest: manifest,
      evidence: makeEvidence(evalKey),
    });
    assert.equal(blocked.decision, 'BLOCKED');
    assert.equal(blocked.canApplyWithResearchOverride, false);
    assert.throws(() =>
      createResearchOverrideAudit({
        sourcePath: 'WINNER',
        candidateId: brokenCand.candidateId,
        evaluationKey: evalKey,
        gateDecision: blocked,
        userAcknowledgedNote: 'Attempt',
      })
    );
  });

  test('5. Holdout lifecycle transitions UNOPENED -> OPENED -> RETIRED on second candidate selection', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-opt-lab-'));
    try {
      const store = new OptimizerLabStore(tmpDir);
      const candles = makeCandles(500);
      const manifest = makeManifest({ closedBarsCount: 500 });
      const created = store.createSealedSplit({
        ownerId: 'owner-1',
        datasetManifest: manifest,
        closedCandles: candles,
      });
      assert.equal(created.holdoutState, 'UNOPENED');
      assert.equal(created.devCandles.length, 400);
      assert.equal(created.holdoutBarsCount, 100);

      // First frozen candidate opens holdout => OPENED
      const open1 = store.openHoldoutForFrozenCandidate({
        ownerId: 'owner-1',
        splitId: created.splitId,
        candidate,
        strategy: strat,
        provider: 'BINANCE',
        minOosTrades: 2,
        objectiveMetric: 'SHARPE',
        holdoutSubWindows: 2,
      });
      assert.equal(open1.holdoutState, 'OPENED');

      // Second different candidate re-uses same holdout => RETIRED (independence spent!)
      const cand2 = buildCandidateSpec({
        params: { ...baseline, tpRMultiple: 3.4 },
        baselineParams: baseline,
        strategy: strat,
        instrumentType: 'SPOT',
        costConfig: cost,
      });
      const open2 = store.openHoldoutForFrozenCandidate({
        ownerId: 'owner-1',
        splitId: created.splitId,
        candidate: cand2,
        strategy: strat,
        provider: 'BINANCE',
        minOosTrades: 2,
        objectiveMetric: 'SHARPE',
        holdoutSubWindows: 2,
      });
      assert.equal(open2.holdoutState, 'RETIRED');
      assert.equal(open2.evidence.holdoutState, 'RETIRED');

      // Gate refuses green approval for RETIRED holdout
      const key2 = buildEvaluationKey(cand2, manifest.dataHash, created.splitId);
      const gate2 = evaluateApplyGate({
        candidate: cand2,
        expectedEvaluationKey: key2,
        datasetManifest: manifest,
        evidence: open2.evidence,
      });
      assert.equal(gate2.canApplyNormal, false);
      assert.ok(gate2.reasons.some((r) => r.includes('RETIRED')));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // Also test splitDevHoldout80_20 + evaluateFrozenCandidateOnHoldout INSUFFICIENT_DATA path
  test('6. Too-short holdout returns INSUFFICIENT_DATA honestly without shrinking rules', () => {
    const shortCandles = makeCandles(100); // 20 holdout bars < 40 min OOS bars
    const split = splitDevHoldout80_20(shortCandles, 'h_short');
    const ev = evaluateFrozenCandidateOnHoldout({
      fullClosedCandles: shortCandles,
      split,
      candidate,
      strategy: strat,
      provider: 'BINANCE',
      datasetQualityStatus: 'VERIFIED_EXCHANGE',
      holdoutState: 'OPENED',
      minOosTrades: 8,
      objectiveMetric: 'SHARPE',
      holdoutSubWindows: 2,
    });
    assert.equal(ev.status, 'INSUFFICIENT_DATA');
  });

  test('7. Apply-Gate handles missing evidence, structural block, and logs RESEARCH_OVERRIDE', () => {
    const manifest = makeManifest();
    const key = buildEvaluationKey(candidate, manifest.dataHash, 'split_audit');
    const noEv = evaluateApplyGate({ candidate, expectedEvaluationKey: key, datasetManifest: manifest, evidence: null });
    assert.equal(noEv.canApplyNormal, false);
    assert.equal(noEv.canApplyWithResearchOverride, true);
    assert.equal(noEv.decision, 'WARNING_OVERRIDE_ALLOWED');

    const blockedDec = evaluateApplyGate({
      candidate,
      expectedEvaluationKey: key,
      datasetManifest: { ...manifest, qualityStatus: 'UNSUPPORTED_INSTRUMENT' },
      evidence: null,
    });
    assert.equal(blockedDec.canApplyNormal, false);
    assert.equal(blockedDec.canApplyWithResearchOverride, false);
    assert.equal(blockedDec.decision, 'BLOCKED');

    const failEv = makeEvidence(key, {
      validWindowsCount: 1,
      totalWindowsPlanned: 3,
      requiredValidWindows: 3,
      pctValidWindowsExact: (1 / 3) * 100,
      avgOosSharpeExact: 0.4,
    });
    const warnDec = evaluateApplyGate({ candidate, expectedEvaluationKey: key, datasetManifest: manifest, evidence: failEv });
    assert.equal(warnDec.decision, 'WARNING_OVERRIDE_ALLOWED');
    const audit = createResearchOverrideAudit({
      sourcePath: 'WINNER',
      candidateId: candidate.candidateId,
      evaluationKey: key,
      gateDecision: warnDec,
      userAcknowledgedNote: 'Paper research override',
    });
    assert.equal(audit.scope, 'LOCAL_PAPER_ONLY');
    assert.equal(audit.tag, 'RESEARCH_OVERRIDE');
    assert.throws(
      () =>
        createResearchOverrideAudit({
          sourcePath: 'WINNER',
          candidateId: candidate.candidateId,
          evaluationKey: key,
          gateDecision: blockedDec,
          userAcknowledgedNote: 'must fail',
        }),
      /Override|blockiert|unzulässig|nicht zulässig/i
    );
  });

  console.log(`\nALL ${passed} WALK-FORWARD & 70%-GATE CHECKS PASSED.`);
}

run();
