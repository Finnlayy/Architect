import type { Express } from 'express';
import type {
  PionexExecutionSafetyMode,
  PionexMarketType,
  PionexOrderIntent,
  PionexStrategySignalPayload,
} from '../../../types/pionexExecution.ts';
import {
  applyNoStoreHeaders,
  type AuthenticatedOwnerRequest,
  type OwnerAuthService,
} from '../pionex-wallet/ownerAuthGuard.ts';
import { registerPineLiveSignalListener } from '../../pineLive.ts';
import { PionexTradeClient } from './pionexTradeClient.ts';
import { PionexExecutionService } from './pionexExecutionService.ts';

export interface PionexExecutionModuleContext {
  client: PionexTradeClient;
  service: PionexExecutionService;
  unsubscribePineLive: () => void;
}

export function createPionexExecutionContext(deps?: {
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  envGetter?: () => NodeJS.ProcessEnv;
  nowFn?: () => number;
  hookPineLive?: boolean;
}): PionexExecutionModuleContext {
  const client = new PionexTradeClient({
    fetchFn: deps?.fetchFn,
    envGetter: deps?.envGetter,
    nowFn: deps?.nowFn,
  });
  const service = new PionexExecutionService(client, {
    envGetter: deps?.envGetter,
    nowFn: deps?.nowFn,
  });
  const unsubscribePineLive =
    deps?.hookPineLive === false
      ? () => {}
      : registerPineLiveSignalListener((evt) => service.handleAutonomousStrategySignal(evt));

  return { client, service, unsubscribePineLive };
}

/**
 * Registers direct Pionex Spot & Perpetual Futures order execution routes
 * (Dry-Run preview, manual LIVE_ARMED orders, autonomous Strategy Auto-Arming,
 * open order management, and Kill-Switch cancel-all/disarm).
 */
