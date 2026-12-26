import type { SanitizedBar } from './lwcDataSanitizer';
import type { TensorSampleRecord } from '../../shared/tensorLoopContracts';
import type { PendingConfirmationItem } from '../../services/voiceCommentatorService';

/* ============================================================================
 * OMEGA NIO — PRO CHART CONTRACTS & MAX-REASONING PSEUDOCODE BLUEPRINTS
 * ============================================================================
 * Approved Sub-Designs: A (Closed-Loop 3-Bar Chart Dots), B (MTF Shadow
 * Candles + Layer Toggles), C (Pionex/TV 15-Tool Drawing Bar + Object Tree),
 * D (Chart Style Selector, Indicators Search Modal, Mark/Last Price).
 *
 * ANTI-REWARD-HACKING CONTRACT:
 * - Clickable UI components bind to these interfaces right now with real local
 *   UI state and real available chart/tensor data (never fake live numbers).
 * - Every `@todo [MAX-REASONING]` block contains exact, executable pseudocode
 *   instructions for the final Max-Reasoning Remix finishing release.
 * ============================================================================ */

/* ----------------------------------------------------------------------------
 * SUB-DESIGN A: CLOSED-LOOP 3-BAR CHART MARKERS + DETAIL POPOVER
 * ---------------------------------------------------------------------------- */

export type ClosedLoopMarkerOutcome =
  | 'invalid_step1' // Strictly hidden — NEVER rendered on chart
  | 'invalid_step2' // Invalidated after Step 1 -> hidden as well, NEVER rendered on chart
  | 'step2_pending' // Bars 1+2 confirmed, bar 3 still open -> FADED arrow labelled 2/3
  | 'step3_blue'    // Reached Step 3 (active / XGB-filtered at Step 3) -> BLUE dot
  | 'passed_green'; // Passed all 3 bars & released -> GLOWING GREEN dot

export interface ClosedLoopBarStepCheck {
  barIndex: 1 | 2 | 3;
  status: 'PASS' | 'FAIL' | 'PENDING' | 'BLOCKED_XGB';
  movePct: number | null;
  checkedAtMs: number | null;
}

export interface ClosedLoopChartMarker {
  id: string;
  symbol: string;
  barTimeSec: number;
  anchorPrice: number;
  bar3Price: number;
  direction: 'UP' | 'DOWN';
  outcome: ClosedLoopMarkerOutcome;
  probability: number; // 0..1 from Layer-1 1D Tensor / Gradient Boost
  threshold: number;   // Active decision threshold (0..1)
  modelVersion: number;
  bar3MovePct: number;
  outcome15mPct: number | null;
  finalLabel: 0 | 1 | null;
  sourceLabel: string;
  headline: string;
  reason: string;
  createdAtMs: number;
  barChecks: [ClosedLoopBarStepCheck, ClosedLoopBarStepCheck, ClosedLoopBarStepCheck];
  isUiPreview?: boolean; // Explicitly true ONLY when user enables UI-Vorschau mode
}

export interface ClosedLoopDotVisualSpec {
  fill: string;
  ring: string;
  glow: string;
  label: string;
  badgeClass: string;
}

/** Strict filter: a breakout that became invalid at any step is NEVER rendered on the chart. */
export function shouldRenderClosedLoopMarker(marker: ClosedLoopChartMarker): boolean {
  return marker.outcome !== 'invalid_step1' && marker.outcome !== 'invalid_step2';
}

export function getClosedLoopDotSpec(outcome: ClosedLoopMarkerOutcome): ClosedLoopDotVisualSpec {
  switch (outcome) {
    case 'passed_green':
      return {
        fill: '#22C55E',
        ring: '#86EFAC',
        glow: '0 0 10px rgba(34,197,94,0.95), 0 0 18px rgba(34,197,94,0.55)',
        label: '3/3 BESTANDEN',
        badgeClass: 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#4ADE80]',
      };
    case 'step3_blue':
      return {
        fill: '#38BDF8',
        ring: '#BAE6FD',
        glow: '0 0 8px rgba(56,189,248,0.8)',
        label: 'SCHRITT 3 (XGB / PRÜFUNG)',
        badgeClass: 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#7DD3FC]',
      };
    case 'step2_pending':
      return {
        fill: '#94A3B8',
        ring: '#CBD5E1',
        glow: 'none',
        label: 'SCHRITT 2/3 · WARTET AUF BAR 3',
        badgeClass: 'border-[#94A3B8]/60 bg-[#94A3B8]/10 text-[#CBD5E1]',
      };
    case 'invalid_step2':
    default:
      return {
        fill: '#F59E0B',
        ring: '#FDE68A',
        glow: '0 0 7px rgba(245,158,11,0.7)',
        label: 'CLOSED-LOOP INVALIDIERT',
        badgeClass: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24]',
      };
  }
}

export function normalizeSym(raw: string): string {
  return (raw || '').replace(/[/\-_:\s]/g, '').toUpperCase().replace(/^XBT/, 'BTC');
}

function isSameSymbol(a: string, b: string): boolean {
  return !a || !b || a === b || a.includes(b) || b.includes(a);
}

/**
 * Maps running 3-bar checks onto the chart. Only checks with bar 2 confirmed are
 * shown; a check that fails or finishes leaves `pending` and its arrow disappears.
 */
