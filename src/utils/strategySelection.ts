import type { StrategyDefinition } from '../types/terminal';

/**
 * Resolves the next active strategy when the user switches strategies.
 * In Backtest mode (`preserveChartMarket: true`), the user's currently selected chart
 * symbol and timeframe are preserved so browsing or testing strategies never jumps
 * away from the chosen chart.
 */
export function resolveStrategySelection(
  nextStrategy: StrategyDefinition,
  currentStrategy: Pick<StrategyDefinition, 'symbol' | 'timeframe'> | null | undefined,
  options?: { preserveChartMarket?: boolean }
): StrategyDefinition {
  const activeSymbol = currentStrategy?.symbol?.trim();
  if (!options?.preserveChartMarket || !activeSymbol) {
    return nextStrategy;
  }

  return {
    ...nextStrategy,
    symbol: activeSymbol,
    timeframe: currentStrategy?.timeframe || nextStrategy.timeframe,
  };
}
