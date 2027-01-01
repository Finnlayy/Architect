import type {
  PionexExecutionAuditEntry,
  PionexExecutionSafetyMode,
  PionexMarketType,
  PionexOrderIntent,
  PionexOrderResult,
  PionexStrategyAutoArmConfig,
  PionexStrategyAutoMode,
  PionexStrategySignalPayload,
} from '../../../types/pionexExecution.ts';
import {
  buildDeterministicClientOrderId,
  resolvePionexTradeSymbol,
} from './pionexOrderValidator.ts';

export const DEFAULT_STRATEGY_ARM_TTL_MS = 4 * 60 * 60 * 1000; // 4h autonomous strategy arm TTL
const MAX_SEEN_SIGNALS = 500;

export interface StrategyAutoArmState {
  enabled: boolean;
  mode: PionexStrategyAutoMode;
  strategyId: string | null;
  strategyName: string | null;
  symbol: string | null;
  marketType: PionexMarketType;
  orderNotionalUsd: number;
  maxOrdersPerHour: number;
  cooldownSec: number;
  recentOrderTimestampsMs: number[];
  lastSignalAtMs: number | null;
  armedAtMs: number | null;
  expiresAtMs: number | null;
}

export interface StrategyArmOwnerState {
  safetyMode: PionexExecutionSafetyMode;
  armedUntilMs: number | null;
  maxOrderNotionalUsd: number;
  strategyAutoArm: StrategyAutoArmState;
}

export interface ConfigureStrategyAutoArmParams {
  enabled: boolean;
  mode?: PionexStrategyAutoMode;
  strategyId?: string;
  strategyName?: string;
  symbol?: string;
  marketType?: PionexMarketType;
  orderNotionalUsd?: number;
  maxOrdersPerHour?: number;
  cooldownSec?: number;
  acknowledgeAutonomousRisk?: boolean;
}

export function createDefaultStrategyAutoArmState(): StrategyAutoArmState {
  return {
    enabled: false,
    mode: 'DRY_RUN',
    strategyId: null,
    strategyName: null,
    symbol: null,
    marketType: 'SPOT',
    orderNotionalUsd: 25,
    maxOrdersPerHour: 6,
    cooldownSec: 30,
    recentOrderTimestampsMs: [],
    lastSignalAtMs: null,
    armedAtMs: null,
    expiresAtMs: null,
  };
}

export function toPublicStrategyAutoArmConfig(
  st: StrategyAutoArmState | null
): PionexStrategyAutoArmConfig {
  const src = st ?? createDefaultStrategyAutoArmState();
  return {
    enabled: src.enabled,
    mode: src.mode,
    strategyId: src.strategyId,
    strategyName: src.strategyName,
    symbol: src.symbol,
    marketType: src.marketType,
    orderNotionalUsd: src.orderNotionalUsd,
    maxOrdersPerHour: src.maxOrdersPerHour,
    cooldownSec: src.cooldownSec,
    ordersFiredLastHour: src.recentOrderTimestampsMs.length,
    lastSignalAtUtc: src.lastSignalAtMs ? new Date(src.lastSignalAtMs).toISOString() : null,
    armedAtUtc: src.armedAtMs ? new Date(src.armedAtMs).toISOString() : null,
    expiresAtUtc: src.expiresAtMs ? new Date(src.expiresAtMs).toISOString() : null,
  };
}

