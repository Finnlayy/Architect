# 09 — Data Models & API Specification

> **Speicherort (Ziel):** `src/shared/kronosContracts.ts` (Typen) & `src/server/kronosStore.ts` (atomare Persistenz unter `data/kronos/`, getrennt von `.omega_strategies_store.json`).

---

## 1. Kern-Datenmodelle (TypeScript-Verträge)

```ts
export type ExecutionParityStatus =
  | 'PARITY_EXACT'
  | 'PARITY_WITHIN_DECLARED_TOLERANCE'
  | 'PARITY_FAILED'
  | 'REFERENCE_MISSING'
  | 'DATASET_MISMATCH'
  | 'UNSUPPORTED_EXECUTION_FEATURE'
  | 'VALIDATION_PENDING';

export type FeatureSupportLevel =
  | 'SUPPORTED'
  | 'PARTIAL_EXPLICIT'
  | 'UNSUPPORTED_BLOCKING'
  | 'PENDING_KRONOS_AUDIT';

export interface PineParamSpec {
  key: string;
  title: string;
  inputType: 'int' | 'float' | 'bool' | 'string' | 'enum' | 'source' | 'timeframe' | 'session';
  defaultValue: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  group?: string;
  tooltip?: string;
}

export interface PineImportArtifact {
  strategyId: string;
  name: string;
  version: number;
  sourceCode: string;
  sourceHash: string; // SHA-256
  pineVersion: 5 | 6 | null;
  scriptKind: 'strategy' | 'indicator' | 'unknown';
  params: PineParamSpec[];
  compatibilityStatus: 'READY' | 'PARTIAL_EXPLICIT' | 'UNSUPPORTED_EXECUTION_FEATURE' | 'SYNTAX_ERROR';
  blockingFeatures: Array<{ feature: string; line: number; reason: string }>;
  partialFeatures: Array<{ feature: string; line: number; caveat: string }>;
  createdAtIso: string;
  origin: 'PASTE' | 'UPLOAD' | 'REPO_FIXTURE';
}

export interface DatasetFingerprint {
  datasetId: string;
  symbol: string;
  exchange: string;
  timeframe: string;
  nativeTimeframe: boolean;
  resampledFrom?: string;
  timezone: string;
  barCount: number;
  startTimeIso: string;
  endTimeIso: string;
  ohlcvSha256: string;
}

export interface RuntimeExecutionConfig {
  initialCapital: number;
  currency: string;
  defaultQtyType: 'fixed' | 'cash' | 'percent_of_equity';
  defaultQtyValue: number;
  commissionType: 'percent' | 'cash_per_order' | 'cash_per_contract';
  commissionValue: number;
  slippageTicks: number;
  pyramiding: number;
  marginLongPct: number;
  marginShortPct: number;
  processOrdersOnClose: boolean;
  calcOnOrderFills: boolean;
  calcOnEveryTick: boolean;
  useBarMagnifier: boolean;
  seed: number;
}

export interface ParityToleranceSpec {
  maxTradeCountDiff: number; // default 0
  maxEntryPriceTicks: number; // default 1
  maxExitPriceTicks: number; // default 1
  maxSizeAbsDiff: number; // default 1e-5
  maxPnlNotionalPct: number; // default 0.05
  maxProfitFactorDiff: number; // default 0.01
  maxWinRatePpDiff: number; // default 0.05
  customToleranceOverride: boolean;
}

export interface KronosJobRecord {
  jobId: string;
  strategyId: string;
  strategyVersion: number;
  mode: 'BASELINE' | 'OPTIMIZE' | 'FULL_PIPELINE';
  symbols: string[];
  timeframes: string[];
  status: 'QUEUED' | 'RUNNING' | 'PAUSED' | 'PAUSED_AFTER_RESTART' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  progressPct: number;
  completedTasks: number;
  totalTasks: number;
  lastCheckpointAtIso: string | null;
  error?: string;
  runIds: string[];
  createdAtIso: string;
  updatedAtIso: string;
}
```

---

## 2. Geplante REST-API-Endpunkte (`server.ts` unter `/api/kronos/*`)

| Methode & Pfad | Aufgabe | Validierung / Security |
| :--- | :--- | :--- |
| `POST /api/kronos/pine/analyze` | Original-Pine-Code analysieren & versioniert speichern | Text-Größenlimit (z. B. 512 KB), keine Code-Ausführung bei Analyse |
| `GET /api/kronos/strategies` | Alle importierten Kronos-Strategien auflisten | Nur Metadaten + letzter Parity-Status |
| `GET /api/kronos/strategies/:id` | Einzelne Strategie inkl. Quelltext & Versionen | Strikte ID-Regex |
| `POST /api/kronos/datasets/check` | OHLCV-Verfügbarkeit (`5m/15m/45m/1h/2h`), Gaps & Fingerprint prüfen | Allowlist echter Exchange-Provider |
| `POST /api/kronos/jobs` | Neuen Backtest-/Optimierungsjob einreihen | Schema-Prüfung, `minCombinations` Limit-Guard |
| `GET /api/kronos/jobs` | Alle Jobs inkl. Fortschritt & Restart-Recovery-Status | Paginierung |
| `POST /api/kronos/jobs/:id/pause` | Laufenden Job pausieren (Checkpoint sichern) | Status-Guard |
| `POST /api/kronos/jobs/:id/resume` | Pausierten Job ab Checkpoint fortsetzen | Idempotent |
| `POST /api/kronos/jobs/:id/cancel` | Job sicher abbrechen | Status-Guard |
| `POST /api/kronos/reference/import` | Echten TradingView CSV/JSON-Export importieren | Größenlimit + strenges Datum-/Zahlen-Parsing |
| `POST /api/kronos/parity/validate` | Trade-by-Trade-Parität + Divergence Report berechnen | Gibt exakt einen der 7 offiziellen Status zurück |
| `GET /api/kronos/runs/:id` | Reproduzierbares Run-Manifest & 15 Metriken | Hash-Integritätsinfo |
| `GET /api/kronos/runs/:id/chart-payload` | Marker, SL/TP/Trailing, Equity, Plots, Diff für LWC | Gecached nach Run-Hash |
| `POST /api/kronos/prompt` | NL-Auftrag über `omegaAgent.ts` -> `kronosNlPlanner.ts` delegieren | Durchläuft alle 7 Orchestrator-Nodes |
| `POST /api/kronos/paper/start` | Isolierte Paper-Session aus validiertem Run vorbereiten/starten | Blockiert bei fehlendem Parity-Gate ohne expliziten Override |
| `POST /api/kronos/learning/export-samples` | Optionaler OOS/Paper-Export an Closed-Loop Tensor | Default OFF, explizites Opt-In |

---

## 3. Persistenz-Layout (`data/kronos/`)

- `data/kronos/registry.json` — Strategien, Versionen, Source-Hashes
- `data/kronos/references/` — importierte TV-Referenz-Snapshots
- `data/kronos/runs/` — Run-Manifeste, Metriken, Trade-Listen (gecappte Ring-/Index-Verwaltung)
- `data/kronos/parity/` — Parity- & Divergence-Reports
- `data/kronos/jobs/` — Job-Zustände & Checkpoints (atomar via `.tmp` + `rename`)
- **Hinweis:** Bestehende Stores (`.omega_strategies_store.json`, `.omega_tensor_loop_store.json`, `data/prediction-30m-state.json`) bleiben unberührt!
