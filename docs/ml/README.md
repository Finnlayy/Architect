# Real ML networks — implementation and operating notes

Implements `docs/superpowers/plans/2026-12-27-real-ml-networks.md` (30m XGBoost
classifier, 30m candle-sequence net, 3-bar XGBoost continuation model). The plan
stays the locked spec; this file records how it is wired today and how to run it.

## What is live now

| Surface | Consumer | Behavior |
| --- | --- | --- |
| `xgb_30m`, `candle_seq_net` factors | `GET /api/prediction/30m` → chart cone, floating factor panel | Present on every snapshot. `available: true` only with observed candles, an accepted artifact, a finite `pUp` and a scored symbol. Composite score renormalizes over available weights. |
| `predictionModels` | decision judge payload (`evaluateDecisionJudge`) | `getMlStatus()` plus the latest cached scores for BTC/USD and the request symbol. Informational only, never blocks execution. |
| `POST /api/ml/score-candle` | pattern-glow hover card (5m only) | `MlScoreResponse`. Hover prints `Netz p(Up) xx%` only when the net is accepted; other timeframes print `Kerzennetz: nur 5m`. |
| `xgb_bar3` | closed loop (`/api/tensor-loop/*`, chart dots, commentator gate) | Replaces the TypeScript tree trainer. Booster tree count and version come from `data/ml/models/xgb_bar3.metrics.json`. Enforcing still needs `minSamplesToEnforce` live labels **and** an accepted booster. |
| `GET /api/ml/status` | diagnostics | Artifact existence, gate decision, metrics, runtime presence. No weights. |

## Layout

```
requirements-ml.txt                 pinned Python deps
src/shared/mlContracts.ts           feature names, symbol ids, score/response contract, availability rule
src/server/predictionFeatureEngine.ts   live feature math (also used by the dataset builder)
src/server/mlInferenceBridge.ts     execFile bridge, timeouts, fail-closed parsing, status, trainer runner
src/server/ohlcLake.ts              observed-bar lake (rejects synthetic series)
src/server/predictionModelScoreCache.ts  latest scores for the judge (no import cycle)
scripts/ml/collect_ohlc.ts          lake collector (CLI)
scripts/ml/build_dataset.ts         30m + sequence + 3-bar datasets from the lake
scripts/ml/train_xgb_30m.py         walk-forward gate, keeps previous accepted artifact
scripts/ml/train_candle_seq.py      CPU conv net, same split and gate
scripts/ml/train_xgb_bar3.py        bootstrap + live labeled samples
scripts/ml/infer_models.py          one stdin/stdout scorer for all three models
scripts/ml/selftest_*.ts            feature, bridge and factor self-tests
```

Artifacts live under `data/ml/` (gitignored): `ohlc/`, `datasets/`, `models/`,
`runtime.json`. `SYMBOL` in file names is `BTCUSD` form.

## Running it

```bash
npm run ml:venv        # python3 -m venv .venv-ml && pip install -r requirements-ml.txt
npm run ml:collect     # observed candles -> data/ml/ohlc/*.json (needs exchange access)
npm run ml:dataset     # lake -> data/ml/datasets/*.jsonl
npm run ml:train       # three trainers, each writes metrics + (on accept) the artifact
npm run ml:selftest    # feature, bridge and factor self-tests
npx tsc --noEmit
```

`data/ml/runtime.json` must hold `{"python": "<absolute venv python>"}`. Without it
the bridge fails closed (no subprocess is spawned).

## Locked contracts (unchanged from the plan)

- `XGB_30M_FEATURE_NAMES` = 24 values, symbol ids BTC=1 ETH=2 SOL=3 HYPE=4. Any
  other symbol returns no vector and no score — there is no BTC fallback.
- Sequence net input `[32, 8]`: 7 candle-tensor features + bar return.
- 3-bar model keeps the 14 `TENSOR_FEATURE_NAMES`.
- Walk-forward: 70/30 by timestamp, baseline = sign of `mtf_15m_score`,
  accept when `acc >= baseline + 0.01`, `brier <= 0.25`, `valRows >= 80`
  (3-bar: `valRows >= 24`, `acc >= 0.52`).
