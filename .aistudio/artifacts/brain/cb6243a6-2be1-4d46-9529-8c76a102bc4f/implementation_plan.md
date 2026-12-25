# OMEGA NIO Pro-Release Blueprint: Voice-Gate, ElevenLabs, Stream-Trades, 12:00-Anker, Auto-Snapshots & Intraday Renko/Kagi Dual-Stream-Suite (M1–M6)

Dieser überarbeitete Gesamtplan integriert alle sechs Module (M1–M6) und hebt **M6 (Renko & Kagi)** auf echtes **Intraday-Praxisniveau**: mit paralleler **Zwei-Chart-Kombination** (Renko/Kagi + echter Basis-Zeit-Chart für Volumen, Gaps & Uhrzeit), **Brick-Überhitzungs-Wächter**, kombinierbaren **Intraday-Filter-Presets** statt blinder Solo-Signale, optionalen **Renko-Dochten & News-Sperrfenstern** sowie zwingender **Brutto-vs.-Netto-Realitätsprüfung** (Spread, Gebühren, Slippage).

---

## User Review & Critical Decisions (`/grill me` Stress-Test)

> [!IMPORTANT]
> **Aktualisierter Grill-Check vor Baubeginn (5 scharfe Praxis-Entscheidungen):**
> Alle deine Intraday-Erkenntnisse sind jetzt direkt im Architektur-Entwurf verankert. Prüfe kurz die empfohlenen Standards — du kannst jederzeit weiter grillen oder direkt mit **Proceed** starten.

1. **Zwei-Chart-Pflicht im Intraday (Renko/Kagi + paralleler Zeit-Chart — M6):**
   - *Stress-Test:* Renko und Kagi blenden Zeitstempel, Volumen, Gaps und News-Spikes aus. Ein einzelner Renko-Chart führt im Intraday zwangsläufig zu blinden Einstiegen.
   - *Empfohlener Standard:* Sobald du `Renko` oder `Kagi` wählst, bietet der Chart standardmäßig einen synchronisierten **Dual-Chart-Split** (Hauptfläche Renko/Kagi + kompakter gekoppelter Basis-Zeit-Chart mit echten OHLC-Kerzen, Volumen/POC, Uhrzeit und News-Markierungen — per 1-Klick ein-/ausblendbar).
2. **Keine Solo-Signale — welches Intraday-Preset soll als Standard aktiv sein? (M6):**
   - *Stress-Test:* Isolierte Brick-Wechsel oder überladene EMA-Stacks ohne Kosten-/Session-Filter verlieren im Intraday oft schon vor Gebühren (wie im dokumentierten NIFTY-Futures-Test).
   - *Empfohlener Standard:* Als Start-Presets im Dual-Stream-Backtest & Signal-Panel stehen direkt **5 praxiserprobte Kombinationen** bereit:
     - `Renko + EMA-Pullback` (Default: EMA 6/30 oder EMA 8/21/35 über EMA 200)
     - `Renko + Zeit-Chart VPA / Volume POC` (gleicht fehlendes Renko-Volumen über den parallelen Zeit-Chart aus)
     - `Renko + RVI-Momentum` (Relative Vigor Index Signallinien-Kreuzung gegen Whipsaws)
     - `Renko + Supertrend` (Trendfolge mit Chop-Warnhinweis)
     - `Kagi Yang/Yin-Bruch + News-/Zeitfilter` (nur Linienstärkewechsel über Shoulder/unter Waist, nie bloße 1×-Reversals)
3. **Renko-Dochte (Wicks), Exit-Regel & Gap-Schutz (M6):**
   - *Stress-Test:* Ein klassischer Gegen-Brick (2× Brick-Größe) reagiert bei scharfen Spikes oft spät; außerdem können Gaps mehrere Bricks auf derselben Basis-Kerze auslösen.
   - *Empfohlener Standard:* Nur **geschlossene Bricks** erzeugen Signale (laufende Projection-Bricks sind rein visuell und gesperrt); maximal **1 Signal pro Basis-Kerzen-Close** mit Fill am echten Kerzen-Close. Optional zuschaltbare **OHLC-Dochte (Wicks)** zeigen echte Intrabar-Extrema und erlauben einen **Gegen-Docht-Früh-Exit** (konfigurierbare Schwelle).
