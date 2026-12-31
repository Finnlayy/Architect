/**
 * OMEGA NIO — 30-Minute Key Takeaway Broadcast Report & TV Studio Live Chat Q&A Engine
 *
 * Capabilities:
 *  1. Every 30 minutes (or on demand), synthesizes live symbol movers (Screener, Pionex, CMC, DEX)
 *     plus Yahoo/MSN/CMC headlines into:
 *      - Spoken studio broadcast bulletin
 *      - Data-driven 30-minute market forecast
 *      - 5 concrete actionable trade recommendations (Symbol, Direction, Entry, SL, TP, R:R, Catalyst)
 *  2. TV Studio Live Chat Reader & Responder:
 *      - Built-in Studio viewer/operator chat + YouTube Live URL/ID server-side poller
 *      - Automatic question detection & Gemini-grounded studio anchor answers
 *      - Strictly excludes Paper Book fills and Backtest internals
 */
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  NewsDebateDecision,
  CmcIntelligencePayload,
  FinanceNewsPayload,
  KeyTakeawayHeadline,
  KeyTakeawayMover,
  KeyTakeawayReport,
  KeyTakeawayTradeRecommendation,
  PionexUniversePayload,
  ScreenerScheduleStatus,
  StudioChartQaContext,
  StudioChatMessage,
  StudioChatSource,
  StudioLiveChatState,
  StudioQaFocusMode,
  StudioQaIntent,
} from '../types/terminal.ts';
import {
  buildRemoteCueSentence,
  RemoteCueDirection,
  toSpokenAssetName,
  toSpokenVenuePhrase,
} from '../utils/spokenMarketNames.ts';
import { getActiveProviderOAuthToken } from './features/oauth/oauthProviderRegistry.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
export const KEY_TAKEAWAY_INTERVAL_MS = 30 * 60 * 1000;
const MAX_REPORT_HISTORY = 12;
const MAX_CHAT_MESSAGES = 100;
const MAX_SEEN_YT_IDS = 500;
const FETCH_TIMEOUT_MS = 5000;

const BLOCKED_TERMS = [
  'paper_book',
  'paper book',
  'paper_fill',
  'paper fill',
  'order_fill',
  'backtest',
  'bt equity',
  'simulated balance',
];

let sharedAiClient: GoogleGenAI | null = null;
let lastApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (apiKey !== lastApiKey || !sharedAiClient) {
    lastApiKey = apiKey;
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

function sanitizeSpeakable(raw: string, maxLen = 680): string {
  return raw
    .replace(/[*_`#>|[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function containsBlockedTerm(raw: string): boolean {
  const lower = raw.toLowerCase();
  return BLOCKED_TERMS.some((kw) => lower.includes(kw));
}

function formatHms(ts: number): string {
  return new Date(ts).toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatPriceStr(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0.00';
  if (price >= 10000) return `$${price.toFixed(0)}`;
  if (price >= 10) return `$${price.toFixed(2)}`;
  if (price >= 0.1) return `$${price.toFixed(4)}`;
  return `$${price.toFixed(6)}`;
}

// ============================================================================
// 1. 30-MINUTE KEY TAKEAWAY REPORT ENGINE
// ============================================================================

export interface StudioMarketSnapshotInput {
  activeSymbol?: string;
  screener: ScreenerScheduleStatus;
  cmc: CmcIntelligencePayload;
  pionex: PionexUniversePayload;
  news: FinanceNewsPayload;
  focusMode?: StudioQaFocusMode;
  chartContext?: StudioChartQaContext | null;
  agentDecision?: NewsDebateDecision | null;
}

const reportHistory: KeyTakeawayReport[] = [];
let inflightReportPromise: Promise<KeyTakeawayReport> | null = null;

export function getLatestKeyTakeawayState(): {
  latest: KeyTakeawayReport | null;
  history: KeyTakeawayReport[];
  intervalMs: number;
} {
  return {
    latest: reportHistory[0] || null,
    history: [...reportHistory],
    intervalMs: KEY_TAKEAWAY_INTERVAL_MS,
  };
}

function collectMoversAndHeadlines(input: StudioMarketSnapshotInput): {
  topMovers: KeyTakeawayMover[];
  keyHeadlines: KeyTakeawayHeadline[];
  marketContextJson: string;
} {
  const moverMap = new Map<string, KeyTakeawayMover>();

  // 1. Screener live tickers
  for (const t of input.screener.tickers || []) {
    if (!t.symbol || moverMap.has(t.symbol)) continue;
    moverMap.set(t.symbol, {
      symbol: t.symbol,
      price: t.price,
      changePct: Number((t.change24hPct || 0).toFixed(2)),
      note: `RVOL ${(t.rvol || 1).toFixed(1)}x · ${t.provider || 'KRAKEN'}`,
    });
  }

  // 2. Pionex USDT liquid high-RVOL & top movers (>= $1.5M 24h volume)
  const sortedPionex = [...(input.pionex.tickers || [])]
    .filter((p) => p.amount24hUsd >= 1_500_000)
    .sort((a, b) => Math.abs(b.change24hPct) * b.rvolScore - Math.abs(a.change24hPct) * a.rvolScore)
    .slice(0, 12);

  for (const p of sortedPionex) {
    if (!moverMap.has(p.canonicalSymbol)) {
      moverMap.set(p.canonicalSymbol, {
        symbol: p.canonicalSymbol,
        price: p.price,
        changePct: Number(p.change24hPct.toFixed(2)),
        note: `Pionex ${p.marketType} · ${p.signalTag} · RVOL ${p.rvolScore.toFixed(1)}x`,
      });
    }
  }

  // 3. CMC top ranked assets
  for (const a of (input.cmc.rankedAssets || []).slice(0, 8)) {
    const sym = `${a.symbol}/USD`;
    if (!moverMap.has(sym)) {
      moverMap.set(sym, {
        symbol: sym,
        price: a.price,
        changePct: Number(a.change24hPct.toFixed(2)),
        note: `CMC #${a.cmcRank} · ${a.tag}`,
      });
    }
  }

  const topMovers = [...moverMap.values()]
    .sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))
    .slice(0, 8);

  const keyHeadlines: KeyTakeawayHeadline[] = [];
  for (const n of (input.news.items || []).slice(0, 5)) {
    if (containsBlockedTerm(n.title)) continue;
    keyHeadlines.push({
      source: n.provider === 'YAHOO_FINANCE' ? 'YAHOO' : 'MSN',
      symbol: n.symbol,
      title: cleanText(n.title, 150),
    });
  }
  for (const sig of (input.cmc.signals || []).slice(0, 3)) {
    if (containsBlockedTerm(sig.headline)) continue;
    keyHeadlines.push({
      source: sig.source || 'CMC',
      symbol: sig.symbol,
      title: cleanText(sig.headline, 150),
    });
  }

  const publicChronicle = (input.screener.chronicle || [])
    .filter((ev) => !containsBlockedTerm(`${ev.eventType} ${ev.headline}`))
    .slice(0, 6)
    .map((ev) => ({
      symbol: ev.symbol,
      type: ev.eventType,
      headline: cleanText(ev.headline, 120),
      severity: ev.severity,
      rvol: ev.rvol,
    }));

  const dexHighlights = (input.cmc.dexPairs || []).slice(0, 4).map((d) => {
    const tot = Math.max(1, d.txns24hBuys + d.txns24hSells);
    return {
      pair: d.pairSymbol,
      dex: d.dexName,
      change1hPct: d.change1hPct,
      buyPct: Math.round((d.txns24hBuys / tot) * 100),
      liquidityUsd: Math.round(d.liquidityUsd),
    };
  });

  const marketContextJson = JSON.stringify({
    activeSymbol: input.activeSymbol || 'BTC/USD',
    globalMetrics: {
      fearAndGreedIndex: input.cmc.globalMetrics?.fearAndGreedIndex ?? 50,
      fearAndGreedLabel: input.cmc.globalMetrics?.fearAndGreedLabel ?? 'NEUTRAL',
      btcDominancePct: Number((input.cmc.globalMetrics?.btcDominancePct ?? 55).toFixed(1)),
      totalMarketCapUsd: Math.round(input.cmc.globalMetrics?.totalMarketCapUsd ?? 0),
    },
    topMovers,
    keyHeadlines: keyHeadlines.slice(0, 7),
    chronicleAnomalies: publicChronicle,
    dexHighlights,
  });

  return { topMovers, keyHeadlines: keyHeadlines.slice(0, 6), marketContextJson };
}

function buildDeterministicRecommendations(
  topMovers: KeyTakeawayMover[],
  keyHeadlines: KeyTakeawayHeadline[],
  fearGreed: number
): KeyTakeawayTradeRecommendation[] {
  // Without real movers there is nothing to recommend
  const candidates = topMovers.filter((m) => m.price > 0);
  if (candidates.length === 0) return [];

  const recs: KeyTakeawayTradeRecommendation[] = [];
  for (let i = 0; i < 5; i++) {
    const m = candidates[i % candidates.length];
    const price = m.price;
    const isBullish = m.changePct >= 0 || (m.changePct > -0.6 && fearGreed >= 48);
    const direction: 'LONG' | 'SHORT' = isBullish ? 'LONG' : 'SHORT';
    const slDist = price * (Math.abs(m.changePct) > 4 ? 0.016 : 0.011);
    const tpDist = slDist * 2.3;
    const entry = price;
    const sl = direction === 'LONG' ? Math.max(0.0001, entry - slDist) : entry + slDist;
    const tp = direction === 'LONG' ? entry + tpDist : Math.max(0.0001, entry - tpDist);

    const matchingHeadline = keyHeadlines.find((h) =>
      h.symbol.toUpperCase().includes(m.symbol.split('/')[0].toUpperCase())
    );

    recs.push({
      rank: i + 1,
      symbol: m.symbol,
      direction,
      entryPrice: formatPriceStr(entry),
      stopLoss: formatPriceStr(sl),
      takeProfit: formatPriceStr(tp),
      riskRewardRatio: '1 : 2.3',
      confidence: Math.abs(m.changePct) >= 1.5 ? 'HIGH' : 'MEDIUM',
      catalyst: matchingHeadline
        ? `${m.note} · News: ${matchingHeadline.title.slice(0, 70)}`
        : `${m.note} (${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(2)}% 24h)`,
    });
  }
  return recs;
}

