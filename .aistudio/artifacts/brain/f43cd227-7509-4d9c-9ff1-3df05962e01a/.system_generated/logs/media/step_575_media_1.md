# Live Anker v2 — Reactive Microfrontend & Client-Side Quant Engine

**Status:** Implementierungsplan / Architekturvorschlag (kein bereits implementiertes Feature)  
**Basis:** `implementation_plan (1).md`, Stand 20.12.2026  
**Geltungsbereich:** Terminal-Chart und Livestream-Chart; bestehende OHLCV-Kaskade; 1m-Floating-Inset; deterministische Client-Berechnungen; unterstützende Backend-Schnittstellen.

## 0. Executive Summary

Live Anker wird von einem visuellen Overlay zu einem eigenständig reaktiven, eingebetteten Feature-Modul erweitert. Er nutzt vorhandene Marktdaten, berechnet abgeleitete Werte inkrementell auf dem Client und rendert unabhängig vom Hauptchart. Backend und Frontend tauschen versionierte Daten und Statusinformationen aus; die Serverlogik bleibt für echte Marktdaten, historische Daten, Positionen, Execution und gegebenenfalls autorisierte Signale verantwortlich.

**Zielarchitektur:** modularer Microfrontend-Ansatz innerhalb des vorhandenen App-Shells. Keine voreilige Aufteilung in unabhängig deployte Apps, keine zweite Trading-Engine, kein zusätzlicher Brokerzugriff aus dem Browser. Erst bei nachgewiesenem organisatorischem oder Deployment-Bedarf kann das Modul später separat ausgeliefert werden.

**Erfolg:** Spürbar schnelle Preise, stabile Charts, nachvollziehbare Datenqualität, kein doppelt abgerufener 1m-Feed, begrenzte CPU-/Netzwerklast, robuste Wiederverbindung, keine unbelegten Prognosewahrscheinlichkeiten.

Die folgenden Werte für Latenz, Arbeitsspeicher, Abfrageintervalle und Akzeptanztests sind vorgeschlagene Engineering-Budgets; sie sind erst nach Messung im tatsächlichen Projekt zu bestätigen.

---

## 1. Kritisches Review des ursprünglichen Plans

| Prio | Schwachstelle | Konsequenz | Korrektur |
|---|---|---|---|
| P0 | `LIVE/FALLBACK/SYNTHETIC` vermischt Transport, Herkunft und Frische. | Ein veralteter echter Preis kann als live erscheinen. | Herkunft, Transport, Verbindungszustand und Freshness separat modellieren. |
| P0 | Bull/Bear-Prozent aus EMA, RSI, VWAP etc. ohne Kalibrierung. | Ein heuristischer Score sieht wie eine echte Wahrscheinlichkeit aus. | Unkalibrierter Directional Bias; echte Odds nur nach Out-of-Sample-Kalibrierung. |
| P0 | Lokaler Kerzenbestand je Chart und zyklische Abrufe. | Doppelte Feeds, widersprüchliche Kerzen und Race Conditions. | Shared Market Data Hub mit Referenzzählung, Stream-Deduplizierung, Snapshot + Delta. |
| P0 | Kein eindeutiger Vertrag für finale vs. laufende Kerze. | Doppelzählung in Indikatoren, Repainting und divergierende Signale. | Closed-Bar-State + reversible Vorschau, Sequenz/Revision, UTC-Zeit und Replay. |
| P0 | Keine explizite Datenlücken-/Reconnect-Strategie. | Chart kann scheinbar weiterlaufen, obwohl Events fehlen. | Gap Detection, Replay/Resync und atomarer Snapshot-Swap. |
| P1 | Projektion, Tick, Countdown und UI im selben React-State. | Unnötige Full-Renders und ruckelnder Hauptchart. | Selektive Subscriptions, unabhängiger Takt, Worker bei Bedarf, imperative Serienupdates. |
| P1 | ATR-Kegel ohne Verteilungs-/Horizon-Definition. | Zielzonen werden als statistisch validiertes Konfidenzintervall missverstanden. | Heuristische Bandbreite mit explizitem Horizont und später empirischer Coverage. |
| P1 | Synthetische Daten nur markiert, nicht ausgeschlossen. | Nutzer kann trotzdem scheinpräzise Forecasts sehen. | Hard Guard: mit synthetischen oder gemischten unzulässigen Inputs keine Odds/Projektion. |
| P1 | Preisdelta und Volumendelta semantisch nicht definiert. | Kerzenvolumen wird ggf. als tatsächliches Buy/Sell-Delta interpretiert. | Open-to-live-Delta getrennt von aggressor-side Trade-Delta; fehlendes Delta = null. |
| P1 | Persistenz nur für einen Toggle, kein Host-Lifecycle-Contract. | Einstellungen inkonsistent zwischen Terminal und Stream; Leaks beim Layoutwechsel. | Versionierte Preferences, Host-Kontext, idempotentes Mount/Unmount, Layout-Adapter. |
| P1 | Build-/Lint-Prüfung als Hauptverifikation. | Kernprobleme der Laufzeit und Datenintegrität bleiben unentdeckt. | Fixture-, Property-, Replay-, Integrations-, E2E-, Last- und Chaos-Tests. |
| P2 | Keine Heatmap der Abhängigkeiten oder gemeinsame Berechnungsbibliothek. | Mehrere Widgets rechnen dieselben Daten. | Ein versionierter Quant Core; Memoization nach Datensatzrevision und Konfiguration. |
| P2 | Overlay blockiert potenziell Preisachse, Annotationen und Tastaturinteraktion. | Schlechter UX, insbesondere im Split- oder Livestream-Layout. | Responsive Slots, Collision-Guard, Pointer-/Keyboard-Isolation und Minimalmodus. |

### Beibehaltene Entscheidungen
- Toggle **LIVE ANKER** in der Chart-Toolbar.
- Schwebendes Inset innerhalb der rechten Chartfläche (mit Kollisions-/Responsive-Regeln).
- Terminal- und Livestream-Chart, inklusive FULL, FOCUS und SPLIT.
- 1m-Live-Kerzen, Preis, Delta, Countdown, kurzzeitiger Projektionskegel.
- Wiederverwendung des 1m-Feeds; 28 sichtbare Kerzen als Ausgangswert.
- Dark-Quant-Terminal-Design: `#07090E`, `#0C1017`, Bull `#089981`, Bear `#F23645`, Akzent `#00E5FF`, Warnung `#F59E0B`.
- Keine Veränderung der Order-/Execution-Logik durch Live Anker.

