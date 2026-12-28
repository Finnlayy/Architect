import React, { useState } from 'react';
import {
  Brain,
  Maximize2,
  Minimize2,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  DeepTensorAnalysisResult,
  Prediction30mSnapshot,
} from '../../shared/prediction30mContracts';
import { formatCompactPrice } from '../../engine/inducementAnalysis';
import { PREDICTION_30M_PANEL_MAX_HEIGHT_PX } from './prediction30mPanelLayout';

interface Prediction30mFloatingPanelProps {
  symbol: string;
  snapshot: Prediction30mSnapshot | null;
  loading: boolean;
  error: string | null;
  sizeMode: 'full' | 'mini';
  deepLoading: boolean;
  deepResult: DeepTensorAnalysisResult | null;
  onToggleSize: () => void;
  onClose: () => void;
  onRunDeepAnalysis: () => void;
  onToggleAutoDebate: (nextEnabled: boolean) => void;
  onResetWeights: () => void;
}

export const Prediction30mFloatingPanel: React.FC<Prediction30mFloatingPanelProps> = ({
  symbol,
  snapshot,
  loading,
  error,
  sizeMode,
  deepLoading,
  deepResult,
  onToggleSize,
  onClose,
  onRunDeepAnalysis,
  onToggleAutoDebate,
  onResetWeights,
}) => {
  const [showWeights, setShowWeights] = useState(false);

  const biasColor =
    snapshot?.bias === 'BULLISH'
      ? 'text-[#10B981]'
      : snapshot?.bias === 'BEARISH'
        ? 'text-[#F23645]'
        : 'text-[#F59E0B]';

  const biasLabel =
    snapshot?.bias === 'BULLISH'
      ? 'LONG BIAS ↑'
      : snapshot?.bias === 'BEARISH'
        ? 'SHORT BIAS ↓'
        : 'RANGE / NEUTRAL';

  const activeDeep = deepResult || snapshot?.deepAnalysis || null;
  const widthClass = sizeMode === 'mini' ? 'w-[244px]' : 'w-[304px]';

  return (
    <div
      className={`${widthClass} flex flex-col overflow-hidden bg-[#090D14]/95 border border-[#1B2230] text-[#E6EDF3] font-mono shadow-xl backdrop-blur-sm select-none`}
      style={{ maxHeight: PREDICTION_30M_PANEL_MAX_HEIGHT_PX }}
      aria-label="30-Minuten Prognose Fenster"
    >
      {/* Header Row */}
      <div className="flex shrink-0 items-center justify-between px-2.5 py-1.5 border-b border-[#1B2230] bg-[#070B11]">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-bold tracking-wider text-[#00E5FF] whitespace-nowrap">
            30M PROGNOSE
          </span>
          <span className="text-[9px] text-[#64748B] truncate">{symbol}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleSize}
            title={sizeMode === 'mini' ? 'Fenster erweitern' : 'Kompaktansicht'}
            className="p-0.5 text-[#64748B] hover:text-[#E6EDF3] transition-colors"
          >
            {sizeMode === 'mini' ? <Maximize2 className="w-3 h-3" /> : <Minimize2 className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Prognose-Fenster schließen"
            className="p-0.5 text-[#64748B] hover:text-[#F23645] transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5 space-y-2 text-[10px] tabular-nums">
        {error && !snapshot ? (
          <div className="text-[#FCA5A5] text-[9px]">{error}</div>
        ) : !snapshot ? (
          <div className="text-[#64748B] text-[9px]">
            {loading ? 'Berechne 1m/5m/15m Tensor-Konfluenz…' : 'Warte auf Marktdaten…'}
          </div>
        ) : (
          <>
            {/* Headline Bias & Confidence */}
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <div className={`text-[12px] font-bold ${biasColor}`}>{biasLabel}</div>
                <div className="text-[9px] text-[#8B95A5]">
                  Score {snapshot.score >= 0 ? '+' : ''}
                  {snapshot.score.toFixed(2)} · {snapshot.confidencePct}% ·{' '}
                  {snapshot.calibrationState}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[9px] text-[#64748B]">Z-Band ({snapshot.quantumBands.state})</div>
                <div
                  className={
                    snapshot.quantumBands.state === 'OUTLIER'
                      ? 'text-[#C084FC] font-bold'
                      : 'text-[#38BDF8]'
                  }
                >
                  {snapshot.quantumBands.zScore >= 0 ? '+' : ''}
                  {snapshot.quantumBands.zScore}σ
                  {snapshot.quantumBands.halfLifeBars !== null
                    ? ` · HL ${snapshot.quantumBands.halfLifeBars}`
                    : ''}
                </div>
              </div>
            </div>

            {/* Key Price Targets (+15m / +30m / Invalidation) */}
            <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-[#1B2230] text-[9px]">
              <div>
                <div className="text-[#64748B]">Ziel 15m</div>
                <div className="text-[#E6EDF3] font-semibold">
                  {formatCompactPrice(snapshot.target15m)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Ziel 30m</div>
                <div className="text-[#00E5FF] font-semibold">
                  {formatCompactPrice(snapshot.target30m)}
                </div>
              </div>
              <div>
                <div className="text-[#64748B]">Invalidation</div>
                <div className="text-[#F59E0B] font-semibold">
                  {formatCompactPrice(snapshot.invalidationPrice)}
                </div>
              </div>
            </div>

            {/* MTF Confluence (1m / 5m / 15m) */}
            <div className="flex items-center justify-between pt-1.5 border-t border-[#1B2230] text-[9px]">
              <span className="text-[#64748B]">Konfluenz</span>
              <div className="flex items-center gap-2">
                {snapshot.mtf.map((m) => (
                  <span
                    key={m.timeframe}
                    className={
                      m.bias === 'BULLISH'
                        ? 'text-[#10B981]'
                        : m.bias === 'BEARISH'
                          ? 'text-[#F23645]'
                          : 'text-[#8B95A5]'
                    }
                  >
                    {m.timeframe} {m.bias === 'BULLISH' ? '↑' : m.bias === 'BEARISH' ? '↓' : '→'}
                  </span>
                ))}
              </div>
            </div>

            {/* Full Mode Details */}
            {sizeMode === 'full' && (
              <>
                {/* Bull/Bear/Judge Digest */}
                <div className="pt-1.5 border-t border-[#1B2230] space-y-1 text-[9px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">Bull/Bear/Judge</span>
                    <button
                      type="button"
                      onClick={() => onToggleAutoDebate(!snapshot.autoConfig.autoDebateEnabled)}
                      className={`px-1.5 py-0.5 border text-[8px] whitespace-nowrap transition-colors ${
                        snapshot.autoConfig.autoDebateEnabled
                          ? 'border-[#089981]/60 text-[#10B981] bg-[#089981]/15'
                          : 'border-[#1B2230] text-[#64748B]'
                      }`}
                    >
                      {snapshot.autoConfig.autoDebateEnabled ? 'AUTO KI AN' : 'AUTO KI AUS'}
                    </button>
                  </div>
                  {snapshot.debate ? (
                    <div className="text-[#CBD5E1] leading-snug">
                      <span className={biasColor}>{snapshot.debate.action}</span>{' '}
                      <span className="text-[#8B95A5]">
                        ({Math.round(snapshot.debate.confidence * 100)}%)
                      </span>
                      {' · '}
                      <span className="text-[#94A3B8]">
                        {snapshot.debate.judgeReasoning.slice(0, 88)}
                      </span>
                    </div>
                  ) : (
                    <div className="text-[#64748B]">
                      {snapshot.aiQuotaBlockedMinutes > 0
                        ? `KI-Sparpause (${snapshot.aiQuotaBlockedMinutes}m nach 429)`
                        : 'Warte auf nächsten Debatten-Takt'}
                    </div>
                  )}
                </div>

                {/* Live Accuracy Tracking (5m / 15m / 30m) */}
                <div className="pt-1.5 border-t border-[#1B2230] space-y-1 text-[9px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#64748B]">Live-Trefferquote</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowWeights((v) => !v)}
                        title="Faktor-Gewichte anzeigen"
                        className="text-[#64748B] hover:text-[#E6EDF3]"
                      >
                        <SlidersHorizontal className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={onResetWeights}
                        title="Gewichte auf Basiswerte zurücksetzen"
                        className="text-[#64748B] hover:text-[#F59E0B]"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[#CBD5E1]">
                    {([5, 15, 30] as const).map((h) => {
                      const b = snapshot.accuracy.byHorizon[h];
                      return (
                        <span key={h}>
                          {h}m{' '}
                          <span className="text-[#E6EDF3] font-semibold">
                            {b.totalSettled > 0 ? `${b.directionHitRatePct.toFixed(0)}%` : '—'}
                          </span>{' '}
                          <span className="text-[#64748B]">({b.totalSettled})</span>
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Expandable Adaptive Factor Weights */}
                {showWeights && (
                  <div className="pt-1.5 border-t border-[#1B2230] space-y-0.5 text-[8.5px]">
                    {snapshot.factors.map((f) => (
                      <div key={f.id} className="flex items-center justify-between gap-2">
                        <span className={f.available ? 'text-[#94A3B8]' : 'text-[#475569]'}>
                          {f.label}
                        </span>
                        <span className="text-[#CBD5E1]">
                          {f.value >= 0 ? '+' : ''}
                          {f.value.toFixed(2)} · {(f.weight * 100).toFixed(1)}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* On-Demand Deep Gemini Tensor Analysis */}
                <div className="pt-1.5 border-t border-[#1B2230] space-y-1.5">
                  <button
                    type="button"
                    disabled={deepLoading}
                    onClick={onRunDeepAnalysis}
                    className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[9px] font-semibold border border-[#00E5FF]/55 bg-[#00E5FF]/10 text-[#00E5FF] hover:bg-[#00E5FF]/20 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <Brain className="w-3 h-3" />
                    {deepLoading ? 'ANALYSIERE NIO-TENSOREN…' : 'KI-TENSOR-ANALYSE (30M)'}
                  </button>

                  {activeDeep && (
                    <div className="text-[9px] leading-snug space-y-0.5 border border-[#1B2230] bg-[#070B11] p-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-[#E6EDF3] truncate">
                          {activeDeep.headline}
                        </span>
                        <span className="text-[8px] text-[#64748B] shrink-0">
                          {activeDeep.mode === 'GEMINI' ? activeDeep.model : 'FALLBACK'}
                        </span>
                      </div>
                      <div className="text-[#94A3B8]">{activeDeep.entryWindow1to15m}</div>
                      {activeDeep.conflictWarning && (
                        <div className="text-[#F59E0B]">{activeDeep.conflictWarning}</div>
                      )}
                      {activeDeep.errorNote && (
                        <div className="text-[#64748B]">{activeDeep.errorNote}</div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
