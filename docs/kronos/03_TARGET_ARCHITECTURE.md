# 03 — Target Architecture: Kronos Strategy Engineering Sub-Agent

> **Architektur-Grundsatz:** Kronos erweitert die bestehende OMEGA-NIO-Plattform als spezialisierter **Strategy Engineering Agent** — er baut **keine** zweite, konkurrierende Orchestrierungsarchitektur auf.

---

## 1. Gesamtsystem-Diagramm (9 klar getrennte Schichten)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 1. Agentische Aufgabenplanung (bestehender Orchestrator)                     │
│    src/server/omegaAgent.ts (7-Stage State Machine + DANGEROUS_COMMANDS_34)  │
│         └── delegiert Strategie-Aufträge an ──► kronosAgentAdapter.ts        │
│                                                  • kronosNlPlanner.ts        │
└───────────────────────────────────────┬──────────────────────────────────────┘
                                        │
        ┌───────────────────────────────┴───────────────────────────────┐
        ▼                                                               ▼
┌───────────────────────────────────┐   ┌──────────────────────────────────────┐
│ 2. Deterministische Strategie-    │   │ 3. Marktdatenversorgung              │
│    berechnung (Shared Runtime)    │   │    (Single Source of Truth)          │
│    • pineAnalyzer.ts (v5/v6 AST)  │◄──┤    • terminalEngine.ts               │
│    • pineCompatibility.ts (Gate)  │   │      fetchCascadedMarketData()       │
│    • kronosStrategyRuntime.ts     │   │    • marketDataHub.ts                │
│      (übernommen aus Kronos /     │   │    • DatasetFingerprint (SHA-256)    │
│       Python- oder TS-Kernel)     │   │      (KEIN marketSimulator.ts!)      │
└───────────────┬───────────────────┘   └──────────────────────────────────────┘
                │
        ┌───────┼─────────────────────────┬──────────────────────────┐
        ▼       ▼                         ▼                          ▼
┌───────────────────┐ ┌──────────────────────┐ ┌────────────────┐ ┌───────────────┐
│ 4. Backtest-      │ │ 5. Ergebnis-         │ │ 6. Optimierung │ │ 7. Chart-     │
│    Ausführung     │ │    validierung       │ │    & Robustheit│ │    visualis.  │
│  • kronosJobQueue │ │  • tvReference       │ │  • quantStrat. │ │  • LWC v5     │
│    (Pause/Resume/ │ │    Importer.ts       │ │    Engine (5)  │ │    ThreePane  │
│     Cancel/CP)    │ │  • executionParity   │ │  • +Grid/Rand/ │ │  • Overlay:   │
│  • Atomarer Store │ │    Engine.ts (7 St.) │ │    Greedy/Sens.│ │    Markers,   │
│    data/kronos/   │ │  • divergenceReport  │ │  • Walk-Fwd &  │ │    SL/TP/Eq,  │
│                   │ │    (1. Abw.-Kerze!)  │ │    Monte Carlo │ │    Diff/Replay│
└─────────┬─────────┘ └──────────┬───────────┘ └───────┬────────┘ └───────────────┘
          │                      │                     │
          └──────────────────────┼─────────────────────┘
                                 ▼
                  ┌──────────────────────────────────────┐
                  │ 8. Paper Execution (Shared Runtime)  │
                  │    • kronosPaperBridge.ts            │
                  │    • judgeEngine.ts (M1–M8 Gates)    │
                  │    • redisPaperLake.ts ($100 Books)  │
                  │    (Parity-Gate oder Explicit Flag!) │
                  └──────────────────┬───────────────────┘
                                     │ (NUR manuell + Session-Auth + Dead-Man!)
                                     ▼
                  ┌──────────────────────────────────────┐
                  │ 9. Separat autorisierte Live Exec.   │
                  │    • kraken181Executor / cTrader     │
                  │    • NIEMALS automatisch durch Kronos│
                  └──────────────────────────────────────┘
