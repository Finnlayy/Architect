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
import { runOptimizerBenchmarkSuite } from '../engine/quantStrategyEngine';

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

export interface OptimizerWorkerCancelMessage {
  type: 'CANCEL';
  jobId: string;
}

export type OptimizerWorkerIncoming =
  | OptimizerWorkerStartMessage
  | OptimizerWorkerCancelMessage;

export type OptimizerWorkerOutgoing =
  | {
      type: 'PROGRESS';
      jobId: string;
      stage: string;
      pct: number;
      currentAlgo?: OptimizerAlgorithmId;
      completedAlgo?: OptimizerAlgoResult;
    }
  | {
      type: 'COMPLETE';
      jobId: string;
      report: OptimizerBenchmarkReport;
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

self.onmessage = (event: MessageEvent<OptimizerWorkerIncoming>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'CANCEL') {
    abortedJobId = msg.jobId;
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
