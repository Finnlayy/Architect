# Multi-Session Live-Paper-Challenge Cockpit (Up to 10 Parallel Runs)

Upgrade the Prop Firm Arena so traders can run, monitor, and control up to 10 simultaneous Live-Paper-Challenges across different prop firm rulebooks, symbols, timeframes, and strategies on 100% live OHLC data. Each session tracks its own isolated balance, equity, 00:00 UTC daily baseline, drawdown floor, open positions, and trade log while sharing a deduplicated live market data fetch loop on the server.

## User Review & Critical Decisions

> [!IMPORTANT] All four product and architecture questions were confirmed in clarification and govern this implementation.

- **Confirmed Decision 1 — Cockpit Layout**: Use an **Overview Grid + Focused Detail View** inside the `LIVE-PAPER-COCKPIT` tab so users see all active/paused sessions side-by-side at a glance and inspect or trade any single session in full detail on click.
- **Confirmed Decision 2 — Concurrency Cap**: Support **up to 10 concurrent Live-Paper-Challenges** running simultaneously (active or paused), while completed/breached sessions move cleanly into the persistent archive on completion or dismissal.
- **Confirmed Decision 3 — Strategy & Symbol Binding**: When launching a new parallel session, users can **pick any saved terminal strategy, any verified prop-firm setup, or the current sidebar configuration**, with optional symbol/timeframe/risk/platform adjustments per launch without interrupting already running challenges.
- **Confirmed Decision 4 — 24/7 Live OHLC Evaluation**: The server-side 5-second background watcher uses a **shared live OHLC cache keyed by `(symbol, timeframe)`** so multiple challenges watching the same market share one live feed lookup per cycle while evaluating each challenge's distinct rules independently.

---

## 1. Overview & Core Concept

- **What It Does**: Replaces the single-slot `activeLive` limitation with a multi-session registry (`liveSessions`) supporting up to 10 concurrent paper prop-firm evaluations. Traders can launch e.g. a *Kraken Funded 25K* run with an EMA strategy on `BTC/USD 15m` alongside a *FTMO 10K* run with a Z-Score strategy on `ETH/USD 5m` and an *Apex 50K Futures* run on `SOL/USD 15m` — all ticking 24/7 against real OHLC candles.
- **Target Audience / Persona**: Prop-firm traders and strategy developers benchmarking multiple rulebooks (CFD, Futures, Crypto) and strategy templates under identical live market conditions.
- **Key Value**: Eliminates waiting for one live paper test to finish before testing another firm or strategy, allowing side-by-side real-time comparison of daily drawdown pressure, trailing floor behavior, fee drag, and execution frequency.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Launching Additional Parallel Sessions**:
   - Inside `LIVE-PAPER-COCKPIT`, a dedicated **`+ NEUE LIVE-SESSION (X/10)`** launch bar/drawer lets the user choose:
     - **Prop-Firm Regelwerk**: Any preset from the 44-firm catalog or the currently edited sidebar rules.
     - **Strategie-Quelle**: Any saved terminal strategy, any verified setup from `VERIFIZIERTE SETUPS`, or the current sidebar strategy parameters.
     - **Markt & Risiko**: Symbol, Timeframe, Risk % per trade, and `Auto-Strategie` on/off.
   - Users can also launch directly from **Tab 1 (`AUTOTEST & MONTE CARLO`)** or **Tab 2 (`VERIFIZIERTE SETUPS`)** — clicking **Live-Paper starten** appends a new parallel session (up to 10) instead of overwriting an existing active run.
2. **Overview Grid (All Running Sessions at a Glance)**:
   - Displays a responsive grid (`2–3` columns on desktop) of compact single-elevation cards for every running/paused/recently finished session (`max 10`).
   - Each card surfaces: Platform & Challenge Name, Strategy Name, Symbol & Timeframe, Phase (`P1` / `P2` / `FUNDED`), Status label (`AKTIV` / `PAUSIERT` / `BESTANDEN` / `GESCHEITERT`), Equity & Net P&L, Remaining Daily Buffer, Remaining Max DD Buffer, Open Positions count, and quick controls (`Details fokussieren`, `Pause/Fortsetzen`, `Entfernen`).
