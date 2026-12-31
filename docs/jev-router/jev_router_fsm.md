# OMEGA NIO — JEV-Router Zustandsautomat (`jev_router_fsm.md`)

Verbindliche Zustands- und Übergangsspezifikation für den bidirektionalen, tensor-gestützten **Joint Evaluation & Execution Router (JEV-Router)**. Alle Übergänge sind strikt deterministisch, frei von Look-Ahead-Bias (`confirmed`-Events + aktuelle Bid/Ask-Snapshots) und strikt fail-closed.

---

## 1. Normierter Tensor-Input-Vertrag (Redis Ring-Buffer)

Der Router liest ausschließlich den jüngsten **bestätigten** Snapshot aus dem OMEGA-NIO-Redis-Ring-Puffer (`omega:jev:tensor_ring:<symbol>`):

```json
{
  "schema_version": "1.0.0",
  "symbol": "BTC/USDT",
  "utc_ts": "2026-12-26T06:00:00.000Z",
  "event_confirmed": true,
  "ring_seq": 14892,
  "best_bid": 94210.5,
  "best_ask": 94214.0,
  "orderflow": {
    "delta_flush_zscore": -2.41,
    "cvd_slope": 0.34,
    "bid_ask_imbalance_ratio": 1.62,
    "spread_bps": 0.37,
    "book_depth_ratio_l5": 1.48
  },
  "regime": {
    "atr_1m": 220.0,
    "atr_15m_shadow": 640.0,
    "adx_regime": "TREND",
    "cos_phi_phase_filter": 0.78
  },
  "cross_asset": {
    "btc_eth_lead_lag": 0.19,
    "funding_rate": 0.0001,
    "oi_delta_pct": 0.42
  },
  "account_risk": {
    "mode": "PAPER",
    "active_exposure_pct": 0.8,
    "drawdown_session_pct": 0.4,
    "quarantine_flag": false,
    "slippage_gate_status": "OPEN",
    "live_execution_authorized": false
  }
}
```

### Eingangs-Invarianten (Zero-Mock / No-Look-Ahead)
- `event_confirmed === true` ist zwingend. Unbestätigte oder intrabar-projizierte Snapshots lösen sofort `HOLD / NO_TRADE` (`UNCONFIRMED_TENSOR_EVENT`) aus.
- Alle numerischen Tensor-Felder müssen endlich (`Number.isFinite`) sein; `best_bid > 0`, `best_ask >= best_bid`, `atr_1m > 0`, `atr_15m_shadow > 0`, `spread_bps >= 0`.
- Fehlt ein Feld oder überschreitet der Snapshot das Maximalalter (`max_snapshot_age_ms`, Standard `5000 ms`), erfolgt kein Fallback und kein Schätzwert → sofortiger Übergang auf `HOLD / NO_TRADE` (`DEGRADED_TENSOR_OR_API`).

---

## 2. Gemini Decisions API Binding (`gemini-decision-2`, `v1beta`, 0 Output-Tokens)

Der Aufruf in `BATTERY_CALL` erfolgt ausschließlich serverseitig über `ai.decisions.create` mit `model: "gemini-decision-2"`, `apiVersion: "v1beta"` und `User-Agent: aistudio-build`. Alle 9 Fragen laufen in einem einzigen Batch-Request (`total_output_tokens === 0`):

