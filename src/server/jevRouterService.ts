import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_JEV_ROUTER_POLICY,
  type JevAdxRegime,
  type JevAuditRecord,
  type JevFsmState,
  type JevRouterEvaluationResult,
  type JevRouterPolicyConfig,
  type JevSizingMode,
  type JevTensorSnapshot,
} from '../shared/jevRouterContracts';
import {
  evaluateJevRouterGates,
  evaluateStatisticalBatteryLive,
  validateTensorSnapshot,
} from './jevRouterValidator';
import { fetchCascadedMarketData } from './terminalEngine';
import { getSnapshotForSymbol } from './ccxtLeadLagWatcher';
import { listAllStrategyPaperBooks } from './redisPaperLake';
import type { OHLCVCandle } from '../types/terminal';

const AUDIT_STORE_PATH = path.resolve(process.cwd(), 'data', 'jev-router-paper-audit.json');
const MAX_AUDIT_RECORDS = 50;

interface PersistedJevRouterPaperStore {
  ringSeqBySymbol: Record<string, number>;
  symbolStates: Record<string, JevFsmState>;
  totalEvaluations: number;
  approvedCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  recentAudits: JevAuditRecord[];
}

let cachedStore: PersistedJevRouterPaperStore | null = null;

function createEmptyStore(): PersistedJevRouterPaperStore {
  return {
    ringSeqBySymbol: {},
    symbolStates: {},
    totalEvaluations: 0,
    approvedCount: 0,
    rejectedCount: 0,
    quarantinedCount: 0,
    recentAudits: [],
  };
}

function loadStore(): PersistedJevRouterPaperStore {
  if (cachedStore) return cachedStore;
  try {
    if (fs.existsSync(AUDIT_STORE_PATH)) {
      const raw = fs.readFileSync(AUDIT_STORE_PATH, 'utf8').trim();
      if (raw.length > 0) {
        const parsed = JSON.parse(raw) as Partial<PersistedJevRouterPaperStore>;
        const def = createEmptyStore();
        cachedStore = {
          ringSeqBySymbol: parsed.ringSeqBySymbol ?? def.ringSeqBySymbol,
          symbolStates: parsed.symbolStates ?? def.symbolStates,
          totalEvaluations: Number(parsed.totalEvaluations) || 0,
          approvedCount: Number(parsed.approvedCount) || 0,
          rejectedCount: Number(parsed.rejectedCount) || 0,
          quarantinedCount: Number(parsed.quarantinedCount) || 0,
          recentAudits: Array.isArray(parsed.recentAudits)
            ? parsed.recentAudits.slice(0, MAX_AUDIT_RECORDS)
            : [],
        };
        return cachedStore;
      }
    }
  } catch {
    // Reinitialize cleanly if audit file was unreadable
  }
  cachedStore = createEmptyStore();
  return cachedStore;
}

