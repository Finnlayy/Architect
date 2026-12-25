# 13 — Remix Handover: Kontextunabhängige Übergabe

> **Remix Readiness Status:** `READY_FOR_REMIX_WITH_EXTERNAL_DEPENDENCIES`  
> **Zweck:** Ermöglicht dem nächsten Agenten nach dem Remix die vollständige Fortsetzung **ohne** Zugriff auf vorherige Chat-Verläufe.

---

## 1. Was bereits vorhanden ist & tatsächlich funktioniert
- **Orchestrator & Security Gate:** `src/server/omegaAgent.ts` (7-Stufen-Graph, Idempotency-Lock, `DANGEROUS_COMMANDS_34`, Gemini Tool Bindings).
- **Dual-Loop News-Debatte & Hindsight:** `src/server/multiAgentDebateEngine.ts` & `src/server/multiAgentStore.ts`.
- **The Judge (M1–M8 Risiko):** `src/engine/judgeEngine.ts`.
- **Backtest- & Optimizer-Kern (intern):** `src/engine/quantStrategyEngine.ts` (CSV-Parser, deterministische Simulation, Monte Carlo, `ESG`, `GA`, `SA`, `PSO`, `BO`, Walk-Forward) + `src/workers/strategyOptimizer.worker.ts`.
- **Marktdaten-Layer:** `src/server/terminalEngine.ts` (`fetchCascadedMarketData`), `src/shared/marketDataHub.ts`, `src/shared/quantCore.ts` (`la-quant-v2.0.0`).
- **Chart-Plattform:** `lightweight-charts` v5.4.0 (`LwcThreePaneTerminal.tsx`, MTF-Schattenkerzen inkl. 15m-Rücksprung beim Ausschalten von MTF, 15 Zeichentools mit Hover-Tooltips, Closed-Loop-3-Bar-Dots).
- **Paper & Prop-Firm:** `src/server/redisPaperLake.ts` ($100 Books, Redis + lokaler Fallback), `src/server/propFirmLiveEngine.ts`, `src/engine/propFirmSimulator.ts`.
- **Lernsysteme:** `src/server/tensorClosedLoopEngine.ts` (14-Feature-1D-Tensor + XGBoost-Trees), `src/server/onnxProtobufExporter.ts` (ONNX Protobuf v8), `src/server/prediction30mEngine.ts` (30m-Prognose).
- **Outbound Pine v6 Generator & Regex-Audit:** `generatePineScriptV6Strict` & `auditPineScriptV6` (7 Checks).

## 2. Was lediglich geplant ist (`docs/kronos/`)
- Alle Arbeitspakete **`KRN-001` bis `KRN-018`** (AST-Import beliebiger Pine-v5/v6-Strategien, gemeinsame Strategy Runtime, TradingView-Referenz-Import, Trade-by-Trade Parity Engine mit 7 Status-Codes, Divergence Report, persistente Job Queue, Grid/Random/Greedy/Sensitivity-Optimierer, NL-Delegation `omegaAgent.ts -> Kronos`, Chart-Overlay + Replay + Diff, Paper-Brücke, E2E `TEST 01–15`).
- Offene Vorhaben aus dem früheren M1–M6-Plan (Fail-Closed 3-Bar-Voice-Gate, ElevenLabs Server-Proxy, grafisches Stream-Trade-Klicken, 12:00-Uhr-Prognose-Anker, Auto-Chart-Screenshots, Non-Repainting Renko/Kagi Dual-Chart).

## 3. Was noch nicht verbunden / simuliert / fehlend ist
- **Swarm (`src/engine/swarmEngine.ts`):** `MOCKED` (Sinus-Simulation) — nicht an echte Pine-Strategien gekoppelt.
- **Market Simulator (`src/engine/marketSimulator.ts`):** `MOCKED` — darf niemals für Paritätsprüfung verwendet werden!
- **MANAS / CIEL:** `MISSING` (existieren im Repo nicht).
- **MCP-Server/Client:** `MISSING`.
- **Kraken CLI Live (`kraken181Executor.ts`) & cTrader Live (`ctraderOpenApiEngine.ts`):** `UNVERIFIED` ohne echte API-Keys/Binary.
- **Firestore-DB:** `MISSING` (Firebase wird aktuell nur für Google Sign-In / Drive-Leserecht genutzt).
- **Pine-Script-Import & TradingView Parity:** `MISSING`.

## 4. Fehlende externe Quellen
- **Neo Fable Kronos Repository (`Finnlayy`)** — Status: `SOURCE_ACCESS_PENDING`.
- **Golden TradingView Reference Fixtures** — mindestens 1–3 reale `.pine`-Dateien + zugehörige TradingView Strategy-Tester CSV-Exports + identische OHLCV-Daten.
- **Optional:** Google Drive-Ordner `Kodex Übergabe` (vom Agenten nicht direkt lesbar; muss angehängt oder ins Repo gelegt werden).

