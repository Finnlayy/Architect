import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  AgentBearOutput,
  AgentBullOutput,
  AgentJudgeOutput,
  AgentLessonRule,
  CmcIntelligencePayload,
  DualLoopTradeSetup,
  DualLoopTrigger,
  FinanceNewsPayload,
  LeadLagPairSnapshot,
  MissedOpportunityAudit,
  NewsDebateDecision,
  PionexUniversePayload,
  ScreenerScheduleStatus,
} from '../types/terminal';
import {
  getDualLoopConfig,
  getLessonsMemory,
  getMultiAgentDualLoopState,
  recordMissedOpportunityAudit,
  recordNewsDebateDecision,
  saveLessonRule,
} from './multiAgentStore';
import {
  getSnapshotForSymbol,
  MissedOpportunityEventInput,
} from './ccxtLeadLagWatcher';
import { evaluateDecisionJudge } from './decisionJudgeEngine';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const LOOP1_STAGE_TIMEOUT_MS = 1450;
const HINDSIGHT_TIMEOUT_MS = 4500;

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';
let inflightDebate: Promise<NewsDebateDecision> | null = null;
let debateQuotaBlockedUntilMs = 0;

function isRateLimitError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '');
  return /429|RESOURCE_EXHAUSTED|quota|rate.?limit|rate.?exceeded|too many requests/i.test(msg);
}

function recordDebateError(err: unknown): void {
  if (isRateLimitError(err)) {
    debateQuotaBlockedUntilMs = Date.now() + 10 * 60_000;
  }
}

export function isDebateQuotaBlocked(): boolean {
  return Date.now() < debateQuotaBlockedUntilMs;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedAiClient;
}

function cleanText(raw: unknown, maxLen = 180): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[*#_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function limitWords(raw: string, maxWords: number): string {
  const words = cleanText(raw, 220).split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return words.slice(0, maxWords).join(' ');
}

function formatHms(ts: number): string {
  return new Date(ts).toLocaleTimeString('de-DE', { hour12: false });
}

