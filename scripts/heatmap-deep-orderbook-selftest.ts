import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOrderbookHeatmapBands,
  computeVolumeFootprint,
} from '../src/engine/chartMicrostructure';
import type { OHLCVCandle } from '../src/types/terminal';
import type { OrderbookData, OrderbookEntry } from '../src/types/trading';

function buildOrderbook(levelsPerSide: number, mid = 850): OrderbookData {
  const bids: OrderbookEntry[] = [];
  const asks: OrderbookEntry[] = [];
  let bidTotal = 0;
  let askTotal = 0;

  for (let i = 0; i < levelsPerSide; i++) {
    const size = 10 + (i % 7) * 5;
    bidTotal += size;
    askTotal += size;
    bids.push({
      price: Number((mid - 0.1 * (i + 1)).toFixed(2)),
      size,
      total: bidTotal,
    });
    asks.push({
      price: Number((mid + 0.1 * (i + 1)).toFixed(2)),
      size,
      total: askTotal,
    });
  }

  return {
    symbol: 'ZECUSDT.P',
    bids,
    asks,
    spread: Number((asks[0].price - bids[0].price).toFixed(4)),
    spreadBps: 2.35,
    lastPrice: mid,
    priceChange24h: 0,
    high24h: mid + 10,
    low24h: mid - 10,
    volume24h: 10000,
    recentTrades: [],
  };
}

function testDeepOrderbookHeatmapBands(): void {
  assert.deepEqual(buildOrderbookHeatmapBands(null), []);
  assert.deepEqual(
    buildOrderbookHeatmapBands({
      symbol: 'ZECUSDT.P',
      bids: [],
      asks: [],
      spread: 0,
      spreadBps: 0,
      lastPrice: 0,
      priceChange24h: 0,
      high24h: 0,
      low24h: 0,
      volume24h: 0,
      recentTrades: [],
    }),
    [],
  );

  // 100 real levels per side (unclipped) must all survive
  const deepBook = buildOrderbook(100, 850);
  const unclipped = buildOrderbookHeatmapBands(deepBook);
  assert.equal(unclipped.length, 200, 'Expected 100 bid + 100 ask bands without range clipping');

  const bidBands = unclipped.filter((b) => b.side === 'BID');
  const askBands = unclipped.filter((b) => b.side === 'ASK');
  assert.equal(bidBands.length, 100);
  assert.equal(askBands.length, 100);

  for (const band of unclipped) {
    assert.ok(band.intensity >= 0.14 && band.intensity <= 1.0, `Intensity out of range: ${band.intensity}`);
    assert.ok(Number.isFinite(band.price) && band.price > 0);
    assert.ok(Number.isFinite(band.size) && band.size > 0);
  }

  // Over 100 levels per side must cap cleanly at 100 per side
  const oversizedBook = buildOrderbook(140, 850);
  const capped = buildOrderbookHeatmapBands(oversizedBook);
  assert.equal(capped.length, 200, 'Expected 100 per side cap');

  // Optional priceMin/priceMax filtering still works when explicitly provided
  const clipped = buildOrderbookHeatmapBands(deepBook, 849.0, 851.0);
  assert.ok(clipped.length > 0 && clipped.length < 200, 'Expected clipped subset');
  for (const band of clipped) {
    assert.ok(band.price >= 849.0 && band.price <= 851.0);
  }
}

function testFullLoadedCandleFootprint(): void {
  const candles: OHLCVCandle[] = [];
  const startTs = 1700000000;
  // Earlier historical candles span 820..885 while recent candles stay tight around 845..852
  for (let i = 0; i < 60; i++) {
    const low = i < 25 ? 820 + i * 2.5 : 845 + (i % 4);
    const high = low + 4.5;
    candles.push({
      time: startTs + i * 300,
      open: low + 1,
      high,
      low,
      close: high - 1,
      volume: 100 + i * 10,
    });
  }

  const fullMin = Math.min(...candles.map((c) => c.low));
  const fullMax = Math.max(...candles.map((c) => c.high));
  const result = computeVolumeFootprint(candles, fullMin, fullMax, 56);

  assert.equal(result.bins.length, 56);
  assert.ok(result.pocBin !== null, 'Expected POC bin');
  assert.ok(result.totalVolume > 0);
  assert.ok(result.bins[0].priceLow <= 820.01);
  assert.ok(result.bins[result.bins.length - 1].priceHigh >= 884.0);

  const nonZeroHistoricalBins = result.bins.filter(
    (b) => b.midPrice < 840 && b.totalVolume > 0,
  );
  assert.ok(
    nonZeroHistoricalBins.length >= 5,
    'Expected volume profile to include historical loaded candle range below 840',
  );
}

function testServerModuleLineLimits(): void {
  const files = [
    'src/server/features/market-data/krakenRestSync.ts',
    'src/server/features/market-data/krakenFeed.ts',
  ];
  for (const rel of files) {
    const fullPath = path.resolve(process.cwd(), rel);
    const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/).length;
    assert.ok(lines <= 500, `${rel} exceeded 500-line limit (${lines} lines)`);
  }
}

testDeepOrderbookHeatmapBands();
testFullLoadedCandleFootprint();
testServerModuleLineLimits();
console.log('heatmap-deep-orderbook-selftest: ALL PASSED');
