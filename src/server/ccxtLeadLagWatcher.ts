import {
  AgentLessonRule,
  CcxtVenueId,
  CcxtVenueQuote,
  DualLoopMarketType,
  LeadLagPairSnapshot,
  LeadLagWatcherStatus,
} from '../types/terminal';
import { scanPionexUniverse } from './pionexAndNewsEngine';
import {
  canExecuteDualLoopSymbol,
  getDualLoopConfig,
  getLessonsMemory,
  getLiveLeadLagSnapshots,
  setLiveLeadLagSnapshots,
} from './multiAgentStore';

export const TRACKED_LEAD_LAG_ASSETS = [
  'BTC',
  'ETH',
  'SOL',
  'XRP',
  'DOGE',
  'SUI',
  'PEPE',
  'BNB',
] as const;

export interface MissedOpportunityEventInput {
  canonicalSymbol: string;
  baseAsset: string;
  marketType: DualLoopMarketType;
  ccxtVenue: CcxtVenueId;
  ccxtSpikePct: number;
  ccxtWindowSec: number;
  ccxtTimestamp: number;
  pionexFollowPct: number;
  pionexTimestamp: number;
  lagSec: number;
  spreadBps: number;
  takerFeeRoundTripPct: number;
  slippageEstPct: number;
  depthUsd: number;
  pionexPrice: number;
  ccxtPrice: number;
  missReason: string;
}

export interface FastTrackMatchEvent {
  rule: AgentLessonRule;
  snapshot: LeadLagPairSnapshot;
  direction: 'LONG' | 'SHORT';
}

interface PriceSample {
  ts: number;
  price: number;
}

interface PionexDepthCacheEntry {
  bid: number;
  ask: number;
  spreadBps: number;
  depthUsd: number;
  fetchedAt: number;
}

const VENUES: CcxtVenueId[] = ['binance', 'bybit', 'okx'];
const venueCooldownUntil = new Map<string, number>();
const lastVenueError: Partial<Record<CcxtVenueId, string>> = {};

const priceBuffer = new Map<string, PriceSample[]>();
const pionexDepthCache = new Map<string, PionexDepthCacheEntry>();
const missedAuditCooldown = new Map<string, number>();
const fastTrackCooldown = new Map<string, number>();

let pollCount = 0;
let pollInflight: Promise<LeadLagPairSnapshot[]> | null = null;

function getCcxtPairSymbol(base: string, marketType: DualLoopMarketType): string {
  return marketType === 'PERP' ? `${base}/USDT:USDT` : `${base}/USDT`;
}

function getExchangeTickerSymbol(base: string, venue: CcxtVenueId, marketType: DualLoopMarketType): string {
  if (venue === 'okx') {
    return marketType === 'PERP' ? `${base}-USDT-SWAP` : `${base}-USDT`;
  }
  return `${base}USDT`;
}

const TRACKED_EXCHANGE_SYMBOL_MAP = new Map<string, { base: string; venue: CcxtVenueId; marketType: DualLoopMarketType }>();
for (const base of TRACKED_LEAD_LAG_ASSETS) {
  for (const venue of VENUES) {
    for (const marketType of ['SPOT', 'PERP'] as DualLoopMarketType[]) {
      const exSym = getExchangeTickerSymbol(base, venue, marketType);
      TRACKED_EXCHANGE_SYMBOL_MAP.set(`${venue}:${marketType}:${exSym}`, {
        base,
        venue,
        marketType,
      });
    }
  }
}

function pushPriceSample(key: string, price: number, ts: number): void {
  if (!Number.isFinite(price) || price <= 0) return;
  const arr = priceBuffer.get(key) || [];
  arr.push({ ts, price });
  const cutoff = ts - 120_000;
  while (arr.length > 0 && arr[0].ts < cutoff) {
    arr.shift();
  }
  if (arr.length > 60) {
    arr.splice(0, arr.length - 60);
  }
  priceBuffer.set(key, arr);
}