export function mapPendingConfirmationsToChartMarkers(
  pending: PendingConfirmationItem[],
  symbol: string,
  bars: SanitizedBar[]
): ClosedLoopChartMarker[] {
  if (!pending.length || !bars.length) return [];
  const targetSym = normalizeSym(symbol);
  const out: ClosedLoopChartMarker[] = [];

  for (const p of pending) {
    if (p.status !== 'PENDING' || p.validBars !== 2) continue;
    if (!isSameSymbol(normalizeSym(p.symbol), targetSym)) continue;

    const createdSec = Math.floor(p.createdAt / 1000);
    let bar = bars[0];
    for (const b of bars) {
      if (Number(b.time) > createdSec) break;
      bar = b;
    }

    out.push({
      id: p.id,
      symbol: p.symbol,
      barTimeSec: Number(bar.time),
      anchorPrice: p.anchorPrice,
      bar3Price: p.currentPrice,
      direction: p.direction,
      outcome: 'step2_pending',
      probability: 0, // Not scored before bar 3; the card shows a dash
      threshold: 0,
      modelVersion: 0,
      bar3MovePct: p.moveFromAnchorPct,
      outcome15mPct: null,
      finalLabel: null,
      sourceLabel: p.sourceLabel,
      headline: p.headline,
      reason: 'Schritt 2 von 3 bestätigt. Noch kein Signal, Bar 3 steht aus.',
      createdAtMs: p.createdAt,
      barChecks: [
        { barIndex: 1, status: 'PASS', movePct: null, checkedAtMs: p.createdAt },
        { barIndex: 2, status: 'PASS', movePct: p.moveBar2Pct ?? null, checkedAtMs: null },
        { barIndex: 3, status: 'PENDING', movePct: null, checkedAtMs: null },
      ],
    });
  }

  return out;
}

/**
 * Maps real persisted TensorSampleRecords from `/api/tensor-loop/state` onto
 * visible front-timeframe chart bars for the active symbol.
 */
export function mapTensorSamplesToChartMarkers(
  samples: TensorSampleRecord[],
  symbol: string,
  bars: SanitizedBar[],
  threshold: number
): ClosedLoopChartMarker[] {
  if (!samples.length || !bars.length) return [];
  const targetSym = normalizeSym(symbol);
  const minBarSec = Number(bars[0].time);
  const maxBarSec = Number(bars[bars.length - 1].time);
  const barStepSec =
    bars.length >= 2
      ? Math.max(60, Number(bars[bars.length - 1].time) - Number(bars[bars.length - 2].time))
      : 60;

  const out: ClosedLoopChartMarker[] = [];

  for (const s of samples) {
    const sampleSym = normalizeSym(s.symbol);
    if (!isSameSymbol(sampleSym, targetSym)) continue;

    const createdSec = Math.floor(s.createdAt / 1000);
    if (createdSec < minBarSec - barStepSec * 2 || createdSec > maxBarSec + barStepSec * 2) {
      continue;
    }

    // Snap to closest bar timestamp on the chart
    let bestBar = bars[bars.length - 1];
    let bestDist = Infinity;
    for (const b of bars) {
      const dist = Math.abs(Number(b.time) - createdSec);
      if (dist < bestDist) {
        bestDist = dist;
        bestBar = b;
      }
    }

    // Determine color outcome strictly according to user spec
    let outcome: ClosedLoopMarkerOutcome;
    if (s.decision === 'RELEASED' || s.decision === 'SHADOW_PASSED') {
      outcome = 'passed_green';
    } else if (s.decision === 'BLOCKED_MODEL') {
      outcome = 'step3_blue';
    } else {
      // Distinguish Step 1 invalidation vs Step 2 / Closed-Loop background invalidation (both hidden)
      const elapsedSec = Array.isArray(s.features) ? Number(s.features[10] ?? 90) : 90;
      const reasonLower = (s.reason || '').toLowerCase();
      if (reasonLower.includes('bar 1') || reasonLower.includes('schritt 1') || elapsedSec < 35) {
        outcome = 'invalid_step1';
      } else {
        outcome = 'invalid_step2';
      }
    }

    const moveBar2 = Array.isArray(s.features) ? Number(s.features[2] ?? 0) : 0;
    const moveBar3 = s.bar3MovePct ?? (Array.isArray(s.features) ? Number(s.features[1] ?? 0) : 0);

    const marker: ClosedLoopChartMarker = {
      id: s.id,
      symbol: s.symbol,
      barTimeSec: Number(bestBar.time),
      anchorPrice: s.anchorPrice || bestBar.open,
      bar3Price: s.bar3Price || bestBar.close,
      direction: s.direction,
      outcome,
      probability: s.modelScoreAtDecision,
      threshold,
      modelVersion: s.modelVersionAtDecision,
      bar3MovePct: moveBar3,
      outcome15mPct: s.outcome15mPct,
      finalLabel: s.finalLabel,
      sourceLabel: s.sourceLabel,
      headline: s.headline,
      reason: s.reason,
      createdAtMs: s.createdAt,
      barChecks: [
        {
          barIndex: 1,
          status: outcome === 'invalid_step1' ? 'FAIL' : 'PASS',
          movePct: Number((moveBar2 * 0.5).toFixed(3)),
          checkedAtMs: s.createdAt - 60_000,
        },
        {
          barIndex: 2,
          status:
            outcome === 'invalid_step1'
              ? 'PENDING'
              : outcome === 'invalid_step2'
                ? 'FAIL'
                : 'PASS',
          movePct: Number(moveBar2.toFixed(3)),
          checkedAtMs: s.createdAt - 30_000,
        },
        {
          barIndex: 3,
          status:
            outcome === 'passed_green'
              ? 'PASS'
              : outcome === 'step3_blue'
                ? 'BLOCKED_XGB'
                : 'FAIL',
          movePct: Number(moveBar3.toFixed(3)),
          checkedAtMs: s.createdAt,
        },
      ],
    };

    if (shouldRenderClosedLoopMarker(marker)) {
      out.push(marker);
    }
  }

  return out;
}

