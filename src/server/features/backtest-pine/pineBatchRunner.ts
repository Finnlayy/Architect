import crypto from 'node:crypto';
import type {
  DataProviderId,
  OHLCVCandle,
  PineBatchJob,
  PineBatchRow,
  StrategyDefinition,
  TimeframeId,
} from '../../../types/terminal.ts';
import { runPineBacktest, type LoadSymbol } from '../../pineRunner.ts';
import { readPineLibraryFile, scanPineLibrary } from './pineFileLibrary.ts';

export type FetchBatchCandles = (
  symbol: string,
  timeframe: TimeframeId,
  lookbackBars: number
) => Promise<{ candles: OHLCVCandle[]; provider: DataProviderId }>;

const MAX_RETAINED_BATCH_JOBS = 12;
const batchJobs = new Map<string, PineBatchJob>();
const cancelledJobs = new Set<string>();

function pruneOldJobs(): void {
  if (batchJobs.size <= MAX_RETAINED_BATCH_JOBS) return;
  const keys = Array.from(batchJobs.keys());
  for (const key of keys.slice(0, batchJobs.size - MAX_RETAINED_BATCH_JOBS)) {
    const job = batchJobs.get(key);
    if (job && job.status !== 'RUNNING') {
      batchJobs.delete(key);
      cancelledJobs.delete(key);
    }
  }
}

export function getPineBatchJob(id: string): PineBatchJob | null {
  return batchJobs.get(id) || null;
}

export function cancelPineBatchJob(id: string): PineBatchJob | null {
  const job = batchJobs.get(id);
  if (!job) return null;
  if (job.status === 'RUNNING') {
    cancelledJobs.add(id);
    job.status = 'CANCELLED';
    job.finishedAt = Date.now();
    job.currentFile = undefined;
  }
  return job;
}

export async function startPineBatchJob(
  params: {
    baseStrategy: StrategyDefinition;
    relativePaths?: string[];
    customCandles?: OHLCVCandle[];
    baseDirOverride?: string;
    loadSymbol?: LoadSymbol;
  },
  fetchCandles: FetchBatchCandles
): Promise<PineBatchJob> {
  const { baseStrategy, customCandles, baseDirOverride, loadSymbol } = params;
  if (!baseStrategy?.symbol || !baseStrategy?.timeframe) {
    throw new Error('Ungültige Basis-Strategie für den Batch-Backtest.');
  }

  const targetPaths =
    Array.isArray(params.relativePaths) && params.relativePaths.length > 0
      ? params.relativePaths
      : scanPineLibrary(baseDirOverride).files.map((f) => f.relativePath);

  if (targetPaths.length === 0) {
    throw new Error('Keine .pine-Dateien im Strategien-Ordner gefunden.');
  }

  let candles: OHLCVCandle[];
  let provider: DataProviderId = 'KRAKEN';
  if (customCandles && customCandles.length >= 20) {
    candles = customCandles;
  } else {
    const fetched = await fetchCandles(
      baseStrategy.symbol,
      baseStrategy.timeframe,
      Math.max(120, Math.min(2000, Number(baseStrategy.lookbackBars) || 320))
    );
    candles = fetched.candles;
    provider = fetched.provider;
  }

  if (!candles || candles.length < 20) {
    throw new Error('Zu wenige echte Marktdaten-Kerzen für den Batch-Backtest.');
  }

  const jobId = `pine-batch-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const job: PineBatchJob = {
    id: jobId,
    status: 'RUNNING',
    symbol: baseStrategy.symbol,
    timeframe: baseStrategy.timeframe,
    startedAt: Date.now(),
    done: 0,
    total: targetPaths.length,
    candles: {
      from: candles[0].time,
      to: candles[candles.length - 1].time,
      count: candles.length,
    },
    rows: [],
  };

  batchJobs.set(jobId, job);
  pruneOldJobs();

  // Execute scripts sequentially in background so each worker stays isolated and bounded
  void (async () => {
    try {
      for (const relPath of targetPaths) {
        if (cancelledJobs.has(jobId)) {
          job.status = 'CANCELLED';
          job.finishedAt = Date.now();
          job.currentFile = undefined;
          return;
        }

        const t0 = Date.now();
        job.currentFile = relPath;

        try {
          const { file, source } = readPineLibraryFile(relPath, baseDirOverride);
          const stratForFile: StrategyDefinition = {
            ...baseStrategy,
            id: `${baseStrategy.id}::batch::${file.relativePath}`,
            name: file.title,
            pineSource: source,
            pineInputs: {},
            pineFilePath: file.relativePath,
            pineFileHash: file.hash,
            pineExecutionMode: baseStrategy.pineExecutionMode ?? 'AUTO',
            pineSignalMapping: undefined,
          };

          const result = await runPineBacktest(
            stratForFile,
            candles,
            provider,
            baseStrategy.symbol,
            loadSymbol
          );

          const row: PineBatchRow = {
            relativePath: file.relativePath,
            fileName: file.fileName,
            title: result.pine.title || file.title,
            kind: result.pine.kind,
            executionMode: result.pine.executionMode,
            status: 'OK',
            durationMs: Date.now() - t0,
            tradesCount: result.trades.length,
            metrics: result.metrics,
          };
          job.rows.push(row);
        } catch (err: any) {
          const row: PineBatchRow = {
            relativePath: relPath,
            fileName: relPath.split('/').pop() || relPath,
            title: relPath.replace(/\.pine$/i, ''),
            kind: 'unknown',
            status: 'ERROR',
            error: err?.message || 'Ausführung fehlgeschlagen.',
            durationMs: Date.now() - t0,
            tradesCount: 0,
          };
          job.rows.push(row);
        }

        job.done = job.rows.length;
      }

      if (!cancelledJobs.has(jobId)) {
        job.status = 'DONE';
        job.finishedAt = Date.now();
        job.currentFile = undefined;
      }
    } catch (err: any) {
      job.status = 'FAILED';
      job.error = err?.message || 'Batch-Backtest abgebrochen.';
      job.finishedAt = Date.now();
      job.currentFile = undefined;
    }
  })();

  return job;
}
