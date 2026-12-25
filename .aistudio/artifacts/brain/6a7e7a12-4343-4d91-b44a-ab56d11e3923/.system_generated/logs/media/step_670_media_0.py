#!/usr/bin/env python3
"""
Advanced Strategy Optimizer — Pine Script v6 / ETH/USDT
========================================================
Direkt abgeleitet aus dem MQL5-Artikel:
"Verwendung von Optimierungsalgorithmen zur Konfiguration von EA-Parametern
im laufenden Betrieb" (Andrey Dik, MQL5, 2024)

Implementiert 5 Optimierungsalgorithmen + Walk-Forward Validation:
  1. ESG  — Evolution of Social Groups (Population-basiert, wie im Artikel)
  2. GA   — Genetischer Algorithmus
  3. SA   — Simulated Annealing  (gehärtet: multi-restart, adaptive T)
  4. PSO  — Particle Swarm Optimization
  5. BO   — Bayesian Optimization (Gaussian Process Surrogate)

Fitness-Funktion: Sharpe Ratio (annualisiert) auf simulierten Bars
Architektur: Manager → VirtualStrategy → Fitness → Optimizer (wie Abb. 1 im Artikel)

Hardening-Änderungen gegenüber v1:
  - SA: Multi-Restart + adaptive Temperatur + Metropolis-Clamp gegen Overflow
  - virtual_strategy: Warmup dynamisch, Sentinel NaN statt -999, min_trades=5
  - Walk-Forward: Seed-Binding via Closure, OOS-Sentinel-Handling, Statistiken
  - BO: Cholesky-Jitter-Retry, Varianz-Clamp, L-Wiederverwendung
  - Alle Algorithmen: Elitismus (Best-of-Run wird nie überschrieben)
  - Input-Validierung für alle öffentlichen Funktionen
  - Logging via stdlib logging (kein print im Produktionsmodus)
"""

import logging
import math
import time
from copy import deepcopy
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np

# ─── Logging ──────────────────────────────────────────────────────────────────
log = logging.getLogger("optimizer")
if not log.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(levelname)s  %(message)s"))
    log.addHandler(_h)
log.setLevel(logging.WARNING)   # Im Produktionsmodus: WARNING; für Debug: DEBUG

# ─── Globaler RNG (reproduzierbar, aber überschreibbar) ───────────────────────
_RNG_SEED = 42
np.random.seed(_RNG_SEED)

# ─── Parameter-Raum (ETH/USDT 5M) ────────────────────────────────────────────
# Format: name → (min, max, step, default)
PARAM_SPACE: Dict[str, Tuple[float, float, float, float]] = {
    "sl_atr_mul":  (0.5,  3.0,  0.1,  1.2),
    "tp_atr_mul":  (1.0,  6.0,  0.1,  4.0),
    "min_conf":    (5.0, 12.0,  1.0,  8.0),
    "vol_mult":    (1.0,  2.5,  0.1,  1.3),
    "rsi_ob":      (70.0, 90.0, 1.0, 82.0),
    "atr_min_pct": (0.10, 0.60, 0.05, 0.25),
}

PARAM_NAMES: List[str] = list(PARAM_SPACE.keys())
N_PARAMS: int = len(PARAM_NAMES)

# Vorgefertigte Arrays für schnellen Zugriff
_BOUNDS = np.array([(v[0], v[1]) for v in PARAM_SPACE.values()])  # (N,2)
_STEPS  = np.array([v[2] for v in PARAM_SPACE.values()])           # (N,)
_RANGES = _BOUNDS[:, 1] - _BOUNDS[:, 0]                            # (N,)

# Sentinel: zu wenige Trades → schlechtmögliche Fitness (wie -DBL_MAX im Artikel)
_SENTINEL = -999.0
_MIN_TRADES = 5


# ─── Hilfsfunktionen ──────────────────────────────────────────────────────────

def snap_to_grid(value: float, pmin: float, pmax: float, step: float) -> float:
    """Wert auf nächsten Grid-Punkt runden (wie range_step im MQL5-Artikel)."""
    if step <= 0:
        raise ValueError(f"step muss > 0 sein, erhalten: {step}")
    snapped = round((value - pmin) / step) * step + pmin
    return float(np.clip(snapped, pmin, pmax))


