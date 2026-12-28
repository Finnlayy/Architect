#!/usr/bin/env python3
"""Trains the small CPU candle-sequence net on the locked 30m label.

Input `[32, 8]` (7 candle-tensor features + bar return). Same 70/30 time split,
same acceptance gate and same baseline (`mtf_15m_score` sign) as the XGBoost 30m
model. A rejected run never overwrites an accepted artifact.
"""

from __future__ import annotations

import json
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parents[2]
DATASET = ROOT / "data" / "ml" / "datasets" / "candle_seq.jsonl"
MODEL_DIR = ROOT / "data" / "ml" / "models"
MODEL_PATH = MODEL_DIR / "candle_seq.pt"
METRICS_PATH = MODEL_DIR / "candle_seq.metrics.json"

SEQ_STEPS = 32
SEQ_FEATURES = 8
TRAIN_FRACTION = 0.7
MIN_EDGE = 0.01
MAX_BRIER = 0.25
MIN_VAL_ROWS = 80
GATE_TEXT = "acc >= baseline + 0.01 & brier <= 0.25 & valRows >= 80"
MAX_EPOCHS = 25
PATIENCE = 4
BATCH_SIZE = 64
LEARNING_RATE = 1e-3


class CandleSeqNet(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.conv1 = nn.Conv1d(SEQ_FEATURES, 16, kernel_size=3, padding=1)
        self.conv2 = nn.Conv1d(16, 16, kernel_size=3, padding=1)
        self.head = nn.Linear(16, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:  # x: [B, 32, 8]
        h = x.transpose(1, 2)
        h = torch.relu(self.conv1(h))
        h = torch.relu(self.conv2(h))
        h = h.mean(dim=2)
        return torch.sigmoid(self.head(h)).squeeze(-1)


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
            seq = obj.get("seq")
            y = obj.get("y")
            ts = obj.get("ts")
            if not isinstance(seq, list) or len(seq) != SEQ_STEPS:
                continue
            if not all(isinstance(r, list) and len(r) == SEQ_FEATURES for r in seq):
                continue
            if not all(isinstance(v, (int, float)) and np.isfinite(v) for r in seq for v in r):
                continue
            if y not in (0, 1) or not isinstance(ts, (int, float)):
                continue
            rows.append(obj)
    rows.sort(key=lambda r: r["ts"])
    return rows


def baseline_accuracy(rows: list[dict]) -> tuple[float, int]:
    pairs = [(r.get("mtf15"), r["y"]) for r in rows]
    pairs = [(s, y) for s, y in pairs if isinstance(s, (int, float)) and s != 0]
    if not pairs:
        return 0.5, 0
    hits = sum(1 for s, y in pairs if (1 if s > 0 else 0) == y)
    return hits / len(pairs), len(pairs)


def previous_metrics() -> dict:
    try:
        return json.loads(METRICS_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def write_metrics(payload: dict) -> None:
    METRICS_PATH.parent.mkdir(parents=True, exist_ok=True)
    METRICS_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def logloss(probs: np.ndarray, labels: np.ndarray) -> float:
    eps = 1e-6
    p = np.clip(probs, eps, 1 - eps)
    return float(-np.mean(labels * np.log(p) + (1 - labels) * np.log(1 - p)))


def main() -> int:
    random.seed(42)
    np.random.seed(42)
    torch.manual_seed(42)

    rows = load_rows(DATASET)
    metrics_prev = previous_metrics()
    version = int(metrics_prev.get("version", 0) or 0)

    if not rows:
        keep_active = bool(MODEL_PATH.exists() and metrics_prev.get("accepted") is True)
        write_metrics(
            {
                "model": "candle_seq_net",
                "accepted": keep_active,
                "lastRunAccepted": False,
                "keptPrevious": keep_active,
                "trainedAt": metrics_prev.get("trainedAt"),
                "attemptedAt": datetime.now(timezone.utc).isoformat(),
                "trainRows": metrics_prev.get("trainRows", 0),
                "valRows": metrics_prev.get("valRows", 0),
                "valAccuracy": metrics_prev.get("valAccuracy"),
                "baselineAccuracy": metrics_prev.get("baselineAccuracy"),
                "baselineRows": metrics_prev.get("baselineRows", 0),
                "valBrier": metrics_prev.get("valBrier"),
                "numTrees": None,
                "featureNames": ["body_norm", "upper_wick", "lower_wick", "range_atr", "close_pos", "gap_atr", "rvol", "ret_pct"],
                "symbols": [],
                "gate": GATE_TEXT,
                "version": version,
                "notes": [f"Datensatz fehlt oder leer: {DATASET}"],
            }
        )
        print(f"[train_candle_seq] kein Datensatz: {DATASET}", file=sys.stderr)
        return 1

    symbols = sorted({str(r.get("symbol", "?")) for r in rows})
    X = np.asarray([r["seq"] for r in rows], dtype=np.float32)
    y = np.asarray([int(r["y"]) for r in rows], dtype=np.float32)

    cut = int(len(rows) * TRAIN_FRACTION)
    cut = max(1, min(len(rows) - 1, cut)) if len(rows) > 1 else 0
    X_train, y_train = X[:cut], y[:cut]
    X_val, y_val = X[cut:], y[cut:]
    val_rows = int(len(y_val))

    notes: list[str] = []
    accepted = False
    accuracy = None
    val_brier = None
    base_acc, base_rows = baseline_accuracy(rows[cut:])

    if val_rows < MIN_VAL_ROWS:
        notes.append(f"valRows={val_rows} < {MIN_VAL_ROWS} — Gate nicht anwendbar")
    elif len(np.unique(y_train)) < 2:
        notes.append("Trainingsmenge enthält nur eine Klasse — kein Netz")
    else:
        net = CandleSeqNet()
        optimizer = torch.optim.Adam(net.parameters(), lr=LEARNING_RATE)
        loss_fn = nn.BCELoss()

        train_x = torch.tensor(X_train, dtype=torch.float32)
        train_y = torch.tensor(y_train, dtype=torch.float32)
        val_x = torch.tensor(X_val, dtype=torch.float32)
        val_y = torch.tensor(y_val, dtype=torch.float32)

        best_state = {k: v.clone() for k, v in net.state_dict().items()}
        best_loss = float("inf")
        patience_left = PATIENCE

        for epoch in range(MAX_EPOCHS):
            net.train()
            permutation = torch.randperm(train_x.shape[0])
            for start in range(0, train_x.shape[0], BATCH_SIZE):
                idx = permutation[start : start + BATCH_SIZE]
                optimizer.zero_grad()
                preds = net(train_x[idx])
                loss = loss_fn(preds, train_y[idx])
                loss.backward()
                optimizer.step()

            net.eval()
            with torch.no_grad():
                val_preds = net(val_x)
                current = float(loss_fn(val_preds, val_y))
            if current < best_loss - 1e-5:
                best_loss = current
                best_state = {k: v.clone() for k, v in net.state_dict().items()}
                patience_left = PATIENCE
            else:
                patience_left -= 1
                if patience_left <= 0:
                    notes.append(f"Early Stop nach {epoch + 1} Epochen")
                    break

        net.load_state_dict(best_state)
        net.eval()
        with torch.no_grad():
            probs = net(val_x).numpy().astype(np.float64)
        labels = y_val.astype(np.float64)
        accuracy = float(np.mean((probs >= 0.5).astype(int) == labels.astype(int)))
        val_brier = float(np.mean((probs - labels) ** 2))
        accepted = bool(
            accuracy >= base_acc + MIN_EDGE and val_brier <= MAX_BRIER and val_rows >= MIN_VAL_ROWS
        )
        if accepted:
            MODEL_DIR.mkdir(parents=True, exist_ok=True)
            version += 1
            torch.save(
                {
                    "state_dict": net.state_dict(),
                    "featureSpec": {"steps": SEQ_STEPS, "barFeatures": SEQ_FEATURES},
                    "version": version,
                    "trainedAt": datetime.now(timezone.utc).isoformat(),
                },
                MODEL_PATH,
            )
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
            "model": "candle_seq_net",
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
            "numTrees": None,
            "featureNames": ["body_norm", "upper_wick", "lower_wick", "range_atr", "close_pos", "gap_atr", "rvol", "ret_pct"],
            "symbols": symbols,
            "gate": GATE_TEXT,
            "version": version,
            "lastAttempt": attempt,
            "notes": notes,
        }
    )
    print(
        f"[train_candle_seq] rows={len(rows)} train={cut} val={val_rows} acc={accuracy} "
        f"baseline={round(base_acc, 4)} brier={val_brier} accepted={accepted}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
