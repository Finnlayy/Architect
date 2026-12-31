import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { OHLCVCandle, StrategyDefinition } from '../src/types/terminal';
import {
  deletePineLibraryFile,
  readPineLibraryFile,
  resolveSafePinePath,
  savePineLibraryFiles,
  scanPineLibrary,
} from '../src/server/features/backtest-pine/pineFileLibrary';
import {
  extractAvailablePlotNames,
  resolveIndicatorSignalMapping,
} from '../src/server/features/backtest-pine/pineIndicatorEngine';
import {
  getPineBatchJob,
  startPineBatchJob,
} from '../src/server/features/backtest-pine/pineBatchRunner';
import { runPineBacktest } from '../src/server/pineRunner';

function makeOscillatingCandles(count = 160): OHLCVCandle[] {
  const start = Date.now() - (count + 5) * 900_000;
  const out: OHLCVCandle[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 8 + Math.sin(i / 17) * 5;
    const prevWave = Math.sin((i - 1) / 6) * 8 + Math.sin((i - 1) / 17) * 5;
    const open = 100 + prevWave;
    const close = 100 + wave;
    const high = Math.max(open, close) + 1.1;
    const low = Math.min(open, close) - 1.1;
    out.push({
      time: start + i * 900_000,
      open: Number(open.toFixed(4)),
      high: Number(high.toFixed(4)),
      low: Number(low.toFixed(4)),
      close: Number(close.toFixed(4)),
      volume: 1200 + (i % 9) * 150,
    });
  }
  return out;
}

function makeBaseStrategy(): StrategyDefinition {
  return {
    id: 'selftest-pine-base',
    name: 'Selftest Base',
    templateType: 'CUSTOM',
    idea: 'Selftest',
    symbol: 'BTCUSDT.P',
    timeframe: '15m',
    lookbackBars: 160,
    direction: 'BOTH',
    initialCapital: 100,
    maxConcurrentTrades: 3,
    riskPerTradePct: 2,
    leverage: 5,
    feePct: 0.05,
    slippageBps: 2,
    slAtrMult: 1.8,
    tpRMultiple: 2.2,
    exitMode: 'TP_LADDER',
    advanced: {
      fastPeriod: 9,
      slowPeriod: 21,
      zScoreThreshold: 1.5,
      cosPhiThreshold: 0.2,
      profitLockGivebackR: 0.5,
      mfeQuantileWindow: 20,
      mfeQuantileTarget: 0.7,
      enableShadowEngine: false,
      maxSpreadBpsGuard: 12,
      rsiFastPeriod: 7,
      minConfidenceScore: 0.5,
      volumeMultiplier: 1.0,
      atrMinPct: 0.1,
      slFirstStrictMode: true,
    },
    updatedAt: Date.now(),
  };
}

