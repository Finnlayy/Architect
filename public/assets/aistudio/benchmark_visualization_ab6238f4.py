#!/usr/bin/env python3
"""
Benchmark-Visualisierung: 5 Optimierungsalgorithmen + Walk-Forward
Basiert auf: MQL5-Artikel 'Verwendung von Optimierungsalgorithmen' (Andrey Dik, 2024)
"""

import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec
from matplotlib.patches import FancyArrowPatch
import warnings
warnings.filterwarnings("ignore")

from advanced_optimizer import (
    optimize_esg, optimize_ga, optimize_sa, optimize_pso, optimize_bo,
    walk_forward_validation, virtual_strategy, PARAM_NAMES, PARAM_SPACE,
    params_to_dict, random_params
)

# ─── Farben & Stil ────────────────────────────────────────────────────────────
plt.style.use("dark_background")
COLORS = {
    "ESG": "#00D4FF",   # Cyan  — Population (wie im Artikel)
    "GA":  "#00FF88",   # Grün  — Genetisch
    "SA":  "#FFB800",   # Gold  — Simulated Annealing
    "PSO": "#FF6B35",   # Orange — Particle Swarm
    "BO":  "#CC44FF",   # Lila  — Bayesian
}
BG = "#0D1117"
PANEL_BG = "#161B22"

print("Starte Benchmark (alle 5 Algorithmen × 1500 Evaluierungen)...")
np.random.seed(42)

# ─── Benchmark ausführen ──────────────────────────────────────────────────────
N_EVALS = 1500
algorithms = [
    ("ESG", lambda: optimize_esg(virtual_strategy, n_evals=N_EVALS, pop_size=50)),
    ("GA",  lambda: optimize_ga(virtual_strategy,  n_evals=N_EVALS, pop_size=50)),
    ("SA",  lambda: optimize_sa(virtual_strategy,  n_evals=N_EVALS)),
    ("PSO", lambda: optimize_pso(virtual_strategy, n_evals=N_EVALS, pop_size=30)),
    ("BO",  lambda: optimize_bo(virtual_strategy,  n_evals=200)),
]

results = {}
for name, fn in algorithms:
    print(f"  {name}...", end=" ", flush=True)
    r = fn()
    results[name] = r
    print(f"Sharpe={r.best_fitness:.3f} | {r.elapsed_s:.1f}s")

# ─── Walk-Forward (ESG & GA) ──────────────────────────────────────────────────
print("Walk-Forward Validation (ESG & GA, 6 Fenster)...")
wf_esg = walk_forward_validation(optimize_esg, n_windows=6, train_bars=500, test_bars=200, n_evals=400)
wf_ga  = walk_forward_validation(optimize_ga,  n_windows=6, train_bars=500, test_bars=200, n_evals=400)
print(f"  ESG: Train={wf_esg['avg_train']:.2f} | OOS={wf_esg['avg_test']:.2f}")
print(f"  GA:  Train={wf_ga['avg_train']:.2f}  | OOS={wf_ga['avg_test']:.2f}")

# ─── Parameter-Sensitivität (Grid-Scan sl_atr_mul × tp_atr_mul) ──────────────
print("Parameter-Sensitivitaet (sl_atr_mul × tp_atr_mul Grid)...")
sl_vals = np.arange(0.5, 3.1, 0.3)
tp_vals = np.arange(1.0, 6.1, 0.5)
heatmap = np.zeros((len(sl_vals), len(tp_vals)))
base_params = np.array([1.2, 4.0, 5.0, 1.0, 82.0, 0.15])  # conf=5, vol=1.0 für valide Heatmap
for i, sl in enumerate(sl_vals):
    for j, tp in enumerate(tp_vals):
        p = base_params.copy()
        p[0] = sl
        p[1] = tp
        heatmap[i, j] = virtual_strategy(p, n_bars=300, seed=42)
# Nur valide Sharpe-Werte (keine -999 Sentinel-Werte)
heatmap_valid = np.where(heatmap < -100, np.nan, heatmap)
heatmap = heatmap_valid

# ─── Visualisierung ───────────────────────────────────────────────────────────
fig = plt.figure(figsize=(22, 18), facecolor=BG)
fig.suptitle(
    "Optimizer Benchmark — KI AI Super Trader (ETH/USDT Pine Script v6)\n"
    "Basiert auf: MQL5-Artikel 'Verwendung von Optimierungsalgorithmen' (Andrey Dik, 2024)",
    fontsize=14, color="white", fontweight="bold", y=0.98
)

gs = gridspec.GridSpec(3, 3, figure=fig, hspace=0.42, wspace=0.35,
                       left=0.06, right=0.97, top=0.93, bottom=0.06)