## 5. Bereits getroffene Entscheidungen
1. Kronos wird **Sub-Agent unter `src/server/omegaAgent.ts`** — keine zweite Orchestrierung.
2. **Kein Rewrite vor Quellenanalyse:** Wenn Kronos in Python vorliegt, wird es gekapselt via `python3` angebunden (`KRN-001`).
3. **Fail-Closed Parity Gate:** Alle 7 Status-Codes aus `06_EXECUTION_PARITY_SPEC.md` sind verbindlich.
4. **Kein automatisches Live Trading:** Live-Orders bleiben hinter `DANGEROUS_COMMANDS_34` und manueller Autorisierung.
5. **Lernsysteme entkoppelt:** Rückkopplung in Closed-Loop Tensor / XGBoost ist default `OFF`.
6. **Bestehende Stores unberührt:** Kronos persistiert isoliert in `data/kronos/`.

## 6. Entscheidungen, die erst nach Sichtung von Kronos (`KRN-001`) möglich sind
- Exakte Laufzeit der Pine Execution Engine (TypeScript vs. Python/NumPy/Pandas-Subprozess).
- Ob TradingView-Referenzdaten über vorhandene Kronos-Automatisierung oder ausschließlich über CSV/JSON-Import bezogen werden.
- Finale Einstufung aller `PENDING_KRONOS_AUDIT`-Einträge in `05_PINE_COMPATIBILITY_MATRIX.md`.
- Ob PyTorch-Komponenten in Kronos überhaupt einen Mehrwert liefern.

## 7. Was zuerst nach dem Remix ausgeführt werden muss
1. Alle Dateien in `docs/kronos/` lesen (Start mit `00_MASTER_IMPLEMENTATION_PLAN.md` & `02_SOURCE_IMPORT_MANIFEST.md`).
2. **`KRN-001`**: Neo-Fable-Kronos-Quellcode (`Finnlayy`) importieren / inspizieren, Commit-SHA sperren, `02_SOURCE_IMPORT_MANIFEST.md` & `05_PINE_COMPATIBILITY_MATRIX.md` aktualisieren.
3. Erst danach **`KRN-002`** → **`KRN-003`** → **`KRN-004`..`KRN-009`** → **`KRN-010`..`KRN-017`** → **`KRN-018`**.

## 8. Kriterien, die eine Fertigmeldung verhindern
- Offenes `SOURCE_ACCESS_PENDING` in `02_SOURCE_IMPORT_MANIFEST.md`.
- Mindestens ein nicht bestandener oder fehlender Test in `TEST 01` – `TEST 15` (`10_END_TO_END_ACCEPTANCE.md`).
- Verwendung synthetischer Referenzdaten oder stiller Approximationen.
- Deaktivierte oder umgangene Sicherheits-Gates (`DANGEROUS_COMMANDS_34`).

---

## 9. Direkt ausführbarer Startprompt nach dem Remix

```text
Lies zuerst AGENTS.md und alle Dateien unter docs/kronos/ (beginne mit
00_MASTER_IMPLEMENTATION_PLAN.md, 01_CURRENT_ARCHITECTURE_AUDIT.md,
02_SOURCE_IMPORT_MANIFEST.md und 13_REMIX_HANDOVER.md).

Setze das Projekt OMEGA NIO — Kronos Integration & Pine Script Execution Parity
streng nach dem gespeicherten Plan fort:

1. Starte zwingend mit Task KRN-001: Prüfe den tatsächlichen Zugriff auf das
   Neo-Fable-Kronos-Repository von Finnlayy (oder die bereitgestellten Kronos-
   Quelldateien unter vendor/neo-fable-kronos/). Erfinde keine Kronos-Logik!
   Dokumentiere Branch, Commit-SHA, Abhängigkeiten und die ausgefüllte
   Source-to-Target-Migrationsmatrix in docs/kronos/02_SOURCE_IMPORT_MANIFEST.md.
   Aktualisiere anschließend alle PENDING_KRONOS_AUDIT-Zeilen in
   docs/kronos/05_PINE_COMPATIBILITY_MATRIX.md.

2. Integriere Kronos anschließend phasenweise als Sub-Agent in den bestehenden
   Orchestrator src/server/omegaAgent.ts (KEINE zweite Orchestrierung, KEIN
   automatisches Live Trading, keine Veränderung bestehender Legacy-Stores).
   Wiederverwende quantStrategyEngine.ts, strategyOptimizer.worker.ts,
   terminalEngine.ts, judgeEngine.ts, redisPaperLake.ts und LwcThreePaneTerminal.tsx.

3. Erzwinge alle 7 offiziellen Parity-Status aus 06_EXECUTION_PARITY_SPEC.md,
   den automatischen Divergence Report bis zur ersten abweichenden Kerze,
   mindestens 200 eindeutige Parameterkombinationen als konfigurierbaren
   Optimierungsstandard und die persistente Job Queue mit Checkpoints.

4. Melde die Integration erst als abgeschlossen, wenn alle 15 realen
   End-to-End-Tests (TEST 01 bis TEST 15 in 10_END_TO_END_ACCEPTANCE.md)
   tatsächlich ausgeführt und mit konkreten Nachweisen bestanden sind.
```
