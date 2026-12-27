/**
 * OMEGA NIO — Live Voice-Out Commentator Orchestrator
 *
 * Manages:
 *  - Event queue & deduplication for Chronicle of Events + CMC Headlines/Community + DEX On-Chain flows
 *  - Strict exclusion of Paper Order Fills & Backtest Results
 *  - Server-side Gemini commentary generation (/api/commentary/generate)
 *  - Custom user-recorded Event Audio Clips (Intro / Replace mode)
 *  - Browser Web Speech Synthesis (de-DE Live Anchor voice) with echo protection & audio ducking
 */
import {
  ChronicleAnomalyEvent,
  CmcCommunitySignal,
  CmcDexPair,
  CmcIntelligencePayload,
  CommentaryBroadcastItem,
  CommentaryBundledItem,
  CommentaryGenerateRequest,
  CommentaryMetaFactsContext,
  CommentaryMode,
  CommentaryPillar,
  CustomEventAudioClipMeta,
  DataProviderId,
  DataSourceQuality,
  FinanceNewsItem,
  FinanceNewsPayload,
  KeyTakeawayReport,
  OHLCVCandle,
  PionexMarketTicker,
  PionexUniversePayload,
  ScreenerScheduleStatus,
  StudioChatMessage,
  TeachableEventClipCategory,
  TimeframeId,
  TtsBackendStatus,
  TtsEngineMode,
  NewsDebateDecision,
  ClosedTradeFazitPayload,
  VoiceAgentEventType,
  VoiceAgentMemoryState,
  VoiceAgentCoachState,
  VoiceCoachRating,
} from '../types/terminal';
import { arcadeSoundEngine } from './arcadeSoundEngine';
import {
  fetchExternalVoiceLog,
  fetchTtsBackendStatus,
  fetchVoiceAgentMemory,
  fetchVoiceCoachState,
  generateBroadcastCommentary,
  submitVoiceCoachFeedback,
  synthesizeGoogleNaturalVoiceWav,
  synthesizeQwenTtsWav,
  updateVoiceAgentDirective,
} from './terminalClient';
import { voiceCommandListener } from './voiceCommandListener';
import { loadVoiceTeachData, playCustomEventClipBlob } from './voiceTeachStore';
import {
  inferCueDirectionFromText,
  isQuietWaitText,
  PredictionFollowUpOutcome,
  RemoteCueDirection,
  toSpokenAssetName,
} from '../utils/spokenMarketNames';
import {
  TensorBar3Outcome,
  TensorDecision,
  buildTensorVectorFromSignal,
} from '../shared/tensorLoopContracts';
import {
  recordTensorOutcomeApi,
  scoreTensorSignalApi,
} from './tensorLoopClient';

const VOICE_PREFS_STORAGE_KEY = 'omega_voice_commentator_prefs_v1';
const MAX_QUEUE_LENGTH = 6;
const MAX_HISTORY_LENGTH = 24;
const AUTO_SPEAK_COOLDOWN_MS = 90_000;
const ASSET_DIRECTION_COOLDOWN_MS = 20 * 60 * 1000;
const SPOKEN_SENTENCE_COOLDOWN_MS = 20 * 60 * 1000;
const PREDICTION_RECHECK_DELAY_MS = 15 * 60 * 1000;
const PREDICTION_FINAL_WINDOW_MS = 30 * 60 * 1000;
const PREDICTION_WATCH_INTERVAL_MS = 15_000;
const SYNTHETIC_BUCKET_MS = 900_000;
const PIONEX_BUCKET_MS = 300_000;
const BUNDLE_FLUSH_WINDOW_MS = 2500;
export const DIGEST_INTERVAL_MS = 180_000;
export const PIONEX_UPDATE_INTERVAL_MS = 5 * 60_000;
const MAX_SPOKEN_MEMORY = 12;

// 3-Bar Announcement Confirmation Gate (30–60s per bar check, 3 valid bars total before airing)
const CONFIRM_REQUIRED_BARS = 3;
const CONFIRM_BAR_MIN_WAIT_MS = 30_000;
const CONFIRM_BAR_CHECK_INTERVAL_MS = 45_000;
const CONFIRM_BAR_MAX_WAIT_MS = 60_000;
const CONFIRM_WATCH_TICK_MS = 5_000;
const CONFIRM_HOLD_TOLERANCE_PCT = -0.05;
const CONFIRM_HARD_ABORT_PCT = -0.25;
const CONFIRM_STEP_DROP_ABORT_PCT = -0.35;
const MAX_CONFIRM_HISTORY = 10;

export interface PendingConfirmationItem {
  id: string;
  symbol: string;
  direction: 'UP' | 'DOWN';
  validBars: number;
  requiredBars: number;
  anchorPrice: number;
  currentPrice: number;
  moveFromAnchorPct: number;
  moveBar2Pct?: number;
  createdAt: number;
  nextCheckDueAt: number;
  headline: string;
  sourceLabel: string;
  status: 'PENDING' | 'CONFIRMED' | 'INVALIDATED';
  reason?: string;
  modelScore?: number;
  modelDecision?: TensorDecision;
  isShadowMode?: boolean;
}

interface TrackedTensorOutcome {
  sampleId: string;
  assetKey: string;
  symbol: string;
  direction: 'UP' | 'DOWN';
  anchorPrice: number;
  dueAt: number;
  lastSeenPrice: number;
}

interface InternalQueuedItem {
  req: CommentaryGenerateRequest;
  clipCategory: TeachableEventClipCategory;
  sourceLabel: string;
  forceImmediate?: boolean;
  bypassConfirmationGate?: boolean;
  pregeneratedText?: string;
  pregeneratedMetaSummary?: string;
  pregeneratedBy?: 'gemini' | 'template' | 'external_log';
  voiceOverride?: {
    googleVoice?: string;
    googleStyle?: string;
    speechPitch?: number;
    speechRate?: number;
  };
}

interface InternalPendingConfirmation {
  id: string;
  assetKey: string;
  symbol: string;
  direction: 'UP' | 'DOWN';
  validBars: number;
  requiredBars: number;
  anchorPrice: number;
  lastBarPrice: number;
  currentPrice: number;
  moveFromAnchorPct: number;
  moveBar2Pct: number;
  maxFavorablePct: number;
  maxAdversePct: number;
  hadClosedCandleMatch: boolean;
  createdAt: number;
  lastCheckedAt: number;
  lastBarTime: number | null;
  nextCheckDueAt: number;
  hardCheckDueAt: number;
  headline: string;
  sourceLabel: string;
  queueItem: InternalQueuedItem;
}

interface TrackedVoicePrediction {
  id: string;
  assetKey: string;
  symbol: string;
  venueHint: string;
  direction: 'UP' | 'DOWN';
  spokenAt: number;
  anchorPrice: number;
  peakFavorablePrice: number;
  initialRvol: number;
  lastSeenPrice: number;
  state: 'ACTIVE' | 'INVALIDATED' | 'RESOLVED';
  invalidatedAt: number | null;
  priceAtInvalidation: number | null;
  peakPostInvalidationPrice: number | null;
  recheckDueAt: number | null;
  finalCheckAt: number;
}

export interface VoiceCommentatorPrefs {
  voiceName: string;
  speechRate: number; // 0.85 .. 1.35
  speechPitch: number; // 0.9 .. 1.15
  ttsEngineMode: TtsEngineMode;
  qwenSpeaker: string;
  googleVoice: string;
  googleStyle: string;
  criticalOnlyMode: boolean;
  externalLogMode: boolean;
  threeBarConfirmEnabled: boolean;
}

export interface VuMeterReading {
  left: number; // 0..1
  right: number; // 0..1
  peak: number; // 0..1
  activeSource: 'IDLE' | 'GOOGLE_NATURAL' | 'QWENTTS' | 'BROWSER' | 'CLIP';
}

export type VoiceDeskStatus = 'IDLE' | 'GENERATING' | 'SPEAKING' | 'PAUSED';

export interface VoiceCommentatorSnapshot {
  isVoiceModeActive: boolean;
  status: VoiceDeskStatus;
  isPaused: boolean;
  currentItem: CommentaryBroadcastItem | null;
  queue: CommentaryBroadcastItem[];
  history: CommentaryBroadcastItem[];
  availableVoices: { name: string; lang: string }[];
  prefs: VoiceCommentatorPrefs;
  ttsStatus: TtsBackendStatus | null;
  lastTtsProviderUsed: 'GOOGLE_NATURAL' | 'QWENTTS' | 'BROWSER' | 'CLIP';
  lastError: string | null;
  speechSupported: boolean;
  coveredEventIds: string[];
  nextDigestAt: number;
  lastDigestAt: number | null;
  nextPionexUpdateAt: number;
  lastPionexUpdateAt: number | null;
  pendingBundleCount: number;
  externalLogTotalCount: number;
  agentMemory: VoiceAgentMemoryState;
  coachState: VoiceAgentCoachState;
  pendingConfirmations: PendingConfirmationItem[];
  confirmationHistory: PendingConfirmationItem[];
}

export interface LiveFeedIngestPayload {
  screenerStatus?: ScreenerScheduleStatus | null;
  pionexData?: PionexUniversePayload | null;
  newsData?: FinanceNewsPayload | null;
  cmcData?: CmcIntelligencePayload | null;
}

type SnapshotListener = (snap: VoiceCommentatorSnapshot) => void;
type VuListener = (vu: VuMeterReading) => void;

const BLOCKED_EVENT_TERMS = [
  'paper',
  'order_fill',
  'backtest',
  'take_profit',
  'stop_loss',
  'bt equity',
];

function isBlockedPaperOrBacktestEvent(text: string): boolean {
  const lower = text.toLowerCase();
  return BLOCKED_EVENT_TERMS.some((term) => lower.includes(term));
}

function isBreakoutAlertText(text: string): boolean {
  return /\b(high_of_day|high of day|breakout|ausbruch)\b/i.test(text || '');
}

export function formatCommentarySourceLabel(provider?: string, eventType?: string): string {
  const upper = `${provider || ''} ${eventType || ''}`.toUpperCase();
  if (upper.includes('YAHOO')) return 'Yahoo Finance';
  if (upper.includes('MSN')) return 'MSN Finance';
  if (upper.includes('PIONEX')) {
    if (upper.includes('PERP')) return 'Pionex Perp';
    if (upper.includes('SPOT')) return 'Pionex Spot';
    return 'Pionex Scanner';
  }
  if (upper.includes('DEX')) return 'DexScreener';
  if (upper.includes('CMC')) return 'CoinMarketCap';
  if (upper.includes('KRAKEN')) return 'Kraken Screener';
  if (upper.includes('HYPERLIQUID')) return 'Hyperliquid';
  if (upper.includes('ALPACA')) return 'Alpaca';
  if (upper.includes('BINANCE')) return 'Binance';
  if (upper.includes('TWELVEDATA')) return 'TwelveData';
  return (provider || 'Markt-Feed').trim();
}

function classifyChroniclePillar(ev: ChronicleAnomalyEvent): CommentaryPillar {
  const upper = `${ev.provider || ''} ${ev.eventType || ''}`.toUpperCase();
  if (upper.includes('PIONEX')) return 'PIONEX';
  if (
    upper.includes('YAHOO') ||
    upper.includes('MSN') ||
    upper.includes('CMC') ||
    upper.includes('HEADLINE') ||
    upper.includes('DEX')
  ) {
    return 'NEWS';
  }
  return 'SCREENER';
}

