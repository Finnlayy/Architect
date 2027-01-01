import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  FileArchive,
  RotateCcw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import type {
  ImportBatchRecord,
  ImportCommitResult,
  ImportPreviewResult,
  PionexCsvFamily,
  WalletLedgerEvent,
} from '../../types/pionexWallet';

interface PionexCsvImportPanelProps {
  preview: ImportPreviewResult | null;
  batches: ImportBatchRecord[];
  events: WalletLedgerEvent[];
  busy: boolean;
  error: string | null;
  lastCommit: ImportCommitResult | null;
  onSelectFile: (file: File) => void;
  onCommit: (
    canonicalTradeSource: PionexCsvFamily | null,
    conflictResolutions: Record<string, 'KEEP_EXISTING' | 'IMPORT_AS_NEW'>
  ) => void;
  onCancelPreview: () => void;
  onRollbackBatch: (batchId: string) => void;
}

export const PionexCsvImportPanel: React.FC<PionexCsvImportPanelProps> = ({
  preview,
  batches,
  events,
  busy,
  error,
  lastCommit,
  onSelectFile,
  onCommit,
  onCancelPreview,
  onRollbackBatch,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [selectedTradeSource, setSelectedTradeSource] = useState<PionexCsvFamily | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, 'KEEP_EXISTING' | 'IMPORT_AS_NEW'>>({});

  useEffect(() => {
    if (preview) {
      setSelectedTradeSource(preview.recommendedCanonicalTradeSource);
      const defaults: Record<string, 'KEEP_EXISTING' | 'IMPORT_AS_NEW'> = {};
      for (const c of preview.conflicts) {
        defaults[c.conflictId] = 'KEEP_EXISTING';
      }
      setResolutions(defaults);
    } else {
      setSelectedTradeSource(null);
      setResolutions({});
    }
  }, [preview]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectFile(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-3 font-mono text-[11px]">
      {/* Upload Bar */}
      <div className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="text-[11px] font-bold uppercase text-[#E6EDF3] flex items-center gap-1.5">
            <FileArchive className="w-4 h-4 text-[#00E5FF]" />
            <span>Pionex CSV / ZIP Zwei-Phasen-Import (10 Export-Familien)</span>
          </div>
          <div className="text-[10px] text-[#8B95A5]">
            Max. 20 MiB Upload · 100 MiB entpackt · 20 Dateien · 100.000 Zeilen · UTC-Normalisierung · Exakte Dezimalarithmetik
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.zip"
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="px-3 py-1.5 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 border border-[#00E5FF] text-[#00E5FF] font-bold uppercase text-[10px] flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{busy ? 'PRÜFE DATEI...' : 'CSV ODER ZIP PRÜFEN (PHASE 1)'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2.5 bg-[#F23645]/15 border border-[#F23645] text-[#FCA5A5] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#F23645] shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {lastCommit && (
        <div className="p-2.5 bg-[#089981]/15 border border-[#089981] text-[#089981] flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>
            Batch {lastCommit.batch.batchId} atomar gebucht: {lastCommit.batch.committedEventCount}{' '}
            gebucht, {lastCommit.quarantinedEventCount} Quarantäne, {lastCommit.skippedDuplicateCount}{' '}
            Duplikate übersprungen, {lastCommit.excludedAlternativeSourceCount} alternative Trade-Quellen ausgeschlossen.
          </span>
        </div>
      )}

      {/* Phase 1 Preview & Conflict Review */}
      {preview && (
        <section className="bg-[#0C1017] border border-[#00E5FF]/60 p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-2">
            <div>
              <div className="text-xs font-bold uppercase text-[#00E5FF]">
                IMPORT-VORSCHAU · {preview.uploadFileName} · STATUS: {preview.status}
              </div>
              <div className="text-[10px] text-[#8B95A5] tabular-nums">
                Zeitraum UTC: {preview.minTimestampUtc ?? '—'} bis {preview.maxTimestampUtc ?? '—'} ·
                Zeilen: {preview.totalRows} · Neu: {preview.readyNewEventsCount} · Duplikate:{' '}
                {preview.duplicateSkipCount} · Quarantäne: {preview.quarantinedCount} · Fehler:{' '}
                {preview.errorCount}
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelPreview}
              className="px-2 py-1 border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3] text-[10px]"
            >
              VERWERFEN
            </button>
          </div>

          {preview.status === 'EMPTY_IMPORT' ? (
            <div className="p-2.5 bg-[#F59E0B]/10 border border-[#F59E0B]/50 text-[#FCD34D]">
              EMPTY_IMPORT: Der Export enthält 0 Datenzeilen. Der Zustand wurde nicht verändert.
            </div>
          ) : (
            <>
              {/* Canonical Trade Source Picker */}
              {preview.availableTradeSources.length > 1 && (
                <div className="p-2.5 bg-[#07090E] border border-[#1B2230] space-y-1.5">
                  <div className="text-[10px] font-bold uppercase text-[#F59E0B]">
                    Mehrere Trade-Quellen erkannt — genau eine kanonische Quelle wählen (verhindert Doppelzählung):
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {preview.availableTradeSources.map((src) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setSelectedTradeSource(src)}
                        className={`px-2 py-1 border text-[10px] font-bold ${
                          selectedTradeSource === src
                            ? 'bg-[#00E5FF]/20 border-[#00E5FF] text-[#00E5FF]'
                            : 'bg-[#0C1017] border-[#1B2230] text-[#8B95A5]'
                        }`}
                      >
                        {src}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Detected Files */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[10px] tabular-nums">
                  <thead className="text-[#8B95A5] border-b border-[#1B2230] uppercase">
                    <tr>
                      <th className="py-1">Datei</th>
                      <th className="py-1">Familie</th>
                      <th className="py-1 text-right">Zeilen</th>
                      <th className="py-1 text-right">Valide</th>
                      <th className="py-1 text-right">Quarantäne</th>
                      <th className="py-1 text-right">Fehler</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1B2230]/50">
                    {preview.files.map((f) => (
                      <tr key={f.fileName}>
                        <td className="py-1 text-[#E6EDF3]">{f.fileName}</td>
                        <td className="py-1 text-[#00E5FF]">{f.family}</td>
                        <td className="py-1 text-right">{f.rowCount}</td>
                        <td className="py-1 text-right text-[#089981]">{f.validRows}</td>
                        <td className="py-1 text-right text-[#F59E0B]">{f.quarantinedRows}</td>
                        <td className="py-1 text-right text-[#F23645]">{f.errorRows}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Ambiguous Duplicate Conflicts */}
              {preview.conflicts.length > 0 && (
                <div className="p-2.5 bg-[#F59E0B]/10 border border-[#F59E0B]/60 space-y-2">
                  <div className="text-[10px] font-bold uppercase text-[#F59E0B] flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>
                      {preview.conflicts.length} mehrdeutige Einträge erfordern eine explizite Entscheidung:
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {preview.conflicts.map((c) => (
                      <div
                        key={c.conflictId}
                        className="p-2 bg-[#07090E] border border-[#1B2230] flex flex-wrap items-center justify-between gap-2 text-[10px]"
                      >
                        <div>
                          <div className="text-[#E6EDF3] tabular-nums">
                            {c.incomingEvent.timestampUtc} · {c.incomingEvent.eventType} ·{' '}
                            {c.incomingEvent.amount} {c.incomingEvent.asset} ({c.incomingEvent.sourceFile})
                          </div>
                          <div className="text-[#F59E0B]">{c.reason}</div>
                        </div>
                        <div className="flex items-center gap-1">
                          {(['KEEP_EXISTING', 'IMPORT_AS_NEW'] as const).map((choice) => (
                            <button
                              key={choice}
                              type="button"
                              onClick={() =>
                                setResolutions((prev) => ({ ...prev, [c.conflictId]: choice }))
                              }
                              className={`px-2 py-0.5 border text-[9px] font-bold ${
                                resolutions[c.conflictId] === choice
                                  ? 'bg-[#00E5FF]/20 border-[#00E5FF] text-[#00E5FF]'
                                  : 'bg-[#0C1017] border-[#1B2230] text-[#8B95A5]'
                              }`}
                            >
                              {choice === 'KEEP_EXISTING' ? 'ÜBERSPRINGEN' : 'ALS NEU IMPORTIEREN'}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {preview.parseErrors.length > 0 && (
                <div className="p-2 bg-[#F23645]/10 border border-[#F23645]/50 text-[10px] text-[#FCA5A5] max-h-28 overflow-y-auto space-y-0.5">
                  {preview.parseErrors.slice(0, 10).map((errLine, idx) => (
                    <div key={idx}>{errLine}</div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onCommit(selectedTradeSource, resolutions)}
                  className="px-3 py-1.5 bg-[#089981] hover:bg-[#089981]/90 text-white font-bold uppercase text-[10px]"
                >
                  {busy ? 'BUCHE...' : 'PHASE 2: ATOMAR INS JOURNAL ÜBERNEHMEN'}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {/* Import Batches & Rollback */}
      <section className="bg-[#0C1017] border border-[#1B2230] p-3 space-y-2">
        <div className="text-[10px] font-bold uppercase text-[#8B95A5]">
          IMPORT-BATCHES ({batches.length})
        </div>
        {batches.length === 0 ? (
          <div className="text-[10px] text-[#8B95A5]">Noch keine CSV/ZIP-Batches importiert.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[10px] tabular-nums">
              <thead className="text-[#8B95A5] border-b border-[#1B2230] uppercase">
                <tr>
                  <th className="py-1">Batch-ID</th>
                  <th className="py-1">Datei</th>
                  <th className="py-1">Trade-Quelle</th>
                  <th className="py-1 text-right">Gebucht</th>
                  <th className="py-1 text-right">Quarantäne</th>
                  <th className="py-1">Status</th>
                  <th className="py-1 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B2230]/50">
                {batches.map((b) => (
                  <tr key={b.batchId}>
                    <td className="py-1 text-[#00E5FF]">{b.batchId}</td>
                    <td className="py-1 text-[#E6EDF3]">{b.uploadFileName}</td>
                    <td className="py-1 text-[#8B95A5]">{b.canonicalTradeSource ?? '—'}</td>
                    <td className="py-1 text-right text-[#089981]">{b.committedEventCount}</td>
                    <td className="py-1 text-right text-[#F59E0B]">{b.quarantinedEventCount}</td>
                    <td className="py-1">{b.status}</td>
                    <td className="py-1 text-right">
                      {b.status === 'COMMITTED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRollbackBatch(b.batchId)}
                          className="px-2 py-0.5 border border-[#F23645]/60 text-[#F23645] hover:bg-[#F23645]/15 text-[9px] font-bold inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>ROLLBACK</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Ledger Events Table */}
      <section className="bg-[#0C1017] border border-[#1B2230] p-3 space-y-2">
        <div className="text-[10px] font-bold uppercase text-[#8B95A5]">
          TRANSAKTIONSJOURNAL ({events.length} BUCHUNGEN · LETZTE 100 ANGEZEIGT)
        </div>
        {events.length === 0 ? (
          <div className="text-[10px] text-[#8B95A5]">Keine importierten Buchungen vorhanden.</div>
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left border-collapse text-[10px] tabular-nums">
              <thead className="text-[#8B95A5] border-b border-[#1B2230] uppercase sticky top-0 bg-[#0C1017]">
                <tr>
                  <th className="py-1">UTC-Zeit</th>
                  <th className="py-1">Familie</th>
                  <th className="py-1">Typ</th>
                  <th className="py-1 text-right">Betrag</th>
                  <th className="py-1">Gebühr</th>
                  <th className="py-1">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B2230]/50">
                {events.slice(-100).reverse().map((ev) => (
                  <tr key={ev.eventId}>
                    <td className="py-1 text-[#8B95A5]">{ev.timestampUtc}</td>
                    <td className="py-1 text-[#00E5FF]">{ev.sourceFamily}</td>
                    <td className="py-1 text-[#E6EDF3]">{ev.eventType}</td>
                    <td className="py-1 text-right font-bold text-[#E6EDF3]">
                      {ev.amount} {ev.asset}
                    </td>
                    <td className="py-1 text-[#8B95A5]">
                      {ev.feeAmount ? `${ev.feeAmount} ${ev.feeAsset ?? ''}` : '—'}
                    </td>
                    <td
                      className={`py-1 font-bold ${
                        ev.status === 'POSTED'
                          ? 'text-[#089981]'
                          : ev.status === 'QUARANTINED'
                            ? 'text-[#F59E0B]'
                            : 'text-[#8B95A5]'
                      }`}
                    >
                      {ev.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