### Änderungen zur bestätigten UX
- Bull/Bear-Prozent werden im unkalibrierten Modus durch einen klar benannten Directional Bias ersetzt; kalibrierte Odds behalten die zuvor gewünschte Prozentanzeige. Kein Zwang zu zwei scheinpräzisen Prozentzahlen bei fehlender Evidenz.
- Kein Kegel auf synthetischen Kerzen. Stattdessen explizite Datenwarnung; echte Kerzen anderer kompatibler Quellen nur gemäß Qualitätsregeln.
- Feed-Wiederverwendung hängt vom kanonischen Marktdaten-Key ab, nicht nur vom Hauptchart-Timeframe. Ein 15m-Chart kann einen vorhandenen 1m-Feed mitnutzen; ein 1m-Chart einer anderen Quelle oder HA-Darstellung darf nicht blind übernommen werden.

---

## 2. Zielarchitektur und Abhängigkeitsrichtung

```mermaid
flowchart TD
    BE["Backend: Market Data Gateway / OHLCV-Kaskade"]
    SNAP["Historischer Snapshot / Replay"]
    DELTA["Sequenzierter Tick-/Candle-Stream"]
    HUB["Frontend Market Data Hub<br/>Cache · Normalisierung · Dedupe · Resync"]
    CORE["Quant Core<br/>reine versionierte Funktionen"]
    WORK["Quant Worker / inkrementelle Berechnung"]
    STORE["Gezielte Read Models & Selector Store"]
    SHELL["App Shell: Symbol · Session · Layout · Preferences"]
    MAIN["Hauptchart"]
    ANKER["Live-Anker-Microfrontend"]
    STATUS["Data Health & Debug Inspector"]
    STREAM["Livestream Adapter"]
    BE --> SNAP
    BE --> DELTA
    SNAP --> HUB
    DELTA --> HUB
    SHELL --> HUB
    HUB --> MAIN
    HUB --> WORK
    CORE --> WORK
    WORK --> STORE
    HUB --> STORE
    STORE --> ANKER
    STORE --> STATUS
    SHELL --> ANKER
    ANKER --> STREAM
    STATUS -. "Aggregierte Telemetrie" .-> BE
```

**Regel:** Keine direkten API-Requests aus Chart-/Widget-Komponenten. Der Hub ist die einzige clientseitige Marktdaten-Fassade. Keine UI-Komponente mutiert rohe Canonical-Candles. Quant Core kennt weder React noch Netzwerk noch Browser-APIs; Worker ist nur Ausführungsumgebung. Die Backend-Kaskade wird nicht im Browser nachgebaut. Bereits vorhandene äquivalente Module sind zu erweitern statt neu zu duplizieren.

### Microfrontend-Module (vertikale Feature-Slices)

| Modul | Aufgabe / öffentliche Schnittstelle | Ladebedingungen |
|---|---|---|
| App Shell / Chart Host | Symbol, Venue, Contract, Price Type, Chart-Layout, Session, Preferences, Theme, Feature Gates. | Immer; bestehende Verantwortlichkeiten erhalten. |
| Market Data Hub | `subscribe(key, selector)`, `getSnapshot(key)`, `requestResync(key)`, `release()`. Feed-Referenzzählung, Cache, Dedupe und Health. | Bei Bedarf; gemeinsam mit Hauptchart. |
| Quant Core | Reine Funktionen für Candle-Normalisierung, Indikatoren, Range, Bias, Quality Gates. | Lazy, keine UI-Abhängigkeit. |
| Quant Runtime | Inkrementelle Zustandsmaschine, Worker Messaging, Backpressure, Ergebnis-Revision, Warmup. | Nur bei Quant-Subscriber; lazy Worker. |
| Live Anker MF | Header, Candles, Price Strip, Range Cone, Bias/Odds, Status, Einstellungen, Expand/Collapse. | Lazy beim ersten Öffnen; unmount sauber. |
| Data Health MF | Zustandsanzeige, letzte Aktualisierung, Lücken, Reconnect, Diagnose-Export. | Kompakt integriert; Debug nur auf Abruf. |
| Livestream Adapter | Read-only Renderprofil, sichere Abstände, deterministische Broadcast-Ansicht. | Nur im relevanten Host-Layout. |
| Scenario Lab (P2) | Lokale Horizont-/Parameter-What-if-Vorschau ohne Trading-Aktion oder serverseitigen Job. | Optional; isoliert vom produktiven Forecast-State. |
| Execution Preview (P2, optional) | Ausschließlich read-only hypothetischer Spread-/Slippage-/PnL-Rechner aus autorisierten Positions- und Marktdaten. | Nur bei vorhandenen geprüften Vertrags-/Positionsdaten; keine Order- oder Signal-Funktion. |

### Feature-Folder-Vorschlag (an tatsächlichen Stack anpassen)

```text
src/
  app-shell/
    chart-host/
    preferences/
  shared/
    market-contracts/
    market-data-hub/
    quant-core/
    ui-tokens/
  features/
    live-anker/
      public.ts
      model/           # selector-based immutable read models
      runtime/         # worker, revision guards, lifecycle
      ui/              # toolbar, inset, cone, status, controls
      adapters/        # terminal + livestream
      tests/
    market-health/
    scenario-lab/      # optional, separate rollout
  tests/
    fixtures/
    replay/
    e2e/
```

Empfohlener Start: bestehendes Bundler-/React-Setup mit lokalem Feature-Modul und dynamischem Import. Separat deployte Module erst nach ADR mit messbarer Notwendigkeit; dann vertragskompatible versionierte Public APIs, gemeinsamer Auth-/State-Hub, CSP, Dependency-Policy, Error Boundary und Rollback einführen. Keine zyklischen Imports zwischen Features.

---

## 3. Backend–Frontend-Datenvertrag

### 3.1 Kanonischer Stream-Key

Ein Feed-Key enthält mindestens `venue`, `instrumentId` (eindeutig inklusive Spot/Future/Vertrag), `timeframe`, `priceType` (Trade/Mark/Index) und den kanonischen Bar-Typ `OHLC`. Exchange-native Symbolmapping erfolgt in der Backend-Kaskade bzw. bestehenden kanonischen Mapping-Schicht; der Client übernimmt das geprüfte Mapping. Heikin-Ashi ist nur eine abgeleitete Darstellung, niemals Eingabe für die echte Preis-/Projektionsberechnung.

Fehlerhafte Symbol-/Vertragszuordnung ist ein harter Datenqualitätsfehler. Falls Venue oder Price Type wechseln, separate Stream-Identität; keine stillschweigende Verkettung von Kerzen verschiedener Instrumente.

### 3.2 Illustrativer TypeScript-Vertrag, vor Implementierung an vorhandenes API-Schema angleichen