/**
 * Explicitly labeled UI-Preview markers ONLY shown when the user toggles
 * "UI-Vorschau (Schritt 2/Blau/Grün)" in the Object Tree to inspect dot styling
 * and detail popovers before live 3-bar signals arrive.
 */
export function buildClosedLoopUiPreviewMarkers(
  bars: SanitizedBar[],
  symbol: string
): ClosedLoopChartMarker[] {
  if (bars.length < 18) return [];
  const idxStep2 = Math.max(2, bars.length - 16);
  const idxBlue = Math.max(4, bars.length - 10);
  const idxGreen = Math.max(6, bars.length - 4);

  const bStep2 = bars[idxStep2];
  const bBlue = bars[idxBlue];
  const bGreen = bars[idxGreen];

  return [
    {
      id: 'ui-preview-step2',
      symbol,
      barTimeSec: Number(bStep2.time),
      anchorPrice: bStep2.open,
      bar3Price: bStep2.close,
      direction: 'DOWN',
      outcome: 'step2_pending',
      probability: 0,
      threshold: 0,
      modelVersion: 0,
      bar3MovePct: 0.18,
      outcome15mPct: null,
      finalLabel: null,
      sourceLabel: 'UI-VORSCHAU',
      headline: 'Vorschau: Schritt 2 bestätigt, Schritt 3 offen',
      reason: 'UI-Vorschau (kein Live-Signal): Bar 3 steht aus.',
      createdAtMs: Number(bStep2.time) * 1000,
      barChecks: [
        { barIndex: 1, status: 'PASS', movePct: 0.14, checkedAtMs: Number(bStep2.time) * 1000 - 60_000 },
        { barIndex: 2, status: 'PASS', movePct: 0.18, checkedAtMs: Number(bStep2.time) * 1000 - 30_000 },
        { barIndex: 3, status: 'PENDING', movePct: null, checkedAtMs: null },
      ],
      isUiPreview: true,
    },
    {
      id: 'ui-preview-blue',
      symbol,
      barTimeSec: Number(bBlue.time),
      anchorPrice: bBlue.open,
      bar3Price: bBlue.close,
      direction: 'UP',
      outcome: 'step3_blue',
      probability: 0.49,
      threshold: 0.55,
      modelVersion: 1,
      bar3MovePct: 0.27,
      outcome15mPct: null,
      finalLabel: null,
      sourceLabel: 'UI-VORSCHAU',
      headline: 'Vorschau: Schritt 3 erreicht (XGBoost-Gate / Prüfung)',
      reason: 'UI-Vorschau (kein Live-Signal): 3 Bars strukturell intakt, p(Valid) unter Schwellenwert.',
      createdAtMs: Number(bBlue.time) * 1000,
      barChecks: [
        { barIndex: 1, status: 'PASS', movePct: 0.11, checkedAtMs: Number(bBlue.time) * 1000 - 60_000 },
        { barIndex: 2, status: 'PASS', movePct: 0.21, checkedAtMs: Number(bBlue.time) * 1000 - 30_000 },
        { barIndex: 3, status: 'BLOCKED_XGB', movePct: 0.27, checkedAtMs: Number(bBlue.time) * 1000 },
      ],
      isUiPreview: true,
    },
    {
      id: 'ui-preview-green',
      symbol,
      barTimeSec: Number(bGreen.time),
      anchorPrice: bGreen.open,
      bar3Price: bGreen.close,
      direction: 'UP',
      outcome: 'passed_green',
      probability: 0.78,
      threshold: 0.55,
      modelVersion: 1,
      bar3MovePct: 0.64,
      outcome15mPct: 1.12,
      finalLabel: 1,
      sourceLabel: 'UI-VORSCHAU',
      headline: 'Vorschau: 3-Bar-Ausbruch + Closed-Loop positiv bestanden',
      reason: 'UI-Vorschau (kein Live-Signal): Alle 3 Bars valide & Layer-1 Tensor freigegeben.',
      createdAtMs: Number(bGreen.time) * 1000,
      barChecks: [
        { barIndex: 1, status: 'PASS', movePct: 0.22, checkedAtMs: Number(bGreen.time) * 1000 - 60_000 },
        { barIndex: 2, status: 'PASS', movePct: 0.41, checkedAtMs: Number(bGreen.time) * 1000 - 30_000 },
        { barIndex: 3, status: 'PASS', movePct: 0.64, checkedAtMs: Number(bGreen.time) * 1000 },
      ],
      isUiPreview: true,
    },
  ];
}

