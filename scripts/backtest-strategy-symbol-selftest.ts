import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveStrategySelection } from '../src/utils/strategySelection';
import type { StrategyDefinition } from '../src/types/terminal';

const baseStrategy = (id: string, symbol: string, timeframe: StrategyDefinition['timeframe']): StrategyDefinition => ({
  id,
  name: `Strat ${id}`,
  symbol,
  timeframe,
  lookbackBars: 300,
  direction: 'BOTH',
  templateType: 'CUSTOM',
  idea: 'Test',
  initialCapital: 100,
  riskPerTradePct: 1,
  leverage: 5,
  feePct: 0.05,
  slippageBps: 2,
  slAtrMult: 1.5,
  tpRMultiple: 2.5,
  exitMode: 'TP_LADDER',
  maxConcurrentTrades: 5,
  advanced: {
    fastPeriod: 9,
    slowPeriod: 21,
    zScoreThreshold: 1.5,
    cosPhiThreshold: 0.65,
    profitLockGivebackR: 0.5,
    mfeQuantileWindow: 40,
    mfeQuantileTarget: 0.75,
    enableShadowEngine: false,
    maxSpreadBpsGuard: 25,
    slFirstStrictMode: true,
  },
  updatedAt: 1000,
});

const currentEth = baseStrategy('s-eth', 'ETH/USD', '5m');
const savedSol = baseStrategy('s-sol', 'SOL/USD', '1h');

// 1. In Backtest mode (preserveChartMarket: true), switching strategies must stay on the active chart symbol & timeframe
const kept = resolveStrategySelection(savedSol, currentEth, { preserveChartMarket: true });
assert.equal(kept.id, 's-sol', 'New strategy ID is selected');
assert.equal(kept.symbol, 'ETH/USD', 'Chart symbol stays locked on ETH/USD');
assert.equal(kept.timeframe, '5m', 'Chart timeframe stays locked on 5m');
assert.equal(savedSol.symbol, 'SOL/USD', 'Original strategy template object is not mutated');

// 2. Outside Backtest mode (default), strategy keeps its own symbol & timeframe
const jumped = resolveStrategySelection(savedSol, currentEth);
assert.equal(jumped.symbol, 'SOL/USD', 'Default mode uses selected strategy symbol');
assert.equal(jumped.timeframe, '1h', 'Default mode uses selected strategy timeframe');

// 3. Fallback when current strategy has empty symbol
const fallback = resolveStrategySelection(savedSol, { symbol: '   ', timeframe: '5m' }, { preserveChartMarket: true });
assert.equal(fallback.symbol, 'SOL/USD', 'Falls back to target strategy symbol if current symbol is blank');

// 4. Static wiring check in App.tsx for BacktestStudioWindow
const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
assert.equal(
  appSrc.includes('onSelectStrategy={(strat) => selectStrategy(strat, { preserveChartMarket: true })}'),
  true,
  'BacktestStudioWindow must pass preserveChartMarket: true when selecting a strategy'
);

console.log('ALL_BACKTEST_STRATEGY_SYMBOL_TESTS_PASSED');
