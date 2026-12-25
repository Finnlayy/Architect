# AGENTS.md — Projektanweisungen für OMEGA NIO

Dieses Projekt enthält die verbindliche Planungs- und Übergabedokumentation für die **Kronos Integration & Pine Script Execution Parity** (Neo Fable Kronos → OMEGA NIO — The Judge & The Swarm).

## Verbindlicher Einstieg vor Änderungen

Vor jeder Weiterentwicklung oder nach einem Remix zuerst diese Dokumente lesen:

- `docs/kronos/00_MASTER_IMPLEMENTATION_PLAN.md` — Gesamtplan, Abhängigkeitsgraph & Arbeitspakete (`KRN-001` bis `KRN-018`)
- `docs/kronos/01_CURRENT_ARCHITECTURE_AUDIT.md` — Evidenzbasierte IST-Analyse mit tatsächlichen Dateipfaden
- `docs/kronos/02_SOURCE_IMPORT_MANIFEST.md` — Neo-Fable-Kronos-Quellenstatus (`SOURCE_ACCESS_PENDING`) & Import-Protokoll
- `docs/kronos/06_EXECUTION_PARITY_SPEC.md` — Verbindliches TradingView-Paritäts-Gate (7 Status-Codes & Divergence Report)
- `docs/kronos/10_END_TO_END_ACCEPTANCE.md` — Verbindliche E2E-Abnahmekriterien (`TEST 01` bis `TEST 15`)
- `docs/kronos/13_REMIX_HANDOVER.md` — Kontextunabhängiges Handover inkl. Startprompt nach dem Remix
- `docs/kronos/14_OPEN_DEPENDENCIES.md` — Offene externe Abhängigkeiten & Blocker

## Unverhandelbare Projektregeln

1. **Keine erfundene Kronos-Implementierung:** Solange `02_SOURCE_IMPORT_MANIFEST.md` auf `SOURCE_ACCESS_PENDING` steht, hat die reale Analyse des Neo-Fable-Kronos-Quellcodes (`KRN-001`) Vorrang.
2. **Keine zweite Orchestrierung:** Kronos wird als Sub-Agent in `src/server/omegaAgent.ts` integriert.
3. **Fail-Closed & Zero Mock:** Keine synthetischen Referenzdaten, keine stillen Approximationen, kein automatisches Live Trading (`DANGEROUS_COMMANDS_34` bleibt zwingend aktiv).
4. **Abnahme-Gate:** Eine Fertigmeldung ist erst zulässig, wenn alle 15 realen Tests in `docs/kronos/10_END_TO_END_ACCEPTANCE.md` bestanden sind.
