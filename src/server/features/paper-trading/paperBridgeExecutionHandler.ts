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
    closeFraction,
  } = req.body;
  // 'auto': against an open position the order closes it, otherwise it opens or adds.
  // 'close' never opens, 'reverse' closes all and opens the other direction.
  const positionEffect: 'auto' | 'close' | 'reverse' =
    req.body.positionEffect === 'close' || req.body.positionEffect === 'reverse'
      ? req.body.positionEffect
      : 'auto';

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
  const newTxid = () =>
    `PAPER-${nowMs}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

  const isBuy = side.toLowerCase() === 'buy';
  const existingPos = book.positions.find((p) => p.pair === cleanPair);
  const existingIsShort = existingPos?.side === 'SHORT' || existingPos?.type === 'sell';
  const closesExisting =
    positionEffect !== 'auto' || (existingPos !== undefined && existingIsShort === isBuy);
  // Nothing below waits, so a refused order can put the book back as it was.
  const before = structuredClone(book);
  const refuse = (status: number, error: string, code: string) => {
    Object.assign(book, before);
    return res.status(status).json({ error, code });
  };

  let txid = newTxid();
  let filledSide: 'buy' | 'sell' = isBuy ? 'buy' : 'sell';
  let actualFilledVol = orderVol;
  let actualFilledCost = cost;
  let actualFilledFee = fee;

  if (closesExisting) {
    if (!existingPos) {
      return refuse(
        400,
        `Keine offene Paper-Position für ${cleanPair} im Book "${book.strategyId}" zum ${positionEffect === 'reverse' ? 'Drehen' : 'Schließen'} vorhanden.`,
        'NO_OPEN_POSITION'
      );
    }
    const fraction = Number(closeFraction);
    const closeVol =
      positionEffect === 'auto'
        ? orderVol >= existingPos.vol * 0.97
          ? existingPos.vol
          : orderVol
        : positionEffect === 'close' && fraction > 0 && fraction < 1
          ? existingPos.vol * fraction
          : existingPos.vol;
    const closeCheck = validatePaperExecutionPlausibility({
      symbol: cleanPair,
      execPrice,
      cost: closeVol * execPrice,
      book,
      isClosingExisting: true,
      existingEntryPrice: existingPos.entry_price,
    });
    if (!closeCheck.ok) {
      return refuse(400, closeCheck.reason!, closeCheck.code || 'PHANTOM_JUMP_GUARD');
    }
    const closeReason =
      executionRoute === 'AUTO_TAKE_PROFIT_GUARD'
        ? 'TP'
        : executionRoute === 'AUTO_STOP_LOSS_GUARD'
          ? 'SL'
          : positionEffect === 'reverse'
            ? 'GEDREHT'
            : 'MANUELL';
    const fill = closePaperPosition(book, existingPos, closeVol, execPrice, txid, closeReason);
    filledSide = existingIsShort ? 'buy' : 'sell';
    actualFilledVol = fill.vol;
    actualFilledCost = fill.cost;
    actualFilledFee = fill.fee;
  }

  if (!closesExisting || positionEffect === 'reverse') {
    // After a reversal the new position goes the other way, otherwise BUY opens LONG and SELL opens SHORT.
    const opensShort = positionEffect === 'reverse' ? !existingIsShort : !isBuy;
    const openPos = positionEffect === 'reverse' ? undefined : existingPos;
    if (positionEffect === 'reverse') txid = newTxid();
    if (!openPos && book.positions.length >= MAX_CONCURRENT_TRADES_HARD_CAP) {
      return refuse(
        403,
        `Maximal ${MAX_CONCURRENT_TRADES_HARD_CAP} gleichzeitige Trades erreicht (${book.positions.length}/${MAX_CONCURRENT_TRADES_HARD_CAP}). Bitte schließe zuerst eine offene Position.`,
        'MAX_20_TRADES_CAP_REACHED'
      );
    }
    const openCheck = validatePaperExecutionPlausibility({
      symbol: cleanPair,
      execPrice,
      cost,
      expectedBudgetUsd: intendedMarginUsd,
      book,
    });
    if (!openCheck.ok) {
      return refuse(400, openCheck.reason!, openCheck.code || 'PRICE_SANITY_GUARD');
    }
    if (cost + fee > book.cash + 0.01) {
      return refuse(
        400,
        `Nicht genügend Paper-Cash im Book "${book.strategyId}" ($${book.cash.toFixed(2)} verfügbar, $${(cost + fee).toFixed(2)} benötigt).`,
        'INSUFFICIENT_PAPER_CASH'
      );
    }
    filledSide = opensShort ? 'sell' : 'buy';
    actualFilledVol = orderVol;
    actualFilledCost = cost;
    actualFilledFee = fee;
    book.cash = Math.max(0, Number((book.cash - (cost + fee)).toFixed(2)));
    if (openPos) {
      const prevNotional = openPos.vol * openPos.entry_price;
      const totalVol = Number((openPos.vol + orderVol).toFixed(volDecimals));
      openPos.entry_price = Number(((prevNotional + notionalCost) / totalVol).toPrecision(6));
      openPos.vol = totalVol;
      openPos.volume = totalVol;
      openPos.cost = Number((openPos.cost + cost).toFixed(2));
      openPos.current_price = execPrice;
      openPos.leverage = Math.max(openPos.leverage ?? 1, safeLeverage);
      openPos.txid = txid;
    } else {
      book.positions.push({
        pair: cleanPair,
        type: filledSide,
        side: opensShort ? 'SHORT' : 'LONG',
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
    book.trades_count++;
    book.history.unshift({
      txid,
      time: Date.now(),
      pair: cleanPair,
      type: filledSide,
      price: execPrice,
      vol: actualFilledVol,
      cost: actualFilledCost,
      fee: actualFilledFee,
      leverage: safeLeverage,
      status: 'filled',
    });
    if (book.history.length > 100) book.history.length = 100;
  }

  const cliCommand = `kraken paper ${filledSide} ${cleanPair} ${actualFilledVol} --price ${execPrice}${safeLeverage > 1 ? ` --leverage ${safeLeverage}x` : ''}`;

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
    side: filledSide,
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

  const journalText = `[PAPER BOOK: ${syncedBook.strategyId}] ${filledSide.toUpperCase()} ${actualFilledVol} ${cleanPair} @ $${execPrice.toLocaleString()} | TXID: ${txid} | Strat: ${strategyName} | Nav: $${syncedBook.current_value.toLocaleString()}`;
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
      side: filledSide,
      volume: actualFilledVol,
      price: execPrice,
      cost: actualFilledCost,
      fee: actualFilledFee,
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
    executedVia: 'kraken paper ' + filledSide,
    durationMs,
    symbol: cleanPair,
    side: filledSide,
    volume: actualFilledVol,
    price: execPrice,
    cost: actualFilledCost,
    fee: actualFilledFee,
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
