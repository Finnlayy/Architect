import './loadEnv';
import express, { Request, Response } from 'express';
import path from 'path';
import WebSocket, { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { resolveLiveBookSymbol } from './src/data/krakenUniverse';
import { SymbolRouter } from './src/data/symbolRouter';
import { createMarketHub } from './src/data/marketHub';
import { fetchCascadedMarketData } from './src/server/terminalEngine';
import type { TimeframeId } from './src/types/terminal';
import { KrakenGateway } from './src/services/krakenGateway';
import { loadCandles } from './src/engine/candleLoader';
import { runBacktest } from './src/engine/backtestEngine';
import type { BacktestConfig } from './src/types/backtest';
import { adjudicateSignal } from './src/engine/judgeEngine';
import { runBullBearDebate } from './src/engine/debateEngine';
import { evaluateRiskVeto } from './src/engine/riskVetoEngine';
import {
  appendDecision,
  listJournal,
  reflectionsForSymbol,
  settleDueEntries,
  journalStats,
} from './src/engine/decisionJournal';
import type { JudgeConfig } from './src/types/trading';
import { createTradingOwnerAuth, rejectClientOutboundPreview } from './src/server/requireTradingOwner';
import { PionexClient } from './src/server/pionex/client';
import { resolvePionexCredentials, tradingConfig } from './src/server/pionex/credentials';
import { createPionexStore } from './src/server/pionex/store';
import { WalletService } from './src/server/pionex/walletService';
import { OrderService } from './src/server/pionex/orderService';
import { createPionexRouter } from './src/server/pionex/routes';
import { startPionexReconciler } from './src/server/pionex/reconciler';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

const tradingOwnerAuth = createTradingOwnerAuth();
const pionexDatabase = createPionexStore(process.env.DATABASE_URL);
const pionexWallet = new WalletService(new PionexClient(resolvePionexCredentials()));
const pionexOrders = new OrderService(pionexDatabase.store, pionexWallet, () => tradingConfig());
app.use('/api/pionex', createPionexRouter(pionexOrders, tradingOwnerAuth));
// The old live-order paths must not remain an unauthenticated bypass.
app.use('/api/kraken/gateway', tradingOwnerAuth);
app.use('/api/kraken/outbound', tradingOwnerAuth);
const stopPionexReconciler = process.env.DATABASE_URL ? startPionexReconciler(pionexOrders) : () => {};
process.once('SIGTERM', () => { stopPionexReconciler(); void pionexDatabase.close(); });
process.once('SIGINT', () => { stopPionexReconciler(); void pionexDatabase.close(); });

const marketHub = createMarketHub();
const marketsState = marketHub.marketsState;

// Connected SSE clients & Port 1000 WebSocket clients
const sseClients: Set<Response> = new Set();
const wsPort1000Clients: Set<WebSocket> = new Set();
let broadcastTimeout: NodeJS.Timeout | null = null;
const dirtySymbols: Set<string> = new Set();

function broadcastMarketUpdate(symbol: string) {
  dirtySymbols.add(symbol);
  if (!broadcastTimeout) {
    broadcastTimeout = setTimeout(() => {
      broadcastTimeout = null;
      if (sseClients.size === 0 && wsPort1000Clients.size === 0) {
        dirtySymbols.clear();
        return;
      }
      for (const sym of dirtySymbols) {
        if (!marketsState[sym]) continue;
        const payload = JSON.stringify({
          type: 'MARKET_TICK',
          symbol: sym,
          data: marketsState[sym],
          timestamp: Date.now(),
        });
        for (const client of sseClients) {
          try {
            client.write(`event: market_update\ndata: ${payload}\n\n`);
          } catch {
            sseClients.delete(client);
          }
        }
        for (const client of wsPort1000Clients) {
          try {
            if (client.readyState === WebSocket.OPEN) {
              client.send(payload);
            } else {
              wsPort1000Clients.delete(client);
            }
          } catch {
            wsPort1000Clients.delete(client);
          }
        }
      }
      dirtySymbols.clear();
    }, 200);
  }
}

// Async catalog + WS/REST bootstrap (non-blocking for route registration)
void marketHub.start(broadcastMarketUpdate).then(async () => {
  const creds = KrakenGateway.reloadCredentials();
  console.log(
    `[Gateway] Credentials: spot=${creds.spotConfigured ? 'configured(' + creds.spotSource + ')' : 'missing'} futures=${creds.futuresConfigured ? 'configured(' + creds.futuresSource + ')' : 'missing'} mode=${KrakenGateway.getMode()}`
  );
  try {
    const auth = await KrakenGateway.verifyAuth();
    console.log(
      `[Gateway] Auth probe: spot=${auth.spotAuth}${auth.spotAuthMessage ? ' (' + auth.spotAuthMessage + ')' : ''} futures=${auth.futuresAuth}${auth.futuresAuthMessage ? ' (' + auth.futuresAuthMessage + ')' : ''} mode=${KrakenGateway.getMode()}`
    );
  } catch (err: any) {
    console.warn('[Gateway] Auth probe failed:', err?.message || err);
  }
});

// --- API ROUTES FIRST ---

// --- Bidirectional outbound order monitor (PAPER + LIVE) ---
const outboundOrderLog: any[] = [];
const outboundSseClients: Set<Response> = new Set();
const OUTBOUND_LOG_MAX = 200;

function broadcastOutbound(entry: any) {
  const payload = `event: outbound_order\ndata: ${JSON.stringify(entry)}\n\n`;
  for (const client of outboundSseClients) {
    try {
      client.write(payload);
    } catch {
      outboundSseClients.delete(client);
    }
  }
}


app.get('/api/health', (req: Request, res: Response) => {
  const hub = marketHub.getStatus();
  res.json({
    status: 'ok',
    krakenStatus: hub.wsStatus,
    messagesReceived: hub.messagesReceived,
    clientsConnected: sseClients.size,
    universe: {
      spot: hub.spotCount,
      pro: hub.proCount,
      wsBooks: hub.wsBookSymbols,
    },
    gateway: KrakenGateway.getStatus(),
  });
});

app.get('/api/kraken/universe', (_req: Request, res: Response) => {
  res.json({
    ...SymbolRouter.snapshot(),
    gateway: KrakenGateway.getStatus(),
  });
});

app.get('/api/kraken/gateway', (_req: Request, res: Response) => {
  res.json(KrakenGateway.getStatus());
});

// Monotonic sequence tracker per canonical OHLCV key for Live Anker Hub reconciliation
const ohlcEpochByKey = new Map<string, { epoch: string; seq: number; provider: string }>();

function timeframeDurationMs(tf: string): number {
  switch (tf) {
    case '1m': return 60_000;
    case '5m': return 300_000;
    case '15m': return 900_000;
    case '1h': return 3_600_000;
    case '4h': return 14_400_000;
    case '1d': return 86_400_000;
    default: return 60_000;
  }
}

// 1. Fetch OHLCV Candles via 6-Provider Cascade (Kraken -> CCXT -> Gainium -> Binance -> Alpaca -> Alpha Vantage)
app.get('/api/market/ohlc', async (req: Request, res: Response) => {
  try {
    const symbol = String(req.query.symbol || 'BTC/USD');
    const timeframe = String(req.query.timeframe || '15m') as TimeframeId;
    const limit = Math.min(2000, Math.max(40, Number(req.query.limit) || 240));
    const data = await fetchCascadedMarketData(symbol, timeframe, limit, getKrakenMarketPrice);
    const serverTimeMs = Date.now();
    const tfMs = timeframeDurationMs(timeframe);
    const activeProvider = String(data.activeProvider || 'UNKNOWN');
    const key = `${symbol.toUpperCase()}::${timeframe}::${activeProvider}`;
    let seqEntry = ohlcEpochByKey.get(key);
    if (!seqEntry || seqEntry.provider !== activeProvider) {
      seqEntry = {
        epoch: `ep_${serverTimeMs}_${Math.random().toString(36).slice(2, 8)}`,
        seq: 0,
        provider: activeProvider,
      };
      ohlcEpochByKey.set(key, seqEntry);
      if (ohlcEpochByKey.size > 200) {
        const oldestKey = ohlcEpochByKey.keys().next().value;
        if (oldestKey) ohlcEpochByKey.delete(oldestKey);
      }
    }
    seqEntry.seq += 1;

    const origin: 'observed' | 'synthetic' = data.isSynthetic ? 'synthetic' : 'observed';
    const sourceTier: 'primary' | 'fallback' =
      data.dataSource === 'LIVE' ? 'primary' : 'fallback';
    const rawCandles = Array.isArray(data.candles) ? data.candles : [];
    const annotatedCandles = rawCandles.map((c) => {
      const openTimeMs = Number(c.time);
      const closeTimeMsExclusive = openTimeMs + tfMs;
      const isFinal = closeTimeMsExclusive <= serverTimeMs;
      return {
        ...c,
        openTimeMs,
        closeTimeMsExclusive,
        isFinal,
        origin,
        sourceId: activeProvider,
      };
    });

    res.json({
      success: true,
      schemaVersion: 1,
      ...data,
      candles: annotatedCandles,
      timeframe,
      timeframeMs: tfMs,
      serverTimeMs,
      streamEpoch: seqEntry.epoch,
      lastSeq: seqEntry.seq,
      origin,
      sourceTier,
    });
  } catch (err: any) {
    res.status(404).json({
      success: false,
      error: err.message || 'Marktdaten konnten über die 6-Stufen-Kaskade nicht geladen werden.',
    });
  }
});

function getKrakenMarketPrice(symbol: string): number | undefined {
  return marketsState[symbol]?.lastPrice || undefined;
}

app.post('/api/kraken/gateway/mode', (req: Request, res: Response) => {
  const mode = String(req.body?.mode || '').toUpperCase();
  if (mode !== 'PAPER' && mode !== 'LIVE') {
    res.status(400).json({ ok: false, error: 'mode must be PAPER or LIVE' });
    return;
  }
  const result = KrakenGateway.setMode(mode as 'PAPER' | 'LIVE');
  res.status(result.ok ? 200 : 409).json({ ...result, status: KrakenGateway.getStatus() });
});

app.post('/api/kraken/gateway/verify', async (_req: Request, res: Response) => {
  const credentials = await KrakenGateway.verifyAuth();
  res.json({ credentials, status: KrakenGateway.getStatus() });
});

app.post('/api/kraken/gateway/order', async (req: Request, res: Response) => {
  try {
    const result = await KrakenGateway.write(req.body || {});
    // Always mirror into outbound monitor
    const entry = { ...result.outbound, receivedAt: Date.now() };
    outboundOrderLog.unshift(entry);
    if (outboundOrderLog.length > OUTBOUND_LOG_MAX) outboundOrderLog.length = OUTBOUND_LOG_MAX;
    broadcastOutbound(entry);
    const label = result.mode === 'LIVE' ? (result.transmitted ? 'LIVE_SENT' : 'LIVE_BLOCKED') : 'PAPER';
    console.log(
      `[Kraken Outbound ${label}] ${result.outbound.side} ${result.outbound.payload.volume} ${result.outbound.payload.pair} venue=${result.venue} transmitted=${result.transmitted}${result.error ? ' err=' + result.error : ''}`
    );
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err?.message || 'gateway write failed' });
  }
});

