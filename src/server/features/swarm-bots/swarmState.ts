import { broadcastSwarmJson, swarmWsClients } from '../../infrastructure/realtimeHub.ts';

export interface SwarmBotServerState {
  id: string;
  name: string;
  exchange: string;
  status: 'active' | 'paused';
  pair: string;
  currentPrice: number;
  entryPrice?: number;
  direction?: 'LONG' | 'SHORT';
  leverage?: number;
  unrealizedPnL: {
    value: number;
    percentage: number;
  };
  metrics: {
    investment: number;
    realizedProfit: number;
    dcaOrdersTriggered: number;
  };
}

export const swarmBotsServerState: SwarmBotServerState[] = [];

export const swarmBotsHistory: any[] = [
  {
    id: 'BOT-6012',
    name: 'BTC Macro-Trend Swarm',
    exchange: 'Hyperliquid L2',
    status: 'completed',
    finishReason: 'TAKE_PROFIT',
    finishedAt: 'Vor 2 Std.',
    pair: 'BTC/USDT.P',
    strategy: 'PERPETUAL FUTURES · TREND SURF',
    direction: 'LONG',
    leverage: 50,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    entryPrice: 76820.0,
    currentPrice: 80250.0,
    metrics: {
      investment: 1000.0,
      currency: '$',
      investmentEur: 920.0,
      realizedProfit: 412.5,
      profitCycleType: 'Take-Profit realisiert',
      dcaRangeMin: 76000,
      dcaRangeMax: 80500,
      dcaSteps: 120,
      dcaOrdersTriggered: 148,
      fundingFees: -8.45,
      liquidationPrice: 74200.0,
      liquidationDistancePct: -7.54,
    },
    runtime: {
      days: 5,
      hours: 18,
      minutes: 42,
      cycles: 100,
      cycleProgressPct: 100,
    },
    totalProfit: 412.5,
    roi: 41.25,
    apr: 2840,
    statusText: 'Beendet · Take-Profit erreicht',
    durationFormatted: '5 Tage 18 Std.',
    lastUpdated: 'Take-Profit Hit',
  },
  {
    id: 'BOT-4491',
    name: 'SOL Volatility DCA Agent',
    exchange: 'Binance Futures',
    status: 'completed',
    finishReason: 'TAKE_PROFIT',
    finishedAt: 'Vor 5 Std.',
    pair: 'SOL/USDT.P',
    strategy: 'VOLATILITY DCA · MEAN REVERSION',
    direction: 'LONG',
    leverage: 30,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    entryPrice: 139.4,
    currentPrice: 148.8,
    metrics: {
      investment: 300.0,
      currency: '$',
      investmentEur: 275.0,
      realizedProfit: 86.4,
      profitCycleType: 'Zyklus beendet',
      dcaRangeMin: 135,
      dcaRangeMax: 152,
      dcaSteps: 80,
      dcaOrdersTriggered: 74,
      fundingFees: -2.3,
      liquidationPrice: 131.2,
      liquidationDistancePct: -11.8,
    },
    runtime: {
      days: 2,
      hours: 9,
      minutes: 15,
      cycles: 48,
      cycleProgressPct: 100,
    },
    totalProfit: 86.4,
    roi: 28.8,
    apr: 3910,
    statusText: 'Beendet · Take-Profit erreicht',
    durationFormatted: '2 Tage 9 Std.',
    lastUpdated: 'Take-Profit Hit',
  },
  {
    id: 'BOT-2184',
    name: 'ETH Funding-Arbitrage Worker',
    exchange: 'dYdX v4',
    status: 'stopped',
    finishReason: 'MANUAL_STOP',
    finishedAt: 'Gestern, 19:40',
    pair: 'ETH/USDT.P',
    strategy: 'DELTA-NEUTRAL FUNDING ARB',
    direction: 'SHORT',
    leverage: 25,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    entryPrice: 2590.0,
    currentPrice: 2540.0,
    metrics: {
      investment: 500.0,
      currency: '$',
      investmentEur: 460.0,
      realizedProfit: 42.1,
      profitCycleType: 'Manuell gestoppt',
      dcaRangeMin: 2500,
      dcaRangeMax: 2650,
      dcaSteps: 60,
      dcaOrdersTriggered: 52,
      fundingFees: +18.4,
      liquidationPrice: 2780.0,
      liquidationDistancePct: +9.4,
    },
    runtime: {
      days: 4,
      hours: 6,
      minutes: 30,
      cycles: 32,
      cycleProgressPct: 100,
    },
    totalProfit: 42.1,
    roi: 8.42,
    apr: 760,
    statusText: 'Beendet · Manuell gestoppt',
    durationFormatted: '4 Tage 6 Std.',
    lastUpdated: 'Manuell gestoppt',
  },
];

