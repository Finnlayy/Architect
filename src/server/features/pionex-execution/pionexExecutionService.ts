import crypto from 'node:crypto';
import type {
  PionexExecutionAuditEntry,
  PionexExecutionSafetyMode,
  PionexExecutionStatus,
  PionexMarketType,
  PionexOpenOrder,
  PionexOrderIntent,
  PionexOrderResult,
  PionexStrategySignalPayload,
} from '../../../types/pionexExecution.ts';
import { PIONEX_EXECUTION_CONTRACT_VERSION } from '../../../types/pionexExecution.ts';
import { readPionexCredentialsFromEnv } from '../pionex-wallet/pionexReadOnlyClient.ts';
import { PionexTradeClient } from './pionexTradeClient.ts';
import {
  resolvePionexTradeSymbol,
  validateAndBuildPionexOrder,
} from './pionexOrderValidator.ts';
import {
  applyStrategyAutoArmConfig,
  createDefaultStrategyAutoArmState,
  dispatchAutonomousStrategySignal,
  toPublicStrategyAutoArmConfig,
  type ConfigureStrategyAutoArmParams,
  type StrategyAutoArmState,
} from './pionexStrategyAutoBridge.ts';

const PIONEX_API_MANAGEMENT_URL = 'https://www.pionex.com/my-account/api';
const DEFAULT_MAX_ORDER_NOTIONAL_USD = 50;
const HARD_MAX_ORDER_NOTIONAL_USD = 25_000;
const DEFAULT_ARM_TTL_MS = 15 * 60 * 1000; // 15 min manual arm TTL
const MAX_AUDIT_ENTRIES = 25;

interface OwnerExecutionState {
  safetyMode: PionexExecutionSafetyMode;
  armedUntilMs: number | null;
  maxOrderNotionalUsd: number;
  strategyAutoArm: StrategyAutoArmState;
  auditLog: PionexExecutionAuditEntry[];
}

export class PionexExecutionService {
  private readonly client: PionexTradeClient;
  private readonly envGetter: () => NodeJS.ProcessEnv;
  private readonly nowFn: () => number;
  private readonly ownerStates = new Map<string, OwnerExecutionState>();
  private readonly seenSignalIds = new Set<string>();

  constructor(
    client: PionexTradeClient = new PionexTradeClient(),
    deps?: { envGetter?: () => NodeJS.ProcessEnv; nowFn?: () => number }
  ) {
    this.client = client;
    this.envGetter = deps?.envGetter ?? (() => process.env);
    this.nowFn = deps?.nowFn ?? (() => Date.now());
  }

  private getOrCreateState(ownerId: string): OwnerExecutionState {
    let st = this.ownerStates.get(ownerId);
    if (!st) {
      st = {
        safetyMode: 'SAFE_DISARMED',
        armedUntilMs: null,
        maxOrderNotionalUsd: DEFAULT_MAX_ORDER_NOTIONAL_USD,
        strategyAutoArm: createDefaultStrategyAutoArmState(),
        auditLog: [],
      };
      this.ownerStates.set(ownerId, st);
    }
    this.enforceExpiry(st);
    return st;
  }

  private enforceExpiry(st: OwnerExecutionState): void {
    const now = this.nowFn();
    if (st.safetyMode === 'LIVE_ARMED' && st.armedUntilMs !== null && st.armedUntilMs <= now) {
      st.safetyMode = 'SAFE_DISARMED';
      st.armedUntilMs = null;
      if (st.strategyAutoArm.enabled && st.strategyAutoArm.mode === 'LIVE_AUTO') {
        st.strategyAutoArm.enabled = false;
        st.strategyAutoArm.expiresAtMs = null;
      }
      this.pushAudit(st, {
        action: 'DISARM',
        summary: 'Live-Arming automatisch nach Zeitablauf deaktiviert (SAFE_DISARMED).',
      });
    }
    if (
      st.strategyAutoArm.enabled &&
      st.strategyAutoArm.expiresAtMs !== null &&
      st.strategyAutoArm.expiresAtMs <= now
    ) {
      st.strategyAutoArm.enabled = false;
      st.strategyAutoArm.expiresAtMs = null;
      this.pushAudit(st, {
        action: 'STRATEGY_DISARM',
        summary: 'Autonomes Strategie-Arming nach Zeitablauf automatisch deaktiviert.',
      });
    }
    const oneHourAgo = now - 60 * 60 * 1000;
    st.strategyAutoArm.recentOrderTimestampsMs = st.strategyAutoArm.recentOrderTimestampsMs.filter(
      (t) => t > oneHourAgo
    );
  }

