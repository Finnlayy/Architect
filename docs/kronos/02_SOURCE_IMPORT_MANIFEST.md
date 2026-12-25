# 02 — Source Import Manifest: Neo Fable Kronos (`Finnlayy`)

> **Zugriffsstatus:** `SOURCE_ACCESS_PENDING`  
> **Feststellung:** Am 2026-12-24 besteht aus dieser Container-Umgebung **kein** Zugriff auf GitHub-Repositories von `Finnlayy` (kein `.git`-Ordner, kein `git remote`, kein `gh` CLI, kein GitHub-Token, keine lokalen Kronos-Dateien).  
> **Regel:** Es wird **keine** Kronos-Implementierung erfunden oder simuliert. Dieser Bericht definiert das verbindliche Import- und Analyseprotokoll für `KRN-001`.

---

## 1. Status der externen Quelle

| Prüfpunkt | Ergebnis |
| :--- | :--- |
| GitHub-Zugriff im aktuellen Container | `NICHT VERFÜGBAR` |
| Lokales Neo-Fable-/Kronos-Verzeichnis | `NICHT VORHANDEN` |
| Git-Remote / Branch / Commit-SHA | `SOURCE_ACCESS_PENDING` |
| Bestehende Kronos-Referenzen in `src/` / `server.ts` | `0 Treffer` |
| Google Drive (`Kodex Übergabe`) aus diesem Container lesbar? | `NEIN` (Drive-Integration in `src/services/googleDrive.ts` läuft ausschließlich clientseitig im Browser nach Login) |

---

## 2. Verbindliches Import- & Analyseprotokoll nach dem Remix (`KRN-001`)

Sobald du nach dem Remix das Neo-Fable-Repository über GitHub importierst, als Ordner unter `vendor/neo-fable-kronos/` ablegst oder die Quelldateien direkt bereitstellst, führt der Agent **zwingend zuerst** folgende Schritte aus:

1. **Repository & Version einfrieren:**
   - Exakten Repository-Namen, Branch und `git rev-parse HEAD` Commit-SHA dokumentieren.
   - Lizenz-/Abhängigkeitsprüfung (`package.json`, `pyproject.toml` / `requirements.txt`).
2. **Pflichtlektüre im Quell-Repo:**
   - `AGENTS.md`, `CLAUDE.md`, `README.md` und alle Architektur-/Handover-Dateien.
3. **Identifikation aller Kronos-Artefakte:**
   - Agentenlogik & Systemprompts
   - Skills, Tools & ausführbare Workflows
   - Pine-Script-Parser / Konverter / Compiler / AST-Module
   - Execution Engine / TradingView-Broker-Emulator
   - TradingView-Automatisierung (z. B. Playwright, Webhook, CSV-Importer oder API-Bridge)
   - Backtest- & Optimierungsprozesse (Parameterextraktion, Walk-Forward, Ranking)
   - Bestehende Paritätstests & Golden-Reference-Strategien (inkl. zugehöriger TV-Referenz-CSVs!)
4. **Source-to-Target-Migrationsmatrix ausfüllen** (Tabelle unten).
5. **Entscheidung über Laufzeit-Sprache:**
   - Wenn Kronos deterministisch in **Python** (NumPy/Pandas) implementiert ist: gekapselter Subprozess-/Worker-Bridge (`python3` 3.11.2 ist im Container vorhanden!) statt fehleranfälliger Sofort-Umschreibung nach TypeScript.
   - Wenn Kronos in **TypeScript/JS** vorliegt: direkte modulare Übernahme nach `src/engine/` & `src/server/`.
   - **PyTorch / ML** nur übernehmen, wenn messbarer Mehrwert gegenüber rein deterministischer Ausführung nachgewiesen ist.

---

## 3. Benötigte Quelldateien (Übergabe-Checkliste für Finnlayy)

Bitte liefere für `KRN-001` (via GitHub-Import, ZIP oder Dateiupload):

- [ ] **Repo-Metadaten:** Repository-URL / Name, Branch, Commit-SHA.
- [ ] **Projektregeln:** `AGENTS.md`, `CLAUDE.md`, `README.md`.
- [ ] **Kronos-Agent:** Systemprompt, State-Graph/Loop, Tool-Schema, Skills.
- [ ] **Pine-Engine:** Alle Lexer-/Parser-/Transpiler-/Executor-Dateien für Pine v5/v6.
- [ ] **TradingView-Anbindung:** Automatisierungs-Skripte, Export-Parser, Credentials-Platzhalter (niemals echte Keys!).
- [ ] **Backtest & Optimizer:** Deterministische Runner, Parameter-Space-Parser, Scoring-/Ranking-Logik.
- [ ] **Paritätstests:** Mindestens 1–3 reale **Original-Pine-Strategien (`.pine`)** plus zugehörige **exakte TradingView Strategy-Tester-Exports (`.csv`)** und **OHLCV-Referenzdaten** (identisches Symbol, Exchange, Timeframe, Zeitzone).
- [ ] **Abhängigkeiten:** `requirements.txt` / `pyproject.toml` / `package.json` (inkl. exakter Versionen).

---

## 4. Source-to-Target-Migrationsmatrix (Vorlage — nach `KRN-001` ausfüllen)

| Kronos-Fähigkeit | Quellpfad (Neo Fable) | Zielpfad (OMEGA NIO) | Übernahme-Art | Status |
| :--- | :--- | :--- | :--- | :--- |
| Kronos Systemprompt & Agentenregeln | `TBD (SOURCE_ACCESS_PENDING)` | `src/server/kronosAgentAdapter.ts` | Adaption (Sub-Agent unter `omegaAgent.ts`) | `SOURCE_ACCESS_PENDING` |
| Pine v5/v6 Parser & AST | `TBD (SOURCE_ACCESS_PENDING)` | `src/server/pineAnalyzer.ts` | Direkt übernehmen / Python-Bridge | `SOURCE_ACCESS_PENDING` |
| Pine Execution Engine / Broker-Emulator | `TBD (SOURCE_ACCESS_PENDING)` | `src/engine/kronosStrategyRuntime.ts` | Direkt übernehmen (Zero Rewrite zuerst) | `SOURCE_ACCESS_PENDING` |
| TradingView-Referenz-Importer / Automation | `TBD (SOURCE_ACCESS_PENDING)` | `src/server/tvReferenceImporter.ts` | Adaption + Security-Check | `SOURCE_ACCESS_PENDING` |
| Parity-Validator & Diff-Reports | `TBD (SOURCE_ACCESS_PENDING)` | `src/server/executionParityEngine.ts` | Direkt übernehmen + 7 Status-Codes | `SOURCE_ACCESS_PENDING` |
| Backtest- & Optimierungs-Workflows | `TBD (SOURCE_ACCESS_PENDING)` | `src/engine/kronosOptimizerSuite.ts` + `src/server/kronosJobQueue.ts` | Merge mit `quantStrategyEngine.ts` | `SOURCE_ACCESS_PENDING` |
| Golden Test Corpus (`.pine` + TV `.csv`) | `TBD (SOURCE_ACCESS_PENDING)` | `tests/kronos-parity/` (read-only Fixtures) | Direkt übernehmen | `SOURCE_ACCESS_PENDING` |