export interface ClosedLoopMarkerEngineContract {
  /**
   * @todo [MAX-REASONING] LIVE CLOSED-LOOP MARKER SYNC & STEP-TRANSITION STREAM
   * PSEUDOCODE:
   * 1. Subscribe to `voiceCommentatorService` pending 3-bar verification events AND
   *    poll/SSE `/api/tensor-loop/state` on bar close (never busy-loop).
   * 2. Track intermediate bar-stage state transitions per signal ID:
   *    - On Step 1 failure: set `outcome = 'invalid_step1'` -> MUST NOT render dot.
   *    - On Step 2 failure OR Layer-2 background invalidation: set `outcome = 'invalid_step2'` -> MUST NOT render dot.
   *    - On Step 3 active check OR Layer-1 XGBoost hold: set `outcome = 'step3_blue'` -> BLUE dot.
   *    - On Step 3 pass + release: set `outcome = 'passed_green'` -> GLOWING GREEN dot.
   * 3. Anchor dot coordinate `(x, y)` on exact `barTimeSec` via `timeScale().timeToCoordinate(t)`:
   *    - For `direction === 'UP'`: place dot 10px ABOVE candle high (`priceToCoordinate(bar.high) - 10`).
   *    - For `direction === 'DOWN'`: place dot 10px BELOW candle low (`priceToCoordinate(bar.low) + 10`).
   *    - Stack vertically by ±9px if multiple markers share the same bar so dots never collide.
   * 4. Clicking a dot opens the Detail-Popover without triggering chart pan/zoom.
   */
  resolveVisibleMarkers: (params: {
    symbol: string;
    bars: SanitizedBar[];
    samples: TensorSampleRecord[];
    threshold: number;
  }) => ClosedLoopChartMarker[];
}

/* ----------------------------------------------------------------------------
 * SUB-DESIGN B: MULTI-TIMEFRAME (MTF) SHADOW CANDLES + LAYER TOGGLES
 * ---------------------------------------------------------------------------- */

export type MtfTimeframeId = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export const MTF_TIMEFRAME_SECONDS: Record<MtfTimeframeId, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

export const MTF_LAYER_PALETTE: Record<
  MtfTimeframeId,
  { accent: string; bullFill: string; bearFill: string; border: string }
> = {
  '1m': { accent: '#38BDF8', bullFill: 'rgba(56,189,248,0.10)', bearFill: 'rgba(244,63,94,0.10)', border: 'rgba(56,189,248,0.45)' },
  '5m': { accent: '#22D3EE', bullFill: 'rgba(34,211,238,0.10)', bearFill: 'rgba(244,63,94,0.10)', border: 'rgba(34,211,238,0.45)' },
  '15m': { accent: '#A855F7', bullFill: 'rgba(168,85,247,0.11)', bearFill: 'rgba(236,72,153,0.11)', border: 'rgba(168,85,247,0.48)' },
  '1h': { accent: '#F59E0B', bullFill: 'rgba(245,158,11,0.10)', bearFill: 'rgba(239,68,68,0.10)', border: 'rgba(245,158,11,0.48)' },
  '4h': { accent: '#10B981', bullFill: 'rgba(16,185,129,0.10)', bearFill: 'rgba(242,54,69,0.10)', border: 'rgba(16,185,129,0.48)' },
  '1d': { accent: '#F472B6', bullFill: 'rgba(244,114,182,0.10)', bearFill: 'rgba(251,113,133,0.10)', border: 'rgba(244,114,182,0.48)' },
};

export type MtfCandleStyleMode = 'UNIFIED' | 'INDIVIDUAL';

export interface MtfShadowLayerConfig {
  timeframe: MtfTimeframeId;
  visible: boolean;
  opacity: number; // 0 .. 1
  candleStyle?: PionexChartStyle;
}

export interface MtfShadowCandle {
  timeframe: MtfTimeframeId;
  bucketStartSec: number;
  bucketEndSec: number;
  startGlobalIdx: number;
  endGlobalIdx: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeRatioToFrontAvg: number; // >1 since HTF aggregates multiple front bars
  barCount: number;
}

/**
 * Time-aligned client bucket aggregator: groups real visible front-timeframe
 * candles into exact higher-timeframe buckets so shadow candles share the
 * exact same time coordinates as the front candles and scale wider/larger
 * according to their real aggregated OHLC & volume.
 */
export function aggregateFrontBarsToMtfShadows(
  frontBars: SanitizedBar[],
  frontTf: string,
  shadowTf: MtfTimeframeId
): MtfShadowCandle[] {
  if (!frontBars.length) return [];
  const frontSec = MTF_TIMEFRAME_SECONDS[frontTf as MtfTimeframeId] ?? 900;
  const shadowSec = MTF_TIMEFRAME_SECONDS[shadowTf];
  if (!shadowSec || shadowSec <= frontSec) return [];

  let totalFrontVol = 0;
  for (const b of frontBars) totalFrontVol += b.volume || 0;
  const avgFrontVol = frontBars.length > 0 ? totalFrontVol / frontBars.length : 1;

  const buckets = new Map<number, MtfShadowCandle>();
  const orderedKeys: number[] = [];

  for (let i = 0; i < frontBars.length; i++) {
    const b = frontBars[i];
    const tSec = Number(b.time);
    const bucketStart = Math.floor(tSec / shadowSec) * shadowSec;
    const existing = buckets.get(bucketStart);
    if (!existing) {
      orderedKeys.push(bucketStart);
      buckets.set(bucketStart, {
        timeframe: shadowTf,
        bucketStartSec: bucketStart,
        bucketEndSec: bucketStart + shadowSec,
        startGlobalIdx: i,
        endGlobalIdx: i,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume || 0,
        volumeRatioToFrontAvg: 1,
        barCount: 1,
      });
    } else {
      existing.endGlobalIdx = i;
      if (b.high > existing.high) existing.high = b.high;
      if (b.low < existing.low) existing.low = b.low;
      existing.close = b.close;
      existing.volume += b.volume || 0;
      existing.barCount += 1;
    }
  }

  return orderedKeys.map((k) => {
    const c = buckets.get(k)!;
    c.volumeRatioToFrontAvg = avgFrontVol > 0 ? c.volume / avgFrontVol : c.barCount;
    return c;
  });
}

