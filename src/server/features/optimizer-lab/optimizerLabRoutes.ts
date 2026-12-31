import type { Express, Request, Response } from 'express';
import type { DataProviderId, OHLCVCandle, StrategyDefinition } from '../../../types/terminal.ts';
import type {
  CandidateSpec,
  ExperimentManifest,
  MarketDatasetManifest,
  ResearchOverrideAuditEntry,
} from '../../../types/optimizerContracts.ts';
import { defaultOptimizerLabStore, type OptimizerLabStore } from './optimizerLabService.ts';

function resolveOwnerScope(req: Request): string {
  const headerOwner = String(req.headers['x-omega-owner'] || '').trim();
  if (/^[a-zA-Z0-9_-]{2,64}$/.test(headerOwner)) return headerOwner;
  return 'local-research-owner';
}

export function registerOptimizerLabRoutes(
  app: Express,
  store: OptimizerLabStore = defaultOptimizerLabStore
): void {
  app.post('/api/optimizer-lab/splits', (req: Request, res: Response) => {
    try {
      const ownerId = resolveOwnerScope(req);
      const datasetManifest = req.body?.datasetManifest as MarketDatasetManifest;
      const closedCandles = req.body?.closedCandles as OHLCVCandle[];
      if (!datasetManifest || !Array.isArray(closedCandles) || closedCandles.length < 40) {
        res.status(400).json({
          success: false,
          error: 'datasetManifest und mindestens 40 abgeschlossene Kerzen erforderlich.',
        });
        return;
      }
      const split = store.createSealedSplit({ ownerId, datasetManifest, closedCandles });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, ...split });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Split-Erstellung fehlgeschlagen.' });
    }
  });

  app.get('/api/optimizer-lab/splits/:splitId', (req: Request, res: Response) => {
    const ownerId = resolveOwnerScope(req);
    const summary = store.getSplitSummary(ownerId, String(req.params.splitId || ''));
    if (!summary) {
      res.status(404).json({ success: false, error: 'Split nicht gefunden.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...summary });
  });

  app.post('/api/optimizer-lab/holdout/open', (req: Request, res: Response) => {
    try {
      const ownerId = resolveOwnerScope(req);
      const splitId = String(req.body?.splitId || '');
      const candidate = req.body?.candidate as CandidateSpec;
      const strategy = req.body?.strategy as StrategyDefinition;
      const provider = (String(req.body?.provider || 'BINANCE') as DataProviderId);
      const minOosTrades = Math.max(1, Math.floor(Number(req.body?.minOosTrades || 8)));
      const objectiveMetric = req.body?.objectiveMetric === 'PER' ? 'PER' : 'SHARPE';
      const holdoutSubWindows = req.body?.holdoutSubWindows
        ? Number(req.body.holdoutSubWindows)
        : undefined;

      if (!splitId || !candidate?.candidateId || !strategy?.id) {
        res.status(400).json({
          success: false,
          error: 'splitId, candidate und strategy sind für die Holdout-Prüfung erforderlich.',
        });
        return;
      }

      const result = store.openHoldoutForFrozenCandidate({
        ownerId,
        splitId,
        candidate,
        strategy,
        provider,
        minOosTrades,
        objectiveMetric,
        holdoutSubWindows,
        devTrainDiagnosticSharpe: Number(req.body?.devTrainDiagnosticSharpe || 0),
        devTrainObjective: Number(req.body?.devTrainObjective || 0),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Holdout-Öffnung fehlgeschlagen.' });
    }
  });

  app.get('/api/optimizer-lab/manifests', (req: Request, res: Response) => {
    const ownerId = resolveOwnerScope(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, manifests: store.listManifests(ownerId) });
  });

  app.post('/api/optimizer-lab/manifests', (req: Request, res: Response) => {
    try {
      const ownerId = resolveOwnerScope(req);
      const manifest = req.body?.manifest as ExperimentManifest;
      const saved = store.saveManifest(ownerId, manifest);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, manifest: saved });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Manifest-Speicherung fehlgeschlagen.' });
    }
  });

  app.get('/api/optimizer-lab/overrides', (req: Request, res: Response) => {
    const ownerId = resolveOwnerScope(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, overrides: store.listResearchOverrides(ownerId) });
  });

  app.post('/api/optimizer-lab/overrides', (req: Request, res: Response) => {
    const ownerId = resolveOwnerScope(req);
    const entry = req.body?.entry as ResearchOverrideAuditEntry;
    if (!entry?.overrideId || entry?.tag !== 'RESEARCH_OVERRIDE' || entry?.scope !== 'LOCAL_PAPER_ONLY') {
      res.status(400).json({ success: false, error: 'Ungültiger RESEARCH_OVERRIDE-Audit-Eintrag.' });
      return;
    }
    const saved = store.recordResearchOverride(ownerId, entry);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, entry: saved });
  });
}
