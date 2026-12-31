import type { Express, Request, Response } from 'express';
import { getMultiAgentDualLoopState } from '../../multiAgentStore.ts';
import {
  addBuiltInStudioChatMessage,
  connectYoutubeLiveChat,
  disconnectYoutubeLiveChat,
  generate30MinKeyTakeaway,
  generateLiveChatQaReply,
  getLatestKeyTakeawayState,
  getStudioChatState,
  pollYoutubeLiveChat,
  setStudioAutoAnswer,
} from '../../studioBroadcastEngine.ts';
import { isSameInstrument } from '../market-data/marketState.ts';
import { buildStudioMarketSnapshot } from '../market-intelligence/marketIntelligenceRoutes.ts';
import {
  getProviderOAuthSession,
  getProviderSessionCookieName,
} from '../oauth/oauthProviderRegistry.ts';

export function registerStudioBroadcastRoutes(app: Express): void {
  app.get('/api/studio/key-takeaway', (_req: Request, res: Response) => {
    res.json(getLatestKeyTakeawayState());
  });

  app.post('/api/studio/key-takeaway', async (req: Request, res: Response) => {
    try {
      const activeSymbol =
        typeof req.body?.activeSymbol === 'string' ? req.body.activeSymbol : 'BTC/USD';
      const snapshot = await buildStudioMarketSnapshot(activeSymbol);
      const report = await generate30MinKeyTakeaway(snapshot);
      res.json({
        report,
        ...getLatestKeyTakeawayState(),
      });
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || '30-Minuten Key Takeaway Bericht fehlgeschlagen.',
      });
    }
  });

  app.get('/api/studio/chat', async (req: Request, res: Response) => {
    try {
      const stateBefore = getStudioChatState();
      const shouldPoll =
        stateBefore.youtubeConnected &&
        (req.query.poll === '1' || Date.now() - (stateBefore.lastPollAt || 0) >= 4000);
      if (shouldPoll) {
        const ytSid = req.cookies?.[getProviderSessionCookieName('youtube')] as string | undefined;
        const ytSession = getProviderOAuthSession('youtube', ytSid);
        await pollYoutubeLiveChat(ytSession?.accessToken ?? null);
      }
      res.json(getStudioChatState());
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Studio Live-Chat Abruf fehlgeschlagen.',
      });
    }
  });

  app.post('/api/studio/chat/message', (req: Request, res: Response) => {
    try {
      const { author, text } = req.body || {};
      const message = addBuiltInStudioChatMessage(author, text);
      res.json({
        message,
        state: getStudioChatState(),
      });
    } catch (err: any) {
      res.status(400).json({
        error: err?.message || 'Chat-Nachricht ungültig.',
      });
    }
  });

  app.post('/api/studio/chat/youtube/connect', async (req: Request, res: Response) => {
    try {
      const { urlOrId } = req.body || {};
      const ytSid = req.cookies?.[getProviderSessionCookieName('youtube')] as string | undefined;
      const ytSession = getProviderOAuthSession('youtube', ytSid);
      const state = await connectYoutubeLiveChat(urlOrId, ytSession?.accessToken ?? null);
      res.json(state);
    } catch (err: any) {
      res.status(400).json({
        error: err?.message || 'YouTube Live-Chat Verbindung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/studio/chat/youtube/disconnect', (_req: Request, res: Response) => {
    res.json(disconnectYoutubeLiveChat());
  });

  app.post('/api/studio/chat/auto-answer', (req: Request, res: Response) => {
    setStudioAutoAnswer(Boolean(req.body?.enabled));
    res.json(getStudioChatState());
  });

  app.post('/api/studio/chat/reply', async (req: Request, res: Response) => {
    try {
      const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId : '';
      const activeSymbol =
        typeof req.body?.activeSymbol === 'string' ? req.body.activeSymbol : 'BTC/USD';
      const rawFocus =
        typeof req.body?.focusMode === 'string' ? req.body.focusMode.toUpperCase() : 'AUTO';
      const focusMode =
        rawFocus === 'CHART' || rawFocus === 'AGENTS' || rawFocus === 'NEWS' ? rawFocus : 'AUTO';
      const rawChart =
        req.body?.chartContext && typeof req.body.chartContext === 'object'
          ? (req.body.chartContext as Record<string, unknown>)
          : null;
      const numOrUndef = (val: unknown): number | undefined =>
        typeof val === 'number' && Number.isFinite(val) ? val : undefined;

      const chartContext = rawChart
        ? {
            symbol: typeof rawChart.symbol === 'string' ? rawChart.symbol : activeSymbol,
            timeframe: typeof rawChart.timeframe === 'string' ? rawChart.timeframe : '5m',
            price:
              typeof rawChart.price === 'number' && Number.isFinite(rawChart.price)
                ? rawChart.price
                : 0,
            changePct:
              typeof rawChart.changePct === 'number' && Number.isFinite(rawChart.changePct)
                ? rawChart.changePct
                : 0,
            pocPrice: numOrUndef(rawChart.pocPrice),
            swingHigh: numOrUndef(rawChart.swingHigh),
            swingLow: numOrUndef(rawChart.swingLow),
            premiumLow: numOrUndef(rawChart.premiumLow),
            premiumHigh: numOrUndef(rawChart.premiumHigh),
            discountLow: numOrUndef(rawChart.discountLow),
            discountHigh: numOrUndef(rawChart.discountHigh),
            sellObLow: numOrUndef(rawChart.sellObLow),
            sellObHigh: numOrUndef(rawChart.sellObHigh),
          }
        : null;

      if (!messageId) {
        res.status(400).json({ error: 'messageId ist erforderlich.' });
        return;
      }
      const snapshot = await buildStudioMarketSnapshot(activeSymbol);
      const updated = await generateLiveChatQaReply(messageId, {
        ...snapshot,
        focusMode,
        chartContext,
        agentDecision:
          getMultiAgentDualLoopState().debateHistory.find((d) =>
            isSameInstrument(d.symbol, activeSymbol)
          ) || null,
      });
      res.json({
        message: updated,
        state: getStudioChatState(),
      });
    } catch (err: any) {
      const msg = err?.message || 'Q&A Antwort konnte nicht generiert werden.';
      res.status(msg.includes('nicht gefunden') ? 404 : 500).json({ error: msg });
    }
  });
}
