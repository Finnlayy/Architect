/**
 * Paper trades end to end against a real Redis: open long and short, close, reverse, restart.
 * Needs an empty test database: REDIS_URL=redis://127.0.0.1:6399/5 npx tsx scripts/paper-positions-selftest.ts
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const phase = process.argv[2];

if (!phase) {
  assert(process.env.REDIS_URL, 'REDIS_URL must name an empty test database');
  // A new working folder per phase: after the restart only Redis knows the trades.
  for (const name of ['trade', 'restart']) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-paper-'));
    execFileSync(process.execPath, [...process.execArgv, script, name], { cwd, stdio: 'inherit' });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
  console.log('paper-positions-selftest: OK');
} else {
  const { marketsState } = await import('../src/server/features/market-data/marketState.ts');
  const { handlePaperBridgeExecute } = await import(
    '../src/server/features/paper-trading/paperBridgeExecutionHandler.ts'
  );
  const lake = await import('../src/server/redisPaperLake.ts');
  const { redisCommand } = await import('../src/server/redisClient.ts');

  const SID = 'selftest_positions';
  const PAIR = 'BTC/USD';
  const setPrice = (price: number) => {
    (marketsState as any)[PAIR] = { ...(marketsState as any)[PAIR], lastPrice: price, lastUpdated: Date.now() };
  };
  const order = async (body: Record<string, unknown>) => {
    let status = 200;
    let json: any;
    const res: any = {
      status: (code: number) => ((status = code), res),
      json: (data: any) => ((json = data), res),
    };
    await handlePaperBridgeExecute(
      { body: { symbol: PAIR, strategyId: SID, initialCapital: 100, sizeUsd: 25, ...body } } as any,
      res
    );
    return { status, json };
  };
  const book = () => lake.getOrCreateStrategyPaperBook(SID, 100);

  setPrice(1000);
  assert.match(lake.paperStoreProblem(), /Redis/, 'without Redis there is a reason to show');
  if (phase === 'trade') assert.equal((await order({ side: 'buy' })).status, 400);
  lake.startPaperRedis();
  for (let i = 0; i < 100 && lake.paperStoreProblem(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(lake.paperStoreProblem(), '');

  if (phase === 'trade') {

    assert.equal(await redisCommand('EXISTS', `omega:paper_trades:${SID}`), 0, 'the test database must be empty');

    // Closing without a position never opens one
    const empty = await order({ side: 'sell', positionEffect: 'close' });
    assert.equal(empty.json.code, 'NO_OPEN_POSITION');
    assert.equal(book().positions.length, 0);

    // SELL without a position opens a short, which earns when the price falls
    assert.equal((await order({ side: 'sell' })).status, 200);
    assert.equal(book().positions[0].side, 'SHORT');
    setPrice(900);
    assert.equal((await order({ side: 'sell', positionEffect: 'close' })).status, 200);
    assert.equal(book().positions.length, 0);
    assert(Math.abs(book().cash - 102.42) < 0.02, `cash after short: ${book().cash}`);

    // Half out, then reverse the rest: one short of the chosen size stays
    assert.equal((await order({ side: 'buy' })).status, 200);
    const fullVol = book().positions[0].vol;
    assert.equal((await order({ side: 'sell', positionEffect: 'close', closeFraction: 0.5 })).status, 200);
    assert(Math.abs(book().positions[0].vol - fullVol / 2) < 1e-6);
    assert.equal((await order({ side: 'sell', positionEffect: 'reverse' })).status, 200);
    assert.equal(book().positions.length, 1);
    assert.equal(book().positions[0].side, 'SHORT');

    // A refused reversal changes nothing
    const before = JSON.stringify([book().positions, book().cash, book().history.length]);
    assert.equal((await order({ side: 'buy', positionEffect: 'reverse', sizeUsd: 5000 })).status, 400);
    assert.equal(JSON.stringify([book().positions, book().cash, book().history.length]), before);

    // BUY covers the short
    assert.equal((await order({ side: 'buy', sizeUsd: 26 })).status, 200);
    assert.equal(book().positions.length, 0);
    assert.equal((await lake.listClosedPaperTrades()).length, 4);

    // A reset empties the account but not the history
    lake.resetStrategyPaperBook(SID, 100);
    assert.equal((await order({ side: 'sell', leverage: 5 })).status, 200);
    assert.equal((await lake.listClosedPaperTrades()).length, 4);
    lake.setStrategyPaperBracket(SID, PAIR, {
      entryPrice: 900, stopLossPrice: 950, takeProfitPrice: 800, isBreakEven: false, side: 'SHORT',
    });
    await lake.isFillStored(SID, book().positions[0].txid!);
  } else {
    const [pos] = book().positions;
    assert.equal(pos.side, 'SHORT');
    assert.equal(pos.leverage, 5);
    assert.equal(book().brackets[PAIR].stopLossPrice, 950);
    const trades = await lake.listClosedPaperTrades();
    assert.equal(trades.length, 4);
    assert.deepEqual(trades.map((t) => t.closed.side).sort(), ['LONG', 'LONG', 'SHORT', 'SHORT']);
  }
  console.log(`  ${phase}: OK`);
  process.exit(0);
}
