import React from 'react';
import { Activity, Cpu, Radio, Shield, ShieldAlert } from 'lucide-react';
import { PropFirmArenaPage } from './PropFirmArenaPage';
import {
  BacktestResult,
  DataSourceQuality,
  StrategyDefinition,
} from '../types/terminal';

export interface PropFirmStudioWindowProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenBacktest: () => void;
  onOpenOptimizer: () => void;
  onOpenStream: () => void;
  backtestResult: BacktestResult | null;
  activeStrategy?: StrategyDefinition | null;
  savedStrategies?: StrategyDefinition[];
  activeSymbol: string;
  activeTimeframe: string;
  dataSource?: DataSourceQuality;
  isSynthetic?: boolean;
  onVoiceBriefing: (
    firmName: string,
    challengeName: string,
    passPct: number,
    optimalRiskPct: number,
    expectedEvUsd: number
  ) => void;
}

/**
 * Dedicated fullscreen workspace shell for the Prop Firm Arena.
 *
 * This is a thin mount only: it renders the existing `PropFirmArenaPage`
 * unchanged (same props, same voice briefing). No simulation, paper-lock or
 * execution logic lives here — the Prop Firm page stays the paper challenge
 * surface it always was.
 */
export const PropFirmStudioWindow: React.FC<PropFirmStudioWindowProps> = ({
  isOpen,
  onClose,
  onOpenBacktest,
  onOpenOptimizer,
  onOpenStream,
  backtestResult,
  activeStrategy = null,
  savedStrategies = [],
  activeSymbol,
  activeTimeframe,
  dataSource,
  isSynthetic = false,
  onVoiceBriefing,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-40 bg-[#07090E] text-[#E6EDF3] flex flex-col select-none">
      {/* Top Studio Header Bar */}
      <header className="h-11 bg-[#0C1017] border-b border-[#1B2230] px-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <Shield className="w-4 h-4 text-[#F59E0B]" />
            <span className="text-xs font-bold tracking-wider uppercase text-[#E6EDF3]">
              PROP FIRM STUDIO
            </span>
          </div>
          <span className="text-[#263042]">|</span>
          <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono text-[#8B95A5] truncate">
            <span className="text-[#F59E0B] font-bold">PROP FIRM ARENA</span>
            <span>·</span>
            <span>{activeStrategy?.name || 'No Strategy'}</span>
            <span>·</span>
            <span>{activeSymbol}</span>
            <span>·</span>
            <span>{activeTimeframe}</span>
            <span>·</span>
            <span
              className={`px-1.5 py-0.5 border text-[9px] font-bold uppercase ${
                isSynthetic || dataSource === 'SYNTHETIC'
                  ? 'border-[#F23645] bg-[#F23645]/20 text-[#F23645]'
                  : dataSource === 'FALLBACK'
                  ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                  : 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
              }`}
            >
              {isSynthetic ? 'SYNTHETIC' : dataSource || 'LIVE'}
            </span>
            <span
              className="px-1.5 py-0.5 border border-[#089981]/60 bg-[#089981]/15 text-[#089981] text-[9px] font-bold uppercase flex items-center gap-1"
              title="Prop Firm läuft ausschließlich als Paper-Simulator ohne Live-Order-Pfad"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>PAPER LOCK</span>
            </span>
          </div>
        </div>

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
            onClick={onOpenBacktest}
            className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#8B95A5] hover:text-[#089981] transition-colors"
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
          <button
            type="button"
            className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 bg-[#F59E0B]/20 text-[#F59E0B]"
          >
            <Shield className="w-3 h-3 shrink-0" />
            <span>PROP-FIRM</span>
          </button>
          <button
            type="button"
            onClick={onOpenStream}
            title="Fullscreen Live-Stream-Ansicht öffnen"
            className="px-2 sm:px-2.5 py-0.5 uppercase font-bold flex items-center gap-1 whitespace-nowrap shrink-0 text-[#F23645]/85 hover:text-[#F23645] hover:bg-[#F23645]/10 transition-colors"
          >
            <Radio className="w-3 h-3 shrink-0" />
            <span>STREAM</span>
          </button>
        </nav>
      </header>

      {/* Prop Firm Arena (unchanged page, unchanged props) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <PropFirmArenaPage
          backtestResult={backtestResult}
          activeStrategy={activeStrategy}
          savedStrategies={savedStrategies}
          activeSymbol={activeSymbol}
          activeTimeframe={activeTimeframe}
          dataSource={dataSource}
          isSynthetic={isSynthetic}
          onVoiceBriefing={onVoiceBriefing}
        />
      </div>
    </div>
  );
};
