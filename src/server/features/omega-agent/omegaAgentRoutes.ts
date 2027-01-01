import type { Express, Request, Response } from 'express';
import {
  executeKraken181Leaf,
  normalizeKrakenCommand,
} from '../../kraken181Executor.ts';
import {
  clearAgentTraces,
  getAgentStatus,
  getAgentTraceById,
  getAgentTraces,
  runOmegaExecutionCycle,
  type AgentEngineContext,
} from '../../omegaAgent.ts';
import {
  forceKrakenPriceRecalibration,
  type RecalibrationHooks,
} from '../market-data/krakenFeed.ts';
import { marketsState } from '../market-data/marketState.ts';
import { swarmBotsServerState } from '../swarm-bots/swarmState.ts';
import { krakenCliState } from '../kraken-cli/cliState.ts';

export function createOmegaAgentContext(recalibrationHooks: RecalibrationHooks): AgentEngineContext {
  return {
    getMarketState: (sym: string) => {
      const pair = sym.includes('/') ? sym : `${sym}/USD`;
      return marketsState[pair] || null;
    },
    getAllMarkets: () => marketsState,
    getCliState: () => krakenCliState,
    executeCliCommand: (commandId: string, args: Record<string, any>) => {
      const rawArgs: string[] = [];
      if (args && typeof args === 'object') {
        for (const [k, v] of Object.entries(args)) {
          if (k === 'pair' || k === 'symbol' || k === 'vol' || k === 'volume' || k === 'price') {
            rawArgs.push(String(v));
          } else {
            rawArgs.push(`--${k}`, String(v));
          }
        }
      }
      const { leafId, cleanArgs } = normalizeKrakenCommand(commandId, rawArgs);
      return executeKraken181Leaf(leafId, cleanArgs, {}, krakenCliState);
    },
    forceRecalibrate: async () => forceKrakenPriceRecalibration(recalibrationHooks),
    getWorkerBots: () => swarmBotsServerState,
    getPortfolioState: () => ({
      navUsd: krakenCliState.paperLedger.current_value,
      cashUsd: krakenCliState.paperLedger.cash,
      positions: krakenCliState.paperLedger.positions,
      grossLeverage: 1.0,
    }),
  };
}

export function registerOmegaAgentRoutes(
  app: Express,
  recalibrationHooks: RecalibrationHooks
): void {
  const omegaAgentContext = createOmegaAgentContext(recalibrationHooks);

  app.post('/api/agent/cycle', async (req: Request, res: Response) => {
    try {
      const { prompt, trigger = 'USER_PROMPT', sessionAuth, signalMetadata } = req.body || {};
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Missing prompt in request body' });
      }

      const trace = await runOmegaExecutionCycle(prompt, trigger, omegaAgentContext, {
        sessionAuth,
        signalMetadata,
      });

      res.json({ success: true, trace });
    } catch (err: any) {
      console.error('[OMEGA Agent Error]:', err);
      res.status(500).json({ error: err?.message || 'Agent cycle execution failed' });
    }
  });

  app.get('/api/agent/traces', (_req: Request, res: Response) => {
    res.json({ traces: getAgentTraces() });
  });

  app.get('/api/agent/traces/:id', (req: Request, res: Response) => {
    const trace = getAgentTraceById(req.params.id);
    if (!trace) {
      return res.status(404).json({ error: 'Trace not found' });
    }
    res.json({ trace });
  });

  app.get('/api/agent/status', (_req: Request, res: Response) => {
    res.json(getAgentStatus());
  });

  app.post('/api/agent/clear', (_req: Request, res: Response) => {
    clearAgentTraces();
    res.json({ success: true, message: 'Agent traces cleared successfully' });
  });
}