export function applyStrategyAutoArmConfig(args: {
  state: StrategyArmOwnerState;
  params: ConfigureStrategyAutoArmParams;
  tradeKeysConfigured: boolean;
  now: number;
  pushAudit: (entry: Omit<PionexExecutionAuditEntry, 'auditId' | 'timestampUtc'>) => void;
}): void {
  const { state, params, tradeKeysConfigured, now, pushAudit } = args;

  if (!params.enabled) {
    state.strategyAutoArm.enabled = false;
    state.strategyAutoArm.expiresAtMs = null;
    pushAudit({
      action: 'STRATEGY_DISARM',
      summary: 'Autonome Pionex-Strategie-Ausführung deaktiviert.',
    });
    return;
  }

  const mode: PionexStrategyAutoMode = params.mode === 'LIVE_AUTO' ? 'LIVE_AUTO' : 'DRY_RUN';
  const strategyId = String(params.strategyId || '').trim();
  const symbol = String(params.symbol || '').trim();
  const marketType: PionexMarketType = params.marketType === 'PERP' ? 'PERP' : 'SPOT';

  if (!strategyId || !symbol) {
    throw new Error('Für Strategie-Arming müssen strategyId und symbol angegeben werden.');
  }
  const symCheck = resolvePionexTradeSymbol(symbol, marketType);
  if ('error' in symCheck) {
    throw new Error(symCheck.error);
  }

  const notional = Number(params.orderNotionalUsd ?? state.strategyAutoArm.orderNotionalUsd);
  if (!Number.isFinite(notional) || notional < 5 || notional > state.maxOrderNotionalUsd) {
    throw new Error(
      `Strategie-Ordergröße ($${notional}) muss zwischen 5 USDT und dem Max-Order-Limit ($${state.maxOrderNotionalUsd} USDT) liegen.`
    );
  }

  if (mode === 'LIVE_AUTO') {
    if (!tradeKeysConfigured) {
      throw new Error(
        'Autonomes LIVE_AUTO blockiert: PIONEX_TRADE_API_KEY / PIONEX_TRADE_API_SECRET fehlen.'
      );
    }
    if (state.safetyMode !== 'LIVE_ARMED') {
      throw new Error(
        'Bitte schalte zuerst das globale Pionex Live-Arming (LIVE_ARMED) aktiv, bevor autonomes LIVE_AUTO aktiviert wird.'
      );
    }
    if (!params.acknowledgeAutonomousRisk) {
      throw new Error(
        'Explizite Risiko-Bestätigung (acknowledgeAutonomousRisk) für autonomes LIVE_AUTO erforderlich.'
      );
    }
    const targetExpiry = now + DEFAULT_STRATEGY_ARM_TTL_MS;
    if (!state.armedUntilMs || state.armedUntilMs < targetExpiry) {
      state.armedUntilMs = targetExpiry;
    }
  }

  state.strategyAutoArm = {
    ...state.strategyAutoArm,
    enabled: true,
    mode,
    strategyId,
    strategyName: String(params.strategyName || strategyId),
    symbol,
    marketType,
    orderNotionalUsd: Math.round(notional * 100) / 100,
    maxOrdersPerHour: Math.max(1, Math.min(30, Math.floor(Number(params.maxOrdersPerHour ?? 6)))),
    cooldownSec: Math.max(5, Math.min(3600, Math.floor(Number(params.cooldownSec ?? 30)))),
    armedAtMs: now,
    expiresAtMs: now + DEFAULT_STRATEGY_ARM_TTL_MS,
  };

  pushAudit({
    action: 'STRATEGY_ARM',
    marketType,
    symbol: symCheck.pionexSymbol,
    notionalUsd: state.strategyAutoArm.orderNotionalUsd,
    source: 'STRATEGY_AUTO',
    summary: `Strategie "${state.strategyAutoArm.strategyName}" für ${symCheck.pionexSymbol} (${mode}, $${state.strategyAutoArm.orderNotionalUsd}/Order) gearmt.`,
  });
}

