# Real ML Networks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the AI Studio learning stubs with trained models whose live scores are consumed by the 30-minute chart forecast, the chart overlays, the debate judge, and the existing 3-bar closed loop.

**Architecture:** Observed Kraken/cascade candles are collected into a local lake. A shared TypeScript feature builder computes the same candle features the live 30m engine already uses. Python trains one XGBoost 30m classifier, one small CPU candle-sequence net, and one XGBoost 3-bar continuation classifier. Node scores through a local Python bridge. Each score becomes a live tensor or overlay value only after walk-forward validation passes. Missing model, synthetic bars, or failed inference mark that input unavailable and the rest of the app continues.

**Tech Stack:** Existing Node/Express/TypeScript app in `/home/finn-powers/Projects/omega-nio`; Python 3.14 venv; `xgboost`; `torch` CPU; `numpy`; `scikit-learn`. No live orders. No Gemini retraining. No ONNX runtime unless a later reader is added.

**Spec:** This plan is the locked spec. AI Studio screens stay visual only.

## Global Constraints

- Implementation repo: `/home/finn-powers/Projects/omega-nio`. Do not edit `/home/finn-powers/Downloads/omega-nio---the-judge-&-the-swarm`.
- Paper-first. Do not add a live-order path. Leave `autoExecuteJudge` unchanged.
- Observed candles only. If `isSynthetic === true` or `dataOrigin !== 'OBSERVED'`, do not train and do not mark a model factor available.
- No seed prices, no BTC fallback for a missing symbol model, no `lastPrice || 1`, no hardcoded catalog prices.
- A model score is used only if a later live reader consumes it: chart 30m snapshot, chart overlay, debate judge payload, or 3-bar gate.
- Do not implement Deep-RL actor-critic, `NEURAL_SCORING_TREND` as a net, unused ONNX export, or a studio-only model.
- Do not commit unless Finn explicitly asks. Do not commit `.env*`. Keep trained weights under `data/ml/` and gitignore them.
- Live verification uses the omega-nio process. In the current environment that process listens on port **3002**. Port 3000 is a different process; do not treat it as this app.
- Imports stay at the top of each module. Switches over unions use a `never` default.
- Feature math for training and live inference must be the same TypeScript functions. Python trains on the exported feature rows; it does not reimplement RSI/EMA/SMC.

## Current facts the implementer must not ignore

- 30m factors today: `mtf_1m_momentum`, `mtf_5m_structure`, `mtf_15m_regime`, `quantum_mean_reversion`, `smc_inducement`, `orderflow_microstructure`, `ccxt_lead_lag`, `ai_debate_judge`. Composite score drives the chart cone.
- Chart polls `GET /api/prediction/30m?symbol=` every 60s. Snapshot cache in the engine is 45s.
- Closed-loop TypeScript trees exist in `src/server/tensorClosedLoopEngine.ts`, but live `/api/tensor-loop/state` currently has 0 samples and 0 trees. Chart dots, commentator gate, and judge `machineLearningClosedLoop` already read this state.
- Candle overlay `PatternGlowOverlaySvg` cosine-matches built-in 21D prototypes. It does not score a trained net.
- `GET /api/market/ohlc` returns observed Kraken bars, about 720 per timeframe for BTC/ETH/SOL/HYPE. There is no `30m` candle timeframe. HYPE 1d has 334 bars. The 30m engine currently fetches only 90 bars of 1m/5m/15m.
- `data/prediction-30m-state.json` holds 160 tracked forecasts with the 8 factor values. 126 are settled at 30m, mostly BTC and HYPE. Settlement uses the next live snapshot price, not the exact horizon close. This log is calibration only, not the main training set.
- Books, lead-lag ticks, and debate verdicts are snapshot-only. They stay out of the historical training matrix. They remain separate live 30m factors.
- `python3` is 3.14.4 with `torch`, `sklearn`, `numpy`. `xgboost` is not installed. `python3.11` exists and has none of those packages.
- There is no Python subprocess bridge today. `child_process` is used only for the Kraken CLI.
- There is no existing JS test runner. Add `tsx` self-tests under `scripts/ml/`.

## Review Focus

