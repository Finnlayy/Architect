# Pattern-Labels & separater Hover-Karten-Schalter

Direkt an erkannten Kerzenmustern (z. B. *Bullish Hammer 94 %*, *Morning Star 92 %*) erscheint künftig ein dezenter kompakter Schnipsel mit Name und Prozentwert, der zusammen mit dem bestehenden **Patterns**-Schalter gesteuert wird. Direkt daneben erhält die ausführliche **Hover-Infokarte** einen eigenen An/Aus-Schalter, sodass beide Ansichten unabhängig voneinander und dauerhaft gespeichert nutzbar sind.

## User Review & Critical Decisions

> [!IMPORTANT] Alle vier Rückfragen wurden bereits bestätigt. Bitte prüfe die folgenden Punkte kurz und gib den Plan frei, damit die Umsetzung direkt starten kann.

- **Bestätigt – Kopplung & Trennung**: Die kleinen **Pattern-Labels** (`Name + %`) hängen direkt am bestehenden **`Patterns`**-Schalter (An = Docht-Glow, Kontur, Ankerpunkt und Label sichtbar; Aus = alles aus). Die detaillierte **Hover-Infokarte** bekommt einen **eigenen Schalter**.
- **Bestätigt – Position**: Der neue Schalter für die Hover-Infokarte sitzt **direkt rechts neben dem `Patterns`-Button** in der Chart-Legende oben links.
- **Bestätigt – Inhalt der Schnipsel**: Kompaktes Label mit **Name und Prozentwert** (z. B. `Bullish Hammer 94%`). Bei Strukturmustern ohne Tensor-Prozentwert steht stattdessen der kurze Richtungs-Tag (`BULL` / `BEAR`).
- **Bestätigt – Standard & Speicherung**: Beide Schalter starten **standardmäßig eingeschaltet (`an`)** und merken sich ihren Zustand dauerhaft im Browser (`localStorage`).
- **Empfohlene Detail-Regel (Kollisionsschutz)**: Damit nahe beieinander liegende Labels sich nicht überlagern, werden aufeinanderfolgende Label-Positionen leicht versetzt bzw. innerhalb des sichtbaren Chart-Bereichs geklemmt, und bei sehr engem Zoom bleiben die Labels schlank und gut lesbar.

## 1. Overview & Core Concept

- **Was es tut**: Ergänzt die bestehende dezente Pattern-Erkennung um lesbare, platzsparende Mini-Labels direkt am Muster sowie eine gezielt abschaltbare Hover-Infokarte.
- **Zielgruppe / Kontext**: Aktive Chart-Analyse im Live-Terminal, bei der erkannte Candlestick-Formationen sofort auf einen Blick erkennbar sein sollen – ohne dass unerwünschte Popups beim Darüberfahren mit der Maus die Kerzen verdecken.
- **Kernnutzen**: Sofortige Muster-Orientierung (*„Was ist das für eine Kerze und wie stark passt sie?“*) kombiniert mit ruhiger Bedienung, sobald die erklärenden Hover-Karten nicht mehr gebraucht werden.

## 2. User Experience & Visual Design

- **Nutzer-Ablauf**:
  1. Beim Öffnen der App sind **`Patterns`** und **`Info`** (Hover-Karten-Schalter) standardmäßig aktiv.
  2. An jedem erkannten Pattern erscheinen die gewohnt dezenten leuchtenden Dochte, die dünne Rahmenkontur, der Ankerpunkt **und** ein kleiner, klar abgesetzter Label-Schnipsel mit Name und Score (z. B. `Hammer 94%` oder `Morning Star 92%`) – bei bärischen Mustern oberhalb, bei bullischen Mustern unterhalb (bzw. sauber am Rand geklemmt).
  3. Fährt man mit der Maus über ein Pattern:
     - Ist **`Info`** aktiv, erscheint die gewohnte Detail-Karte (Mustername, Trefferquote, Quelle, kurze Erklärung).
     - Ist **`Info`** aus, bleibt der Chart ruhig – nur das Pattern selbst hebt sich beim Hover ganz leicht hervor, ohne eine Karte einzublenden.
  4. Klick auf **`Patterns`** blendet Glow, Kontur, Ankerpunkt **und** alle Pattern-Schnipsel gemeinsam aus. Der **`Info`**-Schalter wird dabei visuell dezent deaktiviert bzw. abgedunkelt, behält aber seine gespeicherte Einstellung für das nächste Einschalten.
- **Visuelle Gestaltung**:
  - *Ästhetik*: Schlankes, utilitaristisches Dark-Terminal-Design ohne unnötige Boxen-Optik.
  - *Farben*: Greift die vorhandenen Richtungsfarben der Pattern-Markierung auf – Smaragdgrün für bullische Muster, gedämpftes Rosé/Rot für bärische Muster und Bernstein für neutrale Muster. Hintergrund der Mini-Schnipsel in halbtransparentem Tiefdunkel mit haarfeiner Rahmenlinie für klare Trennung von Kerzen und MTF-Schatten.
  - *Typografie*: Klare Monospace-Schrift (`JetBrains Mono`) mit tabellarischen Ziffern für den Prozentwert, damit alle Schnipsel auch bei kleiner Schriftgröße gestochen scharf bleiben.
