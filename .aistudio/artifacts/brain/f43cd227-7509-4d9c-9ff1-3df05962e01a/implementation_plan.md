# Zwei-Layer Closed Loop mit 1D-Tensor & XGBoost-Veredelung

Eine selbstlernende Zwei-Layer Closed Loop ergänzt die 3-Bar-Ausbruchsprüfung für Live-Ansagen: Jede Ausbruchs-Meldung wird als strukturierter 1D-Feature-Tensor erfasst, über ein internes Gradient-Boosted-Tree-Modell (XGBoost-kompatible Logik) bewertet und laufend anhand der echten 3-Bar- und 15-Minuten-Marktergebnisse nachkalibriert — inklusive CSV/JSON-Export für externes Python-XGBoost.

## User Review & Critical Decisions

> [!IMPORTANT]
> Alle vier Kernentscheidungen wurden bereits bestätigt und sind fest im Entwurf verankert. Bei der Umsetzung wird zudem die bereits vorbereitete 3-Bar-Ausbruchsprüfung direkt als Layer 1 an die Closed Loop gekoppelt und gemeinsam verifiziert.

- **Bestätigter Wirkungsbereich:** Die Zwei-Layer Closed Loop steuert und filtert ausschließlich die **Live-Ansagen und die 3-Bar-Ausbruchsprüfung** (keine automatische Order-Ausführung im Terminal).
- **Bestätigtes XGBoost-Setup:** Ein **internes Gradient-Boosted-Tree-Modell** läuft direkt im App-Server ohne externes Python-Setup, ergänzt um **1-Klick-Export als CSV und JSON** für echtes Python-`xgboost`.
- **Bestätigtes Feedback-Label (Layer 2):** Das Modell lernt aus einem **kombinierten Echtzeit-Label** aus dem **3-Bar-Ergebnis (1–2 Min.)** und dem **15-Minuten-Folgeverlauf**.
- **Bestätigte Sichtbarkeit:** **Kompakte Live-Anzeige** im Stream- und Kommentator-Desk (nur für den Host) sowie ein **detaillierter eigener Tab** im Backtest-Studio mit Tensor-Merkmalen, Modell-Metriken, Export und Retrain-Steuerung.
- **Empfohlener Standard für Startphase (Cold Start):** Solange weniger als 15 gelabelte Live-Samples vorliegen, läuft das System im sicheren *Shadow-Scoring-Modus* (die 3-Bar-Regel filtert allein, der Modell-Score wird bereits berechnet und protokolliert, blockiert aber noch nichts willkürlich). Ab 15 abgeschlossenen Samples wird der lernende Schwellenwert automatisch scharfgeschaltet.

---

## 1. Overview & Core Concept

- **What It Does:** Jedes potenzielle Ausbruchssignal durchläuft eine **Zwei-Layer Closed Loop**:
  1. **Layer 1 (Fast Check — 3-Bar-Prüfung & Tensor-Scoring):** Hält die Ansage über 3 Bars (max. 30–60 s je Bar) zurück, bildet den 1D-Feature-Tensor des aktuellen Ausbruchsmoments und berechnet die geschätzte Erfolgswahrscheinlichkeit `p(Valid)`. Nur wenn **sowohl die 3-Bar-Prüfung als auch die Modell-Wahrscheinlichkeit** über der Schwelle liegen, geht die Meldung überhaupt ans Publikum.
  2. **Layer 2 (Slow Feedback — Echtzeit-Labeling & Nachlernen):** Verfolgt jedes geprüfte Signal (auch verworfene Fakeouts!) über den 3-Bar-Abschluss und weitere 15 Minuten, speichert das tatsächliche Marktergebnis im Trainingsdatensatz und verbessert die Entscheidungsbäume bei jedem Retraining oder automatisch nach neuen abgeschlossenen Stichproben.
