import type { Express, Request, Response } from 'express';
import {
  fetchFinanceNewsFeed,
  scanPionexUniverse,
} from '../../pionexAndNewsEngine.ts';
import {
  configureScreenerSchedule,
  getCmcIntelligenceData,
  getScreenerScheduleStatus,
  refreshCmcIntelligenceData,
  runScheduledScreenerCycle,
} from '../../terminalEngine.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';

export async function buildStudioMarketSnapshot(activeSymbol?: string) {
  const screener = getScreenerScheduleStatus();
  const [cmc, pionex, news] = await Promise.all([
    getCmcIntelligenceData(getKrakenMarketPrice, false),
    scanPionexUniverse(false),
    fetchFinanceNewsFeed(false),
  ]);
  return {
    activeSymbol,
    screener,
    cmc,
    pionex,
    news,
  };
}

export function registerCmcRoutes(app: Express): void {
  app.get('/api/cmc/intelligence', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const payload = await getCmcIntelligenceData(getKrakenMarketPrice, force);
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({
        error: err.message || 'CoinMarketCap Intelligence Abruf fehlgeschlagen.',
      });
    }
  });

  app.post('/api/cmc/refresh', async (_req: Request, res: Response) => {
    try {
      const payload = await refreshCmcIntelligenceData(getKrakenMarketPrice);
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({
        error: err.message || 'CoinMarketCap Refresh fehlgeschlagen.',
      });
    }
  });
}

export function registerPionexAndNewsRoutes(app: Express): void {
  app.get('/api/pionex/universe', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const payload = await scanPionexUniverse(force);
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Pionex Universum-Scan fehlgeschlagen.',
      });
    }
  });

  app.post('/api/pionex/scan', async (_req: Request, res: Response) => {
    try {
      const payload = await scanPionexUniverse(true);
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Manueller Pionex-Scan fehlgeschlagen.',
      });
    }
  });

  app.get('/api/news/finance', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const payload = await fetchFinanceNewsFeed(force);
      res.json(payload);
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Yahoo & MSN Finance News Abruf fehlgeschlagen.',
      });
    }
  });
}

export function registerScreenerRoutes(app: Express): void {
  app.get('/api/screener/schedule', (_req: Request, res: Response) => {
    const status = getScreenerScheduleStatus();
    if (status.tickers.length === 0) {
      res.json(runScheduledScreenerCycle(getKrakenMarketPrice));
    } else {
      res.json(status);
    }
  });

  app.post('/api/screener/schedule', (req: Request, res: Response) => {
    const { enabled, intervalSec } = req.body || {};
    const status = configureScreenerSchedule({ enabled, intervalSec }, getKrakenMarketPrice);
    res.json(status);
  });

  app.post('/api/screener/run-now', (_req: Request, res: Response) => {
    const status = runScheduledScreenerCycle(getKrakenMarketPrice);
    res.json(status);
  });
}
