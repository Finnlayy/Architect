import type { Express, Request, Response } from 'express';
import type WebSocket from 'ws';
import type { TimeframeId } from '../../../types/terminal.ts';
import { fetchLiveOrderBook } from '../../liveQuotes.ts';
import { getPionexStreamStatus } from '../../pionexStream.ts';
import {
  getProviderOAuthSession,
  getProviderSessionCookieName,
} from '../oauth/oauthProviderRegistry.ts';
import { fetchCascadedMarketData, resolveInstrumentMeta } from '../../terminalEngine.ts';
import {
  MAX_SSE_CLIENTS,
  sseClients,
  wsPort1000Clients,
} from '../../infrastructure/realtimeHub.ts';
import {
  getKrakenMarketPrice,
  krakenStreamMetrics,
  marketsState,
  ohlcEpochByKey,
  timeframeDurationMs,
} from './marketState.ts';
import {
  forceKrakenPriceRecalibration,
  reconnectKrakenStream,
  type RecalibrationHooks,
} from './krakenFeed.ts';
import { DeepHistoryError, defaultDeepHistoryService } from './deepHistoryService.ts';

export function registerKrakenStreamRoutes(app: Express): void {
  // Snapshot of all markets
  app.get('/api/kraken/orderbook', (_req: Request, res: Response) => {
    res.json({
      source: 'KRAKEN_REAL_TIME',
      status: krakenStreamMetrics.wsStatus,
      timestamp: Date.now(),
      markets: marketsState,
    });
  });

  // Stream health and diagnostics
  app.get('/api/kraken/status', (_req: Request, res: Response) => {
    res.json({
      wsStatus: krakenStreamMetrics.wsStatus,
      endpoint: 'wss://ws.kraken.com/v2',
      restFallback: 'https://api.kraken.com/0/public/Depth',
      messagesReceived: krakenStreamMetrics.messagesReceived,
      lastMessageAgeMs: Date.now() - krakenStreamMetrics.lastMessageAt,
      activeSubscribers: sseClients.size,
      supportedSymbols: Object.keys(marketsState),
      online:
        krakenStreamMetrics.wsStatus === 'CONNECTED' ||
        Date.now() - krakenStreamMetrics.lastMessageAt < 15000,
    });
  });

  // Real-time Server-Sent Events (SSE) Stream (Hardened against client stalls & connection leaks)
  app.get('/api/kraken/stream', (req: Request, res: Response) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      const oldestClient = sseClients.values().next().value;
      if (oldestClient) {
        sseClients.delete(oldestClient);
        try {
          oldestClient.end();
        } catch {}
      }
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(
      `event: initial_snapshot\ndata: ${JSON.stringify({
        markets: marketsState,
        wsStatus: krakenStreamMetrics.wsStatus,
        timestamp: Date.now(),
      })}\n\n`
    );

    sseClients.add(res);

    const heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed || (res as any).writableNeedDrain) return;
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        cleanup();
      }
    }, 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    };

    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });

  // Force reconnect trigger
  app.post('/api/kraken/reconnect', (_req: Request, res: Response) => {
    reconnectKrakenStream();
    res.json({ success: true, message: 'Reconnecting to Kraken Stream' });
  });
}

export function registerKrakenRecalibrateRoutes(
  app: Express,
  hooks: RecalibrationHooks
): void {
  const handleRecalibrate = async (_req: Request, res: Response) => {
    try {
      const result = await forceKrakenPriceRecalibration(hooks);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message || 'Recalibration failed' });
    }
  };

  app.post('/api/kraken/recalibrate', handleRecalibrate);
  app.post('/api/kraken/cli/recalibrate', handleRecalibrate);
}

