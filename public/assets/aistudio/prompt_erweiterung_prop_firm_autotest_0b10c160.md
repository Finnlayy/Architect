# Prompt-Erweiterung: Konfigurierbarer Autotest, Realismus-Validierung, Setup-Speicher & Live-Paper-Modus

Kopiere den folgenden Abschnitt direkt in deinen bestehenden Haupt-Prompt (oder gib ihn als Follow-up-Anweisung an deinen Coding-Assistenten):

## 📋 Direkt einsetzbarer Prompt-Baustein

> **Erweiterung des Prop-Firm-Challenge-Autotests & Live-Paper-Modus:**
>
> **1. Konfigurierbarer Autotest ($N$ Durchläufe):**
> Füge im Bereich der *Prop Firm Challenges* beim **Autotest** eine Auswahlmöglichkeit (z. B. ein Dropdown-Menü oder Schnellwahl-Buttons wie `10x`, `50x`, `100x`, `500x`, `1.000x` sowie ein optionales benutzerdefiniertes Eingabefeld) hinzu, mit der der Nutzer festlegen kann, wie oft der Autotest hintereinander ausgeführt werden soll ($N$ Durchläufe).
>
> **2. Realistische & validierte Monte-Carlo-Simulationslogik:**
> * **Unabhängige Pfade:** Bei **jedem einzelnen Durchlauf** ($i = 1 \dots N$) muss ein komplett neuer, unabhängiger Monte-Carlo-Pfad generiert werden (vollständiger Reset von Kontostand, High-Water-Mark und Tages-Drawdown).
> * **Reale Markt-Friktionen & Validierung:** Die Simulation darf keine idealisierten "Laborwerte" liefern, sondern muss realistisch validiert sein:
>   * **Transaktionskosten:** Berücksichtige zwingend Spread, Kommissionen und realistische Slippage pro Trade, damit Scalping- oder High-Frequency-Setups nicht künstlich zu gut abschneiden.
>   * **Strikte Prop-Firm-Regelprüfung (Intraday/Trade-by-Trade):** Prüfe bei *jedem einzelnen Trade* (inkl. laufendem Unrealized Drawdown / MAE), ob das **Daily Loss Limit** oder der **Max Overall Drawdown** (statisch oder Equity-Trailing) verletzt wurde. Sobald ein Limit berührt wird, gilt der Durchlauf sofort als gescheitert.
>   * **Losing-Streaks & Fat Tails:** Nutze eine realistische Varianz (keine starre Gleichverteilung), sodass auch realistische Verlustserien (Clustering) und Ausreißer auftreten.
>   * **Statistische Konfidenz / Validierungs-Badge:** Bewerte das Gesamtergebnis nach $N$ Runs automatisch (z. B. *Validiert / Robust* ab einer definierten Pass-Rate und Mindestanzahl an Runs wie $N \ge 100$, *Hohes Risiko*, oder *Nicht bestanden*) und zeige den **Erwartungswert (EV)** sowie das **95%-Konfidenzintervall** der Pass-Rate an.
>
> **3. Gesamtauswertung der $N$ Durchläufe:**
> * **Pass-Rate (%):** Anteil bestandener vs. gescheiterter Challenges (aufgeschlüsselt nach Grund: *Daily Loss* vs. *Max Drawdown* vs. *Zeitlimit/Mindesthandelstage*).
> * **Dauer & Payout-Metriken:** Ø Anzahl an Trades/Handelstagen bis zum Bestehen sowie durchschnittlicher Profit nach Abzug der Challenge-Gebühr.
> * **Chart-Visualisierung:** Darstellung repräsentativer Equity-Kurven (z. B. Median-Pfad, 10%-Worst-Case-Pfad, 90%-Best-Case-Pfad) sowie Möglichkeit, einzelne Runs zu inspizieren.
>
> **4. Speichern von Runs & Strategie-Challenge-Matching (Persistenz):**
> * Füge eine Funktion **"Ergebnis & Strategie-Setup speichern"** (gespeichert in der lokalen Datenbank / dem lokalen Backend bzw. `localStorage`) hinzu.
> * Beim Speichern werden alle **Strategie-Parameter** (Win-Rate, RRR, Risiko pro Trade, Trades/Tag, Fees/Slippage), die **exakten Challenge-Regeln** (Anbieter/Name der Challenge, Kontogröße, Profit Target, Max DD, Daily DD, Trailing-Typ) sowie die **validierten Autotest-Kennzahlen** (Pass-Rate, Anzahl Runs $N$, Ø Dauer, Validierungs-Status) untrennbar miteinander verknüpft abgelegt.
> * **Übersicht / "Verifizierte Setups"-Tab:** Erstelle eine übersichtliche Liste/Tabelle aller gespeicherten Setups, in der man sofort sieht: *"Strategie X hat Challenge Y mit Z % Pass-Rate bestanden"*.
> * **1-Klick-Laden & Vergleichen:** Gespeicherte Setups müssen sich mit einem Klick wieder in den Simulator laden oder direkt in den **Live-Paper-Modus** überführen lassen.
>
> **5. Lokaler / Serverinterner Live-Paper-Trading-Modus ("Live-Challenge-Simulation"):**
> * Füge einen eigenen Modus **"Challenge im Live-Paper-Modus starten"** hinzu, in dem der Nutzer eine beliebige (oder zuvor gespeicherte & validierte) Kombination aus Strategie und Prop-Firm-Challenge in Echtzeit durchspielen kann.
> * **100 % Lokal / Serverintern:** Die gesamte Ausführung, Order-Verwaltung, Kontostandsberechnung und Regelüberwachung findet ausschließlich intern auf dem eigenen Server bzw. lokal statt (keine Anbindung an echte Broker-Live-Konten, keinerlei externes Kapitalrisiko).
> * **Echtzeit-Simulation:** Nutze eingehende Live-Marktdaten (z. B. bestehender Preis-Feed / WebSocket / Tick-Stream der App) oder einen realistischen Echtzeit-Tick-Simulator, um Trades der Strategie live zu eröffnen, mit SL/TP sowie realem Spread, Kommissionen und Slippage zu managen und die Equity-Kurve in Echtzeit zu aktualisieren.
> * **Live-Prop-Firm-Wächter (Rule Engine):** Ein Hintergrundprozess auf dem Server überwacht kontinuierlich in Echtzeit:
>   * Den laufenden **Unrealized P&L (Equity)** gegen das **Daily Loss Limit** (inkl. automatischem Tages-Reset um 00:00 Serverzeit) und den **Max Drawdown** (inkl. Trailing-High-Water-Mark).
>   * Die **Mindesthandelstage**, das **Profit Target** (Phase 1 / Phase 2 / Funded) sowie optionale Konsistenzregeln.
>   * Bei Erreichen des Profit Targets oder Verletzung eines Limits wird die Live-Paper-Challenge automatisch beendet, protokolliert und als *Bestanden* oder *Gescheitert (inkl. Grund & Zeitstempel)* in der Historie gespeichert.
> * **Live-Dashboard:** Zeige während einer laufenden Paper-Challenge ein übersichtliches Cockpit mit Live-Equity-Chart, verbleibendem Daily- & Max-Drawdown-Puffer (in $ und %), offenen Positionen, Trade-Log sowie Controls zum Pausieren, Zurücksetzen oder Neustarten der Challenge.

