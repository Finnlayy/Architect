#!/usr/bin/env python3
"""Trains the 3-bar continuation XGBoost model that replaces the TS tree trainer.

Data = historical bootstrap (`xgb_bar3.jsonl`) plus live labeled samples
(`xgb_bar3_live.jsonl`) when they exist. Gate: valRows >= 24, accuracy >= 0.52,
Brier <= 0.25. A rejected run never overwrites an accepted artifact.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import xgboost as xgb

ROOT = Path(__file__).resolve().parents[2]
DATASET_DIR = ROOT / "data" / "ml" / "datasets"
BOOTSTRAP_FILE = DATASET_DIR / "xgb_bar3.jsonl"
LIVE_FILE = DATASET_DIR / "xgb_bar3_live.jsonl"
MODEL_DIR = ROOT / "data" / "ml" / "models"
MODEL_PATH = MODEL_DIR / "xgb_bar3.json"
METRICS_PATH = MODEL_DIR / "xgb_bar3.metrics.json"

FEATURE_NAMES = [
    "dir_sign",
    "move_bar3_pct",
    "move_bar2_pct",
    "step_bar3_pct",
    "max_favorable_pct",
    "max_adverse_pct",
    "pullback_ratio",
    "rvol_norm",
    "change_5m_pct",
    "change_24h_aligned_pct",
    "elapsed_confirm_sec",
    "is_closed_candle",
    "source_tier",
    "hour_sin_cos_phase",
]
FEATURE_COUNT = len(FEATURE_NAMES)
# Older bootstrap rows, and models trained on them, saw prices after the decision.
DATA_VERSION = 2

TRAIN_FRACTION = 0.7
MIN_VAL_ROWS = 24
MIN_ACCURACY = 0.52
MAX_BRIER = 0.25
MIN_ROWS = 80
GATE_TEXT = "valRows >= 24 & acc >= 0.52 & brier <= 0.25"


def load_rows(path: Path) -> tuple[list[dict], int]:
    rows: list[dict] = []
    rejected = 0
    if not path.exists():
        return rows, rejected
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                rejected += 1
                continue
            x = obj.get("x")
            y = obj.get("y")
            ts = obj.get("ts")
            if not isinstance(x, list) or len(x) != FEATURE_COUNT or y not in (0, 1):
                rejected += 1
                continue
            if not isinstance(ts, (int, float)):
                obj["ts"] = 0
            rows.append(obj)
    return rows, rejected


def previous_metrics() -> dict:
    try:
        metrics = json.loads(METRICS_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if metrics.get("dataVersion") != DATA_VERSION:
        return {"version": metrics.get("version", 0)}
    return metrics


def write_metrics(payload: dict) -> None:
    payload = {**payload, "dataVersion": DATA_VERSION}
    METRICS_PATH.parent.mkdir(parents=True, exist_ok=True)
    METRICS_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def main() -> int:
    bootstrap, rejected_bootstrap = load_rows(BOOTSTRAP_FILE)
    current = [r for r in bootstrap if r.get("v") == DATA_VERSION]
    rejected_bootstrap += len(bootstrap) - len(current)
    bootstrap = current
    live, rejected_live = load_rows(LIVE_FILE)
    rows = sorted(bootstrap + live, key=lambda r: r.get("ts", 0))
    metrics_prev = previous_metrics()
    version = int(metrics_prev.get("version", 0) or 0)
    notes: list[str] = [
        f"bootstrap={len(bootstrap)} live={len(live)} verworfen={rejected_bootstrap + rejected_live}"
    ]

    if len(rows) < MIN_ROWS:
        notes.append(f"{len(rows)} Zeilen < {MIN_ROWS} — Closed Loop bleibt im Shadow-Modus")
        keep_active = bool(MODEL_PATH.exists() and metrics_prev.get("accepted") is True)
        write_metrics(
            {
                "model": "xgb_bar3",
                "accepted": keep_active,
                "lastRunAccepted": False,
                "keptPrevious": keep_active,
                "trainedAt": metrics_prev.get("trainedAt"),
                "attemptedAt": datetime.now(timezone.utc).isoformat(),
                "trainRows": metrics_prev.get("trainRows", 0),
                "valRows": metrics_prev.get("valRows", 0),
                "valAccuracy": metrics_prev.get("valAccuracy"),
                "baselineAccuracy": metrics_prev.get("baselineAccuracy"),
                "valBrier": metrics_prev.get("valBrier"),
                "numTrees": metrics_prev.get("numTrees"),
                "featureNames": FEATURE_NAMES,
                "symbols": sorted({str(r.get("symbol", "?")) for r in rows}),
                "gate": GATE_TEXT,
                "version": version,
                "notes": notes,
            }
        )
        print(f"[train_xgb_bar3] nur {len(rows)} Zeilen — kein Training", file=sys.stderr)
        return 1

    X = np.asarray([r["x"] for r in rows], dtype=np.float32)
    y = np.asarray([int(r["y"]) for r in rows], dtype=np.int32)
    cut = int(len(rows) * TRAIN_FRACTION)
    cut = max(1, min(len(rows) - 1, cut))
    X_train, y_train = X[:cut], y[:cut]
    X_val, y_val = X[cut:], y[cut:]
    val_rows = int(len(y_val))

    accepted = False
    accuracy = None
    val_brier = None
    num_trees = None

    if len(np.unique(y_train)) < 2:
        notes.append("Trainingsmenge enthält nur eine Klasse — kein Booster")
    else:
        model = xgb.XGBClassifier(
            n_estimators=80,
            max_depth=2,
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
        diffs = probs - y_val.astype(np.float64)
        val_brier = float(np.mean(diffs * diffs))
        accepted = bool(accuracy >= MIN_ACCURACY and val_brier <= MAX_BRIER and val_rows >= MIN_VAL_ROWS)
        if accepted:
            MODEL_DIR.mkdir(parents=True, exist_ok=True)
            model.get_booster().save_model(str(MODEL_PATH))
            num_trees = int(len(model.get_booster().get_dump()))
            version += 1
        else:
            notes.append(
                f"Gate verfehlt (acc={accuracy:.3f} brier={val_brier:.3f} valRows={val_rows})"
            )

    kept_previous = bool(not accepted and MODEL_PATH.exists() and metrics_prev.get("accepted") is True)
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
        "valBrier": None if val_brier is None else round(val_brier, 4),
    }
    write_metrics(
        {
            "model": "xgb_bar3",
            "accepted": active_accepted,
            "lastRunAccepted": accepted,
            "keptPrevious": kept_previous,
            "trainedAt": trained_at if accepted else metrics_prev.get("trainedAt"),
            "attemptedAt": trained_at,
            "trainRows": keep("trainRows", int(cut)),
            "valRows": keep("valRows", val_rows),
            "valAccuracy": keep("valAccuracy", attempt["valAccuracy"]),
            "baselineAccuracy": keep("baselineAccuracy", None),
            "valBrier": keep("valBrier", attempt["valBrier"]),
            "numTrees": keep("numTrees", num_trees),
            "featureNames": FEATURE_NAMES,
            "symbols": sorted({str(r.get("symbol", "?")) for r in rows}),
            "gate": GATE_TEXT,
            "version": version,
            "lastAttempt": attempt,
            "notes": notes,
        }
    )
    print(
        f"[train_xgb_bar3] rows={len(rows)} train={cut} val={val_rows} acc={accuracy} "
        f"brier={val_brier} accepted={accepted}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