```ts
type MarketKey = Readonly<{
  venue: string;
  instrumentId: string;
  timeframe: "1m";
  priceType: "trade" | "mark" | "index";
  barType: "OHLC";
}>;

type Candle = Readonly<{
  openTimeMs: number; // UTC epoch
  closeTimeMsExclusive: number;
  open: string; high: string; low: string; close: string;
  volume: string | null;
  isFinal: boolean;
  revision: number;
  sourceId: string;
  origin: "observed" | "synthetic";
}>;

type StreamEnvelope<T> = Readonly<{
  schemaVersion: 1;
  key: MarketKey;
  streamEpoch: string;
  seq: number;                 // monoton innerhalb eines Stream-Epochs
  exchangeTimeMs: number | null;
  serverTimeMs: number;
  payload: T;
}>;

type Snapshot = {
  candles: readonly Candle[];
  lastSeq: number;
  lastPrice: string | null;
  priceTimeMs: number | null;
  providerId: string;
};

type Delta =
  | { kind: "candle_upsert"; candle: Candle }
  | { kind: "trade_price"; price: string; tradeTimeMs: number }
  | { kind: "heartbeat" }
  | { kind: "reset_required"; reason: string };

type DataHealth = {
  transport: "stream" | "poll";
  origin: "observed" | "synthetic" | "mixed" | "unknown";
  sourceTier: "primary" | "fallback";
  connection: "connecting" | "synced" | "reconnecting" |
              "resyncing" | "offline" | "error";
  freshness: "fresh" | "delayed" | "stale" | "unknown";
  feedAgeMs: number | null;
  priceAgeMs: number | null;
  lastSeq: number | null;
  providerId: string | null;
  gapCount: number;
};
```

Decimal-Strings bewahren börsenseitige Precision; Parsing/Validierung am Boundary. Display-only-Indikatoren dürfen nach Validierung mit Double rechnen; Moneten, Gebühren und verbindliche Preis-/Mengen-Rundung bleiben in geeigneter Decimal-Arithmetik. JSON muss keine NaN/Infinity enthalten; fehlende Werte `null`, niemals implizit 0. Begrenzte unterstützte Schema-Versionen; unbekannte Version fail closed.

### 3.3 Backend-Funktionen im erforderlichen Umfang

- Vorhandenen History-/OHLCV-Endpunkt bevorzugen. Wenn nötig: Snapshot liefert `streamEpoch`, `lastSeq`, `serverTimeMs`, Provider, Originalität und Zeitstempel.
- Bestehenden Push-Kanal nutzen (WS/SSE, sofern verfügbar). Falls kein Push existiert: adaptiver Polling-Modus mit gecachtem Snapshot, Single In-Flight Request, Backoff, Jitter, ETag/Revision bei API-Unterstützung.
- Bei Push: Heartbeat, sequenzierte Deltas, begrenzter Replay-Cursor; Replay nicht verfügbar → neuer Snapshot. Server darf Serversequenzen pro Epoch generieren, falls Providersequenzen fehlen.
- Rate-Limit, Retry-After und Backend-Fehler als strukturierte Events weitergeben. Vorhandene Auth und Entitlements durchsetzen.
- Backend optional: mehrere Frontends können serverseitig denselben Upstream-Feed abonnieren. Kein Zwang zu neuen Endpunkten, wenn vorhandene Verträge die Anforderungen erfüllen.
- Telemetrie nur in kompakten aggregierten Batches (z. B. alle 30–60s): Fehlerraten, P95 Freshness/Latency, Queue-Lag, Resync-Anzahl, Cache-Hits, Versionsnummer. Keine Credentials und keine ungefilterten Rohlogs.
- Backend bleibt für historische Daten, offiziellen Signal-/Portfolio-State, Risikoprüfung, Pionex-/andere Execution und Ledger autoritativ. Client-Berechnungen werden nicht als Fill, bestätigtes Signal oder Wallet-Wert zurückgeschrieben.

### 3.4 Event-Reconciliation und Data Integrity

1. Subscriber erwirbt Stream-Lease; erster Subscriber startet Feed, nach letztem Subscriber Ablauf einer kurzen Grace Period (Vorschlag 5s).
2. Initial Snapshot + Delta-Buffer gemeinsam aufbauen. Snapshot-Sequenz als Watermark, gepufferte Deltas nur in lückenloser Reihenfolge mit `seq > snapshot.lastSeq` anwenden. Lease-/Epoch-ID prüfen.
3. Doppelte Events idempotent ignorieren. Verspätete Updates nur auf passende Candle-ID, zulässige `revision` und Stream-Epoch anwenden; keine ältere offene Kerze über eine neuere finale Revision schreiben.
4. Bei Sequenzlücke kurz puffern (streng begrenzte Zeit/Größe), bei nicht heilbarer Lücke Replay oder Snapshot; Status `RESYNCING`, Projektion pausieren. Queue-Overflow beim Worker löst Coalescing von laufenden Updates bzw. Resync aus; finale Events gehen nie still verloren.
5. Candle-Daten prüfen: Zeitintervall korrekt, positive Preise, High >= Open/Close/Low, Low <= Open/Close/High, nichtnegatives Volumen sofern vorhanden. Abgelehnte Events messbar machen. Fehlende 1m-Buckets nicht als echte Kerzen auffüllen; nur explizit dokumentierte Venue-No-Trade-Semantik akzeptieren.
6. Finalisierte Kerze pro Revision exakt einmal im Quant-State committen. Laufende Kerze ist Vorschau. Korrigierte historische Final-Candle triggert begrenzten deterministischen Rebuild ab Checkpoint oder Full Warmup.
7. Symbol-/Venue-/Price-Type-Wechsel: neue `generationId`, alte Subscription freigeben, Requests aborten, Worker-Ergebnisse mit alter Generation verwerfen. Chart zeigt Loading/Skeleton für neues Symbol, niemals Preis des alten Symbols unter neuem Label.
8. Stream-Epoch-Wechsel oder Provider-Failover: keine ungeprüfte Fortsetzung, Snapshot neu laden, Warmup, Qualitätsanzeige. Cache- und Worker-Read-Model atomar publizieren.
9. Reconnect nach Netzwerkunterbrechung, Browser-Resume oder Visibility Switch: Serverzeit und Snapshot/Sequenzabgleich; keine Annahme, dass lokale Timer die Pause überlebt haben.

---

## 4. Client-Side Calculation Layer (Backend-Entlastung)

Alle Berechnungen sind auf einem versionierten, deterministischen Quant Core aufgebaut. Sie erzeugen **derived read models** — keine Entscheidung zur tatsächlichen Orderausführung. Rechenmodus, Input-Zeitstempel, Source, Input-Revision, Parameter-Hash und Algorithmusversion werden mit Ergebnissen mitgeliefert.

