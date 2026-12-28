import React, { useState, useEffect, useRef, useCallback } from 'react';
import { User } from 'firebase/auth';
import { Header } from './components/Header';
import { JudgeGateView } from './components/JudgeGateView';
import { SwarmView } from './components/SwarmView';
import { PortfolioView } from './components/PortfolioView';
import { OrderbookView } from './components/OrderbookView';
import { BlueprintDocsView } from './components/BlueprintDocsView';
import { DriveBlueprintModal } from './components/DriveBlueprintModal';
import { WorkerBotsView } from './components/WorkerBotsView';
import { ConnectionHistoryModal } from './components/ConnectionHistoryModal';
import { KrakenOutboundView } from './components/KrakenOutboundView';
import { tradingAuthHeaders } from './services/pionexApi';

import {
  RawSignal,
  JudgeVerdict,
  ExecutionOrder,
  StrategyAgent,
  JudgeConfig,
  PortfolioState,
  OrderbookData,
  DriveBlueprintItem,
  WorkerBot,
  KrakenOutboundLogEntry,
} from './types/trading';

import {
  createInitialMarketData,
  executeVerdict,
  recalculatePortfolio,
  createInitialPortfolio,
} from './engine/marketEngine';
import { generateSwarmSignals } from './engine/swarmEngine';
import { adjudicateSignal } from './engine/judgeEngine';
import type { OhlcMetrics } from './engine/ohlcMetrics';
import { INITIAL_JUDGE_CONFIG, INITIAL_SWARM_STRATEGIES } from './data/canonicalBlueprint';
import { INITIAL_WORKER_BOTS, updateWorkerBotsWithMarket } from './data/workerBots';
import { useKrakenStream } from './hooks/useKrakenStream';
import { useOhlcFeeds, OHLC_PRIORITY_SYMBOLS } from './hooks/useOhlcFeeds';
import { initAuth, googleSignIn, logout, getAccessToken, setAccessTokenInMemory } from './services/firebase';
import { searchDriveFiles, fetchFileContent } from './services/googleDrive';
import { submitViaGateway } from './services/krakenOutbound';
import { SymbolRouter, type ExecutionMode } from './data/symbolRouter';

const PionexView = React.lazy(() => import('./components/PionexView'));