export function registerMarketOhlcRoutes(app: Express): void {
  app.get('/api/market/pionex-stream', (_req: Request, res: Response) => {
    res.json({ success: true, ...getPionexStreamStatus() });
  });

  app.get('/api/market/depth', async (req: Request, res: Response) => {
    const symbol = String(req.query.symbol || '');
    const meta = resolveInstrumentMeta(symbol);
    const book = await fetchLiveOrderBook(meta?.canonical || symbol).catch(() => null);
    if (!book) return res.status(404).json({ error: `Kein Orderbuch für ${symbol} verfügbar.` });
    res.json(book);
  });

  app.get('/api/market/ohlc', async (req: Request, res: Response) => {
    const isDeep = req.query.deep === '1' || req.query.deep === 'true';
    if (isDeep) {
      try {
        const symbol = String(req.query.symbol || 'BTC/USDT');
        const timeframe = String(req.query.timeframe || '1h');
        const limit = Number(req.query.limit || 2500);
        const venue = req.query.venue ? String(req.query.venue) : undefined;
        const providerRaw = req.query.provider ? String(req.query.provider).toUpperCase() : undefined;
        const provider = providerRaw === 'MEXC' ? 'MEXC' : providerRaw === 'BINANCE' ? 'BINANCE' : undefined;
        const instRaw = req.query.instrumentType ? String(req.query.instrumentType).toUpperCase() : undefined;
        const instrumentType = instRaw === 'PERP' ? 'PERP' : instRaw === 'SPOT' ? 'SPOT' : undefined;
        const allowProxy = req.query.allowProxy === '1' || req.query.allowProxy === 'true';
        const endTimeMs = req.query.endTimeMs ? Number(req.query.endTimeMs) : undefined;

        const deepRes = await defaultDeepHistoryService.fetchDeepHistory({
          symbol,
          timeframe,
          limit,
          venue,
          provider,
          instrumentType,
          allowProxy,
          endTimeMs: Number.isFinite(endTimeMs) ? endTimeMs : undefined,
        });

        res.json({
          success: true,
          schemaVersion: 2,
          deep: true,
          symbol: deepRes.manifest.canonicalSymbol,
          timeframe: deepRes.manifest.timeframe,
          activeProvider: deepRes.manifest.provider,
          dataSource: deepRes.manifest.qualityStatus === 'PROXY_DATASET' ? 'PROXY' : 'LIVE',
          isSynthetic: false,
          fromCache: deepRes.fromCache,
          pagesFetched: deepRes.pagesFetched,
          manifest: deepRes.manifest,
          candles: deepRes.candles,
        });
      } catch (err: any) {
        if (err instanceof DeepHistoryError) {
          res.status(err.httpStatus).json({
            success: false,
            code: err.code,
            error: err.message,
          });
          return;
        }
        res.status(502).json({
          success: false,
          code: 'UPSTREAM_ERROR',
          error: err?.message || 'Deep-History Abruf fehlgeschlagen.',
        });
      }
      return;
    }

    try {
      const symbol = String(req.query.symbol || 'BTC/USD');
      const timeframe = String(req.query.timeframe || '15m') as TimeframeId;
      const limit = Math.min(2000, Math.max(40, Number(req.query.limit) || 240));
      const alpacaSid = req.cookies?.[getProviderSessionCookieName('alpaca')] as string | undefined;
      const alpacaSession = getProviderOAuthSession('alpaca', alpacaSid);
      const data = await fetchCascadedMarketData(symbol, timeframe, limit, getKrakenMarketPrice, {
        alpacaOAuthToken: alpacaSession?.accessToken ?? null,
      });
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
      const sourceTier: 'primary' | 'fallback' = data.dataSource === 'LIVE' ? 'primary' : 'fallback';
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
}

export function attachMarketWsConnection(
  socket: WebSocket,
  sourceLabel: string,
  port: number,
  logPrefix: string
): void {
  console.log(`${logPrefix} Client connected`);
  wsPort1000Clients.add(socket);

  socket.send(
    JSON.stringify({
      type: 'SNAPSHOT',
      source: sourceLabel,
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
            port,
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
    if (logPrefix.includes('Port 1000')) {
      console.warn(`${logPrefix} Socket error:`, err.message);
    }
    wsPort1000Clients.delete(socket);
  });
}
