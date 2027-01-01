import type { Express, Request, Response } from 'express';
import v8 from 'node:v8';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { pruneCcxtLeadLagCaches } from '../../ccxtLeadLagWatcher.ts';
import { pruneGoogleTtsCache } from '../../googleTtsEngine.ts';
import { getCommentaryCacheSize, pruneCommentaryCache } from '../../liveCommentator.ts';
import { pruneMultiAgentMemory } from '../../multiAgentStore.ts';
import { getAgentMemoryStats, pruneAgentMemory } from '../../omegaAgent.ts';
import { getPionexMemoryStats, prunePionexAndNewsCaches } from '../../pionexAndNewsEngine.ts';
import { getRedisLakeMeta, pruneRedisPaperLakeCache } from '../../redisPaperLake.ts';
import { pruneStudioBroadcastMemory } from '../../studioBroadcastEngine.ts';
import { trimTerminalEngineMemory } from '../../terminalEngine.ts';
import {
  pruneDeadRealtimeClients,
  sseClients,
  swarmWsClients,
  wsPort1000Clients,
} from '../../infrastructure/realtimeHub.ts';
import {
  krakenStreamMetrics,
  pruneMarketStateBuffers,
} from '../market-data/marketState.ts';
import { pruneSwarmState } from '../swarm-bots/swarmState.ts';
import { pruneKrakenCliBuffers } from '../kraken-cli/cliState.ts';

interface MemorySample {
  timestamp: number;
  timeFormatted: string;
  rssMb: number;
  heapUsedMb: number;
}

const elDelayMonitor = monitorEventLoopDelay({ resolution: 20 });
elDelayMonitor.enable();

const memoryHistory: MemorySample[] = [];
let autoSweepsCount = 0;
let lastSweepAt: number | null = null;
let lastAsyncSweepAt = 0;
let lastGcAt = 0;
let sweepScheduled = false;
let memoryWatchdogTimer: NodeJS.Timeout | null = null;

export function performMemoryHygieneSweep(forceGc = false, aggressive = false): void {
  pruneDeadRealtimeClients();
  pruneSwarmState();
  pruneKrakenCliBuffers();
  pruneMarketStateBuffers();

  pruneRedisPaperLakeCache(aggressive);
  pruneCommentaryCache(aggressive);
  pruneAgentMemory(aggressive);
  prunePionexAndNewsCaches(aggressive);
  trimTerminalEngineMemory(aggressive);
  pruneGoogleTtsCache(aggressive);
  pruneStudioBroadcastMemory(aggressive);
  pruneMultiAgentMemory(aggressive);
  pruneCcxtLeadLagCaches(aggressive);

  const now = Date.now();
  if (forceGc && now - lastGcAt >= 30_000 && typeof (globalThis as any).gc === 'function') {
    try {
      lastGcAt = now;
      (globalThis as any).gc();
    } catch {}
  }

  autoSweepsCount += 1;
  lastSweepAt = now;
}

function scheduleNonBlockingSweep(aggressive: boolean): void {
  const now = Date.now();
  if (sweepScheduled || now - lastAsyncSweepAt < 5000) return;
  sweepScheduled = true;
  lastAsyncSweepAt = now;
  setImmediate(() => {
    sweepScheduled = false;
    performMemoryHygieneSweep(false, aggressive);
  });
}

