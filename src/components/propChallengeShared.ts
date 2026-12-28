import type { LivePaperChallengeSession, LivePaperTradeLog } from '../types/terminal';

export const GREEN = 'text-[#089981]';
export const RED = 'text-[#F23645]';
const GREY = 'text-[#8B95A5]';

export function liveStatusMeta(status: LivePaperChallengeSession['status']): { label: string; colorClass: string } {
  switch (status) {
    case 'ACTIVE':
      return { label: 'AKTIV · LIVE-OHLC', colorClass: GREEN };
    case 'PAUSED':
      return { label: 'PAUSIERT', colorClass: 'text-[#F59E0B]' };
    case 'PASSED_FUNDED':
      return { label: 'BESTANDEN · FUNDED', colorClass: GREEN };
    case 'FAILED_DAILY_LOSS':
      return { label: 'GESCHEITERT · DAILY LOSS', colorClass: RED };
    case 'FAILED_MAX_DRAWDOWN':
      return { label: 'GESCHEITERT · MAX DRAWDOWN', colorClass: RED };
    case 'TIMED_OUT':
      return { label: 'GESCHEITERT · TIMEOUT', colorClass: RED };
    case 'ABANDONED':
      return { label: 'ABGEBROCHEN', colorClass: GREY };
    default:
      return { label: 'NEUER VERSUCH', colorClass: GREY };
  }
}

export const isValidChallenge = (s: { status: LivePaperChallengeSession['status'] }) =>
  s.status === 'ACTIVE' || s.status === 'PAUSED';

/** Name of the bot in the challenge, or that there is none. */
export const botLabel = (s: LivePaperChallengeSession): string =>
  !s.engine ? `${s.strategy.name} (alte Logik)` : s.run ? s.run.strategyName : 'Kein Bot eingesetzt';

export const usd = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '–'
    : `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export const signedUsd = (v: number): string => `${v >= 0 ? '+' : ''}${usd(v)}`;
export const pct = (v: number | null | undefined, digits = 1): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '–' : `${v.toFixed(digits)}%`;
export const price = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: v < 1 ? 8 : v < 100 ? 5 : 2 });
export const dateTime = (t: number): string => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });

export const EXIT_REASONS: Record<LivePaperTradeLog['exitReason'], string> = {
  TP: 'Ziel erreicht',
  SL: 'Stop erreicht',
  MANUAL: 'Von Hand beendet',
  RULE_BREACH: 'Challenge-Regel',
  PHASE_COMPLETE: 'Phase bestanden',
  STRATEGY: 'Strategie',
  STRATEGY_STOPPED: 'Bot gestoppt',
  CHALLENGE_ENDED: 'Challenge beendet',
};

/** What is used and left of the rules. null where the challenge has no such rule. */
export function challengeRules(s: LivePaperChallengeSession) {
  const account = s.preset.accountSizeUsd;
  const rule = (limit: number, left: number) => ({
    limit,
    left: Math.max(0, left),
    leftPct: (Math.max(0, left) / account) * 100,
    usedShare: limit > 0 ? Math.min(1, Math.max(0, (limit - left) / limit)) : 0,
  });
  const goal = s.phaseTargetUsd - account;
  return {
    daily: s.preset.maxDailyLossPct > 0 ? rule(s.dailyBaselineUsd - s.dailyFloorUsd, s.equityUsd - s.dailyFloorUsd) : null,
    total: rule(account * (s.preset.maxTotalLossPct / 100), s.equityUsd - s.drawdownFloorUsd),
    target: {
      goal,
      missing: Math.max(0, s.phaseTargetUsd - s.equityUsd),
      share: goal > 0 ? Math.min(1, Math.max(0, (s.equityUsd - account) / goal)) : 0,
    },
  };
}
