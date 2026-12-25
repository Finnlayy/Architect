# Zentraler Context-Aware Funkspruch-Agent für alle Sprachansagen

Alle Sprachausgaben werden auf einen einzigen zentralen Ansage-Agenten umgestellt, der die gesamte Markterzählung samt Trendwechseln, offenen Prognosen und eigenen Vor-Ansagen im Gedächtnis behält und daraus ultraknappe Funksprüche für unterwegs formuliert — gesteuert über drei direkte Aktions-Buttons im Voice Desk.

## Festgelegte Umsetzungs-Skills (Verbindlicher Rahmen)

Vor der Umsetzung wurden die passenden Fach-Skills geprüft und als verbindliche Architektur-Leitplanken festgelegt:

- **`gemini-api` (inkl. `speech_and_audio`)**: Steuert den einen zentralen Funkspruch-Agenten strikt serverseitig über `gemini-4-hydrogen` (`ThinkingLevel.LOW` + strukturiertes JSON-Schema für Funkspruch und Gedächtnis-Fortschreibung), bindet `gemini-3.5-transcribe` als zuverlässigen Server-Fallback für den Mikrofon-Sprach-Prompt ein (falls Browser-Spracherkennung im iFrame blockiert ist), nutzt `gemini-3.8-flash-lite-tts` (`v1beta`) für die Sprachausgabe und meldet API-/Kontingentlimits ehrlich statt sie hinter starren Standardtexten zu verbergen.
- **`frontend-design` (Domain: SaaS & Dashboards)**: Hält die drei neuen Steuer-Buttons und die Anzeige der aktiven Sprach-Anweisung strikt einzeilig, kontraststark (`>= 4,5:1`) und ohne Pill-Clutter oder verschachtelte Boxen im bestehenden dunklen Studio-Raster (`#07090E` / `#0C1017` / `#1B2230`), ohne unnötige Telemetrie-Leisten hinzuzufügen.
- **`application-performance` & `securecoder-persona`**: Begrenzt das Agenten-Gedächtnis fest (rollende Historie & Symbol-Arcs ohne Speicherwachstum), filtert im Modus „Nur kritische Warnungen“ bereits vor jedem Modell-Aufruf zur Kontingent-Schonung und hält API-Schlüssel sowie Eingabevalidierung konsequent serverseitig.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Alle vier Kernvorgaben aus der Abstimmung sind eingearbeitet. Durch die Skill-Prüfung wurde zudem sichergestellt, dass der Mikrofon-Sprach-Prompt (Button 3) auch dann zuverlässig funktioniert, wenn der Browser keine eigene Spracherkennung zulässt (`gemini-3.5-transcribe` Audio-Fallback).

- **Bestätigte Entscheidung 1 — Ultraknapper Funkspruch-Stil**: Jede Ansage liest sich wie ein direkter Funkspruch für unterwegs (1 bis maximal 2 ultrakurze Sätze ohne Prozentzahlen, Dollarpreise oder Trading-Jargon), mit klarem Anschluss an vorherige Aussagen.
- **Bestätigte Entscheidung 2 — Ein einzelner Agent für alles**: Markt-Updates, Ausbruchswarnungen, Invalidierungen, 15-/30-Minuten-Checks, Digest-Meldungen, 30-Minuten-Briefings, Debatten-Urteile und Antworten auf Sprachbefehle laufen ausnahmslos durch diesen einen zentralen Agenten (keine separaten Vorlagen-Stimmen mehr).
- **Bestätigte Entscheidung 3 — Vollständiges Sitzungs- & Trendwechsel-Gedächtnis**: Der Agent kennt den laufenden Erzählbogen der Sitzung — was er vorher zu welchem Symbol gesagt hat, wie sich Trends seitdem gedreht haben (`bullisch -> invalidiert -> bärisch`) und welche Prognosen offen oder abgeschlossen sind.
- **Bestätigte Entscheidung 4 — Drei direkte Steuer-Buttons & Limit-Verhalten**:
  1. **Aus Gedächtnis neu**: Erzeugt auf Knopfdruck sofort eine frische, zusammenhängende Einordnung aus dem aktuellen Agenten-Gedächtnis und den Live-Daten.
  2. **Nur Warnungen**: Schaltet auf reine kritische Warnungen und Klartext um; bei einem KI-Kontingentlimit bleibt unkritische Routine komplett stumm statt endlose Standardtexte abzuspielen, während kritische Brüche kurz im Klartext gemeldet werden und der Limit-Status ehrlich sichtbar bleibt.
  3. **Sprach-Prompt (Mikrofon)**: Aktiviert das Mikrofon für freie gesprochene Anweisungen des Nutzers; der Agent übernimmt den Wunsch in seinen laufenden Prompt und antwortet direkt darauf.

