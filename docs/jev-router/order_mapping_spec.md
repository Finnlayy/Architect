# OMEGA NIO — Symmetrische Order-Mapping-Tabelle (`order_mapping_spec.md`)

Exakte mathematische Spezifikation zur deterministischen Übersetzung einer validierten `BatteryDecision` (`Q1`–`Q9`) und eines bestätigten Tensor-Snapshots in symmetrische **Scaled Limit Entry Ladders**, **Scaled Partial Take-Profit Ladders (OCO)** und **Grouped Stop-Loss Trailing / `NET_BREAKEVEN_LOCK`** für `LONG` und `SHORT`.

---

## 1. Gemeinsame Parameter & Vorzeichen-Symmetrie

Sei:
- $s \in \{+1, -1\}$ das Richtungs-Vorzeichen:
  - `LONG`: $s = +1$
  - `SHORT`: $s = -1$
- $N = \text{Q5\_LADDER\_DENSITY} \in \{2, 3, 4, 5\}$
- $m = \text{Q6\_GRID\_SPACING\_ATR\_MULT} \in [0.2, 1.5]$
- $A = \text{regime.atr\_1m} > 0$ (Basis-Volatilitätsschritt; alternativ konfigurierbares Blend mit `atr_15m_shadow` ausschließlich vorab deterministisch dokumentiert)
- $\Delta = m \cdot A$ der Preisabstand zwischen benachbarten Entry-Rungs
- $P_{\text{bid}} = \text{best\_bid}$, $P_{\text{ask}} = \text{best\_ask}$ mit $P_{\text{ask}} \ge P_{\text{bid}} > 0$
- $\varepsilon_{\text{passive}} = \max(\text{tick\_size},\; \text{passive\_offset\_atr} \cdot A)$ (Standard `passive_offset_atr = 0.05`) als passiver Maker-Abstand vom Gegenseiten-Bestpreis, sodass Limit-Entries nicht sofort als Taker kreuzen.

---

## 2. Mengengewichtung (`pyramid` Standard vs. `equal` Optional)

### A. `pyramid` (Standard — progressiv zugunsten besserer Limit-Preise)
Rung $i \in \{1, \dots, N\}$ (mit $i=1$ nächstgelegen am aktuellen Markt, $i=N$ tiefstes/bestes Limit-Rung) erhält das normierte Gewicht:

$$w_i^{\text{pyramid}} = \frac{i}{\sum_{k=1}^{N} k} = \frac{2 \cdot i}{N \cdot (N + 1)}$$

| $N$ | Rung 1 | Rung 2 | Rung 3 | Rung 4 | Rung 5 | Summe $\sum w_i$ |
|---:|---:|---:|---:|---:|---:|---:|
| 2 | `33.33%` (`1/3`) | `66.67%` (`2/3`) | — | — | — | `100.00%` |
| 3 | `16.67%` (`1/6`) | `33.33%` (`2/6`) | `50.00%` (`3/6`) | — | — | `100.00%` |
| 4 | `10.00%` (`1/10`) | `20.00%` (`2/10`) | `30.00%` (`3/10`) | `40.00%` (`4/10`) | — | `100.00%` |
| 5 | `6.67%` (`1/15`) | `13.33%` (`2/15`) | `20.00%` (`3/15`) | `26.67%` (`4/15`) | `33.33%` (`5/15`) | `100.00%` |

### B. `equal` (Optional — gleichgewichtet)

$$w_i^{\text{equal}} = \frac{1}{N}, \quad \forall i \in \{1, \dots, N\}, \quad \sum_{i=1}^{N} w_i^{\text{equal}} = 1.0$$

---

## 3. Symmetrische Mapping-Tabelle (`LONG` vs. `SHORT`)

