import React, { useEffect, useMemo, useState } from 'react';
import {
  BacktestResult,
  CmcIntelligencePayload,
  DataProviderId,
  DataSourceQuality,
  OHLCVCandle,
  PineLibraryFile,
  PionexUniversePayload,
  ScreenerScheduleStatus,
  StrategyDefinition,
  TimeframeId,
} from '../types/terminal';
import {
  auditPineScriptV6,
  generatePineScriptV6Strict,
} from '../engine/quantStrategyEngine';
import {
  exportPineScriptFile,
  exportStrategyAndResultToJson,
  exportTradesToCsv,
} from '../services/terminalClient';
import { StrategySetupPanel } from './StrategySetupPanel';
import { SymbolQuickSearch } from './SymbolQuickSearch';
import { TerminalWorkspaceChart, ChartOpenPaperPosition } from './TerminalWorkspaceChart';
import { EquityDrawdownHeatmap } from './EquityDrawdownHeatmap';
import { TensorLoopStudioTab } from './TensorLoopStudioTab';
import { PineLibraryAndBatchTab } from './PineLibraryAndBatchTab';
import { RadialMenuConfigTab } from './RadialMenuConfigTab';
import { OrderbookData } from '../types/trading';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Cpu,
  Download,
  FolderOpen,
  Layers,
  MousePointerClick,
  Radio,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sparkles,
  Wallet,
  XCircle,
} from 'lucide-react';

export interface StudioPaperPositionItem {
  pair: string;
  side: 'LONG' | 'SHORT';
  qty: number;
  costUsd: number;
  entryPrice: number;
  currentPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  isBreakEven: boolean;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  timeLabel: string;
  txid?: string;
}

interface BacktestStudioWindowProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenOptimizer: () => void;
  onOpenPropFirm?: () => void;
  onOpenStream?: () => void;
  onOpenPaperLedgers: () => void;
  strategies: StrategyDefinition[];
  activeStrategy: StrategyDefinition;
  backtestResult: BacktestResult | null;
  candles: OHLCVCandle[];
  activeProvider: DataProviderId;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  paperCash: number;
  paperInitialBalance: number;
  paperNav: number;
  openPaperPositions: ChartOpenPaperPosition[];
  liveOrderbook: OrderbookData | null;
  isJobRunning: boolean;
  jobStageLabel: string;
  validationError: string | null;
  customCsvCandles: { fileName: string; candles: OHLCVCandle[] } | null;
  editablePineScript: string;
  onChangeEditablePineScript: (code: string) => void;
  pineControls: React.ReactNode;
  onSelectStrategy: (strategy: StrategyDefinition) => void;
  onUpdateStrategy: (strategy: StrategyDefinition) => void;
  onCreateNewStrategy: () => void;
  onSaveStrategy: () => void;
  onDeleteStrategy: () => void;
  onImportStrategyJson: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onApplyCapitalToBook: () => void;
  onRunBacktest: (strategy: StrategyDefinition) => void;
  onCancelJob: () => void;
  onSetCustomCsvCandles: (payload: { fileName: string; candles: OHLCVCandle[] } | null) => void;
  onCsvError?: (msg: string) => void;
  executionEnvironment: 'PAPER' | 'LIVE_ARMED';
  onChangeExecutionEnvironment: (env: 'PAPER' | 'LIVE_ARMED') => void;
  orderSizeUsd: number;
  onChangeOrderSizeUsd: (val: number) => void;
  isSubmittingOrder: boolean;
  allPaperPositions: StudioPaperPositionItem[];
  backtestActivePeak: number;
  paperBooksCount?: number;
  paperRedisKey?: string;
  onExecutePaperOrder: (side: 'buy' | 'sell', pair?: string, amountUsd?: number, limitPrice?: number) => void;
  onResetPaperBook: () => void;
  onSetPaperBreakEvenByPair: (pair: string) => void;
  onSelectSymbol?: (symbol: string) => void;
  onSelectTimeframe?: (tf: TimeframeId) => void;
  screenerStatus?: ScreenerScheduleStatus | null;
  pionexData?: PionexUniversePayload | null;
  cmcData?: CmcIntelligencePayload | null;
  onEmergencyFlattenAll: () => void;
  onOpenPineLibraryFile?: (file: PineLibraryFile, source: string) => void;
  onImportPineLibraryFiles?: (items: Array<{ file: PineLibraryFile; source: string }>) => Promise<void>;
}