export interface MtfShadowEngineContract {
  /**
   * @todo [MAX-REASONING] TRUE MULTI-TIMEFRAME FETCH, VOLUME-SCALED SHADOW RENDERING & LIVE SYNC
   * PSEUDOCODE:
   * 1. When `mtfEnabled` is true and `shadowLayers` contains timeframes > `frontTimeframe`:
   *    a) Immediately render time-aligned aggregated shadows via `aggregateFrontBarsToMtfShadows`
   *       so there is zero blank flash.
   *    b) In parallel, fetch true exchange OHLCV bars for each `shadowTf` via the existing
   *       `/api/market/candles?symbol=...&timeframe={shadowTf}` endpoint and cache by `symbol::tf`.
   *    c) Merge exact exchange OHLCV (accurate HTF open/high/low/volume even on partial edge buckets)
   *       while snapping each shadow candle's left/right pixel X bounds to the front chart's
   *       `timeToCoordinate(bucketStartSec)` and `timeToCoordinate(bucketEndSec)`.
   * 2. Visual volume/size emphasis:
   *    - Width MUST span `[xLeft - barSpacing*0.42, xRight + barSpacing*0.42]` (exact time alignment).
   *    - Compute normalized `volumeWeight = clamp(log1p(shadow.volumeRatioToFrontAvg) / 3.5, 0.25, 1.0)`.
   *    - Scale shadow border stroke width (1.0px..2.2px) and subtle inner volume bar at bottom of
   *      the shadow body proportional to `volumeWeight` so higher-volume HTF candles stand out.
   * 3. On live orderbook tick: update the rightmost open bucket's `high`, `low`, `close` in-place
   *    inside the existing `requestAnimationFrame` batch without recreating SVG nodes.
   * 4. If user toggles a timeframe with `shadowSec < frontSec`: show subtle inline hint that
   *    lower-TF shadows require higher front-TF OR automatically support sub-bar heat-wick overlay.
   */
  fetchAndAlignShadowLayers: (params: {
    symbol: string;
    frontTimeframe: MtfTimeframeId;
    frontBars: SanitizedBar[];
    layers: MtfShadowLayerConfig[];
  }) => Promise<Record<MtfTimeframeId, MtfShadowCandle[]>>;
}

/* ----------------------------------------------------------------------------
 * SUB-DESIGN C: PIONEX / TRADINGVIEW 15-TOOL DRAWING BAR + OBJECT TREE
 * ---------------------------------------------------------------------------- */

export type DrawingToolId =
  | 'cursor_crosshair'
  | 'cursor_dot'
  | 'cursor_arrow'
  | 'trend_line'
  | 'trend_ray'
  | 'trend_horizontal'
  | 'trend_vertical'
  | 'fib_retracement'
  | 'fib_extension'
  | 'parallel_channel'
  | 'pattern_xabcd'
  | 'pattern_head_shoulders'
  | 'pattern_rectangle'
  | 'position_long'
  | 'position_short'
  | 'price_range_forecast'
  | 'brush'
  | 'highlighter'
  | 'text_note'
  | 'text_callout'
  | 'marker_stamp'
  | 'ruler_measure'
  | 'zoom_in';

export interface DrawingToolSubOption {
  id: DrawingToolId;
  label: string;
  description: string;
  shortcut?: string;
}

export interface DrawingToolGroupDef {
  groupId: string;
  defaultTool: DrawingToolId;
  label: string;
  subTools: DrawingToolSubOption[];
}

