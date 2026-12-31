export const PIONEX_WALLET_CONTRACT_VERSION = 1;

export const PIONEX_IMPORT_LIMITS = {
  maxUploadBytes: 20 * 1024 * 1024, // 20 MiB raw upload
  maxUnpackedBytes: 100 * 1024 * 1024, // 100 MiB unpacked total
  maxFilesPerUpload: 20,
  maxTotalRows: 100_000,
} as const;

export type WalletPartStatus = 'OK' | 'STALE' | 'UNAVAILABLE' | 'NOT_CONFIGURED';

export interface WalletPartEnvelope<T> {
  status: WalletPartStatus;
  data: T | null;
  fetchedAtUtc: string | null;
  source: string;
  currency: string;
  error?: string;
}

export interface WalletAccountGroup {
  groupKey: string;
  label: string;
  isKnownGroup: boolean;
  totalUsdt: string;
  totalBtc: string | null;
}

export interface WalletGrandTotalData {
  grandTotalUsdt: string;
  grandTotalBtc: string | null;
  groups: WalletAccountGroup[];
}

export interface WalletSpotAssetRow {
  coin: string;
  free: string;
  frozen: string;
  total: string;
}

export interface WalletSpotBalancesData {
  assets: WalletSpotAssetRow[];
  nonZeroCount: number;
  totalCount: number;
}

export interface WalletSnapshot {
  schemaVersion: 1;
  readOnly: true;
  accountScope: 'SERVER_CONFIGURED_SINGLE_ACCOUNT';
  ownerId: string;
  generatedAtUtc: string;
  grandTotal: WalletPartEnvelope<WalletGrandTotalData>;
  spotBalances: WalletPartEnvelope<WalletSpotBalancesData>;
  rateLimitedUntilUtc: string | null;
  pollRecommendedMs: number;
}

export const PIONEX_CSV_FAMILIES = [
  'trading',
  'raw-trading-details',
  'deposit-withdraw',
  'dust-collector',
  'staking',
  'structured-products',
  'position_futures',
  'others',
  'for-cointracker',
  'for-cointracking',
] as const;

export type PionexCsvFamily = (typeof PIONEX_CSV_FAMILIES)[number];

export type WalletLedgerEventType =
  | 'TRADE_BUY'
  | 'TRADE_SELL'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'DUST_CONVERSION'
  | 'STAKING_REWARD'
  | 'STRUCTURED_PRODUCT'
  | 'FUTURES_POSITION_SUMMARY'
  | 'OTHER';

export type WalletLedgerEventStatus =
  | 'POSTED'
  | 'QUARANTINED'
  | 'EXCLUDED_ALTERNATIVE_SOURCE';

export interface WalletLedgerEvent {
  eventId: string;
  batchId: string;
  ownerId: string;
  sourceFamily: PionexCsvFamily;
  sourceFile: string;
  timestampUtc: string;
  eventType: WalletLedgerEventType;
  status: WalletLedgerEventStatus;
  quarantineReason?: string;
  asset: string;
  amount: string;
  quoteAsset: string | null;
  quoteAmount: string | null;
  feeAsset: string | null;
  feeAmount: string | null;
  side: 'BUY' | 'SELL' | 'IN' | 'OUT' | 'NEUTRAL' | null;
  accountBucket: string;
  externalId: string | null;
  taxIdUnverified: boolean;
  contentHash: string;
  note?: string;
}

export interface ImportFilePreviewSummary {
  fileName: string;
  family: PionexCsvFamily | 'UNKNOWN';
  rowCount: number;
  validRows: number;
  quarantinedRows: number;
  errorRows: number;
  minTimestampUtc: string | null;
  maxTimestampUtc: string | null;
  fileSha256: string;
}

export interface ImportConflictCandidate {
  conflictId: string;
  incomingEvent: WalletLedgerEvent;
  existingEventId: string;
  reason: string;
}

export interface ImportPreviewResult {
  schemaVersion: 1;
  previewId: string;
  ownerId: string;
  uploadFileName: string;
  createdAtUtc: string;
  status: 'READY_TO_COMMIT' | 'EMPTY_IMPORT' | 'CONFLICTS_REQUIRE_REVIEW';
  files: ImportFilePreviewSummary[];
  totalRows: number;
  readyNewEventsCount: number;
  duplicateSkipCount: number;
  quarantinedCount: number;
  errorCount: number;
  parseErrors: string[];
  minTimestampUtc: string | null;
  maxTimestampUtc: string | null;
  availableTradeSources: PionexCsvFamily[];
  recommendedCanonicalTradeSource: PionexCsvFamily | null;
  conflicts: ImportConflictCandidate[];
}

export interface ImportBatchRecord {
  batchId: string;
  ownerId: string;
  uploadedAtUtc: string;
  uploadFileName: string;
  canonicalTradeSource: PionexCsvFamily | null;
  fileSummaries: ImportFilePreviewSummary[];
  committedEventCount: number;
  quarantinedEventCount: number;
  skippedDuplicateCount: number;
  excludedAlternativeSourceCount: number;
  status: 'COMMITTED' | 'ROLLED_BACK';
  rolledBackAtUtc?: string;
}

export interface ImportCommitResult {
  schemaVersion: 1;
  batch: ImportBatchRecord;
  committedEventCount: number;
  skippedDuplicateCount: number;
  quarantinedEventCount: number;
  excludedAlternativeSourceCount: number;
}

export interface ReconciliationAssetRow {
  asset: string;
  ledgerNetFlow: string;
  liveSpotTotal: string | null;
  delta: string | null;
  note: string;
}

export interface ReconciliationReport {
  schemaVersion: 1;
  ownerId: string;
  generatedAtUtc: string;
  status: 'RECONCILED' | 'UNRECONCILED';
  openingBalancesVerified: boolean;
  reasons: string[];
  quarantinedCount: number;
  excludedAlternativeSourceCount: number;
  assets: ReconciliationAssetRow[];
}

export interface OwnerAuthSessionInfo {
  schemaVersion: 1;
  authenticated: boolean;
  ownerId: string | null;
  authMode: 'ENV_PASSCODE' | 'FIRST_RUN_CLAIM';
  configured: boolean;
  sessionExpiresAtUtc: string | null;
}
