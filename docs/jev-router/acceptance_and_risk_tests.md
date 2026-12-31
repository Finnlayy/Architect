# OMEGA NIO — Abnahme- & Risikokriterien (`acceptance_and_risk_tests.md`)

Verbindliche, automatisiert prüfbare Testmatrix für den bidirektionalen **JEV-Router**. Ein Release des ausführenden Agenten ist erst abnahmefähig, wenn **alle 8 Testfälle** deterministisch ohne Mock-Fallback bestehen.

---

## 1. Testmatrix (Pflichtabnahme)

| Test-ID | Szenario | Eingabebedingung | Erwarteter FSM-Zustand & Aktion | Erwarteter Kill-Code / Invariante |
|---|---|---|---|---|
| **JEV-T01** | **Gemini Decisions API Timeout / 401 / 429** | Valider Tensor-Snapshot; Decisions API liefert Timeout, `HTTP 401`, `HTTP 429` oder leere `answers` | `BATTERY_CALL → IDLE`, `ACTION: HOLD / NO_TRADE`, `0` Orders platziert | `DEGRADED_TENSOR_OR_API` (inkl. protokolliertem API-Fehlercode); keinerlei synthetische Schätzung |
| **JEV-T02** | **Wide-Spread-Block** | Valide `LONG`-Battery (`Q8 = 0.84`), aber `orderflow.spread_bps = 28.0` (> `max_spread_bps = 12.0`) oder Rung-Abstand < `2 × Spread` | `VALIDATE_GATES → IDLE`, `ACTION: HOLD / NO_TRADE` | `SPREAD_EXCEEDED`; Audit-Trail loggt gemessenen Live-Spread |
| **JEV-T03** | **Partial-Fill TP1 + `NET_BREAKEVEN_LOCK` (LONG)** | Aktive `LONG`-Ladder (3 Rungs gefüllt, $\bar{E}_{\text{fill}} = 94\,000$, $Q_{\text{filled}} = 0.06$, `TP1` füllt `0.02`) | `TRAIL_GROUP → TRAIL_GROUP`; Stop-Menge synchron auf `0.04` reduziert, offene Entry-Rungs storniert | $SL_{\text{BE}} > \bar{E}_{\text{fill}}$ (inkl. Round-Trip-Fees + Slippage + Buffer); $SL_{\text{neu}} \ge SL_{\text{alt}}$ |
| **JEV-T04** | **Partial-Fill TP1 + `NET_BREAKEVEN_LOCK` (SHORT)** | Symmetrisches `SHORT`-Setup ($\bar{E}_{\text{fill}} = 94\,000$, $Q_{\text{filled}} = 0.06$, `TP1` füllt `0.02`) | `TRAIL_GROUP → TRAIL_GROUP`; Buy-Stop-Menge synchron auf `0.04` reduziert | $SL_{\text{BE}} < \bar{E}_{\text{fill}}$ (spiegelsymmetrisch zu LONG); $SL_{\text{neu}} \le SL_{\text{alt}}$ |
| **JEV-T05** | **Regime-/Richtungskonflikt (`Q1` vs. `Q3`)** | `Q1_REGIME_VALID = TREND_UP`, aber `Q3_DIRECTION = SHORT` (oder `TREND_DOWN` vs. `LONG`, oder `Q1 = CHAOS`) | Schema-/Gate-Ablehnung → `IDLE`, `ACTION: HOLD / NO_TRADE` | `CONFLICTING_TENSORS` (bzw. `CHAOS_REGIME` bei `CHAOS`); niemals Order-Erzeugung |
| **JEV-T06** | **Confidence-Grenze (`Q8 < 0.65`)** | Alle Tensoren positiv, `Q4 = SCALED_LIMIT_LADDER`, aber `Q8_CONFIDENCE_SCORE = 0.64` | `VALIDATE_GATES → IDLE`, `ACTION: HOLD / NO_TRADE` | `CONFIDENCE_BELOW_THRESHOLD`; exakt bei `0.65` (sofern alle anderen Gates OK) zulässig |
| **JEV-T07** | **Positions-Cap & Pyramid/Equal-Symmetrie** | Valide `LONG` & `SHORT` Ladders mit `Q5 = 4`, `max_risk_per_setup_pct = 1.0%`, sowohl `pyramid` (Default) als auch `equal` | `VALIDATE_GATES → PLACE_LADDER` | $\sum w_i = 1.0$, `pyramid` streng aufsteigend ($w_1 < w_2 < w_3 < w_4$), berechnetes Gesamt-Risiko $\le 1.0\%$, alle LONG-Entries `< Ask`, alle SHORT-Entries `> Bid`, `net_rr_after_costs >= min_rr_threshold` |
| **JEV-T08** | **`LIVE`-Modus-Gate & Quarantäne / Unconfirmed Event** | (a) `mode = LIVE` mit `live_execution_authorized = false`; (b) `quarantine_flag = true`; (c) `event_confirmed = false` | (a) `IDLE` (`NO_TRADE`); (b) `QUARANTINED`; (c) `IDLE` (`NO_TRADE`) | (a) `LIVE_MODE_NOT_AUTHORIZED`; (b) `QUARANTINE_ACTIVE`; (c) `UNCONFIRMED_TENSOR_EVENT` |

---

## 2. Zusätzliche Risiko- & Laufzeit-Invarianten

1. **Stale-Order-Timeout (`AUTO_CANCEL_UNFILLED`):**
   - Bleiben Entry-Rungs länger als `ttl_seconds` (Standard `180 s`) ungefüllt oder wechselt `Q1_REGIME_VALID` auf `CHAOS` bzw. die Gegenrichtung, storniert der Router alle noch offenen Entry-Rungs deterministisch.
2. **Kein Look-Ahead / Kein Repainting:**
   - Der SHA-256 `tensor_snapshot_hash` wird exakt über den bestätigten Eingangs-Snapshot gebildet und im Audit-Log gespeichert. Re-Evaluation desselben Snapshots + derselben Battery-Antwort muss bit-identische Order-Preise und Mengen liefern.
3. **Kosten-Realismus:**
   - Jede Order-Berechnung prüft vorab `net_rr_after_costs >= min_rr_threshold`. Fällt das Netto-R:R nach Gebühren, Live-Spread und Slippage unter die Schwelle, ist das Setup zwingend mit `NET_RR_BELOW_THRESHOLD` abzulehnen.
4. **Zero-Output-Token-Nachweis (`gemini-decision-2`):**
   - Der Decisions-API-Adapter verifiziert im Audit-Block `total_output_tokens === 0` und akzeptiert keine generierten Freitext-Antworten als Ersatz für `noul`/`choice`/`score`.
5. **Reproduzierbare Ausführung:**
   - Die zugehörige Validator- & Mapping-Implementierung im OMEGA-NIO-Codebase muss alle 8 Testfälle automatisiert über `npx tsx` bestehen.
