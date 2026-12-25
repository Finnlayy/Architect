import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Download,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {
  TENSOR_FEATURE_NAMES,
  TensorLoopStateResponse,
  TensorSampleRecord,
} from '../shared/tensorLoopContracts';
import {
  downloadTensorLoopExport,
  fetchTensorLoopState,
  triggerTensorLoopRetrain,
  updateTensorLoopConfigApi,
} from '../services/tensorLoopClient';

type SampleFilter = 'ALL' | 'RELEASED' | 'BLOCKED' | 'OPEN';

export const TensorLoopStudioTab: React.FC = () => {
  const [state, setState] = useState<TensorLoopStateResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [retraining, setRetraining] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<SampleFilter>('ALL');

  const refresh = useCallback(async () => {
    const next = await fetchTensorLoopState();
    if (next) setState(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const handleToggleEnabled = async () => {
    if (!state || saving) return;
    setSaving(true);
    const next = await updateTensorLoopConfigApi({ enabled: !state.config.enabled });
    if (next) {
      setState(next);
      setNotice(next.config.enabled ? 'Tensor-Gate aktiviert.' : 'Tensor-Gate pausiert (reine 3-Bar-Prüfung).');
    }
    setSaving(false);
  };

  const handleThresholdCommit = async (value: number) => {
    if (!state) return;
    setSaving(true);
    const next = await updateTensorLoopConfigApi({ minProbabilityThreshold: value });
    if (next) {
      setState(next);
      setNotice(`Schwelle auf p >= ${value.toFixed(2)} gespeichert.`);
    }
    setSaving(false);
  };

  const handleAutoRetrainChange = async (value: number) => {
    if (!state) return;
    setSaving(true);
    const next = await updateTensorLoopConfigApi({ autoRetrainEveryNSamples: value });
    if (next) {
      setState(next);
      setNotice(`Auto-Retrain alle ${value} neuen Labels.`);
    }
    setSaving(false);
  };

  const handleRetrainNow = async () => {
    if (retraining) return;
    setRetraining(true);
    setNotice(null);
    const next = await triggerTensorLoopRetrain();
    if (next) {
      setState(next);
      setNotice(
        next.model.metrics.labeledSamples < 8
          ? 'Mindestens 8 final gelabelte 15m-Samples für Training nötig.'
          : `Modell v${next.model.version} trainiert (${next.model.treeCount} Bäume · Val-Acc ${next.model.metrics.valAccuracyPct.toFixed(1)}%).`
      );
    } else {
      setNotice('Retraining fehlgeschlagen — Server nicht erreichbar.');
    }
    setRetraining(false);
  };

  const featureRows = useMemo(() => {
    if (!state) return [];
    return TENSOR_FEATURE_NAMES.map((name, idx) => ({
      name,
      label: state.featureLabels[name] || name,
      importancePct: state.model.featureImportance[idx] ?? 0,
    })).sort((a, b) => b.importancePct - a.importancePct);
  }, [state]);

  const filteredSamples = useMemo<TensorSampleRecord[]>(() => {
    if (!state) return [];
    return state.samples.filter((s) => {
      if (filter === 'RELEASED') return s.decision === 'RELEASED' || s.decision === 'SHADOW_PASSED';
      if (filter === 'BLOCKED') return s.decision === 'BLOCKED_BAR3' || s.decision === 'BLOCKED_MODEL';
      if (filter === 'OPEN') return s.finalLabel === null;
      return true;
    });
  }, [state, filter]);

  if (loading) {
    return (
      <div className="flex-1 p-4 text-xs font-mono text-[#8B95A5]">
        Lade Zwei-Layer Closed Loop &amp; 1D-Tensor-Modell…
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex-1 p-4 text-xs font-mono text-[#F23645]">
        Tensor-Loop-Server aktuell nicht erreichbar. Layer 1 läuft sicher im reinen 3-Bar-Modus weiter.
      </div>
    );
  }

  const m = state.model.metrics;
  const maxImp = Math.max(10, ...featureRows.map((r) => r.importancePct));

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#0C1017]">
      {/* Top Status & KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2 font-mono tabular-nums">
        <div className="bg-[#07090E] border border-[#1B2230] p-2.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Modus</div>
          <div
            className={`text-xs font-bold mt-0.5 ${
              state.isEnforcing
                ? 'text-[#089981]'
                : state.config.enabled
                ? 'text-[#F59E0B]'
                : 'text-[#8B95A5]'
            }`}
          >
            {state.isEnforcing
              ? `AKTIV · v${state.model.version}`
              : state.config.enabled
              ? 'SHADOW-MODUS'
              : 'PAUSIERT'}
          </div>
          <div className="text-[9px] text-[#566173] mt-0.5">
            {state.isEnforcing
              ? `${state.model.treeCount} Bäume (Tiefe ${state.model.maxDepth})`
              : `${state.shadowRemainingSamples} Labels bis scharf`}
          </div>
        </div>

        <div className="bg-[#07090E] border border-[#1B2230] p-2.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Samples (15m-Label)</div>
          <div className="text-sm font-bold text-[#E6EDF3] mt-0.5">
            {m.labeledSamples}
            <span className="text-[10px] text-[#566173]"> / {m.totalSamples}</span>
          </div>
          <div className="text-[9px] text-[#8B95A5] mt-0.5">
            {m.pendingOutcomeSamples} offen · {m.positiveRatePct.toFixed(1)}% pos.
          </div>
        </div>

        <div className="bg-[#07090E] border border-[#1B2230] p-2.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Val-Accuracy</div>
          <div className="text-sm font-bold text-[#00E5FF] mt-0.5">
            {state.model.version > 0 ? `${m.valAccuracyPct.toFixed(1)}%` : '—'}
          </div>
          <div className="text-[9px] text-[#566173] mt-0.5">
            Train {m.trainSamples} / Val {m.valSamples}
          </div>
        </div>

        <div className="bg-[#07090E] border border-[#1B2230] p-2.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Brier-Score</div>
          <div className="text-sm font-bold text-[#E6EDF3] mt-0.5">
            {state.model.version > 0 ? m.valBrierScore.toFixed(3) : '—'}
          </div>
          <div className="text-[9px] text-[#566173] mt-0.5">
            AUC {state.model.version > 0 ? m.valAucProxy.toFixed(2) : '—'}
          </div>
        </div>

        <div className="bg-[#07090E] border border-[#1B2230] p-2.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Schwelle p(Valid)</div>
          <div className="text-sm font-bold text-[#F59E0B] mt-0.5">
            {state.config.minProbabilityThreshold.toFixed(2)}
          </div>
          <div className="text-[9px] text-[#566173] mt-0.5">
            Auto-Retrain: +{state.lastRetrainDeltaCount}/{state.config.autoRetrainEveryNSamples}
          </div>
        </div>

        <div className="bg-[#07090E] border border-[#1B2230] p-2.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Fakeouts blockiert</div>
          <div className="text-sm font-bold text-[#F23645] mt-0.5">
            {m.fakeoutsBlockedCount}
          </div>
          <div className="text-[9px] text-[#566173] mt-0.5">
            Bar3 {m.bar3BlocksCount} · XGB {m.modelBlocksCount}
          </div>
        </div>
      </div>

      {/* Controls & 1D Feature Importance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Control Card */}
        <div className="bg-[#07090E] border border-[#1B2230] p-3 space-y-3">
          <div className="flex items-center justify-between border-b border-[#1B2230] pb-2">
            <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[#00E5FF]">
              <Sliders className="w-3.5 h-3.5" />
              <span>Steuerung &amp; Python-Export</span>
            </div>
            <button
              type="button"
              onClick={handleToggleEnabled}
              disabled={saving}
              className={`px-2 py-0.5 border text-[10px] font-mono font-bold flex items-center gap-1 ${
                state.config.enabled
                  ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
                  : 'border-[#263042] bg-[#0C1017] text-[#8B95A5]'
              }`}
            >
              <ShieldCheck className="w-3 h-3" />
              <span>{state.config.enabled ? 'GATE AN' : 'GATE AUS'}</span>
            </button>
          </div>

          <div className="space-y-1.5 text-[10px] font-mono">
            <div className="flex items-center justify-between text-[#8B95A5]">
              <span>Freigabe-Schwelle p(Valid)</span>
              <span className="text-[#E6EDF3] font-bold tabular-nums">
                {state.config.minProbabilityThreshold.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0.35}
              max={0.85}
              step={0.01}
              value={state.config.minProbabilityThreshold}
              onChange={(e) => {
                const v = Number(e.target.value);
                setState((prev) =>
                  prev
                    ? { ...prev, config: { ...prev.config, minProbabilityThreshold: v } }
                    : prev
                );
              }}
              onMouseUp={(e) => void handleThresholdCommit(Number((e.target as HTMLInputElement).value))}
              onTouchEnd={(e) => void handleThresholdCommit(Number((e.target as HTMLInputElement).value))}
              className="w-full accent-[#00E5FF]"
            />
            <div className="flex justify-between text-[9px] text-[#566173]">
              <span>0.35 (locker)</span>
              <span>0.58 (Standard)</span>
              <span>0.85 (streng)</span>
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-[#8B95A5]">Auto-Retrain nach N Labels</span>
            <select
              value={state.config.autoRetrainEveryNSamples}
              onChange={(e) => void handleAutoRetrainChange(Number(e.target.value))}
              className="bg-[#0C1017] border border-[#263042] text-[#E6EDF3] px-2 py-0.5 text-[10px] font-mono"
            >
              <option value={5}>alle 5</option>
              <option value={10}>alle 10</option>
              <option value={20}>alle 20</option>
              <option value={30}>alle 30</option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => void handleRetrainNow()}
              disabled={retraining}
              className="w-full px-3 py-1.5 border border-[#00E5FF]/60 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 text-[#00E5FF] text-[10px] font-mono font-bold uppercase flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retraining ? 'animate-spin' : ''}`} />
              <span>{retraining ? 'Trainiere Bäume…' : 'Gradient-Boost Retrain jetzt'}</span>
            </button>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => downloadTensorLoopExport('csv')}
                className="px-2 py-1 border border-[#263042] bg-[#0C1017] hover:border-[#00E5FF]/50 text-[#E6EDF3] text-[10px] font-mono flex items-center justify-center gap-1"
              >
                <Download className="w-3 h-3 text-[#089981]" />
                <span>CSV (XGBoost)</span>
              </button>
              <button
                type="button"
                onClick={() => downloadTensorLoopExport('json')}
                className="px-2 py-1 border border-[#263042] bg-[#0C1017] hover:border-[#00E5FF]/50 text-[#E6EDF3] text-[10px] font-mono flex items-center justify-center gap-1"
              >
                <Download className="w-3 h-3 text-[#A855F7]" />
                <span>JSON + Modell</span>
              </button>
            </div>
          </div>

          {notice && (
            <div className="text-[10px] font-mono text-[#00E5FF] bg-[#0C1017] border border-[#1B2230] px-2 py-1">
              {notice}
            </div>
          )}

          <div className="text-[9px] font-mono text-[#566173] leading-relaxed border-t border-[#1B2230] pt-2">
            Layer 1 prüft 3 Bars (30–60s/Bar) und bewertet den 14er 1D-Tensor. Layer 2 verfolgt alle Signale (auch verworfene) 15 Min. nach, um Selektionsbias zu vermeiden.
          </div>
        </div>

        {/* Feature Importance Card */}
        <div className="lg:col-span-2 bg-[#07090E] border border-[#1B2230] p-3 flex flex-col">
          <div className="flex items-center justify-between border-b border-[#1B2230] pb-2 mb-2">
            <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[#E6EDF3]">
              <Activity className="w-3.5 h-3.5 text-[#A855F7]" />
              <span>1D-Tensor Feature-Wichtigkeit (Gain)</span>
            </div>
            <span className="text-[9px] font-mono text-[#8B95A5]">
              {state.model.trainedAt
                ? `Stand: ${new Date(state.model.trainedAt).toLocaleTimeString('de-DE')}`
                : 'Sammelt erste 15m-Labels für Baum-Gewichte'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-[10px]">
            {featureRows.map((row) => (
              <div key={row.name} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8B95A5] truncate" title={row.name}>
                    {row.label}
                  </span>
                  <span className="text-[#E6EDF3] tabular-nums shrink-0">
                    {row.importancePct.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 bg-[#0C1017] border border-[#1B2230] overflow-hidden">
                  <div
                    className="h-full bg-[#00E5FF]"
                    style={{ width: `${Math.min(100, (row.importancePct / maxImp) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Live Sample Log */}
      <div className="bg-[#07090E] border border-[#1B2230]">
        <div className="px-3 py-2 border-b border-[#1B2230] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#E6EDF3]">
            Tensor-Sample-Protokoll ({filteredSamples.length})
          </span>
          <div className="flex items-center gap-1 text-[9px] font-mono">
            {(
              [
                ['ALL', 'ALLE'],
                ['RELEASED', 'FREIGEGEBEN'],
                ['BLOCKED', 'BLOCKIERT'],
                ['OPEN', 'OFFEN (15m)'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2 py-0.5 border font-bold ${
                  filter === key
                    ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'border-[#1B2230] bg-[#0C1017] text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredSamples.length === 0 ? (
          <div className="p-4 text-[11px] font-mono text-[#8B95A5]">
            Noch keine 1D-Tensor-Samples in dieser Ansicht. Sobald im Live-Kommentator Ausbruchsmeldungen die 3-Bar-Prüfung durchlaufen, werden sie hier live erfasst und nach 15 Min. gelabelt.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-[10px] font-mono tabular-nums">
              <thead className="bg-[#0C1017] text-[#8B95A5] uppercase sticky top-0 border-b border-[#1B2230]">
                <tr>
                  <th className="text-left px-2.5 py-1.5">Zeit</th>
                  <th className="text-left px-2 py-1.5">Asset</th>
                  <th className="text-left px-2 py-1.5">Bar 3</th>
                  <th className="text-right px-2 py-1.5">Anker→B3</th>
                  <th className="text-right px-2 py-1.5">p(Valid)</th>
                  <th className="text-left px-2 py-1.5">Entscheidung</th>
                  <th className="text-right px-2 py-1.5">15m Verlauf</th>
                  <th className="text-center px-2 py-1.5">Label</th>
                  <th className="text-left px-2 py-1.5">Quelle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141A24]">
                {filteredSamples.slice(0, 60).map((s) => (
                  <tr key={s.id} className="hover:bg-[#111722]" title={s.reason}>
                    <td className="px-2.5 py-1.5 text-[#8B95A5] whitespace-nowrap">
                      {new Date(s.createdAt).toLocaleTimeString('de-DE')}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span
                        className={
                          s.direction === 'UP'
                            ? 'text-[#089981] font-bold'
                            : 'text-[#F23645] font-bold'
                        }
                      >
                        {s.symbol} {s.direction === 'UP' ? '↑' : '↓'}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span
                        className={
                          s.bar3Outcome === 'VALID' ? 'text-[#089981]' : 'text-[#F23645]'
                        }
                      >
                        {s.bar3Outcome === 'VALID' ? '3/3 OK' : 'FAIL'}
                      </span>
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right whitespace-nowrap ${
                        s.bar3MovePct >= 0 ? 'text-[#089981]' : 'text-[#F23645]'
                      }`}
                    >
                      {s.bar3MovePct >= 0 ? '+' : ''}
                      {s.bar3MovePct.toFixed(2)}%
                    </td>
                    <td className="px-2 py-1.5 text-right font-bold text-[#00E5FF] whitespace-nowrap">
                      {s.modelScoreAtDecision.toFixed(2)}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span
                        className={
                          s.decision === 'RELEASED'
                            ? 'text-[#089981] font-bold'
                            : s.decision === 'SHADOW_PASSED'
                            ? 'text-[#F59E0B]'
                            : 'text-[#F23645] font-bold'
                        }
                      >
                        {s.decision}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap text-[#E6EDF3]">
                      {s.outcome15mPct === null
                        ? 'offen…'
                        : `${s.outcome15mPct >= 0 ? '+' : ''}${s.outcome15mPct.toFixed(2)}%`}
                    </td>
                    <td className="px-2 py-1.5 text-center whitespace-nowrap">
                      {s.finalLabel === null ? (
                        <span className="text-[#566173]">—</span>
                      ) : s.finalLabel === 1 ? (
                        <span className="text-[#089981] font-bold">1</span>
                      ) : (
                        <span className="text-[#F23645] font-bold">0</span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-[#8B95A5] truncate max-w-[140px]">
                      {s.sourceLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
