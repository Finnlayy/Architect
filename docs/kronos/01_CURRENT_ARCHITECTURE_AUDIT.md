# 01 — Current Architecture Audit (IST-Analyse OMEGA NIO)

> **Prüfmethode:** Direkte statische Code- & Repository-Analyse am **2026-12-24**.  
> **Bewertungsregel:** Keine Komponente wird allein wegen einer vorhandenen UI-Komponente als `IMPLEMENTED` eingestuft.  
> **Zulässige Status:** `IMPLEMENTED` | `PARTIALLY_IMPLEMENTED` | `DISCONNECTED` | `MOCKED` | `MISSING` | `UNVERIFIED`

---

## 1. Kernkomponenten-Matrix

| Komponente | Tatsächlicher Dateipfad / Nachweis | Status | Bemerkung / Ist-Zustand |
| :--- | :--- | :--- | :--- |
| **Primärer Agent / Orchestrator** | `src/server/omegaAgent.ts` (785 Zeilen) | `IMPLEMENTED` | 7-Stufen-State-Machine (`INGEST → SANITIZE → IDEMPOTENCY_LOCK → GUARDIAN_AUDIT → DISPATCH → RECONCILE → EMIT`), `@google/genai`, 6 Tool-Bindings (`query_market_state`, `query_paper_ledger`, `audit_risk_gates`, `execute_kraken_cli`, `force_price_recalibration`, `list_worker_bots`), `DANGEROUS_COMMANDS_34`. Noch **keine** Kronos-/Backtest-Tools gebunden. |
| **Dual-Loop Multi-Agent Debatte** | `src/server/multiAgentDebateEngine.ts` (987 Z.), `src/server/multiAgentStore.ts` (363 Z.), `src/components/MultiAgentDualLoopPanel.tsx` | `IMPLEMENTED` | Bull/Bear/Judge News-Debatte + Hindsight-Audit via `gemini-4-hydrogen`, `/api/agents/dual-loop/*`. |
| **MANAS / CIEL** | Suche über `src/` & `server.ts` ergab **0 Treffer** | `MISSING` | Existieren im aktuellen Repo nicht als Code-Module oder Klassen. |
| **The Judge (Risiko-Gate)** | `src/engine/judgeEngine.ts` (316 Z.), `src/components/JudgeGateView.tsx` | `IMPLEMENTED` | Deterministische M1–M8 Risikoprüfung, Max-20-Trades-Limit, NAV-Prüfung. |
| **The Swarm (Alpha-Signale)** | `src/engine/swarmEngine.ts` (115 Z.), `src/components/SwarmView.tsx` | `MOCKED` | Signalauslösung basiert aktuell auf deterministischer Sinus-Simulation (`Math.sin(currentTick * 0.17 + ...)`). Nicht an echte Pine-Strategien angebunden. |
| **30m Prediction Engine** | `src/server/prediction30mEngine.ts` (1163 Z.), `src/shared/prediction30mContracts.ts` (191 Z.), `data/prediction-30m-state.json` | `IMPLEMENTED` | Adaptive MWU-Faktorgewichtung, `/api/prediction/30m/*`, persistiert in `data/prediction-30m-state.json`. |
| **Zwei-Layer Closed Loop & XGBoost** | `src/server/tensorClosedLoopEngine.ts` (704 Z.), `src/shared/tensorLoopContracts.ts` (250 Z.), `src/components/TensorLoopStudioTab.tsx` | `IMPLEMENTED` | 14-Feature-1D-Tensor + reines TypeScript Gradient-Boosted-Decision-Tree-Training, `.omega_tensor_loop_store.json`, `/api/tensor-loop/*`. |
| **ONNX / Kerzenmuster-Tensor Export** | `src/server/onnxProtobufExporter.ts` (256 Z.), `src/shared/candlePatternTensorContracts.ts` (541 Z.) | `IMPLEMENTED` | Abhängigkeitsfreier ONNX-Protobuf-v8-Serializer (`omega_xgb_candle_tree_ensemble`, `ai.onnx.ml.TreeEnsembleClassifier`). |
| **Live-Anker & MarketDataHub** | `src/shared/quantCore.ts` (492 Z.), `src/shared/liveAnkerContracts.ts` (326 Z.), `src/shared/marketDataHub.ts` (839 Z.), `src/features/live-anker/*` | `IMPLEMENTED` | Kanonische Kerzenvalidierung (`la-quant-v2.0.0`), Multi-Host-Profile (`TERMINAL`, `LIVESTREAM`, `BACKTEST`). |
| **OHLCV-Datenversorgung** | `src/server/terminalEngine.ts` (`fetchCascadedMarketData`), `src/server/pionexAndNewsEngine.ts`, `src/server/ccxtLeadLagWatcher.ts` (`ccxt` v4.5.95), `server.ts` (`/api/market/ohlc`) | `IMPLEMENTED` | Kaskadierte Live-Abfrage; Fallback-Verhalten und fehlende native `45m`-Timeframe-Abdeckung müssen bei Kronos explizit geprüft werden. |
| **Markt-Simulator (Demo)** | `src/engine/marketSimulator.ts` (281 Z.) | `MOCKED` | Generiert synthetische Orderbooks (BTC/ETH/SOL/HYPE/NVDA/SPY) — darf niemals für TradingView-Parität genutzt werden! |
| **TradingView Lightweight Charts** | `src/features/lwc-chart/LwcThreePaneTerminal.tsx`, `LwcSingleSeriesView.tsx`, `proChartContracts.ts`, `PionexDrawingToolbar.tsx`, `ChartObjectTreePanel.tsx`, `MtfShadowOverlaySvg.tsx`, `ClosedLoopMarkerOverlay.tsx` (`lightweight-charts` v5.4.0) | `IMPLEMENTED` | Reine Visualisierung (Candles, Hollow, Heikin Ashi, MTF-Schatten, 3-Bar-Dots, 15 Zeichentools inkl. Hover-Tooltips). **Keine** Pine-Ausführungsumgebung! |
| **Pine Script Export (Outbound)** | `src/engine/quantStrategyEngine.ts` (`generatePineScriptV6Strict`), `src/server/terminalEngine.ts` (`generatePineScriptV6`) | `IMPLEMENTED` | Generiert v6-Pine-Code aus internen `StrategyDefinition`-Templates. |
| **Pine Script Compliance Audit** | `src/engine/quantStrategyEngine.ts` (`auditPineScriptV6`) | `PARTIALLY_IMPLEMENTED` | 7 Regex-Checks (`//@version=6`, `when=`, `barstate.isconfirmed`, `lookahead_off`, Ternary, `input.enum`, `varip`). Kein echter AST-Parser! |
| **Pine Script Import & Execution (Arbitrary User Scripts)** | Fehlt vollständig in `src/` & `server.ts` | `MISSING` | Beliebige eingefügte/hochgeladene Pine-v5/v6-Skripte können aktuell **nicht** geparst, übersetzt oder ausgeführt werden. |
| **TradingView Reference Importer & Parity Engine** | Fehlt vollständig in `src/` & `server.ts` | `MISSING` | Kein Import von TV Strategy-Tester-Exports, kein Trade-by-Trade-Diff, keine Parity-Zustände. |
| **Strategy Registry** | `src/server/terminalEngine.ts` (`loadPersistentStrategyStore`, `savePersistentStrategyStore`, `.omega_strategies_store.json`), `server.ts` (`/api/strategies`) | `PARTIALLY_IMPLEMENTED` | Speichert interne `StrategyDefinition` & letztes Backtest-Ergebnis. Kein Versionierungs-Hash für Original-Pine-Quellen, Dataset-Fingerprints oder Paritätsstatus. |
| **Backtest Studio & Engine** | `src/engine/quantStrategyEngine.ts` (`simulateStrategyDeterministic`, `parseCsvOhlcvCandles`, `runMonteCarloDrawdown`), `src/components/BacktestStudioWindow.tsx`, `server.ts` (`/api/backtest/run`) | `IMPLEMENTED` | Deterministische Simulation interner Strategien inkl. CSV-Import & Monte-Carlo-Drawdown. Aktuell gekoppelt an feste Strategie-Felder, nicht an beliebige Pine-ASTs. |
| **Optimierungsalgorithmen** | `src/engine/quantStrategyEngine.ts` (`runOptimizerBenchmarkSuite`), `src/workers/strategyOptimizer.worker.ts`, `src/components/OptimizerBenchmarkWindow.tsx`, `server.ts` (`/api/backtest/walk-forward-audit`) | `IMPLEMENTED` | 5 Algorithmen (`ESG`, `GA`, `SA`, `PSO`, `BO`) + Rolling Walk-Forward OOS + SL×TP-Heatmap im Web Worker (Start/Cancel). **Es fehlen:** Grid Search, Random Search, Greedy, Sensitivity Analysis, Cross-Symbol/TF-Queue, Pause/Resume & persistente Checkpoints. |
| **Paper-Trading Engine** | `src/server/redisPaperLake.ts` (601 Z.), `server.ts` (`/api/kraken/cli/paper-bridge/*`, `/api/kraken/cli/paper/*`), `src/components/PaperLedgersDrawer.tsx` | `IMPLEMENTED` | Isolierte Strategy Paper Books ($100 Default), Bracket/Stop/TP, optionales Redis (`REDIS_URL`) + lokaler Datei-Fallback. |
| **Prop-Firm Challenge Engine** | `src/server/propFirmLiveEngine.ts` (1044 Z.), `src/engine/propFirmSimulator.ts` (2353 Z.), `src/server/ctraderPropEngine.ts` (1084 Z.), `src/components/PropFirmArenaPage.tsx` | `IMPLEMENTED` | Vollständige Challenge-Regel-Simulation + Live-Paper-Controller. |
| **Kraken CLI / Exchange-Adapter** | `src/server/kraken181Executor.ts` (2284 Z.), `src/services/krakenCliRouter.ts`, `src/services/krakenCliProxyRegistry.ts` | `UNVERIFIED` | Umfassender 181-Befehle-Adapter; Live-Ausführung ohne gesetztes `KRAKEN_BIN_PATH` / `KRAKEN_API_KEY` im aktuellen Container nicht verifizierbar. |
| **cTrader OpenAPI Adapter** | `src/server/ctraderOpenApiEngine.ts` (934 Z.), `src/server/proto/*.proto`, `server.ts` (`/api/ctrader/*`) | `UNVERIFIED` | Protokolldefinitionen (`protobufjs`) und OAuth-Routen vorhanden; Live-Verbindung erfordert `CTRADER_CLIENT_ID` & `CTRADER_CLIENT_SECRET`. |
| **Persistenz & Datenbanken** | `.omega_strategies_store.json`, `.omega_multi_agent_store.json`, `.omega_prop_firm_store.json`, `data/prediction-30m-state.json`, `data/voice-coach-state.json`, optional `REDIS_URL`, `firebase-applet-config.json` (Auth + Drive) | `PARTIALLY_IMPLEMENTED` | JSON-Dateien lokal + optionales Redis. Firebase ist aktuell **nur** für clientseitiges Google Sign-In / Drive-Leserecht eingebunden (`src/services/firebase.ts`), **keine** Firestore-Datenbank-Integration in `src/`. |
| **Google Drive Blueprint Importer** | `src/services/googleDrive.ts`, `src/components/DriveBlueprintModal.tsx` | `IMPLEMENTED` | Client-seitige `drive.readonly`-Suche nach Login. Nicht für automatischen Agenten-Zugriff aus diesem Container nutzbar. |
| **Voice / TTS / Broadcast** | `src/server/googleTtsEngine.ts`, `src/server/qwenTtsBridge.ts`, `src/server/liveCommentator.ts`, `src/server/studioBroadcastEngine.ts`, `src/services/voiceCommentatorService.ts` | `IMPLEMENTED` | Google Natural TTS + lokale Qwen-Bridge + Broadcast-Steuerung. |
| **MCP- / Externe Agenten-Schnittstellen** | Suche nach `mcp` nur als String in `DANGEROUS_COMMANDS_34` (`'mcp/allow-dangerous'`) | `MISSING` | Kein aktiver MCP-Server oder MCP-Client im Repository verdrahtet. |
| **Neo Fable Kronos (Externe Quelle)** | Kein Git-Remote, kein `.git`, kein `gh` CLI, 0 Dateitreffer | `MISSING` (`SOURCE_ACCESS_PENDING`) | Muss über GitHub-Import oder ZIP/Datei-Übergabe bereitgestellt werden. |