export function captureMemoryTelemetry(recordHistory = false) {
  const mem = process.memoryUsage();
  const heapStats = v8.getHeapStatistics();
  const rssMb = Math.round((mem.rss / (1024 * 1024)) * 10) / 10;
  const heapUsedMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;
  const heapTotalMb = Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10;
  const heapLimitMb = Math.round((heapStats.heap_size_limit / (1024 * 1024)) * 10) / 10;
  const externalMb = Math.round((mem.external / (1024 * 1024)) * 10) / 10;
  const arrayBuffersMb = Math.round(((mem.arrayBuffers || 0) / (1024 * 1024)) * 10) / 10;
  const heapUtilizationPct =
    heapLimitMb > 0 ? Math.round((heapUsedMb / heapLimitMb) * 1000) / 10 : 0;
  const eventLoopLagMs = Math.round((elDelayMonitor.mean / 1e6) * 100) / 100;
  const eventLoopP99Ms = Math.round((elDelayMonitor.percentile(99) / 1e6) * 100) / 100;
  const now = Date.now();

  if (recordHistory || memoryHistory.length === 0) {
    memoryHistory.push({
      timestamp: now,
      timeFormatted: new Date(now).toLocaleTimeString('de-DE', { hour12: false }),
      rssMb,
      heapUsedMb,
    });
    if (memoryHistory.length > 60) {
      memoryHistory.shift();
    }
  }

  if (heapUtilizationPct > 70 || heapUsedMb > 220 || rssMb > 550) {
    scheduleNonBlockingSweep(heapUtilizationPct > 80 || heapUsedMb > 320);
  }

  const status: 'OPTIMAL' | 'ELEVATED' | 'CRITICAL' =
    heapUtilizationPct > 82 || rssMb > 700 || heapUsedMb > 350
      ? 'CRITICAL'
      : heapUtilizationPct > 65 || rssMb > 480 || heapUsedMb > 200
      ? 'ELEVATED'
      : 'OPTIMAL';

  const lakeMeta = getRedisLakeMeta();
  const agentStats = getAgentMemoryStats();
  const pionexStats = getPionexMemoryStats();

  return {
    timestamp: now,
    uptimeSec: Math.floor(process.uptime()),
    rssMb,
    heapUsedMb,
    heapTotalMb,
    heapLimitMb,
    heapUtilizationPct,
    externalMb,
    arrayBuffersMb,
    eventLoopLagMs,
    eventLoopP99Ms,
    wsClientsCount: wsPort1000Clients.size,
    swarmWsClientsCount: swarmWsClients.size,
    sseClientsCount: sseClients.size,
    krakenWsStatus: krakenStreamMetrics.wsStatus,
    autoSweepsCount,
    lastSweepAt,
    status,
    memoryGuard: {
      lakeBooksCount: lakeMeta.booksCount,
      maxLakeBooks: lakeMeta.maxBooksInMemory,
      commentaryCacheCount: getCommentaryCacheSize(),
      idempotencyCount: agentStats.idempotencyCount,
      externalChronicleIdsCount: pionexStats.externalChronicleIdsCount,
    },
    history: memoryHistory,
  };
}

export function startMemoryWatchdog(): void {
  if (memoryWatchdogTimer) return;
  captureMemoryTelemetry(true);
  memoryWatchdogTimer = setInterval(() => {
    performMemoryHygieneSweep(false, false);
    captureMemoryTelemetry(true);
    elDelayMonitor.reset();
  }, 15000);
  memoryWatchdogTimer.unref();
}

export function registerSystemHealthRoutes(app: Express): void {
  app.get('/api/health', (_req: Request, res: Response) => {
    const mem = captureMemoryTelemetry(false);
    res.json({
      status: 'ok',
      krakenStatus: krakenStreamMetrics.wsStatus,
      messagesReceived: krakenStreamMetrics.messagesReceived,
      clientsConnected: sseClients.size,
      memory: {
        rssMb: mem.rssMb,
        heapUsedMb: mem.heapUsedMb,
        heapUtilizationPct: mem.heapUtilizationPct,
        eventLoopLagMs: mem.eventLoopLagMs,
        uptimeSec: mem.uptimeSec,
        status: mem.status,
      },
    });
  });

  app.get('/api/system/memory', (_req: Request, res: Response) => {
    res.json(captureMemoryTelemetry(false));
  });

  app.post('/api/system/gc-sweep', (_req: Request, res: Response) => {
    performMemoryHygieneSweep(true, true);
    res.json(captureMemoryTelemetry(true));
  });
}
