/** Self-test for the backtesting engine: run from repo root via
 *  node_modules/.bin/tsx scripts/backtest-selftest.ts */
import { generateSyntheticCandles } from '../src/engine/candleLoader';
import { runBacktest } from '../src/engine/backtestEngine';
import type { BacktestConfig } from '../src/types/backtest';

const candles = generateSyntheticCandles('BTC/USD', 3000, 60);

for (const includeJudge of [false, true]) {
  for (const strategy of ['trend', 'meanreversion'] as const) {
    const cfg: BacktestConfig = {
      symbol: 'BTC/USD',
      strategy,
      strategyParams: {},
      candleIntervalMin: 60,
      initialNavUsd: 10000,
      feeBps: 5,
      slippageBps: 3,
      allowShort: true,
      maxConcurrentPositions: 1,
      warmupCandles: 50,
      includeJudge,
    };
    const r = runBacktest(candles, cfg);
    console.log(
      `${strategy.padEnd(14)} judge=${includeJudge ? 'ON ' : 'OFF'} candles=${r.candlesUsed} trades=${r.metrics.totalTrades} ` +
        `winRate=${(r.metrics.winRate * 100).toFixed(0)}% PF=${r.metrics.profitFactor} ` +
        `ret=${r.metrics.totalReturnPct.toFixed(2)}% maxDD=${r.metrics.maxDrawdownPct.toFixed(2)}% ` +
        `sharpe=${r.metrics.sharpeRatio.toFixed(2)} sortino=${r.metrics.sortinoRatio.toFixed(2)} ` +
        (r.judge ? `| judge: ${r.judge.adjudicated} adj, ${r.judge.rejected} rej, avgScale=${r.judge.avgScaleFactor}` : '')
    );
  }
}
console.log('SELFTEST OK');
