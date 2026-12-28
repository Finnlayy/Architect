import React, { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowLeft, ArrowUpRight } from 'lucide-react';
import { challengeMetrics } from '../engine/propChallengeMetrics';
import type { ChallengeControl } from '../services/propFirmClient';
import type { LivePaperChallengeSession, StrategyDefinition } from '../types/terminal';
import {
  EXIT_REASONS, GREEN, RED, botLabel, challengeRules, dateTime, isValidChallenge, liveStatusMeta, pct, price, signedUsd, usd,
} from './propChallengeShared';

interface PropChallengeMetricsPageProps {
  session: LivePaperChallengeSession;
  /** Strategies that can take over as the bot. */
  strategies: StrategyDefinition[];
  busy: boolean;
  onBack: () => void;
  onControl: (action: ChallengeControl, bot?: StrategyDefinition) => void;
  onOrder: (side: 'LONG' | 'SHORT', riskPct: number, targetR: number) => void;
  onClosePosition: (positionId: string) => void;
}

const BOX = 'p-2.5 bg-[#0B0F15] border border-[#263042]';
const LABEL = 'text-[9px] text-[#8B95A5] uppercase';
const BUTTON = 'px-2.5 py-1 border text-[10px] font-mono font-bold whitespace-nowrap disabled:opacity-40';
const TONE = {
  green: 'border-[#089981] bg-[#089981]/15 text-[#089981]',
  cyan: 'border-[#00E5FF]/60 bg-[#00E5FF]/10 text-[#00E5FF]',
  amber: 'border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[#F59E0B]',
  red: 'border-[#F23645]/50 bg-[#F23645]/10 text-[#F23645]',
  plain: 'border-[#263042] bg-[#07090E] text-[#E6EDF3]',
};

const Value: React.FC<{ label: string; value: React.ReactNode; note?: React.ReactNode; color?: string }> = ({
  label, value, note, color = 'text-[#E6EDF3]',
}) => (
  <div className={BOX}>
    <div className={LABEL}>{label}</div>
    <div className={`text-base font-bold ${color}`}>{value}</div>
    {note && <div className="text-[10px] text-[#8B95A5]">{note}</div>}
  </div>
);

const W = 760;
const H = 160;
const LEFT = 10;
const RIGHT = 62;
const TOP = 12;
const PLOT_H = H - 32;