function testPathConfinementAndFolderCrud(): void {
  const scan = scanPineLibrary();
  assert.ok(scan.files.length >= 2, 'Expected reference .pine files in strategies/pine');
  const names = scan.files.map((f) => f.fileName);
  assert.ok(names.includes('ema_cross_strategy.pine'));
  assert.ok(names.includes('rsi_reversion_indicator.pine'));

  // Traversal & invalid extensions must fail closed
  const badPaths = [
    '../package.json',
    '../../etc/passwd',
    '/etc/passwd',
    'sub/../../secret.pine',
    '.hidden.pine',
    'script.js',
    'bad\0name.pine',
  ];
  for (const p of badPaths) {
    assert.throws(() => resolveSafePinePath(p), `Expected rejection for unsafe path: ${p}`);
  }

  // Upload -> read -> delete roundtrip inside isolated temp directory
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-pine-test-'));
  try {
    const validPine = '//@version=6\nstrategy("Temp Strat", overlay=true)\nplot(close, "c")\n';
    const saved = savePineLibraryFiles([{ fileName: 'my test!.pine', content: validPine }], tmpDir);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].fileName, 'my_test_.pine');
    assert.equal(saved[0].kind, 'strategy');
    assert.equal(saved[0].pineVersion, 6);

    const readBack = readPineLibraryFile('my_test_.pine', tmpDir);
    assert.equal(readBack.source, validPine);

    // Reject script without strategy()/indicator()
    assert.throws(
      () => savePineLibraryFiles([{ fileName: 'broken.pine', content: 'plot(close)' }], tmpDir),
      'Expected invalid script without strategy()/indicator() to be rejected'
    );

    assert.equal(deletePineLibraryFile('my_test_.pine', tmpDir), true);
    assert.equal(scanPineLibrary(tmpDir).files.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testHybridExecutionAndBatchRunner(): Promise<void> {
  const candles = makeOscillatingCandles(160);
  const base = makeBaseStrategy();

  // 1. strategy() runs through PineTS broker emulator
  const stratFile = readPineLibraryFile('ema_cross_strategy.pine');
  const stratRes = await runPineBacktest(
    { ...base, name: stratFile.file.title, pineSource: stratFile.source },
    candles,
    'MEXC',
    base.symbol
  );
  assert.equal(stratRes.pine.kind, 'strategy');
  assert.equal(stratRes.pine.executionMode, 'PINETS_BROKER');
  assert.ok(stratRes.trades.length > 0, 'Expected real trades from EMA Cross Pine strategy');

  // 2. indicator() runs through OMEGA hybrid indicator signal engine
  const indFile = readPineLibraryFile('rsi_reversion_indicator.pine');
  const indRes = await runPineBacktest(
    { ...base, name: indFile.file.title, pineSource: indFile.source, pineExecutionMode: 'AUTO' },
    candles,
    'MEXC',
    base.symbol
  );
  assert.equal(indRes.pine.kind, 'indicator');
  assert.equal(indRes.pine.executionMode, 'INDICATOR_SIGNAL_ENGINE');
  assert.equal(indRes.pine.resolvedSignalMapping?.longPlot, 'long_signal');
  assert.equal(indRes.pine.resolvedSignalMapping?.shortPlot, 'short_signal');
  assert.ok(indRes.trades.length > 0, 'Expected simulated trades from RSI Reversion indicator signals');
  assert.ok(
    indRes.trades.every((t) => t.stopLossPrice > 0 && t.takeProfitPrice > 0),
    'Indicator engine trades must include computed SL/TP brackets'
  );

  // 3. indicator() forced to pure overlay produces 0 trades
  const pureOverlay = await runPineBacktest(
    { ...base, name: indFile.file.title, pineSource: indFile.source, pineExecutionMode: 'PINETS_BROKER' },
    candles,
    'MEXC',
    base.symbol
  );
  assert.equal(pureOverlay.trades.length, 0);

  // 4. Signal mapping helper checks
  const plots = extractAvailablePlotNames([
    { title: 'EMA', options: {}, points: [] },
    { title: 'buy_signal', options: {}, points: [] },
    { title: 'sell_signal', options: {}, points: [] },
  ]);
  const mapped = resolveIndicatorSignalMapping(plots);
  assert.deepEqual(mapped, { longPlot: 'buy_signal', shortPlot: 'sell_signal' });
  assert.equal(resolveIndicatorSignalMapping(['EMA 20', 'EMA 50']), null);

  // 5. Batch backtest across folder
  const started = await startPineBatchJob(
    {
      baseStrategy: base,
      relativePaths: ['ema_cross_strategy.pine', 'rsi_reversion_indicator.pine'],
      customCandles: candles,
    },
    async () => ({ candles, provider: 'MEXC' })
  );

  let current = getPineBatchJob(started.id);
  const deadline = Date.now() + 20_000;
  while (current && current.status === 'RUNNING' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    current = getPineBatchJob(started.id);
  }
  assert.ok(current && current.status === 'DONE', `Expected DONE batch job, got ${current?.status}`);
  assert.equal(current.rows.length, 2);
  assert.ok(current.rows.every((r) => r.status === 'OK' && r.tradesCount > 0));
}

function testServerModuleLineCeiling(): void {
  const modules = [
    'src/server/features/backtest-pine/pineFileLibrary.ts',
    'src/server/features/backtest-pine/pineIndicatorEngine.ts',
    'src/server/features/backtest-pine/pineBatchRunner.ts',
    'src/server/features/backtest-pine/pineLibraryRoutes.ts',
    'src/server/features/backtest-pine/backtestAndPineRoutes.ts',
  ];
  for (const rel of modules) {
    const lineCount = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8').split(/\r?\n/).length;
    assert.ok(lineCount <= 500, `${rel} exceeded 500-line ceiling (${lineCount} lines)`);
  }
}

(async () => {
  testPathConfinementAndFolderCrud();
  await testHybridExecutionAndBatchRunner();
  testServerModuleLineCeiling();
  console.log('pine-direct-import-selftest: ALL PASSED');
})().catch((err) => {
  console.error('pine-direct-import-selftest FAILED:', err);
  process.exit(1);
});
