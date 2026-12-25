# 00 — Master Implementation Plan: Kronos Integration & Pine Script Execution Parity

> **Status:** `PLANUNG (NOCH NICHT IMPLEMENTIERT)`  
> **Remix Readiness:** `READY_FOR_REMIX_WITH_EXTERNAL_DEPENDENCIES`  
> **Externe Quelle (Neo Fable Kronos / Finnlayy):** `SOURCE_ACCESS_PENDING`  
> **Erstellungsdatum:** 2026-12-24  
> **Verbindliche Regel:** Keine produktive Anwendungslogik wurde verändert. Diese Dokumentation ist die vollständige, kontextunabhängige Arbeitsgrundlage nach dem Remix.

---

## 1. Gesamtziel & Leitprinzipien

Dieses Vorhaben integriert den bestehenden **Kronos-Agenten aus Neo Fable** (Repository des Projektinhabers `Finnlayy`) als spezialisierten **Strategy Engineering Agent** in den bestehenden Orchestrator von **OMEGA NIO — The Judge & The Swarm** (`src/server/omegaAgent.ts`).

**Kernziel:**
- Originale **TradingView Pine Script v5/v6-Strategien** (Paste oder Upload) werden analysiert, deterministisch ausgeführt, **Trade-by-Trade gegen TradingView-Referenzdaten validiert**, über **natürliche Sprache autonom gebacktestet und optimiert** (Standard: mind. 200 valide Kombinationen), im bestehenden Lightweight-Charts-Terminal visualisiert und über eine gemeinsame Strategy Runtime in **Paper Trading** überführt.

**Unverhandelbare Invarianten:**
1. **Keine konkurrierende Orchestrierung:** Kronos wird als spezialisierter Sub-Agent / Delegationsziel in `src/server/omegaAgent.ts` integriert — niemals als paralleles zweites Agentensystem.
2. **Kein Erfinden von Kronos-Logik:** Solange das Neo-Fable-Repository nicht im Workspace zugänglich ist (`SOURCE_ACCESS_PENDING`), darf keine erfundene „Kronos-Kopie“ als Original ausgegeben werden. Die Quellcodeanalyse ist **Task KRN-001** (verbindlicher erster Schritt nach dem Remix).
3. **Fail-Closed Execution Parity:** Ohne TradingView-Referenz oder bei Abweichungen außerhalb definierter Toleranzen darf niemals `PARITY_EXACT` vergeben werden.
4. **Keine simulierten Erfolge / Keine stillschweigende Approximation:** Nicht unterstützte Pine-Features blockieren die Freigabe (`UNSUPPORTED_EXECUTION_FEATURE`).
5. **Kein automatisches Live Trading:** Live-Orders bleiben strikt hinter `DANGEROUS_COMMANDS_34`, expliziter Session-Autorisierung und separater Freigabe gesperrt.
6. **Reproduzierbare Deterministik:** KI-/ML-Filter (Closed-Loop Tensor, XGBoost, ONNX, 30m-Prognose) werden separat versioniert und niemals mit dem deterministischen Kern-Backtest vermischt.

---

## 2. Abhängigkeitsgraph der Implementierungsphasen

```text
Phase 0: Quellen-Import & Verifikation (BLOCKER für echte Kronos-Übernahme)
  [KRN-001] GitHub/Repo-Import Neo Fable Kronos (Finnlayy)
      │
      ▼
Phase 1: Verträge, Persistenz & Strategy Registry (Basis)
  [KRN-002] Strategy Contracts, Job Schema & Parity Types
  [KRN-003] Persistente Strategy Registry & Run/Job Store
      │
      ├───────────────────────────────────────────┐
      ▼                                           ▼
Phase 2: Pine Parser & Strategy Runtime     Phase 3: Referenz- & Paritäts-Engine
  [KRN-004] Pine v5/v6 Lexer/AST/Analyzer     [KRN-007] TradingView Reference Importer
  [KRN-005] Compatibility Matrix Validator    [KRN-008] Trade-by-Trade Parity Engine
  [KRN-006] Gemeinsame Strategy Runtime       [KRN-009] Auto-Divergence Report Engine
      │                                           │
      └───────────────────┬───────────────────────┘
                          ▼
Phase 4: Autonome Backtest- & Optimierungs-Pipeline
  [KRN-010] Job Queue (Pause/Resume/Cancel/Checkpoints)
  [KRN-011] Optimizer-Erweiterung (Grid/Random/Greedy/Sensitivität + bestehende 5 Algos)
  [KRN-012] Walk-Forward, Monte Carlo & Cross-Symbol/TF-Validation (>= 200 Evals)
                          │
                          ▼
Phase 5: Orchestrator-Delegation (OMEGA NIO -> Kronos)
  [KRN-013] Kronos Agent Adapter & Tool Bindings in omegaAgent.ts
  [KRN-014] NL-Auftrags-Parser (Symbol/TF/Optimierungsziel -> Job Pipeline)
                          │
                          ▼
Phase 6: Native Chart- & Paper-Trading-Integration
  [KRN-015] Chart Overlay (Markers, SL/TP/Trailing, Equity, Ledger, Replay, Diff)
  [KRN-016] Gemeinsame Runtime -> Paper Bridge (redisPaperLake / Kraken Paper)
  [KRN-017] Kontrollierte Lernsystem-Anbindung (Closed-Loop / XGBoost / 30m)
                          │
                          ▼
Phase 7: Verbindliche E2E-Abnahme (Release Gate)
  [KRN-018] TEST 01–15 Nachweis-Suite (inkl. Neustart-Recovery & Divergence-Lokalisierung)
```