export function updateSwarmBotsFromMarket(canonicalSymbol: string, price: number): void {
  if (!price || price <= 0) return;
  for (const bot of swarmBotsServerState) {
    const pair = bot.pair || '';
    let matches = false;
    if (canonicalSymbol === 'BTC/USD' && (pair.includes('BTC') || pair.includes('XBT'))) matches = true;
    else if (canonicalSymbol === 'ETH/USD' && pair.includes('ETH')) matches = true;
    else if (canonicalSymbol === 'SOL/USD' && pair.includes('SOL')) matches = true;
    else if (canonicalSymbol === 'HYPE/USD' && pair.includes('HYPE')) matches = true;
    else if (canonicalSymbol === 'NIO/USD' && pair.includes('NIO')) matches = true;

    if (matches) {
      bot.currentPrice = price;
      const entry = bot.entryPrice || price * 0.98;
      const isShort = bot.direction === 'SHORT';
      const dirMult = isShort ? -1 : 1;
      const priceDiffRatio = ((price - entry) / entry) * dirMult;
      const leverage = bot.leverage || 20;
      const investment = bot.metrics?.investment || 100;
      const pnlValue = Math.round(investment * leverage * priceDiffRatio * 100) / 100;
      const pnlPct = Math.round(priceDiffRatio * leverage * 10000) / 100;
      bot.unrealizedPnL = { value: pnlValue, percentage: pnlPct };
    }
  }
}

export function broadcastActiveSwarmTicks(): void {
  if (swarmWsClients.size === 0) return;
  for (const bot of swarmBotsServerState) {
    if (bot.status !== 'active') continue;
    broadcastSwarmJson(
      {
        type: 'TICK_UPDATE',
        payload: {
          id: bot.id,
          currentPrice: bot.currentPrice,
          unrealizedPnL: bot.unrealizedPnL,
          unrealizedPnlUsd: bot.unrealizedPnL.value,
          unrealizedPnlPct: bot.unrealizedPnL.percentage,
          metrics: bot.metrics,
          status: bot.status,
          lastUpdated: new Date().toTimeString().split(' ')[0],
        },
      },
      true
    );
  }
}

export function stopSwarmBot(botId: string, reason = 'MANUAL_STOP') {
  const index = swarmBotsServerState.findIndex((b) => b.id === botId);
  if (index === -1) return null;

  const [removedBot] = swarmBotsServerState.splice(index, 1);
  const finishedBot = {
    ...removedBot,
    status: reason === 'LIQUIDATED' ? 'liquidated' : reason === 'TAKE_PROFIT' ? 'completed' : 'stopped',
    finishReason: reason,
    finishedAt: 'Gerade eben',
    statusText: `Beendet · ${reason}`,
    durationFormatted: 'Session beendet',
  };
  swarmBotsHistory.unshift(finishedBot);
  if (swarmBotsHistory.length > 50) swarmBotsHistory.length = 50;

  broadcastSwarmJson({
    type: 'BOT_FINISHED',
    payload: { id: botId, reason },
  });

  return finishedBot;
}

export function toggleSwarmBot(botId: string): SwarmBotServerState | null {
  const bot = swarmBotsServerState.find((b) => b.id === botId);
  if (!bot) return null;

  bot.status = bot.status === 'active' ? 'paused' : 'active';
  broadcastSwarmJson({
    type: 'TICK_UPDATE',
    payload: {
      id: bot.id,
      status: bot.status,
      statusText: bot.status === 'active' ? 'Bot aktiv · Verbunden' : 'Bot pausiert · Manuell',
    },
  });

  return bot;
}

export function spawnSwarmBotFromHistory(
  historicalBotId: string,
  modifier: { investment?: number; pair?: string } = {}
): SwarmBotServerState | null {
  const archivedBot = swarmBotsHistory.find((b) => b.id === historicalBotId);
  if (!archivedBot) return null;

  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const newBotId = `BOT-${randomSuffix}`;
  const currentPrice = archivedBot.currentPrice || 50.0;
  const investment = modifier.investment || archivedBot.metrics?.investment || 100.0;

  const newBot: SwarmBotServerState = {
    id: newBotId,
    name: `${archivedBot.name || 'DCA Bot'} (Klon #${randomSuffix})`,
    exchange: archivedBot.exchange || 'Hyperliquid L2',
    status: 'active',
    pair: modifier.pair || archivedBot.pair || 'BTC/USDT.P',
    currentPrice,
    unrealizedPnL: { value: 0.0, percentage: 0.0 },
    metrics: {
      investment,
      realizedProfit: 0.0,
      dcaOrdersTriggered: 0,
    },
  };

  swarmBotsServerState.unshift(newBot);
  console.log(`[Quant Orchestrator] Respawned ${archivedBot.id} -> ${newBot.id} with modifiers:`, modifier);

  broadcastSwarmJson({
    type: 'TICK_UPDATE',
    payload: {
      id: newBot.id,
      name: newBot.name,
      exchange: newBot.exchange,
      status: newBot.status,
      pair: newBot.pair,
      currentPrice: newBot.currentPrice,
      unrealizedPnL: newBot.unrealizedPnL,
      metrics: newBot.metrics,
      statusText: 'Autonom geklont · Aktiv',
    },
  });

  return newBot;
}

export function pruneSwarmState(): void {
  if (swarmBotsHistory.length > 40) swarmBotsHistory.length = 40;
  if (swarmBotsServerState.length > 25) swarmBotsServerState.length = 25;
}
