/**
 * Omega-NIO overnight optimizer — fills the 02:30 Berlin GA slot already.
 *
 * Until the full genetic algorithm (worker_threads) lands, this runs a
 * deterministic grid search over the strategy genome (BacktestStrategyParams)
 * with judge-in-the-loop fitness, checkpoints the best genome to
 * data/optimizer-checkpoint.json and merges prior checkpoints (resume).
 *
 * Usage:
 *   tsx scripts/omega-optimize.ts                (full grid, BTC/USD trend)
 *   tsx scripts/omega-optimize.ts meanreversion ETH/USD
 */
import fs from 'fs';
import path from 'path';
import { loadCandles } from '../src/engine/candleLoader';
import { runBacktest } from '../src/engine/backtestEngine';
import type { BacktestConfig, BacktestStrategyId, BacktestStrategyParams } from '../src/types/backtest';

const strategy = (process.argv[2] as BacktestStrategyId) || 'trend';
const symbol = process.argv[3] || 'BTC/USD';
const CHECKPOINT = path.join('data', 'optimizer-checkpoint.json');

const GENOME_SPACE: Record<keyof BacktestStrategyParams, number[]> = {
  fastSma: [5, 8, 13],
  slowSma: [21, 34, 50],
  zEntry: [1.5, 2.0, 2.5],
  takeProfitPct: [1.5, 2.5, 4.0],
  stopLossPct: [1.0, 1.5, 2.5],
  maxHoldCandles: [24, 48, 96],
  confidenceBase: [0.6],
};

interface Checkpoint {
  updatedAt: string;
  symbol: string;
  strategy: string;
  evaluated: number;
  best: { genome: BacktestStrategyParams; fitness: number; metrics: Record<string, number> } | null;
}

function fitness(sharpe: number, pf: number, maxDD: number, trades: number): number {
  if (trades < 5) return -999; // reject degenerate runs
  const pfTerm = Math.min(pf, 3) / 3;
  const ddPenalty = maxDD > 10 ? (maxDD - 10) * 0.15 : 0;
  return sharpe * pfTerm - ddPenalty;
}

function* genomeGrid(): Generator<BacktestStrategyParams> {
  const keys = Object.keys(GENOME_SPACE) as (keyof BacktestStrategyParams)[];
  const idx = new Array(keys.length).fill(0);
  const total = keys.reduce((a, k) => a * GENOME_SPACE[k].length, 1);
  for (let n = 0; n < total; n++) {
    const g = {} as BacktestStrategyParams;
    keys.forEach((k, i) => (g[k] = GENOME_SPACE[k][idx[i]]));
    // validity: fastSma < slowSma, tp > sl
    if (g.fastSma < g.slowSma && g.takeProfitPct > g.stopLossPct) yield g;
    for (let i = keys.length - 1; i >= 0; i--) {
      idx[i]++;
      if (idx[i] < GENOME_SPACE[keys[i]].length) break;
      idx[i] = 0;
    }
  }
}

async function main() {
  console.log(`OMEGA-NIO OPTIMIZER (grid) — ${symbol} / ${strategy} — ${new Date().toISOString()}`);
  const load = await loadCandles(symbol, 60);
  console.log(`Candles: ${load.candles.length} (${load.dataSource})`);

  const prev: Checkpoint | null = fs.existsSync(CHECKPOINT)
    ? JSON.parse(fs.readFileSync(CHECKPOINT, 'utf-8'))
    : null;
  if (prev?.best) {
    console.log(`Resuming. Prior best fitness=${prev.best.fitness.toFixed(3)} genome=${JSON.stringify(prev.best.genome)}`);
  }

  let best: Checkpoint['best'] = prev?.symbol === symbol && prev?.strategy === strategy ? prev.best : null;
  let evaluated = 0;

  for (const genome of genomeGrid()) {
    const cfg: BacktestConfig = {
      symbol, strategy, strategyParams: genome, candleIntervalMin: 60,
      initialNavUsd: 10000, feeBps: 5, slippageBps: 3, allowShort: true,
      maxConcurrentPositions: 1, warmupCandles: 50, includeJudge: true,
    };
    const r = runBacktest(load.candles, cfg);
    const f = fitness(r.metrics.sharpeRatio, r.metrics.profitFactor, r.metrics.maxDrawdownPct, r.metrics.totalTrades);
    evaluated++;
    if (!best || f > best.fitness) {
      best = {
        genome, fitness: Math.round(f * 1000) / 1000,
        metrics: {
          sharpe: r.metrics.sharpeRatio, pf: r.metrics.profitFactor,
          retPct: r.metrics.totalReturnPct, maxDD: r.metrics.maxDrawdownPct,
          trades: r.metrics.totalTrades, winRate: r.metrics.winRate,
        },
      };
      console.log(`  new best @${evaluated}: fitness=${f.toFixed(3)} sharpe=${r.metrics.sharpeRatio.toFixed(2)} ret=${r.metrics.totalReturnPct.toFixed(2)}% genome=${JSON.stringify(genome)}`);
    }
  }

  const ckpt: Checkpoint = { updatedAt: new Date().toISOString(), symbol, strategy, evaluated, best };
  fs.mkdirSync('data', { recursive: true });
  fs.writeFileSync(CHECKPOINT, JSON.stringify(ckpt, null, 2));
  console.log(`\nDONE. ${evaluated} genomes evaluated. Checkpoint: ${CHECKPOINT}`);
  console.log('BEST:', JSON.stringify(best, null, 2));
}

main().catch((e) => {
  console.error('OPTIMIZER FAILED:', e?.message || e);
  process.exit(1);
});