function buildDeterministicReport(
  input: StudioMarketSnapshotInput,
  topMovers: KeyTakeawayMover[],
  keyHeadlines: KeyTakeawayHeadline[],
  reason?: string
): KeyTakeawayReport {
  const now = Date.now();
  const fg = input.cmc.globalMetrics?.fearAndGreedIndex ?? 50;
  const btcDom = input.cmc.globalMetrics?.btcDominancePct ?? 55;
  const positiveCount = topMovers.filter((m) => m.changePct >= 0).length;
  const bias: KeyTakeawayReport['forecastBias'] =
    positiveCount >= 5 && fg >= 50
      ? 'BULLISH'
      : positiveCount <= 2 && fg < 45
      ? 'BEARISH'
      : 'NEUTRAL';
  const regime: KeyTakeawayReport['marketRegime'] =
    topMovers.some((m) => Math.abs(m.changePct) >= 5)
      ? 'VOLATILE'
      : bias === 'BULLISH'
      ? 'BULLISH'
      : bias === 'BEARISH'
      ? 'BEARISH'
      : 'RANGE';

  const recommendations = buildDeterministicRecommendations(topMovers, keyHeadlines, fg);
  const leader = topMovers[0];
  const second = topMovers[1];
  const topHeadline = keyHeadlines[0];

  const forecast30mSummary =
    `Für die nächsten 30 Minuten erwarten wir ein ${
      regime === 'VOLATILE'
        ? 'volatiles Breakout-Umfeld'
        : bias === 'BULLISH'
        ? 'konstruktives Aufwärts-Momentum'
        : bias === 'BEARISH'
        ? 'defensives Abwärts-Szenario'
        : 'ausgeglichenes Range-Trading'
    } bei Fear & Greed ${fg} und ${btcDom.toFixed(1)}% BTC-Dominanz.` +
    (leader
      ? ` Haupttreiber ist ${leader.symbol} (${leader.changePct >= 0 ? '+' : ''}${leader.changePct.toFixed(2)}%).`
      : '') +
    (topHeadline ? ` News-Fokus: ${topHeadline.title}.` : '');

  const firstRec = recommendations[0];
  const secondRec = recommendations.find((r) => r.symbol !== firstRec?.symbol) || recommendations[1];

  const extractVenueFromRec = (sym: string, catalyst: string): string => {
    const mover = topMovers.find((m) => m.symbol === sym);
    return `${mover?.note || ''} ${catalyst || ''}`;
  };

  const toDirection = (rec: KeyTakeawayTradeRecommendation | undefined, mover?: KeyTakeawayMover): RemoteCueDirection => {
    if (rec) return rec.direction === 'SHORT' ? 'DOWN' : 'UP';
    if (mover && Math.abs(mover.changePct) >= 0.4) return mover.changePct >= 0 ? 'UP' : 'DOWN';
    return 'FLAT';
  };

  const primaryCue = buildRemoteCueSentence({
    symbol: firstRec?.symbol || leader?.symbol || 'BTC/USD',
    direction: toDirection(firstRec, leader),
    venueHint: firstRec ? extractVenueFromRec(firstRec.symbol, firstRec.catalyst) : leader?.note,
    strength: leader && Math.abs(leader.changePct) >= 2.2 ? 'STRONG' : 'MODERATE',
    variantIndex: Math.floor(now / 60_000) % 3,
    changePct: topMovers.find((m) => m.symbol === (firstRec?.symbol || leader?.symbol))?.changePct ?? leader?.changePct,
    windowLabel: 'auf 24-Stunden-Sicht',
  });

  const secondaryCue = secondRec
    ? buildRemoteCueSentence({
        symbol: secondRec.symbol,
        direction: toDirection(secondRec, second),
        venueHint: extractVenueFromRec(secondRec.symbol, secondRec.catalyst),
        strength: 'MODERATE',
        variantIndex: Math.floor(now / 60_000) % 2,
        isSecondary: true,
        changePct: topMovers.find((m) => m.symbol === secondRec.symbol)?.changePct ?? second?.changePct,
        windowLabel: 'auf 24-Stunden-Sicht',
      })
    : '';

  const spokenAnnouncement = sanitizeSpeakable(
    [primaryCue, secondaryCue].filter(Boolean).join(' '),
    420
  );

  return {
    id: `KT30-${now}`,
    generatedAt: now,
    timeFormatted: formatHms(now),
    nextScheduledAt: now + KEY_TAKEAWAY_INTERVAL_MS,
    marketRegime: regime,
    forecastBias: bias,
    forecast30mSummary,
    topMoversSummary: topMovers.slice(0, 5),
    keyHeadlines,
    recommendations,
    spokenAnnouncement,
    generatedBy: 'deterministic',
    upstreamNote: reason,
  };
}