---

## 3. Vollständige Arbeitspakete (KRN-001 bis KRN-018)

### `KRN-001` — Externe Quellenanalyse Neo Fable Kronos
- **Ziel:** Tatsächliches Kronos-Repository (`Finnlayy` / Neo Fable) analysieren, Branch/Commit einfrieren, Migrationstabelle vervollständigen.
- **Priorität:** `P0 (BLOCKER)`
- **Abhängigkeiten:** Keine (erster Pflichtschritt nach Remix / Repo-Zugang).
- **Betroffene Bestandsdateien:** `docs/kronos/02_SOURCE_IMPORT_MANIFEST.md`, `docs/kronos/05_PINE_COMPATIBILITY_MATRIX.md`, `docs/kronos/14_OPEN_DEPENDENCIES.md`.
- **Neu benötigte Dateien:** `docs/kronos/kronos_source_commit_lock.md` (mit Branch, Commit-SHA, Dateiliste).
- **Geplante Änderungen:** Lesen von `AGENTS.md`, `CLAUDE.md`, README, Kronos-Prompts, Skills, Tools, Pine-Konverter, Execution Engine, TV-Automatisierung und Paritätstests; exakte Source-to-Target-Zuordnung erstellen.
- **Schnittstellen:** GitHub-Import / lokales Snapshot-Verzeichnis unter `vendor/neo-fable-kronos/` (read-only Referenz).
- **Datenmodelle:** `SourceImportRecord { repo, branch, commitSha, importedFiles[], licenseCheck, status }`.
- **Akzeptanzkriterien:** Jede wiederverwendete Funktion hat einen verifizierten Quellpfad + Commit-SHA; fehlende Teile sind explizit als `MISSING` markiert.
- **Testverfahren:** Manuelle Quellcode- & Abhängigkeitsprüfung (`npm ls`, optional `pip list` falls Python).
- **Risiken:** Inkompatible Python-/Node-Laufzeit, fehlende TradingView-Zugangsdaten oder private Repo-Rechte.
- **Rollback-Verfahren:** `vendor/neo-fable-kronos/` löschen; Kern-App bleibt unberührt.
- **Definition of Done:** `02_SOURCE_IMPORT_MANIFEST.md` ohne offene `UNVERIFIED`-Einträge.

### `KRN-002` — Einheitliche Kronos-, Pine- & Parity-Verträge
- **Ziel:** Typsichere gemeinsame Datenverträge für Frontend, Backend, Worker und Agenten definieren.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-001` (oder vorläufige Interface-Definition als Stub-freier Contract).
- **Betroffene Bestandsdateien:** `src/types/terminal.ts`, `src/types/agent.ts`.
- **Neu benötigte Dateien:** `src/shared/kronosContracts.ts`.
- **Geplante Änderungen:** Typen für `PineImportArtifact`, `PineAstSummary`, `PineParamSpec`, `ExecutionParityStatus`, `ParityDiffEntry`, `KronosJobRecord`, `KronosRunManifest`, `StrategyRuntimeSignal`.
- **Schnittstellen:** Reine TypeScript-Exporte ohne Laufzeit-Seiteneffekte.
- **Datenmodelle:** Siehe `docs/kronos/09_DATA_MODELS_AND_API.md`.
- **Akzeptanzkriterien:** 0 TypeScript-Fehler (`tsc --noEmit`), alle 7 Parity-Zustände und 15 E2E-Testfelder abgebildet.
- **Testverfahren:** `npm run lint` (`tsc --noEmit`).
- **Risiken:** Zu starre Typen vor finaler Kronos-Analyse.
- **Rollback-Verfahren:** Entfernen von `src/shared/kronosContracts.ts` und Revert der Typ-Exporte.
- **Definition of Done:** Kompiliert sauber und deckt `04_AGENT_TOOL_CONTRACTS.md` & `06_EXECUTION_PARITY_SPEC.md` 1:1 ab.

### `KRN-003` — Persistente Strategy Registry, Run- & Job-Store
- **Ziel:** Strategien (inkl. Original-Pine-Quelltext, Hash, Version), Backtest-Runs, Optimierungs-Checkpoints und Parity-Reports dauerhaft über Server-Neustarts speichern.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-002`.
- **Betroffene Bestandsdateien:** `src/server/terminalEngine.ts` (aktuell `.omega_strategies_store.json`), `server.ts`.
- **Neu benötigte Dateien:** `src/server/kronosStore.ts`.
- **Geplante Änderungen:** Atomare Schreibvorgänge (Temp-File + Rename), JSON-Ring-/Index-Speicher unter `data/kronos/` (oder angebundenes Redis/Firestore nach späterer Entscheidung), Datenversionierungs-Hash pro OHLCV-Snapshot.
- **Schnittstellen:** `saveStrategyArtifact`, `listStrategyArtifacts`, `saveRunManifest`, `saveJobCheckpoint`, `loadRecoverableJobs`.
- **Datenmodelle:** `PersistedKronosRegistry`, `KronosJobCheckpoint`, `DatasetFingerprint`.
- **Akzeptanzkriterien:** Nach Server-Neustart (`restart_dev_server`) sind alle Strategien, Runs, Parity-Reports und pausierten/laufenden Jobs vollständig wiederhergestellt (`TEST 12`).
- **Testverfahren:** Persistenz-Roundtrip-Test über Neustart.
- **Risiken:** Große Candle-Arrays blähen JSON-Dateien auf.
- **Rollback-Verfahren:** Bestehendes `.omega_strategies_store.json` unverändert belassen; `data/kronos/` getrennt halten.
- **Definition of Done:** Atomare Persistenz + Migrationsversion + Recovery-Test bestanden.