| Berechnung | Trigger | Frontend-Verarbeitung | Backend-Verantwortung |
|---|---|---|---|
| Preisdelta 1m, % | Trade-Preis / Candle-Update | O(1); (P - O)/O * 100; bei fehlendem O nicht anzeigen. | Authentischer Preis, O/H/L/C. |
| Delta zum vorherigen Schluss | Tick oder finalisierte Bar | Separat benannt; kein irreführendes Dopplungs-Delta. | Echte vorige Schlusskerze. |
| Spread / Mid (optional) | L1-Quote | Ask - Bid; Mid=(Ask+Bid)/2; bps=10,000*(Ask-Bid)/Mid; Quote-age-Guard. | Authentische Bid/Ask, Venue, Tick Size. |
| Candle-Countdown | Lokaler Timer | UTC-Anker + Serverzeitoffset; 1 Hz-Update nur im Header. | Serverzeit / Candle-Grenzen. |
| Candle-Microstructure | Candle-Revision | Body, obere/untere Wick, Range, Close-Location, Wick/Range; Division durch 0 → null. | Echte OHLC. |
| EMA/RSI/ATR | Final-Bar; reversible laufende Vorschau | Inkrementelle States; definierter Seed/Warmup, keine doppelte Gewichtung. | Historische 1m OHLC. |
| VWAP | Final-Bar; reversible Vorschau | Sum(TypicalPrice*Volume)/Sum(Volume); als bar-basierte Approximation markiert; definierte UTC-Session oder explizit Rolling VWAP. | Qualifiziertes Volumen, Session-Metadaten. |
| Relative Volume | Bar/Revision | Closed-Bar-Volume vs. Baseline; intrabar nur elapsed-time-angepasst, sonst label `provisional`. | Echte Volumendaten. |
| Aggressor-Delta (optional) | Authentische Trades mit Side | Sum BuyAggressorVol - SellAggressorVol; OHLC-Vorzeichen ist kein Ersatz. | Aggressor-Side oder verifizierte Klassifizierung. |
| L2-Imbalance (optional) | Konsistenter Book-Snapshot/Delta | (BidDepth-AskDepth)/(BidDepth+AskDepth), definierte Tiefe, zeitlicher Join. | Sequenziertes Orderbook, korrektes Venue/Instrument. |
| Realisierte Volatilität / Range | Final-Bar | Rolling returns/ATR, gated by completeness; keine jährliche Hochrechnung für 1m-Forecast nötig. | Historischer Feed. |
| Regime / Wick-Pressure | Final-Bar & eingeschränkte Live-Vorschau | Trend / Range / volatile / unknown; deterministische Schwellen, kein automatisches Trade-Signal. | Echte Input-Daten. |
| Target Range | Final-Bar / begrenzter Preview-Takt | Konfigurierbarer Horizont, positive Preisgrenzen, transparente Annahmen. | Historische Daten, optional validiertes Forecast-Modell. |
| Directional Bias / Odds | Final-Bar; optional Vorschau separat | Normalisierte Faktoren; nur kalibrierter Modus liefert Wahrscheinlichkeiten. | Offline Kalibrierung, versioniertes Artefakt, Validierungsdaten. |
| Lokale Datenqualität | Event, Timer, Resume | Gap, Freshness, Warmup, Input-Validity und Degradation. | Serverhealth, Quell-Metadaten. |
| Read-only Position Preview (P2) | Tick aus passendem Preisfeed | Linearer unrealized PnL = signedQty * (mark-entry) * contractMultiplier; inverse/quanto nur mit expliziter Formel, Gebühren-/Funding-/Margin-Annahmen separat. | Offizielle Positionsdaten, Fill, Funding, Fees, Liquidation; bleibt maßgeblich. |

### 4.1 Warmup und Konsistenz

- 28 Kerzen sichtbar, nicht als Berechnungsfenster missverstehen. Initial z. B. 250–500 geschlossene echte 1m-Kerzen je nach längstem Feature-Lookback, plus aktuelle offene Kerze. Mindestzahl je Algorithmus definieren und durch Golden Fixtures testen. Keine EMA-/RSI-/ATR-Ausgabe, bevor deren benötigter Warmup erfüllt ist.
- Bei fehlenden authentischen Inputs: isoliert deaktivieren, niemals durch fiktive Null, synthetische Kerze oder erfundenes L2 ersetzen. Projection-/Odds-Guard hängt von den tatsächlich verwendeten Inputs ab.
- O(1)-Updates für rolling sums/EMA/RSI/ATR; Ringbuffer für Historie und begrenzte Rolling-Statistiken. Korrekturen können einen O(n)-Rebuild auslösen.
- Final State und Preview State strikt trennen. Aus dem letzten finalen Indikator-State plus aktueller Candle-Revision deterministische Vorschau erzeugen. Preview niemals in Rolling Windows committen.
- Cache-Key: MarketKey + Epoch + InputRevision/Watermark + AlgorithmVersion + ConfigHash + Mode (final/preview). Gleiches Resultat für Terminal/Stream, sofern Eingänge identisch sind.
- Sampling erlaubt bei zwischenzeitlichen visuellen Preisupdates, aber nicht beim Aggregieren bestätigter Trades, finaler Candles oder Sequenznummern.
- Statische Kalibrierungsparameter sind nur dann zu verwenden, wenn Schema, Region/Instrumentklasse/Horizont, Version, Validierungszeitraum und Gültigkeit passen. Unbekannte oder veraltete Modelle führen zum Bias-Modus.

### 4.2 Konkrete Spezifikation des Target Range Cone

**MVP: heuristische Volatilitätsbandbreite, nicht Konfidenzintervall.**