4. **3-Bar-Closed-Loop & Klick-Trades bei aktivem Renko/Kagi (M1 + M3 + M6):**
   - *Stress-Test:* 3 Renko-Bricks können im Seitwärtsmarkt Stunden dauern, und ein Klick auf einen Brick-Körper weicht vom echten Marktpreis ab.
   - *Empfohlener Standard:* Das 3-Bar-Sprach-Gate zählt weiterhin **3 echte Echtzeit-Bars (30–60s)**; Renko/Kagi arbeitet als vorgeschalteter Struktur-/Signal-Generator. Klick-Entries/Exits nutzen immer den **echten Live-Marktpreis** (sichtbar als Referenzlinie + paralleler Zeit-Chart).
5. **Umsetzungs-Schnitt (Token- & Phasen-Entscheidung):**
   - *Stress-Test:* Das erweiterte Gesamtpaket **M1–M6** (inkl. Dual-Chart-Split, 5 Intraday-Presets, VPA/POC, RVI, News-Filter & Brutto/Netto-Kostenmodell) liegt bei ca. **~85.000 – 128.000 Tokens**.
   - *Empfohlener Standard:* Sag kurz, ob wir:
     - **Option A (Empfohlen für sauberen Schnitt):** **M1–M5 voll live** + **M6a (Non-Repainting Renko/Kagi-Engine, Dual-Chart-Split, Wöchentliches ATR-Sizing + 1-Klick-Freeze, Brick-Speed-Guard, Dochte, Dual-Stream-Backtest mit Brutto/Netto-Kosten + 2 Kern-Presets `EMA-Pullback` & `Kagi Yang/Yin + News-Filter`)** sofort live bauen und die restlichen 3 Zusatz-Presets (`VPA/POC`, `RVI`, `Supertrend`) als vorbereitete Strategiemodule anbinden — **oder**
     - **Option B:** **M1–M6 komplett inkl. aller 5 Intraday-Presets** direkt in einem Zug voll lauffähig umsetzen.

---

## 1. Overview & Core Concept

### Gesamtziel
Du erhältst eine kompromisslos disziplinierte Live-Trading- & Backtest-Umgebung:
- **Ruhe im Stream & Premium-Stimme (M1 + M2):** Fail-Closed 3-Bar-Sprach-Gate ohne Lecks; **ElevenLabs Premium-Stimme** über sicheren Server-Proxy (`Flash v2.5` & `Multilingual v2`) mit automatischem Fallback.
- **Grafische Live-Trades, 12:00-Anker & Beweis-Screenshots (M3 + M4 + M5):** Entry/Exit direkt im Streaming-Chart anklicken (mit symbolübergreifendem Live-Wächter), 30m-Prognose fixiert auf die **12:00-Uhr-Mittagskerze** sowie automatische Chart-Screenshots bei **3/3-Bestätigung (Ton + Bild)** und **Bar-2/3-Invalidierung (garantiert stumm + Bild)**.
- **Praxistaugliche Intraday Renko- & Kagi-Suite (M6):** Kein isoliertes Solo-Rauschen, kein Repainting und keine Backtest-Fantasie — sondern **Zwei-Chart-Synchronisation**, **wöchentlich gestempeltes ATR(14)-Sizing** (plus **1h-ATR Kagi-Default** & 1-Klick-Freeze), **Brick-Überhitzungs-Wächter** (`< 1 Min/Brick`-Warnung), **5 kombinierbare Intraday-Filter-Presets**, optionale **Renko-Dochte + Gegen-Docht-Exit**, **Makro-News-/Session-Sperrfenster** sowie verpflichtender **Brutto-vs.-Netto-Realitätscheck** auf echten Basis-OHLC-Kerzen.

### Aktualisierte Blastgate-Bewertung & LLM-Token-Schätzung (M1–M6)

