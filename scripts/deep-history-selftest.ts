import assert from 'node:assert/strict';
import {
  DeepHistoryError,
  DeepHistoryService,
  isAllowedUpstreamUrl,
  validateImportedCsvCandles,
  type FetchLike,
} from '../src/server/features/market-data/deepHistoryService.ts';
import { parseCanonicalInstrument } from '../src/server/features/market-data/deepHistoryValidator.ts';
import type { OHLCVCandle } from '../src/types/terminal.ts';

const HOUR_MS = 3_600_000;

function makeKlineRow(time: number, price = 100): [number, string, string, string, string, string] {
  return [time, String(price), String(price + 2), String(price - 2), String(price + 0.5), '123.4'];
}

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

async function run(): Promise<void> {
  console.log('=== Deep-History Self-Test ===');
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  await test('1. Host/Path allowlist blocks non-allowlisted hosts and non-https', () => {
    assert.equal(isAllowedUpstreamUrl('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT'), true);
    assert.equal(isAllowedUpstreamUrl('https://api.mexc.com/api/v3/klines?symbol=BTCUSDT'), true);
    assert.equal(isAllowedUpstreamUrl('http://data-api.binance.vision/api/v3/klines'), false);
    assert.equal(isAllowedUpstreamUrl('https://127.0.0.1/api/v3/klines'), false);
    assert.equal(isAllowedUpstreamUrl('https://evil.example/api/v3/klines'), false);
    assert.equal(isAllowedUpstreamUrl('https://data-api.binance.vision/api/v3/account'), false);
  });

  await test('2. 15,000-bar pagination with overlapping pages & identical deduplication, excludes open bar', async () => {
    const baseEnd = 1_750_000_000_000 - (1_750_000_000_000 % HOUR_MS);
    const totalAvailable = 15_005;
    const allRows = Array.from({ length: totalAvailable }, (_, i) => {
      const t = baseEnd - (totalAvailable - 1 - i) * HOUR_MS;
      return makeKlineRow(t, 50_000 + (i % 50));
    });
    // Last bar is still open (time + HOUR_MS > nowMs)
    const nowMs = baseEnd + 1_000;

    let callCount = 0;
    const mockFetch: FetchLike = async (url) => {
      callCount++;
      const parsed = new URL(url);
      const limit = Number(parsed.searchParams.get('limit') || 1000);
      const endTime = Number(parsed.searchParams.get('endTime') || nowMs);
      const eligible = allRows.filter((r) => r[0] <= endTime);
      // Intentionally include 1 overlapping duplicate on subsequent pages
      const slice = eligible.slice(-limit);
      return makeJsonResponse(slice);
    };

    const svc = new DeepHistoryService({ fetchFn: mockFetch });
    const res = await svc.fetchDeepHistory({
      symbol: 'BTC/USDT',
      timeframe: '1h',
      limit: 15_000,
      provider: 'BINANCE',
      nowMs,
      endTimeMs: nowMs,
    });

    assert.equal(res.candles.length, 15_000);
    assert.equal(res.manifest.closedBarsCount, 15_000);
    assert.equal(res.manifest.excludedOpenBars, 1);
    assert.equal(res.manifest.qualityStatus, 'VERIFIED_EXCHANGE');
    assert.equal(res.manifest.gaps.length, 0);
    assert.ok(callCount >= 15 && callCount <= 16, `Expected 15-16 pages, got ${callCount}`);
    // Verify strictly ascending
    for (let i = 1; i < res.candles.length; i++) {
      assert.ok(res.candles[i].time > res.candles[i - 1].time);
    }
  });

  await test('3. Conflicting duplicate timestamp raises CONFLICTING_DUPLICATE_CANDLE', async () => {
    const t0 = 1_700_000_000_000;
    const mockFetch: FetchLike = async () =>
      makeJsonResponse([
        makeKlineRow(t0, 100),
        makeKlineRow(t0, 105), // conflict!
      ]);
    const svc = new DeepHistoryService({ fetchFn: mockFetch });
    await assert.rejects(
      () => svc.fetchDeepHistory({ symbol: 'BTC/USDT', timeframe: '1h', limit: 50, nowMs: t0 + 10 * HOUR_MS }),
      (err: any) => err instanceof DeepHistoryError && err.code === 'CONFLICTING_DUPLICATE_CANDLE'
    );
  });

  await test('4. Cursor stall detection aborts cleanly', async () => {
    const t0 = 1_700_000_000_000;
    const mockFetch: FetchLike = async () => {
      // Returns a full page whose oldest bar is >= cursorEnd so cursor cannot advance backward
      const rows = Array.from({ length: 100 }, (_, i) => makeKlineRow(t0 + (i + 1) * HOUR_MS, 100));
      return makeJsonResponse(rows);
    };
    const svc = new DeepHistoryService({ fetchFn: mockFetch });
    await assert.rejects(
      () =>
        svc.fetchDeepHistory({
          symbol: 'BTC/USDT',
          timeframe: '1h',
          limit: 500,
          endTimeMs: t0,
          nowMs: t0 + 500 * HOUR_MS,
        }),
      (err: any) => err instanceof DeepHistoryError && err.code === 'CURSOR_STALLED'
    );
  });

  await test('5. Listing limit & gaps reported honestly without synthetic fill', async () => {
    const t0 = 1_700_000_000_000;
    let calls = 0;
    const mockFetch: FetchLike = async () => {
      calls++;
      if (calls > 1) return makeJsonResponse([]);
      // 3 bars with a 2-hour missing gap between bar 1 and bar 2
      return makeJsonResponse([
        makeKlineRow(t0, 100),
        makeKlineRow(t0 + HOUR_MS, 101),
        makeKlineRow(t0 + 4 * HOUR_MS, 102),
      ]);
    };
    const svc = new DeepHistoryService({ fetchFn: mockFetch });
    const res = await svc.fetchDeepHistory({
      symbol: 'ETH/USDT',
      timeframe: '1h',
      limit: 200,
      nowMs: t0 + 20 * HOUR_MS,
    });
    assert.equal(res.manifest.requestedBars, 200);
    assert.equal(res.manifest.closedBarsCount, 3);
    assert.equal(res.manifest.listingLimitReached, true);
    assert.equal(res.manifest.gaps.length, 1);
    assert.equal(res.manifest.gaps[0].missingBars, 2);
  });

  await test('6. HTTP 429, Timeout, and Redirect allowlist bypass are rejected', async () => {
    const svc429 = new DeepHistoryService({
      fetchFn: async () => makeJsonResponse({ msg: 'too many' }, 429),
    });
    await assert.rejects(
      () => svc429.fetchDeepHistory({ symbol: 'BTC/USDT', timeframe: '1h', limit: 100 }),
      (err: any) => err instanceof DeepHistoryError && err.code === 'RATE_LIMITED'
    );

    const svcTimeout = new DeepHistoryService({
      requestTimeoutMs: 40,
      fetchFn: async (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            reject(e);
          });
        }),
    });
    await assert.rejects(
      () => svcTimeout.fetchDeepHistory({ symbol: 'BTC/USDT', timeframe: '1h', limit: 100 }),
      (err: any) => err instanceof DeepHistoryError && err.code === 'TIMEOUT'
    );

    const svcRedirect = new DeepHistoryService({
      fetchFn: async () =>
        new Response(null, { status: 302, headers: { Location: 'https://169.254.169.254/latest/meta-data' } }),
    });
    await assert.rejects(
      () => svcRedirect.fetchDeepHistory({ symbol: 'BTC/USDT', timeframe: '1h', limit: 100 }),
      (err: any) => err instanceof DeepHistoryError && err.code === 'ALLOWLIST_VIOLATION'
    );
  });

  await test('7. Proxy vs Spot/Perp separation, no silent Kraken/Perp replacement, and isolated cache keys', async () => {
    const t0 = 1_700_000_000_000;
    let fetches = 0;
    const mockFetch: FetchLike = async () => {
      fetches++;
      return makeJsonResponse(Array.from({ length: 60 }, (_, i) => makeKlineRow(t0 + i * HOUR_MS, 200 + i)));
    };
    const svc = new DeepHistoryService({ fetchFn: mockFetch });

    // Without allowProxy: Kraken / PERP must fail with UNSUPPORTED_INSTRUMENT
    await assert.rejects(
      () =>
        svc.fetchDeepHistory({
          symbol: 'BTC/USD',
          venue: 'KRAKEN',
          timeframe: '1h',
          limit: 60,
          nowMs: t0 + 100 * HOUR_MS,
        }),
      (err: any) => err instanceof DeepHistoryError && err.code === 'UNSUPPORTED_INSTRUMENT'
    );

    // Explicit allowProxy tags PROXY_DATASET
    const perpProxy = await svc.fetchDeepHistory({
      symbol: 'BTC-PERP/USDT',
      instrumentType: 'PERP',
      allowProxy: true,
      timeframe: '1h',
      limit: 60,
      nowMs: t0 + 100 * HOUR_MS,
    });
    assert.equal(perpProxy.manifest.qualityStatus, 'PROXY_DATASET');
    assert.equal(perpProxy.manifest.instrumentType, 'PERP');
    assert.ok(perpProxy.manifest.proxyBasisNote?.includes('Proxy-Serie'));

    // Direct SPOT fetch must NOT hit the PERP proxy cache entry!
    const spotDirect = await svc.fetchDeepHistory({
      symbol: 'BTC/USDT',
      instrumentType: 'SPOT',
      timeframe: '1h',
      limit: 60,
      nowMs: t0 + 100 * HOUR_MS,
    });
    assert.equal(spotDirect.fromCache, false);
    assert.equal(spotDirect.manifest.qualityStatus, 'VERIFIED_EXCHANGE');
    assert.equal(fetches, 2);

    // Identical SPOT repeat hits cache
    const spotCached = await svc.fetchDeepHistory({
      symbol: 'BTC/USDT',
      instrumentType: 'SPOT',
      timeframe: '1h',
      limit: 60,
      nowMs: t0 + 100 * HOUR_MS,
    });
    assert.equal(spotCached.fromCache, true);
    assert.equal(fetches, 2);
  });

  await test('8. CSV candle import uses same quality validator and tags USER_IMPORT', () => {
    const t0 = 1_700_000_000_000;
    const csvCandles: OHLCVCandle[] = Array.from({ length: 50 }, (_, i) => ({
      time: t0 + i * HOUR_MS,
      open: 100,
      high: 103,
      low: 98,
      close: 101,
      volume: 500,
    }));
    const res = validateImportedCsvCandles(csvCandles, 'SOL/USDT', '1h', 'SPOT', t0 + 100 * HOUR_MS);
    assert.equal(res.manifest.qualityStatus, 'USER_IMPORT');
    assert.equal(res.manifest.provider, 'USER_CSV');
    assert.equal(res.manifest.closedBarsCount, 50);

    // Broken OHLC fails CSV validation
    assert.throws(
      () =>
        validateImportedCsvCandles(
          [{ time: t0, open: 100, high: 95, low: 98, close: 99, volume: 10 }],
          'SOL/USDT',
          '1h',
          'SPOT',
          t0 + 10 * HOUR_MS
        ),
      (err: any) => err instanceof DeepHistoryError && err.code === 'INVALID_CANDLE_DATA'
    );
  });

  await test('Perpetual symbols with the .P suffix are accepted', () => {
    const inst = parseCanonicalInstrument('ZECUSDT.P');
    assert.equal(inst.exchangePair, 'ZECUSDT');
    assert.equal(inst.instrumentType, 'PERP');
  });

  console.log(`\nALL ${passed} DEEP-HISTORY CHECKS PASSED.`);
}

run().catch((err) => {
  console.error('[FAIL] Deep-History self-test failed:', err);
  process.exit(1);
});