export async function dispatchAutonomousStrategySignal<TState extends StrategyArmOwnerState>(args: {
  signal: PionexStrategySignalPayload;
  ownerStates: Map<string, TState>;
  seenSignalIds: Set<string>;
  now: number;
  enforceExpiry: (st: TState) => void;
  pushAudit: (st: TState, entry: Omit<PionexExecutionAuditEntry, 'auditId' | 'timestampUtc'>) => void;
  previewOrder: (ownerId: string, intent: PionexOrderIntent, referencePrice?: number | null) => Promise<PionexOrderResult>;
  submitLiveOrder: (ownerId: string, intent: PionexOrderIntent, referencePrice?: number | null) => Promise<PionexOrderResult>;
}): Promise<{ dispatched: boolean; mode?: 'DRY_RUN' | 'LIVE'; reason: string; result?: PionexOrderResult }> {
  const { signal, ownerStates, seenSignalIds, now, enforceExpiry, pushAudit, previewOrder, submitLiveOrder } = args;

  if (!signal.signalId || seenSignalIds.has(signal.signalId)) {
    return { dispatched: false, reason: 'DUPLICATE_SIGNAL_IGNORED' };
  }

  let matchedOwner: string | null = null;
  let matchedState: TState | null = null;

  for (const [ownerId, st] of ownerStates.entries()) {
    enforceExpiry(st);
    const auto = st.strategyAutoArm;
    if (!auto.enabled || !auto.strategyId || !auto.symbol) continue;
    if (auto.strategyId !== signal.strategyId) continue;

    const armedSym = resolvePionexTradeSymbol(auto.symbol, auto.marketType);
    const sigSym = resolvePionexTradeSymbol(signal.symbol, auto.marketType);
    if (!armedSym.ok || !sigSym.ok || armedSym.pionexSymbol !== sigSym.pionexSymbol) continue;

    matchedOwner = ownerId;
    matchedState = st;
    break;
  }

  if (!matchedOwner || !matchedState) {
    return { dispatched: false, reason: 'NO_ARMED_STRATEGY_MATCH' };
  }

  const auto = matchedState.strategyAutoArm;
  if (auto.lastSignalAtMs !== null && now - auto.lastSignalAtMs < auto.cooldownSec * 1000) {
    pushAudit(matchedState, {
      action: 'REJECTED',
      marketType: auto.marketType,
      symbol: signal.symbol,
      side: signal.side,
      source: 'STRATEGY_AUTO',
      summary: `Strategie-Signal wegen Cooldown (${auto.cooldownSec}s) übersprungen.`,
    });
    return { dispatched: false, reason: 'COOLDOWN_ACTIVE' };
  }

  if (auto.recentOrderTimestampsMs.length >= auto.maxOrdersPerHour) {
    pushAudit(matchedState, {
      action: 'REJECTED',
      marketType: auto.marketType,
      symbol: signal.symbol,
      side: signal.side,
      source: 'STRATEGY_AUTO',
      summary: `Stündliches Strategie-Orderlimit (${auto.maxOrdersPerHour}/h) erreicht.`,
    });
    return { dispatched: false, reason: 'HOURLY_RATE_LIMIT_REACHED' };
  }

  seenSignalIds.add(signal.signalId);
  if (seenSignalIds.size > MAX_SEEN_SIGNALS) {
    const oldest = seenSignalIds.values().next().value;
    if (oldest) seenSignalIds.delete(oldest);
  }

  const intent: PionexOrderIntent = {
    symbol: auto.symbol || signal.symbol,
    marketType: auto.marketType,
    side: signal.side,
    type: 'MARKET',
    notionalUsd: auto.orderNotionalUsd,
    positionSide: auto.marketType === 'PERP' ? 'BOTH' : undefined,
    reduceOnly: auto.marketType === 'PERP' ? Boolean(signal.reduceOnly || signal.kind === 'CLOSE') : undefined,
    clientOrderId: buildDeterministicClientOrderId('OMGAUTO', signal.signalId),
    source: 'STRATEGY_AUTO',
    confirmedLive: auto.mode === 'LIVE_AUTO',
  };

  auto.lastSignalAtMs = now;
  auto.recentOrderTimestampsMs.push(now);

  if (auto.mode === 'DRY_RUN' || matchedState.safetyMode !== 'LIVE_ARMED') {
    const res = await previewOrder(matchedOwner, intent, signal.referencePrice);
    pushAudit(matchedState, {
      action: 'STRATEGY_AUTO_DRY_RUN',
      marketType: res.marketType,
      symbol: res.pionexSymbol,
      side: res.side,
      orderType: res.type,
      notionalUsd: res.validation.estimatedNotionalUsd,
      source: 'STRATEGY_AUTO',
      summary: `Auto-Strategie Dry-Run (${signal.kind}): ${res.side} ${res.pionexSymbol} — ${res.accepted ? 'VALID' : res.message}`,
    });
    return { dispatched: true, mode: 'DRY_RUN', reason: 'STRATEGY_DRY_RUN', result: res };
  }

  const res = await submitLiveOrder(matchedOwner, intent, signal.referencePrice);
  return {
    dispatched: res.accepted,
    mode: 'LIVE',
    reason: res.accepted ? 'STRATEGY_LIVE_EXECUTED' : 'STRATEGY_LIVE_REJECTED',
    result: res,
  };
}