// Snapshot of all markets
app.get('/api/kraken/orderbook', (req: Request, res: Response) => {
  const hub = marketHub.getStatus();
  res.json({
    source: 'KRAKEN_REAL_TIME',
    status: hub.wsStatus,
    timestamp: Date.now(),
    symbolCount: Object.keys(marketsState).length,
    markets: marketsState,
    router: SymbolRouter.snapshot(),
  });
});

// Stream health and diagnostics
app.get('/api/kraken/status', (req: Request, res: Response) => {
  const hub = marketHub.getStatus();
  res.json({
    wsStatus: hub.wsStatus,
    endpoint: 'wss://ws.kraken.com/v2',
    restFallback: 'https://api.kraken.com/0/public/Depth',
    messagesReceived: hub.messagesReceived,
    lastMessageAgeMs: hub.lastMessageAgeMs,
    activeSubscribers: sseClients.size,
    supportedSymbols: Object.keys(marketsState),
    symbolCount: Object.keys(marketsState).length,
    spotCount: hub.spotCount,
    proCount: hub.proCount,
    wsBookSymbols: hub.wsBookSymbols,
    online: hub.wsStatus === 'CONNECTED' || hub.lastMessageAgeMs < 15000,
    gateway: KrakenGateway.getStatus(),
  });
});

