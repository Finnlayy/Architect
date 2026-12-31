import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DataProviderId,
  DataSourceQuality,
  OHLCVCandle,
  OptimizerAlgoResult,
  OptimizerAlgorithmId,
  OptimizerBenchmarkConfig,
  OptimizerBenchmarkReport,
  OptimizerParamKey,
  OptimizerParamSpaceBound,
  PineInputMeta,
  PineInputValue,
  SlTpHeatmapCell,
  StrategyDefinition,
  WalkForwardAiAuditResponse,
} from '../types/terminal';
import {
  applyOptimizerParamsToStrategy,
  DEFAULT_OPTIMIZER_BOUNDS,
  generatePineScriptV6Strict,
  parseCsvOhlcvCandles,
} from '../engine/quantStrategyEngine';
import {
  fetchOhlcvCascade,
  requestWalkForwardAiAudit,
} from '../services/terminalClient';
import type {
  OptimizerWorkerIncoming,
  OptimizerWorkerOutgoing,
} from '../workers/strategyOptimizer.worker';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  Cpu,
  FileSpreadsheet,
  Play,
  Radio,
  Shield,
  Sliders,
  Sparkles,
  Square,
  Trophy,
  X,
} from 'lucide-react';

import { PineOptimizerPanel } from './PineOptimizerPanel';
import { applyCostConfigToStrategy } from '../engine/backtest/costLedger';
import { OptimizerHardeningControls } from '../features/optimizer-lab/OptimizerHardeningControls';
import { ParameterGolfPanel } from '../features/optimizer-lab/ParameterGolfPanel';
import { HoldoutApplyGateModal } from '../features/optimizer-lab/HoldoutApplyGateModal';
import { useHardenedOptimizerLab } from '../features/optimizer-lab/useHardenedOptimizerLab';

interface OptimizerBenchmarkWindowProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenBacktestStudio: () => void;
  onOpenPropFirm?: () => void;
  onOpenStream?: () => void;
  activeStrategy: StrategyDefinition;
  candles: OHLCVCandle[];
  activeProvider: DataProviderId;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  customCsvCandles: { fileName: string; candles: OHLCVCandle[] } | null;
  onSetCustomCsvCandles: (payload: { fileName: string; candles: OHLCVCandle[] } | null) => void;
  onApplyOptimizedStrategy: (
    updatedStrategy: StrategyDefinition,
    generatedPineV6: string,
    noticeMsg: string
  ) => void;
  /** Inputs of the loaded Pine script, as the last backtest reported them. */
  pineInputs?: PineInputMeta[];
  isPineLive: boolean;
  onApplyPineInputs: (inputs: Record<string, PineInputValue>) => void;
}

const ALGO_COLORS: Record<OptimizerAlgorithmId, string> = {
  ESG: '#00E5FF',
  GA: '#089981',
  SA: '#F59E0B',
  PSO: '#F97316',
  BO: '#A855F7',
};

const ALGO_ORDER: OptimizerAlgorithmId[] = ['ESG', 'GA', 'SA', 'PSO', 'BO'];

function interpolateHeatmapColor(norm: number): string {
  // 0.0 -> Crimson #F23645, 0.5 -> Slate Amber #475569 / #F59E0B, 1.0 -> Emerald #089981
  const t = Math.max(0, Math.min(1, norm));
  if (t < 0.5) {
    const u = t * 2;
    const r = Math.round(242 + (245 - 242) * u);
    const g = Math.round(54 + (158 - 54) * u);
    const b = Math.round(69 + (11 - 69) * u);
    return `rgb(${r}, ${g}, ${b})`;
  }
  const u = (t - 0.5) * 2;
  const r = Math.round(245 + (8 - 245) * u);
  const g = Math.round(158 + (153 - 158) * u);
  const b = Math.round(11 + (129 - 11) * u);
  return `rgb(${r}, ${g}, ${b})`;
}

