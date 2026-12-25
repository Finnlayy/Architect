# Ausbauplan: Eigenständiges Backtest-Studio & 5-Algo-Optimizer-Fenster

Dieser Plan verwandelt die Backtest- und Strategie-Logik der App in zwei sauber getrennte, produktionsreife Vollbild-Arbeitsbereiche: ein dediziertes **Backtest- & Strategie-Studio** (inklusive des bisherigen linken „Strategie & Setup“-Bereichs) sowie ein eigenes **Optimizer- & Benchmark-Fenster** mit fünf Optimierungsalgorithmen, Walk-Forward-Validierung und Echtzeit-Visualisierungen auf Basis echter Exchange-Daten.

---

## User Review & Kernentscheidungen

> [!IMPORTANT]
> **Bestätigte Workspace-Trennung (aus deiner Rückmeldung):**
> 1. **Backtest- & Strategie-Studio als eigenes Fenster:** Alle Strategie-, Vorlagen-, Risiko-, Indikator- und Setup-Regler wandern aus der linken Seitenleiste direkt in das separate Backtest-Fenster (wie bei der Vollbild-Livestream-Ansicht). Das Haupt-Terminal konzentriert sich dadurch komplett auf Live-Daten, Screener, Order-Ausführung und den Voice Desk.
> 2. **Optimizer & Benchmark-Visualisierung als eigenes Fenster:** Die 5 Optimierungsalgorithmen (ESG, GA, SA, PSO, BO), die Walk-Forward-Validierung und die Benchmark-Charts bekommen ein eigenes separates Vollbild-Fenster, von dem aus gefundene Gewinner-Parameter per Ein-Klick direkt in die aktive Strategie, das Backtest-Studio und den Pine-Script-v6-Export übernommen werden.

> [!NOTE]
> **Empfohlene Standard-Entscheidungen (bereit für Freigabe):**
> - **Echte Marktdaten & SL-zuerst-Realismus:** Optimierung und Backtests laufen ausschließlich auf real abgerufenen Exchange-Kerzen (Kraken, Pionex, Binance, Alpha Vantage, optional CSV-Import) mit konservativer Intrabar-Regel (bei Gleichzeitigkeit greift zuerst der Stop-Loss, niemals geschönte Gewinner).
> - **Sicherheit für API-Schlüssel:** Keys aus externen Konfigurationsnotizen werden niemals im Frontend-Code gespeichert; optionale Zusatzdaten (z. B. Alpha Vantage / Exchange-Feeds / Gemini-Analyse) laufen strikt über geschützte Server-Endpunkte mit Umgebungsvariablen.

---

## 1. Überblick & Kernkonzept

- **Was das Upgrade leistet:**
  1. **Eigenes Backtest- & Strategie-Studio:** Ein vollständiger Quantitative-Arbeitsbereich mit links angedocktem **Strategie- & Setup-Konfigurator**, vordefinierten Elite-Strategien (inklusive der neuen **KNN SuperTrend + Adaptive RSI + 5-Bar Williams Fractal + ATR-Regime-Filter**-Architektur sowie Vorlagen für Session-Liquidity- und Scoring-Breakouts), interaktivem Equity-/Trade-Chart, **Profit Efficiency Ratio (PER)**, **10.000x Monte-Carlo-Stresstest** (95.-Perzentil-Max-Drawdown) und **Zero-Repainting Pine-Script-v6-Prüfung**.
  2. **Eigenes Optimizer- & Benchmark-Fenster:** Ein separater Benchmark-Laborbereich, der fünf Optimierungsverfahren (**ESG**, **GA**, **SA**, **PSO**, **BO**) sowie rollierende **Walk-Forward Out-of-Sample-Tests** direkt im Browser-Worker gegen echte historische Kerzen rechnet und in sechs synchronisierten Diagnose-Panels visualisiert.
  3. **Nahtlose Brücke zu Live, Prop-Firm & KI-Analyse:** Gewinner-Parameter lassen sich direkt in die Strategie, die Prop-Firm-Arena (50-USDT-Drawdown-Guard / Anti-Martingale-Sizing) und die Pine-Script-v6-Datei übernehmen; optional bewertet ein serverseitiger KI-Coach die Walk-Forward-Robustheit und warnt vor Overfitting.

