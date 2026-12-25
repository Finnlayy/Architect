/**
 * OMEGA NIO — Single Context-Aware Radio Dispatch Agent (Server-Side)
 *
 * One unified server-side agent (`gemini-4-hydrogen`) authors ALL spoken market dispatches:
 *  - Maintains a bounded Session Narrative Memory (`marketStorySummary`, per-symbol `symbolArcs`
 *    with trend-shift history, `dispatchHistory` of the last 20 dispatches, and `activeUserDirective`)
 *  - Produces ultra-short German radio dispatches ("Funkspruch für unterwegs", 1–2 crisp sentences)
 *    that explicitly build on prior dispatches and trend shifts
 *  - Provides `gemini-3.5-transcribe` server-side audio transcription fallback for Voice Prompt Mic
 *  - Honors `criticalOnlyMode` ("Nur kritische Warnungen / Klartext") and never masks upstream
 *    Gemini quota/API errors with silent routine boilerplate
 */
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  CommentaryBundledItem,
  CommentaryCategory,
  CommentaryGenerateRequest,
  CommentaryGenerateResponse,
  CommentaryMode,
  CommentaryPillar,
  ExternalVoiceLogEntry,
  VoiceAgentCoachState,
  VoiceAgentDispatchEntry,
  VoiceAgentEventType,
  VoiceAgentMemoryState,
  VoiceAgentSymbolArc,
  VoiceCoachCadenceStatus,
  VoiceCoachConfidenceTier,
  VoiceCoachFeedbackEntry,
  VoiceCoachRating,
  VoiceCoachSymbolStat,
} from '../types/terminal';
import {
  buildPredictionFollowUpSentence,
  buildRemoteCueSentence,
  formatSpokenPct,
  inferCueDirectionFromText,
  isQuietWaitText,
  normalizeWindowLabel,
  PredictionFollowUpOutcome,
  RemoteCueDirection,
  toSpokenAssetName,
  toSpokenVenuePhrase,
} from '../utils/spokenMarketNames';

const GEMINI_AGENT_MODEL = 'gemini-4-hydrogen';
const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
let geminiQuotaBlockedUntilMs = 0;
const CACHE_TTL_MS = 90 * 1000;
const MAX_CACHE_ENTRIES = 80;
const MAX_DISPATCH_HISTORY = 20;
const MAX_SYMBOL_ARCS = 24;
const MAX_TREND_HOPS = 8;
const MAX_EXTERNAL_LOG_ENTRIES = 60;
const MAX_COACH_FEEDBACK_HISTORY = 24;
const MAX_COACH_TIPS = 5;
const MAX_COACH_SYMBOL_STATS = 16;
const MAX_RATED_EVENT_IDS = 180;
const COACH_STORE_PATH = path.resolve(process.cwd(), 'data', 'voice-coach-state.json');

const STRICT_BLOCKED_KEYWORDS = [
  'paper_book',
  'paper book',
  'paper-book',
  'paper_fill',
  'paper fill',
  'order_fill',
  'order-fill',
  'backtest',
  'bt equity',
  'simulated balance',
];

const OUTCOME_RESTRICTED_KEYWORDS = [
  'take_profit',
  'stop_loss',
  'take-profit',
  'stop-loss',
];

const ALLOWED_CATEGORIES: Set<CommentaryCategory> = new Set([
  'CHRONICLE',
  'HEADLINE',
  'DEX_FLOW',
  'MARKET_PULSE',
]);

const ALLOWED_MODES: Set<CommentaryMode> = new Set([
  'SINGLE_EVENT',
  'MULTI_FEED_BUNDLE',
  'BALANCED_DIGEST',
]);

const ALLOWED_PILLARS: Set<CommentaryPillar> = new Set(['PIONEX', 'SCREENER', 'NEWS']);

const ALLOWED_AGENT_EVENTS: Set<VoiceAgentEventType> = new Set([
  'MARKET_SIGNAL',
  'DIGEST_CHECK',
  'BRIEFING_30M',
  'DEBATE_VERDICT',
  'PREDICTION_INVALIDATED',
  'PREDICTION_RECHECK_15M',
  'PREDICTION_OUTCOME_30M',
  'MEMORY_REBUILD',
  'USER_VOICE_PROMPT',
  'TRADE_FAZIT',
]);

interface CachedEntry {
  response: CommentaryGenerateResponse;
  expiresAt: number;
}

const commentaryCache = new Map<string, CachedEntry>();
const externalInputLog: ExternalVoiceLogEntry[] = [];
let externalLogSeq = 1;

// Single authoritative Session Narrative Memory for the Context-Aware Agent
const sessionMemory: {
  marketStorySummary: string;
  activeUserDirective: string | null;
  symbolArcs: Map<string, VoiceAgentSymbolArc>;
  dispatchHistory: VoiceAgentDispatchEntry[];
  lastUpdatedAt: number;
} = {
  marketStorySummary: 'Sitzung gestartet — noch keine Marktlage angesagt.',
  activeUserDirective: null,
  symbolArcs: new Map(),
  dispatchHistory: [],
  lastUpdatedAt: Date.now(),
};

let sharedAiClient: GoogleGenAI | null = null;
let sharedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!sharedAiClient || sharedApiKey !== apiKey) {
    sharedApiKey = apiKey;
    sharedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAiClient;
}

function cleanText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function clampNumber(input: unknown, fallback = 0): number {
  if (typeof input !== 'number' || !Number.isFinite(input)) return fallback;
  return input;
}

function normalizeAssetKey(symbol: string): string {
  return (symbol || '')
    .toUpperCase()
    .replace(/USDT\.P|\/USD|\/USDT|\/EUR|USDT|USD/g, '')
    .replace(/[^A-Z0-9]/g, '') || 'BTC';
}