1. Synthetic or missing candles must not produce `available: true` on `xgb_30m` or `candle_seq_net`. Expected: factor present, `available: false`, composite renormalizes over remaining available factors.
2. A symbol with no trained artifact, including a typo symbol, must not silently score with the BTC model. Expected: unavailable, summary names the missing artifact.
3. Walk-forward failure must keep the previous accepted artifact if one exists; if none exists, the factor stays unavailable. Expected: chart still renders the other factors.
4. Old `prediction-30m-state.json` rows lack the new factor keys. Expected: load succeeds; MWU skips missing/unavailable new factors; weights renormalize to the new key set.
5. Python missing, `xgboost` missing, or inference timeout must not crash `/api/prediction/30m`. Expected: HTTP 200 snapshot, model factors unavailable, error text in `summary`.

## File map

Create:

- `requirements-ml.txt` — pinned ML deps for the venv
- `src/shared/mlContracts.ts` — feature names, artifact metadata, inference request/response
- `src/server/predictionFeatureEngine.ts` — extracted live feature math used by 30m engine and collector
- `src/server/mlInferenceBridge.ts` — `execFile` Python infer, timeouts, fail-closed parse
- `src/server/ohlcLake.ts` — persist observed bars, reject synthetic
- `scripts/ml/collect_ohlc.ts` — fetch cascade bars into the lake
- `scripts/ml/build_dataset.ts` — walk bars, emit CSV/JSONL feature rows and labels
- `scripts/ml/train_xgb_30m.py`
- `scripts/ml/train_candle_seq.py`
- `scripts/ml/train_xgb_bar3.py`
- `scripts/ml/infer_models.py` — one stdin/stdout scorer for all three models
- `scripts/ml/selftest_features.ts`
- `scripts/ml/selftest_bridge.ts`
- `scripts/ml/selftest_prediction_factors.ts`

Modify:

- `src/shared/prediction30mContracts.ts` — add `xgb_30m` and `candle_seq_net`
- `src/server/prediction30mEngine.ts` — call extracted features; append two factors; persist them on tracked rows
- `src/server/tensorClosedLoopEngine.ts` — train/score through Python XGBoost; keep public function names
- `src/server/decisionJudgeEngine.ts` — add 30m model scores next to closed-loop snapshot
- `src/features/lwc-chart/PatternGlowOverlaySvg.tsx` — show net score on TENSOR_21D hits
- `src/features/lwc-chart/LwcThreePaneTerminal.tsx` — pass latest net score into the overlay if needed
- `server.ts` — `GET /api/ml/status`, `POST /api/ml/score-candle`, collector is CLI not a public write route
- `.gitignore` — `data/ml/`, `.venv-ml/`
- `package.json` — scripts `ml:venv`, `ml:collect`, `ml:dataset`, `ml:train`, `ml:selftest`

Do not modify: live execution gates; Kraken CLI trading commands.

## Locked model contracts

### Shared feature vector for 30m XGBoost

`XGB_30M_FEATURE_NAMES` length 24, all finite numbers:

1. `mtf_1m_score`
2. `mtf_5m_score`
3. `mtf_15m_score`
4. `mtf_1m_rsi14` (or 50 if null)
5. `mtf_5m_rsi14`
6. `mtf_15m_rsi14`
7. `mtf_1m_ema_slope_pct`
8. `mtf_5m_ema_slope_pct`
9. `mtf_15m_ema_slope_pct`
10. `mtf_5m_atr_pct`
11. `quantum_z`
12. `quantum_reversion_pressure`
13. `quantum_half_life` (0 if null)
14. `smc_score`
15. `orderflow_score`
16. `ret_1m_pct`
17. `ret_5m_pct`
18. `ret_15m_pct`
19. `rvol_1m`
20. `candle21_body_t0`
21. `candle21_range_atr_t0`
22. `candle21_rvol_t0`
23. `hour_phase` same formula as `buildTensorVectorFromSignal`
24. `symbol_id` stable integer: BTC=1, ETH=2, SOL=3, HYPE=4; any other symbol is not scored

Do not include `ccxt_lead_lag` or `ai_debate_judge` in this matrix.

### Labels