### `KRN-004` — Original Pine Script v5/v6 Importer & AST-Analyzer
- **Ziel:** Einfügen/Hochladen beliebiger Pine-v5/v6-Skripte, Extraktion von `strategy()`/`indicator()`, sämtlichen `input.*`-Parametern, `ta.*`-Aufrufen, `request.security()`, Order-Befehlen und Risikoeinstellungen.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-001`, `KRN-002`.
- **Betroffene Bestandsdateien:** `src/engine/quantStrategyEngine.ts` (`auditPineScriptV6` erweitern, nicht entfernen).
- **Neu benötigte Dateien:** `src/server/pineAnalyzer.ts` (oder Python-Worker falls Kronos Python nutzt).
- **Geplante Änderungen:** Strukturierter Lexer/Parser statt reiner Regex-Prüfung; Extraktion dynamischer Parameter-Metadaten (Typ, Default, Min, Max, Step, Enum-Optionen, Gruppe, Tooltip).
- **Schnittstellen:** `POST /api/kronos/pine/analyze`.
- **Datenmodelle:** `PineImportArtifact`, `PineParamSpec[]`, `PineFeatureUsageReport`.
- **Akzeptanzkriterien:** Alle unterstützten `input.*`-Parameter aus Original-Pine-Strategien werden ohne manuelles Nachtragen erkannt (`TEST 01`, `TEST 02`).
- **Testverfahren:** Golden-Corpus mit mind. 10 realen Pine-v5/v6-Strategien (inkl. fehlerhafter Skripte).
- **Risiken:** Komplexe UDTs, benutzerdefinierte Methoden, dynamische Arrays in Pine v6.
- **Rollback-Verfahren:** Rückfall auf bestehendes `auditPineScriptV6`; Import-Route per Flag deaktivieren.
- **Definition of Done:** Golden-Corpus analysiert + deterministische Fehlermeldungen mit Zeilennummer.

### `KRN-005` — Compatibility Matrix Validator & Freigabe-Sperre
- **Ziel:** Jedes erkannte Sprachmerkmal gegen `05_PINE_COMPATIBILITY_MATRIX.md` prüfen; nicht unterstützte Features hart blockieren.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-004`.
- **Betroffene Bestandsdateien:** `src/server/pineAnalyzer.ts`.
- **Neu benötigte Dateien:** `src/shared/pineCompatibility.ts`.
- **Geplante Änderungen:** Feature-Klassifikation (`SUPPORTED`, `PARTIAL_EXPLICIT`, `UNSUPPORTED_BLOCKING`); bei `UNSUPPORTED_BLOCKING` Status `UNSUPPORTED_EXECUTION_FEATURE` erzwingen.
- **Schnittstellen:** `validatePineCompatibility(ast) -> CompatibilityReport`.
- **Datenmodelle:** `CompatibilityFeatureEntry`, `CompatibilityReport`.
- **Akzeptanzkriterien:** Fehlerhafte oder nicht unterstützte Features (`calc_on_every_tick`, unbekannte Libraries, `lookahead_on`-Leaks etc.) verhindern zuverlässig die Freigabe (`TEST 13`).
- **Testverfahren:** Negativ-Tests mit gezielt inkompatiblen Pine-Skripten.
- **Risiken:** False Positives bei harmlosen Kommentaren (muss AST-basiert sein, nicht nur Textsuche).
- **Rollback-Verfahren:** Validator-Version umschaltbar.
- **Definition of Done:** 0 stillschweigende Approximationen im gesamten Testkorpus.