export function registerPionexExecutionRoutes(
  app: Express,
  auth: OwnerAuthService,
  ctx: PionexExecutionModuleContext = createPionexExecutionContext()
): PionexExecutionModuleContext {
  const requireOwner = auth.requireOwnerMiddleware();

  // Owner logout immediately disarms manual & autonomous live execution
  auth.registerCacheInvalidator((ownerId) => {
    ctx.service.disarmOwner(ownerId);
  });

  app.get('/api/pionex-execution/status', (req, res) => {
    applyNoStoreHeaders(res);
    const session = auth.resolveTokenFromRequest(req);
    const status = ctx.service.getStatus(session?.ownerId ?? null);
    res.json({ success: true, status });
  });

  app.get('/api/pionex-execution/symbols', async (req, res) => {
    applyNoStoreHeaders(res);
    try {
      const marketType: PionexMarketType =
        String(req.query.marketType || 'SPOT').toUpperCase() === 'PERP' ? 'PERP' : 'SPOT';
      const symbol = String(req.query.symbol || '').trim();
      if (!symbol) {
        res.status(400).json({ success: false, error: 'Parameter symbol fehlt.' });
        return;
      }
      const lookup = await ctx.service.lookupSymbolRules(marketType, symbol);
      if (!lookup.ok) {
        res.status(400).json({ success: false, error: lookup.error });
        return;
      }
      res.json({ success: true, ...lookup });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Symbol-Regeln konnten nicht geladen werden.',
      });
    }
  });

  app.post('/api/pionex-execution/arm', requireOwner, (req: AuthenticatedOwnerRequest, res) => {
    try {
      const { mode, maxOrderNotionalUsd, ttlMinutes } = req.body ?? {};
      const nextMode: PionexExecutionSafetyMode =
        mode === 'LIVE_ARMED' ? 'LIVE_ARMED' : 'SAFE_DISARMED';
      const status = ctx.service.setArmMode(req.walletOwner!.ownerId, {
        mode: nextMode,
        maxOrderNotionalUsd:
          maxOrderNotionalUsd !== undefined ? Number(maxOrderNotionalUsd) : undefined,
        ttlMinutes: ttlMinutes !== undefined ? Number(ttlMinutes) : undefined,
      });
      res.json({ success: true, status });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Arming-Status konnte nicht aktualisiert werden.',
      });
    }
  });

  app.post(
    '/api/pionex-execution/strategy-arm',
    requireOwner,
    (req: AuthenticatedOwnerRequest, res) => {
      try {
        const body = req.body ?? {};
        const status = ctx.service.configureStrategyAutoArm(req.walletOwner!.ownerId, {
          enabled: Boolean(body.enabled),
          mode: body.mode === 'LIVE_AUTO' ? 'LIVE_AUTO' : 'DRY_RUN',
          strategyId: body.strategyId,
          strategyName: body.strategyName,
          symbol: body.symbol,
          marketType: body.marketType === 'PERP' ? 'PERP' : 'SPOT',
          orderNotionalUsd:
            body.orderNotionalUsd !== undefined ? Number(body.orderNotionalUsd) : undefined,
          maxOrdersPerHour:
            body.maxOrdersPerHour !== undefined ? Number(body.maxOrdersPerHour) : undefined,
          cooldownSec: body.cooldownSec !== undefined ? Number(body.cooldownSec) : undefined,
          acknowledgeAutonomousRisk: Boolean(body.acknowledgeAutonomousRisk),
        });
        res.json({ success: true, status });
      } catch (err: any) {
        res.status(400).json({
          success: false,
          error: err?.message || 'Strategie-Auto-Arming fehlgeschlagen.',
        });
      }
    }
  );

  app.post('/api/pionex-execution/preview', async (req, res) => {
    applyNoStoreHeaders(res);
    try {
      const session = auth.resolveTokenFromRequest(req);
      const { intent, referencePrice } = req.body ?? {};
      if (!intent || typeof intent !== 'object') {
        res.status(400).json({ success: false, error: 'Order-Intent fehlt.' });
        return;
      }
      const result = await ctx.service.previewOrder(
        session?.ownerId ?? null,
        intent as PionexOrderIntent,
        referencePrice !== undefined ? Number(referencePrice) : null
      );
      res.json({ success: true, result });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Dry-Run-Vorschau fehlgeschlagen.',
      });
    }
  });

  app.post('/api/pionex-execution/order', requireOwner, async (req: AuthenticatedOwnerRequest, res) => {
    try {
      const { intent, referencePrice } = req.body ?? {};
      if (!intent || typeof intent !== 'object') {
        res.status(400).json({ success: false, error: 'Order-Intent fehlt.' });
        return;
      }
      const result = await ctx.service.submitLiveOrder(
        req.walletOwner!.ownerId,
        intent as PionexOrderIntent,
        referencePrice !== undefined ? Number(referencePrice) : null
      );
      res.status(result.accepted ? 200 : 422).json({
        success: result.accepted,
        result,
        status: ctx.service.getStatus(req.walletOwner!.ownerId),
      });
    } catch (err: any) {
      res.status(403).json({
        success: false,
        error: err?.message || 'Live-Order blockiert.',
      });
    }
  });

  app.post(
    '/api/pionex-execution/strategy-signal',
    requireOwner,
    async (req: AuthenticatedOwnerRequest, res) => {
      try {
        const signal = req.body?.signal as PionexStrategySignalPayload | undefined;
        if (!signal || !signal.signalId || !signal.strategyId || !signal.symbol) {
          res.status(400).json({
            success: false,
            error: 'Ungültiges Strategie-Signal (signalId, strategyId, symbol erforderlich).',
          });
          return;
        }
        const outcome = await ctx.service.handleAutonomousStrategySignal(signal);
        res.json({
          success: true,
          outcome,
          status: ctx.service.getStatus(req.walletOwner!.ownerId),
        });
      } catch (err: any) {
        res.status(400).json({
          success: false,
          error: err?.message || 'Strategie-Signal konnte nicht verarbeitet werden.',
        });
      }
    }
  );

  app.get(
    '/api/pionex-execution/open-orders',
    requireOwner,
    async (req: AuthenticatedOwnerRequest, res) => {
      try {
        const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : undefined;
        const data = await ctx.service.listOpenOrders(req.walletOwner!.ownerId, symbol || undefined);
        res.json({ success: true, ...data });
      } catch (err: any) {
        res.status(500).json({
          success: false,
          error: err?.message || 'Offene Pionex-Orders konnten nicht geladen werden.',
        });
      }
    }
  );

  app.post(
    '/api/pionex-execution/cancel',
    requireOwner,
    async (req: AuthenticatedOwnerRequest, res) => {
      try {
        const { marketType, symbol, orderId } = req.body ?? {};
        if (!symbol || !orderId) {
          res.status(400).json({ success: false, error: 'symbol und orderId sind erforderlich.' });
          return;
        }
        const mt: PionexMarketType = marketType === 'PERP' ? 'PERP' : 'SPOT';
        const outcome = await ctx.service.cancelOrder(
          req.walletOwner!.ownerId,
          mt,
          String(symbol),
          String(orderId)
        );
        res.status(outcome.ok ? 200 : 400).json({
          success: outcome.ok,
          ...outcome,
          status: ctx.service.getStatus(req.walletOwner!.ownerId),
        });
      } catch (err: any) {
        res.status(400).json({
          success: false,
          error: err?.message || 'Order-Storno fehlgeschlagen.',
        });
      }
    }
  );

  app.post(
    '/api/pionex-execution/cancel-all',
    requireOwner,
    async (req: AuthenticatedOwnerRequest, res) => {
      try {
        const { symbol, disarm, source } = req.body ?? {};
        const outcome = await ctx.service.cancelAllAndOptionallyDisarm(req.walletOwner!.ownerId, {
          symbol: typeof symbol === 'string' && symbol.trim() ? symbol.trim() : undefined,
          disarm: Boolean(disarm),
          source: source === 'KILL_SWITCH' ? 'KILL_SWITCH' : 'TERMINAL_PANEL',
        });
        res.json({ success: true, ...outcome });
      } catch (err: any) {
        res.status(500).json({
          success: false,
          error: err?.message || 'Cancel-All fehlgeschlagen.',
        });
      }
    }
  );

  return ctx;
}