- **Für wen & Nutzen:**
  Für aktives Strategie-Engineering und reale Vorbereitung von Perpetual- und Aktien-Setups (z. B. ETH, XRP, SIREN, NQ). Statt ungenutzter Parameter-Listen und verstreuter Tabs entsteht ein klar getrennter Workflow: **Entwickeln & Prüfen (Backtest-Studio) → Optimieren & Stress-Testen (Optimizer-Fenster) → Live überwachen (Terminal & Voice Desk)**.

---

## 2. Nutzerführung & Visuelles Design

### Zentrale Workflows (von Start bis Ergebnis)

1. **Workspace-Umschaltung im oberen Header:**
   - Ein kompakter, einzeiliger Arbeitsbereichs-Umschalter bietet direkten Zugriff auf **Terminal**, **Backtest-Studio**, **Optimizer-Lab** und **Livestream / Prop-Firm**. Alternativ öffnen dedizierte Aktionsbuttons („Backtest Studio öffnen“ / „Optimizer & Benchmark öffnen“) die jeweiligen Vollbild-Fenster mit nahtlosem Rücksprung.
2. **Ablauf im Backtest-Studio (Separates Fenster):**
   - **Linke Studio-Spalte (Strategie & Setup):** Enthält Vorlagen-Verwaltung (inkl. *KNN SuperTrend Fractal AI*, *Intra-Session Liquidity Breakout*, *Neural Scoring Trend*), Asset/Timeframe-Auswahl (inkl. CSV-Import), Kapital-/Hebel-/Anti-Martingale-Risiko-Regler, ATR-Stop/2R-Partial-TP/Unidirectional-Trailing sowie den strengen **SL-zuerst-Schalter**.
   - **Hauptbereich Rechts:** Oben kompakte Real-Metrik-Leiste (Net Profit, Sharpe, Sortino, Profit Efficiency Ratio, 95.-Perzentil Monte-Carlo-Drawdown, Max Concurrent Slots); darunter das interaktive Kerzen-/Trade-Overlay mit Equity- & Shadow-Kurve; unten Register für Trade-Liste, Monte-Carlo-Verteilung und **Pine Script v6 Editor + Auto-Audit-Checkliste** (`//@version=6`, `barstate.isconfirmed`, `lookahead_off`, kein `when=`).
3. **Ablauf im Optimizer- & Benchmark-Fenster (Separates Fenster):**
   - **Kopfzeile & Steuerung:** Auswahl von Strategie, Symbol, Timeframe, Suchraum-Grenzen (SL ATR, TP ATR, Min Confidence, Vol-Multiplikator, RSI-Schwelle, Min ATR %) und Evaluierungs-Budget (z. B. 500–2000 Läufe). Ein-Klick auf **„Benchmark & Walk-Forward starten“** startet den asynchronen Rechen-Worker mit Abbrechen-Option und Live-Fortschritt ohne Einfrieren der Oberfläche.
   - **6-Panel Benchmark-Raster (inspiriert von der Benchmark-Visualisierung):**
     - *Panel 1 (Oben links, breit):* **Konvergenz-Kurven** — Monotone Sharpe/PER-Steigerung je Evaluierung für ESG (Cyan), GA (Smaragd), SA (Amber), PSO (Orange) und BO (Violett).
     - *Panel 2 (Oben rechts):* **Effizienz-Scatter** — Bester Sharpe vs. benötigte Rechenzeit in Sekunden.
     - *Panel 3 (Mitte links, breit):* **Walk-Forward-Validierung** — Train vs. Out-of-Sample (OOS) Sharpe über 5–6 rollierende Zeitfenster inklusive Overfitting-Delta.
     - *Panel 4 (Mitte rechts):* **Selbstoptimierungs-Architektur & Pipeline-Fluss** — Klare Systemdarstellung (Live-Strategie → Manager → 5-Algo-Optimizer → Virtual Backtester → Fitness → Gewinner-Set) mit aktuellem Evaluierungsstatus.
     - *Panel 5 (Unten links, breit):* **SL × TP ATR-Sensitivitäts-Heatmap** — Interaktive Farbmatrix von Crimson bis Smaragd mit markiertem Optimum-Stern und Hover-Werten; Klick auf eine Zelle prüft exakt dieses SL/TP-Paar.
     - *Panel 6 (Unten rechts):* **Algorithmen-Vergleichstabelle & Übernahme** — Sortierte Rangliste nach OOS-Sharpe, PER und Stabilität mit direktem **„Gewinner-Parameter übernehmen“**-Button.

