import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  Clock,
  Cpu,
  History,
  Play,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  AgentLessonRule,
  CcxtVenueId,
  DualLoopMarketType,
  MultiAgentDualLoopConfig,
  MultiAgentDualLoopState,
  NewsDebateDecision,
} from '../types/terminal';

interface MultiAgentDualLoopPanelProps {
  mode: 'TERMINAL' | 'STUDIO';
  state: MultiAgentDualLoopState;
  activeSymbol: string;
  isRunningDebate: boolean;
  isRunningHindsight: boolean;
  errorMsg: string | null;
  onRunDebateNow: (symbol?: string, customHeadline?: string) => void;
  onRunHindsightNow: (symbol?: string) => void;
  onToggleRuleArmed: (lessonId: string, armed: boolean) => void;
  onDeleteRule: (lessonId: string) => void;
  onUpdateConfig: (patch: Partial<MultiAgentDualLoopConfig>) => void;
  onSelectSymbol: (symbol: string) => void;
  onSpeakDebate: (decision: NewsDebateDecision) => void;
}

type LowerTab = 'LESSONS' | 'AUDITS' | 'EXECUTIONS' | 'HISTORY';

function formatPrice(px: number): string {
  if (!Number.isFinite(px) || px <= 0) return '—';
  if (px >= 1000) return `$${px.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
  if (px >= 10) return `$${px.toFixed(2)}`;
  if (px >= 0.1) return `$${px.toFixed(4)}`;
  return `$${px.toFixed(6)}`;
}

export const MultiAgentDualLoopPanel: React.FC<MultiAgentDualLoopPanelProps> = ({
  mode,
  state,
  activeSymbol,
  isRunningDebate,
  isRunningHindsight,
  errorMsg,
  onRunDebateNow,
  onRunHindsightNow,
  onToggleRuleArmed,
  onDeleteRule,
  onUpdateConfig,
  onSelectSymbol,
  onSpeakDebate,
}) => {
  const [marketFilter, setMarketFilter] = useState<'ALL' | DualLoopMarketType>('SPOT');
  const [lowerTab, setLowerTab] = useState<LowerTab>('LESSONS');
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [customHeadline, setCustomHeadline] = useState<string>('');
  const [selectedDebateId, setSelectedDebateId] = useState<string | null>(null);

  const cfg = state.config;
  const watcher = state.watcherStatus;
  const armedCount = useMemo(
    () => state.lessons.filter((l) => l.armed).length,
    [state.lessons]
  );

  const filteredPairs = useMemo(() => {
    const list = state.leadLagPairs || [];
    if (marketFilter === 'ALL') return list;
    return list.filter((p) => p.marketType === marketFilter);
  }, [state.leadLagPairs, marketFilter]);

  const activeDebate: NewsDebateDecision | null = useMemo(() => {
    if (selectedDebateId) {
      const found = state.debateHistory.find((d) => d.id === selectedDebateId);
      if (found) return found;
    }
    return state.latestDebate;
  }, [selectedDebateId, state.debateHistory, state.latestDebate]);

  const activeBase = activeSymbol.toUpperCase().split('/')[0];
  const focusedPair = useMemo(
    () =>
      state.leadLagPairs.find((p) => p.baseAsset === activeBase && p.marketType === 'SPOT') ||
      state.leadLagPairs.find((p) => p.baseAsset === activeBase) ||
      null,
    [state.leadLagPairs, activeBase]
  );

  const venueBadgeLabel = (v: CcxtVenueId) =>
    v === 'binance' ? 'BIN' : v === 'bybit' ? 'BYB' : 'OKX';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#07090E] text-[#E6EDF3] overflow-hidden">
      {/* Top Control Header */}
      <div className="px-3 py-2 bg-[#0B0F15] border-b border-[#1E2634] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Cpu className="w-4 h-4 text-[#00E5FF] shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#E6EDF3]">
                Dual-Loop Multi-Agenten Cockpit
              </span>
              <span className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                Fokus: <strong className="text-[#00E5FF]">{activeSymbol}</strong>
              </span>
              <span className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                · CCXT ({watcher.activeVenues.map((v) => v.toUpperCase()).join(' · ') || 'Connecting'}) vs. Pionex
              </span>
              <span className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                · {state.leadLagPairs.length} Streams · {watcher.pollLatencyMs}ms
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Global Fast-Track Arm Switch */}
          <button
            type="button"
            onClick={() =>
              onUpdateConfig({ fastTrackGlobalArmed: !cfg.fastTrackGlobalArmed })
            }
            className={`px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-wider border whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              cfg.fastTrackGlobalArmed
                ? 'bg-[#0C221A] border-[#10B981] text-[#34D399]'
                : 'bg-[#0C1118] border-[#2B3544] text-[#8B95A5] hover:text-[#E6EDF3]'
            }`}
            title="Schaltet autonome Fast-Track Bypass Execution für scharfgestellte Lead-Lag Regeln frei"
          >
            <Zap className="w-3 h-3" />
            <span>
              FAST-TRACK: {cfg.fastTrackGlobalArmed ? `ARMED (${armedCount})` : 'DISARMED'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            className={`px-2 py-1 text-[10px] font-mono font-bold uppercase border whitespace-nowrap shrink-0 flex items-center gap-1 ${
              showSettings
                ? 'bg-[#121A26] border-[#00E5FF] text-[#00E5FF]'
                : 'bg-[#0C1118] border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>SCHWELLEN &amp; FEES</span>
          </button>

          <button
            type="button"
            disabled={isRunningHindsight}
            onClick={() => onRunHindsightNow(activeSymbol)}
            className="px-2.5 py-1 text-[10px] font-mono font-bold uppercase bg-[#111722] border border-[#F59E0B]/60 text-[#FBBF24] hover:bg-[#19202D] disabled:opacity-50 whitespace-nowrap shrink-0 flex items-center gap-1"
            title="Loop 2 Post-Mortem Audit für aktuellen CCXT vs. Pionex Spread ausführen"
          >
            <Brain className="w-3 h-3" />
            <span>{isRunningHindsight ? 'AUDIT LÄUFT…' : 'HINDSIGHT-AUDIT'}</span>
          </button>

          <button
            type="button"
            disabled={isRunningDebate}
            onClick={() => {
              onRunDebateNow(activeSymbol, customHeadline.trim() || undefined);
            }}
            className="px-3 py-1 text-[10px] font-mono font-bold uppercase bg-[#00E5FF] text-[#07090E] hover:bg-[#33ECFF] disabled:opacity-50 whitespace-nowrap shrink-0 flex items-center gap-1"
          >
            <Play className="w-3 h-3 fill-current" />
            <span>{isRunningDebate ? 'DEBATTE LÄUFT…' : 'DEBATTE STARTEN (<3s)'}</span>
          </button>
        </div>
      </div>

      {/* Expandable Parameters & Fee Guard Row */}
      {showSettings && (
        <div className="px-3 py-2 bg-[#0B0F15] border-b border-[#1E2634] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-[10px] font-mono shrink-0">
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>Auto-Debatte News</span>
            <button
              type="button"
              onClick={() => onUpdateConfig({ autoDebateOnNews: !cfg.autoDebateOnNews })}
              className={`px-2 py-1 border text-left font-bold ${
                cfg.autoDebateOnNews
                  ? 'border-[#10B981]/60 bg-[#0C221A] text-[#34D399]'
                  : 'border-[#1E2634] bg-[#07090E] text-[#8B95A5]'
              }`}
            >
              {cfg.autoDebateOnNews ? 'AKTIV' : 'AUS'}
            </button>
          </label>
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>Judge Paper-Exec</span>
            <button
              type="button"
              onClick={() => onUpdateConfig({ autoExecuteJudge: !cfg.autoExecuteJudge })}
              className={`px-2 py-1 border text-left font-bold ${
                cfg.autoExecuteJudge
                  ? 'border-[#10B981]/60 bg-[#0C221A] text-[#34D399]'
                  : 'border-[#1E2634] bg-[#07090E] text-[#8B95A5]'
              }`}
            >
              {cfg.autoExecuteJudge ? 'AUTO PAPER-FILL' : 'NUR SIGNAL'}
            </button>
          </label>
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>Min. Judge Konfidenz</span>
            <input
              type="number"
              step={0.05}
              min={0.5}
              max={0.95}
              value={cfg.minJudgeConfidence}
              onChange={(e) =>
                onUpdateConfig({ minJudgeConfidence: Number(e.target.value) })
              }
              className="px-2 py-1 bg-[#07090E] border border-[#1E2634] text-[#E6EDF3] tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>Risk Cap / Trade (%)</span>
            <input
              type="number"
              step={0.5}
              min={1}
              max={10}
              value={cfg.maxRiskPctPerTrade}
              onChange={(e) =>
                onUpdateConfig({ maxRiskPctPerTrade: Number(e.target.value) })
              }
              className="px-2 py-1 bg-[#07090E] border border-[#1E2634] text-[#E6EDF3] tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>CCXT Spike Schwelle (%)</span>
            <input
              type="number"
              step={0.05}
              min={0.15}
              max={3.0}
              value={cfg.leadLagSpikeThresholdPct}
              onChange={(e) =>
                onUpdateConfig({ leadLagSpikeThresholdPct: Number(e.target.value) })
              }
              className="px-2 py-1 bg-[#07090E] border border-[#1E2634] text-[#E6EDF3] tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>Pionex Taker Fee (%)</span>
            <input
              type="number"
              step={0.01}
              min={0.01}
              max={0.5}
              value={cfg.pionexTakerFeePct}
              onChange={(e) =>
                onUpdateConfig({ pionexTakerFeePct: Number(e.target.value) })
              }
              className="px-2 py-1 bg-[#07090E] border border-[#1E2634] text-[#E6EDF3] tabular-nums"
            />
          </label>
          <label className="flex flex-col gap-0.5 text-[#8B95A5]">
            <span>Slippage Est. (%)</span>
            <input
              type="number"
              step={0.01}
              min={0}
              max={0.5}
              value={cfg.slippageEstPct}
              onChange={(e) =>
                onUpdateConfig({ slippageEstPct: Number(e.target.value) })
              }
              className="px-2 py-1 bg-[#07090E] border border-[#1E2634] text-[#E6EDF3] tabular-nums"
            />
          </label>
        </div>
      )}

      {/* Optional Error Strip */}
      {errorMsg && (
        <div className="px-3 py-1.5 bg-[#2A0E14] border-b border-[#EF4444]/50 text-[11px] font-mono text-[#FCA5A5] flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main Scrollable Dual-Loop Workspace */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {/* Upper Grid: Left = CCXT vs Pionex Lead-Lag Matrix | Right = Loop 1 Polarized Debate */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
          {/* LEFT: DETERMINISTIC CCXT vs PIONEX LEAD-LAG MONITOR */}
          <div className="xl:col-span-5 bg-[#0B0F15] border border-[#1E2634] flex flex-col min-h-[260px]">
            <div className="px-2.5 py-1.5 border-b border-[#1E2634] flex items-center justify-between gap-2 bg-[#0C1118]">
              <div className="flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#10B981]" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#E6EDF3]">
                  Loop 2: CCXT vs. Pionex Lead-Lag (Deterministisch)
                </span>
              </div>
              <div className="flex items-center gap-1">
                {(['SPOT', 'PERP', 'ALL'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setMarketFilter(tab)}
                    className={`px-1.5 py-0.5 text-[9px] font-mono font-bold border ${
                      marketFilter === tab
                        ? 'bg-[#121A26] border-[#00E5FF] text-[#00E5FF]'
                        : 'bg-[#07090E] border-[#1E2634] text-[#8B95A5] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto flex-1 max-h-[260px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-[10px] font-mono tabular-nums">
                <thead className="sticky top-0 bg-[#0B0F15] border-b border-[#1E2634] text-[#8B95A5]">
                  <tr>
                    <th className="py-1.5 px-2 font-semibold">Pair</th>
                    <th className="py-1.5 px-1.5 font-semibold text-right">Pionex</th>
                    <th className="py-1.5 px-1.5 font-semibold text-right">CCXT Lead</th>
                    <th className="py-1.5 px-1.5 font-semibold text-right">Spread</th>
                    <th className="py-1.5 px-1.5 font-semibold text-right">Δt Lag</th>
                    <th className="py-1.5 px-2 font-semibold text-right">Net Edge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#161D28]">
                  {filteredPairs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[#8B95A5]">
                        Verbinde CCXT (Binance · Bybit · OKX) &amp; Pionex Orderbücher…
                      </td>
                    </tr>
                  ) : (
                    filteredPairs.map((pair) => {
                      const isSelected = pair.baseAsset === activeBase;
                      const netPositive = pair.estNetEdgePct > 0.02;
                      return (
                        <tr
                          key={pair.id}
                          onClick={() => onSelectSymbol(pair.canonicalSymbol)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[#111B29]'
                              : pair.anomalyActive
                              ? 'bg-[#1E160C] hover:bg-[#241B0E]'
                              : 'hover:bg-[#0E141D]'
                          }`}
                        >
                          <td className="py-1.5 px-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-bold ${
                                  isSelected ? 'text-[#00E5FF]' : 'text-[#E6EDF3]'
                                }`}
                              >
                                {pair.baseAsset}
                              </span>
                              <span className="text-[9px] text-[#8B95A5]">
                                {pair.marketType}
                              </span>
                              {pair.anomalyActive && (
                                <span className="text-[9px] font-bold text-[#FBBF24]">
                                  LAG
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[#E6EDF3]">
                            {formatPrice(pair.pionexPrice)}
                          </td>
                          <td className="py-1.5 px-1.5 text-right">
                            <span className="text-[#8B95A5] mr-1">
                              {venueBadgeLabel(pair.leadVenue)}
                            </span>
                            <span className="text-[#E6EDF3]">
                              {formatPrice(pair.leadVenuePrice)}
                            </span>
                          </td>
                          <td
                            className={`py-1.5 px-1.5 text-right font-semibold ${
                              pair.spreadBps >= 8
                                ? 'text-[#34D399]'
                                : pair.spreadBps <= -8
                                ? 'text-[#F87171]'
                                : 'text-[#8B95A5]'
                            }`}
                          >
                            {pair.spreadBps > 0 ? '+' : ''}
                            {pair.spreadBps.toFixed(1)} bps
                          </td>
                          <td className="py-1.5 px-1.5 text-right text-[#CBD5E1]">
                            {pair.lagSec > 0 ? `${pair.lagSec.toFixed(1)}s` : '0.0s'}
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right font-bold ${
                              netPositive ? 'text-[#34D399]' : 'text-[#8B95A5]'
                            }`}
                          >
                            {pair.estNetEdgePct > 0 ? '+' : ''}
                            {pair.estNetEdgePct.toFixed(2)}%
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Selected Pair Multi-Venue Breakdown Footer */}
            {focusedPair && (
              <div className="px-2.5 py-1.5 bg-[#07090E] border-t border-[#1E2634] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[#8B95A5]">
                    {focusedPair.pionexSymbol}:
                  </span>
                  {(['binance', 'bybit', 'okx'] as CcxtVenueId[]).map((v) => {
                    const q = focusedPair.venues[v];
                    return (
                      <span key={v} className="text-[#CBD5E1]">
                        {venueBadgeLabel(v)}{' '}
                        <strong className={q ? 'text-[#E6EDF3]' : 'text-[#EF4444]'}>
                          {q ? formatPrice(q.price) : 'N/A'}
                        </strong>
                      </span>
                    );
                  })}
                </div>
                <span className="text-[#8B95A5]">
                  Pionex Tiefe ${focusedPair.pionexDepthUsd.toLocaleString('en-US')} · Spread{' '}
                  {focusedPair.pionexSpreadBps.toFixed(1)} bps · Fee+Slip{' '}
                  {focusedPair.estRoundTripCostPct.toFixed(2)}%
                </span>
              </div>
            )}
          </div>

          {/* RIGHT: LOOP 1 POLARIZED NEWS DEBATE (<3s) */}
          <div className="xl:col-span-7 bg-[#0B0F15] border border-[#1E2634] flex flex-col min-h-[260px]">
            <div className="px-2.5 py-1.5 border-b border-[#1E2634] bg-[#0C1118] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#00E5FF]">
                  Loop 1: Polarisierte News-Debatte
                </span>
                {activeDebate && (
                  <span className="text-[10px] font-mono tabular-nums text-[#8B95A5]">
                    {activeDebate.timeFormatted} · {activeDebate.trigger} ·{' '}
                    <strong
                      className={
                        activeDebate.totalLatencyMs <= 3000
                          ? 'text-[#34D399]'
                          : 'text-[#FBBF24]'
                      }
                    >
                      {activeDebate.totalLatencyMs}ms
                    </strong>
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customHeadline}
                  onChange={(e) => setCustomHeadline(e.target.value)}
                  placeholder="Optional: Eigene News-Headline testen…"
                  className="w-48 sm:w-56 px-2 py-0.5 text-[10px] font-mono bg-[#07090E] border border-[#1E2634] text-[#E6EDF3] placeholder:text-[#5C6675] focus:outline-none focus:border-[#00E5FF]"
                />
                {activeDebate && (
                  <button
                    type="button"
                    onClick={() => onSpeakDebate(activeDebate)}
                    className="px-2 py-0.5 text-[10px] font-mono font-bold uppercase bg-[#121A26] border border-[#00E5FF]/50 text-[#00E5FF] hover:bg-[#172334] flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="w-3 h-3" />
                    <span>VORLESEN</span>
                  </button>
                )}
              </div>
            </div>

            {!activeDebate ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2">
                <p className="text-[11px] font-mono text-[#8B95A5] max-w-md">
                  Noch keine News-Debatte ausgeführt. Sobald eine Eilmeldung eintrifft oder
                  du „DEBATTE STARTEN“ klickst, debattieren Agent_Bull und Agent_Bear
                  parallel in unter 3 Sekunden vor Agent_Judge.
                </p>
              </div>
            ) : (
              <div className="p-2.5 space-y-2 flex-1 flex flex-col justify-between">
                {/* Headline & Context Strip */}
                <div className="px-2.5 py-1.5 bg-[#07090E] border border-[#1E2634] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                  <div className="min-w-0 flex-1">
                    <span className="text-[#00E5FF] font-bold mr-1.5">
                      {activeDebate.symbol}
                    </span>
                    <span className="text-[#8B95A5] mr-1.5">
                      [{activeDebate.newsSource} · vor {activeDebate.newsAgeSec}s]
                    </span>
                    <span className="text-[#E6EDF3]">{activeDebate.headline}</span>
                  </div>
                  <div className="text-[#8B95A5] tabular-nums shrink-0">
                    PX {formatPrice(activeDebate.marketSnapshot.price)} · CCXT Spread{' '}
                    {activeDebate.marketSnapshot.ccxtSpreadBps.toFixed(1)} bps
                  </div>
                </div>

                {/* 3-Column Polarized Debate Deck: Bull | Judge | Bear */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {/* AGENT_BULL */}
                  <div className="p-2 bg-[#07090E] border border-[#10B981]/35 flex flex-col justify-between gap-1.5">
                    <div>
                      <div className="flex items-center justify-between gap-1 pb-1 border-b border-[#161D28]">
                        <span className="text-[10px] font-bold uppercase text-[#34D399] flex items-center gap-1">
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          Agent_Bull (Katalysator)
                        </span>
                        <span className="text-[10px] font-mono tabular-nums font-bold text-[#34D399]">
                          {activeDebate.bull.catalystStrength}/10 ·{' '}
                          {activeDebate.bull.suggestedDirection}
                        </span>
                      </div>
                      <ul className="mt-1.5 space-y-1 text-[10px] text-[#CBD5E1] leading-snug">
                        {activeDebate.bull.thesis.map((line, i) => (
                          <li key={i} className="flex items-start gap-1">
                            <span className="text-[#34D399] shrink-0">•</span>
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="text-[9px] font-mono tabular-nums text-[#8B95A5] pt-1 border-t border-[#161D28] flex justify-between">
                      <span>{activeDebate.bull.generatedBy.toUpperCase()}</span>
                      <span>{activeDebate.bull.latencyMs}ms</span>
                    </div>
                  </div>

                  {/* AGENT_JUDGE */}
                  <div className="p-2 bg-[#0C1118] border border-[#00E5FF]/50 flex flex-col justify-between gap-1.5">
                    <div>
                      <div className="flex items-center justify-between gap-1 pb-1 border-b border-[#1E2634]">
                        <span className="text-[10px] font-bold uppercase text-[#00E5FF]">
                          Agent_Judge (Richter)
                        </span>
                        <span className="text-[10px] font-mono tabular-nums text-[#E6EDF3]">
                          Konf. {Math.round(activeDebate.judge.confidence * 100)}%
                        </span>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span
                          className={`text-[12px] font-mono font-bold ${
                            activeDebate.judge.decision === 'EXECUTE_LONG'
                              ? 'text-[#34D399]'
                              : activeDebate.judge.decision === 'EXECUTE_SHORT'
                              ? 'text-[#F87171]'
                              : 'text-[#FBBF24]'
                          }`}
                        >
                          {activeDebate.judge.decision}
                        </span>
                        <span className="text-[10px] font-mono text-[#CBD5E1]">
                          Venue: <strong>{activeDebate.judge.target_exchange}</strong>
                        </span>
                      </div>

                      <p className="mt-1 text-[10px] text-[#E6EDF3] leading-snug">
                        {activeDebate.judge.reasoning_summary}
                      </p>

                      {activeDebate.judge.decisionMetrics && (() => {
                        const dm = activeDebate.judge.decisionMetrics;
                        const pLong = Math.round((dm.actionProbabilities.execute_long ?? 0) * 100);
                        const pShort = Math.round((dm.actionProbabilities.execute_short ?? 0) * 100);
                        const pFlat = Math.round((dm.actionProbabilities.no_trade ?? 0) * 100);
                        return (
                          <div className="mt-1.5 p-1.5 bg-[#07090E] border border-[#00E5FF]/25 text-[9px] font-mono tabular-nums space-y-1">
                            <div className="flex items-center justify-between text-[#94A3B8]">
                              <span>Entry P(Ja)</span>
                              <span className="text-[#E6EDF3] font-bold">
                                {Math.round(dm.entryProbability * 100)}%
                              </span>
                            </div>
                            <div className="flex h-1.5 w-full overflow-hidden bg-[#131924]">
                              <div
                                className="bg-[#10B981]"
                                style={{ width: `${pLong}%` }}
                                title={`LONG ${pLong}%`}
                              />
                              <div
                                className="bg-[#EF4444]"
                                style={{ width: `${pShort}%` }}
                                title={`SHORT ${pShort}%`}
                              />
                              <div
                                className="bg-[#64748B]"
                                style={{ width: `${pFlat}%` }}
                                title={`NO_TRADE ${pFlat}%`}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[8px]">
                              <span className="text-[#34D399]">L {pLong}%</span>
                              <span className="text-[#F87171]">S {pShort}%</span>
                              <span className="text-[#94A3B8]">NT {pFlat}%</span>
                            </div>
                            <div className="flex items-center justify-between text-[#94A3B8] pt-0.5 border-t border-[#161D28]">
                              <span>Qualität</span>
                              <span className="text-[#00E5FF] font-semibold">
                                {dm.setupQualityScore}/{dm.setupQualityMax} ({dm.setupQualityLabel})
                              </span>
                            </div>
                          </div>
                        );
                      })()}

                      {activeDebate.tradeSetup && (
                        <div className="mt-1.5 p-1.5 bg-[#07090E] border border-[#1E2634] text-[9px] font-mono tabular-nums grid grid-cols-2 gap-x-2 gap-y-0.5">
                          <span className="text-[#8B95A5]">
                            Entry: <strong className="text-[#E6EDF3]">{activeDebate.tradeSetup.entryStr}</strong>
                          </span>
                          <span className="text-[#8B95A5]">
                            R:R: <strong className="text-[#00E5FF]">{activeDebate.tradeSetup.riskRewardStr}</strong>
                          </span>
                          <span className="text-[#8B95A5]">
                            SL: <strong className="text-[#F87171]">{activeDebate.tradeSetup.stopLossStr}</strong>
                          </span>
                          <span className="text-[#8B95A5]">
                            TP: <strong className="text-[#34D399]">{activeDebate.tradeSetup.takeProfitStr}</strong>
                          </span>
                        </div>
                      )}

                      {activeDebate.appliedLesson && (
                        <div className="mt-1 text-[9px] font-mono text-[#FBBF24]">
                          Lesson genutzt: {activeDebate.appliedLesson.title}
                        </div>
                      )}

                      {activeDebate.executionRecord && (
                        <div
                          className={`mt-1.5 px-1.5 py-1 border text-[9px] font-mono tabular-nums ${
                            activeDebate.executionRecord.status === 'EXECUTED'
                              ? 'bg-[#0C221A] border-[#10B981]/50 text-[#34D399]'
                              : 'bg-[#171209] border-[#F59E0B]/40 text-[#FBBF24]'
                          }`}
                        >
                          {activeDebate.executionRecord.status} ·{' '}
                          {activeDebate.executionRecord.reason}
                        </div>
                      )}
                    </div>

                    <div className="text-[9px] font-mono tabular-nums text-[#8B95A5] pt-1 border-t border-[#161D28] flex justify-between">
                      <span className={activeDebate.judge.generatedBy === 'gemini-decision-2' ? 'text-[#00E5FF]' : ''}>
                        {activeDebate.judge.generatedBy.toUpperCase()}
                        {activeDebate.judge.decisionMetrics ? ' · 0 Tok' : ''}
                      </span>
                      <span>{activeDebate.judge.latencyMs}ms</span>
                    </div>
                  </div>

                  {/* AGENT_BEAR */}
                  <div className="p-2 bg-[#07090E] border border-[#EF4444]/35 flex flex-col justify-between gap-1.5">
                    <div>
                      <div className="flex items-center justify-between gap-1 pb-1 border-b border-[#161D28]">
                        <span className="text-[10px] font-bold uppercase text-[#F87171] flex items-center gap-1">
                          <ArrowDownRight className="w-3.5 h-3.5" />
                          Agent_Bear (Skeptiker)
                        </span>
                        <span className="text-[10px] font-mono tabular-nums font-bold text-[#F87171]">
                          Risiko {activeDebate.bear.riskScore}/10 ·{' '}
                          {activeDebate.bear.vetoRecommendation ? 'VETO' : 'KEIN VETO'}
                        </span>
                      </div>
                      <ul className="mt-1.5 space-y-1 text-[10px] text-[#CBD5E1] leading-snug">
                        {activeDebate.bear.counterThesis.map((line, i) => (
                          <li key={i} className="flex items-start gap-1">
                            <span className="text-[#F87171] shrink-0">•</span>
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="text-[9px] font-mono tabular-nums text-[#8B95A5] pt-1 border-t border-[#161D28] flex justify-between">
                      <span>{activeDebate.bear.generatedBy.toUpperCase()}</span>
                      <span>{activeDebate.bear.latencyMs}ms</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* LOWER SECTION: LESSONS LEARNED, HINDSIGHT AUDITS, PAPER EXECUTIONS, DEBATE HISTORY */}
        <div className="bg-[#0B0F15] border border-[#1E2634]">
          <div className="px-2.5 border-b border-[#1E2634] bg-[#0C1118] flex items-center gap-1 overflow-x-auto">
            <button
              type="button"
              onClick={() => setLowerTab('LESSONS')}
              className={`px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 flex items-center gap-1 ${
                lowerTab === 'LESSONS'
                  ? 'border-[#10B981] text-[#34D399]'
                  : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <Zap className="w-3 h-3" />
              <span>
                Lessons Learned &amp; Fast-Track ({state.lessons.length} · {armedCount} Armed)
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLowerTab('AUDITS')}
              className={`px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 flex items-center gap-1 ${
                lowerTab === 'AUDITS'
                  ? 'border-[#F59E0B] text-[#FBBF24]'
                  : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <Brain className="w-3 h-3" />
              <span>
                Loop 2 Hindsight Audits ({state.missedOpportunities.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setLowerTab('EXECUTIONS')}
              className={`px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 flex items-center gap-1 ${
                lowerTab === 'EXECUTIONS'
                  ? 'border-[#00E5FF] text-[#00E5FF]'
                  : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>Paper-Book Ledger ({state.executions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setLowerTab('HISTORY')}
              className={`px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-b-2 whitespace-nowrap shrink-0 flex items-center gap-1 ${
                lowerTab === 'HISTORY'
                  ? 'border-[#60A5FA] text-[#60A5FA]'
                  : 'border-transparent text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              <History className="w-3 h-3" />
              <span>Debatten-Archiv ({state.debateHistory.length})</span>
            </button>
          </div>

          <div className="p-2.5 max-h-[260px] overflow-y-auto">
            {lowerTab === 'LESSONS' && (
              <div className="space-y-2">
                {state.lessons.length === 0 ? (
                  <p className="text-[11px] font-mono text-[#8B95A5] py-4 text-center">
                    Noch keine Lessons gespeichert. Sobald Loop 2 ein verpasstes Lead-Lag
                    Ereignis erkennt (oder du „HINDSIGHT-AUDIT“ klickst), speichert Agent_Hindsight
                    neue Regeln automatisch hier (Standard: Disarmed).
                  </p>
                ) : (
                  state.lessons.map((rule: AgentLessonRule) => (
                    <div
                      key={rule.id}
                      className={`p-2 bg-[#07090E] border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        rule.armed ? 'border-[#10B981]/60' : 'border-[#1E2634]'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap text-[10px] font-mono">
                          <span className="font-bold text-[#E6EDF3]">{rule.title}</span>
                          <span className="text-[#8B95A5]">
                            · {rule.category} · {rule.symbolFilter || 'ALLE'} · Venue:{' '}
                            {rule.preferredVenue}
                          </span>
                          {rule.bypassRecommended ? (
                            <span className="text-[#34D399] font-bold">
                              · Bypass empfohlen
                            </span>
                          ) : (
                            <span className="text-[#F87171] font-bold">
                              · Gebühren-Schutz
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#CBD5E1]">{rule.ruleText}</p>
                        <div className="text-[9px] font-mono tabular-nums text-[#8B95A5]">
                          Trigger: CCXT ≥ {rule.minCcxtMovePct}% in {rule.windowSec}s · Pionex ≤{' '}
                          {rule.maxPionexLagPct}% · Net Edge ≥ {rule.minNetEdgeAfterFeesPct}% · Hits:{' '}
                          {rule.hitCount} (Ø {rule.avgNetEdgePct.toFixed(2)}%)
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleRuleArmed(rule.id, !rule.armed)}
                          className={`px-2.5 py-1 text-[10px] font-mono font-bold uppercase border whitespace-nowrap ${
                            rule.armed
                              ? 'bg-[#0C221A] border-[#10B981] text-[#34D399]'
                              : 'bg-[#0C1118] border-[#2B3544] text-[#8B95A5] hover:text-[#E6EDF3]'
                          }`}
                        >
                          {rule.armed ? 'ARMED (FAST-TRACK)' : 'DISARMED (ARM)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRule(rule.id)}
                          className="p-1 bg-[#0C1118] border border-[#1E2634] text-[#8B95A5] hover:text-[#F87171]"
                          title="Regel löschen"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {lowerTab === 'AUDITS' && (
              <div className="space-y-2">
                {state.missedOpportunities.length === 0 ? (
                  <p className="text-[11px] font-mono text-[#8B95A5] py-4 text-center">
                    Noch keine MISSED_OPPORTUNITY Audits aufgezeichnet. Der deterministische
                    CCXT-vs-Pionex Watcher weckt Agent_Hindsight automatisch bei einem Lead-Lag Spike.
                  </p>
                ) : (
                  state.missedOpportunities.map((a) => (
                    <div
                      key={a.id}
                      className="p-2 bg-[#07090E] border border-[#1E2634] space-y-1 text-[10px] font-mono"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                        <div className="flex items-center gap-2">
                          <span className="text-[#8B95A5]">{a.timeFormatted}</span>
                          <strong className="text-[#00E5FF]">
                            {a.symbol} ({a.marketType})
                          </strong>
                          <span className="text-[#CBD5E1]">
                            {a.ccxtVenue.toUpperCase()} {a.ccxtSpikePct > 0 ? '+' : ''}
                            {a.ccxtSpikePct.toFixed(2)}% vs. Pionex{' '}
                            {a.pionexFollowPct > 0 ? '+' : ''}
                            {a.pionexFollowPct.toFixed(2)}% (Δt {a.lagSec}s)
                          </span>
                        </div>
                        <span
                          className={`font-bold ${
                            a.was_profitable_opportunity ? 'text-[#34D399]' : 'text-[#F87171]'
                          }`}
                        >
                          {a.was_profitable_opportunity ? 'PROFITABEL' : 'GEBÜHREN-FALLE'} · Net{' '}
                          {a.net_edge_percent > 0 ? '+' : ''}
                          {a.net_edge_percent.toFixed(2)}%
                        </span>
                      </div>
                      <div className="text-[#CBD5E1] font-sans text-[11px]">
                        <span className="text-[#8B95A5] font-mono">Ursache:</span>{' '}
                        {a.root_cause_of_miss}
                      </div>
                      <div className="text-[#FBBF24] text-[10px]">
                        Regel: {a.new_rule_for_memory}
                      </div>
                      <div className="text-[#8B95A5] text-[9px] tabular-nums">
                        Spread {a.spreadBps.toFixed(1)} bps · 2x Fee {a.takerFeeRoundTripPct.toFixed(2)}% + Slippage{' '}
                        {a.slippageEstPct.toFixed(2)}% · Tiefe ${a.depthUsd.toLocaleString('en-US')} · News:{' '}
                        {a.newsContext}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {lowerTab === 'EXECUTIONS' && (
              <div className="space-y-1.5">
                {state.executions.length === 0 ? (
                  <p className="text-[11px] font-mono text-[#8B95A5] py-4 text-center">
                    Noch keine Paper-Book Executions aus Loop 1 oder Loop 2 Fast-Track.
                  </p>
                ) : (
                  state.executions.map((ex) => (
                    <div
                      key={ex.id}
                      className="p-2 bg-[#07090E] border border-[#1E2634] flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums"
                    >
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[#8B95A5]">{ex.timeFormatted}</span>
                        <span className="text-[#00E5FF] font-bold">{ex.sourceLoop}</span>
                        <span
                          className={`font-bold ${
                            ex.direction === 'LONG' ? 'text-[#34D399]' : 'text-[#F87171]'
                          }`}
                        >
                          {ex.direction} {ex.symbol}
                        </span>
                        <span className="text-[#CBD5E1]">
                          @ {formatPrice(ex.price)} · Venue {ex.targetExchange}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[#8B95A5]">
                          Vol {ex.vol} · Cost ${ex.costUsd.toFixed(2)} · Fee ${ex.feeUsd.toFixed(2)} + Slip $
                          {ex.slippageUsd.toFixed(2)}
                        </span>
                        <span
                          className={`font-bold ${
                            ex.status === 'EXECUTED'
                              ? 'text-[#34D399]'
                              : ex.status === 'SKIPPED'
                              ? 'text-[#FBBF24]'
                              : 'text-[#F87171]'
                          }`}
                        >
                          {ex.status}
                        </span>
                      </div>
                      <div className="w-full text-[9px] text-[#8B95A5]">{ex.reason}</div>
                    </div>
                  ))
                )}
              </div>
            )}

            {lowerTab === 'HISTORY' && (
              <div className="space-y-1.5">
                {state.debateHistory.length === 0 ? (
                  <p className="text-[11px] font-mono text-[#8B95A5] py-4 text-center">
                    Noch keine vergangenen News-Debatten protokolliert.
                  </p>
                ) : (
                  state.debateHistory.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setSelectedDebateId(d.id)}
                      className={`w-full text-left p-2 border flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono tabular-nums ${
                        activeDebate?.id === d.id
                          ? 'bg-[#111B29] border-[#00E5FF]'
                          : 'bg-[#07090E] border-[#1E2634] hover:border-[#2E3A4D]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Clock className="w-3 h-3 text-[#8B95A5] shrink-0" />
                        <span className="text-[#8B95A5]">{d.timeFormatted}</span>
                        <strong className="text-[#00E5FF]">{d.symbol}</strong>
                        <span className="text-[#E6EDF3] truncate max-w-[360px]">
                          {d.headline}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[#8B95A5]">
                          Bulle {d.bull.catalystStrength}/10 vs Bär {d.bear.riskScore}/10
                        </span>
                        <span
                          className={`font-bold ${
                            d.judge.decision === 'EXECUTE_LONG'
                              ? 'text-[#34D399]'
                              : d.judge.decision === 'EXECUTE_SHORT'
                              ? 'text-[#F87171]'
                              : 'text-[#FBBF24]'
                          }`}
                        >
                          {d.judge.decision} ({Math.round(d.judge.confidence * 100)}%)
                        </span>
                        <span className="text-[#8B95A5]">{d.totalLatencyMs}ms</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