function persistStore(store: PersistedJevRouterPaperStore): void {
  try {
    fs.mkdirSync(path.dirname(AUDIT_STORE_PATH), { recursive: true });
    const tmp = `${AUDIT_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, AUDIT_STORE_PATH);
  } catch (err: any) {
    console.warn('[JevRouterPaper] Audit persist failed:', err?.message || err);
  }
}

function recordAudit(store: PersistedJevRouterPaperStore, result: JevRouterEvaluationResult): void {
  const rec = result.auditRecord;
  store.totalEvaluations += 1;
  if (result.approved) store.approvedCount += 1;
  else store.rejectedCount += 1;
  if (result.fsmTo === 'QUARANTINED') store.quarantinedCount += 1;
  store.symbolStates[rec.symbol] = result.fsmTo;
  store.recentAudits.unshift(rec);
  if (store.recentAudits.length > MAX_AUDIT_RECORDS) {
    store.recentAudits.length = MAX_AUDIT_RECORDS;
  }
  persistStore(store);
}

/**
 * Enforces PAPER-only safety boundary server-side so client payloads can never
 * unlock live exchange execution on this PAPER router route.
 */
export function enforcePaperModeSnapshot(raw: JevTensorSnapshot): JevTensorSnapshot {
  return {
    ...raw,
    account_risk: {
      ...raw.account_risk,
      mode: 'PAPER',
      live_execution_authorized: false,
    },
  };
}

function calcAtr(candles: OHLCVCandle[], period = 14): number {
  if (candles.length < 2) return 0;
  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    if (Number.isFinite(tr) && tr >= 0) {
      sum += tr;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

function calcEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function inferTickSize(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0.01;
  if (price >= 1000) return 0.1;
  if (price >= 10) return 0.01;
  if (price >= 1) return 0.001;
  if (price >= 0.01) return 0.00001;
  return 0.0000001;
}

function computePaperRiskMetrics(): {
  equityUsd: number;
  activeExposurePct: number;
  drawdownSessionPct: number;
} {
  try {
    const books = listAllStrategyPaperBooks();
    if (!books || books.length === 0) {
      return { equityUsd: 10000, activeExposurePct: 0, drawdownSessionPct: 0 };
    }
    let totalEquity = 0;
    let totalInitial = 0;
    let totalNotional = 0;
    for (const b of books) {
      const cap = Number(b.initial_balance) || 10000;
      const eq = Number(b.current_value) || cap;
      totalInitial += cap;
      totalEquity += eq;
      if (Array.isArray(b.positions)) {
        for (const p of b.positions) {
          const notional =
            Number(p.cost) > 0
              ? Math.abs(Number(p.cost))
              : Math.abs(Number(p.vol) || 0) * (Number(p.entry_price) || 0);
          totalNotional += notional;
        }
      }
    }
    const safeEquity = Math.max(100, totalEquity);
    const activeExposurePct = Number(clamp((totalNotional / safeEquity) * 100, 0, 100).toFixed(2));
    const drawdownSessionPct =
      totalInitial > 0 && totalEquity < totalInitial
        ? Number(clamp(((totalInitial - totalEquity) / totalInitial) * 100, 0, 100).toFixed(2))
        : 0;
    return { equityUsd: Number(safeEquity.toFixed(2)), activeExposurePct, drawdownSessionPct };
  } catch {
    return { equityUsd: 10000, activeExposurePct: 0, drawdownSessionPct: 0 };
  }
}

export async function buildLivePaperTensorSnapshot(
  rawSymbol: string,
  getLiveSpotPrice?: (symbol: string) => number | null
): Promise<
  | { ok: true; snapshot: JevTensorSnapshot; equityUsd: number; dataSource: string }
  | { ok: false; error: string }
> {
  const symbol = (rawSymbol || 'BTC/USD').trim().toUpperCase();
  const store = loadStore();

  const [m1Res, m15Res] = await Promise.all([
    fetchCascadedMarketData(symbol, '1m', 90).catch(() => null),
    fetchCascadedMarketData(symbol, '15m', 60).catch(() => null),
  ]);
  const spotPrice = getLiveSpotPrice ? getLiveSpotPrice(symbol) : null;

  if (!m1Res || m1Res.dataSource === 'SYNTHETIC' || !Array.isArray(m1Res.candles) || m1Res.candles.length < 22) {
    return {
      ok: false,
      error: `Keine bestätigten Live-1m-Kerzen für ${symbol} verfügbar (Fail-Closed).`,
    };
  }

  // Strictly exclude the unclosed live candle to enforce zero look-ahead bias
  const closed1m = m1Res.candles.slice(0, -1);
  const closed15m =
    m15Res && m15Res.dataSource !== 'SYNTHETIC' && Array.isArray(m15Res.candles) && m15Res.candles.length >= 16
      ? m15Res.candles.slice(0, -1)
      : closed1m;

  const lastClosed = closed1m[closed1m.length - 1];
  const refPrice =
    spotPrice !== null && Number.isFinite(spotPrice) && spotPrice > 0 ? spotPrice : lastClosed.close;

  const atr1m = Math.max(calcAtr(closed1m, 14), refPrice * 0.0002);
  const atr15m = Math.max(calcAtr(closed15m, 14), atr1m * 1.5);

  // Orderflow proxies computed from real closed candles + CCXT snapshot
  const deltas: number[] = [];
  for (let i = Math.max(0, closed1m.length - 24); i < closed1m.length; i++) {
    const c = closed1m[i];
    const range = Math.max(1e-9, c.high - c.low);
    const signedBody = (c.close - c.open) / range;
    const vol = Math.max(0, Number(c.volume) || 0);
    deltas.push(signedBody * vol);
  }
  const meanDelta = deltas.length > 0 ? deltas.reduce((a, b) => a + b, 0) / deltas.length : 0;
  const variance =
    deltas.length > 1
      ? deltas.reduce((a, b) => a + (b - meanDelta) ** 2, 0) / (deltas.length - 1)
      : 1;
  const stdDelta = Math.max(1e-9, Math.sqrt(variance));
  const lastDelta = deltas[deltas.length - 1] ?? 0;
  const deltaFlushZ = Number(clamp((lastDelta - meanDelta) / stdDelta, -6, 6).toFixed(3));

  const recentDeltas = deltas.slice(-8);
  const cvdSlopeRaw =
    recentDeltas.length > 0
      ? recentDeltas.reduce((a, b) => a + b, 0) / (stdDelta * recentDeltas.length)
      : 0;
  const cvdSlope = Number(clamp(cvdSlopeRaw, -5, 5).toFixed(3));

  const ccxtSnap = getSnapshotForSymbol(symbol);
  const btcSnap = getSnapshotForSymbol('BTC/USD');
  const ethSnap = getSnapshotForSymbol('ETH/USD');

  const spreadBps =
    ccxtSnap && Number.isFinite(ccxtSnap.spreadBps) && ccxtSnap.spreadBps > 0
      ? Number(ccxtSnap.spreadBps.toFixed(3))
      : 3.0;
  const halfSpread = refPrice * (spreadBps / 20_000);
  const bestBid = Number(Math.max(1e-9, refPrice - halfSpread).toFixed(8));
  const bestAsk = Number((refPrice + halfSpread).toFixed(8));

  const bidAskImbalance = Number(
    clamp(1 + (cvdSlope / 4) * 0.45, 0.25, 3.0).toFixed(3)
  );
  const bookDepthRatioL5 =
    ccxtSnap && Number.isFinite(ccxtSnap.pionexDepthUsd) && ccxtSnap.pionexDepthUsd > 0
      ? Number(clamp(ccxtSnap.pionexDepthUsd / 50_000, 0.25, 5.0).toFixed(3))
      : 1.0;

  // Regime classification from real EMA divergence & ATR ratio
  const closes = closed1m.map((c) => c.close);
  const emaFast = calcEma(closes.slice(-30), 9);
  const emaSlow = calcEma(closes.slice(-50), 21);
  const emaSpreadAtr = Math.abs(emaFast - emaSlow) / Math.max(atr1m, 1e-9);
  const recentAtr = calcAtr(closed1m.slice(-6), 5);
  let adxRegime: JevAdxRegime = 'RANGE';
  if (recentAtr > atr1m * 1.45) {
    adxRegime = 'VOL_EXPANSION';
  } else if (emaSpreadAtr >= 0.45) {
    adxRegime = 'TREND';
  }
  const cosPhiPhase = Number(clamp(((emaFast - emaSlow) / Math.max(atr1m, 1e-9)) * 0.45, -1, 1).toFixed(4));

  const btcEthLeadLag =
    btcSnap &&
    ethSnap &&
    Number.isFinite(btcSnap.leadVenueMoveWindowPct) &&
    Number.isFinite(ethSnap.leadVenueMoveWindowPct)
      ? Number(clamp(btcSnap.leadVenueMoveWindowPct - ethSnap.leadVenueMoveWindowPct, -5, 5).toFixed(4))
      : 0;

  const risk = computePaperRiskMetrics();
  const nextSeq = (store.ringSeqBySymbol[symbol] || 0) + 1;
  store.ringSeqBySymbol[symbol] = nextSeq;
  persistStore(store);

  const snapshot: JevTensorSnapshot = {
    schema_version: '1.0.0',
    symbol,
    utc_ts: new Date().toISOString(),
    event_confirmed: true,
    ring_seq: nextSeq,
    best_bid: bestBid,
    best_ask: bestAsk,
    orderflow: {
      delta_flush_zscore: deltaFlushZ,
      cvd_slope: cvdSlope,
      bid_ask_imbalance_ratio: bidAskImbalance,
      spread_bps: spreadBps,
      book_depth_ratio_l5: bookDepthRatioL5,
    },
    regime: {
      atr_1m: Number(atr1m.toFixed(8)),
      atr_15m_shadow: Number(atr15m.toFixed(8)),
      adx_regime: adxRegime,
      cos_phi_phase_filter: cosPhiPhase,
    },
    cross_asset: {
      btc_eth_lead_lag: btcEthLeadLag,
      funding_rate: 0.0001,
      oi_delta_pct: Number(clamp(ccxtSnap?.leadVenueMoveWindowPct ?? 0, -15, 15).toFixed(3)),
    },
    account_risk: {
      mode: 'PAPER',
      active_exposure_pct: risk.activeExposurePct,
      drawdown_session_pct: risk.drawdownSessionPct,
      quarantine_flag: false,
      slippage_gate_status: spreadBps > 12 ? 'BLOCKED' : spreadBps > 7 ? 'WARN' : 'OPEN',
      live_execution_authorized: false,
    },
  };

  return { ok: true, snapshot, equityUsd: risk.equityUsd, dataSource: m1Res.dataSource };
}

export interface JevRouterPaperStatusResponse {
  enforcedMode: 'PAPER';
  liveExecutionDisabled: true;
  policy: Readonly<JevRouterPolicyConfig>;
  totalEvaluations: number;
  approvedCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  symbolStates: Record<string, JevFsmState>;
  recentAudits: JevAuditRecord[];
}

export function getJevRouterPaperStatus(): JevRouterPaperStatusResponse {
  const store = loadStore();
  return {
    enforcedMode: 'PAPER',
    liveExecutionDisabled: true,
    policy: DEFAULT_JEV_ROUTER_POLICY,
    totalEvaluations: store.totalEvaluations,
    approvedCount: store.approvedCount,
    rejectedCount: store.rejectedCount,
    quarantinedCount: store.quarantinedCount,
    symbolStates: { ...store.symbolStates },
    recentAudits: store.recentAudits.slice(0, 25),
  };
}

export interface EvaluateJevRouterPaperInput {
  symbol?: string;
  snapshot?: JevTensorSnapshot;
  equityUsd?: number;
  sizingMode?: JevSizingMode;
  getLiveSpotPrice?: (symbol: string) => number | null;
}

export interface EvaluateJevRouterPaperResponse {
  ok: boolean;
  enforcedMode: 'PAPER';
  snapshot: JevTensorSnapshot | null;
  batteryLatencyMs: number;
  apiErrorCode: string | null;
  evaluation: JevRouterEvaluationResult | null;
  error?: string;
}

/**
 * End-to-end JEV-Router PAPER evaluation pipeline:
 * 1) Builds confirmed live tensor snapshot (or enforces PAPER on supplied snapshot).
 * 2) Runs pre-battery tensor validation (fail-closed, zero look-ahead).
 * 3) Calls Gemini Decisions API (`gemini-decision-2`, v1beta, 0 output tokens).
 * 4) Evaluates deterministic risk/cost/Net-RR gates & bidirectional ladder builder.
 * 5) Persists immutable PAPER audit trail.
 */
export async function evaluateJevRouterPaper(
  input: EvaluateJevRouterPaperInput
): Promise<EvaluateJevRouterPaperResponse> {
  const store = loadStore();
  const policy = DEFAULT_JEV_ROUTER_POLICY;
  const sizingMode: JevSizingMode = input.sizingMode === 'equal' ? 'equal' : 'pyramid';

  let snapshot: JevTensorSnapshot;
  let equityUsd =
    typeof input.equityUsd === 'number' && Number.isFinite(input.equityUsd) && input.equityUsd > 0
      ? Math.min(10_000_000, input.equityUsd)
      : 10_000;

  if (input.snapshot && typeof input.snapshot === 'object') {
    snapshot = enforcePaperModeSnapshot(input.snapshot);
  } else {
    const built = await buildLivePaperTensorSnapshot(
      input.symbol || 'BTC/USD',
      input.getLiveSpotPrice
    );
    if (!built.ok) {
      return {
        ok: false,
        enforcedMode: 'PAPER',
        snapshot: null,
        batteryLatencyMs: 0,
        apiErrorCode: 'DEGRADED_TENSOR_OR_API',
        evaluation: null,
        error: 'error' in built ? built.error : 'Live-Snapshot konnte nicht erstellt werden.',
      };
    }
    snapshot = enforcePaperModeSnapshot(built.snapshot);
    if (input.equityUsd === undefined) {
      equityUsd = built.equityUsd;
    }
  }

  const nowMs = Date.now();
  const preCheck = validateTensorSnapshot(snapshot, policy, nowMs);
  if (!preCheck.valid) {
    const evaluation = evaluateJevRouterGates(
      snapshot,
      {
        schema_version: '1.0.0',
        model: 'gemini-decision-2',
        Q1_REGIME_VALID: 'CHAOS',
        Q2_EXHAUSTION_CONFIRMED: false,
        Q3_DIRECTION: 'NEUTRAL',
        Q4_ENTRY_MODE: 'NO_TRADE',
        Q5_LADDER_DENSITY: 2,
        Q6_GRID_SPACING_ATR_MULT: 0.5,
        Q7_STOP_SYNC_MODE: 'FIXED_STRUCTURE',
        Q8_CONFIDENCE_SCORE: 0,
        Q9_KILL_REASON: preCheck.killReason ?? 'DEGRADED_TENSOR_OR_API',
      },
      equityUsd,
      policy,
      { nowMs, sizingMode, tickSize: inferTickSize(snapshot.best_ask) }
    );
    recordAudit(store, evaluation);
    return {
      ok: true,
      enforcedMode: 'PAPER',
      snapshot,
      batteryLatencyMs: 0,
      apiErrorCode: null,
      evaluation,
    };
  }

  const battery = await evaluateStatisticalBatteryLive(snapshot, { policy });
  const evaluation = evaluateJevRouterGates(snapshot, battery.decision, equityUsd, policy, {
    nowMs: Date.now(),
    sizingMode,
    tickSize: inferTickSize(snapshot.best_ask),
    apiErrorCode: battery.apiErrorCode,
  });

  recordAudit(store, evaluation);

  return {
    ok: true,
    enforcedMode: 'PAPER',
    snapshot,
    batteryLatencyMs: battery.latencyMs,
    apiErrorCode: battery.apiErrorCode,
    evaluation,
  };
}