| Komponente | `LONG` ($s = +1$) | `SHORT` ($s = -1$) | Invariante |
|---|---|---|---|
| **Entry Order-Typ** | `BUY LIMIT` (Post-Only / Maker) | `SELL LIMIT` (Post-Only / Maker) | Kein Taker-Cross bei `SCALED_LIMIT_LADDER` |
| **Entry Ankerpreis $P_0$** | $P_{\text{ask}} - \varepsilon_{\text{passive}}$ (streng $< P_{\text{ask}}$) | $P_{\text{bid}} + \varepsilon_{\text{passive}}$ (streng $> P_{\text{bid}}$) | Passiv unter Ask (LONG) / über Bid (SHORT) |
| **Entry Rung $i \in \{1..N\}$** | $E_i = P_0 - (i - 1) \cdot \Delta$ | $E_i = P_0 + (i - 1) \cdot \Delta$ | Monoton fallend (LONG) / steigend (SHORT) |
| **Gewichteter Avg-Entry $\bar{E}$** | $\bar{E} = \sum_{i=1}^{N} w_i \cdot E_i$ | $\bar{E} = \sum_{i=1}^{N} w_i \cdot E_i$ | Bei Teilfüllung stets über reale Fills neu berechnet |
| **Grouped Stop-Loss (Initial)** | `SELL STOP` bei $SL_0 = E_N - k_{\text{sl}} \cdot A$ (streng $< E_N$) | `BUY STOP` bei $SL_0 = E_N + k_{\text{sl}} \cdot A$ (streng $> E_N$) | Standard $k_{\text{sl}} = 0.75$ ATR Puffer jenseits extremstem Rung |
| **Stop-Distanz ab Avg-Entry** | $D_{\text{sl}} = \bar{E} - SL_0 > 0$ | $D_{\text{sl}} = SL_0 - \bar{E} > 0$ | Symmetrische Einheits-Risikodistanz |
| **Partial TP Order-Typ (OCO)** | `SELL LIMIT` (Reduce-Only / OCO mit Stop) | `BUY LIMIT` (Reduce-Only / OCO mit Stop) | Reduziert ausschließlich offene Positionsmenge |
| **TP Rung $j \in \{1..N\}$** | $TP_j = \bar{E} + r_j \cdot D_{\text{sl}}$ | $TP_j = \bar{E} - r_j \cdot D_{\text{sl}}$ | Gestaffelte R-Multiplikatoren (z. B. $1.2R \dots 2.8R$) |
| **TP1-Trigger → `NET_BREAKEVEN_LOCK`** | $SL_{\text{BE}} = \bar{E}_{\text{fill}} \cdot (1 + c_{\text{RT}})$ | $SL_{\text{BE}} = \bar{E}_{\text{fill}} \cdot (1 - c_{\text{RT}})$ | Deckt Round-Trip-Fees + Slippage + Puffer ab |
| **Grouped Stop Trailing** | $SL_{t} = \max(SL_{t-1},\; P_{\text{mark}} - k_{\text{trail}} \cdot A)$ | $SL_{t} = \min(SL_{t-1},\; P_{\text{mark}} + k_{\text{trail}} \cdot A)$ | Monoton schützend (zieht nie rückwärts) |

---

## 4. Exakte Positions-Cap- & Risk-Berechnung

Das maximale Dollar-Risiko eines kompletten Setups bei Füllung aller $N$ Rungs ist strikt begrenzt durch:

$$R_{\max} = \text{equity\_usd} \cdot \frac{\text{max\_risk\_per\_setup\_pct}}{100}$$

Die effektive Stop-Verlustdistanz je Einheit inklusive Round-Trip-Kostenanteil $c_{\text{RT}}$ beträgt:

$$U_{\text{loss}} = D_{\text{sl}} + \bar{E} \cdot c_{\text{RT}}$$

Damit ergibt sich die Gesamtmenge $Q_{\text{total}}$ der Ladder deterministisch zu:

$$Q_{\text{total}} = \frac{R_{\max}}{U_{\text{loss}}}, \qquad q_i = \text{floor\_step}(w_i \cdot Q_{\text{total}}, \text{qty\_step})$$

**Positions-Cap-Invariante:**

$$\sum_{i=1}^{N} q_i \cdot \left(|E_i - SL_0| + E_i \cdot c_{\text{RT}}\right) \le R_{\max} \iff \text{total\_risk\_pct} \le \text{max\_risk\_per\_setup\_pct}$$

Durch `floor_step` (Abrunden auf Börsen-Losgröße) wird garantiert, dass Rundung das Risiko niemals über das Cap hebt.

---