  private pushAudit(
    st: OwnerExecutionState,
    entry: Omit<PionexExecutionAuditEntry, 'auditId' | 'timestampUtc'>
  ): void {
    st.auditLog.unshift({
      auditId: `pxa_${crypto.randomBytes(6).toString('hex')}`,
      timestampUtc: new Date(this.nowFn()).toISOString(),
      ...entry,
    });
    if (st.auditLog.length > MAX_AUDIT_ENTRIES) {
      st.auditLog.length = MAX_AUDIT_ENTRIES;
    }
  }

  disarmOwner(ownerId: string, reason = 'Besitzer abgemeldet — Pionex Live-Arming deaktiviert.'): void {
    const st = this.ownerStates.get(ownerId);
    if (!st) return;
    st.safetyMode = 'SAFE_DISARMED';
    st.armedUntilMs = null;
    st.strategyAutoArm.enabled = false;
    st.strategyAutoArm.expiresAtMs = null;
    this.pushAudit(st, { action: 'DISARM', summary: reason });
  }

  getStatus(ownerId: string | null): PionexExecutionStatus {
    const env = this.envGetter();
    const tradeKeysConfigured = this.client.isConfigured();
    const readOnlyKeysConfigured = readPionexCredentialsFromEnv(env) !== null;
    const st = ownerId ? this.getOrCreateState(ownerId) : null;

    return {
      contractVersion: PIONEX_EXECUTION_CONTRACT_VERSION,
      tradeKeysConfigured,
      readOnlyKeysConfigured,
      ownerAuthenticated: Boolean(ownerId),
      ownerId,
      safetyMode: st?.safetyMode ?? 'SAFE_DISARMED',
      armedUntilUtc: st?.armedUntilMs ? new Date(st.armedUntilMs).toISOString() : null,
      maxOrderNotionalUsd: st?.maxOrderNotionalUsd ?? DEFAULT_MAX_ORDER_NOTIONAL_USD,
      strategyAutoArm: toPublicStrategyAutoArmConfig(st?.strategyAutoArm ?? null),
      apiManagementUrl: PIONEX_API_MANAGEMENT_URL,
      auditLog: st ? [...st.auditLog] : [],
    };
  }

  setArmMode(
    ownerId: string,
    params: { mode: PionexExecutionSafetyMode; maxOrderNotionalUsd?: number; ttlMinutes?: number }
  ): PionexExecutionStatus {
    const st = this.getOrCreateState(ownerId);
    if (params.maxOrderNotionalUsd !== undefined) {
      const cap = Number(params.maxOrderNotionalUsd);
      if (!Number.isFinite(cap) || cap < 5 || cap > HARD_MAX_ORDER_NOTIONAL_USD) {
        throw new Error(
          `Max-Order-Limit muss zwischen 5 und ${HARD_MAX_ORDER_NOTIONAL_USD} USDT liegen.`
        );
      }
      st.maxOrderNotionalUsd = Math.round(cap * 100) / 100;
      if (st.strategyAutoArm.orderNotionalUsd > st.maxOrderNotionalUsd) {
        st.strategyAutoArm.orderNotionalUsd = st.maxOrderNotionalUsd;
      }
    }

    if (params.mode === 'LIVE_ARMED') {
      if (!this.client.isConfigured()) {
        throw new Error(
          'Live-Arming blockiert: PIONEX_TRADE_API_KEY und PIONEX_TRADE_API_SECRET fehlen in Settings > Secrets.'
        );
      }
      const ttlMs =
        params.ttlMinutes && Number.isFinite(params.ttlMinutes)
          ? Math.max(5, Math.min(240, params.ttlMinutes)) * 60 * 1000
          : DEFAULT_ARM_TTL_MS;
      st.safetyMode = 'LIVE_ARMED';
      st.armedUntilMs = this.nowFn() + ttlMs;
      this.pushAudit(st, {
        action: 'ARM',
        notionalUsd: st.maxOrderNotionalUsd,
        summary: `Pionex LIVE_ARMED aktiviert (Max $${st.maxOrderNotionalUsd} USDT · gültig bis ${new Date(
          st.armedUntilMs
        ).toLocaleTimeString('de-DE')}).`,
      });
    } else {
      st.safetyMode = 'SAFE_DISARMED';
      st.armedUntilMs = null;
      if (st.strategyAutoArm.enabled && st.strategyAutoArm.mode === 'LIVE_AUTO') {
        st.strategyAutoArm.enabled = false;
        st.strategyAutoArm.expiresAtMs = null;
      }
      this.pushAudit(st, {
        action: 'DISARM',
        summary: 'Pionex auf SAFE_DISARMED (Dry-Run) gesetzt.',
      });
    }
    return this.getStatus(ownerId);
  }

