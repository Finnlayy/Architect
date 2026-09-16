/**
 * Omega-NIO journal settle + label (18:00 Berlin slot).
 * Standalone: does NOT need the dev server — pulls the latest hourly
 * close from Kraken REST (synthetic fallback) as exit price for each
 * due journal entry, computes realized PnL and generates reflections.
 */
import { listJournal, settleDueEntries, journalStats } from '../src/engine/decisionJournal';
import { loadCandles } from '../src/engine/candleLoader';

async function main() {
  const priceCache = new Map<string, number | null>();
  const getPrice = async (symbol: string): Promise<number | null> => {
    if (priceCache.has(symbol)) return priceCache.get(symbol)!;
    const load = await loadCandles(symbol, 60);
    const last = load.candles.length ? load.candles[load.candles.length - 1].close : null;
    priceCache.set(symbol, last);
    return last;
  };

  // settleDueEntries is sync-price; adapt with cached lookups
  const symbols = [...new Set(listJournal().filter((e) => !e.settled).map((e) => e.symbol))];
  for (const s of symbols) await getPrice(s); // warm cache

  const settled = await settleDueEntries((sym) => priceCache.get(sym) ?? null);
  const stats = journalStats();
  console.log(`[journal] newly settled: ${settled}`);
  console.log(`[journal] stats: ${stats.total} entries, ${stats.settled} settled, winRate ${(stats.winRate * 100).toFixed(0)}%, avgPnl ${stats.avgPnlPct}%`);
  for (const e of listJournal().filter((x) => x.settled && x.reflection).slice(-5)) {
    console.log(`\n[${e.symbol} ${e.direction} ${e.outcome} ${e.realizedPnlPct}%]\n${e.reflection}`);
  }
}

main().catch((e) => {
  console.error('SETTLE FAILED:', e?.message || e);
  process.exit(1);
});