export default function App() {
  // Engine execution state
  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [tickCount, setTickCount] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<string>('judge');

  // Quant core state
  const [markets, setMarkets] = useState<Record<string, OrderbookData>>(createInitialMarketData);
  const [portfolio, setPortfolio] = useState<PortfolioState>(createInitialPortfolio);
  const [strategies, setStrategies] = useState<StrategyAgent[]>(INITIAL_SWARM_STRATEGIES);
  const [judgeConfig, setJudgeConfig] = useState<JudgeConfig>(INITIAL_JUDGE_CONFIG);
  const [workerBots, setWorkerBots] = useState<WorkerBot[]>(INITIAL_WORKER_BOTS);

  // Real-Time Kraken Market Stream Hook (Multi-tier WebSocket & Cloud Run Bridge)
  const kraken = useKrakenStream(isRunning);
  const ohlcMetrics = useOhlcFeeds(isRunning);
  const ohlcMetricsRef = useRef<Record<string, OhlcMetrics>>(ohlcMetrics);
  ohlcMetricsRef.current = ohlcMetrics;

  // Live Kraken L2 only — when offline keep last real snapshot / empty shells (never invent mids)
  const activeMarkets = kraken.isRealKrakenData ? kraken.markets : markets;

  const tickCountRef = useRef<number>(1);
  const marketsRef = useRef<Record<string, OrderbookData>>(activeMarkets);
  marketsRef.current = activeMarkets;
  const strategiesRef = useRef<StrategyAgent[]>(strategies);
  strategiesRef.current = strategies;
  const judgeConfigRef = useRef<JudgeConfig>(judgeConfig);
  judgeConfigRef.current = judgeConfig;

  // Streaming buffers
  const [signals, setSignals] = useState<RawSignal[]>(() => {
    const initialMarkets = createInitialMarketData();
    const initialSigs: RawSignal[] = [];
    const now = Date.now();
    for (let t = 14; t >= 1; t--) {
      const sigs = generateSwarmSignals(INITIAL_SWARM_STRATEGIES, initialMarkets, t);
      sigs.forEach((s, idx) => {
        s.timestamp = now - (t * 2400) + (idx * 150);
        initialSigs.push(s);
      });
    }
    return initialSigs.slice(0, 40);
  });
  const [verdicts, setVerdicts] = useState<JudgeVerdict[]>([]);
  const [orders, setOrders] = useState<ExecutionOrder[]>([]);
  const [outboundLog, setOutboundLog] = useState<KrakenOutboundLogEntry[]>([]);
  const [equityHistory, setEquityHistory] = useState<{ timestamp: number; nav: number }[]>([
    { timestamp: Date.now() - 60000, nav: 500000 },
    { timestamp: Date.now() - 30000, nav: 500120 },
    { timestamp: Date.now(), nav: 500365 },
  ]);

  const [executionMode, setExecutionMode] = useState<ExecutionMode>('PAPER');
  const [gatewayCredStatus, setGatewayCredStatus] = useState<{
    spotConfigured: boolean;
    futuresConfigured: boolean;
    spotAuth: string;
    futuresAuth: string;
    spotAuthMessage?: string;
    futuresAuthMessage?: string;
  } | null>(null);

  // Hydrate SymbolRouter + gateway status from server (full live catalog)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch('/api/kraken/universe');
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        if (Array.isArray(data.symbols) && data.symbols.length > 0) {
          SymbolRouter.hydrate(data.symbols, {
            futuresStatus: data.futuresStatus,
            futuresNote: data.futuresNote,
          });
        }
        if (data.gateway?.executionMode) {
          setExecutionMode(data.gateway.executionMode);
        }
        if (data.gateway?.credentials) {
          setGatewayCredStatus(data.gateway.credentials);
        }
      } catch {
        /* keep bootstrap seed */
      }
    };
    void load();
    const t = setInterval(load, 60000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  // Bot cards: mark-to-market from server orderbook so empty client shells
  // cannot freeze Aktueller Preis at $0.
  useEffect(() => {
    let cancelled = false;
    const refreshBotMarks = async () => {
      try {
        const res = await fetch('/api/kraken/orderbook');
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled || !data?.markets) return;
        setWorkerBots((prev) => updateWorkerBotsWithMarket(prev, data.markets));
      } catch {
        /* keep last marks */
      }
    };
    void refreshBotMarks();
    const t = setInterval(refreshBotMarks, 2000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  const recordOutbound = useCallback((order: ExecutionOrder, verdict: JudgeVerdict) => {
    // Venue ownership from SymbolRouter — write goes through server gateway (PAPER|LIVE)
    const venue = SymbolRouter.resolveExecutionVenue(order.symbol);
    void (async () => {
      const entry = await submitViaGateway(order, verdict, venue);
      setOutboundLog((prev) => [entry, ...prev].slice(0, 100));
      // gateway/order already logs server-side; skip duplicate publishOutboundEntry
    })();
  }, []);

  const handleSetExecutionMode = useCallback(async (mode: ExecutionMode) => {
    try {
      const res = await fetch('/api/kraken/gateway/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...await tradingAuthHeaders() },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (data.status?.executionMode) setExecutionMode(data.status.executionMode);
      else if (data.mode) setExecutionMode(data.mode);
      if (data.status?.credentials) setGatewayCredStatus(data.status.credentials);
      if (!data.ok && data.reason) {
        console.warn('[Gateway]', data.reason);
      }
    } catch (err) {
      console.warn('[Gateway] mode switch failed', err);
    }
  }, []);

  // Google Drive & Auth state
  const [driveUser, setDriveUser] = useState<User | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveBlueprintItem[]>([]);
  const [isLoadingDrive, setIsLoadingDrive] = useState<boolean>(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [selectedDriveFile, setSelectedDriveFile] = useState<DriveBlueprintItem | null>(null);
  const [selectedFileContent, setSelectedFileContent] = useState<string | null>(null);
  const [isDriveModalOpen, setIsDriveModalOpen] = useState<boolean>(false);
  const [isConnectionHistoryOpen, setIsConnectionHistoryOpen] = useState<boolean>(false);

  // Initialize Firebase Auth listener
  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setDriveUser(user);
        if (token) {
          setDriveToken(token);
          setAccessTokenInMemory(token);
          // Initial discovery search on user's Google Drive
          performDriveSearch('OMEGA NIO', token);
        }
      },
      () => {
        setDriveUser(null);
        setDriveToken(null);
        setAccessTokenInMemory(null);
      }
    );
    return () => unsubscribe();
  }, []);

  // Search user's Google Drive
  const performDriveSearch = useCallback(async (query: string, tokenOverride?: string) => {
    const token = tokenOverride || driveToken || getAccessToken();
    if (!token) {
      setDriveError('Google Drive token missing. Please authenticate via Sign in with Google.');
      return;
    }
    setIsLoadingDrive(true);
    setDriveError(null);
    try {
      const files = await searchDriveFiles(token, query);
      setDriveFiles(files);
      if (files.length > 0 && !selectedDriveFile) {
        handleSelectDriveFile(files[0], token);
      }
    } catch (err: any) {
      console.error('Google Drive search failed:', err);
      setDriveError(err.message || 'Failed to search Google Drive files');
    } finally {
      setIsLoadingDrive(false);
    }
  }, [driveToken, selectedDriveFile]);

  // Handle Google Drive file selection
  const handleSelectDriveFile = async (file: DriveBlueprintItem, tokenOverride?: string) => {
    setSelectedDriveFile(file);
    const token = tokenOverride || driveToken || getAccessToken();
    if (!token) return;

    try {
      setSelectedFileContent('Loading document from Google Drive API...');
      const text = await fetchFileContent(token, file.id, file.mimeType);
      setSelectedFileContent(text);
    } catch (err: any) {
      console.error('Failed to fetch file content:', err);
      setSelectedFileContent(`Error loading file: ${err.message}`);
    }
  };

  // Google Login Action
  const handleGoogleSignIn = async () => {
    setDriveError(null);
    try {
      const { user, accessToken } = await googleSignIn();
      setDriveUser(user);
      setDriveToken(accessToken);
      setAccessTokenInMemory(accessToken);
      await performDriveSearch('OMEGA NIO', accessToken);
    } catch (err: any) {
      console.error('Google Sign In failed:', err);
      setDriveError(err.message || 'Google authentication failed');
    }
  };

  // Google Sign Out Action
  const handleGoogleSignOut = async () => {
    await logout();
    setDriveUser(null);
    setDriveToken(null);
    setAccessTokenInMemory(null);
    setDriveFiles([]);
    setSelectedDriveFile(null);
    setSelectedFileContent(null);
  };

  // Manual Position Close
  const handleClosePosition = (symbol: string) => {
    setPortfolio((prev) => {
      const targetPos = prev.positions.find((p) => p.symbol === symbol);
      if (!targetPos) return prev;

      const book = markets[symbol];
      const exitPrice = book ? book.lastPrice : targetPos.currentPrice;
      const realizedTradePnl =
        targetPos.direction === 'LONG'
          ? (exitPrice - targetPos.entryPrice) * targetPos.quantity
          : (targetPos.entryPrice - exitPrice) * targetPos.quantity;

      const remainingPositions = prev.positions.filter((p) => p.symbol !== symbol);
      const newCash = prev.cashUsd + targetPos.allocatedUsd + realizedTradePnl;

      return recalculatePortfolio(
        {
          ...prev,
          cashUsd: newCash,
          realizedPnl: prev.realizedPnl + realizedTradePnl,
          positions: remainingPositions,
        },
        markets
      );
    });
  };

  // Update Strategy Weights
  const handleUpdateStrategyWeight = (strategyId: string, newWeight: number) => {
    setStrategies((prev) =>
      prev.map((s) => (s.id === strategyId ? { ...s, weight: newWeight } : s))
    );
  };

  // Test Signal Injection
  const handleInjectTestSignal = (type: 'NORMAL' | 'OVERSIZED' | 'LATENCY_STALE' | 'WIDE_SPREAD') => {
    const symbol = 'BTC/USD';
    const book = markets[symbol];
    const now = Date.now();

    let sig: RawSignal;

    if (type === 'OVERSIZED') {
      sig = {
        id: `TEST-OVERSIZE-${Date.now()}`,
        timestamp: now,
        strategyId: 'strat_alpha_momentum',
        strategyName: 'Alpha-Momentum (Test)',
        symbol,
        direction: 'LONG',
        confidence: 0.95,
        expectedAlphaBps: 28.0,
        timeHorizonSec: 60,
        suggestedSizeUsd: 350000, // Massive $350k request to test M2/M4/M7
        rawMetrics: { zScore: 3.4, stressTest: 1 },
      };
    } else if (type === 'LATENCY_STALE') {
      sig = {
        id: `TEST-STALE-${Date.now()}`,
        timestamp: now - 950, // 950ms old tick exceeds 500ms M1 limit
        strategyId: 'strat_orderbook_microstructure',
        strategyName: 'Microstructure (Test)',
        symbol,
        direction: 'SHORT',
        confidence: 0.75,
        expectedAlphaBps: 15.0,
        timeHorizonSec: 30,
        suggestedSizeUsd: 20000,
        rawMetrics: { latencyDrift: 950 },
      };
    } else if (type === 'WIDE_SPREAD') {
      sig = {
        id: `TEST-SPREAD-${Date.now()}`,
        timestamp: now,
        strategyId: 'strat_sigma_mean_reversion',
        strategyName: 'Sigma-MeanReversion (Test)',
        symbol: 'HYPE/USD',
        direction: 'LONG',
        confidence: 0.65,
        expectedAlphaBps: 12.0,
        timeHorizonSec: 120,
        suggestedSizeUsd: 25000,
        rawMetrics: { spreadBps: 18.5 }, // Simulated wide spread
      };
    } else {
      sig = {
        id: `TEST-ALPHA-${Date.now()}`,
        timestamp: now - 15,
        strategyId: 'strat_deep_rl',
        strategyName: 'Deep-RL Multi-Horizon (Test)',
        symbol: 'ETH/USD',
        direction: 'LONG',
        confidence: 0.88,
        expectedAlphaBps: 22.4,
        timeHorizonSec: 120,
        suggestedSizeUsd: 18000,
        rawMetrics: { entropy: 0.021, valueEstimate: 1.84 },
      };
    }

    // Adjudicate injected signal immediately
    const strat = strategies.find((s) => s.id === sig.strategyId);
    const mockBook = type === 'WIDE_SPREAD' ? { ...book, spreadBps: 18.5 } : book;
    const verdict = adjudicateSignal(sig, portfolio, mockBook, judgeConfig, strat);

    setSignals((prev) => [sig, ...prev.slice(0, 49)]);
    setVerdicts((prev) => [verdict, ...prev.slice(0, 49)]);

    if (verdict.status !== 'REJECTED') {
      const { updatedPortfolio, executedOrder } = executeVerdict(verdict, portfolio, mockBook);
      setPortfolio(updatedPortfolio);
      if (executedOrder) {
        setOrders((prev) => [executedOrder, ...prev.slice(0, 49)]);
        recordOutbound(executedOrder, verdict);
      }
    }
  };

  // Main High-Frequency Loop: Swarm -> The Judge -> Market Execution Slicer
  useEffect(() => {
    if (!isRunning) return;

    const interval = setInterval(() => {
      tickCountRef.current += 1;
      setTickCount(tickCountRef.current);

      // Live Kraken only — offline keeps last snapshot / empty; never invent realistic books
      let currentM: Record<string, OrderbookData>;
      if (kraken.isRealKrakenData) {
        setMarkets(marketsRef.current);
        currentM = { ...marketsRef.current };
        for (const symbol of OHLC_PRIORITY_SYMBOLS) {
          const ohlc = ohlcMetricsRef.current[symbol];
          if (ohlc && currentM[symbol]) currentM[symbol] = { ...currentM[symbol], ohlc };
        }
      } else {
        currentM = marketsRef.current;
      }

      const activeStrategies = strategiesRef.current;
      const activeConfig = judgeConfigRef.current;

      // Mark-to-market revaluation
      setPortfolio((prevPort) => {
        const revaluedPort = recalculatePortfolio(prevPort, currentM);

        // Emit Swarm speculative hypotheses
        const newSignals = generateSwarmSignals(activeStrategies, currentM, tickCountRef.current);

        if (newSignals.length > 0) {
          setSignals((prevSigs) => [...newSignals, ...prevSigs].slice(0, 50));

          // Adjudicate all emitted signals via The Judge (M8-Gate)
          let runningPortfolio = revaluedPort;
          const newVerdicts: JudgeVerdict[] = [];
          const newOrders: ExecutionOrder[] = [];

          for (const sig of newSignals) {
            const strat = activeStrategies.find((s) => s.id === sig.strategyId);
            const book =
              currentM[sig.symbol] ||
              currentM[SymbolRouter.resolveLiveBookSymbol(sig.symbol) || ''] ||
              currentM['BTC/USD'];
            const verdict = adjudicateSignal(
              sig,
              runningPortfolio,
              book,
              activeConfig,
              strat
            );
            newVerdicts.push(verdict);

            // If passed or scaled, execute into liquidity book
            if (verdict.status !== 'REJECTED') {
              const { updatedPortfolio, executedOrder } = executeVerdict(
                verdict,
                runningPortfolio,
                book
              );
              runningPortfolio = updatedPortfolio;
              if (executedOrder) {
                newOrders.push(executedOrder);
                recordOutbound(executedOrder, verdict);
              }
            }
          }

          setVerdicts((prevV) => [...newVerdicts, ...prevV].slice(0, 50));
          if (newOrders.length > 0) {
            setOrders((prevO) => [...newOrders, ...prevO].slice(0, 50));
          }

          // Record NAV curve sample
          setEquityHistory((prevHist) => [
            ...prevHist.slice(-50),
            { timestamp: Date.now(), nav: runningPortfolio.navUsd },
          ]);

          return runningPortfolio;
        }

        return revaluedPort;
      });

      // Update established worker bots with live mark-to-market prices cleanly
      setWorkerBots((prevBots) => updateWorkerBotsWithMarket(prevBots, currentM));
    }, 1600);

    return () => clearInterval(interval);
  }, [isRunning, kraken.isRealKrakenData, recordOutbound]);

  // Toggle Bot Activation Status
  const handleToggleBotStatus = (botId: string) => {
    setWorkerBots((prev) =>
      prev.map((b) => {
        if (b.id !== botId) return b;
        const isActive = b.status === 'active' || b.status === 'ACTIVE';
        const nextStatus = isActive ? 'paused' : 'active';
        return {
          ...b,
          status: nextStatus,
          statusText: nextStatus === 'active' ? 'Bot aktiv · Verbunden' : 'Bot pausiert',
        };
      })
    );
  };

  // Dynamically update Bot Parameters (Leverage, DCA Range)
  const handleUpdateBotParameters = (
    botId: string,
    updates: { leverage?: number; dcaRangeMin?: number; dcaRangeMax?: number }
  ) => {
    setWorkerBots((prev) =>
      prev.map((b) => {
        if (b.id !== botId) return b;
        const newLeverage = updates.leverage ?? b.leverage;
        const newDcaMin = updates.dcaRangeMin ?? b.metrics.dcaRangeMin;
        const newDcaMax = updates.dcaRangeMax ?? b.metrics.dcaRangeMax;
        return {
          ...b,
          leverage: newLeverage,
          metrics: {
            ...b.metrics,
            dcaRangeMin: newDcaMin,
            dcaRangeMax: newDcaMax,
          },
        };
      })
    );
  };

  // Add dynamically deployed Worker Bot
  const handleAddWorkerBot = (newBot: any) => {
    setWorkerBots((prev) => [newBot, ...prev]);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col selection:bg-amber-500/30 selection:text-amber-200">
      {/* Top Quant Engine Header */}
      <Header
        isRunning={isRunning}
        onToggleRunning={() => setIsRunning(!isRunning)}
        portfolio={portfolio}
        driveConnected={!!driveUser}
        driveUser={driveUser}
        onOpenDriveModal={() => setIsDriveModalOpen(true)}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        tickCount={tickCount}
        onOpenConnectionHistory={() => setIsConnectionHistoryOpen(true)}
        krakenStatus={{
          status: kraken.streamStatus,
          source: kraken.streamSource,
          latencyMs: kraken.latencyMs,
          messagesCount: kraken.messagesCount,
          onReconnect: kraken.reconnect,
          isRealData: kraken.isRealKrakenData,
          reconnectAttempt: kraken.reconnectAttempt,
          nextRetryDelayMs: kraken.nextRetryDelayMs,
          nextRetryAt: kraken.nextRetryAt,
          targetPort: kraken.targetPort,
        }}
      />

      {/* Main Workspace Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
        {activeTab === 'judge' && (
          <JudgeGateView
            ohlcStatus={`OHLC 1m: ${Object.keys(ohlcMetrics).length}/${OHLC_PRIORITY_SYMBOLS.length} priorisierte Märkte · nur echte Kraken-Kerzen`}
            verdicts={verdicts}
            config={judgeConfig}
            onUpdateConfig={setJudgeConfig}
            portfolio={portfolio}
            onInjectTestSignal={handleInjectTestSignal}
          />
        )}

        {activeTab === 'pionex' && <React.Suspense fallback={<p role="status" className="text-slate-400">Loading Pionex workspace…</p>}><PionexView /></React.Suspense>}

        {activeTab === 'swarm' && (
          <SwarmView
            ohlcStatus={`OHLC 1m: ${Object.keys(ohlcMetrics).length}/${OHLC_PRIORITY_SYMBOLS.length} priorisierte Märkte · nur echte Kraken-Kerzen`}
            strategies={strategies}
            signals={signals}
            onUpdateWeights={handleUpdateStrategyWeight}
            workerBots={workerBots}
            onToggleBotStatus={handleToggleBotStatus}
            onNavigateToBotsTab={() => setActiveTab('bots')}
          />
        )}

        {activeTab === 'bots' && (
          <WorkerBotsView
            bots={workerBots}
            onToggleBotStatus={handleToggleBotStatus}
            onUpdateParameters={handleUpdateBotParameters}
            onAddBot={handleAddWorkerBot}
          />
        )}

        {activeTab === 'portfolio' && (
          <div>
            <p className="mb-4 text-sm text-amber-300">Legacy simulation portfolio — these figures are not your Pionex wallet balances.</p>
            <PortfolioView
              portfolio={portfolio}
              orders={orders}
              onClosePosition={handleClosePosition}
              equityHistory={equityHistory}
            />
          </div>
        )}

        {activeTab === 'orderbook' && (
          <OrderbookView
            markets={activeMarkets}
            onOpenConnectionHistory={() => setIsConnectionHistoryOpen(true)}
            krakenStatus={{
              status: kraken.streamStatus,
              source: kraken.streamSource,
              latencyMs: kraken.latencyMs,
              messagesCount: kraken.messagesCount,
              lastTickTime: kraken.lastTickTime,
              onReconnect: kraken.reconnect,
              isRealData: kraken.isRealKrakenData,
              reconnectAttempt: kraken.reconnectAttempt,
              nextRetryDelayMs: kraken.nextRetryDelayMs,
            }}
          />
        )}

        {activeTab === 'outbound' && (
          <KrakenOutboundView
            entries={outboundLog}
            executionMode={executionMode}
            onSetExecutionMode={handleSetExecutionMode}
            credentialStatus={gatewayCredStatus}
            onClear={() => {
              setOutboundLog([]);
              void tradingAuthHeaders().then((headers) => fetch('/api/kraken/outbound', { method: 'DELETE', headers })).catch(() => {});
            }}
          />
        )}

        {activeTab === 'blueprint' && (
          <BlueprintDocsView
            driveFiles={driveFiles}
            driveConnected={!!driveUser}
            isLoadingDrive={isLoadingDrive}
            onRefreshDrive={() => performDriveSearch('OMEGA NIO')}
            onOpenDriveModal={() => setIsDriveModalOpen(true)}
            onSelectDriveFile={(f) => handleSelectDriveFile(f)}
            selectedFileContent={selectedFileContent}
            selectedFile={selectedDriveFile}
          />
        )}
      </main>

      {/* Google Drive Blueprint Synchronization Modal */}
      <DriveBlueprintModal
        isOpen={isDriveModalOpen}
        onClose={() => setIsDriveModalOpen(false)}
        user={driveUser}
        onSignIn={handleGoogleSignIn}
        onSignOut={handleGoogleSignOut}
        onSearch={(q) => performDriveSearch(q)}
        driveFiles={driveFiles}
        isLoading={isLoadingDrive}
        error={driveError}
        onSelectFile={(file) => {
          handleSelectDriveFile(file);
          setActiveTab('blueprint');
        }}
      />

      {/* WebSocket Port 1000 Connection History & Telemetry Modal */}
      <ConnectionHistoryModal
        isOpen={isConnectionHistoryOpen}
        onClose={() => setIsConnectionHistoryOpen(false)}
        events={kraken.connectionHistory}
        onClearHistory={kraken.clearConnectionHistory}
        onReconnect={kraken.reconnect}
        targetPort={kraken.targetPort}
        currentStatus={kraken.streamStatus}
        streamSource={kraken.streamSource}
        reconnectAttempt={kraken.reconnectAttempt}
        nextRetryDelayMs={kraken.nextRetryDelayMs}
        nextRetryAt={kraken.nextRetryAt}
      />
    </div>
  );
}
