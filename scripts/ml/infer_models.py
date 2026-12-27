#!/usr/bin/env python3
"""Single stdin/stdout scorer for all three models.

Request (one JSON object on stdin):
  {"model": "xgb_30m", "features": [...24...]}
  {"model": "candle_seq_net", "seq": [[...8...] x 32]}
  {"model": "xgb_bar3", "features": [...14...]}

Response (one JSON object on stdout): MlScoreResponse from src/shared/mlContracts.ts

The scorer is fail-closed: a missing / unaccepted artifact, wrong input length or
an unavailable runtime yields `ok: false` with a German reason and never raises.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODEL_DIR = ROOT / "data" / "ml" / "models"

FEATURE_COUNT_XGB_30M = 24
FEATURE_COUNT_BAR3 = 14
SEQ_STEPS = 32
SEQ_FEATURES = 8


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def response(
    model: str,
    ok: bool,
    p_up: float | None,
    accepted: bool,
    version: str | None,
    reason: str,
) -> dict:
    value = None if p_up is None else clamp(2.0 * p_up - 1.0, -1.0, 1.0)
    return {
        "ok": ok,
        "model": model,
        "pUp": p_up,
        "value": value,
        "accepted": accepted,
        "modelVersion": version,
        "reason": reason,
    }


def read_metrics(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def gate_state(model: str, artifact: Path, metrics_path: Path) -> tuple[bool, str, str | None]:
    metrics = read_metrics(metrics_path)
    if not artifact.exists():
        return False, f"Artefakt fehlt: {artifact.relative_to(ROOT)}", None
    if not metrics:
        return False, "Metriken fehlen — Gate nicht nachweisbar", None
    version = f"v{int(metrics.get('version', 0) or 0)}"
    if not metrics.get("accepted"):
        return False, "Walk-Forward-Gate nicht bestanden", version
    return True, "ok", version


def score_xgb(
    model_id: str, features: list, artifact: Path, metrics_path: Path, expected_len: int
) -> dict:
    if not isinstance(features, list) or len(features) != expected_len:
        return response(
            model_id,
            False,
            None,
            False,
            None,
            f"Feature-Vektor muss {expected_len} Zahlen haben",
        )
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in features):
        return response(model_id, False, None, False, None, "Feature-Vektor enthält keine endlichen Zahlen")

    accepted, reason, version = gate_state(model_id, artifact, metrics_path)
    if not accepted:
        return response(model_id, False, None, False, version, reason)

    try:
        import numpy as np
        import xgboost as xgb

        booster = xgb.Booster()
        booster.load_model(str(artifact))
        matrix = xgb.DMatrix(np.asarray([features], dtype=np.float32))
        p_up = float(booster.predict(matrix)[0])
    except Exception as exc:  # noqa: BLE001 - fail closed, never raise
        return response(model_id, False, None, False, version, f"Scoring-Fehler: {exc}")

    if not math.isfinite(p_up) or p_up < 0.0 or p_up > 1.0:
        return response(model_id, False, None, False, version, "Booster lieferte keine gültige Wahrscheinlichkeit")
    return response(model_id, True, p_up, True, version, "ok")


class CandleSeqNet:  # pragma: no cover - shape is exercised through inference
    """Kept in sync with scripts/ml/train_candle_seq.py."""

    @staticmethod
    def build():
        import torch
        from torch import nn

        class Net(nn.Module):
            def __init__(self) -> None:
                super().__init__()
                self.conv1 = nn.Conv1d(SEQ_FEATURES, 16, kernel_size=3, padding=1)
                self.conv2 = nn.Conv1d(16, 16, kernel_size=3, padding=1)
                self.head = nn.Linear(16, 1)

            def forward(self, x):  # x: [B, 32, 8]
                h = x.transpose(1, 2)
                h = torch.relu(self.conv1(h))
                h = torch.relu(self.conv2(h))
                h = h.mean(dim=2)
                return torch.sigmoid(self.head(h)).squeeze(-1)

        return Net()


def score_candle_seq(seq: list) -> dict:
    model_id = "candle_seq_net"
    artifact = MODEL_DIR / "candle_seq.pt"
    metrics_path = MODEL_DIR / "candle_seq.metrics.json"
    if (
        not isinstance(seq, list)
        or len(seq) != SEQ_STEPS
        or not all(isinstance(row, list) and len(row) == SEQ_FEATURES for row in seq)
    ):
        return response(model_id, False, None, False, None, f"Sequenz muss {SEQ_STEPS}x{SEQ_FEATURES} sein")
    if not all(
        isinstance(v, (int, float)) and math.isfinite(v) for row in seq for v in row
    ):
        return response(model_id, False, None, False, None, "Sequenz enthält keine endlichen Zahlen")

    accepted, reason, version = gate_state(model_id, artifact, metrics_path)
    if not accepted:
        return response(model_id, False, None, False, version, reason)

    try:
        import torch

        payload = torch.load(str(artifact), map_location="cpu", weights_only=False)
        state = payload.get("state_dict", payload) if isinstance(payload, dict) else payload
        spec = payload.get("featureSpec", {}) if isinstance(payload, dict) else {}
        if spec and (spec.get("steps") != SEQ_STEPS or spec.get("barFeatures") != SEQ_FEATURES):
            return response(model_id, False, None, False, version, "featureSpec passt nicht zum Vertrag")

        net = CandleSeqNet.build()
        net.load_state_dict(state)
        net.eval()
        with torch.no_grad():
            tensor = torch.tensor([seq], dtype=torch.float32)
            p_up = float(net(tensor).item())
    except Exception as exc:  # noqa: BLE001 - fail closed, never raise
        return response(model_id, False, None, False, version, f"Scoring-Fehler: {exc}")

    if not math.isfinite(p_up) or p_up < 0.0 or p_up > 1.0:
        return response(model_id, False, None, False, version, "Netz lieferte keine gültige Wahrscheinlichkeit")
    return response(model_id, True, p_up, True, version, "ok")


def main() -> int:
    raw = sys.stdin.read().strip()
    if not raw:
        print(json.dumps(response("xgb_30m", False, None, False, None, "leere Anfrage")))
        return 0
    try:
        request = json.loads(raw)
    except json.JSONDecodeError:
        print(json.dumps(response("xgb_30m", False, None, False, None, "ungültiges JSON")))
        return 0

    model = request.get("model")
    if model == "xgb_30m":
        result = score_xgb(
            "xgb_30m",
            request.get("features"),
            MODEL_DIR / "xgb_30m.json",
            MODEL_DIR / "xgb_30m.metrics.json",
            FEATURE_COUNT_XGB_30M,
        )
    elif model == "xgb_bar3":
        result = score_xgb(
            "xgb_bar3",
            request.get("features"),
            MODEL_DIR / "xgb_bar3.json",
            MODEL_DIR / "xgb_bar3.metrics.json",
            FEATURE_COUNT_BAR3,
        )
    elif model == "candle_seq_net":
        result = score_candle_seq(request.get("seq"))
    else:
        result = response(str(model), False, None, False, None, "unbekanntes Modell")

    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