- Referenzzeitpunkt = letzte finale 1m-Candle; optional Live-Preview separat gestrichelt mit eigenem Timestamp.
- Default H = 5 Minuten, auswählbar 1/3/5/10/15m. Jeder Kegel beginnt an definiertem P0 > 0.
- ATR14 mit Wilder-Glättung auf finalen OHLC-Candles; TR=max(high-low, abs(high-prevClose), abs(low-prevClose)). ATR% = ATR/P0.
- Heuristischer Start: log-space band width w(h) = k * ATR% * sqrt(h), h ab 1 bis H, konfigurierbares k mit versionierter Default-Annahme. Mitte = P0 (neutraler Referenzpfad), upper=P0*exp(w(h)), lower=P0*exp(-w(h)); bei fehlendem gültigem ATR oder Überlauf keine Ausgabe. Ein optionaler deterministischer Drift-Term ist separat zu spezifizieren und zu evaluieren, nicht im MVP still einführen.
- `Upper/Lower` als erwartete **heuristische Bandgrenzen**, nicht sichere Bull/Bear-Targets. Prozentuale Distanz zum P0 sowie horizontbezogene Werte sichtbar. Widerstand/Support-Overlays dürfen die Volatilitätsgrenzen nicht unbemerkt umdefinieren.
- sqrt(h) ist eine Modellannahme und kann besonders bei Regimewechsel/Gaps falsch liegen. UI markiert `HEURISTISCH · 5m` statt z. B. `95% confidence`.
- Upgrade: empirische Quantile zukünftiger H-Minuten-Log-Returns oder Pfadextrema aus ausschließlich vergangenheitsbasierten, abgeschlossenen Trainingsfenstern. Klar festlegen, ob Band Endpunkt-Return oder Pfad-Max/Min abdeckt. Coverage und Intervallbreite pro Horizont/Regime out-of-sample messen; Coverage nicht mit Richtungstrefferquote verwechseln.

### 4.3 Directional Bias statt erfundener Wahrscheinlichkeiten

- MVP-Faktoren: EMA-Slope normalisiert durch ATR, RSI-Momentum, VWAP-Distanz, Candle-Body/Range, optional authentischer Volumendelta-/Book-Faktor.
- Jeder Faktor mit definierten skalierungsstabilen Grenzen (z. B. `clip(x,-1,1)`) und versioniertem Gewicht; fehlende optionale Faktoren sichtbar. Kein automatischer Wechsel zu falscher Prognose, wenn ein erforderlicher Faktor fehlt.
- Score b = Sum(w_i*f_i)/Sum(abs(w_i)) über freigegebene gültige Features, nur unter dokumentierter Missingness-Policy. [-1,+1], Schwellwerte für bearish/neutral/bullish. UI: `Bias bullish +0.42`, **kein 71%-Chance-Label**. Faktorinspektor zeigt Treiber, Beiträge und Datenalter.
- Die ursprünglich gewünschten Bull/Bear-% dürfen erst nach Definition des Ereignisses und Kalibrierung freigeschaltet werden: z. B. Return(P[t+H], P[t]) > 0 für Bull, <=0 für Bear (neutral/tie ausdrücklich definieren, alternativ drei Klassen mit eigener Summe). Keine Behauptung, dass Odds die Trefferwahrscheinlichkeit der Kegelgrenzen sind.
- Walk-forward/OOS: Sliding/Expanding Split, Purge/Embargo entsprechend Label-Horizont, keine Look-ahead-Leakage, Feature-Berechnung nur as-of t. Vergleich gegen naive Basisrate; Brier-Score, Reliability Curve, Log Loss, Coverage, Samples pro Regime und Driftprüfung. Mindeststichprobe/Schwellen vor Experiment festlegen, nicht nach Bestresultat auswählen.
- Ungültige Drift-/Calibration Checks: automatisch auf Bias zurückfallen. Backend kann ein geprüftes, versioniertes Kalibrierungsartefakt bereitstellen; Client führt Inference aus, Training/Validierung läuft offline oder backendseitig. Keine LLM-Abhängigkeit.

---

## 5. Reactive Runtime & Performance

### 5.1 Taktung trennen

| Update-Pfad | Startbudget | Verhalten |
|---|---|---|
| Market ingestion | Durch vorhandenen Feed vorgegeben | Alle Integritäts-relevanten Events verarbeiten; dedupe, gap detection. |
| Price Strip | Bis 10 Hz sichtbarer Update-Takt | Latest-value-wins nur für reine Darstellung; tabular nums. |
| Candle chart | Bis 10–20 Hz (messbar einstellen) | Imperative update der laufenden Serie; vollständiges replace nur Snapshot/Resync. |
| Countdown | 1 Hz | Nur Header aktualisieren; aus Serverzeit + monotonic local elapsed time. |
| Quant-Core final | Jede echte finale Revision | Deterministischer Commit; keine künstlich gedrosselte Final-Event-Verarbeitung. |
| Quant preview | Max. 2–4 Hz initial | Coalescing reversibler Zwischenstände; niedrige Priorität. |
| Quality state | Bei Event/Schwellenübergang | sofort sichtbare stale/offline states; keine Full-App-Renders. |
| Telemetrie | 30–60s / Fehlerbatch | Größen-/Ratenlimit, Retry mit Backoff, kein Telemetrie-Feedbackloop. |

Werte sind initiale Tunables; langsame Geräte und Broadcast-Profile dürfen Rendering weiter drosseln. Datenintegrität darf dadurch nicht sinken.

### 5.2 Rendering + Worker-Flow

- React (sofern vorhandener Stack) über `useSyncExternalStore` oder vorhandenen selectorfähigen Store, selektiv getrennt nach Price, Countdown, Candles, QuantReadModel und Health. Stabiler Snapshot, konsistente Revisionen über zusammengehörige Felder.
- Keine globalen React-Context-Werte mit jeder Tick-Änderung. Der Chart rendert nicht neu, nur weil sich Countdown oder Bias ändert.
- Chart-Adapter aktualisiert bestehende Serien/Primitive inkrementell. Kein `setData` für Tick-Updates; Zoom/Pan und Crosshair bleiben erhalten. Bei Symbolwechsel bewusst neues Viewport-Profil.
- Runtime nutzt Worker für Warmup, Replay, Window-Stats und aufwendigeren Quant-Compute, wenn Profiling Main-Thread-Belastung zeigt; reiner Core auch synchron testbar. Worker erhält Inputs in Batches mit `requestId, generationId, epoch, inputRevision`; Ergebnis atomar akzeptieren oder wegen alter Generation/Revision verwerfen.
- Ringbuffer, begrenzte Worker-Queue (Vorschlag max. 2 laufende Preview-Jobs + separate Queue/Verarbeitung für Final-Events), neueste Preview gewinnt. Bei Backpressure Final-Lücken → Resync. Keine unendlichen Buffers; große Payloads chunking/Typed Arrays erst bei gemessenem Bedarf.
- Lazy load beim ersten Aktivieren. Komponentenweise Error Boundary: Anker kann crashen, Hauptchart bleibt bedienbar. Retry remountet Feature; keine ungeplanten globalen Refreshes.
- Layout via ResizeObserver/Host-Slots; Cleanup von Subscriptions, Timern, Observern, Worker, Event-Listenern, requestAnimationFrame und AbortController.
- Visibility: Hidden tab → optional Preview/Render pausieren; wenn alle Subscriber hidden, Polling reduzieren, nur sofern Backend-Vertrag dies erlaubt. Resume → Freshness-/Sequence-Check. Aktive Livestream-/Broadcast-Ansicht aus Pause-Policy ausnehmen, sofern tatsächlich in Nutzung.
- Browser-Clock-Offset über Server-Time-Samples; Drift oder unplausible negative Restzeit → Resync. Countdown bei unbekannter Serverzeit als approximate kennzeichnen; niemals Fake-Streaming durch Ticker-Timer.

