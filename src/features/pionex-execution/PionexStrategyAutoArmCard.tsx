import React, { useState } from 'react';
import { Bot, Zap } from 'lucide-react';
import type { PineLiveSession, StrategyDefinition } from '../../types/terminal';
import type {
  PionexExecutionStatus,
  PionexMarketType,
  PionexStrategyAutoMode,
} from '../../types/pionexExecution';
import { configurePionexStrategyAutoArm } from './pionexExecutionClient';

interface PionexStrategyAutoArmCardProps {
  activeStrategy: StrategyDefinition;
  pineLive: PineLiveSession | null;
  ownerToken: string | null;
  status: PionexExecutionStatus | null;
  onStatusChange: (next: PionexExecutionStatus) => void;
  onNotice: (msg: string) => void;
  onError: (msg: string) => void;
}

export const PionexStrategyAutoArmCard: React.FC<PionexStrategyAutoArmCardProps> = ({
  activeStrategy,
  pineLive,
  ownerToken,
  status,
  onStatusChange,
  onNotice,
  onError,
}) => {
  const [autoMode, setAutoMode] = useState<PionexStrategyAutoMode>('DRY_RUN');
  const [autoMarket, setAutoMarket] = useState<PionexMarketType>('SPOT');
  const [autoNotional, setAutoNotional] = useState<number>(25);
  const [autoMaxPerHour, setAutoMaxPerHour] = useState<number>(6);
  const [autoCooldownSec, setAutoCooldownSec] = useState<number>(30);
  const [ackAutoRisk, setAckAutoRisk] = useState(false);
  const [armBusy, setArmBusy] = useState(false);

  const isLiveArmed = status?.safetyMode === 'LIVE_ARMED';
  const autoCfg = status?.strategyAutoArm;
  const isCurrentStrategyArmed =
    Boolean(autoCfg?.enabled) && autoCfg?.strategyId === activeStrategy.id;

  const handleToggleStrategyAutoArm = async (enable: boolean) => {
    if (!ownerToken) return;
    setArmBusy(true);
    try {
      const next = await configurePionexStrategyAutoArm(ownerToken, {
        enabled: enable,
        mode: autoMode,
        strategyId: activeStrategy.id,
        strategyName: activeStrategy.name,
        symbol: activeStrategy.symbol,
        marketType: autoMarket,
        orderNotionalUsd: autoNotional,
        maxOrdersPerHour: autoMaxPerHour,
        cooldownSec: autoCooldownSec,
        acknowledgeAutonomousRisk: ackAutoRisk,
      });
      onStatusChange(next);
      onNotice(
        enable
          ? `Strategie "${activeStrategy.name}" für autonome Pionex-Orders (${autoMode}) gearmt.`
          : 'Autonome Strategie-Ausführung deaktiviert.'
      );
    } catch (err: any) {
      onError(err?.message || 'Strategie-Auto-Arming fehlgeschlagen.');
    } finally {
      setArmBusy(false);
    }
  };

  return (
    <div className="bg-[#07090E] border border-[#1B2230] p-2.5 space-y-2">
      <div className="flex items-center justify-between border-b border-[#1B2230] pb-1">
        <span className="text-[10px] font-bold text-[#E6EDF3] uppercase flex items-center gap-1">
          <Bot className="w-3.5 h-3.5 text-[#00E5FF]" />
          AUTONOME STRATEGIE-EXECUTION
        </span>
        <span
          className={`text-[10px] font-bold ${
            autoCfg?.enabled
              ? autoCfg.mode === 'LIVE_AUTO'
                ? 'text-[#F23645]'
                : 'text-[#F59E0B]'
              : 'text-[#8B95A5]'
          }`}
        >
          {autoCfg?.enabled ? `${autoCfg.mode} AKTIV` : 'DEAKTIVIERT'}
        </span>
      </div>

      <div className="bg-[#0C1017] border border-[#1B2230] p-2 text-[10px] space-y-1">
        <div className="flex justify-between">
          <span className="text-[#8B95A5]">Aktive Strategie:</span>
          <span className="font-bold text-white truncate max-w-[160px]">{activeStrategy.name}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-[#8B95A5]">Strategie-Live-Runner:</span>
          <span className={pineLive?.running ? 'text-[#089981] font-bold' : 'text-[#F59E0B]'}>
            {pineLive?.running ? 'LÄUFT (Closed-Candle Signale)' : 'GESTOPPT (Bitte Live starten)'}
          </span>
        </div>
        {autoCfg?.enabled && (
          <div className="flex justify-between border-t border-[#1B2230] pt-1 text-[#00E5FF]">
            <span>
              Gearmt: {autoCfg.strategyName} ({autoCfg.symbol})
            </span>
            <span>
              {autoCfg.ordersFiredLastHour}/{autoCfg.maxOrdersPerHour} /h
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <div>
          <span className="text-[9px] text-[#8B95A5] block">Auto-Modus</span>
          <select
            value={autoMode}
            onChange={(e) => setAutoMode(e.target.value as PionexStrategyAutoMode)}
            className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-[10px] text-white"
          >
            <option value="DRY_RUN">DRY_RUN (Signal-Test)</option>
            <option value="LIVE_AUTO">LIVE_AUTO (Echte Orders)</option>
          </select>
        </div>
        <div>
          <span className="text-[9px] text-[#8B95A5] block">Markt</span>
          <select
            value={autoMarket}
            onChange={(e) => setAutoMarket(e.target.value as PionexMarketType)}
            className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-[10px] text-white"
          >
            <option value="SPOT">SPOT</option>
            <option value="PERP">PERP (Futures)</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <div>
          <span className="text-[9px] text-[#8B95A5] block">USDT / Signal</span>
          <input
            type="number"
            min={5}
            max={status?.maxOrderNotionalUsd ?? 50}
            step={5}
            value={autoNotional}
            onChange={(e) => setAutoNotional(Number(e.target.value))}
            className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-[10px] text-[#00E5FF] font-bold"
          />
        </div>
        <div>
          <span className="text-[9px] text-[#8B95A5] block">Max / Std</span>
          <input
            type="number"
            min={1}
            max={30}
            value={autoMaxPerHour}
            onChange={(e) => setAutoMaxPerHour(Number(e.target.value))}
            className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-[10px] text-white"
          />
        </div>
        <div>
          <span className="text-[9px] text-[#8B95A5] block">Cooldown (s)</span>
          <input
            type="number"
            min={5}
            max={3600}
            value={autoCooldownSec}
            onChange={(e) => setAutoCooldownSec(Number(e.target.value))}
            className="w-full bg-[#0C1017] border border-[#1B2230] px-1.5 py-1 text-[10px] text-white"
          />
        </div>
      </div>

      {autoMode === 'LIVE_AUTO' && (
        <label className="flex items-start gap-1.5 text-[9px] text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-1.5">
          <input
            type="checkbox"
            checked={ackAutoRisk}
            onChange={(e) => setAckAutoRisk(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            Ich bestätige, dass abgeschlossene Kerzensignale dieser Strategie autonom echte Pionex-Orders bis ${autoNotional} USDT auslösen.
          </span>
        </label>
      )}

      <div className="flex items-center gap-1.5 pt-0.5">
        {!isCurrentStrategyArmed ? (
          <button
            type="button"
            disabled={
              !ownerToken ||
              armBusy ||
              (autoMode === 'LIVE_AUTO' && (!isLiveArmed || !ackAutoRisk))
            }
            onClick={() => handleToggleStrategyAutoArm(true)}
            className="flex-1 py-1.5 bg-[#00E5FF] text-[#07090E] font-bold uppercase text-[10px] flex items-center justify-center gap-1 disabled:opacity-35"
          >
            <Zap className="w-3 h-3" />
            <span>Strategie für {autoMode} armen</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={!ownerToken || armBusy}
            onClick={() => handleToggleStrategyAutoArm(false)}
            className="flex-1 py-1.5 bg-[#F23645] text-white font-bold uppercase text-[10px]"
          >
            Strategie-Auto-Arming stoppen
          </button>
        )}
      </div>
    </div>
  );
};
