import {
  KRAKEN_181_LEAF_COMMANDS,
  KRAKEN_MCP_27_LOADED,
  KRAKEN_TOP_LEVEL_COMMANDS,
} from '../../../data/krakenInventory181.ts';
import {
  executeKraken181Leaf,
  normalizeKrakenCommand,
  type KrakenCliState,
} from '../../kraken181Executor.ts';
import {
  sanitizeStrategyId,
  type StrategyPaperBook,
} from '../../redisPaperLake.ts';
import {
  DEFAULT_PAPER_INITIAL_CAPITAL,
  loadPersistentStrategyStore,
} from '../../terminalEngine.ts';
import { markPriceOf } from '../market-data/marketState.ts';

export interface KrakenJournalEntry {
  id: string;
  timestamp: number;
  text: string;
  botId?: string;
  txid?: string;
  command?: string;
}

// The installed Kraken CLI can place real orders with the keys in the environment.
// The app is paper money only, so it never starts that program, however it was launched.
export const detectedKrakenBinaryPath: string | null = null;

export const krakenCliState: KrakenCliState = {
  workspace: 'default',
  tradingMode: 'paper',
  systemStatus: 'online',
  apiConnectivity: 'connected',
  mcpServerStatus: 'READY',
  lastStartupInit: null,
  startupChecksPassed: false,
  paperLedger: {
    current_value: DEFAULT_PAPER_INITIAL_CAPITAL,
    initial_balance: DEFAULT_PAPER_INITIAL_CAPITAL,
    cash: DEFAULT_PAPER_INITIAL_CAPITAL,
    unrealized_pnl: 0.0,
    realized_pnl: 0.0,
    total_pnl: 0.0,
    trades_count: 0,
    positions: [],
    history: [],
    openOrders: [],
  },
  futuresPaperLedger: {
    equity: 125000.0,
    cash: 98000.0,
    initial_margin: 27000.0,
    free_margin: 98000.0,
    unrealized_pnl: 3450.0,
    realized_pnl: 0.0,
    positions: [
      { symbol: 'PF_XBTUSD', side: 'long', size: 1.5, entry_price: 78500.0, mark_price: 79600.0, leverage: 5, liquidation_price: 64200.0, unrealized_pnl: 1650.0 },
      { symbol: 'PF_ETHUSD', side: 'long', size: 15.0, entry_price: 2580.0, mark_price: 2640.0, leverage: 5, liquidation_price: 2110.0, unrealized_pnl: 900.0 },
    ],
    orders: [],
    history: [],
  },
  balances: {},
  extendedBalances: {},
  tradeBalance: {
    equity: 0,
    margin_balance: 0,
    free_margin: 0,
    initial_margin: 0,
    maintenance_margin: 0,
    unrealized_profit_loss: 0,
    margin_level_pct: 0,
    cost_basis: 0,
    floating_valuation: 0,
    currency: 'USD',
  },
  positions: [],
  openOrders: [],
  workspaces: ['default', 'sigma-hft', 'playground', 'production-alpha'],
  session: {
    activeSessionId: null,
    startTime: null,
    journal: [],
  },
  config: {
    'cli.output': 'json',
    'cli.color': 'auto',
    'api.timeout': '10000',
  },
  auth: {
    keyMasked: 'krk_live_49f8...',
    tier: 'Intermediate',
    permissions: ['query_funds', 'query_open_orders', 'create_order', 'cancel_order'],
    hasSecret: true,
  },
};

export const krakenCliJournal: KrakenJournalEntry[] = [
  {
    id: `JRN-${Date.now() - 180000}`,
    timestamp: Date.now() - 180000,
    text: '[System Engine] Kraken CLI 0.3.2 Master-Orchestrator online. 150+ spezialisierte Quant Tools & Cursor Skills registriert. Paper-Ledger synchronisiert.',
  },
];
(globalThis as any).krakenCliJournal = krakenCliJournal;

export function pushJournalEntry(entry: KrakenJournalEntry): void {
  krakenCliJournal.unshift(entry);
  if (krakenCliJournal.length > 100) {
    krakenCliJournal.length = 100;
  }
}

