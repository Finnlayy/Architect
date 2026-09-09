/**
 * Bidirectional Kraken / Kraken Pro gateway.
 * Same write interface for PAPER and LIVE — mode switches behavior.
 */

import {
  SymbolRouter,
  type ExecutionMode,
  type KrakenVenue,
} from '../data/symbolRouter';
import type {
  ExecutionOrder,
  JudgeVerdict,
  KrakenAddOrderPayload,
  KrakenOutboundLogEntry,
} from '../types/trading';
import {
  credentialsToPublicStatus,
  resolveKrakenCredentials,
  type CredentialStatus,
} from './krakenCredentials';
import {
  futuresCancelOrder,
  futuresSendOrder,
  probeFuturesAuth,
  probeSpotAuth,
  spotAddOrder,
  spotCancelOrder,
  type PrivateApiResult,
} from './krakenPrivateApi';

export type GatewayWriteAction = 'AddOrder' | 'CancelOrder' | 'AmendOrder';

export interface GatewayWriteRequest {
  action: GatewayWriteAction;
  symbol: string;
  venue?: KrakenVenue;
  side?: 'BUY' | 'SELL';
  ordertype?: 'limit' | 'market';
  volume?: string | number;
  price?: string | number;
  oflags?: string;
  timeinforce?: string;
  userref?: number;
  cl_ord_id?: string;
  txid?: string;
  orderId?: string;
  /** Optional context from orchestrator */
  signalId?: string;
  executionRoute?: string;
  urgency?: 'HIGH' | 'MEDIUM' | 'LOW';
  sliceCount?: number;
  limitPrice?: number;
  maxSlippageBps?: number;
}

export interface GatewayWriteResult {
  mode: ExecutionMode;
  venue: KrakenVenue;
  transmitted: boolean;
  dryRun: boolean;
  authBlocked: boolean;
  ok: boolean;
  error?: string;
  exchangeResponse?: any;
  outbound: KrakenOutboundLogEntry;
}

export interface GatewayStatus {
  executionMode: ExecutionMode;
  liveAllowed: boolean;
  credentials: CredentialStatus;
  universe: {
    spotCount: number;
    proCount: number;
    total: number;
    futuresStatus: string;
    futuresNote: string;
  };
}

function routeToOrderType(route: string): {
  ordertype: 'limit' | 'market';
  oflags?: string;
  timeinforce?: string;
} {
  switch (route) {
    case 'DIRECT_DMA':
      return { ordertype: 'market', oflags: 'fciq' };
    case 'ICEBERG_PASSIVE':
      return { ordertype: 'limit', oflags: 'post', timeinforce: 'GTC' };
    case 'TWAP_SLICER':
    case 'VWAP_ALGO':
      return { ordertype: 'limit', timeinforce: 'IOC' };
    default:
      return { ordertype: 'limit', timeinforce: 'GTC' };
  }
}

class KrakenGatewayImpl {
  private mode: ExecutionMode = 'PAPER';
  private credStatus: CredentialStatus;
  private resolved = resolveKrakenCredentials();

  constructor() {
    this.credStatus = credentialsToPublicStatus(this.resolved);
    const envMode = (process.env.KRAKEN_EXECUTION_MODE || '').toUpperCase();
    if (envMode === 'LIVE' && this.canAttemptLive()) {
      this.mode = 'LIVE';
    } else {
      this.mode = 'PAPER';
    }
  }

  /** Refresh credential handles from env / kraken-cli (no secrets returned) */
  reloadCredentials(): CredentialStatus {
    this.resolved = resolveKrakenCredentials();
    this.credStatus = credentialsToPublicStatus(this.resolved, {
      spotAuth: this.credStatus.spotAuth,
      futuresAuth: this.credStatus.futuresAuth,
      spotAuthMessage: this.credStatus.spotAuthMessage,
      futuresAuthMessage: this.credStatus.futuresAuthMessage,
      lastCheckedAt: this.credStatus.lastCheckedAt,
    });
    if (this.mode === 'LIVE' && !this.canAttemptLive()) {
      this.mode = 'PAPER';
    }
    return this.getCredentialStatus();
  }