  configureStrategyAutoArm(
    ownerId: string,
    params: ConfigureStrategyAutoArmParams
  ): PionexExecutionStatus {
    const st = this.getOrCreateState(ownerId);
    applyStrategyAutoArmConfig({
      state: st,
      params,
      tradeKeysConfigured: this.client.isConfigured(),
      now: this.nowFn(),
      pushAudit: (entry) => this.pushAudit(st, entry),
    });
    return this.getStatus(ownerId);
  }

  async lookupSymbolRules(marketType: PionexMarketType, rawSymbol: string) {
    const resolved = resolvePionexTradeSymbol(rawSymbol, marketType);
    if ('error' in resolved) return { ok: false as const, error: resolved.error };
    const rules = await this.client.fetchSymbolRules(marketType, resolved.pionexSymbol);
    return { ok: true as const, pionexSymbol: resolved.pionexSymbol, rules };
  }

  async previewOrder(
    ownerId: string | null,
    intent: PionexOrderIntent,
    referencePrice?: number | null
  ): Promise<PionexOrderResult> {
    const st = ownerId ? this.getOrCreateState(ownerId) : null;
    const maxCap = st?.maxOrderNotionalUsd ?? DEFAULT_MAX_ORDER_NOTIONAL_USD;
    const marketType: PionexMarketType = intent.marketType === 'PERP' ? 'PERP' : 'SPOT';
    const resolved = resolvePionexTradeSymbol(intent.symbol, marketType);
    const liveRules = resolved.ok
      ? await this.client.fetchSymbolRules(marketType, resolved.pionexSymbol)
      : null;

    const validation = validateAndBuildPionexOrder({
      intent,
      liveRules,
      referencePrice,
      maxOrderNotionalUsd: maxCap,
    });

    if (st) {
      this.pushAudit(st, {
        action: validation.valid ? 'DRY_RUN' : 'REJECTED',
        marketType: validation.marketType,
        symbol: validation.pionexSymbol,
        side: validation.side,
        orderType: validation.type,
        notionalUsd: validation.estimatedNotionalUsd,
        source: intent.source || 'TERMINAL_PANEL',
        summary: validation.valid
          ? `Dry-Run OK: ${validation.side} ${validation.type} ${validation.pionexSymbol} (~$${validation.estimatedNotionalUsd?.toFixed(2) ?? 'n/a'}).`
          : `Dry-Run abgelehnt: ${validation.errors[0]}`,
      });
    }

    return {
      mode: 'DRY_RUN',
      accepted: validation.valid,
      orderId: null,
      clientOrderId: validation.clientOrderId,
      pionexSymbol: validation.pionexSymbol,
      marketType: validation.marketType,
      side: validation.side,
      type: validation.type,
      validation,
      message: validation.valid
        ? `Dry-Run erfolgreich geprüft (${validation.pionexSymbol}). Es wurde keine echte Börsen-Order gesendet.`
        : validation.errors.join(' '),
      timestampUtc: new Date(this.nowFn()).toISOString(),
    };
  }

