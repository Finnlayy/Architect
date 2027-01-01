import assert from 'node:assert/strict';
import type { UTCTimestamp } from 'lightweight-charts';
import {
  buildTradeMarkerHitTargets,
  buildTradeSeriesMarkers,
  encodeTradeMarkerId,
  parseTradeMarkerId,
  type SanitizedBar,
} from '../src/features/lwc-chart/lwcDataSanitizer';
import type { BacktestTrade } from '../src/types/terminal';

function makeBars(count: number, startSec = 1700000000, stepSec = 300): SanitizedBar[] {
  const out: SanitizedBar[] = [];
  for (let i = 0; i < count; i++) {
    const base = 100 + i * 0.5;
    const sec = startSec + i * stepSec;
    out.push({
      time: sec as UTCTimestamp,
      originalTimeMs: sec * 1000,
      originalIndex: i,
      open: base,
      high: base + 1.2,
      low: base - 1.1,
      close: base + 0.4,
      volume: 1000 + i * 25,
    });
  }
  return out;
}

function makeTrade(partial: Partial<BacktestTrade> & Pick<BacktestTrade, 'id' | 'tradeNumber' | 'side' | 'entryTime' | 'exitTime' | 'exitReason' | 'netPnlUsd'>): BacktestTrade {
  return {
    symbol: 'BTCUSDT.P',
    provider: 'MEXC',
    entryPrice: 105,
    exitPrice: partial.netPnlUsd >= 0 ? 110 : 102,
    stopLossPrice: 101,
    takeProfitPrice: 112,
    quantity: 1,
    notionalUsd: 105,
    sizePctEquity: 10,
    grossPnlUsd: partial.netPnlUsd + 0.5,
    feeUsd: 0.4,
    slippageUsd: 0.1,
    returnPct: partial.netPnlUsd >= 0 ? 4.2 : -2.5,
    rMultiple: partial.netPnlUsd >= 0 ? 1.8 : -1.0,
    mfePct: 5.0,
    maePct: 1.2,
    reasonDetail: 'Rule trigger',
    cosPhiAtEntry: 0.72,
    concurrentSlot: 1,
    ...partial,
  };
}

function testEncodeAndParseTradeMarkerId(): void {
  const entryId = encodeTradeMarkerId('ENTRY', 'bt-trade-42');
  const exitId = encodeTradeMarkerId('EXIT', 'bt-trade-42');

  assert.equal(entryId, 'trade-entry::bt-trade-42');
  assert.equal(exitId, 'trade-exit::bt-trade-42');

  assert.deepEqual(parseTradeMarkerId(entryId), { kind: 'ENTRY', tradeId: 'bt-trade-42' });
  assert.deepEqual(parseTradeMarkerId(exitId), { kind: 'EXIT', tradeId: 'bt-trade-42' });

  // Non-trade or malformed IDs must return null
  assert.equal(parseTradeMarkerId(undefined), null);
  assert.equal(parseTradeMarkerId(null), null);
  assert.equal(parseTradeMarkerId(123), null);
  assert.equal(parseTradeMarkerId('pine-shape::1'), null);
  assert.equal(parseTradeMarkerId('trade-entry::'), null);
  assert.equal(parseTradeMarkerId('trade-exit::'), null);
}

function testTradeSeriesMarkersAndHitTargets(): void {
  const bars = makeBars(30);
  const t1 = makeTrade({
    id: 'tr-long-1',
    tradeNumber: 1,
    side: 'LONG',
    entryTime: Number(bars[5].time) * 1000,
    exitTime: Number(bars[12].time) * 1000,
    exitReason: 'TP',
    netPnlUsd: 42.75,
  });
  const t2 = makeTrade({
    id: 'tr-short-2',
    tradeNumber: 2,
    side: 'SHORT',
    entryTime: Number(bars[15].time) * 1000,
    exitTime: Number(bars[22].time) * 1000,
    exitReason: 'SL',
    netPnlUsd: -18.4,
  });
  const t3 = makeTrade({
    id: 'tr-open-3',
    tradeNumber: 3,
    side: 'LONG',
    entryTime: Number(bars[25].time) * 1000,
    exitTime: Number(bars[29].time) * 1000,
    exitReason: 'END_OF_DATA',
    netPnlUsd: 5.1,
  });

  const markers = buildTradeSeriesMarkers(
    bars,
    [t1, t2, t3],
    'tr-short-2',
    [
      {
        time: Number(bars[10].time) * 1000,
        position: 'aboveBar',
        color: '#00E5FF',
        shape: 'circle',
        text: 'PINE',
      },
    ],
  );

  // 3 entries + 2 exits (t3 END_OF_DATA has no exit marker) + 1 pine shape = 6 markers
  assert.equal(markers.length, 6);

  const entry2 = markers.find((m) => m.id === 'trade-entry::tr-short-2');
  const exit2 = markers.find((m) => m.id === 'trade-exit::tr-short-2');
  assert.ok(entry2, 'Expected entry marker with ID for trade 2');
  assert.ok(exit2, 'Expected exit marker with ID for trade 2');
  assert.equal(entry2.color, '#F59E0B', 'Selected entry marker should highlight in amber');
  assert.equal(exit2.color, '#F59E0B', 'Selected exit marker should highlight in amber');

  const pineMarker = markers.find((m) => m.text === 'PINE');
  assert.ok(pineMarker);
  assert.equal(parseTradeMarkerId(pineMarker.id), null, 'Pine shapes must not parse as trade markers');

  const hitTargets = buildTradeMarkerHitTargets(bars, [t1, t2, t3]);
  assert.equal(hitTargets.length, 5);
  assert.deepEqual(
    hitTargets.find((h) => h.tradeId === 'tr-long-1' && h.kind === 'ENTRY'),
    {
      tradeId: 'tr-long-1',
      kind: 'ENTRY',
      barTimeSec: Number(bars[5].time),
      position: 'belowBar',
    },
  );
  assert.deepEqual(
    hitTargets.find((h) => h.tradeId === 'tr-long-1' && h.kind === 'EXIT'),
    {
      tradeId: 'tr-long-1',
      kind: 'EXIT',
      barTimeSec: Number(bars[12].time),
      position: 'aboveBar',
    },
  );
  assert.deepEqual(
    hitTargets.find((h) => h.tradeId === 'tr-short-2' && h.kind === 'ENTRY'),
    {
      tradeId: 'tr-short-2',
      kind: 'ENTRY',
      barTimeSec: Number(bars[15].time),
      position: 'aboveBar',
    },
  );
  assert.deepEqual(
    hitTargets.find((h) => h.tradeId === 'tr-short-2' && h.kind === 'EXIT'),
    {
      tradeId: 'tr-short-2',
      kind: 'EXIT',
      barTimeSec: Number(bars[22].time),
      position: 'belowBar',
    },
  );
}

testEncodeAndParseTradeMarkerId();
testTradeSeriesMarkersAndHitTargets();
console.log('trade-marker-detail-selftest: ALL PASSED');
