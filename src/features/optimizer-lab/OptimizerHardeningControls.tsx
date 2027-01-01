import React from 'react';
import { Lock, Unlock, RefreshCw, AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type {
  CostConfig,
  CostPresetId,
  InstrumentMarketType,
  MarketDatasetManifest,
  OptimizerParamBoundV2,
  WalkForwardMode,
} from '../../types/optimizerContracts';
import type { AutoMinTradesRecommendation } from '../../engine/optimizer/candidateModel';

export const DEEP_HISTORY_BAR_OPTIONS = [720, 2500, 5000, 10000, 15000] as const;

interface Props {
  deepLimit: number;
  onChangeDeepLimit: (limit: number) => void;
  instrumentType: InstrumentMarketType;
  onChangeInstrumentType: (type: InstrumentMarketType) => void;
  allowProxy: boolean;
  onChangeAllowProxy: (allow: boolean) => void;
  loadingDeepHistory: boolean;
  onFetchDeepHistory: () => void;
  datasetManifest: MarketDatasetManifest | null;
  deepHistoryError: string | null;
  costConfig: CostConfig;
  onChangeCostPreset: (preset: CostPresetId) => void;
  onChangeManualCost: (patch: {
    feePctPerSide?: number;
    slippageBpsPerSide?: number;
    fundingBpsPer8h?: number;
  }) => void;
  wfMode: WalkForwardMode;
  onChangeWfMode: (mode: WalkForwardMode) => void;
  minTotalTrades: number;
  minOosTrades: number;
  autoMinTrades: AutoMinTradesRecommendation;
  onChangeMinTotalTrades: (v: number) => void;
  onChangeMinOosTrades: (v: number) => void;
  onResetAutoMinTrades: () => void;
  bounds: OptimizerParamBoundV2[];
  onChangeBound: (index: number, patch: Partial<OptimizerParamBoundV2>) => void;
  onApplyCompact3DPreset: () => void;
}

function formatUtcShort(iso?: string): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').slice(0, 16) + ' UTC';
}