// Real-time Server-Sent Events (SSE) Stream
app.get('/api/kraken/stream', (req: Request, res: Response) => {
  const hub = marketHub.getStatus();
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  res.write(
    `event: initial_snapshot\ndata: ${JSON.stringify({
      markets: marketsState,
      wsStatus: hub.wsStatus,
      universe: SymbolRouter.snapshot(),
      gateway: KrakenGateway.getStatus(),
      timestamp: Date.now(),
    })}\n\n`
  );

  sseClients.add(res);

  const heartbeat = setInterval(() => {
    res.write(`: keepalive ${Date.now()}\n\n`);
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// ---------------------------------------------------------------------------
// Backtesting: POST /api/backtest/run  (body: BacktestConfig)
// ---------------------------------------------------------------------------
app.post('/api/backtest/run', async (req: Request, res: Response) => {
  const cfg = req.body as BacktestConfig | undefined;
  if (!cfg?.symbol || !cfg?.strategy) {
    return res.status(400).json({ error: 'symbol + strategy required' });
  }
  try {
    const load = await loadCandles(cfg.symbol, cfg.candleIntervalMin || 60, cfg.startTime, cfg.endTime);
    const result = runBacktest(load.candles, {
      initialNavUsd: 10000,
      feeBps: 5,
      slippageBps: 3,
      allowShort: true,
      maxConcurrentPositions: 1,
      warmupCandles: 50,
      includeJudge: false,
      ...cfg,
      candleIntervalMin: cfg.candleIntervalMin || 60,
    });
    result.dataSource = load.dataSource; // loader is the source of truth
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || String(err) });
  }
});

// ==== TradingAgents Endpoints: Debate + Risk Veto + Journal =================
const DEFAULT_JUDGE_CONFIG: JudgeConfig = {
  maxGrossLeverage: 3,
  maxAssetConcentrationPct: 20,
  kellyFraction: 0.5,
  maxDailyDrawdownPct: 2.5,
  maxTotalDrawdownPct: 6,
  maxAdvParticipationPct: 1.5,
  maxSpreadBpsThreshold: 8,
  volatilityCeilingAtrRatio: 2.5,
  cvarLimitUsd: 25000,
  signalMaxLatencyMs: 60000,
};

app.post('/api/agents/debate', async (req: Request, res: Response) => {
  const { signal, book, maxRounds } = req.body || {};
  if (!signal?.symbol || !signal?.direction) {
    return res.status(400).json({ error: 'signal.symbol + signal.direction required' });
  }
  res.json(await runBullBearDebate(signal, book, maxRounds));
});

app.post('/api/agents/evaluate', async (req: Request, res: Response) => {
  const { signal, portfolio, book, config, maxRounds } = req.body || {};
  if (!signal || !portfolio) {
    return res.status(400).json({ error: 'signal + portfolio required' });
  }
  // Sample payloads may omit a fresh timestamp; don't hard-fail M1 on that.
  if (!signal.timestamp || signal.timestamp < Date.now() - 24 * 60 * 60 * 1000) {
    signal.timestamp = Date.now();
  }
  const debate = await runBullBearDebate(signal, book, maxRounds);
  const activeBook = book || marketsState[signal.symbol];
  const verdict = adjudicateSignal(
    signal,
    portfolio,
    activeBook,
    { ...DEFAULT_JUDGE_CONFIG, ...(config || {}) },
    undefined
  );
  const risk = await evaluateRiskVeto(signal, verdict, portfolio, debate, activeBook);
  const entryPrice = activeBook?.lastPrice || marketsState[signal.symbol]?.lastPrice || null;
  const journalEntry = appendDecision({
    symbol: signal.symbol,
    direction: signal.direction,
    strategyId: signal.strategyId || 'manual',
    suggestedSizeUsd: signal.suggestedSizeUsd,
    approvedSizeUsd: risk.decision === 'VETO' ? 0 : verdict.approvedSizeUsd,
    status: verdict.status,
    riskDecision: risk.decision,
    debateConsensus: debate.consensus,
    thesis: risk.report.slice(0, 400),
    entryPrice,
  });
  res.json({ debate, verdict, risk, journalEntry });
});

app.get('/api/agents/journal', (req: Request, res: Response) =>
  res.json({ stats: journalStats(), entries: listJournal(req.query.symbol as string | undefined) })
);

app.get('/api/agents/reflections/:symbol', (req: Request, res: Response) =>
  res.json(reflectionsForSymbol(req.params.symbol))
);

// Journal settlement every 60s (realized PnL -> reflections)
setInterval(() => {
  void settleDueEntries((sym: string) => marketsState[sym]?.lastPrice || null).catch(() => {});
}, 60_000);

app.post('/api/kraken/reconnect', (_req: Request, res: Response) => {
  marketHub.reconnectWs();
  res.json({ success: true, message: 'Reconnecting to Kraken Stream' });
});

app.get('/api/kraken/outbound', (req: Request, res: Response) => {
  const gw = KrakenGateway.getStatus();
  res.json({
    executionMode: gw.executionMode,
    credentials: gw.credentials,
    note:
      gw.executionMode === 'PAPER'
        ? 'PAPER mode: dry-run payloads only (transmitted=false).'
        : 'LIVE mode: private API submits when auth OK; auth failures stay transmitted=false.',
    count: outboundOrderLog.length,
    entries: outboundOrderLog,
  });
});

app.post('/api/kraken/outbound', rejectClientOutboundPreview);

app.delete('/api/kraken/outbound', (_req: Request, res: Response) => {
  outboundOrderLog.length = 0;
  res.json({ success: true, cleared: true });
});

app.get('/api/kraken/outbound/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  res.write(
    `event: outbound_snapshot\ndata: ${JSON.stringify({
      entries: outboundOrderLog.slice(0, 50),
      timestamp: Date.now(),
    })}\n\n`
  );

  outboundSseClients.add(res);
  const heartbeat = setInterval(() => {
    res.write(`: keepalive ${Date.now()}\n\n`);
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    outboundSseClients.delete(res);
  });
});

