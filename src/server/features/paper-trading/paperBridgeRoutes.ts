import type { Express, Request, Response } from 'express';
import { getPropFirmPersistentState } from '../../propFirmLiveEngine.ts';
import {
  deleteStrategyPaperBracket,
  getOrCreateStrategyPaperBook,
  getRedisLakeMeta,
  listAllStrategyPaperBooks,
  listClosedPaperTrades,
  PAPER_BOOK_DEFAULT_CAPITAL,
  paperStoreProblem,
  resetStrategyPaperBook,
  sanitizeStrategyId,
  setStrategyPaperBracket,
  updateStrategyPaperBookCapital,
} from '../../redisPaperLake.ts';
import {
  loadPersistentStrategyStore,
  savePersistentStrategyStore,
} from '../../terminalEngine.ts';
import {
  mirrorBookToCliLedger,
  pushJournalEntry,
  resolveStrategyIdInput,
} from '../kraken-cli/cliState.ts';
import {
  markPositionToMarket,
  paperExecutionBridge,
  stopPineLiveAtMarket,
  syncStrategyBookWithMarket,
} from './paperExecutionEngine.ts';
import { handlePaperBridgeExecute } from './paperBridgeExecutionHandler.ts';
import { handleCancelPaperScaleOrders, handlePaperScaleOrder } from './paperScaleOrders.ts';