- 30m XGBoost: at closed 5m bar `t`, `fwd = close[t+6] / close[t] - 1`. If `abs(fwd) < 0.0004`, drop the row. Else `y = 1` if `fwd > 0`, else `0`. Live factor value = `clamp(2 * p_up - 1, -1, 1)`.
- Candle net: same 30m label, input = last 32 closed 5m bars, each bar 7 features from `buildCandleTensor21At` for that bar as a 1-bar window padded into the 21D builder by using the existing 3-bar builder at each index `i>=2` and taking the last 7 values, plus the bar return. Exact input shape: `[32, 8]` = 7 candle features + `ret_pct`.
- 3-bar XGBoost: keep the existing 14 names in `TENSOR_FEATURE_NAMES`. Label remains `finalLabel` from `recordTensorOutcome`: 1 only if `bar3Outcome === 'VALID'` and 15m aligned continuation `>= 0.10`.

### Walk-forward gate

- Sort rows by timestamp.
- Train on the first 70% of timestamps, validate on the last 30%. No shuffle across the cut.
- Baseline: sign of `mtf_15m_score` on the same validation rows, ignoring zeros.
- Accept artifact only if validation directional accuracy `>= baseline + 0.01` and validation Brier `<= 0.25` and validation rows `>= 80`.
- Write `metrics.json` beside the artifact with train/val counts, accuracy, baseline, Brier, feature names, trainedAt, symbol set.

### Availability

A 30m model factor is `available: true` only when all are true:

- snapshot `dataOrigin === 'OBSERVED'`
- artifact `accepted === true`
- inference returned finite `pUp` in `[0, 1]`
- feature vector length matches the contract
- symbol is one of BTC/USD, ETH/USD, SOL/USD, HYPE/USD

Otherwise `value: 0`, `available: false`.

### Default weights after adding two factors

Replace `DEFAULT_TENSOR_WEIGHTS` with values that sum to 1.00:

```
mtf_1m_momentum: 0.11
mtf_5m_structure: 0.13
mtf_15m_regime: 0.12
quantum_mean_reversion: 0.10
smc_inducement: 0.11
orderflow_microstructure: 0.08
ccxt_lead_lag: 0.07
ai_debate_judge: 0.08
xgb_30m: 0.12
candle_seq_net: 0.08
```

Keep `MIN_TENSOR_WEIGHT = 0.04`, `MAX_TENSOR_WEIGHT = 0.35`. `loadStore` already merges missing keys through `normalizeWeights`.

### Artifact paths

```
data/ml/ohlc/{SYMBOL}_{TF}.json
data/ml/datasets/xgb_30m.jsonl
data/ml/datasets/candle_seq.npz
data/ml/datasets/xgb_bar3.jsonl
data/ml/models/xgb_30m.json
data/ml/models/xgb_30m.metrics.json
data/ml/models/candle_seq.pt
data/ml/models/candle_seq.metrics.json
data/ml/models/xgb_bar3.json
data/ml/models/xgb_bar3.metrics.json
data/ml/runtime.json
```

`SYMBOL` in filenames uses `BTCUSD` form: strip `/`.

---

### Task 1: ML contracts, gitignore, and Python runtime

**Files:**
- Create: `src/shared/mlContracts.ts`
- Create: `requirements-ml.txt`
- Modify: `.gitignore`
- Modify: `package.json`
- Test: `scripts/ml/selftest_features.ts` (created in Task 2; this task only adds the runtime check)

**Interfaces:**
- Produces: `XGB_30M_FEATURE_NAMES`, `CANDLE_SEQ_STEPS = 32`, `CANDLE_SEQ_BAR_FEATURES = 8`, `MlArtifactMetrics`, `MlScoreRequest`, `MlScoreResponse`, `ML_SYMBOL_IDS`

- [ ] **Step 1: Write `src/shared/mlContracts.ts`**

Export the exact feature-name arrays and types from Locked model contracts. `MlScoreResponse` fields: `ok: boolean`, `model: 'xgb_30m' | 'candle_seq_net' | 'xgb_bar3'`, `pUp: number | null`, `value: number | null`, `accepted: boolean`, `modelVersion: string | null`, `reason: string`.

- [ ] **Step 2: Write `requirements-ml.txt`**

```
xgboost==2.1.4
torch==2.15.0
numpy==2.5.2
scikit-learn==1.9.1
```

If a pin cannot install on the chosen interpreter, stop and record the resolver error. Do not swap XGBoost for the TypeScript tree trainer.

- [ ] **Step 3: Create the venv and install**

