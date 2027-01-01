import express, { type Express, type Request, type Response } from 'express';
import path from 'node:path';
import type { Server } from 'node:http';
import { createServer as createViteServer } from 'vite';
import WebSocket, { WebSocketServer } from 'ws';
import {
  getActiveCtraderOAuthToken,
  tickCtraderPriorityRunner,
} from '../ctraderPropEngine.ts';
import {
  fetchFinanceNewsFeed,
  startPionexBackgroundLoop,
} from '../pionexAndNewsEngine.ts';
import { startLiveQuotes } from '../liveQuotes.ts';
import { tickPineLive } from '../pineLive.ts';
import { PIONEX_STREAM_SYMBOLS, startPionexStream } from '../pionexStream.ts';
import {
  getPropFirmPersistentState,
  tickChallengeBots,
  tickLivePaperChallenge,
} from '../propFirmLiveEngine.ts';
import { sanitizeCorruptedPaperBooks, startPaperRedis } from '../redisPaperLake.ts';
import {
  configureScreenerSchedule,
  loadPersistentStrategyStore,
  runScheduledScreenerCycle,
} from '../terminalEngine.ts';
import {
  installProcessResilienceGuards,
  resolveServerConfig,
} from './runtimeConfig.ts';
import { createServerApp } from './createServerApp.ts';
import { getKrakenMarketPrice } from '../features/market-data/marketState.ts';
import {
  bootstrapKrakenDepthRest,
  bootstrapKrakenTickerRest,
  connectKrakenWebSocket,
  startKrakenDepthWatchdog,
} from '../features/market-data/krakenFeed.ts';
import { attachMarketWsConnection } from '../features/market-data/marketRoutes.ts';
import { attachSwarmWsConnection } from '../features/swarm-bots/swarmRoutes.ts';
import {
  pushJournalEntry,
  runKrakenStartupOrchestration,
} from '../features/kraken-cli/cliState.ts';
import {
  fetchPineCandles,
  guardPaperBrackets,
} from '../features/paper-trading/paperExecutionEngine.ts';
import { runPaperScaleOrders } from '../features/paper-trading/paperScaleOrders.ts';
import { startMemoryWatchdog } from '../features/system-health/systemHealthRoutes.ts';
import { runLeadLagWatcherCycle } from '../features/dual-loop/dualLoopRoutes.ts';

function startBackgroundIntervals(): void {
  setInterval(() => {
    bootstrapKrakenTickerRest().catch(() => {});
  }, 30000);

  let isPineLiveBusy = false;
  setInterval(() => {
    if (isPineLiveBusy) return;
    isPineLiveBusy = true;
    tickPineLive(fetchPineCandles)
      .catch((err) => {
        console.warn('[Pine Live] Tick Warnung:', err?.message || err);
      })
      .finally(() => {
        isPineLiveBusy = false;
      });
  }, 10000);

  let isChallengeBotsBusy = false;
  setInterval(() => {
    if (isChallengeBotsBusy) return;
    isChallengeBotsBusy = true;
    tickChallengeBots(getKrakenMarketPrice)
      .catch((err) => {
        console.warn('[PropFirm Bots] Tick Warnung:', err?.message || err);
      })
      .finally(() => {
        isChallengeBotsBusy = false;
      });
  }, 10000);

  let isCtraderPriorityBusy = false;
  setInterval(() => {
    if (isCtraderPriorityBusy) return;
    const activeAuth = getActiveCtraderOAuthToken();
    if (!activeAuth) return;
    isCtraderPriorityBusy = true;
    tickCtraderPriorityRunner(activeAuth.accessToken, getKrakenMarketPrice)
      .catch((err) => {
        console.warn('[cTrader Priority Watcher] Tick Warnung:', err?.message || err);
      })
      .finally(() => {
        isCtraderPriorityBusy = false;
      });
  }, 3000);

  let isPropFirmWatcherBusy = false;
  setInterval(() => {
    if (isPropFirmWatcherBusy) return;
    const curState = getPropFirmPersistentState();
    const hasAnyActive = curState.liveSessions.some((s) => s.status === 'ACTIVE');
    if (!hasAnyActive) return;
    isPropFirmWatcherBusy = true;
    tickLivePaperChallenge(getKrakenMarketPrice)
      .catch((err) => {
        console.warn('[PropFirm 24/7 Watcher] Live-OHLC Tick Fehler:', err?.message || err);
      })
      .finally(() => {
        isPropFirmWatcherBusy = false;
      });
  }, 5000);

  setTimeout(runLeadLagWatcherCycle, 1500);
  setInterval(runLeadLagWatcherCycle, 6000);
}