### `KRN-006` — Gemeinsame deterministische Strategy Runtime
- **Ziel:** Eine einzige Ausführungsschicht für Backtesting, Chart-Visualisierung und Paper Trading (soweit Pine-Semantik dies zulässt).
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-001`, `KRN-004`, `KRN-005`.
- **Betroffene Bestandsdateien:** `src/engine/quantStrategyEngine.ts`, `src/server/terminalEngine.ts`.
- **Neu benötigte Dateien:** `src/engine/kronosStrategyRuntime.ts` (Adapter auf Kronos-Kernel oder deterministischen TS/Python-Kernel).
- **Geplante Änderungen:** Exakte TradingView-Broker-Emulator-Semantik: `process_orders_on_close`, `calc_on_order_fills`, `pyramiding`, `partial exits`, `trailing stops`, `reversal/flip`, `commission`, `slippage`, `margin/leverage`, `barstate.*`, persistente `var`-Variablen, `request.security()` ohne Lookahead.
- **Schnittstellen:** `executeStrategyRuntime(artifact, dataset, execConfig, params)`.
- **Datenmodelle:** `RuntimeExecutionConfig`, `RuntimeTradeEvent[]`, `RuntimePlotSeries[]`, `RuntimeEquityPoint[]`.
- **Akzeptanzkriterien:** Identisches Signal- und Fill-Ergebnis für identische Inputs in Backtest, Chart und Paper-Adapter (`TEST 03`).
- **Testverfahren:** Determinismus-Test (doppelter Lauf = bit-identischer Hash).
- **Risiken:** Abweichungen bei Intrabar-SL/TP-Reihenfolge ohne Bar-Magnifier-Daten.
- **Rollback-Verfahren:** Bestehende `simulateStrategyDeterministic` bleibt vollständig erhalten (separater Runtime-Pfad per `runtimeType`).
- **Definition of Done:** Vollständiger Trade-Event-Stream inkl. Order IDs & Exit Reasons.

### `KRN-007` — TradingView Reference Importer
- **Ziel:** Import echter TradingView-Referenzdaten (Strategy Tester CSV/XLSX-Export, Trade-List, Equity-Curve, Parameter-Snapshot, Chart-Settings) oder autorisierte bestehende Kronos-TV-Integration.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-001`, `KRN-002`, `KRN-003`.
- **Betroffene Bestandsdateien:** `server.ts`.
- **Neu benötigte Dateien:** `src/server/tvReferenceImporter.ts`.
- **Geplante Änderungen:** Streng validierter Parser für TradingView Strategy-Tester-Exports (Zeitstempel/Zeitzone, Symbol/Exchange, Entry/Exit, Direction, Contracts/Size, Fees, PnL, Run-up/Drawdown); markiert fehlende Referenzen ehrlich als `REFERENCE_MISSING`.
- **Schnittstellen:** `POST /api/kronos/reference/import`.
- **Datenmodelle:** `TradingViewReferenceSnapshot`.
- **Akzeptanzkriterien:** Echter TradingView-Export wird fehlerfrei importiert, mit Dataset-Fingerprint verknüpft und gespeichert (`TEST 05`).
- **Testverfahren:** Import-Test mit realem TradingView-Trade-CSV (Long, Short, Partial Exits).
- **Risiken:** Sprach-/Datumsformat-Unterschiede im TV-CSV (DE vs. EN).
- **Rollback-Verfahren:** Route isoliert, keine Nebenwirkung auf Bestand.
- **Definition of Done:** Keine synthetischen Referenzdaten möglich; fehlende Felder erzeugen `REFERENCE_MISSING`.

### `KRN-008` — Trade-by-Trade Execution Parity Engine
- **Ziel:** Automatisierter Vergleich jedes einzelnen Referenz-Trades gegen die lokale Ausführung mit allen Pflichtfeldern aus Kapitel 6.
- **Priorität:** `P0 (RELEASE GATE)`
- **Abhängigkeiten:** `KRN-006`, `KRN-007`.
- **Betroffene Bestandsdateien:** Keine Bestands-Engine überschreiben.
- **Neu benötigte Dateien:** `src/server/executionParityEngine.ts`.
- **Geplante Änderungen:** Dataset- & Session-Gate (`DATASET_MISMATCH` vor Trade-Vergleich), deterministisches Alignment nach Trade-Index/Timestamp/Direction/Order-ID, Toleranzprüfung für vorab definierte Schwellen, Vergabe der 7 offiziellen Parity-Status.
- **Schnittstellen:** `POST /api/kronos/parity/validate`.
- **Datenmodelle:** `ExecutionParityReport`, `ParityToleranceSpec`, `ParityTradeComparison`.
- **Akzeptanzkriterien:** `PARITY_EXACT` wird nur vergeben, wenn sämtliche Ausführungsereignisse unter identischen Bedingungen exakt übereinstimmen (`TEST 06`).
- **Testverfahren:** Positiv-Test (identische Feeds -> `PARITY_EXACT`) und Negativ-Tests (1 Tick Preisdrift, fehlender Trade, falsche Fee -> `PARITY_FAILED`).
- **Risiken:** Unterschiedliche Exchange-Kerzen zwischen TV und lokalem Feed (muss `DATASET_MISMATCH` liefern, nicht `PARITY_FAILED`).
- **Rollback-Verfahren:** Isoliertes Modul.
- **Definition of Done:** Alle 7 Status reproduzierbar ausgelöst und auditiert.

