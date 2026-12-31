import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  DataProviderId,
  OHLCVCandle,
  OptimizerAlgorithmId,
  StrategyDefinition,
} from '../../types/terminal';
import type {
  CostConfig,
  ExperimentManifest,
  InstrumentMarketType,
  MarketDatasetManifest,
  OptimizerParamBoundV2,
  ParameterGolfBudget,
  ParameterGolfTrack,
  WalkForwardMode,
} from '../../types/optimizerContracts';
import { PARAMETER_GOLF_DEFAULT_BUDGET } from '../../engine/optimizer/parameterGolf';
import type {
  OptimizerWorkerIncoming,
  OptimizerWorkerOutgoing,
} from '../../workers/strategyOptimizer.worker';
import {
  buildLocalFallbackManifest,
  persistExperimentManifestApi,
  type SealedSplitApiResponse,
} from './optimizerLabClient';

export interface UseParameterGolfRunnerArgs {
  activeStrategy: StrategyDefinition;
  activeProvider: DataProviderId;
  instrumentType: InstrumentMarketType;
  costConfig: CostConfig;
  boundsV2: OptimizerParamBoundV2[];
  fitnessMetric: 'SHARPE' | 'PER';
  wfMode: WalkForwardMode;
  nWfWindows: number;
  minTotalTrades: number;
  minOosTrades: number;
  datasetManifest: MarketDatasetManifest | null;
  devCandles: OHLCVCandle[] | null;
  splitId: string | null;
  holdoutBarsCount: number;
  deepCandles: OHLCVCandle[] | null;
  fallbackCandles: OHLCVCandle[];
  setDatasetManifest: (m: MarketDatasetManifest) => void;
  ensureSealedSplit: (
    manifest: MarketDatasetManifest,
    candles: OHLCVCandle[]
  ) => Promise<SealedSplitApiResponse>;
  onError: (msg: string | null) => void;
}

