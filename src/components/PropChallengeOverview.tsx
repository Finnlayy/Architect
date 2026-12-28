import React from 'react';
import type { LivePaperChallengeSession, LivePaperHistoryItem } from '../types/terminal';
import {
  GREEN, RED, botLabel, challengeRules, dateTime, isValidChallenge, liveStatusMeta, pct, signedUsd, usd,
} from './propChallengeShared';

interface PropChallengeOverviewProps {
  sessions: LivePaperChallengeSession[];
  history: LivePaperHistoryItem[];
  busy: boolean;
  onOpen: (sessionId: string) => void;
  /** Takes a finished challenge off the list. */
  onRemove: (sessionId: string) => void;
  onNew: () => void;
}

const Bar: React.FC<{ share: number; color: string }> = ({ share, color }) => (
  <div className="h-1 bg-[#07090E] border border-[#1E2634] overflow-hidden">
    <div className="h-full" style={{ width: `${share * 100}%`, background: color }} />
  </div>
);

const RunningCard: React.FC<{ s: LivePaperChallengeSession; onOpen: () => void }> = ({ s, onOpen }) => {
  const status = liveStatusMeta(s.status);
  const profit = s.equityUsd - s.preset.accountSizeUsd;
  const { daily, total, target } = challengeRules(s);
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="challenge-card"
      className="p-2.5 bg-[#0B0F15] border border-[#263042] hover:border-[#00E5FF] text-left transition-colors space-y-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-mono font-bold text-[#E6EDF3] truncate">
            {s.preset.firmName} · {s.preset.challengeName}
          </div>
          <div className={`text-[10px] font-mono truncate ${s.engine && !s.run ? 'text-[#F59E0B]' : 'text-[#00E5FF]'}`}>{botLabel(s)}</div>
          <div className="text-[10px] font-mono text-[#8B95A5] tabular-nums">
            {s.strategy.symbol} · {s.strategy.timeframe} · Phase {s.phase === 3 ? 'FUNDED' : s.phase}
          </div>
        </div>
        <span className={`text-[9px] font-mono font-bold whitespace-nowrap shrink-0 ${status.colorClass}`}>{status.label}</span>
      </div>

      <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-[#1E2634] font-mono tabular-nums text-[10px]">
        <div>
          <div className="text-[9px] text-[#8B95A5] uppercase">Kontostand</div>
          <div className="font-bold text-[#E6EDF3]">{usd(s.balanceUsd)}</div>
        </div>
        <div>
          <div className="text-[9px] text-[#8B95A5] uppercase">Gewinn</div>
          <div className={`font-bold ${profit >= 0 ? GREEN : RED}`}>{signedUsd(profit)}</div>
        </div>
        <div className="text-right">
          <div className="text-[9px] text-[#8B95A5] uppercase">Trades</div>
          <div className="text-[#E6EDF3]">{s.openPositions.length} offen · {s.trades.length} fertig</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums text-[10px]">
        <div className="space-y-0.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Bis Tagesverlust</div>
          <div className="text-[#F59E0B]">{daily ? `${usd(daily.left, 0)} · ${pct(daily.leftPct)}` : 'keine Regel'}</div>
          {daily && <Bar share={daily.usedShare} color="#F59E0B" />}
        </div>
        <div className="space-y-0.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Bis Gesamtverlust</div>
          <div className={RED}>{usd(total.left, 0)} · {pct(total.leftPct)}</div>
          <Bar share={total.usedShare} color="#F23645" />
        </div>
        <div className="space-y-0.5">
          <div className="text-[9px] text-[#8B95A5] uppercase">Bis Ziel</div>
          <div className={GREEN}>{usd(target.missing, 0)} · {pct(target.share * 100, 0)} erreicht</div>
          <Bar share={target.share} color="#089981" />
        </div>
      </div>
    </button>
  );
};