### `KRN-009` — Automatischer Divergence Report & Erstabweichungs-Lokalisierung
- **Ziel:** Bei Abweichungen automatisch bis zur **ersten abweichenden Kerze** und zum verantwortlichen Berechnungsschritt (Indikatorwert, Signal, Order-Trigger, Fill, Fee, Slippage, Exit-Grund) zurückverfolgen.
- **Priorität:** `P1`
- **Abhängigkeiten:** `KRN-008`.
- **Betroffene Bestandsdateien:** `docs/kronos/06_EXECUTION_PARITY_SPEC.md` (Format-Referenz).
- **Neu benötigte Dateien:** `src/server/divergenceReporter.ts`.
- **Geplante Änderungen:** Root-Cause-Klassifikation (`WARMUP_DIFF`, `FEED_OHLC_DIFF`, `INDICATOR_MATH_DIFF`, `ORDER_TIMING_DIFF`, `INTRABAR_SL_TP_ORDER`, `FEE_SLIPPAGE_DIFF`, `SESSION_TZ_DIFF`, `ROUNDING_DIFF`).
- **Schnittstellen:** Eingebettet in `ExecutionParityReport.divergenceReport` + `GET /api/kronos/parity/:runId/divergence`.
- **Datenmodelle:** `DivergenceReport`, `DivergenceRootCause`.
- **Akzeptanzkriterien:** Mindestens ein gezielt veränderter Parameter/Feed wird exakt an der ersten betroffenen Kerze identifiziert (`TEST 15`).
- **Testverfahren:** Fehler-Injektions-Testsuite.
- **Risiken:** Kaskadierende Folgedifferenzen nach dem ersten Abweichungs-Trade (daher Fokus auf `firstDivergenceBar`).
- **Rollback-Verfahren:** Isoliertes Modul.
- **Definition of Done:** Klare JSON- & UI-Ansicht inkl. Export.