---

## 1. Overview & Core Concept

- **What It Does**: Sämtliche bisherigen Einzel-Generatoren (Feed-Bündel, 30-Min-Takeaway-Ansagen, Loop-1-Debatten-Sätze sowie Invalidierungs-/15-/30-Minuten-Vorlagen) werden abgelöst und in **genau einem zustandsbehafteten Funkspruch-Agenten** vereint. Vor jeder Ansage prüft der Agent sein strukturiertes Sitzungsgedächtnis (vorherige Aussagen, Trendwechsel je Symbol, aktive Prognosen, laufende Nutzer-Direktive) und formuliert nur dann einen ultraknappen Funkspruch, wenn er wirklich etwas Neues zum bisherigen Faden beiträgt — und knüpft dabei sprachlich direkt an seine eigenen Voraussagen an.
- **Target Audience / Persona**: Trader unterwegs ohne Blick auf den Bildschirm, die auf kurze, verlässliche und aufeinander aufbauende Funksprüche angewiesen sind.
- **Key Value**: Echter gedanklicher Faden über die gesamte Sitzung statt isolierter Satzbausteine — inklusive sofortiger Steuerung per Knopfdruck und freiem Sprach-Prompt.

---

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Zusammenhängende Funksprüche mit rotem Faden**:
     - *Erste Meldung*: „Bitcoin zieht auf Pionex sauber nach oben an — Ausbruch läuft.“
     - *Spätere Revision*: „Update Bitcoin: Ausbruch von vorhin verpufft, Kurs dreht zurück — erstmal abwarten.“
     - *Trendwechsel danach*: „Anschluss an vorhin bei Bitcoin: Nach dem Fehlausbruch übernimmt jetzt Druck nach unten.“
  2. **Die 3 neuen Agenten-Buttons (synchron im Studio- & Seitenleisten-Voice-Desk)**:
     - **Button 1 — `Aus Gedächtnis neu`**: Sendet sofort den aktuellen Live-Marktstand zusammen mit dem gesamten Agenten-Gedächtnis an den zentralen Agenten und spricht ein frisches, kontextbezogenes Update.
     - **Button 2 — `Nur Warnungen` (Kippschalter)**: Aktiviert den strengen Klartext-/Warn-Filter. Im normalen Betrieb wie auch bei einem KI-Limit werden nur noch kritische Warnungen (gebrochene Prognosen, echte Trendwechsel, starke Ausbrüche) durchgelassen; ruhige oder unwichtige Routine bleibt komplett stumm.
     - **Button 3 — `Sprach-Prompt` (Mikrofon)**: Startet die Spracheingabe für freie Nutzer-Prompts (z. B. *„Fokus nur noch auf Solana und Bitcoin“*, *„Was hat sich seit meiner letzten Meldung gedreht?“*, *„Ab jetzt noch kürzer melden“*).
       - Erkennt sowohl Live-Transkripte über Browser-Spracherkennung als auch kurze Aufnahmen über `gemini-3.5-transcribe` als verlässlichen Fallback.
       - Versteht freie Sätze als Prompt-Anweisung an den Agenten (abseits fester Kurzbefehle wie Pause/Skip/Replay), speichert die Vorgabe sichtbar im Gedächtnis und löst sofort eine passende Antwort aus.
  3. **Aktive Direktive & ehrlicher Limit-Hinweis**: Ist eine gesprochene Nutzer-Vorgabe aktiv, erscheint sie kompakt als einzeilige Info mit Löschen-Button unter der Steuerleiste. Tritt ein KI-Limit auf, zeigt der Voice Desk den ehrlichen Hinweis an, ohne eine echte KI-Generierung vorzutäuschen.

