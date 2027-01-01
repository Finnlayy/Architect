import express, { type Express } from 'express';
import { PIONEX_IMPORT_LIMITS, type PionexCsvFamily } from '../../../types/pionexWallet';
import { decimalToSafeNumber } from './decimalMath';
import {
  applyNoStoreHeaders,
  OwnerAuthService,
  type AuthenticatedOwnerRequest,
} from './ownerAuthGuard';
import { PionexReadOnlyClient } from './pionexReadOnlyClient';
import { WalletSnapshotService } from './walletSnapshotService';
import { PionexCsvImporterService } from './pionexCsvImporter';

export interface PionexWalletModuleContext {
  auth: OwnerAuthService;
  client: PionexReadOnlyClient;
  snapshotService: WalletSnapshotService;
  importer: PionexCsvImporterService;
}

export function createPionexWalletContext(deps?: {
  storageDir?: string;
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  envGetter?: () => NodeJS.ProcessEnv;
  nowFn?: () => number;
}): PionexWalletModuleContext {
  const auth = new OwnerAuthService(deps?.envGetter);
  const client = new PionexReadOnlyClient({
    fetchFn: deps?.fetchFn,
    envGetter: deps?.envGetter,
    nowFn: deps?.nowFn,
  });
  const snapshotService = new WalletSnapshotService(client, deps?.nowFn);
  const importer = new PionexCsvImporterService(deps?.storageDir);

  auth.registerCacheInvalidator((ownerId) => {
    snapshotService.clearOwnerCache(ownerId);
    importer.clearOwnerTransientState(ownerId);
  });

  return { auth, client, snapshotService, importer };
}

/**
 * Registers strictly READ-ONLY Pionex Wallet & CSV/ZIP Importer routes.
 * ZERO order, quote, transfer, withdrawal, or live execution routes exist here.
 */
