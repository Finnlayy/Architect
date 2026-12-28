export type Direction = 'LONG' | 'SHORT' | 'FLAT';

export type GateStatus = 'PASSED' | 'REJECTED' | 'MODIFIED';

export interface StrategyAgent {
  id: string;
  name: string;
  type: 'MOMENTUM' | 'MEAN_REVERSION' | 'MICROSTRUCTURE' | 'VOL_ARB' | 'DEEP_RL';
  weight: number; // 0 to 1
  winRate: number;
  sharpeRatio: number;
  activeSignalsCount: number;
  description: string;
  parameters: Record<string, number | string>;
}

export interface RawSignal {
  id: string;
  timestamp: number;
  strategyId: string;
  strategyName: string;
  symbol: string;
  direction: Direction;
  confidence: number; // 0.0 to 1.0
  expectedAlphaBps: number;
  timeHorizonSec: number;
  suggestedSizeUsd: number;
  rawMetrics: {
    zScore?: number;
    imbalanceRatio?: number;
    volRatio?: number;
    entropy?: number;
    [key: string]: number | undefined;
  };
}

export interface GateResult {
  gateId: 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8';
  name: string;
  passed: boolean;
  reason?: string;
  metricValue?: number;
  threshold?: number;
}

export interface JudgeVerdict {
  signalId: string;
  timestamp: number;
  status: GateStatus;
  approvedSizeUsd: number;
  originalSizeUsd: number;
  scaleFactor: number; // 0.0 to 1.0
  symbol: string;
  direction: Direction;
  strategyId: string;
  failedGate?: string;
  gateResults: GateResult[];
  executionRoute: 'DIRECT_DMA' | 'TWAP_SLICER' | 'VWAP_ALGO' | 'ICEBERG_PASSIVE';
  executionParams: {
    sliceCount: number;
    urgency: 'HIGH' | 'MEDIUM' | 'LOW';
    limitPrice: number;
    maxSlippageBps: number;
  };
}

export interface Position {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice: number;
  currentPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  allocatedUsd: number;
  openedAt: number;
  strategyId: string;
  stopLossPrice: number;
  takeProfitPrice: number;
}

export interface ExecutionOrder {
  id: string;
  signalId: string;
  timestamp: number;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  filledPrice: number;
  slippageBps: number;
  feeUsd: number;
  status: 'FILLED' | 'CANCELLED';
  executionRoute: string;
}

/** Kraken AddOrder-shaped payload (PAPER dry-run or LIVE submit). */
export interface KrakenAddOrderPayload {
  pair: string;
  type: 'buy' | 'sell';
  ordertype: 'limit' | 'market';
  volume: string;
  price?: string;
  oflags?: string;
  timeinforce?: string;
  userref: number;
  cl_ord_id: string;
}

export interface KrakenOutboundLogEntry {
  id: string;
  timestamp: number;
  venue: 'Kraken Pro' | 'Kraken';
  /** PAPER_DRY_RUN = simulated; LIVE = real private API attempt */
  mode: 'PAPER_DRY_RUN' | 'LIVE';
  /** true only when exchange accepted the private API call */
  transmitted: boolean;
  endpoint: string;
  method: 'POST';
  orderId: string;
  signalId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  executionRoute: string;
  urgency: 'HIGH' | 'MEDIUM' | 'LOW';
  sliceCount: number;
  limitPrice: number;
  maxSlippageBps: number;
  payload: KrakenAddOrderPayload;
  httpBody: string;
  /** Exchange or gateway error (safe — never contains secrets) */
  error?: string;
  exchangeResponse?: unknown;
  /** Credentials present but rejected / missing for venue */
  authBlocked?: boolean;
}

export interface PortfolioState {
  cashUsd: number;
  navUsd: number;
  grossLeverage: number;
  netLeverage: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  peakNav: number;
  currentDrawdownPct: number;
  maxDrawdownPct: number;
  dailyPnlPct: number;
  sharpeRatio: number;
  var99Usd: number; // 99% 1-day Value at Risk
  cvar99Usd: number; // Conditional VaR / Expected Shortfall
  positions: Position[];
}

