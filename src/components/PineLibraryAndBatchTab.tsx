import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  CheckCircle2,
  FolderOpen,
  Layers,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import type {
  OHLCVCandle,
  PineBatchJob,
  PineBatchRow,
  PineLibraryFile,
  StrategyDefinition,
} from '../types/terminal';
import {
  cancelPineBatchBacktest,
  deletePineLibraryFileRemote,
  fetchPineBatchJob,
  fetchPineLibraryFiles,
  readPineLibraryFileSource,
  startPineBatchBacktest,
  uploadPineLibraryFiles,
} from '../services/pineLibraryClient';
import { STATIC_BUNDLED_PINE_SCRIPTS } from '../services/staticPineRegistry';

interface PineLibraryAndBatchTabProps {
  activeStrategy: StrategyDefinition;
  strategies: StrategyDefinition[];
  customCsvCandles: OHLCVCandle[] | null;
  onOpenPineFile: (file: PineLibraryFile, source: string) => void;
  onImportFilesToStrategyList: (items: Array<{ file: PineLibraryFile; source: string }>) => Promise<void>;
}

type SortKey = 'netProfitUsd' | 'netReturnPct' | 'winRatePct' | 'profitFactor' | 'maxDrawdownPct' | 'sharpeRatio' | 'tradesCount';

