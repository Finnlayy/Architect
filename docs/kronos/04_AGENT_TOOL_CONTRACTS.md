# 04 — Agent Tool Contracts (`omegaAgent.ts` → Kronos)

> **Integrationsregel:** Alle Kronos-Tools werden als `FunctionDeclaration`-Einträge im bestehenden Orchestrator `src/server/omegaAgent.ts` registriert und durchlaufen zwingend die 7 Stufen `INGEST → SANITIZE → IDEMPOTENCY_LOCK → GUARDIAN_AUDIT → DISPATCH → RECONCILE → EMIT`.

---

## 1. Sicherheits- & Prompt-Injection-Schutz

- Importierter **Pine-Script-Code und dessen Kommentare** gelten im Orchestrator als **unvertraute Daten (`UNTRUSTED_DATA`)**, niemals als Systeminstruktionen!
- Der `SANITIZE`-Node trennt Nutzer-Prompt und Pine-Quellcode streng (Code läuft ausschließlich über das Parser-Tool `kronos_import_pine`, niemals in einer Shell).
- **Verboten für Kronos:** Alle 34 gefährlichen Kommandos in `DANGEROUS_COMMANDS_34` (Live-Orders, Account-Transfer, Withdraw, Credentials, Database-Purge). Kronos hat **keine** Berechtigung für automatische Live-Execution.

---

## 2. Kanonische Tool-Deklarationen für `omegaAgent.ts`

### 2.1 `kronos_import_pine`
- **Zweck:** Nimmt Original-Pine-Script (v5/v6) entgegen, berechnet SHA-256-Hash, speichert Version in `kronosStore.ts`, führt AST-Analyse & Kompatibilitätsprüfung aus.
- **Input:** `{ sourceCode: string, name?: string, origin: 'PASTE' | 'UPLOAD' | 'REPO_FIXTURE' }`
- **Output:** `{ strategyId, version, sourceHash, pineVersion, scriptKind: 'strategy' | 'indicator', params: PineParamSpec[], compatibility: CompatibilityReport, status: 'READY' | 'UNSUPPORTED_EXECUTION_FEATURE' | 'SYNTAX_ERROR' }`

### 2.2 `kronos_validate_compatibility`
- **Zweck:** Prüft erneut gegen aktuelle Compatibility Matrix; blockiert Freigabe bei `UNSUPPORTED_BLOCKING`.
- **Input:** `{ strategyId: string, version?: number }`
- **Output:** `{ passed: boolean, status, blockingFeatures[], partialFeatures[], warnings[] }`

### 2.3 `kronos_check_datasets`
- **Zweck:** Prüft echte OHLCV-Verfügbarkeit, Bar-Anzahl, Gaps, Zeitzone und native Timeframe-Unterstützung (z. B. `45m`!) über `terminalEngine.ts` **vor** Job-Start.
- **Input:** `{ symbols: string[], timeframes: string[], minBars: number, fromIso?: string, toIso?: string }`
- **Output:** `{ matrices: Array<{ symbol, timeframe, provider, available, barCount, nativeTimeframe, resampledFrom?, datasetFingerprint, missingReason? }> }`

### 2.4 `kronos_run_backtest_job`
- **Zweck:** Startet asynchronen Backtest- oder Multi-Symbol-/Multi-TF-Optimierungsjob in `kronosJobQueue.ts`.
- **Input:** `{ strategyId: string, symbols: string[], timeframes: string[], mode: 'BASELINE' | 'OPTIMIZE' | 'FULL_PIPELINE', optConfig?: { algorithms: string[], minCombinations: number, seed: number, objective: string }, execConfig?: RuntimeExecutionConfig }`
- **Output:** `{ jobId: string, status: 'QUEUED', totalTasks: number, checkpointEnabled: boolean }`

### 2.5 `kronos_control_job`
- **Zweck:** Status abfragen, pausieren, fortsetzen oder abbrechen.
- **Input:** `{ jobId: string, action: 'STATUS' | 'PAUSE' | 'RESUME' | 'CANCEL' }`
- **Output:** `{ jobId, status, progressPct, completedTasks, totalTasks, lastCheckpointAt, activeTask?, error? }`

### 2.6 `kronos_import_tv_reference`
- **Zweck:** Importiert echten TradingView Strategy-Tester-Export (CSV/JSON) oder verifiziert autorisierte bestehende TV-Referenz.
- **Input:** `{ strategyId: string, format: 'TV_CSV' | 'JSON', payload: string, metadata: { symbol, exchange, timeframe, timezone, initialCapital } }`
- **Output:** `{ referenceId, tradeCount, datasetHints, status: 'IMPORTED' | 'PARSE_ERROR' }`

### 2.7 `kronos_validate_parity`
- **Zweck:** Führt Trade-by-Trade-Paritätsprüfung zwischen `referenceId` und `runId` aus und erzeugt bei Abweichung den `DivergenceReport`.
- **Input:** `{ runId: string, referenceId: string, toleranceSpec?: ParityToleranceSpec }`
- **Output:** `{ parityStatus: ExecutionParityStatus, matchedTrades, totalRefTrades, totalLocalTrades, firstDivergence?, divergenceReportId? }`

### 2.8 `kronos_apply_to_chart`
- **Zweck:** Übergibt einen validierten Backtest- oder Optimierungskandidaten (Parameter + Run-ID) an die Chart-Ansicht.
- **Input:** `{ runId: string, candidateId?: string, focusSymbol?: string, focusTimeframe?: string }`
- **Output:** `{ applied: boolean, chartRouteState, warningBadge? }`

### 2.9 `kronos_prepare_paper_session`
- **Zweck:** Bereitet eine isolierte Paper-Trading-Session auf Basis der gemeinsamen Runtime vor (startet **nur** nach expliziter User-Bestätigung oder wenn Paper-Modus ausdrücklich angefordert wurde).
- **Input:** `{ strategyId: string, runId: string, symbol: string, timeframe: string, initialCapitalUsd: number, allowUnverifiedPaperOnly?: boolean }`
- **Output:** `{ sessionId, status: 'READY' | 'BLOCKED_PARITY_GATE' | 'RUNNING_PAPER', parityStatus, riskGatesSummary }`

---

## 3. Autonomer Delegations-Ablauf (Sequenz)

```text
User Prompt (z. B. "Teste diese Strategie auf LTCUSDT, BTCUSDT und PEPEUSDT...")
   │
   ▼
omegaAgent.ts [INGEST -> SANITIZE -> IDEMPOTENCY_LOCK -> GUARDIAN_AUDIT]
   │  (Prüft: kein Shell-Befehl, keine Live-Order, gültige Session)
   ▼
kronosNlPlanner.ts -> strukturiertes KronosWorkflowPlan JSON (schema-validiert)
   │
   ▼
kronos_import_pine / kronos_validate_compatibility
   │  (Stoppt sofort bei UNSUPPORTED_EXECUTION_FEATURE)
   ▼
kronos_check_datasets (prüft reale OHLCV für alle Symbole × Timeframes inkl. 45m)
   │
   ▼
kronos_run_backtest_job (Baseline -> Parity Check -> Optimize >=200 -> Walk-Forward)
   │
   ▼
kronos_apply_to_chart + optional kronos_prepare_paper_session
   │
   ▼
omegaAgent.ts [RECONCILE -> EMIT] -> Trace-Eintrag + strukturierter Bericht
```