### 5.3 Reusage, Cache, Polling und Backend-Entlastung

- Ein Lease pro kanonischem Feed innerhalb desselben App-Kontexts, nicht pro Widget. Refcount verhindert Schließen des Feeds, solange Main Chart oder Anker abonnieren.
- Snapshot Cache im RAM mit LRU/TTL und Cap (Vorschlag 500 Bars pro aktives Instrument, 16 inaktive Keys / tatsächlichen Speicherbedarf messen); stale-while-revalidate nur sichtbar als stale und ohne Prognose.
- Bei wiederholtem Öffnen sofort qualifizierten Cache-State anzeigen; Refresh im Hintergrund. Kein Cache-Hit aus inkompatiblem Symbol/Source.
- Optional IndexedDB für nicht-sensitive Candle-Historie mit Schema-/TTL-Version und getrenntem Account-/Venue-Key; beim Start niemals `LIVE` behaupten. Keine persistierten Auth-Tokens oder sensitiven Positionsdaten.
- Push bevorzugen. Poll-only: Start z. B. 2s bei aktiver Ansicht, adaptiv entsprechend Rate Limit und Backend-Last, Grace Period und exponentieller Backoff 1–30s + Jitter; bei `Retry-After` frühestens nach zulässigem Zeitpunkt. Ein Refresh gleichzeitig pro Key; Burst-Requests dedupen.
- Mehrere Tabs: optional nach Messung SharedWorker oder BroadcastChannel mit Lease/Fencing und sauberem Failover; keine automatische Übertragung privater Positionsdaten. Ohne sichere Cross-Tab-Koordination ausdrücklich nur pro Tab dedupen.

---

## 6. Frontend Features, States & Behaviour

### 6.1 Live-Anker-UI

- Toolbar-Toggle **LIVE ANKER**, accessible pressed state; Inset-Schließen synchron zur Toolbar.
- Header: Symbol + Venue (bei relevantem Unterschied), `1M`, kompakter Health-Status, Zeit seit letztem echten Preis, Countdown, Expand/Collapse/Close.
- Price Strip: echte Preisquelle, tick-size-konform formatiert, current-open delta und optional previous-close delta eindeutig getrennt.
- Mini-Chart: 28 sichtbare finale/laufende echte Kerzen; aktuelle unfertige Kerze visuell differenzieren; Cone-Start (as-of letzter Schluss) und Horizont klar markiert. Gap-Markierung statt erfundener Kerze. Sichtbares Time-Axis-Label für das Ende des Horizonts.
- Quick Factor Strip: Regime, ATR%, Wick Pressure, Bias; bei fehlender Quelle als unavailable. Optional Bid/Ask Spread/Imbalance nur bei validiertem Feed. Keine Dekobadges.
- Odds/Bias-Leiste mit Detail-Panel: Faktoren, Gewicht, Datenalter, Mode, AlgorithmVersion; beschränkter Preview-Status. Kein animiertes Confetti oder Alarmton auf bloßen Scores.
- Horizon control 1/3/5/10/15m; Pending-Result nur bis neuer revisionierter Output ankommt. State zwischen Terminal und Livestream nach Host-Rechteprofil teilen; keine Änderung von Backend-Handelsparametern.
- Data Inspector (aufklappbar, Developer-Mode): Primary/Fallback, real/synthetic, LastSeq, letzte Exchange-/Server-/Client-Zeit, Cache Hit, GapCount, stream vs poll, Warmup Progress, Worker Lag. `Retry / Resync` rate-limited und idempotent.
- Traceable Read-Model: Snapshot-/AlgorithmVersion, `asOf` und Quality Flags auch für Debug-/Livestream-Overlay; gezielter JSON-Diagnoseexport ohne Secrets.
- P2 Replay Mode / Freeze: optional lokales Durchlaufen der bereits geladenen echten Candles mit fixiertem Uhr-/Horizon-Kontext. Sehr klar `REPLAY`, niemals LIVE. Keine historischen Signale senden.

### 6.2 UI-Zustandsmatrix

| Zustand | Anzeige | Quant-/Interaktionsverhalten |
|---|---|---|
| OFF | Kein Inset | Release Lease; Hauptchart unbeeinflusst. |
| INITIAL / Symbolwechsel | Skeleton, korrektes aktives Symbol | Keine alten Werte; Countdown ggf. approx. |
| WARMING | Echte Candles/Preis + Warmup n/N | Features erst bei ihrem gültigen Warmup. |
| FRESH_PRIMARY | LIVE, Source, Preisalter | Alle gültigen Features; Odds nur validiertes Modell. |
| FRESH_FALLBACK | FALLBACK + Datenalter | Nur bei geprüfter Quelle/Instrument/History; ggf. erneuter Warmup. |
| POLLING_FRESH | POLL + Updatealter | Keine irreführende Streaming-Anzeige, gültige Features möglich. |
| DELAYED | DELAYED + Alter | Prognose ausblenden oder eingefrorenen historischen Endpunkt eindeutig markieren, kein Live-Odds-Update. |
| GAP / RESYNC | RESYNCING, kompakter Retry | Letzten bekannten Preis als frozen/stale, keine live Projektion. |
| STALE / OFFLINE | DISCONNECTED / STALE + Alter | Read-only LKG (last known good), keine neue Projektion. |
| SYNTHETIC | SYNTHETIC, Quelle/Grund | Kein Forecast bzw. keine echten Odds; klar getrennte Synthetic-Darstellung oder ausblenden. |
| UNSUPPORTED / ERROR | Konkreter Hinweis + Retry sofern sinnvoll | Fehler lokal isolieren, keine Endlosschleife. |
| REPLAY (P2) | REPLAY + Zeit | Simulierter Playback-Takt, kein Live. |

Freshness-Schwellen pro Stream-Typ/Instrument nach Provider-Heartbeat und SLA definieren. Startvorschlag: Quote-/Trade-Feed delayed nach 3s, stale nach 10s **wenn** kontinuierliche Updates zu erwarten sind; Candle-Feed erwartet Final-Close + Toleranz (z. B. 5s), nicht jeden Tick. Heartbeat beweist Transport, nicht frischen Preis. Inaktivität eines illiquiden Instruments getrennt von Transportausfall behandeln; immer Preisalter anzeigen.