```bash
cd /home/finn-powers/Projects/omega-nio
python3 -m venv .venv-ml
.venv-ml/bin/pip install -r requirements-ml.txt
.venv-ml/bin/python -c "import xgboost,torch,sklearn,numpy; print(xgboost.__version__, torch.__version__)"
```

Expected: prints versions, exit 0. Write `data/ml/runtime.json` as `{"python":"<absolute .venv-ml/bin/python>"}`.

- [ ] **Step 4: Gitignore local ML state**

Add:

```
.venv-ml/
data/ml/
```

- [ ] **Step 5: Add package.json scripts**

```
"ml:collect": "tsx scripts/ml/collect_ohlc.ts",
"ml:dataset": "tsx scripts/ml/build_dataset.ts",
"ml:train": ".venv-ml/bin/python scripts/ml/train_xgb_30m.py && .venv-ml/bin/python scripts/ml/train_candle_seq.py && .venv-ml/bin/python scripts/ml/train_xgb_bar3.py",
"ml:selftest": "tsx scripts/ml/selftest_features.ts && tsx scripts/ml/selftest_bridge.ts && tsx scripts/ml/selftest_prediction_factors.ts"
```

- [ ] **Step 6: Verify runtime**

Run: `.venv-ml/bin/python -c "import xgboost"`
Expected: exit 0.

---

### Task 2: Extract shared prediction features

**Files:**
- Create: `src/server/predictionFeatureEngine.ts`
- Modify: `src/server/prediction30mEngine.ts`
- Test: `scripts/ml/selftest_features.ts`

**Interfaces:**
- Consumes: `OHLCVCandle`, `computeInducementAnalysis`, `detectActiveFVGs`, `detectActiveOrderBlocks`, `computeVolumeFootprint`, `buildCandleTensor21At`
- Produces: `evaluateTimeframe`, `computeQuantumBands`, `computeSmcScore`, `computeOrderflowScore`, `buildXgb30mFeatureVector`, `buildCandleSeqMatrix`

- [ ] **Step 1: Write the failing self-test**

`scripts/ml/selftest_features.ts` builds 90 synthetic-but-valid OHLCV bars with strictly increasing timestamps, rising closes, and positive volume. It imports `buildXgb30mFeatureVector` and asserts:

- returned array length is 24
- every value is finite
- `mtf_5m_score` equals `evaluateTimeframe(bars5m, '5m').score` for the same window

Run: `npx tsx scripts/ml/selftest_features.ts`
Expected: FAIL, module not found.

- [ ] **Step 2: Move the live math without changing outputs**

Move `calcEma`, `calcWilderRsi`, `calcWilderAtr`, `calcVwap`, `biasFromScore`, `evaluateTimeframe`, `computeQuantumBands`, the SMC score block, and the orderflow score block out of `prediction30mEngine.ts` into `predictionFeatureEngine.ts`. Export them. `prediction30mEngine.ts` imports and calls them. Live snapshot numbers for the same candles must stay the same.

- [ ] **Step 3: Implement `buildXgb30mFeatureVector`**

Signature:

```ts
export function buildXgb30mFeatureVector(input: {
  symbol: string;
  c1: OHLCVCandle[];
  c5: OHLCVCandle[];
  c15: OHLCVCandle[];
  btc5m: OHLCVCandle[] | null;
  nowMs: number;
}): number[] | null
```

Return `null` if any series has fewer than 18 bars, last close `<= 0`, or symbol id is missing. Use only closed bars if the candle objects carry `isFinal`; if the field is absent, drop the last bar when its close time is still in the future. Compute the 24 features in contract order.

- [ ] **Step 4: Implement `buildCandleSeqMatrix`**

Signature:

```ts
export function buildCandleSeqMatrix(c5: OHLCVCandle[]): number[][] | null
```

Need at least 34 five-minute bars so 32 windows can be built with the 21D builder. Return 32 rows of 8 values. Return `null` if any value is non-finite.

- [ ] **Step 5: Re-run the self-test**