function formatTimeHm(ts = Date.now()): string {
  return new Date(ts).toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function containsBlockedDomainTerm(raw: string, allowOutcomeTerms = false): boolean {
  const lower = raw.toLowerCase();
  if (STRICT_BLOCKED_KEYWORDS.some((kw) => lower.includes(kw))) {
    return true;
  }
  if (!allowOutcomeTerms && OUTCOME_RESTRICTED_KEYWORDS.some((kw) => lower.includes(kw))) {
    return true;
  }
  return false;
}

function normalizeSourceName(raw?: string, eventType?: string): string {
  const s = (raw || '').trim();
  const upper = s.toUpperCase();
  if (upper.includes('YAHOO') || eventType === 'YAHOO_NEWS') return 'Yahoo Finance';
  if (upper.includes('MSN') || eventType === 'MSN_NEWS') return 'MSN Finance';
  if (upper.includes('PIONEX PERP')) return 'Pionex Perp';
  if (upper.includes('PIONEX SPOT')) return 'Pionex Spot';
  if (upper.includes('PIONEX') || eventType === 'PIONEX_SCAN') return 'Pionex Scanner';
  if (upper === 'KRAKEN') return 'Kraken Screener';
  if (upper.includes('DEX') || eventType === 'CMC_DEX_FLOW') return s || 'DexScreener On-Chain';
  if (upper.includes('CMC') || eventType === 'CMC_HEADLINE') return 'CoinMarketCap';
  return s || 'Live Screener';
}

function sanitizeSpeakableOutput(raw: string, maxChars = 320): string {
  const cleaned = raw
    .replace(/[*`#>|[\]]/g, '')
    .replace(/\b(RVOL_SPIKE|HIGH_OF_DAY|ZSCORE_BREAK|SHADOW_TRIGGER)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  const slice = cleaned.slice(0, maxChars);
  const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  return lastPeriod > maxChars * 0.45 ? slice.slice(0, lastPeriod + 1).trim() : slice.trim();
}

function computeConfidenceTier(score: number): VoiceCoachConfidenceTier {
  if (score >= 85) return 'SOUVERAEN';
  if (score >= 66) return 'SELBSTBEWUSST';
  if (score >= 42) return 'SOLIDE';
  return 'AUFBAUEND';
}

function createDefaultCoachState(): VoiceAgentCoachState {
  return {
    credits: 0,
    lifetimeCreditsEarned: 0,
    lifetimeCreditsLost: 0,
    confidenceScore: 55,
    confidenceTier: 'SOLIDE',
    verifiedCorrectCount: 0,
    invalidatedCount: 0,
    stalledCount: 0,
    missedOpportunityCount: 0,
    recentCadenceDispatches30m: 0,
    cadenceStatus: 'AUSGEWOGEN',
    streakCount: 0,
    activeCoachingTips: [
      'Bei Gegen-Impulsen zum 24h-Trend den Gegenwind kurz benennen, statt normale Impulse zu verschweigen.',
    ],
    symbolAccuracy: [],
    recentFeedback: [],
    ratedEventIds: [],
    lastUpdatedAt: Date.now(),
  };
}

let inMemoryCoachState: VoiceAgentCoachState | null = null;

function loadCoachStore(): VoiceAgentCoachState {
  if (inMemoryCoachState) return inMemoryCoachState;
  try {
    if (fs.existsSync(COACH_STORE_PATH)) {
      const raw = fs.readFileSync(COACH_STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<VoiceAgentCoachState>;
      const score = Math.max(15, Math.min(100, Number(parsed.confidenceScore ?? 55) || 55));
      inMemoryCoachState = {
        credits: Math.max(0, Number(parsed.credits ?? 0) || 0),
        lifetimeCreditsEarned: Math.max(0, Number(parsed.lifetimeCreditsEarned ?? 0) || 0),
        lifetimeCreditsLost: Math.max(0, Number(parsed.lifetimeCreditsLost ?? 0) || 0),
        confidenceScore: score,
        confidenceTier: computeConfidenceTier(score),
        verifiedCorrectCount: Math.max(0, Number(parsed.verifiedCorrectCount ?? 0) || 0),
        invalidatedCount: Math.max(0, Number(parsed.invalidatedCount ?? 0) || 0),
        stalledCount: Math.max(0, Number(parsed.stalledCount ?? 0) || 0),
        missedOpportunityCount: Math.max(0, Number(parsed.missedOpportunityCount ?? 0) || 0),
        recentCadenceDispatches30m: 0,
        cadenceStatus: 'AUSGEWOGEN',
        streakCount: Number(parsed.streakCount ?? 0) || 0,
        activeCoachingTips: Array.isArray(parsed.activeCoachingTips)
          ? parsed.activeCoachingTips.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, MAX_COACH_TIPS)
          : createDefaultCoachState().activeCoachingTips,
        symbolAccuracy: Array.isArray(parsed.symbolAccuracy)
          ? parsed.symbolAccuracy.slice(0, MAX_COACH_SYMBOL_STATS)
          : [],
        recentFeedback: Array.isArray(parsed.recentFeedback)
          ? parsed.recentFeedback.slice(0, MAX_COACH_FEEDBACK_HISTORY)
          : [],
        ratedEventIds: Array.isArray(parsed.ratedEventIds)
          ? parsed.ratedEventIds.filter((x): x is string => typeof x === 'string').slice(-MAX_RATED_EVENT_IDS)
          : [],
        lastUpdatedAt: Number(parsed.lastUpdatedAt ?? Date.now()) || Date.now(),
      };
      return inMemoryCoachState;
    }
  } catch {
    // Fall through to default state
  }
  inMemoryCoachState = createDefaultCoachState();
  saveCoachStore();
  return inMemoryCoachState;
}

function saveCoachStore(): void {
  if (!inMemoryCoachState) return;
  try {
    fs.mkdirSync(path.dirname(COACH_STORE_PATH), { recursive: true });
    const tmp = `${COACH_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(inMemoryCoachState, null, 2), 'utf-8');
    fs.renameSync(tmp, COACH_STORE_PATH);
  } catch {
    // Non-fatal on ephemeral FS
  }
}

function computeCadenceMetrics(store: VoiceAgentCoachState): {
  recentCadenceDispatches30m: number;
  cadenceStatus: VoiceCoachCadenceStatus;
} {
  const cutoff = Date.now() - 30 * 60_000;
  const recentCount = sessionMemory.dispatchHistory.filter((d) => d.timestamp >= cutoff).length;
  let cadenceStatus: VoiceCoachCadenceStatus = 'AUSGEWOGEN';
  if (store.missedOpportunityCount >= 2 && recentCount <= 2) {
    cadenceStatus = 'ZU_ZURUECKHALTEND';
  } else if (recentCount >= 4) {
    cadenceStatus = 'AKTIV';
  }
  return { recentCadenceDispatches30m: recentCount, cadenceStatus };
}

export function getVoiceAgentCoachState(): VoiceAgentCoachState {
  const store = loadCoachStore();
  const cadence = computeCadenceMetrics(store);
  store.recentCadenceDispatches30m = cadence.recentCadenceDispatches30m;
  store.cadenceStatus = cadence.cadenceStatus;
  store.confidenceTier = computeConfidenceTier(store.confidenceScore);
  return {
    ...store,
    activeCoachingTips: [...store.activeCoachingTips],
    symbolAccuracy: store.symbolAccuracy.map((s) => ({ ...s })),
    recentFeedback: store.recentFeedback.map((f) => ({ ...f })),
    ratedEventIds: [...store.ratedEventIds],
  };
}

function pushCoachTip(store: VoiceAgentCoachState, tip: string): void {
  const clean = cleanText(tip, 180);
  if (!clean) return;
  const norm = clean.toLowerCase();
  store.activeCoachingTips = [
    clean,
    ...store.activeCoachingTips.filter((t) => t.toLowerCase() !== norm),
  ].slice(0, MAX_COACH_TIPS);
}

function updateSymbolCoachStat(
  store: VoiceAgentCoachState,
  symbol: string,
  deltaWin: number,
  deltaInv: number,
  tip?: string
): void {
  const assetKey = normalizeAssetKey(symbol);
  if (!assetKey || ['DESK', 'LIVEQA', 'LOG', 'CRYPTO', 'MARKET', 'GLOBAL', 'MACRO', 'NEWS', 'ALL'].includes(assetKey)) {
    return;
  }
  const spokenName = toSpokenAssetName(symbol);
  const idx = store.symbolAccuracy.findIndex((s) => s.assetKey === assetKey);
  if (idx >= 0) {
    const existing = store.symbolAccuracy[idx];
    existing.wins += deltaWin;
    existing.invalidations += deltaInv;
    if (tip) existing.lastTip = cleanText(tip, 160);
    store.symbolAccuracy.splice(idx, 1);
    store.symbolAccuracy.unshift(existing);
  } else {
    store.symbolAccuracy.unshift({
      assetKey,
      spokenName,
      wins: deltaWin,
      invalidations: deltaInv,
      lastTip: tip ? cleanText(tip, 160) : undefined,
    });
  }
  if (store.symbolAccuracy.length > MAX_COACH_SYMBOL_STATS) {
    store.symbolAccuracy.length = MAX_COACH_SYMBOL_STATS;
  }
}

function buildInvalidationCoachingTip(opts: {
  assetName: string;
  initialRvol?: number;
  context24hPct?: number;
  maxFavorablePct?: number;
  movePct?: number;
  direction?: RemoteCueDirection;
}): string {
  const { assetName, initialRvol, context24hPct, maxFavorablePct, direction } = opts;
  if (
    typeof context24hPct === 'number' &&
    Math.abs(context24hPct) >= 2.0 &&
    ((direction === 'UP' && context24hPct <= -2.0) ||
      (direction === 'DOWN' && context24hPct >= 2.0))
  ) {
    return `${assetName}: Bei Gegen-Impuls zum 24h-Trend Gegenwind explizit nennen statt reinen Ausbruch zu rufen — normale Kadenz halten.`;
  }
  if (typeof maxFavorablePct === 'number' && maxFavorablePct < 0.35) {
    return `${assetName}: Früher Impuls flachte sofort ab — Schwung mit Rücksetzer-Vorbehalt nennen, bevor du einen Ausbruch bestätigst.`;
  }
  if (typeof initialRvol === 'number' && initialRvol > 0 && initialRvol < 1.75) {
    return `${assetName}: Bei moderatem Volumen ruhiger formulieren und Schwelle benennen statt Fehlausbruch zu riskieren.`;
  }
  return `${assetName}: Zeitraum und Gegenwind präzise benennen, damit die Ansage nicht invalidiert wird — Kadenz nicht drosseln.`;
}

function applyCoachEvaluation(opts: {
  eventId?: string;
  symbol: string;
  spokenText?: string;
  rating: VoiceCoachRating;
  source: 'USER' | 'AUTO_MARKET' | 'CADENCE_GUARD';
  customTip?: string;
  direction?: RemoteCueDirection;
  followUpContext?: CommentaryGenerateRequest['followUpContext'];
}): { entry: VoiceCoachFeedbackEntry | null; coachState: VoiceAgentCoachState } {
  const store = loadCoachStore();
  const now = Date.now();
  const assetName = toSpokenAssetName(opts.symbol);
  const cleanEventId = cleanText(opts.eventId, 120);

  // Prevent double-counting or credit-farming on the same announcement ID
  if (cleanEventId && opts.rating !== 'TIP' && store.ratedEventIds.includes(cleanEventId)) {
    return { entry: null, coachState: getVoiceAgentCoachState() };
  }

  let creditDelta = 0;
  let confidenceDelta = 0;
  let feedbackText = '';
  let coachingTip = '';

  switch (opts.rating) {
    case 'AUTO_CONFIRMED': {
      creditDelta = 10;
      confidenceDelta = 6;
      store.verifiedCorrectCount += 1;
      store.streakCount = store.streakCount > 0 ? store.streakCount + 1 : 1;
      feedbackText = `30-Min-Treffer bei ${assetName}: Richtung sauber bestätigt (+10 Credits).`;
      coachingTip = `${assetName}: Treffsichere Schwelle und klare Ansage weiter so nutzen.`;
      updateSymbolCoachStat(store, opts.symbol, 1, 0, coachingTip);
      break;
    }
    case 'AUTO_RECOVERED': {
      creditDelta = 6;
      confidenceDelta = 4;
      store.verifiedCorrectCount += 1;
      store.streakCount = store.streakCount > 0 ? store.streakCount + 1 : 1;
      feedbackText = `15-Min-Nachprüfung bei ${assetName}: Ausbruch doch bestätigt (+6 Credits).`;
      coachingTip = `${assetName}: Richtung war richtig — kurzen Hinweis auf möglichen Rücklauf voranstellen.`;
      updateSymbolCoachStat(store, opts.symbol, 1, 0, coachingTip);
      break;
    }
    case 'CORRECT': {
      creditDelta = 5;
      confidenceDelta = 4;
      store.verifiedCorrectCount += 1;
      store.streakCount = store.streakCount > 0 ? store.streakCount + 1 : 1;
      feedbackText = `Nutzer-Bestätigung für ${assetName}: Aussage war treffend (+5 Credits).`;
      coachingTip = opts.customTip
        ? cleanText(opts.customTip, 180)
        : `Positives Nutzer-Feedback zu ${assetName} — diesen Stil souverän fortführen.`;
      updateSymbolCoachStat(store, opts.symbol, 1, 0, coachingTip);
      break;
    }
    case 'AUTO_INVALIDATED': {
      creditDelta = -6;
      confidenceDelta = -5;
      store.invalidatedCount += 1;
      store.streakCount = store.streakCount < 0 ? store.streakCount - 1 : -1;
      feedbackText = `Invalidiert bei ${assetName}: Ausbruch scheiterte (-6 Credits).`;
      coachingTip = buildInvalidationCoachingTip({
        assetName,
        initialRvol: opts.followUpContext?.initialRvol,
        context24hPct: opts.followUpContext?.context24hPct,
        maxFavorablePct: opts.followUpContext?.maxFavorablePct,
        movePct: opts.followUpContext?.movePct,
        direction: opts.direction,
      });
      updateSymbolCoachStat(store, opts.symbol, 0, 1, coachingTip);
      break;
    }
    case 'AUTO_STALLED': {
      creditDelta = -3;
      confidenceDelta = -2;
      store.stalledCount += 1;
      feedbackText = `Stillstand bei ${assetName} nach 30 Minuten (-3 Credits).`;
      coachingTip = `${assetName}: Bei frühem Abflachen stärker auf aktives Volumen und größere Prozentstufe achten.`;
      updateSymbolCoachStat(store, opts.symbol, 0, 1, coachingTip);
      break;
    }
    case 'WRONG': {
      creditDelta = -5;
      confidenceDelta = -4;
      store.invalidatedCount += 1;
      store.streakCount = store.streakCount < 0 ? store.streakCount - 1 : -1;
      feedbackText = `Nutzer-Kritik zu ${assetName}: Aussage war zu früh oder falsch (-5 Credits).`;
      coachingTip = opts.customTip
        ? cleanText(opts.customTip, 180)
        : `${assetName}: Konkrete Hürde/Gegenwind klarer nennen, ohne bei echten Impulsen zu verstummen.`;
      updateSymbolCoachStat(store, opts.symbol, 0, 1, coachingTip);
      break;
    }
    case 'MISSED_OPPORTUNITY': {
      creditDelta = -4;
      confidenceDelta = -3;
      store.missedOpportunityCount += 1;
      feedbackText = `Kadenz-Schutz bei ${assetName}: Echter Markt-Impuls darf nicht aus Vorsicht stumm bleiben (-4 Credits).`;
      coachingTip =
        'Anti-Reward-Hacking: Schweigen schützt keinen Score — echte Impulse ab ~1% sachlich mit Vorbehalt melden.';
      break;
    }
    case 'TIP': {
      creditDelta = 0;
      confidenceDelta = 1;
      const cleanTip = cleanText(opts.customTip, 180) || 'Aussagen präzise am Zeitfenster ausrichten.';
      feedbackText = `Coaching-Tipp für ${assetName}: ${cleanTip}`;
      coachingTip = cleanTip;
      break;
    }
  }

  if (creditDelta > 0) {
    store.credits += creditDelta;
    store.lifetimeCreditsEarned += creditDelta;
  } else if (creditDelta < 0) {
    const loss = Math.abs(creditDelta);
    store.credits = Math.max(0, store.credits - loss);
    store.lifetimeCreditsLost += loss;
  }

  store.confidenceScore = Math.max(15, Math.min(100, store.confidenceScore + confidenceDelta));
  store.confidenceTier = computeConfidenceTier(store.confidenceScore);
  pushCoachTip(store, coachingTip);

  if (cleanEventId && opts.rating !== 'TIP') {
    store.ratedEventIds.push(cleanEventId);
    if (store.ratedEventIds.length > MAX_RATED_EVENT_IDS) {
      store.ratedEventIds.splice(0, store.ratedEventIds.length - MAX_RATED_EVENT_IDS);
    }
  }

  const entry: VoiceCoachFeedbackEntry = {
    id: `CF-${now}-${Math.floor(Math.random() * 1000)}`,
    timestamp: now,
    timeFormatted: formatTimeHm(now),
    eventId: cleanEventId || undefined,
    symbol: opts.symbol,
    spokenText: cleanText(opts.spokenText || '', 240),
    rating: opts.rating,
    creditDelta,
    source: opts.source,
    feedbackText,
    coachingTip,
  };

  store.recentFeedback.unshift(entry);
  if (store.recentFeedback.length > MAX_COACH_FEEDBACK_HISTORY) {
    store.recentFeedback.length = MAX_COACH_FEEDBACK_HISTORY;
  }
  store.lastUpdatedAt = now;
  saveCoachStore();

  return { entry, coachState: getVoiceAgentCoachState() };
}

export function submitVoiceCoachFeedback(rawBody: unknown): {
  entry: VoiceCoachFeedbackEntry | null;
  coachState: VoiceAgentCoachState;
  agentMemory: VoiceAgentMemoryState;
} {
  if (!rawBody || typeof rawBody !== 'object') {
    throw new Error('Ungültige Feedback-Anfrage.');
  }
  const body = rawBody as Record<string, unknown>;
  const rawRating = cleanText(body.rating, 24).toUpperCase();
  const rating: VoiceCoachRating =
    rawRating === 'CORRECT' || rawRating === 'WRONG' || rawRating === 'TIP'
      ? rawRating
      : 'TIP';

  const eventId = cleanText(body.eventId, 120) || undefined;
  const symbol = cleanText(body.symbol, 28) || sessionMemory.dispatchHistory[0]?.symbol || 'DESK';
  const spokenText =
    cleanText(body.spokenText, 260) || sessionMemory.dispatchHistory[0]?.spokenText || '';
  const tipText = cleanText(body.tipText || body.feedback || body.tip, 180) || undefined;

  if (rating === 'TIP' && !tipText) {
    throw new Error('Bitte einen konkreten Coaching-Tipp eingeben.');
  }

  const res = applyCoachEvaluation({
    eventId,
    symbol,
    spokenText,
    rating,
    source: 'USER',
    customTip: tipText,
    direction: inferCueDirectionFromText(spokenText),
  });

  return {
    entry: res.entry,
    coachState: res.coachState,
    agentMemory: getVoiceAgentMemoryState(),
  };
}

export function getVoiceAgentMemoryState(): VoiceAgentMemoryState {
  return {
    marketStorySummary: sessionMemory.marketStorySummary,
    activeUserDirective: sessionMemory.activeUserDirective,
    symbolArcs: Array.from(sessionMemory.symbolArcs.values())
      .sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt)
      .slice(0, MAX_SYMBOL_ARCS)
      .map((arc) => ({
        ...arc,
        trendHistory: [...arc.trendHistory],
      })),
    dispatchHistory: sessionMemory.dispatchHistory.map((d) => ({ ...d })),
    coachState: getVoiceAgentCoachState(),
    lastUpdatedAt: sessionMemory.lastUpdatedAt,
  };
}

export function setVoiceAgentDirective(directive: string | null): VoiceAgentMemoryState {
  const cleaned = directive ? cleanText(directive, 220) : null;
  sessionMemory.activeUserDirective = cleaned && cleaned.length > 0 ? cleaned : null;
  sessionMemory.lastUpdatedAt = Date.now();
  return getVoiceAgentMemoryState();
}

function inferDirectionFromCue(opts: {
  severity?: string;
  changePct?: number;
  headline?: string;
  detail?: string;
}): RemoteCueDirection {
  if (opts.severity === 'BULLISH') return 'UP';
  if (opts.severity === 'BEARISH') return 'DOWN';
  if (typeof opts.changePct === 'number') {
    if (opts.changePct >= 0.8) return 'UP';
    if (opts.changePct <= -0.8) return 'DOWN';
  }
  const text = `${opts.headline || ''} ${opts.detail || ''}`.toLowerCase();
  if (/\b(long|bull|rally|surge|breakout|ausbruch|steigt|anstieg|kaufdruck|up)\b/.test(text)) {
    return 'UP';
  }
  if (/\b(short|bear|drop|crash|dump|fall|fällt|verkaufsdruck|down)\b/.test(text)) {
    return 'DOWN';
  }
  return 'FLAT';
}

function updateSessionMemoryAfterDispatch(opts: {
  eventId: string;
  symbol: string;
  direction: RemoteCueDirection;
  eventKind: VoiceAgentEventType;
  spokenText: string;
  generatedBy: 'gemini' | 'memory_fallback' | 'external_log';
  updatedStory?: string;
  updatedDirective?: string;
  note?: string;
}): boolean {
  const now = Date.now();
  const timeFormatted = formatTimeHm(now);
  const assetKey = normalizeAssetKey(opts.symbol);
  const isRealAsset = ![
    'DESK',
    'LIVEQA',
    'CRYPTO',
    'MARKET',
    'GLOBAL',
    'MACRO',
    'NEWS',
    'ALL',
    'PROPFIRM',
  ].includes(assetKey);

  let trendShiftDetected = false;

  if (isRealAsset) {
    const existing = sessionMemory.symbolArcs.get(assetKey);
    const phaseLabel =
      opts.eventKind === 'PREDICTION_INVALIDATED'
        ? 'Invalidiert'
        : opts.eventKind === 'PREDICTION_RECHECK_15M'
        ? '15m-Check'
        : opts.eventKind === 'PREDICTION_OUTCOME_30M'
        ? '30m-Bilanz'
        : opts.eventKind === 'DEBATE_VERDICT'
        ? 'Urteil'
        : 'Signal';

    if (existing) {
      if (
        existing.lastDirection !== 'FLAT' &&
        opts.direction !== existing.lastDirection
      ) {
        trendShiftDetected = true;
        existing.shiftCount += 1;
      }
      existing.lastDirection = opts.direction;
      existing.lastUpdatedAt = now;
      existing.lastNote = opts.spokenText.slice(0, 140);
      existing.trendHistory = [
        ...existing.trendHistory,
        { direction: opts.direction, phase: phaseLabel, timeFormatted },
      ].slice(-MAX_TREND_HOPS);
      // Touch insertion order for LRU bounding
      sessionMemory.symbolArcs.delete(assetKey);
      sessionMemory.symbolArcs.set(assetKey, existing);
    } else {
      sessionMemory.symbolArcs.set(assetKey, {
        assetKey,
        spokenName: toSpokenAssetName(opts.symbol),
        lastDirection: opts.direction,
        trendHistory: [{ direction: opts.direction, phase: phaseLabel, timeFormatted }],
        shiftCount: 0,
        lastUpdatedAt: now,
        lastNote: opts.spokenText.slice(0, 140),
      });
    }

    while (sessionMemory.symbolArcs.size > MAX_SYMBOL_ARCS) {
      const oldestKey = sessionMemory.symbolArcs.keys().next().value;
      if (!oldestKey) break;
      sessionMemory.symbolArcs.delete(oldestKey);
    }
  }

  if (opts.updatedStory && opts.updatedStory.trim().length > 8) {
    sessionMemory.marketStorySummary = cleanText(opts.updatedStory, 360);
  } else {
    const assetName = toSpokenAssetName(opts.symbol);
    const dirDe =
      opts.direction === 'UP'
        ? 'nach oben'
        : opts.direction === 'DOWN'
        ? 'nach unten'
        : 'ruhig/abwartend';
    sessionMemory.marketStorySummary = cleanText(
      `Zuletzt (${timeFormatted}): ${assetName} ${dirDe} — ${opts.spokenText}`,
      360
    );
  }

  if (typeof opts.updatedDirective === 'string') {
    const dirTrim = opts.updatedDirective.trim();
    if (dirTrim === 'CLEAR') {
      sessionMemory.activeUserDirective = null;
    } else if (dirTrim.length >= 3) {
      sessionMemory.activeUserDirective = cleanText(dirTrim, 220);
    }
  }

  sessionMemory.dispatchHistory.unshift({
    id: opts.eventId,
    timestamp: now,
    timeFormatted,
    symbol: opts.symbol,
    direction: opts.direction,
    eventKind: opts.eventKind,
    spokenText: opts.spokenText,
    generatedBy: opts.generatedBy,
    note: opts.note,
  });
  if (sessionMemory.dispatchHistory.length > MAX_DISPATCH_HISTORY) {
    sessionMemory.dispatchHistory.length = MAX_DISPATCH_HISTORY;
  }
  sessionMemory.lastUpdatedAt = now;

  return trendShiftDetected;
}

function extractCoveredSources(req: CommentaryGenerateRequest): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const push = (src: string) => {
    if (!src || seen.has(src)) return;
    seen.add(src);
    ordered.push(src);
  };

  if (req.bundledItems && req.bundledItems.length > 0) {
    for (const item of req.bundledItems) {
      push(normalizeSourceName(item.sourceLabel));
    }
  } else {
    push(normalizeSourceName(req.provider, req.eventType));
  }
  return ordered;
}

