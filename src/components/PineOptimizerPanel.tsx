import React, { useEffect, useMemo, useState } from 'react';
import { Check, Play, Square } from 'lucide-react';
import { buildVariants, optimizableInputs, type PineParamRange } from '../engine/pineParameterGrid';
import type { LossLimits } from '../engine/propLimitCheck';
import { cancelPineOptimize, fetchPineOptimize, startPineOptimize } from '../services/terminalClient';
import type {
  BacktestPerformanceMetrics,
  OHLCVCandle,
  PineInputMeta,
  PineInputValue,
  PineOptimizeJob,
  StrategyDefinition,
} from '../types/terminal';

interface PineOptimizerPanelProps {
  strategy: StrategyDefinition;
  /** Inputs of the script as the last backtest reported them. */
  inputs: PineInputMeta[] | undefined;
  customCandles: OHLCVCandle[] | undefined;
  /** The strategy is being executed, its inputs must not change now. */
  isLive: boolean;
  /** Loss limits of the chosen prop challenge, to show which variants would have kept them. */
  limits?: LossLimits;
  onApply: (inputs: Record<string, PineInputValue>) => void;
}

const MAX_RUNS = 200;
const FEW_TRADES = 10;
const FIELD =
  'w-full bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 tabular-nums text-[#E6EDF3] disabled:opacity-40';

const METRICS: { key: keyof BacktestPerformanceMetrics; label: string; unit: string; lowIsGood?: boolean }[] = [
  { key: 'netReturnPct', label: 'NETTO', unit: '%' },
  { key: 'profitFactor', label: 'PROFIT-FAKTOR', unit: '' },
  { key: 'sharpeRatio', label: 'SHARPE', unit: '' },
  { key: 'winRatePct', label: 'TREFFER', unit: '%' },
  { key: 'maxDrawdownPct', label: 'MAX. RÜCKGANG', unit: '%', lowIsGood: true },
];

interface RangeDraft { on: boolean; min: string; max: string; step: string }

function suggest(meta: PineInputMeta, current: number): RangeDraft {
  const whole = meta.type === 'int' || (Number.isInteger(meta.defval) && Number.isInteger(current) && !meta.step);
  const tidy = (v: number) => (whole ? Math.round(v) : Number(v.toPrecision(4)));
  let min = tidy(Math.min(current / 2, current * 2));
  let max = tidy(Math.max(current / 2, current * 2));
  if (current === 0) max = whole ? 10 : 1;
  if (meta.minval !== undefined) min = Math.max(min, meta.minval);
  if (meta.maxval !== undefined) max = Math.min(max, meta.maxval);
  const step = Math.max(meta.step || 0, tidy((max - min) / 5)) || (whole ? 1 : 0.1);
  return { on: false, min: String(min), max: String(max), step: String(step) };
}