export async function generate30MinKeyTakeaway(
  input: StudioMarketSnapshotInput
): Promise<KeyTakeawayReport> {
  if (inflightReportPromise) {
    return inflightReportPromise;
  }

  inflightReportPromise = (async () => {
    const { topMovers, keyHeadlines, marketContextJson } = collectMoversAndHeadlines(input);
    const ai = getGeminiClient();

    if (!ai) {
      const report = buildDeterministicReport(
        input,
        topMovers,
        keyHeadlines,
        'GEMINI_API_KEY nicht konfiguriert — datenbasierter Studio-Bericht erstellt.'
      );
      storeReport(report);
      return report;
    }

    const systemInstruction = [
      'Du bist ein hilfreicher Audio-Trading-Assistent für jemanden, der NICHT auf den Bildschirm schaut (Remote-Ansagen per Kopfhörer).',
      'Erstelle alle 30 Minuten das strukturierte Briefing auf Basis der gelieferten Live-Marktdaten und News:',
      '1) Fasse in `forecast30mSummary` kompakt für die Bildschirm-Anzeige zusammen, was sich bewegt.',
      '2) Empfiehle in `recommendations` EXAKT 5 konkrete Trade-Vorschläge basierend auf den realen Preisen aus den Daten (Symbol, LONG oder SHORT, Entry, Stop-Loss, Take-Profit, R:R, Confidence, kurzer Katalysator).',
      '3) EXTREM WICHTIG für `spokenAnnouncement` (gesprochene Audio-Ansage):',
      '   - Schreibe 1 bis maximal 2 ganz simple, konkrete Sätze auf Deutsch (max. 240 Zeichen) mit klarer Zahl + Zeitfenster.',
      '   - Nenne den verständlichen Namen des Symbols (z. B. "Bitcoin", "Ethereum", "Solana", "Porto" — NIEMALS "BTCUSDT.P"), die Börse ("auf Pionex", "auf Kraken"), das Zeitfenster ("auf 24-Stunden-Sicht" oder gelieferte Minuten) und die exakte Prozentänderung.',
      '   - Beispiel-Tonfall: "Bitcoin ist auf Pionex auf 24-Stunden-Sicht um 3,2 Prozent gestiegen. Außerdem legt Solana auf Kraken um 4,5 Prozent zu."',
      '   - STRENG VERBOTEN in `spokenAnnouncement`: Keine vagen Floskeln ohne Prozentwert ("zieht nach oben an"), keine Dollarpreise ($76767), kein "Key Takeaway", kein "LONG"/"SHORT", kein "Entry"/"Stop-Loss"/"Take-Profit"/"R:R", kein "RVOL", kein "Z-Score", kein "Fear & Greed", keine "BTC-Dominanz".',
      '4) Erwähne NIEMALS Paper-Books, Paper-Trades oder Backtest-Ergebnisse.',
    ].join('\n');

    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Erstelle jetzt den aktuellen 30-Minuten Key Takeaway Bericht inkl. Prognose und 5 konkreten Trade-Vorschlägen aus diesen Live-Daten:\n${marketContextJson}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              marketRegime: { type: Type.STRING },
              forecastBias: { type: Type.STRING },
              forecast30mSummary: { type: Type.STRING },
              spokenAnnouncement: { type: Type.STRING },
              recommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rank: { type: Type.INTEGER },
                    symbol: { type: Type.STRING },
                    direction: { type: Type.STRING },
                    entryPrice: { type: Type.STRING },
                    stopLoss: { type: Type.STRING },
                    takeProfit: { type: Type.STRING },
                    riskRewardRatio: { type: Type.STRING },
                    confidence: { type: Type.STRING },
                    catalyst: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      const raw = JSON.parse((response.text ?? '{}').trim());
      const now = Date.now();
      const fallbackRecs = buildDeterministicRecommendations(
        topMovers,
        keyHeadlines,
        input.cmc.globalMetrics?.fearAndGreedIndex ?? 50
      );

      const rawRecs = Array.isArray(raw.recommendations) ? raw.recommendations : [];
      const parsedRecs: KeyTakeawayTradeRecommendation[] = [];
      for (let i = 0; i < 5; i++) {
        const item = rawRecs[i];
        const fb = fallbackRecs[i];
        if (!fb) break;
        if (item && typeof item === 'object' && !containsBlockedTerm(JSON.stringify(item))) {
          const dir = String(item.direction || '').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
          const conf = String(item.confidence || '').toUpperCase() === 'HIGH' ? 'HIGH' : 'MEDIUM';
          parsedRecs.push({
            rank: i + 1,
            symbol: cleanText(item.symbol, 24) || fb.symbol,
            direction: dir,
            entryPrice: cleanText(item.entryPrice, 24) || fb.entryPrice,
            stopLoss: cleanText(item.stopLoss, 24) || fb.stopLoss,
            takeProfit: cleanText(item.takeProfit, 24) || fb.takeProfit,
            riskRewardRatio: cleanText(item.riskRewardRatio, 16) || fb.riskRewardRatio,
            confidence: conf,
            catalyst: cleanText(item.catalyst, 140) || fb.catalyst,
          });
        } else {
          parsedRecs.push(fb);
        }
      }

      const regimeRaw = String(raw.marketRegime || '').toUpperCase();
      const marketRegime: KeyTakeawayReport['marketRegime'] =
        regimeRaw === 'BULLISH' ||
        regimeRaw === 'BEARISH' ||
        regimeRaw === 'VOLATILE' ||
        regimeRaw === 'RANGE'
          ? regimeRaw
          : 'VOLATILE';

      const biasRaw = String(raw.forecastBias || '').toUpperCase();
      const forecastBias: KeyTakeawayReport['forecastBias'] =
        biasRaw === 'BULLISH' || biasRaw === 'BEARISH' || biasRaw === 'NEUTRAL'
          ? biasRaw
          : 'NEUTRAL';

      const forecast30mSummary =
        cleanText(raw.forecast30mSummary, 420) ||
        buildDeterministicReport(input, topMovers, keyHeadlines).forecast30mSummary;

      let spokenAnnouncement = sanitizeSpeakable(cleanText(raw.spokenAnnouncement, 420));
      const hasForbiddenJargon =
        /\b(LONG|SHORT|RVOL|Z-?SCORE|FEAR|GREED|DOMINANZ|ENTRY|STOP-?LOSS|TAKE-?PROFIT|KEY TAKEAWAY|R:R|CRV)\b|\$\d/i.test(
          spokenAnnouncement
        );
      if (!spokenAnnouncement || hasForbiddenJargon || containsBlockedTerm(spokenAnnouncement)) {
        spokenAnnouncement = buildDeterministicReport(
          input,
          topMovers,
          keyHeadlines
        ).spokenAnnouncement;
      }

      const report: KeyTakeawayReport = {
        id: `KT30-${now}`,
        generatedAt: now,
        timeFormatted: formatHms(now),
        nextScheduledAt: now + KEY_TAKEAWAY_INTERVAL_MS,
        marketRegime,
        forecastBias,
        forecast30mSummary,
        topMoversSummary: topMovers.slice(0, 5),
        keyHeadlines,
        recommendations: parsedRecs,
        spokenAnnouncement,
        generatedBy: 'gemini',
        modelUsed: GEMINI_MODEL,
      };
      storeReport(report);
      return report;
    } catch (err: any) {
      const report = buildDeterministicReport(
        input,
        topMovers,
        keyHeadlines,
        err?.message ? `Gemini Fallback (${String(err.message).slice(0, 80)})` : 'Gemini Fallback'
      );
      storeReport(report);
      return report;
    }
  })();

  try {
    return await inflightReportPromise;
  } finally {
    inflightReportPromise = null;
  }
}

function storeReport(report: KeyTakeawayReport): void {
  reportHistory.unshift(report);
  if (reportHistory.length > MAX_REPORT_HISTORY) {
    reportHistory.length = MAX_REPORT_HISTORY;
  }
}

// ============================================================================
// 2. TV STUDIO LIVE CHAT READER (BUILT-IN + YOUTUBE LIVE URL/ID) & Q&A RESPONDER
// ============================================================================

const chatMessages: StudioChatMessage[] = [];
const seenYoutubeMsgIds = new Set<string>();
let autoAnswerQuestions = true;

// YouTube connection state
let youtubeConnected = false;
let youtubeVideoId: string | null = null;
let youtubeTitle: string | null = null;
let youtubeMode: StudioLiveChatState['youtubeMode'] = 'DISCONNECTED';
let youtubeActiveLiveChatId: string | null = null; // For YouTube Data API v3
let youtubeNextPageToken: string | null = null; // For Data API v3
let youtubeInnertubeKey: string | null = null; // For public YouTube live chat continuation
let youtubeContinuation: string | null = null;
let lastPollAt: number | null = null;
let pollError: string | null = null;

export function extractYoutubeVideoId(rawInput: string): string | null {
  const trimmed = cleanText(rawInput, 300);
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.replace(/^\//, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith('youtube.com')) {
      const vParam = url.searchParams.get('v');
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && (parts[0] === 'live' || parts[0] === 'embed' || parts[0] === 'shorts')) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function detectIsQuestion(rawText: string): boolean {
  const text = rawText.trim().toLowerCase();
  if (!text) return false;
  if (text.includes('?')) return true;
  if (/(^|\s)@(studio|omega|bot|ki|ai)\b/.test(text)) return true;
  return /^(wie|was|warum|wieso|wo|wann|welche[rs]?|preis|kurs|stand|kostet|wert|soll|kann|lohnt|prognose|meinung|einschätzung|long|short|ziel|entry|what|why|how|when|where|which|price|quote|should|could|target|btc|eth|sol|gold|silber|silver|öl|oil|nvidia|dax)\b/i.test(
    text
  );
}

function recordSeenYtId(id: string): void {
  if (seenYoutubeMsgIds.has(id)) return;
  seenYoutubeMsgIds.add(id);
  while (seenYoutubeMsgIds.size > MAX_SEEN_YT_IDS) {
    const oldest = seenYoutubeMsgIds.values().next().value;
    if (!oldest) break;
    seenYoutubeMsgIds.delete(oldest);
  }
}

function pushChatMessage(msg: StudioChatMessage): StudioChatMessage {
  chatMessages.push(msg);
  if (chatMessages.length > MAX_CHAT_MESSAGES) {
    chatMessages.splice(0, chatMessages.length - MAX_CHAT_MESSAGES);
  }
  return msg;
}

export function addBuiltInStudioChatMessage(
  authorInput: unknown,
  textInput: unknown
): StudioChatMessage {
  const author = cleanText(authorInput, 40) || 'Studio-Viewer';
  const text = cleanText(textInput, 360);
  if (!text) {
    throw new Error('Chat-Nachricht darf nicht leer sein.');
  }
  if (containsBlockedTerm(text)) {
    throw new Error('Interne Backtest/Paper-Begriffe sind im öffentlichen Studio-Chat gesperrt.');
  }

  const now = Date.now();
  return pushChatMessage({
    id: `SC-${now}-${Math.floor(Math.random() * 900 + 100)}`,
    source: 'STUDIO',
    author,
    text,
    timestamp: now,
    timeFormatted: formatHms(now),
    isQuestion: detectIsQuestion(text),
    status: 'NEW',
  });
}

export function setStudioAutoAnswer(enabled: boolean): boolean {
  autoAnswerQuestions = Boolean(enabled);
  return autoAnswerQuestions;
}

export function disconnectYoutubeLiveChat(): StudioLiveChatState {
  youtubeConnected = false;
  youtubeVideoId = null;
  youtubeTitle = null;
  youtubeMode = 'DISCONNECTED';
  youtubeActiveLiveChatId = null;
  youtubeNextPageToken = null;
  youtubeInnertubeKey = null;
  youtubeContinuation = null;
  pollError = null;
  return getStudioChatState();
}

export async function connectYoutubeLiveChat(
  rawUrlOrId: unknown,
  oauthAccessToken?: string | null
): Promise<StudioLiveChatState> {
  const videoId = extractYoutubeVideoId(String(rawUrlOrId || ''));
  if (!videoId) {
    throw new Error('Ungültige YouTube Live URL oder Video-ID (erwartet 11-stellige ID oder Watch/Live-Link).');
  }

  youtubeVideoId = videoId;
  youtubeTitle = `YouTube Live (${videoId})`;
  youtubeActiveLiveChatId = null;
  youtubeNextPageToken = null;
  youtubeInnertubeKey = null;
  youtubeContinuation = null;
  pollError = null;

  const ytOAuthToken = (oauthAccessToken || getActiveProviderOAuthToken('youtube') || '').trim();
  const ytApiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (ytOAuthToken || ytApiKey) {
    try {
      const apiUrl = ytOAuthToken
        ? `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet&id=${encodeURIComponent(
            videoId
          )}`
        : `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet&id=${encodeURIComponent(
            videoId
          )}&key=${encodeURIComponent(ytApiKey)}`;
      const res = await fetch(apiUrl, {
        headers: ytOAuthToken
          ? { Authorization: `Bearer ${ytOAuthToken}`, Accept: 'application/json' }
          : { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const data: any = await res.json();
        const item = data?.items?.[0];
        const liveChatId = item?.liveStreamingDetails?.activeLiveChatId;
        if (item?.snippet?.title) {
          youtubeTitle = cleanText(item.snippet.title, 100);
        }
        if (liveChatId) {
          youtubeConnected = true;
          youtubeMode = 'DATA_API';
          youtubeActiveLiveChatId = liveChatId;
          await pollYoutubeLiveChat(ytOAuthToken || undefined);
          return getStudioChatState();
        }
      }
    } catch {
      // fall through to public Innertube live_chat extraction
    }
  }

  // Public YouTube watch page extraction (works for public live streams without manual OAuth)
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const res = await fetch(watchUrl, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`YouTube HTTP ${res.status}`);
    }
    const html = await res.text();
    const titleMatch = html.match(/<title>(.*?)<\/title>/i);
    if (titleMatch?.[1]) {
      youtubeTitle = cleanText(titleMatch[1].replace(/\s*-\s*YouTube$/i, ''), 100);
    }

    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    const contMatch =
      html.match(/"liveChatRenderer"[\s\S]{0,1200}?"continuation":"([^"]+)"/) ||
      html.match(/"reloadContinuationData":\{"continuation":"([^"]+)"/);

    if (!apiKeyMatch?.[1] || !contMatch?.[1]) {
      youtubeConnected = false;
      youtubeMode = 'DISCONNECTED';
      pollError = 'Kein aktiver YouTube Live-Chat für diese Video-ID gefunden (Stream offline oder Chat deaktiviert).';
      return getStudioChatState();
    }

    youtubeInnertubeKey = apiKeyMatch[1];
    youtubeContinuation = contMatch[1];
    youtubeConnected = true;
    youtubeMode = 'PUBLIC_POLL';
    await pollYoutubeLiveChat();
    return getStudioChatState();
  } catch (err: any) {
    youtubeConnected = false;
    youtubeMode = 'DISCONNECTED';
    pollError = err?.message || 'YouTube Live-Chat Verbindung fehlgeschlagen.';
    return getStudioChatState();
  }
}

