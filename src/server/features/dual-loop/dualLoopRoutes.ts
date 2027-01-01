import type { Express, Request, Response } from 'express';
import type {
  DualLoopPaperExecutionRecord,
  DualLoopTrigger,
} from '../../../types/terminal.ts';
import {
  getSnapshotForSymbol,
  tickLeadLagWatcher,
} from '../../ccxtLeadLagWatcher.ts';
import {
  DecisionJudgeError,
  evaluateDecisionJudge,
} from '../../decisionJudgeEngine.ts';
import {
  buildTradeSetupForDirection,
  runLoop1NewsDebate,
  runLoop2HindsightAudit,
} from '../../multiAgentDebateEngine.ts';
import {
  deleteLessonRule,
  getDualLoopConfig,
  getMultiAgentDualLoopState,
  recordDualLoopExecution,
  recordLessonHit,
  toggleLessonArmed,
  updateDebateExecutionRecord,
  updateDualLoopConfig,
} from '../../multiAgentStore.ts';
import { fetchFinanceNewsFeed } from '../../pionexAndNewsEngine.ts';
import { getKrakenMarketPrice } from '../market-data/marketState.ts';
import { buildStudioMarketSnapshot } from '../market-intelligence/marketIntelligenceRoutes.ts';
import { executeDualLoopPaperOrder } from '../paper-trading/dualLoopOrderExecutor.ts';

