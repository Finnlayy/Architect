# 07 — Autonome Backtests & Optimierungs-Plan

> **Wiederverwendung zuerst:** Das bestehende Optimierungs-Framework in `src/engine/quantStrategyEngine.ts` (`ESG`, `GA`, `SA`, `PSO`, `BO`, Walk-Forward, Monte Carlo) und `src/workers/strategyOptimizer.worker.ts` wird **beibehalten und ausgebaut** — nicht weggeworfen!

---

## 1. Autonomer 13-Stufen-Workflow (Natürliche Sprache → Ergebnis)

Beispielauftrag:  
*„Teste diese Strategie auf LTCUSDT, BTCUSDT und PEPEUSDT auf 5m, 15m, 45m, 1h und 2h und ermittle die stabilsten Parameter.“*

| Schritt | Aktion | Gate / Besonderheit |
| :---: | :--- | :--- |
| 1 | Strategie analysieren (`kronos_import_pine`) | AST + Version + Hash speichern |
| 2 | Parameter extrahieren (`input.*`) | Bounds (Min/Max/Step/Enum) bestimmen |
| 3 | Datenverfügbarkeit prüfen (`kronos_check_datasets`) | Expliziter Check auf **`45m`** & `2h`: falls Provider kein natives `45m` liefert, sauber aus `15m`-Kerzen resamplen und als `resampledFrom: '15m'` kennzeichnen (oder überspringen + melden!) |
| 4 | Referenzbedingungen herstellen | Exchange, TZ, Session, Kapital, Fees, Slippage einfrieren |
| 5 | Baseline berechnen | Unveränderte Standardparameter aus Pine-Code |
| 6 | Backtests ausführen | Alle verfügbaren `(Symbol × Timeframe)`-Kombinationen |
| 7 | TradingView-Parität validieren | Falls Referenz vorhanden -> `PARITY_*`; sonst ehrlich `REFERENCE_MISSING` |
| 8 | Optimierung durchführen | Default: **>= 200 eindeutige valide Kombinationen** pro Job/Slice |
| 9 | Out-of-Sample-Tests durchführen | Strikt zeitliches Walk-Forward + Embargo-Gap + Monte Carlo |
| 10 | Ergebnisse vergleichen | Multi-KPI-Ranking + Cross-Symbol-/Cross-TF-Stabilität |
| 11 | Persistent speichern | `data/kronos/runs/` + Checkpoints + `DatasetFingerprint` |
| 12 | Besten validierten Kandidaten im Chart bereitstellen | Parameter + Overlay-Link (`TEST 10`) |
| 13 | Optional Paper-Trading-Session vorbereiten | Nur mit Parity-Gate oder expliziter Warn-Bestätigung (`TEST 11`) |

---

## 2. Persistente Job Queue (`src/server/kronosJobQueue.ts`)

- **Zustände:** `QUEUED` → `RUNNING` → `PAUSED` → `RESUMED` → `COMPLETED` | `FAILED` | `CANCELLED`
- **Funktionen:**
  - Fortschrittsanzeige (`completedTasks / totalTasks`, aktuelles Symbol/TF, aktuelle Evaluation `evalIndex / minCombinations`, ETA).
  - **Pause / Resume / Cancel** sofort auf Task-/Eval-Block-Grenze.
  - **Checkpoints** atomar auf Platte nach jedem Symbol/TF-Block bzw. alle 25 Evaluationen.
  - **Restart Recovery (`TEST 12`):** Beim Server-Start erkennt `kronosJobQueue.ts` unvollständige Jobs (`RUNNING`/`PAUSED`), markiert sie als `PAUSED_AFTER_RESTART` (keine stille Doppelausführung!) und erlaubt sofortiges Fortsetzen ab dem letzten Checkpoint.

---

## 3. Optimierungsalgorithmen (Bestand vs. Ergänzung)