function buildMetaFactSummary(
  req: CommentaryGenerateRequest,
  coveredSources: string[],
  agentKind: VoiceAgentEventType
): string {
  const parts: string[] = [];
  if (agentKind === 'USER_VOICE_PROMPT') {
    parts.push('Sprach-Prompt');
  } else if (agentKind === 'MEMORY_REBUILD') {
    parts.push('Gedächtnis-Check');
  } else if (agentKind === 'PREDICTION_INVALIDATED') {
    parts.push('Revision · Invalidiert');
  } else if (agentKind === 'PREDICTION_RECHECK_15M') {
    parts.push('15-Min Nachprüfung');
  } else if (agentKind === 'PREDICTION_OUTCOME_30M') {
    parts.push('30-Min Bilanz');
  }
  if (coveredSources.length > 0) {
    parts.push(coveredSources.slice(0, 3).join(' · '));
  }
  if (sessionMemory.activeUserDirective) {
    parts.push(`Fokus aktiv`);
  }
  return parts.join(' · ') || `${toSpokenAssetName(req.symbol)} Funkspruch`;
}

function classifyAgentEventKind(req: CommentaryGenerateRequest): VoiceAgentEventType {
  if (req.agentEventKind && ALLOWED_AGENT_EVENTS.has(req.agentEventKind)) {
    return req.agentEventKind;
  }
  if (req.eventType === 'TRADE_FAZIT') return 'TRADE_FAZIT';
  if (req.eventType === 'AGENT_CONVERGENCE') return 'DEBATE_VERDICT';
  if (req.eventType === 'PREDICTION_FOLLOWUP') {
    const out = req.followUpContext?.outcome || '';
    if (out === 'INVALIDATED') return 'PREDICTION_INVALIDATED';
    if (out === 'RECOVERED_BREAKOUT' || out === 'STILL_INVALIDATED') return 'PREDICTION_RECHECK_15M';
    return 'PREDICTION_OUTCOME_30M';
  }
  if (req.mode === 'BALANCED_DIGEST') return 'DIGEST_CHECK';
  return 'MARKET_SIGNAL';
}