function computeWindowMovePct(key: string, windowSec: number, nowTs: number): {
  movePct: number;
  onsetTs: number;
} {
  const arr = priceBuffer.get(key);
  if (!arr || arr.length < 2) {
    return { movePct: 0, onsetTs: nowTs };
  }
  const latest = arr[arr.length - 1];
  const windowStart = nowTs - windowSec * 1000;
  let baseline = arr[0];
  for (const sample of arr) {
    if (sample.ts >= windowStart) {
      baseline = sample;
      break;
    }
  }
  if (!baseline || baseline.price <= 0) {
    return { movePct: 0, onsetTs: nowTs };
  }
  const movePct = ((latest.price - baseline.price) / baseline.price) * 100;
  const absMove = Math.abs(movePct);
  let onsetTs = latest.ts;
  if (absMove >= 0.05) {
    for (const sample of arr) {
      if (sample.ts < baseline.ts) continue;
      const pctFromBase = Math.abs(((sample.price - baseline.price) / baseline.price) * 100);
      if (pctFromBase >= absMove * 0.45) {
        onsetTs = sample.ts;
        break;
      }
    }
  }
  return {
    movePct: Number(movePct.toFixed(3)),
    onsetTs,
  };
}

export function pruneCcxtLeadLagCaches(aggressive = false): number {
  let pruned = 0;
  const now = Date.now();
  const maxDepthEntries = aggressive ? 16 : 32;
  for (const [k, v] of pionexDepthCache.entries()) {
    if (now - v.fetchedAt > 120_000) {
      pionexDepthCache.delete(k);
      pruned++;
    }
  }
  while (pionexDepthCache.size > maxDepthEntries) {
    const oldest = pionexDepthCache.keys().next().value;
    if (!oldest) break;
    pionexDepthCache.delete(oldest);
    pruned++;
  }
  for (const [k, ts] of missedAuditCooldown.entries()) {
    if (now - ts > 300_000) {
      missedAuditCooldown.delete(k);
      pruned++;
    }
  }
  for (const [k, ts] of fastTrackCooldown.entries()) {
    if (now - ts > 300_000) {
      fastTrackCooldown.delete(k);
      pruned++;
    }
  }
  if (aggressive && priceBuffer.size > 80) {
    for (const [k, arr] of priceBuffer.entries()) {
      if (!arr.length || now - arr[arr.length - 1].ts > 180_000) {
        priceBuffer.delete(k);
        pruned++;
      }
    }
  }
  return pruned;
}

