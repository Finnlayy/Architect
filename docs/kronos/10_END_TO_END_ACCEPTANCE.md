# 10 — Verbindliche End-to-End-Abnahme (`TEST 01` – `TEST 15`)

> **Release-Gate-Regel:** Ein grüner Build (`vite build`), `tsc --noEmit`, vorhandene UI-Komponenten oder Unit-Tests allein gelten **nicht** als Abschlussnachweis! Alle 15 Tests müssen real ausgeführt und mit konkreten Belegen protokolliert sein. Keine simulierten Erfolgsmeldungen, keine erfundenen Referenzdaten, keine automatische Live-Trading-Aktivierung.

---

| Test ID | Prüfszenario | Pflicht-Nachweis (Beleg) | Aktueller Status |
| :--- | :--- | :--- | :---: |
| **TEST 01** | Original Pine Script (v5 oder v6) importieren | Gespeichertes `PineImportArtifact` mit SHA-256 `sourceHash` & `pineVersion` | `PENDING` |
| **TEST 02** | Sämtliche unterstützten `input.*`-Parameter automatisch erkennen | Vergleich gegen manuelle Parameterliste des Originalskripts (100 % Deckung) | `PENDING` |
| **TEST 03** | Strategie auf historischen echten OHLCV-Daten ausführen | `RunManifest` mit `DatasetFingerprint` (kein `marketSimulator`) + `runtimeHash` | `PENDING` |
| **TEST 04** | Strategie und Trades im nativen Chart visualisieren | Sichtbare Marker, SL/TP/Trailing, Equity, Ledger im `LwcThreePaneTerminal` ohne Reset von Zoom/Pan | `PENDING` |
| **TEST 05** | TradingView-Referenzergebnisse importieren oder autorisiert abrufen | Gespeichertes `TradingViewReferenceSnapshot` aus echtem TV-Export (inkl. Exchange, TZ, Trade Count) | `PENDING` |
| **TEST 06** | Trade-by-Trade-Parität automatisiert überprüfen | `ExecutionParityReport` mit `PARITY_EXACT` oder `PARITY_WITHIN_DECLARED_TOLERANCE` (alle 24 Felder geprüft) | `PENDING` |
| **TEST 07** | Vollständigen Backtest durch natürlichen Sprachbefehl autonom ausführen | Trace für Beispiel-Prompt (`LTCUSDT`, `BTCUSDT`, `PEPEUSDT` × `5m/15m/45m/1h/2h`) inkl. `45m`-Datenbehandlung | `PENDING` |
| **TEST 08** | Parameter autonom optimieren und Ergebnisse speichern | Mind. `200` eindeutige valide Kombinationen (oder ehrliches `exhaustedSearchSpace`), Seed reproduzierbar | `PENDING` |
| **TEST 09** | Walk-Forward- und Out-of-Sample-Validierung durchführen | Getrennte IS- vs. OOS-Metriken, Embargo-Gap, Monte-Carlo-DD & `overfittingRisk` | `PENDING` |
| **TEST 10** | Optimierte Parameter wieder in den Chart übernehmen | Vorher/Nachher-Wechsel im Chart mit sofort aktualisierten Trades & Kennzahlen | `PENDING` |
| **TEST 11** | Paper-Trading-Session mit derselben Strategie starten & simulierte Order bis bestätigtem Paper Fill verfolgen | Order-Trace `Strategy Signal -> Judge M1–M8 -> Paper Ledger Fill` in `redisPaperLake` | `PENDING` |
| **TEST 12** | Nach Neustart sämtliche Ergebnisse, Strategien & laufenden Aufgaben korrekt wiederherstellen | Vor/Nach `restart_dev_server`: identische Registry, Runs, Parity-Reports & `PAUSED_AFTER_RESTART` Checkpoint | `PENDING` |
| **TEST 13** | Fehlerhafte oder nicht unterstützte Pine-Funktionen zuverlässig erkennen & Freigabe verhindern | Negativ-Skripte (z. B. `calc_on_every_tick`, `lookahead_on`, unbekannte Library) liefern `UNSUPPORTED_EXECUTION_FEATURE` und blockieren Paper-Gate | `PENDING` |
| **TEST 14** | Vollständigen Workflow über bestehenden OMEGA-NIO-Orchestrator an Kronos delegieren | `AgentTraceEvent` aus `src/server/omegaAgent.ts` zeigt `INGEST -> SANITIZE -> IDEMPOTENCY_LOCK -> GUARDIAN_AUDIT -> DISPATCH(kronos_*) -> RECONCILE -> EMIT` | `PENDING` |
| **TEST 15** | Abweichungen zwischen TradingView und OMEGA NIO automatisch lokalisieren & dokumentieren | Gezielte 1-Tick-/Fee-/Timing-Injektion liefert `PARITY_FAILED` + exakte `firstDivergenceBar` + Root-Cause-Klasse im `DivergenceReport` | `PENDING` |

---

## Fertigstellungs-Sperre (Hard Blocker)
Eine Meldung **„Kronos-Integration abgeschlossen“** ist ausdrücklich **unzulässig**, solange:
- `02_SOURCE_IMPORT_MANIFEST.md` noch auf `SOURCE_ACCESS_PENDING` steht, oder
- einer der Tests **TEST 01 – TEST 15** noch auf `PENDING` oder `FAIL` steht, oder
- ein Test mit synthetischen/erfundenen Referenzdaten „grün“ gemacht wurde.
