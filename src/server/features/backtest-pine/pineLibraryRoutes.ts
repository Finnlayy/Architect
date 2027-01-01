import type { Express, Request, Response } from 'express';
import type { StrategyDefinition } from '../../../types/terminal.ts';
import { fetchPineCandles } from '../paper-trading/paperExecutionEngine.ts';
import {
  cancelPineBatchJob,
  getPineBatchJob,
  startPineBatchJob,
} from './pineBatchRunner.ts';
import {
  deletePineLibraryFile,
  readPineLibraryFile,
  savePineLibraryFiles,
  scanPineLibrary,
} from './pineFileLibrary.ts';
import { readCustomCandles } from './walkForwardAudit.ts';

export function registerPineLibraryAndBatchRoutes(app: Express): void {
  // Scan managed .pine folder on demand (manual reload button)
  app.get('/api/pine/files', (_req: Request, res: Response) => {
    try {
      res.json({ success: true, ...scanPineLibrary() });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Pine-Ordner konnte nicht eingelesen werden.',
      });
    }
  });

  // Read a single .pine file strictly inside the managed folder
  app.get('/api/pine/files/read', (req: Request, res: Response) => {
    try {
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const result = readPineLibraryFile(relPath);
      res.json({ success: true, ...result });
    } catch (err: any) {
      const msg = err?.message || 'Pine-Datei konnte nicht gelesen werden.';
      const status = msg.includes('nicht gefunden') ? 404 : 400;
      res.status(status).json({ success: false, error: msg });
    }
  });

  // Multi-file upload into the managed .pine folder
  app.post('/api/pine/files/upload', (req: Request, res: Response) => {
    try {
      const files = req.body?.files;
      const saved = savePineLibraryFiles(files);
      const library = scanPineLibrary();
      res.json({ success: true, saved, library });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Upload der .pine-Dateien fehlgeschlagen.',
      });
    }
  });

  // Delete a single .pine file inside the managed folder
  app.delete('/api/pine/files', (req: Request, res: Response) => {
    try {
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const deleted = deletePineLibraryFile(relPath);
      if (!deleted) {
        return res.status(404).json({ success: false, error: 'Pine-Datei nicht gefunden.' });
      }
      res.json({ success: true, library: scanPineLibrary() });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Pine-Datei konnte nicht gelöscht werden.',
      });
    }
  });

  // Start batch backtest job across selected or all .pine files
  app.post('/api/pine/batch/start', async (req: Request, res: Response) => {
    try {
      const baseStrategy = req.body?.strategy as StrategyDefinition;
      const relativePaths = Array.isArray(req.body?.relativePaths)
        ? req.body.relativePaths.filter((p: unknown): p is string => typeof p === 'string')
        : undefined;
      const customCandles = readCustomCandles(req.body?.customCandles);

      const job = await startPineBatchJob(
        {
          baseStrategy,
          relativePaths,
          customCandles,
          loadSymbol: async (ticker, chart) => {
            const loaded = await fetchPineCandles(
              ticker,
              baseStrategy.timeframe,
              Math.max(chart.length, 320)
            );
            return loaded.candles;
          },
        },
        async (symbol, timeframe, lookbackBars) => {
          const cascade = await fetchPineCandles(symbol, timeframe, lookbackBars);
          return { candles: cascade.candles, provider: cascade.activeProvider };
        }
      );

      res.json({ success: true, job });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Batch-Backtest konnte nicht gestartet werden.',
      });
    }
  });

  app.get('/api/pine/batch/:id', (req: Request, res: Response) => {
    const job = getPineBatchJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Batch-Backtest nicht gefunden.' });
    }
    res.json({ success: true, job });
  });

  app.post('/api/pine/batch/:id/cancel', (req: Request, res: Response) => {
    const job = cancelPineBatchJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, error: 'Batch-Backtest nicht gefunden.' });
    }
    res.json({ success: true, job });
  });
}
