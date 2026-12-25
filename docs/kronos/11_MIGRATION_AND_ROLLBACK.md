# 11 — Migration & Rollback Plan

> **Grundprinzip:** Inkrementelle Koexistenz ohne Risiko für das laufende OMEGA-NIO-Terminal. Keine bestehende Store-Datei, keine Chart-Komponente und keine aktive Paper-Session wird destruktiv überschrieben.

---

## 1. Feature Flags (Empfohlene Steuerung)

| Flag (`.env.example` / Server-Config) | Default vor Abnahme | Zweck |
| :--- | :---: | :--- |
| `KRONOS_AGENT_ENABLED` | `false` | Aktiviert Kronos-Tool-Bindings in `src/server/omegaAgent.ts` |
| `KRONOS_PYTHON_BRIDGE_ENABLED` | `false` | Aktiviert optionalen `python3`-Worker, falls Neo-Fable-Kronos in Python vorliegt |
| `KRONOS_ALLOW_UNVERIFIED_PAPER` | `false` | Verhindert Paper-Start ohne `PARITY_EXACT` / `PARITY_WITHIN_DECLARED_TOLERANCE` |
| `KRONOS_FEED_CLOSED_LOOP` | `false` | Hält Lernsystem-Rückkopplung (`kronosLearningBridge.ts`) strikt auf Opt-In |

---

## 2. Rückwärtskompatibilität bestehender Stores & Pfade

- `.omega_strategies_store.json` — **unverändert** (legacy `StrategyDefinition` bleibt lauffähig).
- `data/kronos/` — **neues isoliertes Verzeichnis** für Kronos-Strategien, Runs, Referenzen, Parity-Reports und Job-Checkpoints.
- `src/engine/quantStrategyEngine.ts` — bestehende Funktionen (`simulateStrategyDeterministic`, `auditPineScriptV6`, `runOptimizerBenchmarkSuite`) bleiben vollständig intakt; Kronos ruft sie wiederverwendend auf.
- `src/features/lwc-chart/LwcThreePaneTerminal.tsx` — Kronos-Overlay wird als eigener abschaltbarer Layer ergänzt (Object Tree).
- **Live Trading:** Keine Änderung an `DANGEROUS_COMMANDS_34` oder den manuellen Session-Auth-Schranken.

---

## 3. Phasenweises Rollback-Verfahren

| Phase | Rollback-Aktion | Auswirkung auf Bestand |
| :--- | :--- | :--- |
| Phase 0 (`KRN-001`) | `vendor/neo-fable-kronos/` entfernen | Keine |
| Phase 1 (`KRN-002`, `KRN-003`) | `src/shared/kronosContracts.ts`, `src/server/kronosStore.ts`, `data/kronos/` entfernen | Keine |
| Phase 2–3 (`KRN-004` bis `KRN-009`) | Kronos-API-Routen in `server.ts` deaktivieren | Keine (alter Backtester läuft weiter) |
| Phase 4 (`KRN-010` bis `KRN-012`) | `kronosJobQueue.ts` stoppen; offene Jobs als `CANCELLED` sichern | Keine (`/api/backtest/run` läuft weiter) |
| Phase 5 (`KRN-013`, `KRN-014`) | `KRONOS_AGENT_ENABLED=false` setzen | `omegaAgent.ts` nutzt exakt die bisherigen 6 Tools |
| Phase 6 (`KRN-015` bis `KRN-017`) | Kronos-Layer im Object Tree ausblenden, `KRONOS_FEED_CLOSED_LOOP=false` | Keine (Paper Books & Tensor-Store unberührt) |

---

## 4. Sicherungs-Checkpoint vor jeder Migrationsphase
Vor Phase 2 und Phase 6:
1. Snapshot von `.omega_strategies_store.json`, `.omega_tensor_loop_store.json`, `data/prediction-30m-state.json` anlegen (ohne Secrets!).
2. `npm run build` und `npm run lint` (`tsc --noEmit`) als grüne Basislinie verifizieren.