function formatPriceStr(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0.00';
  if (price >= 1000) {
    return `$${price.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  }
  if (price >= 10) return `$${price.toFixed(2)}`;
  if (price >= 0.1) return `$${price.toFixed(4)}`;
  return `$${price.toFixed(6)}`;
}

export interface RunNewsDebateInput {
  activeSymbol: string;
  headline?: string;
  newsSource?: string;
  newsTimestamp?: number;
  trigger: DualLoopTrigger;
  screener: ScreenerScheduleStatus | null;
  cmc: CmcIntelligencePayload;
  pionex: PionexUniversePayload;
  news: FinanceNewsPayload;
  livePriceGetter: (symbol: string) => number;
}

interface CompactDebateContext {
  symbol: string;
  baseAsset: string;
  headline: string;
  newsSource: string;
  newsAgeSec: number;
  price: number;
  volumeDelta5mPct: number;
  change24hPct: number;
  pionexSpreadBps: number;
  pionexDepthUsd: number;
  ccxtLeadVenue: LeadLagPairSnapshot['leadVenue'] | 'NONE';
  ccxtSpreadBps: number;
  lagSec: number;
  roundTripCostPct: number;
  lessons: AgentLessonRule[];
}

function buildCompactDebateContext(input: RunNewsDebateInput): CompactDebateContext {
  const now = Date.now();
  const sym = (input.activeSymbol || 'BTC/USD').toUpperCase().trim();
  const baseAsset = sym.split('/')[0].replace(/\.P$/, '').replace(/USDT.*$/, '');

  const screenerTicker =
    input.screener?.tickers?.find((t) => t.symbol.toUpperCase() === sym) ||
    input.screener?.tickers?.find((t) => t.symbol.toUpperCase().startsWith(`${baseAsset}/`)) ||
    null;

  const isNonCryptoProvider =
    screenerTicker?.provider === 'ALPACA' || screenerTicker?.provider === 'ALPHAVANTAGE';
  const isKnownNonCryptoSymbol =
    /^(AAPL|NVDA|MSFT|TSLA|AMZN|GOOGL|META|SPY|QQQ|EUR\/USD|GBP\/USD|USD\/JPY|XAU\/USD|XAG\/USD)$/.test(
      sym
    );
  const allowCryptoVenues = !isNonCryptoProvider && !isKnownNonCryptoSymbol;

  const pionexMatch = allowCryptoVenues
    ? input.pionex.tickers.find(
        (t) => t.baseAsset === baseAsset && t.marketType === 'SPOT'
      ) ||
      input.pionex.tickers.find((t) => t.baseAsset === baseAsset) ||
      null
    : null;

  const lagSnap = allowCryptoVenues ? getSnapshotForSymbol(sym) : null;

  const matchingNews =
    input.news.items.find(
      (n) =>
        n.symbol.toUpperCase().includes(baseAsset) ||
        n.title.toUpperCase().includes(baseAsset)
    ) || input.news.items[0];

  const headline = cleanText(
    input.headline ||
      matchingNews?.title ||
      input.cmc.signals?.[0]?.headline ||
      `${sym} Live-Impuls im Multi-Venue Monitor`,
    220
  );
  const newsSource = cleanText(
    input.newsSource ||
      matchingNews?.sourceLabel ||
      input.cmc.signals?.[0]?.source ||
      'Chronicle Feed',
    40
  );
  const newsTs =
    input.newsTimestamp ||
    (input.headline ? now - 5_000 : matchingNews?.publishedAt || now - 30_000);
  const newsAgeSec = Math.max(1, Math.round((now - newsTs) / 1000));

  const liveGetterPrice = input.livePriceGetter(sym);
  const screenerPrice =
    screenerTicker && Number.isFinite(screenerTicker.price) && screenerTicker.price > 0
      ? screenerTicker.price
      : 0;
  const authoritativePrice = screenerPrice > 0 ? screenerPrice : liveGetterPrice;

  const venueCandidate =
    (lagSnap?.pionexPrice && lagSnap.pionexPrice > 0 ? lagSnap.pionexPrice : 0) ||
    (pionexMatch?.price && pionexMatch.price > 0 ? pionexMatch.price : 0);

  const venuePlausible =
    venueCandidate > 0 &&
    Number.isFinite(venueCandidate) &&
    (authoritativePrice <= 0 ||
      authoritativePrice === 100.0 ||
      Math.abs(venueCandidate - authoritativePrice) / authoritativePrice <= 0.25);

  const price = venuePlausible ? venueCandidate : authoritativePrice;

  const change24hPct = Number(
    (screenerTicker?.change24hPct ?? pionexMatch?.change24hPct ?? 0).toFixed(2)
  );
  const rvol = Number((screenerTicker?.rvol ?? pionexMatch?.rvolScore ?? 1.0).toFixed(2));
  const volumeDelta5mPct = Number(
    (
      lagSnap?.leadVenueMoveWindowPct ??
      (rvol > 1 ? (rvol - 1) * 45 : change24hPct * 0.25)
    ).toFixed(2)
  );

  const cfg = getDualLoopConfig();
  const allLessons = getLessonsMemory();
  const matchedLessons = allLessons
    .filter((l) => !l.symbolFilter || l.symbolFilter.toUpperCase() === baseAsset)
    .slice(0, 4);

  return {
    symbol: sym,
    baseAsset,
    headline,
    newsSource,
    newsAgeSec,
    price,
    volumeDelta5mPct,
    change24hPct,
    pionexSpreadBps: lagSnap?.pionexSpreadBps ?? 4.0,
    pionexDepthUsd: lagSnap?.pionexDepthUsd ?? 50_000,
    ccxtLeadVenue: lagSnap?.leadVenue || 'NONE',
    ccxtSpreadBps: lagSnap?.spreadBps ?? 0,
    lagSec: lagSnap?.lagSec ?? 0,
    roundTripCostPct: Number((2 * cfg.pionexTakerFeePct + cfg.slippageEstPct).toFixed(3)),
    lessons: matchedLessons,
  };
}

function deterministicBullFallback(ctx: CompactDebateContext, latencyMs: number): AgentBullOutput {
  const bullWords = /etf|approval|inflow|surge|rally|listing|breakout|beat|adoption|record|upgrade|bull/i.test(
    ctx.headline
  );
  const bearMove = ctx.volumeDelta5mPct < -0.25 || ctx.change24hPct < -2.5;
  const dir: 'LONG' | 'SHORT' = bearMove && !bullWords ? 'SHORT' : 'LONG';
  const lagEdge = Math.abs(ctx.ccxtSpreadBps) >= 12;
  const strength = Math.max(
    3,
    Math.min(
      9,
      Math.round(
        4 +
          (bullWords ? 2 : 0) +
          (lagEdge ? 2 : 0) +
          (ctx.newsAgeSec <= 180 ? 1 : 0)
      )
    )
  );

  return {
    thesis: [
      `THESIS: ${ctx.newsSource}-Katalysator zu ${ctx.symbol} (Alter ${ctx.newsAgeSec}s) trifft auf ${ctx.volumeDelta5mPct >= 0 ? '+' : ''}${ctx.volumeDelta5mPct}% Kurzfrist-Impuls.`,
      lagEdge
        ? `CCXT Lead (${String(ctx.ccxtLeadVenue).toUpperCase()}) zeigt ${ctx.ccxtSpreadBps.toFixed(1)} bps Vorlauf vor Pionex.`
        : `Pionex Tiefe $${ctx.pionexDepthUsd.toLocaleString('en-US')} bei ${ctx.pionexSpreadBps.toFixed(1)} bps Spread erlaubt sofortige Execution.`,
    ],
    catalystStrength: strength,
    suggestedDirection: dir,
    latencyMs,
    generatedBy: 'deterministic',
  };
}

function deterministicBearFallback(ctx: CompactDebateContext, latencyMs: number): AgentBearOutput {
  const alreadyPricedIn = Math.abs(ctx.change24hPct) >= 5.5 || ctx.newsAgeSec > 900;
  const highFriction = ctx.pionexSpreadBps > 12 || ctx.pionexDepthUsd < 15_000;
  const feeTrap = Math.abs(ctx.ccxtSpreadBps) / 100 < ctx.roundTripCostPct && Math.abs(ctx.volumeDelta5mPct) < 0.25;
  const riskScore = Math.max(
    3,
    Math.min(10, 4 + (alreadyPricedIn ? 3 : 0) + (highFriction ? 2 : 0) + (feeTrap ? 2 : 0))
  );

  return {
    counterThesis: [
      alreadyPricedIn
        ? `Bereits eingepreist / Exit Liquidity: ${ctx.symbol} hat bereits ${ctx.change24hPct.toFixed(2)}% (24h) bzw. News-Alter ${ctx.newsAgeSec}s.`
        : `Sell-the-News-Risiko: Headline "${ctx.headline.slice(0, 65)}" liefert noch keine unbestrittene Follow-Through-Liquidität.`,
      `Kostenbarriere: ${ctx.roundTripCostPct.toFixed(2)}% Round-Trip (2x Taker + Slippage) bei ${ctx.pionexSpreadBps.toFixed(1)} bps Pionex-Spread.`,
    ],
    riskScore,
    vetoRecommendation: riskScore >= 7,
    latencyMs,
    generatedBy: 'deterministic',
  };
}

// Agent_Judge now runs exclusively via Gemini Decisions API (`gemini-decision-2`) in decisionJudgeEngine.ts.

async function runAgentBull(ctx: CompactDebateContext): Promise<AgentBullOutput> {
  const started = Date.now();
  const ai = getGeminiClient();
  if (!ai || isDebateQuotaBlocked()) {
    return deterministicBullFallback(ctx, Date.now() - started);
  }

  const systemInstruction = [
    'Du bist Agent_Bull — ein aggressiver, aber datengetriebener Momentum-Trader.',
    'Deine EINZIGE Aufgabe ist es, das stärkste mögliche Argument für einen SOFORTIGEN EINSTIEG (LONG oder SHORT in Richtung des News-Impulses) zu formulieren.',
    'REGELN:',
    '1. Ignoriere allgemeine Markt-Unsicherheiten; konzentriere dich nur auf den asymmetrischen Vorteil dieser spezifischen Nachricht.',
    '2. Prüfe, ob die Nachricht noch NICHT eingepreist ist (Vergleich News-Alter vs. aktuelle Preisbewegung & CCXT-vs-Pionex Lag).',
    '3. Antworte extrem prägnant in maximal 3 kurzen deutschen Stichpunkten (Feld thesis). Kein Smalltalk.',
  ].join('\n');

  const prompt = JSON.stringify({
    symbol: ctx.symbol,
    headline: ctx.headline,
    source: ctx.newsSource,
    newsAgeSec: ctx.newsAgeSec,
    price: ctx.price,
    volumeDelta5mPct: ctx.volumeDelta5mPct,
    change24hPct: ctx.change24hPct,
    pionexSpreadBps: ctx.pionexSpreadBps,
    ccxtLeadVenue: ctx.ccxtLeadVenue,
    ccxtSpreadBps: ctx.ccxtSpreadBps,
    lagSec: ctx.lagSec,
    lessonsLearned: ctx.lessons.map((l) => ({ id: l.id, rule: l.ruleText })).slice(0, 3),
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const call = ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Analysiere sofort als Bullish Catalyst:\n${prompt}`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            thesis: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            catalystStrength: { type: Type.INTEGER },
            suggestedDirection: { type: Type.STRING },
          },
          required: ['thesis', 'catalystStrength', 'suggestedDirection'],
        },
      },
    });
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error('Bull timeout')), LOOP1_STAGE_TIMEOUT_MS);
    });
    const resp = await Promise.race([call, timeout]);
    const parsed = JSON.parse((resp.text ?? '{}').trim());
    const rawBullets: string[] = Array.isArray(parsed.thesis)
      ? parsed.thesis.map((b: unknown) => cleanText(b, 150)).filter(Boolean).slice(0, 3)
      : [];
    const strength = Math.max(
      1,
      Math.min(10, Math.round(Number(parsed.catalystStrength) || 5))
    );
    const dir: 'LONG' | 'SHORT' =
      String(parsed.suggestedDirection || '').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';

    return {
      thesis: rawBullets.length > 0 ? rawBullets : deterministicBullFallback(ctx, 0).thesis,
      catalystStrength: strength,
      suggestedDirection: dir,
      latencyMs: Date.now() - started,
      generatedBy: 'gemini',
    };
  } catch (err) {
    recordDebateError(err);
    return deterministicBullFallback(ctx, Date.now() - started);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runAgentBear(ctx: CompactDebateContext): Promise<AgentBearOutput> {
  const started = Date.now();
  const ai = getGeminiClient();
  if (!ai || isDebateQuotaBlocked()) {
    return deterministicBearFallback(ctx, Date.now() - started);
  }

  const systemInstruction = [
    'Du bist Agent_Bear — ein zynischer, risikoaverser Quantitative Risk Analyst.',
    'Deine EINZIGE Aufgabe ist es, den Trade zu verhindern und Agent_Bull zu widerlegen. Suche nach Gründen, warum ein Einstieg jetzt Geld verbrennt.',
    'REGELN:',
    '1. Prüfe auf "Sell the News"-Muster, Fake-News, veraltete Informationen (newsAgeSec) oder zu hohe Spreads/Slippage/Gebühren.',
    '2. Wenn der Preis bereits stark gelaufen ist, argumentiere zwingend mit "Bereits eingepreist / Exit Liquidity".',
    '3. Antworte extrem prägnant in maximal 3 kurzen deutschen Stichpunkten (Feld counterThesis). Kein Smalltalk.',
  ].join('\n');

  const prompt = JSON.stringify({
    symbol: ctx.symbol,
    headline: ctx.headline,
    source: ctx.newsSource,
    newsAgeSec: ctx.newsAgeSec,
    price: ctx.price,
    volumeDelta5mPct: ctx.volumeDelta5mPct,
    change24hPct: ctx.change24hPct,
    pionexSpreadBps: ctx.pionexSpreadBps,
    pionexDepthUsd: ctx.pionexDepthUsd,
    roundTripCostPct: ctx.roundTripCostPct,
    ccxtSpreadBps: ctx.ccxtSpreadBps,
    lessonsLearned: ctx.lessons.map((l) => ({ id: l.id, rule: l.ruleText })).slice(0, 3),
  });

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const call = ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Finde alle Fallen als Bearish Skeptic:\n${prompt}`,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            counterThesis: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            riskScore: { type: Type.INTEGER },
            vetoRecommendation: { type: Type.BOOLEAN },
          },
          required: ['counterThesis', 'riskScore', 'vetoRecommendation'],
        },
      },
    });
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error('Bear timeout')), LOOP1_STAGE_TIMEOUT_MS);
    });
    const resp = await Promise.race([call, timeout]);
    const parsed = JSON.parse((resp.text ?? '{}').trim());
    const rawBullets: string[] = Array.isArray(parsed.counterThesis)
      ? parsed.counterThesis.map((b: unknown) => cleanText(b, 150)).filter(Boolean).slice(0, 3)
      : [];
    const riskScore = Math.max(1, Math.min(10, Math.round(Number(parsed.riskScore) || 6)));
    const veto = Boolean(parsed.vetoRecommendation);

    return {
      counterThesis:
        rawBullets.length > 0 ? rawBullets : deterministicBearFallback(ctx, 0).counterThesis,
      riskScore,
      vetoRecommendation: veto,
      latencyMs: Date.now() - started,
      generatedBy: 'gemini',
    };
  } catch (err) {
    recordDebateError(err);
    return deterministicBearFallback(ctx, Date.now() - started);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runAgentJudge(
  ctx: CompactDebateContext,
  bull: AgentBullOutput,
  bear: AgentBearOutput
): Promise<AgentJudgeOutput> {
  return evaluateDecisionJudge({
    market: {
      symbol: ctx.symbol,
      price: ctx.price,
      volumeDelta5mPct: ctx.volumeDelta5mPct,
      change24hPct: ctx.change24hPct,
      pionexSpreadBps: ctx.pionexSpreadBps,
      pionexDepthUsd: ctx.pionexDepthUsd,
      ccxtLeadVenue: ctx.ccxtLeadVenue,
      ccxtSpreadBps: ctx.ccxtSpreadBps,
      lagSec: ctx.lagSec,
      roundTripCostPct: ctx.roundTripCostPct,
      headline: ctx.headline,
      newsSource: ctx.newsSource,
      newsAgeSec: ctx.newsAgeSec,
    },
    bull,
    bear,
    lessons: ctx.lessons,
  });
}

export function buildTradeSetupForDirection(
  symbol: string,
  direction: 'LONG' | 'SHORT',
  price: number,
  confidence: number,
  volFactorPct = 0.9
): DualLoopTradeSetup | null {
  if (!Number.isFinite(price) || price <= 0) return null;
  const cfg = getDualLoopConfig();
  const stopPct = Math.min(0.025, Math.max(0.006, volFactorPct / 100));
  const slDist = price * stopPct;
  const rr = confidence >= 0.82 ? 2.4 : 2.0;
  const tpDist = slDist * rr;
  const sl = direction === 'LONG' ? Math.max(0.000001, price - slDist) : price + slDist;
  const tp = direction === 'LONG' ? price + tpDist : Math.max(0.000001, price - tpDist);
  const decimals = price >= 1000 ? 0 : price >= 10 ? 2 : price >= 0.1 ? 4 : 6;
  const cleanEntry = Number(price.toFixed(decimals));
  const cleanSl = Number(sl.toFixed(decimals));
  const cleanTp = Number(tp.toFixed(decimals));

  return {
    symbol,
    direction,
    entryPrice: cleanEntry,
    stopLoss: cleanSl,
    takeProfit: cleanTp,
    entryStr: formatPriceStr(cleanEntry),
    stopLossStr: formatPriceStr(cleanSl),
    takeProfitStr: formatPriceStr(cleanTp),
    riskRewardRatio: rr,
    riskRewardStr: `1 : ${rr.toFixed(1)}`,
    suggestedSizePct: Math.min(
      cfg.maxRiskPctPerTrade,
      confidence >= 0.85 ? cfg.maxRiskPctPerTrade : Math.max(1, Number((cfg.maxRiskPctPerTrade * 0.75).toFixed(1)))
    ),
  };
}

const AUTO_DEBATE_DEDUPE_WINDOW_MS = 15 * 60 * 1000;

function normalizeDebateSignature(
  symbol: string,
  headline: string,
  maskNumericJitter: boolean
): string {
  const sym = (symbol || 'BTC/USD').toUpperCase().trim();
  let text = (headline || '').toLowerCase();
  if (maskNumericJitter) {
    text = text.replace(/[$€£+-]?\d+(?:[.,]\d+)?%?/g, '#');
  }
  const clean = text
    .replace(/[^a-z0-9äöüß#/ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return `${sym}::${clean}`;
}

export async function runLoop1NewsDebate(
  input: RunNewsDebateInput
): Promise<NewsDebateDecision> {
  if (inflightDebate) return inflightDebate;

  inflightDebate = (async () => {
    const started = Date.now();
    const ctx = buildCompactDebateContext(input);

    if (input.trigger !== 'MANUAL') {
      const maskJitter = input.trigger === 'RVOL_SPIKE' || input.trigger === 'TELEPROMPTER';
      const targetSig = normalizeDebateSignature(ctx.symbol, ctx.headline, maskJitter);
      const recentMatch = getMultiAgentDualLoopState().debateHistory.find((existing) => {
        if (Date.now() - existing.timestamp > AUTO_DEBATE_DEDUPE_WINDOW_MS) return false;
        const existingSig = normalizeDebateSignature(
          existing.symbol,
          existing.headline,
          maskJitter || existing.trigger === 'RVOL_SPIKE' || existing.trigger === 'TELEPROMPTER'
        );
        return existingSig === targetSig;
      });
      if (recentMatch) {
        return recentMatch;
      }
    }

    // Stage 1: Strict parallel execution (Bull vs Bear, zero sycophancy, 1 round)
    const [bull, bear] = await Promise.all([runAgentBull(ctx), runAgentBear(ctx)]);

    // Stage 2: Execution Judge reads both + Lessons Learned + Lead-Lag stats
    const judge = await runAgentJudge(ctx, bull, bear);
    const totalLatencyMs = Date.now() - started;

    const appliedLesson =
      (judge.applied_lesson_id
        ? getLessonsMemory().find((l) => l.id === judge.applied_lesson_id)
        : null) || null;

    const tradeSetup =
      judge.decision === 'NO_TRADE'
        ? null
        : buildTradeSetupForDirection(
            ctx.symbol,
            judge.decision === 'EXECUTE_LONG' ? 'LONG' : 'SHORT',
            ctx.price,
            judge.confidence,
            Math.max(0.7, Math.abs(ctx.volumeDelta5mPct))
          );

    const now = Date.now();
    const spokenSummary =
      judge.decision === 'NO_TRADE'
        ? `News-Debatte zu ${ctx.symbol}: Bulle sieht Katalysator ${bull.catalystStrength} von 10, Bär meldet Risiko ${bear.riskScore} von 10. Richter entscheidet NO TRADE — ${judge.reasoning_summary}.`
        : `News-Debatte zu ${ctx.symbol}: Richter gibt ${judge.decision === 'EXECUTE_LONG' ? 'LONG' : 'SHORT'} auf ${judge.target_exchange} mit ${Math.round(judge.confidence * 100)} Prozent Konfidenz frei. ${judge.reasoning_summary}.`;

    const decision: NewsDebateDecision = {
      id: `ND-${now}`,
      timestamp: now,
      timeFormatted: formatHms(now),
      trigger: input.trigger,
      symbol: ctx.symbol,
      headline: ctx.headline,
      newsSource: ctx.newsSource,
      newsAgeSec: ctx.newsAgeSec,
      marketSnapshot: {
        price: ctx.price,
        volumeDelta5mPct: ctx.volumeDelta5mPct,
        pionexSpreadBps: ctx.pionexSpreadBps,
        pionexDepthUsd: ctx.pionexDepthUsd,
        ccxtLeadVenue: ctx.ccxtLeadVenue,
        ccxtSpreadBps: ctx.ccxtSpreadBps,
        lagSec: ctx.lagSec,
      },
      bull,
      bear,
      judge,
      totalLatencyMs,
      appliedLesson,
      tradeSetup,
      spokenSummary,
    };

    recordNewsDebateDecision(decision);
    return decision;
  })();

  try {
    return await inflightDebate;
  } finally {
    inflightDebate = null;
  }
}

export async function runLoop2HindsightAudit(
  ev: MissedOpportunityEventInput,
  parallelNewsHeadlines: string[] = []
): Promise<MissedOpportunityAudit> {
  const started = Date.now();
  const now = Date.now();
  const newsContext =
    parallelNewsHeadlines.length > 0
      ? parallelNewsHeadlines.slice(0, 2).join(' | ')
      : 'Keine parallele Eilmeldung im 5m-Fenster erkannt';

  // Deterministic fee-adjusted net edge calculation (ground truth)
  const rawMoveAdvantagePct = Math.max(
    Math.abs(ev.spreadBps) / 100,
    Math.abs(ev.ccxtSpikePct) - Math.abs(ev.pionexFollowPct)
  );
  const totalCostPct = ev.takerFeeRoundTripPct + ev.slippageEstPct;
  const deterministicNetEdge = Number((rawMoveAdvantagePct - totalCostPct).toFixed(3));
  const deterministicProfitable = deterministicNetEdge >= 0.08 && ev.depthUsd >= 12_000;

  let wasProfitable = deterministicProfitable;
  let netEdgePercent = deterministicNetEdge;
  let rootCause = deterministicProfitable
    ? `News-Debatte zu langsam für ${ev.lagSec}s Pionex-Nachlauf nach ${ev.ccxtVenue.toUpperCase()}-Spike.`
    : `Gebühren- & Slippage-Falle (${totalCostPct.toFixed(2)}% Kosten > ${rawMoveAdvantagePct.toFixed(2)}% Brutto-Vorsprung).`;
  let newRuleText = deterministicProfitable
    ? `Wenn ${ev.baseAsset} auf ${ev.ccxtVenue.toUpperCase()} innerhalb von ${ev.ccxtWindowSec}s um >${Math.max(0.25, Math.abs(ev.ccxtSpikePct) * 0.8).toFixed(2)}% springt und Pionex <${Math.max(0.1, Math.abs(ev.pionexFollowPct) + 0.05).toFixed(2)}% folgt, prüfe Fast-Track auf Pionex.`
    : `Kein Lead-Lag Fast-Track für ${ev.baseAsset} unter ${Math.max(0.45, totalCostPct + 0.15).toFixed(2)}% CCXT-Impuls — sonst fressen Gebühren die Marge auf.`;
  let bypassRecommended = deterministicProfitable;
  let ruleTitle = deterministicProfitable
    ? `${ev.baseAsset} ${ev.ccxtVenue.toUpperCase()}→Pionex Lead-Lag`
    : `${ev.baseAsset} Fee-Guard Schwelle`;
  let minCcxtMovePct = Math.max(0.2, Number((Math.abs(ev.ccxtSpikePct) * 0.85).toFixed(2)));
  let windowSec = ev.ccxtWindowSec;
  let maxPionexLagPct = Math.max(0.08, Number((Math.abs(ev.pionexFollowPct) + 0.06).toFixed(2)));
  let minNetEdgePct = Math.max(0.08, Number(Math.max(0.1, deterministicNetEdge * 0.7).toFixed(2)));
  let direction: 'LONG' | 'SHORT' | 'BOTH' = ev.ccxtSpikePct >= 0 ? 'LONG' : 'SHORT';
  let preferredVenue: 'PIONEX' | 'CCXT' = 'PIONEX';
  let generatedBy: 'gemini' | 'deterministic' = 'deterministic';

  const ai = getGeminiClient();
  if (ai && !isDebateQuotaBlocked()) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const systemInstruction = [
        'Du bist Agent_Hindsight — ein gnadenlos objektiver Quantitative Post-Mortem Analyst.',
        'Prüfe ein verpasstes CCXT-vs-Pionex Lead-Lag Ereignis.',
        'ZIEHE IMMER 2x Taker-Gebühren und geschätzte Slippage vom Brutto-Lead ab.',
        'Wenn netto nach Gebühren kein klarer Vorteil (> +0.08%) bleibt, setze was_profitable_opportunity = false und bypass_debate_recommended = false!',
        'Formuliere eine präzise, maschinenlesbare Trading-Regel für unser Gedächtnis.',
      ].join('\n');

      const prompt = JSON.stringify({
        symbol: ev.canonicalSymbol,
        marketType: ev.marketType,
        ccxtLeadVenue: ev.ccxtVenue,
        ccxtSpikePct: ev.ccxtSpikePct,
        ccxtWindowSec: ev.ccxtWindowSec,
        pionexFollowPct: ev.pionexFollowPct,
        lagSec: ev.lagSec,
        spreadBps: ev.spreadBps,
        takerFeeRoundTripPct: ev.takerFeeRoundTripPct,
        slippageEstPct: ev.slippageEstPct,
        deterministicNetEdgePct: deterministicNetEdge,
        pionexDepthUsd: ev.depthUsd,
        parallelNews: newsContext,
        missReason: ev.missReason,
      });

      const call = ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: `Analysiere dieses verpasste Lead-Lag Event:\n${prompt}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              was_profitable_opportunity: { type: Type.BOOLEAN },
              net_edge_percent: { type: Type.NUMBER },
              root_cause_of_miss: { type: Type.STRING },
              new_rule_for_memory: { type: Type.STRING },
              bypass_debate_recommended: { type: Type.BOOLEAN },
              rule_title: { type: Type.STRING },
              min_ccxt_move_pct: { type: Type.NUMBER },
              max_pionex_lag_pct: { type: Type.NUMBER },
              min_net_edge_pct: { type: Type.NUMBER },
              preferred_venue: { type: Type.STRING },
            },
            required: [
              'was_profitable_opportunity',
              'net_edge_percent',
              'root_cause_of_miss',
              'new_rule_for_memory',
              'bypass_debate_recommended',
            ],
          },
        },
      });
      const timeout = new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new Error('Hindsight timeout')), HINDSIGHT_TIMEOUT_MS);
      });
      const resp = await Promise.race([call, timeout]);
      const parsed = JSON.parse((resp.text ?? '{}').trim());

      // Safety guard: never allow LLM to mark negative deterministic net edge as profitable
      const llmNet = Number(parsed.net_edge_percent);
      netEdgePercent = Number.isFinite(llmNet)
        ? Number(Math.min(deterministicNetEdge + 0.15, llmNet).toFixed(3))
        : deterministicNetEdge;
      wasProfitable = Boolean(parsed.was_profitable_opportunity) && deterministicNetEdge >= 0.05;
      bypassRecommended = Boolean(parsed.bypass_debate_recommended) && wasProfitable;
      rootCause = cleanText(parsed.root_cause_of_miss, 200) || rootCause;
      newRuleText = cleanText(parsed.new_rule_for_memory, 240) || newRuleText;
      if (parsed.rule_title) ruleTitle = cleanText(parsed.rule_title, 70) || ruleTitle;
      if (Number.isFinite(Number(parsed.min_ccxt_move_pct))) {
        minCcxtMovePct = Math.max(0.2, Math.min(3.0, Number(Number(parsed.min_ccxt_move_pct).toFixed(2))));
      }
      if (Number.isFinite(Number(parsed.max_pionex_lag_pct))) {
        maxPionexLagPct = Math.max(0.05, Math.min(1.0, Number(Number(parsed.max_pionex_lag_pct).toFixed(2))));
      }
      if (Number.isFinite(Number(parsed.min_net_edge_pct))) {
        minNetEdgePct = Math.max(0.05, Math.min(2.0, Number(Number(parsed.min_net_edge_pct).toFixed(2))));
      }
      preferredVenue =
        String(parsed.preferred_venue || '').toUpperCase() === 'CCXT' ? 'CCXT' : 'PIONEX';
      generatedBy = 'gemini';
    } catch (err) {
      recordDebateError(err);
      // Keep deterministic ground truth
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  const auditId = `HA-${now}`;
  const ruleId = `RULE-${ev.baseAsset}-${now.toString(36).toUpperCase().slice(-5)}`;
  const newRule: AgentLessonRule = {
    id: ruleId,
    createdAt: now,
    updatedAt: now,
    title: ruleTitle,
    ruleText: newRuleText,
    category: wasProfitable ? 'LEAD_LAG' : 'FEE_GUARD',
    symbolFilter: ev.baseAsset,
    armed: false, // ALWAYS starts disarmed until user explicitly arms Fast-Track
    bypassRecommended,
    minCcxtMovePct,
    windowSec,
    maxPionexLagPct,
    minNetEdgeAfterFeesPct: minNetEdgePct,
    direction,
    preferredVenue,
    hitCount: 0,
    lastTriggeredAt: null,
    avgNetEdgePct: netEdgePercent,
    sourceAuditId: auditId,
  };

  const savedRule = saveLessonRule(newRule);

  const audit: MissedOpportunityAudit = {
    id: auditId,
    timestamp: now,
    timeFormatted: formatHms(now),
    symbol: ev.canonicalSymbol,
    marketType: ev.marketType,
    ccxtVenue: ev.ccxtVenue,
    ccxtSpikePct: ev.ccxtSpikePct,
    ccxtWindowSec: ev.ccxtWindowSec,
    ccxtTimestamp: ev.ccxtTimestamp,
    pionexFollowPct: ev.pionexFollowPct,
    pionexTimestamp: ev.pionexTimestamp,
    lagSec: ev.lagSec,
    spreadBps: ev.spreadBps,
    takerFeeRoundTripPct: ev.takerFeeRoundTripPct,
    slippageEstPct: ev.slippageEstPct,
    depthUsd: ev.depthUsd,
    newsContext,
    missReason: ev.missReason,
    was_profitable_opportunity: wasProfitable,
    net_edge_percent: netEdgePercent,
    root_cause_of_miss: rootCause,
    new_rule_for_memory: newRuleText,
    bypass_debate_recommended: bypassRecommended,
    ruleId: savedRule.id,
    generatedBy,
    latencyMs: Date.now() - started,
  };

  recordMissedOpportunityAudit(audit);
  return audit;
}