### Visuelle Identität & Design-Regeln

- **Ästhetik & Farbpalette:** Einheitliches quantitatives Dark-Slate-System passend zum Terminal (`#07090E` Grundfläche, `#0C1017` Strukturebenen, `#1B2230` 1px-Haarlinien, maximal eine Tiefenebene ohne verschachtelte Karten). Semantische Farben ausschließlich datengebunden: Smaragd (`#089981`) für Gewinne/Treffer, Crimson (`#F23645`) für Drawdown/SL/Verluste, Cyan (`#00E5FF`) und Amber (`#F59E0B`) für aktive Läufe und Hinweise.
- **Typografie & Zero-Pill-Disziplin:** Klare Überschriften ohne Code-Kommentar-Präfixe (`//`) oder erfundene Fake-Scores; alle Kurs-, Prozent-, Sharpe-, PER- und Laufzeitdaten strikt in Monospace mit `tabular-nums`, Metadaten als ungerahmter Fließtext mit `·`-Trennern statt Kapsel-Badges; einzeilige Buttons ohne Zeilenumbruch.
- **Vollständige Zustände:** Klare Leer-Zustände vor dem ersten Lauf, deterministische Fortschrittsanzeige pro Algorithmus während der Berechnung und explizite Fehlerhinweise, falls zu wenige historische Kerzen oder zu wenige Trades (< 5) für einen Walk-Forward-Fensterabschnitt vorliegen.

---

## 3. Wichtige Produktentscheidungen & Abwägungen

- **Entscheidung 1: Client-seitige Web-Worker-Berechnung vs. blockierender Haupt-Thread oder reiner Server-Lauf**
  - *Gewählter Ansatz:* Die rechenintensiven 5-Algorithmus-Schleifen (ESG, GA, SA, PSO, BO) sowie 10.000 Monte-Carlo-Permutationen und KNN-Distanzen laufen in einem dedizierten **Browser-Web-Worker** auf exakt demselben deterministischen Regelwerk wie der Server-Backtester; die echten historischen OHLCV-Kerzen kommen einmalig vom Server-Provider-Kaskaden-Endpunkt (oder via CSV-Upload).
  - *Warum:* Garantiert 60-FPS-Bedienbarkeit (keine ruckelnden Slider oder eingefrorenen Charts beim Rechnen von 1.500+ Evaluierungen), verhindert Server-Timeouts und lässt sich jederzeit abbrechen.
  - *Verworfene Alternative:* `requestAnimationFrame`-Loops auf dem Haupt-Thread (blockiert weiterhin bei CPU-intensiven Matrix-Schleifen) oder synchrone HTTP-Requests pro Lauf.

- **Entscheidung 2: Konservativer OHLCV-Realismus statt geschönter Backtests**
  - *Gewählter Ansatz:* Treffen innerhalb derselben Kerze sowohl Stop-Loss als auch Take-Profit zu, greift im Standardmodus immer zuerst der Stop-Loss; 5-Bar-Williams-Fraktale bestätigen sich strikt erst nach 2 rechten Folge-Kerzen (keine Vorausschau); der ATR-Perzentil-Filter unterdrückt Signale in richtungslosen Seitwärtsphasen (30.–70. Perzentil).
  - *Warum:* Verhindert trügerische Über-Optimierung und sorgt dafür, dass optimierte Parameter im Paper-Book, in der Prop-Firm-Arena und als Pine-Script-v6-Export belastbar bleiben.
  - *Verworfene Alternative:* Optimistische TP-zuerst-Annahme oder ungefiltertes Reagieren auf offene Echtzeit-Ticks im Backtest.