3. **Focused Detail View (Deep Inspection & Manual Orders)**:
   - Clicking any session card selects it as the **Focused Session** below (or splits into full detail view), displaying its full KPI strip, Live-OHLC Equity & Floor SVG chart (`equityHistory`, `dailyFloorUsd`, `drawdownFloorUsd`, `phaseTargetUsd`), manual `LONG MARKET` / `SHORT MARKET` order execution bar, open positions table with 1-click close, and trade-by-trade ledger.
4. **Empty, Loading, & Capacity States**:
   - **Empty State**: Explains 100% live-OHLC 24/7 paper tracking and offers quick-start buttons for current rules or saved strategies.
   - **Capacity Guard (`10 / 10`)**: Clearly informs the user when 10 concurrent sessions exist and highlights finished/paused sessions that can be archived/removed to free a slot.

### Visual Identity & Theme

- **Aesthetic Direction**: High-density dark quantitative trading terminal matching the existing Prop Firm Arena canvas (`#07090E` primary canvas, `#0B0F15` structural surfaces, `#1E2634` / `#263042` 1px hairline borders).
- **Color Allocation (60-30-10)**: Neutral dark slate surfaces (90% combined background + borders) with semantic status colors strictly paired with text labels (`#089981` active/target/profit, `#F59E0B` drawdown floor/paused/warning, `#F23645` breach/loss, `#00E5FF` active focus & equity trajectory).
- **Typography & Tabular Discipline**: Monospace tabular figures (`font-mono tabular-nums`) on all account balances, percentages, buffers, and P&L metrics; single-line `whitespace-nowrap` action buttons; unboxed `·`-separated metadata instead of pill badge clusters; flat single-elevation cards without nested borders or thick left stripes.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1 — Array-Backed Multi-Session Store with Seamless Migration**
  - *Chosen Approach*: Replace single `activeLive` in the persistent JSON store with `liveSessions: LivePaperChallengeSession[]` (capped at 10 active/paused entries) plus automatic migration of any existing legacy `activeLive` entry on load.
  - *Why*: Preserves any session already running before this update while giving every session a unique `sessionId` for isolated state, charts, positions, and logs.
  - *Alternatives Considered*: Keeping `activeLive` plus an auxiliary list; rejected to avoid dual-source state drift.
- **Decision 2 — Shared Live OHLC Cache per `(symbol, timeframe)`**
  - *Chosen Approach*: Group all `ACTIVE` sessions by `(symbol, timeframe)` inside each 5-second background watcher tick and each manual batch tick, fetching live OHLC candles + indicators once per unique pair and passing the shared candles into each session's independent rule & signal evaluator.
  - *Why*: Prevents redundant upstream Kraken/Yahoo/Pionex API requests when e.g. 5 challenges trade `BTC/USD 15m` simultaneously, keeping the watcher fast and resilient under rate limits.
  - *Alternatives Considered*: Per-session independent HTTP fetches; rejected due to N× redundant network latency and upstream rate-limit risk.
- **Decision 3 — Explicit `sessionId` Addressing on All Control & Order Actions**
  - *Chosen Approach*: Every mutation (`control`, `order`, `close`, `tick`) accepts a target `sessionId` (with fallback to single/first active session only if omitted) and operates strictly on that session.
  - *Why*: Eliminates race conditions or accidental orders hitting the wrong platform when multiple challenges are open.

---

## 4. Technical Architecture & Data Strategy

