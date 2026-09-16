/**
 * Omega-NIO scan CLI — mirrors Neo Trade Agent's run_trade_agent scan modes.
 *
 * Usage:
 *   tsx scripts/omega-scan.ts morning          (pre-market overview)
 *   tsx scripts/omega-scan.ts preopen          (same engine, pre-open slot)
 *   tsx scripts/omega-scan.ts market           (market-hours scan)
 *
 * Runs the backtest engine over the core universe x both strategies with
 * the judge enabled, prints a compact table and appends a JSON report to
 * logs/scan-<mode>-<date>.json. Works offline (synthetic GBM fallback).
 */
import fs from 'fs';
import path from 'path';
import { loadCandles } from '../src/engine/candleLoader';
import { runBacktest } from '../src/engine/backtestEngine';
import type { BacktestConfig, BacktestStrategyId } from '../src/types/backtest';

const mode = process.argv[2] || 'morning';
const UNIVERSE = ['BTC/USD', 'ETH/USD', 'SOL/USD'];
const STRATEGIES: BacktestStrategyId[] = ['trend', 'meanreversion'];

interface Row {
  symbol: string; strategy: string; candles: number; source: string;
  trades: number; winRate: number; pf: number; retPct: number; maxDD: number; sharpe: number;
  judgeRejected: number;
}

async function main() {
  const rows: Row[] = [];
  for (const symbol of UNIVERSE) {
    const load = await loadCandles(symbol, 60);
    for (const strategy of STRATEGIES) {
      const cfg: BacktestConfig = {
        symbol, strategy, strategyParams: {}, candleIntervalMin: 60,
        initialNavUsd: 10000, feeBps: 5, slippageBps: 3, allowShort: true,
        maxConcurrentPositions: 1, warmupCandles: 50, includeJudge: true,
      };
      const r = runBacktest(load.candles, cfg);
      r.dataSource = load.dataSource; // loader knows whether candles were real or synthetic
      rows.push({
        symbol, strategy, candles: r.candlesUsed, source: r.dataSource,
        trades: r.metrics.totalTrades, winRate: r.metrics.winRate,
        pf: r.metrics.profitFactor, retPct: r.metrics.totalReturnPct,
        maxDD: r.metrics.maxDrawdownPct, sharpe: r.metrics.sharpeRatio,
        judgeRejected: r.judge?.rejected || 0,
      });
    }
  }

  console.log(`\nOMEGA-NIO ${mode.toUpperCase()} SCAN  (${new Date().toISOString()})`);
  console.log('─'.repeat(118));
  console.log(
    'Symbol     Strategy        Src     Candles  Trades  Win%    PF     Ret%     MaxDD%   Sharpe  JudgeRej'
  );
  for (const r of rows) {
    console.log(
      `${r.symbol.padEnd(11)}${r.strategy.padEnd(16)}${r.source.slice(0, 7).padEnd(8)}` +
        `${String(r.candles).padEnd(9)}${String(r.trades).padEnd(8)}${((r.winRate * 100).toFixed(0) + '%').padEnd(8)}` +
        `${r.pf.toFixed(2).padEnd(8)}${r.retPct.toFixed(2).padEnd(9)}${r.maxDD.toFixed(2).padEnd(9)}` +
        `${r.sharpe.toFixed(2).padEnd(8)}${r.judgeRejected}`
    );
  }
  const best = rows.reduce((a, b) => (b.sharpe > a.sharpe ? b : a));
  console.log('─'.repeat(118));
  console.log(`BEST SETUP: ${best.symbol} / ${best.strategy} (Sharpe ${best.sharpe.toFixed(2)}, ${best.retPct.toFixed(2)}% ret)\n`);

  fs.mkdirSync('logs', { recursive: true });
  const file = path.join('logs', `scan-${mode}-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(file, JSON.stringify({ mode, at: new Date().toISOString(), rows }, null, 2));
  console.log(`Report: ${file}`);
}

main().catch((e) => {
  console.error('SCAN FAILED:', e?.message || e);
  process.exit(1);
});