  canAttemptLive(): boolean {
    return !!(this.resolved.spot || this.resolved.futures);
  }

  /** Keys present AND last probe not invalid */
  liveReady(): boolean {
    if (!this.canAttemptLive()) return false;
    const spotOk =
      !this.resolved.spot ||
      this.credStatus.spotAuth === 'ok' ||
      this.credStatus.spotAuth === 'unknown';
    const futOk =
      !this.resolved.futures ||
      this.credStatus.futuresAuth === 'ok' ||
      this.credStatus.futuresAuth === 'unknown';
    // Block LIVE submit if we already know auth is invalid
    if (this.credStatus.spotAuth === 'invalid' && this.credStatus.futuresAuth === 'invalid') {
      return false;
    }
    if (
      this.credStatus.spotAuth === 'invalid' &&
      !this.resolved.futures
    ) {
      return false;
    }
    return spotOk || futOk;
  }

  getMode(): ExecutionMode {
    return this.mode;
  }

  setMode(mode: ExecutionMode): { ok: boolean; mode: ExecutionMode; reason?: string } {
    if (mode === 'LIVE') {
      if (!this.canAttemptLive()) {
        return {
          ok: false,
          mode: this.mode,
          reason: 'LIVE blocked: no Kraken credentials configured (env or kraken-cli).',
        };
      }
      // Keys may be present-but-invalid — allow LIVE so writes surface authBlocked clearly
      if (
        this.credStatus.spotAuth === 'invalid' ||
        this.credStatus.futuresAuth === 'invalid'
      ) {
        this.mode = 'LIVE';
        return {
          ok: true,
          mode: this.mode,
          reason:
            'LIVE armed, but last auth probe failed (keys present but invalid). Submits will stay transmitted=false until you rotate via `kraken auth set`.',
        };
      }
    }
    this.mode = mode;
    return { ok: true, mode: this.mode };
  }

  getCredentialStatus(): CredentialStatus {
    return { ...this.credStatus };
  }

  getStatus(): GatewayStatus {
    const snap = SymbolRouter.snapshot();
    return {
      executionMode: this.mode,
      liveAllowed: this.canAttemptLive() && this.credStatus.spotAuth !== 'invalid',
      credentials: this.getCredentialStatus(),
      universe: {
        spotCount: snap.spotCount,
        proCount: snap.proCount,
        total: snap.symbols.length,
        futuresStatus: snap.futuresStatus,
        futuresNote: snap.futuresNote,
      },
    };
  }

  /** Probe private APIs — updates public auth status, never logs secrets */
  async verifyAuth(): Promise<CredentialStatus> {
    const spotAuth: CredentialStatus['spotAuth'] = this.resolved.spot ? 'unknown' : 'unknown';
    let spotResult: PrivateApiResult | null = null;
    let futuresResult: PrivateApiResult | null = null;

    if (this.resolved.spot) {
      spotResult = await probeSpotAuth(this.resolved.spot);
    }
    if (this.resolved.futures) {
      futuresResult = await probeFuturesAuth(this.resolved.futures);
    }

    this.credStatus = credentialsToPublicStatus(this.resolved, {
      spotAuth: !this.resolved.spot
        ? 'unknown'
        : spotResult?.ok
          ? 'ok'
          : spotResult?.authFailure
            ? 'invalid'
            : 'error',
      futuresAuth: !this.resolved.futures
        ? 'unknown'
        : futuresResult?.ok
          ? 'ok'
          : futuresResult?.authFailure
            ? 'invalid'
            : 'error',
      spotAuthMessage: spotResult
        ? spotResult.ok
          ? 'Spot Balance OK'
          : spotResult.error || 'Spot auth failed'
        : 'Spot credentials not configured',
      futuresAuthMessage: futuresResult
        ? futuresResult.ok
          ? 'Futures accounts OK'
          : futuresResult.error || 'Futures auth failed'
        : 'Futures credentials not configured',
      lastCheckedAt: Date.now(),
    });

    // Force PAPER if both invalid
    if (
      this.mode === 'LIVE' &&
      this.credStatus.spotAuth === 'invalid' &&
      (this.credStatus.futuresAuth === 'invalid' || !this.resolved.futures)
    ) {
      this.mode = 'PAPER';
    }

    return this.getCredentialStatus();
  }

