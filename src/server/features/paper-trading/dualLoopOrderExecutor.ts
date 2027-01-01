import type {
  DualLoopPaperExecutionRecord,
  DualLoopTradeSetup,
} from '../../../types/terminal.ts';
import {
  canExecuteDualLoopSymbol,
  getDualLoopConfig,
} from '../../multiAgentStore.ts';
import {
  deleteStrategyPaperBracket,
  getOrCreateStrategyPaperBook,
  PAPER_BOOK_DEFAULT_CAPITAL,
  setStrategyPaperBracket,
} from '../../redisPaperLake.ts';
import { MAX_CONCURRENT_TRADES_HARD_CAP } from '../../terminalEngine.ts';
import { broadcastSwarmJson } from '../../infrastructure/realtimeHub.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';
import {
  mirrorBookToCliLedger,
  pushJournalEntry,
  resolveStrategyIdInput,
} from '../kraken-cli/cliState.ts';
import {
  paperExecutionBridge,
  syncStrategyBookWithMarket,
  validatePaperExecutionPlausibility,
} from './paperExecutionEngine.ts';

export function executeDualLoopPaperOrder(params: {
  decisionId: string;
  sourceLoop: 'LOOP_1_DEBATE' | 'LOOP_2_FAST_TRACK';
  setup: DualLoopTradeSetup;
  targetExchange: 'CCXT' | 'PIONEX';
  confidenceLabel: string;
  strategyId?: unknown;
  initialCapital?: unknown;
  ruleId?: string;
}): DualLoopPaperExecutionRecord {
  const cfg = getDualLoopConfig();
  const nowMs = Date.now();
  const timeFormatted = new Date(nowMs).toLocaleTimeString('de-DE', { hour12: false });
  const { setup, targetExchange } = params;
  const side: 'buy' | 'sell' = setup.direction === 'LONG' ? 'buy' : 'sell';

  const takerFeePct =
    targetExchange === 'PIONEX' ? cfg.pionexTakerFeePct : cfg.ccxtTakerFeePct;
  const slippagePct = cfg.slippageEstPct;

  const buildRecord = (
    status: 'EXECUTED' | 'SKIPPED' | 'BLOCKED',
    reason: string,
    vol = 0,
    costUsd = 0,
    feeUsd = 0,
    slippageUsd = 0,
    idSuffix = 'SKIP'
  ): DualLoopPaperExecutionRecord => ({
    id: `DL-EX-${nowMs}-${idSuffix}`,
    decisionId: params.decisionId,
    sourceLoop: params.sourceLoop,
    timestamp: nowMs,
    timeFormatted,
    symbol: setup.symbol,
    targetExchange,
    side,
    direction: setup.direction,
    price: setup.entryPrice,
    vol,
    costUsd,
    feeUsd,
    slippageUsd,
    takerFeePctApplied: takerFeePct,
    slippagePctApplied: slippagePct,
    stopLoss: setup.stopLoss,
    takeProfit: setup.takeProfit,
    status,
    reason,
    ruleId: params.ruleId,
  });

  if (!paperExecutionBridge.enabled) {
    return buildRecord('BLOCKED', 'Paper Execution Bridge deaktiviert.');
  }

  const cooldown = canExecuteDualLoopSymbol(setup.symbol);
  if (!cooldown.allowed) {
    return buildRecord(
      'SKIPPED',
      `Symbol-Cooldown aktiv (${cooldown.remainingSec}s verbleibend).`
    );
  }

  const sid = resolveStrategyIdInput(params.strategyId);
  const reqCapNum = Number(params.initialCapital);
  const defaultCap =
    Number.isFinite(reqCapNum) && reqCapNum >= 10
      ? reqCapNum
      : PAPER_BOOK_DEFAULT_CAPITAL;
  const book = getOrCreateStrategyPaperBook(sid, defaultCap);
  const cleanPair = setup.symbol.toUpperCase().trim();
  const existingPos = book.positions.find((p) => p.pair === cleanPair);

  const authoritativePrice = getKrakenMarketPrice(cleanPair);
  if (authoritativePrice <= 0) {
    return buildRecord(
      'BLOCKED',
      `Kein Live-Kurs für ${cleanPair}. Ohne echten Kurs wird keine Order ausgeführt.`
    );
  }
  const execPrice = authoritativePrice;
  const volDecimals =
    execPrice >= 10000 ? 6 : execPrice >= 100 ? 4 : execPrice >= 1 ? 3 : execPrice >= 0.01 ? 2 : 0;

  if (setup.direction === 'SHORT' && existingPos && existingPos.type === 'buy') {
    const sellVol = existingPos.vol;
    const proceeds = Number((sellVol * execPrice).toFixed(2));
    const closeCheck = validatePaperExecutionPlausibility({
      symbol: cleanPair,
      execPrice,
      cost: proceeds,
      book,
      isClosingExisting: true,
      existingEntryPrice: existingPos.entry_price,
    });
    if (!closeCheck.ok) {
      pushJournalEntry({
        id: `JRN-GUARD-${nowMs}`,
        timestamp: nowMs,
        text: `[${params.sourceLoop} GUARD BLOCKED] CLOSE ${cleanPair}: ${closeCheck.reason}`,
      });
      return buildRecord('BLOCKED', closeCheck.reason || 'Plausibilitäts-Guard ausgelöst.');
    }

    const feeUsd = Number(((proceeds * takerFeePct) / 100).toFixed(2));
    const slippageUsd = Number(((proceeds * slippagePct) / 100).toFixed(2));
    const totalFriction = Number((feeUsd + slippageUsd).toFixed(2));
    const realized = Number(
      ((execPrice - existingPos.entry_price) * sellVol - totalFriction).toFixed(2)
    );
    const txid = `PAPER-DL-${nowMs}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

    book.cash = Number((book.cash + proceeds - totalFriction).toFixed(2));
    book.realized_pnl = Number((book.realized_pnl + realized).toFixed(2));
    book.positions = book.positions.filter((p) => p.pair !== cleanPair);
    deleteStrategyPaperBracket(sid, cleanPair);
    book.trades_count++;
    book.history.unshift({
      txid,
      time: nowMs,
      pair: cleanPair,
      type: 'sell',
      price: execPrice,
      vol: sellVol,
      cost: proceeds,
      fee: totalFriction,
      status: 'filled',
      closed: {
        side: 'LONG',
        entry_price: existingPos.entry_price,
        opened_at: existingPos.opened_at,
        realized_pnl: realized,
        realized_pnl_pct:
          existingPos.cost > 0 ? Number(((realized / existingPos.cost) * 100).toFixed(2)) : 0,
        reason: 'JUDGE',
      },
    });
    if (book.history.length > 100) book.history.length = 100;

    const syncedBook = syncStrategyBookWithMarket(book);
    mirrorBookToCliLedger(syncedBook);
    const cliCommand = `kraken paper sell ${cleanPair} ${sellVol} --price ${execPrice}`;
    pushJournalEntry({
      id: `JRN-DL-${nowMs}`,
      timestamp: nowMs,
      text: `[${params.sourceLoop} ${targetExchange}] CLOSE LONG ${sellVol} ${cleanPair} @ $${execPrice} (Realized: $${realized.toFixed(2)}, Fee+Slip: $${totalFriction.toFixed(2)})`,
      txid,
      command: cliCommand,
    });

    return buildRecord(
      'EXECUTED',
      `LONG geschlossen auf ${targetExchange} (${params.confidenceLabel} · Fee $${feeUsd.toFixed(2)} + Slip $${slippageUsd.toFixed(2)} · Realized $${realized.toFixed(2)})`,
      sellVol,
      proceeds,
      feeUsd,
      slippageUsd,
      'CLOSE'
    );
  }

  if (!existingPos && book.positions.length >= MAX_CONCURRENT_TRADES_HARD_CAP) {
    return buildRecord(
      'BLOCKED',
      `Maximal ${MAX_CONCURRENT_TRADES_HARD_CAP} gleichzeitige Trades erreicht.`
    );
  }

  const riskBudgetUsd = Math.max(
    10,
    Math.min(
      book.cash * 0.92,
      (Math.max(book.initial_balance, book.current_value) * cfg.maxRiskPctPerTrade) / 100
    )
  );
  const orderVol = Math.max(
    0.000001,
    Number((riskBudgetUsd / Math.max(0.0000001, execPrice)).toFixed(volDecimals))
  );
  const cost = Number((orderVol * execPrice).toFixed(2));
  const openCheck = validatePaperExecutionPlausibility({
    symbol: cleanPair,
    execPrice,
    cost,
    expectedBudgetUsd: riskBudgetUsd,
    book,
  });
  if (!openCheck.ok) {
    pushJournalEntry({
      id: `JRN-GUARD-${nowMs}`,
      timestamp: nowMs,
      text: `[${params.sourceLoop} GUARD BLOCKED] ${setup.direction} ${cleanPair}: ${openCheck.reason}`,
    });
    return buildRecord('BLOCKED', openCheck.reason || 'Plausibilitäts-Guard ausgelöst.');
  }

  const feeUsd = Number(((cost * takerFeePct) / 100).toFixed(2));
  const slippageUsd = Number(((cost * slippagePct) / 100).toFixed(2));
  const totalFriction = Number((feeUsd + slippageUsd).toFixed(2));

  if (cost < 10 || cost + totalFriction > book.cash + 0.01) {
    return buildRecord(
      'BLOCKED',
      `Paper-Cash zu gering ($${book.cash.toFixed(2)} verfügbar, $${(cost + totalFriction).toFixed(2)} inkl. Fee/Slip benötigt).`
    );
  }

  const txid = `PAPER-DL-${nowMs}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
  book.cash = Math.max(0, Number((book.cash - (cost + totalFriction)).toFixed(2)));

  if (existingPos && existingPos.side === setup.direction) {
    const totalVol = Number((existingPos.vol + orderVol).toFixed(volDecimals));
    const totalCost = Number((existingPos.cost + cost).toFixed(2));
    existingPos.entry_price = Number((totalCost / totalVol).toPrecision(6));
    existingPos.vol = totalVol;
    existingPos.volume = totalVol;
    existingPos.cost = totalCost;
    existingPos.current_price = execPrice;
    existingPos.txid = txid;
  } else {
    book.positions.push({
      pair: cleanPair,
      type: side,
      side: setup.direction,
      vol: orderVol,
      volume: orderVol,
      cost,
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
    time: nowMs,
    pair: cleanPair,
    type: side,
    price: execPrice,
    vol: orderVol,
    cost,
    fee: totalFriction,
    status: 'filled',
  });
  if (book.history.length > 100) book.history.length = 100;

  setStrategyPaperBracket(sid, cleanPair, {
    entryPrice: execPrice,
    stopLossPrice: setup.stopLoss,
    takeProfitPrice: setup.takeProfit,
    isBreakEven: false,
    side: setup.direction,
  });

  const syncedBook = syncStrategyBookWithMarket(book);
  mirrorBookToCliLedger(syncedBook);
  paperExecutionBridge.totalOrdersBridged++;
  paperExecutionBridge.totalVolumeBridgedUsd += cost;

  const cliCommand = `kraken paper ${side} ${cleanPair} ${orderVol} --price ${execPrice}`;
  pushJournalEntry({
    id: `JRN-DL-${nowMs}`,
    timestamp: nowMs,
    text: `[${params.sourceLoop} ${targetExchange}] ${setup.direction} ${orderVol} ${cleanPair} @ $${execPrice} (${params.confidenceLabel} · Fee $${feeUsd.toFixed(2)} + Slip $${slippageUsd.toFixed(2)} · SL ${setup.stopLossStr} · TP ${setup.takeProfitStr})`,
    txid,
    command: cliCommand,
  });

  broadcastSwarmJson({
    type: 'PAPER_BRIDGE_EXECUTED',
    payload: {
      strategyId: syncedBook.strategyId,
      redisKey: syncedBook.redisKey,
      txid,
      signalId: params.decisionId,
      cliCommand,
      pair: cleanPair,
      side,
      volume: orderVol,
      price: execPrice,
      cost,
      fee: totalFriction,
      newNav: syncedBook.current_value,
      cash: syncedBook.cash,
      timestamp: nowMs,
    },
  });

  return buildRecord(
    'EXECUTED',
    `${setup.direction} auf ${targetExchange} (${params.confidenceLabel} · Fee ${takerFeePct}% + Slip ${slippagePct}% abgezogen)`,
    orderVol,
    cost,
    feeUsd,
    slippageUsd,
    'FILL'
  );
}