### `KRN-010` — Persistente Job Queue (Pause, Resume, Cancel, Checkpoints)
- **Ziel:** Langlebige Backtest- und Optimierungsaufträge über Neustarts hinweg steuern.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-003`, `KRN-006`.
- **Betroffene Bestandsdateien:** `server.ts`, `src/workers/strategyOptimizer.worker.ts`.
- **Neu benötigte Dateien:** `src/server/kronosJobQueue.ts`.
- **Geplante Änderungen:** Zustandsmaschine `QUEUED -> RUNNING -> PAUSED -> RESUMED -> COMPLETED | FAILED | CANCELLED`, Checkpoint nach jedem abgeschlossenen Symbol/TF/Eval-Block, idempotente Wiederaufnahme nach Neustart.
- **Schnittstellen:** `POST /api/kronos/jobs`, `GET /api/kronos/jobs`, `POST /api/kronos/jobs/:id/{pause,resume,cancel}`.
- **Datenmodelle:** `KronosJobRecord`, `KronosJobCheckpoint`.
- **Akzeptanzkriterien:** Laufender Job lässt sich pausieren, fortsetzen, abbrechen und über Server-Neustart wiederherstellen (`TEST 12`).
- **Testverfahren:** Live-Pause/Cancel/Restart-Test auf Multi-Symbol-Auftrag.
- **Risiken:** Speicherverbrauch bei vielen parallelen OHLCV-Slices.
- **Rollback-Verfahren:** Queue deaktivieren; direkter synchroner `/api/backtest/run` bleibt intakt.
- **Definition of Done:** Saubere Fortschrittsmeldungen, Fehlerisolierung pro Task.

### `KRN-011` — Optimierungs-Suite erweitern (Wiederverwendung + Fehlende Algos)
- **Ziel:** Bestehende 5 Algos (`ESG`, `GA`, `SA`, `PSO`, `BO`) aus `quantStrategyEngine.ts` wiederverwenden und um `Grid Search`, `Random Search`, `Greedy Optimization` und `Sensitivity Analysis` ergänzen.
- **Priorität:** `P1`
- **Abhängigkeiten:** `KRN-006`, `KRN-010`.
- **Betroffene Bestandsdateien:** `src/engine/quantStrategyEngine.ts`, `src/workers/strategyOptimizer.worker.ts`, `src/components/OptimizerBenchmarkWindow.tsx`.
- **Neu benötigte Dateien:** `src/engine/kronosOptimizerSuite.ts`.
- **Geplante Änderungen:** Konfigurierbarer Standard **`minCombinations = 200`** (sofern Suchraum es zulässt), Seed-Reproduzierbarkeit, mehrdimensionale Bewertungsmatrix (alle 15 Metriken aus Kapitel 8).
- **Schnittstellen:** `runKronosOptimizationJob(strategy, dataset, optConfig)`.
- **Datenmodelle:** `KronosOptimizationConfig`, `KronosOptimizationCandidate`, `KronosOptimizationReport`.
- **Akzeptanzkriterien:** Mind. 200 eindeutige Parameterkombinationen evaluiert, reproduzierbar mit Seed (`TEST 08`).
- **Testverfahren:** Seed-Reproduzierbarkeit + Vergleich gegen Basis-Backtest.
- **Risiken:** Laufzeit bei 5 Symbolen × 5 Timeframes × 200 Evals (Caching & Early Pruning nötig).
- **Rollback-Verfahren:** Bestehende 5-Algo-Suite bleibt separat aufrufbar.
- **Definition of Done:** Alle 15 Zielmetriken berechnet, Overfitting-Schutz aktiv.

### `KRN-012` — Walk-Forward, Monte Carlo & Cross-Symbol/TF Robustness
- **Ziel:** Verhinderung von Overfitting, Lookahead Bias und Data Leakage über Multi-Symbol-/Multi-Timeframe-Validierung.
- **Priorität:** `P1`
- **Abhängigkeiten:** `KRN-011`.
- **Betroffene Bestandsdateien:** `src/engine/quantStrategyEngine.ts` (`runMonteCarloDrawdown`, bestehender Walk-Forward), `server.ts` (`/api/backtest/walk-forward-audit`).
- **Neu benötigte Dateien:** `src/engine/kronosRobustness.ts`.
- **Geplante Änderungen:** Strikt zeitliches Anchored/Rolling Walk-Forward mit Embargo-Gap, Monte-Carlo-Trade-Reshuffling, Cross-Symbol- & Cross-Timeframe-Stabilitätsmatrix, Overfitting-Risk-Score.
- **Schnittstellen:** Teil von `KronosJobPipeline` + `GET /api/kronos/runs/:id/robustness`.
- **Datenmodelle:** `WalkForwardResult`, `MonteCarloSummary`, `CrossMarketMatrix`.
- **Akzeptanzkriterien:** `TEST 09` liefert In-Sample vs. Out-of-Sample Kennzahlen getrennt und markiert instabile Kandidaten.
- **Testverfahren:** Synthetisches Leak-Test-Skript darf niemals unrealistischen 100%-Treffer unbeanstandet durchlassen.
- **Risiken:** Zu kurze OHLCV-Historien bei hohen Timeframes (`2h` / `4h`).
- **Rollback-Verfahren:** Robustheits-Stufe konfigurierbar; bei zu wenig Bars klarer Warnstatus.
- **Definition of Done:** Zero Data Leakage, reproduzierbare Berichte.

### `KRN-013` — Kronos Agent Adapter in `omegaAgent.ts`
- **Ziel:** Kronos als spezialisierten Strategy Engineering Sub-Agent in die bestehende 7-Stufen-State-Machine integrieren.
- **Priorität:** `P0`
- **Abhängigkeiten:** `KRN-001`, `KRN-002`, `KRN-004`, `KRN-008`, `KRN-010`.
- **Betroffene Bestandsdateien:** `src/server/omegaAgent.ts`, `src/types/agent.ts`, `server.ts`.
- **Neu benötigte Dateien:** `src/server/kronosAgentAdapter.ts`.
- **Geplante Änderungen:** Neue Gemini Function Declarations in `omegaAgent.ts` (`kronos_import_pine`, `kronos_analyze_compatibility`, `kronos_run_backtest_job`, `kronos_validate_parity`, `kronos_optimize_parameters`, `kronos_get_job_status`, `kronos_prepare_paper_session`), Guardian-Gate-Verknüpfung (kein Live-Trading!).
- **Schnittstellen:** Siehe `docs/kronos/04_AGENT_TOOL_CONTRACTS.md`.
- **Datenmodelle:** `KronosAgentTask`, `KronosAgentResult`.
- **Akzeptanzkriterien:** Bestehender OMEGA-NIO-Orchestrator delegiert nachweislich an Kronos (`TEST 14`).
- **Testverfahren:** Orchestrator-Trace zeigt `DISPATCH -> kronos_*` mit vollständiger Idempotenz- & Guardian-Prüfung.
- **Risiken:** Prompt-Injection in importiertem Pine-Kommentarfeld (strikte Trennung Code vs. Instruktion + `SANITIZE`-Node!).
- **Rollback-Verfahren:** Neue Tool-Declarations per Feature-Flag `KRONOS_AGENT_ENABLED=false` deaktivieren.
- **Definition of Done:** Keine konkurrierende Agenten-Schleife; alle Calls durch `omegaAgent.ts` auditiert.

### `KRN-014` — Natürliche-Sprache-Workflow-Orchestrator
- **Ziel:** Beispielsatz *„Teste diese Strategie auf LTCUSDT, BTCUSDT und PEPEUSDT auf 5m, 15m, 45m, 1h und 2h und ermittle die stabilsten Parameter.“* durchgängig autonom ausführen.
- **Priorität:** `P1`
- **Abhängigkeiten:** `KRN-010`, `KRN-011`, `KRN-012`, `KRN-013`.
- **Betroffene Bestandsdateien:** `src/server/kronosAgentAdapter.ts`, `src/components/OmegaAgentConsole.tsx`.
- **Neu benötigte Dateien:** `src/server/kronosNlPlanner.ts`.
- **Geplante Änderungen:** Strukturierter 13-Schritte-Workflow (Analyse → Parameter → Datenprüfung inkl. `45m`-Aggregation/Verfügbarkeit → Referenz → Baseline → Backtest → Parität → Optimierung → OOS → Vergleich → Persistenz → Chart-Kandidat → optionale Paper-Vorbereitung).
- **Schnittstellen:** `POST /api/kronos/prompt`.
- **Datenmodelle:** `KronosWorkflowPlan`, `KronosWorkflowStepStatus`.
- **Akzeptanzkriterien:** End-to-End-Ausführung per natürlicher Sprache (`TEST 07`).
- **Testverfahren:** Exakter Beispiel-Prompt mit dokumentierter `45m`-Datenprüfung (ehrlicher Hinweis, falls Provider kein natives `45m` liefert).
- **Risiken:** LLM halluziniert Parameter/Symbole (daher strikte JSON-Schema-Validierung gegen reale Exchange-Symbole).
- **Rollback-Verfahren:** Direkte UI-Job-Steuerung bleibt unabhängig vom NL-Parser bedienbar.
- **Definition of Done:** Jeder Schritt protokolliert und nach Neustart sichtbar.

### `KRN-015` — Native Chart-Integration in `LwcThreePaneTerminal`
- **Ziel:** Originale Kronos-Strategie, dynamische Parameter, Trade-Marker, SL/TP/Trailing, Partial Exits, Equity Curve, Ledger, Backtest-Replay & Parity-Diff direkt im bestehenden OMEGA-NIO-Chart darstellen.
- **Priorität:** `P1`
- **Abhängigkeiten:** `KRN-006`, `KRN-008`, `KRN-009`.
- **Betroffene Bestandsdateien:** `src/features/lwc-chart/LwcThreePaneTerminal.tsx`, `src/components/TerminalWorkspaceChart.tsx`, `src/components/BacktestStudioWindow.tsx`.
- **Neu benötigte Dateien:** `src/features/kronos-chart/KronosStrategyPanel.tsx`, `src/features/kronos-chart/KronosChartOverlay.tsx`, `src/features/kronos-chart/KronosParityDiffDrawer.tsx`.
- **Geplante Änderungen:** Siehe `docs/kronos/08_CHART_INTEGRATION_PLAN.md`; strikte Vermeidung von Chart-Neuinitialisierungen und unnötigen Re-Renders.
- **Schnittstellen:** `GET /api/kronos/runs/:id/chart-payload`.
- **Datenmodelle:** `KronosChartOverlayPayload`.
- **Akzeptanzkriterien:** `TEST 04` und `TEST 10` (optimierte Parameter in den Chart übernehmen) live bedienbar ohne Verlust von Zoom/Pan/Resize.
- **Testverfahren:** Manuelle Interaktion + Performance-Check bei 2.000+ Kerzen.
- **Risiken:** Zu viele Marker verlangsamen SVG/Canvas.
- **Rollback-Verfahren:** Overlay als eigener ein-/ausblendbarer Layer (Object Tree).
- **Definition of Done:** Referenz- vs. Lokal-Trades direkt visuell unterscheidbar.

### `KRN-016` — Paper-Trading-Session über gemeinsame Strategy Runtime
- **Ziel:** Validierte Strategie nahtlos in eine isolierte Paper-Trading-Session überführen und eine simulierte Order bis zum bestätigten Paper Fill verfolgen.
- **Priorität:** `P1`
- **Abhängigkeiten:** `KRN-006`, `KRN-008`, `KRN-015`.
- **Betroffene Bestandsdateien:** `src/server/redisPaperLake.ts`, `server.ts` (`/api/kraken/cli/paper-bridge/*`).
- **Neu benötigte Dateien:** `src/server/kronosPaperBridge.ts`.
- **Geplante Änderungen:** Paper-Session darf ausschließlich mit `PARITY_EXACT`, `PARITY_WITHIN_DECLARED_TOLERANCE` oder explizitem User-Override (`UNVERIFIED_PAPER_ONLY` Warnsiegel) gestartet werden. **Niemals automatisches Live Trading!**
- **Schnittstellen:** `POST /api/kronos/paper/start`, `GET /api/kronos/paper/:sessionId`.
- **Datenmodelle:** `KronosPaperSession`.
- **Akzeptanzkriterien:** `TEST 11` verfolgt eine Order von Signal → Judge M1–M8 → Paper Fill im Ledger.
- **Testverfahren:** Kontrollierter End-to-End-Paper-Durchlauf.
- **Risiken:** Doppelte Order-Ausführung bei Reconnect (Idempotency-Lock Pflicht).
- **Rollback-Verfahren:** Paper-Session stoppen, bestehende Paper-Books unberührt.
- **Definition of Done:** 0 Drift zwischen Strategy-Signal und Paper-Ledger-Eintrag.

### `KRN-017` — Kontrollierte Integration in bestehende Lernsysteme
- **Ziel:** Validierte Backtest-, Optimierungs- & Paper-Ergebnisse als optionale, separat versionierte Trainings-/Bewertungsquelle für Closed-Loop Tensor (`tensorClosedLoopEngine.ts`), ONNX-XGBoost (`onnxProtobufExporter.ts`) und 30m-Prognose (`prediction30mEngine.ts`) anbinden.
- **Priorität:** `P2`
- **Abhängigkeiten:** `KRN-008`, `KRN-012`, `KRN-016`.
- **Betroffene Bestandsdateien:** `src/server/tensorClosedLoopEngine.ts`, `src/server/prediction30mEngine.ts`.
- **Neu benötigte Dateien:** `src/server/kronosLearningBridge.ts`.
- **Geplante Änderungen:** Read-only Export validierter Out-of-Sample-Feature-Zeilen mit explizitem Opt-In-Flag (`feedIntoClosedLoop: false` als Default). A/B-Vergleich gegen unveränderte deterministische Baseline.
- **Schnittstellen:** `POST /api/kronos/learning/export-samples`.
- **Datenmodelle:** `KronosLearningBatch`.
- **Akzeptanzkriterien:** Baseline bleibt 100 % unverändert, solange Flag aus ist; ML-Filter-Delta messbar vergleichbar.
- **Testverfahren:** A/B-Vergleich Baseline vs. Baseline + Tensor-Filter.
- **Risiken:** Feedback-Schleife / Overfitting durch In-Sample-Daten im Tensor (daher **nur OOS / Paper** zulassen!).
- **Rollback-Verfahren:** Flag auf `false`, Lernstore-Snapshot wiederherstellen.
- **Definition of Done:** Strikte Trennung deterministische Strategie vs. ML-Overlay.

### `KRN-018` — Verbindliche End-to-End-Abnahme (`TEST 01` – `TEST 15`)
- **Ziel:** Nachweisbare, automatisierte + reproduzierbar dokumentierte Abnahme aller 15 Pflichtszenarien.
- **Priorität:** `P0 (RELEASE GATE)`
- **Abhängigkeiten:** `KRN-001` bis `KRN-017`.
- **Betroffene Bestandsdateien:** `docs/kronos/10_END_TO_END_ACCEPTANCE.md`.
- **Neu benötigte Dateien:** `scripts/verifyKronosE2E.ts` (oder Python-Runner falls Kronos Python nutzt).
- **Geplante Änderungen:** Ausführen aller 15 Tests gegen echte Daten, Protokollierung der Belege (Hashes, Diff-Reports, Restart-Check).
- **Akzeptanzkriterien:** 15/15 Tests tatsächlich `PASS` mit echten Nachweisen.
- **Testverfahren:** Siehe `docs/kronos/10_END_TO_END_ACCEPTANCE.md`.
- **Risiken:** Externe TradingView-Referenz fehlt -> blockiert offiziellen Abschluss (`REFERENCE_MISSING`).
- **Rollback-Verfahren:** Release-Flag bleibt auf `DRAFT` bis 15/15 erfüllt.
- **Definition of Done:** Alle 15 Tests grün, keine offenen P0-Blocker.

---

## 4. Verweis auf Begleitdokumente
- `01_CURRENT_ARCHITECTURE_AUDIT.md` — Evidenzbasierte IST-Analyse mit Dateipfaden & Status
- `02_SOURCE_IMPORT_MANIFEST.md` — Neo-Fable-Kronos Import- & Analyseprotokoll (`SOURCE_ACCESS_PENDING`)
- `03_TARGET_ARCHITECTURE.md` — Schichtenarchitektur & gemeinsame Strategy Runtime
- `04_AGENT_TOOL_CONTRACTS.md` — Delegation `omegaAgent.ts -> Kronos` & Tool-Verträge
- `05_PINE_COMPATIBILITY_MATRIX.md` — Pine v5/v6 Support-Matrix (+ Referenz-Indikatoren aus angehängten Charts)
- `06_EXECUTION_PARITY_SPEC.md` — Trade-by-Trade Paritäts-Gate & Divergence Report
- `07_BACKTEST_OPTIMIZATION_PLAN.md` — Job Queue, >= 200 Evals, Walk-Forward, Monte Carlo
- `08_CHART_INTEGRATION_PLAN.md` — Native Chart-Integration in Lightweight Charts v5
- `09_DATA_MODELS_AND_API.md` — Kanonische API-Routen & Datenmodelle
- `10_END_TO_END_ACCEPTANCE.md` — Verbindliche Checkliste `TEST 01` – `TEST 15`
- `11_MIGRATION_AND_ROLLBACK.md` — Feature Flags, Migrations- & Rollback-Plan
- `12_IMPLEMENTATION_KANBAN.md` — Umsetzungs-Board (Backlog / Blocker / Gates)
- `13_REMIX_HANDOVER.md` — Kontextunabhängiges Handover + direkter Startprompt nach Remix
- `14_OPEN_DEPENDENCIES.md` — Offene externe Abhängigkeiten, Zugänge & Entscheidungen