---

## 2. Laufzeit- & Umgebungsbefund

| Aspekt | Befund |
| :--- | :--- |
| **Frontend-Stack** | React 19.0.1, Vite 6.2.3, Tailwind CSS 4.1.14, `lightweight-charts` 5.4.0, `recharts` 3.10.1, `lucide-react` 0.546.0 |
| **Backend-Stack** | Node.js / Express 4.21.2 (`server.ts`, 6.572 Zeilen), `tsx`, `esbuild`, `@google/genai` 3.6.1, `ccxt` 4.5.95, `protobufjs` 8.8.1 |
| **Python-Verfügbarkeit** | `/usr/bin/python3` (`Python 3.11.2`) vorhanden; keine `requirements.txt` / `pyproject.toml` im Projekt. |
| **Git / GitHub CLI** | Kein `.git`-Verzeichnis, kein `git remote`, `gh` CLI nicht installiert. |
| **CI-Workflow** | `.github/workflows/ci.yml` (`bun install`, `bun run build`, `bun run lint`). |
| **Konfigurierte Env-Platzhalter** | `.env.example` enthält `GEMINI_API_KEY`, `FIREBASE_API_KEY`, `KRAKEN_*`, `CCXT_EXCHANGE_ID`, `CMC_*`, `GAINIUM_*`, `BINANCE_API_KEY`, `ALPACA_*`, `ALPHAVANTAGE_API_KEY`, `REDIS_URL`, `APP_URL`, `CTRADER_*`. |
| **Bestehende Projektanweisungen** | Vor Erstellung dieser Doku existierten weder `AGENTS.md` noch `CLAUDE.md` im Wurzelverzeichnis. |

