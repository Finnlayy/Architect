import express, { type Express, type Request, type Response } from 'express';
import { getGoogleTtsStatus, synthesizeWithGoogleTts } from '../../googleTtsEngine.ts';
import {
  clearExternalLogEntries,
  generateLiveAnchorCommentary,
  getExternalLogState,
  getVoiceAgentCoachState,
  getVoiceAgentMemoryState,
  pushExternalLogEntries,
  setVoiceAgentDirective,
  submitVoiceCoachFeedback,
  transcribeVoicePromptAudio,
} from '../../liveCommentator.ts';
import {
  getQwenTtsStatus,
  registerQwenClonedVoice,
  synthesizeWithQwenTts,
} from '../../qwenTtsBridge.ts';

export function registerCommentaryRoutes(app: Express): void {
  app.post('/api/commentary/generate', async (req: Request, res: Response) => {
    try {
      const result = await generateLiveAnchorCommentary(req.body);
      res.json(result);
    } catch (err: any) {
      const message = err?.message || 'Live-Kommentar-Generierung fehlgeschlagen.';
      const status = message.includes('ausgeschlossen') || message.includes('Ungültige') ? 400 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/commentary/agent-state', (_req: Request, res: Response) => {
    res.json({
      agentMemory: getVoiceAgentMemoryState(),
      coachState: getVoiceAgentCoachState(),
    });
  });

  app.get('/api/commentary/coach-state', (_req: Request, res: Response) => {
    res.json({ coachState: getVoiceAgentCoachState() });
  });

  app.post('/api/commentary/feedback', (req: Request, res: Response) => {
    try {
      const result = submitVoiceCoachFeedback(req.body);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      res.status(400).json({
        error: err?.message || 'Sprecher-Feedback konnte nicht gespeichert werden.',
      });
    }
  });

  app.post('/api/commentary/directive', (req: Request, res: Response) => {
    try {
      const rawDirective =
        req.body && typeof req.body.directive === 'string' ? req.body.directive : null;
      const agentMemory = setVoiceAgentDirective(rawDirective);
      res.json({ agentMemory });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Direktive konnte nicht aktualisiert werden.' });
    }
  });

  app.post('/api/commentary/transcribe', async (req: Request, res: Response) => {
    try {
      const audioBase64 =
        req.body && typeof req.body.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const mimeType =
        req.body && typeof req.body.mimeType === 'string' && req.body.mimeType.trim()
          ? req.body.mimeType.trim()
          : 'audio/webm';
      if (!audioBase64) {
        res.status(400).json({ error: 'Leeres Audio-Sample für Sprach-Prompt.' });
        return;
      }
      const transcript = await transcribeVoicePromptAudio(audioBase64, mimeType);
      res.json({ transcript });
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Sprach-Prompt konnte nicht transkribiert werden.',
      });
    }
  });

  app.get('/api/commentary/external-log', (req: Request, res: Response) => {
    const unreadOnly = req.query.unreadOnly !== '0' && req.query.unreadOnly !== 'false';
    const consume = req.query.consume === '1' || req.query.consume === 'true';
    res.json(getExternalLogState({ unreadOnly, consume }));
  });

  app.post(
    '/api/commentary/external-log',
    express.text({ type: 'text/plain', limit: '256kb' }),
    (req: Request, res: Response) => {
      try {
        const result = pushExternalLogEntries(req.body);
        res.json({ ok: true, ...result });
      } catch (err: any) {
        res.status(400).json({
          error: err?.message || 'Externer Input-Log konnte nicht verarbeitet werden.',
        });
      }
    }
  );

  app.delete('/api/commentary/external-log', (_req: Request, res: Response) => {
    clearExternalLogEntries();
    res.json({ ok: true, unreadCount: 0, totalCount: 0 });
  });
}

export function registerTtsRoutes(app: Express): void {
  app.get('/api/tts/status', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const status = await getQwenTtsStatus(force);
      res.json({
        ...status,
        googleTts: getGoogleTtsStatus(),
      });
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'TTS Statusabfrage fehlgeschlagen.',
      });
    }
  });

  app.get('/api/tts/voices', async (_req: Request, res: Response) => {
    try {
      const status = await getQwenTtsStatus(false);
      res.json({
        reachable: status.reachable,
        speakers: status.speakers,
        registeredVoices: status.registeredVoices,
        googleTts: getGoogleTtsStatus(),
      });
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'TTS Stimmen-Abruf fehlgeschlagen.',
      });
    }
  });

  app.post('/api/tts/google', async (req: Request, res: Response) => {
    try {
      const { text, voice, style } = req.body || {};
      const result = await synthesizeWithGoogleTts({ text, voice, style });
      if (result.ok === false) {
        res.status(result.statusCode).json({
          fallback: 'BROWSER',
          reason: result.reason,
        });
        return;
      }
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-TTS-Provider', 'google-natural');
      res.setHeader('X-TTS-Voice', result.voiceName);
      res.send(result.audioBuffer);
    } catch (err: any) {
      res.status(502).json({
        fallback: 'BROWSER',
        reason: err?.message || 'Google Natural Voice Synthese fehlgeschlagen.',
      });
    }
  });

  app.post('/api/tts/synthesize', async (req: Request, res: Response) => {
    try {
      const { text, voice, language, seed, provider, style } = req.body || {};
      if (provider === 'GOOGLE') {
        const googleRes = await synthesizeWithGoogleTts({ text, voice, style });
        if (googleRes.ok === false) {
          res.status(googleRes.statusCode).json({
            fallback: 'BROWSER',
            reason: googleRes.reason,
          });
          return;
        }
        res.setHeader('Content-Type', googleRes.contentType);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-TTS-Provider', 'google-natural');
        res.setHeader('X-TTS-Voice', googleRes.voiceName);
        res.send(googleRes.audioBuffer);
        return;
      }

      const result = await synthesizeWithQwenTts({ text, voice, language, seed });
      if (result.ok === false) {
        res.status(503).json({
          fallback: 'BROWSER',
          reason: result.reason,
        });
        return;
      }
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.send(result.audioBuffer);
    } catch (err: any) {
      res.status(503).json({
        fallback: 'BROWSER',
        reason: err?.message || 'TTS Synthese nicht verfügbar.',
      });
    }
  });

  app.post('/api/tts/register-voice', async (req: Request, res: Response) => {
    try {
      const { name, refText, wavB64, spkB64, rvqB64 } = req.body || {};
      const out = await registerQwenClonedVoice({ name, refText, wavB64, spkB64, rvqB64 });
      res.status(out.ok ? 200 : 503).json(out);
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        message: err?.message || 'Stimm-Registrierung fehlgeschlagen.',
      });
    }
  });
}