## ⚙️ Technische Leitplanken für deinen Coding-Assistenten (Optional)

Falls dein Tool beim Programmieren zu oberflächlich bleibt, füge diese technischen Vorgaben hinzu:

* **Keine Abkürzungen bei der Drawdown-Prüfung:** Der Daily Drawdown muss exakt um 00:00 Serverzeit auf Basis des höheren Wertes aus *Tagesstart-Balance* oder *Tagesstart-Equity* neu berechnet werden – exakt so, wie es moderne Prop Firms (z. B. FTMO, FundedNext, Topstep) handhaben.
* **Zustands-Persistenz im Paper-Modus:** Der Zustand einer laufenden Live-Paper-Challenge (offene Trades, aktueller Kontostand, Tagesstart-Equity, Trade-Historie) muss serverseitig/lokal persistent gespeichert werden, sodass ein Neuladen des Browsers oder ein Server-Neustart die laufende Challenge nicht unterbricht oder zurücksetzt.
* **Plausibilitäts-Check (Sanity Check):** Wenn Parameter physikalisch/mathematisch unlogisch sind (z. B. Risiko pro Trade $>$ Daily Loss Limit), soll die UI vor dem Autotest oder Start des Paper-Modus eine Warnung ausgeben (*"Warnung: 1 Verlust-Trade verletzt bereits das Daily Loss Limit"*).
* **Asynchrone Ausführung beim Autotest:** Bei $N \ge 100$ Runs soll die Berechnung non-blocking (z. B. per `setTimeout`-Chunking oder Web Worker) mit einer Fortschrittsanzeige laufen.