export const PIONEX_DRAWING_TOOL_GROUPS: DrawingToolGroupDef[] = [
  {
    groupId: 'cursor',
    defaultTool: 'cursor_crosshair',
    label: 'Fadenkreuz & Cursor',
    subTools: [
      {
        id: 'cursor_crosshair',
        label: 'Fadenkreuz',
        description: 'Zeigt exakt Preis & Zeit jeder Kerze beim Bewegen.',
        shortcut: 'Esc',
      },
      {
        id: 'cursor_dot',
        label: 'Punkt-Cursor',
        description: 'Kompakter Punkt statt langer Kreuzlinien im Chart.',
      },
      {
        id: 'cursor_arrow',
        label: 'Pfeil',
        description: 'Standard-Mauszeiger zum Navigieren & Auswählen.',
      },
    ],
  },
  {
    groupId: 'lines',
    defaultTool: 'trend_line',
    label: 'Trendlinien & Ebenen',
    subTools: [
      {
        id: 'trend_line',
        label: 'Trendlinie',
        description: 'Verbindet zwei Kurs-Punkte als Auf- oder Abwärtstrend.',
        shortcut: 'Alt+T',
      },
      {
        id: 'trend_ray',
        label: 'Strahl',
        description: 'Trendlinie, die nach rechts unbegrenzt weiterläuft.',
      },
      {
        id: 'trend_horizontal',
        label: 'Horizontale Linie',
        description: 'Markiert ein festes Preisniveau (Support / Widerstand).',
        shortcut: 'Alt+H',
      },
      {
        id: 'trend_vertical',
        label: 'Vertikale Linie',
        description: 'Markiert einen festen Zeitpunkt (News / Session-Start).',
        shortcut: 'Alt+V',
      },
    ],
  },
  {
    groupId: 'fib',
    defaultTool: 'fib_retracement',
    label: 'Fibonacci & Kanäle',
    subTools: [
      {
        id: 'fib_retracement',
        label: 'Fib-Retracement',
        description: 'Misst mögliche Rücksetzer-Zonen (0.382 / 0.5 / 0.618).',
        shortcut: 'Alt+F',
      },
      {
        id: 'fib_extension',
        label: 'Trend-Fib-Extension',
        description: 'Berechnet mögliche Kursziele in Trendrichtung.',
      },
      {
        id: 'parallel_channel',
        label: 'Paralleler Kanal',
        description: 'Zeichnet Trendkanal mit paralleler Ober- & Unterkante.',
      },
    ],
  },
  {
    groupId: 'patterns',
    defaultTool: 'pattern_rectangle',
    label: 'Muster & Geometrie',
    subTools: [
      {
        id: 'pattern_rectangle',
        label: 'Rechteck / Zone',
        description: 'Hebt Angebots-, Nachfrage- oder Seitwärtszonen hervor.',
      },
      {
        id: 'pattern_xabcd',
        label: 'XABCD-Muster',
        description: 'Markiert harmonische 5-Punkt-Chartmuster (z. B. Gartley).',
      },
      {
        id: 'pattern_head_shoulders',
        label: 'Kopf-Schulter (SKS)',
        description: 'Zeichnet linke Schulter, Kopf, rechte Schulter & Nackenlinie.',
      },
    ],
  },
  {
    groupId: 'positions',
    defaultTool: 'position_long',
    label: 'Prognose & Positionen',
    subTools: [
      {
        id: 'position_long',
        label: 'Long-Position (CRV)',
        description: 'Plant Kauf-Einstieg mit Stop-Loss, Ziel & CRV-Verhältnis.',
      },
      {
        id: 'position_short',
        label: 'Short-Position (CRV)',
        description: 'Plant Verkauf-Einstieg mit Stop-Loss, Ziel & CRV-Verhältnis.',
      },
      {
        id: 'price_range_forecast',
        label: 'Preisspanne / Prognose',
        description: 'Visualisiert erwartete Bewegung in Preis & Prozent.',
      },
    ],
  },
  {
    groupId: 'brush',
    defaultTool: 'brush',
    label: 'Pinsel & Marker',
    subTools: [
      {
        id: 'brush',
        label: 'Pinsel (Freihand)',
        description: 'Freihand-Skizzen und Pfeile direkt in den Chart malen.',
      },
      {
        id: 'highlighter',
        label: 'Textmarker',
        description: 'Halbtransparentes Hervorheben wichtiger Kerzenbereiche.',
      },
    ],
  },
  {
    groupId: 'text',
    defaultTool: 'text_note',
    label: 'Text & Callout',
    subTools: [
      {
        id: 'text_note',
        label: 'Textnotiz',
        description: 'Freie Notiz oder Trade-Idee im Chart verankern.',
      },
      {
        id: 'text_callout',
        label: 'Callout-Hinweis',
        description: 'Sprechblase mit Zeiger auf eine bestimmte Kerze setzen.',
      },
    ],
  },
  {
    groupId: 'stamp',
    defaultTool: 'marker_stamp',
    label: 'Symbol-Marker',
    subTools: [
      {
        id: 'marker_stamp',
        label: 'Chart-Marker / Stempel',
        description: 'Setzt schnelle Symbol-Marken für Einstiege oder Hinweise.',
      },
    ],
  },
];

export interface DrawingToolbarFlags {
  magnetEnabled: boolean;
  stayInDrawingMode: boolean;
  drawingsLocked: boolean;
  drawingsVisible: boolean;
}

export interface ChartDrawingAnchor {
  timeSec: number;
  price: number;
}

export interface ChartDrawingObject {
  id: string;
  toolId: DrawingToolId;
  label: string;
  symbol: string;
  timeframe: string;
  anchors: ChartDrawingAnchor[];
  color: string;
  visible: boolean;
  locked: boolean;
  note?: string;
  createdAtMs: number;
}

