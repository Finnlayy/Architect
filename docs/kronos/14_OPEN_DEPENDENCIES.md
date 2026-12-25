# 14 — Open Dependencies & External Blockers

> **Zusammenfassung:** Alle technischen Abhängigkeiten, Zugänge und Datenlücken, die außerhalb dieses Containers liegen und vor Abschluss von `KRN-001` bzw. `KRN-018` geklärt werden müssen.

---

## 1. Kritische Blocker (P0)

| ID | Abhängigkeit | Status | Auswirkung | Wie auflösen? |
| :--- | :--- | :---: | :--- | :--- |
| `DEP-01` | **GitHub-Zugriff auf Neo Fable Kronos (`Finnlayy`)** | `SOURCE_ACCESS_PENDING` | Blockiert `KRN-001` (echte Übernahme von Prompt, AST, Execution Engine, TV-Automation & Paritätstests) | Repo nach Remix über GitHub importieren oder Dateien unter `vendor/neo-fable-kronos/` ablegen |
| `DEP-02` | **Echte TradingView-Referenzdaten (Golden Corpus)** | `MISSING` | Blockiert `TEST 05`, `TEST 06`, `TEST 15` (ohne echte TV-Referenz nur `REFERENCE_MISSING` erlaubt!) | Mind. 1–3 reale `.pine`-Strategien + zugehörige TV Strategy-Tester-CSVs + exakte OHLCV-Daten bereitstellen |
| `DEP-03` | **Google Drive-Ordner `Kodex Übergabe`** | `NOT_ACCESSIBLE_BY_AGENT` | Zusätzliche Revisionshinweise liegen ggf. dort, können aber nicht direkt vom Agenten gelesen werden | Dateien direkt im Chat anhängen oder ins Repo unter `docs/references/` legen |

## 2. Wichtige Laufzeit- & Daten-Abhängigkeiten (P1)

| ID | Abhängigkeit | Status | Auswirkung |
| :--- | :--- | :---: | :--- |
| `DEP-04` | **Python-Pakete (`numpy`, `pandas`, optional `onnxruntime`)** | `UNVERIFIED` | `/usr/bin/python3` (3.11.2) existiert, aber keine `requirements.txt` — erst nach `KRN-001` festlegen |
| `DEP-05` | **Natives `45m`-Timeframe bei OHLCV-Providern** | `UNVERIFIED` | Viele Krypto-Börsen liefern `5m`, `15m`, `30m`, `1h`, `2h`, aber **kein** natives `45m` — muss explizit aus `15m` aggregiert und als `resampledFrom: '15m'` gekennzeichnet werden |
| `DEP-06` | **TradingView-Zugangsdaten / Automatisierung** | `UNVERIFIED` | Nur relevant, falls Kronos eine echte TV-Browser-/API-Automation nutzt; niemals Secrets ins Repo committen (nur `.env.example`-Platzhalter!) |
| `DEP-07` | **Live-Broker-Credentials (`KRAKEN_*`, `CTRADER_*`)** | `UNVERIFIED` | Nicht erforderlich für Backtest, Parity & Paper Trading; nur für später separat autorisierte Live-Anbindung |
| `DEP-08` | **Externe Makro-/Breadth-/Options-Feeds (`VIX`, `TRIN`, `NAAIM`, Gamma)** | `MISSING` | In den beigefügten Referenzkarten enthalten, aber nicht in normalen Crypto-OHLCV-Feeds enthalten — bei Bedarf separaten Datenfeed konfigurieren |

## 3. Bewusst verschobene / nachgelagerte Punkte (P2)
- **`DEP-09`**: Optionale Migration von lokalem `data/kronos/` auf Redis (`REDIS_URL`) oder Firestore (aktuell noch kein Firestore im Repo eingerichtet).
- **`DEP-10`**: Zusammenführung mit dem offenen früheren Plan (M1–M6: Fail-Closed 3-Bar-Voice-Gate, ElevenLabs Proxy, Stream-Trades, 12:00-Anker, Auto-Snapshots, Non-Repainting Renko/Kagi Dual-Chart).