  buildAddOrderPayload(req: GatewayWriteRequest): KrakenAddOrderPayload {
    const volume =
      req.volume == null
        ? '0'
        : Number(req.volume) < 1
          ? String(req.volume)
          : String(req.volume);

    const payload: KrakenAddOrderPayload = {
      pair: SymbolRouter.toRestPair(req.symbol),
      type: (req.side === 'SELL' ? 'sell' : 'buy') as 'buy' | 'sell',
      ordertype: req.ordertype || 'limit',
      volume,
      userref: req.userref ?? 1,
      cl_ord_id: req.cl_ord_id || `omega-${Date.now()}`,
    };
    if (payload.ordertype === 'limit' && req.price != null) {
      payload.price = String(req.price);
    }
    if (req.oflags) payload.oflags = req.oflags;
    if (req.timeinforce) payload.timeinforce = req.timeinforce;
    return payload;
  }

  fromExecutionOrder(
    order: ExecutionOrder,
    verdict: JudgeVerdict,
    preferredVenue?: KrakenVenue
  ): GatewayWriteRequest {
    const meta = routeToOrderType(verdict.executionRoute);
    const venue = SymbolRouter.resolveExecutionVenue(order.symbol, preferredVenue);
    return {
      action: 'AddOrder',
      symbol: order.symbol,
      venue,
      side: order.side,
      ordertype: meta.ordertype,
      volume: order.quantity,
      price: verdict.executionParams.limitPrice,
      oflags: meta.oflags,
      timeinforce: meta.timeinforce,
      userref: Math.abs(
        Number.parseInt(order.id.replace(/\D/g, '').slice(-8) || '1', 10)
      ),
      cl_ord_id: order.id,
      signalId: order.signalId,
      executionRoute: verdict.executionRoute,
      urgency: verdict.executionParams.urgency,
      sliceCount: verdict.executionParams.sliceCount,
      limitPrice: verdict.executionParams.limitPrice,
      maxSlippageBps: verdict.executionParams.maxSlippageBps,
      orderId: order.id,
    };
  }

  private makeOutbound(
    req: GatewayWriteRequest,
    venue: KrakenVenue,
    mode: ExecutionMode,
    transmitted: boolean,
    payload: KrakenAddOrderPayload,
    extra?: { error?: string; exchangeResponse?: any; authBlocked?: boolean }
  ): KrakenOutboundLogEntry {
    const endpoint =
      venue === 'Kraken Pro'
        ? 'https://futures.kraken.com/derivatives/api/v3/sendorder'
        : 'https://api.kraken.com/0/private/AddOrder';

    return {
      id: `OUT-${req.orderId || req.cl_ord_id || Date.now()}`,
      timestamp: Date.now(),
      venue,
      mode: mode === 'LIVE' ? 'LIVE' : 'PAPER_DRY_RUN',
      transmitted,
      endpoint,
      method: 'POST',
      orderId: req.orderId || req.cl_ord_id || 'unknown',
      signalId: req.signalId || '',
      symbol: req.symbol,
      side: req.side || 'BUY',
      executionRoute: req.executionRoute || 'UNKNOWN',
      urgency: req.urgency || 'MEDIUM',
      sliceCount: req.sliceCount ?? 1,
      limitPrice: req.limitPrice ?? Number(req.price || 0),
      maxSlippageBps: req.maxSlippageBps ?? 0,
      payload,
      httpBody: new URLSearchParams(
        Object.entries(payload).map(([k, v]) => [k, String(v)])
      ).toString(),
      error: extra?.error,
      exchangeResponse: extra?.exchangeResponse,
      authBlocked: extra?.authBlocked,
    };
  }