  async submitLiveOrder(
    ownerId: string,
    intent: PionexOrderIntent,
    referencePrice?: number | null
  ): Promise<PionexOrderResult> {
    const st = this.getOrCreateState(ownerId);
    const isAutonomous = intent.source === 'STRATEGY_AUTO';

    if (!this.client.isConfigured()) {
      throw new Error(
        'PIONEX_TRADE_API_KEY und PIONEX_TRADE_API_SECRET sind nicht auf dem Server hinterlegt.'
      );
    }
    if (st.safetyMode !== 'LIVE_ARMED') {
      throw new Error(
        'Live-Ausführung blockiert: Pionex steht auf SAFE_DISARMED. Bitte zuerst Live-Arming aktivieren.'
      );
    }
    if (!isAutonomous && !intent.confirmedLive) {
      throw new Error(
        'Live-Order erfordert eine explizite Einzel-Bestätigung (confirmedLive: true).'
      );
    }

    const marketType: PionexMarketType = intent.marketType === 'PERP' ? 'PERP' : 'SPOT';
    const resolved = resolvePionexTradeSymbol(intent.symbol, marketType);
    const liveRules = resolved.ok
      ? await this.client.fetchSymbolRules(marketType, resolved.pionexSymbol)
      : null;

    const validation = validateAndBuildPionexOrder({
      intent,
      liveRules,
      referencePrice,
      maxOrderNotionalUsd: st.maxOrderNotionalUsd,
    });

    if (!validation.valid || !validation.requestPreview) {
      this.pushAudit(st, {
        action: 'REJECTED',
        marketType: validation.marketType,
        symbol: validation.pionexSymbol,
        side: validation.side,
        orderType: validation.type,
        notionalUsd: validation.estimatedNotionalUsd,
        source: intent.source || 'TERMINAL_PANEL',
        summary: `Live-Order blockiert: ${validation.errors[0]}`,
      });
      return {
        mode: 'LIVE',
        accepted: false,
        orderId: null,
        clientOrderId: validation.clientOrderId,
        pionexSymbol: validation.pionexSymbol,
        marketType: validation.marketType,
        side: validation.side,
        type: validation.type,
        validation,
        message: validation.errors.join(' '),
        timestampUtc: new Date(this.nowFn()).toISOString(),
      };
    }

    const apiRes = await this.client.placeOrder(
      validation.marketType,
      validation.requestPreview.body
    );

    if (!apiRes.ok) {
      this.pushAudit(st, {
        action: 'REJECTED',
        marketType: validation.marketType,
        symbol: validation.pionexSymbol,
        side: validation.side,
        orderType: validation.type,
        notionalUsd: validation.estimatedNotionalUsd,
        source: intent.source || 'TERMINAL_PANEL',
        summary: `Pionex Ablehnung: ${apiRes.errorMessage || 'Unbekannter Fehler'}`,
      });
      return {
        mode: 'LIVE',
        accepted: false,
        orderId: null,
        clientOrderId: validation.clientOrderId,
        pionexSymbol: validation.pionexSymbol,
        marketType: validation.marketType,
        side: validation.side,
        type: validation.type,
        validation,
        message: apiRes.errorMessage || 'Pionex Order fehlgeschlagen.',
        timestampUtc: new Date(this.nowFn()).toISOString(),
      };
    }

    const orderId = apiRes.data?.orderId || null;
    this.pushAudit(st, {
      action: isAutonomous ? 'STRATEGY_AUTO_LIVE' : 'LIVE_ORDER',
      marketType: validation.marketType,
      symbol: validation.pionexSymbol,
      side: validation.side,
      orderType: validation.type,
      notionalUsd: validation.estimatedNotionalUsd,
      orderId,
      source: intent.source || 'TERMINAL_PANEL',
      summary: `${isAutonomous ? 'Auto-Strategie' : 'Manuelle'} LIVE-Order ausgeführt: ${validation.side} ${validation.type} ${validation.pionexSymbol} (Order #${orderId || 'ok'}).`,
    });

    return {
      mode: 'LIVE',
      accepted: true,
      orderId,
      clientOrderId: apiRes.data?.clientOrderId || validation.clientOrderId,
      pionexSymbol: validation.pionexSymbol,
      marketType: validation.marketType,
      side: validation.side,
      type: validation.type,
      validation,
      message: `Order erfolgreich an Pionex gesendet (Order-ID: ${orderId || 'bestätigt'}).`,
      timestampUtc: new Date(this.nowFn()).toISOString(),
    };
  }