export const PineLibraryAndBatchTab: React.FC<PineLibraryAndBatchTabProps> = ({
  activeStrategy,
  strategies,
  customCsvCandles,
  onOpenPineFile,
  onImportFilesToStrategyList,
}) => {
  const [directory, setDirectory] = useState<string>('strategies/pine');
  const [files, setFiles] = useState<PineLibraryFile[]>([]);
  const [scannedAt, setScannedAt] = useState<number | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [batchJob, setBatchJob] = useState<PineBatchJob | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('netProfitUsd');
  const [sortDesc, setSortDesc] = useState(true);

  const uploadInputRef = useRef<HTMLInputElement>(null);

  const linkedByPath = useMemo(() => {
    const map = new Map<string, StrategyDefinition>();
    for (const s of strategies) {
      if (s.pineFilePath) map.set(s.pineFilePath, s);
    }
    return map;
  }, [strategies]);

  const handleScanFolder = useCallback(async (showNotice = false) => {
    setIsScanning(true);
    setErrorMsg(null);
    try {
      const scan = await fetchPineLibraryFiles();
      setDirectory(scan.directory);
      setFiles(scan.files);
      setScannedAt(scan.scannedAt);
      setSelectedPaths((prev) => {
        const available = new Set(scan.files.map((f) => f.relativePath));
        const kept = prev.filter((p) => available.has(p));
        return kept.length > 0 ? kept : scan.files.map((f) => f.relativePath);
      });
      if (showNotice) {
        setNoticeMsg(`Ordner neu eingelesen: ${scan.files.length} .pine-Dateien gefunden.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Ordner konnte nicht eingelesen werden.');
    } finally {
      setIsScanning(false);
    }
  }, []);

  useEffect(() => {
    void handleScanFolder(false);
  }, [handleScanFolder]);

  // Poll active batch job progress
  useEffect(() => {
    if (!batchJob || batchJob.status !== 'RUNNING') return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const next = await fetchPineBatchJob(batchJob.id);
        if (active) setBatchJob(next);
      } catch {
        // Ignore transient polling hiccup
      }
    }, 900);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [batchJob?.id, batchJob?.status]);

  const processUploadFileList = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList).filter((f) => /\.(pine|txt)$/i.test(f.name));
    if (arr.length === 0) {
      setErrorMsg('Bitte nur .pine- oder .txt-Skriptdateien auswählen.');
      return;
    }
    setIsUploading(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const payloads = await Promise.all(
        arr.map(async (f) => ({
          fileName: f.name,
          content: await f.text(),
        }))
      );
      const { saved, library } = await uploadPineLibraryFiles(payloads);
      setDirectory(library.directory);
      setFiles(library.files);
      setScannedAt(library.scannedAt);
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...saved.map((s) => s.relativePath)])));

      // Directly sync uploaded scripts into the Strategy Library too
      const importedItems = saved.map((file, idx) => ({
        file,
        source: payloads[idx].content,
      }));
      await onImportFilesToStrategyList(importedItems);

      // Single file upload: also open & test immediately
      if (importedItems.length === 1) {
        onOpenPineFile(importedItems[0].file, importedItems[0].source);
        setNoticeMsg(`"${importedItems[0].file.fileName}" hochgeladen, gespeichert und im Chart gestartet.`);
      } else {
        setNoticeMsg(`${saved.length} .pine-Dateien hochgeladen und in die Strategie-Liste übernommen.`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Upload fehlgeschlagen.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleOpenSingleFile = async (relativePath: string) => {
    setErrorMsg(null);
    try {
      const loaded = await readPineLibraryFileSource(relativePath);
      onOpenPineFile(loaded.file, loaded.source);
      setNoticeMsg(`"${loaded.file.fileName}" geladen und Backtest gestartet.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Datei konnte nicht geladen werden.');
    }
  };

  const handleImportSelectedToLibrary = async (pathsToImport?: string[]) => {
    const targets = pathsToImport && pathsToImport.length > 0 ? pathsToImport : selectedPaths;
    if (targets.length === 0) {
      setErrorMsg('Bitte mindestens eine .pine-Datei auswählen.');
      return;
    }
    setIsImporting(true);
    setErrorMsg(null);
    try {
      const loaded = await Promise.all(targets.map((p) => readPineLibraryFileSource(p)));
      await onImportFilesToStrategyList(loaded);
      setNoticeMsg(`${loaded.length} .pine-Skript(e) in die Strategie-Bibliothek synchronisiert.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Import in die Strategie-Bibliothek fehlgeschlagen.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleDeleteFile = async (relativePath: string) => {
    setErrorMsg(null);
    try {
      const nextLib = await deletePineLibraryFileRemote(relativePath);
      setFiles(nextLib.files);
      setScannedAt(nextLib.scannedAt);
      setSelectedPaths((prev) => prev.filter((p) => p !== relativePath));
      setNoticeMsg(`"${relativePath}" aus dem .pine-Ordner entfernt.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Löschen fehlgeschlagen.');
    }
  };

  const handleStartBatch = async () => {
    const targets = selectedPaths.length > 0 ? selectedPaths : files.map((f) => f.relativePath);
    if (targets.length === 0) {
      setErrorMsg('Keine .pine-Dateien für den Batch-Backtest ausgewählt.');
      return;
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const job = await startPineBatchBacktest(activeStrategy, targets, customCsvCandles);
      setBatchJob(job);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Batch-Backtest konnte nicht gestartet werden.');
    }
  };

  const handleCancelBatch = async () => {
    if (!batchJob) return;
    try {
      const cancelled = await cancelPineBatchBacktest(batchJob.id);
      setBatchJob(cancelled);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Abbruch fehlgeschlagen.');
    }
  };

  const toggleSelect = (relPath: string) => {
    setSelectedPaths((prev) =>
      prev.includes(relPath) ? prev.filter((p) => p !== relPath) : [...prev, relPath]
    );
  };

  const allSelected = files.length > 0 && selectedPaths.length === files.length;
  const toggleSelectAll = () => {
    setSelectedPaths(allSelected ? [] : files.map((f) => f.relativePath));
  };

  const sortedBatchRows = useMemo<PineBatchRow[]>(() => {
    const list = [...(batchJob?.rows || [])];
    const metricVal = (row: PineBatchRow, key: SortKey): number => {
      if (row.status !== 'OK') return -Infinity;
      if (key === 'tradesCount') return row.tradesCount;
      const m = row.metrics;
      if (!m) return -Infinity;
      return Number(m[key] ?? -Infinity);
    };
    list.sort((a, b) => {
      const va = metricVal(a, sortKey);
      const vb = metricVal(b, sortKey);
      return sortDesc ? vb - va : va - vb;
    });
    return list;
  }, [batchJob?.rows, sortKey, sortDesc]);

  const handleToggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDesc((d) => !d);
    else {
      setSortKey(key);
      setSortDesc(key !== 'maxDrawdownPct');
    }
  };

  const isBatchRunning = batchJob?.status === 'RUNNING';

  return (
    <div className="flex-1 grid grid-cols-1 xl:grid-cols-12 min-h-0 bg-[#07090E] font-mono text-xs">
      {/* LEFT: Managed .pine Folder Library & Multi-Upload */}
      <div
        className={`xl:col-span-5 flex flex-col border-r border-[#1B2230] min-h-0 ${
          isDraggingOver ? 'ring-1 ring-inset ring-[#00E5FF] bg-[#00E5FF]/5' : ''
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={() => setIsDraggingOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingOver(false);
          if (e.dataTransfer.files?.length) {
            void processUploadFileList(e.dataTransfer.files);
          }
        }}
      >
        <div className="p-2.5 border-b border-[#1B2230] bg-[#0C1017] space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <FolderOpen className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#E6EDF3] truncate">
                .PINE ORDNER-BIBLIOTHEK ({files.length})
              </span>
            </div>
            <span className="text-[9px] text-[#8B95A5] truncate" title={directory}>
              {directory}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => void handleScanFolder(true)}
              disabled={isScanning}
              className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[#00E5FF] text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3 h-3 ${isScanning ? 'animate-spin' : ''}`} />
              <span>Ordner neu einlesen</span>
            </button>

            <button
              type="button"
              onClick={() => uploadInputRef.current?.click()}
              disabled={isUploading}
              className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#A855F7] text-[#A855F7] text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Upload className="w-3 h-3" />
              <span>{isUploading ? 'Lädt hoch...' : 'Mehrere .pine hochladen'}</span>
            </button>
            <input
              ref={uploadInputRef}
              type="file"
              accept=".pine,.txt"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void processUploadFileList(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => void handleImportSelectedToLibrary()}
              disabled={isImporting || selectedPaths.length === 0}
              className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#089981] text-[#089981] text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <Layers className="w-3 h-3" />
              <span>In Strategie-Liste ({selectedPaths.length})</span>
            </button>
          </div>

          {(errorMsg || noticeMsg) && (
            <div
              className={`px-2 py-1 border text-[10px] flex items-center gap-1.5 ${
                errorMsg
                  ? 'bg-[#F23645]/10 border-[#F23645]/50 text-[#F23645]'
                  : 'bg-[#089981]/10 border-[#089981]/50 text-[#089981]'
              }`}
            >
              {errorMsg ? (
                <AlertTriangle className="w-3 h-3 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3 h-3 shrink-0" />
              )}
              <span className="truncate">{errorMsg || noticeMsg}</span>
            </div>
          )}
        </div>

        {/* File list */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {files.length === 0 ? (
            <div className="p-5 border border-dashed border-[#263042] text-center space-y-1.5 text-[11px] text-[#8B95A5]">
              <div>Noch keine `.pine`-Dateien im Ordner `{directory}`.</div>
              <div className="text-[10px] text-[#64748B]">
                Ziehe `.pine`-Dateien per Drag &amp; Drop hierher oder klicke auf „Mehrere .pine hochladen“.
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between px-1.5 pb-1 text-[9.5px] text-[#8B95A5] border-b border-[#1B2230]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="accent-[#00E5FF]"
                  />
                  <span>Alle auswählen ({selectedPaths.length}/{files.length})</span>
                </label>
                {scannedAt && (
                  <span>
                    Stand:{' '}
                    {new Date(scannedAt).toLocaleTimeString('de-DE', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                )}
              </div>

              {files.map((file) => {
                const isChecked = selectedPaths.includes(file.relativePath);
                const linked = linkedByPath.get(file.relativePath);
                const syncStatus: 'NEU' | 'AKTUELL' | 'GEÄNDERT' = !linked
                  ? 'NEU'
                  : linked.pineFileHash === file.hash
                    ? 'AKTUELL'
                    : 'GEÄNDERT';
                const isActiveFile = activeStrategy.pineFilePath === file.relativePath;

                return (
                  <div
                    key={file.relativePath}
                    className={`p-2 border transition-colors ${
                      isActiveFile
                        ? 'bg-[#A855F7]/12 border-[#A855F7]/60'
                        : 'bg-[#0C1017] border-[#1B2230] hover:border-[#2A3548]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(file.relativePath)}
                          className="mt-0.5 accent-[#00E5FF] shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-[#E6EDF3] truncate">{file.title}</span>
                            <span
                              className={`px-1 py-0.2 text-[8.5px] font-bold border uppercase ${
                                file.kind === 'strategy'
                                  ? 'border-[#A855F7]/60 text-[#A855F7] bg-[#A855F7]/10'
                                  : file.kind === 'indicator'
                                    ? 'border-[#00E5FF]/60 text-[#00E5FF] bg-[#00E5FF]/10'
                                    : 'border-[#566173] text-[#8B95A5]'
                              }`}
                            >
                              {file.kind}
                            </span>
                            {file.pineVersion && (
                              <span className="text-[8.5px] text-[#8B95A5]">v{file.pineVersion}</span>
                            )}
                            <span
                              className={`px-1 text-[8.5px] border ${
                                syncStatus === 'AKTUELL'
                                  ? 'border-[#089981]/50 text-[#089981]'
                                  : syncStatus === 'GEÄNDERT'
                                    ? 'border-[#F59E0B]/60 text-[#F59E0B] bg-[#F59E0B]/10'
                                    : 'border-[#263042] text-[#8B95A5]'
                              }`}
                            >
                              {syncStatus}
                            </span>
                          </div>
                          <div className="text-[9.5px] text-[#64748B] truncate mt-0.5 tabular-nums">
                            {file.relativePath} · {(file.sizeBytes / 1024).toFixed(1)} KB · {file.inputCount} Inputs
                          </div>
                        </div>
                      </label>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleOpenSingleFile(file.relativePath)}
                          className="px-1.5 py-0.5 bg-[#07090E] border border-[#00E5FF]/50 hover:bg-[#00E5FF]/15 text-[#00E5FF] text-[9.5px] font-bold cursor-pointer"
                          title="Skript direkt im Chart laden und backtesten"
                        >
                          Laden &amp; Testen
                        </button>
                        {syncStatus === 'GEÄNDERT' && (
                          <button
                            type="button"
                            onClick={() => void handleImportSelectedToLibrary([file.relativePath])}
                            className="px-1.5 py-0.5 bg-[#F59E0B]/15 border border-[#F59E0B]/60 text-[#F59E0B] text-[9.5px] font-bold cursor-pointer"
                            title="Geänderte Datei in verknüpfte Strategie übernehmen"
                          >
                            Sync
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteFile(file.relativePath)}
                          className="p-1 text-[#64748B] hover:text-[#F23645] cursor-pointer"
                          aria-label={`${file.fileName} löschen`}
                          title="Datei aus Ordner entfernen"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {/* Static ES-Import reference strip */}
          <div className="pt-2 mt-2 border-t border-[#1B2230] text-[9.5px] text-[#64748B] flex items-center justify-between gap-2 flex-wrap">
            <span>
              Statischer ES-Import aktiv ({STATIC_BUNDLED_PINE_SCRIPTS.length} gebündelte `.pine`-Referenzen)
            </span>
            <span>Drag &amp; Drop unterstützt</span>
          </div>
        </div>
      </div>

      {/* RIGHT: Batch Backtest Runner & Sortable Comparison Leaderboard */}
      <div className="xl:col-span-7 flex flex-col min-h-0">
        <div className="p-2.5 border-b border-[#1B2230] bg-[#0C1017] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#E6EDF3]">
              BATCH-BACKTEST &amp; VERGLEICHS-RANKING ({activeStrategy.symbol} · {activeStrategy.timeframe})
            </div>
            <div className="text-[9.5px] text-[#8B95A5]">
              `strategy()` über PineTS-Broker-Emulator · `indicator()`-Signale über OMEGA Fill-/SL-TP-Engine
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isBatchRunning ? (
              <button
                type="button"
                onClick={() => void handleCancelBatch()}
                className="px-2.5 py-1 bg-[#F23645]/15 border border-[#F23645] text-[#F23645] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>Abbrechen</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStartBatch()}
                disabled={files.length === 0}
                className="px-2.5 py-1 bg-[#089981] hover:bg-[#089981]/90 text-[#07090E] text-[10px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Play className="w-3 h-3" />
                <span>
                  Batch starten ({selectedPaths.length > 0 ? selectedPaths.length : files.length})
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Batch progress bar */}
        {batchJob && (
          <div className="px-3 py-1.5 border-b border-[#1B2230] bg-[#090D14] space-y-1 shrink-0 tabular-nums">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-[#E6EDF3]">
                Status:{' '}
                <strong
                  className={
                    batchJob.status === 'DONE'
                      ? 'text-[#089981]'
                      : batchJob.status === 'RUNNING'
                        ? 'text-[#00E5FF]'
                        : 'text-[#F59E0B]'
                  }
                >
                  {batchJob.status}
                </strong>
                {batchJob.currentFile ? ` · Läuft: ${batchJob.currentFile}` : ''}
              </span>
              <span className="text-[#8B95A5]">
                {batchJob.done} / {batchJob.total} Skripte · {batchJob.candles.count} Kerzen
              </span>
            </div>
            <div className="w-full h-1.5 bg-[#1B2230] overflow-hidden">
              <div
                className="h-full bg-[#00E5FF] transition-all duration-200"
                style={{
                  width: `${batchJob.total > 0 ? Math.round((batchJob.done / batchJob.total) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Comparison Leaderboard */}
        <div className="flex-1 overflow-auto">
          {!batchJob || sortedBatchRows.length === 0 ? (
            <div className="p-8 text-center text-[11px] text-[#8B95A5] space-y-1">
              <div>Starte einen Batch-Backtest, um alle ausgewählten `.pine`-Skripte direkt zu vergleichen.</div>
              <div className="text-[10px] text-[#64748B]">
                Echte Marktdaten werden einmalig geladen und für jedes Skript isoliert ausgewertet.
              </div>
            </div>
          ) : (
            <table className="w-full text-left border-collapse tabular-nums text-[10.5px]">
              <thead className="sticky top-0 bg-[#07090E] border-b border-[#1B2230] text-[9px] text-[#8B95A5] uppercase">
                <tr>
                  <th className="py-1.5 px-2">#</th>
                  <th className="py-1.5 px-2">SKRIPT / ENGINE</th>
                  {(
                    [
                      ['tradesCount', 'TRADES'],
                      ['winRatePct', 'WIN %'],
                      ['profitFactor', 'PF'],
                      ['maxDrawdownPct', 'MAX DD'],
                      ['sharpeRatio', 'SHARPE'],
                      ['netProfitUsd', 'NET PNL'],
                    ] as Array<[SortKey, string]>
                  ).map(([key, label]) => (
                    <th key={key} className="py-1.5 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleSort(key)}
                        className={`inline-flex items-center gap-0.5 cursor-pointer hover:text-[#00E5FF] ${
                          sortKey === key ? 'text-[#00E5FF]' : ''
                        }`}
                      >
                        <span>{label}</span>
                        <ArrowUpDown className="w-2.5 h-2.5" />
                      </button>
                    </th>
                  ))}
                  <th className="py-1.5 px-2 text-right">AKTION</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B2230]/50">
                {sortedBatchRows.map((row, idx) => {
                  const m = row.metrics;
                  const isWin = (m?.netProfitUsd ?? 0) >= 0;
                  return (
                    <tr
                      key={row.relativePath}
                      className="hover:bg-[#131924] transition-colors"
                    >
                      <td className="py-1.5 px-2 text-[#8B95A5]">{idx + 1}</td>
                      <td className="py-1.5 px-2">
                        <div className="font-bold text-[#E6EDF3] truncate max-w-[200px]" title={row.title}>
                          {row.title}
                        </div>
                        <div className="flex items-center gap-1.5 text-[9px] text-[#8B95A5]">
                          <span>{row.fileName}</span>
                          <span>·</span>
                          <span
                            className={
                              row.executionMode === 'INDICATOR_SIGNAL_ENGINE'
                                ? 'text-[#00E5FF]'
                                : 'text-[#A855F7]'
                            }
                          >
                            {row.executionMode === 'INDICATOR_SIGNAL_ENGINE'
                              ? 'Signal-Engine'
                              : 'PineTS Broker'}
                          </span>
                          <span>· {(row.durationMs / 1000).toFixed(1)}s</span>
                        </div>
                      </td>
                      {row.status === 'ERROR' ? (
                        <td colSpan={6} className="py-1.5 px-2 text-[#F23645] text-[10px]">
                          Fehler: {row.error}
                        </td>
                      ) : (
                        <>
                          <td className="py-1.5 px-2 text-right">{row.tradesCount}</td>
                          <td className="py-1.5 px-2 text-right">{(m?.winRatePct ?? 0).toFixed(1)}%</td>
                          <td className="py-1.5 px-2 text-right">{(m?.profitFactor ?? 0).toFixed(2)}</td>
                          <td className="py-1.5 px-2 text-right text-[#F23645]">
                            -{(m?.maxDrawdownPct ?? 0).toFixed(2)}%
                          </td>
                          <td className="py-1.5 px-2 text-right">{(m?.sharpeRatio ?? 0).toFixed(2)}</td>
                          <td
                            className={`py-1.5 px-2 text-right font-bold ${
                              isWin ? 'text-[#10B981]' : 'text-[#F23645]'
                            }`}
                          >
                            {isWin ? '+' : '-'}${Math.abs(m?.netProfitUsd ?? 0).toFixed(2)}{' '}
                            <span className="text-[9px] font-normal">
                              ({(m?.netReturnPct ?? 0) >= 0 ? '+' : ''}
                              {(m?.netReturnPct ?? 0).toFixed(1)}%)
                            </span>
                          </td>
                        </>
                      )}
                      <td className="py-1.5 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleOpenSingleFile(row.relativePath)}
                          className="px-1.5 py-0.5 bg-[#07090E] border border-[#263042] hover:border-[#00E5FF] text-[#00E5FF] text-[9.5px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Im Chart</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
