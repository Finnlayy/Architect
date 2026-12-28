import type { OHLCVCandle, PineOptimizeJob, PineOptimizeRow, StrategyDefinition } from '../types/terminal';
import { buildVariants, type PineParamRange } from '../engine/pineParameterGrid';
import { checkLossLimits, type LossLimits } from '../engine/propLimitCheck';
import { symbolLoader, type FetchCandles } from './pineLive';
import { runPineBacktest, type LoadSymbol } from './pineRunner';

const PARALLEL = 2;
const MAX_RUNS = 200;
const ABANDONED_MS = 60_000;
const KEEP_MS = 30 * 60_000;

export interface PineOptimizeRequest {
  strategy: StrategyDefinition;
  ranges: PineParamRange[];
  maxRuns: number;
  customCandles?: OHLCVCandle[];
  /** Loss limits of a prop challenge. Each variant then says whether it would have kept them. */
  limits?: LossLimits;
}

interface StoredJob extends PineOptimizeJob {
  polledAt: number;
}

const jobs = new Map<string, StoredJob>();
let starting = false;

const view = ({ polledAt: _p, ...job }: StoredJob): PineOptimizeJob => job;

/** Tests input variants of a script. All of them run on the same candles, nothing is saved or traded. */
export async function startPineOptimize(
  req: PineOptimizeRequest,
  fetchCandles: FetchCandles,
  run: typeof runPineBacktest = runPineBacktest
): Promise<PineOptimizeJob> {
  const { strategy, ranges } = req;
  if (!strategy?.pineSource?.trim()) throw new Error('Diese Strategie hat kein Pine-Skript.');
  if (!Array.isArray(ranges) || !ranges.length) throw new Error('Bitte mindestens eine Eingabe auswählen.');
  const maxRuns = Math.round(Number(req.maxRuns));
  if (!(maxRuns >= 1 && maxRuns <= MAX_RUNS)) throw new Error(`Erlaubt sind 1 bis ${MAX_RUNS} Varianten.`);
  const limits = req.limits;
  if (limits && !(limits.maxTotalLossPct > 0 && limits.maxDailyLossPct >= 0)) throw new Error('Die Verlustgrenzen der Challenge sind ungültig.');
  const variants = buildVariants(strategy.pineInputs || {}, ranges, maxRuns);
  if (starting || [...jobs.values()].some((j) => j.status === 'RUNNING')) {
    throw new Error('Es läuft schon eine Optimierung.');
  }

  starting = true;
  try {
    const data = req.customCandles && req.customCandles.length >= 40 // same limit as the backtest
      ? { symbol: strategy.symbol, activeProvider: 'KRAKEN' as const, isSynthetic: false, candles: req.customCandles }
      : await fetchCandles(strategy.symbol, strategy.timeframe, strategy.lookbackBars || 300);
    if (data.isSynthetic) throw new Error('Keine echten Marktdaten verfügbar. Die Optimierung wurde nicht gestartet.');
    if (!data.candles.length) throw new Error('Keine Kerzen für diese Strategie gefunden.');

    const now = Date.now();
    const load = symbolLoader(strategy.timeframe, fetchCandles);
    const loaded = new Map<string, ReturnType<LoadSymbol>>();
    const loadOnce: LoadSymbol = (ticker, chart) => {
      if (!loaded.has(ticker)) loaded.set(ticker, load(ticker, chart));
      return loaded.get(ticker)!;
    };

    for (const [id, old] of jobs) if (now - old.polledAt > KEEP_MS) jobs.delete(id);
    const job: StoredJob = {
      id: `PINEOPT-${now}`,
      strategyId: strategy.id,
      status: 'RUNNING',
      done: 0,
      total: variants.length,
      candles: { from: data.candles[0].time, to: data.candles[data.candles.length - 1].time, count: data.candles.length },
      rows: [],
      polledAt: now,
    };
    jobs.set(job.id, job);

    const results: PineOptimizeRow[] = [];
    let next = 0;
    const worker = async () => {
      while (next < variants.length) {
        if (Date.now() - job.polledAt > ABANDONED_MS) job.status = 'CANCELLED';
        if (job.status !== 'RUNNING') return;
        const index = next++;
        const inputs = variants[index];
        try {
          const { metrics, equityCurve } = await run(
            { ...strategy, pineInputs: inputs }, data.candles, data.activeProvider, data.symbol, loadOnce, now
          );
          const { monteCarloHistogram: _h, ...numbers } = metrics;
          results[index] = { inputs, metrics: numbers };
          if (limits) results[index].limits = checkLossLimits(equityCurve, metrics.initialCapital, limits);
        } catch (err: any) {
          results[index] = { inputs, error: err?.message || String(err) };
        }
        job.done++;
        job.rows = results.filter(Boolean);
      }
    };
    void Promise.all(Array.from({ length: PARALLEL }, worker)).then(() => {
      if (job.status === 'RUNNING') job.status = 'DONE';
    });
    return view(job);
  } finally {
    starting = false;
  }
}

export function getPineOptimize(id: string): PineOptimizeJob | null {
  const job = jobs.get(id);
  if (!job) return null;
  job.polledAt = Date.now();
  return view(job);
}

/** Runs that are already calculating end on their own, no new ones start. */
export function cancelPineOptimize(id: string): PineOptimizeJob | null {
  const job = jobs.get(id);
  if (job?.status === 'RUNNING') job.status = 'CANCELLED';
  return job ? view(job) : null;
}