- **Visual Identity & Cockpit Integration**:
  - Einheitliche einzeilige Steuer-Buttons (`whitespace-nowrap shrink-0`, feiner 1px-Rahmen, eindeutige Textlabels plus Icon — keine reine Farb-Signalisierung, keine Pill-Chips, keine verschachtelten Boxen).
  - Jede ausgesprochene Meldung wird inklusive ihrer erkannten Gedächtnis-Verknüpfung (z. B. Trendwechsel, Revision, Sprach-Prompt-Antwort) sauber in die bestehende Broadcast-Historie eingetragen.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Zentrale Autorität eines einzelnen Agenten über alle Ausgabekanäle**:
  - *Chosen Approach*: Jeder Sprach-Anlass (Live-Feed, 30-Min-Report, Debatten-Ergebnis, Invalidierung/15m/30m-Check, Sprach-Prompt) übergibt strukturierte Ereignisdaten an denselben zentralen Agenten-Endpunkt, statt eigene Sätze vorzuformulieren.
  - *Why*: Garantiert einheitlichen Funkspruch-Ton, volle Kontext-Kohärenz und schließt Doppel- oder Widerspruchsansagen zwischen Modulen aus.
  - *Alternatives Considered*: Einzelne Stellen nachträglich patchen — verworfen, weil dadurch immer wieder unverbundene Satzbausteine durchrutschen.

- **Decision 2 — Strukturierte Markt-Erzählung & Trendwechsel-Kette im Gedächtnis**:
  - *Chosen Approach*: Das Agenten-Gedächtnis speichert (a) eine fortlaufende Sitzungs-Zusammenfassung (`marketStorySummary`), die vom Agenten bei jedem Funkspruch mit einem Satz fortgeschrieben wird, (b) Trendwechsel-Ketten je Basis-Symbol (`UP -> INVALIDATED -> DOWN`), (c) die letzten 20 Funksprüche mit Anlass/Ausgang und (d) die aktive Mikrofon-Direktive.
  - *Why*: Selbst nach 20+ Minuten weiß der Agent exakt, was sein letzter Stand zu einem Coin war und ob die neue Bewegung eine Bestätigung, eine Korrektur oder eine komplette Umkehr ist.
  - *Alternatives Considered*: Ungefilterten Chat-Verlauf mitsenden — verworfen wegen wachsendem Kontext-Ballast und Latenz.

- **Decision 3 — Hybrid-Mikrofon für den Sprach-Prompt (`SpeechRecognition` + `gemini-3.5-transcribe`)**:
  - *Chosen Approach*: Primär sofortiges Streaming über die Browser-Spracherkennung; falls diese blockiert ist oder nicht unterstützt wird, automatische Push-to-Talk-Aufnahme mit serverseitiger Transkription über `gemini-3.5-transcribe`.
  - *Why*: Browser-STT scheitert in eingebetteten Preview-Fenstern häufig; der zweigleisige Ansatz garantiert, dass Button 3 überall zuverlässig funktioniert.
  - *Alternatives Considered*: Ausschließlich Browser-`SpeechRecognition` — verworfen wegen fehlender Zuverlässigkeit im iFrame.

- **Decision 4 — Kontingent- & Klartext-Schutz statt Floskel-Schleifen**:
  - *Chosen Approach*: Im Modus „Nur Warnungen“ oder bei einem `429`-Limit der KI-API werden unkritische Routine-Meldungen blockiert; bei echten kritischen Warnungen oder manuellem „Aus Gedächtnis neu“ erzeugt eine kompakte Gedächtnis-Logik einen einmaligen Klartext-Funkspruch samt sichtbarem API-Hinweis.
  - *Why*: Beseitigt das Gefühl, „er redet immer noch dasselbe“, selbst wenn die KI-Quote ausgeschöpft ist.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