# ─── Panel 1: Konvergenz-Kurven ───────────────────────────────────────────────
ax1 = fig.add_subplot(gs[0, :2])
ax1.set_facecolor(PANEL_BG)
for name, r in results.items():
    hist = r.history
    # Kumulatives Maximum: zeigt monotone Verbesserung (wie im Artikel)
    hist_max = np.maximum.accumulate(hist)
    # Clamp: SA startet bei -999, normieren auf sichtbaren Bereich
    hist_plot = np.clip(hist_max, -1, None)
    x = np.linspace(0, r.n_evals, len(hist_plot))
    ax1.plot(x, hist_plot, color=COLORS[name], linewidth=2.0, label=f"{name} (max={r.best_fitness:.2f})")
ax1.set_title("Konvergenz-Kurven: Sharpe Ratio vs. Evaluierungen", color="white", fontsize=11)
ax1.set_xlabel("Fitness-Evaluierungen", color="#888")
ax1.set_ylabel("Bester Sharpe Ratio", color="#888")
ax1.tick_params(colors="#888")
ax1.legend(fontsize=9, framealpha=0.3)
ax1.grid(alpha=0.15)
ax1.spines[["top","right"]].set_visible(False)

# ─── Panel 2: Effizienz-Scatter (Sharpe vs. Zeit) ─────────────────────────────
ax2 = fig.add_subplot(gs[0, 2])
ax2.set_facecolor(PANEL_BG)
for name, r in results.items():
    ax2.scatter(r.elapsed_s, r.best_fitness,
                color=COLORS[name], s=200, zorder=5, label=name)
    ax2.annotate(name, (r.elapsed_s, r.best_fitness),
                 textcoords="offset points", xytext=(6, 4),
                 color=COLORS[name], fontsize=9)
ax2.set_title("Effizienz: Sharpe vs. Rechenzeit", color="white", fontsize=11)
ax2.set_xlabel("Rechenzeit (s)", color="#888")
ax2.set_ylabel("Bester Sharpe Ratio", color="#888")
ax2.tick_params(colors="#888")
ax2.grid(alpha=0.15)
ax2.spines[["top","right"]].set_visible(False)

# ─── Panel 3: Walk-Forward (Train vs. OOS) ───────────────────────────────────
ax3 = fig.add_subplot(gs[1, :2])
ax3.set_facecolor(PANEL_BG)
windows = [w["window"] for w in wf_esg["windows"]]
esg_train = [w["train_sharpe"] for w in wf_esg["windows"]]
esg_oos   = [w["test_sharpe"]  for w in wf_esg["windows"]]
ga_train  = [w["train_sharpe"] for w in wf_ga["windows"]]
ga_oos    = [w["test_sharpe"]  for w in wf_ga["windows"]]

x = np.array(windows)
width = 0.2
ax3.bar(x - 0.3, esg_train, width, color=COLORS["ESG"], alpha=0.8, label="ESG Train")
ax3.bar(x - 0.1, esg_oos,   width, color=COLORS["ESG"], alpha=0.4, label="ESG OOS", hatch="//")
ax3.bar(x + 0.1, ga_train,  width, color=COLORS["GA"],  alpha=0.8, label="GA Train")
ax3.bar(x + 0.3, ga_oos,    width, color=COLORS["GA"],  alpha=0.4, label="GA OOS", hatch="//")
ax3.axhline(0, color="#555", linewidth=0.8)
ax3.set_title("Walk-Forward Validation: Train vs. Out-of-Sample Sharpe (6 Fenster)", color="white", fontsize=11)
ax3.set_xlabel("Fenster", color="#888")
ax3.set_ylabel("Sharpe Ratio", color="#888")
ax3.set_xticks(windows)
ax3.tick_params(colors="#888")
ax3.legend(fontsize=9, framealpha=0.3)
ax3.grid(alpha=0.15, axis="y")
ax3.spines[["top","right"]].set_visible(False)

# ─── Panel 4: Architektur-Diagramm (Abb. 1 aus MQL5-Artikel) ─────────────────
ax4 = fig.add_subplot(gs[1, 2])
ax4.set_facecolor(PANEL_BG)
ax4.set_xlim(0, 10)
ax4.set_ylim(0, 10)
ax4.axis("off")
ax4.set_title("Selbstoptimierungs-Architektur\n(nach Andrey Dik, MQL5 2024)", color="white", fontsize=10)

boxes = [
    (5.0, 8.5, "EA (Live)", "#00D4FF"),
    (5.0, 6.5, "Manager", "#FFB800"),
    (2.0, 4.5, "Optimizer\n(ESG/GA/SA/PSO/BO)", "#CC44FF"),
    (8.0, 4.5, "EA Virt\n(VirtualStrategy)", "#00FF88"),
    (5.0, 2.5, "Fitness\n(Sharpe Ratio)", "#FF6B35"),
]
for bx, by, label, color in boxes:
    ax4.add_patch(plt.Rectangle((bx-1.5, by-0.6), 3.0, 1.2,
                                 facecolor=color+"33", edgecolor=color, linewidth=1.5))
    ax4.text(bx, by, label, ha="center", va="center", color="white", fontsize=7.5, fontweight="bold")