---

## 3. Wiederverwendbare Kernbausteine (NICHT neu bauen!)

1. **Orchestrator & Security Gate:** `src/server/omegaAgent.ts` (7-Stufen-Graph + Idempotency + Dangerous-Command-Block).
2. **Backtest- & Optimizer-Kern:** `src/engine/quantStrategyEngine.ts` (Deterministische Simulation, CSV-Parser, Monte Carlo, `ESG`/`GA`/`SA`/`PSO`/`BO`, Walk-Forward) + `src/workers/strategyOptimizer.worker.ts`.
3. **Daten-Layer:** `src/server/terminalEngine.ts` (`fetchCascadedMarketData`) + `src/shared/marketDataHub.ts` + `src/shared/liveAnkerContracts.ts`.
4. **Visualisierung:** `src/features/lwc-chart/LwcThreePaneTerminal.tsx` + Layer-Architektur (`ChartObjectTreePanel`, `PionexDrawingToolbar`, `MtfShadowOverlaySvg`).
5. **Risiko & Paper:** `src/engine/judgeEngine.ts` + `src/server/redisPaperLake.ts` + `/api/kraken/cli/paper-bridge/*`.
6. **Lernsysteme:** `src/server/tensorClosedLoopEngine.ts`, `src/server/onnxProtobufExporter.ts`, `src/server/prediction30mEngine.ts`.