  /**
   * Unified write entry — PAPER logs dry-run; LIVE submits when auth allows.
   */
  async write(req: GatewayWriteRequest): Promise<GatewayWriteResult> {
    const venue =
      req.venue ||
      SymbolRouter.resolveExecutionVenue(req.symbol);
    const payload = this.buildAddOrderPayload(req);
    const mode = this.mode;

    if (req.action === 'CancelOrder') {
      return this.cancel(req);
    }

    if (req.action !== 'AddOrder') {
      const outbound = this.makeOutbound(req, venue, mode, false, payload, {
        error: `Unsupported action ${req.action}`,
      });
      return {
        mode,
        venue,
        transmitted: false,
        dryRun: mode === 'PAPER',
        authBlocked: false,
        ok: false,
        error: outbound.error,
        outbound,
      };
    }

    // PAPER AddOrder — dry-run only
    if (mode === 'PAPER') {
      const outbound = this.makeOutbound(req, venue, 'PAPER', false, payload);
      return {
        mode: 'PAPER',
        venue,
        transmitted: false,
        dryRun: true,
        authBlocked: false,
        ok: true,
        outbound,
      };
    }

    // LIVE AddOrder
    const useFutures = venue === 'Kraken Pro';
    const authState = useFutures ? this.credStatus.futuresAuth : this.credStatus.spotAuth;
    const creds = useFutures ? this.resolved.futures : this.resolved.spot;

    if (!creds) {
      const outbound = this.makeOutbound(req, venue, 'LIVE', false, payload, {
        error: `LIVE AddOrder blocked: ${useFutures ? 'futures' : 'spot'} credentials not configured`,
        authBlocked: true,
      });
      return {
        mode: 'LIVE',
        venue,
        transmitted: false,
        dryRun: false,
        authBlocked: true,
        ok: false,
        error: outbound.error,
        outbound,
      };
    }

    if (authState === 'invalid') {
      const msg =
        (useFutures
          ? this.credStatus.futuresAuthMessage
          : this.credStatus.spotAuthMessage) ||
        'Credentials present but invalid — rotate via `kraken auth set`';
      const outbound = this.makeOutbound(req, venue, 'LIVE', false, payload, {
        error: `LIVE blocked (auth invalid): ${msg}`,
        authBlocked: true,
      });
      return {
        mode: 'LIVE',
        venue,
        transmitted: false,
        dryRun: false,
        authBlocked: true,
        ok: false,
        error: outbound.error,
        outbound,
      };
    }

    let result: PrivateApiResult;
    if (useFutures) {
      result = await futuresSendOrder(creds, {
        orderType: payload.ordertype === 'market' ? 'mkt' : 'lmt',
        symbol: SymbolRouter.toFuturesSymbol(req.symbol) || payload.pair,
        side: payload.type === 'buy' ? 'buy' : 'sell',
        size: payload.volume,
        ...(payload.price ? { limitPrice: payload.price } : {}),
      });
    } else {
      result = await spotAddOrder(creds, {
        pair: payload.pair,
        type: payload.type,
        ordertype: payload.ordertype,
        volume: payload.volume,
        ...(payload.price ? { price: payload.price } : {}),
        ...(payload.oflags ? { oflags: payload.oflags } : {}),
        ...(payload.timeinforce ? { timeinforce: payload.timeinforce } : {}),
        userref: payload.userref,
        cl_ord_id: payload.cl_ord_id,
      });
    }

    if (result.authFailure) {
      if (useFutures) {
        this.credStatus = {
          ...this.credStatus,
          futuresAuth: 'invalid',
          futuresAuthMessage: result.error,
          lastCheckedAt: Date.now(),
        };
      } else {
        this.credStatus = {
          ...this.credStatus,
          spotAuth: 'invalid',
          spotAuthMessage: result.error,
          lastCheckedAt: Date.now(),
        };
      }
      this.mode = 'PAPER';
      const outbound = this.makeOutbound(req, venue, 'LIVE', false, payload, {
        error: result.error,
        exchangeResponse: result.data,
        authBlocked: true,
      });
      return {
        mode: 'LIVE',
        venue,
        transmitted: false,
        dryRun: false,
        authBlocked: true,
        ok: false,
        error: result.error,
        exchangeResponse: result.data,
        outbound,
      };
    }

    const outbound = this.makeOutbound(req, venue, 'LIVE', !!result.ok, payload, {
      error: result.ok ? undefined : result.error,
      exchangeResponse: result.data,
    });
    return {
      mode: 'LIVE',
      venue,
      transmitted: !!result.ok,
      dryRun: false,
      authBlocked: false,
      ok: !!result.ok,
      error: result.error,
      exchangeResponse: result.data,
      outbound,
    };
  }

