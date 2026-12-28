import assert from 'node:assert/strict';
import {
  RSI_COS_PHI_LONG_PHI,
  RSI_COS_PHI_LONG_RSI,
  RSI_COS_PHI_SHORT_PHI,
  RSI_COS_PHI_SHORT_RSI,
  computeSignedCosPhi,
  evaluateRsiCosPhiSignal,
} from '../src/engine/rsiCosPhiStrategy';
import { DEFAULT_STRATEGY_TEMPLATES } from '../src/server/terminalEngine';
import { INITIAL_CLIENT_STRATEGIES } from '../src/services/terminalClient';

assert.equal(RSI_COS_PHI_LONG_RSI, 30);
assert.equal(RSI_COS_PHI_SHORT_RSI, 70);
assert.equal(RSI_COS_PHI_LONG_PHI, 0.6);
assert.equal(RSI_COS_PHI_SHORT_PHI, -0.6);

const upPhi = computeSignedCosPhi(12, 10, 1);
const downPhi = computeSignedCosPhi(10, 12, 1);
assert.ok(upPhi > 0.6, 'steigende EMA-Lage muss signed cos(phi) ueber 0.6 erzeugen');
assert.ok(downPhi < -0.6, 'fallende EMA-Lage muss signed cos(phi) unter -0.6 erzeugen');

assert.equal(evaluateRsiCosPhiSignal(29.9, 0.61), 'LONG');
assert.equal(evaluateRsiCosPhiSignal(30, 0.61), null);
assert.equal(evaluateRsiCosPhiSignal(29.9, 0.6), null);
assert.equal(evaluateRsiCosPhiSignal(70.1, -0.61), 'SHORT');
assert.equal(evaluateRsiCosPhiSignal(70, -0.61), null);
assert.equal(evaluateRsiCosPhiSignal(70.1, -0.6), null);
assert.equal(evaluateRsiCosPhiSignal(25, -0.8), null);
assert.equal(evaluateRsiCosPhiSignal(80, 0.8), null);

assert.equal(
  evaluateRsiCosPhiSignal(28, 0.7, { rsi: 27, signedCosPhi: 0.72 }),
  null,
  'kein zweiter Long, solange das Setup schon aktiv ist'
);
assert.equal(
  evaluateRsiCosPhiSignal(28, 0.7, { rsi: 31, signedCosPhi: 0.72 }),
  'LONG'
);

const server = DEFAULT_STRATEGY_TEMPLATES.find((s) => s.id === 'strat_rsi_cos_phi');
const client = INITIAL_CLIENT_STRATEGIES.find((s) => s.id === 'strat_rsi_cos_phi');
assert.ok(server, 'Server-Sammlung muss die RSI/CosPhi-Strategie enthalten');
assert.ok(client, 'Client-Sammlung muss die RSI/CosPhi-Strategie enthalten');
assert.equal(server?.templateType, 'RSI_COS_PHI');
assert.equal(client?.templateType, 'RSI_COS_PHI');
assert.equal(server?.direction, 'BOTH');
assert.equal(server?.advanced.rsiFastPeriod, 14);
assert.equal(server?.initialCapital, 100);

console.log('rsi-cos-phi-strategy-selftest ok');
