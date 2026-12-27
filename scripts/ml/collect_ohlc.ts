/**
 * Collects observed candles from the existing market-data cascade into the lake.
 *
 *   npm run ml:collect
 *
 * This is a CLI, never a public write route. Synthetic series are rejected, and
 * a failing symbol/timeframe is skipped instead of being replaced by a fake one.
 */

import { ML_SCORED_SYMBOLS } from '../../src/shared/mlContracts';
import { fetchCascadedMarketData } from '../../src/server/terminalEngine';
import {
  LAKE_TIMEFRAMES,
  lakeFilePath,
  writeLakeSeries,
  type LakeTimeframe,
} from '../../src/server/ohlcLake';

const BAR_LIMIT = 720;

async function collectOne(symbol: string, timeframe: LakeTimeframe): Promise<void> {
  try {
    const response = await fetchCascadedMarketData(symbol, timeframe, BAR_LIMIT);
    const candles = response?.candles || [];
    if (!candles.length) {
      console.log(`[ml:collect] ${symbol} ${timeframe}: keine Kerzen — übersprungen`);
      return;
    }
    if (response.isSynthetic) {
      console.log(`[ml:collect] ${symbol} ${timeframe}: SYNTHETIC (${response.activeProvider}) — verworfen`);
      return;
    }
    const endpoint =
      response.cascadeTrace?.[response.cascadeTrace.length - 1]?.endpoint || response.activeProvider || 'cascade';
    const result = writeLakeSeries({
      symbol,
      timeframe,
      bars: candles,
      source: endpoint,
      isSynthetic: false,
    });
    if (result.ok) {
      console.log(
        `[ml:collect] ${symbol} ${timeframe}: ${result.barCount} Bars aus ${endpoint} -> ${lakeFilePath(symbol, timeframe)}`
      );
    } else {
      console.log(`[ml:collect] ${symbol} ${timeframe}: übersprungen (${result.reason})`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`[ml:collect] ${symbol} ${timeframe}: Fehler (${message}) — übersprungen`);
  }
}

async function main(): Promise<void> {
  for (const symbol of ML_SCORED_SYMBOLS) {
    for (const timeframe of LAKE_TIMEFRAMES) {
      await collectOne(symbol, timeframe);
    }
  }
}

main()
  .then(() => {
    console.log('[ml:collect] fertig');
    process.exit(0);
  })
  .catch((err) => {
    console.error('[ml:collect] abgebrochen:', err);
    process.exit(1);
  });