function isCriticalDispatchRequest(
  req: CommentaryGenerateRequest,
  agentKind: VoiceAgentEventType
): boolean {
  if (req.isCriticalEvent) return true;
  if (
    agentKind === 'PREDICTION_INVALIDATED' ||
    agentKind === 'PREDICTION_RECHECK_15M' ||
    agentKind === 'TRADE_FAZIT' ||
    agentKind === 'USER_VOICE_PROMPT' ||
    agentKind === 'MEMORY_REBUILD'
  ) {
    return true;
  }
  if (agentKind === 'PREDICTION_OUTCOME_30M') {
    return req.followUpContext?.outcome === 'INVALIDATED_30M';
  }
  if (req.severity === 'WARNING') return true;
  if (typeof req.changePct === 'number' && Math.abs(req.changePct) >= 3.2) return true;
  if (typeof req.rvol === 'number' && req.rvol >= 2.6) return true;
  if (
    req.bundledItems?.some(
      (b) =>
        (typeof b.changePct === 'number' && Math.abs(b.changePct) >= 3.2) ||
        (typeof b.rvol === 'number' && b.rvol >= 2.6)
    )
  ) {
    return true;
  }
  return false;
}

function resolvePctAndWindow(item: {
  changePct?: number;
  changeWindowLabel?: string;
  shortChangePct?: number;
  shortChangeWindowLabel?: string;
}): { pct: number | null; windowLabel: string } {
  if (
    typeof item.shortChangePct === 'number' &&
    Number.isFinite(item.shortChangePct) &&
    Math.abs(item.shortChangePct) >= 0.2
  ) {
    return {
      pct: item.shortChangePct,
      windowLabel: normalizeWindowLabel(item.shortChangeWindowLabel || 'in den letzten 5 Minuten'),
    };
  }
  if (
    typeof item.changePct === 'number' &&
    Number.isFinite(item.changePct) &&
    Math.abs(item.changePct) >= 0.2
  ) {
    return {
      pct: item.changePct,
      windowLabel: normalizeWindowLabel(item.changeWindowLabel || 'auf 24-Stunden-Sicht'),
    };
  }
  return { pct: null, windowLabel: 'auf 24-Stunden-Sicht' };
}

/**
 * Context-aware plain-language ("Klartext") fallback used ONLY when Gemini hits a limit/error
 * AND the event is critical or explicitly triggered by user action (Button 1 / Button 3 / Revision).
 */