### 6.3 Layout, Interaktion, Livestream

- Floating Slot rechts innerhalb des Chart-Containers, mit Abstand zu Toolbar, Preisachse/Legende und Statuszeile. CSS Grid/absolute Slot + container-relative Größen; kein Layout Shift beim Toggle.
- Responsive Ausgangsgröße ca. 300–360 px Breite; bei engen Viewports Mini-Mode (Preis, Delta, Timer und komprimierter Chart) bzw. Docking/Collapse statt Überdecken kritischer Inhalte. Voller Kegel in Expand-Mode.
- Pointer-/Wheel-/Pinch-Events ausschließlich über Inset abfangen, sofern dort Interaktion beabsichtigt; außerhalb normale Chartsteuerung. Stop-Propagation nicht global; Escape schließt, Tab-Reihenfolge sinnvoll, Fokus wird zum Toggle zurückgegeben.
- Drag/Resize optional begrenzt auf sichere Chart-Bounds; Position je Profil persistieren, nicht aus Bildschirm-Pixeln auf andere Größen übertragen. Reset Anchor verfügbar. Reduced Motion respektieren; Status nicht ausschließlich über Farbe kommunizieren.
- FULL / FOCUS / SPLIT erhalten explizite Slot-Mappings. Stream-Modus read-only, stabile Textbreite, keine ausgeklappten Controls/Debug-Details, definierter Safe Area. Keine Credentials, Positionsdaten oder internen Diagnosewerte in öffentlicher Broadcast-Ansicht ohne ausdrückliche Freigabe.
- Preferences `liveAnker:v2`: enabled (ggf. getrennt pro Host-Profil), horizon, sizeMode, anchorPosition, optional factor visibility. Schema validieren, v1-Toggle migrieren, kaputte Settings auf sichere Defaults. Kein Speichern jedes Ticks.

---

## 7. Implementation Roadmap / Abnahmepunkte

Vor Start: Projektstruktur, Chart-Bibliothek, App-Shell, vorhandener Datafeed, Transport, Candle-Schema, Symbolmapping und vorhandene Tests inspizieren. Unbekannte Dateipfade/API-Namen in diesem Plan sind Vorschläge, keine behaupteten vorhandenen Interfaces.

| Phase | Arbeitspaket | Abnahme / Exit Gate |
|---|---|---|
| P0.0 | Repo-Audit + ADR: vorhandene Module, Feed-Contract, Price-/Venue-Key, Update-Verhalten, Baseline-Profiling. | Architekturkarte und Baseline; keine doppelte Infrastruktur. |
| P0.1 | Market-Contracts + Health State + Shared Hub; Snapshot, Delta/Poll, Leases, Resync, epoch/generation guards. | Ein Feed je Key pro App-Kontext, Replay reproduzierbar, keine Symbol-Leaks. |
| P0.2 | Quant Core und Golden Fixtures; Delta/Countdown, Wick, ATR, EMA, RSI, VWAP, Warmup und Synthetic-Guards. | Full recompute = incremental innerhalb definierter Toleranz; Final/Preview sauber getrennt. |
| P0.3 | Live-Anker-Microfrontend, Chart-Adapter, Header, 28 Candles, Cone, Bias/Quality, Error Boundary. | Terminal und Stream funktionieren; keine Änderung an Execution; Layout Tests bestanden. |
| P1.1 | Selector Store, Worker, coalescing, lazy load, cache limits, Telemetrie, adaptive Polling. | Messbare Verbesserung vs. Baseline, keine Integritätsregression. Worker bei nachgewiesenem Nutzen aktivieren. |
| P1.2 | Data Inspector, Faktor-Details, Horizon, Mini-Mode, persistente Prefs, accessibility. | Freshness-/Resync-/Error-Zustände nachvollziehbar und E2E geprüft. |
| P1.3 | Kalibrierungs-/Walk-forward-Pipeline (separat), versioniertes Odds-Artefakt, Shadow-Evaluation. | Vorab definierte Gütekriterien erfüllen; sonst Bias-only als produktiver Default. |
| P2 | Scenario Lab, Replay/Freeze, optionale read-only Execution Preview, Cross-Tab Sharing. | Separat feature-gated; korrekte Isolation, kein Einfluss auf live Execution und Scope. |

### 7.1 Feature Gates & Rollout

Flags `liveAnkerEnabled`, `liveAnkerSharedHub`, `liveAnkerWorker`, `liveAnkerRange`, `liveAnkerCalibratedOdds`, `liveAnkerScenarioLab`. Flags verwenden vorhandenes Config-System; niemals clientseitige Flags als Auth-/Entitlement-Schutz betrachten.
1. Dev/fixture → lokale Replay → read-only Shadow Mode (alte vs. neue Derived Metrics bei gleichem, geprüftem Input).
2. Aktivierung im Terminal für begrenzte Testgruppe; Livestream später.
3. Gates anhand Fehlerquote, FeedFreshness, p95 Render/Compute und Gap Recovery. Rollback gezielt per Feature Flag; alter Chart bleibt intakt. Backend-Vertragsänderungen additive, schema-versioniert.
4. Dokumentation: Decision Log, Quant Formula Versionen, Data Contract, bekannte Einschränkungen und Diagnose-Runbook.

### 7.2 Testmatrix (Definition of Done)

**Unit / Property / Golden**
- OHLC-Validierung, Candle-ID und UTC-Minutenwechsel, Ticksize-Rundung, fehlende/0 Volumen, doji, Lücken, extreme returns, NaN/Infinity.
- Dedupe, out-of-order Events, korrigierte Final-Candles, Epoch-Wechsel, Snapshot + Buffered Delta.
- EMA/RSI/ATR/VWAP und Wick-Faktoren: feste Referenzfixtures, deterministisches Recompute vs. inkrementelle Berechnung mit deklarierter Input-/Numeric-Toleranz.
- 1.000 Preview-Updates auf derselben Candle dürfen Final-State nicht mutieren. Final-Commit genau einmal pro Revision; Korrektur deterministisch nachberechnen.
- Cone: positive Preise, lower <= middle <= upper, deterministisch und korrekt nach Horizont; bei ungültigen erforderlichen Inputs kein Output.
- Odds: Summe gemäß Klassendefinition und gültigem Modell; ohne Kalibrierung kein Prozent-Probability-Label.