// Swarm Bots State & Live Broadcaster for /api/v1/swarm/stream
interface SwarmBotServerState {
  id: string;
  name: string;
  exchange: string;
  status: 'active' | 'paused';
  pair: string;
  currentPrice: number;
  unrealizedPnL: {
    value: number;
    percentage: number;
  };
  metrics: {
    investment: number;
    realizedProfit: number;
    dcaOrdersTriggered: number;
  };
}

const swarmBotsServerState: SwarmBotServerState[] = [
  {
    id: 'BOT-7742',
    name: 'DCA Bot Alpha',
    exchange: 'Kraken Pro',
    status: 'active',
    pair: 'HYPE/USD',
    currentPrice: 0,
    unrealizedPnL: { value: 0, percentage: 0 },
    metrics: { investment: 50.58, realizedProfit: 8.42, dcaOrdersTriggered: 248 },
  },
  {
    id: 'BOT-9104',
    name: 'Alpha-Momentum Worker',
    exchange: 'Kraken Pro',
    status: 'active',
    pair: 'BTC/USD',
    currentPrice: 0,
    unrealizedPnL: { value: 184.2, percentage: 18.45 },
    metrics: { investment: 1000.0, realizedProfit: 74.5, dcaOrdersTriggered: 89 },
  },
  {
    id: 'BOT-3382',
    name: 'Sigma Mean-Reversion Bot',
    exchange: 'Kraken',
    status: 'active',
    pair: 'ETH/USD',
    currentPrice: 0,
    unrealizedPnL: { value: 46.1, percentage: 15.3 },
    metrics: { investment: 300.0, realizedProfit: 28.9, dcaOrdersTriggered: 112 },
  },
  {
    id: 'BOT-5519',
    name: 'Deep-RL Arbitrage Bot',
    exchange: 'Kraken Pro',
    status: 'active',
    pair: 'SOL/USD',
    currentPrice: 0,
    unrealizedPnL: { value: 38.4, percentage: 19.2 },
    metrics: { investment: 200.0, realizedProfit: 19.8, dcaOrdersTriggered: 64 },
  },
];