function buildContextAwareMemoryFallback(
  req: CommentaryGenerateRequest,
  agentKind: VoiceAgentEventType
): string {
  const hint = Math.abs(req.openerHint ?? 0);
  const assetKey = normalizeAssetKey(req.symbol);
  const priorArc = sessionMemory.symbolArcs.get(assetKey);
  const spokenAsset = toSpokenAssetName(req.symbol);

  if (agentKind === 'TRADE_FAZIT') {
    const isWin = (req.changePct ?? 0) >= 0;
    const pctNote =
      typeof req.changePct === 'number' && Number.isFinite(req.changePct)
        ? ` mit ${formatSpokenPct(req.changePct)}`
        : '';
    return isWin
      ? `Trade-Fazit ${spokenAsset}: Position${pctNote} im Plus geschlossen, Lage weiter beobachten.`
      : `Trade-Fazit ${spokenAsset}: Position${pctNote} im Minus gestoppt, erstmal ruhig abwarten.`;
  }

  if (
    agentKind === 'PREDICTION_INVALIDATED' ||
    agentKind === 'PREDICTION_RECHECK_15M' ||
    agentKind === 'PREDICTION_OUTCOME_30M'
  ) {
    const outcome = (req.followUpContext?.outcome || 'INVALIDATED') as PredictionFollowUpOutcome;
    const dir = inferDirectionFromCue({
      severity: req.severity,
      changePct: req.changePct,
      headline: req.headline,
      detail: req.detail,
    });
    return buildPredictionFollowUpSentence({
      symbol: req.symbol,
      direction: dir === 'FLAT' && priorArc ? priorArc.lastDirection : dir,
      outcome,
      venueHint: req.provider,
      variantIndex: hint,
      willRecheck15m: Boolean(req.followUpContext?.willRecheck15m),
      movePct: req.followUpContext?.movePct ?? req.changePct,
      maxFavorablePct: req.followUpContext?.maxFavorablePct,
    });
  }

  if (agentKind === 'USER_VOICE_PROMPT') {
    const promptText = (req.userVoicePrompt || '').toLowerCase();
    const directiveInfo = sessionMemory.activeUserDirective
      ? ` Vorgabe gemerkt.`
      : '';
    const items = req.bundledItems || [];
    const topItem = items[0];
    const topAsset = topItem ? toSpokenAssetName(topItem.symbol) : spokenAsset;
    const topMove = topItem ? resolvePctAndWindow(topItem) : resolvePctAndWindow(req);
    const topDir = topItem ? inferDirectionFromCue(topItem) : 'FLAT';

    if (promptText.includes('gedreht') || promptText.includes('passiert') || promptText.includes('stand')) {
      if (topItem && topMove.pct !== null) {
        const venue = toSpokenVenuePhrase(topItem.sourceLabel);
        const verb = topMove.pct >= 0 ? 'gestiegen' : 'gefallen';
        return sanitizeSpeakableOutput(
          `Aktueller Stand: ${topAsset} ist ${venue} ${topMove.windowLabel} um ${formatSpokenPct(
            topMove.pct
          )} ${verb}.${directiveInfo}`,
          260
        );
      }
      const latestArc = Array.from(sessionMemory.symbolArcs.values()).sort(
        (a, b) => b.lastUpdatedAt - a.lastUpdatedAt
      )[0];
      return sanitizeSpeakableOutput(
        latestArc
          ? `Aktueller Stand zu ${latestArc.spokenName}: ${latestArc.lastNote}.${directiveInfo}`
          : `Am Markt liegt aktuell keine starke Prozentbewegung vor.${directiveInfo}`,
        260
      );
    }

    if (topMove.pct !== null && topDir !== 'FLAT') {
      const venue = toSpokenVenuePhrase(topItem?.sourceLabel || req.provider);
      const verb = topMove.pct >= 0 ? 'gestiegen' : 'gefallen';
      return sanitizeSpeakableOutput(
        `Verstanden.${directiveInfo} Spitzenreiter ist aktuell ${topAsset} ${venue} mit ${formatSpokenPct(
          topMove.pct
        )} ${verb} ${topMove.windowLabel}.`,
        260
      );
    }
    return sanitizeSpeakableOutput(
      `Verstanden.${directiveInfo} Im Blick bleibt gerade ${topAsset}, aktuell ohne größere Prozentbewegung.`,
      240
    );
  }

  if (agentKind === 'MEMORY_REBUILD') {
    const recentArcs = Array.from(sessionMemory.symbolArcs.values())
      .sort((a, b) => b.lastUpdatedAt - a.lastUpdatedAt)
      .slice(0, 2);
    const items = req.bundledItems || [];
    const directional = items
      .filter((it) => inferDirectionFromCue(it) !== 'FLAT' || resolvePctAndWindow(it).pct !== null)
      .sort((a, b) => {
        const scoreA =
          Math.abs(a.shortChangePct ?? 0) * 12 + Math.abs(a.changePct ?? 0) * 3 + (a.rvol ?? 1);
        const scoreB =
          Math.abs(b.shortChangePct ?? 0) * 12 + Math.abs(b.changePct ?? 0) * 3 + (b.rvol ?? 1);
        return scoreB - scoreA;
      });
    const topMover = directional[0];

    if (recentArcs.length > 0 && topMover) {
      const arc = recentArcs[0];
      const topAsset = toSpokenAssetName(topMover.symbol);
      const topDir = inferDirectionFromCue(topMover);
      const venue = toSpokenVenuePhrase(topMover.sourceLabel);
      const move = resolvePctAndWindow(topMover);
      const movePart =
        move.pct !== null
          ? `${move.windowLabel} um ${formatSpokenPct(move.pct)} ${move.pct >= 0 ? 'gestiegen' : 'gefallen'}`
          : topDir === 'UP'
          ? 'leicht im Plus'
          : 'leicht im Minus';
      if (arc.assetKey === normalizeAssetKey(topMover.symbol) && arc.lastDirection !== topDir) {
        return `Gedächtnis-Update zu ${topAsset}: Gegenüber vorhin dreht der Kurs ${venue} und ist ${movePart}.`;
      }
      if (arc.assetKey === normalizeAssetKey(topMover.symbol)) {
        return `Gedächtnis-Update zu ${topAsset}: Der Kurs ist ${venue} ${movePart}.`;
      }
      return `Aus dem Verlauf nach ${arc.spokenName}: Aktuell ist ${topAsset} ${venue} ${movePart}.`;
    }
    if (topMover) {
      return buildRemoteCueSentence({
        symbol: topMover.symbol,
        direction: inferDirectionFromCue(topMover),
        venueHint: topMover.sourceLabel,
        strength: (topMover.rvol ?? 1) >= 2.2 ? 'STRONG' : 'MODERATE',
        variantIndex: hint,
        changePct: topMover.changePct,
        windowLabel: topMover.changeWindowLabel,
        shortChangePct: topMover.shortChangePct,
        shortWindowLabel: topMover.shortChangeWindowLabel,
      });
    }
    if (recentArcs.length > 0) {
      const arc = recentArcs[0];
      return `Gedächtnis-Check: Zuletzt war ${arc.spokenName} im Fokus, seither keine neue Prozentbewegung — abwarten.`;
    }
    return 'Gedächtnis-Check: Aktuell ist der Markt ruhig, noch keine relevante Prozentbewegung.';
  }

  // Critical directional alert with explicit continuity if prior arc exists
  const items = req.bundledItems || [];
  const primary = items[0];
  const targetSym = primary?.symbol || req.symbol;
  const move = resolvePctAndWindow(primary || req);
  const dir =
    move.pct !== null
      ? move.pct >= 0
        ? 'UP'
        : 'DOWN'
      : primary
      ? inferDirectionFromCue(primary)
      : inferDirectionFromCue({
          severity: req.severity,
          changePct: req.changePct,
          headline: req.headline,
          detail: req.detail,
        });
  const venue = toSpokenVenuePhrase(primary?.sourceLabel || req.provider);
  const asset = toSpokenAssetName(targetSym);
  const arcForTarget = sessionMemory.symbolArcs.get(normalizeAssetKey(targetSym));

  if (arcForTarget && arcForTarget.lastDirection !== 'FLAT' && dir !== 'FLAT' && move.pct !== null) {
    const pctStr = formatSpokenPct(move.pct);
    const verb = dir === 'UP' ? 'gestiegen' : 'gefallen';
    if (arcForTarget.lastDirection !== dir) {
      return `Trendwechsel bei ${asset}: Entgegen vorhin ist der Kurs ${venue} ${move.windowLabel} um ${pctStr} ${verb}.`;
    }
    return `Anschluss bei ${asset}: ${venue} liegt der Kurs ${move.windowLabel} weiter mit ${pctStr} ${
      dir === 'UP' ? 'im Plus' : 'im Minus'
    }.`;
  }

  return buildRemoteCueSentence({
    symbol: targetSym,
    direction: dir,
    venueHint: primary?.sourceLabel || req.provider,
    strength: 'STRONG',
    variantIndex: hint,
    changePct: primary?.changePct ?? req.changePct,
    windowLabel: primary?.changeWindowLabel ?? req.changeWindowLabel,
    shortChangePct: primary?.shortChangePct ?? req.shortChangePct,
    shortWindowLabel: primary?.shortChangeWindowLabel ?? req.shortChangeWindowLabel,
  });
}

function summarizeGeminiError(err: any): string {
  const raw = String(err?.message || err || 'KI-Dienst nicht erreichbar');
  if (raw.includes('429') || raw.toUpperCase().includes('RESOURCE_EXHAUSTED') || raw.toLowerCase().includes('quota')) {
    return 'Gemini Limit erreicht (429): Routine stumm, nur kritische Klartext-Warnungen aktiv.';
  }
  if (raw.includes('403') || raw.includes('API_KEY') || raw.includes('PERMISSION_DENIED')) {
    return 'Gemini API-Schlüssel prüfen (Settings > Secrets): nur kritischer Klartext aktiv.';
  }
  return `Gemini nicht erreichbar (${raw.slice(0, 72)}): kritischer Klartext aktiv.`;
}

export async function transcribeVoicePromptAudio(
  audioBase64: string,
  mimeType = 'audio/webm'
): Promise<{ transcript: string }> {
  const cleanB64 = (audioBase64 || '').trim().replace(/^data:[^;]+;base64,/, '');
  if (!cleanB64 || cleanB64.length < 128) {
    throw new Error('Audio-Aufnahme war zu kurz oder leer.');
  }
  if (cleanB64.length > 1_200_000) {
    throw new Error('Audio-Aufnahme ist zu groß (max. ~15 Sekunden).');
  }

  const allowedMime = /^audio\/(webm|wav|mp3|mpeg|ogg|mp4|aac)/i.test(mimeType)
    ? mimeType.split(';')[0].trim()
    : 'audio/webm';

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY fehlt unter Settings > Secrets für die Sprach-Transkription.');
  }

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_TRANSCRIBE_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: allowedMime,
              data: cleanB64,
            },
          },
          {
            text: 'Transkribiere diese kurze gesprochene Nutzer-Anweisung präzise auf Deutsch als reinen Satz ohne Erklärungen oder Markdown.',
          },
        ],
      },
    });
    const transcript = cleanText(response.text || '', 260);
    if (!transcript) {
      throw new Error('Sprach-Prompt konnte nicht erkannt werden.');
    }
    return { transcript };
  } catch (err: any) {
    throw new Error(summarizeGeminiError(err));
  }
}

