import React, { useRef, useState } from 'react';
import { Play, Square, Download, Upload, ShieldCheck, AlertTriangle } from 'lucide-react';
import type {
  ExperimentManifest,
  ParameterGolfBudget,
  ParameterGolfEntry,
  ParameterGolfTrack,
} from '../../types/optimizerContracts';
import {
  areManifestsLeaderboardCompatible,
  exportExperimentManifestCsv,
  exportExperimentManifestJson,
  importExperimentManifestJson,
} from '../../engine/optimizer/parameterGolf';

interface Props {
  track: ParameterGolfTrack;
  onChangeTrack: (t: ParameterGolfTrack) => void;
  budget: ParameterGolfBudget;
  onChangeBudget: (b: ParameterGolfBudget) => void;
  running: boolean;
  progressText: string;
  progressPct: number;
  liveRealEvals: number;
  liveCacheHits: number;
  onStartGolf: () => void;
  onStopGolf: () => void;
  activeManifest: ExperimentManifest | null;
  importedManifests: ExperimentManifest[];
  onImportManifest: (m: ExperimentManifest) => void;
  onFreezeAndValidateEntry: (entry: ParameterGolfEntry) => void;
}

function downloadTextFile(fileName: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export const ParameterGolfPanel: React.FC<Props> = ({
  track,
  onChangeTrack,
  budget,
  onChangeBudget,
  running,
  progressText,
  progressPct,
  liveRealEvals,
  liveCacheHits,
  onStartGolf,
  onStopGolf,
  activeManifest,
  importedManifests,
  onImportManifest,
  onFreezeAndValidateEntry,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = importExperimentManifestJson(txt);
      onImportManifest(parsed);
    } catch (err: any) {
      setImportError(err?.message || 'Manifest-Import fehlgeschlagen.');
    } finally {
      e.target.value = '';
    }
  };

  const compatibleImported = activeManifest
    ? importedManifests.filter((m) => areManifestsLeaderboardCompatible(activeManifest, m))
    : [];
  const incompatibleImportedCount = activeManifest
    ? importedManifests.length - compatibleImported.length
    : importedManifests.length;

  return (
    <div className="space-y-4 border border-[#1B2230] bg-[#0C1017] p-4 text-xs text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2230] pb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            Parameter-Golf-Lab (TypeScript · 80% Entwicklungsdaten · Holdout versiegelt)
          </h3>
          <p className="text-[11px] text-slate-400">
            Budgetierte, reproduzierbare Einreichungen mit festen Seeds ({budget.seeds.join(', ')}), gleicher Algorithmus-Zuteilung und tatsächlicher Parameter-Komplexitätszählung.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-[#07090E] p-0.5 border border-[#1B2230]">
            {(
              [
                ['COMPACT_3', 'COMPACT_3 (≤ 3 Abw.)'],
                ['STANDARD_6', 'STANDARD_6 (≤ 6 Abw.)'],
              ] as const
            ).map(([tId, label]) => (
              <button
                key={tId}
                type="button"
                disabled={running}
                onClick={() => onChangeTrack(tId)}
                className={`px-2.5 py-1 text-[11px] whitespace-nowrap shrink-0 ${
                  track === tId
                    ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {!running ? (
            <button
              type="button"
              onClick={onStartGolf}
              className="inline-flex items-center gap-1.5 border border-[#089981]/50 bg-[#089981]/15 px-3 py-1.5 font-medium text-[#089981] hover:bg-[#089981]/25 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Golf-Lauf starten</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStopGolf}
              className="inline-flex items-center gap-1.5 border border-[#F23645]/60 bg-[#F23645]/15 px-3 py-1.5 font-medium text-[#F23645] hover:bg-[#F23645]/25 whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Sofort stoppen (INCOMPLETE)</span>
            </button>
          )}
        </div>
      </div>

      {/* Budget Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
        <label className="space-y-1">
          <span className="block font-sans text-[11px] text-slate-400">Globalbudget (Evals)</span>
          <input
            type="number"
            min="40"
            max="10000"
            step="50"
            disabled={running}
            value={budget.maxRealEvaluations}
            onChange={(e) =>
              onChangeBudget({ ...budget, maxRealEvaluations: Math.max(40, Number(e.target.value) || 2000) })
            }
            className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
          />
        </label>
        <label className="space-y-1">
          <span className="block font-sans text-[11px] text-slate-400">Zeitlimit (Sek.)</span>
          <input
            type="number"
            min="10"
            max="1800"
            step="10"
            disabled={running}
            value={budget.maxWallClockSec}
            onChange={(e) =>
              onChangeBudget({ ...budget, maxWallClockSec: Math.max(10, Number(e.target.value) || 300) })
            }
            className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
          />
        </label>
        <label className="space-y-1">
          <span className="block font-sans text-[11px] text-slate-400">Evals je Algo & Seed</span>
          <input
            type="number"
            min="5"
            max="500"
            step="5"
            disabled={running}
            value={budget.perAlgoSearchBudget}
            onChange={(e) =>
              onChangeBudget({ ...budget, perAlgoSearchBudget: Math.max(5, Number(e.target.value) || 120) })
            }
            className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
          />
        </label>
        <label className="space-y-1">
          <span className="block font-sans text-[11px] text-slate-400">Reserviert Validierung</span>
          <input
            type="number"
            min="15"
            max="1000"
            step="10"
            disabled={running}
            value={budget.reservedValidationEvals}
            onChange={(e) =>
              onChangeBudget({ ...budget, reservedValidationEvals: Math.max(15, Number(e.target.value) || 200) })
            }
            className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
          />
        </label>
        <div className="border border-[#1B2230] bg-[#07090E] px-2.5 py-1.5 flex flex-col justify-center">
          <span className="font-sans text-[10px] text-slate-400">Ausgeführt / Cache-Hits</span>
          <span className="text-slate-100">
            {running ? liveRealEvals : activeManifest?.totalRealEvaluations ?? 0} /{' '}
            {running ? liveCacheHits : activeManifest?.totalCacheHits ?? 0}
          </span>
        </div>
      </div>

      {running && (
        <div className="space-y-1 border border-[#00E5FF]/30 bg-[#07090E] px-3 py-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#00E5FF]">{progressText || 'Lauf aktiv...'}</span>
            <span className="font-mono tabular-nums text-slate-300">{progressPct}%</span>
          </div>
          <div className="h-1.5 w-full bg-[#1B2230]">
            <div className="h-full bg-[#00E5FF] transition-all" style={{ width: `${Math.min(100, progressPct)}%` }} />
          </div>
        </div>
      )}

      {/* Manifest Import/Export Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1B2230] pt-3">
        <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono tabular-nums">
          {activeManifest ? (
            <>
              <span
                className={
                  activeManifest.status === 'COMPLETED' ? 'text-[#089981] font-semibold' : 'text-[#F59E0B] font-semibold'
                }
              >
                {activeManifest.status}
              </span>
              <span>·</span>
              <span>Manifest {activeManifest.manifestId.slice(0, 12)}</span>
              <span>·</span>
              <span>
                Dev {activeManifest.devBarsCount} Bars / Holdout {activeManifest.holdoutBarsCount} Bars (versiegelt)
              </span>
              {activeManifest.incompleteReason && (
                <>
                  <span>·</span>
                  <span className="text-[#F59E0B] font-sans">{activeManifest.incompleteReason}</span>
                </>
              )}
            </>
          ) : (
            <span className="font-sans">Noch kein Experiment-Manifest im aktuellen Lauf.</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 border border-[#1B2230] bg-[#07090E] px-2.5 py-1 text-[11px] text-slate-200 hover:border-[#00E5FF]/40 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Manifest JSON laden</span>
          </button>
          {activeManifest && (
            <>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${activeManifest.manifestId}.json`,
                    exportExperimentManifestJson(activeManifest),
                    'application/json'
                  )
                }
                className="inline-flex items-center gap-1 border border-[#1B2230] bg-[#07090E] px-2.5 py-1 text-[11px] text-slate-200 hover:border-[#00E5FF]/40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>JSON</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `${activeManifest.manifestId}.csv`,
                    exportExperimentManifestCsv(activeManifest),
                    'text/csv'
                  )
                }
                className="inline-flex items-center gap-1 border border-[#1B2230] bg-[#07090E] px-2.5 py-1 text-[11px] text-slate-200 hover:border-[#00E5FF]/40 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </>
          )}
        </div>
      </div>

      {importError && (
        <div className="border border-[#F23645]/40 bg-[#F23645]/10 px-3 py-1.5 text-[11px] text-[#F23645]">
          {importError}
        </div>
      )}

      {incompatibleImportedCount > 0 && (
        <div className="flex items-center gap-2 border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-[11px] text-[#F59E0B]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {incompatibleImportedCount} importierte Manifeste haben abweichende Daten-, Kosten-, Track- oder Budget-Hashes und bleiben strikt aus dieser Rangliste getrennt.
          </span>
        </div>
      )}

      {/* Development Leaderboard Table */}
      {activeManifest && activeManifest.entries.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
            <thead>
              <tr className="border-b border-[#1B2230] text-slate-400 font-sans">
                <th className="py-1.5 pr-2">#</th>
                <th className="py-1.5 pr-2">Algo / Seed</th>
                <th className="py-1.5 pr-2">Status</th>
                <th className="py-1.5 pr-2">Dev-WF</th>
                <th className="py-1.5 pr-2 text-right">Zielmetrik</th>
                <th className="py-1.5 pr-2 text-right">Diag. Sharpe</th>
                <th className="py-1.5 pr-2 text-right">Netto %</th>
                <th className="py-1.5 pr-2 text-right">Trades (Reg.)</th>
                <th className="py-1.5 pr-2 text-right">Abw.</th>
                <th className="py-1.5 pr-2 text-right">Evals</th>
                <th className="py-1.5 text-right">Finaler Holdout</th>
              </tr>
            </thead>
            <tbody>
              {activeManifest.entries.map((entry, idx) => (
                <tr key={entry.entryId} className="border-b border-[#1B2230]/60 hover:bg-[#131924]">
                  <td className="py-1.5 pr-2 text-slate-400">{idx + 1}</td>
                  <td className="py-1.5 pr-2 text-slate-100">
                    {entry.algorithm} · S{entry.seed}
                  </td>
                  <td className="py-1.5 pr-2">
                    <span
                      className={
                        entry.devScore.feasible ? 'text-[#089981]' : 'text-[#F23645]'
                      }
                    >
                      {entry.devScore.feasible ? 'DEVELOPMENT_ONLY' : 'INFEASIBLE'}
                    </span>
                  </td>
                  <td className="py-1.5 pr-2">
                    <span className={entry.devWfPassed ? 'text-[#089981]' : 'text-[#F59E0B]'}>
                      {entry.devWfPctValidExact.toFixed(1)}% ({entry.devWfAvgOosSharpeExact.toFixed(2)})
                    </span>
                  </td>
                  <td className="py-1.5 pr-2 text-right text-slate-100">
                    {Number.isFinite(entry.devScore.objectiveScore)
                      ? entry.devScore.objectiveScore.toFixed(3)
                      : 'NaN'}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-slate-300">
                    {Number.isFinite(entry.devScore.diagnosticSharpe)
                      ? entry.devScore.diagnosticSharpe.toFixed(3)
                      : 'NaN'}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-slate-300">
                    {Number.isFinite(entry.devScore.netReturnPct)
                      ? `${entry.devScore.netReturnPct.toFixed(2)}%`
                      : 'NaN'}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-slate-300">
                    {entry.devScore.regularTrades}/{entry.devScore.minTradesRequired}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-slate-200">
                    {entry.candidate.deviationCount}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-slate-400">
                    {entry.realEvaluationsUsed}
                  </td>
                  <td className="py-1.5 text-right font-sans">
                    <button
                      type="button"
                      onClick={() => onFreezeAndValidateEntry(entry)}
                      className="inline-flex items-center gap-1 border border-[#00E5FF]/40 bg-[#00E5FF]/10 px-2 py-0.5 text-[11px] text-[#00E5FF] hover:bg-[#00E5FF]/20 whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>Einfrieren & Prüfen</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