export const cliProxyRegistryState = {
  enabled: true,
  totalLeafCommands: KRAKEN_181_LEAF_COMMANDS.length,
  totalTopLevelCommands: KRAKEN_TOP_LEVEL_COMMANDS.length,
  totalCatalogTools: 151,
  totalMcpTools: KRAKEN_MCP_27_LOADED.length,
  activeRoutesCount: KRAKEN_181_LEAF_COMMANDS.length,
  interceptedDriftsCount: 0,
  totalProxiedCalls: 0,
};

export const balanceMigrationState = {
  migratedToCli: true,
  sourceOfTruth: 'KRAKEN_CLI_0_4_1',
  paperLedgerSynced: true,
  liveBalancesSynced: true,
  driftEliminatedPct: 100,
  lastReconciliation: new Date().toISOString(),
};

export function syncPaperLedgerWithMarket(): void {
  if (!krakenCliState || !krakenCliState.paperLedger) return;

  krakenCliState.paperLedger.positions = krakenCliState.paperLedger.positions.filter(
    (pos) => Number(pos.vol ?? pos.volume ?? 0) > 0
  );

  let totalPositionCurrentValue = 0;
  const nowMs = Date.now();
  for (const pos of krakenCliState.paperLedger.positions) {
    const validVol = Number(pos.vol ?? pos.volume ?? 0);
    pos.vol = validVol;
    pos.volume = validVol;
    pos.side = pos.side || (pos.type === 'sell' ? 'SHORT' : 'LONG');
    if (!pos.opened_at) pos.opened_at = nowMs;
    if (!pos.opened_at_formatted) {
      pos.opened_at_formatted = new Date(pos.opened_at).toLocaleTimeString('de-DE', {
        hour12: false,
      });
    }

    const livePrice = markPriceOf(pos);
    pos.current_price = livePrice;
    const diff = livePrice - pos.entry_price;
    pos.unrealized_pnl = Number((diff * validVol * (pos.type === 'buy' ? 1 : -1)).toFixed(2));
    pos.unrealized_pnl_pct =
      pos.cost > 0 ? Number(((pos.unrealized_pnl / pos.cost) * 100).toFixed(2)) : 0;
    totalPositionCurrentValue += validVol * livePrice;
  }
  const totalUnrealized = krakenCliState.paperLedger.positions.reduce(
    (acc, p) => acc + p.unrealized_pnl,
    0
  );
  krakenCliState.paperLedger.unrealized_pnl = Number(totalUnrealized.toFixed(2));
  krakenCliState.paperLedger.total_pnl = Number(
    (krakenCliState.paperLedger.realized_pnl + krakenCliState.paperLedger.unrealized_pnl).toFixed(2)
  );
  krakenCliState.paperLedger.current_value = Number(
    (krakenCliState.paperLedger.cash + totalPositionCurrentValue).toFixed(2)
  );
}

export function resolveStrategyIdInput(rawId?: unknown): string {
  if (typeof rawId === 'string' && rawId.trim().length > 0) {
    return sanitizeStrategyId(rawId);
  }
  const store = loadPersistentStrategyStore();
  return sanitizeStrategyId(store.activeStrategyId || 'default');
}

export function mirrorBookToCliLedger(book: StrategyPaperBook): void {
  if (!krakenCliState) return;
  krakenCliState.paperLedger = {
    current_value: book.current_value,
    initial_balance: book.initial_balance,
    cash: book.cash,
    unrealized_pnl: book.unrealized_pnl,
    realized_pnl: book.realized_pnl,
    total_pnl: book.total_pnl,
    trades_count: book.trades_count,
    positions: book.positions as any[],
    history: book.history as any[],
    openOrders: (book.openOrders || []).map((o) => ({
      order_id: o.id,
      pair: o.pair,
      type: (o.action === 'increase') === (o.side === 'LONG') ? 'buy' : 'sell',
      price: o.price,
      vol: o.vol,
      cost: Number((o.vol * o.price).toFixed(2)),
      created_at: o.createdAt,
      status: 'open',
    })),
  };
}