- Default weights sum to 1.00 including `xgb_30m: 0.12` and `candle_seq_net: 0.08`.

## Implementation decisions worth knowing

1. **`accepted` describes the artifact on disk.** When a training run fails the
   gate or cannot run, the previous accepted artifact and its metrics stay
   active; the run is recorded in `lastAttempt` / `notes` and `keptPrevious:
   true`. A failed run can never deactivate a working model, and it never
   restates the accepted metrics with the failed numbers.
2. **Fast pre-check in the bridge.** A missing artifact or `accepted !== true`
   in the metrics file returns fail-closed without spawning Python. Python
   remains authoritative when it does run.
3. **Timeouts.** Boosters: 4000 ms (plan). The sequence net gets 12 s because
   `torch` imports cold per request. `ML_INFER_TIMEOUT_MS` can only raise these.
4. **Live scores are built from closed bars only** (`closedBarsOnly`), both in
   the 30m engine and in the chart, so inference never sees a forming candle
   that training never saw.
5. **`pinned versions`**: `xgboost==2.1.4`, `torch==2.16.0`, `numpy==2.4.6`,
   `scikit-learn==1.9.1`. The plan's `torch==2.15.0` / `numpy==2.5.2` pins do
   not resolve on the available interpreter, so the verified versions are
   pinned instead of swapping the runtime.

## Verification performed in the coding sandbox

Done (all exit 0): `npx tsc --noEmit`, `npx vite build`, `npm run ml:selftest`.

Done against a live process on port 3002 with probe artifacts built from
throwaway fixtures in `/tmp` (never in `data/ml`):

- `GET /api/ml/status` reports artifact/gate/runtime state, no weights.
- `POST /api/ml/score-candle` returns `pUp` for an accepted artifact; malformed
  matrices return HTTP 200 with `ok: false`.
- `/api/tensor-loop/score` scores through the Python booster
  (`SHADOW_PASSED · XGB v1 p=0.98`), falls back to the cold-start prior when the
  runtime is missing, and `/api/tensor-loop/state` reports booster `version` and
  `treeCount` (80 trees from an accepted probe artifact).
- A retrain with too few rows keeps the accepted booster (version and tree count
  unchanged, `keptPrevious: true`) instead of deleting it.
- Trainers were exercised for accepted, rejected and kept-previous outcomes;
  `infer_models.py` returned valid scores for all three models and fail-closed
  responses for wrong shapes, unknown models and unaccepted artifacts.

**Not verifiable in this sandbox:** the box has no route to Kraken/CCXT/Binance
(`SSL_ERROR_SYSCALL`), so `ml:collect` cannot fetch candles and
`/api/prediction/30m` answers `Für BTC/USD gibt es gerade keine echten
Kursdaten` exactly as before. No model was trained on synthetic or probe data
inside this repo — `data/ml/models` is intentionally empty here.

## Next steps on a machine with exchange access

1. `npm run ml:venv && npm run ml:collect` (this box: 720 bars per
   symbol/timeframe, so expect ~2.5 days of 5m history per run; run it
   repeatedly to grow the lake).
2. `npm run ml:dataset` — expect ≥ 400 30m rows before the gate can pass.
3. `npm run ml:train` — read `data/ml/models/*.metrics.json`. A rejection is a
   valid outcome; do not lower the gate.
4. `curl -sS 'http://127.0.0.1:3002/api/prediction/30m?symbol=BTC/USD&force=1'`
   and confirm ten factors with `xgb_30m` / `candle_seq_net` present, plus the
   unavailable path by temporarily renaming an artifact.
5. Chart check: 5m + pattern glow hover shows `Netz p(Up) xx%` only when
   accepted; other timeframes show `Kerzennetz: nur 5m`.