export const OptimizerBenchmarkWindow: React.FC<OptimizerBenchmarkWindowProps> = ({
  isOpen,
  onClose,
  onOpenBacktestStudio,
  onOpenPropFirm,
  onOpenStream,
  activeStrategy,
  candles,
  activeProvider,
  dataSource,
  isSynthetic = false,
  customCsvCandles,
  onSetCustomCsvCandles,
  onApplyOptimizedStrategy,
  pineInputs,
  isPineLive,
  onApplyPineInputs,
}) => {
  const propDataSource: DataSourceQuality = dataSource || 'LIVE';
  const [nEvals, setNEvals] = useState<number>(500);
  const [nWfWindows, setNWfWindows] = useState<number>(4);
  const [fitnessMetric, setFitnessMetric] = useState<'SHARPE' | 'PER'>('SHARPE');
  const [bounds, setBounds] = useState<OptimizerParamSpaceBound[]>(() =>
    DEFAULT_OPTIMIZER_BOUNDS.map((b) => ({ ...b }))
  );
  const [showBoundsEditor, setShowBoundsEditor] = useState<boolean>(false);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [progressStage, setProgressStage] = useState<string>('BEREIT');
  const [liveCompletedAlgos, setLiveCompletedAlgos] = useState<OptimizerAlgoResult[]>([]);
  const [report, setReport] = useState<OptimizerBenchmarkReport | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);

  const [hoveredCell, setHoveredCell] = useState<SlTpHeatmapCell | null>(null);
  const [hoveredAlgo, setHoveredAlgo] = useState<OptimizerAlgorithmId | null>(null);
  const [appliedNotice, setAppliedNotice] = useState<string | null>(null);

  const [aiModel, setAiModel] = useState<'gemini-4-hydrogen' | 'gemini-4-neon'>('gemini-4-hydrogen');
  const [isAiAuditing, setIsAiAuditing] = useState<boolean>(false);
  const [aiAudit, setAiAudit] = useState<WalkForwardAiAuditResponse | null>(null);
  const [runDataSource, setRunDataSource] = useState<DataSourceQuality>(
    isSynthetic ? 'SYNTHETIC' : propDataSource
  );
  const [runIsSynthetic, setRunIsSynthetic] = useState<boolean>(Boolean(isSynthetic));

  const lab = useHardenedOptimizerLab({
    activeStrategy,
    fallbackCandles: customCsvCandles?.candles?.length ? customCsvCandles.candles : candles,
    activeProvider,
    fitnessMetric,
    nWfWindows,
    onApplyOptimizedStrategy,
    onAppliedNotice: setAppliedNotice,
  });

  useEffect(() => {
    setRunDataSource(isSynthetic ? 'SYNTHETIC' : propDataSource);
    setRunIsSynthetic(Boolean(isSynthetic));
  }, [propDataSource, isSynthetic, activeStrategy.symbol, activeStrategy.timeframe]);

  const workerRef = useRef<Worker | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const terminateWorker = () => {
    if (workerRef.current) {
      if (activeJobIdRef.current) {
        const cancelMsg: OptimizerWorkerIncoming = {
          type: 'CANCEL',
          jobId: activeJobIdRef.current,
        };
        try {
          workerRef.current.postMessage(cancelMsg);
        } catch {
          // ignore
        }
      }
      workerRef.current.terminate();
      workerRef.current = null;
    }
    activeJobIdRef.current = null;
  };

  useEffect(() => {
    return () => {
      terminateWorker();
    };
  }, []);

  const handleUpdateBound = (
    key: OptimizerParamKey,
    field: 'min' | 'max' | 'step',
    value: number
  ) => {
    setBounds((prev) =>
      prev.map((b) => {
        if (b.key !== key) return b;
        const next = { ...b, [field]: value };
        if (next.min >= next.max) {
          if (field === 'min') next.max = Number((next.min + next.step).toFixed(4));
          else next.min = Number(Math.max(0.01, next.max - next.step).toFixed(4));
        }
        return next;
      })
    );
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = parseCsvOhlcvCandles(String(ev.target?.result || ''));
        onSetCustomCsvCandles({ fileName: file.name, candles: parsed.candles });
        setWorkerError(null);
      } catch (err: any) {
        setWorkerError(err?.message || 'CSV-Import fehlgeschlagen.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleStartBenchmark = async () => {
    if (isRunning) return;
    setWorkerError(null);
    setAppliedNotice(null);
    setAiAudit(null);
    setLiveCompletedAlgos([]);
    setIsRunning(true);
    setProgressPct(2);
    setProgressStage('Lade historische OHLCV-Daten...');

    try {
      let targetCandles: OHLCVCandle[] = [];
      let targetProvider: DataProviderId = activeProvider;
      let targetDataSource: DataSourceQuality = isSynthetic ? 'SYNTHETIC' : propDataSource;
      let targetIsSynthetic = Boolean(isSynthetic || targetDataSource === 'SYNTHETIC');

      if (lab.deepCandles && lab.deepCandles.length >= 80) {
        targetCandles = lab.deepCandles;
        targetDataSource = 'LIVE';
        targetIsSynthetic = false;
      } else if (customCsvCandles && customCsvCandles.candles.length >= 80) {
        targetCandles = customCsvCandles.candles;
        targetDataSource = 'LIVE';
        targetIsSynthetic = false;
      } else {
        const desiredBars = Math.max(480, Math.min(2000, activeStrategy.lookbackBars || 600));
        if (candles.length >= desiredBars) {
          targetCandles = candles.slice(-desiredBars);
        } else {
          const fetched = await fetchOhlcvCascade(
            activeStrategy.symbol,
            activeStrategy.timeframe,
            desiredBars
          );
          targetCandles = fetched.candles;
          targetProvider = fetched.activeProvider;
          targetDataSource = fetched.dataSource;
          targetIsSynthetic = fetched.isSynthetic;
        }
      }
      setRunDataSource(targetDataSource);
      setRunIsSynthetic(targetIsSynthetic);

      if (targetCandles.length < 80) {
        throw new Error(
          `Mindestens 80 OHLCV-Kerzen benötigt (verfügbar: ${targetCandles.length}).`
        );
      }

      terminateWorker();
      const worker = new Worker(
        new URL('../workers/strategyOptimizer.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;

      const jobId = `opt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      activeJobIdRef.current = jobId;

      const effectiveBounds: OptimizerParamSpaceBound[] = lab.boundsV2.map((b) => ({
        key: b.key,
        label: b.label,
        min: b.locked ? b.fixedValue : b.min,
        max: b.locked ? b.fixedValue : b.max,
        step: b.step,
        locked: b.locked,
        fixedValue: b.fixedValue,
      }));
      const config: OptimizerBenchmarkConfig = {
        nEvals,
        nWfWindows,
        fitnessMetric,
        bounds: effectiveBounds,
      };

      worker.onmessage = (ev: MessageEvent<OptimizerWorkerOutgoing>) => {
        const data = ev.data;
        if (!data || data.jobId !== activeJobIdRef.current) return;

        if (data.type === 'PROGRESS') {
          setProgressPct(data.pct);
          setProgressStage(data.stage);
          if (data.completedAlgo) {
            setLiveCompletedAlgos((prev) => {
              const filtered = prev.filter((a) => a.name !== data.completedAlgo!.name);
              return [...filtered, data.completedAlgo!];
            });
          }
        } else if (data.type === 'COMPLETE') {
          setReport(data.report);
          setLiveCompletedAlgos(data.report.algoResults);
          setProgressPct(100);
          setProgressStage('BENCHMARK ABGESCHLOSSEN');
          setIsRunning(false);
          terminateWorker();
        } else if (data.type === 'CANCELLED') {
          setProgressStage('ABGEBROCHEN');
          setIsRunning(false);
          terminateWorker();
        } else if (data.type === 'ERROR') {
          setWorkerError(data.error);
          setIsRunning(false);
          terminateWorker();
        }
      };

      worker.onerror = (err) => {
        setWorkerError(err.message || 'Web Worker Laufzeitfehler.');
        setIsRunning(false);
        terminateWorker();
      };

      const startMsg: OptimizerWorkerIncoming = {
        type: 'START',
        jobId,
        candles: targetCandles,
        strategy: applyCostConfigToStrategy(activeStrategy, lab.costConfig),
        provider: targetProvider,
        dataSource: targetDataSource,
        isSynthetic: targetIsSynthetic,
        config,
      };
      worker.postMessage(startMsg);
    } catch (err: any) {
      setWorkerError(err?.message || 'Optimizer konnte nicht gestartet werden.');
      setIsRunning(false);
    }
  };

  const handleStopBenchmark = () => {
    terminateWorker();
    setIsRunning(false);
    setProgressStage('GESTOPPT');
  };

  const handleApplyParams = (
    params: Record<OptimizerParamKey, number>,
    sourceLabel: string,
    sourcePath: 'WINNER' | 'ALGO_ROW' | 'HEATMAP_CELL' = 'WINNER'
  ) => {
    lab.openApplyGateForParams(params, sourcePath, sourceLabel);
  };

  const handleApplyHeatmapCell = (cell: SlTpHeatmapCell) => {
    const baseWinner =
      report?.algoResults.find((a) => a.name === report.winnerAlgo)?.bestParams || {
        slAtrMult: activeStrategy.slAtrMult,
        tpRMultiple: activeStrategy.tpRMultiple,
        minConfidenceScore: activeStrategy.advanced.minConfidenceScore ?? 5,
        volumeMultiplier: activeStrategy.advanced.volumeMultiplier ?? 1.2,
        rsiFastPeriod: activeStrategy.advanced.rsiFastPeriod ?? 7,
        atrMinPct: activeStrategy.advanced.atrMinPct ?? 0.12,
      };
    handleApplyParams(
      {
        ...baseWinner,
        slAtrMult: cell.slAtrMult,
        tpRMultiple: cell.tpRMultiple,
      },
      `Heatmap SL ${cell.slAtrMult}x / TP ${cell.tpRMultiple}R`,
      'HEATMAP_CELL'
    );
  };

  const handleRunAiAudit = async () => {
    if (!report || isAiAuditing) return;
    setIsAiAuditing(true);
    setWorkerError(null);
    try {
      const result = await requestWalkForwardAiAudit(report, aiModel);
      setAiAudit(result);
    } catch (err: any) {
      setWorkerError(err?.message || 'KI Walk-Forward Diagnose fehlgeschlagen.');
    } finally {
      setIsAiAuditing(false);
    }
  };

  const displayedAlgos = report?.algoResults || liveCompletedAlgos;
  const sortedAlgos = useMemo(
    () => [...displayedAlgos].sort((a, b) => b.bestSharpe - a.bestSharpe),
    [displayedAlgos]
  );
  const winnerAlgo = sortedAlgos[0] || null;

  // Compute SVG bounds for Convergence Plot (Panel 1)
  const convergenceBounds = useMemo(() => {
    const allVals: number[] = [];
    let maxLen = 10;
    for (const a of displayedAlgos) {
      if (a.history.length > maxLen) maxLen = a.history.length;
      for (const v of a.history) {
        if (Number.isFinite(v) && v > -100) allVals.push(v);
      }
    }
    const minY = allVals.length ? Math.min(...allVals) - 0.15 : -0.5;
    const maxY = allVals.length ? Math.max(...allVals) + 0.15 : 2.5;
    return {
      minY,
      maxY: Math.max(minY + 0.5, maxY),
      maxLen,
    };
  }, [displayedAlgos]);

  // Compute SVG bounds for Scatter Plot (Panel 2)
  const scatterBounds = useMemo(() => {
    const times = displayedAlgos.map((a) => Math.max(0.01, a.elapsedMs / 1000));
    const sharpes = displayedAlgos.map((a) => a.bestSharpe);
    const maxT = times.length ? Math.max(...times) * 1.15 : 2;
    const minS = sharpes.length ? Math.min(...sharpes) - 0.25 : 0;
    const maxS = sharpes.length ? Math.max(...sharpes) + 0.25 : 2.5;
    return { maxT: Math.max(0.1, maxT), minS, maxS: Math.max(minS + 0.5, maxS) };
  }, [displayedAlgos]);

  // Compute Heatmap ranges (Panel 5)
  const heatmapStats = useMemo(() => {
    if (!report?.heatmapCells?.length) return null;
    const validVals = report.heatmapCells
      .map((c) => c.sharpe)
      .filter((s): s is number => s !== null && Number.isFinite(s));
    const minVal = validVals.length ? Math.min(...validVals) : -1;
    const maxVal = validVals.length ? Math.max(...validVals) : 2;
    let bestCell: SlTpHeatmapCell | null = null;
    for (const c of report.heatmapCells) {
      if (c.sharpe !== null && (!bestCell || c.sharpe > (bestCell.sharpe ?? -999))) {
        bestCell = c;
      }
    }
    return { minVal, maxVal: Math.max(minVal + 0.01, maxVal), bestCell };
  }, [report?.heatmapCells]);

  if (!isOpen) return null;

  const esgWf = report?.walkForwardByAlgo?.ESG;
  const gaWf = report?.walkForwardByAlgo?.GA;
  const wfWindows = esgWf?.windows || gaWf?.windows || [];

  return (
    <div className="fixed inset-0 z-40 bg-[#07090E] text-[#E6EDF3] flex flex-col select-none">
      {/* Top Bar */}
      <header className="h-11 bg-[#0C1017] border-b border-[#1B2230] px-3 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <Cpu className="w-4 h-4 text-[#00E5FF] shrink-0" />
          <span className="text-xs font-bold tracking-wider uppercase whitespace-nowrap">
            OPTIMIZER- &amp; BENCHMARK-LAB
          </span>
          <span className="text-[#263042]">|</span>
          <div className="hidden lg:flex items-center gap-1.5 text-[11px] font-mono text-[#8B95A5] truncate">
            <span className="text-[#00E5FF] font-bold">{activeStrategy.name}</span>
            <span>·</span>
            <span>{activeStrategy.symbol}</span>
            <span>·</span>
            <span>{activeStrategy.timeframe}</span>
            <span>·</span>
            <span>
              {customCsvCandles
                ? `CSV (${customCsvCandles.candles.length} Kerzen)`
                : activeStrategy.pineSource?.trim()
                ? activeProvider
                : `${report?.provider || activeProvider} (${Math.max(candles.length, 480)} Kerzen)`}
            </span>
            {(() => {
              const effSrc: DataSourceQuality = customCsvCandles
                ? 'LIVE'
                : report?.isSynthetic || report?.dataSource === 'SYNTHETIC' || runIsSynthetic
                ? 'SYNTHETIC'
                : report?.dataSource || runDataSource || 'LIVE';
              return (
                <span
                  className={`px-1.5 py-0.5 border text-[9px] font-bold uppercase ${
                    effSrc === 'LIVE'
                      ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
                      : effSrc === 'FALLBACK'
                      ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                      : 'border-[#F23645] bg-[#F23645]/20 text-[#F23645]'
                  }`}
                >
                  {effSrc}
                </span>
              );
            })()}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[10px] font-mono text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3 h-3" />
            <span>{customCsvCandles ? 'CSV ÄNDERN' : 'CSV LADEN'}</span>
          </button>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,.txt"
            onChange={handleCsvUpload}
            className="hidden"
          />
          {customCsvCandles && (
            <button
              type="button"
              onClick={() => onSetCustomCsvCandles(null)}
              title="Zurück zu Live-Exchange-Daten"
              className="p-1 bg-[#07090E] border border-[#F23645]/50 text-[#F23645]"
            >
              <X className="w-3 h-3" />
            </button>
          )}

          <nav className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 text-[10px] font-mono shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-2 sm:px-2.5 py-0.5 uppercase font-bold text-[#8B95A5] hover:text-[#E6EDF3] whitespace-nowrap shrink-0 transition-colors"
            >
              TERMINAL
            </button>
            <button
              type="button"
              onClick={onOpenBacktestStudio}
              className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#8B95A5] hover:text-[#089981] transition-colors"
            >
              <Activity className="w-3 h-3 shrink-0" />
              <span>BACKTEST-STUDIO</span>
            </button>
            <button
              type="button"
              className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 bg-[#00E5FF]/20 text-[#00E5FF]"
            >
              <Cpu className="w-3 h-3 shrink-0" />
              <span>OPTIMIZER-LAB</span>
            </button>
            {onOpenPropFirm && (
              <button
                type="button"
                onClick={onOpenPropFirm}
                title="Prop Firm Arena als eigenen Workspace öffnen (Paper-Simulator)"
                className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#8B95A5] hover:text-[#F59E0B] hover:bg-[#F59E0B]/10 transition-colors"
              >
                <Shield className="w-3 h-3 shrink-0" />
                <span>PROP-FIRM</span>
              </button>
            )}
            {onOpenStream && (
              <button
                type="button"
                onClick={onOpenStream}
                title="Fullscreen Live-Stream-Ansicht öffnen"
                className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#F23645]/85 hover:text-[#F23645] hover:bg-[#F23645]/10 transition-colors"
              >
                <Radio className="w-3 h-3 shrink-0" />
                <span>STREAM</span>
              </button>
            )}
          </nav>
        </div>
      </header>

      {activeStrategy.pineSource?.trim() ? (
        <PineOptimizerPanel
          key={`${activeStrategy.id}|${activeStrategy.symbol}|${activeStrategy.timeframe}|${customCsvCandles?.fileName || ''}`}
          strategy={activeStrategy}
          inputs={pineInputs}
          customCandles={customCsvCandles?.candles}
          isLive={isPineLive}
          onApply={onApplyPineInputs}
        />
      ) : (<>
      {/* Controls & Search Space Bar */}
      <div className="bg-[#0C1017] border-b border-[#1B2230] px-3 py-2 space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {/* Lab Mode Switcher: Parameter-Golf vs 5-Algo Benchmark */}
            <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => lab.setLabViewMode('PARAMETER_GOLF')}
                className={`px-2 py-0.5 font-bold whitespace-nowrap ${
                  lab.labViewMode === 'PARAMETER_GOLF'
                    ? 'bg-[#00E5FF]/20 text-[#00E5FF]'
                    : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                PARAMETER-GOLF-LAB
              </button>
              <button
                type="button"
                onClick={() => lab.setLabViewMode('BENCHMARK')}
                className={`px-2 py-0.5 font-bold whitespace-nowrap ${
                  lab.labViewMode === 'BENCHMARK'
                    ? 'bg-[#00E5FF]/20 text-[#00E5FF]'
                    : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                5-ALGO BENCHMARK
              </button>
            </div>

            {/* Eval Budget */}
            <div className="flex items-center gap-1 bg-[#07090E] border border-[#1B2230] px-2 py-1">
              <span className="text-[10px] text-[#8B95A5]">EVALS / ALGO:</span>
              <select
                value={nEvals}
                disabled={isRunning}
                onChange={(e) => setNEvals(Number(e.target.value))}
                className="bg-transparent text-[#00E5FF] font-bold focus:outline-none"
              >
                <option value={250} className="bg-[#0C1017]">250</option>
                <option value={500} className="bg-[#0C1017]">500</option>
                <option value={1000} className="bg-[#0C1017]">1000</option>
                <option value={1500} className="bg-[#0C1017]">1500</option>
              </select>
            </div>

            {/* Walk-Forward Windows */}
            <div className="flex items-center gap-1 bg-[#07090E] border border-[#1B2230] px-2 py-1">
              <span className="text-[10px] text-[#8B95A5]">WALK-FORWARD:</span>
              <select
                value={nWfWindows}
                disabled={isRunning}
                onChange={(e) => setNWfWindows(Number(e.target.value))}
                className="bg-transparent text-[#00E5FF] font-bold focus:outline-none"
              >
                <option value={3} className="bg-[#0C1017]">3 Fenster</option>
                <option value={4} className="bg-[#0C1017]">4 Fenster</option>
                <option value={5} className="bg-[#0C1017]">5 Fenster</option>
                <option value={6} className="bg-[#0C1017]">6 Fenster</option>
              </select>
            </div>

            {/* Fitness Target */}
            <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 text-[10px]">
              <span className="text-[#8B95A5] px-1.5">ZIEL:</span>
              {(['SHARPE', 'PER'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setFitnessMetric(m)}
                  className={`px-2 py-0.5 font-bold whitespace-nowrap ${
                    fitnessMetric === m
                      ? 'bg-[#00E5FF]/20 text-[#00E5FF]'
                      : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  {m === 'SHARPE' ? 'SHARPE' : 'PER %'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowBoundsEditor((v) => !v)}
              className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[10px] text-[#E6EDF3] flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Sliders className="w-3 h-3 text-[#00E5FF]" />
              <span>SUCHRAUM ({bounds.length}D)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isRunning ? (
              <button
                type="button"
                onClick={handleStartBenchmark}
                className="px-3 py-1.5 bg-[#089981] hover:bg-[#089981]/90 text-white font-bold text-[11px] uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>5-ALGO BENCHMARK &amp; WALK-FORWARD STARTEN</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopBenchmark}
                className="px-3 py-1.5 bg-[#F23645] hover:bg-[#F23645]/90 text-white font-bold text-[11px] uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>STOPP ({progressPct}%)</span>
              </button>
            )}

            {report && (
              <div className="flex items-center gap-1 bg-[#07090E] border border-[#1B2230] p-0.5">
                <select
                  value={aiModel}
                  onChange={(e) =>
                    setAiModel(e.target.value as 'gemini-4-hydrogen' | 'gemini-4-neon')
                  }
                  className="bg-transparent text-[10px] text-[#A855F7] px-1.5 py-1 focus:outline-none"
                >
                  <option value="gemini-4-hydrogen" className="bg-[#0C1017]">
                    Gemini 4 Hydrogen
                  </option>
                  <option value="gemini-4-neon" className="bg-[#0C1017]">
                    Gemini 4 Neon
                  </option>
                </select>
                <button
                  type="button"
                  disabled={isAiAuditing}
                  onClick={handleRunAiAudit}
                  className="px-2.5 py-1 bg-[#A855F7]/20 hover:bg-[#A855F7]/30 border border-[#A855F7]/60 text-[#A855F7] font-bold text-[10px] uppercase flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Bot className="w-3 h-3" />
                  <span>{isAiAuditing ? 'PRÜFE...' : 'KI WALK-FORWARD AUDIT'}</span>
                </button>
              </div>
            )}

            {winnerAlgo && (
              <button
                type="button"
                onClick={() =>
                  handleApplyParams(winnerAlgo.bestParams, `Gewinner ${winnerAlgo.name}`)
                }
                className="px-3 py-1.5 bg-[#00E5FF]/20 hover:bg-[#00E5FF]/30 border border-[#00E5FF] text-[#00E5FF] font-bold text-[11px] uppercase flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Trophy className="w-3.5 h-3.5" />
                <span>GEWINNER ({winnerAlgo.name}) ÜBERNEHMEN</span>
              </button>
            )}
          </div>
        </div>

        {/* Editable 6D Search Space Bounds */}
        {showBoundsEditor && (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2 pt-1.5 border-t border-[#1B2230] font-mono text-[10px]">
            {bounds.map((b) => (
              <div key={b.key} className="bg-[#07090E] border border-[#1B2230] p-1.5 space-y-1">
                <div className="text-[#00E5FF] font-bold uppercase truncate">{b.label}</div>
                <div className="grid grid-cols-3 gap-1">
                  <div>
                    <span className="text-[8px] text-[#8B95A5] block">MIN</span>
                    <input
                      type="number"
                      step={b.step}
                      value={b.min}
                      onChange={(e) => handleUpdateBound(b.key, 'min', Number(e.target.value))}
                      className="w-full bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 tabular-nums text-[#E6EDF3]"
                    />
                  </div>
                  <div>
                    <span className="text-[8px] text-[#8B95A5] block">MAX</span>
                    <input
                      type="number"
                      step={b.step}
                      value={b.max}
                      onChange={(e) => handleUpdateBound(b.key, 'max', Number(e.target.value))}
                      className="w-full bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 tabular-nums text-[#E6EDF3]"
                    />
                  </div>
                  <div>
                    <span className="text-[8px] text-[#8B95A5] block">STEP</span>
                    <input
                      type="number"
                      step={b.step}
                      min={0.01}
                      value={b.step}
                      onChange={(e) =>
                        handleUpdateBound(b.key, 'step', Math.max(0.01, Number(e.target.value)))
                      }
                      className="w-full bg-[#0C1017] border border-[#1B2230] px-1 py-0.5 tabular-nums text-[#8B95A5]"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Progress / Status / Notices */}
        {(isRunning || progressPct > 0 || workerError || appliedNotice) && (
          <div className="space-y-1.5 font-mono text-[10px]">
            {(isRunning || progressPct > 0) && (
              <div className="flex items-center gap-3">
                <div className="flex-1 h-2 bg-[#07090E] border border-[#1B2230] overflow-hidden">
                  <div
                    className="h-full bg-[#00E5FF] transition-all duration-150"
                    style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
                  />
                </div>
                <span className="text-[#00E5FF] whitespace-nowrap tabular-nums">
                  {progressPct}% · {progressStage}
                </span>
              </div>
            )}

            {workerError && (
              <div className="p-2 bg-[#F23645]/15 border border-[#F23645] text-[#F23645] flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{workerError}</span>
              </div>
            )}

            {appliedNotice && (
              <div className="p-2 bg-[#089981]/15 border border-[#089981] text-[#089981] flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{appliedNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenBacktestStudio}
                  className="px-2 py-0.5 bg-[#089981] text-white font-bold uppercase text-[9px] whitespace-nowrap"
                >
                  IM BACKTEST-STUDIO ANSEHEN
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Scrollable Hardened Optimizer Workspace */}
      <main className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#07090E]">
        <OptimizerHardeningControls
          symbol={activeStrategy.symbol}
          timeframe={activeStrategy.timeframe}
          deepLimit={lab.deepLimit}
          onChangeDeepLimit={lab.setDeepLimit}
          instrumentType={lab.instrumentType}
          onChangeInstrumentType={lab.handleChangeInstrumentType}
          allowProxy={lab.allowProxy}
          onChangeAllowProxy={lab.setAllowProxy}
          loadingDeepHistory={lab.loadingDeepHistory}
          deepHistoryError={lab.deepHistoryError}
          datasetManifest={lab.datasetManifest}
          onFetchDeepHistory={lab.handleFetchDeepHistory}
          costConfig={lab.costConfig}
          onChangeCostPreset={lab.handleChangeCostPreset}
          onChangeManualCost={lab.handleChangeManualCost}
          wfMode={lab.wfMode}
          onChangeWfMode={lab.setWfMode}
          minTotalTrades={lab.minTotalTrades}
          minOosTrades={lab.minOosTrades}
          autoSuggestion={lab.autoMinTrades}
          onChangeMinTotalTrades={lab.setMinTotalTradesManual}
          onChangeMinOosTrades={lab.setMinOosTradesManual}
          onResetAutoMinTrades={lab.resetAutoMinTrades}
          bounds={lab.boundsV2}
          onChangeBound={lab.handleChangeBound}
          onApplyCompact3DPreset={lab.handleApplyCompact3DPreset}
          onResetBoundsFull={lab.handleResetBoundsFull}
          holdoutState={lab.holdoutState}
        />

        {lab.labViewMode === 'PARAMETER_GOLF' && (
          <ParameterGolfPanel
            track={lab.golfTrack}
            onChangeTrack={lab.setGolfTrack}
            budget={lab.golfBudget}
            onChangeBudget={lab.setGolfBudget}
            isRunning={lab.golfRunning}
            progressText={lab.golfProgressText}
            progressPct={lab.golfProgressPct}
            liveEvals={lab.golfLiveEvals}
            liveCacheHits={lab.golfLiveCacheHits}
            activeManifest={lab.activeManifest}
            importedManifests={lab.importedManifests}
            onStartGolf={lab.handleStartGolf}
            onStopGolf={lab.stopGolfWorker}
            onFreezeAndValidate={lab.handleFreezeAndValidateEntry}
            onImportManifest={lab.addImportedManifest}
          />
        )}

        {lab.labViewMode === 'BENCHMARK' && !customCsvCandles &&
          Boolean(report?.isSynthetic || report?.dataSource === 'SYNTHETIC' || runIsSynthetic) && (
            <div className="px-3 py-2 bg-[#F23645]/15 border border-[#F23645] text-[#FCA5A5] font-mono text-[11px] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#F23645] shrink-0" />
                <span>
                  <strong className="text-[#F23645]">WARNUNG — SYNTHETISCHE EINGABEDATEN ({report?.provider || activeProvider}):</strong>{' '}
                  Optimierungs- und Walk-Forward-Ergebnisse basieren nicht auf echten Börsenkerzen und sind{' '}
                  <strong className="text-[#F23645] underline">nicht aussagekräftig</strong>.
                </span>
              </div>
              <span className="px-1.5 py-0.5 bg-[#F23645] text-white text-[9px] font-bold uppercase shrink-0">
                NICHT AUSSAGEKRÄFTIG
              </span>
            </div>
          )}
        {/* AI Walk-Forward Diagnostic Panel */}
        {aiAudit && (
          <div className="bg-[#0C1017] border border-[#A855F7]/60 p-3 font-mono text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-1.5">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#A855F7]" />
                <span className="font-bold uppercase text-[#A855F7]">
                  WALK-FORWARD &amp; OVERFITTING DIAGNOSE ({aiAudit.generatedBy === 'gemini' ? aiAudit.modelUsed : 'QUANT ENGINE'})
                </span>
              </div>
              <div className="flex items-center gap-3 text-[11px] tabular-nums">
                <span>
                  Robustness:{' '}
                  <strong className="text-[#00E5FF]">{aiAudit.robustnessScore}/100</strong>
                </span>
                <span>
                  Overfitting-Risiko:{' '}
                  <strong
                    className={
                      aiAudit.overfittingRisk === 'LOW'
                        ? 'text-[#089981]'
                        : aiAudit.overfittingRisk === 'MEDIUM'
                        ? 'text-[#F59E0B]'
                        : 'text-[#F23645]'
                    }
                  >
                    {aiAudit.overfittingRisk}
                  </strong>
                </span>
              </div>
            </div>
            <p className="text-[11px] text-[#E6EDF3] leading-relaxed">{aiAudit.summary}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[10px]">
              <div className="space-y-1">
                <div className="text-[#F59E0B] font-bold uppercase">RISIKO-HINWEISE</div>
                {aiAudit.warnings.map((w, i) => (
                  <div key={i} className="text-[#8B95A5]">
                    · {w}
                  </div>
                ))}
              </div>
              <div className="space-y-1">
                <div className="text-[#089981] font-bold uppercase">EMPFEHLUNGEN</div>
                {aiAudit.recommendations.map((r, i) => (
                  <div key={i} className="text-[#8B95A5]">
                    · {r}
                  </div>
                ))}
                <div className="text-[#00E5FF] pt-1">Setup: {aiAudit.recommendedParamsNote}</div>
              </div>
            </div>
          </div>
        )}

        {/* Empty State CTA before first run */}
        {displayedAlgos.length === 0 && !isRunning && (
          <div className="bg-[#0C1017] border border-[#1B2230] p-8 text-center space-y-3 font-mono">
            <Cpu className="w-8 h-8 text-[#00E5FF] mx-auto" />
            <div className="text-sm font-bold text-[#E6EDF3] uppercase">
              5-ALGORITHMEN OPTIMIZER &amp; WALK-FORWARD BENCHMARK BEREIT
            </div>
            <p className="text-xs text-[#8B95A5] max-w-2xl mx-auto leading-relaxed">
              Vergleicht ESG (Sobol+Zoom), Genetischen Algorithmus (GA), Multi-Restart Simulated
              Annealing (SA), Particle Swarm (PSO) und Bayesian GP Optimization (BO) im Hintergrund-Thread
              auf {activeStrategy.symbol} ({activeStrategy.timeframe}) mit strikter SL-First
              Intrabar-Prüfung, rolling Out-of-Sample Walk-Forward und 8×9 SL×TP Sensitivitäts-Scan.
            </p>
            <button
              type="button"
              onClick={handleStartBenchmark}
              className="px-4 py-2 bg-[#089981] hover:bg-[#089981]/90 text-white text-xs font-bold uppercase inline-flex items-center gap-2"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>JETZT BENCHMARK STARTEN</span>
            </button>
          </div>
        )}

        {/* 6-Panel Responsive Visualization Grid (Matching benchmark_visualization.py) */}
        {(displayedAlgos.length > 0 || report) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3 font-mono tabular-nums">
            {/* PANEL 1: Konvergenz-Kurven */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col space-y-2">
              <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                <span className="text-[11px] font-bold uppercase text-[#00E5FF]">
                  1. KONVERGENZ-KURVEN (BEST SHARPE / EVAL)
                </span>
                <span className="text-[9px] text-[#8B95A5]">{nEvals} Evals</span>
              </div>

              <div className="bg-[#05070B] border border-[#141A24] p-1.5">
                <svg viewBox="0 0 460 220" className="w-full h-52 block">
                  {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
                    const val =
                      convergenceBounds.minY +
                      frac * (convergenceBounds.maxY - convergenceBounds.minY);
                    const y = 190 - frac * 164;
                    return (
                      <g key={idx}>
                        <line x1={42} y1={y} x2={444} y2={y} stroke="#141A24" strokeDasharray="2 2" />
                        <text x={36} y={y + 3} textAnchor="end" fill="#64748B" fontSize="8">
                          {val.toFixed(2)}
                        </text>
                      </g>
                    );
                  })}

                  {displayedAlgos.map((algo) => {
                    if (!algo.history.length) return null;
                    const color = ALGO_COLORS[algo.name];
                    const stepX = 400 / Math.max(1, algo.history.length - 1);
                    const pts = algo.history
                      .map((v, idx) => {
                        const clamped = Math.max(
                          convergenceBounds.minY,
                          Math.min(convergenceBounds.maxY, v)
                        );
                        const normY =
                          (clamped - convergenceBounds.minY) /
                          (convergenceBounds.maxY - convergenceBounds.minY);
                        const x = 42 + idx * stepX;
                        const y = 190 - normY * 164;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    const isFocused = hoveredAlgo === null || hoveredAlgo === algo.name;
                    return (
                      <polyline
                        key={algo.name}
                        fill="none"
                        stroke={color}
                        strokeWidth={hoveredAlgo === algo.name ? 2.6 : 1.8}
                        strokeOpacity={isFocused ? 1 : 0.25}
                        points={pts}
                      />
                    );
                  })}

                  <line x1={42} y1={190} x2={444} y2={190} stroke="#263042" />
                  <text x={243} y={208} textAnchor="middle" fill="#64748B" fontSize="8">
                    Evaluationen (1 → {convergenceBounds.maxLen})
                  </text>
                </svg>
              </div>

              <div className="flex flex-wrap gap-2 text-[10px]">
                {ALGO_ORDER.map((id) => {
                  const found = displayedAlgos.find((a) => a.name === id);
                  if (!found) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      onMouseEnter={() => setHoveredAlgo(id)}
                      onMouseLeave={() => setHoveredAlgo(null)}
                      className="flex items-center gap-1 px-1.5 py-0.5 bg-[#07090E] border border-[#1B2230]"
                    >
                      <span
                        className="w-2 h-2 inline-block"
                        style={{ backgroundColor: ALGO_COLORS[id] }}
                      />
                      <span className="font-bold">{id}</span>
                      <span className="text-[#8B95A5]">{found.bestSharpe.toFixed(2)}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* PANEL 2: Rechenzeit vs. Lösungsqualität Scatter */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col space-y-2">
              <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                <span className="text-[11px] font-bold uppercase text-[#089981]">
                  2. EFFIZIENZ: ZEIT (S) VS. BEST SHARPE
                </span>
                <span className="text-[9px] text-[#8B95A5]">Oben-Links = Ideal</span>
              </div>

              <div className="bg-[#05070B] border border-[#141A24] p-1.5 flex-1">
                <svg viewBox="0 0 460 220" className="w-full h-52 block">
                  {[0, 0.25, 0.5, 0.75, 1].map((f, idx) => {
                    const y = 190 - f * 164;
                    const val = scatterBounds.minS + f * (scatterBounds.maxS - scatterBounds.minS);
                    return (
                      <g key={idx}>
                        <line x1={42} y1={y} x2={444} y2={y} stroke="#141A24" strokeDasharray="2 2" />
                        <text x={36} y={y + 3} textAnchor="end" fill="#64748B" fontSize="8">
                          {val.toFixed(2)}
                        </text>
                      </g>
                    );
                  })}

                  {displayedAlgos.map((algo) => {
                    const sec = Math.max(0.01, algo.elapsedMs / 1000);
                    const x = 48 + (sec / scatterBounds.maxT) * 380;
                    const normY =
                      (algo.bestSharpe - scatterBounds.minS) /
                      (scatterBounds.maxS - scatterBounds.minS);
                    const y = 190 - Math.max(0, Math.min(1, normY)) * 164;
                    const color = ALGO_COLORS[algo.name];
                    return (
                      <g
                        key={algo.name}
                        onMouseEnter={() => setHoveredAlgo(algo.name)}
                        onMouseLeave={() => setHoveredAlgo(null)}
                      >
                        <circle
                          cx={x}
                          cy={y}
                          r={hoveredAlgo === algo.name ? 9 : 7}
                          fill={color}
                          fillOpacity={0.85}
                          stroke="#E6EDF3"
                          strokeWidth="1.2"
                        />
                        <text
                          x={x}
                          y={y - 11}
                          textAnchor="middle"
                          fill="#E6EDF3"
                          fontSize="9"
                          fontWeight="bold"
                        >
                          {algo.name} ({sec.toFixed(2)}s)
                        </text>
                      </g>
                    );
                  })}

                  <line x1={42} y1={190} x2={444} y2={190} stroke="#263042" />
                  <text x={243} y={208} textAnchor="middle" fill="#64748B" fontSize="8">
                    Laufzeit im Web Worker (Sekunden)
                  </text>
                </svg>
              </div>

              <div className="text-[10px] text-[#8B95A5] flex justify-between">
                <span>Gesamtlaufzeit: {((report?.totalDurationMs ?? 0) / 1000).toFixed(2)}s</span>
                <span>SL-First: {report?.slFirstStrictMode ? 'Aktiv' : 'Aus'}</span>
              </div>
            </section>

            {/* PANEL 3: Walk-Forward In-Sample vs. Out-of-Sample */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col space-y-2">
              <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                <span className="text-[11px] font-bold uppercase text-[#F59E0B]">
                  3. WALK-FORWARD OUT-OF-SAMPLE (ESG)
                </span>
                <span className="text-[9px] text-[#8B95A5]">
                  {esgWf ? `${esgWf.pctValidWindows.toFixed(0)}% Valide OOS` : 'Berechne...'}
                </span>
              </div>

              <div className="bg-[#05070B] border border-[#141A24] p-1.5 flex-1">
                {wfWindows.length > 0 ? (
                  <svg viewBox="0 0 460 220" className="w-full h-52 block">
                    {(() => {
                      const vals = wfWindows.flatMap((w) => [w.trainSharpe, w.testSharpe, 0]);
                      const minV = Math.min(...vals) - 0.3;
                      const maxV = Math.max(...vals, 1.0) + 0.3;
                      const span = Math.max(0.5, maxV - minV);
                      const zeroY = 188 - ((0 - minV) / span) * 160;
                      const groupW = 390 / wfWindows.length;
                      const barW = Math.min(26, groupW * 0.32);

                      const toY = (v: number) => 188 - ((v - minV) / span) * 160;

                      return (
                        <>
                          <line x1={42} y1={zeroY} x2={444} y2={zeroY} stroke="#475569" strokeWidth="1" />
                          <text x={36} y={zeroY + 3} textAnchor="end" fill="#64748B" fontSize="8">
                            0.0
                          </text>
                          {wfWindows.map((w, idx) => {
                            const cx = 48 + idx * groupW + groupW / 2;
                            const trainY = toY(w.trainSharpe);
                            const testY = toY(w.testSharpe);
                            return (
                              <g key={w.window}>
                                <rect
                                  x={cx - barW - 2}
                                  y={Math.min(trainY, zeroY)}
                                  width={barW}
                                  height={Math.max(2, Math.abs(trainY - zeroY))}
                                  fill="#00E5FF"
                                  fillOpacity={0.8}
                                />
                                <rect
                                  x={cx + 2}
                                  y={Math.min(testY, zeroY)}
                                  width={barW}
                                  height={Math.max(2, Math.abs(testY - zeroY))}
                                  fill={w.oosValid ? '#089981' : '#F23645'}
                                  fillOpacity={0.85}
                                />
                                <text
                                  x={cx}
                                  y={206}
                                  textAnchor="middle"
                                  fill="#8B95A5"
                                  fontSize="8"
                                >
                                  W{w.window} ({w.testTradesCount}T)
                                </text>
                              </g>
                            );
                          })}
                        </>
                      );
                    })()}
                  </svg>
                ) : (
                  <div className="h-52 flex items-center justify-center text-[11px] text-[#8B95A5]">
                    Walk-Forward OOS wird berechnet...
                  </div>
                )}
              </div>

              {esgWf && (
                <div className="grid grid-cols-3 gap-1 text-[10px]">
                  <div className="bg-[#07090E] border border-[#1B2230] px-1.5 py-1">
                    <span className="text-[#8B95A5] block text-[8px]">OOS SHARPE</span>
                    <span className="font-bold text-[#089981]">{esgWf.avgOosSharpe.toFixed(2)}</span>
                  </div>
                  <div className="bg-[#07090E] border border-[#1B2230] px-1.5 py-1">
                    <span className="text-[#8B95A5] block text-[8px]">OVERFIT DELTA</span>
                    <span className="font-bold text-[#F59E0B]">{esgWf.avgOverfitDelta.toFixed(2)}</span>
                  </div>
                  <div className="bg-[#07090E] border border-[#1B2230] px-1.5 py-1">
                    <span className="text-[#8B95A5] block text-[8px]">GA OOS</span>
                    <span className="font-bold text-[#00E5FF]">
                      {gaWf ? gaWf.avgOosSharpe.toFixed(2) : '—'}
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* PANEL 4: Selbstoptimierungs-Architektur & Datenfluss */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col space-y-2">
              <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                <span className="text-[11px] font-bold uppercase text-[#A855F7]">
                  4. SELBSTOPTIMIERUNGS-ARCHITEKTUR
                </span>
                <span className="text-[9px] text-[#8B95A5]">Web Worker Pipeline</span>
              </div>

              <div className="bg-[#05070B] border border-[#141A24] p-2 flex-1">
                <svg viewBox="0 0 460 220" className="w-full h-52 block">
                  {/* Nodes */}
                  <rect x={16} y={24} width={128} height={42} fill="#0C1017" stroke="#00E5FF" />
                  <text x={80} y={42} textAnchor="middle" fill="#00E5FF" fontSize="9" fontWeight="bold">
                    1. OHLCV &amp; STRATEGIE
                  </text>
                  <text x={80} y={56} textAnchor="middle" fill="#8B95A5" fontSize="8">
                    {activeStrategy.symbol} · {activeStrategy.timeframe}
                  </text>

                  <line x1={144} y1={45} x2={170} y2={45} stroke="#475569" strokeWidth="1.5" />

                  <rect x={170} y={24} width={126} height={42} fill="#0C1017" stroke="#A855F7" />
                  <text x={233} y={42} textAnchor="middle" fill="#A855F7" fontSize="9" fontWeight="bold">
                    2. 5-ALGO MANAGER
                  </text>
                  <text x={233} y={56} textAnchor="middle" fill="#8B95A5" fontSize="8">
                    ESG · GA · SA · PSO · BO
                  </text>

                  <line x1={296} y1={45} x2={322} y2={45} stroke="#475569" strokeWidth="1.5" />

                  <rect x={322} y={24} width={124} height={42} fill="#0C1017" stroke="#089981" />
                  <text x={384} y={42} textAnchor="middle" fill="#089981" fontSize="9" fontWeight="bold">
                    3. SL-FIRST ENGINE
                  </text>
                  <text x={384} y={56} textAnchor="middle" fill="#8B95A5" fontSize="8">
                    Fee + Slippage + Trailing
                  </text>

                  <line x1={384} y1={66} x2={384} y2={114} stroke="#475569" strokeWidth="1.5" />

                  <rect x={256} y={114} width={190} height={44} fill="#0C1017" stroke="#F59E0B" />
                  <text x={351} y={132} textAnchor="middle" fill="#F59E0B" fontSize="9" fontWeight="bold">
                    4. FITNESS &amp; WALK-FORWARD
                  </text>
                  <text x={351} y={146} textAnchor="middle" fill="#8B95A5" fontSize="8">
                    Ziel: {fitnessMetric} · {nWfWindows}x OOS Validation
                  </text>

                  <line x1={256} y1={136} x2={210} y2={136} stroke="#475569" strokeWidth="1.5" />

                  <rect x={16} y={114} width={194} height={44} fill="#0C1017" stroke="#00E5FF" strokeWidth="1.5" />
                  <text x={113} y={132} textAnchor="middle" fill="#00E5FF" fontSize="9" fontWeight="bold">
                    5. GEWINNER PARAMETER-SET
                  </text>
                  <text x={113} y={146} textAnchor="middle" fill="#E6EDF3" fontSize="8">
                    {winnerAlgo
                      ? `${winnerAlgo.name}: SL ${winnerAlgo.bestParams.slAtrMult}x · TP ${winnerAlgo.bestParams.tpRMultiple}R`
                      : 'Warte auf Gewinner...'}
                  </text>

                  {/* Feedback Loop Arrow */}
                  <path
                    d="M 80 158 L 80 194 L 233 194 L 233 66"
                    fill="none"
                    stroke="#334155"
                    strokeDasharray="3 3"
                  />
                  <text x={156} y={206} textAnchor="middle" fill="#64748B" fontSize="8">
                    1-Klick Feedback → Strategie + Strict Pine v6 + Backtest Studio
                  </text>
                </svg>
              </div>

              <div className="text-[10px] text-[#8B95A5] flex justify-between">
                <span>Anti-Overfit Guard: Min {5} Trades</span>
                <span>Strict SL-First Kollisionsschutz</span>
              </div>
            </section>

            {/* PANEL 5: SL x TP ATR Sensitivitäts-Heatmap (8x9 Grid) */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col space-y-2">
              <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                <span className="text-[11px] font-bold uppercase text-[#F97316]">
                  5. SL × TP ATR SENSITIVITÄTS-HEATMAP
                </span>
                <span className="text-[9px] text-[#8B95A5]">Klick = SL/TP übernehmen</span>
              </div>

              <div className="bg-[#05070B] border border-[#141A24] p-2 flex-1">
                {report && heatmapStats ? (
                  <div className="space-y-1">
                    <div
                      className="grid gap-0.5"
                      style={{
                        gridTemplateColumns: `36px repeat(${report.heatmapTpValues.length}, minmax(0, 1fr))`,
                      }}
                    >
                      <div />
                      {report.heatmapTpValues.map((tp) => (
                        <div key={tp} className="text-[8px] text-center text-[#8B95A5]">
                          {tp.toFixed(1)}R
                        </div>
                      ))}

                      {report.heatmapSlValues.map((sl) => (
                        <React.Fragment key={sl}>
                          <div className="text-[8px] text-[#8B95A5] flex items-center justify-end pr-1">
                            {sl.toFixed(1)}x
                          </div>
                          {report.heatmapTpValues.map((tp) => {
                            const cell = report.heatmapCells.find(
                              (c) =>
                                Math.abs(c.slAtrMult - sl) < 0.001 &&
                                Math.abs(c.tpRMultiple - tp) < 0.001
                            );
                            const val = cell?.sharpe ?? null;
                            const isBest =
                              heatmapStats.bestCell &&
                              Math.abs(heatmapStats.bestCell.slAtrMult - sl) < 0.001 &&
                              Math.abs(heatmapStats.bestCell.tpRMultiple - tp) < 0.001;
                            const norm =
                              val !== null
                                ? (val - heatmapStats.minVal) /
                                  (heatmapStats.maxVal - heatmapStats.minVal)
                                : 0;

                            return (
                              <button
                                key={`${sl}-${tp}`}
                                type="button"
                                disabled={!cell}
                                onMouseEnter={() => cell && setHoveredCell(cell)}
                                onMouseLeave={() => setHoveredCell(null)}
                                onClick={() => cell && handleApplyHeatmapCell(cell)}
                                style={{
                                  backgroundColor:
                                    val === null ? '#111827' : interpolateHeatmapColor(norm),
                                }}
                                className={`h-6 text-[8px] font-bold flex items-center justify-center transition-transform hover:scale-105 ${
                                  isBest ? 'ring-2 ring-white text-white' : 'text-[#07090E]'
                                }`}
                                title={
                                  cell
                                    ? `SL ${sl}x · TP ${tp}R · Sharpe ${
                                        val !== null ? val.toFixed(2) : 'N/A'
                                      } · PER ${cell.perPct.toFixed(1)}% · ${cell.tradesCount} Trades`
                                    : ''
                                }
                              >
                                {isBest ? '★' : val !== null ? val.toFixed(1) : '·'}
                              </button>
                            );
                          })}
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="h-52 flex items-center justify-center text-[11px] text-[#8B95A5]">
                    Heatmap wird nach den 5 Optimierern berechnet...
                  </div>
                )}
              </div>

              <div className="text-[10px] text-[#8B95A5] h-4 truncate">
                {hoveredCell
                  ? `SL ${hoveredCell.slAtrMult}x · TP ${hoveredCell.tpRMultiple}R → Sharpe ${
                      hoveredCell.sharpe !== null ? hoveredCell.sharpe.toFixed(2) : 'N/A'
                    } · PnL ${hoveredCell.netReturnPct.toFixed(1)}% · ${hoveredCell.tradesCount}T`
                  : heatmapStats?.bestCell
                  ? `Optimum ★: SL ${heatmapStats.bestCell.slAtrMult}x · TP ${heatmapStats.bestCell.tpRMultiple}R (Sharpe ${heatmapStats.bestCell.sharpe?.toFixed(2)})`
                  : 'Y = SL ATR Mult · X = TP R-Multiple'}
              </div>
            </section>

            {/* PANEL 6: Algorithmen-Ranking & 1-Klick Parameter-Übernahme */}
            <section className="bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col space-y-2">
              <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                <span className="text-[11px] font-bold uppercase text-[#E6EDF3]">
                  6. ALGO RANKING &amp; PARAMETER-TRANSFER
                </span>
                <span className="text-[9px] text-[#089981]">
                  {winnerAlgo ? `Gewinner: ${winnerAlgo.name}` : 'Laufend'}
                </span>
              </div>

              <div className="flex-1 overflow-x-auto">
                <table className="w-full text-left border-collapse text-[10px]">
                  <thead className="text-[8px] text-[#8B95A5] uppercase border-b border-[#1B2230]">
                    <tr>
                      <th className="py-1">ALGO</th>
                      <th className="py-1 text-right">SHARPE</th>
                      <th className="py-1 text-right">PER %</th>
                      <th className="py-1 text-right">PNL %</th>
                      <th className="py-1 text-right">WIN %</th>
                      <th className="py-1 text-right">TRADES</th>
                      <th className="py-1 text-right">ZEIT</th>
                      <th className="py-1 text-right">AKTION</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1B2230]/50">
                    {sortedAlgos.map((algo, idx) => (
                      <tr
                        key={algo.name}
                        onMouseEnter={() => setHoveredAlgo(algo.name)}
                        onMouseLeave={() => setHoveredAlgo(null)}
                        className={idx === 0 ? 'bg-[#089981]/10' : 'hover:bg-[#131924]'}
                      >
                        <td className="py-1.5 font-bold flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 inline-block shrink-0"
                            style={{ backgroundColor: ALGO_COLORS[algo.name] }}
                          />
                          <span>{algo.name}</span>
                        </td>
                        <td className="py-1.5 text-right font-bold text-[#00E5FF]">
                          {algo.bestSharpe.toFixed(2)}
                        </td>
                        <td className="py-1.5 text-right">{algo.bestPerPct.toFixed(1)}%</td>
                        <td
                          className={`py-1.5 text-right font-bold ${
                            algo.bestNetReturnPct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                          }`}
                        >
                          {algo.bestNetReturnPct >= 0 ? '+' : ''}
                          {algo.bestNetReturnPct.toFixed(1)}%
                        </td>
                        <td className="py-1.5 text-right">{algo.bestWinRatePct.toFixed(0)}%</td>
                        <td className="py-1.5 text-right">{algo.bestTradesCount}</td>
                        <td className="py-1.5 text-right text-[#8B95A5]">
                          {(algo.elapsedMs / 1000).toFixed(2)}s
                        </td>
                        <td className="py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleApplyParams(algo.bestParams, algo.name, 'ALGO_ROW')}
                            className="px-1.5 py-0.5 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[9px] text-[#00E5FF]"
                          >
                            LADEN
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {winnerAlgo && (
                <div className="bg-[#07090E] border border-[#1B2230] p-2 text-[10px] space-y-1">
                  <div className="text-[#8B95A5] font-bold uppercase text-[9px]">
                    GEWINNER PARAMETER-VEKTOR ({winnerAlgo.name})
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[#E6EDF3]">
                    <span>SL: {winnerAlgo.bestParams.slAtrMult}x</span>
                    <span>TP: {winnerAlgo.bestParams.tpRMultiple}R</span>
                    <span>Conf: {winnerAlgo.bestParams.minConfidenceScore}</span>
                    <span>Vol: {winnerAlgo.bestParams.volumeMultiplier}x</span>
                    <span>RSI: {winnerAlgo.bestParams.rsiFastPeriod}</span>
                    <span>ATR%: {winnerAlgo.bestParams.atrMinPct}%</span>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
      </>)}

      <HoldoutApplyGateModal
        isOpen={lab.gateModalOpen}
        onClose={() => lab.setGateModalOpen(false)}
        sourcePath={lab.gateSourcePath}
        sourceLabel={lab.gateSourceLabel}
        candidate={lab.gateCandidate}
        evidence={lab.gateEvidence}
        decision={lab.gateDecision}
        holdoutState={lab.holdoutState}
        isOpeningHoldout={lab.openingHoldout}
        holdoutError={lab.holdoutError}
        onOpenHoldoutOnce={lab.handleOpenHoldoutOnce}
        onApplyApproved={() => lab.executeApply('APPROVED')}
        onApplyResearchOverride={(note) => lab.executeApply('RESEARCH_OVERRIDE', note)}
      />
    </div>
  );
};
