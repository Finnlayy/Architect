import type { Express, Request, Response } from 'express';
import type { ChallengeAction } from '../../propChallengeLedger.ts';
import {
  closeLivePaperPositionById,
  controlLivePaperChallenge,
  deleteVerifiedPropFirmSetup,
  getPropFirmPersistentState,
  openManualLivePaperOrder,
  saveVerifiedPropFirmSetup,
  startLivePaperChallenge,
  tickLivePaperChallenge,
} from '../../propFirmLiveEngine.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';

const ALLOWED_CHALLENGE_ACTIONS = [
  'PAUSE',
  'RESUME',
  'RESET',
  'TOGGLE_AUTO',
  'CLEAR_ACTIVE',
  'REMOVE',
  'DETACH_BOT',
  'ATTACH_BOT',
  'ABANDON',
];

export function registerPropFirmRoutes(app: Express): void {
  app.get('/api/prop-firm/state', (_req: Request, res: Response) => {
    try {
      res.json({ success: true, state: getPropFirmPersistentState() });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Prop-Firm Store Fehler.' });
    }
  });

  app.post('/api/prop-firm/setups', (req: Request, res: Response) => {
    try {
      const setup = req.body?.setup;
      if (!setup || typeof setup !== 'object' || !setup.preset || !setup.strategy || !setup.validation) {
        return res.status(400).json({ success: false, error: 'Ungültiges Setup-Objekt.' });
      }
      const setups = saveVerifiedPropFirmSetup(setup);
      res.json({ success: true, setups });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Setup konnte nicht gespeichert werden.',
      });
    }
  });

  app.delete('/api/prop-firm/setups/:id', (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!id) {
        return res.status(400).json({ success: false, error: 'Setup-ID fehlt.' });
      }
      const setups = deleteVerifiedPropFirmSetup(id);
      res.json({ success: true, setups });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Setup konnte nicht gelöscht werden.',
      });
    }
  });

  app.post('/api/prop-firm/live/start', async (req: Request, res: Response) => {
    try {
      const { preset, strategy, bot, setupId, setupLabel, autoTradeEnabled } = req.body || {};
      if (!preset || typeof preset !== 'object') {
        return res.status(400).json({ success: false, error: 'Prop-Firm Preset fehlt.' });
      }
      const { state, sessionId } = await startLivePaperChallenge(
        {
          preset,
          strategy: strategy && typeof strategy === 'object' ? strategy : {},
          bot,
          setupId: typeof setupId === 'string' ? setupId : undefined,
          setupLabel: typeof setupLabel === 'string' ? setupLabel : undefined,
          autoTradeEnabled: typeof autoTradeEnabled === 'boolean' ? autoTradeEnabled : true,
        },
        getKrakenMarketPrice
      );
      res.json({ success: true, state, sessionId });
    } catch (err: any) {
      res.status(400).json({
        success: false,
        error: err?.message || 'Live-Paper-Challenge Start fehlgeschlagen.',
      });
    }
  });

  app.post('/api/prop-firm/live/control', async (req: Request, res: Response) => {
    try {
      const action = req.body?.action;
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
      if (typeof action !== 'string' || !ALLOWED_CHALLENGE_ACTIONS.includes(action)) {
        return res.status(400).json({ success: false, error: 'Ungültige Live-Challenge Aktion.' });
      }
      const state = await controlLivePaperChallenge(
        action as ChallengeAction,
        sessionId,
        getKrakenMarketPrice,
        req.body?.bot
      );
      res.json({ success: true, state });
    } catch (err: any) {
      res.status(err?.status || 400).json({
        success: false,
        error: err?.message || 'Aktion fehlgeschlagen.',
      });
    }
  });

  app.post('/api/prop-firm/live/order', async (req: Request, res: Response) => {
    try {
      const { sessionId, side, riskPct, tpRMultiple, requestId } = req.body || {};
      if (side !== 'LONG' && side !== 'SHORT') {
        return res
          .status(400)
          .json({ success: false, error: 'Order-Richtung muss LONG oder SHORT sein.' });
      }
      const state = await openManualLivePaperOrder(
        {
          sessionId: typeof sessionId === 'string' ? sessionId : undefined,
          side,
          riskPct: typeof riskPct === 'number' ? riskPct : undefined,
          tpRMultiple: typeof tpRMultiple === 'number' ? tpRMultiple : undefined,
          requestId: typeof requestId === 'string' ? requestId.slice(0, 80) : undefined,
        },
        getKrakenMarketPrice
      );
      res.json({ success: true, state });
    } catch (err: any) {
      res.status(err?.status || 400).json({
        success: false,
        error: err?.message || 'Order fehlgeschlagen.',
      });
    }
  });

  app.post('/api/prop-firm/live/close', async (req: Request, res: Response) => {
    try {
      const positionId = String(req.body?.positionId || '').trim();
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
      if (!positionId) {
        return res.status(400).json({ success: false, error: 'Positions-ID fehlt.' });
      }
      const state = await closeLivePaperPositionById(positionId, sessionId, getKrakenMarketPrice);
      res.json({ success: true, state });
    } catch (err: any) {
      res.status(err?.status || 400).json({
        success: false,
        error: err?.message || 'Schließen fehlgeschlagen.',
      });
    }
  });

  app.post('/api/prop-firm/live/tick', async (req: Request, res: Response) => {
    try {
      const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
      const state = await tickLivePaperChallenge(getKrakenMarketPrice, sessionId);
      res.json({ success: true, state });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err?.message || 'Live-OHLC Tick fehlgeschlagen.',
      });
    }
  });
}