export function registerDualLoopRoutes(app: Express): void {
  app.get('/api/agents/dual-loop', (_req: Request, res: Response) => {
    res.json(getMultiAgentDualLoopState());
  });

  app.post('/api/agents/dual-loop/config', (req: Request, res: Response) => {
    const cfg = updateDualLoopConfig(req.body || {});
    res.json({
      config: cfg,
      state: getMultiAgentDualLoopState(),
    });
  });

  app.post('/api/agents/dual-loop/debate', async (req: Request, res: Response) => {
    try {
      const activeSymbol =
        typeof req.body?.activeSymbol === 'string' && req.body.activeSymbol.trim()
          ? req.body.activeSymbol.trim().toUpperCase()
          : 'BTC/USD';
      const headline =
        typeof req.body?.headline === 'string' ? req.body.headline.trim() : '';
      const newsSource =
        typeof req.body?.newsSource === 'string' ? req.body.newsSource.trim() : '';
      const rawTrigger = String(req.body?.trigger || 'MANUAL').toUpperCase();
      const trigger: DualLoopTrigger =
        rawTrigger === 'NEWS' ||
        rawTrigger === 'TELEPROMPTER' ||
        rawTrigger === 'RVOL_SPIKE' ||
        rawTrigger === 'FAST_TRACK'
          ? rawTrigger
          : 'MANUAL';

      const existingIdsBefore = new Set(
        getMultiAgentDualLoopState().debateHistory.map((d) => d.id)
      );
      const snapshot = await buildStudioMarketSnapshot(activeSymbol);
      const decision = await runLoop1NewsDebate({
        activeSymbol,
        headline,
        newsSource,
        trigger,
        screener: snapshot.screener,
        cmc: snapshot.cmc,
        pionex: snapshot.pionex,
        news: snapshot.news,
        livePriceGetter: getKrakenMarketPrice,
      });

      const isDeduplicated = existingIdsBefore.has(decision.id);
      const cfg = getDualLoopConfig();
      if (
        !isDeduplicated &&
        decision.tradeSetup &&
        decision.judge.decision !== 'NO_TRADE' &&
        cfg.autoExecuteJudge
      ) {
        if (decision.judge.confidence < cfg.minJudgeConfidence) {
          const skippedRec: DualLoopPaperExecutionRecord = {
            id: `DL-EX-${Date.now()}-CONF`,
            decisionId: decision.id,
            sourceLoop: 'LOOP_1_DEBATE',
            timestamp: Date.now(),
            timeFormatted: new Date().toLocaleTimeString('de-DE', { hour12: false }),
            symbol: decision.tradeSetup.symbol,
            targetExchange: decision.judge.target_exchange === 'CCXT' ? 'CCXT' : 'PIONEX',
            side: decision.tradeSetup.direction === 'LONG' ? 'buy' : 'sell',
            direction: decision.tradeSetup.direction,
            price: decision.tradeSetup.entryPrice,
            vol: 0,
            costUsd: 0,
            feeUsd: 0,
            slippageUsd: 0,
            takerFeePctApplied:
              decision.judge.target_exchange === 'CCXT'
                ? cfg.ccxtTakerFeePct
                : cfg.pionexTakerFeePct,
            slippagePctApplied: cfg.slippageEstPct,
            stopLoss: decision.tradeSetup.stopLoss,
            takeProfit: decision.tradeSetup.takeProfit,
            status: 'SKIPPED',
            reason: `Richter-Konfidenz ${Math.round(decision.judge.confidence * 100)}% unter Schwellenwert ${Math.round(cfg.minJudgeConfidence * 100)}%.`,
          };
          decision.executionRecord = skippedRec;
          updateDebateExecutionRecord(decision.id, skippedRec);
        } else {
          const targetExchange: 'CCXT' | 'PIONEX' =
            decision.judge.target_exchange === 'CCXT' ? 'CCXT' : 'PIONEX';
          const rec = executeDualLoopPaperOrder({
            decisionId: decision.id,
            sourceLoop: 'LOOP_1_DEBATE',
            setup: decision.tradeSetup,
            targetExchange,
            confidenceLabel: `Judge ${Math.round(decision.judge.confidence * 100)}%`,
            strategyId: req.body?.strategyId,
            initialCapital: req.body?.initialCapital,
            ruleId: decision.judge.applied_lesson_id || undefined,
          });
          decision.executionRecord = rec;
          updateDebateExecutionRecord(decision.id, rec);
        }
      }

      res.json({
        decision,
        state: getMultiAgentDualLoopState(),
        deduplicated: isDeduplicated,
      });
    } catch (err: any) {
      if (err instanceof DecisionJudgeError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
        return;
      }
      res.status(500).json({
        error: err?.message || 'Loop-1 News-Debatte fehlgeschlagen.',
      });
    }
  });

  app.post('/api/agents/decision-judge', async (req: Request, res: Response) => {
    try {
      const activeSymbol =
        typeof req.body?.symbol === 'string' && req.body.symbol.trim()
          ? req.body.symbol.trim().toUpperCase()
          : 'BTC/USDT';
      const headline =
        typeof req.body?.headline === 'string' ? req.body.headline.trim().slice(0, 260) : undefined;
      const extraTerminalContext =
        req.body?.terminalContext && typeof req.body.terminalContext === 'object'
          ? (req.body.terminalContext as Record<string, unknown>)
          : undefined;

      const snapshot = await buildStudioMarketSnapshot(activeSymbol);
      const lagSnap = getSnapshotForSymbol(activeSymbol);
      const cfg = getDualLoopConfig();
      const pionexMatch = snapshot.pionex.tickers.find(
        (p) => p.canonicalSymbol.toUpperCase() === activeSymbol
      );
      const livePrice =
        (lagSnap?.pionexPrice && lagSnap.pionexPrice > 0 ? lagSnap.pionexPrice : 0) ||
        (pionexMatch?.price && pionexMatch.price > 0 ? pionexMatch.price : 0) ||
        getKrakenMarketPrice(activeSymbol);

      const judge = await evaluateDecisionJudge({
        market: {
          symbol: activeSymbol,
          price: livePrice,
          volumeDelta5mPct: Number((lagSnap?.leadVenueMoveWindowPct ?? 0).toFixed(2)),
          change24hPct: Number((pionexMatch?.change24hPct ?? 0).toFixed(2)),
          pionexSpreadBps: lagSnap?.pionexSpreadBps ?? 4.0,
          pionexDepthUsd: lagSnap?.pionexDepthUsd ?? 50_000,
          ccxtLeadVenue: lagSnap?.leadVenue || 'NONE',
          ccxtSpreadBps: lagSnap?.spreadBps ?? 0,
          lagSec: lagSnap?.lagSec ?? 0,
          roundTripCostPct: Number((2 * cfg.pionexTakerFeePct + cfg.slippageEstPct).toFixed(3)),
          headline,
          newsSource: headline ? 'Terminal' : undefined,
          newsAgeSec: headline ? 5 : undefined,
          extraTerminalContext,
        },
        lessons: getMultiAgentDualLoopState().lessons.slice(0, 4),
      });

      const tradeSetup =
        judge.decision === 'NO_TRADE'
          ? null
          : buildTradeSetupForDirection(
              activeSymbol,
              judge.decision === 'EXECUTE_LONG' ? 'LONG' : 'SHORT',
              livePrice,
              judge.confidence
            );

      res.json({ judge, tradeSetup, price: livePrice, symbol: activeSymbol });
    } catch (err: any) {
      if (err instanceof DecisionJudgeError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
        return;
      }
      res.status(500).json({
        error: err?.message || 'gemini-decision-2 Auswertung fehlgeschlagen.',
      });
    }
  });

  app.post('/api/agents/dual-loop/hindsight', async (req: Request, res: Response) => {
    try {
      const activeSymbol =
        typeof req.body?.activeSymbol === 'string' && req.body.activeSymbol.trim()
          ? req.body.activeSymbol.trim().toUpperCase()
          : 'BTC/USD';

      const snapshots = await tickLeadLagWatcher();
      const baseAsset = activeSymbol.split('/')[0].replace(/USDT.*$/, '');
      const snap =
        snapshots.find((s) => s.baseAsset === baseAsset && s.marketType === 'SPOT') ||
        snapshots.find((s) => s.baseAsset === baseAsset) ||
        snapshots[0];

      if (!snap) {
        res.status(400).json({ error: 'Noch kein CCXT vs. Pionex Live-Snapshot verfügbar.' });
        return;
      }

      const cfg = getDualLoopConfig();
      const newsFeed = await fetchFinanceNewsFeed(false).catch(() => ({ items: [] as any[] }));
      const parallelHeadlines = (newsFeed.items || [])
        .filter(
          (n: any) =>
            String(n.symbol || '').toUpperCase().includes(snap.baseAsset) ||
            String(n.title || '').toUpperCase().includes(snap.baseAsset)
        )
        .slice(0, 3)
        .map((n: any) => `[${n.sourceLabel || n.provider}] ${n.title}`);

      const audit = await runLoop2HindsightAudit(
        {
          canonicalSymbol: snap.canonicalSymbol,
          baseAsset: snap.baseAsset,
          marketType: snap.marketType,
          ccxtVenue: snap.leadVenue,
          ccxtSpikePct: snap.leadVenueMoveWindowPct || Number((snap.spreadBps / 100).toFixed(2)),
          ccxtWindowSec: cfg.leadLagWindowSec,
          ccxtTimestamp: snap.leadVenueTimestamp,
          pionexFollowPct: snap.pionexMoveWindowPct,
          pionexTimestamp: snap.pionexTimestamp,
          lagSec: snap.lagSec || 1.5,
          spreadBps: snap.spreadBps,
          takerFeeRoundTripPct: Number((2 * cfg.pionexTakerFeePct).toFixed(3)),
          slippageEstPct: cfg.slippageEstPct,
          depthUsd: snap.pionexDepthUsd,
          pionexPrice: snap.pionexPrice,
          ccxtPrice: snap.leadVenuePrice,
          missReason: `Manueller Hindsight-Audit für ${snap.canonicalSymbol}: ${snap.leadVenue.toUpperCase()} vs. Pionex Spread ${snap.spreadBps.toFixed(1)} bps, Netto-Edge ${snap.estNetEdgePct.toFixed(3)}%.`,
        },
        parallelHeadlines
      );

      res.json({
        audit,
        state: getMultiAgentDualLoopState(),
      });
    } catch (err: any) {
      res.status(500).json({
        error: err?.message || 'Hindsight Post-Mortem Audit fehlgeschlagen.',
      });
    }
  });

  app.post('/api/agents/dual-loop/lessons/:id/toggle', (req: Request, res: Response) => {
    const lessonId = String(req.params.id || '').trim();
    if (!lessonId) {
      res.status(400).json({ error: 'Regel-ID fehlt.' });
      return;
    }
    const armed = typeof req.body?.armed === 'boolean' ? req.body.armed : undefined;
    const updated = toggleLessonArmed(lessonId, armed);
    if (!updated) {
      res.status(404).json({ error: 'Lesson-Regel nicht gefunden.' });
      return;
    }
    res.json({
      lesson: updated,
      state: getMultiAgentDualLoopState(),
    });
  });

  app.delete('/api/agents/dual-loop/lessons/:id', (req: Request, res: Response) => {
    const lessonId = String(req.params.id || '').trim();
    if (!lessonId) {
      res.status(400).json({ error: 'Regel-ID fehlt.' });
      return;
    }
    const deleted = deleteLessonRule(lessonId);
    if (!deleted) {
      res.status(404).json({ error: 'Lesson-Regel nicht gefunden.' });
      return;
    }
    res.json({
      deleted: true,
      state: getMultiAgentDualLoopState(),
    });
  });
}