- **Target Audience / Persona:** Stream-Host und Quant-Trader, der Fehlausbrüche („Fakeouts“) zuverlässig vor der Ausstrahlung herausfiltern und die Filterqualität messbar durch echte Marktdaten verbessern möchte.
- **Key Value:** Weniger Fehlansagen ans Publikum, nachvollziehbare Begründungen statt Black-Box und direkte Wiederverwendbarkeit der gesammelten 1D-Tensor-Daten in Python-XGBoost.

---

## 2. User Experience & Visual Design

- **Key User Flows:**
  1. **Im laufenden Stream (Host-Ansicht):** Sobald ein Ausbruch gemeldet wird, erscheint im internen Host-Desk ein kompakter Status (z. B. `SOL ↑ · 2/3 Bars · p=0.74 · 21s`). Das Publikum hört **nichts**, bis Bar 3/3 bestanden ist und der Tensor-Score die Freigabeschwelle erreicht.
  2. **Nach 3 Bars & nach 15 Minuten:** Layer 2 ergänzt das Sample automatisch um den realen Preisverlauf (`3-Bar Hold` + `15m Continuation`) und aktualisiert Zähler sowie Live-Trefferquote ohne Seiten-Neuladen.
  3. **Im Backtest-Studio (eigener Tab „Tensor-Loop“):** Der Nutzer sieht KPI-Karten (Samples, Genauigkeit, Brier-Score, Schwellenwert, Fakeout-Ersparnis), die Gewichtung der wichtigsten 1D-Tensor-Features als horizontale Balken, eine filterbare Sample-Tabelle (Freigegeben / Verworfen / Offen), einen **Schwelle-Regler**, einen **Sofort-Retrain-Button** sowie **CSV- & JSON-Export** für Python-XGBoost.
- **Visual Identity & Theme:**
  - *Aesthetic Direction:* Vollständig eingebettet in das bestehende dunkle Terminal-Design und die **Live-Theme-Engine** (*Quant Cyber*, *Obsidian Arcane*, *Midnight Violet*, *Warm Grimoire*) — keinerlei hartcodierte Sonderfarben.
  - *Color Palette & Mood:* Verwendet ausschließlich die aktiven Theme-Tokens (`--om-bg-canvas`, `--om-bg-panel`, `--om-bg-elevated`, `--om-border`, `--om-text-primary`, `--om-text-muted`, `--om-accent-primary`, `--om-accent-bull`, `--om-accent-bear`, `--om-accent-gold`).
  - *Typography & Hierarchy:* Klare Überschriften im aktiven Display-Stil; sämtliche Wahrscheinlichkeiten, Tensor-Werte, Prozente, Countdowns und Fehlermetriken strikt in `JetBrains Mono` mit `tabular-nums`.
  - *Component Styling & Layout:* Flache, kantige Terminal-Karten mit 1px-Rahmen ohne dekorative Unruhe. Im Host-Desk maximal 2–3 Zeilen kompakt; im Backtest-Studio strukturierter Tab mit KPI-Reihe oben, Modell- & Feature-Bereich mittig und Live-Sample-Log unten.
- **Interactive Feedback & Motion:** Ruhige Zustandswechsel beim Umschalten des Filter-Schalters, klare Fortschritts-/Training-Anzeige während eines Retrains, leere Zustände mit verständlichem Hinweis (*„Sammelt erste Samples – ab 15 gelabelten Checks aktiv“*) sowie direkte Erfolgs-/Fehlerhinweise beim Export und Nachtraining.

---

## 3. Key Product Decisions & Trade-Offs

- **Entscheidung 1: Echtes Gradient-Boosted-Decision-Tree-Modell im Node-Server statt externer Python-Pflicht**
  - *Chosen Approach:* Kompaktes, deterministisches binäres Log-Loss-Gradient-Boosting (flache Regressionsbäume mit L2-Regularisierung, Subsampling/Feature-Importance und Sigmoid-Kalibrierung) direkt im App-Server.
  - *Why:* Funktioniert sofort im laufenden Container ohne Python-Umgebung, GPU oder externe Abhängigkeiten und liefert echte kalibrierte Wahrscheinlichkeiten `0.00–1.00` sowie Gain-basierte Feature-Wichtigkeit.
  - *Alternatives Considered:* Reine Heuristik (lernt nicht wirklich dazu) oder verpflichtender Python-Microservice (erhöht Betriebsaufwand und Ausfallrisiken im Preview-Container). Der **CSV/JSON-Export** schließt die Brücke zu vollwertigem Python-`xgboost`.
