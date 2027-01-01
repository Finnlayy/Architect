import type { Express, Request, Response } from 'express';
import {
  getOrCreateStrategyPaperBook,
  listAllStrategyPaperBooks,
  sanitizeStrategyId,
  type StrategyPaperBook,
} from '../../redisPaperLake.ts';
import { MAX_CONCURRENT_TRADES_HARD_CAP } from '../../terminalEngine.ts';
import { markPriceOf } from '../market-data/marketState.ts';
import {
  krakenCliState,
  mirrorBookToCliLedger,
  pushJournalEntry,
} from '../kraken-cli/cliState.ts';
import {
  closePaperPosition,
  stopPineLiveAtMarket,
  syncStrategyBookWithMarket,
} from './paperExecutionEngine.ts';

export function registerEmergencyFlattenRoute(app: Express): void {
  // Emergency Kill Switch (Cancel All Open Orders & Flatten Open Paper Positions)
  app.post('/api/terminal/emergency-flatten', async (req: Request, res: Response) => {
    const reqSid = req.body?.strategyId;
    const targetBooks =
      typeof reqSid === 'string' && reqSid.trim().length > 0
        ? [getOrCreateStrategyPaperBook(sanitizeStrategyId(reqSid))]
        : listAllStrategyPaperBooks();

    let closedCount = 0;
    let cancelledOrders = 0;
    let lastFlattenedBook: StrategyPaperBook | null = null;

    for (const target of targetBooks) {
      closedCount += target.positions.length;
      await stopPineLiveAtMarket(target.strategyId);
      const book = getOrCreateStrategyPaperBook(target.strategyId);
      cancelledOrders += book.openOrders.length;
      for (const pos of [...book.positions]) {
        closePaperPosition(
          book,
          pos,
          pos.vol,
          markPriceOf(pos),
          `PAPER-FLAT-${Date.now()}-${pos.pair.replace(/[^A-Z0-9]/g, '')}`,
          'NOT-AUS'
        );
      }
      book.openOrders = [];
      book.brackets = {};
      lastFlattenedBook = syncStrategyBookWithMarket(book);
    }

    if (lastFlattenedBook) {
      mirrorBookToCliLedger(lastFlattenedBook);
    } else {
      krakenCliState.paperLedger.positions = [];
      krakenCliState.paperLedger.openOrders = [];
      krakenCliState.paperLedger.unrealized_pnl = 0;
      krakenCliState.paperLedger.current_value = krakenCliState.paperLedger.cash;
    }

    const activeLedger = lastFlattenedBook || krakenCliState.paperLedger;

    pushJournalEntry({
      id: `JRN-KILL-${Date.now()}`,
      timestamp: Date.now(),
      text: `[EMERGENCY KILL SWITCH] Flattened ${closedCount} open positions and cancelled ${cancelledOrders} orders (${typeof reqSid === 'string' && reqSid ? `Book: ${reqSid}` : 'All Books'}). Cash: $${activeLedger.cash.toFixed(2)} (0/${MAX_CONCURRENT_TRADES_HARD_CAP} active trades).`,
    });

    res.json({
      success: true,
      closedPositionsCount: closedCount,
      cancelledOrdersCount: cancelledOrders,
      paperLedger: activeLedger,
      message: `Notfall-Glattstellung ausgeführt: ${closedCount} Positionen geschlossen, ${cancelledOrders} Orders storniert. Aktive Trades: 0 / ${MAX_CONCURRENT_TRADES_HARD_CAP}.`,
    });
  });
}