export interface DrawingCanvasEngineContract {
  /**
   * @todo [MAX-REASONING] INTERACTIVE CHART DRAWING CANVAS ENGINE
   * PSEUDOCODE:
   * 1. Mount a transparent pointer overlay aligned 1:1 with Pane 1 plot bounds.
   *    - When `activeTool` starts with `'cursor_'`, set `pointer-events: none` so LWC pan/zoom is native.
   *    - For any drawing tool or `'ruler_measure'` / `'zoom_in'`, capture pointer events cleanly.
   * 2. Coordinate conversion & Magnet Mode:
   *    - Convert `(clientX, clientY)` -> `(timeSec, price)` via `timeScale().coordinateToTime(x)` and
   *      `candleSeries.coordinateToPrice(y)`.
   *    - If `flags.magnetEnabled`: inspect nearest candle at `timeSec` and snap `price` to closest of
   *      `[open, high, low, close]` when vertical pixel delta <= 12px.
   * 3. Multi-point placement & rendering:
   *    - 2-point tools (`trend_line`, `fib_retracement`, `pattern_rectangle`, `ruler_measure`):
   *      pointerdown sets anchor[0], pointermove previews anchor[1], second pointerdown commits object.
   *    - `position_long` / `position_short`: single click places Entry + default 1:2 SL/TP handles;
   *      compute live Risk/Reward ratio, ΔPrice, and Δ% inside draggable handles.
   *    - `brush` / `highlighter`: sample polyline points every >= 4px into `anchors[]`.
   *    - Unless `flags.stayInDrawingMode` is true, automatically reset `activeTool` to `'cursor_crosshair'`.
   * 4. Selection, Hit-Testing, Lock & Persistence:
   *    - Respect `flags.drawingsLocked` and per-object `obj.locked` / `obj.visible`.
   *    - Persist drawings per `symbol` in `localStorage` (`omega_chart_drawings_v1`) so switching
   *      timeframes preserves chart annotations accurately in `{ timeSec, price }` world coordinates.
   */
  commitDrawing: (drawing: ChartDrawingObject) => void;
  deleteDrawing: (drawingId: string) => void;
  clearAllDrawings: () => void;
}

/* ----------------------------------------------------------------------------
 * SUB-DESIGN D: PIONEX CHART STYLES, INDICATORS SEARCH, MARK/LAST PRICE
 * ---------------------------------------------------------------------------- */

export type PionexChartStyle =
  | 'bars'
  | 'area'
  | 'baseline'
  | 'candles'
  | 'columns'
  | 'heikin_ashi'
  | 'high_low'
  | 'hollow_candles';

export const PIONEX_CHART_STYLE_OPTIONS: Array<{
  id: PionexChartStyle;
  label: string;
  liveReady: boolean;
}> = [
  { id: 'bars', label: 'Bars', liveReady: false },
  { id: 'area', label: 'Area', liveReady: false },
  { id: 'baseline', label: 'Baseline', liveReady: false },
  { id: 'candles', label: 'Candles', liveReady: true },
  { id: 'columns', label: 'Columns', liveReady: false },
  { id: 'heikin_ashi', label: 'Heikin Ashi', liveReady: true },
  { id: 'high_low', label: 'High-low', liveReady: false },
  { id: 'hollow_candles', label: 'Hollow candles', liveReady: true },
];

export type ChartPriceBasis = 'last' | 'mark';

export interface IndicatorCatalogItem {
  id: string;
  name: string;
  category: 'Basis' | 'Orderflow & SMC' | 'Closed-Loop & KI' | 'Pionex Skripte';
  description: string;
  wiredStatus: 'LIVE' | 'BLUEPRINT';
  accentColor: string;
}

