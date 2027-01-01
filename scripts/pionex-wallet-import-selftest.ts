/**
 * Selftest for Read-Only Pionex Wallet, Owner Auth Isolation, and Two-Phase CSV/ZIP Importer.
 * All synthetic CSV test fixtures are explicitly labeled SYNTHETIC_TEST_FIXTURE.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import express from 'express';
import {
  addDecimal,
  compareDecimal,
  subDecimal,
} from '../src/server/features/pionex-wallet/decimalMath.ts';
import {
  buildSignedReadOnlyGetRequest,
  PionexReadOnlyClient,
} from '../src/server/features/pionex-wallet/pionexReadOnlyClient.ts';
import { WalletSnapshotService } from '../src/server/features/pionex-wallet/walletSnapshotService.ts';
import {
  extractUploadedFiles,
  neutralizeCsvFormulaText,
} from '../src/server/features/pionex-wallet/csvZipSecurity.ts';
import { PionexCsvImporterService } from '../src/server/features/pionex-wallet/pionexCsvImporter.ts';
import {
  createPionexWalletContext,
  registerPionexWalletRoutes,
} from '../src/server/features/pionex-wallet/pionexWalletRoutes.ts';

interface ZipEntryInput {
  name: string;
  content: Buffer;
  compress?: boolean;
  symlink?: boolean;
}

function buildTestZip(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const dataBuf = e.compress ? zlib.deflateRawSync(e.content) : e.content;
    const method = e.compress ? 8 : 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(e.content.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, dataBuf);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(e.content.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(((e.symlink ? 0o120777 : 0o100644) << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += local.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

async function runTests(): Promise<void> {
  // 1. Exact decimal string math (no IEEE-754 drift)
  assert.equal(addDecimal('0.1', '0.2'), '0.3');
  assert.equal(subDecimal('1000.00000001', '0.00000001'), '1000');
  assert.equal(compareDecimal('1.000000000000000001', '1.000000000000000000'), 1);
  assert.equal(neutralizeCsvFormulaText('=HYPERLINK("http://evil")'), '\'=HYPERLINK("http://evil")');
  console.log('PASS [1/8] Exact BigInt decimal math & CSV formula neutralization');

  // 2. Read-only client signing & forbidden non-read-only path block
  assert.throws(
    () =>
      buildSignedReadOnlyGetRequest('/api/v1/trade/order', {
        apiKey: 'TEST_KEY',
        apiSecret: 'TEST_SECRET',
      }),
    /blockiert/i
  );
  const signed = buildSignedReadOnlyGetRequest(
    '/api/v1/wallet/balancesFull',
    { apiKey: 'KEY_ABC', apiSecret: 'SEC_XYZ' },
    1700000000000
  );
  assert.ok(signed.url.startsWith('https://api.pionex.com/api/v1/wallet/balancesFull?timestamp=1700000000000'));
  assert.equal(signed.headers['PIONEX-KEY'], 'KEY_ABC');
  assert.equal(signed.headers['PIONEX-SIGNATURE'].length, 64);
  console.log('PASS [2/8] Read-only client allows only balancesFull/balances & blocks order paths');

  // 3. Snapshot contract: Grand Total vs Spot (no double count), unknown group, partial error, STALE, 429, NOT_CONFIGURED
  let mockMode: 'OK' | 'PARTIAL_SPOT_FAIL' | 'RATE_LIMIT' = 'OK';
  let nowMs = 1_700_000_000_000;
  const fakeEnv: NodeJS.ProcessEnv = {
    PIONEX_API_KEY: 'SECRET_KEY_NEVER_LEAK',
    PIONEX_API_SECRET: 'SECRET_VALUE_NEVER_LEAK',
    PIONEX_WALLET_OWNER_ID: 'owner-alpha',
    PIONEX_WALLET_OWNER_PASSCODE: 'StrongPass123!',
  };

  const mockFetch = async (url: string): Promise<Response> => {
    if (mockMode === 'RATE_LIMIT') {
      return new Response(JSON.stringify({ result: false, message: 'Too Many Requests' }), {
        status: 429,
        headers: { 'retry-after': '45' },
      });
    }
    if (url.includes('/api/v1/wallet/balancesFull')) {
      return new Response(
        JSON.stringify({
          result: true,
          data: {
            totalUsdt: '2500.50',
            totalBtc: '0.03125',
            groups: [
              { group: 'spot', totalUsdt: '1500.50' },
              { group: 'mysteryVaultX', totalUsdt: '1000.00' },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (mockMode === 'PARTIAL_SPOT_FAIL') {
      return new Response(JSON.stringify({ result: false, message: 'Upstream 503' }), {
        status: 503,
      });
    }
    return new Response(
      JSON.stringify({
        result: true,
        data: {
          balances: [
            { coin: 'USDT', free: '1000.25', frozen: '500.25' },
            { coin: 'BTC', free: '0.01', frozen: '0' },
          ],
        },
      }),
      { status: 200 }
    );
  };

  const client = new PionexReadOnlyClient({
    fetchFn: mockFetch,
    envGetter: () => fakeEnv,
    nowFn: () => nowMs,
  });
  const snapSvc = new WalletSnapshotService(client, () => nowMs);

  // Partial failure on first fetch -> Spot UNAVAILABLE with null data (never synthetic 0)
  mockMode = 'PARTIAL_SPOT_FAIL';
  const partialSnap = await snapSvc.getSnapshot('owner-alpha', true);
  assert.equal(partialSnap.grandTotal.status, 'OK');
  assert.equal(partialSnap.grandTotal.data?.grandTotalUsdt, '2500.5');
  assert.equal(partialSnap.spotBalances.status, 'UNAVAILABLE');
  assert.equal(partialSnap.spotBalances.data, null);

  // Unknown group preserved verbatim & NO double counting Spot onto Grand Total
  mockMode = 'OK';
  const okSnap = await snapSvc.getSnapshot('owner-alpha', true);
  assert.equal(okSnap.grandTotal.data?.grandTotalUsdt, '2500.5');
  const unknownGrp = okSnap.grandTotal.data?.groups.find((g) => g.groupKey === 'mysteryVaultX');
  assert.ok(unknownGrp && unknownGrp.label === 'mysteryVaultX' && unknownGrp.isKnownGroup === false);
  const usdtSpot = okSnap.spotBalances.data?.assets.find((a) => a.coin === 'USDT');
  assert.equal(usdtSpot?.total, '1500.5');

  // Rate-limit -> STALE cache + backoff
  mockMode = 'RATE_LIMIT';
  nowMs += 10_000;
  const rlSnap = await snapSvc.getSnapshot('owner-alpha', true);
  assert.equal(rlSnap.grandTotal.status, 'STALE');
  assert.ok(rlSnap.rateLimitedUntilUtc !== null);
  assert.ok(rlSnap.pollRecommendedMs >= 45_000);

  // NOT_CONFIGURED when env keys absent
  const unconfClient = new PionexReadOnlyClient({ fetchFn: mockFetch, envGetter: () => ({}) });
  const unconfSvc = new WalletSnapshotService(unconfClient);
  const unconfSnap = await unconfSvc.getSnapshot('owner-alpha');
  assert.equal(unconfSnap.grandTotal.status, 'NOT_CONFIGURED');
  assert.equal(unconfSnap.spotBalances.status, 'NOT_CONFIGURED');
  console.log('PASS [3/8] Snapshot contract (no double count, unknown group, partial error, STALE, 429, NOT_CONFIGURED)');

  // 4. HTTP Owner Auth (401/403, no-store, logout cache wipe, zero secrets, zero write routes)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pionex-wallet-test-'));
  try {
    mockMode = 'OK';
    const app = express();
    app.use(express.json({ limit: '4mb' }));
    registerPionexWalletRoutes(
      app,
      createPionexWalletContext({
        storageDir: tmpDir,
        fetchFn: mockFetch,
        envGetter: () => fakeEnv,
        nowFn: () => nowMs,
      })
    );

    // Assert zero order/quote/withdraw routes exist
    const stack = ((app as any)._router?.stack ?? (app as any).router?.stack ?? []) as any[];
    const routePaths = stack.filter((l) => l.route).map((l) => String(l.route.path));
    for (const p of routePaths) {
      assert.ok(!/(order|withdraw|quote|trade|transfer)/i.test(p), `Forbidden route detected: ${p}`);
    }

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Unauthenticated -> 401 + Cache-Control: no-store
      const r401 = await fetch(`${base}/api/pionex-wallet/snapshot`);
      assert.equal(r401.status, 401);
      assert.ok((r401.headers.get('cache-control') || '').includes('no-store'));

      // Wrong owner -> 403
      const rWrongOwner = await fetch(`${base}/api/pionex-wallet/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'owner-intruder', passcode: 'StrongPass123!' }),
      });
      assert.equal(rWrongOwner.status, 403);

      // Valid owner login -> token
      const rLogin = await fetch(`${base}/api/pionex-wallet/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerId: 'owner-alpha', passcode: 'StrongPass123!' }),
      });
      assert.equal(rLogin.status, 200);
      const { token } = (await rLogin.json()) as any;
      assert.ok(typeof token === 'string' && token.length >= 32);

      // Mismatched x-wallet-owner-id header -> 403
      const r403Header = await fetch(`${base}/api/pionex-wallet/snapshot`, {
        headers: { Authorization: `Bearer ${token}`, 'x-wallet-owner-id': 'owner-beta' },
      });
      assert.equal(r403Header.status, 403);

      // Authorized snapshot -> 200, no-store, zero secret leakage
      const rSnap = await fetch(`${base}/api/pionex-wallet/snapshot`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(rSnap.status, 200);
      assert.ok((rSnap.headers.get('cache-control') || '').includes('no-store'));
      const snapText = await rSnap.text();
      assert.ok(!snapText.includes('SECRET_KEY_NEVER_LEAK'));
      assert.ok(!snapText.includes('SECRET_VALUE_NEVER_LEAK'));

      // Logout clears token & owner cache
      const rLogout = await fetch(`${base}/api/pionex-wallet/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(rLogout.status, 200);
      const rAfterLogout = await fetch(`${base}/api/pionex-wallet/snapshot`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(rAfterLogout.status, 401);
      console.log('PASS [4/8] Owner auth (401/403), no-store headers, logout wipe & zero secrets');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 5. 10-file empty export -> EMPTY_IMPORT without state mutation
    const importer = new PionexCsvImporterService(tmpDir);
    const empty10Zip = buildTestZip([
      { name: 'trading.csv', content: Buffer.from('timestamp,symbol,side,quantity,quote_amount,fee,fee_coin\n') },
      { name: 'raw-trading-details.csv', content: Buffer.from('timestamp,fill_id,symbol,side,quantity,quote_amount,fee,fee_coin\n') },
      { name: 'deposit-withdraw.csv', content: Buffer.from('timestamp,type,coin,amount,fee,tx_id\n') },
      { name: 'dust-collector.csv', content: Buffer.from('timestamp,source_coin,source_amount,target_coin,converted_amount\n') },
      { name: 'staking.csv', content: Buffer.from('timestamp,coin,amount,apy\n') },
      { name: 'structured-products.csv', content: Buffer.from('timestamp,settlement_coin,payout,product_type\n') },
      { name: 'position_futures.csv', content: Buffer.from('timestamp,position_id,symbol,margin_coin,realized_pnl,fee\n') },
      { name: 'others.csv', content: Buffer.from('timestamp,coin,amount,type\n') },
      { name: 'for-cointracker.csv', content: Buffer.from('Date,Received Quantity,Received Currency,Sent Quantity,Sent Currency,Fee Amount,Fee Currency\n') },
      { name: 'for-cointracking.csv', content: Buffer.from('Type,Buy Amount,Buy Currency,Sell Amount,Sell Currency,Fee,Fee Currency,Date\n') },
    ]);
    const emptyPreview = importer.previewImport('owner-alpha', 'pionex-empty-export.zip', empty10Zip);
    assert.equal(emptyPreview.status, 'EMPTY_IMPORT');
    assert.equal(emptyPreview.files.length, 10);
    assert.equal(importer.getJournal('owner-alpha').batches.length, 0);
    console.log('PASS [5/8] 10-file empty export returns EMPTY_IMPORT with zero state mutation');

    // 6. SYNTHETIC_TEST_FIXTURE: All 10 families, 3rd-currency fee, quarantine, canonical trade source, idempotency, rollback
    const full10FixtureZip = buildTestZip([
      {
        name: 'trading.csv',
        content: Buffer.from(
          'timestamp,order_id,symbol,side,quantity,quote_amount,fee,fee_coin,note\n' +
            '2025-01-01 12:00:00,ORD-1,BTC/USDT,BUY,0.1,5000,0.005,BNB,SYNTHETIC_TEST_FIXTURE\n' +
            '2025-01-02 12:00:00,ORD-2,BTC/USDT,BUY,0.2,10000,0.01,BNB,=EVIL_FORMULA\n'
        ),
        compress: true,
      },
      {
        name: 'raw-trading-details.csv',
        content: Buffer.from(
          'timestamp,fill_id,symbol,side,quantity,quote_amount,fee,fee_coin\n' +
            '2025-01-01 12:00:00,FILL-1,BTC/USDT,BUY,0.1,5000,0.005,BNB\n'
        ),
      },
      {
        name: 'deposit-withdraw.csv',
        content: Buffer.from(
          'timestamp,type,coin,amount,fee,tx_id,status\n' +
            '2025-01-01 10:00:00,DEPOSIT,USDT,20000,0,TX-DEP-1,COMPLETED\n' +
            '2025-01-03 10:00:00,WITHDRAW,USDT,100,1,TX-WD-2,PENDING_MANUAL\n'
        ),
      },
      {
        name: 'dust-collector.csv',
        content: Buffer.from('timestamp,source_coin,source_amount,target_coin,converted_amount\n2025-01-04 08:00:00,DOGE,2,USDT,0.25\n'),
      },
      {
        name: 'staking.csv',
        content: Buffer.from('timestamp,coin,amount,apy\n2025-01-05 00:00:00,ETH,0.005,4.2\n'),
      },
      {
        name: 'structured-products.csv',
        content: Buffer.from('timestamp,settlement_coin,payout,product_type\n2025-01-06 00:00:00,USDT,12.5,DUAL\n'),
      },
      {
        name: 'position_futures.csv',
        content: Buffer.from('timestamp,position_id,symbol,margin_coin,realized_pnl,fee\n2025-01-07 00:00:00,POS-1,BTCUSDT,USDT,45.5,1.2\n'),
      },
      {
        name: 'others.csv',
        content: Buffer.from('timestamp,coin,amount,type\n2025-01-08 00:00:00,USDT,5,REBATE\n'),
      },
      {
        name: 'for-cointracker.csv',
        content: Buffer.from('Date,Received Quantity,Received Currency,Sent Quantity,Sent Currency,Fee Amount,Fee Currency\n01/01/2025 12:00:00,0.1,BTC,5000,USDT,0.005,BNB\n'),
      },
      {
        name: 'for-cointracking.csv',
        content: Buffer.from('Type,Buy Amount,Buy Currency,Sell Amount,Sell Currency,Fee,Fee Currency,Date\nTrade,0.1,BTC,5000,USDT,0.005,BNB,2025-01-01 12:00:00\n'),
      },
    ]);

    const prev1 = importer.previewImport('owner-alpha', 'synthetic-10-families.zip', full10FixtureZip);
    assert.equal(prev1.status, 'READY_TO_COMMIT');
    assert.equal(prev1.availableTradeSources.length, 4);
    assert.equal(prev1.recommendedCanonicalTradeSource, 'trading');
    assert.equal(prev1.quarantinedCount, 1);

    const commit1 = importer.commitImport('owner-alpha', {
      previewId: prev1.previewId,
      canonicalTradeSource: 'trading',
    });
    assert.equal(commit1.excludedAlternativeSourceCount, 3);
    assert.equal(commit1.quarantinedEventCount, 1);

    // Verify formula neutralization on stored note & exact 0.1 + 0.2 = 0.3 BTC flow
    const journal1 = importer.getJournal('owner-alpha');
    const formulaEv = journal1.events.find((e) => e.externalId === 'ORD-2');
    assert.equal(formulaEv?.note, "'=EVIL_FORMULA");
    const recon = importer.buildReconciliationReport('owner-alpha', okSnap);
    assert.equal(recon.status, 'UNRECONCILED');
    const btcRow = recon.assets.find((a) => a.asset === 'BTC');
    assert.equal(btcRow?.ledgerNetFlow, '0.3');
    const bnbRow = recon.assets.find((a) => a.asset === 'BNB');
    assert.equal(bnbRow?.ledgerNetFlow, '-0.015');

    // Idempotent re-import skips exact content-hash duplicates
    const prevDup = importer.previewImport('owner-alpha', 'synthetic-10-families.zip', full10FixtureZip);
    assert.equal(prevDup.readyNewEventsCount, 0);
    assert.ok(prevDup.duplicateSkipCount >= 10);

    // Atomic rollback removes batch events
    const rb = importer.rollbackBatch('owner-alpha', commit1.batch.batchId);
    assert.equal(rb.removedEventsCount, commit1.committedEventCount);
    assert.equal(importer.getJournal('owner-alpha').events.length, 0);
    console.log('PASS [6/8] All 10 families, 3rd-currency fee, quarantine, no double count, idempotency & atomic rollback');

    // 7. Ambiguous duplicates & TAX_ID_UNVERIFIED require explicit conflict review
    const ambiguousCsv = Buffer.from(
      'timestamp,tax_id,symbol,side,quantity,quote_amount,fee,fee_coin\n' +
        '2025-02-01 09:00:00,TAX-100,ETH/USDT,BUY,1,3000,1,USDT\n' +
        '2025-02-01 09:00:00,TAX-101,ETH/USDT,BUY,1,3000,1,USDT\n'
    );
    const prevAmb = importer.previewImport('owner-alpha', 'trading.csv', ambiguousCsv);
    assert.equal(prevAmb.status, 'CONFLICTS_REQUIRE_REVIEW');
    assert.equal(prevAmb.conflicts.length, 1);
    assert.ok(prevAmb.conflicts[0].reason.includes('TAX_ID_UNVERIFIED'));
    assert.throws(
      () => importer.commitImport('owner-alpha', { previewId: prevAmb.previewId }),
      /Konflikt/i
    );
    const commitAmb = importer.commitImport('owner-alpha', {
      previewId: prevAmb.previewId,
      conflictResolutions: { [prevAmb.conflicts[0].conflictId]: 'IMPORT_AS_NEW' },
    });
    assert.equal(commitAmb.batch.committedEventCount, 2);
    console.log('PASS [7/8] Ambiguous duplicates & TAX_ID_UNVERIFIED require explicit conflict review');

    // 8. ZIP security defenses: traversal, symlink, nested archive, ZIP bomb
    assert.throws(
      () => extractUploadedFiles('trav.zip', buildTestZip([{ name: '../../etc/passwd.csv', content: Buffer.from('a\n') }])),
      /Path-Traversal/i
    );
    assert.throws(
      () => extractUploadedFiles('sym.zip', buildTestZip([{ name: 'link.csv', content: Buffer.from('/etc/passwd'), symlink: true }])),
      /Symlink/i
    );
    assert.throws(
      () => extractUploadedFiles('nested.zip', buildTestZip([{ name: 'inner.zip', content: Buffer.from('PK') }])),
      /Verschachteltes Archiv/i
    );
    const bombBuf = buildTestZip([
      { name: 'trading.csv', content: Buffer.alloc(1024 * 1024, 0x41), compress: true },
    ]);
    assert.throws(() => extractUploadedFiles('bomb.zip', bombBuf), /ZIP-Bomb/i);
    assert.throws(() => extractUploadedFiles('bad.txt', Buffer.from('x')), /Nur \.csv oder \.zip/i);
    assert.throws(() => extractUploadedFiles('empty.csv', Buffer.alloc(0)), /leer/i);
    assert.throws(() => importer.commitImport('owner-alpha', { previewId: 'missing_prev' }), /nicht gefunden/i);
    assert.throws(() => importer.rollbackBatch('owner-alpha', 'missing_batch'), /nicht gefunden/i);
    assert.equal(importer.rollbackBatch('owner-alpha', commit1.batch.batchId).removedEventsCount, 0);

    // Verified opening balances + matching Spot => RECONCILED
    const recDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pionex-rec-'));
    try {
      const recImp = new PionexCsvImporterService(recDir);
      const depCsv = Buffer.from(
        'timestamp,type,coin,amount,fee,tx_id,status\n' +
          '2025-03-01 00:00:00,DEPOSIT,USDT,1500.5,0,TX-MATCH-1,COMPLETED\n' +
          '2025-03-01 00:01:00,DEPOSIT,BTC,0.01,0,TX-MATCH-2,COMPLETED\n'
      );
      const pRec = recImp.previewImport('owner-rec', 'deposit-withdraw.csv', depCsv);
      recImp.commitImport('owner-rec', { previewId: pRec.previewId });
      const recOk = recImp.buildReconciliationReport('owner-rec', okSnap, {
        openingBalancesVerified: true,
      });
      assert.equal(recOk.status, 'RECONCILED');
    } finally {
      fs.rmSync(recDir, { recursive: true, force: true });
    }
    console.log('PASS [8/8] ZIP/CSV security defenses, error guards & verified RECONCILED check');

    console.log('\nALL 8 PIONEX WALLET & CSV/ZIP IMPORTER SELFTESTS PASSED!');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('PIONEX WALLET SELFTEST FAILED:', err);
  process.exit(1);
});