| Modul | Funktionsumfang | Blastgate (Risiko & Nutzen) | Geschätzter LLM-Aufwand |
| :--- | :--- | :--- | :--- |
| **M1 — Strenges Fail-Closed 3-Bar-Gate** | Alle Bypass-Lecks schließen (`Digest`, `MARKET_PULSE`, `BROADCAST_INTRO`, `FLAT`-News); Bar-2/3-Invalidierung garantiert stumm | **GRÜN** — Niedriges Risiko, löst akutes Dauer-Sprechen sofort | **~6.000 – 9.000 Tokens** |
| **M2 — ElevenLabs Premium-TTS** | Serverseitiger Proxy (Audio + eigene Stimmen), `Flash v2.5` & `Multilingual v2`, Auto-Fallback | **GRÜN** — Isolierte Server-Route, Key bleibt strikt auf dem Server | **~10.000 – 15.000 Tokens** |
| **M3 — Grafische Stream-Trades & Cross-Symbol-Voice** | Klick-Platzierung Entry/Exit (+ opt. SL/TP) im Streaming-Chart, Live-P&L-Karte, Multi-Symbol-Wächter mit Sprachansage | **GELB** — Mittlere Komplexität (Preis-Klick + Multi-Symbol-Watch), hoher Live-Nutzen | **~16.000 – 24.000 Tokens** |
| **M4 — 30m-Prognose mit 12:00-Uhr-Anker** | Fixer 12:00-Mittags-Referenzpunkt für 30m-Prognose & `Δ seit 12:00` (inkl. sauberem Vor-12:00-Vortagsanker) | **GRÜN** — Deterministische Anker-Logik + klares UI-Badge | **~7.000 – 11.000 Tokens** |
| **M5 — Auto-Chart-Screenshots (3/3 & Bar 2/3)** | Canvas-Snapshot + Status-Kopfband bei 3/3 (Ton + Bild) & Bar-2/3-Invalidierung (stumm + Bild) + Snapshot-Galerie | **GELB** — Client-Canvas-Compositing; stabiler Daten-Fallback bei Symbolwechsel | **~12.000 – 18.000 Tokens** |
| **M6a — Renko/Kagi Core + Dual-Chart + Kosten-Realismus** | Non-Repainting Stamped ATR(14) (`Wöchentlich` Default / `1h-ATR` Kagi), 1-Klick-Freeze, Brick-Speed-Warnung, Dual-Chart-Split (Renko/Kagi + Basis-Zeit-Chart), OHLC-Dochte + Gegen-Docht-Exit, News-/Session-Sperrfenster, Dual-Stream-Backtest mit zwingendem Brutto-vs.-Netto-Vergleich | **ORANGE** — Hohe mathematische & UI-Synchronisations-Anforderung, aber sauber gekapselt | **~24.000 – 35.000 Tokens** |
| **M6b — Alle 5 Intraday-Filter-Presets (Vollausbau)** | `EMA-Pullback`, `Zeit-Chart VPA / Volume POC`, `RVI-Momentum`, `Supertrend`, `Kagi Yang/Yin + News-Filter` als direkt testbare Dual-Stream-Strategien inkl. Chop-/Haltedauer-Metriken | **GELB** — Modulare Strategie-Bausteine auf M6a; klarer Mehrwert gegen Solo-Rauschen | **~10.000 – 16.000 Tokens** |
| **Gesamtpaket (M1–M6 komplett)** | Vollständige Live-Regie + Intraday Renko/Kagi Suite | **Empfohlen: Option A (M1–M5 + M6a live) oder Option B (M1–M6 komplett)** | **~85.000 – 128.000 Tokens** |

---

## 2. User Experience & Visual Design