- **Entscheidung 3: Bereinigung des Haupt-Terminals („Strategie & Setup“ ins Backtest-Studio)**
  - *Gewählter Ansatz:* Im Live-Terminal bleibt links der Fokus auf dem 7-Quellen-Screener, dem Live Voice Desk und aktiven Signalen; der komplette **Strategie & Setup**-Konfigurator (Vorlagen, Parameter, Kapital/Hebel, Start-Button) zieht in das separate **Backtest-Studio** um (mit kompakter Status-Verknüpfung im Terminal, falls ein Paper-Buch verknüpft ist).
  - *Warum:* Entlastet die überfüllte Hauptansicht spürbar und gibt Strategie-Entwicklung, Chart-Inspektion und Benchmark-Analyse jeweils den vollen Bildschirm.

- **Entscheidung 4: Serverseitige KI-Auswertung & sichere Schlüsselverwaltung**
  - *Gewählter Ansatz:* Ein optionaler KI-Review-Button im Optimizer-Lab schickt Train/OOS-Kennzahlen, Overfitting-Delta und Parameter-Sensitivität an eine geschützte Server-Route (`gemini-4-hydrogen` / `gemini-4-neon` über `@google/genai`), die daraus konkrete Überanpassungs-Warnungen und robuste Parameter-Empfehlungen formuliert; externe Marktdaten-Keys bleiben strikt in serverseitigen Umgebungsvariablen.
  - *Warum:* Nutzt echte KI-Synthese als zweiten Blick auf Walk-Forward-Ergebnisse, ohne jemals Schlüssel im Client-Bundle preiszugeben.

---

## 4. Technische Architektur & Datenstrategie *(Technische Referenz)*

### Systemarchitektur & Datenfluss

```
┌───────────────────────────────────────────────────────────────────────────┐
│ HAUPT-APP (Header-Umschalter: Terminal │ Backtest-Studio │ Optimizer-Lab) │
└───────┬──────────────────────────┬───────────────────────────┬────────────┘
        │                          │                           │
        ▼                          ▼                           ▼
┌───────────────┐      ┌────────────────────────┐   ┌───────────────────────┐
│ Live-Terminal │      │ Backtest-Studio        │   │ Optimizer- &          │
│ (Screener,    │      │ (Separates Fenster)    │   │ Benchmark-Lab         │
│  Chart,       │      │ ┌────────────────────┐ │   │ (Separates Fenster)   │
│  Voice Desk,  │      │ │ Strategie & Setup  │ │   │ ┌───────────────────┐ │
│  Paper/Live)  │      │ │ (Presets: KNN/RSI/ │ │   │ │ Parameter-Raum &  │ │
└───────┬───────┘      │ │  Fractal, Risiko)  │ │   │ │ Budget-Steuerung  │ │
        │              │ └─────────┬──────────┘ │   │ └─────────┬─────────┘ │
        │              │           ▼            │   │           ▼           │
        │              │ ┌────────────────────┐ │   │ ┌───────────────────┐ │
        │              │ │ Chart + Trade-Log  │ │   │ │ Web-Worker Engine │ │
        │              │ │ + Monte-Carlo 10k  │ │   │ │ ESG / GA / SA /   │ │
        │              │ │ + Pine v6 Auditor  │ │   │ │ PSO / BO + OOS WF │ │
        │              │ └────────────────────┘ │   │ └─────────┬─────────┘ │
        │              └───────────┬────────────┘   │           ▼           │
        │                          │                │ ┌───────────────────┐ │
        │                          │                │ │ 6 Benchmark-Panels│ │
        │                          │                │ │ (Konvergenz, OOS, │ │
        │                          │                │ │  Heatmap, Tabelle)│ │
        │                          │                │ └─────────┬─────────┘ │
        │                          └────────┬───────┴───────────┘           │
        │                                   │ 1-Klick Gewinner-Übernahme    │
        ▼                                   ▼                               ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ SERVER-API (/api/*)                                                       │
│ • Echte OHLCV-Kaskade (Kraken, Pionex, Binance, Alpha Vantage, CSV-Parse) │
│ • Persistenter Strategie- & Benchmark-Speicher                            │
│ • Serverseitiger Pine-v6-Generator & Gemini-Walk-Forward-Audit            │
└───────────────────────────────────────────────────────────────────────────┘
```