/** Optimizer for a loaded Pine script: varies its own inputs, the script text stays as it is. */
export const PineOptimizerPanel: React.FC<PineOptimizerPanelProps> = ({
  strategy,
  inputs,
  customCandles,
  isLive,
  limits,
  onApply,
}) => {
  const metas = useMemo(() => optimizableInputs(inputs || []), [inputs]);
  const [drafts, setDrafts] = useState<Record<string, RangeDraft>>({});
  const [maxRuns, setMaxRuns] = useState(50);
  const [sortKey, setSortKey] = useState<keyof BacktestPerformanceMetrics>('netReturnPct');
  const [job, setJob] = useState<PineOptimizeJob | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const running = isStarting || job?.status === 'RUNNING';
  const valueOf = (m: PineInputMeta) => Number(strategy.pineInputs?.[m.id] ?? m.defval);
  const draftOf = (m: PineInputMeta) => drafts[m.id] ?? suggest(m, valueOf(m));
  const change = (m: PineInputMeta, patch: Partial<RangeDraft>) =>
    setDrafts((prev) => ({ ...prev, [m.id]: { ...(prev[m.id] ?? suggest(m, valueOf(m))), ...patch } }));

  const chosen = metas.filter((m) => draftOf(m).on);
  let variantCount = 0;
  let rangeError = '';
  const ranges: PineParamRange[] = chosen.map((m) => {
    const d = draftOf(m);
    const number = (v: string) => (v.trim() === '' ? NaN : Number(v));
    return { id: m.id, min: number(d.min), max: number(d.max), step: number(d.step) };
  });
  try {
    for (const r of ranges) {
      const m = metas.find((x) => x.id === r.id)!;
      if ((m.minval !== undefined && r.min < m.minval) || (m.maxval !== undefined && r.max > m.maxval)) {
        throw new Error(`"${m.title}" erlaubt nur ${m.minval ?? 'beliebig'} bis ${m.maxval ?? 'beliebig'}.`);
      }
      if ((r.max - r.min) / r.step > 10_000) throw new Error(`Die Schritte bei "${m.title}" sind zu klein.`);
    }
    if (ranges.length) variantCount = buildVariants(strategy.pineInputs || {}, ranges, maxRuns).length;
  } catch (err: any) {
    rangeError = err.message;
  }

  const jobId = job?.id;
  const jobStatus = job?.status;
  useEffect(() => {
    if (!jobId || jobStatus !== 'RUNNING') return;
    let active = true;
    const timer = setInterval(() => {
      fetchPineOptimize(jobId).then(
        (next) => active && setJob(next),
        (err) => {
          if (!active) return;
          setError(err.message);
          // The server no longer knows the job, e.g. after a restart
          if (err.gone) setJob((j) => (j ? { ...j, status: 'CANCELLED' } : j));
        }
      );
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [jobId, jobStatus]);

  // Leaving the window stops the remaining runs
  useEffect(() => () => { if (jobId) void cancelPineOptimize(jobId).catch(() => undefined); }, [jobId]);

  const start = async () => {
    setError(null);
    setJob(null);
    setIsStarting(true);
    try {
      setJob(await startPineOptimize({ strategy, ranges, maxRuns, customCandles, limits }));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsStarting(false);
    }
  };

  const metric = METRICS.find((m) => m.key === sortKey)!;
  const currentRow = job?.rows[0];
  const rows = useMemo(() => {
    const value = (r: PineOptimizeJob['rows'][number]) =>
      r.metrics ? Number(r.metrics[sortKey]) * (metric.lowIsGood ? -1 : 1) : -Infinity;
    return [...(job?.rows || [])].sort((a, b) => value(b) - value(a));
  }, [job, sortKey, metric]);
  const sameInputs = (a: Record<string, PineInputValue>) =>
    metas.every((m) => Number(a[m.id] ?? m.defval) === valueOf(m));
  const shown = metas.filter((m) => job?.rows.some((r) => (r.inputs[m.id] ?? m.defval) !== (currentRow?.inputs[m.id] ?? m.defval)));
  const day = (t: number) => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

  return (
    <main className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 font-mono text-[11px]" data-testid="pine-optimizer">
      <section className="bg-[#0C1017] border border-[#1B2230] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[#A855F7] font-bold uppercase">Eingaben des Pine-Skripts</span>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 bg-[#07090E] border border-[#1B2230] px-2 py-1 text-[10px] text-[#8B95A5]">
              HÖCHSTENS
              <select
                value={maxRuns}
                disabled={running}
                onChange={(e) => setMaxRuns(Number(e.target.value))}
                className="bg-transparent text-[#00E5FF] font-bold focus:outline-none"
              >
                {[25, 50, 100, MAX_RUNS].map((n) => (
                  <option key={n} value={n} className="bg-[#0C1017]">{n} Varianten</option>
                ))}
              </select>
            </label>
            {running ? (
              <button
                type="button"
                onClick={() => job && void cancelPineOptimize(job.id).then(setJob, (err) => setError(err.message))}
                className="px-3 py-1.5 bg-[#F23645] hover:bg-[#F23645]/90 text-white font-bold uppercase flex items-center gap-1.5"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>STOPP {job ? `(${job.done}/${job.total})` : ''}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void start()}
                disabled={!variantCount || Boolean(rangeError)}
                className="px-3 py-1.5 bg-[#089981] hover:bg-[#089981]/90 text-white font-bold uppercase flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{variantCount ? `${variantCount} VARIANTEN TESTEN` : 'EINGABE AUSWÄHLEN'}</span>
              </button>
            )}
          </div>
        </div>

        {!inputs && <div className="text-[#F59E0B]">Bitte zuerst einen Backtest laufen lassen, damit die Eingaben des Skripts bekannt sind.</div>}
        {inputs && !metas.length && <div className="text-[#F59E0B]">Dieses Skript hat keine Zahlen-Eingaben, die man optimieren kann.</div>}
        {(rangeError || error) && <div role="alert" className="text-[#F23645]">{rangeError || error}</div>}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-72 overflow-y-auto">
          {metas.map((m) => {
            const d = draftOf(m);
            return (
              <div key={m.id} className="bg-[#07090E] border border-[#1B2230] p-2 space-y-1 text-[10px]">
                <label className="flex items-center gap-1.5 text-[#E6EDF3]">
                  <input type="checkbox" checked={d.on} disabled={running} onChange={(e) => change(m, { on: e.target.checked })} />
                  <span className="truncate" title={m.title}>{m.title}</span>
                  <span className="ml-auto text-[#8B95A5] tabular-nums">{valueOf(m)}</span>
                </label>
                {d.on && (
                  <div className="grid grid-cols-3 gap-1">
                    {(['min', 'max', 'step'] as const).map((field) => (
                      <label key={field} className="text-[8px] text-[#8B95A5]">
                        {{ min: 'MIN', max: 'MAX', step: 'SCHRITT' }[field]}
                        <input
                          type="number"
                          step="any"
                          aria-label={`${m.title} ${field}`}
                          value={d[field]}
                          disabled={running}
                          onChange={(e) => change(m, { [field]: e.target.value })}
                          className={FIELD}
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {job && (
        <section className="bg-[#0C1017] border border-[#1B2230] p-3 space-y-2">
          <div className="flex items-center gap-3">
            <div className="flex-1 h-2 bg-[#07090E] border border-[#1B2230] overflow-hidden">
              <div className="h-full bg-[#00E5FF]" style={{ width: `${(job.done / job.total) * 100}%` }} />
            </div>
            <span className="text-[#8B95A5]">
              {job.done}/{job.total}
              {job.status === 'CANCELLED' ? ' · abgebrochen' : job.status === 'DONE' ? ' · fertig' : ''}
            </span>
          </div>
          <div className="text-[10px] text-[#8B95A5]">
            {job.candles.count} Kerzen, {day(job.candles.from)} bis {day(job.candles.to)}. Alle Varianten rechnen auf denselben Kerzen.
            {limits && ' Die Verlustgrenzen sind eine Schätzung auf Kerzenschlusskursen, live zählt auch der Verlauf in der Kerze.'}
          </div>
          {isLive && <div className="text-[#F59E0B]">Die Strategie wird gerade ausgeführt. Zum Übernehmen bitte erst stoppen.</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="text-[9px] text-[#8B95A5]">
                <tr>
                  {shown.map((m) => <th key={m.id} className="px-2 py-1">{m.title}</th>)}
                  <th className="px-2 py-1">TRADES</th>
                  {METRICS.map((m) => (
                    <th key={m.key} className="px-2 py-1">
                      <button type="button" onClick={() => setSortKey(m.key)} className={sortKey === m.key ? 'text-[#00E5FF] font-bold' : ''}>
                        {m.label}{sortKey === m.key ? ' ▼' : ''}
                      </button>
                    </th>
                  ))}
                  {limits && <th className="px-2 py-1">VERLUSTGRENZEN</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={JSON.stringify(r.inputs)} className={`border-t border-[#1B2230] ${r === currentRow ? 'bg-[#00E5FF]/10' : ''}`}>
                    {shown.map((m) => <td key={m.id} className="px-2 py-1">{String(r.inputs[m.id] ?? m.defval)}</td>)}
                    {r.metrics ? (
                      <>
                        <td className="px-2 py-1">
                          {r.metrics.totalTrades}
                          {r.metrics.totalTrades < FEW_TRADES && <span className="ml-1 text-[9px] text-[#F59E0B]">wenige</span>}
                        </td>
                        {METRICS.map((m) => (
                          <td key={m.key} className="px-2 py-1">{Number(r.metrics![m.key]).toFixed(2)}{m.unit}</td>
                        ))}
                        {limits && (
                          <td className={`px-2 py-1 whitespace-nowrap ${r.limits?.held ? 'text-[#089981]' : 'text-[#F23645]'}`}>
                            {r.limits
                              ? `${r.limits.held ? 'gehalten' : 'gerissen'} (${r.limits.worstDayPct === null ? '' : `Tag ${r.limits.worstDayPct.toFixed(1)}%, `}gesamt ${r.limits.worstTotalPct.toFixed(1)}%)`
                              : '–'}
                          </td>
                        )}
                      </>
                    ) : (
                      <td colSpan={METRICS.length + (limits ? 2 : 1)} className="px-2 py-1 text-[#F23645]">{r.error}</td>
                    )}
                    <td className="px-2 py-1 text-right whitespace-nowrap">
                      {r === currentRow && <span className="text-[9px] text-[#00E5FF] mr-2">BEIM START</span>}
                      {r.metrics && (sameInputs(r.inputs) ? (
                        <span className="text-[#089981]">AKTIV</span>
                      ) : (
                        <button
                          type="button"
                          disabled={isLive || running}
                          onClick={() => onApply(r.inputs)}
                          className="px-2 py-0.5 border border-[#089981]/60 text-[#089981] hover:bg-[#089981]/15 inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <Check className="w-3 h-3" /> ÜBERNEHMEN
                        </button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
};