### Zentrale Bedienabläufe (User Flows)
1. **Audio & Disziplin (M1 + M2):** Im Audio-Menü wählst du `ElevenLabs (Premium)`, Modell (`Flash v2.5` für geringste Stream-Latenz oder `Multilingual v2` für maximale Deutsch-Qualität) und deine eigene Stimme. Bei aktivem 3-Bar-Gate spricht das System ausschließlich bei 3/3-Bestätigung, deinen Live-Trades oder manuellem Auslöser.
2. **Grafisches Live-Trade-Tracking im Stream (M3):** Direkt am Streaming-Chart aktivierst du `+ Entry` oder `+ Exit`, wählst `LONG` / `SHORT` und klickst das gewünschte Preisniveau an. Die Live-Trade-Karte zeigt Entry, Exit und Live-P&L % — und meldet sich per Stimme auch dann sofort, wenn du längst auf einem anderen Chart-Symbol bist.
3. **12:00-Uhr-Anker & Snapshot-Archiv (M4 + M5):** Das 30m-Panel zeigt permanent `Anker 12:00 · $XX.XXX (Δ +X.XX%)`. Jeder 3/3-Ausbruch (Ton + Bild) und jede Bar-2/3-Invalidierung (stumm + Bild!) wird automatisch als Chart-Screenshot mit Status-Kopfband im `Snapshots`-Archiv abgelegt (Filter, Zoom, PNG-Download).
4. **Intraday Dual-Chart Renko & Kagi Workflow (M6):**
   - **Synchronisierte Zwei-Chart-Ansicht:** Wählst du `Renko` oder `Kagi`, teilt sich die Chart-Fläche sauber (oder per Split-Toggle) in **Haupt-Pane (Renko/Kagi-Struktur, optionale OHLC-Dochte, Yang/Yin-Linien)** und **parallelen Basis-Zeit-Chart (echte OHLC-Kerzen, Volumen, Volume-POC-Linie, Uhrzeit & Makro-News-Sperrzonen)**. Ein Hover über einen Brick hebt die zugehörige Zeitspanne im Basis-Zeit-Chart hervor!
   - **Sizing-Konfigurator & Brick-Überhitzungs-Wächter:**
     - **Renko Intraday-Default:** `ATR(14) · Wöchentlich gestempelt` (kein 1/20-Kursregel-Rauschen!), umschaltbar auf `Täglich`, `Pro Brick`, `Prozent (lokal)` oder `Festpreis (manuell)` (z. B. 4R/6R) inkl. **1-Klick-Button `Aktuellen ATR als Festwert einfrieren`**.
     - **Kagi Intraday-Default:** Engere dynamische Schwelle (`1h-ATR(14) gestempelt` auf kleinerem Basis-Feed) oder lokal-multiplikativer Prozentwert (z. B. `0,5% – 4%`).
     - **Live Brick-Speed Guard:** Misst laufend die mittlere Brick-Frequenz der letzten Session. Druckt der Chart regelmäßig **mehr als 2 Bricks pro Minute**, erscheint eine klare gelbe Warnung **`Brick zu klein (Rauschen)`** samt Vorschlagswert für den nächsten größeren ATR-/Festwert.
   - **Intraday-Filter-Presets & Exit-Steuerung:** Kompakter Preset-Wähler (`EMA-Pullback`, `VPA / Volume POC`, `RVI-Momentum`, `Supertrend`, `Kagi Yang/Yin + News-Filter`), Schalter für **OHLC-Dochte + Gegen-Docht-Exit**, sowie **News-/Session-Sperrfenster** (z. B. Makro-News ±15 Min. ausblenden & aktive Handelszeit definieren).
   - **Ehrlicher Backtest-Realitätsblock:** Zeigt im Backtest-Studio immer **Brutto-PnL vs. Netto-PnL (nach Spread, Gebühren & Slippage)**, **Signale/Tag**, **Ø Haltedauer (Min.)** und **Chop-/Seitwärts-Verlustanteil** prominent nebeneinander — plus Reproduzierbarkeits-Stempel (`Quelle: Close · Basis-TF · Sizing · Stempel-Rhythmus · News-Filter`).