arrows = [
    (5.0, 7.9, 5.0, 7.1, "Parameter"),
    (3.5, 6.5, 3.5, 5.1, "Set"),
    (6.5, 6.5, 6.5, 5.1, "Set"),
    (8.0, 3.9, 6.5, 3.1, "ff result"),
    (3.5, 3.9, 4.5, 3.1, "ff result"),
    (5.0, 1.9, 5.0, 1.2, "Best Set"),
]
for x1, y1, x2, y2, lbl in arrows:
    ax4.annotate("", xy=(x2, y2), xytext=(x1, y1),
                 arrowprops=dict(arrowstyle="->", color="#888", lw=1.2))
    mx, my = (x1+x2)/2, (y1+y2)/2
    ax4.text(mx+0.15, my, lbl, color="#aaa", fontsize=6.5)

# ─── Panel 5: Heatmap sl × tp ─────────────────────────────────────────────────
ax5 = fig.add_subplot(gs[2, :2])
ax5.set_facecolor(PANEL_BG)
valid_vals = heatmap[~np.isnan(heatmap)]
vmin_h = np.percentile(valid_vals, 5) if len(valid_vals) > 0 else -2
vmax_h = np.percentile(valid_vals, 95) if len(valid_vals) > 0 else 8
im = ax5.imshow(np.nan_to_num(heatmap, nan=vmin_h), aspect="auto", origin="lower",
                cmap="RdYlGn", vmin=vmin_h, vmax=vmax_h,
                extent=[tp_vals[0], tp_vals[-1], sl_vals[0], sl_vals[-1]])
plt.colorbar(im, ax=ax5, label="Sharpe Ratio")
ax5.set_title("Parameter-Sensitivität: SL × TP ATR-Multiplikator (Sharpe Heatmap)", color="white", fontsize=11)
ax5.set_xlabel("TP ATR-Multiplikator", color="#888")
ax5.set_ylabel("SL ATR-Multiplikator", color="#888")
ax5.tick_params(colors="#888")
# Optimum markieren
best_i, best_j = np.unravel_index(np.argmax(heatmap), heatmap.shape)
ax5.plot(tp_vals[best_j], sl_vals[best_i], "w*", markersize=14, label="Optimum")
ax5.legend(fontsize=9, framealpha=0.3)

# ─── Panel 6: Algorithmen-Vergleichstabelle ───────────────────────────────────
ax6 = fig.add_subplot(gs[2, 2])
ax6.set_facecolor(PANEL_BG)
ax6.axis("off")
ax6.set_title("Algorithmen-Vergleich", color="white", fontsize=11)

headers = ["Algo", "Sharpe", "Zeit(s)", "Evals", "Typ"]
rows = []
for name, r in sorted(results.items(), key=lambda x: x[1].best_fitness, reverse=True):
    algo_type = {"ESG": "Population", "GA": "Evolutionär", "SA": "Annealing",
                 "PSO": "Schwarm", "BO": "Bayesian"}[name]
    rows.append([name, f"{r.best_fitness:.3f}", f"{r.elapsed_s:.1f}", str(r.n_evals), algo_type])

table = ax6.table(
    cellText=rows,
    colLabels=headers,
    loc="center",
    cellLoc="center"
)
table.auto_set_font_size(False)
table.set_fontsize(9)
table.scale(1.0, 1.8)

for (row, col), cell in table.get_celld().items():
    cell.set_facecolor(PANEL_BG)
    cell.set_edgecolor("#333")
    if row == 0:
        cell.set_facecolor("#1F2937")
        cell.set_text_props(color="white", fontweight="bold")
    else:
        algo_name = rows[row-1][0]
        cell.set_text_props(color=COLORS.get(algo_name, "white"))

# Walk-Forward Summary
wf_text = (
    f"\nWalk-Forward (6 Fenster):\n"
    f"ESG: Train={wf_esg['avg_train']:.2f} | OOS={wf_esg['avg_test']:.2f}\n"
    f"GA:  Train={wf_ga['avg_train']:.2f}  | OOS={wf_ga['avg_test']:.2f}\n"
    f"Overfitting ESG: {wf_esg['avg_overfit']:.2f}\n"
    f"Overfitting GA:  {wf_ga['avg_overfit']:.2f}"
)
ax6.text(0.5, 0.05, wf_text, transform=ax6.transAxes,
         ha="center", va="bottom", color="#aaa", fontsize=8,
         fontfamily="monospace")

# ─── Speichern ────────────────────────────────────────────────────────────────
out_path = "/home/ubuntu/eth_bot/optimizer_benchmark.png"
fig.savefig(out_path, dpi=150, bbox_inches="tight", facecolor=BG)
plt.close()
print(f"\nVisualisierung gespeichert: {out_path}")
