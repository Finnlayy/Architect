export type PionexMode = 'PAPER' | 'LIVE';
export interface OrderIntent {
  mode: PionexMode;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT';
  amount?: string;
  size?: string;
  price?: string;
  IOC?: boolean;
}
export type OrderStatus = 'SUBMITTING' | 'OPEN' | 'PARTIALLY_FILLED' | 'FILLED'
  | 'CANCEL_PENDING' | 'CANCELLED' | 'REJECTED' | 'UNKNOWN';
export interface FillRecord {
  id: string;
  price: string;
  size: string;
  fee: string;
  feeCoin: string;
  timestamp: number;
}
export interface OrderRecord {
  id: string;
  owner: string;
  clientOrderId: string;
  exchangeOrderId?: string;
  idempotencyKey: string;
  intent: OrderIntent;
  status: OrderStatus;
  createdAt: number;
  updatedAt: number;
  filledSize: string;
  filledAmount: string;
  fills: FillRecord[];
  reservation: { coin: string; remaining: string };
  feeBps: string;
  error?: string;
  cancelAcknowledged?: boolean;
}
export interface SpotBalance { coin: string; free: string; frozen: string; total: string }
export interface WalletOverview {
  totalInUsdt: string;
  totalInBtc: string;
  groups: { title: string; totalInUsdt: string }[];
}
export interface ReadResult<T> { data: T | null; fetchedAt: number | null; error?: string }
export interface WalletResponse {
  overview: ReadResult<WalletOverview>;
  spot: ReadResult<SpotBalance[]>;
}
export interface SymbolRule {
  symbol: string;
  base: string;
  quote: 'USDT';
  basePrecision: number;
  quotePrecision: number;
  amountPrecision: number;
  minSize: string;
  maxSize: string | null;
  minAmount: string;
}
export interface DepthQuote {
  symbol: string;
  timestamp: number;
  bids: [string, string][];
  asks: [string, string][];
}
export interface PaperAccount {
  initialized: boolean;
  balances: Record<string, { free: string; frozen: string }>;
}
export interface OrderPreview {
  token: string;
  expiresAt: number;
  intent: OrderIntent;
  estimatedPrice: string;
  estimatedNotional: string;
  estimatedFee: string;
  feeBps: string;
  available: string;
  warning: string;
}
export interface PionexStatus {
  configured: boolean;
  storageReady: boolean;
  mode: PionexMode;
  lastVerifiedAt: number | null;
  liveEnabled: boolean;
  liveBlockers: string[];
}