## 5. Kostenmodell & `net_rr_after_costs`-Gate

Für jedes geplante Setup wird die realistische Round-Trip-Belastung in Basispunkten berechnet:

- **Entry-Kosten:** `maker_fee_bps` (bei `SCALED_LIMIT_LADDER`) bzw. `taker_fee_bps + 0.5 * live_spread_bps + estimated_slippage_bps` (bei `SINGLE_MARKET`)
- **TP-Exit-Kosten:** `maker_fee_bps + 0.5 * estimated_slippage_bps`
- **Stop-Exit-Kosten (Worst-Case-Annahme für Risiko):** `taker_fee_bps + 0.5 * live_spread_bps + estimated_slippage_bps`

Die gesamte Round-Trip-Kostenquote $c_{\text{RT}}$ für das Net-R:R-Gate und `NET_BREAKEVEN_LOCK` lautet:

$$c_{\text{RT}} = \frac{\text{entry\_cost\_bps} + \text{stop\_exit\_cost\_bps}}{10\,000}$$

Für die gewichtete mittlere TP-Distanz $\bar{D}_{\text{tp}} = \sum_{j=1}^{N} v_j \cdot |TP_j - \bar{E}|$ (mit $\sum v_j = 1$):

$$\text{net\_reward\_per\_unit} = \bar{D}_{\text{tp}} - \bar{E} \cdot \frac{\text{entry\_cost\_bps} + \text{tp\_exit\_cost\_bps}}{10\,000}$$

$$\text{net\_risk\_per\_unit} = D_{\text{sl}} + \bar{E} \cdot \frac{\text{entry\_cost\_bps} + \text{stop\_exit\_cost\_bps}}{10\,000}$$

$$\text{net\_rr\_after\_costs} = \frac{\text{net\_reward\_per\_unit}}{\text{net\_risk\_per\_unit}}$$

**Hartes Kosten-Gate:**
- Ist $\text{net\_reward\_per\_unit} \le 0$ oder $\text{net\_rr\_after\_costs} < \text{min\_rr\_threshold}$ (Standard `1.35`), erzwingt der Validator `HOLD / NO_TRADE` mit `Q9_KILL_REASON = NET_RR_BELOW_THRESHOLD`.
- Zusätzlich wird auf jeder einzelnen Rung-Ebene geprüft, dass `rung_spacing_bps = (Delta / E_i) * 10000` mindestens `2.0 * live_spread_bps` beträgt; andernfalls erfolgt Blockierung wegen `SPREAD_EXCEEDED`.

---

## 6. `NET_BREAKEVEN_LOCK` bei TP1-Teilfüllung

Sobald TP1 gefüllt wird (bei einem realen gewichteten Füllpreis $\bar{E}_{\text{fill}}$ und verbleibender Positionsmenge $Q_{\text{rem}} = Q_{\text{filled}} - q_{\text{tp1}} > 0$):
1. Die bestehende Grouped-Stop-Order wird atomar (Modify oder Cancel/Replace) auf Menge $Q_{\text{rem}}$ reduziert.
2. Der neue Stop-Preis $SL_{\text{BE}}$ wird berechnet als:
   - **LONG:** $SL_{\text{BE}} = \text{ceil\_tick}\!\left(\bar{E}_{\text{fill}} \cdot \left(1 + c_{\text{RT}} + \frac{\text{be\_buffer\_bps}}{10\,000}\right)\right)$
   - **SHORT:** $SL_{\text{BE}} = \text{floor\_tick}\!\left(\bar{E}_{\text{fill}} \cdot \left(1 - c_{\text{RT}} - \frac{\text{be\_buffer\_bps}}{10\,000}\right)\right)$
3. Monotonie-Schutz:
   - **LONG:** $SL_{\text{neu}} = \max(SL_{\text{alt}}, SL_{\text{BE}})$
   - **SHORT:** $SL_{\text{neu}} = \min(SL_{\text{alt}}, SL_{\text{BE}})$
4. Sämtliche verbleibenden ungefüllten Entry-Rungs werden bei TP1-Fill automatisch storniert (`AUTO_CANCEL_UNFILLED`), damit keine verspätete Gegen-Füllung den Breakeven-Preis verwässert.