| Frage | Decisions-API-Typ | Mapping in `BatteryDecision` | Fail-Closed Regel |
|---|---|---|---|
| `Q1_REGIME_VALID` | `choice` (`TREND_UP`, `TREND_DOWN`, `RANGE`, `CHAOS`) | Direktes Enum | `CHAOS` erzwingt `NO_TRADE` (`CHAOS_REGIME`) |
| `Q2_EXHAUSTION_CONFIRMED` | `noul` (`P(true) ∈ [0,1]`) | `noul >= 0.55` → `boolean` | `false` erzwingt `NO_TRADE` (`EXHAUSTION_UNCONFIRMED`) |
| `Q3_DIRECTION` | `choice` (`LONG`, `SHORT`, `NEUTRAL`) | Direktes Enum | `NEUTRAL` oder Konflikt mit `Q1` → `NO_TRADE` (`CONFLICTING_TENSORS`) |
| `Q4_ENTRY_MODE` | `choice` (`SINGLE_MARKET`, `SCALED_LIMIT_LADDER`, `NO_TRADE`) | Direktes Enum | `NO_TRADE` beendet den Zyklus deterministisch |
| `Q5_LADDER_DENSITY` | `choice` (`d2`, `d3`, `d4`, `d5`) | Integer `2..5` | Außerhalb `[2,5]` → `SCHEMA_VALIDATION_FAILED` |
| `Q6_GRID_SPACING_ATR_MULT` | `score` (14 lineare Stufen `0.2..1.5`) | `0.2 + (score / 13) * 1.3`, gerundet auf 3 Dezimalstellen | Außerhalb `[0.2, 1.5]` → `SCHEMA_VALIDATION_FAILED` |
| `Q7_STOP_SYNC_MODE` | `choice` (`FIXED_STRUCTURE`, `GROUPED_TRAILING`, `NET_BREAKEVEN_LOCK`) | Direktes Enum | TP1-Fill synchronisiert immer mindestens auf `NET_BREAKEVEN_LOCK` |
| `Q8_CONFIDENCE_SCORE` | `score` (11 lineare Stufen `0.0..1.0`) | `min(rubric_norm, min(q1_conf, q3_conf, q4_conf))` | `< 0.65` erzwingt `NO_TRADE` (`CONFIDENCE_BELOW_THRESHOLD`) |
| `Q9_KILL_REASON` | `choice` (normierte Kill-Codes + `NONE`) | `NONE` → `null`, sonst Code; lokal durch Gate-Veto überschreibbar | Pflichtfeld (`string`) bei `NO_TRADE`, zwingend `null` bei aktivem Trade |

---

## 3. Zustandsdiagramm (Deterministische FSM)

```
                              ┌───────────────────────────────────────────┐
                              │                                           │
                              ▼                                           │
                          ┌────────┐                                      │
                          │  IDLE  │◄────(CYCLE_COMPLETE / NO_TRADE)──────┤
                          └───┬────┘                                      │
                              │ TENSOR_TICK_CONFIRMED                     │
                              ▼                                           │
                      ┌──────────────┐                                    │
                      │ EVAL_TENSORS │──(QUARANTINE_FLAG)───►┌───────────┴─┐
                      └───────┬──────┘                       │ QUARANTINED │
                              │                              └─────────────┘
                 ┌────────────┴───────────────────┐                ▲
           (Tensors valid)                 (Missing/NaN/Stale/     │
                 │                          Unconfirmed)           │
                 ▼                                │                │
         ┌──────────────┐                         │                │
         │ BATTERY_CALL │──(401/429/Timeout/──────┼──► NO_TRADE    │
         └──────┬───────┘   Schema Error)         │   (DEGRADED)   │
                │ Valid Battery JSON              │                │
                ▼                                 │                │
        ┌────────────────┐                        │                │
        │ VALIDATE_GATES │──(Quarantine/DD Breached)───────────────┘
        └───────┬────────┘
                │
       ┌────────┴───────────────────────────────┐
 (All Gates PASS)                      (Any Gate FAIL:
       │                                Q8<0.65, Spread, Q1≠Q3,
       ▼                                Net-RR<min, Live-Unauth)
┌──────────────┐                                │
│ PLACE_LADDER │                                ▼
└──────┬───────┘                        HOLD / NO_TRADE (Audit Log)
       │
       ├──(TTL abgelaufen ODER Q1_REGIME_VALID kippt, 0 Fills)──► AUTO_CANCEL_UNFILLED ─► CLOSED
       │
       │ (Fill >= 1 Entry-Rung; übrige Rungs behalten TTL-Guard)
       ▼
┌──────────────┐
│ TRAIL_GROUP  │──(TP1 Fill)──► SYNC_STOP_TO_NET_BREAKEVEN_LOCK (inkl. Fees+Slippage)
└──────┬───────┘──(Unfilled Entry TTL / Regime-Kipp)──► AUTO_CANCEL_UNFILLED_ENTRIES
       │
       │ (Alle TP-Rungs gefüllt ODER Stop-Loss ausgelöst ODER Emergency Flatten)
       ▼
┌──────────────┐
│    CLOSED    │──► Audit-Trail persistiert ─► IDLE
└──────────────┘
```

