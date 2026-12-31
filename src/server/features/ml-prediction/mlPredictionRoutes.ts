import type { Express, Request, Response } from 'express';
import {
  CANDLE_SEQ_BAR_FEATURES,
  CANDLE_SEQ_STEPS,
  isFiniteMatrix,
} from '../../../shared/mlContracts.ts';
import { getMlStatus, scoreCandleSeq } from '../../mlInferenceBridge.ts';
import {
  getPrediction30mSnapshot,
  resetPrediction30mWeights,
  runDeepTensorAnalysis,
  updatePrediction30mAutoConfig,
} from '../../prediction30mEngine.ts';
import {
  exportTensorDatasetCsv,
  exportTensorDatasetJson,
  getTensorLoopState,
  recordTensorOutcome,
  retrainTensorLoopModel,
  scoreTensorSignal,
  updateTensorLoopConfig,
} from '../../tensorClosedLoopEngine.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';

export function registerTensorLoopRoutes(app: Express): void {
  app.get('/api/tensor-loop/state', (_req: Request, res: Response) => {
    res.json(getTensorLoopState());
  });

  app.post('/api/tensor-loop/config', (req: Request, res: Response) => {
    try {
      const state = updateTensorLoopConfig(req.body || {});
      res.json(state);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Tensor-Loop-Konfiguration ungültig.' });
    }
  });

  app.post('/api/tensor-loop/score', async (req: Request, res: Response) => {
    try {
      if (!req.body || typeof req.body !== 'object' || !Array.isArray(req.body.features)) {
        res.status(400).json({ error: 'Ungültiger 1D-Tensor-Payload.' });
        return;
      }
      const result = await scoreTensorSignal(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Tensor-Scoring fehlgeschlagen.' });
    }
  });

  app.post('/api/tensor-loop/outcome', async (req: Request, res: Response) => {
    try {
      if (!req.body || typeof req.body.sampleId !== 'string') {
        res.status(400).json({ error: 'sampleId fehlt für Outcome-Update.' });
        return;
      }
      const result = await recordTensorOutcome(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Outcome-Update fehlgeschlagen.' });
    }
  });

  app.post('/api/tensor-loop/retrain', async (_req: Request, res: Response) => {
    try {
      const state = await retrainTensorLoopModel();
      res.json(state);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Retraining fehlgeschlagen.' });
    }
  });

  app.get('/api/tensor-loop/export', (req: Request, res: Response) => {
    const format = req.query.format === 'json' ? 'json' : 'csv';
    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="omega_tensor_loop.json"');
      res.send(exportTensorDatasetJson());
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="omega_tensor_loop.csv"');
    res.send(exportTensorDatasetCsv());
  });
}

export function registerMlAndPredictionRoutes(app: Express): void {
  app.get('/api/ml/status', (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, ...getMlStatus() });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || 'ML-Status nicht verfügbar.' });
    }
  });

  app.post('/api/ml/score-candle', async (req: Request, res: Response) => {
    try {
      const seq = req.body?.seq;
      if (!isFiniteMatrix(seq, CANDLE_SEQ_STEPS, CANDLE_SEQ_BAR_FEATURES)) {
        res.status(400).json({
          ok: false,
          model: 'candle_seq_net',
          pUp: null,
          value: null,
          accepted: false,
          modelVersion: null,
          reason: `Sequenz muss ${CANDLE_SEQ_STEPS}x${CANDLE_SEQ_BAR_FEATURES} endliche Zahlen haben`,
        });
        return;
      }
      const result = await scoreCandleSeq(seq);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        model: 'candle_seq_net',
        pUp: null,
        value: null,
        accepted: false,
        modelVersion: null,
        reason: err?.message || 'Kerzennetz-Scoring fehlgeschlagen.',
      });
    }
  });

  app.get('/api/prediction/30m', async (req: Request, res: Response) => {
    try {
      const symbol = String(req.query.symbol || 'BTC/USD').trim() || 'BTC/USD';
      const forceRefresh = req.query.force === '1' || req.query.force === 'true';
      const snapshot = await getPrediction30mSnapshot(symbol, getKrakenMarketPrice, {
        forceRefresh,
      });
      res.json({ ok: true, snapshot });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || '30m-Prognose konnte nicht berechnet werden.',
      });
    }
  });

  app.post('/api/prediction/30m/auto-config', (req: Request, res: Response) => {
    try {
      const autoConfig = updatePrediction30mAutoConfig(req.body || {});
      res.json({ ok: true, autoConfig });
    } catch (err: any) {
      res.status(400).json({
        ok: false,
        error: err?.message || 'Auto-Konfiguration konnte nicht gespeichert werden.',
      });
    }
  });

  app.post('/api/prediction/30m/deep-analysis', async (req: Request, res: Response) => {
    try {
      const symbol = String(req.body?.symbol || 'BTC/USD').trim() || 'BTC/USD';
      const analysis = await runDeepTensorAnalysis(symbol, getKrakenMarketPrice);
      res.json({ ok: true, analysis });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || 'Gemini-Tensor-Analyse fehlgeschlagen.',
      });
    }
  });

  app.post('/api/prediction/30m/weights/reset', (_req: Request, res: Response) => {
    const weights = resetPrediction30mWeights();
    res.json({ ok: true, weights });
  });
}