/** All running challenges, below them the finished ones. */
export const PropChallengeOverview: React.FC<PropChallengeOverviewProps> = ({ sessions, history, busy, onOpen, onRemove, onNew }) => {
  const running = sessions.filter(isValidChallenge);
  const finished = sessions.filter((s) => !isValidChallenge(s));
  // A finished challenge is in the archive too, there it only appears once it has left the cockpit
  const archive = history.filter((h) => !sessions.some((s) => s.id === h.id));

  return (
    <>
      <div className="space-y-1.5" data-testid="challenge-overview">
        <div className="text-[10px] font-mono uppercase text-[#8B95A5]">
          LAUFENDE CHALLENGES ({running.length}) — KLICKEN FÜR DIE METRIKSEITE
        </div>
        {running.length === 0 ? (
          <div className="p-6 bg-[#0B0F15] border border-[#263042] text-center space-y-2 font-mono">
            <div className="text-xs text-[#8B95A5]">Noch keine Challenge läuft.</div>
            <button
              type="button"
              onClick={onNew}
              className="px-3 py-1.5 border border-[#089981] bg-[#089981]/20 hover:bg-[#089981]/30 text-[#089981] text-[10px] font-bold"
            >
              CHALLENGE STARTEN
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {running.map((s) => <RunningCard key={s.id} s={s} onOpen={() => onOpen(s.id)} />)}
          </div>
        )}
      </div>

      {finished.length + archive.length > 0 && (
        <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5" data-testid="finished-challenges">
          <div className="text-[10px] font-mono font-bold uppercase text-[#8B95A5]">
            BEENDETE CHALLENGES ({finished.length + archive.length})
          </div>
          <table className="w-full text-left border-collapse font-mono tabular-nums text-[11px]">
            <thead>
              <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                <th className="py-1 pr-2">CHALLENGE</th>
                <th className="py-1 pr-2">ERGEBNIS</th>
                <th className="py-1 pr-2">BEENDET</th>
                <th className="py-1 pr-2 text-right">TAGE / TRADES</th>
                <th className="py-1 pr-2 text-right">NETTO-PNL</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]/60">
              {[
                ...finished.map((s) => ({
                  id: s.id, inCockpit: true, firmName: s.preset.firmName, challengeName: s.preset.challengeName,
                  symbol: s.strategy.symbol, timeframe: s.strategy.timeframe, status: s.status, endedAt: s.endedAt,
                  totalDays: s.totalDays, tradesCount: s.trades.length, netPnlUsd: s.balanceUsd - s.preset.accountSizeUsd,
                })),
                ...archive.slice(0, 30).map((h) => ({ ...h, inCockpit: false })),
              ].map((h) => (
                <tr key={h.id}>
                  <td className="py-1 pr-2 text-[#E6EDF3]">
                    {h.firmName} · {h.challengeName} ({h.symbol} {h.timeframe})
                  </td>
                  <td className={`py-1 pr-2 font-bold ${liveStatusMeta(h.status).colorClass}`}>{liveStatusMeta(h.status).label}</td>
                  <td className="py-1 pr-2 text-[#8B95A5]">{h.endedAt ? dateTime(h.endedAt) : '–'}</td>
                  <td className="py-1 pr-2 text-right text-[#8B95A5]">{h.totalDays}d · {h.tradesCount} Trades</td>
                  <td className={`py-1 pr-2 text-right font-bold ${h.netPnlUsd >= 0 ? GREEN : RED}`}>{signedUsd(h.netPnlUsd)}</td>
                  <td className="py-1 text-right whitespace-nowrap space-x-1">
                    {h.inCockpit && (
                      <>
                        <button
                          type="button"
                          onClick={() => onOpen(h.id)}
                          className="px-1.5 py-0.5 border border-[#00E5FF]/60 text-[#00E5FF] text-[10px] hover:bg-[#00E5FF]/15"
                        >
                          Ansehen
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRemove(h.id)}
                          className="px-1.5 py-0.5 border border-[#263042] text-[#8B95A5] text-[10px] hover:text-[#E6EDF3] disabled:opacity-40"
                        >
                          Aus Cockpit nehmen
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};