function ingestYoutubeMessage(id: string, author: string, text: string, ts?: number): void {
  if (!id || seenYoutubeMsgIds.has(id)) return;
  recordSeenYtId(id);
  const cleanMsg = cleanText(text, 360);
  if (!cleanMsg || containsBlockedTerm(cleanMsg)) return;
  const timestamp = ts && Number.isFinite(ts) ? ts : Date.now();
  pushChatMessage({
    id: `YT-${id.slice(-20)}`,
    source: 'YOUTUBE',
    author: cleanText(author, 40) || 'YouTube-Viewer',
    text: cleanMsg,
    timestamp,
    timeFormatted: formatHms(timestamp),
    isQuestion: detectIsQuestion(cleanMsg),
    status: 'NEW',
  });
}

export async function pollYoutubeLiveChat(oauthAccessToken?: string | null): Promise<void> {
  if (!youtubeConnected || !youtubeVideoId) return;
  lastPollAt = Date.now();

  const ytOAuthToken = (oauthAccessToken || getActiveProviderOAuthToken('youtube') || '').trim();
  const ytApiKey = (process.env.YOUTUBE_API_KEY || '').trim();
  if (youtubeMode === 'DATA_API' && youtubeActiveLiveChatId && (ytOAuthToken || ytApiKey)) {
    try {
      let url = `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${encodeURIComponent(
        youtubeActiveLiveChatId
      )}&part=snippet,authorDetails&maxResults=40`;
      if (!ytOAuthToken && ytApiKey) {
        url += `&key=${encodeURIComponent(ytApiKey)}`;
      }
      if (youtubeNextPageToken) {
        url += `&pageToken=${encodeURIComponent(youtubeNextPageToken)}`;
      }
      const res = await fetch(url, {
        headers: ytOAuthToken
          ? { Authorization: `Bearer ${ytOAuthToken}`, Accept: 'application/json' }
          : { Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        pollError = `YouTube Data API HTTP ${res.status}`;
        return;
      }
      const data: any = await res.json();
      if (data?.nextPageToken) youtubeNextPageToken = data.nextPageToken;
      for (const item of data?.items || []) {
        const msgId = String(item?.id || '');
        const author = String(item?.authorDetails?.displayName || 'YouTube');
        const msgText = String(item?.snippet?.displayMessage || '');
        const publishedMs = item?.snippet?.publishedAt ? Date.parse(item.snippet.publishedAt) : Date.now();
        ingestYoutubeMessage(msgId, author, msgText, publishedMs);
      }
      pollError = null;
      return;
    } catch (err: any) {
      pollError = err?.message || 'YouTube Data API Polling-Fehler';
      return;
    }
  }

  if (youtubeMode === 'PUBLIC_POLL' && youtubeInnertubeKey && youtubeContinuation) {
    try {
      const endpoint = `https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${encodeURIComponent(
        youtubeInnertubeKey
      )}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB',
              clientVersion: '2.20241101.01.00',
            },
          },
          continuation: youtubeContinuation,
        }),
      });
      if (!res.ok) {
        pollError = `YouTube Live-Chat HTTP ${res.status}`;
        return;
      }
      const data: any = await res.json();
      const chatCont = data?.continuationContents?.liveChatContinuation;
      const nextCont =
        chatCont?.continuations?.[0]?.invalidationContinuationData?.continuation ||
        chatCont?.continuations?.[0]?.timedContinuationData?.continuation;
      if (nextCont) youtubeContinuation = nextCont;

      for (const act of chatCont?.actions || []) {
        const renderer = act?.addChatItemAction?.item?.liveChatTextMessageRenderer;
        if (!renderer) continue;
        const msgId = String(renderer.id || '');
        const author = String(renderer.authorName?.simpleText || 'YouTube-Viewer');
        const runs = Array.isArray(renderer.message?.runs) ? renderer.message.runs : [];
        const text = runs.map((r: any) => r?.text || '').join('');
        ingestYoutubeMessage(msgId, author, text);
      }
      pollError = null;
    } catch (err: any) {
      pollError = err?.message || 'YouTube Chat Abruf fehlgeschlagen.';
    }
  }
}

export function getStudioChatState(): StudioLiveChatState {
  return {
    youtubeConnected,
    youtubeVideoId,
    youtubeTitle,
    youtubeMode,
    lastPollAt,
    pollError,
    autoAnswerQuestions,
    messages: [...chatMessages],
  };
}

interface AskedAssetCandidate {
  cacheKey: string;
  displayName: string;
  canonicalSymbol: string;
  assetClass: 'COMMODITY' | 'EQUITY' | 'INDEX' | 'FX' | 'CRYPTO';
  cryptoBase?: string;
  yahooSymbols?: string[];
  krakenPairs?: string[];
  searchQuery?: string;
}

interface ResolvedLiveQuote {
  symbol: string;
  displayName: string;
  assetClass: AskedAssetCandidate['assetClass'];
  price: number;
  changePct: number;
  currency: string;
  source: string;
}

const LIVE_QUOTE_CACHE_TTL_MS = 60_000;
const MAX_LIVE_QUOTE_CACHE = 80;
const LIVE_QUOTE_CACHE = new Map<string, { quote: ResolvedLiveQuote; expiresAt: number }>();

const SYMBOL_STOPWORDS = new Set([
  'VON', 'UND', 'DER', 'DIE', 'DAS', 'DEM', 'DEN', 'DES', 'EIN', 'EINE', 'EINEN', 'EINEM',
  'WAS', 'WIE', 'WO', 'WER', 'WANN', 'WARUM', 'WIESO', 'WELCHE', 'WELCHER', 'WELCHES',
  'MIT', 'BEI', 'FÜR', 'FUR', 'AUF', 'AUS', 'ZUM', 'ZUR', 'ZU', 'IN', 'IM', 'AM', 'AN',
  'IST', 'SIND', 'BIN', 'BIST', 'HAT', 'HABEN', 'KANN', 'SOLL', 'WIRD', 'NOCH', 'SCHON',
  'ON', 'AT', 'TO', 'SO', 'OR', 'ES', 'IS', 'NO', 'GO', 'UP', 'BY', 'DO', 'IF', 'OF',
  'AS', 'IT', 'THE', 'AND', 'FOR', 'YOU', 'ARE', 'CAN', 'NOW', 'ALL', 'NOT', 'TOP', 'LOW',
  'DIP', 'WHY', 'HOW', 'WHO', 'WHEN', 'WHAT', 'WITH', 'FROM', 'THIS', 'THAT', 'WILL',
  'PREIS', 'KURS', 'STAND', 'WERT', 'PRICE', 'QUOTE', 'COST', 'KOSTET', 'STEHT', 'LIEGT',
  'AKTUELL', 'GERADE', 'HEUTE', 'BITTE', 'MAL', 'DENN', 'ODER', 'ABER', 'WEIL',
  'LONG', 'SHORT', 'CHART', 'POC', 'ZONE', 'ZONEN', 'NEWS', 'AGENT', 'AGENTEN', 'MARKT',
  'MARKET', 'CRYPTO', 'KRYPTO', 'COIN', 'COINS', 'TOKEN', 'AKTIE', 'AKTIEN', 'AI', 'KI',
  'BUY', 'SELL', 'HOLD', 'HIGH', 'RISK', 'STOP', 'LOSS', 'ENTRY', 'EXIT', 'USD', 'USDT',
]);

interface AssetAliasSpec {
  pattern: RegExp;
  candidate: AskedAssetCandidate;
}

const ASSET_ALIAS_SPECS: AssetAliasSpec[] = [
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(goldpreis|gold|xauusd|xau)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:XAUUSD',
      displayName: 'Gold',
      canonicalSymbol: 'XAU/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['GC=F', 'XAUUSD=X'],
      krakenPairs: ['PAXGUSD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(silberpreis|silber|silver|xagusd|xag)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:XAGUSD',
      displayName: 'Silber',
      canonicalSymbol: 'XAG/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['SI=F', 'XAGUSD=X'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(brent)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:BRENT',
      displayName: 'Brent Rohöl',
      canonicalSymbol: 'BRENT/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['BZ=F'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(rohöl|rohoel|ölpreis|oelpreis|crude\s*oil|wti|oil|öl|oel)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:WTI',
      displayName: 'WTI Rohöl',
      canonicalSymbol: 'WTI/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['CL=F'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(erdgas|natural\s*gas|natgas)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:NATGAS',
      displayName: 'Erdgas',
      canonicalSymbol: 'NG/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['NG=F'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(kupfer|copper)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:COPPER',
      displayName: 'Kupfer',
      canonicalSymbol: 'HG/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['HG=F'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(platin|platinum)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:PLATINUM',
      displayName: 'Platin',
      canonicalSymbol: 'XPT/USD',
      assetClass: 'COMMODITY',
      yahooSymbols: ['PL=F'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(bitcoin|bitcoins|btc)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:BTC',
      displayName: 'Bitcoin',
      canonicalSymbol: 'BTC/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'BTC',
      krakenPairs: ['XBTUSD'],
      yahooSymbols: ['BTC-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(ethereum|ether|eth)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:ETH',
      displayName: 'Ethereum',
      canonicalSymbol: 'ETH/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'ETH',
      krakenPairs: ['ETHUSD'],
      yahooSymbols: ['ETH-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(solana|sol)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:SOL',
      displayName: 'Solana',
      canonicalSymbol: 'SOL/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'SOL',
      krakenPairs: ['SOLUSD'],
      yahooSymbols: ['SOL-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(ripple|xrp)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:XRP',
      displayName: 'XRP',
      canonicalSymbol: 'XRP/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'XRP',
      krakenPairs: ['XRPUSD'],
      yahooSymbols: ['XRP-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(dogecoin|doge)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:DOGE',
      displayName: 'Dogecoin',
      canonicalSymbol: 'DOGE/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'DOGE',
      krakenPairs: ['XDGUSD'],
      yahooSymbols: ['DOGE-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(cardano|ada)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:ADA',
      displayName: 'Cardano',
      canonicalSymbol: 'ADA/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'ADA',
      krakenPairs: ['ADAUSD'],
      yahooSymbols: ['ADA-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(avalanche|avax)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:AVAX',
      displayName: 'Avalanche',
      canonicalSymbol: 'AVAX/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'AVAX',
      krakenPairs: ['AVAXUSD'],
      yahooSymbols: ['AVAX-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(chainlink|link)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:LINK',
      displayName: 'Chainlink',
      canonicalSymbol: 'LINK/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'LINK',
      krakenPairs: ['LINKUSD'],
      yahooSymbols: ['LINK-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(binance\s*coin|bnb)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:BNB',
      displayName: 'BNB',
      canonicalSymbol: 'BNB/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'BNB',
      yahooSymbols: ['BNB-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(sui)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:SUI',
      displayName: 'Sui',
      canonicalSymbol: 'SUI/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'SUI',
      krakenPairs: ['SUIUSD'],
      yahooSymbols: ['SUI20947-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(toncoin)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:TON',
      displayName: 'Toncoin',
      canonicalSymbol: 'TON/USD',
      assetClass: 'CRYPTO',
      cryptoBase: 'TON',
      yahooSymbols: ['TON11419-USD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(nvidia|nvda)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:NVDA',
      displayName: 'NVIDIA',
      canonicalSymbol: 'NVDA',
      assetClass: 'EQUITY',
      yahooSymbols: ['NVDA'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(apple|aapl)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:AAPL',
      displayName: 'Apple',
      canonicalSymbol: 'AAPL',
      assetClass: 'EQUITY',
      yahooSymbols: ['AAPL'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(tesla|tsla)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:TSLA',
      displayName: 'Tesla',
      canonicalSymbol: 'TSLA',
      assetClass: 'EQUITY',
      yahooSymbols: ['TSLA'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(microsoft|msft)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:MSFT',
      displayName: 'Microsoft',
      canonicalSymbol: 'MSFT',
      assetClass: 'EQUITY',
      yahooSymbols: ['MSFT'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(amazon|amzn)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:AMZN',
      displayName: 'Amazon',
      canonicalSymbol: 'AMZN',
      assetClass: 'EQUITY',
      yahooSymbols: ['AMZN'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(alphabet|google|googl|goog)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:GOOGL',
      displayName: 'Alphabet',
      canonicalSymbol: 'GOOGL',
      assetClass: 'EQUITY',
      yahooSymbols: ['GOOGL'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(meta|facebook)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:META',
      displayName: 'Meta',
      canonicalSymbol: 'META',
      assetClass: 'EQUITY',
      yahooSymbols: ['META'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(amd)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:AMD',
      displayName: 'AMD',
      canonicalSymbol: 'AMD',
      assetClass: 'EQUITY',
      yahooSymbols: ['AMD'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(coinbase|coin)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:COIN',
      displayName: 'Coinbase',
      canonicalSymbol: 'COIN',
      assetClass: 'EQUITY',
      yahooSymbols: ['COIN'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(microstrategy|mstr)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:MSTR',
      displayName: 'Strategy (MSTR)',
      canonicalSymbol: 'MSTR',
      assetClass: 'EQUITY',
      yahooSymbols: ['MSTR'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(dax40|dax)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:DAX',
      displayName: 'DAX 40',
      canonicalSymbol: 'DAX',
      assetClass: 'INDEX',
      yahooSymbols: ['^GDAXI'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(s&p\s*500|sp500|spx|spy)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:SPX',
      displayName: 'S&P 500',
      canonicalSymbol: 'SPX',
      assetClass: 'INDEX',
      yahooSymbols: ['^GSPC', 'SPY'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(nasdaq\s*100|nasdaq|ndx|qqq)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:NDX',
      displayName: 'Nasdaq 100',
      canonicalSymbol: 'NDX',
      assetClass: 'INDEX',
      yahooSymbols: ['^NDX', 'QQQ'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(dow\s*jones|dji)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:DJI',
      displayName: 'Dow Jones',
      canonicalSymbol: 'DJI',
      assetClass: 'INDEX',
      yahooSymbols: ['^DJI'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(eur\/usd|eurusd|euro)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:EURUSD',
      displayName: 'EUR/USD',
      canonicalSymbol: 'EUR/USD',
      assetClass: 'FX',
      yahooSymbols: ['EURUSD=X'],
    },
  },
  {
    pattern: /(?:^|[^a-zA-Z0-9äöüÄÖÜß])(usd\/jpy|usdjpy)(?=$|[^a-zA-Z0-9äöüÄÖÜß])/i,
    candidate: {
      cacheKey: 'ALIAS:USDJPY',
      displayName: 'USD/JPY',
      canonicalSymbol: 'USD/JPY',
      assetClass: 'FX',
      yahooSymbols: ['JPY=X'],
    },
  },
];

function normalizeSymbolBase(sym: string): string {
  return sym
    .split('/')[0]
    .replace(/_?USDT\.?P?$/i, '')
    .replace(/USD$/i, '')
    .trim()
    .toUpperCase();
}

function extractAskedAssetFromQuestion(
  rawText: string,
  marketInput: StudioMarketSnapshotInput
): AskedAssetCandidate | null {
  for (const spec of ASSET_ALIAS_SPECS) {
    if (spec.pattern.test(rawText)) {
      return spec.candidate;
    }
  }

  // Explicit pair like BTC/USD, SOLUSDT.P, ON_USDT
  const explicitPair = rawText.match(
    /\b([A-Za-z0-9]{2,12})(?:\/(USD|USDT|EUR|USDC)|_?(USDT\.P|USDT))\b/i
  );
  if (explicitPair?.[1]) {
    const base = explicitPair[1].toUpperCase();
    const quote = (explicitPair[2] || explicitPair[3] || 'USD').toUpperCase();
    const canonical = quote.startsWith('USDT')
      ? quote.includes('.P')
        ? `${base}USDT.P`
        : `${base}/USDT`
      : `${base}/${quote}`;
    return {
      cacheKey: `PAIR:${canonical}`,
      displayName: canonical,
      canonicalSymbol: canonical,
      assetClass: 'CRYPTO',
      cryptoBase: base,
      krakenPairs: [`${base === 'BTC' ? 'XBT' : base}USD`],
      yahooSymbols: [`${base}-USD`],
    };
  }

  // Explicit cashtag like $NVDA, $ON, $PEPE
  const cashtag = rawText.match(/\$([A-Za-z][A-Za-z0-9.-]{1,10})\b/);
  if (cashtag?.[1]) {
    const ticker = cashtag[1].toUpperCase();
    return {
      cacheKey: `CASH:${ticker}`,
      displayName: ticker,
      canonicalSymbol: ticker,
      assetClass: 'CRYPTO',
      cryptoBase: ticker,
      krakenPairs: [`${ticker === 'BTC' ? 'XBT' : ticker}USD`],
      yahooSymbols: [ticker, `${ticker}-USD`],
    };
  }

  // Exact whole-word token matching (no substrings, no stopwords!)
  const tokens = (rawText.toUpperCase().match(/[A-Z0-9]+/g) || []).filter(
    (tok) => tok.length >= 2 && !SYMBOL_STOPWORDS.has(tok)
  );

  for (const tok of tokens) {
    const inLocal =
      (marketInput.screener.tickers || []).some((t) => normalizeSymbolBase(t.symbol) === tok) ||
      (marketInput.pionex.tickers || []).some(
        (p) => p.baseAsset.toUpperCase() === tok || normalizeSymbolBase(p.canonicalSymbol) === tok
      ) ||
      (marketInput.cmc.rankedAssets || []).some((a) => a.symbol.toUpperCase() === tok);

    if (inLocal) {
      return {
        cacheKey: `TOKEN:${tok}`,
        displayName: tok,
        canonicalSymbol: `${tok}/USD`,
        assetClass: 'CRYPTO',
        cryptoBase: tok,
        krakenPairs: [`${tok === 'BTC' ? 'XBT' : tok}USD`],
        yahooSymbols: [`${tok}-USD`],
      };
    }
  }

  // Natural-language quote pattern for unlisted company/commodity/ticker names (e.g., "preis von palantir ?")
  const namedQuery =
    rawText.match(
      /(?:preis|kurs|stand|wert|price|quote)\s+(?:von|zu|für|fuer|des|der|of|for)\s+(?:der\s+|die\s+|das\s+|dem\s+)?([a-zA-Z0-9äöüÄÖÜß^.=/-]{2,24})/i
    ) ||
    rawText.match(
      /(?:was\s+kostet|wie\s+(?:steht|ist|hoch\s+ist))\s+(?:ein[e]?\s+|der\s+|die\s+|das\s+)?([a-zA-Z0-9äöüÄÖÜß^.=/-]{2,24})/i
    );
  if (namedQuery?.[1]) {
    const rawTerm = namedQuery[1].trim();
    const upperTerm = rawTerm.toUpperCase();
    if (!SYMBOL_STOPWORDS.has(upperTerm)) {
      return {
        cacheKey: `SEARCH:${upperTerm}`,
        displayName: rawTerm,
        canonicalSymbol: upperTerm,
        assetClass: 'EQUITY',
        yahooSymbols: /^[A-Z0-9^.=/-]{1,8}$/.test(upperTerm) ? [upperTerm, `${upperTerm}-USD`] : undefined,
        krakenPairs: /^[A-Z0-9]{2,8}$/.test(upperTerm) ? [`${upperTerm}USD`] : undefined,
        searchQuery: rawTerm,
      };
    }
  }

  return null;
}

function setCachedQuote(key: string, quote: ResolvedLiveQuote): void {
  if (LIVE_QUOTE_CACHE.size >= MAX_LIVE_QUOTE_CACHE) {
    const oldestKey = LIVE_QUOTE_CACHE.keys().next().value;
    if (oldestKey) LIVE_QUOTE_CACHE.delete(oldestKey);
  }
  LIVE_QUOTE_CACHE.set(key, {
    quote,
    expiresAt: Date.now() + LIVE_QUOTE_CACHE_TTL_MS,
  });
}

async function fetchYahooChartQuote(
  yahooSymbol: string,
  fallbackName: string,
  canonicalSymbol: string,
  assetClass: AskedAssetCandidate['assetClass']
): Promise<ResolvedLiveQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      yahooSymbol
    )}?interval=1d&range=5d`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; OmegaNioStudio/1.0)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const meta = data?.chart?.result?.[0]?.meta;
    const price = Number(meta?.regularMarketPrice);
    if (!Number.isFinite(price) || price <= 0) return null;
    const prev = Number(meta?.chartPreviousClose ?? meta?.previousClose);
    const changePct =
      Number.isFinite(prev) && prev > 0 ? Number((((price - prev) / prev) * 100).toFixed(2)) : 0;
    const currency = typeof meta?.currency === 'string' && meta.currency ? meta.currency : 'USD';
    return {
      symbol: canonicalSymbol,
      displayName:
        fallbackName ||
        (typeof meta?.shortName === 'string' && meta.shortName ? meta.shortName : canonicalSymbol),
      assetClass,
      price,
      changePct,
      currency,
      source: `Yahoo Finance (${yahooSymbol})`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchYahooAndQuote(
  query: string,
  displayName: string
): Promise<ResolvedLiveQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(
      query
    )}&quotesCount=4&newsCount=0`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; OmegaNioStudio/1.0)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
    const hit = quotes.find(
      (q: any) =>
        typeof q?.symbol === 'string' &&
        q.symbol.length > 0 &&
        ['EQUITY', 'ETF', 'INDEX', 'FUTURE', 'CURRENCY', 'CRYPTOCURRENCY', 'COMMODITY'].includes(
          String(q?.quoteType || '').toUpperCase()
        )
    );
    if (!hit?.symbol) return null;
    const quoteType = String(hit.quoteType || '').toUpperCase();
    const assetClass: AskedAssetCandidate['assetClass'] =
      quoteType === 'CRYPTOCURRENCY'
        ? 'CRYPTO'
        : quoteType === 'INDEX'
          ? 'INDEX'
          : quoteType === 'CURRENCY'
            ? 'FX'
            : quoteType === 'FUTURE' || quoteType === 'COMMODITY'
              ? 'COMMODITY'
              : 'EQUITY';
    const label = String(hit.shortname || hit.longname || displayName || hit.symbol);
    return fetchYahooChartQuote(hit.symbol, label, hit.symbol, assetClass);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchKrakenPairQuote(
  pair: string,
  displayName: string,
  canonicalSymbol: string,
  assetClass: AskedAssetCandidate['assetClass']
): Promise<ResolvedLiveQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3200);
  try {
    const res = await fetch(
      `https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(pair)}`,
      {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    if (Array.isArray(data?.error) && data.error.length > 0) return null;
    const result = data?.result;
    if (!result || typeof result !== 'object') return null;
    const firstKey = Object.keys(result)[0];
    if (!firstKey) return null;
    const ticker = result[firstKey];
    const price = Number(ticker?.c?.[0]);
    const open = Number(ticker?.o);
    if (!Number.isFinite(price) || price <= 0) return null;
    const changePct =
      Number.isFinite(open) && open > 0 ? Number((((price - open) / open) * 100).toFixed(2)) : 0;
    return {
      symbol: canonicalSymbol,
      displayName,
      assetClass,
      price,
      changePct,
      currency: 'USD',
      source: pair === 'PAXGUSD' ? 'Kraken Spot (PAXG Proxy)' : `Kraken (${pair})`,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveLiveQuoteForTarget(
  candidate: AskedAssetCandidate,
  marketInput: StudioMarketSnapshotInput
): Promise<ResolvedLiveQuote | null> {
  const cached = LIVE_QUOTE_CACHE.get(candidate.cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.quote;
  }

  // 1. Check live local caches first when matching a crypto base or symbol
  if (candidate.cryptoBase) {
    const base = candidate.cryptoBase.toUpperCase();
    const scr = (marketInput.screener.tickers || []).find(
      (t) => normalizeSymbolBase(t.symbol) === base
    );
    if (scr && scr.price > 0) {
      const q: ResolvedLiveQuote = {
        symbol: scr.symbol,
        displayName: candidate.displayName,
        assetClass: 'CRYPTO',
        price: scr.price,
        changePct: Number((scr.change24hPct || 0).toFixed(2)),
        currency: 'USD',
        source: `${scr.provider || 'Screener'} · RVOL ${(scr.rvol || 1).toFixed(1)}x`,
      };
      setCachedQuote(candidate.cacheKey, q);
      return q;
    }

    const px = (marketInput.pionex.tickers || []).find(
      (p) => p.baseAsset.toUpperCase() === base || normalizeSymbolBase(p.canonicalSymbol) === base
    );
    if (px && px.price > 0) {
      const q: ResolvedLiveQuote = {
        symbol: px.canonicalSymbol,
        displayName: candidate.displayName,
        assetClass: 'CRYPTO',
        price: px.price,
        changePct: Number(px.change24hPct.toFixed(2)),
        currency: 'USD',
        source: `Pionex ${px.marketType}`,
      };
      setCachedQuote(candidate.cacheKey, q);
      return q;
    }

    const cmcAsset = (marketInput.cmc.rankedAssets || []).find(
      (a) => a.symbol.toUpperCase() === base
    );
    if (cmcAsset && cmcAsset.price > 0) {
      const q: ResolvedLiveQuote = {
        symbol: `${cmcAsset.symbol}/USD`,
        displayName: candidate.displayName || cmcAsset.name,
        assetClass: 'CRYPTO',
        price: cmcAsset.price,
        changePct: Number(cmcAsset.change24hPct.toFixed(2)),
        currency: 'USD',
        source: `CoinMarketCap #${cmcAsset.cmcRank}`,
      };
      setCachedQuote(candidate.cacheKey, q);
      return q;
    }
  }

  // 2. Live Yahoo Finance quote (commodities, equities, indices, FX, crypto)
  for (const ySym of candidate.yahooSymbols || []) {
    const yQuote = await fetchYahooChartQuote(
      ySym,
      candidate.displayName,
      candidate.canonicalSymbol,
      candidate.assetClass
    );
    if (yQuote) {
      setCachedQuote(candidate.cacheKey, yQuote);
      return yQuote;
    }
  }

  // 3. Live Kraken Spot Ticker fallback (also covers PAXGUSD as Gold spot proxy)
  for (const kPair of candidate.krakenPairs || []) {
    const kQuote = await fetchKrakenPairQuote(
      kPair,
      candidate.displayName,
      candidate.canonicalSymbol,
      candidate.assetClass
    );
    if (kQuote) {
      setCachedQuote(candidate.cacheKey, kQuote);
      return kQuote;
    }
  }

  // 4. Yahoo Finance free-text symbol search fallback (e.g. "Palantir" -> PLTR)
  if (candidate.searchQuery) {
    const searchQuote = await searchYahooAndQuote(candidate.searchQuery, candidate.displayName);
    if (searchQuote) {
      setCachedQuote(candidate.cacheKey, searchQuote);
      return searchQuote;
    }
  }

  return null;
}