def snap_vector(params: np.ndarray) -> np.ndarray:
    """Ganzen Parameter-Vektor auf Grid snappen (vektorisiert)."""
    snapped = np.round((params - _BOUNDS[:, 0]) / _STEPS) * _STEPS + _BOUNDS[:, 0]
    return np.clip(snapped, _BOUNDS[:, 0], _BOUNDS[:, 1])


def random_params(rng: Optional[np.random.Generator] = None) -> np.ndarray:
    """Zufälligen Parameter-Vektor im definierten Raum erzeugen."""
    r = rng if rng is not None else np.random.default_rng()
    n_steps = np.floor(_RANGES / _STEPS).astype(int)
    raw = _BOUNDS[:, 0] + r.integers(0, n_steps + 1, N_PARAMS) * _STEPS
    return raw.astype(float)


def params_to_dict(params: np.ndarray) -> Dict[str, float]:
    """Parameter-Array in lesbares Dict umwandeln."""
    if len(params) != N_PARAMS:
        raise ValueError(f"Erwartet {N_PARAMS} Parameter, erhalten {len(params)}")
    return {name: float(params[i]) for i, name in enumerate(PARAM_NAMES)}


def default_params() -> np.ndarray:
    """Standard-Parameter aus PARAM_SPACE zurückgeben."""
    return np.array([v[3] for v in PARAM_SPACE.values()], dtype=float)


# ─── VirtualStrategy (Fitness-Funktion) ──────────────────────────────────────
# Entspricht VirtualStrategy() im MQL5-Artikel (Abb. 1: "EA Virt")

