import React, { useEffect, useState } from 'react';
import { executeBacktestJob } from '../services/terminalClient';
import type { LossLimits } from '../engine/propLimitCheck';
import type { PineInputValue, PineRunInfo, StrategyDefinition } from '../types/terminal';
import { PineInputField } from './PineControls';
import { PineOptimizerPanel } from './PineOptimizerPanel';

interface PropBotSetupProps {
  /** The strategy as it would start, with its current inputs. */
  bot: StrategyDefinition;
  /** Result of the last backtest of this very script, if there is one. */
  pine: PineRunInfo | undefined;
  limits: LossLimits;
  onChangeInputs: (inputs: Record<string, PineInputValue>) => void;
}

/** Inputs and optimizer of the strategy that is about to enter a challenge. */
export const PropBotSetup: React.FC<PropBotSetupProps> = ({ bot, pine, limits, onChangeInputs }) => {
  const [loaded, setLoaded] = useState<{ source: string; pine: PineRunInfo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const source = bot.pineSource || '';
  const info = pine || (loaded?.source === source ? loaded.pine : undefined);
  const needsRun = Boolean(source) && !info;

  // The script only tells its inputs when it runs
  useEffect(() => {
    if (!needsRun) return;
    const controller = new AbortController();
    setError(null);
    executeBacktestJob(bot, controller.signal).then(
      (result) => {
        if (result.pine) setLoaded({ source, pine: result.pine });
        else setError('Die Eingaben des Skripts sind nicht bekannt.');
      },
      (err) => !controller.signal.aborted && setError(err.message)
    );
    return () => controller.abort();
    // Only a different script or market needs another run
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsRun, source, bot.symbol, bot.timeframe]);

  if (!source) {
    return (
      <div className="text-[11px] font-mono text-[#8B95A5]">
        Eingebaute Strategie: Die Parameter stellst du im Terminal ein, optimieren kannst du sie im Optimizer-Lab. Beim Start gelten die aktuellen Werte.
      </div>
    );
  }
  if (!info) {
    return (
      <div className={`text-[11px] font-mono ${error ? 'text-[#F23645]' : 'text-[#8B95A5]'}`}>
        {error || 'Eingaben des Skripts werden gelesen …'}
      </div>
    );
  }

  return (
    <div className="space-y-2" data-testid="prop-bot-setup">
      {info.kind === 'indicator' && (
        <div className="text-[11px] font-mono text-[#F59E0B]">
          Dieses Skript ist ein Indikator und handelt nicht. Für eine Challenge braucht es strategy().
        </div>
      )}
      <div className="px-2 py-1.5 border border-[#263042] bg-[#07090E] max-h-40 overflow-y-auto flex flex-wrap gap-x-3 gap-y-1">
        {info.inputs.length === 0 && <span className="text-[10px] font-mono text-[#8B95A5]">Dieses Skript hat keine Eingaben.</span>}
        {info.inputs.map((meta) => (
          <label key={meta.id} className="flex items-center gap-1 text-[10px] font-mono text-[#8B95A5]">
            <span>{meta.title}</span>
            <PineInputField
              meta={meta}
              value={bot.pineInputs?.[meta.id] ?? meta.defval}
              disabled={false}
              onChange={(value) => onChangeInputs({ ...bot.pineInputs, [meta.id]: value })}
            />
          </label>
        ))}
      </div>
      <PineOptimizerPanel
        strategy={bot}
        inputs={info.inputs}
        customCandles={undefined}
        isLive={false}
        limits={limits}
        onApply={onChangeInputs}
      />
    </div>
  );
};
