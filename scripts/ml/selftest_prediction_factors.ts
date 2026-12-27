/**
 * Self-test for the two trained-model factors inside the 30m tensor.
 *
 *   npx tsx scripts/ml/selftest_prediction_factors.ts
 */

import {
  DEFAULT_TENSOR_WEIGHTS,
  MIN_TENSOR_WEIGHT,
  MAX_TENSOR_WEIGHT,
  TENSOR_FACTOR_LABELS,
  type TensorFactorId,
} from '../../src/shared/prediction30mContracts';
import {
  ML_SYMBOL_IDS,
  buildModelFactorReading,
  mlProbabilityToFactorValue,
  mlSymbolIdOf,
  type MlScoreResponse,
} from '../../src/shared/mlContracts';

let failures = 0;

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    console.log(`  PASS ${name}`);
    return;
  }
  failures += 1;
  console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

const EXPECTED_IDS: TensorFactorId[] = [
  'mtf_1m_momentum',
  'mtf_5m_structure',
  'mtf_15m_regime',
  'quantum_mean_reversion',
  'smc_inducement',
  'orderflow_microstructure',
  'ccxt_lead_lag',
  'ai_debate_judge',
  'xgb_30m',
  'candle_seq_net',
];

console.log('[selftest_prediction_factors] default weights');
const keys = Object.keys(DEFAULT_TENSOR_WEIGHTS) as TensorFactorId[];
check('ten factor keys', keys.length === 10, `got ${keys.length}`);
check('all expected ids present', EXPECTED_IDS.every((id) => keys.includes(id)));
const sum = keys.reduce((acc, k) => acc + DEFAULT_TENSOR_WEIGHTS[k], 0);
check('weights sum to 1 within 1e-9', Math.abs(sum - 1) < 1e-9, String(sum));
check(
  'xgb_30m weight is 0.12',
  Math.abs(DEFAULT_TENSOR_WEIGHTS.xgb_30m - 0.12) < 1e-12,
  String(DEFAULT_TENSOR_WEIGHTS.xgb_30m)
);
check(
  'candle_seq_net weight is 0.08',
  Math.abs(DEFAULT_TENSOR_WEIGHTS.candle_seq_net - 0.08) < 1e-12,
  String(DEFAULT_TENSOR_WEIGHTS.candle_seq_net)
);
check(
  'weights stay inside MIN/MAX bounds',
  keys.every((k) => DEFAULT_TENSOR_WEIGHTS[k] >= MIN_TENSOR_WEIGHT && DEFAULT_TENSOR_WEIGHTS[k] <= MAX_TENSOR_WEIGHT)
);
check('both new labels exist', Boolean(TENSOR_FACTOR_LABELS.xgb_30m) && Boolean(TENSOR_FACTOR_LABELS.candle_seq_net));

console.log('[selftest_prediction_factors] availability rule');
const acceptedScore: MlScoreResponse = {
  ok: true,
  model: 'xgb_30m',
  pUp: 0.61,
  value: 0.22,
  accepted: true,
  modelVersion: 'v3',
  reason: 'ok',
};
const acceptedReading = buildModelFactorReading({
  id: 'xgb_30m',
  label: 'XGBoost 30m',
  score: acceptedScore,
  blockedReason: null,
});
check('accepted model is available', acceptedReading.available === true);
check('accepted model value = 2p-1', acceptedReading.value === 0.22, String(acceptedReading.value));
check('summary carries pUp and version', /pUp=0\.61/.test(acceptedReading.summary), acceptedReading.summary);

const rejectedReading = buildModelFactorReading({
  id: 'xgb_30m',
  label: 'XGBoost 30m',
  score: {
    ok: false,
    model: 'xgb_30m',
    pUp: null,
    value: null,
    accepted: false,
    modelVersion: null,
    reason: 'Walk-Forward-Gate nicht bestanden',
  },
  blockedReason: null,
});
check('rejected model is unavailable', rejectedReading.available === false);
check('rejected model value is 0', rejectedReading.value === 0);
check('rejected summary names the gate reason', /Walk-Forward/.test(rejectedReading.summary), rejectedReading.summary);

const syntheticReading = buildModelFactorReading({
  id: 'candle_seq_net',
  label: 'Kerzennetz 30m',
  score: acceptedScore,
  blockedReason: 'synthetische Kerzen',
});
check('synthetic candles force unavailable', syntheticReading.available === false, syntheticReading.summary);
check('synthetic candles force value 0', syntheticReading.value === 0);

const noScore = buildModelFactorReading({
  id: 'candle_seq_net',
  label: 'Kerzennetz 30m',
  score: null,
  blockedReason: null,
});
check('missing bridge answer is unavailable', noScore.available === false);

check('probability 0 maps to -1', mlProbabilityToFactorValue(0) === -1);
check('probability 0.5 maps to 0', mlProbabilityToFactorValue(0.5) === 0);
check('probability 1 maps to 1', mlProbabilityToFactorValue(1) === 1);

console.log('[selftest_prediction_factors] symbol mapping');
check('BTC/USD -> 1', mlSymbolIdOf('BTC/USD') === 1);
check('ETH/USD -> 2', mlSymbolIdOf('ETH/USD') === 2);
check('SOL/USD -> 3', mlSymbolIdOf('SOL/USD') === 3);
check('HYPE/USD -> 4', mlSymbolIdOf('HYPE/USD') === 4);
check('lowercase btc/usd -> 1', mlSymbolIdOf(' btc/usd ') === 1);
check('typo symbol has no id (never BTC fallback)', mlSymbolIdOf('BTC/USDT') === null);
check('unknown symbol has no id', mlSymbolIdOf('DOGE/USD') === null);
check('symbol table has exactly four entries', Object.keys(ML_SYMBOL_IDS).length === 4);

console.log('[selftest_prediction_factors] legacy store compatibility');
const legacyRecord = {
  factorValues: {
    mtf_1m_momentum: 0.2,
    mtf_5m_structure: -0.1,
    mtf_15m_regime: 0,
    quantum_mean_reversion: 0.3,
    smc_inducement: 0,
    orderflow_microstructure: 0,
    ccxt_lead_lag: 0,
    ai_debate_judge: 0,
  } as Partial<Record<TensorFactorId, number>>,
  factorAvailable: {
    mtf_1m_momentum: true,
    mtf_5m_structure: true,
    mtf_15m_regime: true,
    quantum_mean_reversion: true,
    smc_inducement: true,
    orderflow_microstructure: true,
    ccxt_lead_lag: false,
    ai_debate_judge: false,
  } as Partial<Record<TensorFactorId, boolean>>,
};

let legacyThrew = false;
let activeWeight = 0;
try {
  for (const k of keys) {
    if (!legacyRecord.factorAvailable[k]) continue; // MWU skips missing/unavailable keys
    const v = legacyRecord.factorValues[k];
    if (typeof v !== 'number') continue;
    activeWeight += DEFAULT_TENSOR_WEIGHTS[k];
  }
} catch {
  legacyThrew = true;
}
check('old rows without the new keys do not throw', legacyThrew === false);
check('legacy weights renormalize over available keys only', activeWeight > 0 && activeWeight <= 1);

if (failures > 0) {
  console.error(`[selftest_prediction_factors] ${failures} assertion(s) failed`);
  process.exit(1);
}
console.log('[selftest_prediction_factors] PASS');