export const OptimizerHardeningControls: React.FC<Props> = ({
  deepLimit,
  onChangeDeepLimit,
  instrumentType,
  onChangeInstrumentType,
  allowProxy,
  onChangeAllowProxy,
  loadingDeepHistory,
  onFetchDeepHistory,
  datasetManifest,
  deepHistoryError,
  costConfig,
  onChangeCostPreset,
  onChangeManualCost,
  wfMode,
  onChangeWfMode,
  minTotalTrades,
  minOosTrades,
  autoMinTrades,
  onChangeMinTotalTrades,
  onChangeMinOosTrades,
  onResetAutoMinTrades,
  bounds,
  onChangeBound,
  onApplyCompact3DPreset,
}) => {
  const activeCount = bounds.filter((b) => !b.locked).length;

  return (
    <div className="space-y-4 border border-[#1B2230] bg-[#0C1017] p-4 text-xs text-slate-200">
      {/* 1. Deep-History & Data Provenance */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1B2230] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-100 whitespace-nowrap">Deep-History</span>
          <div className="flex items-center gap-1 bg-[#07090E] p-0.5 border border-[#1B2230]">
            {DEEP_HISTORY_BAR_OPTIONS.map((bars) => (
              <button
                key={bars}
                type="button"
                onClick={() => onChangeDeepLimit(bars)}
                className={`px-2 py-1 font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                  deepLimit === bars
                    ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {bars.toLocaleString('de-DE')}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-[#07090E] p-0.5 border border-[#1B2230]">
            {(['SPOT', 'PERP'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onChangeInstrumentType(t)}
                className={`px-2 py-1 font-mono whitespace-nowrap shrink-0 ${
                  instrumentType === t
                    ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={allowProxy}
              onChange={(e) => onChangeAllowProxy(e.target.checked)}
              className="accent-[#F59E0B]"
            />
            <span>Proxy-Ersatzserie explizit zulassen</span>
          </label>
        </div>

        <button
          type="button"
          disabled={loadingDeepHistory}
          onClick={onFetchDeepHistory}
          className="inline-flex items-center gap-1.5 border border-[#00E5FF]/40 bg-[#00E5FF]/10 px-3 py-1.5 font-medium text-[#00E5FF] hover:bg-[#00E5FF]/20 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingDeepHistory ? 'animate-spin' : ''}`} />
          <span>{loadingDeepHistory ? 'Lade Kerzen...' : 'Deep-History abrufen'}</span>
        </button>
      </div>

      {deepHistoryError && (
        <div className="flex items-start gap-2 border border-[#F23645]/40 bg-[#F23645]/10 px-3 py-2 text-[#F23645]">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{deepHistoryError}</span>
        </div>
      )}

      {datasetManifest && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-400">
          <span
            className={
              datasetManifest.qualityStatus === 'VERIFIED_EXCHANGE'
                ? 'text-[#089981] font-semibold'
                : datasetManifest.qualityStatus === 'PROXY_DATASET'
                ? 'text-[#F59E0B] font-semibold'
                : 'text-slate-200 font-semibold'
            }
          >
            {datasetManifest.qualityStatus === 'VERIFIED_EXCHANGE' && (
              <CheckCircle2 className="inline w-3.5 h-3.5 mr-1 -mt-0.5" />
            )}
            {datasetManifest.qualityStatus === 'PROXY_DATASET' && (
              <AlertTriangle className="inline w-3.5 h-3.5 mr-1 -mt-0.5" />
            )}
            {datasetManifest.qualityStatus}
          </span>
          <span>·</span>
          <span>
            {datasetManifest.provider} ({datasetManifest.venue}) / {datasetManifest.canonicalSymbol}{' '}
            [{datasetManifest.instrumentType}]
          </span>
          <span>·</span>
          <span>
            Bars: {datasetManifest.closedBarsCount.toLocaleString('de-DE')} /{' '}
            {datasetManifest.requestedBars.toLocaleString('de-DE')} abgeschlossen
          </span>
          <span>·</span>
          <span>Lücken: {datasetManifest.gaps.length}</span>
          <span>·</span>
          <span>
            {formatUtcShort(datasetManifest.startTimeUtc)} → {formatUtcShort(datasetManifest.endTimeUtc)}
          </span>
          <span>·</span>
          <span>Hash {datasetManifest.dataHash.slice(0, 10)}</span>
        </div>
      )}

      {datasetManifest?.proxyBasisNote && (
        <div className="border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-1.5 text-[11px] text-[#F59E0B]">
          Warnung (PROXY_DATASET): {datasetManifest.proxyBasisNote} Keine instrumentidentische grüne Freigabe möglich.
        </div>
      )}

      {/* 2. Cost Ledger & Walk-Forward / Min-Trades Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
        <div className="space-y-2 border-t border-[#1B2230] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">Kosten-Ledger (Notional-Basis)</span>
            <div className="flex items-center gap-1 bg-[#07090E] p-0.5 border border-[#1B2230]">
              {(
                [
                  ['CONSERVATIVE', 'Konservativ'],
                  ['STANDARD', 'Standard'],
                  ['STRATEGY', 'Strategie'],
                  ['MANUAL', 'Manuell'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onChangeCostPreset(id)}
                  className={`px-2 py-1 text-[11px] whitespace-nowrap shrink-0 ${
                    costConfig.preset === id
                      ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Gebühr % / Seite</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="5"
                value={costConfig.feePctPerSide}
                onChange={(e) => onChangeManualCost({ feePctPerSide: Number(e.target.value) })}
                className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Slippage bps / Seite</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="500"
                value={costConfig.slippageBpsPerSide}
                onChange={(e) => onChangeManualCost({ slippageBpsPerSide: Number(e.target.value) })}
                className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Funding bps / 8h</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="200"
                value={costConfig.fundingBpsPer8h}
                onChange={(e) => onChangeManualCost({ fundingBpsPer8h: Number(e.target.value) })}
                className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
              />
            </label>
          </div>
          <p className="text-[11px] text-slate-400">
            Stressannahme auf Positions-Notional (nicht Margin). Slippage einmalig im Fill-Preis; Funding periodengerecht während Haltedauer. Spot-Standard: 0 bps Funding. Hash:{' '}
            <span className="font-mono text-slate-300">{costConfig.costHash}</span>
          </p>
        </div>

        <div className="space-y-2 border-t border-[#1B2230] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-100">Walk-Forward & Mindest-Trades</span>
            <div className="flex items-center gap-1 bg-[#07090E] p-0.5 border border-[#1B2230]">
              {(['ROLLING', 'ANCHORED'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeWfMode(m)}
                  className={`px-2 py-1 text-[11px] whitespace-nowrap shrink-0 ${
                    wfMode === m
                      ? 'bg-[#00E5FF]/15 text-[#00E5FF]'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m === 'ROLLING' ? 'Rolling' : 'Anchored'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums items-end">
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Min. Gesamt-Trades</span>
              <input
                type="number"
                min="1"
                max="500"
                value={minTotalTrades}
                onChange={(e) => onChangeMinTotalTrades(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] text-slate-400">Min. Trades / OOS</span>
              <input
                type="number"
                min="1"
                max="200"
                value={minOosTrades}
                onChange={(e) => onChangeMinOosTrades(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-full border border-[#1B2230] bg-[#07090E] px-2 py-1 text-slate-100"
              />
            </label>
            <button
              type="button"
              onClick={onResetAutoMinTrades}
              className="border border-[#1B2230] bg-[#07090E] px-2 py-1 text-[11px] font-sans text-slate-200 hover:border-[#00E5FF]/40 hover:text-[#00E5FF] whitespace-nowrap"
            >
              Auto-Vorschlag ({autoMinTrades.minTotalTrades}/{autoMinTrades.minOosTrades})
            </button>
          </div>
          <p className={`text-[11px] ${autoMinTrades.feasibleDataLength ? 'text-slate-400' : 'text-[#F59E0B]'}`}>
            {autoMinTrades.note}
          </p>
        </div>
      </div>

      {/* 3. Parameter Space & Individual Locks */}
      <div className="space-y-2 border-t border-[#1B2230] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-100">
            Parameter-Suchraum & Einzel-Locks ({activeCount} von {bounds.length} Dimensionen aktiv)
          </span>
          <button
            type="button"
            onClick={onApplyCompact3DPreset}
            className="border border-[#1B2230] bg-[#07090E] px-2.5 py-1 text-[11px] text-slate-200 hover:border-[#00E5FF]/40 hover:text-[#00E5FF] whitespace-nowrap shrink-0"
          >
            3D-Kompakt-Vorgabe (SL, TP, Confidence 3–6)
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
            <thead>
              <tr className="border-b border-[#1B2230] text-slate-400 font-sans">
                <th className="py-1.5 pr-2">Lock</th>
                <th className="py-1.5 pr-2">Parameter</th>
                <th className="py-1.5 pr-2">Min</th>
                <th className="py-1.5 pr-2">Max</th>
                <th className="py-1.5 pr-2">Schritt</th>
                <th className="py-1.5">Fixwert (wenn gesperrt)</th>
              </tr>
            </thead>
            <tbody>
              {bounds.map((b, idx) => (
                <tr key={b.key} className="border-b border-[#1B2230]/60">
                  <td className="py-1.5 pr-2">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeBound(idx, {
                          locked: !b.locked,
                          fixedValue: b.fixedValue ?? b.defaultValue,
                        })
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 border text-[11px] font-sans whitespace-nowrap ${
                        b.locked
                          ? 'border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#F59E0B]'
                          : 'border-[#1B2230] bg-[#07090E] text-slate-300'
                      }`}
                    >
                      {b.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                      <span>{b.locked ? 'Fixiert' : 'Aktiv'}</span>
                    </button>
                  </td>
                  <td className="py-1.5 pr-2 font-sans text-slate-200">{b.label}</td>
                  <td className="py-1.5 pr-2">
                    <input
                      type="number"
                      step={b.step}
                      disabled={Boolean(b.locked)}
                      value={b.min}
                      onChange={(e) => onChangeBound(idx, { min: Number(e.target.value) })}
                      className="w-20 border border-[#1B2230] bg-[#07090E] px-1.5 py-0.5 disabled:opacity-40"
                    />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input
                      type="number"
                      step={b.step}
                      disabled={Boolean(b.locked)}
                      value={b.max}
                      onChange={(e) => onChangeBound(idx, { max: Number(e.target.value) })}
                      className="w-20 border border-[#1B2230] bg-[#07090E] px-1.5 py-0.5 disabled:opacity-40"
                    />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input
                      type="number"
                      step="0.01"
                      min="0.001"
                      disabled={Boolean(b.locked)}
                      value={b.step}
                      onChange={(e) => onChangeBound(idx, { step: Math.max(0.001, Number(e.target.value)) })}
                      className="w-20 border border-[#1B2230] bg-[#07090E] px-1.5 py-0.5 disabled:opacity-40"
                    />
                  </td>
                  <td className="py-1.5">
                    <input
                      type="number"
                      step={b.step}
                      disabled={!b.locked}
                      value={b.fixedValue ?? b.defaultValue}
                      onChange={(e) => onChangeBound(idx, { fixedValue: Number(e.target.value) })}
                      className="w-24 border border-[#1B2230] bg-[#07090E] px-1.5 py-0.5 disabled:opacity-40"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
