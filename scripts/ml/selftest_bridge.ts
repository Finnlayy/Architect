/**
 * Self-test for the fail-closed Python inference bridge.
 *
 *   npx tsx scripts/ml/selftest_bridge.ts
 *
 * The test never requires trained artifacts: it proves that a missing runtime,
 * a missing interpreter, a missing artifact, a hung interpreter and malformed
 * input all degrade to `ok: false` instead of throwing.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ML_RUNTIME_PATH,
  getMlStatus,
  scoreBar3,
  scoreCandleSeq,
  scoreXgb30m,
  writeMlRuntime,
} from '../../src/server/mlInferenceBridge';
import { XGB_30M_FEATURE_COUNT, parseMlScoreResponse } from '../../src/shared/mlContracts';

let failures = 0;

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  PASS ${name}`);
    return;
  }
  failures += 1;
  console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

const backup = fs.existsSync(ML_RUNTIME_PATH) ? fs.readFileSync(ML_RUNTIME_PATH, 'utf8') : null;
const realRuntime = (() => {
  try {
    return backup ? (JSON.parse(backup) as { python?: string }) : null;
  } catch {
    return null;
  }
})();

async function main(): Promise<void> {
  console.log('[selftest_bridge] missing runtime fails closed');
  if (fs.existsSync(ML_RUNTIME_PATH)) fs.unlinkSync(ML_RUNTIME_PATH);
  const noRuntime = await scoreXgb30m(new Array(XGB_30M_FEATURE_COUNT).fill(0.1));
  check('ok === false without runtime', noRuntime.ok === false);
  check('pUp === null without runtime', noRuntime.pUp === null);
  check('reason mentions runtime', /runtime/i.test(noRuntime.reason), noRuntime.reason);

  console.log('[selftest_bridge] missing interpreter fails closed');
  writeMlRuntime(path.join(os.tmpdir(), 'definitely-missing-python-binary'));
  const noPython = await scoreXgb30m(new Array(XGB_30M_FEATURE_COUNT).fill(0.1));
  check('ok === false without interpreter', noPython.ok === false);
  check('reason mentions interpreter', /Interpreter/i.test(noPython.reason), noPython.reason);

  console.log('[selftest_bridge] input contract');
  const shortVector = await scoreXgb30m([1, 2, 3]);
  check('wrong feature length rejected', shortVector.ok === false && /24/.test(shortVector.reason), shortVector.reason);
  const badSeq = await scoreCandleSeq([[1, 2, 3]]);
  check('wrong sequence shape rejected', badSeq.ok === false, badSeq.reason);
  const badBar3 = await scoreBar3(new Array(3).fill(1));
  check('wrong bar3 length rejected', badBar3.ok === false && /14/.test(badBar3.reason), badBar3.reason);

  if (realRuntime?.python && fs.existsSync(realRuntime.python)) {
    console.log('[selftest_bridge] real interpreter, missing artifact');
    writeMlRuntime(realRuntime.python);
    const metricsFile = path.resolve(process.cwd(), 'data/ml/models/xgb_30m.metrics.json');
    const artifactFile = path.resolve(process.cwd(), 'data/ml/models/xgb_30m.json');
    if (!fs.existsSync(artifactFile)) {
      const noArtifact = await scoreXgb30m(new Array(XGB_30M_FEATURE_COUNT).fill(0.1));
      check('ok === false without artifact', noArtifact.ok === false);
      check('reason names the artifact', /Artefakt/i.test(noArtifact.reason), noArtifact.reason);
    } else {
      console.log('  SKIP artifact exists — accepted artifact path is exercised live');
      void metricsFile;
    }

    console.log('[selftest_bridge] hung interpreter times out');
    const hangDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ml-hang-'));
    const hangPython = path.join(hangDir, 'python-hang.sh');
    fs.writeFileSync(hangPython, '#!/bin/sh\nsleep 30\n', { mode: 0o755 });
    writeMlRuntime(hangPython);
    const started = Date.now();
    const timedOut = await scoreXgb30m(new Array(XGB_30M_FEATURE_COUNT).fill(0.1));
    const elapsed = Date.now() - started;
    check('timeout returns ok === false', timedOut.ok === false, timedOut.reason);
    check('timeout reason mentions Timeout', /Timeout/i.test(timedOut.reason), timedOut.reason);
    check('timeout respected the 4s budget', elapsed < 9000, `${elapsed} ms`);
  } else {
    console.log('  SKIP no local ML interpreter — run `npm run ml:venv` for the artifact/timeout tests');
  }

  console.log('[selftest_bridge] response validation');
  const accepted = parseMlScoreResponse('xgb_30m', {
    ok: true,
    model: 'xgb_30m',
    pUp: 0.61,
    accepted: true,
    modelVersion: 'v3',
    reason: 'ok',
  });
  check(
    'accepted response parses',
    accepted.ok && accepted.pUp === 0.61 && Math.abs((accepted.value ?? 0) - 0.22) < 1e-9
  );
  const notAccepted = parseMlScoreResponse('xgb_30m', {
    ok: true,
    model: 'xgb_30m',
    pUp: 0.61,
    accepted: false,
    modelVersion: 'v3',
    reason: 'Gate',
  });
  check('unaccepted artifact cannot score', notAccepted.ok === false && notAccepted.pUp === null);
  const outOfRange = parseMlScoreResponse('xgb_30m', {
    ok: true,
    model: 'xgb_30m',
    pUp: 1.4,
    accepted: true,
    modelVersion: 'v3',
    reason: 'ok',
  });
  check('pUp outside [0,1] rejected', outOfRange.ok === false);

  console.log('[selftest_bridge] status payload');
  writeMlRuntime(realRuntime?.python && fs.existsSync(realRuntime.python)
    ? realRuntime.python
    : path.join(os.tmpdir(), 'definitely-missing-python-binary'));
  const status = getMlStatus();
  check('status lists all three models', Object.keys(status.models).length === 3);
  check('status exposes no weights', !JSON.stringify(status).includes('"weight'));
  check('status reports runtime presence', typeof status.runtimePresent === 'boolean');

  if (backup !== null) {
    fs.writeFileSync(ML_RUNTIME_PATH, backup, 'utf8');
  }
}

main()
  .catch((err) => {
    failures += 1;
    console.error('[selftest_bridge] unexpected throw:', err);
  })
  .finally(() => {
    if (backup !== null && !fs.existsSync(ML_RUNTIME_PATH)) {
      fs.writeFileSync(ML_RUNTIME_PATH, backup, 'utf8');
    }
    if (failures > 0) {
      console.error(`[selftest_bridge] ${failures} assertion(s) failed`);
      process.exit(1);
    }
    console.log('[selftest_bridge] PASS');
  });