**Integration / Replay**
- Zwei Komponenten abonnieren denselben Key → genau ein Hub-Snapshot/Feed im Normalfall, Feed bleibt bis zum letzten Release offen.
- 1m-Hauptchart und Live-Anker nutzen kanonische Daten gemeinsam; 15m/1h-Hauptchart und Anker synchron im Symbolkontext, keine falsche Venue/Price Type.
- Replay normaler, doppelter, verlorener und verspäteter Events; synthetische Kerze im Lookback, Provider-Failover, Snapshot-Resync, Browser-Resume. Gleicher finaler Read Model Hash bei identischer Eventsequenz.
- A→B→A rascher Symbolwechsel mit verspätetem alten HTTP/Worker-Resultat: kein fremder Preis, keine falschen Odds, kein offener Lease-Leak.
- Poll ohne Push, 429/5xx/offline, Retry-After, Backoff, Verbindungswiederkehr; kein Request- oder Telemetrie-Sturm.

**E2E / UX**
- Terminal 1m/15m/1h/4h; Livestream FULL/FOCUS/SPLIT; Toggle, Close, Horizon, Settings, Resize, Reopen, Page reload, Keyboard/Escape, Mouse/Touch, Reduced Motion.
- Kein unbeabsichtigtes Panning/Zoom im Hauptchart über interaktivem Inset; außerhalb funktioniert dessen Bedienung unverändert. Kein versteckter Overlay-Inhalt; Achsensichtbarkeit und Broadcast-Safe-Area prüfen.
- Datenqualität und Label verifizieren. Offline/Synthetic/Replay/Delayed niemals als frisches Live labeln. Synthetic/fehlende Pflichtinputs niemals als gültige Prognose darstellen.
- Fehler im Anker oder Worker darf Hauptchart, Signal-UI, Ledger und Backend-Execution nicht blockieren. Bestehende Order-/Positions-Regressionstests müssen weiterhin grün sein.

**Performance / Ressourcen (vorgeschlagene Zielwerte, nach Baseline bestätigen)**
- p95 Event-Empfang im Client → Price Strip sichtbar <= 150ms im aktiven Tab bei Referenzlast; separat Exchange-to-client Alter messen.
- p95 finaler Bar-Event → aktualisierte lokale Quant-Ausgabe <= 250ms bei 500 Bars / einem aktiven 1m-Feed (Warmup/Replay separat messen).
- Kein Main-Thread Long Task >50ms durch normale Live-Anker-Updates während eines 15-Minuten-Referenztests; Main-Chart-Panning im Zielbudget, FPS/Frame-Time vergleichen mit Baseline.
- Ein aktiver Upstream-/API-Feed je Key pro Hub; kein zusätzlicher Forecast-API-Aufruf pro Tick. Backend-RPS und Bytes bei identischen Test-Szenarien tatsächlich messen.
- 100 Mount/Unmount-/Symbolwechsel, Reconnect-Chaos und 60-Minuten-Soak: stabile Subscriptions, keine monotone Heap-/Timer-/Worker-Zunahme; Memory-Cap und Queue-Limits einhalten.
- Tests bei Burst (z. B. 100 Events/s für 60s im Fixture), langsamer CPU/Netzwerklast und Hintergrund-/Resume-Szenario.
- Projektinterne Lint-, Typecheck-, Build- und Test-Kommandos ausführen; `lint_applet` / `compile_applet` nur falls tatsächlich verfügbar. CI muss Build, Unit, Replays und E2E Smoke als Pflicht-Gates prüfen.

### 7.3 Observability / Release Checklist
- Dashboard/Logs für `feed_subscriptions`, `dedupe_hits`, `gap_detected`, `resync_count`, `event_age_ms`, `quant_duration_ms`, `worker_queue_lag_ms`, `render_latency_ms`, `drop_preview_count`, `stale_duration_ms`.
- Dimensions: AlgorithmVersion, Provider-Klasse, Transport, Host-Profil; Instrument nur im notwendigen Umfang, keine hochkardinalen unkontrollierten Labels. Rate-limited Debug.
- UI-Fallback, Feature-Rollback, Replay-/Fixture-Reproduzierbarkeit dokumentiert; Release mit Messdaten, bekannten Limits und offenen P2-Punkten.

---

## 8. Explizite Non-Goals / Sicherheitsgrenzen

- Kein neuer Strategiebot, Auto-Order, TradingView-Alert, Hebel-/Sizing-Override, Pionex-Broker-API-Call oder Änderung vorhandener Execution.
- Keine künstlichen Fills, Positionswerte, L2-Daten, Volumendeltas oder Forecast-Wahrscheinlichkeiten.
- Keine API-Secrets oder Brokercredentials im Browser; Backend-Auth, ACL und Risk Rules bleiben verbindlich. Alle serverseitigen Eingaben validieren; clientseitige Werte sind nicht vertrauenswürdig.
- Keine unabhängigen Frontend-Deployments ohne nachgewiesenen Bedarf oder klare Ownership.
- Keine serverseitige historische Datenhaltung im Browser ersetzen, keine unbegrenzte Cache-Persistenz, kein persistiertes Live-Label.
- Kein Versprechen, dass der Target Range Cone tatsächliche Bewegungen vorhersagt. Visuelle/heuristische Indikation bleibt klar vom evaluierten Forecast und tatsächlichen Handel getrennt.

## 9. Inputs, die vor Implementierung geprüft werden müssen

1. Tatsächlicher Repo-/Applet-Stack, Chartbibliothek, State-Management, bereits vorhandener Feed-Hub, API-/WS-/SSE-Fähigkeiten.
2. Roh-Candle-Semantik (Trade/Mark/Index, echte OHLC vs. abgeleitete HA), Provider-Fallback-Regeln und Symbolmapping.
3. Möglichkeit von Snapshot-Cursor/Revisions-/Final-Flags. Wenn nicht vorhanden: minimales additives Backend-Contract-Upgrade oder konservativer Poll-only-Modus; keine scheinbar garantierte Sequenzintegrität ohne Grundlage.
4. Feed-/UI-Baseline, Hardwareprofile und Livestream-Auflösung. Performance-Budgets ggf. nach Messung anpassen.
5. Gewünschte Freshness Schwellen, Forecast-Horizonte und Odds-Klassendefinition; Walk-forward-Daten und Model-Kalibrierungsnachweise vorhanden?
6. Ob P2-Funktionen (Scenario Lab, Position Preview, Cross-Tab Shared Feed) tatsächlich benötigt werden. Sie sind bewusst nicht für MVP freigegeben.

**Empfehlung zur Reihenfolge:** zuerst Feed-Sharing + Data Integrity + Quant Core, dann Inset, danach Runtime-Optimierung und kalibrierte Odds. Die beste UI hilft nicht, wenn sie einen falschen oder veralteten Preis mit hoher Reaktionsgeschwindigkeit präsentiert.
