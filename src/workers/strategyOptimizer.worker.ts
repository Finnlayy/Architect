import {
  DataProviderId,
  DataSourceQuality,
  OHLCVCandle,
  OptimizerAlgoResult,
  OptimizerAlgorithmId,
  OptimizerBenchmarkConfig,
  OptimizerBenchmarkReport,
  StrategyDefinition,
} from '../types/terminal';
import type {
  CostConfig,
  ExperimentManifest,
  MarketDatasetManifest,
  OptimizerParamBoundV2,
  ParameterGolfBudget,
  ParameterGolfTrack,
  WalkForwardMode,
} from '../types/optimizerContracts';
import { runOptimizerBenchmarkSuite } from '../engine/quantStrategyEngine';
import { runParameterGolfExperiment } from '../engine/optimizer/parameterGolf';

export interface OptimizerWorkerStartMessage {
  type: 'START';
  jobId: string;
  candles: OHLCVCandle[];
  strategy: StrategyDefinition;
  provider: DataProviderId;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  config: OptimizerBenchmarkConfig;
}

export interface OptimizerWorkerStartGolfMessage {
  type: 'START_GOLF';
  jobId: string;
  devCandles: OHLCVCandle[];
  holdoutBarsCount: number;
  splitId: string;
  datasetManifest: MarketDatasetManifest;
  strategy: StrategyDefinition;
  provider: DataProviderId;
  costConfig: CostConfig;
  bounds: OptimizerParamBoundV2[];
  track: ParameterGolfTrack;
  algorithms: OptimizerAlgorithmId[];
  fitnessMetric: 'SHARPE' | 'PER';
  walkForwardMode: WalkForwardMode;
  devWfWindows: number;
  trainRatio: number;
  minTotalTrades: number;
  minOosTrades: number;
  budget: ParameterGolfBudget;
}

export interface OptimizerWorkerCancelMessage {
  type: 'CANCEL';
  jobId: string;
}

export type OptimizerWorkerIncoming =
  | OptimizerWorkerStartMessage
  | OptimizerWorkerStartGolfMessage
  | OptimizerWorkerCancelMessage;

export type OptimizerWorkerOutgoing =
  | {
      type: 'PROGRESS';
      jobId: string;
      stage: string;
      pct: number;
      currentAlgo?: OptimizerAlgorithmId;
      completedAlgo?: OptimizerAlgoResult;
      realEvaluations?: number;
      cacheHits?: number;
    }
  | {
      type: 'COMPLETE';
      jobId: string;
      report: OptimizerBenchmarkReport;
    }
  | {
      type: 'GOLF_COMPLETE';
      jobId: string;
      manifest: ExperimentManifest;
    }
  | {
      type: 'CANCELLED';
      jobId: string;
    }
  | {
      type: 'ERROR';
      jobId: string;
      error: string;
    };

let abortedJobId: string | null = null;

const yieldToEventLoop = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

self.onmessage = async (event: MessageEvent<OptimizerWorkerIncoming>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'CANCEL') {
    abortedJobId = msg.jobId;
    return;
  }

  if (msg.type === 'START_GOLF') {
    const jobId = msg.jobId;
    abortedJobId = null;
    try {
      const manifest = await runParameterGolfExperiment({
        devCandles: msg.devCandles,
        holdoutBarsCount: msg.holdoutBarsCount,
        splitId: msg.splitId,
        datasetManifest: msg.datasetManifest,
        strategy: msg.strategy,
        provider: msg.provider,
        costConfig: msg.costConfig,
        bounds: msg.bounds,
        track: msg.track,
        algorithms: msg.algorithms,
        fitnessMetric: msg.fitnessMetric,
        walkForwardMode: msg.walkForwardMode,
        devWfWindows: msg.devWfWindows,
        trainRatio: msg.trainRatio,
        minTotalTrades: msg.minTotalTrades,
        minOosTrades: msg.minOosTrades,
        budget: msg.budget,
        shouldAbort: () => abortedJobId === jobId,
        yieldFn: yieldToEventLoop,
        onProgress: (p) => {
          if (abortedJobId === jobId) return;
          const out: OptimizerWorkerOutgoing = {
            type: 'PROGRESS',
            jobId,
            stage: p.stage,
            pct: p.pct,
            realEvaluations: p.realEvaluations,
            cacheHits: p.cacheHits,
          };
          self.postMessage(out);
        },
      });

      const out: OptimizerWorkerOutgoing = {
        type: 'GOLF_COMPLETE',
        jobId,
        manifest,
      };
      self.postMessage(out);
    } catch (err: any) {
      const out: OptimizerWorkerOutgoing = {
        type: 'ERROR',
        jobId,
        error: err?.message || 'Parameter-Golf Berechnung fehlgeschlagen.',
      };
      self.postMessage(out);
    }
    return;
  }

  if (msg.type === 'START') {
    const jobId = msg.jobId;
    abortedJobId = null;

    try {
      if (!Array.isArray(msg.candles) || msg.candles.length < 60) {
        throw new Error(
          `Zu wenige historische Kerzen (${msg.candles?.length || 0}) für Optimierung & Walk-Forward (mindestens 60 benötigt).`
        );
      }

      const report = runOptimizerBenchmarkSuite(
        msg.candles,
        msg.strategy,
        msg.provider,
        msg.config,
        (progress) => {
          if (abortedJobId === jobId) return;
          const out: OptimizerWorkerOutgoing = {
            type: 'PROGRESS',
            jobId,
            ...progress,
          };
          self.postMessage(out);
        },
        () => abortedJobId === jobId
      );

      if (abortedJobId === jobId) {
        const out: OptimizerWorkerOutgoing = { type: 'CANCELLED', jobId };
        self.postMessage(out);
        return;
      }

      const out: OptimizerWorkerOutgoing = {
        type: 'COMPLETE',
        jobId,
        report: {
          ...report,
          dataSource: msg.dataSource ?? (msg.isSynthetic ? 'SYNTHETIC' : 'LIVE'),
          isSynthetic: Boolean(msg.isSynthetic || msg.dataSource === 'SYNTHETIC'),
        },
      };
      self.postMessage(out);
    } catch (err: any) {
      const out: OptimizerWorkerOutgoing = {
        type: 'ERROR',
        jobId,
        error: err?.message || 'Optimizer Worker Berechnung fehlgeschlagen.',
      };
      self.postMessage(out);
    }
  }
};