### Datenmodell & Zustandshaltung

- **Erweiterte Strategie-Parameter (`StrategyDefinition`):** Ergänzung der bisherigen Felder um dedizierte Parameter für den **KNN-SuperTrend-Fractal-Core** (`knnLookback`, `knnK`, `rsiFastPeriod`, `atrPercentileLow`, `atrPercentileHigh`, `fractalLeftRightBars`, `partialTp1RatioR`, `trailingAtrMult`, `slFirstStrictMode`) sowie die Vorlagen aus der Strategie-Datenbank (*KNN SuperTrend Fractal AI*, *Intra-Session Story-Zone Liquidity*, *Neural Scoring Breakout*).
- **Optimierungs-Job & Benchmark-Ergebnis:** Struktur für aktive/abgeschlossene Benchmark-Läufe mit Algorithmus-Verlauf (`history` je Epoche), Rechenzeit, bestem Parameter-Vektor, **Profit Efficiency Ratio (PER)**, **Train- vs. OOS-Walk-Forward-Fenstern** (inkl. Mindest-Trade-Sentinel `< 5 Trades`), **SL × TP-Sensitivitätsmatrix** und **10.000x Monte-Carlo-Drawdown-Perzentilen** (P50, P95, P99).
- **Persistenz:** Gespeicherte Strategien inklusive zuletzt übernommener Optimizer-Parameter werden weiterhin persistent über die bestehende Strategie-Store-API + lokalen Client-Cache gesichert.

### Interaktive Komponenten & Handler-Anbindung

- **Backtest-Studio (`BacktestStudioWindow`):**
  - Übernimmt die komplette linke Strategie- & Setup-Steuerung (Vorlagenauswahl, Erstellen/Speichern/Import/Export/Löschen, CSV-OHLCV-Import, Risiko- & ATR-Slider, SL-zuerst-Schalter, Job-Start/-Abbruch).
  - Berechnet und rendert Monte-Carlo-Drawdown-Verteilung (Canvas/SVG), Shadow-Vergleich und prüft den erzeugten Code automatisch gegen die Pine-Script-v6-Regeln (Version-Tag, `barstate.isconfirmed`, `lookahead_off`, kein `when=`, keine einzeilig umgebrochenen ternären Operatoren).
- **Optimizer- & Benchmark-Fenster (`OptimizerBenchmarkWindow`):**
  - Startet/stoppt einen asynchronen Web-Worker, der zunächst die echten historischen OHLCV-Kerzen lädt (kein synthetischer Zufallsgenerator), in train/test-Rollfenster teilt und dann ESG, GA, SA (Multi-Restart + Überlauf-Schutz), PSO und BO (Gaussian Process mit Cholesky-Jitter-Fallback) ausführt.
  - Rendert alle 6 interaktiven Benchmark-Visualisierungen reaktiv; Klick auf eine Heatmap-Zelle oder einen Algorithmus-Gewinner überträgt den kompletten Parametersatz direkt per State-Callback an die aktive Strategie, startet optional sofort den Verifikations-Backtest und aktualisiert den Pine-Script-v6-Code.
- **Integration & KI-Audit:**
  - Ein Server-Endpunkt zur Walk-Forward-Bewertung nutzt `@google/genai` (`gemini-4-hydrogen` für schnelle Diagnose bzw. `gemini-4-neon` für tiefere Risiko-Prüfung, falls vom Nutzer ausgewählt) rein serverseitig über `process.env.GEMINI_API_KEY`.