export async function generateLiveAnchorCommentary(
  rawBody: unknown
): Promise<CommentaryGenerateResponse> {
  if (!rawBody || typeof rawBody !== 'object') {
    throw new Error('Ungültige Anfrage für Funkspruch-Agent.');
  }

  const body = rawBody as Record<string, unknown>;
  const eventId = cleanText(body.eventId, 120) || `EVT-${Date.now()}`;
  const rawCategory = cleanText(body.category, 32).toUpperCase() as CommentaryCategory;
  const category: CommentaryCategory = ALLOWED_CATEGORIES.has(rawCategory)
    ? rawCategory
    : 'CHRONICLE';

  const rawMode = cleanText(body.mode, 32).toUpperCase() as CommentaryMode;
  const mode: CommentaryMode = ALLOWED_MODES.has(rawMode) ? rawMode : 'SINGLE_EVENT';

  const eventType = cleanText(body.eventType, 40) || 'RVOL_SPIKE';
  const isTradeFazit = eventType.toUpperCase() === 'TRADE_FAZIT';
  const symbol = cleanText(body.symbol, 28) || 'BTC/USD';
  const provider = cleanText(body.provider, 48);
  const headline = cleanText(body.headline, 240);
  const detail = cleanText(body.detail, 260);
  const openerHint = Math.round(clampNumber(body.openerHint, 0));
  const criticalOnlyMode = Boolean(body.criticalOnlyMode);
  const isManualTrigger = Boolean(body.isManualTrigger);
  const userVoicePrompt = cleanText(body.userVoicePrompt, 260);

  if (!headline && !userVoicePrompt) {
    throw new Error('Ereignis-Headline darf nicht leer sein.');
  }

  if (
    containsBlockedDomainTerm(eventType, isTradeFazit) ||
    containsBlockedDomainTerm(headline, isTradeFazit) ||
    containsBlockedDomainTerm(detail, isTradeFazit)
  ) {
    throw new Error(
      'Paper-Fills und Backtest-Ergebnisse sind aus der Live-Voice-Kommentierung ausgeschlossen.'
    );
  }

  const rawBundle = Array.isArray(body.bundledItems) ? body.bundledItems.slice(0, 8) : [];
  const bundledItems: CommentaryBundledItem[] = [];
  for (const rawItem of rawBundle) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const itemObj = rawItem as Record<string, unknown>;
    const bHeadline = cleanText(itemObj.headline, 200);
    const bDetail = cleanText(itemObj.detail, 200);
    if (!bHeadline) continue;
    if (containsBlockedDomainTerm(bHeadline) || containsBlockedDomainTerm(bDetail)) continue;

    const rawPillar = cleanText(itemObj.pillar, 16).toUpperCase() as CommentaryPillar;
    const pillar: CommentaryPillar = ALLOWED_PILLARS.has(rawPillar) ? rawPillar : 'NEWS';

    bundledItems.push({
      id: cleanText(itemObj.id, 96) || `b_${bundledItems.length}`,
      pillar,
      sourceLabel: cleanText(itemObj.sourceLabel, 48) || 'Live Feed',
      symbol: cleanText(itemObj.symbol, 28) || 'CRYPTO',
      headline: bHeadline,
      detail: bDetail || undefined,
      price: typeof itemObj.price === 'number' && Number.isFinite(itemObj.price) ? itemObj.price : undefined,
      changePct:
        typeof itemObj.changePct === 'number' && Number.isFinite(itemObj.changePct)
          ? Number(itemObj.changePct.toFixed(2))
          : undefined,
      changeWindowLabel: cleanText(itemObj.changeWindowLabel, 40) || undefined,
      shortChangePct:
        typeof itemObj.shortChangePct === 'number' && Number.isFinite(itemObj.shortChangePct)
          ? Number(itemObj.shortChangePct.toFixed(2))
          : undefined,
      shortChangeWindowLabel: cleanText(itemObj.shortChangeWindowLabel, 40) || undefined,
      rvol:
        typeof itemObj.rvol === 'number' && Number.isFinite(itemObj.rvol)
          ? Number(itemObj.rvol.toFixed(2))
          : undefined,
      severity:
        itemObj.severity === 'BULLISH' ||
        itemObj.severity === 'BEARISH' ||
        itemObj.severity === 'WARNING'
          ? itemObj.severity
          : 'NEUTRAL',
      timestamp:
        typeof itemObj.timestamp === 'number' && Number.isFinite(itemObj.timestamp)
          ? itemObj.timestamp
          : undefined,
    });
  }

  const rawFollowUp =
    body.followUpContext && typeof body.followUpContext === 'object'
      ? (body.followUpContext as Record<string, unknown>)
      : undefined;

  const rawAgentKind = cleanText(body.agentEventKind, 40).toUpperCase() as VoiceAgentEventType;
  const sanitizedReq: CommentaryGenerateRequest = {
    eventId,
    category,
    mode,
    eventType: eventType as CommentaryGenerateRequest['eventType'],
    agentEventKind: ALLOWED_AGENT_EVENTS.has(rawAgentKind) ? rawAgentKind : undefined,
    criticalOnlyMode,
    isCriticalEvent: Boolean(body.isCriticalEvent),
    isManualTrigger,
    userVoicePrompt: userVoicePrompt || undefined,
    followUpContext: rawFollowUp
      ? {
          outcome: cleanText(rawFollowUp.outcome, 40) || undefined,
          anchorPrice: typeof rawFollowUp.anchorPrice === 'number' ? rawFollowUp.anchorPrice : undefined,
          currentPrice: typeof rawFollowUp.currentPrice === 'number' ? rawFollowUp.currentPrice : undefined,
          movePct: typeof rawFollowUp.movePct === 'number' ? rawFollowUp.movePct : undefined,
          maxFavorablePct:
            typeof rawFollowUp.maxFavorablePct === 'number' ? rawFollowUp.maxFavorablePct : undefined,
          willRecheck15m: Boolean(rawFollowUp.willRecheck15m),
          initialRvol:
            typeof rawFollowUp.initialRvol === 'number' ? rawFollowUp.initialRvol : undefined,
          context24hPct:
            typeof rawFollowUp.context24hPct === 'number' ? rawFollowUp.context24hPct : undefined,
        }
      : undefined,
    symbol,
    provider,
    headline: headline || userVoicePrompt,
    detail,
    price: clampNumber(body.price, 0),
    rvol: clampNumber(body.rvol, 0),
    changePct: typeof body.changePct === 'number' && Number.isFinite(body.changePct) ? body.changePct : undefined,
    changeWindowLabel: cleanText(body.changeWindowLabel, 40) || undefined,
    shortChangePct:
      typeof body.shortChangePct === 'number' && Number.isFinite(body.shortChangePct)
        ? body.shortChangePct
        : undefined,
    shortChangeWindowLabel: cleanText(body.shortChangeWindowLabel, 40) || undefined,
    severity:
      body.severity === 'BULLISH' ||
      body.severity === 'BEARISH' ||
      body.severity === 'WARNING'
        ? body.severity
        : 'NEUTRAL',
    bundledItems,
    openerHint,
  };

  const agentKind = classifyAgentEventKind(sanitizedReq);
  const isCritical = isCriticalDispatchRequest(sanitizedReq, agentKind);
  const coveredSources = extractCoveredSources(sanitizedReq);
  const coveredIds = bundledItems.map((b) => b.id);
  const metaFactSummary = buildMetaFactSummary(sanitizedReq, coveredSources, agentKind);

  // Automatic Outcome Credit & Coaching Evaluation for tracked predictions (deduped by eventId)
  if (
    agentKind === 'PREDICTION_INVALIDATED' ||
    agentKind === 'PREDICTION_RECHECK_15M' ||
    agentKind === 'PREDICTION_OUTCOME_30M'
  ) {
    const out = sanitizedReq.followUpContext?.outcome || 'INVALIDATED';
    const evalRating: VoiceCoachRating =
      out === 'CONFIRMED_30M'
        ? 'AUTO_CONFIRMED'
        : out === 'RECOVERED_BREAKOUT'
        ? 'AUTO_RECOVERED'
        : out === 'STALLED_30M'
        ? 'AUTO_STALLED'
        : 'AUTO_INVALIDATED';
    const dir = inferDirectionFromCue({
      severity: sanitizedReq.severity,
      changePct: sanitizedReq.changePct,
      headline: sanitizedReq.headline,
      detail: sanitizedReq.detail,
    });
    applyCoachEvaluation({
      eventId,
      symbol,
      spokenText: headline,
      rating: evalRating,
      source: 'AUTO_MARKET',
      direction: dir,
      followUpContext: sanitizedReq.followUpContext,
    });
  }

  // Strict pre-filter when "Nur Warnungen" mode is active
  if (criticalOnlyMode && !isManualTrigger && !isCritical) {
    return {
      eventId,
      spokenText: '',
      metaFactSummary: 'Nur-Warnungen aktiv — unkritische Meldung übersprungen',
      generatedBy: 'memory_fallback',
      shouldSpeak: false,
      coveredSources,
      coveredIds,
      agentMemory: getVoiceAgentMemoryState(),
      coachState: getVoiceAgentCoachState(),
    };
  }

  // Handle explicit clear directive via voice prompt quickly
  if (
    agentKind === 'USER_VOICE_PROMPT' &&
    userVoicePrompt &&
    /\b(lösch|zurücksetzen|reset|vergiss).*(vorgabe|direktive|fokus|regel)\b/i.test(userVoicePrompt)
  ) {
    const clearText = 'Verstanden, die bisherige Sprach-Vorgabe ist gelöscht — normaler Funkbetrieb aktiv.';
    updateSessionMemoryAfterDispatch({
      eventId,
      symbol: 'DESK',
      direction: 'FLAT',
      eventKind: 'USER_VOICE_PROMPT',
      spokenText: clearText,
      generatedBy: 'memory_fallback',
      updatedDirective: 'CLEAR',
    });
    return {
      eventId,
      spokenText: clearText,
      metaFactSummary: 'Sprach-Prompt · Direktive zurückgesetzt',
      generatedBy: 'memory_fallback',
      shouldSpeak: true,
      coveredSources,
      coveredIds,
      agentMemory: getVoiceAgentMemoryState(),
      coachState: getVoiceAgentCoachState(),
    };
  }

  const ai = getGeminiClient();
  const memorySnapshot = getVoiceAgentMemoryState();

  const buildUnavailableResponse = (upstreamNote: string): CommentaryGenerateResponse => {
    // If Gemini is unavailable (quota/credits), prefer any waiting unread External Input Log entry!
    const unreadExt = externalInputLog.find((entry) => !entry.consumed);
    if (unreadExt) {
      unreadExt.consumed = true;
      const extDir = inferCueDirectionFromText(unreadExt.text);
      const trendShiftDetected = updateSessionMemoryAfterDispatch({
        eventId: unreadExt.id,
        symbol: unreadExt.symbol || symbol,
        direction: extDir,
        eventKind: agentKind,
        spokenText: unreadExt.text,
        generatedBy: 'external_log',
        note: `Externer Log (${unreadExt.source})`,
      });
      return {
        eventId,
        spokenText: unreadExt.text,
        metaFactSummary: `${unreadExt.source} · Externer Input-Log`,
        generatedBy: 'external_log',
        shouldSpeak: true,
        trendShiftDetected,
        upstreamNote,
        coveredSources: [unreadExt.source],
        coveredIds,
        agentMemory: getVoiceAgentMemoryState(),
        coachState: getVoiceAgentCoachState(),
      };
    }

    // When AI hits a limit/error: keep routine background chatter SILENT!
    if (!isCritical && !isManualTrigger) {
      return {
        eventId,
        spokenText: '',
        metaFactSummary,
        generatedBy: 'memory_fallback',
        shouldSpeak: false,
        upstreamNote,
        coveredSources,
        coveredIds,
        agentMemory: getVoiceAgentMemoryState(),
        coachState: getVoiceAgentCoachState(),
      };
    }

    // For User Voice Prompt that sets a directive even if Gemini is rate-limited, remember directive!
    let updatedDirective: string | undefined;
    if (
      agentKind === 'USER_VOICE_PROMPT' &&
      userVoicePrompt &&
      !/\b(was |wie |warum |stand |passiert)\b|\?$/i.test(userVoicePrompt)
    ) {
      updatedDirective = userVoicePrompt;
      sessionMemory.activeUserDirective = userVoicePrompt;
    }

    const fallbackText = buildContextAwareMemoryFallback(sanitizedReq, agentKind);
    const dir = inferCueDirectionFromText(fallbackText);
    const trendShiftDetected = updateSessionMemoryAfterDispatch({
      eventId,
      symbol,
      direction: dir,
      eventKind: agentKind,
      spokenText: fallbackText,
      generatedBy: 'memory_fallback',
      updatedDirective,
      note: 'Klartext-Fallback aus Sitzungsgedächtnis',
    });
    return {
      eventId,
      spokenText: fallbackText,
      metaFactSummary,
      generatedBy: 'memory_fallback',
      shouldSpeak: true,
      trendShiftDetected,
      upstreamNote,
      coveredSources,
      coveredIds,
      agentMemory: getVoiceAgentMemoryState(),
      coachState: getVoiceAgentCoachState(),
    };
  };

  if (!ai) {
    return buildUnavailableResponse(
      'GEMINI_API_KEY fehlt unter Settings > Secrets: nur kritischer Klartext aktiv.'
    );
  }

  if (Date.now() < geminiQuotaBlockedUntilMs) {
    const minsLeft = Math.max(1, Math.ceil((geminiQuotaBlockedUntilMs - Date.now()) / 60_000));
    return buildUnavailableResponse(
      `Gemini Spar-Pause aktiv (${minsLeft} min nach 429/Quota): Klartext-Fallback aktiv.`
    );
  }

  const coachSnapshot = getVoiceAgentCoachState();
  const confidenceGuidance =
    coachSnapshot.confidenceScore >= 70
      ? `Souverän (${coachSnapshot.confidenceScore}/100).`
      : `Kalibriert (${coachSnapshot.confidenceScore}/100): Gegenwind kurz nennen.`;

  const systemInstruction = [
    'Du bist ein ultraknapper deutscher Markt-Funkspruch-Agent (1–2 kurze Sätze, max. 28 Wörter).',
    'Pflicht: Asset + Börse + Zeitraum + exakte Prozentzahl mit Komma + Richtung (z.B. „Bitcoin fällt auf Kraken in 5 Minuten um 1,4 Prozent.“).',
    'Priorisiere kurzfrist_veraenderung_pct + kurzfrist_zeitfenster; erfinde keinen Zeitraum.',
    'Verboten: $-Preise, LONG/SHORT, RVOL, Z-Score, Fear&Greed, Dominanz, CMC-Rang, Paper/Backtest, doppelte Coin-Namen.',
    'Nur bei identischem Routine-Event shouldSpeak:false; bei USER_VOICE_PROMPT/PREDICTION_*/MEMORY_REBUILD/TRADE_FAZIT immer true.',
    `Coaching: ${confidenceGuidance}`,
  ].join('\n');

  const isPredictionFollowUp =
    agentKind === 'PREDICTION_INVALIDATED' ||
    agentKind === 'PREDICTION_RECHECK_15M' ||
    agentKind === 'PREDICTION_OUTCOME_30M';

  const promptPayload = JSON.stringify(
    {
      ereignis_typ: agentKind,
      kritisch: isCritical,
      manueller_knopfdruck: isManualTrigger,
      aktuelles_symbol: symbol,
      quelle: normalizeSourceName(provider, eventType),
      schlagzeile: headline,
      details: detail || undefined,
      kurzfrist_veraenderung_pct: sanitizedReq.shortChangePct,
      kurzfrist_zeitfenster: sanitizedReq.shortChangeWindowLabel,
      veraenderung_pct: sanitizedReq.changePct,
      zeitfenster: isPredictionFollowUp
        ? 'seit der letzten Ansage'
        : sanitizedReq.changeWindowLabel || 'auf 24-Stunden-Sicht',
      aktivitaet_rvol: sanitizedReq.rvol || undefined,
      richtung_signal: sanitizedReq.severity,
      prognose_followup: sanitizedReq.followUpContext,
      nutzer_sprach_prompt: userVoicePrompt || undefined,
      live_meldungen: bundledItems.slice(0, 3).map((b) => ({
        q: normalizeSourceName(b.sourceLabel),
        a: toSpokenAssetName(b.symbol),
        sp: b.shortChangePct,
        sw: b.shortChangeWindowLabel,
        p: b.changePct,
        w: b.changeWindowLabel || '24h',
        d: b.severity,
        h: b.headline.slice(0, 90),
      })),
      coach_tipps: coachSnapshot.activeCoachingTips.slice(0, 3),
      direktive: memorySnapshot.activeUserDirective || undefined,
      arcs: memorySnapshot.symbolArcs.slice(0, 4).map((arc) => ({
        a: arc.spokenName,
        d: arc.lastDirection,
        n: arc.shiftCount,
      })),
      letzte: memorySnapshot.dispatchHistory.slice(0, 3).map((d) => ({
        t: d.timeFormatted,
        a: toSpokenAssetName(d.symbol),
        d: d.direction,
        txt: d.spokenText.slice(0, 120),
      })),
    }
  );

  try {
    const response = await ai.models.generateContent({
      model: GEMINI_AGENT_MODEL,
      contents: `Verfasse den nächsten kurzen Funkspruch:\n${promptPayload}`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingBudget: 0 },
        maxOutputTokens: 160,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            spokenText: { type: Type.STRING },
            updatedMarketStory: { type: Type.STRING },
            shouldSpeak: { type: Type.BOOLEAN },
            trendShiftDetected: { type: Type.BOOLEAN },
            updatedDirective: { type: Type.STRING },
          },
        },
      },
    });

    const rawJson = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
    const mustSpeak =
      isManualTrigger ||
      agentKind === 'USER_VOICE_PROMPT' ||
      agentKind === 'MEMORY_REBUILD' ||
      agentKind === 'PREDICTION_INVALIDATED' ||
      agentKind === 'PREDICTION_RECHECK_15M' ||
      agentKind === 'PREDICTION_OUTCOME_30M' ||
      agentKind === 'TRADE_FAZIT';

    const hasActionableMove =
      Math.abs(sanitizedReq.shortChangePct ?? 0) >= 0.9 ||
      Math.abs(sanitizedReq.changePct ?? 0) >= 2.8 ||
      (sanitizedReq.rvol !== undefined &&
        sanitizedReq.rvol >= 2.3 &&
        Math.abs(sanitizedReq.changePct ?? 0) >= 1.2) ||
      bundledItems.some(
        (b) =>
          Math.abs(b.shortChangePct ?? 0) >= 0.9 ||
          Math.abs(b.changePct ?? 0) >= 2.8
      );
    const recentlySpokenSameAsset = sessionMemory.dispatchHistory
      .slice(0, 3)
      .some(
        (d) =>
          normalizeAssetKey(d.symbol) === normalizeAssetKey(symbol) &&
          Date.now() - d.timestamp < 4 * 60_000
      );

    let modelShouldSpeak = rawJson.shouldSpeak !== false;
    let cadenceGuardTriggered = false;

    // Anti-Reward-Hacking Cadence Guard: speaker may not artificially silence real un-covered market impulses!
    if (!mustSpeak && !modelShouldSpeak && hasActionableMove && !recentlySpokenSameAsset) {
      modelShouldSpeak = true;
      cadenceGuardTriggered = true;
      applyCoachEvaluation({
        eventId: `CADENCE-${eventId}`,
        symbol,
        spokenText: headline,
        rating: 'MISSED_OPPORTUNITY',
        source: 'CADENCE_GUARD',
      });
    }

    if (!mustSpeak && !modelShouldSpeak) {
      return {
        eventId,
        spokenText: '',
        metaFactSummary: `${metaFactSummary} · Keine Neuigkeit`,
        generatedBy: 'gemini',
        modelUsed: GEMINI_AGENT_MODEL,
        shouldSpeak: false,
        coveredSources,
        coveredIds,
        agentMemory: getVoiceAgentMemoryState(),
        coachState: getVoiceAgentCoachState(),
      };
    }

    let spokenText = sanitizeSpeakableOutput(String(rawJson.spokenText || ''), 300);
    // Allow percentages (e.g. "2,4 Prozent") while blocking raw dollar prices & technical jargon
    const hasJargonOrPrice =
      /\b(LONG|SHORT|RVOL|Z-?SCORE|FEAR|GREED|DOMINANZ|POOL-?LIQUIDITÄT|CMC-?RANG)\b|\$\d/i.test(
        spokenText
      );
    const cowardlyHedgeOnMove =
      hasActionableMove &&
      agentKind === 'MARKET_SIGNAL' &&
      isQuietWaitText(spokenText);

    if (
      cadenceGuardTriggered ||
      cowardlyHedgeOnMove ||
      !spokenText ||
      hasJargonOrPrice ||
      containsBlockedDomainTerm(spokenText, isTradeFazit)
    ) {
      spokenText = buildContextAwareMemoryFallback(sanitizedReq, agentKind);
    }

    const updatedStory = cleanText(rawJson.updatedMarketStory, 360);
    const updatedDirectiveRaw =
      agentKind === 'USER_VOICE_PROMPT' ? cleanText(rawJson.updatedDirective, 220) : '';
    const inferredDir = inferCueDirectionFromText(spokenText);
    const resolvedDir =
      inferredDir !== 'FLAT'
        ? inferredDir
        : inferDirectionFromCue({
            severity: sanitizedReq.severity,
            changePct: sanitizedReq.changePct,
            headline: sanitizedReq.headline,
            detail: sanitizedReq.detail,
          });

    const shiftRecorded = updateSessionMemoryAfterDispatch({
      eventId,
      symbol,
      direction: resolvedDir,
      eventKind: agentKind,
      spokenText,
      generatedBy: 'gemini',
      updatedStory: updatedStory || undefined,
      updatedDirective: updatedDirectiveRaw || undefined,
    });

    const latestCoach = getVoiceAgentCoachState();
    return {
      eventId,
      spokenText,
      metaFactSummary,
      generatedBy: 'gemini',
      modelUsed: GEMINI_AGENT_MODEL,
      shouldSpeak: true,
      trendShiftDetected: Boolean(rawJson.trendShiftDetected) || shiftRecorded,
      coveredSources,
      coveredIds,
      agentMemory: getVoiceAgentMemoryState(),
      coachState: latestCoach,
    };
  } catch (err: any) {
    const rawMsg = String(err?.message || err || '');
    if (rawMsg.includes('429') || rawMsg.toUpperCase().includes('RESOURCE_EXHAUSTED') || rawMsg.toLowerCase().includes('quota')) {
      geminiQuotaBlockedUntilMs = Date.now() + 10 * 60_000;
    }
    return buildUnavailableResponse(summarizeGeminiError(err));
  }
}

