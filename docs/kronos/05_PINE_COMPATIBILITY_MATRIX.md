# 05 — Pine Script v5 / v6 Compatibility Matrix

> **Verbindliche Politik:** Keine stillschweigende Approximation! Jedes erkannte Pine-Sprachmerkmal wird AST-basiert klassifiziert:  
> - `SUPPORTED` — deterministisch und paritätsfähig ausführbar  
> - `PARTIAL_EXPLICIT` — ausführbar mit explizit dokumentierter Bedingung/Einschränkung (User sieht Warnung)  
> - `UNSUPPORTED_BLOCKING` — sperrt die Freigabe mit Status `UNSUPPORTED_EXECUTION_FEATURE`  
> - `PENDING_KRONOS_AUDIT` — endgültige Bewertung erst nach Sichtung des Neo-Fable-Kronos-Quellcodes (`KRN-001`)

---

## 1. Sprachkonstrukte & Ausführungsparameter

| Pine-Feature / API | v5 | v6 | Ziel-Status | Ausführungs-/Paritäts-Hinweis |
| :--- | :---: | :---: | :--- | :--- |
| `//@version=5` / `//@version=6` | Ja | Ja | `SUPPORTED` | Pflicht-Header; `v4` und älter -> `UNSUPPORTED_BLOCKING` |
| `strategy()` | Ja | Ja | `SUPPORTED` | Liest `initial_capital`, `default_qty_type/value`, `commission_*`, `slippage`, `pyramiding`, `margin_*`, `process_orders_on_close`, `calc_on_*` |
| `indicator()` | Ja | Ja | `SUPPORTED` | Plots & Signale ohne Broker-Emulator (kein Trade-Ledger) |
| `input.int/float/bool/string/enum/source/timeframe/session` | Ja | Ja | `SUPPORTED` | Dynamische UI-Formulare inkl. `minval`, `maxval`, `step`, `options`, `group`, `tooltip` |
| `ta.*` (Basis: `sma`, `ema`, `rma`, `wma`, `vwma`, `rsi`, `macd`, `atr`, `bb`, `stoch`, `crossover`, `crossunder`, `highest`, `lowest`, `pivothigh/low`, `sar`, `supertrend`, `vwap`) | Ja | Ja | `PENDING_KRONOS_AUDIT` | Müssen mit exakter TradingView-Seed-Initialisierung (z. B. Wilder-RMA für RSI/ATR!) berechnet werden |
| `ta.*` (Spezial: `wpr` / Williams %R, CMF via `math.sum` + Volume) | Ja | Ja | `PENDING_KRONOS_AUDIT` | Referenz-Indikatoren aus beigefügten Trading-Karten (`Williams %R (14)`, `CMF (20)`) als Pflicht-Testfälle in Corpus aufnehmen |
| `request.security()` (ohne Lookahead) | Ja | Ja | `PENDING_KRONOS_AUDIT` | Strikt `barmerge.lookahead_off` + identische HTF-Alignment-Semantik; `gaps_on/off` exakt abbilden |
| `request.security()` mit `barmerge.lookahead_on` | Ja | Ja | `UNSUPPORTED_BLOCKING` (Standard) | Future-Leak-Schutz: Standardmäßig blockiert; nur mit explizitem `ALLOW_RESEARCH_LOOKAHEAD`-Flag sichtbar markiert |
| `strategy.entry()` | Ja | Ja | `SUPPORTED` | Inkl. `id`, `direction`, `qty`, `limit`, `stop`, `oca_name/type`, `comment` |
| `strategy.order()` | Ja | Ja | `SUPPORTED` | Freie Order ohne automatisches Reversal-Verhalten |
| `strategy.exit()` | Ja | Ja | `SUPPORTED` | `from_entry`, `loss`, `profit`, `stop`, `limit`, `trail_price`, `trail_points`, `trail_offset`, `qty`, `qty_percent` |
| `strategy.close()` / `strategy.close_all()` | Ja | Ja | `SUPPORTED` | Mit `comment`, `qty`, `qty_percent`, `immediately` |
| Pyramiding (`pyramiding > 1`) | Ja | Ja | `PENDING_KRONOS_AUDIT` | FIFO vs. LIFO / Einzeleintrag-Tracking exakt nach TV-Regel |
| Partial Exits (`qty_percent < 100`) | Ja | Ja | `PENDING_KRONOS_AUDIT` | Muss Teil-Fills im Parity-Vergleich einzeln abbilden |
| Trailing Stops (`trail_points` / `trail_offset`) | Ja | Ja | `PENDING_KRONOS_AUDIT` | Kritisch für Intrabar-Pfad; ohne LTF-Daten Warnung bei Kollision |
| Reversal / Flip (Long → Short / umgekehrt) | Ja | Ja | `SUPPORTED` | Schließen + Neu-Eröffnen exakt zum TV-Fill-Zeitpunkt |
| Long & Short (`strategy.long` / `strategy.short`) | Ja | Ja | `SUPPORTED` | Getrennte Exposure- & Margin-Prüfung |
| Multi-Timeframe-Berechnungen | Ja | Ja | `PENDING_KRONOS_AUDIT` | Erfordert identische HTF-OHLCV-Basisdaten (`DATASET_MISMATCH`-Check!) |
| Bar States (`barstate.isconfirmed`, `isfirst`, `islast`, `ishistory`, `isrealtime`, `isnew`) | Ja | Ja | `SUPPORTED` | Im Backtest historisch deterministisch; Paper nutzt echtes `isconfirmed` |
| Persistente Variablen (`var`, `varip`) | Ja | Ja | `PARTIAL_EXPLICIT` | `var` vollständig; `varip` nur sinnvoll bei Tick-/Realtime-Simulation (Explizitkennzeichnung!) |
| Arrays (`array.*`) & Matrizen | Ja | Ja | `PENDING_KRONOS_AUDIT` | Abhängig von Kronos-Engine (TS vs. Python/NumPy) |
| Benutzerdefinierte Funktionen & Methoden / UDTs | Ja | Ja | `PENDING_KRONOS_AUDIT` | Rekursions- & Scope-Regeln im AST prüfen |
| Commission (`percent`, `cash_per_order`, `cash_per_contract`) | Ja | Ja | `SUPPORTED` | Exakt pro Entry- und Exit-Leg abziehen |
| Slippage (Ticks) | Ja | Ja | `SUPPORTED` | Abhängig von `syminfo.mintick` des realen Symbols |
| Position Sizing (`fixed`, `cash`, `percent_of_equity`) | Ja | Ja | `SUPPORTED` | Inkl. Runden auf Exchange-Lot-Size / `minqty` |
| Margin & Leverage (`margin_long`, `margin_short`) | Ja | Ja | `PARTIAL_EXPLICIT` | Margin-Calls / Liquidationen nur mit exakter TV-Konfiguration |
| Order Fill Timing (`process_orders_on_close`) | Ja | Ja | `SUPPORTED` | `false` = nächstes Bar-Open; `true` = aktuelles Bar-Close |
| `calc_on_order_fills` | Ja | Ja | `PARTIAL_EXPLICIT` | Zweite Neuberechnung pro Bar nach Fill nur wenn Runtime unterstützt — sonst `UNSUPPORTED_BLOCKING` |
| `calc_on_every_tick` | Ja | Ja | `UNSUPPORTED_BLOCKING` (ohne Tick-Feed) | Ohne echte historische Tick-Reihe **nicht** paritätsfähig; explizite Sperre! |
| Bar Magnifier (`use_bar_magnifier`) | Ja | Ja | `UNSUPPORTED_BLOCKING` (ohne LTF-Feed) | Darf nur aktiviert werden, wenn echte LTF-OHLCV-Daten geladen sind; keine künstliche Intrabar-Interpolation! |
| Veraltetes `when=` in `strategy.*` (in v6 entfernt) | Ja | Nein | `UNSUPPORTED_BLOCKING` (v6) | Bestehender Check in `auditPineScriptV6` wird in AST-Validator übernommen |
| Externe / private Pine `import ...` Libraries | Ja | Ja | `UNSUPPORTED_BLOCKING` | Nur wenn Library-Quelltext ebenfalls importiert & geprüft wurde |
| `lookahead` / Repainting (`request.security` + future shift) | Ja | Ja | `UNSUPPORTED_BLOCKING` | Muss automatisch erkannt & reportet werden |