- **Schalter-Layout in der Legende**:
  - Direkt neben `[✦ Patterns]` erscheint ein gleich hoher, kompakter Toggle-Button `[ⓘ Info]` (aktiver Zustand in dezentem Cyan-Ton, ausgeschaltet in gedämpftem Schiefergrau).
  - Beiden Buttons liegt ein klarer Tooltip zugrunde, der sofort erklärt, was der jeweilige Schalter steuert.
- **Interaktives Feedback & Grenzen**:
  - Sofortiges Umschalten ohne Neuladen oder Flackern des Charts.
  - Beim Abschalten von `Info` wird eine eventuell gerade offene Hover-Karte unmittelbar geschlossen.
  - Label-Texte werden innerhalb der Plot-Ränder geklemmt, damit kein Schnipsel links/rechts abgeschnitten wird.

## 3. Key Product Decisions & Trade-Offs

- **Entscheidung 1 – Gekoppelte Labels, getrennte Hover-Karte**:
  - *Gewählter Ansatz*: Pattern-Labels hängen an **`Patterns`**; die Hover-Infokarte bekommt einen eigenen Button **`Info`**.
  - *Warum*: Entspricht exakt der getroffenen Auswahl und hält die Legendenleiste mit nur zwei kompakten Buttons übersichtlich.
  - *Alternative verworfen*: Drei getrennte Buttons (Glow / Labels / Hover) hätten die obere Chart-Leiste unnötig überladen.
- **Entscheidung 2 – Lokale Speicherung (`localStorage`)**:
  - *Gewählter Ansatz*: Beide Schalterzustände werden lokal im Browser gespeichert (Standard: jeweils `true`).
  - *Warum*: Reines UI-Anzeigepräferenz-Feature ohne Account- oder Datenbank-Abhängigkeit, sofort beim App-Start verfügbar und frei von Netzwerk-Latenz.
- **Entscheidung 3 – SVG-Mini-Schnipsel mit leichtem Versatz statt schwerer HTML-Overlays**:
  - *Gewählter Ansatz*: Die kompakten Name+%-Schnipsel werden direkt im bestehenden koordinatensynchronisierten Pattern-Overlay-SVG gezeichnet.
  - *Warum*: 60-fps-Pan/Zoom ohne Layout-Reflow, perfekte Synchronität mit den Kerzen-Koordinaten und automatische Beschneidung an den Chart-Rändern.
  - *Kürzung bei langen Namen*: Besonders lange Bezeichnungen (z. B. *Three White Soldiers*) werden sinnvoll verkürzt, damit der Schnipsel kompakt bleibt; der vollständige Name erscheint weiterhin in der Hover-Karte.

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

```text
┌─────────────────────────────────────────────────────────────────┐
│  Browser localStorage                                           │
│  • patternGlowEnabled (Default: true)                           │
│  • patternHoverCardEnabled (Default: true)                      │
└──────────────────────────────┬──────────────────────────────────┘
                               │ lesen / speichern bei Toggle
                               ▼
┌─────────────────────────────────────────────────────────────────┐
│  Hauptchart-Container (Legende oben links)                      │
│  • [✦ Patterns]  ──► schaltet Glow + Kontur + Mini-Labels       │
│  • [ⓘ Info]      ──► schaltet Detail-Hover-Karte unabhängig     │
└──────────────────────────────┬──────────────────────────────────┘
                               │ Props: showPatternHoverCard
                               ▼
┌─────────────────────────────────────────────────────────────────┐
│  Pattern-Overlay-Schicht (koordinatensynchronisiertes SVG)      │
│  • Erkennt Muster (21D-Tensor ≥ 90 % + strikte Geometrie)       │
│  • Berechnet Label-Text (Kurzname + %) & Anti-Overlap-Position  │
│  • Zeichnet: leuchtende Dochte · Kontur · Ankerpunkt · Label    │
│  • Blendet Detail-Hover-Karte nur ein, wenn showHoverCard=true  │
└─────────────────────────────────────────────────────────────────┘
```

- **Datenmodell & Zustand**:
  - Zwei boolesche UI-Zustände im Chart-Container (`showPatternGlow`, `showPatternHoverCard`), beide initial aus `localStorage` geladen (Fallback: `true`).
  - Jede Änderung schreibt den neuen Wert unmittelbar zurück in `localStorage`.
- **Interaktive Zustandslogik**:
  - Klick auf **`Patterns`** toggelt `showPatternGlow`; bei `false` wird das gesamte Pattern-Overlay (inkl. Labels & Hover-Karte) ausgehängt.
  - Klick auf **`Info`** toggelt `showPatternHoverCard`; ein Effekt bzw. Event-Guard räumt einen aktiven Hover-Zustand sofort ab, sobald `showPatternHoverCard` auf `false` wechselt.
  - **Label-Positionierung**: Pro sichtbarem Treffer wird eine kompakte Boxbreite anhand der Zeichenlänge abgeschätzt, horizontal am Pattern-Mittelpunkt zentriert, innerhalb von `[4, plotW - width - 4]` geklemmt und bei direkter Überlappung mit einem Nachbar-Label vertikal um eine Zeilenhöhe versetzt (bzw. sauber außerhalb des Plot-Rands vermieden).
  - **Verhalten bei Stablecoin-/1-Tick-Noise**: Die bestehende Noise-Unterdrückung bleibt unverändert, sodass auf rauscharmen Paaren wie `USDC/USDT` weder Glow noch Labels auftauchen.
