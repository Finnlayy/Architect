# 08 — Native Chart Integration Plan (`lightweight-charts` v5.4.0)

> **Bestandsschutz:** Die bestehende Chart-Architektur (`src/features/lwc-chart/LwcThreePaneTerminal.tsx`, `TerminalWorkspaceChart.tsx`, `PionexDrawingToolbar.tsx` inkl. Tooltips, `ChartObjectTreePanel.tsx`, `MtfShadowOverlaySvg.tsx`, `ClosedLoopMarkerOverlay.tsx`) bleibt vollständig erhalten — einschließlich dynamischem Zoom, Scaling, Resizing und dem 15m-Rücksprung beim Ausschalten des MTF-Modus.

---

## 1. Geplante Kronos-Chart-Komponenten

| Komponente (neu unter `src/features/kronos-chart/`) | Aufgabe |
| :--- | :--- |
| `KronosStrategyPanel.tsx` | **Strategy Selector**, **Pine Script Import** (Paste & `.pine`-Upload), **Kompatibilitäts-Badge**, **dynamische Parameterformulare** aus `PineParamSpec[]` (Slider/Number/Bool/Enum/Session), Button „Auf Chart anwenden“ & „Speichern“. |
| `KronosChartOverlay.tsx` | Zeichnet ohne Chart-Neuinitialisierung: **Entry-/Exit-Marker**, **Long/Short-Positionen**, **TP-Linien**, **SL-Linien**, **Trailing-Stop-Verlauf**, **Partial Exits**, **Positionsgröße**, **Trade-Verbindungen** (Entry → Exit Linien) und **abweichende Referenz-vs.-Lokal-Trades** (Farb-/Symbol-Codierung). |
| `KronosIndicatorPanes.tsx` | Verwaltet **Indikator-Plots** im Hauptchart sowie **separate Indicator Panes** (z. B. `Williams %R (14)`, `CMF (20)`, `RSI`, `MACD` — wie in den beigefügten Referenz-Karten). |
| `KronosParityDiffDrawer.tsx` | Kompakter Drawer mit **Performance Summary**, **Equity Curve**, **Trade Ledger**, **Backtest Replay** (Schrittweise vor/zurück/Play), **Vergleich Referenz vs. Lokal** und **Klick-Sprung zur ersten abweichenden Kerze (`firstDivergenceBar`)**. |

---

## 2. Performance- & Render-Schutzregeln

1. **Keine Chart-Neuinitialisierung:** `createChart()` bleibt stabil; Kronos-Serien/Marker/PriceLines werden über `useRef`-Handles inkrementell aktualisiert (`series.setData(...)` nur bei verändertem `runHash` / `symbol` / `timeframe`).
2. **React-Render-Isolierung:** Strategy-Formular, Replay-Cursor und Parity-Drawer nutzen entkoppelten State (`React.memo`, gezielte Props), damit ein Hover oder Replay-Tick nicht das gesamte Terminal neu rendert.
3. **Web Worker & Caching:** Neuberechnungen laufen im Worker (`strategyOptimizer.worker.ts` bzw. Backend-Job); Chart-Payloads werden nach `(strategyHash, paramsHash, datasetFingerprint, execConfigHash)` gecached.
4. **Object-Tree-Einbindung:** Jeder Kronos-Layer (`Trades`, `SL/TP/Trailing`, `Indikator-Plots`, `Parity-Diff`) erscheint im bestehenden `ChartObjectTreePanel.tsx` mit eigenem Augen-Toggle.
5. **Visualisierungs-Wahrheit:** Ein kleines, klares Status-Schild zeigt jederzeit `PARITY_EXACT` / `PARITY_WITHIN_DECLARED_TOLERANCE` / `PARITY_FAILED` / `REFERENCE_MISSING` / `DATASET_MISMATCH`.
6. **Layout-Inspiration:** Das ruhige, hochdichte Terminal-Raster aus der beigefügten `Bonereaper`-Referenzkarte inspiriert klare Monospace-Kennzahlen (`tabular-nums`) und übersichtliche Split-Panels — ohne künstliche Zahlen oder Überladung.