let isLeadLagWatcherBusy = false;

export function runLeadLagWatcherCycle(): void {
  if (isLeadLagWatcherBusy) return;
  isLeadLagWatcherBusy = true;
  tickLeadLagWatcher({
    onFastTrackMatch: ({ rule, snapshot, direction }) => {
      const setup = buildTradeSetupForDirection(
        snapshot.canonicalSymbol,
        direction,
        snapshot.pionexPrice,
        0.88,
        Math.max(0.6, Math.abs(snapshot.leadVenueMoveWindowPct))
      );
      if (!setup) return;
      const targetExchange: 'CCXT' | 'PIONEX' = rule.preferredVenue === 'CCXT' ? 'CCXT' : 'PIONEX';
      const rec = executeDualLoopPaperOrder({
        decisionId: `FT-${Date.now()}-${rule.id}`,
        sourceLoop: 'LOOP_2_FAST_TRACK',
        setup,
        targetExchange,
        confidenceLabel: `Fast-Track (${rule.title})`,
        ruleId: rule.id,
      });
      recordDualLoopExecution(rec);
      if (rec.status === 'EXECUTED') {
        recordLessonHit(rule.id, snapshot.estNetEdgePct);
      }
    },
  })
    .catch((err) => {
      console.warn('[CCXT Lead-Lag Watcher] Poll Warnung:', err?.message || err);
    })
    .finally(() => {
      isLeadLagWatcherBusy = false;
    });
}