---

## 4. Formale Übergangstabelle

| Aktueller Zustand | Event / Trigger | Guard-Bedingung | Zielzustand | Deterministische Aktion & Audit-Code |
|---|---|---|---|---|
| `IDLE` | `TENSOR_TICK_CONFIRMED` | Ring-Buffer-Event vorhanden | `EVAL_TENSORS` | SHA-256 `tensor_snapshot_hash` berechnen |
| `EVAL_TENSORS` | `QUARANTINE_DETECTED` | `account_risk.quarantine_flag === true` | `QUARANTINED` | Sofortiger Stopp, `Q9_KILL_REASON = QUARANTINE_ACTIVE` |
| `EVAL_TENSORS` | `TENSOR_INVALID` | Fehlendes/NaN-Feld, `event_confirmed !== true`, `best_ask < best_bid`, Snapshot veraltet | `IDLE` | `ACTION: HOLD / NO_TRADE`, `DEGRADED_TENSOR_OR_API` oder `UNCONFIRMED_TENSOR_EVENT` loggen |
| `EVAL_TENSORS` | `TENSORS_OK` | Alle 4 Tensor-Blöcke valide & bestätigt | `BATTERY_CALL` | Batch-Request an `gemini-decision-2` (`v1beta`, Timeout z. B. `2500 ms`) |
| `BATTERY_CALL` | `API_ERROR_OR_TIMEOUT` | HTTP `401`, `429`, `5xx`, Netzwerkfehler, Timeout, fehlende Antworten | `IDLE` | Kein Retry mit Mock; `ACTION: HOLD / NO_TRADE`, `DEGRADED_TENSOR_OR_API` (plus HTTP-Ursache) |
| `BATTERY_CALL` | `SCHEMA_INVALID` | Verstoß gegen `battery_decision.schema.json` | `IDLE` | `ACTION: HOLD / NO_TRADE`, `SCHEMA_VALIDATION_FAILED` |
| `BATTERY_CALL` | `BATTERY_OK` | Schema-Prüfung bestanden | `VALIDATE_GATES` | Kosten-, Regime-, Risiko- und Modus-Gates prüfen |
| `VALIDATE_GATES` | `HARD_RISK_BREACH` | `quarantine_flag === true` oder `drawdown_session_pct >= max_session_drawdown_pct` | `QUARANTINED` | Router sperren bis manueller Reset; `QUARANTINE_ACTIVE` / `DRAWDOWN_LIMIT_EXCEEDED` |
| `VALIDATE_GATES` | `GATE_REJECTED` | `Q4 === NO_TRADE`, `Q8 < 0.65`, `Q1`/`Q3`-Konflikt, `spread_bps > max_spread_bps`, `slippage_gate_status !== OPEN`, `net_rr_after_costs < min_rr_threshold`, `active_exposure_pct + setup_risk > max_total_exposure_pct`, oder (`mode === LIVE` && `!live_execution_authorized`) | `IDLE` | `ACTION: HOLD / NO_TRADE` mit exaktem `Q9_KILL_REASON` loggen |
| `VALIDATE_GATES` | `GATES_PASSED` | Alle Invarianten erfüllt, symmetrische Ladder berechnet & Risk-Cap eingehalten | `PLACE_LADDER` | Limit-Entry-Rungs platzieren (`PAPER` Broker oder autorisierter `LIVE` Broker), `ttl_seconds` starten |
| `PLACE_LADDER` | `STALE_OR_REGIME_FLIP` | `elapsed >= ttl_seconds` oder `Q1_REGIME_VALID` kippt, `filled_qty === 0` | `CLOSED` | `AUTO_CANCEL_UNFILLED`, Audit-Eintrag schreiben |
| `PLACE_LADDER` | `ENTRY_FILL_PARTIAL_OR_FULL` | `filled_qty > 0` | `TRAIL_GROUP` | OCO Partial-TP-Ladder + Grouped Stop-Loss synchron aktivieren |
| `TRAIL_GROUP` | `UNFILLED_ENTRY_EXPIRED` | `elapsed >= ttl_seconds` oder Regime-Kipp bei laufender Rest-Entry-Order | `TRAIL_GROUP` | Nur offene Entry-Rungs stornieren (`AUTO_CANCEL_UNFILLED`), aktive Position + TP/SL auf `filled_qty` reskalieren |
| `TRAIL_GROUP` | `TP1_FILLED` | Erstes Take-Profit-Rung gefüllt | `TRAIL_GROUP` | Grouped Stop-Loss deterministisch auf `NET_BREAKEVEN_LOCK` (avg Entry ± round-trip Fees ± Slippage) verschieben und Restmenge synchronisieren |
| `TRAIL_GROUP` | `TRAIL_UPDATE` | `Q7 === GROUPED_TRAILING` und günstiger ATR-Fortschritt | `TRAIL_GROUP` | Stop-Loss monoton nachziehen (nie gegen die Position lockern) |
| `TRAIL_GROUP` | `POSITION_FLAT` | Alle TP-Rungs gefüllt, Stop ausgelöst oder manueller Flatten | `CLOSED` | Alle offenen OCO/Rest-Orders stornieren, finalen Audit-Trail persistieren |
| `CLOSED` | `ARCHIVE_DONE` | Audit-Record unveränderbar gespeichert | `IDLE` | Bereit für nächsten bestätigten Tensor-Snapshot |
| `QUARANTINED` | `OPERATOR_CLEAR` | Explizite Operator-Freigabe & `quarantine_flag === false` | `IDLE` | Quarantäne-Aufhebung mit Timestamp auditieren |