function normalizeFocusMode(raw: unknown): StudioQaFocusMode {
  const upper = String(raw || '').toUpperCase();
  if (upper === 'CHART' || upper === 'AGENTS' || upper === 'NEWS') return upper;
  return 'AUTO';
}

export function classifyViewerQuestionIntent(rawText: string): StudioQaIntent {
  const lower = rawText.toLowerCase();
  if (
    /(poc|support|widerstand|resistance|zone|premium|discount|orderblock|ob\b|sell\s*zone|einstieg|entry|wo kaufen|level|marke|swing)/.test(
      lower
    )
  ) {
    return 'ENTRY_LEVELS';
  }
  if (
    /(stop|sl\b|tp\b|take\s*profit|risiko|risk|absichern|hebel|leverage|drawdown|liquidat)/.test(
      lower
    )
  ) {
    return 'RISK_MANAGEMENT';
  }
  if (
    /(agent|konvergenz|convergence|veto|skeptiker|strateg|trendfolger|mean.?reversion|news.?trader|team|votes?)/.test(
      lower
    )
  ) {
    return 'AGENT_CONSENSUS';
  }
  if (
    /(news|nachricht|macro|makro|fed|zins|etf|sec|headline|warum.*(steigt|fällt|pump|dump)|grund|catalyst|yahoo|msn)/.test(
      lower
    )
  ) {
    return 'NEWS_MACRO';
  }
  if (
    /(prognose|ausblick|forecast|richtung|bias|bullish|bearish|ziel|target|weiter|steigt|fällt|long|short)/.test(
      lower
    )
  ) {
    return 'TREND_FORECAST';
  }
  if (
    /(preis|kurs|stand|wert|kostet|wie\s+(?:hoch|steht)|price|quote)/.test(lower)
  ) {
    return 'PRICE_QUOTE';
  }
  return 'GENERAL';
}