- **Architecture & Data Flow Diagram**:

```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │                 Ereignisse & 3 Agenten-Buttons (Client)             │
  │                                                                     │
  │  [ Feeds / 15m-30m Checks / Briefings / Debatten-Urteil ]           │
  │  [ Button 1: Aus Gedächtnis neu ]                                   │
  │  [ Button 2: Nur Warnungen (criticalOnlyMode Toggle) ]              │
  │  [ Button 3: Sprach-Prompt (Mic STT + Audio-Clip Fallback) ]        │
  └──────────────────────────────┬──────────────────────────────────────┘
                                 │
                                 ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │       Zentraler Context-Aware Funkspruch-Agent (Server API)         │
  │                                                                     │
  │  Sitzungs-Gedächtnis (rollend begrenzt):                            │
  │   ├─ marketStorySummary (laufende Gesamt-Erzählung)                 │
  │   ├─ symbolArcs (Richtungskette & Trendwechsel je Symbol)           │
  │   ├─ dispatchHistory (letzte 20 Funksprüche inkl. Ausgang)          │
  │   └─ activeUserDirective (aktueller Sprach-Prompt des Nutzers)      │
  │                                                                     │
  │  1) Sprach-Prompt-Transkription (falls Audio): gemini-3.5-transcribe│
  │  2) Funkspruch-Synthese: gemini-4-hydrogen (JSON: spokenText,       │
  │     updatedStory, trendShiftDetected, shouldSpeak)                  │
  │     └─ Bei Limit / Ausfall: ehrlicher Status + Klartext nur bei     │
  │        kritischer Warnung oder manuellem Knopfdruck                 │
  └──────────────────────────────┬──────────────────────────────────────┘
                                 │ Funkspruch + aktualisiertes Gedächtnis
                                 ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │       Voice Output (`gemini-3.8-flash-lite-tts` / Browser)          │
  │   Spricht Funkspruch · speichert Kontext · überwacht Prognose-Bruch │
  └─────────────────────────────────────────────────────────────────────┘
```

- **Data Model & State**:
  - **Zentrales Gedächtnis-Objekt (`VoiceAgentMemoryState`)**: Hält die laufende Sitzungs-Erzählung, Symbol-Arcs mit Trendwechsel-Zählern, die letzten 20 Funksprüche (inkl. Zeitstempel, Symbol, Richtung, Phase und Text) sowie die optionale aktive Nutzer-Anweisung. Client- und Server-Zustand bleiben nach jeder Antwort synchron.
  - **Steuer-Flags**: `criticalOnlyMode` („Nur Warnungen“), `isVoicePromptListening` (aktiver Sprach-Prompt-Aufnahmemodus) und `activeUserDirective` (aktuell gültige Nutzer-Vorgabe) steuern sowohl das Vorab-Filtern im Client als auch die Prompt-Führung auf dem Server.

- **Interactive Component & State Mapping**:
  - **Button 1 („Aus Gedächtnis neu“)** ruft den zentralen Agenten im Modus `MEMORY_REBUILD` mit frischem Live-Marktüberblick auf, umgeht Ruhe-Sperren für diesen einen Klick und aktualisiert Historie sowie Erzählbogen.
  - **Button 2 („Nur Warnungen“)** toggelt `criticalOnlyMode`; eingehende Ereignisse ohne kritischen Warn-Status (`INVALIDATED`, `STILL_INVALIDATED`, starker Ausbruch/Umkehr) werden im Client verworfen, bevor sie eine Queue oder API belegen.
  - **Button 3 („Sprach-Prompt“)** öffnet das Mikrofon im Modus „Freier Sprach-Auftrag“: erfasst den gesprochenen Satz (per Live-STT oder Aufnahme-Transkription via `gemini-3.5-transcribe`), setzt ihn als aktive Direktive (oder beantwortet eine direkte Rückfrage sofort), synchronisiert ihn mit dem Server-Gedächtnis und spricht unmittelbar den passenden Funkspruch aus.