export function registerPaperBridgeRoutes(app: Express): void {
  app.get('/api/kraken/cli/paper-bridge/status', async (req: Request, res: Response) => {
    const sid = resolveStrategyIdInput(req.query.strategyId);
    const reqCapNum = Number(req.query.initialCapital);
    const defaultCap =
      Number.isFinite(reqCapNum) && reqCapNum >= 10 ? reqCapNum : PAPER_BOOK_DEFAULT_CAPITAL;

    const book = getOrCreateStrategyPaperBook(sid, defaultCap);
    const synced = syncStrategyBookWithMarket(book);
    mirrorBookToCliLedger(synced);

    res.json({
      ...paperExecutionBridge,
      strategyId: synced.strategyId,
      redisKey: synced.redisKey,
      lakeInfo: getRedisLakeMeta(),
      paperLedger: {
        current_value: synced.current_value,
        initial_balance: synced.initial_balance,
        cash: synced.cash,
        unrealized_pnl: synced.unrealized_pnl,
        realized_pnl: synced.realized_pnl,
        trades_count: synced.trades_count,
        positions_count: synced.positions.length,
        positions: synced.positions,
        brackets: synced.brackets || {},
      },
    });
  });

  app.get('/api/kraken/cli/paper-bridge/books', async (_req: Request, res: Response) => {
    try {
      const store = loadPersistentStrategyStore();
      const strategyMap = new Map<string, (typeof store.strategies)[number]>();
      for (const s of store.strategies) {
        const sid = sanitizeStrategyId(s.id);
        strategyMap.set(sid, s);
        getOrCreateStrategyPaperBook(sid, Number(s.initialCapital) || PAPER_BOOK_DEFAULT_CAPITAL);
      }

      const rawBooks = listAllStrategyPaperBooks();
      const books = rawBooks
        .map((book) => {
          const synced = syncStrategyBookWithMarket(book);
          const meta = strategyMap.get(synced.strategyId);
          const initial = synced.initial_balance || PAPER_BOOK_DEFAULT_CAPITAL;
          const netReturnPct =
            initial > 0 ? Number((((synced.current_value - initial) / initial) * 100).toFixed(2)) : 0;

          return {
            strategyId: synced.strategyId,
            strategyName:
              meta?.name || (synced.strategyId === 'default' ? 'Default Paper Ledger' : synced.strategyId),
            symbol: meta?.symbol || synced.positions[0]?.pair || 'BTC/USD',
            timeframe: meta?.timeframe || '15m',
            isSavedStrategy: Boolean(meta),
            redisKey: synced.redisKey,
            current_value: synced.current_value,
            initial_balance: synced.initial_balance,
            cash: synced.cash,
            unrealized_pnl: synced.unrealized_pnl,
            realized_pnl: synced.realized_pnl,
            total_pnl: synced.total_pnl,
            net_return_pct: netReturnPct,
            trades_count: synced.trades_count,
            positions_count: synced.positions.length,
            positions: synced.positions,
            history: (synced.history || []).slice(0, 15),
            brackets: synced.brackets || {},
            updatedAt: synced.updatedAt,
          };
        })
        .sort((a, b) => {
          if (a.isSavedStrategy !== b.isSavedStrategy) return a.isSavedStrategy ? -1 : 1;
          if (a.positions_count !== b.positions_count) return b.positions_count - a.positions_count;
          return b.updatedAt - a.updatedAt;
        });

      const propState = getPropFirmPersistentState();
      const propLiveLedgers = (propState.liveSessions || []).map((sess) => {
        const accountSize = sess.preset?.accountSizeUsd || 10000;
        const netReturnPct =
          accountSize > 0
            ? Number((((sess.equityUsd - accountSize) / accountSize) * 100).toFixed(2))
            : 0;
        return {
          id: sess.id,
          setupLabel: sess.setupLabel || sess.strategy?.name || sess.id,
          firmName: sess.preset?.firmName || 'Prop Firm',
          challengeName: sess.preset?.challengeName || 'Live Paper Challenge',
          strategyName: sess.engine && !sess.run ? 'Kein Bot' : sess.strategy?.name || 'Strategy',
          symbol: sess.strategy?.symbol || 'BTC/USD',
          timeframe: sess.strategy?.timeframe || '15m',
          status: sess.status,
          phase: sess.phase,
          accountSizeUsd: accountSize,
          balanceUsd: sess.balanceUsd,
          equityUsd: sess.equityUsd,
          unrealizedPnlUsd: sess.unrealizedPnlUsd,
          realizedPnlUsd: sess.realizedPnlUsd,
          totalFeesPaidUsd: sess.totalFeesPaidUsd,
          netReturnPct,
          openPositionsCount: (sess.openPositions || []).length,
          tradesCount: (sess.trades || []).length,
          openPositions: sess.openPositions || [],
          recentTrades: (sess.trades || []).slice(0, 10),
          updatedAt: sess.updatedAt,
        };
      });

      const totals = books.reduce(
        (acc, b) => {
          acc.booksCount += 1;
          acc.totalNavUsd = Number((acc.totalNavUsd + b.current_value).toFixed(2));
          acc.totalInitialCapitalUsd = Number((acc.totalInitialCapitalUsd + b.initial_balance).toFixed(2));
          acc.totalCashUsd = Number((acc.totalCashUsd + b.cash).toFixed(2));
          acc.totalUnrealizedPnl = Number((acc.totalUnrealizedPnl + b.unrealized_pnl).toFixed(2));
          acc.totalRealizedPnl = Number((acc.totalRealizedPnl + b.realized_pnl).toFixed(2));
          acc.totalTradesCount += b.trades_count;
          acc.totalOpenPositions += b.positions_count;
          return acc;
        },
        {
          booksCount: 0,
          totalNavUsd: 0,
          totalInitialCapitalUsd: 0,
          totalCashUsd: 0,
          totalUnrealizedPnl: 0,
          totalRealizedPnl: 0,
          totalTradesCount: 0,
          totalOpenPositions: 0,
        }
      );

      res.json({
        lakeInfo: getRedisLakeMeta(),
        totals,
        books,
        propLiveLedgers,
        generatedAt: Date.now(),
      });
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Separate Paper Ledgers konnten nicht geladen werden.',
      });
    }
  });

  // Open positions and closed trades of every book, for the position bar and the trade history
  app.get('/api/kraken/cli/paper-bridge/trades', async (_req: Request, res: Response) => {
    try {
      const names = new Map(
        loadPersistentStrategyStore().strategies.map((s) => [sanitizeStrategyId(s.id), s.name])
      );
      const nameOf = (sid: string) => names.get(sid) || sid;
      const openPositions = listAllStrategyPaperBooks()
        .flatMap((book) =>
          book.positions
            .filter((p) => p.vol > 0)
            .map((p) => {
              const pos = { ...p };
              markPositionToMarket(pos);
              return {
                ...pos,
                side: pos.side || (pos.type === 'sell' ? 'SHORT' : 'LONG'),
                strategyId: book.strategyId,
                strategyName: nameOf(book.strategyId),
                bracket: book.brackets?.[pos.pair] || null,
                orders: (book.openOrders || []).filter((o) => o.pair === pos.pair),
              };
            })
        )
        .sort((a, b) => (b.opened_at || 0) - (a.opened_at || 0));
      const closedTrades = (await listClosedPaperTrades()).map((t) => ({
        ...t,
        strategyName: nameOf(t.strategyId),
      }));
      res.json({ openPositions, closedTrades, storeProblem: paperStoreProblem() });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Trades konnten nicht geladen werden.' });
    }
  });

  app.post('/api/kraken/cli/paper-bridge/toggle', (req: Request, res: Response) => {
    const { enabled } = req.body;
    if (typeof enabled === 'boolean') {
      paperExecutionBridge.enabled = enabled;
    } else {
      paperExecutionBridge.enabled = !paperExecutionBridge.enabled;
    }
    res.json({
      success: true,
      enabled: paperExecutionBridge.enabled,
      message: `Paper Execution Bridge is now ${paperExecutionBridge.enabled ? 'ACTIVE' : 'DISABLED'}`,
    });
  });

  app.post('/api/kraken/cli/paper-bridge/reset', async (req: Request, res: Response) => {
    const sid = resolveStrategyIdInput(req.body?.strategyId);
    const reqCap = Number(req.body?.initialCapital);
    const resetCap =
      Number.isFinite(reqCap) && reqCap >= 10 && reqCap <= 10000000
        ? Math.round(reqCap * 100) / 100
        : PAPER_BOOK_DEFAULT_CAPITAL;

    await stopPineLiveAtMarket(sid);
    const fresh = resetStrategyPaperBook(sid, resetCap);
    mirrorBookToCliLedger(fresh);

    pushJournalEntry({
      id: `JRN-RESET-${Date.now()}`,
      timestamp: Date.now(),
      text: `[PAPER BOOK RESET] Strategy "${sid}" (${fresh.redisKey}) reset to $${fresh.initial_balance.toFixed(2)}.`,
      command: `kraken paper reset --balance ${fresh.initial_balance}`,
    });

    res.json({
      success: true,
      strategyId: fresh.strategyId,
      redisKey: fresh.redisKey,
      lakeInfo: getRedisLakeMeta(),
      paperLedger: {
        current_value: fresh.current_value,
        initial_balance: fresh.initial_balance,
        cash: fresh.cash,
        unrealized_pnl: fresh.unrealized_pnl,
        realized_pnl: fresh.realized_pnl,
        trades_count: fresh.trades_count,
        positions_count: 0,
        positions: [],
        brackets: {},
      },
    });
  });

  app.post('/api/kraken/cli/paper-bridge/capital', (req: Request, res: Response) => {
    const sid = resolveStrategyIdInput(req.body?.strategyId);
    const reqCap = Number(req.body?.initialCapital);
    if (!Number.isFinite(reqCap) || reqCap < 10 || reqCap > 10000000) {
      return res.status(400).json({
        error: 'Startkapital muss zwischen $10.00 und $10,000,000.00 liegen.',
      });
    }

    const updated = updateStrategyPaperBookCapital(sid, reqCap);
    const synced = syncStrategyBookWithMarket(updated);
    mirrorBookToCliLedger(synced);

    const store = loadPersistentStrategyStore();
    const idx = store.strategies.findIndex((s) => sanitizeStrategyId(s.id) === sid);
    if (idx >= 0) {
      store.strategies[idx] = {
        ...store.strategies[idx],
        initialCapital: synced.initial_balance,
        updatedAt: Date.now(),
      };
      savePersistentStrategyStore(store);
    }

    res.json({
      success: true,
      strategyId: synced.strategyId,
      redisKey: synced.redisKey,
      paperLedger: {
        current_value: synced.current_value,
        initial_balance: synced.initial_balance,
        cash: synced.cash,
        unrealized_pnl: synced.unrealized_pnl,
        realized_pnl: synced.realized_pnl,
        trades_count: synced.trades_count,
        positions_count: synced.positions.length,
        positions: synced.positions,
        brackets: synced.brackets || {},
      },
    });
  });

  app.post('/api/kraken/cli/paper-bridge/bracket', (req: Request, res: Response) => {
    const sid = resolveStrategyIdInput(req.body?.strategyId);
    const pair = String(req.body?.pair || '').toUpperCase().trim();
    const bracket = req.body?.bracket;

    if (!pair) {
      return res.status(400).json({ error: 'pair is required' });
    }

    if (bracket === null) {
      const updated = deleteStrategyPaperBracket(sid, pair);
      return res.json({ success: true, brackets: updated.brackets });
    }

    if (
      !bracket ||
      !Number.isFinite(Number(bracket.entryPrice)) ||
      !Number.isFinite(Number(bracket.stopLossPrice)) ||
      !Number.isFinite(Number(bracket.takeProfitPrice))
    ) {
      return res.status(400).json({ error: 'Invalid bracket payload' });
    }

    const updated = setStrategyPaperBracket(sid, pair, {
      entryPrice: Number(bracket.entryPrice),
      stopLossPrice: Number(bracket.stopLossPrice),
      takeProfitPrice: Number(bracket.takeProfitPrice),
      isBreakEven: Boolean(bracket.isBreakEven),
      side: bracket.side === 'SHORT' ? 'SHORT' : 'LONG',
    });

    res.json({ success: true, brackets: updated.brackets });
  });

  app.post('/api/kraken/cli/paper-bridge/execute', handlePaperBridgeExecute);
  app.post('/api/kraken/cli/paper-bridge/scale-order', handlePaperScaleOrder);
  app.post('/api/kraken/cli/paper-bridge/scale-order/cancel', handleCancelPaperScaleOrders);
}