export interface OrderbookEntry {
  price: number;
  size: number;
  total: number;
}

export interface OrderbookData {
  symbol: string;
  lastPrice: number;
  priceChange24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  spread: number;
  spreadBps: number;
  bids: OrderbookEntry[];
  asks: OrderbookEntry[];
  recentTrades: {
    id: string;
    price: number;
    size: number;
    side: 'BUY' | 'SELL';
    timestamp: number;
  }[];
  ohlc?: import('../engine/ohlcMetrics').OhlcMetrics;
}

export interface DriveBlueprintItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: string;
  description?: string;
  webViewLink?: string;
  contentSnippet?: string;
  isBlueprintMatch: boolean;
}

export interface JudgeConfig {
  maxGrossLeverage: number; // e.g. 3.0x
  maxAssetConcentrationPct: number; // e.g. 20%
  kellyFraction: number; // e.g. 0.5 (Half-Kelly)
  maxDailyDrawdownPct: number; // e.g. 2.5%
  maxTotalDrawdownPct: number; // e.g. 6.0%
  maxAdvParticipationPct: number; // e.g. 1.5%
  maxSpreadBpsThreshold: number; // e.g. 8 bps
  volatilityCeilingAtrRatio: number; // e.g. 2.5x
  cvarLimitUsd: number; // e.g. $25,000
  signalMaxLatencyMs: number; // e.g. 500ms
}

export interface WorkerBotMetrics {
  investment: number;
  currency: string;
  investmentEur?: number;
  realizedProfit: number;
  profitCycleType?: string;
  dcaRangeMin: number;
  dcaRangeMax: number;
  dcaSteps: number;
  dcaOrdersTriggered: number;
  fundingFees: number;
  liquidationPrice: number;
  liquidationDistancePct: number;
}

export interface WorkerBotRuntime {
  days: number;
  hours: number;
  minutes: number;
  cycles: number;
  cycleProgressPct?: number;
}

export interface WorkerBotUnrealizedPnL {
  value: number;
  percentage: number;
}

export type BotStatus =
  | 'active'
  | 'paused'
  | 'completed'
  | 'liquidated'
  | 'stopped'
  | 'ACTIVE'
  | 'PAUSED'
  | 'IDLE';

export interface WorkerBotData {
  id: string; // e.g. 'BOT-7742'
  name: string; // e.g. 'DCA Bot Alpha'
  exchange: string; // e.g. 'Kraken Pro' | 'Kraken'
  status: BotStatus;
  pair: string; // e.g. 'HYPE/USD', 'BTC/USD'
  strategy: string; // e.g. 'PERPETUAL FUTURES · DCA STRATEGY'
  direction: 'LONG' | 'SHORT';
  leverage: number; // e.g. 75

  // Live P&L
  unrealizedPnL: WorkerBotUnrealizedPnL;
  entryPrice: number;
  currentPrice: number;

  // 2x3 Metrik-Raster
  metrics: WorkerBotMetrics;

  // Footer & Performance
  runtime: WorkerBotRuntime;
  totalProfit: number;
  roi: number;
  apr: number;
  lastUpdate: Date | string;
  statusText?: string;
  linkedStrategyId?: string;

  // History & Lifecycle fields
  finishReason?: 'TAKE_PROFIT' | 'MANUAL_STOP' | 'LIQUIDATED' | 'STOP_LOSS' | string;
  finishedAt?: string;
  durationFormatted?: string;

  // Optional flattened convenience accessors
  symbol?: string;
  instrumentType?: string;
  investmentUsd?: number;
  investmentEur?: number;
  unrealizedPnlUsd?: number;
  unrealizedPnlPct?: number;
  currentProfitUsd?: number;
  totalProfitUsd?: number;
  roiPct?: number;
  aprPct?: number;
  dcaOrdersTriggered?: number;
  lastUpdated?: string;
  liquidationPrice?: number;
  liquidationDistancePct?: number;
  cyclesCompleted?: number;
  cycleProgressPct?: number;
  runtimeDays?: number;
  runtimeHours?: number;
  dcaRangeLow?: number;
  dcaRangeHigh?: number;
}