export async function fetchPionexDepthMetrics(
  pionexSymbol: string,
  fallbackPrice: number,
  force = false
): Promise<PionexDepthCacheEntry> {
  const cached = pionexDepthCache.get(pionexSymbol);
  const now = Date.now();
  if (!force && cached && now - cached.fetchedAt < 18_000) {
    return cached;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const url = `https://api.pionex.com/api/v1/market/depth?symbol=${encodeURIComponent(
      pionexSymbol
    )}&limit=10`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'aistudio-build',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json: any = await res.json();
    const bids: any[] = Array.isArray(json?.data?.bids) ? json.data.bids : [];
    const asks: any[] = Array.isArray(json?.data?.asks) ? json.data.asks : [];

    const bestBid = bids.length > 0 ? parseFloat(bids[0][0]) : fallbackPrice * 0.9998;
    const bestAsk = asks.length > 0 ? parseFloat(asks[0][0]) : fallbackPrice * 1.0002;
    const mid = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : fallbackPrice;
    const spreadBps =
      mid > 0 && bestAsk >= bestBid ? Number((((bestAsk - bestBid) / mid) * 10000).toFixed(2)) : 4.0;

    let bidUsd = 0;
    for (const row of bids.slice(0, 5)) {
      const px = parseFloat(row[0]);
      const qty = parseFloat(row[1]);
      if (Number.isFinite(px) && Number.isFinite(qty) && px > 0 && qty > 0) {
        bidUsd += px * qty;
      }
    }
    let askUsd = 0;
    for (const row of asks.slice(0, 5)) {
      const px = parseFloat(row[0]);
      const qty = parseFloat(row[1]);
      if (Number.isFinite(px) && Number.isFinite(qty) && px > 0 && qty > 0) {
        askUsd += px * qty;
      }
    }
    const depthUsd = Math.round(Math.max(1000, bidUsd + askUsd));
    const entry: PionexDepthCacheEntry = {
      bid: bestBid > 0 ? bestBid : fallbackPrice,
      ask: bestAsk > 0 ? bestAsk : fallbackPrice,
      spreadBps,
      depthUsd,
      fetchedAt: now,
    };
    pionexDepthCache.set(pionexSymbol, entry);
    return entry;
  } catch {
    return (
      cached || {
        bid: fallbackPrice * 0.9998,
        ask: fallbackPrice * 1.0002,
        spreadBps: 4.0,
        depthUsd: 55_000,
        fetchedAt: now,
      }
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchVenueTickersBatch(
  venue: CcxtVenueId,
  marketType: DualLoopMarketType
): Promise<Map<string, CcxtVenueQuote>> {
  const result = new Map<string, CcxtVenueQuote>();
  const key = `${venue}:${marketType}`;
  const now = Date.now();
  const cooldownUntil = venueCooldownUntil.get(key) || 0;
  if (now < cooldownUntil) {
    return result;
  }

  try {
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'aistudio-build',
    };

    if (venue === 'binance') {
      if (marketType === 'SPOT') {
        const syms = TRACKED_LEAD_LAG_ASSETS.map((b) => `${b}USDT`);
        const url = `https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(
          JSON.stringify(syms)
        )}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(4000), headers });
        if (!res.ok) throw new Error(`Binance Spot HTTP ${res.status}`);
        const rows: any[] = await res.json();
        if (Array.isArray(rows)) {
          for (const t of rows) {
            const meta = TRACKED_EXCHANGE_SYMBOL_MAP.get(`binance:SPOT:${t?.symbol}`);
            if (!meta) continue;
            const price = Number(t.lastPrice ?? t.bidPrice ?? t.askPrice ?? 0);
            if (!Number.isFinite(price) || price <= 0) continue;
            const bid = Number(t.bidPrice > 0 ? t.bidPrice : price * 0.9999);
            const ask = Number(t.askPrice > 0 ? t.askPrice : price * 1.0001);
            const spreadBps =
              price > 0 && ask >= bid ? Number((((ask - bid) / price) * 10000).toFixed(2)) : 1.5;
            const ccxtSym = getCcxtPairSymbol(meta.base, marketType);
            pushPriceSample(`${venue}:${meta.base}:${marketType}`, price, now);
            result.set(ccxtSym, {
              venue,
              symbol: ccxtSym,
              price,
              bid,
              ask,
              spreadBps,
              change24hPct: Number(t.priceChangePercent ?? 0),
              quoteVolume24hUsd: Number(t.quoteVolume ?? 0),
              moveWindowPct: 0,
              timestamp: now,
              ok: true,
            });
          }
        }
      } else {
        // Binance Futures bookTicker (compact ~120KB payload) filtered immediately to our 8 tracked bases
        const res = await fetch('https://fapi.binance.com/fapi/v1/ticker/bookTicker', {
          signal: AbortSignal.timeout(4000),
          headers,
        });
        if (!res.ok) throw new Error(`Binance Perp HTTP ${res.status}`);
        const rows: any[] = await res.json();
        if (Array.isArray(rows)) {
          for (const t of rows) {
            const meta = TRACKED_EXCHANGE_SYMBOL_MAP.get(`binance:PERP:${t?.symbol}`);
            if (!meta) continue;
            const bid = Number(t.bidPrice ?? 0);
            const ask = Number(t.askPrice ?? 0);
            const price = bid > 0 && ask > 0 ? (bid + ask) / 2 : Number(bid || ask || 0);
            if (!Number.isFinite(price) || price <= 0) continue;
            const spreadBps =
              price > 0 && ask >= bid ? Number((((ask - bid) / price) * 10000).toFixed(2)) : 1.5;
            const ccxtSym = getCcxtPairSymbol(meta.base, marketType);
            pushPriceSample(`${venue}:${meta.base}:${marketType}`, price, now);
            result.set(ccxtSym, {
              venue,
              symbol: ccxtSym,
              price,
              bid: bid > 0 ? bid : price * 0.9999,
              ask: ask > 0 ? ask : price * 1.0001,
              spreadBps,
              change24hPct: 0,
              quoteVolume24hUsd: 0,
              moveWindowPct: 0,
              timestamp: Number(t.time ?? now),
              ok: true,
            });
          }
        }
      }
      delete lastVenueError[venue];
      return result;
    }

    if (venue === 'bybit') {
      const category = marketType === 'PERP' ? 'linear' : 'spot';
      const settled = await Promise.allSettled(
        TRACKED_LEAD_LAG_ASSETS.map(async (base) => {
          const sym = `${base}USDT`;
          const url = `https://api.bybit.com/v5/market/tickers?category=${category}&symbol=${sym}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(3500), headers });
          if (!res.ok) throw new Error(`Bybit HTTP ${res.status}`);
          const json: any = await res.json();
          const t = json?.result?.list?.[0];
          if (!t) return null;
          return { base, t };
        })
      );

      let hadAnyOk = false;
      for (const item of settled) {
        if (item.status !== 'fulfilled' || !item.value) continue;
        const { base, t } = item.value;
        const price = Number(t.lastPrice ?? t.bid1Price ?? t.ask1Price ?? 0);
        if (!Number.isFinite(price) || price <= 0) continue;
        hadAnyOk = true;
        const bid = Number(t.bid1Price > 0 ? t.bid1Price : price * 0.9999);
        const ask = Number(t.ask1Price > 0 ? t.ask1Price : price * 1.0001);
        const spreadBps =
          price > 0 && ask >= bid ? Number((((ask - bid) / price) * 10000).toFixed(2)) : 1.5;
        const ccxtSym = getCcxtPairSymbol(base, marketType);
        pushPriceSample(`${venue}:${base}:${marketType}`, price, now);
        result.set(ccxtSym, {
          venue,
          symbol: ccxtSym,
          price,
          bid,
          ask,
          spreadBps,
          change24hPct: Number(t.price24hPcnt ?? 0) * 100,
          quoteVolume24hUsd: Number(t.turnover24h ?? 0),
          moveWindowPct: 0,
          timestamp: now,
          ok: true,
        });
      }
      if (!hadAnyOk) {
        throw new Error('Bybit keine gültigen Ticker');
      }
      delete lastVenueError[venue];
      return result;
    }

    if (venue === 'okx') {
      const settled = await Promise.allSettled(
        TRACKED_LEAD_LAG_ASSETS.map(async (base) => {
          const instId = getExchangeTickerSymbol(base, 'okx', marketType);
          const url = `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(3500), headers });
          if (!res.ok) throw new Error(`OKX HTTP ${res.status}`);
          const json: any = await res.json();
          const t = json?.data?.[0];
          if (!t) return null;
          return { base, t };
        })
      );

      let hadAnyOk = false;
      for (const item of settled) {
        if (item.status !== 'fulfilled' || !item.value) continue;
        const { base, t } = item.value;
        const price = Number(t.last ?? t.bidPx ?? t.askPx ?? 0);
        if (!Number.isFinite(price) || price <= 0) continue;
        hadAnyOk = true;
        const bid = Number(t.bidPx > 0 ? t.bidPx : price * 0.9999);
        const ask = Number(t.askPx > 0 ? t.askPx : price * 1.0001);
        const open24h = Number(t.open24h ?? 0);
        const chg24 = open24h > 0 ? ((price - open24h) / open24h) * 100 : 0;
        const spreadBps =
          price > 0 && ask >= bid ? Number((((ask - bid) / price) * 10000).toFixed(2)) : 1.5;
        const ccxtSym = getCcxtPairSymbol(base, marketType);
        pushPriceSample(`${venue}:${base}:${marketType}`, price, now);
        result.set(ccxtSym, {
          venue,
          symbol: ccxtSym,
          price,
          bid,
          ask,
          spreadBps,
          change24hPct: Number(chg24.toFixed(2)),
          quoteVolume24hUsd: Number(t.volCcy24h ?? 0) * price,
          moveWindowPct: 0,
          timestamp: Number(t.ts ?? now),
          ok: true,
        });
      }
      if (!hadAnyOk) {
        throw new Error('OKX keine gültigen Ticker');
      }
      delete lastVenueError[venue];
      return result;
    }
  } catch (err: any) {
    const msg = String(err?.message || 'Venue fetch error').slice(0, 120);
    lastVenueError[venue] = msg;
    // Cool down geo-blocked / rate-limited endpoint for 45s so other venues run fast
    venueCooldownUntil.set(key, Date.now() + 45_000);
  }

  return result;
}

export async function tickLeadLagWatcher(handlers?: {
  onMissedOpportunity?: (ev: MissedOpportunityEventInput) => void;
  onFastTrackMatch?: (match: FastTrackMatchEvent) => void;
}): Promise<LeadLagPairSnapshot[]> {
  if (pollInflight) return pollInflight;

  pollInflight = (async () => {
    const started = Date.now();
    const cfg = getDualLoopConfig();

    const [
      pionexUniverse,
      binanceSpot,
      bybitSpot,
      okxSpot,
      binancePerp,
      bybitPerp,
      okxPerp,
    ] = await Promise.all([
      scanPionexUniverse(false).catch(() => null),
      fetchVenueTickersBatch('binance', 'SPOT'),
      fetchVenueTickersBatch('bybit', 'SPOT'),
      fetchVenueTickersBatch('okx', 'SPOT'),
      fetchVenueTickersBatch('binance', 'PERP'),
      fetchVenueTickersBatch('bybit', 'PERP'),
      fetchVenueTickersBatch('okx', 'PERP'),
    ]);

    const now = Date.now();
    const activeVenueSet = new Set<CcxtVenueId>();
    const snapshots: LeadLagPairSnapshot[] = [];
    let spotCount = 0;
    let perpCount = 0;

    const pionexTickers = pionexUniverse?.tickers || [];
    const rules = getLessonsMemory();
    const armedRules = cfg.fastTrackGlobalArmed ? rules.filter((r) => r.armed) : [];

    // Rotate 1 symbol per tick for live Pionex depth refresh to respect API rate limits
    const depthRotateIdx = pollCount % TRACKED_LEAD_LAG_ASSETS.length;

    for (let idx = 0; idx < TRACKED_LEAD_LAG_ASSETS.length; idx++) {
      const base = TRACKED_LEAD_LAG_ASSETS[idx];

      for (const marketType of ['SPOT', 'PERP'] as DualLoopMarketType[]) {
        const pionexSymbol = marketType === 'PERP' ? `${base}_USDT_PERP` : `${base}_USDT`;
        const pTicker = pionexTickers.find((t) => t.symbol === pionexSymbol);
        if (!pTicker || pTicker.price <= 0) continue;

        pushPriceSample(`pionex:${base}:${marketType}`, pTicker.price, now);
        const pionexWindow = computeWindowMovePct(
          `pionex:${base}:${marketType}`,
          cfg.leadLagWindowSec,
          now
        );

        const ccxtSym = getCcxtPairSymbol(base, marketType);
        const rawVenues: Record<CcxtVenueId, CcxtVenueQuote | null> = {
          binance:
            (marketType === 'PERP' ? binancePerp : binanceSpot).get(ccxtSym) || null,
          bybit: (marketType === 'PERP' ? bybitPerp : bybitSpot).get(ccxtSym) || null,
          okx: (marketType === 'PERP' ? okxPerp : okxSpot).get(ccxtSym) || null,
        };

        const validQuotes: CcxtVenueQuote[] = [];
        for (const v of VENUES) {
          const q = rawVenues[v];
          if (q && q.ok && q.price > 0) {
            const win = computeWindowMovePct(`${v}:${base}:${marketType}`, cfg.leadLagWindowSec, now);
            q.moveWindowPct = win.movePct;
            rawVenues[v] = q;
            validQuotes.push(q);
            activeVenueSet.add(v);
          }
        }

        if (validQuotes.length === 0) continue;

        // Median consensus across responsive exchanges
        const sortedPrices = validQuotes.map((q) => q.price).sort((a, b) => a - b);
        const ccxtConsensusPrice = sortedPrices[Math.floor(sortedPrices.length / 2)];

        // Lead venue = highest absolute move over window, tie-broken by largest spread vs Pionex
        let leadQuote = validQuotes[0];
        let leadOnsetTs = now;
        for (const q of validQuotes) {
          const scoreQ =
            Math.abs(q.moveWindowPct) * 100 +
            Math.abs(((q.price - pTicker.price) / pTicker.price) * 10000);
          const scoreLead =
            Math.abs(leadQuote.moveWindowPct) * 100 +
            Math.abs(((leadQuote.price - pTicker.price) / pTicker.price) * 10000);
          if (scoreQ >= scoreLead) {
            leadQuote = q;
          }
        }
        leadOnsetTs = computeWindowMovePct(
          `${leadQuote.venue}:${base}:${marketType}`,
          cfg.leadLagWindowSec,
          now
        ).onsetTs;

        // Fetch cached or rotated Pionex depth
        const shouldRefreshDepth =
          idx === depthRotateIdx ||
          Math.abs(leadQuote.moveWindowPct) >= cfg.leadLagSpikeThresholdPct * 0.7;
        const depth = await fetchPionexDepthMetrics(
          pionexSymbol,
          pTicker.price,
          shouldRefreshDepth && marketType === 'SPOT'
        );

        const priceRatio = Number((ccxtConsensusPrice / pTicker.price).toFixed(6));
        const spreadBps = Number(
          (((leadQuote.price - pTicker.price) / pTicker.price) * 10000).toFixed(2)
        );
        const estRoundTripCostPct = Number(
          (2 * cfg.pionexTakerFeePct + cfg.slippageEstPct).toFixed(3)
        );
        const rawSpreadPct = Math.abs(spreadBps) / 100;
        const estNetEdgePct = Number((rawSpreadPct - estRoundTripCostPct).toFixed(3));

        const lagSec =
          Math.abs(leadQuote.moveWindowPct) > Math.abs(pionexWindow.movePct) + 0.05
            ? Number(Math.max(0.5, (now - leadOnsetTs) / 1000).toFixed(1))
            : 0;

        const directionHint: 'LONG' | 'SHORT' | 'FLAT' =
          spreadBps >= 8 || leadQuote.moveWindowPct >= cfg.leadLagSpikeThresholdPct
            ? 'LONG'
            : spreadBps <= -8 || leadQuote.moveWindowPct <= -cfg.leadLagSpikeThresholdPct
            ? 'SHORT'
            : 'FLAT';

        const anomalyActive =
          Math.abs(leadQuote.moveWindowPct) >= cfg.leadLagSpikeThresholdPct &&
          Math.abs(pionexWindow.movePct) <= cfg.maxPionexFollowPct &&
          Math.abs(spreadBps) >= 8;

        const canonicalSymbol = `${base}/USD`;
        const snap: LeadLagPairSnapshot = {
          id: `${base}_${marketType}`,
          canonicalSymbol,
          baseAsset: base,
          pionexSymbol,
          marketType,
          pionexPrice: pTicker.price,
          pionexBid: depth.bid,
          pionexAsk: depth.ask,
          pionexSpreadBps: depth.spreadBps,
          pionexDepthUsd: depth.depthUsd,
          pionexMoveWindowPct: pionexWindow.movePct,
          pionexTimestamp: pTicker.updatedAt || now,
          ccxtConsensusPrice,
          leadVenue: leadQuote.venue,
          leadVenuePrice: leadQuote.price,
          leadVenueMoveWindowPct: leadQuote.moveWindowPct,
          leadVenueTimestamp: leadQuote.timestamp || now,
          venues: rawVenues,
          priceRatio,
          spreadBps,
          lagSec,
          estRoundTripCostPct,
          estNetEdgePct,
          directionHint,
          anomalyActive,
          updatedAt: now,
        };

        snapshots.push(snap);
        if (marketType === 'SPOT') spotCount++;
        else perpCount++;

        // 1) Check Armed Fast-Track Rules (Zero LLM latency!)
        let fastTrackFired = false;
        if (armedRules.length > 0 && handlers?.onFastTrackMatch) {
          for (const rule of armedRules) {
            if (rule.symbolFilter && rule.symbolFilter.toUpperCase() !== base) continue;
            const moveDir: 'LONG' | 'SHORT' =
              leadQuote.moveWindowPct >= 0 || spreadBps >= 0 ? 'LONG' : 'SHORT';
            if (rule.direction !== 'BOTH' && rule.direction !== moveDir) continue;

            const matchesVelocity = Math.abs(leadQuote.moveWindowPct) >= rule.minCcxtMovePct;
            const matchesLag = Math.abs(pionexWindow.movePct) <= rule.maxPionexLagPct;
            const matchesEdge = estNetEdgePct >= rule.minNetEdgeAfterFeesPct;

            if (matchesVelocity && matchesLag && matchesEdge) {
              const ftKey = `${rule.id}:${base}`;
              const lastFt = fastTrackCooldown.get(ftKey) || 0;
              const symCd = canExecuteDualLoopSymbol(canonicalSymbol);
              if (now - lastFt >= 45_000 && symCd.allowed) {
                fastTrackCooldown.set(ftKey, now);
                fastTrackFired = true;
                handlers.onFastTrackMatch({
                  rule,
                  snapshot: snap,
                  direction: moveDir,
                });
                break;
              }
            }
          }
        }

        // 2) Emit MISSED_OPPORTUNITY to Loop 2 Hindsight Auditor asynchronously
        if (!fastTrackFired && anomalyActive && handlers?.onMissedOpportunity) {
          const auditKey = `${base}:${marketType}`;
          const lastAudit = missedAuditCooldown.get(auditKey) || 0;
          if (now - lastAudit >= 90_000) {
            missedAuditCooldown.set(auditKey, now);
            const exactDepth = await fetchPionexDepthMetrics(pionexSymbol, pTicker.price, true);
            handlers.onMissedOpportunity({
              canonicalSymbol,
              baseAsset: base,
              marketType,
              ccxtVenue: leadQuote.venue,
              ccxtSpikePct: leadQuote.moveWindowPct,
              ccxtWindowSec: cfg.leadLagWindowSec,
              ccxtTimestamp: leadOnsetTs,
              pionexFollowPct: pionexWindow.movePct,
              pionexTimestamp: pTicker.updatedAt || now,
              lagSec: Math.max(1, lagSec),
              spreadBps,
              takerFeeRoundTripPct: Number((2 * cfg.pionexTakerFeePct).toFixed(3)),
              slippageEstPct: cfg.slippageEstPct,
              depthUsd: exactDepth.depthUsd,
              pionexPrice: pTicker.price,
              ccxtPrice: leadQuote.price,
              missReason: `${leadQuote.venue.toUpperCase()} bewegte sich um ${leadQuote.moveWindowPct > 0 ? '+' : ''}${leadQuote.moveWindowPct.toFixed(2)}% in ${cfg.leadLagWindowSec}s, Pionex folgte nur ${pionexWindow.movePct.toFixed(2)}% (Spread ${spreadBps.toFixed(1)} bps, kein Trade).`,
            });
          }
        }
      }
    }

    snapshots.sort((a, b) => {
      if (a.anomalyActive !== b.anomalyActive) return a.anomalyActive ? -1 : 1;
      return Math.abs(b.spreadBps) - Math.abs(a.spreadBps);
    });

    pollCount++;
    const status: LeadLagWatcherStatus = {
      running: true,
      activeVenues: Array.from(activeVenueSet),
      venueErrors: { ...lastVenueError },
      lastPollAt: now,
      pollLatencyMs: Date.now() - started,
      pollCount,
      spotCount,
      perpCount,
    };
    setLiveLeadLagSnapshots(snapshots, status);
    return snapshots;
  })();

  try {
    return await pollInflight;
  } finally {
    pollInflight = null;
  }
}

export function getSnapshotForSymbol(rawSymbol: string): LeadLagPairSnapshot | null {
  const upper = (rawSymbol || '').toUpperCase().trim();
  if (!upper) return null;
  const wantsPerp = upper.includes('.P') || upper.includes('PERP');
  const clean = upper
    .split('/')[0]
    .replace(/\.P$/, '')
    .replace(/USDT.*$/, '');
  if (!clean) return null;

  const list = getLiveLeadLagSnapshots();
  if (wantsPerp) {
    return (
      list.find((s) => s.baseAsset === clean && s.marketType === 'PERP') ||
      list.find((s) => s.baseAsset === clean) ||
      null
    );
  }
  return (
    list.find((s) => s.baseAsset === clean && s.marketType === 'SPOT') ||
    list.find((s) => s.baseAsset === clean) ||
    null
  );
}