---

## 2. Laufzeit-Einschätzung (TS vs. Python / NumPy / Pandas / PyTorch)

| Rechenbaustein | Empfohlene Laufzeit | Begründung |
| :--- | :--- | :--- |
| Bestehende OMEGA-NIO-Strategien, UI, Chart, Orchestrator | TypeScript (`src/engine/`) | Null Serialisierungs-Overhead, direkte Web-Worker-Nutzung |
| Komplexe Pine-v5/v6-AST-Ausführung & Vektor-/Bar-Simulation | **Kronos-Originalsprache** (falls Python: `python3` + NumPy/Pandas-Subprozess!) | Keine unnötigen Übersetzungsbugs beim Portieren; 100 % Determinismus |
| TradingView-Paritätsprüfung & Divergence Report | Wie Runtime (JSON-Standardformat) | Eindeutiger Vertrag in `06_EXECUTION_PARITY_SPEC.md` |
| **PyTorch / ML** | **NICHT im Kern-Backtest!** | Nur optional in `kronosLearningBridge.ts`, sofern echter Mehrwert gegenüber Baseline nachgewiesen |

*(Hinweis: Im aktuellen Container ist `/usr/bin/python3` v3.11.2 installiert; `requirements.txt` fehlt noch — erst nach `KRN-001` festlegen.)*

---

## 3. Referenz-Strategien & Indikatoren aus den beigefügten Unterlagen

Die angehängten Referenz-Grafiken dienen ausschließlich als **fachliche Checkliste** für gewünschte Strategietypen & Indikatoren (ohne Übernahme externer Werbe-/Referral-Links):

- **Intraday-Basis-Setups:** `ORB (Opening Range Breakout)`, `VWAP Pullback`, `EMA 9/20 Crossover`, `Breakout mit Volumen-Filter`, `Gap & Go`, `5-Step Scalping (MA 9/21, RSI 14, MACD, VWAP, 1 % Risiko)`.
- **Zusätzliche Oszillatoren / Volumen-Indikatoren:** `Williams %R (14)` (Momentum, Zonen `-20 / -50 / -80`, Divergenzen), `Chaikin Money Flow / CMF (20)` (MFM × Volume, Zonen `±0.05 / ±0.20`).
- **Externe Makro-/Marktbreite-/Options-Signale (separater Datenfeed nötig — NICHT in reinem Crypto-OHLCV enthalten!):** `VIX (CBOE Volatility Index)`, `TRIN (Arms Index)`, `NAAIM Exposure Index`, Options-`Gamma Risk / Straddle` — bei fehlendem Datenfeed ehrlich als `DATASET_MISMATCH` / `EXTERNAL_FEED_MISSING` kennzeichnen.