---

## 5. `PAPER` & `LIVE` Modus-Policy

Beide Betriebsmodi (`account_risk.mode: "PAPER" | "LIVE"`) durchlaufen **identische** Tensor-, Battery-, Kosten- und Order-Mapping-Logik:
- **`PAPER`**: Führt alle Gates, Gebühren, Slippage- und Net-R:R-Prüfungen identisch aus und routet Orders an die interne Paper-Execution-Schicht.
- **`LIVE`**: Erfordert zusätzlich im `VALIDATE_GATES`-Schritt `account_risk.live_execution_authorized === true` sowie `slippage_gate_status === "OPEN"` und `quarantine_flag === false`. Fehlt die explizite Autorisierung, blockiert der Router deterministisch mit `LIVE_MODE_NOT_AUTHORIZED` — niemals stiller Fallback auf Paper oder Market-Order.

---

## 6. Unveränderbares Audit-Trail-Format

Jeder Durchlauf (sowohl `PLACE_LADDER` als auch jeder `HOLD / NO_TRADE` und `QUARANTINED`-Abbruch) schreibt einen append-only JSONL-Datensatz:

```json
{
  "audit_id": "jev_20261226T060000Z_8f3a1c",
  "utc_ts": "2026-12-26T06:00:00.142Z",
  "symbol": "BTC/USDT",
  "mode": "PAPER",
  "fsm_from": "VALIDATE_GATES",
  "fsm_to": "PLACE_LADDER",
  "action": "PLACE_SCALED_LIMIT_LADDER",
  "kill_reason": null,
  "tensor_snapshot_hash": "sha256:...",
  "battery_response_json": { "...": "..." },
  "computed_fees": {
    "maker_fee_bps": 2.0,
    "taker_fee_bps": 5.0,
    "live_spread_bps": 0.37,
    "estimated_slippage_bps": 1.5,
    "round_trip_cost_bps": 7.87,
    "estimated_total_cost_usd": 0.94
  },
  "net_rr_after_costs": 2.14,
  "ladder_plan_summary": {
    "direction": "LONG",
    "sizing_mode": "pyramid",
    "density": 3,
    "total_risk_pct": 0.85,
    "ttl_seconds": 180
  }
}
```