export function registerPionexWalletRoutes(
  app: Express,
  ctx: PionexWalletModuleContext = createPionexWalletContext()
): PionexWalletModuleContext {
  const requireOwner = ctx.auth.requireOwnerMiddleware();

  app.get('/api/pionex-wallet/auth/status', (req, res) => {
    applyNoStoreHeaders(res);
    res.json({ success: true, session: ctx.auth.getAuthStatus(req) });
  });

  app.post('/api/pionex-wallet/auth/claim', (req, res) => {
    applyNoStoreHeaders(res);
    try {
      const { ownerId, passcode } = req.body ?? {};
      const session = ctx.auth.claimFirstRunOwner(ownerId || 'owner-primary', passcode);
      res.status(201).json({
        success: true,
        token: session.token,
        ownerId: session.ownerId,
        expiresAtUtc: new Date(session.expiresAtMs).toISOString(),
      });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Eigentümer-Ersteinrichtung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/pionex-wallet/auth/login', (req, res) => {
    applyNoStoreHeaders(res);
    try {
      const { ownerId, passcode } = req.body ?? {};
      const result = ctx.auth.login(ownerId || 'owner-primary', passcode);
      if (!result.ok || !result.session) {
        res.status(result.status).json({ success: false, error: result.error });
        return;
      }
      res.json({
        success: true,
        token: result.session.token,
        ownerId: result.session.ownerId,
        expiresAtUtc: new Date(result.session.expiresAtMs).toISOString(),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || 'Anmeldung fehlgeschlagen.' });
    }
  });

  app.post('/api/pionex-wallet/auth/logout', (req, res) => {
    applyNoStoreHeaders(res);
    const authHeader = req.headers.authorization;
    const token =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : null;
    const { clearedOwnerId } = ctx.auth.logout(token);
    res.json({ success: true, clearedOwnerId });
  });

  app.get('/api/pionex-wallet/snapshot', requireOwner, async (req: AuthenticatedOwnerRequest, res) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const snapshot = await ctx.snapshotService.getSnapshot(req.walletOwner!.ownerId, force);
      res.json({ success: true, snapshot });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Wallet-Snapshot konnte nicht geladen werden.',
      });
    }
  });

  app.post(
    '/api/pionex-wallet/import/preview',
    requireOwner,
    express.json({ limit: '30mb' }),
    (req: AuthenticatedOwnerRequest, res) => {
      try {
        const { fileName, contentBase64 } = req.body ?? {};
        if (typeof fileName !== 'string' || !fileName.trim()) {
          res.status(400).json({ success: false, error: 'Dateiname fehlt.' });
          return;
        }
        if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
          res.status(400).json({ success: false, error: 'Dateiinhalt fehlt.' });
          return;
        }
        const rawBuf = Buffer.from(contentBase64, 'base64');
        if (rawBuf.length > PIONEX_IMPORT_LIMITS.maxUploadBytes) {
          res.status(413).json({
            success: false,
            error: `Upload überschreitet das Limit von ${Math.round(PIONEX_IMPORT_LIMITS.maxUploadBytes / (1024 * 1024))} MiB.`,
          });
          return;
        }
        const preview = ctx.importer.previewImport(req.walletOwner!.ownerId, fileName, rawBuf);
        res.json({ success: true, preview });
      } catch (err: any) {
        res.status(400).json({
          success: false,
          error: err?.message || 'Import-Vorschau fehlgeschlagen.',
        });
      }
    }
  );

  app.post('/api/pionex-wallet/import/commit', requireOwner, (req: AuthenticatedOwnerRequest, res) => {
    try {
      const { previewId, canonicalTradeSource, conflictResolutions } = req.body ?? {};
      if (typeof previewId !== 'string' || !previewId.trim()) {
        res.status(400).json({ success: false, error: 'previewId fehlt.' });
        return;
      }
      const result = ctx.importer.commitImport(req.walletOwner!.ownerId, {
        previewId,
        canonicalTradeSource: (canonicalTradeSource ?? undefined) as PionexCsvFamily | null | undefined,
        conflictResolutions,
      });
      res.status(201).json({ success: true, result });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Import-Commit fehlgeschlagen.',
      });
    }
  });

  app.get('/api/pionex-wallet/journal', requireOwner, (req: AuthenticatedOwnerRequest, res) => {
    try {
      const journal = ctx.importer.getJournal(req.walletOwner!.ownerId);
      res.json({ success: true, ...journal });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Transaktionsjournal konnte nicht geladen werden.',
      });
    }
  });

  app.delete(
    '/api/pionex-wallet/batches/:batchId',
    requireOwner,
    (req: AuthenticatedOwnerRequest, res) => {
      try {
        const result = ctx.importer.rollbackBatch(req.walletOwner!.ownerId, req.params.batchId);
        res.json({ success: true, ...result });
      } catch (err: any) {
        res.status(400).json({
          success: false,
          error: err?.message || 'Batch-Rollback fehlgeschlagen.',
        });
      }
    }
  );

  app.get('/api/pionex-wallet/reconciliation', requireOwner, async (req: AuthenticatedOwnerRequest, res) => {
    try {
      const snapshot = await ctx.snapshotService.getSnapshot(req.walletOwner!.ownerId, false);
      const report = ctx.importer.buildReconciliationReport(req.walletOwner!.ownerId, snapshot);
      res.json({ success: true, report });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Abgleich konnte nicht berechnet werden.',
      });
    }
  });

  // Explicit one-time Paper starting capital snapshot (never continuous live sync)
  app.post('/api/pionex-wallet/paper-snapshot', requireOwner, async (req: AuthenticatedOwnerRequest, res) => {
    try {
      const snapshot = await ctx.snapshotService.getSnapshot(req.walletOwner!.ownerId, false);
      if (snapshot.grandTotal.status !== 'OK' || !snapshot.grandTotal.data) {
        res.status(409).json({
          success: false,
          error: 'Kein aktueller Live-Gesamtsaldo (Status OK) für einen einmaligen Paper-Snapshot verfügbar.',
        });
        return;
      }
      const usdtStr = snapshot.grandTotal.data.grandTotalUsdt;
      const capitalUsd = decimalToSafeNumber(usdtStr);
      if (!Number.isFinite(capitalUsd) || capitalUsd <= 0) {
        res.status(400).json({
          success: false,
          error: 'Gesamtsaldo in USDT muss größer als 0 sein.',
        });
        return;
      }
      res.json({
        success: true,
        paperSnapshot: {
          mode: 'ONE_TIME_PAPER_SNAPSHOT',
          continuousSync: false,
          importedAtUtc: new Date().toISOString(),
          sourceFetchedAtUtc: snapshot.grandTotal.fetchedAtUtc,
          capitalUsdtString: usdtStr,
          capitalUsd: Number(capitalUsd.toFixed(2)),
        },
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Paper-Snapshot konnte nicht erstellt werden.',
      });
    }
  });

  return ctx;
}