- **Entscheidung 2: Server-seitige JSON-Persistenz mit atomarem Schreibvorgang**
  - *Chosen Approach:* Speicherung von Modellgewichten, Konfiguration, Sample-Ringpuffer (max. 1.000 gelabelte Samples) und Trainingshistorie auf dem App-Server nach demselben Muster wie der bestehende Multi-Agent-Store.
  - *Why:* Kein zusätzliches Datenbank-Setup nötig, überlebt Browser-Reloads und Server-Neustarts, hält alle Daten konsistent an einer Stelle für Stream-Desk und Backtest-Studio.
- **Entscheidung 3: Kombiniertes 2-Stufen-Label (3 Bars + 15 Min.)**
  - *Chosen Approach:* Jedes Sample erhält zunächst einen schnellen Vorab-Status nach Bar 3 (`bar3Outcome`) und nach 15 Minuten das finale Qualitäts-Label (`finalLabel`: `1`, wenn Ausbruch über 3 Bars gehalten **und** im 15-Min-Fenster nicht stark abgebrochen/umgekehrt ist; sonst `0`).
  - *Why:* Verhindert, dass kurzfristig hochgespielte Fehlausbrüche fälschlich als „gut“ gelernt werden, liefert aber trotzdem sofortiges Feedback nach 1–2 Minuten für den Host.
- **Entscheidung 4: Shadow-Mode beim Kaltstart**
  - *Chosen Approach:* Unter 15 final gelabelten Samples protokolliert und bewertet das Modell bereits im Hintergrund, überlässt die Blockade aber allein der harten 3-Bar-Regel.
  - *Why:* Verhindert unzuverlässiges Blocking durch ein untertrainiertes Modell, bis ausreichend reale Marktdaten vorliegen.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System-Architektur & Datenfluss

```text
┌──────────────────────────────────────────────────────────────────────┐
│                   Live-Feed & Ausbruchs-Ereignisse                   │
│       (Closed-Candle Breakouts · Screener · Pionex · Chronicle)      │
└───────────────────────────────┬──────────────────────────────────────┘
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│        LAYER 1 — Fast Closed Loop (Kommentator / Host-Desk)          │
│                                                                      │
│  ┌──────────────────────┐      ┌──────────────────────────────────┐  │
│  │  3-Bar-Ausbruchs-    │ ───▶ │   1D-Feature-Tensor (14 Werte)   │  │
│  │  Puffer (30–60s/Bar) │      │   RVOL · 5m/24h · Anker-Abstand  │  │
│  └──────────┬───────────┘      │   Step-Momentum · Quelle · Zeit  │  │
│             │                  └────────────────┬─────────────────┘  │
│             │ (Bar 3/3 valide)                  │ Score p(Valid)     │
│             ▼                                   ▼                    │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │         Freigabe-Gate: 3/3 Bars AND p(Valid) >= Schwelle       │  │
│  └──────────────┬─────────────────────────────────┬───────────────┘  │
│                 │ JA                              │ NEIN (stumm)     │
│                 ▼                                 ▼                  │
│        Publikums-Ansage               Verworfen & protokolliert      │
└─────────────────┬─────────────────────────────────┬──────────────────┘
                  │                                 │
                  └────────────────┬────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│       LAYER 2 — Slow Feedback & XGBoost-Trainer (App-Server)         │
│                                                                      │
│  ┌──────────────────────────┐    ┌────────────────────────────────┐  │
│  │  Label-Tracker           │    │  Interner Gradient-Boost-      │  │
│  │  • Bar-3-Ergebnis (1-2m) │ ─▶ │  Trainer (Log-Loss + L2)       │  │
│  │  • 15m-Verlauf-Label     │    │  • Train / Val Split (80/20)   │  │
│  └──────────────┬───────────┘    │  • Accuracy, Brier, AUC-Proxy  │  │
│                 │                │  • Feature-Importance (Gain)   │  │
│                 ▼                └────────────────┬───────────────┘  │
│  ┌──────────────────────────┐                     │ neue Modell-     │
│  │  Persistenter Ringpuffer │ ────────────────────┘ gewichte         │
│  │  (max. 1.000 Samples)    │ ───▶ CSV- & JSON-Export (Python XGB)   │
│  └──────────────────────────┘                                        │
└──────────────────────────────────┬───────────────────────────────────┘
                                   ▼
┌──────────────────────────────────────────────────────────────────────┐
│                       Benutzeroberfläche (UI)                        │
│  • Host-Desk & Stream-Panel: Kompakter 3-Bar- & p(Valid)-Badge       │
│  • Backtest-Studio Tab „Tensor-Loop“: Metriken, Feature-Balken,      │
│    Schwelle, Retrain-Button, Sample-Log, CSV/JSON-Export             │
└──────────────────────────────────────────────────────────────────────┘
```