| Algorithmus | Status im Bestand | Maßnahme |
| :--- | :--- | :--- |
| **Baseline Testing** | `IMPLEMENTED` | Über `kronosStrategyRuntime.ts` vereinheitlichen |
| **ESG (Evolution of Social Groups)** | `IMPLEMENTED` (`quantStrategyEngine.ts`) | Direkt wiederverwenden |
| **GA (Genetischer Algorithmus)** | `IMPLEMENTED` (`quantStrategyEngine.ts`) | Direkt wiederverwenden |
| **SA (Simulated Annealing Multi-Restart)** | `IMPLEMENTED` (`quantStrategyEngine.ts`) | Direkt wiederverwenden |
| **PSO (Particle Swarm Optimization)** | `IMPLEMENTED` (`quantStrategyEngine.ts`) | Direkt wiederverwenden |
| **BO (Bayesian GP Surrogate)** | `IMPLEMENTED` (`quantStrategyEngine.ts`) | Direkt wiederverwenden & um Constrained Bounds prüfen |
| **Grid Search** | `MISSING` | Neu in `kronosOptimizerSuite.ts` (deterministische Vollerhebung bis Budget) |
| **Random Search** | `MISSING` | Neu (Seeded LHS / Uniform Sampling) |
| **Greedy Optimization** | `MISSING` | Neu (Koordinatenabstieg um Baseline / Top-Kandidat) |
| **Sensitivity Analysis** | `MISSING` | Neu (±10/20/30 % Nachbarschafts-Plateaus gegen Spitzen-Overfitting) |
| **Walk-Forward Optimization** | `PARTIALLY_IMPLEMENTED` | Ausbauen mit **Anchored + Rolling + Embargo** |
| **Monte Carlo Robustness** | `IMPLEMENTED` (`runMonteCarloDrawdown`) | Um Trade-Order-Shuffling + Slippage-Jitter erweitern |
| **Cross-Symbol Validation** | `MISSING` | Neu (Test Top-Parameter unoptimiert auf weiteren Symbolen) |
| **Cross-Timeframe Validation** | `MISSING` | Neu (Test Top-Parameter unoptimiert auf Nachbar-Timeframes) |

**Konfigurierbarer Suchraum-Standard:** `minCombinations = 200` eindeutige valide Kombinationen (mit Deduplizierungs-Hash pro Parametervektor). Ist der diskrete Suchraum kleiner als 200, wird der komplette Raum ausgewertet und die reale Anzahl ehrlich dokumentiert (`exhaustedSearchSpace: true`).

---

## 4. Mehrdimensionale Bewertungsmetriken (alle 15 Pflichtwerte)

1. `netProfit` (Quote & %)
2. `profitFactor`
3. `sharpeRatio`
4. `sortinoRatio`
5. `maxDrawdown` (Betrag & %)
6. `expectancy` (Ø Gewinn/Verlust pro Trade)
7. `recoveryFactor` (`netProfit / maxDrawdown`)
8. `winRatePct`
9. `tradeCount` (Mindeststichproben-Gate!)
10. `avgTrade` (Quote & %)
11. `totalFees` (inkl. Slippage-Anteil)
12. `profitPerMinute` (Kapitaleffizienz bei Intraday-Haltedauer)
13. `parameterStability` (Plateau-Score aus Sensitivity Analysis)
14. `outOfSamplePerformance` (OOS Sharpe / Net Profit / % profitable Fenster)
15. `overfittingRisk` (`LOW` | `MEDIUM` | `HIGH` aus In-Sample-vs.-OOS-Delta)

---

## 5. Schutz vor Verzerrungen (Anti-Bias-Regeln)
- **Kein Lookahead Bias:** Feature-/Indikatorberechnung strikt kausal (`<= t`).
- **Kein Data Leakage:** Normalisierung, Parameterauswahl und Ranking **nur** auf dem jeweiligen Training-Slice.
- **Reproduzierbarkeit:** Jeder Run speichert `{ datasetFingerprint, strategyVersion, sourceHash, params, seed, execConfig, runtimeVersion }`.