### Visuelle Gestaltung & Theme-Treue
- **Single-Elevation-Oberflächen:** Klare `1px`-Rahmen in allen vier Live-Themes (`Quant Cyber`, `Obsidian Arcane`, `Midnight Violet`, `Warm Grimoire`), keine verschachtelten Kartenstapel, keine künstlichen Telemetrie-Ticker.
- **Typografie:** `Plus Jakarta Sans` für Menüs und Dialoge, `JetBrains Mono` mit striktem `tabular-nums` für alle Preise, ATR-Schwellen, Brick-Frequenz, Live-P&L, 12:00-Anker und Brutto/Netto-Backtest-Kennzahlen.
- **Visuelle Trennschärfe:**
  - *Renko:* Klare geschlossene Bricks, schwach transparente/gestrichelte laufende Projection-Bricks (`gesperrt`), optional feine **OHLC-Dochte** in Kontrastfarbe.
  - *Kagi:* **Yang (dick / bullisch)** strikt erst ab Bruch über vorheriges Shoulder, **Yin (dünn / bärisch)** strikt erst ab Bruch unter vorheriges Waist; bloße 1×-Richtungswechsel (Shoulder/Waist) werden dezent getrennt markiert.

---

## 3. Key Product Decisions & Trade-Offs

- **Entscheidung 1 — Zwei-Chart-Pflicht & Zeit-Chart-Volumen-Brücke (M6)**
  - *Gewählter Ansatz:* Renko/Kagi wird im Intraday an einen synchronisierten Basis-Zeit-Chart gekoppelt, aus dem echte Ausführungspreise, Volumen/POC, Gaps und News-Zeitfenster direkt in Ansicht und Filter einfließen.
  - *Warum:* Schließt den strukturell größten Blindfleck nicht-zeitbasierter Charts (fehlendes Volumen, fehlende Uhrzeit, unsichtbare News-Spikes).

- **Entscheidung 2 — Wöchentlich gestempelter ATR(14) + Brick-Speed-Guard statt Repainting (M6)**
  - *Gewählter Ansatz:* Kein globaler Rückwärts-Recalc und keine statische 1/20-Kursregel im Intraday — stattdessen periodisch gestempelter Basis-ATR(14) (`Wöchentlich` Default für Renko, `1h-ATR` für Kagi), 1-Klick-Freeze auf Festwert und automatische Warnung bei `< 1 Min/Brick`.
  - *Warum:* Stabilisiert Signalrate (~1–3 Signale/Tag statt Noise-Salven) und garantiert 100 % reproduzierbare Historie ohne verschwindende Signale.

- **Entscheidung 3 — Kombinierbare Filter-Presets + Brutto-vs.-Netto-Kostenpflicht (M6)**
  - *Gewählter Ansatz:* Keine isolierten Solo-Signale als Standard; stattdessen 5 praxisbewährte Filter-Kombinationen (EMA-Pullback, Zeit-Chart-VPA/POC, RVI, Supertrend, Kagi Yang/Yin + News-Filter), News-/Session-Sperrfenster und ungeschönte Brutto-vs.-Netto-Auswertung auf echten OHLC-Fills.
  - *Warum:* Schützt aktiv vor dem typischen Intraday-Trugschluss (wie im NIFTY-Futures-Beispiel), bei dem optisch saubere Renko-Kurven real an Spread, Slippage und Seitwärts-Chop scheitern.

- **Entscheidung 4 — Fail-Closed 3-Bar-Voice-Gate, Stumme Invalidierung & Server-ElevenLabs (M1 + M2 + M5)**
  - *Gewählter Ansatz:* Alle Timer-Digests und richtungslosen News bleiben bei aktivem 3-Bar-Gate stumm; Bar-2/3-Invalidierungen lösen nur visuelle Marker + lokale Canvas-Snapshots aus; `ELEVENLABS_API_KEY` bleibt ausschließlich serverseitig mit Auto-Fallback.
  - *Warum:* Sendefähige Ruhe im Stream, lückenlose visuelle Dokumentation und saubere Schlüssel-Sicherheit.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### System- & Dual-Chart-Architektur

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ Echter Basis-Zeit-Stream (Standard OHLCV-Kerzen, Volumen & Live-Ticks)       │
└───────┬──────────────────────────┬────────────────────────┬──────────────────┘
        │                          │                        │
        ▼                          ▼                        ▼