### 1D-Feature-Tensor (14 normierte Merkmale)

Jede gepufferte Ausbruchsmeldung wird exakt beim Erreichen von Bar 1–3 in einen festen, numerischen 1D-Vektor überführt (ohne NaN/Infinity, exportierbar 1:1 als XGBoost-Matrix `X`):

| Index | Feature-Name | Bedeutung |
|---:|---|---|
| 0 | `dir_sign` | Ausbruchsrichtung (`+1` Aufwärts, `-1` Abwärts) |
| 1 | `move_bar3_pct` | Prozentualer Abstand zum Ausbruchsanker nach Bar 3 |
| 2 | `move_bar2_pct` | Abstand zum Anker nach Bar 2 |
| 3 | `step_bar3_pct` | Impuls des letzten Prüfbars (Bar 2 → Bar 3) |
| 4 | `max_favorable_pct` | Bester Zwischenstand in Ausbruchsrichtung |
| 5 | `max_adverse_pct` | Stärkster Rücksetzer gegen den Ausbruch |
| 6 | `pullback_ratio` | Verhältnis Rücksetzer zu maximalem Gewinnweg |
| 7 | `rvol_norm` | Relatives Volumen (RVOL, begrenzt auf `0..10`) |
| 8 | `change_5m_pct` | Kurzfristiger 5-Minuten-Impuls in Ausbruchsrichtung |
| 9 | `change_24h_aligned_pct` | 24h-Trend in Richtung des Ausbruchs (Gegenwind = negativ) |
| 10 | `elapsed_confirm_sec` | Dauer bis zur 3-Bar-Bestätigung (Sekunden) |
| 11 | `is_closed_candle` | Echte geschlossene Chart-Kerze (`1`) vs. Ticker-Check (`0`) |
| 12 | `source_tier` | Quellenklasse (`1.0` Chart/Pionex, `0.7` Screener, `0.4` News/DEX) |
| 13 | `hour_sin_cos_phase` | Tageszeit-/Liquiditätsphase (normiert `0..1`) |

### Data Model & State

- **TensorSampleRecord:** Eindeutige ID, Symbol, Richtung, Zeitstempel, `features[14]`, `bar3Outcome` (`VALID` | `INVALIDATED`), `bar3MovePct`, `outcome15mPct`, `finalLabel` (`0` | `1` | `null`), `modelScoreAtDecision`, `decision` (`RELEASED` | `BLOCKED_BAR3` | `BLOCKED_MODEL` | `SHADOW_PASSED`), `sourceLabel`.
- **GradientBoostModelArtifact:** Baum-Anzahl, Lernrate, max. Tiefe (2–3), Basis-Logit, Baum-Array (Split-Feature, Schwelle, Blattwerte), Trainings- & Validierungsmetriken (Samples, Accuracy, Brier-Score, ROC-AUC-Proxy, Fakeout-Blockrate), `featureImportance[14]`, `trainedAt`, `version`.
- **TensorLoopConfig:** `enabled` (Default `true`), `minProbabilityThreshold` (Default `0.58`), `autoRetrainEveryNSamples` (Default `10`), `minSamplesToEnforce` (Default `15`), `maxDepth` (2–3), `numTrees` (8–40), `learningRate` (0.05–0.25).

