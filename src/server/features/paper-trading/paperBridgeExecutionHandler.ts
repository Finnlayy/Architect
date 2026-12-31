import type { Request, Response } from 'express';
import { getPineLiveSession } from '../../pineLive.ts';
import {
  getOrCreateStrategyPaperBook,
  isFillStored,
  PAPER_BOOK_DEFAULT_CAPITAL,
} from '../../redisPaperLake.ts';
import { MAX_CONCURRENT_TRADES_HARD_CAP } from '../../terminalEngine.ts';
import { broadcastSwarmJson } from '../../infrastructure/realtimeHub.ts';
import { requireLivePrice } from '../market-data/marketState.ts';
import {
  mirrorBookToCliLedger,
  pushJournalEntry,
  resolveStrategyIdInput,
  type KrakenJournalEntry,
} from '../kraken-cli/cliState.ts';
import {
  closePaperPosition,
  paperExecutionBridge,
  syncStrategyBookWithMarket,
  validatePaperExecutionPlausibility,
} from './paperExecutionEngine.ts';

export async function handlePaperBridgeExecute(req: Request, res: Response) {
  const startTime = Date.now();
  if (!paperExecutionBridge.enabled) {
    return res.status(403).json({
      error: 'Paper Execution Bridge is currently disabled',
      code: 'BRIDGE_DISABLED',
    });
  }

  const {
    signalId,
    symbol = 'BTC/USD',
    side = 'buy',
    sizeUsd = 50,
    leverage = 1,
    executionRoute = 'DIRECT_DMA',
    strategyId: rawStrategyId,
    strategyName = 'The Swarm Alpha',
    initialCapital: reqInitialCapital,
  } = req.body;

  const sid = resolveStrategyIdInput(rawStrategyId);
  if (getPineLiveSession(sid)?.running) {
    return res.status(409).json({
      error: 'Dieses Papier-Konto wird gerade vom Pine-Skript geführt. Bitte zuerst die Ausführung stoppen.',
      code: 'PINE_LIVE_ACTIVE',
    });
  }
  const reqCapNum = Number(reqInitialCapital);
  const defaultCap =
    Number.isFinite(reqCapNum) && reqCapNum >= 10 ? reqCapNum : PAPER_BOOK_DEFAULT_CAPITAL;

  const cleanPair = String(symbol || 'BTC/USD').toUpperCase().trim();
  const execPrice = await requireLivePrice(cleanPair);
  const book = getOrCreateStrategyPaperBook(sid, defaultCap);
  if (execPrice <= 0) {
    return res.status(503).json({
      error: `Kein Live-Kurs für ${cleanPair}. Ohne echten Kurs wird keine Order ausgeführt.`,
      code: 'NO_LIVE_PRICE',
    });
  }

  const volDecimals =
    execPrice >= 10000 ? 7 : execPrice >= 100 ? 5 : execPrice >= 1 ? 4 : execPrice >= 0.01 ? 2 : 0;
  const safeLeverage = Math.max(1, Math.min(100, Math.round(Number(leverage) || 1)));
  const intendedMarginUsd = Math.max(1, Number(sizeUsd) || 10);
  const intendedNotionalUsd = Number((intendedMarginUsd * safeLeverage).toFixed(2));
  const rawVol = intendedNotionalUsd / Math.max(0.0000001, execPrice);
  const orderVol = Math.max(0.0000001, Number(rawVol.toFixed(volDecimals)));
  const notionalCost = Number((orderVol * execPrice).toFixed(2));
  const cost = safeLeverage > 1 ? Number((notionalCost / safeLeverage).toFixed(2)) : notionalCost;
  const fee = Number((notionalCost * 0.0016).toFixed(4));

  const nowMs = Date.now();
  const timeFormatted = new Date(nowMs).toLocaleTimeString('de-DE', { hour12: false });
  const txid = `PAPER-${nowMs}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
  const cliCommand = `kraken paper ${side.toLowerCase()} ${cleanPair} ${orderVol} --price ${execPrice}${safeLeverage > 1 ? ` --leverage ${safeLeverage}x` : ''}`;

  let actualFilledVol = orderVol;
  let actualFilledCost = cost;
  let actualFilledFee = fee;

  if (side.toLowerCase() === 'buy') {
    const existingPos = book.positions.find((p) => p.pair === cleanPair);
    if (!existingPos && book.positions.length >= MAX_CONCURRENT_TRADES_HARD_CAP) {
      return res.status(403).json({
        error: `Maximal ${MAX_CONCURRENT_TRADES_HARD_CAP} gleichzeitige Trades erreicht (${book.positions.length}/${MAX_CONCURRENT_TRADES_HARD_CAP}). Bitte schließe zuerst eine offene Position.`,
        code: 'MAX_20_TRADES_CAP_REACHED',
      });
    }
    const buyCheck = validatePaperExecutionPlausibility({
      symbol: cleanPair,
      execPrice,
      cost,
      expectedBudgetUsd: intendedMarginUsd,
      book,
    });
    if (!buyCheck.ok) {
      return res.status(400).json({
        error: buyCheck.reason,
        code: buyCheck.code || 'PRICE_SANITY_GUARD',
      });
    }
    if (cost + fee > book.cash + 0.01) {
      return res.status(400).json({
        error: `Nicht genügend Paper-Cash im Book "${book.strategyId}" ($${book.cash.toFixed(2)} verfügbar, $${(cost + fee).toFixed(2)} benötigt).`,
        code: 'INSUFFICIENT_PAPER_CASH',
      });
    }
    book.cash = Math.max(0, Number((book.cash - (cost + fee)).toFixed(2)));
    if (existingPos) {
      const prevNotional = existingPos.vol * existingPos.entry_price;
      const totalVol = Number((existingPos.vol + orderVol).toFixed(volDecimals));
      const totalCost = Number((existingPos.cost + cost).toFixed(2));
      existingPos.entry_price = Number(((prevNotional + notionalCost) / totalVol).toPrecision(6));
      existingPos.vol = totalVol;
      existingPos.volume = totalVol;
      existingPos.cost = totalCost;
      existingPos.current_price = execPrice;
      existingPos.leverage = Math.max(existingPos.leverage ?? 1, safeLeverage);
      existingPos.txid = txid;
    } else {
      book.positions.push({
        pair: cleanPair,
        type: 'buy',
        side: 'LONG',
        vol: orderVol,
        volume: orderVol,
        cost,
        leverage: safeLeverage,
        entry_price: execPrice,
        current_price: execPrice,
        unrealized_pnl: 0,
        unrealized_pnl_pct: 0,
        opened_at: nowMs,
        opened_at_formatted: timeFormatted,
        txid,
      });
    }
  } else {
    const existingPos = book.positions.find((p) => p.pair === cleanPair);
    if (!existingPos) {
      return res.status(400).json({
        error: `Keine offene Paper-Position für ${cleanPair} im Book "${book.strategyId}" zum Schließen vorhanden.`,
        code: 'NO_OPEN_POSITION',
      });
    }
    const sellVol = orderVol >= existingPos.vol * 0.97 ? existingPos.vol : orderVol;
    const sellProceeds = Number((sellVol * execPrice).toFixed(2));
    const sellCheck = validatePaperExecutionPlausibility({
      symbol: cleanPair,
      execPrice,
      cost: sellProceeds,
      book,
      isClosingExisting: true,
      existingEntryPrice: existingPos.entry_price,
    });
    if (!sellCheck.ok) {
      return res.status(400).json({
        error: sellCheck.reason,
        code: sellCheck.code || 'PHANTOM_JUMP_GUARD',
      });
    }

    const fill = closePaperPosition(book, existingPos, sellVol, execPrice, txid);
    actualFilledVol = fill.vol;
    actualFilledCost = fill.cost;
    actualFilledFee = fill.fee;
  }

  if (side.toLowerCase() === 'buy') {
    book.trades_count++;
    book.history.unshift({
      txid,
      time: Date.now(),
      pair: cleanPair,
      type: 'buy',
      price: execPrice,
      vol: actualFilledVol,
      cost: actualFilledCost,
      fee: actualFilledFee,
      status: 'filled',
    });
    if (book.history.length > 100) book.history.length = 100;
  }

  const syncedBook = syncStrategyBookWithMarket(book);
  mirrorBookToCliLedger(syncedBook);

  if (!(await isFillStored(sid, txid))) {
    return res.status(503).json({
      error: 'Redis hat die Buchung nicht bestätigt. Bitte Konto prüfen, bevor du die Order wiederholst.',
      code: 'BOOKING_NOT_CONFIRMED',
    });
  }

  const durationMs = Date.now() - startTime;
  paperExecutionBridge.totalOrdersBridged++;
  paperExecutionBridge.totalVolumeBridgedUsd += actualFilledCost;
  paperExecutionBridge.lastExecution = {
    txid,
    signalId,
    symbol: cleanPair,
    side,
    vol: actualFilledVol,
    price: execPrice,
    cost: actualFilledCost,
    fee: actualFilledFee,
    executedAt: new Date().toISOString(),
    route: executionRoute,
  };
  paperExecutionBridge.avgLatencyMs = Number(
    (paperExecutionBridge.avgLatencyMs * 0.9 + durationMs * 0.1).toFixed(2)
  );

  const journalText = `[PAPER BOOK: ${syncedBook.strategyId}] ${side.toUpperCase()} ${orderVol} ${cleanPair} @ $${execPrice.toLocaleString()} | TXID: ${txid} | Strat: ${strategyName} | Nav: $${syncedBook.current_value.toLocaleString()}`;
  const jEntry: KrakenJournalEntry = {
    id: `JRN-PB-${Date.now()}`,
    timestamp: Date.now(),
    text: journalText,
    txid,
    command: cliCommand,
  };
  pushJournalEntry(jEntry);

  broadcastSwarmJson({
    type: 'PAPER_BRIDGE_EXECUTED',
    payload: {
      strategyId: syncedBook.strategyId,
      redisKey: syncedBook.redisKey,
      txid,
      signalId,
      cliCommand,
      pair: cleanPair,
      side,
      volume: orderVol,
      price: execPrice,
      cost,
      fee,
      newNav: syncedBook.current_value,
      cash: syncedBook.cash,
      timestamp: Date.now(),
    },
  });

  res.json({
    success: true,
    strategyId: syncedBook.strategyId,
    redisKey: syncedBook.redisKey,
    txid,
    cliCommand,
    executedVia: 'kraken paper ' + side.toLowerCase(),
    durationMs,
    symbol: cleanPair,
    side,
    volume: orderVol,
    price: execPrice,
    cost,
    fee,
    authoritativeLedger: {
      current_value: syncedBook.current_value,
      initial_balance: syncedBook.initial_balance,
      cash: syncedBook.cash,
      trades_count: syncedBook.trades_count,
      positions: syncedBook.positions,
    },
    journalText,
  });
}
