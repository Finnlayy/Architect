import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import {
  marketsState,
  registerKrakenLivePriceProvider,
  registerMarketBatchListener,
  registerMarketTickListener,
} from '../features/market-data/marketState.ts';
import type { RecalibrationHooks } from '../features/market-data/krakenRestSync.ts';
import {
  registerKrakenRecalibrateRoutes,
  registerKrakenStreamRoutes,
  registerMarketOhlcRoutes,
} from '../features/market-data/marketRoutes.ts';
import {
  broadcastActiveSwarmTicks,
  updateSwarmBotsFromMarket,
} from '../features/swarm-bots/swarmState.ts';
import { registerSwarmRoutes } from '../features/swarm-bots/swarmRoutes.ts';
import {
  syncCliAfterRecalibration,
  syncPaperLedgerWithMarket,
} from '../features/kraken-cli/cliState.ts';
import {
  registerKrakenCliLeafRoutes,
  registerKrakenCliStatusRoutes,
} from '../features/kraken-cli/cliCoreRoutes.ts';
import { registerKrakenCliOrchestratorRoutes } from '../features/kraken-cli/cliOrchestratorRoutes.ts';
import { registerKrakenCliGovernanceRoutes } from '../features/kraken-cli/cliGovernanceRoutes.ts';
import { enablePaperExecutionBridge } from '../features/paper-trading/paperExecutionEngine.ts';
import { registerPaperBridgeRoutes } from '../features/paper-trading/paperBridgeRoutes.ts';
import { registerEmergencyFlattenRoute } from '../features/paper-trading/emergencyFlattenRoute.ts';
import { registerSystemHealthRoutes } from '../features/system-health/systemHealthRoutes.ts';
import {
  registerCmcRoutes,
  registerPionexAndNewsRoutes,
  registerScreenerRoutes,
} from '../features/market-intelligence/marketIntelligenceRoutes.ts';
import {
  registerCommentaryRoutes,
  registerTtsRoutes,
} from '../features/broadcast/commentaryAndTtsRoutes.ts';
import { registerStudioBroadcastRoutes } from '../features/broadcast/studioBroadcastRoutes.ts';
import {
  registerMlAndPredictionRoutes,
  registerTensorLoopRoutes,
} from '../features/ml-prediction/mlPredictionRoutes.ts';
import { registerOmegaAgentRoutes } from '../features/omega-agent/omegaAgentRoutes.ts';
import { registerDualLoopRoutes } from '../features/dual-loop/dualLoopRoutes.ts';
import {
  registerBacktestRoutes,
  registerStrategyAndPineRoutes,
} from '../features/backtest-pine/backtestAndPineRoutes.ts';
import { registerPropFirmRoutes } from '../features/prop-firm/propFirmRoutes.ts';
import { registerCtraderRoutes } from '../features/ctrader/ctraderRoutes.ts';
import { registerOptimizerLabRoutes } from '../features/optimizer-lab/optimizerLabRoutes.ts';
import { registerPionexWalletRoutes } from '../features/pionex-wallet/pionexWalletRoutes.ts';
import { registerOAuthHubRoutes } from '../features/oauth/oauthHubRoutes.ts';
import { registerPionexExecutionRoutes } from '../features/pionex-execution/pionexExecutionRoutes.ts';

let marketHooksWired = false;

function ensureMarketStateHooksWired(): void {
  if (marketHooksWired) return;
  marketHooksWired = true;

  registerKrakenLivePriceProvider();
  registerMarketTickListener(updateSwarmBotsFromMarket);
  registerMarketBatchListener((dirtySymbols) => {
    for (const sym of dirtySymbols) {
      if (marketsState[sym]) {
        updateSwarmBotsFromMarket(sym, marketsState[sym].lastPrice);
      }
    }
    syncPaperLedgerWithMarket();
    broadcastActiveSwarmTicks();
  });
}

/**
 * Pure Express app factory without binding sockets, Vite dev server, or timers.
 * Preserves the exact 166-route registration order and middleware stack of the
 * original monolith (including both CMC registrations), appending newer feature
 * routes cleanly at the end.
 */
export function createServerApp(): Express {
  ensureMarketStateHooksWired();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());

  const recalibrationHooks: RecalibrationHooks = {
    onAfterMarketSync: syncCliAfterRecalibration,
  };

  registerSystemHealthRoutes(app);
  registerKrakenStreamRoutes(app);
  registerSwarmRoutes(app);
  registerCmcRoutes(app);
  registerCommentaryRoutes(app);
  registerTensorLoopRoutes(app);
  registerPionexAndNewsRoutes(app);
  registerTtsRoutes(app);
  registerStudioBroadcastRoutes(app);
  registerDualLoopRoutes(app);
  registerMlAndPredictionRoutes(app);
  registerKrakenCliStatusRoutes(app);
  registerKrakenRecalibrateRoutes(app, recalibrationHooks);
  registerKrakenCliLeafRoutes(app);
  registerKrakenCliOrchestratorRoutes(app);
  registerPaperBridgeRoutes(app);
  registerKrakenCliGovernanceRoutes(app, {
    enablePaperBridge: enablePaperExecutionBridge,
  });
  registerOmegaAgentRoutes(app, recalibrationHooks);
  registerMarketOhlcRoutes(app);
  registerBacktestRoutes(app);
  registerScreenerRoutes(app);
  registerCmcRoutes(app);
  registerStrategyAndPineRoutes(app);
  registerEmergencyFlattenRoute(app);
  registerPropFirmRoutes(app);
  registerCtraderRoutes(app);
  registerOptimizerLabRoutes(app);
  const pionexWalletCtx = registerPionexWalletRoutes(app);
  registerOAuthHubRoutes(app);
  registerPionexExecutionRoutes(app, pionexWalletCtx.auth);

  return app;
}
