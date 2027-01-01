import emaCrossStrategyPine from '../../strategies/pine/ema_cross_strategy.pine';
import rsiReversionIndicatorPine from '../../strategies/pine/rsi_reversion_indicator.pine';

export interface StaticBundledPineScript {
  id: string;
  fileName: string;
  title: string;
  kind: 'strategy' | 'indicator';
  source: string;
}

/**
 * Statically ES-imported .pine scripts bundled directly via Vite raw loader
 * and TypeScript ambient *.pine module declarations.
 */
export const STATIC_BUNDLED_PINE_SCRIPTS: StaticBundledPineScript[] = [
  {
    id: 'static-ema-cross',
    fileName: 'ema_cross_strategy.pine',
    title: 'OMEGA EMA Cross Reference',
    kind: 'strategy',
    source: emaCrossStrategyPine,
  },
  {
    id: 'static-rsi-reversion',
    fileName: 'rsi_reversion_indicator.pine',
    title: 'OMEGA RSI Reversion Signals',
    kind: 'indicator',
    source: rsiReversionIndicatorPine,
  },
];