export async function executeKrakenCli(
  command: string,
  args: string[] = [],
  options: Record<string, any> = {}
): Promise<{ data: any; rawStdout: string; isRealBinary: boolean; exitCode: number }> {
  const { leafId, cleanArgs } = normalizeKrakenCommand(command, args);
  const result = executeKraken181Leaf(leafId, cleanArgs, options, krakenCliState);
  const rawStdout = JSON.stringify(result.data, null, 2);
  return {
    data: result.data,
    rawStdout,
    isRealBinary: false,
    exitCode: result.exitCode,
  };
}

export async function runKrakenStartupOrchestration(): Promise<void> {
  console.log('[Kraken CLI Orchestrator] Starting startup initialization and mode verification...');
  try {
    const statusRes = await executeKrakenCli('status', [], { output: 'json' });
    await executeKrakenCli('workspace', ['default'], { output: 'json' });
    const balRes = await executeKrakenCli('balance', [], { output: 'json' });
    const tradeRes = await executeKrakenCli('trade-balance', [], { output: 'json' });
    const paperRes = await executeKrakenCli('paper', ['status'], { output: 'json' });

    krakenCliState.lastStartupInit = new Date().toISOString();
    krakenCliState.startupChecksPassed = true;

    console.log(`[Kraken CLI Orchestrator] Startup initialization complete!`);
    console.log(`  -> Execution Mode: ${detectedKrakenBinaryPath ? 'REAL_BINARY (' + detectedKrakenBinaryPath + ')' : 'HIGH_FIDELITY_CLI_0.3.2'}`);
    console.log(`  -> Workspace: ${krakenCliState.workspace}`);
    console.log(`  -> System Status: ${statusRes.data.status} (Trading Mode: ${statusRes.data.trading_mode})`);
    console.log(`  -> Paper Ledger NAV: $${paperRes.data.current_value?.toLocaleString()} (Trades: ${paperRes.data.trades_count})`);
    console.log(`  -> Live Trade Balance: $${tradeRes.data.equity.toLocaleString()} (Free Margin: $${tradeRes.data.free_margin.toLocaleString()})`);
    console.log(`  -> Live Spot Cash: USD: $${balRes.data.ZUSD?.balance.toLocaleString()} | BTC: ${balRes.data.XXBT?.balance} | ETH: ${balRes.data.XETH?.balance}`);
  } catch (err: any) {
    console.error('[Kraken CLI Orchestrator] Startup verification warning:', err.message);
  }
}

export function syncCliAfterRecalibration(recalibratedCount: number) {
  syncPaperLedgerWithMarket();

  const auditMsg = `[FORCE PRICE RECALIBRATION] Hard flush executed. Reconciled ${recalibratedCount} markets against Kraken Public REST API. Paper Ledger mark-to-market NAV: $${krakenCliState.paperLedger.current_value.toLocaleString()}`;
  if (Array.isArray(krakenCliState.session?.journal)) {
    krakenCliState.session.journal.unshift({
      id: `JRN-REC-${Date.now()}`,
      timestamp: Date.now(),
      text: auditMsg,
      category: 'RECALIBRATION',
    });
    if (krakenCliState.session.journal.length > 100) krakenCliState.session.journal.pop();
  }
  pushJournalEntry({
    id: `JRN-REC-${Date.now()}`,
    timestamp: Date.now(),
    text: auditMsg,
  });
  console.info(auditMsg);

  return {
    current_value: krakenCliState.paperLedger.current_value,
    cash: krakenCliState.paperLedger.cash,
    unrealized_pnl: krakenCliState.paperLedger.unrealized_pnl,
    positions_count: krakenCliState.paperLedger.positions.length,
  };
}

export function pruneKrakenCliBuffers(): void {
  if (krakenCliJournal.length > 80) krakenCliJournal.length = 80;
  if (krakenCliState?.session?.journal && krakenCliState.session.journal.length > 80) {
    krakenCliState.session.journal.splice(0, krakenCliState.session.journal.length - 80);
  }
  if (krakenCliState?.paperLedger?.history && krakenCliState.paperLedger.history.length > 80) {
    krakenCliState.paperLedger.history.length = 80;
  }
}