const STUDIO_TIMEFRAMES: readonly TimeframeId[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

type StudioDockTab =
  | 'TRADES'
  | 'PAPER'
  | 'MONTE_CARLO'
  | 'TENSOR_LOOP'
  | 'PINE_LIBRARY'
  | 'PINE_AUDIT'
  | 'RADIAL_CONFIG';

function formatPrice(val: number): string {
  if (!Number.isFinite(val)) return '0.00';
  if (val >= 1000) return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (val >= 1) return val.toFixed(4);
  if (val >= 0.01) return val.toFixed(5);
  return val.toFixed(7);
}

export const BacktestStudioWindow: React.FC<BacktestStudioWindowProps> = ({
  isOpen,
  onClose,
  onOpenOptimizer,
  onOpenPropFirm,
  onOpenStream,
  onOpenPaperLedgers,
  strategies,
  activeStrategy,
  backtestResult,
  candles,
  activeProvider,
  dataSource,
  isSynthetic = false,
  paperCash,
  paperInitialBalance,
  paperNav,
  openPaperPositions,
  liveOrderbook,
  isJobRunning,
  jobStageLabel,
  validationError,
  customCsvCandles,
  editablePineScript,
  onChangeEditablePineScript,
  pineControls,
  onSelectStrategy,
  onUpdateStrategy,
  onCreateNewStrategy,
  onSaveStrategy,
  onDeleteStrategy,
  onImportStrategyJson,
  onApplyCapitalToBook,
  onRunBacktest,
  onCancelJob,
  onSetCustomCsvCandles,
  onCsvError,
  executionEnvironment,
  onChangeExecutionEnvironment,
  orderSizeUsd,
  onChangeOrderSizeUsd,
  isSubmittingOrder,
  allPaperPositions,
  backtestActivePeak,
  paperBooksCount = 1,
  paperRedisKey,
  onExecutePaperOrder,
  onResetPaperBook,
  onSetPaperBreakEvenByPair,
  onSelectSymbol,
  onSelectTimeframe,
  screenerStatus = null,
  pionexData = null,
  cmcData = null,
  onEmergencyFlattenAll,
  onOpenPineLibraryFile,
  onImportPineLibraryFiles,
}) => {
  const [studioTab, setStudioTab] = useState<StudioDockTab>('TRADES');
  const [tradeFilter, setTradeFilter] = useState<'ALL' | 'LONG' | 'SHORT' | 'WIN' | 'LOSS'>('ALL');
  const [selectedTradeId, setSelectedTradeId] = useState<string | null>(null);
  const [pineCopied, setPineCopied] = useState(false);
  const [liveConfirmStep, setLiveConfirmStep] = useState(false);

  const pineCode = editablePineScript || backtestResult?.pineScriptV6 || '';
  const pineAudit = useMemo(() => auditPineScriptV6(pineCode), [pineCode]);

  const filteredTrades = useMemo(() => {
    const list = backtestResult?.trades || [];
    if (tradeFilter === 'ALL') return list;
    if (tradeFilter === 'LONG') return list.filter((t) => t.side === 'LONG');
    if (tradeFilter === 'SHORT') return list.filter((t) => t.side === 'SHORT');
    if (tradeFilter === 'WIN') return list.filter((t) => t.netPnlUsd >= 0);
    return list.filter((t) => t.netPnlUsd < 0);
  }, [backtestResult?.trades, tradeFilter]);

  useEffect(() => {
    if (!selectedTradeId) return;
    const allTrades = backtestResult?.trades || [];
    const targetTrade = allTrades.find((t) => t.id === selectedTradeId);
    if (!targetTrade) return;

    const isVisibleInFilter = filteredTrades.some((t) => t.id === selectedTradeId);
    if (!isVisibleInFilter && tradeFilter !== 'ALL') {
      setTradeFilter('ALL');
    }
  }, [selectedTradeId, backtestResult?.trades, filteredTrades, tradeFilter]);

  if (!isOpen) return null;

  const effectiveIsSynthetic = customCsvCandles
    ? false
    : Boolean(
        isSynthetic ||
          backtestResult?.isSynthetic ||
          backtestResult?.dataSource === 'SYNTHETIC' ||
          dataSource === 'SYNTHETIC'
      );
  const effectiveDataSource: DataSourceQuality = customCsvCandles
    ? 'LIVE'
    : effectiveIsSynthetic
    ? 'SYNTHETIC'
    : backtestResult?.dataSource || dataSource || 'LIVE';

  const metrics = backtestResult?.metrics;
  const shadow = backtestResult?.shadow;
  const mcHistogram = metrics?.monteCarloHistogram || [];
  const maxMcCount = Math.max(1, ...mcHistogram.map((b) => b.count));

  const p95Usd = metrics?.monteCarloP95DrawdownUsd ?? 0;
  const guardBreached = p95Usd > 50;

  return (
    <div className="fixed inset-0 z-40 bg-[#07090E] text-[#E6EDF3] flex flex-col select-none">
      {/* Top Studio Header Bar (44px) */}
      <header className="h-11 bg-[#0C1017] border-b border-[#1B2230] px-3 flex items-center justify-between gap-2.5 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 pr-2 border-r border-[#1B2230] shrink-0">
            <Activity className="w-4 h-4 text-[#00E5FF]" />
            <span className="text-xs font-bold tracking-wider uppercase text-[#E6EDF3] whitespace-nowrap">
              BACKTEST-STUDIO
            </span>
          </div>

          <SymbolQuickSearch
            activeSymbol={activeStrategy.symbol}
            activeProvider={activeProvider}
            screenerStatus={screenerStatus}
            pionexData={pionexData}
            cmcData={cmcData}
            strategies={strategies}
            isJobRunning={isJobRunning}
            onSelectSymbol={(sym) => {
              if (onSelectSymbol) {
                onSelectSymbol(sym);
              } else {
                onUpdateStrategy({ ...activeStrategy, symbol: sym.toUpperCase().trim(), updatedAt: Date.now() });
              }
            }}
          />

          <div
            className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 shrink-0"
            role="group"
            aria-label="Timeframe wählen"
          >
            {STUDIO_TIMEFRAMES.map((tf) => {
              const isActive = activeStrategy.timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  disabled={isJobRunning}
                  onClick={() => {
                    if (isActive) return;
                    if (onSelectTimeframe) {
                      onSelectTimeframe(tf);
                    } else {
                      onUpdateStrategy({ ...activeStrategy, timeframe: tf, updatedAt: Date.now() });
                    }
                  }}
                  title={`Timeframe auf ${tf} wechseln`}
                  className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                    isActive
                      ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-bold'
                      : 'text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          <div className="hidden xl:flex items-center gap-1.5 text-[11px] font-mono text-[#8B95A5] truncate pl-1">
            <span className="text-[#00E5FF] font-bold truncate max-w-[180px]">{activeStrategy.name}</span>
            <span>·</span>
            <span>{customCsvCandles ? `CSV (${customCsvCandles.candles.length})` : activeProvider}</span>
            <span
              className={`px-1.5 py-0.5 border text-[9px] font-bold uppercase ${
                effectiveDataSource === 'LIVE'
                  ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
                  : effectiveDataSource === 'FALLBACK'
                  ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                  : 'border-[#F23645] bg-[#F23645]/20 text-[#F23645]'
              }`}
            >
              {effectiveDataSource}
            </span>
            <span>·</span>
            <span className={activeStrategy.advanced.slFirstStrictMode !== false ? 'text-[#089981]' : 'text-[#F59E0B]'}>
              {activeStrategy.advanced.slFirstStrictMode !== false ? 'SL-First Strict' : 'Optimistic Intrabar'}
            </span>
            {isJobRunning && (
              <>
                <span>·</span>
                <span className="text-[#00E5FF] font-bold">{jobStageLabel}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setStudioTab('PAPER')}
            className={`px-2.5 py-1 border text-[10px] font-mono flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              studioTab === 'PAPER'
                ? 'bg-[#089981]/20 border-[#089981] text-[#089981] font-bold'
                : 'bg-[#07090E] border-[#1B2230] hover:border-[#089981] text-[#089981]'
            }`}
            title="Zum Tab Paper & Konto wechseln"
          >
            <Wallet className="w-3 h-3" />
            <span>PAPER BOOK ${paperNav.toFixed(2)}</span>
          </button>

          <nav className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 text-[10px] font-mono shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-2 sm:px-2.5 py-0.5 uppercase font-bold text-[#8B95A5] hover:text-[#E6EDF3] whitespace-nowrap shrink-0 transition-colors"
            >
              TERMINAL
            </button>
            <button
              type="button"
              className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 bg-[#089981]/20 text-[#089981]"
            >
              <Activity className="w-3 h-3 shrink-0" />
              <span>BACKTEST-STUDIO</span>
            </button>
            <button
              type="button"
              onClick={onOpenOptimizer}
              className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#8B95A5] hover:text-[#00E5FF] transition-colors"
            >
              <Cpu className="w-3 h-3 shrink-0" />
              <span>OPTIMIZER-LAB</span>
            </button>
            {onOpenPropFirm && (
              <button
                type="button"
                onClick={onOpenPropFirm}
                title="Prop Firm Arena als eigenen Workspace öffnen (Paper-Simulator)"
                className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#8B95A5] hover:text-[#F59E0B] hover:bg-[#F59E0B]/10 transition-colors"
              >
                <Shield className="w-3 h-3 shrink-0" />
                <span>PROP-FIRM</span>
              </button>
            )}
            {onOpenStream && (
              <button
                type="button"
                onClick={onOpenStream}
                title="Fullscreen Live-Stream-Ansicht öffnen"
                className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#F23645]/85 hover:text-[#F23645] hover:bg-[#F23645]/10 transition-colors"
              >
                <Radio className="w-3 h-3 shrink-0" />
                <span>STREAM</span>
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* Main Split Workspace: Left Strategy & Setup Sidebar (360px) + Right Charts & Quant Analytics */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside className="w-[360px] bg-[#0C1017] border-r border-[#1B2230] flex flex-col min-h-0 shrink-0">
          <div className="px-3 py-2 border-b border-[#1B2230] bg-[#07090E] flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#00E5FF]">
              STRATEGIE &amp; SETUP KONFIGURATOR
            </span>
            <span className="text-[10px] font-mono text-[#8B95A5]">
              {strategies.length} Vorlagen
            </span>
          </div>
          <StrategySetupPanel
            strategies={strategies}
            activeStrategy={activeStrategy}
            backtestResult={backtestResult}
            paperCash={paperCash}
            paperInitialBalance={paperInitialBalance}
            isJobRunning={isJobRunning}
            validationError={validationError}
            customCsvCandles={customCsvCandles}
            onSelectStrategy={onSelectStrategy}
            onUpdateStrategy={onUpdateStrategy}
            onCreateNewStrategy={onCreateNewStrategy}
            onSaveStrategy={onSaveStrategy}
            onDeleteStrategy={onDeleteStrategy}
            onImportStrategyJson={onImportStrategyJson}
            onApplyCapitalToBook={onApplyCapitalToBook}
            onRunBacktest={onRunBacktest}
            onCancelJob={onCancelJob}
            onSetCustomCsvCandles={onSetCustomCsvCandles}
            onCsvError={onCsvError}
            onOpenOptimizer={onOpenOptimizer}
          />
        </aside>

        {/* Right Analytics Workspace */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-y-auto bg-[#07090E]">
          {effectiveIsSynthetic && (
            <div className="px-3 py-2 bg-[#F23645]/15 border-b border-[#F23645] text-[#FCA5A5] font-mono text-[11px] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#F23645] shrink-0" />
                <span>
                  <strong className="text-[#F23645]">WARNUNG — SYNTHETISCHE EINGABEDATEN ({activeProvider}):</strong>{' '}
                  Kein externer Live-Feed verfügbar. Dieses Backtest-Ergebnis ist{' '}
                  <strong className="text-[#F23645] underline">nicht aussagekräftig</strong>.
                </span>
              </div>
              <span className="px-1.5 py-0.5 bg-[#F23645] text-white text-[9px] font-bold uppercase shrink-0">
                NICHT AUSSAGEKRÄFTIG
              </span>
            </div>
          )}
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-px bg-[#1B2230] border-b border-[#1B2230] font-mono tabular-nums shrink-0">
            <div className="bg-[#0C1017] px-3 py-2">
              <div className="text-[9px] text-[#8B95A5] uppercase">NETTO PNL / RENDITE</div>
              <div
                className={`text-sm font-bold ${
                  (metrics?.netProfitUsd ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                }`}
              >
                {metrics
                  ? `${metrics.netProfitUsd >= 0 ? '+' : ''}$${metrics.netProfitUsd.toFixed(2)} (${
                      metrics.netReturnPct >= 0 ? '+' : ''
                    }${metrics.netReturnPct.toFixed(2)}%)`
                  : '—'}
              </div>
            </div>

            <div className="bg-[#0C1017] px-3 py-2">
              <div className="text-[9px] text-[#8B95A5] uppercase">SHARPE / SORTINO</div>
              <div className="text-sm font-bold text-[#00E5FF]">
                {metrics ? `${metrics.sharpeRatio.toFixed(2)} / ${metrics.sortinoRatio.toFixed(2)}` : '—'}
              </div>
            </div>

            <div className="bg-[#0C1017] px-3 py-2">
              <div className="text-[9px] text-[#8B95A5] uppercase">PROFIT EFFICIENCY (PER)</div>
              <div className="text-sm font-bold text-[#E6EDF3]">
                {metrics?.profitEfficiencyRatio !== undefined
                  ? `${metrics.profitEfficiencyRatio.toFixed(2)}%`
                  : '—'}
              </div>
            </div>

            <div className="bg-[#0C1017] px-3 py-2">
              <div className="text-[9px] text-[#8B95A5] uppercase">MONTE-CARLO P95 DD (10K)</div>
              <div className={`text-sm font-bold ${guardBreached ? 'text-[#F23645]' : 'text-[#089981]'}`}>
                {metrics?.monteCarloP95DrawdownPct !== undefined
                  ? `-${metrics.monteCarloP95DrawdownPct.toFixed(2)}% (-$${p95Usd.toFixed(2)})`
                  : '—'}
              </div>
            </div>

            <div className="bg-[#0C1017] px-3 py-2">
              <div className="text-[9px] text-[#8B95A5] uppercase">WIN RATE / PROFIT FACTOR</div>
              <div className="text-sm font-bold text-[#E6EDF3]">
                {metrics
                  ? `${metrics.winRatePct.toFixed(1)}% · PF ${metrics.profitFactor.toFixed(2)}`
                  : '—'}
              </div>
            </div>

            <div className="bg-[#0C1017] px-3 py-2">
              <div className="text-[9px] text-[#8B95A5] uppercase">TRADES &amp; PEAK SLOTS</div>
              <div className="text-sm font-bold text-[#E6EDF3]">
                {metrics
                  ? `${metrics.totalTrades} (${metrics.winningTrades}W/${metrics.losingTrades}L) · ${metrics.peakConcurrentTrades}/20`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Chart & Drawdown Heatmap */}
          <div className="p-2.5 space-y-2.5 border-b border-[#1B2230]">
            <TerminalWorkspaceChart
              symbol={activeStrategy.symbol}
              timeframe={activeStrategy.timeframe}
              provider={activeProvider}
              dataSource={effectiveDataSource}
              isSynthetic={effectiveIsSynthetic}
              candles={candles}
              trades={backtestResult?.trades || []}
              pine={backtestResult?.pine}
              equityCurve={backtestResult?.equityCurve || []}
              initialCapital={backtestResult?.pine ? backtestResult.metrics.initialCapital : activeStrategy.initialCapital}
              selectedTradeId={selectedTradeId}
              onSelectTrade={setSelectedTradeId}
              fastEmaPeriod={activeStrategy.advanced.fastPeriod}
              slowEmaPeriod={activeStrategy.advanced.slowPeriod}
              openPaperPositions={openPaperPositions}
              liveOrderbook={liveOrderbook}
              liveAnkerHostProfile="BACKTEST"
            />

            {backtestResult && (
              <EquityDrawdownHeatmap
                equityCurve={backtestResult.equityCurve}
                initialCapital={backtestResult?.pine ? backtestResult.metrics.initialCapital : activeStrategy.initialCapital}
                symbol={activeStrategy.symbol}
                timeframe={activeStrategy.timeframe}
                showShadowCurve={backtestResult.shadow.enabled}
              />
            )}
          </div>

          {/* Bottom Studio Tabs */}
          <div className="flex-1 flex flex-col min-h-[340px] bg-[#0C1017]">
            <div className="flex items-center justify-between px-3 border-b border-[#1B2230] bg-[#07090E] shrink-0 overflow-x-auto">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => setStudioTab('TRADES')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 ${
                    studioTab === 'TRADES'
                      ? 'border-[#00E5FF] text-[#00E5FF] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  TRADES &amp; PIPELINE ({backtestResult?.trades.length || 0})
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('PAPER')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    studioTab === 'PAPER'
                      ? 'border-[#089981] text-[#089981] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>
                    PAPER &amp; KONTO ({allPaperPositions.length}/20)
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('MONTE_CARLO')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 ${
                    studioTab === 'MONTE_CARLO'
                      ? 'border-[#089981] text-[#089981] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  MONTE-CARLO 10K &amp; SHADOW ANALYSE
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('TENSOR_LOOP')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    studioTab === 'TENSOR_LOOP'
                      ? 'border-[#F59E0B] text-[#F59E0B] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>TENSOR-LOOP (XGB)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('PINE_LIBRARY')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    studioTab === 'PINE_LIBRARY'
                      ? 'border-[#00E5FF] text-[#00E5FF] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>.PINE BIBLIOTHEK &amp; BATCH</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('PINE_AUDIT')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    studioTab === 'PINE_AUDIT'
                      ? 'border-[#A855F7] text-[#A855F7] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>PINE SCRIPT v6 &amp; AUTO-AUDIT ({pineAudit.scorePct}%)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('RADIAL_CONFIG')}
                  className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider border-b-2 flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    studioTab === 'RADIAL_CONFIG'
                      ? 'border-[#00E5FF] text-[#00E5FF] bg-[#0C1017]'
                      : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
                  }`}
                >
                  <MousePointerClick className="w-3.5 h-3.5" />
                  <span>RECHTSKLICK-CONFIG</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 py-1 shrink-0">
                {backtestResult && (
                  <button
                    type="button"
                    onClick={() => exportTradesToCsv(backtestResult)}
                    className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#8B95A5] hover:text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV TRADES</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => exportStrategyAndResultToJson(activeStrategy, backtestResult)}
                  className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#8B95A5] hover:text-[#00E5FF] flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3 h-3" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportPineScriptFile(activeStrategy.name, activeStrategy.symbol, pineCode)}
                  className="px-2 py-0.5 bg-[#0C1017] border border-[#1B2230] text-[10px] font-mono text-[#A855F7] hover:border-[#A855F7] flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <Code2 className="w-3 h-3" />
                  <span>.PINE v6</span>
                </button>
              </div>
            </div>

            {/* TAB 1: TRADES & PIPELINE */}
            {studioTab === 'TRADES' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-3 py-1.5 border-b border-[#1B2230] flex items-center justify-between text-[10px] font-mono">
                  <div className="flex items-center gap-1">
                    {(['ALL', 'LONG', 'SHORT', 'WIN', 'LOSS'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setTradeFilter(f)}
                        className={`px-2 py-0.5 border whitespace-nowrap ${
                          tradeFilter === f
                            ? 'bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]'
                            : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <span className="text-[#8B95A5]">
                    Klick auf Trade fokussiert Entry/Exit/SL/TP im Chart · PER:{' '}
                    {metrics?.profitEfficiencyRatio?.toFixed(2) ?? '0.00'}% · Notional: $
                    {(metrics?.totalNotionalTradedUsd ?? 0).toFixed(0)}
                  </span>
                </div>

                <div className="flex-1 grid grid-cols-1 xl:grid-cols-4 min-h-0">
                  <div className="xl:col-span-3 overflow-y-auto border-r border-[#1B2230]">
                    {filteredTrades.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#8B95A5]">
                        Keine Trades für diesen Filter vorhanden.
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
                        <thead className="sticky top-0 bg-[#07090E] border-b border-[#1B2230] text-[9px] text-[#8B95A5] uppercase">
                          <tr>
                            <th className="py-1.5 px-2"># / SLOT</th>
                            <th className="py-1.5 px-1.5">SIDE</th>
                            <th className="py-1.5 px-2">ENTRY</th>
                            <th className="py-1.5 px-2">EXIT</th>
                            <th className="py-1.5 px-1.5 text-right">SIZE ($)</th>
                            <th className="py-1.5 px-1.5 text-right">MFE / MAE</th>
                            <th className="py-1.5 px-1.5 text-right">R</th>
                            <th className="py-1.5 px-1.5 text-center">EXIT-GRUND</th>
                            <th className="py-1.5 px-2 text-right">NET PNL ($ / %)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1B2230]/50">
                          {filteredTrades.map((t) => {
                            const isWin = t.netPnlUsd >= 0;
                            const isSelected = t.id === selectedTradeId;
                            return (
                              <tr
                                key={t.id}
                                data-trade-row-id={t.id}
                                onClick={() => setSelectedTradeId(isSelected ? null : t.id)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected ? 'bg-[#00E5FF]/20' : 'hover:bg-[#131924]'
                                }`}
                              >
                                <td className="py-1 px-2 text-[#8B95A5]">
                                  #{t.tradeNumber} ({t.concurrentSlot}/20)
                                </td>
                                <td className="py-1 px-1.5">
                                  <span
                                    className={`px-1.5 py-0.5 text-[9px] font-bold border ${
                                      t.side === 'LONG'
                                        ? 'bg-[#089981]/15 border-[#089981]/50 text-[#089981]'
                                        : 'bg-[#F23645]/15 border-[#F23645]/50 text-[#F23645]'
                                    }`}
                                  >
                                    {t.side}
                                  </span>
                                </td>
                                <td className="py-1 px-2">
                                  <span className="font-semibold">${formatPrice(t.entryPrice)}</span>{' '}
                                  <span className="text-[9px] text-[#8B95A5]">
                                    {new Date(t.entryTime).toLocaleTimeString('de-DE', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </td>
                                <td className="py-1 px-2">
                                  <span className="font-semibold">${formatPrice(t.exitPrice)}</span>{' '}
                                  <span className="text-[9px] text-[#8B95A5]">
                                    {new Date(t.exitTime).toLocaleTimeString('de-DE', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                </td>
                                <td className="py-1 px-1.5 text-right text-[#8B95A5]">
                                  ${t.notionalUsd.toFixed(0)}
                                </td>
                                <td className="py-1 px-1.5 text-right text-[10px]">
                                  <span className="text-[#089981]">+{t.mfePct.toFixed(1)}%</span> /{' '}
                                  <span className="text-[#F23645]">-{t.maePct.toFixed(1)}%</span>
                                </td>
                                <td className="py-1 px-1.5 text-right text-[#00E5FF]">
                                  {t.rMultiple >= 0 ? '+' : ''}
                                  {t.rMultiple.toFixed(2)}R
                                </td>
                                <td className="py-1 px-1.5 text-center">
                                  <span className="px-1 py-0.5 text-[9px] bg-[#07090E] border border-[#263042]">
                                    {t.exitReason}
                                  </span>
                                </td>
                                <td
                                  className={`py-1 px-2 text-right font-bold ${
                                    isWin ? 'text-[#089981]' : 'text-[#F23645]'
                                  }`}
                                >
                                  {isWin ? '+' : ''}${t.netPnlUsd.toFixed(2)} ({isWin ? '+' : ''}
                                  {t.returnPct.toFixed(2)}%)
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Pipeline Event Log */}
                  <div className="overflow-y-auto p-2 space-y-1 bg-[#07090E] font-mono text-[10px]">
                    <div className="text-[9px] font-bold uppercase text-[#8B95A5] pb-1 border-b border-[#1B2230]">
                      PIPELINE AUSFÜHRUNGS-LOG
                    </div>
                    {(backtestResult?.pipelineEvents || []).slice(0, 40).map((ev) => (
                      <div key={ev.id} className="py-1 border-b border-[#1B2230]/50 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span
                            className={
                              ev.action === 'ENTER'
                                ? 'text-[#00E5FF] font-bold'
                                : ev.action === 'EXIT'
                                ? (ev.pnlUsd ?? 0) >= 0
                                  ? 'text-[#089981] font-bold'
                                  : 'text-[#F23645] font-bold'
                                : 'text-[#F59E0B]'
                            }
                          >
                            {ev.action} · {ev.side}
                          </span>
                          <span className="text-[#566173]">
                            {new Date(ev.timestamp).toLocaleTimeString('de-DE', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <div className="text-[#8B95A5] truncate" title={ev.reason}>
                          {ev.reason}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: MONTE-CARLO 10,000x & INVERSE SHADOW ENGINE */}
            {studioTab === 'MONTE_CARLO' && metrics && (
              <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 lg:grid-cols-3 gap-3 font-mono tabular-nums text-xs">
                {effectiveIsSynthetic && (
                  <div className="lg:col-span-3 px-3 py-2 bg-[#F23645]/15 border border-[#F23645] text-[#FCA5A5] text-[11px] flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-[#F23645] shrink-0" />
                      <span>
                        <strong>SYNTHETISCHE EINGABEDATEN:</strong> Monte-Carlo-10K und Shadow-Analyse basieren auf künstlichen Fallback-Kerzen und sind <strong>nicht aussagekräftig</strong>.
                      </span>
                    </span>
                    <span className="px-1.5 py-0.5 bg-[#F23645] text-white text-[9px] font-bold uppercase shrink-0">
                      NICHT AUSSAGEKRÄFTIG
                    </span>
                  </div>
                )}
                {/* Col 1 & 2: 10,000x Monte Carlo Drawdown Histogram */}
                <div className="lg:col-span-2 bg-[#07090E] border border-[#1B2230] p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2230] pb-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase text-[#00E5FF]">
                        10.000x MONTE-CARLO DRAWDOWN VERTEILUNG
                      </div>
                      <div className="text-[10px] text-[#8B95A5]">
                        Zufallspermutationen der historischen Trade-Sequenz · Prüfung gegen $50 Risk Guard
                      </div>
                    </div>
                    <div
                      className={`px-2 py-1 border text-[10px] font-bold ${
                        guardBreached
                          ? 'bg-[#F23645]/15 border-[#F23645] text-[#F23645]'
                          : 'bg-[#089981]/15 border-[#089981] text-[#089981]'
                      }`}
                    >
                      {guardBreached
                        ? `P95 ($${p95Usd.toFixed(2)}) ÜBER $50 GUARD`
                        : `P95 ($${p95Usd.toFixed(2)}) INNERHALB $50 GUARD`}
                    </div>
                  </div>

                  {/* Quantitative Percentile Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="bg-[#0C1017] border border-[#1B2230] p-2">
                      <div className="text-[9px] text-[#8B95A5]">P50 MEDIAN DD</div>
                      <div className="text-sm font-bold text-[#00E5FF]">
                        -{(metrics.monteCarloP50DrawdownPct ?? 0).toFixed(2)}%
                      </div>
                    </div>
                    <div className="bg-[#0C1017] border border-[#1B2230] p-2">
                      <div className="text-[9px] text-[#8B95A5]">P95 RISK DD</div>
                      <div className="text-sm font-bold text-[#F59E0B]">
                        -{(metrics.monteCarloP95DrawdownPct ?? 0).toFixed(2)}%
                      </div>
                    </div>
                    <div className="bg-[#0C1017] border border-[#1B2230] p-2">
                      <div className="text-[9px] text-[#8B95A5]">P99 EXTREME TAIL</div>
                      <div className="text-sm font-bold text-[#F23645]">
                        -{(metrics.monteCarloP99DrawdownPct ?? 0).toFixed(2)}%
                      </div>
                    </div>
                    <div className="bg-[#0C1017] border border-[#1B2230] p-2">
                      <div className="text-[9px] text-[#8B95A5]">PROFIT EFFICIENCY</div>
                      <div className="text-sm font-bold text-[#089981]">
                        {(metrics.profitEfficiencyRatio ?? 0).toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  {/* SVG Histogram */}
                  {mcHistogram.length > 0 ? (
                    <div className="bg-[#05070B] border border-[#141A24] p-2">
                      <svg viewBox="0 0 640 190" className="w-full h-44 block">
                        {mcHistogram.map((bucket, idx) => {
                          const barW = 540 / mcHistogram.length;
                          const x = 50 + idx * barW + 4;
                          const h = Math.max(2, (bucket.count / maxMcCount) * 130);
                          const y = 152 - h;
                          const p95 = metrics.monteCarloP95DrawdownPct ?? 0;
                          const p99 = metrics.monteCarloP99DrawdownPct ?? 0;
                          const fill =
                            bucket.minPct >= p99
                              ? '#F23645'
                              : bucket.maxPct >= p95
                              ? '#F59E0B'
                              : '#00E5FF';
                          return (
                            <g key={bucket.bucketLabel}>
                              <rect
                                x={x}
                                y={y}
                                width={Math.max(8, barW - 8)}
                                height={h}
                                fill={fill}
                                fillOpacity={0.78}
                              />
                              <text
                                x={x + (barW - 8) / 2}
                                y={y - 4}
                                textAnchor="middle"
                                fill="#8B95A5"
                                fontSize="8"
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {bucket.count}
                              </text>
                              <text
                                x={x + (barW - 8) / 2}
                                y={168}
                                textAnchor="middle"
                                fill="#8B95A5"
                                fontSize="8"
                                fontFamily="JetBrains Mono, monospace"
                              >
                                {bucket.bucketLabel}
                              </text>
                            </g>
                          );
                        })}
                        <line x1={48} y1={152} x2={600} y2={152} stroke="#1B2230" />
                      </svg>
                    </div>
                  ) : (
                    <div className="p-4 text-center text-[#8B95A5] border border-[#1B2230]">
                      Zu wenige abgeschlossene Trades für ein 10.000x Monte-Carlo Histogramm.
                    </div>
                  )}
                </div>

                {/* Col 3: Inverse Shadow Engine & Realism Metrics */}
                <div className="bg-[#07090E] border border-[#A855F7]/40 p-3 space-y-2.5">
                  <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                    <span className="text-[11px] font-bold uppercase text-[#A855F7]">
                      INVERSE SHADOW &amp; REALISM CHECK
                    </span>
                    <ShieldAlert className="w-3.5 h-3.5 text-[#A855F7]" />
                  </div>

                  {shadow && (
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Phase State:</span>
                        <span className="text-[#00E5FF] font-bold">{shadow.phaseState}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">cos(φ) Aktuell:</span>
                        <span>{shadow.currentCosPhi.toFixed(3)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Inverse Gegenstrategie PnL:</span>
                        <span
                          className={
                            shadow.inverseNetPnlUsd >= 0
                              ? 'text-[#089981] font-bold'
                              : 'text-[#F23645] font-bold'
                          }
                        >
                          ${shadow.inverseNetPnlUsd.toFixed(2)} ({shadow.inverseReturnPct.toFixed(2)}%)
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Inverse Win Rate:</span>
                        <span>{shadow.inverseWinRatePct.toFixed(1)}%</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Shadow Stops gebrochen:</span>
                        <span className="text-[#A855F7] font-bold">
                          {shadow.shadowStopsBrokenCount}x
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Adaptives MFE-Quantil:</span>
                        <span className="text-[#00E5FF] font-bold">
                          {shadow.adaptiveMfeQuantileR.toFixed(2)}R
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Intrabar Kollision:</span>
                        <span className={metrics.slFirstStrictUsed ? 'text-[#089981]' : 'text-[#F59E0B]'}>
                          {metrics.slFirstStrictUsed ? 'SL-First Strict' : 'Optimistisch'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8B95A5]">Gefiltert (Max 20 / Chop):</span>
                        <span>
                          {metrics.filteredByMax20Cap} / {metrics.filteredByCosPhiChop}
                        </span>
                      </div>
                      <div className="pt-2 border-t border-[#1B2230] text-[10px] text-[#8B95A5] leading-relaxed">
                        {shadow.recommendation}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: PAPER & KONTO (CENTRALIZED PAPER BOOK, MODE & SETTINGS) */}
            {studioTab === 'PAPER' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3 font-mono tabular-nums text-xs bg-[#07090E]">
                {/* Top Account & Mode KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  <div className="bg-[#0C1017] border border-[#1B2230] p-2.5">
                    <div className="text-[9px] text-[#8B95A5] uppercase">Paper Book Equity</div>
                    <div className="text-base font-bold text-[#089981] mt-0.5">
                      ${paperNav.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div className="text-[10px] text-[#566173]">
                      Basis: ${paperInitialBalance.toFixed(2)} · Cash: ${paperCash.toFixed(2)}
                    </div>
                  </div>

                  <div className="bg-[#0C1017] border border-[#1B2230] p-2.5">
                    <div className="text-[9px] text-[#8B95A5] uppercase">Backtest Equity (W / L)</div>
                    <div
                      className={`text-base font-bold mt-0.5 ${
                        (metrics?.netProfitUsd ?? 0) >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {metrics ? `$${metrics.finalEquity.toFixed(2)}` : '—'}
                    </div>
                    <div className="text-[10px] text-[#8B95A5]">
                      {metrics
                        ? `${metrics.netProfitUsd >= 0 ? '+' : ''}${metrics.netReturnPct.toFixed(2)}% · ${metrics.winningTrades}W / ${metrics.losingTrades}L`
                        : 'Noch kein Backtest-Lauf'}
                    </div>
                  </div>

                  <div className="bg-[#0C1017] border border-[#1B2230] p-2.5">
                    <div className="text-[9px] text-[#8B95A5] uppercase">Aktive Trades / Limit</div>
                    <div
                      className={`text-base font-bold mt-0.5 ${
                        allPaperPositions.length >= 20 ? 'text-[#F23645]' : 'text-[#00E5FF]'
                      }`}
                    >
                      {allPaperPositions.length} / 20
                    </div>
                    <div className="text-[10px] text-[#8B95A5]">
                      Peak Backtest: {backtestActivePeak} / 20 · Limit: ≤{activeStrategy.maxConcurrentTrades}T
                    </div>
                  </div>

                  <div className="bg-[#0C1017] border border-[#1B2230] p-2.5 flex flex-col justify-between gap-1.5">
                    <div className="text-[9px] text-[#8B95A5] uppercase">Ausführungsmodus</div>
                    {!liveConfirmStep ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (executionEnvironment === 'PAPER') {
                            setLiveConfirmStep(true);
                          } else {
                            onChangeExecutionEnvironment('PAPER');
                          }
                        }}
                        className={`w-full py-1 px-2 text-[10px] font-bold border uppercase transition-colors ${
                          executionEnvironment === 'PAPER'
                            ? 'bg-[#089981]/15 border-[#089981]/60 text-[#089981] hover:bg-[#089981]/25'
                            : 'bg-[#F59E0B]/20 border-[#F59E0B] text-[#F59E0B] hover:bg-[#F59E0B]/30'
                        }`}
                      >
                        {executionEnvironment === 'PAPER'
                          ? `PAPER ($${paperInitialBalance.toFixed(0)})`
                          : 'LIVE ARMED (M8 GATE)'}
                      </button>
                    ) : (
                      <div className="flex items-center gap-1 bg-[#F59E0B]/20 border border-[#F59E0B] px-1.5 py-0.5 text-[10px]">
                        <span className="text-[#F59E0B] font-bold truncate">LIVE?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeExecutionEnvironment('LIVE_ARMED');
                            setLiveConfirmStep(false);
                          }}
                          className="px-1.5 py-0.5 bg-[#F23645] text-white font-bold"
                        >
                          JA
                        </button>
                        <button
                          type="button"
                          onClick={() => setLiveConfirmStep(false)}
                          className="px-1.5 py-0.5 bg-[#1B2230] text-[#E6EDF3]"
                        >
                          NEIN
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={onOpenPaperLedgers}
                      className="text-[10px] text-[#00E5FF] hover:underline flex items-center gap-1"
                    >
                      <Layers className="w-3 h-3" />
                      <span>Alle Paper Ledgers ({paperBooksCount})</span>
                    </button>
                  </div>
                </div>

                {/* Settings + Direct Order Ticket & Open Positions */}
                <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
                  <div className="bg-[#0C1017] border border-[#1B2230] p-3 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                      <span className="text-[10px] font-bold text-[#00E5FF] uppercase">
                        Paper-Einstellungen &amp; Order
                      </span>
                      <span className="text-[9px] text-[#566173] truncate max-w-[140px]">
                        {paperRedisKey || `omega:paper_book:${activeStrategy.id}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[10px] text-[#8B95A5] block mb-0.5">Symbol</span>
                        <div className="bg-[#07090E] border border-[#1B2230] px-2 py-1 font-bold text-[#E6EDF3]">
                          {activeStrategy.symbol}
                        </div>
                      </label>
                      <label className="block">
                        <span className="text-[10px] text-[#8B95A5] block mb-0.5">
                          Standard-Ordergröße ($)
                        </span>
                        <input
                          type="number"
                          min={10}
                          max={Math.max(100, Math.round(paperInitialBalance * 2))}
                          step={5}
                          value={orderSizeUsd}
                          onChange={(e) => onChangeOrderSizeUsd(Number(e.target.value))}
                          className="w-full bg-[#07090E] border border-[#1B2230] px-2 py-1 font-bold text-[#00E5FF] focus:outline-none focus:border-[#00E5FF]"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isSubmittingOrder || allPaperPositions.length >= 20}
                        onClick={() => onExecutePaperOrder('buy')}
                        className="py-1.5 bg-[#089981] hover:bg-[#089981]/90 disabled:opacity-40 text-white font-bold uppercase text-[11px]"
                      >
                        Paper Buy (${orderSizeUsd})
                      </button>
                      <button
                        type="button"
                        disabled={isSubmittingOrder}
                        onClick={() => onExecutePaperOrder('sell')}
                        className="py-1.5 bg-[#F23645] hover:bg-[#F23645]/90 disabled:opacity-40 text-white font-bold uppercase text-[11px]"
                      >
                        Paper Sell (${orderSizeUsd})
                      </button>
                    </div>

                    <div className="pt-2 border-t border-[#1B2230] flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={onApplyCapitalToBook}
                        className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[10px] text-[#E6EDF3]"
                      >
                        Kapital übernehmen (${activeStrategy.initialCapital.toFixed(0)})
                      </button>
                      <button
                        type="button"
                        onClick={onResetPaperBook}
                        className="px-2 py-1 bg-[#07090E] border border-[#1B2230] hover:border-[#089981] text-[10px] text-[#00E5FF] flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Paper-Reset</span>
                      </button>
                      <button
                        type="button"
                        onClick={onEmergencyFlattenAll}
                        className="px-2 py-1 bg-[#F23645]/15 border border-[#F23645]/60 hover:bg-[#F23645]/30 text-[10px] text-[#F23645] font-bold flex items-center gap-1"
                      >
                        <ShieldAlert className="w-3 h-3" />
                        <span>Alle schließen</span>
                      </button>
                    </div>
                  </div>

                  {/* Open Paper Positions Table */}
                  <div className="xl:col-span-2 bg-[#0C1017] border border-[#1B2230] p-3 flex flex-col min-h-[200px]">
                    <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5 mb-2 gap-2">
                      <span className="text-[10px] font-bold text-[#E6EDF3] uppercase truncate">
                        Offene Paper-Positionen · {activeStrategy.name} ({allPaperPositions.length} / 20)
                      </span>
                      <span className="text-[10px] text-[#8B95A5] whitespace-nowrap">
                        SL-First Strict: {activeStrategy.advanced.slFirstStrictMode !== false ? 'AN' : 'AUS'}
                      </span>
                    </div>

                    {allPaperPositions.length === 0 ? (
                      <div className="flex-1 flex items-center justify-center text-[#8B95A5] text-xs py-6">
                        Keine offenen Positionen im aktuellen Paper Book (${paperCash.toFixed(2)} verfügbar).
                      </div>
                    ) : (
                      <div className="overflow-y-auto max-h-56">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="text-[9px] text-[#8B95A5] uppercase border-b border-[#1B2230]">
                            <tr>
                              <th className="py-1 px-1.5">Zeit</th>
                              <th className="py-1 px-1.5">Pair</th>
                              <th className="py-1 px-1.5">Side</th>
                              <th className="py-1 px-1.5 text-right">Volumen</th>
                              <th className="py-1 px-1.5 text-right">Entry / Markt</th>
                              <th className="py-1 px-1.5 text-right">SL / TP</th>
                              <th className="py-1 px-1.5 text-right">Unreal. PnL</th>
                              <th className="py-1 px-1.5 text-right">Aktion</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1B2230]/50">
                            {allPaperPositions.map((pos, idx) => (
                              <tr key={`${pos.pair}-${idx}`} className="hover:bg-[#111722]">
                                <td className="py-1 px-1.5 text-[10px] text-[#8B95A5]">
                                  <div>{pos.timeLabel}</div>
                                  {pos.txid && (
                                    <div className="text-[8px] text-[#566173]">
                                      {pos.txid.slice(-8)}
                                    </div>
                                  )}
                                </td>
                                <td
                                  className="py-1 px-1.5 font-bold text-[#00E5FF] cursor-pointer hover:underline"
                                  onClick={() => onSelectSymbol?.(pos.pair)}
                                >
                                  {pos.pair}
                                </td>
                                <td className="py-1 px-1.5">
                                  <span
                                    className={`px-1 py-0.5 text-[9px] font-bold border ${
                                      pos.side === 'LONG'
                                        ? 'border-[#089981]/50 bg-[#089981]/15 text-[#089981]'
                                        : 'border-[#F23645]/50 bg-[#F23645]/15 text-[#F23645]'
                                    }`}
                                  >
                                    {pos.side}
                                  </span>
                                </td>
                                <td className="py-1 px-1.5 text-right">
                                  <span>{pos.qty}</span>
                                  <span className="text-[9px] text-[#8B95A5] ml-1">
                                    (${pos.costUsd.toFixed(2)})
                                  </span>
                                </td>
                                <td className="py-1 px-1.5 text-right">
                                  <div>${formatPrice(pos.entryPrice)}</div>
                                  <div className="text-[10px] text-[#8B95A5]">
                                    ${formatPrice(pos.currentPrice)}
                                  </div>
                                </td>
                                <td className="py-1 px-1.5 text-right text-[10px]">
                                  <div className={pos.isBreakEven ? 'text-[#00E5FF] font-bold' : 'text-[#F59E0B]'}>
                                    SL {pos.stopLossPrice > 0 ? `$${formatPrice(pos.stopLossPrice)}` : 'laut Skript'}{pos.isBreakEven ? ' (BE)' : ''}
                                  </div>
                                  <div className="text-[#089981]">
                                    TP {pos.takeProfitPrice > 0 ? `$${formatPrice(pos.takeProfitPrice)}` : 'laut Skript'}
                                  </div>
                                </td>
                                <td
                                  className={`py-1 px-1.5 text-right font-bold ${
                                    pos.unrealizedPnl >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                                  }`}
                                >
                                  {pos.unrealizedPnl >= 0 ? '+' : ''}${pos.unrealizedPnl.toFixed(2)} (
                                  {pos.unrealizedPnl >= 0 ? '+' : ''}
                                  {pos.unrealizedPnlPct.toFixed(2)}%)
                                </td>
                                <td className="py-1 px-1.5 text-right">
                                  <div className="flex items-center justify-end gap-1">
                                    <button
                                      type="button"
                                      disabled={pos.isBreakEven}
                                      onClick={() => onSetPaperBreakEvenByPair(pos.pair)}
                                      className="px-1.5 py-0.5 border border-[#00E5FF]/50 bg-[#00E5FF]/10 text-[#00E5FF] text-[9px] font-bold uppercase disabled:opacity-40 whitespace-nowrap"
                                    >
                                      {pos.isBreakEven ? 'BE' : 'SL→BE'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isSubmittingOrder}
                                      onClick={() =>
                                        onExecutePaperOrder(
                                          'sell',
                                          pos.pair,
                                          Math.max(10, pos.qty * pos.currentPrice * 1.02),
                                          pos.currentPrice
                                        )
                                      }
                                      className="px-1.5 py-0.5 bg-[#F23645]/20 hover:bg-[#F23645]/40 border border-[#F23645]/60 text-[#F23645] text-[9px] font-bold uppercase whitespace-nowrap"
                                    >
                                      CLOSE
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* TAB: 2-LAYER CLOSED LOOP (1D TENSOR + XGBOOST) */}
            {studioTab === 'TENSOR_LOOP' && <TensorLoopStudioTab />}

            {/* TAB: .PINE FOLDER LIBRARY, MULTI-UPLOAD & BATCH BACKTEST */}
            {studioTab === 'PINE_LIBRARY' && (
              <PineLibraryAndBatchTab
                activeStrategy={activeStrategy}
                strategies={strategies}
                customCsvCandles={customCsvCandles?.candles ?? null}
                onOpenPineFile={(file, source) => {
                  if (onOpenPineLibraryFile) {
                    onOpenPineLibraryFile(file, source);
                    setStudioTab('TRADES');
                  } else {
                    onChangeEditablePineScript(source);
                  }
                }}
                onImportFilesToStrategyList={async (items) => {
                  if (onImportPineLibraryFiles) {
                    await onImportPineLibraryFiles(items);
                  }
                }}
              />
            )}

            {/* TAB 3: PINE SCRIPT v6 EDITOR & AUTOMATED STRICT COMPILER AUDIT */}
            {studioTab === 'PINE_AUDIT' && (
              <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 min-h-0">
                <div className="lg:col-span-2 flex flex-col border-r border-[#1B2230] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-bold uppercase text-[#A855F7]">
                      TRADINGVIEW PINE SCRIPT v6 CODE (LIVE EDITIERBAR)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onChangeEditablePineScript(generatePineScriptV6Strict(activeStrategy));
                        }}
                        className="px-2 py-0.5 bg-[#07090E] border border-[#1B2230] hover:border-[#00E5FF] text-[10px] font-mono text-[#00E5FF] flex items-center gap-1 whitespace-nowrap"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>STRICT v6 NEU GENERIEREN</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(pineCode);
                          setPineCopied(true);
                          setTimeout(() => setPineCopied(false), 1800);
                        }}
                        className="px-2 py-0.5 bg-[#07090E] border border-[#1B2230] hover:border-[#089981] text-[10px] font-mono text-[#E6EDF3] flex items-center gap-1 whitespace-nowrap"
                      >
                        {pineCopied ? <Check className="w-3 h-3 text-[#089981]" /> : <Copy className="w-3 h-3" />}
                        <span>{pineCopied ? 'KOPIERT' : 'KOPIEREN'}</span>
                      </button>
                    </div>
                  </div>
                  {pineControls}
                  <textarea
                    value={pineCode}
                    onChange={(e) => onChangeEditablePineScript(e.target.value)}
                    spellCheck={false}
                    className="flex-1 min-h-[260px] w-full bg-[#05070B] border border-[#1B2230] p-2.5 font-mono text-[11px] leading-relaxed text-[#E6EDF3] focus:outline-none focus:border-[#A855F7]"
                  />
                </div>

                {/* Live Pine v6 Compliance Audit Panel */}
                <div className="overflow-y-auto p-2.5 bg-[#07090E] space-y-2 font-mono">
                  <div className="flex items-center justify-between border-b border-[#1B2230] pb-1.5">
                    <span className="text-[10px] font-bold uppercase text-[#E6EDF3]">
                      PINE v6 STRICT COMPLIANCE AUDITOR
                    </span>
                    <span
                      className={`text-xs font-bold tabular-nums ${
                        pineAudit.passed ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {pineAudit.scorePct}% ({pineAudit.passed ? 'BESTANDEN' : `${pineAudit.criticalFailedCount} KRITISCH`})
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {pineAudit.checks.map((chk) => (
                      <div
                        key={chk.id}
                        className={`p-2 border text-[10px] space-y-0.5 ${
                          chk.passed
                            ? 'bg-[#0C1017] border-[#089981]/30'
                            : chk.severity === 'CRITICAL'
                            ? 'bg-[#F23645]/10 border-[#F23645]/60'
                            : 'bg-[#F59E0B]/10 border-[#F59E0B]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#E6EDF3] flex items-center gap-1.5">
                            {chk.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#089981] shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-[#F23645] shrink-0" />
                            )}
                            <span>{chk.label}</span>
                          </span>
                          <span className="text-[9px] text-[#8B95A5] shrink-0">{chk.severity}</span>
                        </div>
                        <div className="text-[#8B95A5] pl-5">{chk.detail}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 7: RIGHT-CLICK RADIAL MENU CONFIG (SYNCED WITH TERMINAL) */}
            {studioTab === 'RADIAL_CONFIG' && (
              <RadialMenuConfigTab
                variant="studio"
                activeSymbol={activeStrategy.symbol}
                referencePrice={candles[candles.length - 1]?.close ?? null}
                terminalOrderSizeUsd={orderSizeUsd}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