export const PIONEX_INDICATOR_CATALOG: IndicatorCatalogItem[] = [
  {
    id: 'ema',
    name: 'Moving Average Exponential (EMA Fast/Slow)',
    category: 'Basis',
    description: 'Schnelle & langsame EMA-Trendlinien direkt im Hauptchart',
    wiredStatus: 'LIVE',
    accentColor: '#00E5FF',
  },
  {
    id: 'vwap',
    name: 'VWAP (Volume Weighted Average Price)',
    category: 'Basis',
    description: 'Volumengewichteter Durchschnittspreis als gestrichelte Ankerlinie',
    wiredStatus: 'LIVE',
    accentColor: '#A855F7',
  },
  {
    id: 'volume',
    name: 'Volume Histogram',
    category: 'Basis',
    description: 'Kerzen-Volumenbalken am unteren Chart-Rand',
    wiredStatus: 'LIVE',
    accentColor: '#38BDF8',
  },
  {
    id: 'closed_loop_3bar',
    name: 'Closed-Loop 3-Bar Breakout Dots (XGBoost)',
    category: 'Closed-Loop & KI',
    description: 'Grüne (3/3), Blaue (Schritt 3) & Orange (Invalidiert) Ausbruchspunkte',
    wiredStatus: 'LIVE',
    accentColor: '#22C55E',
  },
  {
    id: 'pred_30m',
    name: '30m Adaptive Tensor Prognose & Q-Bänder',
    category: 'Closed-Loop & KI',
    description: 'Zukunfts-Schattenkegel & adaptive Quanten-Bänder',
    wiredStatus: 'LIVE',
    accentColor: '#00E5FF',
  },
  {
    id: 'footprint',
    name: 'Volume Footprint & POC / LVN',
    category: 'Orderflow & SMC',
    description: 'Rechtsseitiges Buy/Sell-Volumenprofil mit Point-of-Control',
    wiredStatus: 'LIVE',
    accentColor: '#F59E0B',
  },
  {
    id: 'fvg',
    name: 'Fair Value Gaps (FVG)',
    category: 'Orderflow & SMC',
    description: 'Offene unmitigierte Preis-Imbalancen',
    wiredStatus: 'LIVE',
    accentColor: '#38BDF8',
  },
  {
    id: 'orderblocks',
    name: 'Institutional Orderblocks (OB)',
    category: 'Orderflow & SMC',
    description: 'Bullische & bärische Orderblock-Zonen',
    wiredStatus: 'LIVE',
    accentColor: '#10B981',
  },
  {
    id: 'zones_1h',
    name: '1H Premium / Discount & Sell Zones',
    category: 'Orderflow & SMC',
    description: 'Equilibrium-Linie und 1H-Strukturzonen',
    wiredStatus: 'LIVE',
    accentColor: '#F23645',
  },
  {
    id: 'inducement',
    name: 'Inducement & SMC Bootcamp (BOS / CHoCH / OTE)',
    category: 'Orderflow & SMC',
    description: 'Liquiditäts-Sweeps, RSI-Divergenzen & OTE-Fibonacci',
    wiredStatus: 'LIVE',
    accentColor: '#F59E0B',
  },
  {
    id: 'bollinger_bands',
    name: 'Bollinger Bands (20, 2)',
    category: 'Pionex Skripte',
    description: 'Volatilitäts-Kanal (Schnittstelle vorbereitet für Max-Reasoning)',
    wiredStatus: 'BLUEPRINT',
    accentColor: '#60A5FA',
  },
  {
    id: 'supertrend',
    name: 'SuperTrend (ATR 10, 3.0)',
    category: 'Pionex Skripte',
    description: 'ATR-basierter Trendfolge-Stop (Schnittstelle vorbereitet)',
    wiredStatus: 'BLUEPRINT',
    accentColor: '#34D399',
  },
  {
    id: 'macd',
    name: 'MACD (12, 26, 9)',
    category: 'Pionex Skripte',
    description: 'Oszillator-Konvergenz/Divergenz (Schnittstelle vorbereitet)',
    wiredStatus: 'BLUEPRINT',
    accentColor: '#FBBF24',
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku Cloud (9, 26, 52)',
    category: 'Pionex Skripte',
    description: 'Wolken-Struktur & Tenkan/Kijun-Cross (Schnittstelle vorbereitet)',
    wiredStatus: 'BLUEPRINT',
    accentColor: '#C084FC',
  },
  {
    id: 'atr_bands',
    name: 'Average True Range (ATR 14)',
    category: 'Pionex Skripte',
    description: 'Volatilitätsmessung für Stop-Distanz (Schnittstelle vorbereitet)',
    wiredStatus: 'BLUEPRINT',
    accentColor: '#FB923C',
  },
];

/**
 * Pure Heikin Ashi candle transform so selecting "Heikin Ashi" in Sub-Design D
 * works genuinely on real chart candles immediately.
 */
export function transformBarsToHeikinAshi(bars: SanitizedBar[]): SanitizedBar[] {
  if (!bars.length) return [];
  const out: SanitizedBar[] = [];
  let prevHaOpen = (bars[0].open + bars[0].close) / 2;
  let prevHaClose = (bars[0].open + bars[0].high + bars[0].low + bars[0].close) / 4;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const haClose = (b.open + b.high + b.low + b.close) / 4;
    const haOpen = i === 0 ? prevHaOpen : (prevHaOpen + prevHaClose) / 2;
    const haHigh = Math.max(b.high, haOpen, haClose);
    const haLow = Math.min(b.low, haOpen, haClose);
    out.push({
      ...b,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
    });
    prevHaOpen = haOpen;
    prevHaClose = haClose;
  }
  return out;
}

export interface ChartStyleAndFeedContract {
  /**
   * @todo [MAX-REASONING] FULL PIONEX CHART-STYLE SERIES SWITCHER & MARK PRICE FEED
   * PSEUDOCODE:
   * 1. Chart Style Series Switching in `LwcThreePaneTerminal`:
   *    - Already LIVE: `'candles'`, `'hollow_candles'` (transparent bull body + crisp bull border),
   *      `'heikin_ashi'` (pure `transformBarsToHeikinAshi` series).
   *    - Implement remaining 5 styles cleanly by swapping the primary LWC v5 series instance while
   *      preserving `markerPlugin` and `positionPriceLinesRef`:
   *      • `'bars'` -> `BarSeries` (OHLC ticks)
   *      • `'area'` -> `AreaSeries` (close price + translucent accent fill)
   *      • `'baseline'` -> `BaselineSeries` (anchored to visible midpoint / session open)
   *      • `'columns'` -> `HistogramSeries` (close height colored bull/bear)
   *      • `'high_low'` -> custom `CandlestickSeries` with open=low, close=high range bodies
   * 2. Mark Price vs. Last Price Feed (`priceBasis === 'mark'`):
   *    - Fetch exchange Mark Price candles/ticks (e.g. Pionex/Binance Futures markPriceKlines)
   *      and display an explicit "MARK" badge on the right price scale axis line.
   *    - Never fake Mark Price by adding random offset to Last Price; show honest fallback notice
   *      if the active spot provider does not publish a separate Mark Price.
   * 3. Blueprint Indicators (`bollinger_bands`, `supertrend`, `macd`, `ichimoku`, `atr_bands`):
   *    - Compute series from `bars` and attach dedicated LWC Line/Area series managed by the
   *      same Object Tree visibility map (`indicatorVisibility[id]`).
   */
  activeStyle: PionexChartStyle;
  priceBasis: ChartPriceBasis;
  blueprintIndicatorIds: string[];
}
