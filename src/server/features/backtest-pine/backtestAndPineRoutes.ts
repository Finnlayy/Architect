import type { Express, Request, Response } from 'express';
import type { PineOptimizeJob, StrategyDefinition } from '../../../types/terminal.ts';
import { getPineLiveSession, startPineLive } from '../../pineLive.ts';
import {
  cancelPineOptimize,
  getPineOptimize,
  startPineOptimize,
} from '../../pineOptimizer.ts';
import {
  paperStoreProblem,
  updateStrategyPaperBookCapital,
} from '../../redisPaperLake.ts';
import {
  loadPersistentStrategyStore,
  runStrategyBacktest,
  savePersistentStrategyStore,
} from '../../terminalEngine.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';
import {
  fetchPineCandles,
  stopPineLiveAtMarket,
} from '../paper-trading/paperExecutionEngine.ts';
import { handleWalkForwardAudit, readCustomCandles } from './walkForwardAudit.ts';
import { registerPineLibraryAndBatchRoutes } from './pineLibraryRoutes.ts';

export function registerBacktestRoutes(app: Express): void {
  app.post('/api/backtest/run', async (req: Request, res: Response) => {
    try {
      const strategy = req.body?.strategy as StrategyDefinition;
      if (!strategy || typeof strategy !== 'object') {
        return res.status(400).json({
          success: false,
          error: 'Ungültige Strategie-Konfiguration übergeben.',
        });
      }

      const validCustomCandles = readCustomCandles(req.body?.customCandles);
      const result = await runStrategyBacktest(strategy, getKrakenMarketPrice, validCustomCandles);

      const store = loadPersistentStrategyStore();
      const existingIdx = store.strategies.findIndex((s) => s.id === strategy.id);
      const updatedStrategies = [...store.strategies];
      if (existingIdx >= 0) {
        updatedStrategies[existingIdx] = { ...strategy, updatedAt: Date.now() };
      } else {
        updatedStrategies.unshift({ ...strategy, updatedAt: Date.now() });
      }
      savePersistentStrategyStore({
        strategies: updatedStrategies,
        lastResults: {
          ...store.lastResults,
          [strategy.id]: result,
        },
        activeStrategyId: strategy.id,
      });

      res.json({ success: true, result });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err.message || 'Backtest-Berechnung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/backtest/walk-forward-audit', handleWalkForwardAudit);
}

const sendPineOptimize = (res: Response, job: PineOptimizeJob | null) =>
  job
    ? res.json({ success: true, job })
    : res.status(404).json({ success: false, error: 'Diese Optimierung gibt es nicht mehr.' });

export function registerStrategyAndPineRoutes(app: Express): void {
  app.get('/api/strategies', (_req: Request, res: Response) => {
    res.json(loadPersistentStrategyStore());
  });

  app.post('/api/strategies', (req: Request, res: Response) => {
    const { strategy, lastResult, activeStrategyId, keepPaperBook } = req.body || {};
    const store = loadPersistentStrategyStore();
    const updatedStrategies = [...store.strategies];

    if (strategy && strategy.id) {
      const idx = updatedStrategies.findIndex((s) => s.id === strategy.id);
      if (idx >= 0) {
        updatedStrategies[idx] = { ...strategy, updatedAt: Date.now() };
      } else {
        updatedStrategies.unshift({ ...strategy, updatedAt: Date.now() });
      }
    }

    const updatedResults = { ...store.lastResults };
    if (lastResult && strategy?.id) {
      updatedResults[strategy.id] = lastResult;
    }

    const saved = savePersistentStrategyStore({
      strategies: updatedStrategies,
      lastResults: updatedResults,
      activeStrategyId: activeStrategyId || strategy?.id || store.activeStrategyId,
    });

    if (strategy?.id && !keepPaperBook && Number.isFinite(Number(strategy.initialCapital))) {
      updateStrategyPaperBookCapital(strategy.id, Number(strategy.initialCapital));
    }

    res.json({ success: true, store: saved });
  });

  app.delete('/api/strategies/:id', async (req: Request, res: Response) => {
    const id = req.params.id;
    await stopPineLiveAtMarket(id);
    const store = loadPersistentStrategyStore();
    const filtered = store.strategies.filter((s) => s.id !== id);
    const updatedResults = { ...store.lastResults };
    delete updatedResults[id];
    const saved = savePersistentStrategyStore({
      strategies: filtered,
      lastResults: updatedResults,
      activeStrategyId: filtered[0]?.id || '',
    });
    res.json({ success: true, store: saved });
  });

  app.get('/api/pine/live/:id', (req: Request, res: Response) => {
    res.json({ success: true, session: getPineLiveSession(req.params.id) });
  });

  app.post('/api/pine/optimize', async (req: Request, res: Response) => {
    try {
      const { strategy, ranges, maxRuns, limits } = req.body || {};
      const customCandles = readCustomCandles(req.body?.customCandles);
      res.json({
        success: true,
        job: await startPineOptimize(
          { strategy, ranges, maxRuns, customCandles, limits },
          fetchPineCandles
        ),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Optimierung fehlgeschlagen.' });
    }
  });

  app.get('/api/pine/optimize/:id', (req: Request, res: Response) => {
    sendPineOptimize(res, getPineOptimize(req.params.id));
  });

  app.post('/api/pine/optimize/:id/cancel', (req: Request, res: Response) => {
    sendPineOptimize(res, cancelPineOptimize(req.params.id));
  });

  app.post('/api/pine/live/start', async (req: Request, res: Response) => {
    try {
      const strategy = req.body?.strategy as StrategyDefinition;
      if (!strategy?.id || !strategy.symbol) {
        throw new Error('Ungültige Strategie-Konfiguration übergeben.');
      }
      if (paperStoreProblem()) throw new Error(paperStoreProblem());
      res.json({ success: true, session: await startPineLive(strategy, fetchPineCandles) });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Start fehlgeschlagen.' });
    }
  });

  app.post('/api/pine/live/stop', async (req: Request, res: Response) => {
    try {
      res.json({
        success: true,
        session: await stopPineLiveAtMarket(String(req.body?.strategyId || '')),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Stopp fehlgeschlagen.' });
    }
  });

  registerPineLibraryAndBatchRoutes(app);
}