### Interactive Component & State Mapping

- **Layer-1-Scoring beim Bar-Check:** Sobald ein gepuffertes Signal Bar 3/3 erreicht (oder früher invalidiert wird), sendet der Kommentator-Dienst den vollständigen 1D-Tensor an den Server-Endpunkt, erhält `p(Valid)`, `decision` (`RELEASED` / `BLOCKED_MODEL` / `SHADOW_PASSED`) und `modelVersion` zurück und schaltet erst danach (bei Freigabe) die Publikums-Ansage frei.
- **Layer-2-Outcome-Update:** Nach 15 Minuten meldet die Live-Überwachung den tatsächlichen Marktverlauf nach (sowohl für gesendete als auch für verworfene Signale, sodass kein Selektionsbias entsteht). Bei Erreichen von `autoRetrainEveryNSamples` neuen Labels trainiert der Server automatisch im Hintergrund nach und erhöht die Modell-Version.
- **Host-Desk & Stream-Kontrollpanel:** Zeigt den kompakten `3-Bar-Check`-Zustand inklusive Live-Score `p=0.xx` und aktuellem Modus (*Shadow* / *Aktiv*) — strikt nur im Host-Bereich, niemals im Publikums-Overlay.
- **Backtest-Studio Tab „Tensor-Loop“:**
  - *Schwelle-Regler & Auto-Retrain-Schalter:* Speichern Änderungen direkt im Server-Store mit sofortiger Rückmeldung.
  - *Sofort-Retrain-Button:* Startet ein manuelles Training auf allen final gelabelten Samples, aktualisiert Feature-Balken und Validierungsmetriken.
  - *CSV- & JSON-Export:* Lädt den gesamten 1D-Tensor-Datensatz als direkt in Python `xgboost.DMatrix` / `pandas.read_csv` einlesbare Datei herunter (inkl. Spaltennamen, `bar3_outcome`, `outcome_15m_pct`, `final_label`).
  - *Sample-Protokoll:* Filterchips (*Alle*, *Freigegeben*, *Blockiert*, *Offen*) zeigen Ursache, Score und 15m-Ergebnis je Signal.
- **Fehler- & Kaltstart-Absicherung:** Falls der Server kurz nicht erreichbar ist, fällt Layer 1 sicher auf die reine 3-Bar-Prüfung zurück (keine blockierten oder abgestürzten Ansagen). Eingabeparameter werden serverseitig strikt validiert und begrenzt (keine `NaN`/`Infinity`-Werte in Tensoren).

### Server-Schnittstellen (Übersicht)

| Methode & Pfad | Zweck |
|---|---|
| `GET /api/tensor-loop/state` | Liefert Konfiguration, aktives Modell, Metriken, Feature-Importance und aktuelle Samples |
| `POST /api/tensor-loop/config` | Aktualisiert Schwelle, Aktiv-Schalter, Auto-Retrain-Intervall und Modell-Hyperparameter |
| `POST /api/tensor-loop/score` | Bewertet einen 1D-Tensor in Layer 1, speichert das Sample und entscheidet Freigabe |
| `POST /api/tensor-loop/outcome` | Trägt das 15-Minuten-Marktergebnis in Layer 2 nach und triggert optional Auto-Retrain |
| `POST /api/tensor-loop/retrain` | Führt ein sofortiges Gradient-Boost-Retraining mit 80/20-Validierung aus |
| `GET /api/tensor-loop/export?format=csv\|json` | Exportiert alle Tensor-Samples für externes Python-`xgboost` |