function selectBalancedItems(
  candidates: CommentaryBundledItem[],
  maxTotal = 7
): CommentaryBundledItem[] {
  const buckets: Record<CommentaryPillar, CommentaryBundledItem[]> = {
    PIONEX: [],
    SCREENER: [],
    NEWS: [],
  };
  const seenKeys = new Set<string>();

  for (const item of candidates) {
    if (
      isBlockedPaperOrBacktestEvent(`${item.sourceLabel} ${item.symbol} ${item.headline} ${item.detail || ''}`)
    ) {
      continue;
    }
    const dedupeKey = `${item.pillar}:${item.symbol.toUpperCase()}:${item.headline
      .toLowerCase()
      .slice(0, 64)}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    buckets[item.pillar].push(item);
  }

  // Sort each pillar by timestamp desc, then RVOL / |changePct| desc
  const scoreItem = (it: CommentaryBundledItem): number =>
    (it.rvol || 0) * 10 + Math.abs(it.changePct || 0);
  (Object.keys(buckets) as CommentaryPillar[]).forEach((pillar) => {
    buckets[pillar].sort((a, b) => {
      const tsDiff = (b.timestamp || 0) - (a.timestamp || 0);
      if (Math.abs(tsDiff) > 60_000) return tsDiff;
      return scoreItem(b) - scoreItem(a);
    });
  });

  // Balanced 3-pillar round-robin allocation (ensuring Pionex, Screener & News stay balanced)
  const selected: CommentaryBundledItem[] = [];
  const order: CommentaryPillar[] = ['PIONEX', 'SCREENER', 'NEWS'];
  const cursors: Record<CommentaryPillar, number> = { PIONEX: 0, SCREENER: 0, NEWS: 0 };

  let madeProgress = true;
  while (selected.length < maxTotal && madeProgress) {
    madeProgress = false;
    for (const pillar of order) {
      if (selected.length >= maxTotal) break;
      const idx = cursors[pillar];
      if (idx < buckets[pillar].length) {
        selected.push(buckets[pillar][idx]);
        cursors[pillar] = idx + 1;
        madeProgress = true;
      }
    }
  }

  return selected;
}

function normalizeBaseToken(symbol: string): string {
  return symbol
    .toUpperCase()
    .replace(/USDT\.P|\/USD|\/USDT|\/EUR|USDT|USD/g, '')
    .replace(/[^A-Z0-9]/g, '');
}

function buildMetaFactsContext(
  symbol: string,
  cmcData: CmcIntelligencePayload | null
): CommentaryMetaFactsContext {
  if (!cmcData) return {};
  const baseToken = normalizeBaseToken(symbol);

  const ranked = cmcData.rankedAssets.find(
    (a) => normalizeBaseToken(a.symbol) === baseToken
  );

  const matchingSignal =
    cmcData.signals.find((s) => normalizeBaseToken(s.symbol) === baseToken) ||
    cmcData.signals[0];

  const matchingDex =
    cmcData.dexPairs.find(
      (d) =>
        normalizeBaseToken(d.baseToken) === baseToken ||
        normalizeBaseToken(d.pairSymbol).includes(baseToken)
    ) || cmcData.dexPairs[0];

  const topExchange = cmcData.exchanges[0];

  return {
    fearAndGreedIndex: cmcData.globalMetrics.fearAndGreedIndex,
    fearAndGreedLabel: cmcData.globalMetrics.fearAndGreedLabel,
    btcDominancePct: cmcData.globalMetrics.btcDominancePct,
    ethDominancePct: cmcData.globalMetrics.ethDominancePct,
    totalMarketCapUsd: cmcData.globalMetrics.totalMarketCapUsd,
    dexVolume24hUsd: cmcData.globalMetrics.dexVolume24hUsd,
    cmcRank: ranked?.cmcRank,
    assetChange24hPct: ranked?.change24hPct,
    assetTag: ranked?.tag,
    matchingHeadline: matchingSignal?.headline,
    matchingCommunitySummary: matchingSignal?.summary,
    matchingCommunityVotesPct: matchingSignal?.bullishVotesPct,
    topExchangeName: topExchange?.name,
    topExchangeLiquidityScore: topExchange?.liquidityScore,
    matchingDexPair: matchingDex
      ? {
          pairSymbol: matchingDex.pairSymbol,
          dexName: matchingDex.dexName,
          network: matchingDex.network,
          liquidityUsd: matchingDex.liquidityUsd,
          volume24hUsd: matchingDex.volume24hUsd,
          txns24hBuys: matchingDex.txns24hBuys,
          txns24hSells: matchingDex.txns24hSells,
          securityScore: matchingDex.securityScore,
        }
      : undefined,
  };
}

class LiveVoiceCommentatorService {
  private speechSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;
  private listeners: Set<SnapshotListener> = new Set();
  private seenEventIds: Set<string> = new Set();
  private coveredEventIds: Set<string> = new Set();
  private announcedDebateHistory: Map<string, number> = new Map();
  private assetCueCooldownMap: Map<string, number> = new Map();
  private lastSpokenMoveByAsset: Map<
    string,
    { ts: number; direction: RemoteCueDirection; mainPct: number; shortPct: number }
  > = new Map();
  private spokenSentenceCooldownMap: Map<string, number> = new Map();
  private activePredictionsByAsset: Map<string, TrackedVoicePrediction> = new Map();
  private rollingAssetPrices: Map<string, Array<{ ts: number; price: number }>> = new Map();
  private predictionWatchTimer: number | null = null;
  private pionexUpdateTimer: number | null = null;
  private recentSpokenTexts: string[] = [];
  private openerCounter = 0;
  private pendingBundleItems: Map<string, CommentaryBundledItem> = new Map();
  private bundleFlushTimer: number | null = null;
  private latestFeedSnapshot: LiveFeedIngestPayload = {};
  private lastFeedIngestActive = false;
  private streamingModeActive = false;
  private manualOverrideOutsideStream = false;
  private nextDigestAt = Date.now() + DIGEST_INTERVAL_MS;
  private lastDigestAt: number | null = null;
  private nextPionexUpdateAt = Date.now() + PIONEX_UPDATE_INTERVAL_MS;
  private lastPionexUpdateAt: number | null = null;
  private queue: InternalQueuedItem[] = [];
  private pendingConfirmations: Map<string, InternalPendingConfirmation> = new Map();
  private trackedTensorOutcomes: Map<string, TrackedTensorOutcome> = new Map();
  private confirmationHistory: PendingConfirmationItem[] = [];
  private confirmWatchTimer: number | null = null;
  private history: CommentaryBroadcastItem[] = [];
  private currentItem: CommentaryBroadcastItem | null = null;
  private isPaused = false;
  private isProcessing = false;
  private lastBroadcastAt = 0;
  private broadcastTimer: number | null = null;
  private introPlayedThisSession = false;
  private activeUtteranceCancel = false;
  private lastError: string | null = null;

  private prefs: VoiceCommentatorPrefs = {
    voiceName: '',
    speechRate: 1.05,
    speechPitch: 1.0,
    ttsEngineMode: 'BROWSER',
    qwenSpeaker: 'ryan',
    googleVoice: 'Kore',
    googleStyle: '',
    criticalOnlyMode: false,
    externalLogMode: false,
    threeBarConfirmEnabled: true,
  };
  private externalLogPollTimer: number | null = null;
  private externalLogTotalCount = 0;
  private agentMemory: VoiceAgentMemoryState = {
    marketStorySummary: 'Sitzung gestartet — noch keine Marktlage angesagt.',
    activeUserDirective: null,
    symbolArcs: [],
    dispatchHistory: [],
    lastUpdatedAt: Date.now(),
  };
  private coachState: VoiceAgentCoachState = {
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
  private availableVoices: SpeechSynthesisVoice[] = [];
  private ttsStatus: TtsBackendStatus | null = null;
  private lastTtsProviderUsed: 'GOOGLE_NATURAL' | 'QWENTTS' | 'BROWSER' | 'CLIP' = 'BROWSER';
  private vuListeners: Set<VuListener> = new Set();
  private vuReading: VuMeterReading = { left: 0, right: 0, peak: 0, activeSource: 'IDLE' };
  private vuTimer: number | null = null;
  private speechEnvelopeEnergy = 0;
  private activeAudioStopper: (() => void) | null = null;
  private ttsAudioCtx: AudioContext | null = null;
  private activeChartSymbol = '';
  private activeChartDataSource: DataSourceQuality = 'FALLBACK';
  private activeChartIsSynthetic = false;
  private lastClosedCandleBarTimeBySeries: Map<string, number> = new Map();

  constructor() {
    this.loadPrefs();
    if (this.speechSupported) {
      this.refreshVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', () => {
        this.refreshVoices();
      });
    }
    arcadeSoundEngine.subscribePreferences(() => {
      this.emitState();
    });
    if (typeof window !== 'undefined') {
      void this.refreshTtsBackendStatus();
      void this.hydrateAgentMemory();
      this.startPredictionWatchLoop();
      this.startPionexUpdateWatchLoop();
      this.startConfirmWatchLoop();
      if (this.prefs.externalLogMode) {
        this.startExternalLogPollLoop();
      }
    }
  }

  public async hydrateAgentMemory(): Promise<void> {
    const [mem, coach] = await Promise.all([
      fetchVoiceAgentMemory(),
      fetchVoiceCoachState(),
    ]);
    if (mem) {
      this.agentMemory = mem;
      if (mem.coachState) {
        this.coachState = mem.coachState;
      }
    }
    if (coach) {
      this.coachState = coach;
    }
    if (mem || coach) {
      this.emitState();
    }
  }

  public async submitDispatchFeedback(opts: {
    eventId?: string;
    symbol?: string;
    spokenText?: string;
    rating: Extract<VoiceCoachRating, 'CORRECT' | 'WRONG' | 'TIP'>;
    tipText?: string;
  }): Promise<void> {
    const res = await submitVoiceCoachFeedback(opts);
    if (res.coachState) {
      this.coachState = res.coachState;
    }
    if (res.agentMemory) {
      this.agentMemory = res.agentMemory;
    }
    this.emitState();
  }

  private startPredictionWatchLoop(): void {
    if (this.predictionWatchTimer !== null || typeof window === 'undefined') return;
    this.predictionWatchTimer = window.setInterval(() => {
      this.evaluateActivePredictions(Date.now());
    }, PREDICTION_WATCH_INTERVAL_MS);
  }

  private startConfirmWatchLoop(): void {
    if (this.confirmWatchTimer !== null || typeof window === 'undefined') return;
    this.confirmWatchTimer = window.setInterval(() => {
      const now = Date.now();
      if (this.pendingConfirmations.size > 0) {
        this.evaluatePendingConfirmations(now);
      }
      if (this.trackedTensorOutcomes.size > 0) {
        this.evaluateTrackedTensorOutcomes(now);
      }
    }, CONFIRM_WATCH_TICK_MS);
  }

  private startPionexUpdateWatchLoop(): void {
    if (this.pionexUpdateTimer !== null || typeof window === 'undefined') return;
    this.pionexUpdateTimer = window.setInterval(() => {
      const now = Date.now();
      if (
        now >= this.nextPionexUpdateAt &&
        this.isVoiceModeEnabled() &&
        !this.isPaused &&
        !this.prefs.criticalOnlyMode &&
        !this.prefs.externalLogMode
      ) {
        this.triggerPionexFiveMinuteUpdate(this.latestFeedSnapshot, false);
      }
    }, 15_000);
  }

  public async refreshTtsBackendStatus(force = false): Promise<TtsBackendStatus | null> {
    try {
      this.ttsStatus = await fetchTtsBackendStatus(force);
      this.emitState();
      return this.ttsStatus;
    } catch {
      return this.ttsStatus;
    }
  }

  private loadPrefs(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(VOICE_PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.prefs = {
          voiceName: typeof parsed.voiceName === 'string' ? parsed.voiceName : '',
          speechRate:
            typeof parsed.speechRate === 'number'
              ? Math.max(0.8, Math.min(1.4, parsed.speechRate))
              : 1.05,
          speechPitch:
            typeof parsed.speechPitch === 'number'
              ? Math.max(0.85, Math.min(1.2, parsed.speechPitch))
              : 1.0,
          ttsEngineMode:
            parsed.ttsEngineMode === 'GOOGLE_NATURAL' ||
            parsed.ttsEngineMode === 'QWENTTS' ||
            parsed.ttsEngineMode === 'BROWSER'
              ? parsed.ttsEngineMode
              : 'BROWSER',
          qwenSpeaker:
            typeof parsed.qwenSpeaker === 'string' && parsed.qwenSpeaker.trim()
              ? parsed.qwenSpeaker.trim()
              : 'ryan',
          googleVoice:
            typeof parsed.googleVoice === 'string' && parsed.googleVoice.trim()
              ? parsed.googleVoice.trim()
              : 'Kore',
          googleStyle: typeof parsed.googleStyle === 'string' ? parsed.googleStyle.trim() : '',
          criticalOnlyMode: Boolean(parsed.criticalOnlyMode),
          externalLogMode: Boolean(parsed.externalLogMode),
          threeBarConfirmEnabled:
            typeof parsed.threeBarConfirmEnabled === 'boolean'
              ? parsed.threeBarConfirmEnabled
              : true,
        };
      }
    } catch {
      // keep defaults
    }
  }

  private savePrefs(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(this.prefs));
    } catch {
      // ignore
    }
  }

  private refreshVoices(): void {
    if (!this.speechSupported) return;
    const all = window.speechSynthesis.getVoices();
    const scoreVoice = (v: SpeechSynthesisVoice): number => {
      const isDe = v.lang.toLowerCase().startsWith('de');
      const isGoogle = /google/i.test(v.name);
      const isNatural = /natural|neural|online/i.test(v.name);
      const isKnownGoodDe = /katja|conrad|seraphina|florian|anna|hedda|stefan/i.test(v.name);
      return (isDe ? 100 : 0) + (isGoogle ? 40 : 0) + (isNatural ? 30 : 0) + (isKnownGoodDe ? 10 : 0);
    };
    const ordered = [...all].sort((a, b) => scoreVoice(b) - scoreVoice(a));
    this.availableVoices = ordered;
    const german = ordered.filter((v) => v.lang.toLowerCase().startsWith('de'));
    if (!this.prefs.voiceName && german.length > 0) {
      const preferred =
        german.find((v) => /google/i.test(v.name)) ||
        german.find((v) => /natural|neural|online/i.test(v.name)) ||
        german.find((v) => /katja|conrad|seraphina|florian|anna|hedda|stefan/i.test(v.name)) ||
        german[0];
      this.prefs.voiceName = preferred.name;
    }
    this.emitState();
  }

  public setStreamingModeActive(active: boolean): void {
    const next = Boolean(active);
    if (this.streamingModeActive === next) return;
    this.streamingModeActive = next;
    if (!next) {
      this.manualOverrideOutsideStream = false;
      this.queue = [];
      this.stopCurrentSpeechOnly();
      if (this.broadcastTimer) {
        window.clearTimeout(this.broadcastTimer);
        this.broadcastTimer = null;
      }
      if (this.bundleFlushTimer) {
        window.clearTimeout(this.bundleFlushTimer);
        this.bundleFlushTimer = null;
      }
      this.pendingBundleItems.clear();
    }
    this.emitState();
  }

  public isVoiceModeEnabled(): boolean {
    if (!this.streamingModeActive && !this.manualOverrideOutsideStream) {
      return false;
    }
    const audioPrefs = arcadeSoundEngine.getPreferences();
    return audioPrefs.enabled && audioPrefs.pack === 'VOICE_COMMENTATOR';
  }

  public activateVoiceMode(): void {
    this.manualOverrideOutsideStream = true;
    arcadeSoundEngine.updatePreferences({
      enabled: true,
      pack: 'VOICE_COMMENTATOR',
    });
    this.isPaused = false;
    if (this.nextPionexUpdateAt <= Date.now()) {
      this.nextPionexUpdateAt = Date.now() + PIONEX_UPDATE_INTERVAL_MS;
    }
    this.emitState();
  }

  public updatePrefs(patch: Partial<VoiceCommentatorPrefs>): void {
    this.prefs = { ...this.prefs, ...patch };
    this.savePrefs();
    this.emitState();
  }

  public saveAllPreferences(): void {
    this.savePrefs();
    arcadeSoundEngine.updatePreferences(arcadeSoundEngine.getPreferences());
    this.emitState();
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeVu(listener: VuListener): () => void {
    this.vuListeners.add(listener);
    listener({ ...this.vuReading });
    return () => {
      this.vuListeners.delete(listener);
    };
  }

  private emitVu(next: VuMeterReading): void {
    this.vuReading = next;
    for (const l of this.vuListeners) {
      try {
        l(next);
      } catch {
        // ignore
      }
    }
  }

  private startBrowserSpeechVuLoop(source: 'BROWSER' | 'CLIP'): void {
    this.stopVuLoop();
    this.speechEnvelopeEnergy = 0.65;
    let tick = 0;
    this.vuTimer = window.setInterval(() => {
      tick++;
      // Syllable-modulated speech cadence damped smoothly
      const cadence = 0.35 + Math.abs(Math.sin(tick * 0.55)) * 0.38 + Math.abs(Math.cos(tick * 0.31)) * 0.18;
      this.speechEnvelopeEnergy = this.speechEnvelopeEnergy * 0.72 + cadence * 0.28;
      const left = Math.max(0.06, Math.min(0.95, this.speechEnvelopeEnergy * (0.94 + Math.sin(tick * 0.8) * 0.06)));
      const right = Math.max(0.06, Math.min(0.95, this.speechEnvelopeEnergy * (0.92 + Math.cos(tick * 0.7) * 0.08)));
      const peak = Math.max(left, right, this.vuReading.peak * 0.94);
      this.emitVu({ left, right, peak, activeSource: source });
    }, 45);
  }

  private stopVuLoop(): void {
    if (this.vuTimer !== null) {
      window.clearInterval(this.vuTimer);
      this.vuTimer = null;
    }
    this.speechEnvelopeEnergy = 0;
    this.emitVu({ left: 0, right: 0, peak: 0, activeSource: 'IDLE' });
  }

  public getSnapshot(): VoiceCommentatorSnapshot {
    const status: VoiceDeskStatus = this.isPaused
      ? 'PAUSED'
      : this.currentItem?.status === 'SPEAKING'
      ? 'SPEAKING'
      : this.currentItem?.status === 'GENERATING' || this.isProcessing
      ? 'GENERATING'
      : 'IDLE';

    return {
      isVoiceModeActive: this.isVoiceModeEnabled(),
      status,
      isPaused: this.isPaused,
      currentItem: this.currentItem ? { ...this.currentItem } : null,
      queue: this.queue.map((q, idx) => ({
        id: `queued-${idx}-${q.req.eventId}`,
        eventId: q.req.eventId,
        timestamp: Date.now(),
        timeFormatted: '--:--:--',
        symbol: q.req.symbol,
        category: q.req.category,
        mode: q.req.mode,
        eventType: q.req.eventType || q.clipCategory,
        sourceLabel: q.sourceLabel,
        coveredSources: q.req.bundledItems
          ? Array.from(new Set(q.req.bundledItems.map((b) => b.sourceLabel)))
          : undefined,
        coveredIds: q.req.bundledItems
          ? q.req.bundledItems.map((b) => b.id)
          : [q.req.eventId],
        headline: q.req.headline,
        spokenText: '',
        metaFactSummary: '',
        generatedBy: 'gemini',
        status: 'QUEUED',
      })),
      history: this.history.map((h) => ({ ...h })),
      availableVoices: this.availableVoices.map((v) => ({
        name: v.name,
        lang: v.lang,
      })),
      prefs: { ...this.prefs },
      ttsStatus: this.ttsStatus ? { ...this.ttsStatus } : null,
      lastTtsProviderUsed: this.lastTtsProviderUsed,
      lastError: this.lastError,
      speechSupported: this.speechSupported,
      coveredEventIds: Array.from(this.coveredEventIds),
      nextDigestAt: this.nextDigestAt,
      lastDigestAt: this.lastDigestAt,
      nextPionexUpdateAt: this.nextPionexUpdateAt,
      lastPionexUpdateAt: this.lastPionexUpdateAt,
      pendingBundleCount: this.pendingBundleItems.size,
      externalLogTotalCount: this.externalLogTotalCount,
      agentMemory: {
        ...this.agentMemory,
        symbolArcs: [...(this.agentMemory.symbolArcs || [])],
        dispatchHistory: [...(this.agentMemory.dispatchHistory || [])],
      },
      coachState: {
        ...this.coachState,
        activeCoachingTips: [...(this.coachState.activeCoachingTips || [])],
        symbolAccuracy: [...(this.coachState.symbolAccuracy || [])],
        recentFeedback: [...(this.coachState.recentFeedback || [])],
        ratedEventIds: [...(this.coachState.ratedEventIds || [])],
      },
      pendingConfirmations: Array.from(this.pendingConfirmations.values()).map((p) => ({
        id: p.id,
        symbol: p.symbol,
        direction: p.direction,
        validBars: p.validBars,
        requiredBars: p.requiredBars,
        anchorPrice: p.anchorPrice,
        currentPrice: p.currentPrice,
        moveFromAnchorPct: p.moveFromAnchorPct,
        moveBar2Pct: p.moveBar2Pct,
        createdAt: p.createdAt,
        nextCheckDueAt: p.nextCheckDueAt,
        headline: p.headline,
        sourceLabel: p.sourceLabel,
        status: 'PENDING' as const,
      })),
      confirmationHistory: this.confirmationHistory.map((h) => ({ ...h })),
    };
  }

  private emitState(): void {
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      try {
        l(snap);
      } catch {
        // ignore
      }
    }
  }

  private recordLivePriceSamples(input: LiveFeedIngestPayload, now = Date.now()): void {
    const latestByAsset = new Map<string, number>();

    for (const a of input.cmcData?.rankedAssets || []) {
      if (a.price > 0) {
        const k = normalizeBaseToken(a.symbol);
        if (k) latestByAsset.set(k, a.price);
      }
    }
    for (const t of input.screenerStatus?.tickers || []) {
      if (t.price > 0) {
        const k = normalizeBaseToken(t.symbol);
        if (k) latestByAsset.set(k, t.price);
      }
    }
    for (const t of input.pionexData?.tickers || []) {
      if (t.price > 0) {
        const k = normalizeBaseToken(t.canonicalSymbol || t.baseAsset);
        if (k) latestByAsset.set(k, t.price);
      }
    }

    for (const [assetKey, price] of latestByAsset.entries()) {
      let arr = this.rollingAssetPrices.get(assetKey);
      if (!arr) {
        arr = [];
        this.rollingAssetPrices.set(assetKey, arr);
      }
      const last = arr[arr.length - 1];
      if (!last || now - last.ts >= 12_000) {
        arr.push({ ts: now, price });
      } else {
        last.price = price;
      }
      // Retain ~22 minutes of samples
      while (arr.length > 0 && now - arr[0].ts > 22 * 60_000) {
        arr.shift();
      }
      if (arr.length > 110) {
        arr.splice(0, arr.length - 110);
      }
    }

    while (this.rollingAssetPrices.size > 1500) {
      const oldestKey = this.rollingAssetPrices.keys().next().value;
      if (!oldestKey) break;
      this.rollingAssetPrices.delete(oldestKey);
    }
  }

  private computeShortWindowMove(
    symbol: string,
    currentPrice?: number,
    now = Date.now()
  ): { pct: number; windowLabel: string } | null {
    const assetKey = normalizeBaseToken(symbol || '');
    if (!assetKey) return null;
    const arr = this.rollingAssetPrices.get(assetKey);
    if (!arr || arr.length < 2) return null;

    const livePrice =
      typeof currentPrice === 'number' && Number.isFinite(currentPrice) && currentPrice > 0
        ? currentPrice
        : arr[arr.length - 1].price;
    if (!(livePrice > 0)) return null;

    let best5m: { ts: number; price: number; diff: number } | null = null;
    let earliestShort: { ts: number; price: number; age: number } | null = null;
    let best15m: { ts: number; price: number; diff: number } | null = null;

    for (const sample of arr) {
      if (!(sample.price > 0)) continue;
      const age = now - sample.ts;
      if (age >= 4 * 60_000 && age <= 7.5 * 60_000) {
        const diff = Math.abs(age - 5 * 60_000);
        if (!best5m || diff < best5m.diff) {
          best5m = { ts: sample.ts, price: sample.price, diff };
        }
      } else if (age >= 90_000 && age < 4 * 60_000) {
        if (!earliestShort || age > earliestShort.age) {
          earliestShort = { ts: sample.ts, price: sample.price, age };
        }
      } else if (age > 7.5 * 60_000 && age <= 20 * 60_000) {
        const diff = Math.abs(age - 15 * 60_000);
        if (!best15m || diff < best15m.diff) {
          best15m = { ts: sample.ts, price: sample.price, diff };
        }
      }
    }

    if (best5m) {
      return {
        pct: Number((((livePrice - best5m.price) / best5m.price) * 100).toFixed(2)),
        windowLabel: 'in den letzten 5 Minuten',
      };
    }
    if (earliestShort) {
      const mins = Math.max(2, Math.round(earliestShort.age / 60_000));
      return {
        pct: Number((((livePrice - earliestShort.price) / earliestShort.price) * 100).toFixed(2)),
        windowLabel: `in den letzten ${mins} Minuten`,
      };
    }
    if (best15m) {
      return {
        pct: Number((((livePrice - best15m.price) / best15m.price) * 100).toFixed(2)),
        windowLabel: 'in den letzten 15 Minuten',
      };
    }
    return null;
  }

  private chronicleToBundledItem(ev: ChronicleAnomalyEvent): CommentaryBundledItem | null {
    if (
      isBlockedPaperOrBacktestEvent(`${ev.eventType} ${ev.provider} ${ev.headline} ${ev.detail}`)
    ) {
      return null;
    }
    const isBreakout =
      ev.eventType === 'HIGH_OF_DAY' || isBreakoutAlertText(`${ev.headline} ${ev.detail}`);
    if (isBreakout && (ev.isSynthetic || ev.isClosedCandleConfirmed === false)) {
      return null;
    }
    const pillar = classifyChroniclePillar(ev);
    const sourceLabel = formatCommentarySourceLabel(ev.provider, ev.eventType);
    const shortMove = this.computeShortWindowMove(ev.symbol, ev.price > 0 ? ev.price : undefined);
    return {
      id: ev.id,
      pillar,
      sourceLabel,
      symbol: ev.symbol,
      headline: ev.headline,
      detail: ev.detail,
      price: ev.price > 0 ? ev.price : undefined,
      changePct: Number.isFinite(ev.changePct) && ev.changePct !== 0 ? ev.changePct : undefined,
      changeWindowLabel: ev.eventType === 'CMC_DEX_FLOW' ? 'in der letzten Stunde' : 'auf 24-Stunden-Sicht',
      shortChangePct: shortMove?.pct,
      shortChangeWindowLabel: shortMove?.windowLabel,
      rvol: Number.isFinite(ev.rvol) && ev.rvol > 0 ? ev.rvol : undefined,
      severity: ev.severity,
      isSynthetic: ev.isSynthetic,
      isClosedCandleConfirmed: ev.isClosedCandleConfirmed,
      timestamp: ev.timestamp,
    };
  }

  private financeNewsToBundledItem(item: FinanceNewsItem): CommentaryBundledItem | null {
    if (isBlockedPaperOrBacktestEvent(`${item.title} ${item.summary}`)) return null;
    const shortMove = this.computeShortWindowMove(item.symbol);
    return {
      id: item.id,
      pillar: 'NEWS',
      sourceLabel: formatCommentarySourceLabel(item.sourceLabel || item.provider, item.provider),
      symbol: item.symbol,
      headline: item.title,
      detail: item.summary,
      shortChangePct: shortMove?.pct,
      shortChangeWindowLabel: shortMove?.windowLabel,
      severity: item.sentiment,
      timestamp: item.publishedAt,
    };
  }

  private pionexTickerToBundledItem(
    ticker: PionexMarketTicker,
    bucketMs = PIONEX_BUCKET_MS
  ): CommentaryBundledItem {
    const bucket = Math.floor(Date.now() / bucketMs);
    const tagPart = ticker.signalTag !== 'NORMAL' ? ticker.signalTag : 'MOMENTUM';
    const hasServer5m =
      typeof ticker.change5mPct === 'number' && Number.isFinite(ticker.change5mPct);
    const shortMove = hasServer5m
      ? { pct: ticker.change5mPct!, windowLabel: 'in den letzten 5 Minuten' }
      : this.computeShortWindowMove(ticker.canonicalSymbol, ticker.price);
    const effectiveDirPct =
      shortMove && Math.abs(shortMove.pct) >= 0.4 ? shortMove.pct : ticker.change24hPct;
    const continuationNote =
      Math.abs(ticker.change24hPct) >= 12
        ? ` · 24h Gesamt ${ticker.change24hPct >= 0 ? '+' : ''}${ticker.change24hPct.toFixed(1)}% (${
            shortMove
              ? `5m-Impuls ${shortMove.pct >= 0 ? '+' : ''}${shortMove.pct.toFixed(2)}%`
              : 'Bestandsbewegung'
          })`
        : '';
    return {
      id: `PNX-${ticker.symbol}-${tagPart}-${bucket}`,
      pillar: 'PIONEX',
      sourceLabel: `Pionex ${ticker.marketType === 'PERP' ? 'Perp' : 'Spot'}`,
      symbol: ticker.canonicalSymbol,
      headline: `${ticker.canonicalSymbol} ${tagPart} (${
        shortMove
          ? `${shortMove.pct >= 0 ? '+' : ''}${shortMove.pct.toFixed(2)}% 5m / `
          : ''
      }${ticker.change24hPct >= 0 ? '+' : ''}${ticker.change24hPct.toFixed(2)}% 24h)`,
      detail: `24h Vol $${Math.round(ticker.amount24hUsd).toLocaleString('en-US')} · RVOL ${ticker.rvolScore.toFixed(2)}x · Range ${ticker.rangePct.toFixed(1)}%${continuationNote}`,
      price: ticker.price,
      changePct: ticker.change24hPct,
      changeWindowLabel: 'auf 24-Stunden-Sicht',
      shortChangePct: shortMove?.pct,
      shortChangeWindowLabel: shortMove?.windowLabel,
      rvol: ticker.rvolScore,
      severity:
        effectiveDirPct > 0.5
          ? 'BULLISH'
          : effectiveDirPct < -0.5
          ? 'BEARISH'
          : 'NEUTRAL',
      isSynthetic: false,
      isClosedCandleConfirmed: ticker.signalTag === 'BREAKOUT' ? false : undefined,
      timestamp: ticker.updatedAt || Date.now(),
    };
  }

  private inferBundledDirection(item: {
    severity?: string;
    changePct?: number;
    shortChangePct?: number;
    headline?: string;
    detail?: string;
  }): RemoteCueDirection {
    if (typeof item.shortChangePct === 'number') {
      if (item.shortChangePct >= 0.5) return 'UP';
      if (item.shortChangePct <= -0.5) return 'DOWN';
    }
    if (item.severity === 'BULLISH') return 'UP';
    if (item.severity === 'BEARISH') return 'DOWN';
    if (typeof item.changePct === 'number') {
      if (item.changePct >= 1.2) return 'UP';
      if (item.changePct <= -1.2) return 'DOWN';
    }
    const text = `${item.headline || ''} ${item.detail || ''}`.toLowerCase();
    if (/\b(long|bull|rally|surge|breakout|ausbruch|steigt|gestiegen|anstieg|kaufdruck)\b/.test(text)) {
      return 'UP';
    }
    if (/\b(short|bear|drop|crash|dump|fall|fällt|gefallen|verkaufsdruck)\b/.test(text)) {
      return 'DOWN';
    }
    return 'FLAT';
  }

  private normalizeSpokenSentenceKey(text: string): string {
    return (text || '')
      .toLowerCase()
      .replace(/[^a-z0-9äöüß]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
  }

  private getAssetDirectionKey(symbol: string, direction: RemoteCueDirection): string {
    const token = normalizeBaseToken(symbol || 'BTC') || 'BTC';
    return `${token}:${direction}`;
  }

  private isAssetDirectionCoolingDown(
    symbol: string,
    direction: RemoteCueDirection,
    now = Date.now()
  ): boolean {
    const key = this.getAssetDirectionKey(symbol, direction);
    const prevAt = this.assetCueCooldownMap.get(key);
    if (!prevAt) return false;
    if (now - prevAt < ASSET_DIRECTION_COOLDOWN_MS) return true;
    this.assetCueCooldownMap.delete(key);
    return false;
  }

  private shouldAllowEscalation(
    symbol: string,
    direction: RemoteCueDirection,
    currentShortPct: number,
    currentMainPct: number,
    now = Date.now()
  ): boolean {
    if (!symbol || direction === 'FLAT') return false;
    const key = this.getAssetDirectionKey(symbol, direction);
    const prev = this.lastSpokenMoveByAsset.get(key);
    if (!prev) return false;
    const elapsed = now - prev.ts;
    if (elapsed < 2.5 * 60_000) return false;
    const mainDelta = Math.abs(currentMainPct - prev.mainPct);
    const absShort = Math.abs(currentShortPct);
    if (elapsed < 4.5 * 60_000) {
      return mainDelta >= 5.0 || absShort >= 4.0;
    }
    return absShort >= 2.2 || mainDelta >= 5.0;
  }

  private recordAssetDirectionSpoken(
    symbol: string,
    direction: RemoteCueDirection,
    now = Date.now(),
    mainPct = 0,
    shortPct = 0
  ): void {
    if (!symbol || direction === 'FLAT') return;
    const key = this.getAssetDirectionKey(symbol, direction);
    this.assetCueCooldownMap.set(key, now);
    this.lastSpokenMoveByAsset.set(key, {
      ts: now,
      direction,
      mainPct: Number.isFinite(mainPct) ? mainPct : 0,
      shortPct: Number.isFinite(shortPct) ? shortPct : 0,
    });
    while (this.assetCueCooldownMap.size > 200) {
      const oldest = this.assetCueCooldownMap.keys().next().value;
      if (!oldest) break;
      this.assetCueCooldownMap.delete(oldest);
    }
    while (this.lastSpokenMoveByAsset.size > 200) {
      const oldest = this.lastSpokenMoveByAsset.keys().next().value;
      if (!oldest) break;
      this.lastSpokenMoveByAsset.delete(oldest);
    }
  }

  private isSpokenTextCoolingDown(text: string, now = Date.now()): boolean {
    const key = this.normalizeSpokenSentenceKey(text);
    if (!key) return true;
    const prevAt = this.spokenSentenceCooldownMap.get(key);
    if (!prevAt) return false;
    if (now - prevAt < SPOKEN_SENTENCE_COOLDOWN_MS) return true;
    this.spokenSentenceCooldownMap.delete(key);
    return false;
  }

  private recordSpokenTextCooldown(text: string, now = Date.now()): void {
    const key = this.normalizeSpokenSentenceKey(text);
    if (!key) return;
    this.spokenSentenceCooldownMap.set(key, now);
    while (this.spokenSentenceCooldownMap.size > 120) {
      const oldest = this.spokenSentenceCooldownMap.keys().next().value;
      if (!oldest) break;
      this.spokenSentenceCooldownMap.delete(oldest);
    }
  }

  private isSignificantAutomaticItem(item: CommentaryBundledItem): boolean {
    const isBreakout = isBreakoutAlertText(`${item.headline} ${item.detail || ''}`);
    if (isBreakout) {
      if (item.isSynthetic || item.isClosedCandleConfirmed === false) return false;
      if (
        this.activeChartIsSynthetic &&
        this.activeChartSymbol &&
        normalizeBaseToken(item.symbol) === normalizeBaseToken(this.activeChartSymbol)
      ) {
        return false;
      }
    }
    if (item.isSynthetic) return false;

    const dir = this.inferBundledDirection(item);
    if (dir === 'FLAT') return false;

    const absShort = typeof item.shortChangePct === 'number' ? Math.abs(item.shortChangePct) : 0;
    const absChg = typeof item.changePct === 'number' ? Math.abs(item.changePct) : 0;
    const rvol = typeof item.rvol === 'number' ? item.rvol : 0;

    if (item.pillar === 'PIONEX' || item.pillar === 'SCREENER') {
      // Trigger immediately on sharp short-window bursts (2–15m) or substantial 24h moves
      if (absShort >= 0.85) return true;
      if (absChg >= 2.2) return true;
      if (rvol >= 2.4 && absChg >= 1.0) return true;
      return false;
    }

    // NEWS / DEX items: skip generic non-asset macro chatter unless a strong move is attached
    const base = normalizeBaseToken(item.symbol || '');
    const isGenericMacro =
      !base || ['CRYPTO', 'MARKET', 'GLOBAL', 'MACRO', 'NEWS', 'ALL', 'DESK'].includes(base);
    if (isGenericMacro && absChg < 2.2 && absShort < 0.85) return false;

    return absShort >= 0.85 || absChg >= 1.8 || item.severity === 'BULLISH' || item.severity === 'BEARISH';
  }

  private filterAutoActionableItems(items: CommentaryBundledItem[]): CommentaryBundledItem[] {
    const now = Date.now();
    return items.filter((item) => {
      if (!this.isSignificantAutomaticItem(item)) return false;
      const dir = this.inferBundledDirection(item);
      if (!this.isAssetDirectionCoolingDown(item.symbol, dir, now)) return true;
      return this.shouldAllowEscalation(
        item.symbol,
        dir,
        item.shortChangePct ?? 0,
        item.changePct ?? 0,
        now
      );
    });
  }

  private collectBundledCandidates(
    input: LiveFeedIngestPayload,
    options: { onlyUnseen: boolean; useCoveredCheck?: boolean; bucketMs?: number }
  ): CommentaryBundledItem[] {
    const candidates: CommentaryBundledItem[] = [];
    const checkSet = options.useCoveredCheck ? this.coveredEventIds : this.seenEventIds;
    const effectiveBucketMs = options.bucketMs || SYNTHETIC_BUCKET_MS;
    const isAlreadyHandled = (id: string): boolean => {
      if (!options.onlyUnseen) return false;
      if (checkSet.has(id)) return true;
      if (id.startsWith('CHR-') && checkSet.has(id.slice(4))) return true;
      if (!id.startsWith('CHR-') && checkSet.has(`CHR-${id}`)) return true;
      return false;
    };

    // 1. All unseen Chronicle Headline Feed entries (Screener anomalies + Yahoo/MSN/CMC/DEX/Pionex events)
    const chronicle = input.screenerStatus?.chronicle || [];
    for (const ev of chronicle.slice(0, 30)) {
      if (isAlreadyHandled(ev.id)) continue;
      const b = this.chronicleToBundledItem(ev);
      if (b) candidates.push(b);
    }

    // 2. Kraken Screener live anomalies (including genuine short-window 2-15m bursts)
    const scrTickers = (input.screenerStatus?.tickers || [])
      .filter((t) => {
        const shortMove = this.computeShortWindowMove(t.symbol, t.price);
        return (
          (shortMove !== null && Math.abs(shortMove.pct) >= 0.85) ||
          Math.abs(t.change24hPct) >= 2.2 ||
          (t.rvol >= 2.3 && Math.abs(t.change24hPct) >= 1.0) ||
          Math.abs(t.zScore) >= 2.3
        );
      })
      .slice(0, 6);
    const bucket = Math.floor(Date.now() / effectiveBucketMs);
    for (const t of scrTickers) {
      if (t.isSynthetic) continue;
      const isBreakoutRow = t.signalTag === 'HIGH OF DAY';
      if (isBreakoutRow && t.isClosedCandleConfirmed === false) continue;
      const id = `SCR-${t.symbol}-${t.signalTag}-${bucket}`;
      if (isAlreadyHandled(id)) continue;
      const shortMove = this.computeShortWindowMove(t.symbol, t.price);
      const effPct = shortMove && Math.abs(shortMove.pct) >= 0.4 ? shortMove.pct : t.change24hPct;
      candidates.push({
        id,
        pillar: 'SCREENER',
        sourceLabel: formatCommentarySourceLabel(t.provider, 'CHRONICLE'),
        symbol: t.symbol,
        headline: `${t.symbol} ${t.signalTag !== 'NORMAL' ? t.signalTag : 'Momentum'} (${t.change24hPct >= 0 ? '+' : ''}${t.change24hPct.toFixed(2)}% 24h${
          shortMove ? ` / ${shortMove.pct >= 0 ? '+' : ''}${shortMove.pct.toFixed(2)}% kurz` : ''
        })`,
        detail: `RVOL ${t.rvol.toFixed(2)}x · Z-Score ${t.zScore.toFixed(2)}`,
        price: t.price,
        changePct: t.change24hPct,
        changeWindowLabel: 'auf 24-Stunden-Sicht',
        shortChangePct: shortMove?.pct,
        shortChangeWindowLabel: shortMove?.windowLabel,
        rvol: t.rvol,
        severity:
          effPct >= 0.5 ? 'BULLISH' : effPct <= -0.5 ? 'BEARISH' : 'NEUTRAL',
        isSynthetic: t.isSynthetic,
        isClosedCandleConfirmed: t.isClosedCandleConfirmed,
        timestamp: Date.now(),
      });
    }

    // 3. Pionex USDT Spot & Perp genuine movers/anomalies (prioritizing fresh 5-minute moves)
    const pionexBucketMs = Math.min(effectiveBucketMs, PIONEX_BUCKET_MS);
    const getPionex5mPct = (t: PionexMarketTicker): number | null => {
      if (typeof t.change5mPct === 'number' && Number.isFinite(t.change5mPct)) {
        return t.change5mPct;
      }
      return this.computeShortWindowMove(t.canonicalSymbol, t.price)?.pct ?? null;
    };
    const pionexTickers = (input.pionexData?.tickers || [])
      .filter((t) => {
        if (t.amount24hUsd < 150_000) return false;
        const shortPct = getPionex5mPct(t);
        return (
          (shortPct !== null && Math.abs(shortPct) >= 0.85) ||
          Math.abs(t.change24hPct) >= 3.0 ||
          (t.rvolScore >= 2.2 && Math.abs(t.change24hPct) >= 1.2)
        );
      })
      .sort((a, b) => {
        const sA = Math.abs(getPionex5mPct(a) ?? 0) * 20;
        const sB = Math.abs(getPionex5mPct(b) ?? 0) * 20;
        return (
          sB + b.rvolScore * 8 + Math.abs(b.change24hPct) - (sA + a.rvolScore * 8 + Math.abs(a.change24hPct))
        );
      })
      .slice(0, 14);
    for (const t of pionexTickers) {
      const item = this.pionexTickerToBundledItem(t, pionexBucketMs);
      if (isAlreadyHandled(item.id)) continue;
      candidates.push(item);
    }

    // 4. Yahoo Finance & MSN Finance headlines
    for (const n of (input.newsData?.items || []).slice(0, 10)) {
      if (isAlreadyHandled(n.id)) continue;
      const b = this.financeNewsToBundledItem(n);
      if (b) candidates.push(b);
    }

    // 5. CoinMarketCap Community Signals & DEX On-Chain flows
    for (const sig of (input.cmcData?.signals || []).slice(0, 6)) {
      if (isAlreadyHandled(sig.id)) continue;
      if (isBlockedPaperOrBacktestEvent(`${sig.headline} ${sig.summary}`)) continue;
      candidates.push({
        id: sig.id,
        pillar: 'NEWS',
        sourceLabel: formatCommentarySourceLabel(sig.source, sig.category),
        symbol: sig.symbol,
        headline: sig.headline,
        detail: sig.summary,
        severity: sig.sentiment === 'UNKNOWN' ? 'NEUTRAL' : sig.sentiment,
        timestamp: sig.timestamp,
      });
    }

    for (const pair of (input.cmcData?.dexPairs || []).slice(0, 3)) {
      if (Math.abs(pair.change1hPct) < 2.5 && Math.abs(pair.change24hPct) < 5.0) continue;
      const dexId = `DEX-${pair.id}-${Math.round(pair.volume24hUsd / 250000)}`;
      if (isAlreadyHandled(dexId)) continue;
      candidates.push({
        id: dexId,
        pillar: 'NEWS',
        sourceLabel: `DexScreener (${pair.dexName})`,
        symbol: pair.pairSymbol,
        headline: `${pair.pairSymbol} On-Chain Flow (${pair.change1hPct >= 0 ? '+' : ''}${pair.change1hPct.toFixed(2)}% 1h)`,
        detail: `Liq $${Math.round(pair.liquidityUsd).toLocaleString('en-US')} · Buys ${pair.txns24hBuys} / Sells ${pair.txns24hSells}`,
        price: pair.priceUsd,
        changePct: pair.change24hPct,
        changeWindowLabel: 'auf 24-Stunden-Sicht',
        shortChangePct: pair.change1hPct,
        shortChangeWindowLabel: 'in der letzten Stunde',
        severity: pair.change1hPct >= 0 ? 'BULLISH' : 'BEARISH',
        timestamp: Date.now(),
      });
    }

    return candidates;
  }

  public setActiveChartDataQuality(
    symbol: string,
    dataSource: DataSourceQuality,
    isSynthetic: boolean
  ): void {
    this.activeChartSymbol = symbol;
    this.activeChartDataSource = dataSource;
    this.activeChartIsSynthetic = Boolean(isSynthetic || dataSource === 'SYNTHETIC');
  }

  /**
   * Evaluates closed-candle breakouts ONLY when market data are genuine (not SYNTHETIC)
   * and ONLY after a candle closes (checking candles[candles.length - 2] strictly after bar advance).
   */
  public evaluateClosedCandleBreakout(opts: {
    symbol: string;
    timeframe: TimeframeId;
    candles: OHLCVCandle[];
    provider: DataProviderId;
    dataSource: DataSourceQuality;
    isSynthetic: boolean;
    cmcData?: CmcIntelligencePayload | null;
  }): boolean {
    const isSynth = Boolean(opts.isSynthetic || opts.dataSource === 'SYNTHETIC');
    this.setActiveChartDataQuality(opts.symbol, opts.dataSource, isSynth);

    if (isSynth) return false;
    if (!Array.isArray(opts.candles) || opts.candles.length < 22) return false;

    // candles[candles.length - 1] is the forming bar; candles[candles.length - 2] is the latest closed candle
    const closedBar = opts.candles[opts.candles.length - 2];
    if (!closedBar || !Number.isFinite(closedBar.time) || closedBar.close <= 0) return false;

    const seriesKey = `${opts.symbol.toUpperCase()}::${opts.timeframe}`;
    const prevClosedTime = this.lastClosedCandleBarTimeBySeries.get(seriesKey);
    if (prevClosedTime === undefined) {
      // Establish baseline without firing historical breakouts on initial chart load
      this.lastClosedCandleBarTimeBySeries.set(seriesKey, closedBar.time);
      return false;
    }
    if (closedBar.time <= prevClosedTime) {
      // Current bar has not closed yet — ignore intrabar ticks
      return false;
    }
    this.lastClosedCandleBarTimeBySeries.set(seriesKey, closedBar.time);

    // Advance any pending 3-bar confirmation for this exact symbol on genuine bar close
    this.evaluatePendingConfirmations(Date.now(), {
      symbol: opts.symbol,
      closedBarTime: closedBar.time,
      closedBarPrice: closedBar.close,
    });

    const priorRangeBars = opts.candles.slice(-22, -2);
    if (priorRangeBars.length < 15) return false;
    const priorHigh = Math.max(...priorRangeBars.map((c) => c.high));
    const priorLow = Math.min(...priorRangeBars.map((c) => c.low));
    const bullBreakout = closedBar.close > priorHigh;
    const bearBreakout = closedBar.close < priorLow;
    if (!bullBreakout && !bearBreakout) return false;

    const avgVol =
      priorRangeBars.reduce((acc, c) => acc + Math.max(0, c.volume || 0), 0) /
      Math.max(1, priorRangeBars.length);
    const rvol = avgVol > 0 ? Number((closedBar.volume / avgVol).toFixed(2)) : 1;
    const baseRef = priorRangeBars[0].close || closedBar.open;
    const changePct = baseRef > 0 ? Number((((closedBar.close - baseRef) / baseRef) * 100).toFixed(2)) : 0;

    const directionLabel = bullBreakout ? 'Aufwärts-Breakout' : 'Abwärts-Breakout';
    const ev: ChronicleAnomalyEvent = {
      id: `CLOSED-BO-${opts.symbol}-${opts.timeframe}-${closedBar.time}`,
      timestamp: Date.now(),
      timeFormatted: new Date(closedBar.time).toTimeString().split(' ')[0],
      symbol: opts.symbol,
      provider: opts.provider,
      eventType: 'HIGH_OF_DAY',
      headline: `${opts.symbol} (${opts.timeframe}) geschlossene Kerze ${directionLabel} @ ${closedBar.close}`,
      detail: `Quelle ${opts.provider} (${opts.dataSource}) · Closed Bar ${new Date(closedBar.time).toISOString()} · RVOL ${rvol}x`,
      price: closedBar.close,
      rvol,
      changePct,
      severity: bullBreakout ? 'BULLISH' : 'BEARISH',
      isSynthetic: false,
      isClosedCandleConfirmed: true,
    };
    // Chart closed-loop checks run even when the voice commentator is muted.
    this.beginChartClosedLoopCheck(ev, opts.cmcData ?? this.latestFeedSnapshot.cmcData ?? null);

    if (!this.isVoiceModeEnabled() || this.isPaused || this.prefs.externalLogMode) {
      return true;
    }

    this.enqueueChronicleEvent(ev, opts.cmcData ?? this.latestFeedSnapshot.cmcData ?? null, false);
    return true;
  }

  private beginChartClosedLoopCheck(
    ev: ChronicleAnomalyEvent,
    cmcData: CmcIntelligencePayload | null
  ): void {
    if (!this.prefs.threeBarConfirmEnabled) return;
    if (ev.isSynthetic || ev.isClosedCandleConfirmed === false) return;

    const bundled = this.chronicleToBundledItem(ev);
    const cleanSource = formatCommentarySourceLabel(ev.provider, ev.eventType);
    const req: CommentaryGenerateRequest = {
      eventId: ev.id,
      category: 'CHRONICLE',
      mode: 'SINGLE_EVENT',
      eventType: ev.eventType,
      symbol: ev.symbol,
      provider: cleanSource,
      headline: ev.headline,
      detail: ev.detail,
      price: ev.price,
      rvol: ev.rvol,
      changePct: ev.changePct,
      changeWindowLabel: bundled?.changeWindowLabel || 'auf 24-Stunden-Sicht',
      shortChangePct: bundled?.shortChangePct,
      shortChangeWindowLabel: bundled?.shortChangeWindowLabel,
      severity: ev.severity,
      isSynthetic: ev.isSynthetic,
      isClosedCandleConfirmed: ev.isClosedCandleConfirmed,
      metaFacts: buildMetaFactsContext(ev.symbol, cmcData),
      bundledItems: bundled
        ? [bundled]
        : [
            {
              id: ev.id,
              pillar: classifyChroniclePillar(ev),
              sourceLabel: cleanSource,
              symbol: ev.symbol,
              headline: ev.headline,
              detail: ev.detail,
              price: ev.price > 0 ? ev.price : undefined,
              changePct: ev.changePct,
              changeWindowLabel: 'auf 24-Stunden-Sicht',
              rvol: ev.rvol,
              severity: ev.severity,
              isSynthetic: ev.isSynthetic,
              isClosedCandleConfirmed: ev.isClosedCandleConfirmed,
              timestamp: ev.timestamp,
            },
          ],
    };
    const item: InternalQueuedItem = {
      req,
      clipCategory: 'HIGH_OF_DAY',
      sourceLabel: cleanSource,
    };
    const gate = this.shouldBufferForThreeBarConfirmation(item);
    if (gate.buffer && gate.direction && gate.anchorPrice > 0) {
      this.bufferAnnouncementForConfirmation(item, gate.assetKey, gate.direction, gate.anchorPrice);
    }
  }

  public ingestLiveFeedSnapshot(input: LiveFeedIngestPayload): void {
    this.latestFeedSnapshot = {
      screenerStatus: input.screenerStatus ?? this.latestFeedSnapshot.screenerStatus ?? null,
      pionexData: input.pionexData ?? this.latestFeedSnapshot.pionexData ?? null,
      newsData: input.newsData ?? this.latestFeedSnapshot.newsData ?? null,
      cmcData: input.cmcData ?? this.latestFeedSnapshot.cmcData ?? null,
    };

    // Always track live price history so 5m / 15m deltas are accurate even before an alert fires
    this.recordLivePriceSamples(this.latestFeedSnapshot, Date.now());

    // Pending closed-loop checks keep running even when voice is muted.
    this.evaluatePendingConfirmations(Date.now());
    this.evaluateActivePredictions(Date.now());

    const voiceActive = this.isVoiceModeEnabled();
    if (!voiceActive) {
      this.lastFeedIngestActive = false;
      return;
    }

    // In "Nur Warnungen" or "Externer Input Log" mode, suppress routine background LLM calls
    if (this.prefs.criticalOnlyMode || this.prefs.externalLogMode) {
      return;
    }

    const now = Date.now();
    if (
      now >= this.nextPionexUpdateAt &&
      !this.isPaused &&
      this.latestFeedSnapshot.pionexData?.tickers?.length
    ) {
      this.triggerPionexFiveMinuteUpdate(this.latestFeedSnapshot, false);
    }

    const justActivated = !this.lastFeedIngestActive;
    this.lastFeedIngestActive = true;

    const unseenCandidates = this.collectBundledCandidates(this.latestFeedSnapshot, {
      onlyUnseen: true,
      useCoveredCheck: false,
      bucketMs: SYNTHETIC_BUCKET_MS,
    });
    if (unseenCandidates.length === 0) return;

    // Mark all unseen items seen so calm/muted items are not re-scanned every 8s
    unseenCandidates.forEach((c) => this.recordSeenEventId(c.id));

    // Keep genuine directional movers that haven't been announced recently OR escalated significantly
    const actionable = this.filterAutoActionableItems(unseenCandidates);
    if (actionable.length === 0) {
      // Market is quiet or recently covered: wait silently
      return;
    }

    if (justActivated) {
      const balancedInitial = selectBalancedItems(actionable, 4);
      for (const item of balancedInitial) {
        this.pendingBundleItems.set(item.id, item);
      }
      this.flushPendingBundle(false);
      return;
    }

    for (const item of actionable) {
      this.pendingBundleItems.set(item.id, item);
    }
    this.emitState();

    if (this.bundleFlushTimer === null) {
      this.bundleFlushTimer = window.setTimeout(() => {
        this.bundleFlushTimer = null;
        this.flushPendingBundle(false);
      }, BUNDLE_FLUSH_WINDOW_MS);
    }
  }

  public flushPendingBundle(forceImmediate = false): void {
    if (this.bundleFlushTimer !== null) {
      window.clearTimeout(this.bundleFlushTimer);
      this.bundleFlushTimer = null;
    }
    if (this.pendingBundleItems.size === 0) return;

    const allPending = Array.from(this.pendingBundleItems.values());
    const candidatePool = forceImmediate
      ? allPending
      : this.filterAutoActionableItems(allPending);

    const selected = selectBalancedItems(candidatePool, 6);
    if (selected.length === 0) {
      this.pendingBundleItems.clear();
      return;
    }

    const selectedIds = new Set(selected.map((s) => s.id));
    selectedIds.forEach((id) => this.pendingBundleItems.delete(id));
    if (this.pendingBundleItems.size > 10) {
      const keep = selectBalancedItems(Array.from(this.pendingBundleItems.values()), 5);
      this.pendingBundleItems.clear();
      keep.forEach((k) => this.pendingBundleItems.set(k.id, k));
    }

    this.enqueueBundledRequest(selected, 'MULTI_FEED_BUNDLE', forceImmediate);
  }

  public triggerBalancedFeedDigest(
    input?: LiveFeedIngestPayload,
    forceImmediate = true
  ): void {
    const merged: LiveFeedIngestPayload = {
      screenerStatus: input?.screenerStatus ?? this.latestFeedSnapshot.screenerStatus ?? null,
      pionexData: input?.pionexData ?? this.latestFeedSnapshot.pionexData ?? null,
      newsData: input?.newsData ?? this.latestFeedSnapshot.newsData ?? null,
      cmcData: input?.cmcData ?? this.latestFeedSnapshot.cmcData ?? null,
    };
    this.latestFeedSnapshot = merged;
    this.lastDigestAt = Date.now();
    this.nextDigestAt = this.lastDigestAt + DIGEST_INTERVAL_MS;

    if (!forceImmediate && (this.prefs.criticalOnlyMode || this.prefs.externalLogMode)) {
      this.emitState();
      return;
    }

    // Collect only genuinely new, uncovered directional movers
    const uncovered = this.collectBundledCandidates(merged, {
      onlyUnseen: true,
      useCoveredCheck: true,
      bucketMs: SYNTHETIC_BUCKET_MS,
    });
    const actionableUncovered = forceImmediate
      ? uncovered
      : this.filterAutoActionableItems(uncovered);
    const selected = selectBalancedItems(actionableUncovered, 6);

    if (selected.length === 0) {
      // Automatic 3-min timer: if market is calm or nothing new happened, stay completely silent!
      if (!forceImmediate) {
        this.emitState();
        return;
      }
      // Explicit user click: rebuild concise calm-market summary via the central context-aware Agent
      this.rebuildDispatchFromMemory(merged);
      return;
    }

    selected.forEach((s) => {
      this.recordSeenEventId(s.id);
      this.pendingBundleItems.delete(s.id);
    });
    this.enqueueBundledRequest(selected, 'BALANCED_DIGEST', forceImmediate);
  }

  public triggerPionexFiveMinuteUpdate(
    input?: LiveFeedIngestPayload,
    forceImmediate = false
  ): void {
    const now = Date.now();
    const merged: LiveFeedIngestPayload = {
      screenerStatus: input?.screenerStatus ?? this.latestFeedSnapshot.screenerStatus ?? null,
      pionexData: input?.pionexData ?? this.latestFeedSnapshot.pionexData ?? null,
      newsData: input?.newsData ?? this.latestFeedSnapshot.newsData ?? null,
      cmcData: input?.cmcData ?? this.latestFeedSnapshot.cmcData ?? null,
    };
    this.latestFeedSnapshot = merged;
    this.lastPionexUpdateAt = now;
    this.nextPionexUpdateAt = now + PIONEX_UPDATE_INTERVAL_MS;

    if (
      !forceImmediate &&
      (!this.isVoiceModeEnabled() ||
        this.isPaused ||
        this.prefs.criticalOnlyMode ||
        this.prefs.externalLogMode)
    ) {
      this.emitState();
      return;
    }

    const tickers = merged.pionexData?.tickers || [];
    if (tickers.length === 0) {
      this.emitState();
      return;
    }

    const get5mPct = (t: PionexMarketTicker): number | null => {
      if (typeof t.change5mPct === 'number' && Number.isFinite(t.change5mPct)) {
        return t.change5mPct;
      }
      return this.computeShortWindowMove(t.canonicalSymbol, t.price)?.pct ?? null;
    };

    const min5mThreshold = forceImmediate ? 0.35 : 0.8;
    const scored = tickers
      .filter((t) => t.amount24hUsd >= 150_000)
      .map((t) => {
        const shortPct = get5mPct(t);
        const dir: RemoteCueDirection =
          shortPct !== null && Math.abs(shortPct) >= 0.4
            ? shortPct >= 0
              ? 'UP'
              : 'DOWN'
            : t.change24hPct >= 0.5
            ? 'UP'
            : t.change24hPct <= -0.5
            ? 'DOWN'
            : 'FLAT';
        const coolingDown =
          dir !== 'FLAT' && this.isAssetDirectionCoolingDown(t.canonicalSymbol, dir, now);
        const escalated =
          dir !== 'FLAT' &&
          this.shouldAllowEscalation(
            t.canonicalSymbol,
            dir,
            shortPct ?? 0,
            t.change24hPct,
            now
          );
        const isFreshOrEscalated = !coolingDown || escalated;
        const meetsMove =
          (shortPct !== null && Math.abs(shortPct) >= min5mThreshold) ||
          (forceImmediate && (t.rvolScore >= 2.1 || Math.abs(t.change24hPct) >= 4.0));
        const score =
          (isFreshOrEscalated ? 500 : 0) +
          Math.abs(shortPct ?? 0) * 22 +
          t.rvolScore * 6 +
          Math.abs(t.change24hPct) * 0.5;
        return { t, shortPct, dir, isFreshOrEscalated, meetsMove, score };
      })
      .filter((x) => x.meetsMove && (forceImmediate || x.isFreshOrEscalated))
      .sort((a, b) => b.score - a.score);

    const picked = scored.slice(0, 3).map((x) => this.pionexTickerToBundledItem(x.t, PIONEX_BUCKET_MS));
    if (picked.length === 0) {
      this.emitState();
      return;
    }

    picked.forEach((p) => {
      this.recordSeenEventId(p.id);
      this.pendingBundleItems.delete(p.id);
    });

    const primary = picked[0];
    const cmc = merged.cmcData ?? null;
    const uniqueSources = Array.from(new Set(picked.map((p) => p.sourceLabel)));
    const sourceLabel = uniqueSources.join(' · ');

    this.pushQueueItem({
      req: {
        eventId: `PNX5M-${now}-${Math.floor(Math.random() * 1000)}`,
        category: 'CHRONICLE',
        mode: picked.length > 1 ? 'MULTI_FEED_BUNDLE' : 'SINGLE_EVENT',
        eventType: 'PIONEX_SCAN',
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: forceImmediate,
        symbol: primary.symbol,
        provider: sourceLabel,
        headline: `Pionex 5-Minuten-Radar (${picked.length} Signale): ${primary.headline}`,
        detail: primary.detail,
        price: primary.price,
        rvol: primary.rvol,
        changePct: primary.changePct,
        changeWindowLabel: primary.changeWindowLabel || 'auf 24-Stunden-Sicht',
        shortChangePct: primary.shortChangePct,
        shortChangeWindowLabel: primary.shortChangeWindowLabel || 'in den letzten 5 Minuten',
        severity: primary.severity || 'NEUTRAL',
        metaFacts: buildMetaFactsContext(primary.symbol, cmc),
        bundledItems: picked,
        recentSpokenTexts: [...this.recentSpokenTexts],
        openerHint: this.openerCounter++,
      },
      clipCategory: 'RVOL_SPIKE',
      sourceLabel: `Pionex 5m-Radar`,
      forceImmediate,
    });
  }

  public summarizeUnseenChronicleFeed(
    chronicle: ChronicleAnomalyEvent[],
    cmcData: CmcIntelligencePayload | null
  ): void {
    const uncovered: CommentaryBundledItem[] = [];
    for (const ev of chronicle) {
      if (
        this.coveredEventIds.has(ev.id) ||
        (ev.id.startsWith('CHR-') && this.coveredEventIds.has(ev.id.slice(4)))
      ) {
        continue;
      }
      const b = this.chronicleToBundledItem(ev);
      if (b) uncovered.push(b);
    }

    const targetList =
      uncovered.length > 0
        ? selectBalancedItems(uncovered, 7)
        : selectBalancedItems(
            chronicle
              .slice(0, 12)
              .map((ev) => this.chronicleToBundledItem(ev))
              .filter((x): x is CommentaryBundledItem => Boolean(x)),
            6
          );

    if (targetList.length === 0) {
      this.announceCmcMarketPulse(cmcData, 'BTC/USD');
      return;
    }

    targetList.forEach((item) => this.recordSeenEventId(item.id));
    this.enqueueBundledRequest(
      targetList,
      targetList.length > 1 ? 'MULTI_FEED_BUNDLE' : 'SINGLE_EVENT',
      true,
      cmcData
    );
  }

  private enqueueBundledRequest(
    selected: CommentaryBundledItem[],
    mode: CommentaryMode,
    forceImmediate: boolean,
    cmcOverride?: CmcIntelligencePayload | null
  ): void {
    const primary = selected[0];
    const cmc = cmcOverride ?? this.latestFeedSnapshot.cmcData ?? null;
    const uniqueSources = Array.from(new Set(selected.map((s) => s.sourceLabel)));
    const sourceLabel =
      uniqueSources.length > 1
        ? uniqueSources.slice(0, 3).join(' · ')
        : primary.sourceLabel;

    const headline =
      mode === 'BALANCED_DIGEST'
        ? `3-Min Feed-Digest (${selected.length} Signale): ${uniqueSources.join(', ')}`
        : selected.length > 1
        ? `Feed-Bündel (${selected.length} Meldungen): ${primary.headline}`
        : primary.headline;

    const req: CommentaryGenerateRequest = {
      eventId: `${mode}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      category:
        primary.pillar === 'NEWS'
          ? 'HEADLINE'
          : mode === 'BALANCED_DIGEST'
          ? 'MARKET_PULSE'
          : 'CHRONICLE',
      mode: selected.length === 1 && mode === 'MULTI_FEED_BUNDLE' ? 'SINGLE_EVENT' : mode,
      eventType:
        mode === 'BALANCED_DIGEST'
          ? 'MARKET_PULSE'
          : primary.pillar === 'PIONEX'
          ? 'PIONEX_SCAN'
          : primary.pillar === 'NEWS'
          ? 'CMC_HEADLINE'
          : 'RVOL_SPIKE',
      agentEventKind: mode === 'BALANCED_DIGEST' ? 'DIGEST_CHECK' : 'MARKET_SIGNAL',
      isManualTrigger: forceImmediate,
      symbol: primary.symbol,
      provider: sourceLabel,
      headline,
      detail: primary.detail,
      price: primary.price,
      rvol: primary.rvol,
      changePct: primary.changePct,
      changeWindowLabel: primary.changeWindowLabel || 'auf 24-Stunden-Sicht',
      shortChangePct: primary.shortChangePct,
      shortChangeWindowLabel: primary.shortChangeWindowLabel,
      severity: primary.severity || 'NEUTRAL',
      metaFacts: buildMetaFactsContext(primary.symbol, cmc),
      bundledItems: selected,
      recentSpokenTexts: [...this.recentSpokenTexts],
      openerHint: this.openerCounter++,
    };

    this.pushQueueItem({
      req,
      clipCategory:
        mode === 'BALANCED_DIGEST'
          ? 'BROADCAST_INTRO'
          : primary.pillar === 'NEWS'
          ? 'CMC_HEADLINE'
          : 'RVOL_SPIKE',
      sourceLabel,
      forceImmediate,
    });
  }

  public enqueueChronicleEvent(
    ev: ChronicleAnomalyEvent,
    cmcData: CmcIntelligencePayload | null,
    forceImmediate = false
  ): void {
    if (
      !forceImmediate &&
      (!this.isVoiceModeEnabled() || this.prefs.criticalOnlyMode || this.prefs.externalLogMode)
    ) {
      return;
    }
    if (
      isBlockedPaperOrBacktestEvent(ev.eventType) ||
      isBlockedPaperOrBacktestEvent(ev.headline) ||
      isBlockedPaperOrBacktestEvent(ev.detail)
    ) {
      return;
    }

    const isBreakout =
      ev.eventType === 'HIGH_OF_DAY' || isBreakoutAlertText(`${ev.headline} ${ev.detail}`);
    if (isBreakout && (ev.isSynthetic || ev.isClosedCandleConfirmed === false)) {
      return;
    }
    if (
      isBreakout &&
      this.activeChartIsSynthetic &&
      this.activeChartSymbol &&
      normalizeBaseToken(ev.symbol) === normalizeBaseToken(this.activeChartSymbol)
    ) {
      return;
    }

    if (!forceImmediate && this.seenEventIds.has(ev.id)) return;
    this.recordSeenEventId(ev.id);

    const bundledCandidate = this.chronicleToBundledItem(ev);
    const dir = bundledCandidate ? this.inferBundledDirection(bundledCandidate) : 'FLAT';
    const coolingDown = this.isAssetDirectionCoolingDown(ev.symbol, dir);
    const escalated = bundledCandidate
      ? this.shouldAllowEscalation(
          ev.symbol,
          dir,
          bundledCandidate.shortChangePct ?? 0,
          bundledCandidate.changePct ?? 0
        )
      : false;
    if (
      !forceImmediate &&
      (!bundledCandidate ||
        !this.isSignificantAutomaticItem(bundledCandidate) ||
        (coolingDown && !escalated))
    ) {
      return;
    }

    const clipCategory: TeachableEventClipCategory =
      ev.eventType === 'YAHOO_NEWS' || ev.eventType === 'MSN_NEWS'
        ? 'CMC_HEADLINE'
        : ev.eventType === 'PIONEX_SCAN'
        ? 'RVOL_SPIKE'
        : ev.eventType === 'VWAP' ||
          ev.eventType === 'HIGH_OF_DAY' ||
          ev.eventType === 'RVOL_SPIKE' ||
          ev.eventType === 'ZSCORE_BREAK' ||
          ev.eventType === 'CMC_HEADLINE' ||
          ev.eventType === 'CMC_DEX_FLOW' ||
          ev.eventType === 'SHADOW_TRIGGER'
        ? ev.eventType
        : 'RVOL_SPIKE';

    const category =
      ev.eventType === 'CMC_HEADLINE' ||
      ev.eventType === 'YAHOO_NEWS' ||
      ev.eventType === 'MSN_NEWS'
        ? 'HEADLINE'
        : ev.eventType === 'CMC_DEX_FLOW'
        ? 'DEX_FLOW'
        : 'CHRONICLE';

    const cleanSource = formatCommentarySourceLabel(ev.provider, ev.eventType);

    const req: CommentaryGenerateRequest = {
      eventId: forceImmediate ? `${ev.id}-MANUAL-${Date.now()}` : ev.id,
      category,
      mode: 'SINGLE_EVENT',
      eventType: ev.eventType,
      symbol: ev.symbol,
      provider: cleanSource,
      headline: ev.headline,
      detail: ev.detail,
      price: ev.price,
      rvol: ev.rvol,
      changePct: ev.changePct,
      changeWindowLabel: bundledCandidate?.changeWindowLabel || 'auf 24-Stunden-Sicht',
      shortChangePct: bundledCandidate?.shortChangePct,
      shortChangeWindowLabel: bundledCandidate?.shortChangeWindowLabel,
      severity: ev.severity,
      isSynthetic: ev.isSynthetic,
      isClosedCandleConfirmed: ev.isClosedCandleConfirmed,
      metaFacts: buildMetaFactsContext(ev.symbol, cmcData),
      bundledItems: bundledCandidate
        ? [bundledCandidate]
        : [
            {
              id: ev.id,
              pillar: classifyChroniclePillar(ev),
              sourceLabel: cleanSource,
              symbol: ev.symbol,
              headline: ev.headline,
              detail: ev.detail,
              price: ev.price > 0 ? ev.price : undefined,
              changePct: ev.changePct,
              changeWindowLabel: 'auf 24-Stunden-Sicht',
              rvol: ev.rvol,
              severity: ev.severity,
              isSynthetic: ev.isSynthetic,
              isClosedCandleConfirmed: ev.isClosedCandleConfirmed,
              timestamp: ev.timestamp,
            },
          ],
    };

    this.pushQueueItem({
      req,
      clipCategory,
      sourceLabel: cleanSource,
      forceImmediate,
    });
  }

  public enqueueCommunitySignal(
    signal: CmcCommunitySignal,
    cmcData: CmcIntelligencePayload | null,
    forceImmediate = false
  ): void {
    if (
      !forceImmediate &&
      (!this.isVoiceModeEnabled() || this.prefs.criticalOnlyMode || this.prefs.externalLogMode)
    ) {
      return;
    }
    if (!forceImmediate && this.seenEventIds.has(signal.id)) return;
    this.recordSeenEventId(signal.id);

    const mf = buildMetaFactsContext(signal.symbol, cmcData);
    mf.matchingHeadline = signal.headline;
    mf.matchingCommunitySummary = signal.summary;
    mf.matchingCommunityVotesPct = signal.bullishVotesPct;

    const cleanSource = formatCommentarySourceLabel(signal.source, signal.category);

    this.pushQueueItem({
      req: {
        eventId: forceImmediate ? `${signal.id}-MANUAL-${Date.now()}` : signal.id,
        category: signal.category === 'DEX_FLOW' ? 'DEX_FLOW' : 'HEADLINE',
        mode: 'SINGLE_EVENT',
        eventType: signal.category === 'DEX_FLOW' ? 'CMC_DEX_FLOW' : 'CMC_HEADLINE',
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: forceImmediate,
        symbol: signal.symbol,
        provider: cleanSource,
        headline: signal.headline,
        detail: signal.summary,
        severity: signal.sentiment === 'UNKNOWN' ? 'NEUTRAL' : signal.sentiment,
        metaFacts: mf,
        bundledItems: [
          {
            id: signal.id,
            pillar: 'NEWS',
            sourceLabel: cleanSource,
            symbol: signal.symbol,
            headline: signal.headline,
            detail: signal.summary,
            severity: signal.sentiment === 'UNKNOWN' ? 'NEUTRAL' : signal.sentiment,
            timestamp: signal.timestamp,
          },
        ],
      },
      clipCategory: signal.category === 'DEX_FLOW' ? 'CMC_DEX_FLOW' : 'CMC_HEADLINE',
      sourceLabel: cleanSource,
      forceImmediate,
    });
  }

  public enqueueDexFlowEvent(
    pair: CmcDexPair,
    cmcData: CmcIntelligencePayload | null,
    forceImmediate = false
  ): void {
    const id = `DEX-${pair.id}-${Math.round(pair.volume24hUsd / 10000)}`;
    if (
      !forceImmediate &&
      (!this.isVoiceModeEnabled() || this.prefs.criticalOnlyMode || this.prefs.externalLogMode)
    ) {
      return;
    }
    if (!forceImmediate && this.seenEventIds.has(id)) return;
    this.recordSeenEventId(id);

    const mf = buildMetaFactsContext(pair.baseToken, cmcData);
    mf.matchingDexPair = {
      pairSymbol: pair.pairSymbol,
      dexName: pair.dexName,
      network: pair.network,
      liquidityUsd: pair.liquidityUsd,
      volume24hUsd: pair.volume24hUsd,
      txns24hBuys: pair.txns24hBuys,
      txns24hSells: pair.txns24hSells,
      securityScore: pair.securityScore,
    };

    const src = `DexScreener (${pair.dexName} · ${pair.network})`;

    this.pushQueueItem({
      req: {
        eventId: forceImmediate ? `${id}-MANUAL-${Date.now()}` : id,
        category: 'DEX_FLOW',
        mode: 'SINGLE_EVENT',
        eventType: 'CMC_DEX_FLOW',
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: forceImmediate,
        symbol: pair.pairSymbol,
        provider: src,
        headline: `${pair.pairSymbol} On-Chain Aktivität (${pair.change1hPct >= 0 ? '+' : ''}${pair.change1hPct.toFixed(2)}% 1h)`,
        detail: `Liq $${Math.round(pair.liquidityUsd).toLocaleString('en-US')} · Buys ${pair.txns24hBuys} vs Sells ${pair.txns24hSells}`,
        price: pair.priceUsd,
        changePct: pair.change24hPct,
        changeWindowLabel: 'auf 24-Stunden-Sicht',
        shortChangePct: pair.change1hPct,
        shortChangeWindowLabel: 'in der letzten Stunde',
        severity: pair.change1hPct >= 0 ? 'BULLISH' : 'BEARISH',
        metaFacts: mf,
        bundledItems: [
          {
            id,
            pillar: 'NEWS',
            sourceLabel: src,
            symbol: pair.pairSymbol,
            headline: `${pair.pairSymbol} On-Chain Aktivität`,
            detail: `Liq $${Math.round(pair.liquidityUsd).toLocaleString('en-US')} · Buys ${pair.txns24hBuys} vs Sells ${pair.txns24hSells}`,
            price: pair.priceUsd,
            changePct: pair.change24hPct,
            changeWindowLabel: 'auf 24-Stunden-Sicht',
            shortChangePct: pair.change1hPct,
            shortChangeWindowLabel: 'in der letzten Stunde',
            severity: pair.change1hPct >= 0 ? 'BULLISH' : 'BEARISH',
          },
        ],
      },
      clipCategory: 'CMC_DEX_FLOW',
      sourceLabel: src,
      forceImmediate,
    });
  }

  public enqueueFinanceNews(
    item: FinanceNewsItem,
    cmcData: CmcIntelligencePayload | null,
    forceImmediate = false
  ): void {
    if (
      !forceImmediate &&
      (!this.isVoiceModeEnabled() || this.prefs.criticalOnlyMode || this.prefs.externalLogMode)
    ) {
      return;
    }
    if (!forceImmediate && this.seenEventIds.has(item.id)) return;
    this.recordSeenEventId(item.id);

    const mf = buildMetaFactsContext(item.symbol, cmcData);
    mf.matchingHeadline = item.title;
    mf.matchingCommunitySummary = item.summary;

    const eventType = item.provider === 'YAHOO_FINANCE' ? 'YAHOO_NEWS' : 'MSN_NEWS';
    const cleanSource = formatCommentarySourceLabel(item.sourceLabel || item.provider, eventType);

    this.pushQueueItem({
      req: {
        eventId: forceImmediate ? `${item.id}-MANUAL-${Date.now()}` : item.id,
        category: 'HEADLINE',
        mode: 'SINGLE_EVENT',
        eventType,
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: forceImmediate,
        symbol: item.symbol,
        provider: cleanSource,
        headline: item.title,
        detail: item.summary,
        severity: item.sentiment,
        metaFacts: mf,
        bundledItems: [
          {
            id: item.id,
            pillar: 'NEWS',
            sourceLabel: cleanSource,
            symbol: item.symbol,
            headline: item.title,
            detail: item.summary,
            severity: item.sentiment,
            timestamp: item.publishedAt,
          },
        ],
      },
      clipCategory: 'CMC_HEADLINE',
      sourceLabel: cleanSource,
      forceImmediate,
    });
  }

  public enqueuePionexTicker(
    ticker: PionexMarketTicker,
    cmcData: CmcIntelligencePayload | null,
    forceImmediate = false
  ): void {
    const id = `PNX-${ticker.symbol}-${ticker.signalTag}`;
    if (
      !forceImmediate &&
      (!this.isVoiceModeEnabled() || this.prefs.criticalOnlyMode || this.prefs.externalLogMode)
    ) {
      return;
    }
    if (ticker.signalTag === 'BREAKOUT') {
      // 24h-Ticker snapshots are unclosed intrabar measurements — only confirmed closed candles trigger breakout alerts
      return;
    }
    if (!forceImmediate && this.seenEventIds.has(id)) return;
    this.recordSeenEventId(id);

    const src = `Pionex ${ticker.marketType === 'PERP' ? 'Perp' : 'Spot'}`;
    const bundled = this.pionexTickerToBundledItem(ticker, PIONEX_BUCKET_MS);
    const dir = this.inferBundledDirection(bundled);
    const coolingDown = this.isAssetDirectionCoolingDown(ticker.canonicalSymbol, dir);
    const escalated = this.shouldAllowEscalation(
      ticker.canonicalSymbol,
      dir,
      bundled.shortChangePct ?? 0,
      bundled.changePct ?? 0
    );
    if (
      !forceImmediate &&
      (!this.isSignificantAutomaticItem(bundled) || (coolingDown && !escalated))
    ) {
      return;
    }

    this.pushQueueItem({
      req: {
        eventId: forceImmediate ? `${id}-MANUAL-${Date.now()}` : id,
        category: 'CHRONICLE',
        mode: 'SINGLE_EVENT',
        eventType: 'PIONEX_SCAN',
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: forceImmediate,
        symbol: ticker.canonicalSymbol,
        provider: src,
        headline: `${src} ${ticker.canonicalSymbol}: ${ticker.signalTag !== 'NORMAL' ? ticker.signalTag : 'Live Update'} (${ticker.change24hPct >= 0 ? '+' : ''}${ticker.change24hPct.toFixed(2)}%)`,
        detail: bundled.detail,
        price: ticker.price,
        rvol: ticker.rvolScore,
        changePct: ticker.change24hPct,
        changeWindowLabel: 'auf 24-Stunden-Sicht',
        shortChangePct: bundled.shortChangePct,
        shortChangeWindowLabel: bundled.shortChangeWindowLabel,
        severity: bundled.severity,
        isSynthetic: false,
        isClosedCandleConfirmed: bundled.isClosedCandleConfirmed,
        metaFacts: buildMetaFactsContext(ticker.canonicalSymbol, cmcData),
        bundledItems: [bundled],
      },
      clipCategory: 'RVOL_SPIKE',
      sourceLabel: src,
      forceImmediate,
    });
  }

  private collectLiveContextItems(
    input?: LiveFeedIngestPayload,
    limit = 6
  ): CommentaryBundledItem[] {
    const merged: LiveFeedIngestPayload = {
      screenerStatus: input?.screenerStatus ?? this.latestFeedSnapshot.screenerStatus ?? null,
      pionexData: input?.pionexData ?? this.latestFeedSnapshot.pionexData ?? null,
      newsData: input?.newsData ?? this.latestFeedSnapshot.newsData ?? null,
      cmcData: input?.cmcData ?? this.latestFeedSnapshot.cmcData ?? null,
    };
    const all = this.collectBundledCandidates(merged, {
      onlyUnseen: false,
      useCoveredCheck: false,
      bucketMs: SYNTHETIC_BUCKET_MS,
    });
    return selectBalancedItems(all, limit);
  }

  private buildTrackedPredictionsContextNote(): string {
    const open = Array.from(this.activePredictionsByAsset.values()).filter(
      (p) => p.state !== 'RESOLVED'
    );
    if (open.length === 0) return 'Keine offenen beobachteten Prognosen.';
    return open
      .slice(0, 4)
      .map(
        (p) =>
          `${toSpokenAssetName(p.symbol)} (${p.direction === 'UP' ? 'Aufwärts' : 'Abwärts'}, Status ${p.state})`
      )
      .join(' · ');
  }

  private pruneNonCriticalQueueItems(): void {
    this.queue = this.queue.filter(
      (q) =>
        q.forceImmediate ||
        q.req.isCriticalEvent ||
        q.req.agentEventKind === 'PREDICTION_INVALIDATED' ||
        q.req.agentEventKind === 'PREDICTION_RECHECK_15M' ||
        q.req.agentEventKind === 'PREDICTION_OUTCOME_30M' ||
        q.req.agentEventKind === 'USER_VOICE_PROMPT' ||
        q.req.agentEventKind === 'MEMORY_REBUILD'
    );
  }

  public toggleCriticalOnlyMode(): boolean {
    this.prefs.criticalOnlyMode = !this.prefs.criticalOnlyMode;
    this.savePrefs();
    if (this.prefs.criticalOnlyMode) {
      this.pruneNonCriticalQueueItems();
    }
    this.emitState();
    return this.prefs.criticalOnlyMode;
  }

  public toggleThreeBarConfirm(): boolean {
    this.prefs.threeBarConfirmEnabled = !this.prefs.threeBarConfirmEnabled;
    this.savePrefs();
    if (!this.prefs.threeBarConfirmEnabled && this.pendingConfirmations.size > 0) {
      const pending = Array.from(this.pendingConfirmations.values());
      this.pendingConfirmations.clear();
      for (const p of pending) {
        this.pushQueueItem({ ...p.queueItem, bypassConfirmationGate: true });
      }
    }
    this.emitState();
    return this.prefs.threeBarConfirmEnabled;
  }

  public toggleExternalLogMode(): boolean {
    this.prefs.externalLogMode = !this.prefs.externalLogMode;
    this.savePrefs();
    if (this.prefs.externalLogMode) {
      this.activateVoiceMode();
      this.pruneNonCriticalQueueItems();
      this.startExternalLogPollLoop();
      void this.pollExternalVoiceLog();
    } else {
      this.stopExternalLogPollLoop();
    }
    this.emitState();
    return this.prefs.externalLogMode;
  }

  private startExternalLogPollLoop(): void {
    if (this.externalLogPollTimer !== null || typeof window === 'undefined') return;
    this.externalLogPollTimer = window.setInterval(() => {
      if (this.prefs.externalLogMode) {
        void this.pollExternalVoiceLog();
      }
    }, 3000);
  }

  private stopExternalLogPollLoop(): void {
    if (this.externalLogPollTimer !== null) {
      window.clearInterval(this.externalLogPollTimer);
      this.externalLogPollTimer = null;
    }
  }

  public async pollExternalVoiceLog(): Promise<void> {
    if (!this.prefs.externalLogMode || this.isPaused) return;
    const res = await fetchExternalVoiceLog(true, true);
    if (this.externalLogTotalCount !== res.totalCount) {
      this.externalLogTotalCount = res.totalCount;
      this.emitState();
    }
    if (!res.entries || res.entries.length === 0) return;

    for (const entry of res.entries) {
      if (!entry.text || isBlockedPaperOrBacktestEvent(entry.text)) continue;
      this.pushQueueItem({
        req: {
          eventId: entry.id,
          category: 'MARKET_PULSE',
          mode: 'SINGLE_EVENT',
          eventType: 'MARKET_PULSE',
          agentEventKind: 'MARKET_SIGNAL',
          isCriticalEvent: entry.priority === 'CRITICAL',
          isManualTrigger: true,
          symbol: entry.symbol || 'LOG',
          provider: entry.source || 'Externer Input-Log',
          headline: entry.headline || entry.text.slice(0, 120),
          detail: entry.text,
          severity: entry.priority === 'CRITICAL' ? 'WARNING' : 'NEUTRAL',
        },
        clipCategory: entry.priority === 'CRITICAL' ? 'SHADOW_TRIGGER' : 'BROADCAST_INTRO',
        sourceLabel: `${entry.source || 'Input-Log'}`,
        forceImmediate: true,
        pregeneratedText: entry.text,
        pregeneratedMetaSummary: `${entry.source || 'Externer Input-Log'} · Direkt vorgelesen (0 Token)`,
        pregeneratedBy: 'external_log',
      });
    }
  }

  public rebuildDispatchFromMemory(input?: LiveFeedIngestPayload): void {
    if (input) {
      this.latestFeedSnapshot = {
        screenerStatus: input.screenerStatus ?? this.latestFeedSnapshot.screenerStatus ?? null,
        pionexData: input.pionexData ?? this.latestFeedSnapshot.pionexData ?? null,
        newsData: input.newsData ?? this.latestFeedSnapshot.newsData ?? null,
        cmcData: input.cmcData ?? this.latestFeedSnapshot.cmcData ?? null,
      };
    }
    this.activateVoiceMode();
    this.pruneNonCriticalQueueItems();
    const liveItems = this.collectLiveContextItems(input, 6);
    const primary = liveItems[0];
    const targetSym = primary?.symbol || 'BTC/USD';
    const predNote = this.buildTrackedPredictionsContextNote();

    this.pushQueueItem({
      req: {
        eventId: `REBUILD-${Date.now()}`,
        category: 'MARKET_PULSE',
        mode: liveItems.length > 1 ? 'MULTI_FEED_BUNDLE' : 'SINGLE_EVENT',
        eventType: 'MARKET_PULSE',
        agentEventKind: 'MEMORY_REBUILD',
        isManualTrigger: true,
        isCriticalEvent: true,
        symbol: targetSym,
        provider: 'GEDÄCHTNIS & LIVE-DATEN',
        headline: 'Aktuellen Funkspruch aus Gedächtnis und Live-Marktlage neu aufbauen',
        detail: `${predNote}${primary ? ` · Live-Spitze: ${primary.headline}` : ''}`,
        price: primary?.price,
        rvol: primary?.rvol,
        changePct: primary?.changePct,
        changeWindowLabel: primary?.changeWindowLabel || 'auf 24-Stunden-Sicht',
        shortChangePct: primary?.shortChangePct,
        shortChangeWindowLabel: primary?.shortChangeWindowLabel,
        severity: primary?.severity || 'NEUTRAL',
        metaFacts: buildMetaFactsContext(targetSym, this.latestFeedSnapshot.cmcData ?? null),
        bundledItems: liveItems,
      },
      clipCategory: 'BROADCAST_INTRO',
      sourceLabel: 'GEDÄCHTNIS-NEUBAU',
      forceImmediate: true,
    });
  }

  public submitUserVoicePrompt(transcript: string): void {
    const clean = (transcript || '').trim();
    if (!clean) return;

    this.activateVoiceMode();
    this.pruneNonCriticalQueueItems();

    const liveItems = this.collectLiveContextItems(undefined, 6);
    const upper = clean.toUpperCase();
    const matchedLive = liveItems.find((item) => {
      const base = normalizeBaseToken(item.symbol);
      const spoken = toSpokenAssetName(item.symbol).toUpperCase();
      return (base && upper.includes(base)) || (spoken && upper.includes(spoken));
    });
    const focusItem = matchedLive ?? liveItems[0];
    const targetSym = focusItem?.symbol || 'DESK';
    const predNote = this.buildTrackedPredictionsContextNote();

    this.pushQueueItem({
      req: {
        eventId: `PROMPT-${Date.now()}`,
        category: 'MARKET_PULSE',
        mode: liveItems.length > 1 ? 'MULTI_FEED_BUNDLE' : 'SINGLE_EVENT',
        eventType: 'MARKET_PULSE',
        agentEventKind: 'USER_VOICE_PROMPT',
        userVoicePrompt: clean,
        isManualTrigger: true,
        isCriticalEvent: true,
        symbol: targetSym,
        provider: 'SPRACH-PROMPT',
        headline: clean.slice(0, 140),
        detail: `Live-Kontext: ${predNote}`,
        price: focusItem?.price,
        changePct: focusItem?.changePct,
        changeWindowLabel: focusItem?.changeWindowLabel || 'auf 24-Stunden-Sicht',
        shortChangePct: focusItem?.shortChangePct,
        shortChangeWindowLabel: focusItem?.shortChangeWindowLabel,
        severity: focusItem?.severity || 'NEUTRAL',
        metaFacts: buildMetaFactsContext(targetSym, this.latestFeedSnapshot.cmcData ?? null),
        bundledItems: liveItems,
      },
      clipCategory: 'BROADCAST_INTRO',
      sourceLabel: 'SPRACH-PROMPT',
      forceImmediate: true,
    });
  }

  public async clearUserVoiceDirective(): Promise<void> {
    try {
      const mem = await updateVoiceAgentDirective(null);
      if (mem) {
        this.agentMemory = mem;
        this.emitState();
      }
    } catch (err: any) {
      this.lastError = err?.message || 'Direktive konnte nicht gelöscht werden.';
      this.emitState();
    }
  }

  public announceCmcMarketPulse(
    cmcData: CmcIntelligencePayload | null,
    activeSymbol = 'BTC/USD'
  ): void {
    const topAsset = cmcData?.rankedAssets?.[0];
    const targetSym = topAsset ? `${topAsset.symbol}/USD` : activeSymbol;
    const fg = cmcData?.globalMetrics.fearAndGreedIndex ?? 50;
    const fgLabel = cmcData?.globalMetrics.fearAndGreedLabel ?? 'NEUTRAL';
    const btcDom = cmcData?.globalMetrics.btcDominancePct ?? 55;
    const liveItems = this.collectLiveContextItems({ cmcData }, 5);

    this.pushQueueItem({
      req: {
        eventId: `PULSE-${Date.now()}`,
        category: 'MARKET_PULSE',
        mode: liveItems.length > 1 ? 'MULTI_FEED_BUNDLE' : 'SINGLE_EVENT',
        eventType: 'MARKET_PULSE',
        agentEventKind: 'DIGEST_CHECK',
        isManualTrigger: true,
        symbol: targetSym,
        provider: 'CoinMarketCap & DEX',
        headline: `Live Markt-Briefing: Fear & Greed bei ${fg} (${fgLabel}), BTC-Dominanz ${btcDom.toFixed(1)}%`,
        detail: `Aktuelle Headlines, Community-Votings und DEX On-Chain Liquiditätsdaten im Überblick`,
        price: topAsset?.price,
        changePct: topAsset?.change24hPct,
        severity: fg >= 55 ? 'BULLISH' : fg <= 40 ? 'BEARISH' : 'NEUTRAL',
        metaFacts: buildMetaFactsContext(targetSym, cmcData),
        bundledItems: liveItems,
      },
      clipCategory: 'BROADCAST_INTRO',
      sourceLabel: 'CMC LIVE DESK',
      forceImmediate: true,
    });
  }

  public triggerTestBroadcast(cmcData: CmcIntelligencePayload | null): void {
    this.triggerBalancedFeedDigest({ cmcData }, true);
  }

  public announcePropFirmBriefing(
    firmName: string,
    challengeName: string,
    passPct: number,
    _optimalRiskPct: number,
    _expectedEvUsd: number
  ): void {
    this.pushQueueItem({
      req: {
        eventId: `PROPFIRM-${Date.now()}`,
        category: 'MARKET_PULSE',
        mode: 'SINGLE_EVENT',
        eventType: 'MARKET_PULSE',
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: true,
        symbol: 'DESK',
        provider: `PROP FIRM · ${firmName}`,
        headline: `Challenge-Check ${challengeName} (${firmName})`,
        detail: `Bestehenschance ca. ${Math.round(passPct)} Prozent`,
        severity: passPct >= 55 ? 'BULLISH' : passPct < 35 ? 'WARNING' : 'NEUTRAL',
      },
      clipCategory: 'BROADCAST_INTRO',
      sourceLabel: `PROP FIRM · ${firmName}`,
      forceImmediate: true,
    });
  }

  public announceKeyTakeawayReport(report: KeyTakeawayReport, forceImmediate = true): void {
    if (!report || !report.forecast30mSummary) return;
    if (isBlockedPaperOrBacktestEvent(`${report.forecast30mSummary} ${report.spokenAnnouncement || ''}`)) {
      return;
    }
    if (!forceImmediate && (this.prefs.criticalOnlyMode || this.prefs.externalLogMode)) return;

    const topRec = report.recommendations[0];
    const targetSym = topRec?.symbol || report.topMoversSummary[0]?.symbol || 'BTC/USD';
    const inferredDir = inferCueDirectionFromText(report.spokenAnnouncement || report.forecast30mSummary);

    if (!forceImmediate) {
      // Automatic 30-min briefing: stay quiet if market is flat/calm or recently spoken
      const maxAbsMove = (report.topMoversSummary || []).reduce(
        (max, m) => Math.max(max, Math.abs(m.changePct || 0)),
        0
      );
      if (
        (report.spokenAnnouncement && isQuietWaitText(report.spokenAnnouncement)) ||
        (report.forecastBias === 'NEUTRAL' && report.marketRegime === 'RANGE' && maxAbsMove < 2.2) ||
        this.isAssetDirectionCoolingDown(targetSym, inferredDir)
      ) {
        return;
      }
    }

    const moverBundles: CommentaryBundledItem[] = (report.topMoversSummary || [])
      .slice(0, 4)
      .map((m, idx) => ({
        id: `${report.id}-M-${idx}`,
        pillar: 'SCREENER',
        sourceLabel: '30m Markt-Briefing',
        symbol: m.symbol,
        headline: `${m.symbol} (${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}%)`,
        detail: m.note,
        price: m.price,
        changePct: m.changePct,
        severity: m.changePct >= 0.5 ? 'BULLISH' : m.changePct <= -0.5 ? 'BEARISH' : 'NEUTRAL',
      }));

    this.pushQueueItem({
      req: {
        eventId: `${report.id}-${Date.now()}`,
        category: 'MARKET_PULSE',
        mode: moverBundles.length > 1 ? 'MULTI_FEED_BUNDLE' : 'SINGLE_EVENT',
        eventType: 'MARKET_PULSE',
        agentEventKind: 'BRIEFING_30M',
        isManualTrigger: forceImmediate,
        symbol: targetSym,
        provider: 'KEY TAKEAWAY 30M',
        headline: `30-Min Lage (${report.forecastBias} / ${report.marketRegime}): ${report.forecast30mSummary.slice(0, 140)}`,
        detail: report.keyHeadlines.slice(0, 3).join(' · '),
        severity:
          report.forecastBias === 'BULLISH'
            ? 'BULLISH'
            : report.forecastBias === 'BEARISH'
            ? 'BEARISH'
            : 'NEUTRAL',
        bundledItems: moverBundles,
      },
      clipCategory: 'BROADCAST_INTRO',
      sourceLabel: '30-MIN KEY TAKEAWAY',
      forceImmediate,
    });
  }

  public announceLiveChatQa(
    msg: StudioChatMessage,
    forceImmediate = true,
    resolvedSymbol?: string
  ): void {
    if (!msg || !msg.answerText) return;
    if (isBlockedPaperOrBacktestEvent(`${msg.text} ${msg.answerText}`)) return;
    const combinedUpper = `${msg.answerText} ${msg.text}`.toUpperCase();
    const pairMatch = combinedUpper.match(/\b([A-Z0-9]{2,10}(?:\/(?:USD|USDT|EUR|USDC|SOL|ETH|WETH|BNB)|USDT\.P|USDT))\b/);
    const qaSymbol =
      resolvedSymbol?.trim() ||
      pairMatch?.[1] ||
      'DESK';

    this.pushQueueItem({
      req: {
        eventId: `QA-${msg.id}-${Date.now()}`,
        category: 'MARKET_PULSE',
        mode: 'SINGLE_EVENT',
        eventType: 'MARKET_PULSE',
        agentEventKind: 'MARKET_SIGNAL',
        isManualTrigger: true,
        symbol: qaSymbol,
        provider: msg.source === 'YOUTUBE' ? 'YOUTUBE LIVE CHAT' : 'STUDIO CHAT',
        headline: `Zuschauerfrage (${msg.author}): ${msg.text.slice(0, 110)}`,
        detail: `Studio-Antwort: ${msg.answerText.slice(0, 260)}`,
        severity: 'NEUTRAL',
      },
      clipCategory: 'CMC_HEADLINE',
      sourceLabel: `LIVE CHAT · ${msg.author}`,
      forceImmediate,
    });
  }

  public announceClosedTradeFazit(
    payload: ClosedTradeFazitPayload,
    forceImmediate = true
  ): void {
    if (!payload || !payload.symbol) return;
    if (!this.isVoiceModeEnabled() || this.isPaused) return;
    const dedupeId = `FAZIT-${payload.closeId}`;
    if (this.seenEventIds.has(dedupeId)) return;
    this.recordSeenEventId(dedupeId);

    const fmtPx = (px: number): string => {
      if (!Number.isFinite(px) || px <= 0) return '0';
      if (px >= 1000) return px.toFixed(0);
      if (px >= 10) return px.toFixed(2);
      if (px >= 0.1) return px.toFixed(4);
      return px.toFixed(6);
    };

    const reasonText =
      payload.closeReason === 'TAKE_PROFIT'
        ? 'Take-Profit erreicht'
        : payload.closeReason === 'STOP_LOSS'
          ? 'Stop-Loss ausgelöst'
          : payload.closeReason === 'EMERGENCY_FLATTEN'
            ? 'Sofort-Exit (Flatten)'
            : 'Manueller Exit';

    const pnlSign = payload.pnlPct >= 0 ? '+' : '-';
    const pctAbs = Math.abs(payload.pnlPct).toFixed(2).replace('.', ',');
    const headline = `${payload.side} ${reasonText} bei $${fmtPx(payload.exitPrice)} (${pnlSign}${pctAbs}%)`;
    const detail = `Entry $${fmtPx(payload.entryPrice)} -> Exit $${fmtPx(payload.exitPrice)} · Timeframe ${payload.timeframe || '5m'}`;

    if (
      /paper|backtest|bt equity/i.test(`${payload.symbol} ${headline} ${detail}`)
    ) {
      return;
    }

    this.pushQueueItem({
      req: {
        eventId: dedupeId,
        category: 'MARKET_PULSE',
        eventType: 'TRADE_FAZIT',
        agentEventKind: 'TRADE_FAZIT',
        isCriticalEvent: payload.closeReason === 'STOP_LOSS' || payload.closeReason === 'EMERGENCY_FLATTEN',
        isManualTrigger: forceImmediate,
        symbol: payload.symbol,
        provider: 'TRADE DESK FAZIT',
        headline,
        detail,
        price: payload.exitPrice,
        changePct: payload.pnlPct,
        severity: payload.pnlUsd >= 0 ? 'BULLISH' : 'BEARISH',
      },
      clipCategory: payload.pnlUsd >= 0 ? 'BROADCAST_INTRO' : 'SHADOW_TRIGGER',
      sourceLabel: `TRADE FAZIT · ${payload.closeReason === 'TAKE_PROFIT' ? 'TP' : payload.closeReason === 'STOP_LOSS' ? 'SL' : 'EXIT'}`,
      forceImmediate,
    });
  }

  public speakDirectSentence(
    sentence: string,
    label = 'SPRACHBEFEHL',
    symbolOverride?: string,
    voiceOverride?: {
      googleVoice?: string;
      googleStyle?: string;
      speechPitch?: number;
      speechRate?: number;
    }
  ): void {
    const clean = sentence.trim();
    if (!clean || isBlockedPaperOrBacktestEvent(clean)) return;
    const now = Date.now();
    const item: CommentaryBroadcastItem = {
      id: `DIRECT-${now}`,
      eventId: `DIRECT-${now}`,
      timestamp: now,
      timeFormatted: new Date(now).toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      symbol: symbolOverride?.trim() || 'DESK',
      category: 'MARKET_PULSE',
      eventType: 'CUSTOM_SPEAK',
      sourceLabel: label,
      headline: label,
      spokenText: clean,
      metaFactSummary: voiceOverride?.googleVoice
        ? `Persona Voice · ${voiceOverride.googleVoice}`
        : 'Live Studio Moderation',
      generatedBy: 'template',
      status: 'SPEAKING',
    };
    this.stopCurrentSpeechOnly();
    this.currentItem = item;
    this.emitState();

    const directDir = inferCueDirectionFromText(clean);
    if (
      (directDir === 'UP' || directDir === 'DOWN') &&
      symbolOverride &&
      !/^(REPLAY|MARKT-CHECK|REVISION|15-MIN|30-MIN)/i.test(label)
    ) {
      this.registerActivePrediction({
        symbol: symbolOverride,
        direction: directDir,
        venueHint: label,
        spokenAt: now,
      });
    }

    this.speakUtterance(clean, voiceOverride).finally(() => {
      item.status = 'DONE';
      this.archiveItem(item);
      this.currentItem = null;
      this.emitState();
    });
  }

  private resolveLiveMarketQuoteForAsset(
    assetKey: string,
    fallbackPrice?: number,
    fallbackRvol?: number
  ): { price: number; rvol: number; venueHint?: string } {
    const snap = this.latestFeedSnapshot;
    const target = assetKey.toUpperCase();

    const pionexMatches = (snap.pionexData?.tickers || []).filter(
      (t) =>
        t.price > 0 &&
        (normalizeBaseToken(t.canonicalSymbol) === target ||
          normalizeBaseToken(t.baseAsset) === target)
    );
    if (pionexMatches.length > 0) {
      pionexMatches.sort((a, b) => (b.amount24hUsd || 0) - (a.amount24hUsd || 0));
      const best = pionexMatches[0];
      return {
        price: best.price,
        rvol: Number.isFinite(best.rvolScore) && best.rvolScore > 0 ? best.rvolScore : 1,
        venueHint: `Pionex ${best.marketType === 'PERP' ? 'Perp' : 'Spot'}`,
      };
    }

    const screenerMatch = (snap.screenerStatus?.tickers || []).find(
      (t) => t.price > 0 && normalizeBaseToken(t.symbol) === target
    );
    if (screenerMatch) {
      return {
        price: screenerMatch.price,
        rvol: Number.isFinite(screenerMatch.rvol) && screenerMatch.rvol > 0 ? screenerMatch.rvol : 1,
        venueHint: screenerMatch.provider,
      };
    }

    const cmcMatch = (snap.cmcData?.rankedAssets || []).find(
      (a) => a.price > 0 && normalizeBaseToken(a.symbol) === target
    );
    if (cmcMatch) {
      return {
        price: cmcMatch.price,
        rvol: fallbackRvol && fallbackRvol > 0 ? fallbackRvol : 1,
        venueHint: 'CoinMarketCap',
      };
    }

    return {
      price: typeof fallbackPrice === 'number' && fallbackPrice > 0 ? fallbackPrice : 0,
      rvol: typeof fallbackRvol === 'number' && fallbackRvol > 0 ? fallbackRvol : 1,
    };
  }

  private registerActivePrediction(opts: {
    symbol: string;
    direction: 'UP' | 'DOWN';
    venueHint: string;
    fallbackPrice?: number;
    fallbackRvol?: number;
    spokenAt?: number;
  }): void {
    const assetKey = normalizeBaseToken(opts.symbol || '');
    if (
      !assetKey ||
      ['DESK', 'LIVEQA', 'CRYPTO', 'MARKET', 'GLOBAL', 'MACRO', 'NEWS', 'ALL', 'PROPFIRM'].includes(
        assetKey
      )
    ) {
      return;
    }
    const quote = this.resolveLiveMarketQuoteForAsset(
      assetKey,
      opts.fallbackPrice,
      opts.fallbackRvol
    );
    if (quote.price <= 0) return;

    const spokenAt = opts.spokenAt ?? Date.now();
    // Replaces any earlier open prediction for the exact same symbol ("bis zum gleichen Symbol etwas Neues kommt")
    this.activePredictionsByAsset.set(assetKey, {
      id: `PRED-${assetKey}-${spokenAt}`,
      assetKey,
      symbol: opts.symbol,
      venueHint: opts.venueHint || quote.venueHint || 'am Markt',
      direction: opts.direction,
      spokenAt,
      anchorPrice: quote.price,
      peakFavorablePrice: quote.price,
      initialRvol: quote.rvol,
      lastSeenPrice: quote.price,
      state: 'ACTIVE',
      invalidatedAt: null,
      priceAtInvalidation: null,
      peakPostInvalidationPrice: null,
      recheckDueAt: null,
      finalCheckAt: spokenAt + PREDICTION_FINAL_WINDOW_MS,
    });

    // Keep map bounded
    if (this.activePredictionsByAsset.size > 40) {
      for (const [k, v] of this.activePredictionsByAsset.entries()) {
        if (v.state === 'RESOLVED' || spokenAt - v.spokenAt > 45 * 60_000) {
          this.activePredictionsByAsset.delete(k);
        }
      }
    }
  }

  private enqueuePredictionFollowUp(
    pred: TrackedVoicePrediction,
    outcome: PredictionFollowUpOutcome,
    willRecheck15m = false
  ): void {
    const assetName = toSpokenAssetName(pred.symbol);
    const labelMap: Record<PredictionFollowUpOutcome, string> = {
      INVALIDATED: `REVISION · ${assetName} INVALIDIERT`,
      RECOVERED_BREAKOUT: `15-MIN CHECK · ${assetName} AUSBRUCH`,
      STILL_INVALIDATED: `15-MIN CHECK · ${assetName} WEITER INVALIDIERT`,
      CONFIRMED_30M: `30-MIN CHECK · ${assetName} ZUGETROFFEN`,
      STALLED_30M: `30-MIN CHECK · ${assetName} STILLSTAND`,
      INVALIDATED_30M: `30-MIN CHECK · ${assetName} INVALIDIERT`,
    };
    const severity: CommentaryGenerateRequest['severity'] =
      outcome === 'RECOVERED_BREAKOUT' || outcome === 'CONFIRMED_30M'
        ? pred.direction === 'UP'
          ? 'BULLISH'
          : 'BEARISH'
        : outcome === 'INVALIDATED' || outcome === 'INVALIDATED_30M'
        ? 'WARNING'
        : 'NEUTRAL';

    const movePct =
      pred.anchorPrice > 0
        ? pred.direction === 'UP'
          ? ((pred.lastSeenPrice - pred.anchorPrice) / pred.anchorPrice) * 100
          : ((pred.anchorPrice - pred.lastSeenPrice) / pred.anchorPrice) * 100
        : 0;
    const maxFavorablePct =
      pred.anchorPrice > 0
        ? pred.direction === 'UP'
          ? ((pred.peakFavorablePrice - pred.anchorPrice) / pred.anchorPrice) * 100
          : ((pred.anchorPrice - pred.peakFavorablePrice) / pred.anchorPrice) * 100
        : 0;

    const agentEventKind: VoiceAgentEventType =
      outcome === 'INVALIDATED'
        ? 'PREDICTION_INVALIDATED'
        : outcome === 'RECOVERED_BREAKOUT' || outcome === 'STILL_INVALIDATED'
        ? 'PREDICTION_RECHECK_15M'
        : 'PREDICTION_OUTCOME_30M';

    const isCriticalEvent =
      outcome === 'INVALIDATED' ||
      outcome === 'STILL_INVALIDATED' ||
      outcome === 'INVALIDATED_30M' ||
      outcome === 'RECOVERED_BREAKOUT';

    const snap = this.latestFeedSnapshot;
    const assetTarget = pred.assetKey.toUpperCase();
    const pionexContextMatch = (snap.pionexData?.tickers || []).find(
      (t) =>
        normalizeBaseToken(t.canonicalSymbol) === assetTarget ||
        normalizeBaseToken(t.baseAsset) === assetTarget
    );
    const screenerContextMatch = (snap.screenerStatus?.tickers || []).find(
      (t) => normalizeBaseToken(t.symbol) === assetTarget
    );
    const cmcContextMatch = (snap.cmcData?.rankedAssets || []).find(
      (a) => normalizeBaseToken(a.symbol) === assetTarget
    );
    const context24hPct =
      typeof pionexContextMatch?.change24hPct === 'number'
        ? pionexContextMatch.change24hPct
        : typeof screenerContextMatch?.change24hPct === 'number'
        ? screenerContextMatch.change24hPct
        : typeof cmcContextMatch?.change24hPct === 'number'
        ? cmcContextMatch.change24hPct
        : undefined;

    this.pushQueueItem({
      req: {
        eventId: `FOLLOWUP-${pred.id}-${outcome}-${Date.now()}`,
        category: 'MARKET_PULSE',
        eventType: 'PREDICTION_FOLLOWUP',
        agentEventKind,
        isCriticalEvent,
        isManualTrigger: true,
        symbol: pred.symbol,
        provider: pred.venueHint || labelMap[outcome],
        headline: `${labelMap[outcome]} (${pred.direction === 'UP' ? 'Aufwärts' : 'Abwärts'})`,
        detail: `Vorherige Ansage ${pred.direction === 'UP' ? 'aufwärts' : 'abwärts'} (${pred.venueHint}) -> Ergebnis ${outcome}${willRecheck15m ? ', Nachprüfung in 15 Min' : ''}`,
        price: pred.lastSeenPrice,
        changePct: movePct,
        severity,
        followUpContext: {
          outcome,
          anchorPrice: pred.anchorPrice,
          currentPrice: pred.lastSeenPrice,
          movePct,
          maxFavorablePct,
          willRecheck15m,
          initialRvol: pred.initialRvol,
          context24hPct,
        },
      },
      clipCategory:
        outcome === 'RECOVERED_BREAKOUT' || outcome === 'CONFIRMED_30M'
          ? 'BROADCAST_INTRO'
          : 'SHADOW_TRIGGER',
      sourceLabel: labelMap[outcome],
      forceImmediate: true,
    });
  }

  private evaluateActivePredictions(now: number): void {
    if (this.activePredictionsByAsset.size === 0) return;

    for (const [assetKey, pred] of this.activePredictionsByAsset.entries()) {
      if (pred.state === 'RESOLVED') {
        if (now - pred.spokenAt > 45 * 60_000) {
          this.activePredictionsByAsset.delete(assetKey);
        }
        continue;
      }

      if (now - pred.spokenAt > 45 * 60_000) {
        pred.state = 'RESOLVED';
        this.activePredictionsByAsset.delete(assetKey);
        continue;
      }

      if (!this.isVoiceModeEnabled() || this.isPaused) continue;

      const quote = this.resolveLiveMarketQuoteForAsset(assetKey);
      if (quote.price <= 0) continue;

      const price = quote.price;
      pred.lastSeenPrice = price;
      pred.peakFavorablePrice =
        pred.direction === 'UP'
          ? Math.max(pred.peakFavorablePrice, price)
          : Math.min(pred.peakFavorablePrice, price);

      const currentMovePct =
        pred.direction === 'UP'
          ? ((price - pred.anchorPrice) / pred.anchorPrice) * 100
          : ((pred.anchorPrice - price) / pred.anchorPrice) * 100;
      const maxFavorablePct =
        pred.direction === 'UP'
          ? ((pred.peakFavorablePrice - pred.anchorPrice) / pred.anchorPrice) * 100
          : ((pred.anchorPrice - pred.peakFavorablePrice) / pred.anchorPrice) * 100;
      const elapsedMs = now - pred.spokenAt;

      if (pred.state === 'ACTIVE') {
        // 30-Minute final check if nothing invalidated earlier and nothing new arrived for this symbol
        if (now >= pred.finalCheckAt) {
          pred.state = 'RESOLVED';
          if ((maxFavorablePct >= 0.9 && currentMovePct >= 0.35) || currentMovePct >= 0.65) {
            this.enqueuePredictionFollowUp(pred, 'CONFIRMED_30M');
          } else if (maxFavorablePct < 0.45 && Math.abs(currentMovePct) < 0.3) {
            this.enqueuePredictionFollowUp(pred, 'STALLED_30M');
          } else {
            this.enqueuePredictionFollowUp(pred, 'INVALIDATED_30M');
          }
          continue;
        }

        // Early invalidation ("schon wenn der Ausbruch scheitert und abflacht")
        const directReversal =
          (elapsedMs >= 90_000 && currentMovePct <= -0.45) || currentMovePct <= -0.75;
        const failedPushFade =
          elapsedMs >= 120_000 &&
          maxFavorablePct >= 0.45 &&
          maxFavorablePct - currentMovePct >= maxFavorablePct * 0.65 &&
          currentMovePct <= 0.12;
        const earlyFlatStall =
          elapsedMs >= 8 * 60_000 &&
          maxFavorablePct < 0.3 &&
          currentMovePct <= 0.05 &&
          quote.rvol <= Math.max(1.25, pred.initialRvol * 0.78);

        if (directReversal || failedPushFade || earlyFlatStall) {
          pred.state = 'INVALIDATED';
          pred.invalidatedAt = now;
          pred.priceAtInvalidation = price;
          pred.peakPostInvalidationPrice = price;

          const remainingMs = pred.finalCheckAt - now;
          if (remainingMs >= PREDICTION_RECHECK_DELAY_MS) {
            pred.recheckDueAt = now + PREDICTION_RECHECK_DELAY_MS;
            this.enqueuePredictionFollowUp(pred, 'INVALIDATED', true);
          } else if (remainingMs >= 3 * 60_000) {
            // Invalidation occurred between min 15 and min 27 -> re-check at end of the 30-min half-hour window
            pred.recheckDueAt = pred.finalCheckAt;
            this.enqueuePredictionFollowUp(pred, 'INVALIDATED', true);
          } else {
            // Very close to 30-min mark -> announce invalidation cleanly once and resolve
            pred.recheckDueAt = null;
            pred.state = 'RESOLVED';
            this.enqueuePredictionFollowUp(pred, 'INVALIDATED', false);
          }
        }
        continue;
      }

      if (pred.state === 'INVALIDATED') {
        pred.peakPostInvalidationPrice =
          pred.direction === 'UP'
            ? Math.max(pred.peakPostInvalidationPrice ?? price, price)
            : Math.min(pred.peakPostInvalidationPrice ?? price, price);

        if (pred.recheckDueAt && now >= pred.recheckDueAt) {
          const recoveredBreakout =
            (maxFavorablePct >= 0.9 && currentMovePct >= 0.55) || currentMovePct >= 0.85;
          pred.state = 'RESOLVED';
          if (recoveredBreakout) {
            this.recordAssetDirectionSpoken(pred.symbol, pred.direction, now);
            this.enqueuePredictionFollowUp(pred, 'RECOVERED_BREAKOUT');
          } else {
            this.enqueuePredictionFollowUp(pred, 'STILL_INVALIDATED');
          }
        }
      }
    }
  }

  public announceDualLoopDebate(
    decision: NewsDebateDecision,
    includeIndividualVoices = true
  ): void {
    if (!decision) return;

    const now = Date.now();
    const maskNumeric =
      decision.trigger === 'RVOL_SPIKE' || decision.trigger === 'TELEPROMPTER';
    const rawHeadline = (decision.headline || '').toLowerCase();
    const cleanHeadline = (
      maskNumeric ? rawHeadline.replace(/[$€£+-]?\d+(?:[.,]\d+)?%?/g, '#') : rawHeadline
    )
      .replace(/[^a-z0-9äöüß#/ ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    const sig = `${decision.symbol}::${cleanHeadline}`;

    const isManual = includeIndividualVoices;
    if (!isManual && (!this.isVoiceModeEnabled() || this.isPaused)) {
      return;
    }
    if (!isManual && (this.prefs.criticalOnlyMode || this.prefs.externalLogMode) && !decision.bear.vetoRecommendation) {
      return;
    }

    const judgeCueDir: RemoteCueDirection =
      decision.judge.decision === 'EXECUTE_LONG'
        ? 'UP'
        : decision.judge.decision === 'EXECUTE_SHORT'
          ? 'DOWN'
          : 'FLAT';

    if (!isManual) {
      // Automatic background debates: stay completely silent on NO_TRADE, Bear veto, low confidence, or cooled-down asset+direction
      if (
        judgeCueDir === 'FLAT' ||
        decision.bear.vetoRecommendation ||
        decision.judge.confidence < 0.65 ||
        this.isAssetDirectionCoolingDown(decision.symbol, judgeCueDir, now)
      ) {
        return;
      }
      if (this.announcedDebateHistory.has(decision.id)) return;
      const lastSigAt = this.announcedDebateHistory.get(sig) || 0;
      if (now - lastSigAt < ASSET_DIRECTION_COOLDOWN_MS) return;
    }

    this.announcedDebateHistory.set(decision.id, now);
    this.announcedDebateHistory.set(sig, now);
    if (this.announcedDebateHistory.size > 100) {
      const oldestKey = this.announcedDebateHistory.keys().next().value;
      if (oldestKey) this.announcedDebateHistory.delete(oldestKey);
    }

    if (decision.executionRecord?.status === 'EXECUTED') {
      arcadeSoundEngine.play('ORDER_FILL', { force: isManual });
    } else if (isManual && (decision.bear.vetoRecommendation || decision.judge.decision === 'NO_TRADE')) {
      arcadeSoundEngine.play('STOP_LOSS', { force: true });
    } else if (judgeCueDir !== 'FLAT') {
      arcadeSoundEngine.play('TAKE_PROFIT', { force: isManual });
    }

    const sym = decision.symbol;
    const spokenAsset = toSpokenAssetName(sym);
    const debateSummary = `Richter-Urteil ${decision.judge.decision} (${Math.round(decision.judge.confidence * 100)}%) für ${decision.judge.target_exchange}. Bull-Impuls ${decision.bull.catalystStrength}/10 (${decision.bull.suggestedDirection}). Bear-Risiko ${decision.bear.riskScore}/10 (${decision.bear.vetoRecommendation ? 'Veto' : 'Kein Veto'}).`;

    // Unified single context-aware agent announces the Debate Verdict directly
    this.pushQueueItem({
      req: {
        eventId: `${decision.id}-JUDGE`,
        category: 'MARKET_PULSE',
        eventType: 'AGENT_CONVERGENCE',
        agentEventKind: 'DEBATE_VERDICT',
        isCriticalEvent: decision.bear.vetoRecommendation || decision.executionRecord?.status === 'EXECUTED',
        isManualTrigger: isManual,
        symbol: sym,
        provider: decision.judge.target_exchange,
        headline: `${spokenAsset}: ${decision.headline || decision.judge.decision}`,
        detail: debateSummary,
        severity:
          decision.bear.vetoRecommendation
            ? 'WARNING'
            : decision.judge.decision === 'EXECUTE_LONG'
            ? 'BULLISH'
            : decision.judge.decision === 'EXECUTE_SHORT'
            ? 'BEARISH'
            : 'NEUTRAL',
      },
      clipCategory: decision.bear.vetoRecommendation ? 'SHADOW_TRIGGER' : 'BROADCAST_INTRO',
      sourceLabel: `Agent-Urteil · ${decision.totalLatencyMs}ms`,
      forceImmediate: isManual,
    });
  }

  private recordConfirmationHistory(item: PendingConfirmationItem): void {
    this.confirmationHistory.unshift(item);
    if (this.confirmationHistory.length > MAX_CONFIRM_HISTORY) {
      this.confirmationHistory.length = MAX_CONFIRM_HISTORY;
    }
  }

  private shouldBufferForThreeBarConfirmation(item: InternalQueuedItem): {
    buffer: boolean;
    assetKey: string;
    direction: 'UP' | 'DOWN' | null;
    anchorPrice: number;
  } {
    if (
      !this.prefs.threeBarConfirmEnabled ||
      item.forceImmediate ||
      item.bypassConfirmationGate
    ) {
      return { buffer: false, assetKey: '', direction: null, anchorPrice: 0 };
    }

    const kind = item.req.agentEventKind;
    const evType = item.req.eventType || '';
    if (
      evType === 'PREDICTION_FOLLOWUP' ||
      evType === 'TRADE_FAZIT' ||
      evType === 'MARKET_PULSE' ||
      kind === 'PREDICTION_INVALIDATED' ||
      kind === 'PREDICTION_RECHECK_15M' ||
      kind === 'PREDICTION_OUTCOME_30M' ||
      kind === 'USER_VOICE_PROMPT' ||
      kind === 'MEMORY_REBUILD' ||
      item.req.mode === 'BALANCED_DIGEST' ||
      item.clipCategory === 'BROADCAST_INTRO'
    ) {
      return { buffer: false, assetKey: '', direction: null, anchorPrice: 0 };
    }

    const assetKey = normalizeBaseToken(item.req.symbol || '');
    if (
      !assetKey ||
      ['DESK', 'LIVEQA', 'CRYPTO', 'MARKET', 'GLOBAL', 'MACRO', 'NEWS', 'ALL', 'PROPFIRM'].includes(
        assetKey
      )
    ) {
      return { buffer: false, assetKey: '', direction: null, anchorPrice: 0 };
    }

    const inferred = this.inferBundledDirection({
      severity: item.req.severity,
      changePct: item.req.changePct,
      shortChangePct: item.req.shortChangePct,
      headline: item.req.headline,
      detail: item.req.detail,
    });
    if (inferred !== 'UP' && inferred !== 'DOWN') {
      return { buffer: false, assetKey, direction: null, anchorPrice: 0 };
    }

    const quote = this.resolveLiveMarketQuoteForAsset(
      assetKey,
      typeof item.req.price === 'number' && item.req.price > 0 ? item.req.price : undefined,
      item.req.rvol
    );
    if (!(quote.price > 0)) {
      return { buffer: false, assetKey, direction: inferred, anchorPrice: 0 };
    }

    return { buffer: true, assetKey, direction: inferred, anchorPrice: quote.price };
  }

  private bufferAnnouncementForConfirmation(
    item: InternalQueuedItem,
    assetKey: string,
    direction: 'UP' | 'DOWN',
    anchorPrice: number
  ): void {
    const now = Date.now();
    const existing = this.pendingConfirmations.get(assetKey);
    if (existing) {
      if (existing.direction !== direction) {
        // Direction flipped before 3 bars — discard the old pending signal silently
        this.recordConfirmationHistory({
          id: existing.id,
          symbol: existing.symbol,
          direction: existing.direction,
          validBars: existing.validBars,
          requiredBars: existing.requiredBars,
          anchorPrice: existing.anchorPrice,
          currentPrice: anchorPrice,
          moveFromAnchorPct: existing.moveFromAnchorPct,
          createdAt: existing.createdAt,
          nextCheckDueAt: existing.nextCheckDueAt,
          headline: existing.headline,
          sourceLabel: existing.sourceLabel,
          status: 'INVALIDATED',
          reason: `Richtungswechsel auf ${direction === 'UP' ? '↑' : '↓'} bei Bar ${existing.validBars}/${existing.requiredBars}`,
        });
        this.pendingConfirmations.delete(assetKey);
      } else {
        // Same asset & direction already waiting — refresh metadata without resetting bar count
        existing.queueItem = item;
        existing.headline = item.req.headline;
        existing.sourceLabel = item.sourceLabel;
        existing.currentPrice = anchorPrice;
        existing.moveFromAnchorPct =
          direction === 'UP'
            ? ((anchorPrice - existing.anchorPrice) / existing.anchorPrice) * 100
            : ((existing.anchorPrice - anchorPrice) / existing.anchorPrice) * 100;
        this.emitState();
        return;
      }
    }

    const pending: InternalPendingConfirmation = {
      id: `CONF-${assetKey}-${now}`,
      assetKey,
      symbol: item.req.symbol,
      direction,
      validBars: 1, // Bar 1 of 3 is the initial signal bar
      requiredBars: CONFIRM_REQUIRED_BARS,
      anchorPrice,
      lastBarPrice: anchorPrice,
      currentPrice: anchorPrice,
      moveFromAnchorPct: 0,
      moveBar2Pct: 0,
      maxFavorablePct: 0,
      maxAdversePct: 0,
      hadClosedCandleMatch: Boolean(item.req.isClosedCandleConfirmed),
      createdAt: now,
      lastCheckedAt: now,
      lastBarTime: null,
      nextCheckDueAt: now + CONFIRM_BAR_CHECK_INTERVAL_MS,
      hardCheckDueAt: now + CONFIRM_BAR_MAX_WAIT_MS,
      headline: item.req.headline,
      sourceLabel: item.sourceLabel,
      queueItem: item,
    };

    this.pendingConfirmations.set(assetKey, pending);
    this.emitState();
  }

  private finalizeAndScoreTensorSignal(opts: {
    pending: InternalPendingConfirmation;
    bar3Outcome: TensorBar3Outcome;
    bar3Price: number;
    moveFromAnchorPct: number;
    stepBar3Pct: number;
    reason: string;
    totalSec: number;
  }): void {
    const { pending, bar3Outcome, bar3Price, moveFromAnchorPct, stepBar3Pct, reason, totalSec } = opts;
    const dirSign = pending.direction === 'UP' ? 1 : -1;
    const raw5m = pending.queueItem.req.shortChangePct ?? moveFromAnchorPct;
    const raw24h = pending.queueItem.req.changePct ?? 0;

    const features = buildTensorVectorFromSignal({
      direction: pending.direction,
      moveBar3Pct: moveFromAnchorPct,
      moveBar2Pct: pending.moveBar2Pct,
      stepBar3Pct,
      maxFavorablePct: pending.maxFavorablePct,
      maxAdversePct: pending.maxAdversePct,
      rvol: pending.queueItem.req.rvol ?? 1,
      change5mAlignedPct: raw5m * dirSign,
      change24hAlignedPct: raw24h * dirSign,
      elapsedConfirmSec: totalSec,
      isClosedCandle: pending.hadClosedCandleMatch,
      sourceLabel: pending.sourceLabel,
      timestampMs: Date.now(),
    });

    // Register Layer-2 15-min outcome tracker for ALL scored signals (released AND blocked)
    this.trackedTensorOutcomes.set(pending.id, {
      sampleId: pending.id,
      assetKey: pending.assetKey,
      symbol: pending.symbol,
      direction: pending.direction,
      anchorPrice: pending.anchorPrice,
      dueAt: Date.now() + PREDICTION_RECHECK_DELAY_MS,
      lastSeenPrice: bar3Price,
    });
    if (this.trackedTensorOutcomes.size > 160) {
      const oldest = this.trackedTensorOutcomes.keys().next().value;
      if (oldest) this.trackedTensorOutcomes.delete(oldest);
    }

    void scoreTensorSignalApi({
      id: pending.id,
      symbol: pending.symbol,
      direction: pending.direction,
      sourceLabel: pending.sourceLabel,
      headline: pending.headline,
      anchorPrice: pending.anchorPrice,
      bar3Price,
      bar3Outcome,
      bar3MovePct: moveFromAnchorPct,
      features,
      reason,
    }).then((scored) => {
      if (bar3Outcome === 'INVALIDATED') {
        this.recordConfirmationHistory({
          id: pending.id,
          symbol: pending.symbol,
          direction: pending.direction,
          validBars: pending.validBars,
          requiredBars: pending.requiredBars,
          anchorPrice: pending.anchorPrice,
          currentPrice: bar3Price,
          moveFromAnchorPct,
          createdAt: pending.createdAt,
          nextCheckDueAt: Date.now(),
          headline: pending.headline,
          sourceLabel: pending.sourceLabel,
          status: 'INVALIDATED',
          reason: scored ? `${reason} · p=${scored.probability.toFixed(2)}` : reason,
          modelScore: scored?.probability,
          modelDecision: scored?.decision ?? 'BLOCKED_BAR3',
          isShadowMode: scored ? !scored.isEnforcing : undefined,
        });
        this.emitState();
        return;
      }

      // Layer-1 model gate blocks weak setups silently when enforcing
      if (scored && scored.decision === 'BLOCKED_MODEL') {
        this.recordConfirmationHistory({
          id: pending.id,
          symbol: pending.symbol,
          direction: pending.direction,
          validBars: pending.validBars,
          requiredBars: pending.requiredBars,
          anchorPrice: pending.anchorPrice,
          currentPrice: bar3Price,
          moveFromAnchorPct,
          createdAt: pending.createdAt,
          nextCheckDueAt: Date.now(),
          headline: pending.headline,
          sourceLabel: pending.sourceLabel,
          status: 'INVALIDATED',
          reason: scored.reason,
          modelScore: scored.probability,
          modelDecision: 'BLOCKED_MODEL',
          isShadowMode: false,
        });
        this.emitState();
        return;
      }

      // Released (either XGB approved, Shadow passed, or server unreachable fallback)
      const scoreSuffix = scored
        ? scored.isEnforcing
          ? ` · XGB v${scored.modelVersion} p=${scored.probability.toFixed(2)}`
          : ` · Shadow p=${scored.probability.toFixed(2)}`
        : '';
      this.recordConfirmationHistory({
        id: pending.id,
        symbol: pending.symbol,
        direction: pending.direction,
        validBars: pending.validBars,
        requiredBars: pending.requiredBars,
        anchorPrice: pending.anchorPrice,
        currentPrice: bar3Price,
        moveFromAnchorPct,
        createdAt: pending.createdAt,
        nextCheckDueAt: Date.now(),
        headline: pending.headline,
        sourceLabel: pending.sourceLabel,
        status: 'CONFIRMED',
        reason: `3/3 Bars valide (${totalSec}s · ${moveFromAnchorPct >= 0 ? '+' : ''}${moveFromAnchorPct.toFixed(2)}%)${scoreSuffix}`,
        modelScore: scored?.probability,
        modelDecision: scored?.decision ?? 'RELEASED',
        isShadowMode: scored ? !scored.isEnforcing : undefined,
      });

      const confirmedDetailPrefix = `3/3 Bars bestätigt (${totalSec}s, ${moveFromAnchorPct >= 0 ? '+' : ''}${moveFromAnchorPct.toFixed(2)}% seit Ausbruch${scoreSuffix})`;
      const updatedReq: CommentaryGenerateRequest = {
        ...pending.queueItem.req,
        price: bar3Price,
        isClosedCandleConfirmed: true,
        detail: pending.queueItem.req.detail
          ? `${confirmedDetailPrefix} · ${pending.queueItem.req.detail}`
          : confirmedDetailPrefix,
      };
      if (this.isVoiceModeEnabled() && !this.isPaused) {
        this.pushQueueItem({
          ...pending.queueItem,
          req: updatedReq,
          bypassConfirmationGate: true,
        });
      }
    });
  }

  private evaluateTrackedTensorOutcomes(now: number): void {
    if (this.trackedTensorOutcomes.size === 0) return;
    for (const [sampleId, item] of Array.from(this.trackedTensorOutcomes.entries())) {
      const quote = this.resolveLiveMarketQuoteForAsset(item.assetKey, item.lastSeenPrice);
      if (quote.price > 0) {
        item.lastSeenPrice = quote.price;
      }
      if (now < item.dueAt) continue;

      this.trackedTensorOutcomes.delete(sampleId);
      const outcomePrice = item.lastSeenPrice > 0 ? item.lastSeenPrice : item.anchorPrice;
      const outcome15mPct =
        item.anchorPrice > 0
          ? item.direction === 'UP'
            ? ((outcomePrice - item.anchorPrice) / item.anchorPrice) * 100
            : ((item.anchorPrice - outcomePrice) / item.anchorPrice) * 100
          : 0;

      void recordTensorOutcomeApi({
        sampleId,
        outcome15mPct,
        outcome15mPrice: outcomePrice,
      });
    }
  }

  private evaluatePendingConfirmations(
    now: number,
    closedBarHint?: { symbol: string; closedBarTime: number; closedBarPrice: number }
  ): void {
    if (this.pendingConfirmations.size === 0) return;

    let changed = false;
    const hintKey = closedBarHint ? normalizeBaseToken(closedBarHint.symbol) : '';

    for (const [assetKey, pending] of Array.from(this.pendingConfirmations.entries())) {
      const hasMatchingBarClose =
        Boolean(closedBarHint) &&
        hintKey === assetKey &&
        closedBarHint!.closedBarPrice > 0 &&
        closedBarHint!.closedBarTime !== pending.lastBarTime;

      const price = hasMatchingBarClose
        ? closedBarHint!.closedBarPrice
        : this.resolveLiveMarketQuoteForAsset(assetKey, pending.currentPrice).price;

      if (!(price > 0)) continue;

      const moveFromAnchorPct =
        pending.direction === 'UP'
          ? ((price - pending.anchorPrice) / pending.anchorPrice) * 100
          : ((pending.anchorPrice - price) / pending.anchorPrice) * 100;
      const stepPct =
        pending.direction === 'UP'
          ? ((price - pending.lastBarPrice) / pending.lastBarPrice) * 100
          : ((pending.lastBarPrice - price) / pending.lastBarPrice) * 100;

      if (moveFromAnchorPct > pending.maxFavorablePct) {
        pending.maxFavorablePct = moveFromAnchorPct;
      }
      if (moveFromAnchorPct < pending.maxAdversePct) {
        pending.maxAdversePct = moveFromAnchorPct;
      }
      if (hasMatchingBarClose) {
        pending.hadClosedCandleMatch = true;
      }

      if (Math.abs(price - pending.currentPrice) > 1e-12) {
        pending.currentPrice = price;
        pending.moveFromAnchorPct = moveFromAnchorPct;
        changed = true;
      }

      // Immediate silent abort on sharp reversal before the next bar completes
      if (moveFromAnchorPct <= CONFIRM_HARD_ABORT_PCT) {
        this.pendingConfirmations.delete(assetKey);
        const totalSec = Math.max(1, Math.round((now - pending.createdAt) / 1000));
        this.finalizeAndScoreTensorSignal({
          pending,
          bar3Outcome: 'INVALIDATED',
          bar3Price: price,
          moveFromAnchorPct,
          stepBar3Pct: stepPct,
          reason: `Gegenbewegung ${moveFromAnchorPct.toFixed(2)}% bei Bar ${pending.validBars}/${pending.requiredBars}`,
          totalSec,
        });
        changed = true;
        continue;
      }

      const barElapsed = now - pending.lastCheckedAt;
      const barCheckDue =
        (hasMatchingBarClose && barElapsed >= CONFIRM_BAR_MIN_WAIT_MS) ||
        now >= pending.nextCheckDueAt ||
        now >= pending.hardCheckDueAt;

      if (!barCheckDue) continue;

      if (hasMatchingBarClose) {
        pending.lastBarTime = closedBarHint!.closedBarTime;
      }

      const isBarValid =
        moveFromAnchorPct >= CONFIRM_HOLD_TOLERANCE_PCT &&
        stepPct >= CONFIRM_STEP_DROP_ABORT_PCT;

      if (!isBarValid) {
        this.pendingConfirmations.delete(assetKey);
        const totalSec = Math.max(1, Math.round((now - pending.createdAt) / 1000));
        this.finalizeAndScoreTensorSignal({
          pending,
          bar3Outcome: 'INVALIDATED',
          bar3Price: price,
          moveFromAnchorPct,
          stepBar3Pct: stepPct,
          reason: `Ausbruch nicht gehalten (${moveFromAnchorPct >= 0 ? '+' : ''}${moveFromAnchorPct.toFixed(2)}%) bei Bar ${pending.validBars + 1}/${pending.requiredBars}`,
          totalSec,
        });
        changed = true;
        continue;
      }

      // Bar confirmed! Advance 1 -> 2 -> 3
      pending.validBars += 1;
      if (pending.validBars === 2) {
        pending.moveBar2Pct = moveFromAnchorPct;
      }
      pending.lastBarPrice = price;
      pending.lastCheckedAt = now;
      pending.nextCheckDueAt = now + CONFIRM_BAR_CHECK_INTERVAL_MS;
      pending.hardCheckDueAt = now + CONFIRM_BAR_MAX_WAIT_MS;
      changed = true;

      if (pending.validBars >= pending.requiredBars) {
        this.pendingConfirmations.delete(assetKey);
        const totalSec = Math.max(1, Math.round((now - pending.createdAt) / 1000));
        this.finalizeAndScoreTensorSignal({
          pending,
          bar3Outcome: 'VALID',
          bar3Price: price,
          moveFromAnchorPct,
          stepBar3Pct: stepPct,
          reason: `3/3 Bars valide (${totalSec}s · ${moveFromAnchorPct >= 0 ? '+' : ''}${moveFromAnchorPct.toFixed(2)}%)`,
          totalSec,
        });
      }
    }

    if (changed) {
      this.emitState();
    }
  }

  private pushQueueItem(item: InternalQueuedItem): void {
    const isBreakoutReq =
      item.req.eventType === 'HIGH_OF_DAY' ||
      isBreakoutAlertText(`${item.req.headline} ${item.req.detail || ''}`);
    if (isBreakoutReq && (item.req.isSynthetic || item.req.isClosedCandleConfirmed === false)) {
      return;
    }

    // Buffer automatic directional announcements until confirmed across 3 valid bars (30–60s/bar)
    const gate = this.shouldBufferForThreeBarConfirmation(item);
    if (gate.buffer && gate.direction && gate.anchorPrice > 0) {
      this.bufferAnnouncementForConfirmation(item, gate.assetKey, gate.direction, gate.anchorPrice);
      return;
    }

    if (item.forceImmediate) {
      // Prioritize at front of queue
      this.queue.unshift(item);
    } else {
      this.queue.push(item);
    }

    if (this.queue.length > MAX_QUEUE_LENGTH) {
      this.queue.length = MAX_QUEUE_LENGTH;
    }

    this.emitState();
    this.scheduleNext(Boolean(item.forceImmediate));
  }

  private scheduleNext(immediate = false): void {
    if (this.isProcessing || this.isPaused) return;
    if (this.queue.length === 0) return;

    if (this.broadcastTimer) {
      window.clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }

    const elapsed = Date.now() - this.lastBroadcastAt;
    const delay = immediate || elapsed >= AUTO_SPEAK_COOLDOWN_MS
      ? 50
      : AUTO_SPEAK_COOLDOWN_MS - elapsed;

    this.broadcastTimer = window.setTimeout(() => {
      this.broadcastTimer = null;
      void this.processNextInQueue();
    }, delay);
  }

  private async processNextInQueue(): Promise<void> {
    if (this.isProcessing || this.isPaused) return;
    if (!this.isVoiceModeEnabled()) return;
    const next = this.queue.shift();
    if (!next) return;

    this.isProcessing = true;
    this.activeUtteranceCancel = false;
    this.lastError = null;

    const now = Date.now();
    const broadcastItem: CommentaryBroadcastItem = {
      id: `BR-${now}-${Math.floor(Math.random() * 1000)}`,
      eventId: next.req.eventId,
      timestamp: now,
      timeFormatted: new Date(now).toLocaleTimeString('de-DE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      symbol: next.req.symbol,
      category: next.req.category,
      mode: next.req.mode,
      eventType: next.req.eventType || next.clipCategory,
      sourceLabel: next.sourceLabel,
      coveredSources: next.req.bundledItems
        ? Array.from(new Set(next.req.bundledItems.map((b) => b.sourceLabel)))
        : undefined,
      coveredIds: next.req.bundledItems
        ? next.req.bundledItems.map((b) => b.id)
        : [next.req.eventId],
      headline: next.req.headline,
      spokenText: 'Formuliere Live-Einordnung…',
      metaFactSummary: '',
      generatedBy: 'gemini',
      status: 'GENERATING',
    };

    this.currentItem = broadcastItem;
    this.emitState();

    try {
      const audioPrefs = arcadeSoundEngine.getPreferences();
      const teachData = loadVoiceTeachData();
      const clipMap = new Map<TeachableEventClipCategory, CustomEventAudioClipMeta>(
        teachData.clips.map((c) => [c.eventType, c])
      );

      // Optional session intro clip once on first broadcast
      if (!this.introPlayedThisSession) {
        this.introPlayedThisSession = true;
        const introMeta = clipMap.get('BROADCAST_INTRO');
        if (introMeta?.enabled && introMeta.hasAudio && next.clipCategory !== 'BROADCAST_INTRO') {
          arcadeSoundEngine.setVoiceSpeaking(true);
          voiceCommandListener.setSuppressedForPlayback(true);
          await playCustomEventClipBlob('BROADCAST_INTRO', audioPrefs.volume);
        }
      }

      const matchingClip = clipMap.get(next.clipCategory);
      const hasReplaceClip =
        Boolean(matchingClip?.enabled && matchingClip?.hasAudio) &&
        matchingClip?.playbackMode === 'REPLACE_VOICE';

      if (hasReplaceClip && matchingClip) {
        broadcastItem.spokenText = `[Eigener Audio-Clip: ${matchingClip.label}] — ${next.req.headline}`;
        broadcastItem.generatedBy = 'custom_clip';
        broadcastItem.status = 'SPEAKING';
        this.lastTtsProviderUsed = 'CLIP';
        this.emitState();

        arcadeSoundEngine.setVoiceSpeaking(true);
        voiceCommandListener.setSuppressedForPlayback(true);
        this.startBrowserSpeechVuLoop('CLIP');
        await playCustomEventClipBlob(next.clipCategory, audioPrefs.volume);
        this.stopVuLoop();
      } else {
        // Generate concise Context-Aware Radio Dispatch via the SINGLE Central Agent (/api/commentary/generate)
        const requestWithMemory: CommentaryGenerateRequest = {
          ...next.req,
          criticalOnlyMode: this.prefs.criticalOnlyMode,
          recentSpokenTexts:
            next.req.recentSpokenTexts && next.req.recentSpokenTexts.length > 0
              ? next.req.recentSpokenTexts
              : [...this.recentSpokenTexts],
          openerHint:
            typeof next.req.openerHint === 'number'
              ? next.req.openerHint
              : this.openerCounter++,
        };

        const generated = next.pregeneratedText
          ? {
              eventId: next.req.eventId,
              spokenText: next.pregeneratedText,
              metaFactSummary: next.pregeneratedMetaSummary || next.sourceLabel,
              generatedBy: next.pregeneratedBy || ('gemini' as const),
              shouldSpeak: true,
              coveredSources: broadcastItem.coveredSources,
              coveredIds: broadcastItem.coveredIds,
            }
          : await generateBroadcastCommentary(requestWithMemory);

        if ('agentMemory' in generated && generated.agentMemory) {
          this.agentMemory = generated.agentMemory;
          if (generated.agentMemory.coachState) {
            this.coachState = generated.agentMemory.coachState;
          }
        }
        if ('coachState' in generated && generated.coachState) {
          this.coachState = generated.coachState;
        }
        if ('upstreamNote' in generated && generated.upstreamNote) {
          this.lastError = generated.upstreamNote;
        } else if (generated.generatedBy === 'gemini') {
          this.lastError = null;
        }

        if (this.activeUtteranceCancel || this.isPaused) {
          broadcastItem.status = 'SKIPPED';
          this.finishCycle();
          return;
        }

        const isFollowUpEvent =
          next.req.eventType === 'PREDICTION_FOLLOWUP' ||
          next.req.agentEventKind === 'PREDICTION_INVALIDATED' ||
          next.req.agentEventKind === 'PREDICTION_RECHECK_15M' ||
          next.req.agentEventKind === 'PREDICTION_OUTCOME_30M';
        const isPromptOrRebuild =
          next.req.agentEventKind === 'USER_VOICE_PROMPT' ||
          next.req.agentEventKind === 'MEMORY_REBUILD';

        // Honor central agent decision to stay silent (nothing new, criticalOnlyMode, or API limit on routine chatter)
        if (('shouldSpeak' in generated && generated.shouldSpeak === false) || !generated.spokenText.trim()) {
          this.recordCoveredEventIds([
            next.req.eventId,
            ...(broadcastItem.coveredIds || []),
          ]);
          broadcastItem.spokenText = generated.metaFactSummary || 'Still — keine neue Ansage';
          broadcastItem.generatedBy = generated.generatedBy;
          broadcastItem.status = 'SKIPPED';
          this.finishCycle();
          return;
        }

        const spokenDir = inferCueDirectionFromText(generated.spokenText);
        const resolvedDir =
          spokenDir !== 'FLAT'
            ? spokenDir
            : this.inferBundledDirection({
                severity: next.req.severity,
                changePct: next.req.changePct,
                headline: next.req.headline,
                detail: next.req.detail,
              });

        const coolingDown = this.isAssetDirectionCoolingDown(next.req.symbol, resolvedDir);
        const escalated = this.shouldAllowEscalation(
          next.req.symbol,
          resolvedDir,
          next.req.shortChangePct ?? 0,
          next.req.changePct ?? 0
        );

        if (
          !isFollowUpEvent &&
          !isPromptOrRebuild &&
          !next.forceImmediate &&
          next.req.eventType !== 'TRADE_FAZIT' &&
          (isQuietWaitText(generated.spokenText) ||
            this.isSpokenTextCoolingDown(generated.spokenText) ||
            (coolingDown && !escalated && !next.req.eventId.startsWith('PNX5M-')))
        ) {
          // Market is calm or cue was recently spoken — wait silently instead of repeating
          this.recordCoveredEventIds([
            next.req.eventId,
            ...(broadcastItem.coveredIds || []),
          ]);
          broadcastItem.status = 'SKIPPED';
          this.finishCycle();
          return;
        }

        broadcastItem.spokenText = generated.spokenText;
        broadcastItem.metaFactSummary = generated.metaFactSummary;
        broadcastItem.generatedBy = generated.generatedBy;
        if (generated.coveredSources?.length) {
          broadcastItem.coveredSources = generated.coveredSources;
        }
        if (generated.coveredIds?.length) {
          broadcastItem.coveredIds = generated.coveredIds;
        }
        this.recordSpokenMemory(generated.spokenText);
        if (!isFollowUpEvent) {
          this.recordSpokenTextCooldown(generated.spokenText);
          if (!isPromptOrRebuild) {
            this.recordAssetDirectionSpoken(
              next.req.symbol,
              resolvedDir,
              now,
              next.req.changePct ?? 0,
              next.req.shortChangePct ?? 0
            );
            if (next.req.bundledItems && next.req.bundledItems.length > 0) {
              for (const bItem of next.req.bundledItems.slice(0, 3)) {
                const bDir = this.inferBundledDirection(bItem);
                if (bDir !== 'FLAT') {
                  this.recordAssetDirectionSpoken(
                    bItem.symbol,
                    bDir,
                    now,
                    bItem.changePct ?? 0,
                    bItem.shortChangePct ?? 0
                  );
                }
              }
            }
          }

          // Register spoken directional call for invalidation, 15m re-check & 30m outcome tracking
          if (
            (resolvedDir === 'UP' || resolvedDir === 'DOWN') &&
            next.req.eventType !== 'TRADE_FAZIT' &&
            next.req.eventType !== 'AGENT_PERSONA'
          ) {
            const lowerSpoken = generated.spokenText.toLowerCase();
            const matchedItems = (next.req.bundledItems || []).filter((b) =>
              lowerSpoken.includes(toSpokenAssetName(b.symbol).toLowerCase())
            );
            const trackedSet = new Set<string>();
            for (const bItem of matchedItems.slice(0, 2)) {
              const bDir = this.inferBundledDirection(bItem);
              const effDir = bDir !== 'FLAT' ? bDir : resolvedDir;
              const assetKey = normalizeBaseToken(bItem.symbol);
              if (assetKey && !trackedSet.has(assetKey)) {
                trackedSet.add(assetKey);
                this.registerActivePrediction({
                  symbol: bItem.symbol,
                  direction: effDir,
                  venueHint: bItem.sourceLabel || next.sourceLabel,
                  fallbackPrice: bItem.price ?? next.req.price,
                  fallbackRvol: bItem.rvol ?? next.req.rvol,
                  spokenAt: now,
                });
              }
            }
            if (trackedSet.size === 0) {
              this.registerActivePrediction({
                symbol: next.req.symbol,
                direction: resolvedDir,
                venueHint: next.sourceLabel,
                fallbackPrice: next.req.price,
                fallbackRvol: next.req.rvol,
                spokenAt: now,
              });
            }
          }
        }
        this.recordCoveredEventIds([
          next.req.eventId,
          ...(broadcastItem.coveredIds || []),
        ]);
        broadcastItem.status = 'SPEAKING';
        this.emitState();

        arcadeSoundEngine.setVoiceSpeaking(true);
        voiceCommandListener.setSuppressedForPlayback(true);

        // If user recorded an Intro Sting for this event category, play it before speaking!
        if (matchingClip?.enabled && matchingClip?.hasAudio) {
          this.startBrowserSpeechVuLoop('CLIP');
          await playCustomEventClipBlob(next.clipCategory, audioPrefs.volume);
          this.stopVuLoop();
        }

        if (!this.activeUtteranceCancel && !this.isPaused) {
          const hadAgentUpstreamNote = Boolean('upstreamNote' in generated && generated.upstreamNote);
          await this.speakUtterance(generated.spokenText, next.voiceOverride, hadAgentUpstreamNote);
        }
      }

      broadcastItem.status = this.activeUtteranceCancel ? 'SKIPPED' : 'DONE';
      this.archiveItem(broadcastItem);
      this.lastBroadcastAt = Date.now();
    } catch (err: any) {
      this.lastError = err?.message || 'Voice-Kommentator Fehler';
      broadcastItem.status = 'SKIPPED';
    } finally {
      this.finishCycle();
    }
  }

  private finishCycle(): void {
    this.stopVuLoop();
    arcadeSoundEngine.setVoiceSpeaking(false);
    voiceCommandListener.setSuppressedForPlayback(false);
    this.currentItem = null;
    this.isProcessing = false;
    this.activeUtteranceCancel = false;
    this.emitState();
    if (!this.isPaused && this.queue.length > 0) {
      this.scheduleNext(false);
    }
  }

  private archiveItem(item: CommentaryBroadcastItem): void {
    this.history = [item, ...this.history].slice(0, MAX_HISTORY_LENGTH);
  }

  private recordSeenEventId(id: string): void {
    const variants = [id];
    if (id.startsWith('CHR-')) variants.push(id.slice(4));
    else if (id.startsWith('yn-') || id.startsWith('mn-') || id.startsWith('yahoo') || id.startsWith('msn')) {
      variants.push(`CHR-${id}`);
    }
    for (const v of variants) {
      if (!v) continue;
      if (this.seenEventIds.has(v)) {
        this.seenEventIds.delete(v);
      }
      this.seenEventIds.add(v);
    }
    while (this.seenEventIds.size > 450) {
      const oldest = this.seenEventIds.values().next().value;
      if (!oldest) break;
      this.seenEventIds.delete(oldest);
    }
  }

  private recordCoveredEventIds(ids: string[]): void {
    for (const raw of ids) {
      if (!raw) continue;
      const base = raw.replace(/-MANUAL-\d+$/, '');
      const variants = [raw, base];
      if (base.startsWith('CHR-')) variants.push(base.slice(4));
      else variants.push(`CHR-${base}`);
      for (const v of variants) {
        if (!v) continue;
        if (this.coveredEventIds.has(v)) {
          this.coveredEventIds.delete(v);
        }
        this.coveredEventIds.add(v);
      }
    }
    while (this.coveredEventIds.size > 500) {
      const oldest = this.coveredEventIds.values().next().value;
      if (!oldest) break;
      this.coveredEventIds.delete(oldest);
    }
  }

  private recordSpokenMemory(spokenText: string): void {
    const clean = spokenText.trim();
    if (!clean) return;
    this.recentSpokenTexts = [
      clean,
      ...this.recentSpokenTexts.filter((s) => s !== clean),
    ].slice(0, MAX_SPOKEN_MEMORY);
  }

  private async playAudioBlobWithVu(
    blob: Blob,
    volume: number,
    vuSource: 'GOOGLE_NATURAL' | 'QWENTTS' = 'GOOGLE_NATURAL'
  ): Promise<void> {
    const objectUrl = URL.createObjectURL(blob);
    return new Promise((resolve) => {
      const audio = new Audio(objectUrl);
      audio.volume = Math.max(0.05, Math.min(1, volume));
      let rafTimer: number | null = null;
      let safetyTimer: number | null = null;
      let mediaSource: MediaElementAudioSourceNode | null = null;
      let analyserNode: AnalyserNode | null = null;
      let settled = false;

      const cleanup = () => {
        if (settled) return;
        settled = true;
        if (rafTimer !== null) {
          window.clearInterval(rafTimer);
          rafTimer = null;
        }
        if (safetyTimer !== null) {
          window.clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        this.activeAudioStopper = null;
        this.stopVuLoop();
        try {
          mediaSource?.disconnect();
          analyserNode?.disconnect();
        } catch {
          // ignore disconnect errors
        }
        mediaSource = null;
        analyserNode = null;
        try {
          audio.onended = null;
          audio.onerror = null;
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        } catch {
          // ignore
        }
        URL.revokeObjectURL(objectUrl);
        resolve();
      };

      this.activeAudioStopper = cleanup;

      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          if (!this.ttsAudioCtx) {
            this.ttsAudioCtx = new AudioCtx();
          }
          if (this.ttsAudioCtx.state === 'suspended') {
            void this.ttsAudioCtx.resume();
          }
          mediaSource = this.ttsAudioCtx.createMediaElementSource(audio);
          analyserNode = this.ttsAudioCtx.createAnalyser();
          analyserNode.fftSize = 256;
          mediaSource.connect(analyserNode);
          analyserNode.connect(this.ttsAudioCtx.destination);
          const buf = new Uint8Array(analyserNode.frequencyBinCount);
          const activeAnalyser = analyserNode;
          rafTimer = window.setInterval(() => {
            activeAnalyser.getByteTimeDomainData(buf);
            let sumSq = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = (buf[i] - 128) / 128;
              sumSq += v * v;
            }
            const rms = Math.min(1, Math.sqrt(sumSq / buf.length) * 3.2);
            const peak = Math.max(rms, this.vuReading.peak * 0.92);
            this.emitVu({
              left: rms,
              right: Math.min(1, rms * 0.96),
              peak,
              activeSource: vuSource,
            });
          }, 40);
        } else {
          this.startBrowserSpeechVuLoop('BROWSER');
        }
      } catch {
        this.startBrowserSpeechVuLoop('BROWSER');
      }

      audio.onended = cleanup;
      audio.onerror = cleanup;
      audio.play().catch(cleanup);
      safetyTimer = window.setTimeout(cleanup, 58000);
    });
  }

  private async speakUtterance(
    text: string,
    voiceOverride?: {
      googleVoice?: string;
      googleStyle?: string;
      speechPitch?: number;
      speechRate?: number;
    },
    preserveAgentUpstreamNote = false
  ): Promise<void> {
    const audioPrefs = arcadeSoundEngine.getPreferences();
    if (!audioPrefs.enabled || audioPrefs.volume <= 0.01) {
      return Promise.resolve();
    }

    const mode = this.prefs.ttsEngineMode || 'BROWSER';
    const activeGoogleVoice = voiceOverride?.googleVoice || this.prefs.googleVoice || 'Kore';
    const activeGoogleStyle = voiceOverride?.googleStyle || this.prefs.googleStyle || undefined;

    // 1. Google Natural Voices ONLY when explicitly selected (never auto-billed in default/AUTO mode)
    const shouldTryGoogle = mode === 'GOOGLE_NATURAL';

    if (shouldTryGoogle) {
      const googleRes = await synthesizeGoogleNaturalVoiceWav(
        text,
        activeGoogleVoice,
        activeGoogleStyle
      );
      if (this.activeUtteranceCancel || this.isPaused) return;
      if (googleRes.blob) {
        if (!preserveAgentUpstreamNote) {
          this.lastError = null;
        }
        this.lastTtsProviderUsed = 'GOOGLE_NATURAL';
        this.emitState();
        await this.playAudioBlobWithVu(googleRes.blob, audioPrefs.volume, 'GOOGLE_NATURAL');
        return;
      }
      if (googleRes.error && !preserveAgentUpstreamNote) {
        this.lastError = googleRes.error;
        this.emitState();
      }
    }

    // 2. Try qwentts.cpp Backend TTS Bridge when mode is AUTO or QWENTTS
    if (mode === 'QWENTTS' || (mode === 'AUTO' && this.ttsStatus?.reachable)) {
      const wavBlob = await synthesizeQwenTtsWav(
        text,
        this.prefs.qwenSpeaker || 'ryan',
        'German'
      );
      if (this.activeUtteranceCancel || this.isPaused) return;
      if (wavBlob) {
        if (!preserveAgentUpstreamNote) {
          this.lastError = null;
        }
        this.lastTtsProviderUsed = 'QWENTTS';
        this.emitState();
        await this.playAudioBlobWithVu(wavBlob, audioPrefs.volume, 'QWENTTS');
        return;
      }
    }

    // 3. Seamless Fallback: Browser Web Speech Synthesis (Google / Natural de-DE prioritized)
    this.lastTtsProviderUsed = 'BROWSER';
    this.emitState();

    if (!this.speechSupported) {
      this.startBrowserSpeechVuLoop('BROWSER');
      return new Promise((resolve) => {
        window.setTimeout(() => {
          this.stopVuLoop();
          resolve();
        }, Math.min(4500, Math.max(1500, text.length * 45)));
      });
    }

    return new Promise((resolve) => {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'de-DE';
        utter.rate = voiceOverride?.speechRate ?? this.prefs.speechRate;
        utter.pitch = voiceOverride?.speechPitch ?? this.prefs.speechPitch;
        utter.volume = Math.max(0.05, Math.min(1, audioPrefs.volume));

        if (this.prefs.voiceName) {
          const match = this.availableVoices.find((v) => v.name === this.prefs.voiceName);
          if (match) utter.voice = match;
        }

        let settled = false;
        let safetyTimer: number | null = null;
        const done = () => {
          if (settled) return;
          settled = true;
          if (safetyTimer !== null) {
            window.clearTimeout(safetyTimer);
            safetyTimer = null;
          }
          utter.onboundary = null;
          utter.onend = null;
          utter.onerror = null;
          this.stopVuLoop();
          resolve();
        };

        utter.onboundary = () => {
          this.speechEnvelopeEnergy = Math.min(0.95, this.speechEnvelopeEnergy + 0.35);
        };
        utter.onend = done;
        utter.onerror = done;

        this.startBrowserSpeechVuLoop('BROWSER');
        window.speechSynthesis.speak(utter);
        // Safety ceiling for Chromium speechSynthesis stall bug (accommodates 30m briefings)
        safetyTimer = window.setTimeout(done, 55000);
      } catch {
        this.stopVuLoop();
        resolve();
      }
    });
  }

  private stopCurrentSpeechOnly(): void {
    this.activeUtteranceCancel = true;
    if (this.activeAudioStopper) {
      this.activeAudioStopper();
      this.activeAudioStopper = null;
    }
    if (this.speechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.stopVuLoop();
    arcadeSoundEngine.setVoiceSpeaking(false);
    voiceCommandListener.setSuppressedForPlayback(false);
  }

  public skipCurrent(): void {
    this.stopCurrentSpeechOnly();
    if (this.currentItem) {
      this.currentItem.status = 'SKIPPED';
    }
    this.emitState();
  }

  public togglePause(): boolean {
    this.isPaused = !this.isPaused;
    if (this.isPaused) {
      this.stopCurrentSpeechOnly();
      if (this.broadcastTimer) {
        window.clearTimeout(this.broadcastTimer);
        this.broadcastTimer = null;
      }
    } else if (this.queue.length > 0) {
      this.scheduleNext(true);
    }
    this.emitState();
    return this.isPaused;
  }

  public replayLast(): void {
    const target =
      this.history.find((h) => h.spokenText && !h.spokenText.startsWith('[')) ||
      this.currentItem;
    if (!target) return;
    this.speakDirectSentence(target.spokenText, `REPLAY · ${target.symbol}`, target.symbol);
  }

  public seedRecentChronicleContext(events: ChronicleAnomalyEvent[]): void {
    // Seed initial Chronicle items so page load doesn't flood speech queue with historical rows
    events.slice(0, 250).forEach((ev) => this.recordSeenEventId(ev.id));
  }
}

export const voiceCommentatorService = new LiveVoiceCommentatorService();
