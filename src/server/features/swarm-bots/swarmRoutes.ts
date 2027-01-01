import type { Express, Request, Response } from 'express';
import type WebSocket from 'ws';
import { swarmWsClients } from '../../infrastructure/realtimeHub.ts';
import {
  spawnSwarmBotFromHistory,
  stopSwarmBot,
  swarmBotsHistory,
  swarmBotsServerState,
  toggleSwarmBot,
} from './swarmState.ts';

export function registerSwarmRoutes(app: Express): void {
  app.get('/api/v1/swarm/bots', (_req: Request, res: Response) => {
    res.json({ bots: swarmBotsServerState, count: swarmBotsServerState.length });
  });

  app.get('/api/v1/swarm/history', (_req: Request, res: Response) => {
    res.json(swarmBotsHistory);
  });

  app.post('/api/v1/swarm/stop', (req: Request, res: Response) => {
    const { botId, reason = 'MANUAL_STOP' } = req.body;
    const finishedBot = stopSwarmBot(botId, reason);
    if (!finishedBot) {
      return res.status(404).json({ error: 'Bot not found in active swarm' });
    }
    res.json({ success: true, finishedBot });
  });

  app.post('/api/v1/swarm/toggle', (req: Request, res: Response) => {
    const { botId } = req.body;
    const bot = toggleSwarmBot(botId);
    if (!bot) {
      return res.status(404).json({ error: 'Bot not found' });
    }
    res.json({ success: true, botId: bot.id, status: bot.status });
  });

  app.post('/api/v1/swarm/spawn-from-history', (req: Request, res: Response) => {
    const { historicalBotId, modifier = {} } = req.body;
    if (!historicalBotId) {
      return res.status(400).json({ error: 'historicalBotId is required' });
    }

    const newBot = spawnSwarmBotFromHistory(historicalBotId, modifier);
    if (!newBot) {
      return res.status(404).json({ error: `Archived bot session ${historicalBotId} not found` });
    }

    res.json({
      success: true,
      message: `Autonomer Klon ${newBot.id} erfolgreich initialisiert und in den WebSocket-Stream eingespeist`,
      newBotId: newBot.id,
      bot: newBot,
    });
  });
}

export function attachSwarmWsConnection(socket: WebSocket): void {
  console.log('[Swarm WS] Client connected to /api/v1/swarm/stream');
  swarmWsClients.add(socket);

  for (const b of swarmBotsServerState) {
    socket.send(
      JSON.stringify({
        type: 'TICK_UPDATE',
        payload: {
          id: b.id,
          currentPrice: b.currentPrice,
          unrealizedPnL: b.unrealizedPnL,
          metrics: b.metrics,
          status: b.status,
        },
      })
    );
  }

  socket.on('message', (data: Buffer | string) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'TOGGLE_STATUS' && msg.botId) {
        const target = toggleSwarmBot(msg.botId);
        if (target) {
          console.log(`[Swarm WS] Toggle status for ${target.id} -> ${target.status}`);
        }
      } else if (msg.type === 'STOP_BOT' && msg.botId) {
        const reason = msg.reason || 'MANUAL_STOP';
        const finished = stopSwarmBot(msg.botId, reason);
        if (finished) {
          console.log(`[Swarm WS] STOP_BOT verarbeitet für ${finished.id} (${reason})`);
        }
      }
    } catch (err) {
      console.warn('[Swarm WS] Failed to parse message:', err);
    }
  });

  socket.on('close', () => {
    swarmWsClients.delete(socket);
  });

  socket.on('error', (err: Error) => {
    console.warn('[Swarm WS] Socket error:', err.message);
    swarmWsClients.delete(socket);
  });
}