Run: `npx tsx scripts/ml/selftest_features.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck**

Run: `npx tsc --noEmit`
Expected: exit 0.

---

### Task 3: Observed OHLC lake and dataset builder

**Files:**
- Create: `src/server/ohlcLake.ts`
- Create: `scripts/ml/collect_ohlc.ts`
- Create: `scripts/ml/build_dataset.ts`

**Interfaces:**
- Consumes: `fetchCascadedMarketData`, `buildXgb30mFeatureVector`, `buildCandleSeqMatrix`
- Produces: lake JSON files and `data/ml/datasets/xgb_30m.jsonl`

- [ ] **Step 1: Implement the collector**

`collect_ohlc.ts` fetches, for each of `BTC/USD`, `ETH/USD`, `SOL/USD`, `HYPE/USD` and each of `1m`, `5m`, `15m`, `limit=720`, through `fetchCascadedMarketData`. Write a file only when `isSynthetic === false` and every kept bar has finite OHLC, `close > 0`, and strictly increasing `time`. Drop the unfinished last bar. If a fetch throws, skip that symbol/timeframe and continue; do not write a partial fake series.

- [ ] **Step 2: Run collection against the live cascade**

The omega-nio server does not have to be up; the collector calls `fetchCascadedMarketData` in-process.

Run: `npx tsx scripts/ml/collect_ohlc.ts`
Expected: `data/ml/ohlc/BTCUSD_5m.json` exists and `bars.length >= 200`. Repeat check for ETH, SOL, HYPE 5m.

- [ ] **Step 3: Build labeled 30m rows**

`build_dataset.ts` walks each symbol’s 5m lake. At each index `t` with enough history, slice 1m/5m/15m windows that end at `t` (use 1m/15m bars with `time <= t_5m_close`). Build the 24-feature vector. Label with the 6-bar forward 5m close. Append JSONL rows:

```json
{"ts":0,"symbol":"BTC/USD","x":[...24 numbers...],"y":1,"fwdRet":0.0012}
```

Skip a row when the feature builder returns `null` or the forward bar is missing.

Also write `data/ml/datasets/candle_seq.jsonl` with `{"ts","symbol","seq": number[32][8], "y", "fwdRet"}`.

- [ ] **Step 4: Verify dataset**

Run: `npx tsx scripts/ml/build_dataset.ts`
Expected: `xgb_30m.jsonl` has at least 400 rows across the four symbols; every `x.length === 24`; every `y` is 0 or 1.

---

### Task 4: Train and gate the 30m XGBoost model

**Files:**
- Create: `scripts/ml/train_xgb_30m.py`
- Create: `scripts/ml/infer_models.py`

**Interfaces:**
- Consumes: `data/ml/datasets/xgb_30m.jsonl`
- Produces: `data/ml/models/xgb_30m.json`, `data/ml/models/xgb_30m.metrics.json`

- [ ] **Step 1: Train with walk-forward**

`train_xgb_30m.py` loads JSONL, sorts by `ts`, splits 70/30 by time, trains `xgboost.XGBClassifier` with:

```
n_estimators=120
max_depth=3
learning_rate=0.08
subsample=0.8
colsample_bytree=0.8
objective=binary:logistic
eval_metric=logloss
n_jobs=2
```

Compute baseline and Brier on the validation slice. Set `accepted` from the locked gate. Always write metrics. Write the booster only when `accepted` is true; if a previous accepted booster exists and the new one fails, keep the previous booster and write the new metrics with `accepted: false` and `keptPrevious: true`.

- [ ] **Step 2: Inference CLI**

`infer_models.py` reads one JSON object from stdin:

```json
{"model":"xgb_30m","features":[...24...]}
```

Writes one JSON object to stdout matching `MlScoreResponse`. If the artifact is missing or not accepted, `ok: false`, `pUp: null`.

- [ ] **Step 3: Train and score one real row**

```bash
.venv-ml/bin/python scripts/ml/train_xgb_30m.py
python3 - <<'PY'
import json, pathlib
p=pathlib.Path('data/ml/models/xgb_30m.metrics.json')
print(p.read_text()[:500])
PY
```

Expected: metrics file exists with `valRows >= 80`. If `accepted` is false, that is a valid training outcome; do not loosen the gate to force acceptance.

- [ ] **Step 4: Infer**

Pipe the first dataset row’s `x` into `infer_models.py`.
Expected: if accepted, `pUp` in `[0,1]`; if not accepted, `ok: false`.

---

### Task 5: Train the candle-sequence net

**Files:**
- Create: `scripts/ml/train_candle_seq.py`
- Modify: `scripts/ml/infer_models.py`

**Interfaces:**
- Consumes: `data/ml/datasets/candle_seq.jsonl`
- Produces: `data/ml/models/candle_seq.pt`, `data/ml/models/candle_seq.metrics.json`

- [ ] **Step 1: Define the net**

CPU `torch.nn.Module`:

- input `[B, 32, 8]`
- `Conv1d(8, 16, kernel_size=3, padding=1)` + ReLU
- `Conv1d(16, 16, kernel_size=3, padding=1)` + ReLU
- mean pool over time
- `Linear(16, 1)` + sigmoid

Train with Adam `lr=1e-3`, batch 64, max 25 epochs, early stop on validation logloss patience 4. Same 70/30 time split and same acceptance gate as Task 4. Save `state_dict` plus `featureSpec` `{steps:32, barFeatures:8}`.

- [ ] **Step 2: Extend inference**

`{"model":"candle_seq_net","seq":[...32x8...]}` returns `pUp` and `value = clamp(2*pUp-1,-1,1)`.

- [ ] **Step 3: Train**

Run: `.venv-ml/bin/python scripts/ml/train_candle_seq.py`
Expected: metrics file written. Same rule: do not loosen the gate.

---

### Task 6: Python bridge in Node

**Files:**
- Create: `src/server/mlInferenceBridge.ts`
- Create: `scripts/ml/selftest_bridge.ts`
- Modify: `server.ts`

**Interfaces:**
- Consumes: `data/ml/runtime.json`, `scripts/ml/infer_models.py`
- Produces: `scoreXgb30m(features: number[]): Promise<MlScoreResponse>`, `scoreCandleSeq(seq: number[][]): Promise<MlScoreResponse>`, `scoreBar3(features: number[]): Promise<MlScoreResponse>`, `getMlStatus()`

- [ ] **Step 1: Write the failing bridge self-test**

Call `scoreXgb30m` with 24 zeros after writing a fake runtime path that does not exist.
Expected before implementation: FAIL, function missing.
Expected after implementation: `ok: false`, `reason` mentions missing runtime or artifact. Must not throw.

- [ ] **Step 2: Implement `execFile` bridge**

Use `execFile(pythonPath, [inferScript], { timeout: 4000, maxBuffer: 1_000_000 })`, write the request JSON to stdin, parse stdout as `MlScoreResponse`. On timeout, non-zero exit, or invalid JSON, return `{ ok:false, pUp:null, value:null, accepted:false, reason }`. Never throw into the prediction route.

Read the interpreter from `data/ml/runtime.json`. If the file is missing, fail closed.

- [ ] **Step 3: Add `GET /api/ml/status`**

Return artifact existence, `accepted`, metrics, and runtime path presence. No model weights in the response.

- [ ] **Step 4: Run self-test**

Run: `npx tsx scripts/ml/selftest_bridge.ts`
Expected: PASS.

---

### Task 7: Wire the two scores into the 30m forecast

**Files:**
- Modify: `src/shared/prediction30mContracts.ts`
- Modify: `src/server/prediction30mEngine.ts`
- Create: `scripts/ml/selftest_prediction_factors.ts`
- Modify: `src/server/decisionJudgeEngine.ts`

**Interfaces:**
- Consumes: `buildXgb30mFeatureVector`, `buildCandleSeqMatrix`, `scoreXgb30m`, `scoreCandleSeq`
- Produces: snapshot factors `xgb_30m` and `candle_seq_net`; judge payload field `predictionModels`

- [ ] **Step 1: Extend the factor union and labels**

Add `'xgb_30m' | 'candle_seq_net'` to `TensorFactorId`. Labels: `'XGBoost 30m'`, `'Kerzennetz 30m'`. Update `DEFAULT_TENSOR_WEIGHTS` to the locked table.

- [ ] **Step 2: Write the failing factor self-test**

The test imports `DEFAULT_TENSOR_WEIGHTS` and asserts the ten keys exist and the values sum to 1 within `1e-9`.
Run: `npx tsx scripts/ml/selftest_prediction_factors.ts`
Expected: FAIL until Step 1 is done; after Step 1, this assertion PASSes. Then assert a mocked unavailable model yields `available: false` once the engine helper exists.

- [ ] **Step 3: Score inside `getPrediction30mSnapshot`**

After the existing eight factors are computed, build the 24-vector and 32×8 matrix from the same `c1/c5/c15` already fetched. Call the bridge. Append:

```
{ id: 'xgb_30m', value, available, summary }
{ id: 'candle_seq_net', value, available, summary }
```

`summary` examples: `XGBoost pUp=0.61 · v3` or `XGBoost nicht verfügbar: walk-forward`. The existing available-weight renormalization then includes the new factors automatically. Tracked rows already copy `rawFactors`, so the new keys persist on new records.

Increase the 30m engine candle fetch from 90 to 180 bars for 1m/5m/15m so the 32-step net and 24-feature vector have history. Do not change the chart’s own OHLC route.

- [ ] **Step 4: Judge payload**

In `evaluateDecisionJudge`, add `predictionModels` from `getMlStatus()` plus the latest BTC or request-symbol scores if the prediction snapshot cache has them. Keep `machineLearningClosedLoop`. Do not block execution on the new scores.

- [ ] **Step 5: Live snapshot check**

With omega-nio on port 3002:

```bash
curl -sS 'http://127.0.0.1:3002/api/prediction/30m?symbol=BTC/USD&force=1' | python3 -c "import json,sys; s=json.load(sys.stdin)['snapshot']; print([(f['id'], f['available'], f['value'], f['summary']) for f in s['factors']])"
```

Expected: ten factors. `xgb_30m` and `candle_seq_net` are present. `available` is true only if that model was accepted. Chart floating panel lists the new labels because it maps `snapshot.factors`.

- [ ] **Step 6: Unavailable path**

Temporarily rename `data/ml/models/xgb_30m.json` and refresh.
Expected: `xgb_30m.available === false`, snapshot still `ok: true`. Restore the file.

---

### Task 8: Chart candle overlay consumes the net score

**Files:**
- Modify: `server.ts`
- Modify: `src/features/lwc-chart/PatternGlowOverlaySvg.tsx`
- Modify: `src/features/lwc-chart/LwcThreePaneTerminal.tsx`

**Interfaces:**
- Consumes: `POST /api/ml/score-candle` body `{ symbol, seq }`
- Produces: overlay hover text with `pUp` when the net is accepted

- [ ] **Step 1: Add `POST /api/ml/score-candle`**

Validate `seq` is 32×8 finite numbers. Return `MlScoreResponse`. Fail closed.

- [ ] **Step 2: Overlay reads the score**

When pattern glow is enabled, `LwcThreePaneTerminal` builds `buildCandleSeqMatrix` from the same sanitized 5m or current timeframe bars already on the chart. If the current chart timeframe is not 5m, resample is out of scope: score only when the visible series can form 34 bars of the chart’s own candles and the timeframe is `5m`. On other timeframes, keep cosine glow and show `Kerzennetz: nur 5m` in the hover card.

Add optional `modelScorePct: number | null` to `PatternGlowHit`. For `TENSOR_21D` hits, set it from the latest accepted net score. Hover card prints `Netz p(Up) xx%` when the number is finite.

- [ ] **Step 3: Browser check**

Open the terminal chart, select BTC/USD 5m, enable pattern glow.
Expected: existing cosine hits still appear. If the net is accepted, hover shows the net probability. If the net is not accepted, hover stays on the current cosine text and does not invent a probability.

---

### Task 9: Replace the 3-bar TypeScript trainer with XGBoost

**Files:**
- Modify: `src/server/tensorClosedLoopEngine.ts`
- Modify: `scripts/ml/train_xgb_bar3.py`
- Modify: `scripts/ml/build_dataset.ts`
- Modify: `scripts/ml/infer_models.py`

**Interfaces:**
- Consumes: existing `TensorScoreRequest.features` length 14
- Produces: same `scoreTensorSignal` / `retrainTensorLoopModel` / `getTensorLoopState` shapes, with `treeCount` equal to the booster tree count

- [ ] **Step 1: Historical 3-bar bootstrap dataset**

From each symbol’s 1m lake, walk bars. A candidate starts when `abs(close[t]/close[t-1]-1) >= 0.0008`. Direction UP if the move is positive. Bars `t+1,t+2,t+3` are VALID if each close stays beyond `anchor * (1 + dir * -0.0005)` using `CONFIRM_HOLD_TOLERANCE_PCT = -0.05` converted to a fraction (`-0.0005`). Build the 14-feature vector with `buildTensorVectorFromSignal` using:

- `moveBar3Pct` from anchor to bar3 close
- `elapsedConfirmSec = 180`
- `isClosedCandle = true`
- `sourceLabel = 'KRAKEN'`
- `rvol` from bar3 volume / 20-bar mean volume

15m outcome uses the close 15 one-minute bars after bar3. Write JSONL with `x` length 14 and `y` 0/1.

Need at least 80 labeled rows before training. If the lake cannot produce 80, leave the closed loop in shadow and record that in metrics. Do not invent samples.

- [ ] **Step 2: Train XGBoost on the 14 features**

Same classifier settings as Task 4, `max_depth=2`, `n_estimators=80`. Acceptance: validation rows `>= 24`, accuracy `>= 0.52`, Brier `<= 0.25`. This gate is lower than the 30m gate because the live store is empty and the historical reconstruction is an approximation of the commentator timer. Write metrics either way.

- [ ] **Step 3: Change scoring and retrain, keep the API**

`scoreTensorSignal` calls `scoreBar3(features)`. If the booster is accepted, `probability = pUp`. If not accepted, keep the existing `coldStartPriorProbability` and stay in shadow (`isEnforcing` remains false until `minSamplesToEnforce` live labels exist **and** the booster is accepted).

`retrainTensorLoopModel` writes live labeled samples to `data/ml/datasets/xgb_bar3_live.jsonl`, concatenates with the bootstrap file, and retrains. Keep CSV/JSON export.

`getTensorLoopState().model.treeCount` reads the booster’s tree count. `version` increments on each accepted train.

- [ ] **Step 4: Live closed-loop check**

```bash
curl -sS http://127.0.0.1:3002/api/tensor-loop/state | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['model']['version'], d['model']['treeCount'], d['isEnforcing'], d['model']['metrics'])"
```

Expected: if bootstrap+train accepted, `treeCount > 0`. Chart dots still load from this route. Commentator still posts `/api/tensor-loop/score`.

---

### Task 10: End-to-end verification

**Files:**
- None beyond fixes required by failed checks

- [ ] **Step 1: Self-tests and typecheck**

```bash
cd /home/finn-powers/Projects/omega-nio
npx tsc --noEmit
npm run ml:selftest
```

Expected: both exit 0.

- [ ] **Step 2: Live four-symbol prediction**

For `BTC/USD`, `ETH/USD`, `SOL/USD`, `HYPE/USD`, fetch `/api/prediction/30m?symbol=...&force=1`.
Expected: `dataOrigin === 'OBSERVED'`, ten factors, no factor value `null`, model factors unavailable only with a reason.

- [ ] **Step 3: Judge payload**

Call the existing decision-judge route used by the app with a BTC market snapshot.
Expected: payload includes `machineLearningClosedLoop` and `predictionModels`. No live order is placed.

- [ ] **Step 4: Chart**

Open the omega-nio UI on the 3002 process. Confirm the 30m panel lists `XGBoost 30m` and `Kerzennetz 30m`. Confirm closed-loop dots still render. Confirm pattern-glow hover does not show a fake net probability when the net is unaccepted.

- [ ] **Step 5: Out-of-scope confirmation**

`generateSwarmSignals` remains unused. No new live-order route exists. `autoExecuteJudge` remains false unless it was already true before this work.

## Execution notes for the external coder

Work in `/home/finn-powers/Projects/omega-nio` on this branch `plan/real-ml-networks`, or on a child branch of it. Implement tasks in order. After each task, run that task’s verification command. If walk-forward rejects a model, keep the factor unavailable and continue; do not lower the gate. Commit the implementation and push the coded branch so it can be retrieved locally.

The 160-row prediction log may be used after go-live as a calibration report: compare settled 30m direction hits against `xgb_30m` sign. Do not train the first artifact on that log, because most debate/quantum values are zero and settlement prices are late snapshots.

## Arena handoff

This branch starts with only the implementation instruction. The arena agent should implement the tasks above on this same branch, or on a child branch of it, and push the coded result. After that finishes, retrieve the branch locally and continue verification here.