/** Balance and equity with both loss limits and the target. */
const EquityCourse: React.FC<{ session: LivePaperChallengeSession }> = ({ session }) => {
  const points = session.equityHistory;
  const hasDaily = session.preset.maxDailyLossPct > 0;
  const values = [
    session.phaseTargetUsd,
    session.drawdownFloorUsd,
    ...points.flatMap((p) => [p.equityUsd, p.balanceUsd, p.drawdownFloorUsd, ...(hasDaily ? [p.dailyFloorUsd] : [])]),
  ];
  const pad = Math.max(session.preset.accountSizeUsd * 0.005, (Math.max(...values) - Math.min(...values)) * 0.08);
  const min = Math.min(...values) - pad;
  const max = Math.max(...values) + pad;
  const y = (v: number) => TOP + PLOT_H - ((v - min) / (max - min)) * PLOT_H;
  const x = (i: number) => LEFT + (points.length < 2 ? 0 : (i / (points.length - 1)) * (W - LEFT - RIGHT));
  const line = (key: 'equityUsd' | 'balanceUsd' | 'dailyFloorUsd' | 'drawdownFloorUsd') =>
    points.map((p, i) => `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[155px] block bg-[#07090E] border border-[#1E2634]" data-testid="equity-course">
      <line x1={LEFT} x2={W - RIGHT} y1={y(session.phaseTargetUsd)} y2={y(session.phaseTargetUsd)} stroke="#089981" strokeDasharray="4 2" strokeWidth="1.2" />
      {points.length > 1 && (
        <>
          {hasDaily && <polyline fill="none" stroke="#F23645" strokeOpacity="0.55" strokeWidth="1" strokeDasharray="2 2" points={line('dailyFloorUsd')} />}
          <polyline fill="none" stroke="#F59E0B" strokeWidth="1.5" strokeDasharray="4 2" points={line('drawdownFloorUsd')} />
          <polyline fill="none" stroke="#8B95A5" strokeWidth="1.2" points={line('balanceUsd')} />
          <polyline fill="none" stroke="#00E5FF" strokeWidth="2.2" points={line('equityUsd')} />
        </>
      )}
      {([[session.phaseTargetUsd, '#089981'], [last?.equityUsd, '#00E5FF'], [session.drawdownFloorUsd, '#F59E0B']] as const).map(
        ([v, color]) => v !== undefined && (
          <text key={color} x={W - RIGHT + 4} y={y(v) + 3} fill={color} fontSize="8.5" fontFamily="JetBrains Mono, monospace">
            {usd(v, 0)}
          </text>
        )
      )}
    </svg>
  );
};

/** One challenge with everything about its account, its rules and its bot. */
export const PropChallengeMetricsPage: React.FC<PropChallengeMetricsPageProps> = ({
  session: s, strategies, busy, onBack, onControl, onOrder, onClosePosition,
}) => {
  const [question, setQuestion] = useState<{ text: string; yes: string; run: () => void } | null>(null);
  const [isSwapOpen, setIsSwapOpen] = useState(false);
  const [swapId, setSwapId] = useState('');
  const [riskPct, setRiskPct] = useState(s.strategy.riskPerTradePct);
  const [targetR, setTargetR] = useState(s.strategy.tpRMultiple);
  const [source, setSource] = useState<'ALL' | 'STRATEGY' | 'MANUAL'>('ALL');
  const [allPhases, setAllPhases] = useState(false);

  const valid = isValidChallenge(s);
  const active = s.status === 'ACTIVE';
  const hasBot = Boolean(s.run) || !s.engine;
  const status = liveStatusMeta(s.status);
  const { daily, total, target } = challengeRules(s);
  const trades = useMemo(
    () => s.trades.filter((t) => (source === 'ALL' || (t.source ?? 'STRATEGY') === source) && (allPhases || t.phase === s.phase)),
    [s.trades, s.phase, source, allPhases]
  );
  const m = useMemo(() => challengeMetrics([...trades].reverse()), [trades]);
  const consistency = s.preset.consistencyMaxDayPct;
  const swapBot = strategies.find((x) => x.id === swapId);
  const sameMarket = (x: StrategyDefinition) => x.symbol === s.strategy.symbol && x.timeframe === s.strategy.timeframe;

  return (
    <div className="space-y-3 font-mono" data-testid="challenge-metrics">
      {/* Header and actions */}
      <div className="p-3 bg-[#0B0F15] border border-[#00E5FF]/50 flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" onClick={onBack} className={`${BUTTON} ${TONE.plain} flex items-center gap-1`}>
              <ArrowLeft className="w-3 h-3" />
              <span>ZUR ÜBERSICHT</span>
            </button>
            <span className="text-xs font-bold text-[#E6EDF3]">{s.preset.firmName} · {s.preset.challengeName}</span>
            <span className="text-[10px] text-[#00E5FF]">· Phase {s.phase === 3 ? 'FUNDED' : s.phase}</span>
            <span className={`text-[10px] font-bold ${status.colorClass}`}>· {status.label}</span>
          </div>
          <div className="text-[10px] tabular-nums text-[#8B95A5] mt-1">
            {s.strategy.symbol} ({s.strategy.timeframe}) @ <span className="text-[#00E5FF] font-bold">${price(s.lastLivePrice)}</span>
            {' '}· Kurse: <span className="text-[#E6EDF3]">{s.lastProvider}</span>, Stand {dateTime(s.lastTickAt)} · Gestartet {dateTime(s.startedAt)}
            {s.endedAt ? ` · Beendet ${dateTime(s.endedAt)}` : ''}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {valid ? (
            <>
              <button
                type="button"
                disabled={busy || !hasBot}
                onClick={() => onControl('TOGGLE_AUTO')}
                className={`${BUTTON} ${s.autoTradeEnabled && hasBot ? TONE.green : TONE.plain}`}
              >
                AUTO-STRATEGIE: {s.autoTradeEnabled && hasBot ? 'AN' : 'AUS'}
              </button>
              <button type="button" disabled={busy} onClick={() => onControl(active ? 'PAUSE' : 'RESUME')} className={`${BUTTON} ${TONE.amber}`}>
                {active ? 'PAUSE' : 'FORTSETZEN'}
              </button>
              <button
                type="button"
                disabled={busy || !hasBot}
                onClick={() =>
                  setQuestion({
                    text: 'Bot lösen? Die Challenge läuft weiter, Kontostand und offene Positionen bleiben.',
                    yes: 'BOT LÖSEN',
                    run: () => onControl('DETACH_BOT'),
                  })
                }
                className={`${BUTTON} ${TONE.cyan}`}
              >
                BOT LÖSEN
              </button>
              <button type="button" disabled={busy} onClick={() => setIsSwapOpen((v) => !v)} className={`${BUTTON} ${TONE.cyan}`}>
                {hasBot ? 'BOT WECHSELN' : 'BOT EINSETZEN'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setQuestion({
                    text: 'Neuen Versuch starten? Der bisherige Lauf kommt ins Archiv, das Konto beginnt wieder mit dem Startkapital. Offene Positionen werden geschlossen.',
                    yes: 'NEU STARTEN',
                    run: () => onControl('RESET'),
                  })
                }
                className={`${BUTTON} ${TONE.plain}`}
              >
                NEUER VERSUCH
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setQuestion({
                    text: 'Challenge abbrechen? Offene Positionen werden geschlossen. Sie zählt als abgebrochen, nicht als gescheitert.',
                    yes: 'ABBRECHEN',
                    run: () => onControl('ABANDON'),
                  })
                }
                className={`${BUTTON} ${TONE.red}`}
              >
                CHALLENGE ABBRECHEN
              </button>
            </>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => onControl('RESET')} className={`${BUTTON} ${TONE.green}`}>NEUER VERSUCH</button>
              <button type="button" disabled={busy} onClick={() => onControl('REMOVE')} className={`${BUTTON} ${TONE.plain}`}>AUS COCKPIT NEHMEN</button>
            </>
          )}
        </div>
      </div>

      {question && (
        <div role="alertdialog" className="px-3 py-2 border border-[#F59E0B]/60 bg-[#221A0E] flex items-center justify-between gap-3 flex-wrap text-[11px] text-[#F59E0B]">
          <span>{question.text}</span>
          <span className="flex gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setQuestion(null);
                question.run();
              }}
              className={`${BUTTON} ${TONE.amber}`}
            >
              {question.yes}
            </button>
            <button type="button" onClick={() => setQuestion(null)} className={`${BUTTON} ${TONE.plain}`}>ZURÜCK</button>
          </span>
        </div>
      )}

      {isSwapOpen && valid && (
        <div className={`${BOX} flex items-center gap-2 flex-wrap text-[11px]`} data-testid="bot-swap">
          <span className="text-[#8B95A5]">Neuer Bot für {s.strategy.symbol} {s.strategy.timeframe}:</span>
          <select
            aria-label="Neuer Bot"
            value={swapId}
            onChange={(e) => setSwapId(e.target.value)}
            className="bg-[#07090E] border border-[#263042] px-2 py-1 text-[#E6EDF3] max-w-md"
          >
            <option value="">Strategie wählen …</option>
            {[...strategies].sort((a, b) => Number(sameMarket(b)) - Number(sameMarket(a))).map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} ({x.symbol} {x.timeframe}{x.pineSource ? ' · Pine' : ''})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={busy || !swapBot}
            onClick={() => {
              setIsSwapOpen(false);
              onControl('ATTACH_BOT', swapBot);
            }}
            className={`${BUTTON} ${TONE.green}`}
          >
            EINSETZEN
          </button>
          <span className="text-[10px] text-[#8B95A5]">
            Kontostand, Grenzen und offene Positionen bleiben. Der neue Bot handelt ab der nächsten abgeschlossenen Kerze.
          </span>
        </div>
      )}

      {s.breachReason && (
        <div
          className={`px-3 py-2 border text-xs font-bold ${
            s.status === 'PASSED_FUNDED'
              ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
              : s.status === 'ABANDONED' || s.status === 'RESET_NEW_ATTEMPT'
                ? 'border-[#263042] bg-[#0B0F15] text-[#8B95A5]'
                : 'border-[#F23645]/60 bg-[#F23645]/15 text-[#FCA5A5]'
          }`}
        >
          {s.breachReason}
        </div>
      )}
      {s.run?.stoppedReason && (
        <div role="alert" className="px-3 py-2 border border-[#F23645]/60 bg-[#251115] text-[11px] text-[#FCA5A5]">
          Der Bot ist gestoppt: {s.run.stoppedReason} Die Challenge läuft weiter, du kannst einen Bot einsetzen.
        </div>
      )}
      {s.run?.lastError && (
        <div role="alert" className="px-3 py-2 border border-[#F59E0B]/60 bg-[#221A0E] text-[11px] text-[#F59E0B]">
          Der Bot wartet: {s.run.lastError}
        </div>
      )}

      {/* Account and rules */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 tabular-nums">
        <Value
          label="Kontostand / mit offenen Trades"
          value={usd(s.equityUsd)}
          note={<>Kontostand {usd(s.balanceUsd)} · offen <span className={s.unrealizedPnlUsd >= 0 ? GREEN : RED}>{signedUsd(s.unrealizedPnlUsd)}</span></>}
        />
        <Value
          label="Tagesverlust (Neustart 00:00 UTC)"
          color="text-[#F59E0B]"
          value={daily ? `noch ${usd(daily.left)}` : 'keine Regel'}
          note={daily && `${pct(daily.usedShare * 100, 0)} von ${usd(daily.limit, 0)} genutzt · Grenze bei ${usd(s.dailyFloorUsd, 0)}`}
        />
        <Value
          label={`Gesamtverlust (${s.preset.drawdownMode === 'STATIC' ? 'fest' : 'nachziehend'})`}
          color={RED}
          value={`noch ${usd(total.left)}`}
          note={`${pct(total.usedShare * 100, 0)} von ${usd(total.limit, 0)} genutzt · Grenze bei ${usd(s.drawdownFloorUsd, 0)}`}
        />
        <Value
          label="Ziel dieser Phase"
          color={GREEN}
          value={target.missing > 0 ? `noch ${usd(target.missing)}` : 'erreicht'}
          note={`${pct(target.share * 100, 0)} von ${usd(target.goal, 0)} · Ziel ${usd(s.phaseTargetUsd, 0)}`}
        />
      </div>

      <div className={`${BOX} text-[10px] text-[#8B95A5] tabular-nums flex flex-wrap gap-x-4 gap-y-1`}>
        <span>Phase <span className="text-[#E6EDF3]">{s.phase === 3 ? 'FUNDED' : s.phase}</span></span>
        <span>Handelstag <span className="text-[#E6EDF3]">{s.phaseDay} von höchstens {s.preset.maxTradingDays}</span></span>
        <span>Mindesttage <span className="text-[#E6EDF3]">{s.preset.minTradingDays || 'keine Regel'}</span></span>
        <span>
          Bester Tag am Gewinn{' '}
          <span className="text-[#E6EDF3]">
            {consistency > 0 ? `${s.consistencyPct ? pct(s.consistencyPct) : '–'} von höchstens ${consistency}%` : 'keine Regel'}
          </span>
        </span>
        <span>Startkapital <span className="text-[#E6EDF3]">{usd(s.preset.accountSizeUsd, 0)}</span></span>
        <span>
          Kosten{' '}
          <span className="text-[#E6EDF3]">
            {s.strategy.friction.commissionPctPerSide}% je Seite, Spread {s.strategy.friction.spreadBps} bps, Slippage {s.strategy.friction.slippageBps} bps
          </span>
        </span>
      </div>

      {/* Course and trades by hand */}
      <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] text-[#8B95A5]">
          <div>
            VERLAUF · <span className="text-[#00E5FF]">mit offenen Trades</span> · <span>Kontostand</span> ·{' '}
            <span className="text-[#F59E0B]">Gesamtgrenze</span>
            {daily && <> · <span className={RED}>Tagesgrenze</span></>} · <span className={GREEN}>Ziel</span>
          </div>
          {valid && (
            <div className="flex items-center gap-1.5 tabular-nums">
              <label className="flex items-center gap-1">
                Risiko %
                <input
                  type="number" min={0.1} max={10} step={0.05} value={riskPct}
                  onChange={(e) => setRiskPct(Number(e.target.value))}
                  className="w-14 bg-[#07090E] border border-[#263042] px-1.5 py-0.5 text-[#E6EDF3]"
                />
              </label>
              <label className="flex items-center gap-1">
                Ziel (× Risiko)
                <input
                  type="number" min={0.5} max={15} step={0.1} value={targetR}
                  onChange={(e) => setTargetR(Number(e.target.value))}
                  className="w-14 bg-[#07090E] border border-[#263042] px-1.5 py-0.5 text-[#E6EDF3]"
                />
              </label>
              {(['LONG', 'SHORT'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  disabled={busy || !active || !(riskPct >= 0.1 && riskPct <= 10) || !(targetR > 0)}
                  onClick={() => onOrder(side, riskPct, targetR)}
                  className={`px-2.5 py-1 border font-bold flex items-center gap-1 whitespace-nowrap disabled:opacity-40 ${
                    side === 'LONG' ? 'border-[#089981] bg-[#089981]/20 text-[#089981]' : 'border-[#F23645] bg-[#F23645]/20 text-[#F23645]'
                  }`}
                >
                  {side === 'LONG' ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                  <span>{side} ÖFFNEN</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <EquityCourse session={s} />
      </div>

      {/* Open positions */}
      <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-1.5">
        <div className="text-[10px] font-bold uppercase text-[#E6EDF3]">OFFENE TRADES ({s.openPositions.length})</div>
        {s.openPositions.length === 0 ? (
          <div className="text-[11px] text-[#8B95A5] py-2">Gerade ist kein Trade offen.</div>
        ) : (
          <table className="w-full text-left border-collapse tabular-nums text-[11px]">
            <thead>
              <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                <th className="py-1 pr-2">SEITE</th>
                <th className="py-1 pr-2">QUELLE</th>
                <th className="py-1 pr-2 text-right">EINSTIEG</th>
                <th className="py-1 pr-2 text-right">KURS</th>
                <th className="py-1 pr-2 text-right">STOP / ZIEL</th>
                <th className="py-1 pr-2 text-right">GRÖSSE</th>
                <th className="py-1 pr-2 text-right">OFFENES ERGEBNIS</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]/60">
              {s.openPositions.map((p) => (
                <tr key={p.id} data-testid="open-position">
                  <td className={`py-1.5 pr-2 font-bold ${p.side === 'LONG' ? GREEN : RED}`}>{p.side}</td>
                  <td className="py-1.5 pr-2 text-[#8B95A5]">{p.reason} · {dateTime(p.entryTime)}</td>
                  <td className="py-1.5 pr-2 text-right text-[#E6EDF3]">{price(p.entryPrice)}</td>
                  <td className="py-1.5 pr-2 text-right text-[#00E5FF]">{price(p.currentPrice)}</td>
                  <td className="py-1.5 pr-2 text-right text-[#8B95A5]">
                    {p.stopLossPrice === null || p.takeProfitPrice === null ? 'Skript' : `${price(p.stopLossPrice)} / ${price(p.takeProfitPrice)}`}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-[#E6EDF3]">{usd(p.notionalUsd, 0)}</td>
                  <td className={`py-1.5 pr-2 text-right font-bold ${p.unrealizedPnlUsd >= 0 ? GREEN : RED}`}>{signedUsd(p.unrealizedPnlUsd)}</td>
                  <td className="py-1.5 text-right">
                    {valid && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          p.entryId && p.runId === s.run?.runId
                            ? setQuestion({
                                text: 'Trade beenden? Die Strategie läuft weiter und öffnet diesen Trade nicht wieder.',
                                yes: 'TRADE BEENDEN',
                                run: () => onClosePosition(p.id),
                              })
                            : onClosePosition(p.id)
                        }
                        className="px-2 py-0.5 border border-[#F23645]/60 text-[#F23645] text-[10px] hover:bg-[#F23645]/15 disabled:opacity-40"
                      >
                        Beenden
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Metrics and closed trades */}
      <div className="bg-[#0B0F15] border border-[#263042] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap text-[10px]">
          <span className="font-bold uppercase text-[#E6EDF3]">ABGESCHLOSSENE TRADES ({trades.length})</span>
          <div className="flex gap-1.5">
            {([['ALL', 'ALLE'], ['STRATEGY', 'STRATEGIE'], ['MANUAL', 'VON HAND']] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setSource(id)} className={`${BUTTON} ${source === id ? TONE.cyan : TONE.plain}`}>{label}</button>
            ))}
            <span className="w-2" />
            <button type="button" onClick={() => setAllPhases(false)} className={`${BUTTON} ${allPhases ? TONE.plain : TONE.cyan}`}>DIESE PHASE</button>
            <button type="button" onClick={() => setAllPhases(true)} className={`${BUTTON} ${allPhases ? TONE.cyan : TONE.plain}`}>ALLE PHASEN</button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2 tabular-nums" data-testid="trade-metrics">
          <Value label="Netto" value={trades.length ? signedUsd(m.netPnlUsd) : '–'} color={!trades.length ? undefined : m.netPnlUsd >= 0 ? GREEN : RED} />
          <Value label="Treffer" value={pct(m.winRatePct)} />
          <Value label="Profit-Faktor" value={m.profitFactor === null ? '–' : m.profitFactor.toFixed(2)} />
          <Value label="Ø Gewinn" value={usd(m.avgWinUsd)} color={GREEN} />
          <Value label="Ø Verlust" value={m.avgLossUsd === null ? '–' : usd(-m.avgLossUsd)} color={RED} />
          <Value label="Größter Rückgang" value={trades.length ? usd(m.maxDrawdownUsd) : '–'} />
          <Value label="Kosten" value={trades.length ? usd(m.feesUsd) : '–'} />
          <Value label="Trades" value={trades.length} />
        </div>
        {trades.length > 0 && (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse tabular-nums text-[11px]">
              <thead>
                <tr className="border-b border-[#1E2634] text-[10px] text-[#8B95A5]">
                  <th className="py-1 pr-2">ZEIT / PHASE</th>
                  <th className="py-1 pr-2">SEITE</th>
                  <th className="py-1 pr-2">EINSTIEG DURCH</th>
                  <th className="py-1 pr-2">AUSSTIEG DURCH</th>
                  <th className="py-1 pr-2 text-right">EINSTIEG → AUSSTIEG</th>
                  <th className="py-1 pr-2 text-right">KOSTEN</th>
                  <th className="py-1 pr-2 text-right">× RISIKO</th>
                  <th className="py-1 text-right">NETTO</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]/60">
                {trades.map((t) => (
                  <tr key={t.id} data-testid="closed-trade">
                    <td className="py-1 pr-2 text-[#8B95A5]">{dateTime(t.exitTime)} · P{t.phase}</td>
                    <td className={`py-1 pr-2 font-bold ${t.side === 'LONG' ? GREEN : RED}`}>{t.side}</td>
                    <td className="py-1 pr-2 text-[#8B95A5]">{t.entryReason || (t.source === 'MANUAL' ? 'Von Hand' : 'Strategie')}</td>
                    <td className="py-1 pr-2 text-[#8B95A5]">{EXIT_REASONS[t.exitReason] || t.exitReason}</td>
                    <td className="py-1 pr-2 text-right text-[#E6EDF3]">{price(t.entryPrice)} → {price(t.exitPrice)}</td>
                    <td className="py-1 pr-2 text-right text-[#F59E0B]">{usd(-t.feesAndSlippageUsd)}</td>
                    <td className="py-1 pr-2 text-right text-[#8B95A5]">{t.rMultiple === null ? '–' : t.rMultiple.toFixed(2)}</td>
                    <td className={`py-1 text-right font-bold ${t.netPnlUsd >= 0 ? GREEN : RED}`}>{signedUsd(t.netPnlUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bot and log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        <div className={`${BOX} space-y-1.5 text-[10px]`} data-testid="challenge-bot">
          <div className="font-bold uppercase text-[#E6EDF3]">EINGESETZTER BOT</div>
          <div className={`text-[11px] ${hasBot ? 'text-[#00E5FF]' : 'text-[#F59E0B]'}`}>{botLabel(s)}</div>
          <div className="text-[#8B95A5]">
            {!s.engine && 'Diese Challenge stammt aus der Zeit vor den echten Strategien und handelt nach den alten Vorlagen.'}
            {s.run && `${s.run.isScript ? 'Pine-Skript' : 'Eingebaute Strategie'}, eingesetzt ${dateTime(s.run.attachedAt)}. Feste Kopie, spätere Änderungen im Terminal wirken hier nicht.`}
          </div>
          {s.run && s.run.inputs.length > 0 && (
            <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5">
              {s.run.inputs.map((input) => (
                <div key={input.title} className="flex justify-between gap-2 text-[#8B95A5]">
                  <span className="truncate" title={input.title}>{input.title}</span>
                  <span className="text-[#E6EDF3] tabular-nums">{typeof input.value === 'boolean' ? (input.value ? 'an' : 'aus') : String(input.value)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="text-[#8B95A5]">{s.lastSignalNote}</div>
        </div>
        <div className={`${BOX} space-y-1.5 text-[10px]`} data-testid="challenge-events">
          <div className="font-bold uppercase text-[#E6EDF3]">EREIGNISSE</div>
          {s.events?.length ? (
            <div className="max-h-56 overflow-y-auto space-y-0.5">
              {s.events.map((e, i) => (
                <div key={`${e.time}-${i}`} className={/^(Lücke|Keine Kursprüfung|Bot gestoppt)/.test(e.text) ? 'text-[#F59E0B]' : 'text-[#8B95A5]'}>
                  <span className="tabular-nums">{dateTime(e.time)}</span> {e.text}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[#8B95A5]">–</div>
          )}
        </div>
      </div>
    </div>
  );
};