┌──────────────────────────┐ ┌───────────────────┐ ┌───────────────────────────┐
│ Intraday Dual-Chart      │ │ 30m Prognose      │ │ Cross-Symbol Live-Trade   │
│ Engine (M6)              │ │ (M4: 12:00-Anker) │ │ Tracker (M3)              │
│ • Basis-ATR(14) gestemp. │ │ • Fixe 12:00-Kerze│ │ • Klick-Entry/Exit (Echt- │
│   (Wöchentl. / 1h-Kagi / │ │ • Vortags-12:00   │ │   preis-Referenz!)        │
│    1-Klick-Freeze)       │ │ • Δ seit 12:00    │ │ • Multi-Symbol-Wächter    │
│ • Brick-Speed-Guard      │ └─────────┬─────────┘ └─────────────┬─────────────┘
│   (< 1 Min/Brick Warnung)│           │                         │
│ • Renko (2x Rev, Close,  │           │                         │
│   opt. OHLC-Wicks)       │           │                         │
│ • Kagi (1x Rev vs.       │           │                         │
│   Yang/Yin Shoulder/Waist│           │                         │
│ • Parallel-Zeit-Chart    │           │                         │
│   (Volumen, VPA/POC,     │           │                         │
│    Gaps & News-Fenster)  │           │                         │
└──────────┬───────────────┘           │                         │
           ▼                           │                         │
┌────────────────────────────────┐     │                         │
│ Intraday Filter-Presets &      │     │                         │
│ Dual-Stream Execution (M6+M1)  │     │                         │
│ • 5 Filter-Presets (EMA-Pullb.,│     │                         │
│   VPA/POC, RVI, Supertrend,    │     │                         │
│   Kagi Yang/Yin + News-Filter) │     │                         │
│ • Exits: Gegen-Brick /         │     │                         │
│   Langer Gegen-Docht           │     │                         │
│ • Fills, Spread, Slippage &    │     │                         │
│   SL/TP strikt auf ECHT-OHLC!  │     │                         │
│   -> Brutto vs. Netto-PnL      │     │                         │
│ • 3-Bar Gate (M1):             │     │                         │
│   • Bar 2/3 Inv -> STUMM + Bild│     │                         │
│   • 3/3 Pass -> LAUT + Bild    │     │                         │
└──────────┬─────────────────────┘     │                         │
           │                           ▼                         ▼
           │             ┌───────────────────────┐   ┌─────────────────────────┐
           ├────────────►│ Snapshot-Archiv (M5)  │   │ Voice & ElevenLabs      │
           │             │ • Canvas + Kopfband   │   │ Router (M1 + M2)        │
           └────────────►│ • Filter & PNG-Export │   │ • /api ElevenLabs Proxy │
                         └───────────────────────┘   │ • Auto-Fallback:        │
                                                     │   Google -> Browser     │
                                                     └─────────────────────────┘
```

### Datenmodell & Zustandsstrategie
- **Intraday Renko/Kagi-Konfiguration (`PriceChartTransformConfig`):** Speichert `mode` (`STANDARD` | `HEIKIN_ASHI` | `RENKO` | `KAGI`), `source` (`CLOSE`, Projection-Bricks strikt ohne Signalrecht), `sizingMethod` (`ATR_STAMPED` | `PERCENT_LOCAL` | `FIXED_PRICE`), `atrPeriod` (`14`), `atrMultiplier`, `atrReferenceTf` (`BASE` oder `1h` für Kagi), `stampCadence` (`WEEKLY` als Intraday-Default | `DAILY` | `PER_BRICK`), `showWicks` (OHLC-Dochte), `dualChartSplitEnabled` (paralleler Basis-Zeit-Chart aktiv), `newsBlackoutMinutes` und `sessionWindow` (Start-/Endzeit gegen Seitwärts-Chop).
- **Strukturierte Brick-, Wick- & Kagi-Knoten:**
  - *Renko-Brick:* `index`, `open`, `close`, `wickHigh`, `wickLow` (aus echten Basis-Kerzen während der Brick-Entstehung!), `direction`, `brickSizeUsed`, `triggerTimeMs`, `sourceBarIndex`, `durationSec` (für Brick-Speed-Guard).
  - *Kagi-Segment:* `index`, `startPrice`, `endPrice`, `direction`, `trendState` (`YANG` | `YIN`), `isYangYinFlip` (true nur bei Bruch über vorheriges Shoulder bzw. unter vorheriges Waist), `reversalSizeUsed`, `triggerTimeMs`, `sourceBarIndex`.
- **Intraday-Preset- & Dual-Stream-Backtest-Vertrag:**
  - *Presets:* `EMA_PULLBACK` (EMA 6/30 oder 8/21/35 + 200-Trendfilter), `VPA_POC` (Zeit-Chart-Volumen-POC + A/D-Bestätigung am Brick-Close), `RVI_MOMENTUM` (Relative Vigor Index Cross), `SUPERTREND` (Trailing-Trendfilter) und `KAGI_YANG_YIN_NEWS` (Strukturbruch + News-Sperrfenster).
  - *Exit-Regeln:* Klassischer Gegen-Brick (2×) oder optionaler **Gegen-Docht-Exit** (`counterWickThresholdTicks` / `%` der Brick-Größe).
  - *Ehrliche Ergebnis-Metriken:* `grossPnlPct`, `netPnlPct` (nach Spread + Kommission + Slippage auf echten Basis-OHLC-Fills), `signalsPerDay`, `avgHoldMinutes`, `chopLossSharePct` und `reproducibilityStamp`.
- **Stream-Trade-, 12:00-Anker- & Snapshot-Speicher:** Lokale Persistenz für grafische Stream-Trades (`omega_stream_tracked_trades_v1`), komprimierten Snapshot-Ringpuffer (24 Bilder) und `anchor12Price` / `anchor12Label` / `deltaFromAnchor12Pct` im 30m-Prognose-Contract.

### Interaktive Komponenten- & Zustands-Zuordnung
- **Voice-Gate & ElevenLabs (M1 + M2):** Fail-Closed-Gatekeeper im Voice-Service; Audio-Steuerung mit `ElevenLabs (Premium)`, dynamischem Stimmen-Dropdown vom Backend, Modell-Umschalter (`Flash v2.5` / `Multilingual v2`) und Auto-Fallback.
- **Streaming-Chart Entry/Exit-Klick & Cross-Symbol-Wächter (M3):** Klick-Modus (`Entry` / `Exit` / `SL`) rechnet die Y-Koordinate auf den echten Chart-Preis um, zeichnet Live-Linien, zeigt die Live-P&L-Karte und meldet symbolübergreifend Preis-Treffer per Stimme.
- **Auto-Snapshot-Trigger (M5):** Gekoppelt an `CONFIRMED_3BAR` (Ton + Bild), `INVALIDATED_BAR2` & `INVALIDATED_BAR3` (strikt stumm + Bild) und Live-Trade-Treffer.
- **Dual-Chart Renko/Kagi-Arbeitsplatz & Backtest-Sync (M6):** Umschalten auf `Renko` oder `Kagi` aktiviert den synchronisierten Basis-Zeit-Chart (inkl. Hover-Zeit-Sync, Volumen/POC & News-Fenster), zeigt den Live-`Brick-Speed-Guard`, ermöglicht 1-Klick-ATR-Freeze und speist das gewählte Intraday-Preset direkt in den echten OHLC-Dual-Stream-Backtester.

### Sicherheits- & Datenschutz-Leitplanken
- **Server-Secret-Grenze:** `ELEVENLABS_API_KEY` wird ausschließlich serverseitig über Umgebungsvariablen geladen (leerer Platzhalter in der Beispiel-Konfiguration) und niemals im Browser, in Logs oder im UI angezeigt.
- **Eingabe- & Host-Validierung:** Die ElevenLabs-Backend-Routen validieren Textlänge, erlaubte Modell-IDs und `voiceId`-Format strikt und rufen ausschließlich die offizielle ElevenLabs-API-Domain auf.
- **Lokales Snapshot-Rendering:** Screenshots entstehen rein lokal über die sichere Canvas-API ohne externe Bild-Uploads und ohne rohe HTML-Injektion.