export function pushExternalLogEntries(rawBody: unknown): {
  addedCount: number;
  unreadCount: number;
  totalCount: number;
  latestEntry: ExternalVoiceLogEntry | null;
} {
  const now = Date.now();
  const candidates: Array<{
    text: string;
    symbol?: string;
    source?: string;
    headline?: string;
    priority?: 'NORMAL' | 'CRITICAL';
  }> = [];

  if (typeof rawBody === 'string') {
    const lines = rawBody
      .split(/\r?\n/)
      .map((l) => cleanText(l, 420))
      .filter(Boolean);
    for (const line of lines.slice(0, 20)) {
      candidates.push({ text: line });
    }
  } else if (rawBody && typeof rawBody === 'object') {
    const obj = rawBody as Record<string, unknown>;
    if (obj.clear === true) {
      externalInputLog.length = 0;
    }
    if (Array.isArray(obj.entries)) {
      for (const item of obj.entries.slice(0, 20)) {
        if (typeof item === 'string') {
          const t = cleanText(item, 420);
          if (t) candidates.push({ text: t });
        } else if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          const t = cleanText(rec.text || rec.message || rec.spokenText || rec.headline, 420);
          if (t) {
            candidates.push({
              text: t,
              symbol: cleanText(rec.symbol, 24) || undefined,
              source: cleanText(rec.source, 48) || undefined,
              headline: cleanText(rec.headline, 120) || undefined,
              priority: String(rec.priority || '').toUpperCase() === 'CRITICAL' ? 'CRITICAL' : 'NORMAL',
            });
          }
        }
      }
    }
    if (typeof obj.log === 'string' && obj.log.trim()) {
      const lines = obj.log
        .split(/\r?\n/)
        .map((l) => cleanText(l, 420))
        .filter(Boolean);
      for (const line of lines.slice(0, 20)) {
        candidates.push({
          text: line,
          symbol: cleanText(obj.symbol, 24) || undefined,
          source: cleanText(obj.source, 48) || undefined,
          priority: String(obj.priority || '').toUpperCase() === 'CRITICAL' ? 'CRITICAL' : 'NORMAL',
        });
      }
    }
    const singleText = cleanText(obj.text || obj.message || obj.spokenText, 420);
    if (singleText) {
      candidates.push({
        text: singleText,
        symbol: cleanText(obj.symbol, 24) || undefined,
        source: cleanText(obj.source, 48) || undefined,
        headline: cleanText(obj.headline, 120) || undefined,
        priority: String(obj.priority || '').toUpperCase() === 'CRITICAL' ? 'CRITICAL' : 'NORMAL',
      });
    }
  }

  let addedCount = 0;
  let latestEntry: ExternalVoiceLogEntry | null = null;

  for (const c of candidates) {
    if (!c.text || containsBlockedDomainTerm(c.text, false)) continue;
    const entry: ExternalVoiceLogEntry = {
      id: `EXT-${now}-${externalLogSeq++}`,
      timestamp: now + addedCount,
      timeFormatted: formatTimeHm(now),
      symbol: (c.symbol || 'LOG').toUpperCase(),
      source: c.source || 'Externer Input-Log',
      headline: c.headline,
      text: c.text,
      priority: c.priority === 'CRITICAL' ? 'CRITICAL' : 'NORMAL',
      consumed: false,
    };
    externalInputLog.push(entry);
    latestEntry = entry;
    addedCount++;
  }

  while (externalInputLog.length > MAX_EXTERNAL_LOG_ENTRIES) {
    externalInputLog.shift();
  }

  return {
    addedCount,
    unreadCount: externalInputLog.filter((e) => !e.consumed).length,
    totalCount: externalInputLog.length,
    latestEntry,
  };
}