export type WorkerBot = WorkerBotData;

export interface WorkerBotTickPayload {
  id: string;
  currentPrice?: number;
  unrealizedPnL?: {
    value: number;
    percentage: number;
  };
  metrics?: Partial<WorkerBotMetrics>;
  runtime?: Partial<WorkerBotRuntime>;
  totalProfit?: number;
  roi?: number;
  apr?: number;
  status?: 'active' | 'paused' | 'ACTIVE' | 'PAUSED' | 'IDLE';
  statusText?: string;
  lastUpdate?: string | Date;
}

export interface WorkerBotWsMessage {
  type: 'TICK_UPDATE' | 'BOT_STATUS_CHANGED' | 'SYNC_ALL_BOTS' | 'COMMAND_ACK' | 'BOT_FINISHED';
  payload: any;
  timestamp?: number;
}

export interface WorkerBotCommand {
  type: 'TOGGLE_STATUS' | 'SET_LEVERAGE' | 'UPDATE_DCA_RANGE' | 'REBALANCE';
  botId: string;
  params?: Record<string, any>;
  timestamp: number;
}

// ---------------------------------------------------------------------------
// TradingAgents-inspired extensions: Bull/Bear debate, LLM risk veto,
// decision journal with realized-PnL reflections.
// ---------------------------------------------------------------------------

export interface DebateRound {
  round: number;
  bull: string;
  bear: string;
}

export interface JournalReflection {
  entryId: string;
  symbol: string;
  outcome: 'WIN' | 'LOSS' | 'FLAT';
  realizedPnlPct: number;
  reflection: string;
}

export interface DebateResult {
  signalId?: string;
  symbol: string;
  direction: Direction;
  rounds: DebateRound[];
  maxRounds: number;
  bullScore: number; // 0..10
  bearScore: number; // 0..10
  consensus: 'BULLISH' | 'BEARISH' | 'MIXED';
  summary: string;
  usedLlm: boolean;
  reflectionsInjected: JournalReflection[];
  timestamp: number;
}

export interface RiskVetoReport {
  signalId?: string;
  symbol: string;
  decision: 'APPROVE' | 'MODIFY' | 'VETO';
  confidence: number; // 0..1
  riskFlags: string[];
  report: string;
  gateContext: { gateId: string; passed: boolean; reason?: string }[];
  usedLlm: boolean;
  timestamp: number;
}

export interface DecisionJournalEntry {
  id: string;
  timestamp: number;
  symbol: string;
  direction: Direction;
  strategyId: string;
  suggestedSizeUsd: number;
  approvedSizeUsd: number;
  status: GateStatus; // M-gate verdict status
  riskDecision: 'APPROVE' | 'MODIFY' | 'VETO';
  debateConsensus: DebateResult['consensus'];
  thesis: string; // judge/risk rationale snapshot
  entryPrice: number | null;
  // settlement & reflection (TradingAgents-style memory)
  settled: boolean;
  settledAt?: number;
  exitPrice?: number;
  realizedPnlUsd?: number;
  realizedPnlPct?: number;
  outcome?: 'WIN' | 'LOSS' | 'FLAT';
  reflection?: string;
  reflectionGeneratedAt?: number;
}

export type ConnectionEventType =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'RECONNECT_SCHEDULED'
  | 'HANDSHAKE_INIT'
  | 'FALLBACK_SSE'
  | 'MANUAL_RECONNECT'
  | 'ERROR';

export type ConnectionSeverity = 'SUCCESS' | 'WARNING' | 'ERROR' | 'INFO';

export interface ConnectionEvent {
  id: string;
  timestamp: number;
  type: ConnectionEventType;
  severity: ConnectionSeverity;
  port: number;
  endpoint: string;
  attempt: number;
  code?: number;
  reason: string;
  details?: string;
  backoffDelayMs?: number | null;
  latencyMs?: number;
}