```

*(Optional & entkoppelt, default OFF)*: Validierte **Out-of-Sample- & Paper-Ergebnisse** können über `kronosLearningBridge.ts` separat versioniert an `tensorClosedLoopEngine.ts`, `onnxProtobufExporter.ts` und `prediction30mEngine.ts` übergeben werden, ohne den deterministischen Kern zu verändern.

---

## 2. Verantwortlichkeiten von Kronos

1. **Pine Script Import** (Paste / Datei-Upload, Hash + Versionierung)
2. **Pine Script Analyse** (AST, `strategy()`/`indicator()`, alle `input.*`, `ta.*`, `request.security()`)
3. **Strategy Translation** (deterministische IR / ausführbarer Kronos-Kernel)
4. **Strategy Execution** (gemeinsame Runtime für Backtest, Chart, Paper)
5. **TradingView Reference Backtesting** (Import echter Exports / autorisierte Kronos-TV-Integration)
6. **Execution Parity Validation** (Trade-by-Trade, 7 Status-Codes, Divergence Report)
7. **Parameter Optimization** (bestehende 5 Algos + Grid/Random/Greedy/Sensitivity, Default >= 200 Evals)
8. **Walk-Forward Validation** (In-Sample vs. OOS, Embargo, Monte Carlo, Cross-Symbol/TF)
9. **Strategy Diagnostics** (Fehlerlokalisierung, Repainting-Audit, Overfitting-Score)
10. **Strategy Deployment Preparation** (Chart-Overlay, Parameter-Übergabe, Paper-Session-Bereitschaft)
11. **Strategy Monitoring** (Paper-Drift vs. Backtest-Erwartung, Paritäts-Alarme)

---

## 3. Strikte Trennung: Deterministik vs. Agent / ML

| Schicht | Darf LLM / ML nutzen? | Anforderung |
| :--- | :--- | :--- |
| **Aufgabenplanung (`omegaAgent.ts` / `kronosNlPlanner.ts`)** | Ja (Gemini + Schema-Validierung) | Jede Ausgabe gegen reale Symbole, Timeframes & Parameter-Bounds prüfen |
| **Pine-Parsing & Strategieberechnung** | **NEIN** | 100 % deterministisch; gleicher Input + gleicher Seed = bit-identischer Hash |
| **Marktdaten & OHLCV** | **NEIN** | Nur reale beobachtete Daten mit `DatasetFingerprint` |
| **Paritätsprüfung** | **NEIN** | Exakte numerische Trade-by-Trade-Vergleichslogik |
| **Chartvisualisierung** | **NEIN** | Rein lesender Renderer auf `lightweight-charts` v5 |
| **ML-Filter / Closed-Loop Tensor** | Ja (separat versioniert) | Nur als optionales Overlay mit A/B-Vergleich gegen unveränderte Baseline |
| **Live Execution** | **NEIN (automatisch)** | Strikte manuelle Autorisierung außerhalb von Kronos |

---

## 4. Gemeinsame Strategy Runtime (Anti-Drift-Design)

Um zu verhindern, dass Backtest, Chart und Paper Trading voneinander abweichen, liefern alle drei Modi ihre Signale und Events aus **derselben** Funktion:

- **Input:** `{ strategyArtifact, parameterValues, executionConfig, candlesSlice, htfSlices }`
- **Output:** `{ signals[], orders[], fills[], trades[], equityCurve[], plots[], diagnostics[], runtimeHash }`
- **Unterschied je Modus:**
  - *Backtest:* Führt über die gesamte historische `candlesSlice` aus; speichert `RunManifest`.
  - *Chart:* Nutzt dieselben `trades[]`, `plots[]`, `equityCurve[]` (gecached nach `artifactHash + paramsHash + datasetHash`).
  - *Paper Trading:* Führt inkrementell **nur** bei bestätigtem Kerzenschluss (`barstate.isconfirmed` bzw. konfiguriertem Fill-Modus) aus und reicht die resultierende Order an `judgeEngine.ts` + `redisPaperLake.ts` weiter.