  async handleAutonomousStrategySignal(signal: PionexStrategySignalPayload) {
    return dispatchAutonomousStrategySignal({
      signal,
      ownerStates: this.ownerStates,
      seenSignalIds: this.seenSignalIds,
      now: this.nowFn(),
      enforceExpiry: (st) => this.enforceExpiry(st),
      pushAudit: (st, entry) => this.pushAudit(st, entry),
      previewOrder: (ownerId, intent, ref) => this.previewOrder(ownerId, intent, ref),
      submitLiveOrder: (ownerId, intent, ref) => this.submitLiveOrder(ownerId, intent, ref),
    });
  }

  async listOpenOrders(
    _ownerId: string,
    symbol?: string
  ): Promise<{ orders: PionexOpenOrder[]; warnings: string[] }> {
    const warnings: string[] = [];
    if (!this.client.isConfigured()) {
      return {
        orders: [],
        warnings: ['PIONEX_TRADE_API_KEY / PIONEX_TRADE_API_SECRET nicht konfiguriert.'],
      };
    }
    const spotSym = symbol ? resolvePionexTradeSymbol(symbol, 'SPOT') : null;
    const perpSym = symbol ? resolvePionexTradeSymbol(symbol, 'PERP') : null;

    const [spotRes, perpRes] = await Promise.all([
      this.client.listOpenOrders('SPOT', spotSym && spotSym.ok ? spotSym.pionexSymbol : undefined),
      this.client.listOpenOrders('PERP', perpSym && perpSym.ok ? perpSym.pionexSymbol : undefined),
    ]);

    const orders: PionexOpenOrder[] = [];
    if (spotRes.ok && spotRes.data) orders.push(...spotRes.data);
    else if (spotRes.errorMessage) warnings.push(`Spot: ${spotRes.errorMessage}`);

    if (perpRes.ok && perpRes.data) orders.push(...perpRes.data);
    else if (perpRes.errorMessage) warnings.push(`Perp: ${perpRes.errorMessage}`);

    orders.sort((a, b) => b.createTimeMs - a.createTimeMs);
    return { orders, warnings };
  }

  async cancelOrder(
    ownerId: string,
    marketType: PionexMarketType,
    symbol: string,
    orderId: string
  ): Promise<{ ok: boolean; message: string }> {
    const st = this.getOrCreateState(ownerId);
    const res = await this.client.cancelOrder(marketType, symbol, orderId);
    this.pushAudit(st, {
      action: res.ok ? 'CANCEL_ORDER' : 'REJECTED',
      marketType,
      symbol,
      orderId,
      summary: res.ok
        ? `Order #${orderId} (${symbol}) storniert.`
        : `Storno für #${orderId} fehlgeschlagen: ${res.errorMessage}`,
    });
    return {
      ok: res.ok,
      message: res.ok ? `Order #${orderId} erfolgreich storniert.` : res.errorMessage || 'Storno fehlgeschlagen.',
    };
  }

  async cancelAllAndOptionallyDisarm(
    ownerId: string,
    params: { symbol?: string; disarm?: boolean; source?: 'TERMINAL_PANEL' | 'KILL_SWITCH' }
  ): Promise<{ canceledCount: number; errors: string[]; status: PionexExecutionStatus }> {
    const st = this.getOrCreateState(ownerId);
    const errors: string[] = [];
    let canceledCount = 0;

    if (this.client.isConfigured()) {
      const { orders, warnings } = await this.listOpenOrders(ownerId, params.symbol);
      errors.push(...warnings);
      for (const order of orders) {
        const c = await this.client.cancelOrder(order.marketType, order.symbol, order.orderId);
        if (c.ok) canceledCount++;
        else if (c.errorMessage) errors.push(`${order.symbol} #${order.orderId}: ${c.errorMessage}`);
      }
    }

    if (params.disarm) {
      st.safetyMode = 'SAFE_DISARMED';
      st.armedUntilMs = null;
      st.strategyAutoArm.enabled = false;
      st.strategyAutoArm.expiresAtMs = null;
    }

    this.pushAudit(st, {
      action: 'CANCEL_ALL',
      symbol: params.symbol,
      source: params.source || 'TERMINAL_PANEL',
      summary: `Cancel-All (${canceledCount} Orders storniert${params.disarm ? ' · Live- & Strategie-Arming deaktiviert' : ''}).`,
    });

    return { canceledCount, errors, status: this.getStatus(ownerId) };
  }
}