### System Architecture & Data Flow

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Prop Firm Arena UI (Live-Paper-Cockpit Tab)                             │
│ ┌─────────────────────────────────┐ ┌─────────────────────────────────┐ │
│ │ Multi-Session Launch Bar (+1/10)│ │ Overview Grid (Up to 10 Cards)  │ │
│ │ · Saved Terminal Strategies     │ │ · Platform · Strategy · Symbol  │ │
│ │ · Verified Prop Setups          │ │ · Equity · Daily/DD Buffer      │ │
│ │ · Custom Rules / Symbol / Risk  │ │ · Click Card -> Focus Session   │ │
│ └───────────────┬─────────────────┘ └───────────────┬─────────────────┘ │
│                 │                                   │                   │
│                 ▼                                   ▼                   │
│ ┌─────────────────────────────────────────────────────────────────────┐ │
│ │ Focused Session Detail Cockpit (Selected by focusedSessionId)       │ │
│ │ · 4-KPI Buffer Strip · Live-OHLC Equity/Floor SVG Chart             │ │
│ │ · Manual LONG/SHORT Orders · Open Positions · Session Trade Ledger  │ │
│ └───────────────────────────────────┬─────────────────────────────────┘ │
└─────────────────────────────────────┼───────────────────────────────────┘
                                      │ REST (/api/prop-firm/live/* with sessionId)
                                      ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Server Multi-Session Engine & 24/7 Watcher (5s Interval)                │
│                                                                         │
│  ┌──────────────────────┐      ┌──────────────────────────────────────┐ │
│  │ Shared OHLC Cache    │─────▶│ Group ACTIVE sessions by (sym, tf)   │ │
│  │ fetchCascadedMarket  │      │ Fetch + enrich candles ONCE per pair │ │
│  └──────────────────────┘      └──────────────────┬───────────────────┘ │
│                                                   │                     │
│        ┌──────────────────────┬───────────────────┴──────────────────┐  │
│        ▼                      ▼                                      ▼  │
│  [Session #1]           [Session #2]                           [Session #N]
│  FTMO · EMA             Kraken · Z-Score                       Apex · ATR
│  00:00 UTC Reset        00:00 UTC Reset                        00:00 UTC Reset
│  Daily/Max DD Check     Daily/Max DD Check                     Daily/Max DD Check
│        │                      │                                      │  │
│        └──────────────────────┴──────────────────┬───────────────────┘  │
│                                                  ▼                      │
│                              Atomic Server JSON Persistence Store       │
│                              (liveSessions[<=10] + setups + history)    │
└─────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State

- **`PropFirmPersistentState`**: Holds `setups: VerifiedPropFirmSetup[]`, `liveSessions: LivePaperChallengeSession[]` (up to 10 concurrent sessions), and `history: LivePaperHistoryItem[]` (completed/archived runs).
- **Concurrency & Lifecycle**:
  - Sessions created via Start are appended to `liveSessions` as long as `liveSessions.length < 10` (or user clears/archives a finished session first).
  - When a session reaches `PASSED_FUNDED`, `FAILED_DAILY_LOSS`, `FAILED_MAX_DRAWDOWN`, or `TIMED_OUT`, its result is recorded once into `history`, and the session card stays visible in the Overview Grid with an `Archivieren / Entfernen` action until dismissed so the trader never misses an outcome.
- **Interactive Mapping**:
  - Clicking **`+ NEUE LIVE-SESSION STARTEN`** opens/submits the inline launch panel with selectors for Saved Strategy, Prop Firm Preset, Symbol, Timeframe, and Risk %.
  - Clicking a card in the **Overview Grid** updates `focusedSessionId` and drives the Focused Detail Cockpit immediately without resetting other sessions.
  - Per-card/focused controls (`PAUSE`, `RESUME`, `RESET`, `TOGGLE_AUTO`, `REMOVE`, `MANUAL ORDER`, `CLOSE POSITION`, `LIVE TICK`) send `sessionId` to the backend and refresh `liveSessions` atomically.
- **Security & Isolation Safeguards**:
  - Server endpoints enforce strict `sessionId` sanitization, numeric clamping on risk/TP bounds, explicit action allowlists, and a hard server-side cap of 10 concurrent sessions to prevent unbounded memory/polling growth.
  - Persistence uses atomic write-and-rename strictly confined to the workspace data file path, and all execution remains 100% local paper simulation with zero live broker credentials.
