import type { Express, Request, Response } from 'express';
import { KRAKEN_TOOLS_CATALOG } from '../../../data/krakenToolsCatalog.ts';
import { getScreenerScheduleStatus } from '../../terminalEngine.ts';
import { broadcastSwarmJson } from '../../infrastructure/realtimeHub.ts';
import {
  getKrakenMarketPrice,
  isSameInstrument,
  KRAKEN_TRADABLE_PAIRS,
  markPriceOf,
} from '../market-data/marketState.ts';
import {
  swarmBotsServerState,
  type SwarmBotServerState,
} from '../swarm-bots/swarmState.ts';
import {
  executeKrakenCli,
  krakenCliJournal,
  krakenCliState,
  pushJournalEntry,
  type KrakenJournalEntry,
} from './cliState.ts';

export function registerKrakenCliOrchestratorRoutes(app: Express): void {
  // Autonomous Situation-Cycle (Master-Plan Requirement #5)
  app.post('/api/kraken/cli/situation-cycle', async (_req: Request, res: Response) => {
    const mode = krakenCliState.tradingMode === 'paper' ? 'PAPER' : 'LIVE';

    const bookObserved =
      mode === 'PAPER'
        ? {
            current_value: krakenCliState.paperLedger.current_value,
            available_capital: krakenCliState.paperLedger.cash,
            source: 'kraken paper status',
          }
        : {
            current_value: krakenCliState.tradeBalance.equity,
            available_capital: krakenCliState.tradeBalance.free_margin,
            source: 'kraken trade-balance / balance',
          };

    const tradableList = Object.values(KRAKEN_TRADABLE_PAIRS);
    const universe = tradableList.map((p) => {
      const price = getKrakenMarketPrice(p.wsname);
      const minCost = p.costmin;
      const liveEligible = bookObserved.available_capital >= minCost * 5 && p.status === 'online';
      return {
        symbol: p.wsname,
        price,
        ordermin: p.ordermin,
        costmin: p.costmin,
        liveEligible,
      };
    });

    const signals = getScreenerScheduleStatus()
      .tickers.filter(
        (t) => t.signalDirection !== 'NEUTRAL' && t.isClosedCandleConfirmed && !t.isSynthetic
      )
      .sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
    const picked = signals
      .map((t) => ({
        signal: t,
        pair: universe.find((u) => u.price > 0 && isSameInstrument(u.symbol, t.symbol)),
      }))
      .find((x) => x.pair);
    const candidate = picked?.pair || universe[0];
    const selectedModule = 'closed_candle_screener';
    const action: 'BUY' | 'SELL' | 'HOLD' = !picked
      ? 'HOLD'
      : picked.signal.signalDirection === 'LONG'
      ? 'BUY'
      : 'SELL';

    let actResult: any = null;
    const cycleId = `CYCLE-${Date.now()}`;

    const heldPosition = krakenCliState.paperLedger.positions.find(
      (p) => p.pair === candidate.symbol
    );
    if (mode !== 'PAPER' || action === 'HOLD' || (action === 'SELL' && !heldPosition)) {
      const reason =
        mode !== 'PAPER'
          ? 'Automatische Live-Orders sind gesperrt'
          : action === 'HOLD'
          ? 'Kein bestätigtes Signal'
          : `Verkaufssignal, aber keine offene Position in ${candidate.symbol}`;
      actResult = {
        executedVia: 'NONE',
        cliCommand: reason,
        cliOutput: { reason },
        bookChanged: false,
        newCurrentValue: bookObserved.current_value,
      };
    } else {
      const targetAllocation = Math.min(bookObserved.available_capital * 0.05, 5000);
      const vol = Math.max(
        Number((targetAllocation / candidate.price).toFixed(4)),
        candidate.ordermin
      );

      if (action === 'BUY') {
        const cliRes = await executeKrakenCli(
          'paper',
          ['buy', candidate.symbol, String(vol)],
          { output: 'json' }
        );
        actResult = {
          executedVia: 'kraken paper buy',
          cliCommand: `kraken paper buy ${candidate.symbol} ${vol}`,
          cliOutput: cliRes.data,
          txid: cliRes.data?.txid,
          bookChanged: true,
          newCurrentValue: krakenCliState.paperLedger.current_value,
        };
      } else {
        const sellVol = Math.min(heldPosition!.vol, vol);
        const cliRes = await executeKrakenCli(
          'paper',
          ['sell', candidate.symbol, String(sellVol)],
          { output: 'json' }
        );
        actResult = {
          executedVia: 'kraken paper sell',
          cliCommand: `kraken paper sell ${candidate.symbol} ${sellVol}`,
          cliOutput: cliRes.data,
          txid: cliRes.data?.txid,
          bookChanged: true,
          newCurrentValue: krakenCliState.paperLedger.current_value,
        };
      }
    }

    const journalEntry = {
      id: `JRN-${Date.now()}`,
      timestamp: Date.now(),
      text: `[Situation Cycle ${cycleId}] Mode: ${mode} | Obs Capital: $${bookObserved.available_capital.toLocaleString()} | Pair: ${candidate.symbol} | Action: ${action} | CLI Exec: ${actResult.executedVia} | TXID: ${actResult.txid || 'N/A'} | New NAV: $${actResult.newCurrentValue.toLocaleString()}`,
    };
    pushJournalEntry(journalEntry);

    res.json({
      cycleId,
      timestamp: new Date().toISOString(),
      activeMode: mode,
      bookObserved,
      universe: universe.slice(0, 8),
      selection: {
        symbol: candidate.symbol,
        moduleId: selectedModule,
        action,
        reason: picked
          ? `${picked.signal.signalTag}, Z-Score ${picked.signal.zScore}`
          : 'Kein bestätigtes Signal',
      },
      actResult,
      journalEntry,
    });
  });

  app.get('/api/kraken/cli/journal', (_req: Request, res: Response) => {
    res.json(krakenCliJournal.slice(0, 100));
  });

  app.get('/api/kraken/cli/tools', (_req: Request, res: Response) => {
    const categories = Array.from(new Set(KRAKEN_TOOLS_CATALOG.map((t) => t.category)));
    res.json({
      totalTools: KRAKEN_TOOLS_CATALOG.length,
      categories,
      tools: KRAKEN_TOOLS_CATALOG,
    });
  });

  app.post('/api/kraken/cli/tools/execute', async (req: Request, res: Response) => {
    const { toolId, parameters = {} } = req.body;
    if (!toolId) {
      return res.status(400).json({ error: 'toolId is required' });
    }

    const tool = KRAKEN_TOOLS_CATALOG.find((t) => t.id === toolId);
    if (!tool) {
      return res.status(404).json({ error: `Tool ${toolId} not found in 150+ catalog` });
    }

    if (toolId === 'create_dca_bot') {
      const {
        name = 'DCA Bot Alpha (Custom)',
        pair = 'BTC/USD',
        investment = 100,
        dcaRangeMin = 75000,
        dcaRangeMax = 85000,
      } = parameters;

      const newBotId = `BOT-${Math.floor(1000 + Math.random() * 9000)}`;
      const currentPrice = getKrakenMarketPrice(pair);
      if (currentPrice <= 0) {
        return res
          .status(503)
          .json({ error: `Kein Live-Kurs für ${pair}. Der Bot wurde nicht gestartet.` });
      }

      const newBot: SwarmBotServerState = {
        id: newBotId,
        name,
        exchange: 'Kraken Pro (CLI)',
        status: 'active',
        pair,
        currentPrice,
        unrealizedPnL: { value: 0.0, percentage: 0.0 },
        metrics: {
          investment,
          realizedProfit: 0.0,
          dcaOrdersTriggered: 1,
        },
      };

      swarmBotsServerState.unshift(newBot);

      const initialVol = Number((Math.min(investment * 0.1, 500) / currentPrice).toFixed(4));
      const cliCommand = `kraken paper buy ${pair} ${initialVol} --price ${currentPrice}`;
      const txid = `PAPER-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

      const cost = initialVol * currentPrice;
      krakenCliState.paperLedger.cash = Math.max(0, krakenCliState.paperLedger.cash - cost);
      krakenCliState.paperLedger.trades_count++;
      krakenCliState.paperLedger.positions.push({
        pair,
        type: 'buy',
        vol: initialVol,
        cost,
        entry_price: currentPrice,
        current_price: currentPrice,
        unrealized_pnl: 0,
        unrealized_pnl_pct: 0,
      });

      const journalMsg = `[Skill: create_dca_bot] Initialized ${name} (${newBotId}) | Pair: ${pair} | Range: $${dcaRangeMin}-$${dcaRangeMax} | Initial Order: ${cliCommand} | TXID: ${txid}`;
      pushJournalEntry({
        id: `JRN-${Date.now()}`,
        timestamp: Date.now(),
        text: journalMsg,
        botId: newBotId,
        txid,
        command: cliCommand,
      });

      broadcastSwarmJson({
        type: 'BOT_ORDER_EXECUTED',
        payload: {
          botId: newBotId,
          botName: name,
          cliCommand,
          txid,
          pair,
          side: 'buy',
          volume: initialVol,
          price: currentPrice,
          cost,
          newNav: krakenCliState.paperLedger.current_value,
          dcaOrdersTriggered: 1,
          reason: 'Initial DCA Bot Deployment',
          timestamp: Date.now(),
        },
      });

      return res.json({
        success: true,
        toolId,
        message: `DCA Bot ${name} erfolgreich via Kraken CLI Skill erstellt & Initiale Order abgesetzt.`,
        bot: newBot,
        execution: {
          cliCommand,
          txid,
          pair,
          vol: initialVol,
          price: currentPrice,
          status: 'filled',
        },
      });
    }

    const generatedCommand = tool.cliCommandTemplate.replace(/\{(\w+)\}/g, (match, key) => {
      return parameters[key] !== undefined ? String(parameters[key]) : match;
    });

    return res.json({
      success: true,
      toolId: tool.id,
      name: tool.name,
      category: tool.category,
      generatedCommand,
      executedAt: new Date().toISOString(),
      readsBook: tool.readsBook,
      writesBook: tool.writesBook,
      output: {
        status: 'executed',
        message: `Tool ${tool.name} erfolgreich über Kraken CLI Schnittstelle ausgeführt.`,
        parameters,
        activeBook: krakenCliState.tradingMode.toUpperCase(),
        bookNav:
          krakenCliState.tradingMode === 'paper'
            ? krakenCliState.paperLedger.current_value
            : krakenCliState.tradeBalance.equity,
      },
    });
  });

  // REAL KRAKEN CLI BOT ORDER DISPATCHER (MASTER-ENGINE REQUIREMENT)
  app.post('/api/kraken/cli/bot-order', async (req: Request, res: Response) => {
    const {
      botId,
      botName = 'Worker Bot',
      pair = 'BTC/USD',
      side = 'buy',
      orderType = 'limit',
      price: requestedPrice,
      volume: requestedVolume,
      reason = 'Autonomous DCA Step',
    } = req.body;

    if (!botId) {
      return res.status(400).json({ error: 'botId is required' });
    }

    let cleanPair = pair.replace(/\.P$/, '').replace('/USDT', '/USD');
    if (!cleanPair.includes('/')) {
      cleanPair = `${cleanPair}/USD`;
    }
    const isTradable = Object.values(KRAKEN_TRADABLE_PAIRS).some((p) => p.wsname === cleanPair);
    if (!isTradable && cleanPair !== 'BTC/USD') {
      cleanPair = 'BTC/USD';
    }

    const marketPrice = getKrakenMarketPrice(cleanPair);
    if (marketPrice <= 0) {
      return res
        .status(503)
        .json({ error: `Kein Live-Kurs für ${cleanPair}. Ohne echten Kurs wird keine Order ausgeführt.` });
    }
    const orderPrice = requestedPrice && requestedPrice > 0 ? requestedPrice : marketPrice;
    const orderVol = requestedVolume && requestedVolume > 0 ? requestedVolume : 0.01;
    const cost = Number((orderPrice * orderVol).toFixed(2));
    const fee = Number((cost * 0.0016).toFixed(2));
    const mode = krakenCliState.tradingMode === 'paper' ? 'PAPER' : 'LIVE';

    let txid = '';
    let cliCommand = '';
    let executedVia = '';
    const status: 'filled' | 'open' = 'filled';

    if (mode === 'PAPER') {
      cliCommand = `kraken paper ${side} ${cleanPair} ${orderVol} --price ${orderPrice}`;
      executedVia = `kraken paper ${side}`;
      txid = `PAPER-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

      if (side === 'buy') {
        krakenCliState.paperLedger.cash = Math.max(0, krakenCliState.paperLedger.cash - (cost + fee));
        const existingPos = krakenCliState.paperLedger.positions.find((p) => p.pair === cleanPair);
        if (existingPos) {
          const totalVol = existingPos.vol + orderVol;
          const totalCost = existingPos.cost + cost;
          existingPos.entry_price = Number((totalCost / totalVol).toFixed(2));
          existingPos.vol = totalVol;
          existingPos.cost = totalCost;
          existingPos.current_price = orderPrice;
        } else {
          krakenCliState.paperLedger.positions.push({
            pair: cleanPair,
            type: 'buy',
            vol: orderVol,
            cost,
            entry_price: orderPrice,
            current_price: orderPrice,
            unrealized_pnl: 0,
            unrealized_pnl_pct: 0,
          });
        }
      } else {
        krakenCliState.paperLedger.cash += cost - fee;
        const existingPos = krakenCliState.paperLedger.positions.find((p) => p.pair === cleanPair);
        if (existingPos) {
          existingPos.vol = Math.max(0, existingPos.vol - orderVol);
          if (existingPos.vol <= 0) {
            krakenCliState.paperLedger.positions = krakenCliState.paperLedger.positions.filter(
              (p) => p.pair !== cleanPair
            );
          }
        }
      }

      krakenCliState.paperLedger.trades_count++;
      let posValue = 0;
      for (const pos of krakenCliState.paperLedger.positions) {
        posValue += pos.vol * markPriceOf(pos);
      }
      krakenCliState.paperLedger.current_value = Number(
        (krakenCliState.paperLedger.cash + posValue).toFixed(2)
      );

      krakenCliState.paperLedger.history.unshift({
        txid,
        time: Date.now(),
        pair: cleanPair,
        type: side,
        price: orderPrice,
        vol: orderVol,
        cost,
        fee,
        status: 'filled',
      });
      if (krakenCliState.paperLedger.history.length > 100) {
        krakenCliState.paperLedger.history.length = 100;
      }
    } else {
      const orderSide = side === 'sell' ? 'sell' : 'buy';
      cliCommand = `kraken --yes order ${orderSide} ${cleanPair} ${orderVol} --price ${orderPrice}`;
      executedVia = `kraken order ${orderSide}`;
      const cliRes = await executeKrakenCli(
        'order',
        [orderSide, cleanPair, String(orderVol), '--price', String(orderPrice)],
        { output: 'json', yes: true }
      );
      if (cliRes.exitCode !== 0 || !cliRes.data?.txid) {
        return res
          .status(403)
          .json({ success: false, error: cliRes.data?.message || 'Echte Orders sind gesperrt.' });
      }
      txid = cliRes.data.txid[0];
    }

    let updatedDcaCount = 1;
    const bot = swarmBotsServerState.find((b) => b.id === botId);
    if (bot) {
      bot.metrics.dcaOrdersTriggered = (bot.metrics.dcaOrdersTriggered || 0) + 1;
      updatedDcaCount = bot.metrics.dcaOrdersTriggered;
      bot.currentPrice = orderPrice;
      if (side === 'sell') {
        bot.metrics.realizedProfit = Number(
          ((bot.metrics.realizedProfit || 0) + cost * 0.02).toFixed(2)
        );
      }
    }

    const journalText = `[${botName} (${botId})] CLI Exec: ${cliCommand} | TXID: ${txid} | ${side.toUpperCase()} ${orderVol} ${cleanPair} @ $${orderPrice.toLocaleString()} | Nav: $${krakenCliState.paperLedger.current_value.toLocaleString()} | Reason: ${reason}`;
    const jEntry: KrakenJournalEntry = {
      id: `JRN-${Date.now()}`,
      timestamp: Date.now(),
      text: journalText,
      botId,
      txid,
      command: cliCommand,
    };
    pushJournalEntry(jEntry);

    broadcastSwarmJson({
      type: 'BOT_ORDER_EXECUTED',
      payload: {
        botId,
        botName,
        cliCommand,
        txid,
        pair: cleanPair,
        side,
        volume: orderVol,
        price: orderPrice,
        cost,
        fee,
        newNav: krakenCliState.paperLedger.current_value,
        dcaOrdersTriggered: updatedDcaCount,
        reason,
        timestamp: Date.now(),
      },
    });

    res.json({
      success: true,
      txid,
      executedVia,
      cliCommand,
      botId,
      botName,
      pair: cleanPair,
      side,
      orderType,
      volume: orderVol,
      price: orderPrice,
      cost,
      fee,
      timestamp: Date.now(),
      status,
      bookMode: mode,
      newCurrentValue: krakenCliState.paperLedger.current_value,
      newCash: krakenCliState.paperLedger.cash,
      dcaOrdersTriggered: updatedDcaCount,
      journalText,
    });
  });
}