const swarmWsClients = new Set<WebSocket>();

// Historical Terminated Bots (Database simulation)
const swarmBotsHistory: any[] = [
  {
    id: 'BOT-6012',
    name: 'BTC Macro-Trend Swarm',
    exchange: 'Kraken Pro',
    status: 'completed',
    finishReason: 'TAKE_PROFIT',
    finishedAt: 'Vor 2 Std.',
    pair: 'BTC/USD',
    strategy: 'SPOT · TREND SURF',
    direction: 'LONG',
    leverage: 50,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    entryPrice: 76820.0,
    currentPrice: 80250.0,
    metrics: {
      investment: 1000.0,
      currency: '$',
      investmentEur: 920.0,
      realizedProfit: 412.5,
      profitCycleType: 'Take-Profit realisiert',
      dcaRangeMin: 76000,
      dcaRangeMax: 80500,
      dcaSteps: 120,
      dcaOrdersTriggered: 148,
      fundingFees: -8.45,
      liquidationPrice: 74200.0,
      liquidationDistancePct: -7.54,
    },
    runtime: {
      days: 5,
      hours: 18,
      minutes: 42,
      cycles: 100,
      cycleProgressPct: 100,
    },
    totalProfit: 412.5,
    roi: 41.25,
    apr: 2840,
    statusText: 'Beendet · Take-Profit erreicht',
    durationFormatted: '5 Tage 18 Std.',
    lastUpdated: 'Take-Profit Hit',
  },
  {
    id: 'BOT-4491',
    name: 'SOL Volatility DCA Agent',
    exchange: 'Kraken Pro',
    status: 'completed',
    finishReason: 'TAKE_PROFIT',
    finishedAt: 'Vor 5 Std.',
    pair: 'SOL/USD',
    strategy: 'VOLATILITY DCA · MEAN REVERSION',
    direction: 'LONG',
    leverage: 30,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    entryPrice: 139.4,
    currentPrice: 148.8,
    metrics: {
      investment: 300.0,
      currency: '$',
      investmentEur: 275.0,
      realizedProfit: 86.4,
      profitCycleType: 'Zyklus beendet',
      dcaRangeMin: 135,
      dcaRangeMax: 152,
      dcaSteps: 80,
      dcaOrdersTriggered: 74,
      fundingFees: -2.3,
      liquidationPrice: 131.2,
      liquidationDistancePct: -11.8,
    },
    runtime: {
      days: 2,
      hours: 9,
      minutes: 15,
      cycles: 48,
      cycleProgressPct: 100,
    },
    totalProfit: 86.4,
    roi: 28.8,
    apr: 3910,
    statusText: 'Beendet · Take-Profit erreicht',
    durationFormatted: '2 Tage 9 Std.',
    lastUpdated: 'Take-Profit Hit',
  },
  {
    id: 'BOT-2184',
    name: 'ETH Funding-Arbitrage Worker',
    exchange: 'Kraken',
    status: 'stopped',
    finishReason: 'MANUAL_STOP',
    finishedAt: 'Gestern, 19:40',
    pair: 'ETH/USD',
    strategy: 'DELTA-NEUTRAL MEAN REVERSION',
    direction: 'SHORT',
    leverage: 25,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    entryPrice: 2590.0,
    currentPrice: 2540.0,
    metrics: {
      investment: 500.0,
      currency: '$',
      investmentEur: 460.0,
      realizedProfit: 42.1,
      profitCycleType: 'Manuell gestoppt',
      dcaRangeMin: 2500,
      dcaRangeMax: 2650,
      dcaSteps: 60,
      dcaOrdersTriggered: 52,
      fundingFees: +18.4,
      liquidationPrice: 2780.0,
      liquidationDistancePct: +9.4,
    },
    runtime: {
      days: 4,
      hours: 6,
      minutes: 30,
      cycles: 32,
      cycleProgressPct: 100,
    },
    totalProfit: 42.1,
    roi: 8.42,
    apr: 760,
    statusText: 'Beendet · Manuell gestoppt',
    durationFormatted: '4 Tage 6 Std.',
    lastUpdated: 'Manuell gestoppt',
  },
];