export function getExternalLogState(opts?: {
  unreadOnly?: boolean;
  consume?: boolean;
}): {
  entries: ExternalVoiceLogEntry[];
  unreadCount: number;
  totalCount: number;
} {
  const unreadOnly = opts?.unreadOnly !== false;
  const consume = Boolean(opts?.consume);

  const selected = (unreadOnly
    ? externalInputLog.filter((e) => !e.consumed)
    : externalInputLog
  ).map((e) => ({ ...e }));

  if (consume) {
    for (const entry of externalInputLog) {
      if (!entry.consumed) {
        entry.consumed = true;
      }
    }
  }

  return {
    entries: selected,
    unreadCount: externalInputLog.filter((e) => !e.consumed).length,
    totalCount: externalInputLog.length,
  };
}

export function clearExternalLogEntries(): void {
  externalInputLog.length = 0;
}

export function pruneCommentaryCache(aggressive = false): number {
  const now = Date.now();
  let removed = 0;
  for (const [key, entry] of commentaryCache.entries()) {
    if (entry.expiresAt <= now) {
      commentaryCache.delete(key);
      removed++;
    }
  }
  if (aggressive && commentaryCache.size > 20) {
    while (commentaryCache.size > 20) {
      const oldestKey = commentaryCache.keys().next().value;
      if (!oldestKey) break;
      commentaryCache.delete(oldestKey);
      removed++;
    }
  }
  return removed;
}

export function getCommentaryCacheSize(): number {
  return commentaryCache.size;
}