export function useParameterGolfRunner(args: UseParameterGolfRunnerArgs) {
  const [golfTrack, setGolfTrack] = useState<ParameterGolfTrack>('COMPACT_3');
  const [golfBudget, setGolfBudget] = useState<ParameterGolfBudget>(() => ({
    ...PARAMETER_GOLF_DEFAULT_BUDGET,
  }));
  const [golfRunning, setGolfRunning] = useState<boolean>(false);
  const [golfProgressText, setGolfProgressText] = useState<string>('');
  const [golfProgressPct, setGolfProgressPct] = useState<number>(0);
  const [golfLiveEvals, setGolfLiveEvals] = useState<number>(0);
  const [golfLiveCacheHits, setGolfLiveCacheHits] = useState<number>(0);
  const [activeManifest, setActiveManifest] = useState<ExperimentManifest | null>(null);
  const [importedManifests, setImportedManifests] = useState<ExperimentManifest[]>([]);

  const golfWorkerRef = useRef<Worker | null>(null);
  const golfJobIdRef = useRef<string | null>(null);

  const stopGolfWorker = useCallback(() => {
    if (golfWorkerRef.current) {
      if (golfJobIdRef.current) {
        const cancelMsg: OptimizerWorkerIncoming = { type: 'CANCEL', jobId: golfJobIdRef.current };
        try {
          golfWorkerRef.current.postMessage(cancelMsg);
        } catch {}
      }
      golfWorkerRef.current.terminate();
      golfWorkerRef.current = null;
      golfJobIdRef.current = null;
    }
    setGolfRunning(false);
    setGolfProgressText('Abgebrochen (INCOMPLETE)');
  }, []);

  useEffect(() => () => stopGolfWorker(), [stopGolfWorker]);

  const handleStartGolf = useCallback(async () => {
    args.onError(null);
    let currentManifest = args.datasetManifest;
    let currentDev = args.devCandles;
    let currentSplitId = args.splitId;
    let currentHoldoutCount = args.holdoutBarsCount;

    try {
      if (!currentManifest || !currentDev || !currentSplitId) {
        const rawSource =
          args.deepCandles && args.deepCandles.length >= 60 ? args.deepCandles : args.fallbackCandles;
        if (rawSource.length < 60) {
          args.onError('Zu wenige Kerzen — bitte zuerst Deep-History abrufen.');
          return;
        }
        const localManifest =
          currentManifest ??
          buildLocalFallbackManifest({
            candles: rawSource,
            provider: args.activeProvider,
            instrumentType: args.instrumentType,
            strategy: args.activeStrategy,
          });
        args.setDatasetManifest(localManifest);
        const splitRes = await args.ensureSealedSplit(localManifest, rawSource);
        currentManifest = localManifest;
        currentDev = splitRes.devCandles;
        currentSplitId = splitRes.splitId;
        currentHoldoutCount = splitRes.holdoutBarsCount;
      }

      stopGolfWorker();
      const jobId = `golf_${Date.now()}`;
      golfJobIdRef.current = jobId;
      setGolfRunning(true);
      setGolfProgressPct(2);
      setGolfProgressText('Starte Parameter-Golf-Lab auf 80% Entwicklungsdaten...');
      setGolfLiveEvals(0);
      setGolfLiveCacheHits(0);

      const worker = new Worker(
        new URL('../../workers/strategyOptimizer.worker.ts', import.meta.url),
        { type: 'module' }
      );
      golfWorkerRef.current = worker;

      worker.onmessage = (evt: MessageEvent<OptimizerWorkerOutgoing>) => {
        const msg = evt.data;
        if (!msg || msg.jobId !== jobId) return;
        if (msg.type === 'PROGRESS') {
          setGolfProgressText(msg.stage);
          setGolfProgressPct(msg.pct);
          if (msg.realEvaluations !== undefined) setGolfLiveEvals(msg.realEvaluations);
          if (msg.cacheHits !== undefined) setGolfLiveCacheHits(msg.cacheHits);
        } else if (msg.type === 'GOLF_COMPLETE') {
          setActiveManifest(msg.manifest);
          setGolfRunning(false);
          setGolfProgressPct(100);
          setGolfProgressText(`Abgeschlossen (${msg.manifest.status})`);
          persistExperimentManifestApi(msg.manifest);
          worker.terminate();
          golfWorkerRef.current = null;
        } else if (msg.type === 'ERROR') {
          args.onError(msg.error);
          setGolfRunning(false);
          worker.terminate();
          golfWorkerRef.current = null;
        }
      };

      const startMsg: OptimizerWorkerIncoming = {
        type: 'START_GOLF',
        jobId,
        devCandles: currentDev,
        holdoutBarsCount: currentHoldoutCount,
        splitId: currentSplitId,
        datasetManifest: currentManifest,
        strategy: args.activeStrategy,
        provider: args.activeProvider,
        costConfig: args.costConfig,
        bounds: args.boundsV2,
        track: golfTrack,
        algorithms: ['ESG', 'GA', 'SA', 'PSO', 'BO'] as OptimizerAlgorithmId[],
        fitnessMetric: args.fitnessMetric,
        walkForwardMode: args.wfMode,
        devWfWindows: args.nWfWindows,
        trainRatio: 0.6,
        minTotalTrades: args.minTotalTrades,
        minOosTrades: args.minOosTrades,
        budget: golfBudget,
      };
      worker.postMessage(startMsg);
    } catch (err: any) {
      args.onError(err?.message || 'Parameter-Golf Start fehlgeschlagen.');
      setGolfRunning(false);
    }
  }, [args, golfTrack, golfBudget, stopGolfWorker]);

  return {
    golfTrack,
    setGolfTrack,
    golfBudget,
    setGolfBudget,
    golfRunning,
    golfProgressText,
    golfProgressPct,
    golfLiveEvals,
    golfLiveCacheHits,
    activeManifest,
    importedManifests,
    addImportedManifest: (m: ExperimentManifest) => setImportedManifests((prev) => [m, ...prev]),
    handleStartGolf,
    stopGolfWorker,
  };
}