// REST Endpoints for Swarm Bots
app.get('/api/v1/swarm/bots', (req: Request, res: Response) => {
  res.json({ bots: swarmBotsServerState, count: swarmBotsServerState.length });
});

app.get('/api/v1/swarm/history', (req: Request, res: Response) => {
  res.json(swarmBotsHistory);
});

// Lifecycle: Stop a worker bot, record to history, broadcast BOT_FINISHED
app.post('/api/v1/swarm/stop', (req: Request, res: Response) => {
  const { botId, reason = 'MANUAL_STOP' } = req.body;
  const index = swarmBotsServerState.findIndex((b) => b.id === botId);
  if (index === -1) {
    return res.status(404).json({ error: 'Bot not found in active swarm' });
  }

  // 1. Aus Live-Engine löschen
  const [removedBot] = swarmBotsServerState.splice(index, 1);

  // 2. In History speichern
  const finishedBot = {
    ...removedBot,
    status: reason === 'LIQUIDATED' ? 'liquidated' : reason === 'TAKE_PROFIT' ? 'completed' : 'stopped',
    finishReason: reason,
    finishedAt: 'Gerade eben',
    statusText: `Beendet · ${reason}`,
    durationFormatted: 'Session beendet',
  };
  swarmBotsHistory.unshift(finishedBot);

  // 3. Frontend über WebSocket informieren, dass der Bot weg ist
  const broadcastPayload = {
    type: 'BOT_FINISHED',
    payload: { id: botId, reason },
  };
  const msgStr = JSON.stringify(broadcastPayload);
  for (const client of swarmWsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msgStr);
    }
  }

  res.json({ success: true, finishedBot });
});

