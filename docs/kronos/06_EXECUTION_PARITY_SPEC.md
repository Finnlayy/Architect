# 06 — TradingView Execution Parity Specification (Release Gate)

> **Kernregel:** TradingView Lightweight Charts (`lightweight-charts` v5.4.0) ist **ausschließlich** ein Visualisierungs-Layer — keine Pine-Script-Ausführungsumgebung! Die Referenzwahrheit für die Ausführungsprüfung ist die **ursprüngliche Strategieausführung in TradingView** (Strategy Tester).

---

## 1. Offizielle Validierungszustände (Enum `ExecutionParityStatus`)

| Status | Exakte Vergabebedingung | Darf Paper-Gate passieren? |
| :--- | :--- | :---: |
| `PARITY_EXACT` | Identisches Dataset + identische Config + **100 % Übereinstimmung** aller Pflichtereignisse (Anzahl, Richtung, Order IDs, Exit Reasons, Timestamps, Preise, Mengen, Fees, PnL innerhalb Float-Rundungspräzision `0` Ticks). | Ja |
| `PARITY_WITHIN_DECLARED_TOLERANCE` | Identisches Dataset; alle Abweichungen liegen streng innerhalb der **vorab deklarierten und begründeten** Toleranzen (kein fehlender oder zusätzlicher Trade!). | Ja (mit Badge) |
| `PARITY_FAILED` | Mindestens ein fehlender/zusätzlicher Trade, falsche Richtung oder Abweichung außerhalb der Toleranz. | **Nein** |
| `REFERENCE_MISSING` | Keine echte TradingView-Referenz importiert oder abrufbar. **Niemals** synthetische Referenz erzeugen! | **Nein** |
| `DATASET_MISMATCH` | Symbol, Exchange, Timeframe, Zeitzone, Session, Warm-up-Beginn oder OHLCV-Kerzen unterscheiden sich signifikant von der Referenz. | **Nein** |
| `UNSUPPORTED_EXECUTION_FEATURE` | Pine-Skript nutzt blockiertes Feature aus `05_PINE_COMPATIBILITY_MATRIX.md`. | **Nein** |
| `VALIDATION_PENDING` | Lauf existiert, Vergleich noch nicht ausgeführt. | **Nein** |

---

## 2. Pflicht-Vergleichsfelder (Trade-by-Trade & Summary)

### 2.1 Kontext- / Vorprüfungs-Gate (`DATASET_MISMATCH`-Check)
1. `symbol` & `exchange` (z. B. `BINANCE:BTCUSDT` ≠ `KRAKEN:BTCUSD`!)
2. `timeframe` (inkl. Prüfung ob nativ oder aggregiert)
3. `ohlcvFingerprint` (SHA-256 + Max-Relativabweichung der gemeinsamen Kerzen)
4. `timezone` & `session` (z. B. UTC vs. Europe/Berlin vs. Exchange-Session)
5. `historyStartIso` & `warmupBars` (Einfluss auf EMA/RMA/RSI-Seed!)
6. `strategyParameters` (exakte Key-Value-Übereinstimmung)
7. `initialCapital` & `orderQuantity` / `defaultQtyType`

### 2.2 Einzel-Trade-Vergleich (jeder Trade & jedes Partial-Leg)
8. `entryTimestamp` (in ms / UTC)
9. `entryPrice`
10. `exitTimestamp`
11. `exitPrice`
12. `tradeDirection` (`LONG` | `SHORT`)
13. `positionSize` (Contracts / Units)
14. `partialFills` & `partialExits` (chronologisch pro `exitId`)
15. `orderId` & `exitReason` (`comment` / `SL` / `TP` / `TS` / `Reversal`)
16. `stopLoss` & `takeProfit` Levels
17. `commissionFee` (Entry + Exit)
18. `slippageCost`
19. `realizedPnl` (Brutto & Netto)

### 2.3 Aggregierte Portfolio-Kennzahlen
20. `equityCurve` (Max-Absolut- & Max-Relativ-Diff pro Bar)
21. `maxDrawdown` (Betrag & %)
22. `tradeCount`
23. `winRatePct`
24. `profitFactor`

---

## 3. Standard-Toleranzen (vor Validation einzufrieren!)

| Metrik | `PARITY_EXACT` | `PARITY_WITHIN_DECLARED_TOLERANCE` (Default) | Begründung |
| :--- | :--- | :--- | :--- |
| Trade Count | `0` Diff | `0` Diff (Pflicht!) | Jeder zusätzliche/fehlende Trade ist ein struktureller Logikfehler |
| Trade Direction | `0` Diff | `0` Diff | Niemals tolerierbar |
| Entry / Exit Timestamp | `0 ms` | `0` Bars (`0 ms` auf Closed-Bar-Strategien) | Signal-Timing muss exakt stimmen |
| Entry / Exit Price | `<= 0.5 * mintick` (nur Float-Darstellung) | `<= 1 * mintick` oder `<= 0.01%` | CSV-Rundung auf Exchange-Tick-Präzision |
| Position Size | `<= 1e-8` | `<= 1e-5` (rundungsbedingt) | Exchange-/TV-Dezimalstellen-Rundung |
| Commission / Realized PnL | `<= 0.0001` Quote | `<= 0.05%` des Trade-Notionals | Dezimalrundung im TV CSV-Export |
| Profit Factor / Winrate | `<= 0.001` | `<= 0.01` / `<= 0.05 pp` | Aggregations-Rundung |

*Hinweis:* Jede benutzerdefinierte Änderung der Toleranzen wird im `ExecutionParityReport` dauerhaft protokolliert (`customToleranceOverride: true`).

---

## 4. Automatischer Divergence Report & Erstabweichungs-Trace

Sobald eine Abweichung auftritt, liefert `divergenceReporter.ts`:
- `firstDivergenceTradeIndex`: Erster Index mit Abweichung
- `firstDivergenceBarTimeIso` & `barIndex`: Exakte Kerze im OHLCV-Datensatz
- `ohlcAtDivergence`: `{ open, high, low, close, volume }` (Referenz vs. Lokal, falls vorhanden)
- `expected` vs. `actual` Feldwerte (z. B. `exitPrice`, `exitReason`, `fee`, `size`)
- `likelyRootCause` (klassifiziert):
  - `WARMUP_DIFF` — zu kurzer Historienvorlauf / abweichender Indikator-Seed
  - `FEED_OHLC_DIFF` — lokale Kerze weicht von TV-Exchange-Kerze ab
  - `INDICATOR_MATH_DIFF` — Abweichung bei `ta.*` (z. B. SMA- vs. RMA-Seed)
  - `ORDER_TIMING_DIFF` — `process_orders_on_close` / Next-Bar-Open-Differenz
  - `INTRABAR_SL_TP_ORDER` — SL & TP in derselben Kerze berührt (Bar-Magnifier vs. OHLC-Heuristik)
  - `FEE_SLIPPAGE_DIFF` — abweichende Gebühren-/Slippage-Einstellung
  - `SESSION_TZ_DIFF` — Zeitzonen-/Session-Versatz
  - `ROUNDING_DIFF` — Tick-/Lot-Rundung
- `recommendedAction`: Konkreter nächster Prüfschritt für User/Kronos
- **Cascade-Hinweis:** Alle Trades **nach** `firstDivergenceTradeIndex` werden als `POTENTIAL_CASCADE` markiert, damit Fehlerursachen nicht mit Folgedifferenzen verwechselt werden.
