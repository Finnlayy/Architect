# 12 — Implementation Kanban

> **Stand:** 2026-12-24 (Planungsphase abgeschlossen — noch keine Produktiv-Änderungen durchgeführt)

---

## BLOCKED (Wartet auf externe Quelle)
- [ ] **`KRN-001`** *(P0)* — Externe Quellenanalyse Neo Fable Kronos (`Finnlayy`) — **Blocker:** `SOURCE_ACCESS_PENDING` (kein GitHub-Zugriff im Container)
- [ ] **`KRN-007` (TV-Referenzdaten)** *(P0)* — Echte TradingView Strategy-Tester-CSV + identische OHLCV-Fixtures für Golden-Parity-Test

## READY (Direkt nach Remix / `KRN-001` startbar)
- [ ] **`KRN-002`** *(P0)* — Einheitliche Verträge (`src/shared/kronosContracts.ts`)
- [ ] **`KRN-003`** *(P0)* — Atomarer Persistenz-Store (`src/server/kronosStore.ts` → `data/kronos/`)

## BACKLOG (Abhängig von KRN-001..003)
- [ ] **`KRN-004`** *(P0)* — Original Pine Script v5/v6 Importer & AST-Analyzer
- [ ] **`KRN-005`** *(P0)* — Compatibility Matrix Validator & Blocking-Gate
- [ ] **`KRN-006`** *(P0)* — Gemeinsame deterministische Strategy Runtime
- [ ] **`KRN-007`** *(P0)* — TradingView Reference Importer
- [ ] **`KRN-008`** *(P0)* — Trade-by-Trade Execution Parity Engine (7 Status-Codes)
- [ ] **`KRN-009`** *(P1)* — Automatischer Divergence Report & Erstabweichungs-Trace
- [ ] **`KRN-010`** *(P0)* — Persistente Job Queue (Pause/Resume/Cancel/Checkpoints/Restart)
- [ ] **`KRN-011`** *(P1)* — Optimierungs-Suite (+Grid/Random/Greedy/Sensitivity, >= 200 Evals)
- [ ] **`KRN-012`** *(P1)* — Walk-Forward (Embargo), Monte Carlo & Cross-Symbol/TF Robustness
- [ ] **`KRN-013`** *(P0)* — Kronos Sub-Agent Adapter in `src/server/omegaAgent.ts`
- [ ] **`KRN-014`** *(P1)* — NL-Workflow-Orchestrator (`POST /api/kronos/prompt`)
- [ ] **`KRN-015`** *(P1)* — Native Chart-Integration (`LwcThreePaneTerminal` + Diff/Replay)
- [ ] **`KRN-016`** *(P1)* — Paper-Trading-Brücke (Shared Runtime → `redisPaperLake.ts`)
- [ ] **`KRN-017`** *(P2)* — Kontrollierte Lernsystem-Anbindung (Default OFF)

## RELEASE GATE (Verhindert Fertigmeldung bis 15/15 PASS)
- [ ] **`KRN-018`** *(P0)* — End-to-End-Abnahme `TEST 01` – `TEST 15` mit echten Nachweisen

## DONE (Vor dem Remix)
- [x] **IST-Analyse** des gesamten OMEGA-NIO-Codebestands (`01_CURRENT_ARCHITECTURE_AUDIT.md`)
- [x] **GitHub-/Kronos-Zugriffsprüfung** ehrlich als `SOURCE_ACCESS_PENDING` dokumentiert (`02_SOURCE_IMPORT_MANIFEST.md`)
- [x] **Alle 15 Planungsdokumente** unter `docs/kronos/` erstellt + `AGENTS.md`-Verweis angelegt