function attachRealtimeWebSockets(server: Server, host: string, port: number): void {
  const swarmWsServer = new WebSocketServer({ noServer: true });
  const krakenDirectWsServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host}`);
      if (url.pathname === '/api/v1/swarm/stream') {
        swarmWsServer.handleUpgrade(request, socket, head, (ws) => {
          swarmWsServer.emit('connection', ws, request);
        });
      } else if (url.pathname === '/api/kraken/ws' || url.pathname === '/ws/kraken') {
        krakenDirectWsServer.handleUpgrade(request, socket, head, (ws) => {
          krakenDirectWsServer.emit('connection', ws, request);
        });
      }
    } catch {
      // ignore
    }
  });

  krakenDirectWsServer.on('connection', (socket: WebSocket) => {
    attachMarketWsConnection(socket, 'KRAKEN_WS_PORT_3000', port, '[Kraken Direct WS]');
  });

  swarmWsServer.on('connection', (socket: WebSocket) => {
    attachSwarmWsConnection(socket);
  });

  try {
    const wsServer1000 = new WebSocketServer({ port: 1000, host }, () => {
      console.log('[Quant Engine] Direct WebSocket Server successfully active on port 1000');
    });

    wsServer1000.on('connection', (socket: WebSocket) => {
      attachMarketWsConnection(socket, 'KRAKEN_WS_PORT_1000', 1000, '[Port 1000 WS]');
    });

    wsServer1000.on('error', (err: any) => {
      console.warn('[Port 1000 WS] WebSocket Server error (may be bound externally):', err.message);
    });
  } catch (err: any) {
    console.warn('[Port 1000 WS] Could not bind WebSocket Server to port 1000:', err.message);
  }
}

export async function startServer(existingApp?: Express): Promise<Server> {
  installProcessResilienceGuards();
  startKrakenDepthWatchdog();
  startMemoryWatchdog();

  const { port, host } = resolveServerConfig();
  const app = existingApp ?? createServerApp();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(port, host, () => {
    console.log(`[Quant Engine] Server listening on http://${host}:${port}`);
    loadPersistentStrategyStore();
    const repairedLedgers = sanitizeCorruptedPaperBooks();
    for (const r of repairedLedgers) {
      pushJournalEntry({
        id: `JRN-HEAL-${Date.now()}-${r.strategyId}`,
        timestamp: Date.now(),
        text: `[LEDGER SANITIZE] Korruptes Paper Book "${r.strategyId}" (${r.reason}) automatisch auf Basis $${r.resetBasis.toFixed(2)} zurückgesetzt.`,
      });
    }
    setTimeout(() => {
      bootstrapKrakenTickerRest().catch((e) => console.warn('[Ticker Bootstrap]', e));
      bootstrapKrakenDepthRest();
      connectKrakenWebSocket();
      startPionexBackgroundLoop(25_000);
      void fetchFinanceNewsFeed(false).catch(() => {});
      startLiveQuotes();
      startPaperRedis();
      startPionexStream(PIONEX_STREAM_SYMBOLS);
      setInterval(() => {
        guardPaperBrackets();
        runPaperScaleOrders();
      }, 2_000);
      runScheduledScreenerCycle(getKrakenMarketPrice);
      configureScreenerSchedule({ enabled: true, intervalSec: 15 }, getKrakenMarketPrice);
      runKrakenStartupOrchestration().catch((err) => {
        console.warn('[Kraken CLI] Startup orchestration async warning:', err);
      });
    }, 1_200);
  });

  startBackgroundIntervals();
  attachRealtimeWebSockets(server, host, port);
  return server;
}
