#!/usr/bin/env python3
"""Walk-forward training for the 30m XGBoost classifier.

Contract (locked): 24 features, label `fwd = close[t+6] / close[t] - 1` at a
closed 5m bar, gate `valAccuracy >= baseline + 0.01`, `valBrier <= 0.25` and
`valRows >= 80`. A rejected run never overwrites an accepted artifact.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import xgboost as xgb

ROOT = Path(__file__).resolve().parents[2]
DATASET = ROOT / "data" / "ml" / "datasets" / "xgb_30m.jsonl"
MODEL_DIR = ROOT / "data" / "ml" / "models"
MODEL_PATH = MODEL_DIR / "xgb_30m.json"
METRICS_PATH = MODEL_DIR / "xgb_30m.metrics.json"

FEATURE_NAMES = [
    "mtf_1m_score",
    "mtf_5m_score",
    "mtf_15m_score",
    "mtf_1m_rsi14",
    "mtf_5m_rsi14",
    "mtf_15m_rsi14",
    "mtf_1m_ema_slope_pct",
    "mtf_5m_ema_slope_pct",
    "mtf_15m_ema_slope_pct",
    "mtf_5m_atr_pct",
    "quantum_z",
    "quantum_reversion_pressure",
    "quantum_half_life",
    "smc_score",
    "orderflow_score",
    "ret_1m_pct",
    "ret_5m_pct",
    "ret_15m_pct",
    "rvol_1m",
    "candle21_body_t0",
    "candle21_range_atr_t0",
    "candle21_rvol_t0",
    "hour_phase",
    "symbol_id",
]
FEATURE_COUNT = len(FEATURE_NAMES)
BASELINE_FEATURE_INDEX = 2  # mtf_15m_score

TRAIN_FRACTION = 0.7
MIN_EDGE = 0.01
MAX_BRIER = 0.25
MIN_VAL_ROWS = 80
GATE_TEXT = "acc >= baseline + 0.01 & brier <= 0.25 & valRows >= 80"


def load_rows(path: Path) -> list[dict]:
    rows: list[dict] = []
    if not path.exists():
        return rows
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue
            x = obj.get("x")
            y = obj.get("y")
            ts = obj.get("ts")
            if not isinstance(x, list) or len(x) != FEATURE_COUNT:
                continue
            if y not in (0, 1) or not isinstance(ts, (int, float)):
                continue
            if not all(isinstance(v, (int, float)) and np.isfinite(v) for v in x):
                continue
            rows.append(obj)
    rows.sort(key=lambda r: r["ts"])
    return rows


def baseline_accuracy(rows: list[dict]) -> tuple[float, int]:
    pairs = [(r["x"][BASELINE_FEATURE_INDEX], r["y"]) for r in rows]
    pairs = [(s, y) for s, y in pairs if isinstance(s, (int, float)) and s != 0]
    if not pairs:
        return 0.5, 0
    hits = sum(1 for s, y in pairs if (1 if s > 0 else 0) == y)
    return hits / len(pairs), len(pairs)


def brier(probs: np.ndarray, labels: np.ndarray) -> float:
    diffs = probs - labels
    return float(np.mean(diffs * diffs))


def previous_metrics() -> dict:
    try:
        return json.loads(METRICS_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def write_metrics(payload: dict) -> None:
    METRICS_PATH.parent.mkdir(parents=True, exist_ok=True)
    METRICS_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def main() -> int:
    rows = load_rows(DATASET)
    if not rows:
        prev = previous_metrics()
        keep_active = bool(MODEL_PATH.exists() and prev.get("accepted") is True)
        write_metrics(
            {
                "model": "xgb_30m",
                "accepted": keep_active,
                "lastRunAccepted": False,
                "keptPrevious": keep_active,
                "trainedAt": prev.get("trainedAt"),
                "attemptedAt": datetime.now(timezone.utc).isoformat(),
                "trainRows": prev.get("trainRows", 0),
                "valRows": prev.get("valRows", 0),
                "valAccuracy": prev.get("valAccuracy"),
                "baselineAccuracy": prev.get("baselineAccuracy"),
                "baselineRows": prev.get("baselineRows", 0),
                "valBrier": prev.get("valBrier"),
                "numTrees": prev.get("numTrees"),
                "featureNames": FEATURE_NAMES,
                "symbols": [],
                "gate": GATE_TEXT,
                "version": prev.get("version", 0),
                "notes": [f"Datensatz fehlt oder leer: {DATASET}"],
            }
        )
        print(f"[train_xgb_30m] kein Datensatz: {DATASET}", file=sys.stderr)
        return 1

    symbols = sorted({str(r.get("symbol", "?")) for r in rows})
    X = np.asarray([r["x"] for r in rows], dtype=np.float32)
    y = np.asarray([int(r["y"]) for r in rows], dtype=np.int32)

    cut = int(len(rows) * TRAIN_FRACTION)
    cut = max(1, min(len(rows) - 1, cut)) if len(rows) > 1 else 0
    X_train, y_train = X[:cut], y[:cut]
    X_val, y_val = X[cut:], y[cut:]
    val_rows = int(len(y_val))

    notes: list[str] = []
    metrics_prev = previous_metrics()
    version = int(metrics_prev.get("version", 0) or 0)

    accepted = False
    accuracy = None
    base_acc, base_rows = baseline_accuracy(rows[cut:])
    val_brier = None
    num_trees = None

    if val_rows < MIN_VAL_ROWS:
        notes.append(f"valRows={val_rows} < {MIN_VAL_ROWS} — Gate nicht anwendbar")
    elif len(np.unique(y_train)) < 2:
        notes.append("Trainingsmenge enthält nur eine Klasse — kein Booster")
    else:
        model = xgb.XGBClassifier(
            n_estimators=120,
            max_depth=3,
            learning_rate=0.08,
            subsample=0.8,
            colsample_bytree=0.8,
            objective="binary:logistic",
            eval_metric="logloss",
            n_jobs=2,
            tree_method="hist",
            random_state=42,
        )
        model.fit(X_train, y_train)
        probs = model.predict_proba(X_val)[:, 1]
        accuracy = float(np.mean((probs >= 0.5).astype(int) == y_val))
        val_brier = brier(probs, y_val.astype(np.float64))
        accepted = bool(
            accuracy >= base_acc + MIN_EDGE and val_brier <= MAX_BRIER and val_rows >= MIN_VAL_ROWS
        )
        if accepted:
            MODEL_DIR.mkdir(parents=True, exist_ok=True)
            model.get_booster().save_model(str(MODEL_PATH))
            num_trees = int(len(model.get_booster().get_dump()))
            version += 1
        else:
            notes.append(
                f"Gate verfehlt (acc={accuracy:.3f} baseline={base_acc:.3f} brier={val_brier:.3f})"
            )

    kept_previous = bool(not accepted and MODEL_PATH.exists())
    if kept_previous:
        notes.append("vorheriges akzeptiertes Artefakt bleibt aktiv")
    # `accepted` describes the artifact that is actually on disk: a failed run
    # must not deactivate a previously accepted booster.
    active_accepted = bool(accepted or (kept_previous and metrics_prev.get("accepted") is True))

    # A failed run must neither deactivate nor restate the artifact that stays on disk.
    preserved = metrics_prev if kept_previous else {}

    def keep(key: str, current):
        return preserved[key] if key in preserved else current

    trained_at = datetime.now(timezone.utc).isoformat()
    attempt = {
        "at": trained_at,
        "accepted": accepted,
        "trainRows": int(cut),
        "valRows": val_rows,
        "valAccuracy": None if accuracy is None else round(accuracy, 4),
        "baselineAccuracy": round(base_acc, 4),
        "valBrier": None if val_brier is None else round(val_brier, 4),
    }
    write_metrics(
        {
            "model": "xgb_30m",
            "accepted": active_accepted,
            "lastRunAccepted": accepted,
            "keptPrevious": kept_previous,
            "trainedAt": trained_at if accepted else metrics_prev.get("trainedAt"),
            "attemptedAt": trained_at,
            "trainRows": keep("trainRows", int(cut)),
            "valRows": keep("valRows", val_rows),
            "valAccuracy": keep("valAccuracy", attempt["valAccuracy"]),
            "baselineAccuracy": keep("baselineAccuracy", attempt["baselineAccuracy"]),
            "baselineRows": keep("baselineRows", base_rows),
            "valBrier": keep("valBrier", attempt["valBrier"]),
            "numTrees": keep("numTrees", num_trees),
            "featureNames": FEATURE_NAMES,
            "symbols": symbols,
            "gate": GATE_TEXT,
            "version": version,
            "lastAttempt": attempt,
            "notes": notes,
        }
    )
    print(
        f"[train_xgb_30m] rows={len(rows)} train={cut} val={val_rows} acc={accuracy} "
        f"baseline={round(base_acc, 4)} brier={val_brier} accepted={accepted}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
