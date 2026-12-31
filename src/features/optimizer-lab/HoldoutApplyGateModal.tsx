import React, { useState } from 'react';
import { ShieldAlert, ShieldCheck, AlertTriangle, X, Lock } from 'lucide-react';
import type {
  ApplyGateDecision,
  CandidateSpec,
  HoldoutLifecycleState,
  MarketDatasetManifest,
  ResearchOverrideAuditEntry,
  ValidationEvidence,
} from '../../types/optimizerContracts';

interface Props {
  isOpen: boolean;
  sourcePath: ResearchOverrideAuditEntry['sourcePath'];
  sourceLabel: string;
  candidate: CandidateSpec | null;
  datasetManifest: MarketDatasetManifest | null;
  splitId: string | null;
  holdoutState: HoldoutLifecycleState;
  evidence: ValidationEvidence | null;
  gateDecision: ApplyGateDecision | null;
  openingHoldout: boolean;
  holdoutError: string | null;
  onOpenHoldoutOnce: () => void;
  onConfirmNormalApply: () => void;
  onConfirmResearchOverride: (note: string) => void;
  onClose: () => void;
}

export const HoldoutApplyGateModal: React.FC<Props> = ({
  isOpen,
  sourcePath,
  sourceLabel,
  candidate,
  datasetManifest,
  splitId,
  holdoutState,
  evidence,
  gateDecision,
  openingHoldout,
  holdoutError,
  onOpenHoldoutOnce,
  onConfirmNormalApply,
  onConfirmResearchOverride,
  onClose,
}) => {
  const [overrideNote, setOverrideNote] = useState('');
  const [ackChecked, setAckChecked] = useState(false);

  if (!isOpen || !candidate || !gateDecision) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto border border-[#1B2230] bg-[#0C1017] p-5 text-xs text-slate-200 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-[#1B2230] pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              70%-OOS-Freigabe-Gate & Einmaliger Holdout-Check
            </h3>
            <p className="text-[11px] text-slate-400">
              Quelle: {sourceLabel} ({sourcePath}) · Nur lokale/Paper-Übernahme — Live-Trading bleibt stets gesperrt.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-100"
            aria-label="Schließen"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Candidate & Data Identity Binding */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border border-[#1B2230] bg-[#07090E] p-3 font-mono tabular-nums text-[11px]">
          <div>
            <span className="text-slate-400">Kandidat-Hash:</span>{' '}
            <span className="text-slate-100">{candidate.candidateId}</span>
          </div>
          <div>
            <span className="text-slate-400">Kosten-Hash:</span>{' '}
            <span className="text-slate-100">{candidate.costConfig.costHash}</span>
          </div>
          <div>
            <span className="text-slate-400">Daten-Hash:</span>{' '}
            <span className="text-slate-100">{datasetManifest?.dataHash ?? '—'}</span>
          </div>
          <div>
            <span className="text-slate-400">Holdout-Status:</span>{' '}
            <span
              className={
                holdoutState === 'OPENED'
                  ? 'text-[#089981]'
                  : holdoutState === 'RETIRED'
                  ? 'text-[#F23645]'
                  : 'text-[#F59E0B]'
              }
            >
              {holdoutState}
            </span>
          </div>
          <div className="sm:col-span-2 text-slate-300">
            SL {candidate.params.slAtrMult}x · TP {candidate.params.tpRMultiple}R · MinConf{' '}
            {candidate.params.minConfidenceScore} · Vol {candidate.params.volumeMultiplier}x · RSI{' '}
            {candidate.params.rsiFastPeriod} · ATR≥{candidate.params.atrMinPct}% · Abweichungen:{' '}
            {candidate.deviationCount}
          </div>
          <div className="sm:col-span-2 text-slate-400">
            Geprüfte Kosten (werden mitübernommen): Fee {candidate.costConfig.feePctPerSide}%/Seite · Slippage{' '}
            {candidate.costConfig.slippageBpsPerSide} bps/Seite · Funding{' '}
            {candidate.costConfig.fundingBpsPer8h} bps/8h ({candidate.costConfig.instrumentType})
          </div>
        </div>

        {/* One-time Holdout Open Button */}
        {splitId && (
          <div className="flex flex-wrap items-center justify-between gap-2 border border-[#1B2230] bg-[#07090E] px-3 py-2">
            <div className="text-[11px] text-slate-300">
              {holdoutState === 'UNOPENED'
                ? 'Der versiegelte 20%-Holdout ist unverbraucht. Öffne ihn einmalig für genau diesen eingefrorenen Kandidaten.'
                : holdoutState === 'OPENED'
                ? 'Holdout bereits für den gewählten Finalisten geöffnet. Ein Wechsel auf andere Parameter setzt den Holdout auf RETIRED.'
                : 'Holdout-Unabhängigkeit verbraucht (RETIRED). Für eine neue grüne Freigabe sind frische, unberührte Daten nötig.'}
            </div>
            <button
              type="button"
              disabled={openingHoldout}
              onClick={onOpenHoldoutOnce}
              className="inline-flex items-center gap-1.5 border border-[#00E5FF]/50 bg-[#00E5FF]/10 px-3 py-1.5 text-[11px] font-medium text-[#00E5FF] hover:bg-[#00E5FF]/20 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {openingHoldout
                  ? 'Prüfe Holdout...'
                  : evidence
                  ? 'Holdout erneut prüfen'
                  : 'Finalen Holdout einmalig öffnen'}
              </span>
            </button>
          </div>
        )}

        {holdoutError && (
          <div className="border border-[#F23645]/40 bg-[#F23645]/10 px-3 py-2 text-[#F23645]">
            {holdoutError}
          </div>
        )}

        {/* Chronological Holdout Window Breakdown */}
        {evidence && evidence.windows.length > 0 && (
          <div className="overflow-x-auto border border-[#1B2230]">
            <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
              <thead>
                <tr className="border-b border-[#1B2230] bg-[#07090E] text-slate-400 font-sans">
                  <th className="p-2">Fenster</th>
                  <th className="p-2">Zeitraum (UTC)</th>
                  <th className="p-2 text-right">Reg. Trades</th>
                  <th className="p-2 text-right">FOLD_END</th>
                  <th className="p-2 text-right">Netto %</th>
                  <th className="p-2 text-right">OOS Sharpe</th>
                  <th className="p-2">Urteil</th>
                </tr>
              </thead>
              <tbody>
                {evidence.windows.map((w) => (
                  <tr key={w.windowIndex} className="border-b border-[#1B2230]/50">
                    <td className="p-2">#{w.windowIndex}</td>
                    <td className="p-2 text-slate-400">
                      {w.oosStartUtc.slice(0, 10)} → {w.oosEndUtc.slice(0, 10)}
                    </td>
                    <td className="p-2 text-right">{w.oosRegularTrades}</td>
                    <td className="p-2 text-right text-slate-400">{w.oosFoldEndTrades}</td>
                    <td className="p-2 text-right">{w.oosNetReturnPct.toFixed(2)}%</td>
                    <td className="p-2 text-right">{w.oosDiagnosticSharpe.toFixed(3)}</td>
                    <td className="p-2 font-sans">
                      {w.oosValid ? (
                        <span className="text-[#089981]">VALIDE</span>
                      ) : (
                        <span className="text-[#F23645]">{w.invalidReason || 'UNGÜLTIG'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Unified Gate Verdict */}
        <div
          className={`border p-3 space-y-2 ${
            gateDecision.decision === 'APPROVED'
              ? 'border-[#089981]/50 bg-[#089981]/10'
              : gateDecision.decision === 'BLOCKED'
              ? 'border-[#F23645]/50 bg-[#F23645]/10'
              : 'border-[#F59E0B]/50 bg-[#F59E0B]/10'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {gateDecision.decision === 'APPROVED' && (
              <>
                <ShieldCheck className="w-4 h-4 text-[#089981]" />
                <span className="text-[#089981]">
                  Normalfreigabe erteilt ({gateDecision.validWindowsCount}/{gateDecision.totalWindowsPlanned} valide OOS-Fenster · {gateDecision.pctValidWindowsExact.toFixed(2)}% · Ø OOS-Sharpe {gateDecision.avgOosSharpeExact.toFixed(3)})
                </span>
              </>
            )}
            {gateDecision.decision === 'WARNING_OVERRIDE_ALLOWED' && (
              <>
                <AlertTriangle className="w-4 h-4 text-[#F59E0B]" />
                <span className="text-[#F59E0B]">
                  Normalfreigabe verweigert — nur bewusster Forschungsoverride (RESEARCH_OVERRIDE, lokal/Paper) zulässig
                </span>
              </>
            )}
            {gateDecision.decision === 'BLOCKED' && (
              <>
                <ShieldAlert className="w-4 h-4 text-[#F23645]" />
                <span className="text-[#F23645]">
                  Strukturell gesperrt — Übernahme nicht übersteuerbar
                </span>
              </>
            )}
          </div>

          {gateDecision.reasons.length > 0 && (
            <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-200">
              {gateDecision.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>

        {/* Research Override Controls */}
        {gateDecision.canApplyWithResearchOverride && (
          <div className="space-y-2 border border-[#1B2230] bg-[#07090E] p-3">
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-300">
                Begründung für protokollierten RESEARCH_OVERRIDE (nur lokales Paper-Trading):
              </span>
              <input
                type="text"
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="z. B. Explorativer Paper-Test auf Proxy-Serie"
                className="w-full border border-[#1B2230] bg-[#0C1017] px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={ackChecked}
                onChange={(e) => setAckChecked(e.target.checked)}
                className="accent-[#F59E0B]"
              />
              <span>
                Ich bestätige, dass dieser Kandidat das 70%-OOS-Gate nicht bestanden hat und ausschließlich als RESEARCH_OVERRIDE im lokalen Paper-Kontext übernommen wird.
              </span>
            </label>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1B2230]">
          <button
            type="button"
            onClick={onClose}
            className="border border-[#1B2230] px-3 py-1.5 text-slate-300 hover:text-slate-100"
          >
            Abbrechen
          </button>
          {gateDecision.canApplyNormal && (
            <button
              type="button"
              onClick={onConfirmNormalApply}
              className="border border-[#089981]/60 bg-[#089981]/20 px-4 py-1.5 font-medium text-[#089981] hover:bg-[#089981]/30"
            >
              Parameter + geprüfte Kosten übernehmen
            </button>
          )}
          {gateDecision.canApplyWithResearchOverride && (
            <button
              type="button"
              disabled={!ackChecked}
              onClick={() => onConfirmResearchOverride(overrideNote)}
              className="border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-4 py-1.5 font-medium text-[#F59E0B] hover:bg-[#F59E0B]/25 disabled:opacity-40"
            >
              Als RESEARCH_OVERRIDE (Paper) übernehmen
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
