import React from 'react';
import {
  Mic,
  Pause,
  Play,
  SkipForward,
  RotateCcw,
  Maximize2,
  SlidersHorizontal,
  Globe,
  Radio,
  RefreshCw,
  AlertTriangle,
  Square,
  FileText,
  X,
  ThumbsUp,
  ThumbsDown,
  MessageSquarePlus,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { CmcIntelligencePayload } from '../types/terminal';
import {
  voiceCommentatorService,
  VoiceCommentatorSnapshot,
} from '../services/voiceCommentatorService';
import {
  voiceCommandListener,
  VoiceListenerSnapshot,
} from '../services/voiceCommandListener';

interface LiveCommentatorDeskProps {
  voiceSnap: VoiceCommentatorSnapshot;
  listenerSnap: VoiceListenerSnapshot;
  cmcData: CmcIntelligencePayload | null;
  activeSymbol: string;
  onOpenTeachModal: () => void;
  onEnterFullscreenStream: () => void;
}

export const LiveCommentatorDesk: React.FC<LiveCommentatorDeskProps> = ({
  voiceSnap,
  listenerSnap,
  cmcData,
  activeSymbol,
  onOpenTeachModal,
  onEnterFullscreenStream,
}) => {
  const activeOrLast = voiceSnap.currentItem || voiceSnap.history[0] || null;
  const isSpeaking = voiceSnap.status === 'SPEAKING';
  const isGenerating = voiceSnap.status === 'GENERATING';
  const criticalOnly = voiceSnap.prefs.criticalOnlyMode;
  const externalLogMode = voiceSnap.prefs.externalLogMode;
  const threeBarConfirm = voiceSnap.prefs.threeBarConfirmEnabled;
  const pendingConfirms = voiceSnap.pendingConfirmations || [];
  const lastConfirm = voiceSnap.confirmationHistory?.[0] || null;
  const activeDirective = voiceSnap.agentMemory?.activeUserDirective;
  const promptBusy = listenerSnap.isPromptCaptureActive || listenerSnap.isTranscribingPrompt;
  const displayError = listenerSnap.error || voiceSnap.lastError;
  const coach = voiceSnap.coachState;

  const [tipOpen, setTipOpen] = React.useState(false);
  const [tipDraft, setTipDraft] = React.useState('');
  const [feedbackBusy, setFeedbackBusy] = React.useState(false);
  const [feedbackNotice, setFeedbackNotice] = React.useState<string | null>(null);
  const [nowTick, setNowTick] = React.useState(() => Date.now());

  React.useEffect(() => {
    const t = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, []);

  const pionexRemainingSec = Math.max(0, Math.round((voiceSnap.nextPionexUpdateAt - nowTick) / 1000));
  const pionexMin = String(Math.floor(pionexRemainingSec / 60)).padStart(2, '0');
  const pionexSec = String(pionexRemainingSec % 60).padStart(2, '0');

  const canRateDispatch = Boolean(
    activeOrLast &&
      activeOrLast.eventId &&
      activeOrLast.spokenText &&
      !activeOrLast.spokenText.startsWith('Formuliere') &&
      !activeOrLast.spokenText.startsWith('Still —')
  );
  const alreadyRated = Boolean(
    activeOrLast?.eventId && coach.ratedEventIds.includes(activeOrLast.eventId)
  );
  const cadenceLabel =
    coach.cadenceStatus === 'ZU_ZURUECKHALTEND'
      ? 'GEDROSSELT!'
      : coach.cadenceStatus === 'AKTIV'
      ? 'AKTIV'
      : 'STABIL';
  const tierLabel =
    coach.confidenceTier === 'SOUVERAEN'
      ? 'SOUVERÄN'
      : coach.confidenceTier;

  const handleQuickRating = async (rating: 'CORRECT' | 'WRONG') => {
    if (!activeOrLast || !canRateDispatch || alreadyRated || feedbackBusy) return;
    setFeedbackBusy(true);
    setFeedbackNotice(null);
    try {
      await voiceCommentatorService.submitDispatchFeedback({
        eventId: activeOrLast.eventId,
        symbol: activeOrLast.symbol,
        spokenText: activeOrLast.spokenText,
        rating,
      });
      setFeedbackNotice(
        rating === 'CORRECT' ? '+5 Credits · Selbstbewusstsein steigt' : '-5 Credits · Lernhinweis aktiv'
      );
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : 'Feedback fehlgeschlagen');
    } finally {
      setFeedbackBusy(false);
    }
  };

  const handleTipSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTip = tipDraft.trim();
    if (!cleanTip || feedbackBusy) return;
    setFeedbackBusy(true);
    setFeedbackNotice(null);
    try {
      await voiceCommentatorService.submitDispatchFeedback({
        eventId: activeOrLast?.eventId,
        symbol: activeOrLast?.symbol || activeSymbol,
        spokenText: activeOrLast?.spokenText,
        rating: 'TIP',
        tipText: cleanTip,
      });
      setTipDraft('');
      setTipOpen(false);
      setFeedbackNotice('Coaching-Tipp für Sprecher gespeichert');
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : 'Tipp fehlgeschlagen');
    } finally {
      setFeedbackBusy(false);
    }
  };

  return (
    <div className="bg-[#07090E] border-b border-[#1B2230] p-2.5 space-y-2 shrink-0">
      {/* Top Bar: Desk Title + On-Air Status + Fullscreen YouTube Stream Button */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Mic
            className={`w-3.5 h-3.5 shrink-0 ${
              isSpeaking
                ? 'text-[#EF4444]'
                : voiceSnap.isVoiceModeActive
                ? 'text-[#089981]'
                : 'text-[#8B95A5]'
            }`}
          />
          <span className="text-[10px] font-bold tracking-wider uppercase text-[#E6EDF3] truncate">
            LIVE VOICE DESK
          </span>
          <span
            className={`text-[9px] font-mono font-bold whitespace-nowrap ${
              isSpeaking
                ? 'text-[#EF4444]'
                : isGenerating
                ? 'text-[#00E5FF]'
                : voiceSnap.isPaused
                ? 'text-[#F59E0B]'
                : voiceSnap.isVoiceModeActive
                ? 'text-[#089981]'
                : 'text-[#566173]'
            }`}
          >
            {isSpeaking
              ? 'ON AIR'
              : isGenerating
              ? 'TEXTET…'
              : voiceSnap.isPaused
              ? 'PAUSIERT'
              : voiceSnap.isVoiceModeActive
              ? 'BEREIT'
              : 'STIL 5 AUS'}
          </span>
        </div>

        <button
          type="button"
          onClick={onEnterFullscreenStream}
          title="Fullscreen Live-Kommentator Stream ohne Backtest- und Paper-Bereiche öffnen (YouTube Livestream)"
          className="px-2 py-0.5 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 border border-[#00E5FF]/60 text-[#00E5FF] text-[9px] font-mono font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Maximize2 className="w-2.5 h-2.5" />
          <span>LIVESTREAM</span>
        </button>
      </div>

      {/* Quick Activation Banner when user is not yet on 5th Sound Style */}
      {!voiceSnap.isVoiceModeActive && (
        <div className="flex items-center justify-between gap-2 px-2 py-1 bg-[#0C1017] border border-[#1B2230] text-[10px]">
          <span className="text-[#8B95A5] truncate">
            5. Sound-Stil für Funkspruch-Agent aktivieren
          </span>
          <button
            type="button"
            onClick={() => {
              voiceCommentatorService.activateVoiceMode();
              voiceCommentatorService.rebuildDispatchFromMemory({ cmcData });
            }}
            className="px-2 py-0.5 bg-[#089981]/20 border border-[#089981] text-[#089981] font-mono font-bold text-[9px] whitespace-nowrap shrink-0"
          >
            AKTIVIEREN
          </button>
        </div>
      )}

      {/* Live Transcript Box */}
      <div className="bg-[#0C1017] border border-[#1B2230] p-2 space-y-1">
        {activeOrLast ? (
          <>
            <div className="flex items-center justify-between text-[9px] font-mono tabular-nums text-[#8B95A5]">
              <div className="flex items-center gap-1.5 min-w-0 truncate">
                <span>{activeOrLast.timeFormatted}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#00E5FF] font-bold">{activeOrLast.symbol}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeOrLast.generatedBy === 'gemini'
                    ? 'Funkspruch-Agent'
                    : activeOrLast.generatedBy === 'external_log'
                    ? 'Input-Log'
                    : activeOrLast.generatedBy === 'memory_fallback'
                    ? 'Gedächtnis-Klartext'
                    : activeOrLast.generatedBy === 'custom_clip'
                    ? 'Eigener Clip'
                    : 'Live-Desk'}
                </span>
              </div>
              {voiceSnap.queue.length > 0 && (
                <span className="text-[#F59E0B] shrink-0">+{voiceSnap.queue.length} Queue</span>
              )}
            </div>
            <p className="text-[11px] leading-snug text-[#E6EDF3] line-clamp-3">
              {activeOrLast.spokenText}
            </p>
            {activeOrLast.metaFactSummary && (
              <div className="text-[9px] font-mono text-[#8B95A5] truncate pt-0.5 border-t border-[#1B2230]/70">
                {activeOrLast.metaFactSummary}
              </div>
            )}
          </>
        ) : (
          <div className="text-[10px] text-[#8B95A5] leading-snug">
            Zentraler Funkspruch-Agent mit Sitzungs-Gedächtnis wartet auf relevante Marktbewegungen oder deinen Sprach-Prompt.
          </div>
        )}
      </div>

      {/* Sprecher-Coach, Credits & Feedback Bar */}
      <div className="bg-[#0C1017] border border-[#1B2230] px-2 py-1.5 space-y-1">
        <div className="flex items-center justify-between gap-1 text-[9px] font-mono tabular-nums text-[#8B95A5]">
          <div className="truncate">
            Credits <span className="text-[#089981] font-bold">{coach.credits}</span>
            <span aria-hidden="true"> · </span>
            Treffer{' '}
            <span className="text-[#E6EDF3] font-bold">
              {coach.verifiedCorrectCount}/{coach.invalidatedCount}
            </span>
            <span aria-hidden="true"> · </span>
            Mut{' '}
            <span
              className={`font-bold ${
                coach.confidenceScore >= 66
                  ? 'text-[#00E5FF]'
                  : coach.confidenceScore >= 42
                  ? 'text-[#E6EDF3]'
                  : 'text-[#F59E0B]'
              }`}
            >
              {coach.confidenceScore}/100 ({tierLabel})
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => voiceCommentatorService.triggerPionexFiveMinuteUpdate(undefined, true)}
              title="Pionex 5-Minuten-Radar sofort ausführen"
              className="text-[#F97316] hover:text-[#FBBF24] font-bold whitespace-nowrap"
            >
              Pionex 5m {pionexMin}:{pionexSec}
            </button>
            <span
              className={`font-bold ${
                coach.cadenceStatus === 'ZU_ZURUECKHALTEND'
                  ? 'text-[#EF4444]'
                  : coach.cadenceStatus === 'AKTIV'
                  ? 'text-[#089981]'
                  : 'text-[#8B95A5]'
              }`}
              title="Anti-Reward-Hacking Kadenz-Prüfung: verhindert künstliches Verstummen auf echte Impulse"
            >
              Kadenz {cadenceLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              disabled={!canRateDispatch || alreadyRated || feedbackBusy}
              onClick={() => void handleQuickRating('CORRECT')}
              title={
                alreadyRated
                  ? 'Diese Aussage wurde bereits bewertet'
                  : 'Aussage als treffend bestätigen (+5 Credits, erhöht Selbstbewusstsein)'
              }
              className="px-1.5 py-0.5 border border-[#089981]/50 bg-[#089981]/10 hover:bg-[#089981]/20 disabled:opacity-40 disabled:cursor-not-allowed text-[#089981] text-[9px] font-mono font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <ThumbsUp className="w-2.5 h-2.5 shrink-0" />
              <span>Richtig (+5)</span>
            </button>
            <button
              type="button"
              disabled={!canRateDispatch || alreadyRated || feedbackBusy}
              onClick={() => void handleQuickRating('WRONG')}
              title={
                alreadyRated
                  ? 'Diese Aussage wurde bereits bewertet'
                  : 'Aussage als ungenau/invalidiert melden (-5 Credits, passt Formulierung an)'
              }
              className="px-1.5 py-0.5 border border-[#EF4444]/40 bg-[#EF4444]/10 hover:bg-[#EF4444]/20 disabled:opacity-40 disabled:cursor-not-allowed text-[#EF4444] text-[9px] font-mono font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <ThumbsDown className="w-2.5 h-2.5 shrink-0" />
              <span>Falsch</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setTipOpen((v) => !v)}
            title="Eigenen Coaching-Tipp für zukünftige Funksprüche hinterlegen"
            className={`px-1.5 py-0.5 border text-[9px] font-mono font-bold flex items-center gap-1 whitespace-nowrap shrink-0 ${
              tipOpen
                ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
                : 'border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
            }`}
          >
            <MessageSquarePlus className="w-2.5 h-2.5 shrink-0" />
            <span>+ Tipp</span>
          </button>
        </div>

        {tipOpen && (
          <form onSubmit={(e) => void handleTipSubmit(e)} className="flex items-center gap-1 pt-0.5">
            <input
              type="text"
              value={tipDraft}
              onChange={(e) => setTipDraft(e.target.value)}
              placeholder="Tipp für Sprecher (z. B. Gegenwind kurz nennen)…"
              maxLength={180}
              className="flex-1 min-w-0 px-1.5 py-0.5 bg-[#07090E] border border-[#1B2230] focus:border-[#00E5FF] outline-none text-[10px] text-[#E6EDF3] placeholder:text-[#566173]"
            />
            <button
              type="submit"
              disabled={!tipDraft.trim() || feedbackBusy}
              className="px-1.5 py-0.5 border border-[#00E5FF]/60 bg-[#00E5FF]/15 hover:bg-[#00E5FF]/25 disabled:opacity-40 text-[#00E5FF] text-[9px] font-mono font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Send className="w-2.5 h-2.5" />
              <span>Senden</span>
            </button>
          </form>
        )}

        {(feedbackNotice || coach.activeCoachingTips[0]) && (
          <div
            className={`text-[9px] font-mono truncate ${
              feedbackNotice ? 'text-[#00E5FF]' : 'text-[#8B95A5]'
            }`}
            title={feedbackNotice || coach.activeCoachingTips[0]}
          >
            {feedbackNotice ? feedbackNotice : `Tipp: ${coach.activeCoachingTips[0]}`}
          </div>
        )}
      </div>

      {/* 4 Dedicated Agent Control Buttons (2x2 clean grid inside 295px aside) */}
      <div className="grid grid-cols-2 gap-1">
        <button
          type="button"
          onClick={() => voiceCommentatorService.rebuildDispatchFromMemory({ cmcData })}
          title="Aussage sofort aus Sitzungs-Gedächtnis und Live-Marktdaten neu bauen"
          className="px-1.5 py-1 border border-[#00E5FF]/50 bg-[#00E5FF]/10 hover:bg-[#00E5FF]/20 text-[#00E5FF] text-[9px] font-mono font-bold flex items-center justify-center gap-1 whitespace-nowrap"
        >
          <RefreshCw className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate">Aus Gedächtnis neu</span>
        </button>

        <button
          type="button"
          onClick={() => voiceCommentatorService.toggleCriticalOnlyMode()}
          title="Nur kritische Warnungen, Brüche und Klartext sprechen"
          className={`px-1.5 py-1 border text-[9px] font-mono font-bold flex items-center justify-center gap-1 whitespace-nowrap ${
            criticalOnly
              ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#F59E0B]'
              : 'border-[#1B2230] bg-[#0C1017] text-[#E6EDF3] hover:border-[#F59E0B]/60'
          }`}
        >
          <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate">Nur Warnungen</span>
        </button>

        <button
          type="button"
          disabled={listenerSnap.isTranscribingPrompt}
          onClick={() => void voiceCommandListener.toggleVoicePromptCapture()}
          title="Mikrofon für freien Sprach-Prompt oder Fokus-Regel aktivieren"
          className={`px-1.5 py-1 border text-[9px] font-mono font-bold flex items-center justify-center gap-1 whitespace-nowrap ${
            listenerSnap.isPromptCaptureActive
              ? 'border-[#EF4444] bg-[#EF4444]/20 text-[#EF4444]'
              : listenerSnap.isTranscribingPrompt
              ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#F59E0B]'
              : 'border-[#089981]/60 bg-[#089981]/15 hover:bg-[#089981]/25 text-[#089981]'
          }`}
        >
          {listenerSnap.isPromptCaptureActive ? (
            <Square className="w-2.5 h-2.5 shrink-0" />
          ) : (
            <Mic className="w-2.5 h-2.5 shrink-0" />
          )}
          <span className="truncate">
            {listenerSnap.isTranscribingPrompt
              ? 'Transkribiere…'
              : listenerSnap.isPromptCaptureActive
              ? 'Zuhören… (Stopp)'
              : 'Sprach-Prompt'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => voiceCommentatorService.toggleExternalLogMode()}
          title="Modus Externer Input-Log: liest Nachrichten von POST /api/commentary/external-log direkt vor (ohne KI-Verbrauch)"
          className={`px-1.5 py-1 border text-[9px] font-mono font-bold flex items-center justify-center gap-1 whitespace-nowrap ${
            externalLogMode
              ? 'border-[#00E5FF] bg-[#00E5FF]/20 text-[#00E5FF]'
              : 'border-[#1B2230] bg-[#0C1017] text-[#E6EDF3] hover:border-[#00E5FF]/60'
          }`}
        >
          <FileText className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate">Externer Input Log</span>
        </button>

        <button
          type="button"
          onClick={() => voiceCommentatorService.toggleThreeBarConfirm()}
          title="3-Bar-Bestätigung (30–60s/Bar): hält Ansagen zurück, bis der Ausbruch über 3 Bars valide bleibt"
          className={`col-span-2 px-1.5 py-1 border text-[9px] font-mono font-bold flex items-center justify-center gap-1 whitespace-nowrap ${
            threeBarConfirm
              ? 'border-[#089981]/60 bg-[#089981]/15 text-[#089981]'
              : 'border-[#1B2230] bg-[#0C1017] text-[#8B95A5] hover:border-[#089981]/40'
          }`}
        >
          <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
          <span>3-Bar-Prüfung: {threeBarConfirm ? 'AKTIV (30–60s/Bar)' : 'AUS'}</span>
          {pendingConfirms.length > 0 && (
            <span className="text-[#F59E0B] tabular-nums">· {pendingConfirms.length} wartend</span>
          )}
        </button>
      </div>

      {/* Host-only 3-Bar confirmation buffer (never sent to audience before 3/3 valid) */}
      {(pendingConfirms.length > 0 || lastConfirm) && (
        <div className="bg-[#07090E] border border-[#1B2230] px-2 py-1 space-y-0.5 text-[9px] font-mono tabular-nums">
          {pendingConfirms.slice(0, 3).map((item) => {
            const remSec = Math.max(0, Math.ceil((item.nextCheckDueAt - nowTick) / 1000));
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-1 text-[#E6EDF3]"
                title={`Wartet auf ${item.requiredBars}/${item.requiredBars} valide Bars vor Ausstrahlung · ${item.headline}`}
              >
                <span className="truncate">
                  <span className={item.direction === 'UP' ? 'text-[#089981] font-bold' : 'text-[#F23645] font-bold'}>
                    {item.symbol} {item.direction === 'UP' ? '↑' : '↓'}
                  </span>{' '}
                  <span className="text-[#F59E0B] font-bold">
                    {item.validBars}/{item.requiredBars} Bars
                  </span>
                </span>
                <span className="text-[#8B95A5] shrink-0">
                  {item.moveFromAnchorPct >= 0 ? '+' : ''}
                  {item.moveFromAnchorPct.toFixed(2)}% · {remSec}s
                </span>
              </div>
            );
          })}
          {pendingConfirms.length === 0 && lastConfirm && (
            <div
              className="flex items-center justify-between gap-1 text-[#8B95A5] truncate"
              title={lastConfirm.reason || lastConfirm.headline}
            >
              <span className="truncate">
                Check:{' '}
                <span
                  className={
                    lastConfirm.status === 'CONFIRMED'
                      ? 'text-[#089981] font-bold'
                      : 'text-[#F23645] font-bold'
                  }
                >
                  {lastConfirm.symbol}{' '}
                  {lastConfirm.status === 'CONFIRMED'
                    ? 'FREI (3/3)'
                    : lastConfirm.modelDecision === 'BLOCKED_MODEL'
                    ? 'XGB BLOCK'
                    : 'VERWORFEN'}
                </span>
              </span>
              {typeof lastConfirm.modelScore === 'number' && (
                <span className="text-[#00E5FF] shrink-0">
                  {lastConfirm.isShadowMode ? 'S·' : ''}p={lastConfirm.modelScore.toFixed(2)}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Active User Voice Directive Banner */}
      {activeDirective && (
        <div className="flex items-center justify-between gap-1.5 px-2 py-1 bg-[#089981]/10 border border-[#089981]/40 text-[9px] font-mono text-[#E6EDF3]">
          <span className="truncate">
            Direktive: <span className="text-[#089981] font-bold">{activeDirective}</span>
          </span>
          <button
            type="button"
            onClick={() => void voiceCommentatorService.clearUserVoiceDirective()}
            title="Sprach-Direktive löschen"
            className="text-[#8B95A5] hover:text-[#EF4444] shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* External Input Log Helper Line when active */}
      {externalLogMode && (
        <div className="px-2 py-1 bg-[#0C1017] border border-[#00E5FF]/40 text-[9px] font-mono text-[#00E5FF] truncate">
          Input-Log aktiv · POST /api/commentary/external-log
        </div>
      )}

      {/* Controls Strip + Teach Modal Trigger */}
      <div className="flex items-center justify-between gap-1 flex-wrap">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => voiceCommentatorService.togglePause()}
            title={voiceSnap.isPaused ? 'Kommentator fortsetzen' : 'Kommentator pausieren'}
            className={`px-1.5 py-1 border text-[9px] font-mono flex items-center gap-1 whitespace-nowrap ${
              voiceSnap.isPaused
                ? 'border-[#F59E0B] text-[#F59E0B] bg-[#F59E0B]/15'
                : 'border-[#1B2230] text-[#E6EDF3] bg-[#0C1017] hover:border-[#00E5FF]'
            }`}
          >
            {voiceSnap.isPaused ? <Play className="w-2.5 h-2.5" /> : <Pause className="w-2.5 h-2.5" />}
            <span>{voiceSnap.isPaused ? 'WEITER' : 'PAUSE'}</span>
          </button>

          <button
            type="button"
            onClick={() => voiceCommentatorService.skipCurrent()}
            title="Aktuelle Meldung überspringen"
            className="p-1 border border-[#1B2230] bg-[#0C1017] text-[#8B95A5] hover:text-[#E6EDF3]"
          >
            <SkipForward className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => voiceCommentatorService.replayLast()}
            title="Letzten Bericht wiederholen"
            className="p-1 border border-[#1B2230] bg-[#0C1017] text-[#8B95A5] hover:text-[#E6EDF3]"
          >
            <RotateCcw className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => voiceCommentatorService.announceCmcMarketPulse(cmcData, activeSymbol)}
            title="CMC & DEX Markt-Überblick jetzt vorlesen"
            className="px-1.5 py-1 border border-[#1B2230] bg-[#0C1017] text-[#60A5FA] hover:border-[#60A5FA] text-[9px] font-mono flex items-center gap-1 whitespace-nowrap"
          >
            <Globe className="w-2.5 h-2.5" />
            <span>CMC</span>
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (listenerSnap.isListening && !promptBusy) {
                voiceCommandListener.stop();
              } else if (!listenerSnap.isListening) {
                void voiceCommandListener.start();
              }
            }}
            title="Dauer-Mikrofon für angelernte Kurzbefehle ein-/ausschalten"
            className={`px-1.5 py-1 border text-[9px] font-mono flex items-center gap-1 whitespace-nowrap ${
              listenerSnap.isListening
                ? 'border-[#F59E0B] text-[#F59E0B] bg-[#F59E0B]/15'
                : 'border-[#1B2230] text-[#8B95A5] bg-[#0C1017] hover:text-[#E6EDF3]'
            }`}
          >
            <Radio className="w-2.5 h-2.5" />
            <span>{listenerSnap.isListening ? 'MIC AN' : 'MIC'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenTeachModal}
            title="Sprachbefehle anlernen und eigene Event-Audio-Clips aufnehmen"
            className="px-1.5 py-1 border border-[#089981]/60 bg-[#089981]/15 text-[#089981] hover:bg-[#089981]/25 text-[9px] font-mono font-bold flex items-center gap-1 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-2.5 h-2.5" />
            <span>BEFEHLE &amp; CLIPS</span>
          </button>
        </div>
      </div>

      {listenerSnap.lastMatchedLabel && (
        <div className="text-[9px] font-mono text-[#F59E0B] truncate">
          {listenerSnap.lastMatchedLabel}
        </div>
      )}

      {displayError && (
        <div className="text-[9px] font-mono text-[#EF4444] truncate" title={displayError}>
          {displayError}
        </div>
      )}
    </div>
  );
};
