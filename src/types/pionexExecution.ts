export const PIONEX_EXECUTION_CONTRACT_VERSION = 1;

export type PionexMarketType = 'SPOT' | 'PERP';
export type PionexOrderSide = 'BUY' | 'SELL';
export type PionexOrderType = 'MARKET' | 'LIMIT';
export type PionexPositionSide = 'BOTH' | 'LONG' | 'SHORT';
export type PionexExecutionSafetyMode = 'SAFE_DISARMED' | 'LIVE_ARMED';
export type PionexOrderSource = 'TERMINAL_PANEL' | 'RADIAL_MENU' | 'STRATEGY_AUTO' | 'KILL_SWITCH';
export type PionexStrategyAutoMode = 'DRY_RUN' | 'LIVE_AUTO';

export interface PionexSymbolRules {
  symbol: string;
  marketType: PionexMarketType;
  baseCurrency: string;
  quoteCurrency: string;
  basePrecision: number;
  quotePrecision: number;
  minTradeSize: string;
  minAmount: string;
  maxTradeSize?: string;
  enable: boolean;
  fetchedAtUtc: string;
  source: 'PIONEX_COMMON_SYMBOLS' | 'FALLBACK_ESTIMATE';
}

export interface PionexOrderIntent {
  symbol: string;
  marketType: PionexMarketType;
  side: PionexOrderSide;
  type: PionexOrderType;
  /** Quote budget in USDT (used to compute Spot Market BUY amount or convert to base size). */
  notionalUsd?: number;
  /** Explicit base asset quantity (overrides notionalUsd conversion if provided). */
  size?: string;
  /** Required for LIMIT orders; optional reference price for MARKET notional estimation. */
  price?: string;
  /** Perpetual futures position side: BOTH (One-Way) or LONG/SHORT (Hedge). */
  positionSide?: PionexPositionSide;
  /** Perpetual futures only; only allowed when positionSide === 'BOTH'. */
  reduceOnly?: boolean;
  clientOrderId?: string;
  source?: PionexOrderSource;
  /** Must be explicitly true for manual LIVE_ARMED order submission. */
  confirmedLive?: boolean;
}

export interface PionexSignedPayloadPreview {
  method: 'POST' | 'DELETE' | 'GET';
  endpointPath: string;
  body: Record<string, unknown>;
}

export interface PionexOrderValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  marketType: PionexMarketType;
  pionexSymbol: string;
  side: PionexOrderSide;
  type: PionexOrderType;
  roundedPrice: string | null;
  roundedSize: string | null;
  roundedAmount: string | null;
  estimatedNotionalUsd: number | null;
  referencePriceUsed: number | null;
  positionSide?: PionexPositionSide;
  reduceOnly?: boolean;
  clientOrderId: string;
  rules: PionexSymbolRules | null;
  requestPreview: PionexSignedPayloadPreview | null;
}

export interface PionexOrderResult {
  mode: 'DRY_RUN' | 'LIVE';
  accepted: boolean;
  orderId: string | null;
  clientOrderId: string;
  pionexSymbol: string;
  marketType: PionexMarketType;
  side: PionexOrderSide;
  type: PionexOrderType;
  validation: PionexOrderValidationResult;
  message: string;
  timestampUtc: string;
}

export interface PionexOpenOrder {
  orderId: string;
  clientOrderId: string | null;
  symbol: string;
  marketType: PionexMarketType;
  side: PionexOrderSide;
  type: PionexOrderType;
  price: string;
  size: string;
  filledSize: string;
  status: string;
  positionSide?: PionexPositionSide;
  reduceOnly?: boolean;
  createTimeMs: number;
}

export interface PionexStrategyAutoArmConfig {
  enabled: boolean;
  mode: PionexStrategyAutoMode;
  strategyId: string | null;
  strategyName: string | null;
  symbol: string | null;
  marketType: PionexMarketType;
  orderNotionalUsd: number;
  maxOrdersPerHour: number;
  cooldownSec: number;
  ordersFiredLastHour: number;
  lastSignalAtUtc: string | null;
  armedAtUtc: string | null;
  expiresAtUtc: string | null;
}

export interface PionexStrategySignalPayload {
  signalId: string;
  strategyId: string;
  symbol: string;
  kind: 'OPEN' | 'CLOSE';
  side: PionexOrderSide;
  referencePrice?: number;
  reduceOnly?: boolean;
  barTimeMs?: number;
}

export interface PionexExecutionAuditEntry {
  auditId: string;
  timestampUtc: string;
  action:
    | 'DRY_RUN'
    | 'LIVE_ORDER'
    | 'STRATEGY_AUTO_DRY_RUN'
    | 'STRATEGY_AUTO_LIVE'
    | 'CANCEL_ORDER'
    | 'CANCEL_ALL'
    | 'ARM'
    | 'DISARM'
    | 'STRATEGY_ARM'
    | 'STRATEGY_DISARM'
    | 'REJECTED';
  marketType?: PionexMarketType;
  symbol?: string;
  side?: PionexOrderSide;
  orderType?: PionexOrderType;
  notionalUsd?: number | null;
  orderId?: string | null;
  source?: PionexOrderSource;
  summary: string;
}

export interface PionexExecutionStatus {
  contractVersion: number;
  tradeKeysConfigured: boolean;
  readOnlyKeysConfigured: boolean;
  ownerAuthenticated: boolean;
  ownerId: string | null;
  safetyMode: PionexExecutionSafetyMode;
  armedUntilUtc: string | null;
  maxOrderNotionalUsd: number;
  strategyAutoArm: PionexStrategyAutoArmConfig;
  apiManagementUrl: string;
  auditLog: PionexExecutionAuditEntry[];
}