  async cancel(req: GatewayWriteRequest): Promise<GatewayWriteResult> {
    const venue =
      req.venue || SymbolRouter.resolveExecutionVenue(req.symbol);
    const payload = this.buildAddOrderPayload({ ...req, action: 'AddOrder' });

    if (this.mode === 'PAPER') {
      const outbound = this.makeOutbound(req, venue, 'PAPER', false, payload);
      outbound.endpoint =
        venue === 'Kraken Pro'
          ? 'https://futures.kraken.com/derivatives/api/v3/cancelorder'
          : 'https://api.kraken.com/0/private/CancelOrder';
      return {
        mode: 'PAPER',
        venue,
        transmitted: false,
        dryRun: true,
        authBlocked: false,
        ok: true,
        outbound,
      };
    }

    const useFutures = venue === 'Kraken Pro';
    const creds = useFutures ? this.resolved.futures : this.resolved.spot;
    if (!creds) {
      const outbound = this.makeOutbound(req, venue, 'LIVE', false, payload, {
        error: 'Cancel blocked: credentials missing',
        authBlocked: true,
      });
      return {
        mode: 'LIVE',
        venue,
        transmitted: false,
        dryRun: false,
        authBlocked: true,
        ok: false,
        error: outbound.error,
        outbound,
      };
    }

    const result = useFutures
      ? await futuresCancelOrder(creds, req.txid || req.orderId || '')
      : await spotCancelOrder(creds, req.txid || req.orderId || '');

    if (result.authFailure) {
      if (useFutures) {
        this.credStatus = {
          ...this.credStatus,
          futuresAuth: 'invalid',
          futuresAuthMessage: result.error,
          lastCheckedAt: Date.now(),
        };
      } else {
        this.credStatus = {
          ...this.credStatus,
          spotAuth: 'invalid',
          spotAuthMessage: result.error,
          lastCheckedAt: Date.now(),
        };
      }
    }

    const outbound = this.makeOutbound(req, venue, 'LIVE', !!result.ok, payload, {
      error: result.ok ? undefined : result.error,
      exchangeResponse: result.data,
      authBlocked: !!result.authFailure,
    });
    outbound.endpoint =
      venue === 'Kraken Pro'
        ? 'https://futures.kraken.com/derivatives/api/v3/cancelorder'
        : 'https://api.kraken.com/0/private/CancelOrder';

    return {
      mode: 'LIVE',
      venue,
      transmitted: !!result.ok,
      dryRun: false,
      authBlocked: !!result.authFailure,
      ok: !!result.ok,
      error: result.error,
      exchangeResponse: result.data,
      outbound,
    };
  }
}

export const KrakenGateway = new KrakenGatewayImpl();