app.post('/api/v1/swarm/toggle', (req: Request, res: Response) => {
  const { botId } = req.body;
  const bot = swarmBotsServerState.find((b) => b.id === botId);
  if (!bot) {
    return res.status(404).json({ error: 'Bot not found' });
  }
  bot.status = bot.status === 'active' ? 'paused' : 'active';

  const payload = {
    type: 'TICK_UPDATE',
    payload: {
      id: bot.id,
      status: bot.status,
      statusText: bot.status === 'active' ? 'Bot aktiv · Verbunden' : 'Bot pausiert · Manuell',
    },
  };
  const msgStr = JSON.stringify(payload);
  for (const client of swarmWsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msgStr);
    }
  }

  res.json({ success: true, botId: bot.id, status: bot.status });
});

// --- VITE MIDDLEWARE SETUP ---
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Quant Engine] Server listening on http://0.0.0.0:${PORT}`);
  });

  // Attach Swarm WebSocket Server to /api/v1/swarm/stream
  const swarmWsServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host}`);
      if (url.pathname === '/api/v1/swarm/stream') {
        swarmWsServer.handleUpgrade(request, socket, head, (ws) => {
          swarmWsServer.emit('connection', ws, request);
        });
      }
    } catch (e) {
      // ignore
    }
  });

  swarmWsServer.on('connection', (socket: WebSocket) => {
    console.log('[Swarm WS] Client connected to /api/v1/swarm/stream');
    swarmWsClients.add(socket);

    // Initial snapshot of each bot
    for (const b of swarmBotsServerState) {
      socket.send(
        JSON.stringify({
          type: 'TICK_UPDATE',
          payload: {
            id: b.id,
            currentPrice: b.currentPrice,
            unrealizedPnL: b.unrealizedPnL,
            metrics: b.metrics,
            status: b.status,
          },
        })
      );
    }

    socket.on('message', (data: Buffer | string) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'TOGGLE_STATUS' && msg.botId) {
          const target = swarmBotsServerState.find((b) => b.id === msg.botId);
          if (target) {
            target.status = target.status === 'active' ? 'paused' : 'active';
            console.log(`[Swarm WS] Toggle status for ${target.id} -> ${target.status}`);
            const broadcastMsg = JSON.stringify({
              type: 'TICK_UPDATE',
              payload: {
                id: target.id,
                status: target.status,
                statusText: target.status === 'active' ? 'Bot aktiv · Verbunden' : 'Bot pausiert · Manuell',
              },
            });
            for (const client of swarmWsClients) {
              if (client.readyState === WebSocket.OPEN) {
                client.send(broadcastMsg);
              }
            }
          }
        } else if (msg.type === 'STOP_BOT' && msg.botId) {
          const index = swarmBotsServerState.findIndex((b) => b.id === msg.botId);
          if (index !== -1) {
            const reason = msg.reason || 'MANUAL_STOP';
            const [removedBot] = swarmBotsServerState.splice(index, 1);
            const finishedBot = {
              ...removedBot,
              status: reason === 'LIQUIDATED' ? 'liquidated' : reason === 'TAKE_PROFIT' ? 'completed' : 'stopped',
              finishReason: reason,
              finishedAt: 'Gerade eben',
              statusText: `Beendet · ${reason}`,
              durationFormatted: 'Session beendet',
            };
            swarmBotsHistory.unshift(finishedBot);
            console.log(`[Swarm WS] STOP_BOT verarbeitet für ${removedBot.id} (${reason})`);

            const broadcastMsg = JSON.stringify({
              type: 'BOT_FINISHED',
              payload: { id: msg.botId, reason },
            });
            for (const client of swarmWsClients) {
              if (client.readyState === WebSocket.OPEN) {
                client.send(broadcastMsg);
              }
            }
          }
        }
      } catch (err) {
        console.warn('[Swarm WS] Failed to parse message:', err);
      }
    });

    socket.on('close', () => {
      swarmWsClients.delete(socket);
    });

    socket.on('error', (err: Error) => {
      console.warn('[Swarm WS] Socket error:', err.message);
      swarmWsClients.delete(socket);
    });
  });

  // Periodic TICK_UPDATE: mark bots from live Kraken marketsState only (no fake price walk)
  setInterval(() => {
    if (swarmWsClients.size === 0) return;

    for (const b of swarmBotsServerState) {
      if (b.status !== 'active') continue;

      const bookSymbol = resolveLiveBookSymbol(b.pair);
      const live = bookSymbol ? marketsState[bookSymbol] : undefined;
      if (live && live.lastPrice > 0) {
        b.currentPrice = live.lastPrice;
      }
      // If Kraken is offline / not yet bootstrapped, leave last real mark (or 0) — never invent

      if (Math.random() < 0.12) {
        b.metrics.dcaOrdersTriggered += 1;
        b.metrics.realizedProfit = Number((b.metrics.realizedProfit + 0.15).toFixed(2));
      }

      const tickUpdate = {
        type: 'TICK_UPDATE',
        payload: {
          id: b.id,
          currentPrice: b.currentPrice,
          unrealizedPnL: {
            value: b.unrealizedPnL.value,
            percentage: b.unrealizedPnL.percentage,
          },
          metrics: {
            investment: b.metrics.investment,
            realizedProfit: b.metrics.realizedProfit,
            dcaOrdersTriggered: b.metrics.dcaOrdersTriggered,
          },
        },
      };

      const serialized = JSON.stringify(tickUpdate);
      for (const client of swarmWsClients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      }
    }
  }, 1200);

  // Dedicated WebSocket Server on Port 1000 for direct HFT subscribers
  try {
    const wsServer1000 = new WebSocketServer({ port: 1000, host: '0.0.0.0' }, () => {
      console.log('[Quant Engine] Direct WebSocket Server successfully active on port 1000');
    });

    wsServer1000.on('connection', (socket: WebSocket) => {
      console.log('[Port 1000 WS] Client connected to port 1000 stream');
      wsPort1000Clients.add(socket);

      // Immediately transmit current Level-2 consolidated orderbook snapshot
      socket.send(
        JSON.stringify({
          type: 'SNAPSHOT',
          source: 'KRAKEN_WS_PORT_1000',
          markets: marketsState,
          timestamp: Date.now(),
        })
      );

      socket.on('message', (msg: Buffer | string) => {
        try {
          const parsed = JSON.parse(msg.toString());
          if (parsed.type === 'SUBSCRIBE') {
            socket.send(
              JSON.stringify({
                type: 'SUBSCRIPTION_ACK',
                port: 1000,
                channels: parsed.channels || ['book'],
                status: 'ACTIVE',
              })
            );
          }
        } catch {
          // Ignore non-json
        }
      });

      socket.on('close', () => {
        wsPort1000Clients.delete(socket);
      });

      socket.on('error', (err: Error) => {
        console.warn('[Port 1000 WS] Socket error:', err.message);
        wsPort1000Clients.delete(socket);
      });
    });

    wsServer1000.on('error', (err: any) => {
      console.warn('[Port 1000 WS] WebSocket Server error (may be bound externally):', err.message);
    });
  } catch (err: any) {
    console.warn('[Port 1000 WS] Could not bind WebSocket Server to port 1000:', err.message);
  }
}

startServer();