export async function generateLiveChatQaReply(
  messageId: string,
  marketInput: StudioMarketSnapshotInput
): Promise<StudioChatMessage> {
  const target = chatMessages.find((m) => m.id === messageId);
  if (!target) {
    throw new Error('Chat-Nachricht nicht gefunden.');
  }
  if (target.status === 'ANSWERED' && target.answerText) {
    return target;
  }

  const focusMode = normalizeFocusMode(marketInput.focusMode);
  const detectedIntent = classifyViewerQuestionIntent(target.text);
  const { topMovers, keyHeadlines } = collectMoversAndHeadlines(marketInput);
  const latestReport = reportHistory[0] || null;
  const chartCtx = marketInput.chartContext || null;
  const agentDec = marketInput.agentDecision || null;
  const ai = getGeminiClient();

  const askedAsset = extractAskedAssetFromQuestion(target.text, marketInput);
  const resolvedQuote = askedAsset ? await resolveLiveQuoteForTarget(askedAsset, marketInput) : null;

  const chartBase = chartCtx ? normalizeSymbolBase(chartCtx.symbol) : '';
  const askedBase = askedAsset
    ? askedAsset.cryptoBase?.toUpperCase() || normalizeSymbolBase(askedAsset.canonicalSymbol)
    : '';
  const chartContextMatchesAskedAsset = Boolean(
    chartCtx &&
      (!askedAsset ||
        (askedAsset.assetClass === 'CRYPTO' && askedBase && chartBase && askedBase === chartBase))
  );
  const scopedChartCtx = chartContextMatchesAskedAsset ? chartCtx : null;

  const matchesExactSymbol = (sym: string, targetBase: string): boolean =>
    Boolean(targetBase) && normalizeSymbolBase(sym) === targetBase;

  let answerText = '';
  let answeredBy: 'gemini' | 'deterministic' = 'deterministic';

  const activeSym = scopedChartCtx?.symbol || marketInput.activeSymbol || 'BTC/USD';
  const fmtOptPx = (v?: number): string | undefined =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? formatPriceStr(v) : undefined;

  if (ai) {
    try {
      const debateSummaryPayload = agentDec
        ? {
            symbol: agentDec.symbol,
            headline: cleanText(agentDec.headline, 120),
            bullStrength: agentDec.bull.catalystStrength,
            bullDirection: agentDec.bull.suggestedDirection,
            bullThesis: agentDec.bull.thesis.slice(0, 2),
            bearRiskScore: agentDec.bear.riskScore,
            bearVeto: agentDec.bear.vetoRecommendation,
            bearCounter: agentDec.bear.counterThesis.slice(0, 2),
            judgeDecision: agentDec.judge.decision,
            judgeVenue: agentDec.judge.target_exchange,
            judgeConfidencePct: Math.round(agentDec.judge.confidence * 100),
            judgeReason: agentDec.judge.reasoning_summary,
            setup: agentDec.tradeSetup || undefined,
          }
        : undefined;

      const contextPayload = JSON.stringify({
        viewerName: target.author,
        viewerSource: target.source,
        viewerQuestion: target.text,
        detectedIntent,
        focusMode,
        askedAsset: askedAsset
          ? {
              displayName: askedAsset.displayName,
              canonicalSymbol: askedAsset.canonicalSymbol,
              assetClass: askedAsset.assetClass,
            }
          : undefined,
        resolvedLiveQuote: resolvedQuote
          ? {
              symbol: resolvedQuote.symbol,
              displayName: resolvedQuote.displayName,
              price: formatPriceStr(resolvedQuote.price),
              changePct: resolvedQuote.changePct,
              currency: resolvedQuote.currency,
              source: resolvedQuote.source,
            }
          : undefined,
        activeChart: scopedChartCtx
          ? {
              symbol: scopedChartCtx.symbol,
              timeframe: scopedChartCtx.timeframe,
              price: fmtOptPx(scopedChartCtx.price),
              changePct: Number(scopedChartCtx.changePct.toFixed(2)),
              pocLevel: fmtOptPx(scopedChartCtx.pocPrice),
              swingHigh: fmtOptPx(scopedChartCtx.swingHigh),
              swingLow: fmtOptPx(scopedChartCtx.swingLow),
              oneHourPremiumZone:
                scopedChartCtx.premiumLow && scopedChartCtx.premiumHigh
                  ? `${formatPriceStr(scopedChartCtx.premiumLow)} - ${formatPriceStr(scopedChartCtx.premiumHigh)}`
                  : undefined,
              oneHourDiscountZone:
                scopedChartCtx.discountLow && scopedChartCtx.discountHigh
                  ? `${formatPriceStr(scopedChartCtx.discountLow)} - ${formatPriceStr(scopedChartCtx.discountHigh)}`
                  : undefined,
              oneHourSellObZone:
                scopedChartCtx.sellObLow && scopedChartCtx.sellObHigh
                  ? `${formatPriceStr(scopedChartCtx.sellObLow)} - ${formatPriceStr(scopedChartCtx.sellObHigh)}`
                  : undefined,
            }
          : askedAsset
            ? { note: `Zuschauer fragt nach ${askedAsset.displayName} (separat vom offenen Chart ${chartCtx?.symbol || activeSym}).` }
            : { symbol: activeSym },
        newsDebateConsensus:
          debateSummaryPayload && (!askedAsset || normalizeSymbolBase(agentDec!.symbol) === askedBase)
            ? debateSummaryPayload
            : undefined,
        macroSentiment: {
          fearAndGreedIndex: marketInput.cmc.globalMetrics?.fearAndGreedIndex,
          fearAndGreedLabel: marketInput.cmc.globalMetrics?.fearAndGreedLabel,
          btcDominancePct: marketInput.cmc.globalMetrics?.btcDominancePct,
        },
        topMovers: topMovers.slice(0, 6),
        latestHeadlines: keyHeadlines.slice(0, 4),
        latest30mForecast: latestReport?.forecast30mSummary,
        topTradeIdeas: latestReport?.recommendations.slice(0, 3),
      });

      const focusInstruction =
        focusMode === 'CHART'
          ? 'GEWICHTUNG: Priorisiere eindeutig activeChart (nur wenn activeChart zum gefragten Asset passt; niemals Chart-POC eines anderen Assets übertragen).'
          : focusMode === 'AGENTS'
            ? 'GEWICHTUNG: Priorisiere eindeutig fiveAgentConsensus (5-Agenten Konvergenz %, Veto-Status, Setup & Einzelstimmen).'
            : focusMode === 'NEWS'
              ? 'GEWICHTUNG: Priorisiere eindeutig latestHeadlines, macroSentiment (Fear & Greed, BTC-Dominanz) und Katalysatoren.'
              : 'GEWICHTUNG (AUTO): Wenn resolvedLiveQuote vorhanden ist, nenne exakt diesen Kurs zuerst. Nutze activeChart NUR wenn es dasselbe Asset ist.';

      const systemInstruction = [
        'Du bist der freundliche Audio-Sprecher für Trader, die gerade nicht auf den Bildschirm schauen.',
        'Regeln:',
        '- Gehe KONKRET auf das tatsächlich gefragte Asset und die exakte Frage ein.',
        '- Nutze verständliche deutsche Asset-Namen (z. B. Bitcoin statt BTCUSDT) und klare Richtungshinweise (nach oben, nach unten, ruhig/abwarten) ohne unnötigen Fachjargon (kein RVOL, kein Z-Score, kein Fear & Greed, kein 1h Sell-OB).',
        '- Wenn der Zuschauer explizit nach einem Preis fragt und resolvedLiveQuote gesetzt ist, nenne den ungefähren Kurs und ob es steigt oder fällt.',
        '- Wenn askedAsset gesetzt ist, aber resolvedLiveQuote fehlt, sage ehrlich, dass für dieses Asset aktuell kein Live-Kurs verfügbar ist.',
        '- Sprich den Zuschauer kurz mit Namen an.',
        `- ${focusInstruction}`,
        '- Maximal 1 bis 2 klare, einfach verständliche Sätze auf Deutsch (max. 240 Zeichen).',
        '- Gib keine Gewinnversprechen und erwähne NIEMALS Paper-Books, Cash-Salden oder Backtest-Daten.',
        '- Kein Markdown, keine Emojis, keine Hashtags.',
      ].join('\n');

      const resp = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Frage-Intent: ${detectedIntent} | Fokus: ${focusMode}\nBeantworte die Zuschauerfrage direkt und präzise für On-Air:\n${contextPayload}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const candidate = sanitizeSpeakable(resp.text || '', 380);
      if (candidate && !containsBlockedTerm(candidate)) {
        answerText = candidate;
        answeredBy = 'gemini';
      }
    } catch {
      // fall back to intent-aware deterministic market-grounded answer below
    }
  }

  if (!answerText) {
    const qUpper = target.text.toUpperCase();
    const fg = marketInput.cmc.globalMetrics?.fearAndGreedIndex ?? 50;
    const fgLabel = marketInput.cmc.globalMetrics?.fearAndGreedLabel || 'NEUTRAL';

    const exactRec = askedBase
      ? latestReport?.recommendations.find((r) => matchesExactSymbol(r.symbol, askedBase))
      : undefined;

    const matchingHeadline =
      (askedBase
        ? keyHeadlines.find(
            (h) =>
              matchesExactSymbol(h.symbol, askedBase) ||
              h.title.toUpperCase().includes(askedAsset?.displayName.toUpperCase() || askedBase)
          )
        : undefined) ||
      keyHeadlines.find((h) => qUpper.includes(h.source.toUpperCase())) ||
      keyHeadlines[0];

    const chartLevelsSummary = scopedChartCtx
      ? [
          `${scopedChartCtx.symbol} (${scopedChartCtx.timeframe}) bei ${formatPriceStr(scopedChartCtx.price)}`,
          scopedChartCtx.pocPrice ? `POC ${formatPriceStr(scopedChartCtx.pocPrice)}` : '',
          scopedChartCtx.sellObLow && scopedChartCtx.sellObHigh
            ? `1h Sell-OB ${formatPriceStr(scopedChartCtx.sellObLow)}–${formatPriceStr(scopedChartCtx.sellObHigh)}`
            : scopedChartCtx.premiumLow && scopedChartCtx.premiumHigh
              ? `1h Premium ${formatPriceStr(scopedChartCtx.premiumLow)}–${formatPriceStr(scopedChartCtx.premiumHigh)}`
              : '',
          scopedChartCtx.swingLow ? `Swing-Low ${formatPriceStr(scopedChartCtx.swingLow)}` : '',
        ]
          .filter(Boolean)
          .join(', ')
      : '';

    const effectiveLens: StudioQaFocusMode =
      focusMode !== 'AUTO'
        ? focusMode
        : detectedIntent === 'AGENT_CONSENSUS'
          ? 'AGENTS'
          : detectedIntent === 'NEWS_MACRO'
            ? 'NEWS'
            : detectedIntent === 'ENTRY_LEVELS' || detectedIntent === 'RISK_MANAGEMENT'
              ? 'CHART'
              : 'AUTO';

    // Priority 1: Explicit named asset asked in question (e.g., "preis von gold ?", "wie steht nvidia?")
    if (askedAsset && !resolvedQuote) {
      answerText = sanitizeSpeakable(
        `${target.author}, für ${askedAsset.displayName} habe ich im Moment leider keinen Live-Kurs.`,
        260
      );
    } else if (
      effectiveLens === 'AGENTS' &&
      agentDec &&
      (!askedBase || normalizeSymbolBase(agentDec.symbol) === askedBase)
    ) {
      const spokenSym = toSpokenAssetName(agentDec.symbol);
      const dir: RemoteCueDirection =
        agentDec.judge.decision === 'EXECUTE_LONG'
          ? 'UP'
          : agentDec.judge.decision === 'EXECUTE_SHORT'
            ? 'DOWN'
            : 'FLAT';
      const dirText =
        dir === 'UP'
          ? `sieht es ${toSpokenVenuePhrase(agentDec.judge.target_exchange)} eher nach oben aus.`
          : dir === 'DOWN'
            ? `sieht es ${toSpokenVenuePhrase(agentDec.judge.target_exchange)} eher nach unten aus.`
            : 'ist aktuell noch kein klares Signal da, also lieber abwarten.';
      answerText = sanitizeSpeakable(`${target.author}, bei ${spokenSym} ${dirText}`, 260);
    } else if (
      resolvedQuote &&
      (!chartContextMatchesAskedAsset ||
        detectedIntent === 'PRICE_QUOTE' ||
        effectiveLens === 'AUTO')
    ) {
      const dirPhrase =
        resolvedQuote.changePct >= 0.4
          ? 'zieht aktuell nach oben'
          : resolvedQuote.changePct <= -0.4
            ? 'gibt aktuell nach unten nach'
            : 'läuft aktuell eher ruhig seitwärts';
      const venue = toSpokenVenuePhrase(resolvedQuote.source);
      answerText = sanitizeSpeakable(
        `${target.author}, ${resolvedQuote.displayName} liegt bei rund ${formatPriceStr(resolvedQuote.price)} und ${dirPhrase} ${venue}.`,
        260
      );
    } else if (effectiveLens === 'CHART' && scopedChartCtx) {
      const spokenSym = toSpokenAssetName(scopedChartCtx.symbol);
      const dir: RemoteCueDirection =
        scopedChartCtx.changePct >= 0.4 ? 'UP' : scopedChartCtx.changePct <= -0.4 ? 'DOWN' : 'FLAT';
      answerText = sanitizeSpeakable(
        `${target.author}, ${buildRemoteCueSentence({
          symbol: spokenSym,
          direction: dir,
          venueHint: 'KRAKEN',
          changePct: scopedChartCtx.changePct,
          windowLabel: 'auf 24-Stunden-Sicht',
        })}`,
        260
      );
    } else if (exactRec || latestReport?.recommendations[0]) {
      const rec = exactRec || latestReport!.recommendations[0];
      const dir: RemoteCueDirection = rec.direction === 'SHORT' ? 'DOWN' : 'UP';
      const mover = latestReport?.topMoversSummary?.find((m) => m.symbol === rec.symbol);
      answerText = sanitizeSpeakable(
        `${target.author}, ${buildRemoteCueSentence({
          symbol: rec.symbol,
          direction: dir,
          venueHint: rec.catalyst,
          changePct: mover?.changePct,
          windowLabel: 'auf 24-Stunden-Sicht',
        })}`,
        260
      );
    } else {
      answerText = sanitizeSpeakable(
        `${target.author}, aktuell ist noch keine ganz klare Richtung zu erkennen, lieber kurz abwarten.`,
        260
      );
    }
  }

  target.status = 'ANSWERED';
  target.answerText = answerText;
  target.answeredAt = Date.now();
  target.answeredBy = answeredBy;
  target.focusMode = focusMode;
  target.detectedIntent = detectedIntent;
  target.resolvedSymbol = resolvedQuote?.symbol || askedAsset?.canonicalSymbol;
  target.resolvedPrice = resolvedQuote?.price;

  return target;
}

export function pruneStudioBroadcastMemory(aggressive = false): number {
  let removed = 0;
  if (aggressive && reportHistory.length > 4) {
    removed += reportHistory.length - 4;
    reportHistory.length = 4;
  }
  const chatCap = aggressive ? 40 : MAX_CHAT_MESSAGES;
  if (chatMessages.length > chatCap) {
    removed += chatMessages.length - chatCap;
    chatMessages.splice(0, chatMessages.length - chatCap);
  }
  const ytCap = aggressive ? 150 : MAX_SEEN_YT_IDS;
  while (seenYoutubeMsgIds.size > ytCap) {
    const oldest = seenYoutubeMsgIds.values().next().value;
    if (!oldest) break;
    seenYoutubeMsgIds.delete(oldest);
    removed++;
  }
  const now = Date.now();
  for (const [k, entry] of LIVE_QUOTE_CACHE.entries()) {
    if (aggressive || entry.expiresAt <= now) {
      LIVE_QUOTE_CACHE.delete(k);
      removed++;
    }
  }
  return removed;
}
