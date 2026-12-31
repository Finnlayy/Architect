import type {
  DataProviderId,
  OHLCVCandle,
  StrategyDefinition,
} from '../../types/terminal';
import type {
  CandidateSpec,
  ExperimentManifest,
  HoldoutLifecycleState,
  InstrumentMarketType,
  MarketDatasetManifest,
  ResearchOverrideAuditEntry,
  ValidationEvidence,
} from '../../types/optimizerContracts';

export interface DeepHistoryApiResponse {
  candles: OHLCVCandle[];
  manifest: MarketDatasetManifest;
}

export interface SealedSplitApiResponse {
  splitId: string;
  devCandles: OHLCVCandle[];
  holdoutBarsCount: number;
  holdoutState: HoldoutLifecycleState;
}

export interface OpenHoldoutApiResponse {
  evidence: ValidationEvidence;
  holdoutState: HoldoutLifecycleState;
}

export async function fetchDeepHistoryApi(args: {
  symbol: string;
  timeframe: string;
  limit: number;
  instrumentType: InstrumentMarketType;
  provider: DataProviderId;
  allowProxy: boolean;
}): Promise<DeepHistoryApiResponse> {
  const params = new URLSearchParams({
    deep: '1',
    symbol: args.symbol,
    timeframe: args.timeframe,
    limit: String(args.limit),
    instrumentType: args.instrumentType,
    venue: args.provider === 'MEXC' ? 'MEXC' : 'BINANCE',
  });
  if (args.allowProxy) params.set('allowProxy', '1');
  const res = await fetch(`/api/market/ohlc?${params.toString()}`);
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || `Deep-History HTTP ${res.status}`);
  }
  return { candles: json.candles, manifest: json.manifest };
}

export async function createSealedSplitApi(
  datasetManifest: MarketDatasetManifest,
  closedCandles: OHLCVCandle[]
): Promise<SealedSplitApiResponse> {
  const res = await fetch('/api/optimizer-lab/splits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ datasetManifest, closedCandles }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || '80/20 Dev/Holdout-Split fehlgeschlagen.');
  }
  return {
    splitId: json.splitId,
    devCandles: json.devCandles,
    holdoutBarsCount: json.holdoutBarsCount,
    holdoutState: json.holdoutState,
  };
}

export async function openHoldoutOnceApi(args: {
  splitId: string;
  candidate: CandidateSpec;
  strategy: StrategyDefinition;
  provider: DataProviderId;
  minOosTrades: number;
  objectiveMetric: 'SHARPE' | 'PER';
}): Promise<OpenHoldoutApiResponse> {
  const res = await fetch('/api/optimizer-lab/holdout/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || 'Holdout-Validierung fehlgeschlagen.');
  }
  return { evidence: json.evidence, holdoutState: json.holdoutState };
}

export function persistExperimentManifestApi(manifest: ExperimentManifest): void {
  fetch('/api/optimizer-lab/manifests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ manifest }),
  }).catch(() => {});
}

export function persistResearchOverrideApi(entry: ResearchOverrideAuditEntry): void {
  fetch('/api/optimizer-lab/overrides', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entry }),
  }).catch(() => {});
}

export function buildLocalFallbackManifest(args: {
  candles: OHLCVCandle[];
  provider: DataProviderId;
  instrumentType: InstrumentMarketType;
  strategy: StrategyDefinition;
}): MarketDatasetManifest {
  const { candles, provider, instrumentType, strategy } = args;
  const firstTime = candles[0]?.time ?? 0;
  const lastTime = candles.length > 0 ? candles[candles.length - 1].time : 0;
  return {
    schemaVersion: 2,
    datasetId: `ds_local_${candles.length}`,
    dataHash: `local_${firstTime}_${lastTime}_${candles.length}`,
    provider,
    venue: provider,
    instrumentType,
    canonicalSymbol: strategy.symbol,
    requestedSymbol: strategy.symbol,
    quoteCurrency: strategy.symbol.split('/')[1] || 'USDT',
    timeframe: strategy.timeframe,
    startTimeUtc: firstTime ? new Date(firstTime).toISOString() : '',
    endTimeUtc: lastTime ? new Date(lastTime).toISOString() : '',
    requestedBars: candles.length,
    closedBarsCount: candles.length,
    excludedOpenBars: 0,
    gaps: [],
    qualityStatus: 'PROXY_DATASET',
    proxyBasisNote: 'Lokaler Fallback-Feed (kein expliziter Deep-History-Abruf).',
    fetchedAtUtc: new Date().toISOString(),
  };
}