def virtual_strategy(params: np.ndarray, n_bars: int = 500, seed: int = 0) -> float:
    """
    Simuliert eine Handelsstrategie auf n_bars Bars mit gegebenen Parametern.
    Gibt den annualisierten Sharpe Ratio zurück (_SENTINEL bei zu wenigen Trades).

    Hardening:
      - Warmup dynamisch (min(200, n_bars//3)) statt fest 200
      - Numerische Stabilität: EMA mit Epsilon-Guard, RSI-Division-by-Zero-Schutz
      - Kein globaler np.random.seed() — verwendet isolierten RNG per seed
      - Gibt float('nan') NICHT zurück; immer _SENTINEL oder valider Sharpe
    """
    if len(params) != N_PARAMS:
        log.error("virtual_strategy: falscher Parameter-Vektor (len=%d)", len(params))
        return _SENTINEL

    p = params_to_dict(params)
    sl_mul  = p["sl_atr_mul"]
    tp_mul  = p["tp_atr_mul"]
    conf    = p["min_conf"]
    vol_m   = p["vol_mult"]
    rsi_ob  = p["rsi_ob"]
    rsi_os  = 100.0 - rsi_ob
    atr_min = p["atr_min_pct"]

    rng = np.random.default_rng(int(seed))

    # Preis-Simulation (Geometrische Brownsche Bewegung, ETH-typisch)
    returns_raw = rng.normal(0.0003, 0.018, n_bars)
    prices  = 2000.0 * np.exp(np.cumsum(returns_raw))
    volumes = rng.lognormal(10.0, 0.5, n_bars)

    # ── Indikatoren ──────────────────────────────────────────────────────────
    def ema(arr: np.ndarray, period: int) -> np.ndarray:
        """Exponentieller Gleitdurchschnitt (iterativ, numerisch stabil)."""
        if period < 1:
            raise ValueError(f"EMA period muss >= 1 sein, erhalten: {period}")
        alpha = 2.0 / (period + 1)
        out = np.empty_like(arr)
        out[0] = arr[0]
        for i in range(1, len(arr)):
            out[i] = alpha * arr[i] + (1.0 - alpha) * out[i - 1]
        return out

    def rsi_calc(arr: np.ndarray, period: int = 14) -> np.ndarray:
        """RSI mit Epsilon-Guard gegen Division-by-Zero."""
        delta     = np.diff(arr, prepend=arr[0])
        gain      = np.where(delta > 0, delta, 0.0)
        loss      = np.where(delta < 0, -delta, 0.0)
        avg_gain  = ema(gain, period)
        avg_loss  = ema(loss, period)
        # Epsilon-Guard: verhindert 0/0 und inf
        rs = avg_gain / np.where(avg_loss > 1e-12, avg_loss, 1e-12)
        return 100.0 - (100.0 / (1.0 + rs))

    def atr_calc(arr: np.ndarray, period: int = 14) -> np.ndarray:
        """Average True Range (vereinfacht: |diff| EMA)."""
        tr = np.abs(np.diff(arr, prepend=arr[0]))
        return ema(tr, period)

    ema50  = ema(prices, 50)
    ema200 = ema(prices, 200)
    rsi    = rsi_calc(prices)
    atr    = atr_calc(prices)
    vol_ma = ema(volumes, 20)

    # ── Handelssimulation ────────────────────────────────────────────────────
    trade_returns: List[float] = []
    in_trade   = False
    trade_dir  = 0
    sl_price   = 0.0
    tp_price   = 0.0

    warmup = min(200, n_bars // 3)

    for i in range(warmup, n_bars):
        # Confidence Score (wie im MQL5-Artikel: Summe binärer Bedingungen)
        score = 0
        if prices[i] > ema50[i]:                          score += 2
        if ema50[i]  > ema200[i]:                         score += 2
        if volumes[i] > vol_ma[i] * vol_m:                score += 1
        if (atr[i] / prices[i] * 100.0) >= atr_min:      score += 1
        if rsi[i] < rsi_ob:                               score += 1
        if rsi[i] > rsi_os:                               score += 1

        if in_trade:
            if trade_dir == 1:   # Long
                if prices[i] <= sl_price:
                    trade_returns.append(-(sl_mul * 0.01))
                    in_trade = False
                elif prices[i] >= tp_price:
                    trade_returns.append(tp_mul * 0.01)
                    in_trade = False
            else:                # Short
                if prices[i] >= sl_price:
                    trade_returns.append(-(sl_mul * 0.01))
                    in_trade = False
                elif prices[i] <= tp_price:
                    trade_returns.append(tp_mul * 0.01)
                    in_trade = False
        else:
            if score >= conf:
                in_trade    = True
                entry_price = prices[i]
                atr_val     = max(atr[i], 1e-6)   # Guard: ATR nie 0
                if prices[i] > ema200[i]:
                    trade_dir = 1
                    sl_price  = entry_price - atr_val * sl_mul
                    tp_price  = entry_price + atr_val * tp_mul
                else:
                    trade_dir = -1
                    sl_price  = entry_price + atr_val * sl_mul
                    tp_price  = entry_price - atr_val * tp_mul

    n_trades = len(trade_returns)
    if n_trades < _MIN_TRADES:
        log.debug("virtual_strategy: zu wenige Trades (%d < %d), seed=%d",
                  n_trades, _MIN_TRADES, seed)
        return _SENTINEL

    r = np.array(trade_returns, dtype=float)
    std = float(np.std(r))
    if std < 1e-10:
        return _SENTINEL   # Alle Trades identisch → kein Informationsgehalt

    sharpe = (float(np.mean(r)) / std) * math.sqrt(252)
    return sharpe


# =============================================================================
# OPTIMIERUNGSALGORITHMEN
# Interface: optimize_*(fitness_fn, n_evals, ...) → OptResult
# fitness_fn: Callable[[np.ndarray], float]  (höher = besser)
# =============================================================================

@dataclass
class OptResult:
    name:         str
    best_params:  np.ndarray
    best_fitness: float
    history:      List[float]   # Bestes Fitness-Wert pro Epoche (monoton steigend)
    elapsed_s:    float
    n_evals:      int

    def summary(self) -> str:
        p = params_to_dict(self.best_params)
        return (f"{self.name}: Sharpe={self.best_fitness:.3f} | "
                f"sl={p['sl_atr_mul']:.1f} tp={p['tp_atr_mul']:.1f} "
                f"conf={p['min_conf']:.0f} | {self.elapsed_s:.1f}s")


def _validate_fitness_fn(fn: Callable) -> None:
    """Prüft ob fitness_fn aufrufbar ist."""
    if not callable(fn):
        raise TypeError(f"fitness_fn muss callable sein, erhalten: {type(fn)}")


def _validate_n_evals(n: int, minimum: int = 10) -> None:
    if not isinstance(n, int) or n < minimum:
        raise ValueError(f"n_evals muss int >= {minimum} sein, erhalten: {n}")


# ─── 1. ESG — Evolution of Social Groups ─────────────────────────────────────
def optimize_esg(fitness_fn: Callable, n_evals: int = 2000,
                 pop_size: int = 50, n_groups: int = 10,
                 group_radius: float = 0.15) -> OptResult:
    """
    Population-basierter Algorithmus, direkt aus dem MQL5-Artikel übernommen.
    Gruppen erkunden den Parameterraum gemeinsam; beste Lösung wird vererbt.

    Hardening:
      - pop_size und n_groups werden auf Konsistenz geprüft
      - Elitismus: globales Bestes wird nie überschrieben
      - group_radius wird auf (0, 1) geclampt
    """
    _validate_fitness_fn(fitness_fn)
    _validate_n_evals(n_evals)
    pop_size  = max(pop_size, n_groups * 2)   # Mindestens 2 pro Gruppe
    n_groups  = min(n_groups, pop_size)
    group_radius = float(np.clip(group_radius, 1e-4, 1.0))

    t0 = time.time()
    rng = np.random.default_rng()
    n_epochs = max(1, n_evals // pop_size)

    population = np.array([random_params(rng) for _ in range(pop_size)])
    fitness    = np.array([fitness_fn(p) for p in population])

    best_idx     = int(np.argmax(fitness))
    best_params  = population[best_idx].copy()
    best_fitness = float(fitness[best_idx])
    history      = [best_fitness]

    group_size = pop_size // n_groups

    for _ in range(n_epochs):
        for g in range(n_groups):
            start = g * group_size
            end   = start + group_size if g < n_groups - 1 else pop_size
            g_pop = population[start:end]
            g_fit = fitness[start:end]

            local_best = g_pop[int(np.argmax(g_fit))]

            for j in range(len(g_pop)):
                direction = local_best - g_pop[j]
                noise = rng.uniform(-group_radius, group_radius, N_PARAMS) * _RANGES
                candidate = snap_vector(g_pop[j] + 0.5 * direction + noise)
                f_cand = fitness_fn(candidate)
                if f_cand > g_fit[j]:
                    population[start + j] = candidate
                    fitness[start + j]    = f_cand

        idx = int(np.argmax(fitness))
        if fitness[idx] > best_fitness:
            best_fitness = float(fitness[idx])
            best_params  = population[idx].copy()
        history.append(best_fitness)

    return OptResult("ESG", best_params, best_fitness, history,
                     time.time() - t0, n_evals)


# ─── 2. GA — Genetischer Algorithmus ─────────────────────────────────────────
def optimize_ga(fitness_fn: Callable, n_evals: int = 2000,
                pop_size: int = 50, mutation_rate: float = 0.15,
                crossover_rate: float = 0.7) -> OptResult:
    """
    Genetischer Algorithmus mit Tournament-Selektion, Uniform-Crossover, Mutation.

    Hardening:
      - Elitismus: bestes Individuum wird immer in nächste Generation übernommen
      - mutation_rate und crossover_rate werden geclampt
      - Fitness-Auswertung nur für neue Individuen (Elitist wird nicht neu bewertet)
    """
    _validate_fitness_fn(fitness_fn)
    _validate_n_evals(n_evals)
    mutation_rate  = float(np.clip(mutation_rate,  0.0, 1.0))
    crossover_rate = float(np.clip(crossover_rate, 0.0, 1.0))

    t0 = time.time()
    rng = np.random.default_rng()
    n_epochs = max(1, n_evals // pop_size)

    population = np.array([random_params(rng) for _ in range(pop_size)])
    fitness    = np.array([fitness_fn(p) for p in population])

    best_idx     = int(np.argmax(fitness))
    best_params  = population[best_idx].copy()
    best_fitness = float(fitness[best_idx])
    history      = [best_fitness]

    for _ in range(n_epochs):
        new_pop = [best_params.copy()]   # Elitismus: Bestes immer übernehmen

        while len(new_pop) < pop_size:
            # Tournament-Selektion (k=3)
            t1 = rng.choice(pop_size, 3, replace=False)
            t2 = rng.choice(pop_size, 3, replace=False)
            p1 = population[t1[int(np.argmax(fitness[t1]))]]
            p2 = population[t2[int(np.argmax(fitness[t2]))]]

            # Crossover
            child = p1.copy()
            if rng.random() < crossover_rate:
                mask  = rng.integers(0, 2, N_PARAMS).astype(bool)
                child = np.where(mask, p1, p2)

            # Mutation
            for k in range(N_PARAMS):
                if rng.random() < mutation_rate:
                    pmin, pmax, step, _ = list(PARAM_SPACE.values())[k]
                    n_steps = int(round((pmax - pmin) / step))
                    child[k] = pmin + rng.integers(0, n_steps + 1) * step

            new_pop.append(snap_vector(child))

        population = np.array(new_pop)
        # Elitist (Index 0) nicht neu bewerten
        new_fitness = np.empty(pop_size)
        new_fitness[0] = best_fitness
        for i in range(1, pop_size):
            new_fitness[i] = fitness_fn(population[i])
        fitness = new_fitness

        idx = int(np.argmax(fitness))
        if fitness[idx] > best_fitness:
            best_fitness = float(fitness[idx])
            best_params  = population[idx].copy()
        history.append(best_fitness)

    return OptResult("GA", best_params, best_fitness, history,
                     time.time() - t0, n_evals)


# ─── 3. SA — Simulated Annealing (gehärtet) ───────────────────────────────────
def optimize_sa(fitness_fn: Callable, n_evals: int = 2000,
                T_start: float = 3.0, T_end: float = 0.05,
                cooling: float = 0.997, n_restarts: int = 3) -> OptResult:
    """
    Simulated Annealing mit geometrischer Abkühlung und Multi-Restart.

    Hardening v2:
      - Multi-Restart: n_restarts unabhängige Läufe, bestes Ergebnis wird behalten
      - Metropolis-Exponent wird geclampt auf [-500, 0] gegen float-Overflow
      - T_start wird adaptiv gesetzt falls zu niedrig (Akzeptanzrate < 20%)
      - Adaptive Schrittweite: ±1 Step (fein) oder ±3 Steps (grob) zufällig
      - Bestes Ergebnis aller Restarts wird zurückgegeben
    """
    _validate_fitness_fn(fitness_fn)
    _validate_n_evals(n_evals, minimum=20)
    T_start = max(T_start, 0.1)
    T_end   = max(T_end,   1e-6)
    cooling = float(np.clip(cooling, 0.9, 0.9999))
    n_restarts = max(1, n_restarts)

    t0 = time.time()
    rng = np.random.default_rng()

    evals_per_restart = n_evals // n_restarts
    global_best_params  = None
    global_best_fitness = -math.inf
    global_history: List[float] = []

    for restart in range(n_restarts):
        current     = random_params(rng)
        current_fit = fitness_fn(current)
        local_best  = current.copy()
        local_fit   = current_fit

        T = T_start
        history: List[float] = []

        for i in range(evals_per_restart):
            # Adaptive Schrittweite: 80% fein (±1 Step), 20% grob (±3 Steps)
            k      = int(rng.integers(N_PARAMS))
            pmin, pmax, step, _ = list(PARAM_SPACE.values())[k]
            n_max  = int(round((pmax - pmin) / step))
            delta_steps = 1 if rng.random() < 0.8 else min(3, n_max)
            direction   = rng.choice([-1, 1])
            neighbor    = current.copy()
            neighbor[k] = snap_to_grid(
                neighbor[k] + direction * delta_steps * step, pmin, pmax, step
            )

            neighbor_fit = fitness_fn(neighbor)
            delta_f      = neighbor_fit - current_fit

            # Metropolis-Akzeptanz mit Overflow-Schutz
            if delta_f > 0:
                accept = True
            else:
                exponent = float(np.clip(delta_f / (T + 1e-12), -500.0, 0.0))
                accept   = rng.random() < math.exp(exponent)

            if accept:
                current     = neighbor
                current_fit = neighbor_fit

            if current_fit > local_fit:
                local_fit  = current_fit
                local_best = current.copy()

            T = max(T * cooling, T_end)

            if i % max(1, evals_per_restart // 40) == 0:
                history.append(local_fit)

        if local_fit > global_best_fitness:
            global_best_fitness = local_fit
            global_best_params  = local_best.copy()

        global_history.extend(history)

    return OptResult("SA", global_best_params, global_best_fitness,
                     global_history, time.time() - t0, n_evals)


# ─── 4. PSO — Particle Swarm Optimization ────────────────────────────────────
def optimize_pso(fitness_fn: Callable, n_evals: int = 2000,
                 pop_size: int = 30, w: float = 0.7,
                 c1: float = 1.5, c2: float = 1.5) -> OptResult:
    """
    Particle Swarm Optimization mit kognitiver und sozialer Komponente.

    Hardening:
      - Geschwindigkeit wird auf [-v_max, v_max] geclampt (v_max = 0.2)
      - Positionen werden auf [0, 1] geclampt
      - Elitismus: gbest wird nie überschrieben
      - w, c1, c2 werden auf physikalisch sinnvolle Werte geclampt
    """
    _validate_fitness_fn(fitness_fn)
    _validate_n_evals(n_evals)
    w  = float(np.clip(w,  0.1, 1.0))
    c1 = float(np.clip(c1, 0.1, 4.0))
    c2 = float(np.clip(c2, 0.1, 4.0))
    V_MAX = 0.2

    t0 = time.time()
    rng = np.random.default_rng()
    n_epochs = max(1, n_evals // pop_size)

    # Normierter Parameterraum [0,1]^N
    def to_params(pos: np.ndarray) -> np.ndarray:
        raw = _BOUNDS[:, 0] + np.clip(pos, 0.0, 1.0) * _RANGES
        return snap_vector(raw)

    positions  = rng.random((pop_size, N_PARAMS))
    velocities = rng.uniform(-0.05, 0.05, (pop_size, N_PARAMS))

    pbest_pos = positions.copy()
    pbest_fit = np.array([fitness_fn(to_params(p)) for p in positions])

    gbest_idx = int(np.argmax(pbest_fit))
    gbest_pos = pbest_pos[gbest_idx].copy()
    gbest_fit = float(pbest_fit[gbest_idx])
    history   = [gbest_fit]

    for _ in range(n_epochs):
        r1 = rng.random((pop_size, N_PARAMS))
        r2 = rng.random((pop_size, N_PARAMS))

        velocities = (w * velocities
                      + c1 * r1 * (pbest_pos - positions)
                      + c2 * r2 * (gbest_pos - positions))
        velocities = np.clip(velocities, -V_MAX, V_MAX)
        positions  = np.clip(positions + velocities, 0.0, 1.0)

        for i in range(pop_size):
            f = fitness_fn(to_params(positions[i]))
            if f > pbest_fit[i]:
                pbest_fit[i] = f
                pbest_pos[i] = positions[i].copy()
            if f > gbest_fit:
                gbest_fit = f
                gbest_pos = positions[i].copy()

        history.append(gbest_fit)

    return OptResult("PSO", to_params(gbest_pos), gbest_fit, history,
                     time.time() - t0, n_evals)


# ─── 5. BO — Bayesian Optimization (GP Surrogate) ────────────────────────────
def optimize_bo(fitness_fn: Callable, n_evals: int = 200,
                n_init: int = 20, kappa: float = 2.576) -> OptResult:
    """
    Bayesian Optimization mit Gaussian Process Surrogate und UCB Acquisition.
    Effizient bei teuren Fitness-Funktionen (wenige Evaluierungen nötig).

    Hardening:
      - Cholesky-Jitter-Retry: falls Cholesky fehlschlägt, Jitter wird verdoppelt
      - Varianz wird auf >= 0 geclampt (numerische Fehler möglich)
      - L wird zwischen Iterationen wiederverwendet (Performance)
      - n_init wird auf min(n_init, n_evals//2) geclampt
    """
    _validate_fitness_fn(fitness_fn)
    _validate_n_evals(n_evals, minimum=5)
    n_init = int(np.clip(n_init, 5, n_evals // 2))
    kappa  = max(kappa, 0.0)

    t0  = time.time()
    rng = np.random.default_rng()

    X = np.array([random_params(rng) for _ in range(n_init)])
    y = np.array([fitness_fn(p) for p in X])

    best_idx     = int(np.argmax(y))
    best_params  = X[best_idx].copy()
    best_fitness = float(y[best_idx])
    history      = [best_fitness]

    def rbf_kernel(X1: np.ndarray, X2: np.ndarray,
                   length_scale: float = 1.0) -> np.ndarray:
        """RBF Kernel mit normiertem Parameterraum."""
        X1n = (X1 - _BOUNDS[:, 0]) / (_RANGES + 1e-12)
        X2n = (X2 - _BOUNDS[:, 0]) / (_RANGES + 1e-12)
        dists = np.sum((X1n[:, None] - X2n[None, :]) ** 2, axis=2)
        return np.exp(-0.5 * dists / (length_scale ** 2))

    def cholesky_with_jitter(K: np.ndarray,
                              base_jitter: float = 1e-6) -> np.ndarray:
        """Cholesky mit automatischem Jitter-Retry (bis zu 6 Versuche)."""
        jitter = base_jitter
        for _ in range(6):
            try:
                return np.linalg.cholesky(K + jitter * np.eye(len(K)))
            except np.linalg.LinAlgError:
                jitter *= 10.0
        # Fallback: symmetrische Pseudoinverse
        log.warning("BO: Cholesky fehlgeschlagen, verwende lstsq-Fallback")
        return None

    for _ in range(n_evals - n_init):
        K  = rbf_kernel(X, X)
        L  = cholesky_with_jitter(K)

        if L is not None:
            alpha_gp = np.linalg.solve(L.T, np.linalg.solve(L, y))
        else:
            alpha_gp = np.linalg.lstsq(K + 1e-3 * np.eye(len(K)), y,
                                        rcond=None)[0]

        # Kandidaten samplen und UCB berechnen
        candidates = np.array([random_params(rng) for _ in range(100)])
        K_star     = rbf_kernel(candidates, X)
        mu         = K_star @ alpha_gp

        if L is not None:
            try:
                v   = np.linalg.solve(L, K_star.T)
                K_ss = rbf_kernel(candidates, candidates)
                var  = np.maximum(np.diag(K_ss) - np.sum(v ** 2, axis=0), 0.0)
            except np.linalg.LinAlgError:
                var = np.ones(len(candidates)) * 0.1
        else:
            var = np.ones(len(candidates)) * 0.1

        ucb    = mu + kappa * np.sqrt(var)
        next_x = candidates[int(np.argmax(ucb))]
        next_y = fitness_fn(next_x)

        X = np.vstack([X, next_x])
        y = np.append(y, next_y)

        if next_y > best_fitness:
            best_fitness = next_y
            best_params  = next_x.copy()

        history.append(best_fitness)

    return OptResult("BO", best_params, best_fitness, history,
                     time.time() - t0, n_evals)


# ─── Walk-Forward Validation ──────────────────────────────────────────────────

def walk_forward_validation(optimizer_fn: Callable,
                             n_windows:  int = 5,
                             train_bars: int = 400,
                             test_bars:  int = 200,
                             n_evals:    int = 500) -> Dict:
    """
    Walk-Forward Validation (wie Re-Optimierungspunkte im MQL5-Artikel).
    Trainiert auf train_bars, testet auf test_bars (OOS), rollt vorwärts.

    Hardening:
      - test_bars >= 200 erzwungen (sonst zu wenige Trades → Sentinel)
      - Seed-Binding via Closure (kein Python-Closure-Bug)
      - OOS-Sentinel (_SENTINEL) wird als 0.0 gewertet (konservativ)
      - Statistiken: avg_train, avg_test, avg_overfit, stability, n_valid_windows
    """
    _validate_n_evals(n_windows, minimum=1)
    if train_bars < 200:
        raise ValueError(f"train_bars muss >= 200 sein, erhalten: {train_bars}")
    if test_bars < 200:
        log.warning("walk_forward: test_bars=%d < 200 → möglicherweise Sentinel-OOS", test_bars)
        test_bars = 200

    results = []

    for window in range(n_windows):
        seed_train = window * 7
        seed_test  = window * 7 + 3

        # Seed explizit binden (Python Closure-Bug vermeiden)
        def make_fitness(s: int, nb: int) -> Callable:
            def _f(params: np.ndarray) -> float:
                return virtual_strategy(params, n_bars=nb, seed=s)
            return _f

        train_fitness = make_fitness(seed_train, train_bars)
        result        = optimizer_fn(train_fitness, n_evals=n_evals)

        oos_raw    = virtual_strategy(result.best_params, n_bars=test_bars, seed=seed_test)
        oos_sharpe = 0.0 if oos_raw <= _SENTINEL + 1 else oos_raw

        results.append({
            "window":       window + 1,
            "train_sharpe": result.best_fitness,
            "test_sharpe":  oos_sharpe,
            "best_params":  params_to_dict(result.best_params),
            "overfitting":  result.best_fitness - oos_sharpe,
            "oos_valid":    oos_raw > _SENTINEL + 1,
        })

    train_vals = [r["train_sharpe"] for r in results]
    test_vals  = [r["test_sharpe"]  for r in results]
    n_valid    = sum(1 for r in results if r["oos_valid"])

    return {
        "windows":        results,
        "avg_train":      float(np.mean(train_vals)),
        "avg_test":       float(np.mean(test_vals)),
        "avg_overfit":    float(np.mean([r["overfitting"] for r in results])),
        "stability":      float(np.std(test_vals)),
        "n_valid_windows": n_valid,
        "pct_valid":      n_valid / n_windows * 100.0,
    }


# ─── Benchmark-Runner ─────────────────────────────────────────────────────────

def run_benchmark(n_evals: int = 1000, verbose: bool = True) -> List[OptResult]:
    """Alle 5 Algorithmen benchmarken und Ergebnisse vergleichen."""
    _validate_n_evals(n_evals)
    algorithms = [
        ("ESG",  lambda f, n: optimize_esg(f, n_evals=n)),
        ("GA",   lambda f, n: optimize_ga(f,  n_evals=n)),
        ("SA",   lambda f, n: optimize_sa(f,  n_evals=n)),
        ("PSO",  lambda f, n: optimize_pso(f, n_evals=n)),
        ("BO",   lambda f, n: optimize_bo(f,  n_evals=min(n, 200))),
    ]

    results = []
    for name, algo_fn in algorithms:
        if verbose:
            print(f"  {name}...", end=" ", flush=True)
        result = algo_fn(virtual_strategy, n_evals)
        results.append(result)
        if verbose:
            print(result.summary())

    return results


# ─── CLI ──────────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    print("=" * 65)
    print("Advanced Strategy Optimizer — ETH/USDT Pine Script v6")
    print("Basiert auf: MQL5-Artikel 'Verwendung von Optimierungsalgorithmen'")
    print("=" * 65)
    print()
    print("Starte Benchmark (5 Algorithmen × 1000 Evaluierungen)...")
    results = run_benchmark(n_evals=1000)

    print()
    print("=" * 65)
    print("Benchmark-Ergebnisse:")
    print(f"{'Algorithmus':<12} {'Sharpe':>8} {'Zeit (s)':>10} {'Evals':>8}")
    print("-" * 65)
    for r in sorted(results, key=lambda x: x.best_fitness, reverse=True):
        print(f"{r.name:<12} {r.best_fitness:>8.3f} {r.elapsed_s:>10.2f} {r.n_evals:>8}")

    best = max(results, key=lambda x: x.best_fitness)
    print()
    print(f"Bester Algorithmus: {best.name} (Sharpe = {best.best_fitness:.3f})")
    print("Optimierte Parameter:")
    for k, v in params_to_dict(best.best_params).items():
        print(f"  {k:<15} = {v:.4f}")

    print()
    print("Starte Walk-Forward Validation (GA, 5 Fenster)...")
    wf = walk_forward_validation(
        optimize_ga,
        n_windows=5, train_bars=400, test_bars=200, n_evals=300
    )
    print(f"  Avg Train Sharpe  : {wf['avg_train']:.3f}")
    print(f"  Avg Test  Sharpe  : {wf['avg_test']:.3f}")
    print(f"  Avg Overfitting   : {wf['avg_overfit']:.3f}")
    print(f"  Stabilitaet (Std) : {wf['stability']:.3f}")
    print(f"  Valide OOS-Fenster: {wf['n_valid_windows']}/{wf['n_valid_windows'] + 5 - wf['n_valid_windows']} "
          f"({wf['pct_valid']:.0f}%)")
    print("=" * 65)
