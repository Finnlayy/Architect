import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SHORT_CLICK_MAX_PX,
  hitTestInducementOverlay,
  hitTestNearestMarker,
  hitTestPatternTargets,
  isShortClick,
  resolveDrawingPointerDown,
  type PatternHitTarget,
} from '../src/features/lwc-chart/chartOverlayHitTest';
import type { InducementAnalysisResult, InducementLayersState } from '../src/engine/inducementAnalysis';

const ALL_LAYERS: InducementLayersState = {
  fib: true,
  smc: true,
  patterns: true,
  rsiEma: true,
  wicks: true,
};

// 1. Short-click vs pan-drag threshold (< 5px)
assert.equal(SHORT_CLICK_MAX_PX, 5, 'SHORT_CLICK_MAX_PX should be 5px');
assert.equal(isShortClick({ x: 100, y: 100 }, { x: 103, y: 103 }), true, '4.24px movement is a short click');
assert.equal(isShortClick({ x: 100, y: 100 }, { x: 105, y: 100 }), false, '5px movement counts as pan drag');
assert.equal(isShortClick({ x: 100, y: 100 }, { x: 120, y: 102 }), false, '20px drag must never trigger click');

// 2. Closed-loop breakout marker hit-testing
const markers = [
  { id: 'm1', x: 200, y: 120 },
  { id: 'm2', x: 210, y: 120 },
];
assert.equal(hitTestNearestMarker({ x: 201, y: 122 }, markers, 14)?.id, 'm1', 'Nearest marker wins');
assert.equal(hitTestNearestMarker({ x: 211, y: 120 }, markers, 14)?.id, 'm2', 'Closer second marker wins');
assert.equal(hitTestNearestMarker({ x: 260, y: 120 }, markers, 14), null, 'Far click misses all markers');

// 3. Pattern Glow badge-over-candle priority
const patternTargets: PatternHitTarget<{ id: string }>[] = [
  {
    item: { id: 'pat-1' },
    anchorX: 150,
    anchorY: 80,
    badgeBox: { left: 130, right: 170, top: 60, bottom: 72 },
    candleBox: { left: 145, right: 155, top: 80, bottom: 130 },
  },
  {
    item: { id: 'pat-2' },
    anchorX: 152,
    anchorY: 85,
    badgeBox: { left: 140, right: 185, top: 85, bottom: 97 },
    candleBox: { left: 148, right: 158, top: 98, bottom: 140 },
  },
];
assert.equal(
  hitTestPatternTargets({ x: 150, y: 90 }, patternTargets)?.item.id,
  'pat-2',
  'Badge box of pat-2 takes priority over pat-1 candle box'
);
assert.equal(
  hitTestPatternTargets({ x: 146, y: 82 }, patternTargets)?.item.id,
  'pat-1',
  'Candle box hit works when outside badges'
);
assert.equal(hitTestPatternTargets({ x: 300, y: 300 }, patternTargets), null, 'Outside point misses');

// 4. ChartDrawingLayer pointerdown state machine
assert.equal(
  resolveDrawingPointerDown({
    armed: true,
    hit: null,
    selectedId: null,
    drawingsLocked: false,
  }),
  'DRAW',
  'Active drawing tool always draws'
);
assert.equal(
  resolveDrawingPointerDown({
    armed: false,
    hit: { id: 'd1', locked: false, handle: null },
    selectedId: null,
    drawingsLocked: false,
  }),
  'PASS_THROUGH_SELECT_ON_CLICK',
  'Unselected drawing lets pointerdown pass through to chart pan and selects only on short click'
);
assert.equal(
  resolveDrawingPointerDown({
    armed: false,
    hit: { id: 'd1', locked: false, handle: null },
    selectedId: 'd1',
    drawingsLocked: false,
  }),
  'DRAG_SELECTED',
  'Already-selected unlocked drawing can be dragged'
);
assert.equal(
  resolveDrawingPointerDown({
    armed: false,
    hit: { id: 'd1', locked: false, handle: 0 },
    selectedId: 'd1',
    drawingsLocked: false,
  }),
  'DRAG_SELECTED',
  'Selected drawing handle can be dragged'
);
assert.equal(
  resolveDrawingPointerDown({
    armed: false,
    hit: { id: 'd1', locked: true, handle: null },
    selectedId: 'd1',
    drawingsLocked: false,
  }),
  'PASS_THROUGH_KEEP',
  'Locked drawing always passes through to chart pan'
);
assert.equal(
  resolveDrawingPointerDown({
    armed: false,
    hit: { id: 'd1', locked: false, handle: null },
    selectedId: 'd1',
    drawingsLocked: true,
  }),
  'PASS_THROUGH_KEEP',
  'Global drawingsLocked passes through to chart pan'
);
assert.equal(
  resolveDrawingPointerDown({
    armed: false,
    hit: null,
    selectedId: 'd1',
    drawingsLocked: false,
  }),
  'PASS_THROUGH_DESELECT',
  'Empty chart click passes through and deselects only on short click'
);

// 5. Inducement passive hover hit-testing priority (Wick > SMC > Fib line > OTE band)
const mockAnalysis: InducementAnalysisResult = {
  hasEnoughData: true,
  bias: 'BULLISH',
  sensitivity: 'AUSGEWOGEN',
  fibonacci: {
    id: 'fib-1',
    direction: 'BULLISH',
    anchorStartIndex: 10,
    anchorStartPrice: 100,
    anchorEndIndex: 30,
    anchorEndPrice: 200,
    oteLow: 120,
    oteHigh: 140,
    levels: [
      { ratio: 0.618, label: '0.618', price: 138, kind: 'RETRACEMENT' },
    ],
    detail: 'Bullish OTE zone',
  },
  smcEvents: [
    {
      id: 'smc-1',
      kind: 'BOS',
      direction: 'BULLISH',
      status: 'OPEN',
      startIndex: 20,
      eventIndex: 40,
      price: 138,
      label: 'BOS',
      detail: 'Bullish Break of Structure',
    },
  ],
  patterns: [],
  rsiDivergences: [],
  emaBounces: [],
  wickSetups: [
    {
      id: 'wick-1',
      kind: 'ADVANCING',
      direction: 'BULLISH',
      candleIndex: 35,
      wickStart: 135,
      wickEnd: 145,
      ratio: 0.72,
      label: 'W+',
      detail: 'Advancing wick',
    },
  ],
  rawCounts: {
    smc: 1,
    wicks: 1,
    rsiEma: 0,
    patterns: 0,
    fib: 1,
  },
  latestHighlight: 'BOS',
};

const xForIdx = (idx: number) => idx * 10;
const yForPrice = (price: number) => 400 - price; // price 138 => y=262; OTE 120..140 => y=260..280

// Wick at idx=35 (x=350), y=255..265 overlaps SMC line at y=262 and OTE band -> Wick must win!
const hitWick = hitTestInducementOverlay(
  { x: 350, y: 262 },
  {
    analysis: mockAnalysis,
    layers: ALL_LAYERS,
    visibleCount: 50,
    xForIdx,
    yForPrice,
    plotLeftX: 0,
    plotRightX: 600,
    plotTopY: 0,
    plotBottomY: 400,
  }
);
assert.equal(hitWick?.id, 'wick-1', 'Wick takes priority over SMC and Fib at same coordinate');

// Away from wick (x=420, y=262): SMC line beats Fib 0.618 line and OTE band
const hitSmc = hitTestInducementOverlay(
  { x: 420, y: 262 },
  {
    analysis: mockAnalysis,
    layers: ALL_LAYERS,
    visibleCount: 50,
    xForIdx,
    yForPrice,
    plotLeftX: 0,
    plotRightX: 600,
    plotTopY: 0,
    plotBottomY: 400,
  }
);
assert.equal(hitSmc?.id, 'smc-1', 'SMC event takes priority over Fib level and OTE band');

// Inside OTE band (y=272 => price 128), away from Fib line & SMC: OTE band triggers hover
const hitOte = hitTestInducementOverlay(
  { x: 420, y: 272 },
  {
    analysis: mockAnalysis,
    layers: ALL_LAYERS,
    visibleCount: 50,
    xForIdx,
    yForPrice,
    plotLeftX: 0,
    plotRightX: 600,
    plotTopY: 0,
    plotBottomY: 400,
  }
);
assert.equal(hitOte?.id, 'fib-1-ote', 'OTE band hover triggers when no higher-priority overlay is hit');

// Empty space far from overlays returns null
const hitEmpty = hitTestInducementOverlay(
  { x: 50, y: 50 },
  {
    analysis: mockAnalysis,
    layers: ALL_LAYERS,
    visibleCount: 50,
    xForIdx,
    yForPrice,
    plotLeftX: 0,
    plotRightX: 600,
    plotTopY: 0,
    plotBottomY: 400,
  }
);
assert.equal(hitEmpty, null, 'Empty chart area returns null');

// 6. Static regression checks: ZERO blocking pointer-events-auto on analytical overlays
const root = process.cwd();
const inducementSrc = fs.readFileSync(
  path.join(root, 'src/features/inducement/InducementOverlaySvg.tsx'),
  'utf8'
);
assert.equal(inducementSrc.includes('onMouseEnter'), false, 'InducementOverlaySvg must have no onMouseEnter');
assert.equal(inducementSrc.includes('cursor-pointer'), false, 'InducementOverlaySvg must have no cursor-pointer');

const patternSrc = fs.readFileSync(
  path.join(root, 'src/features/lwc-chart/PatternGlowOverlaySvg.tsx'),
  'utf8'
);
assert.equal(patternSrc.includes('pointer-events-auto'), false, 'PatternGlowOverlaySvg must have no pointer-events-auto');
assert.equal(patternSrc.includes('pointerEvents="auto"'), false, 'PatternGlowOverlaySvg must have no pointerEvents="auto"');

const closedLoopSrc = fs.readFileSync(
  path.join(root, 'src/features/lwc-chart/ClosedLoopMarkerOverlay.tsx'),
  'utf8'
);
const markerBlock = closedLoopSrc.slice(
  closedLoopSrc.indexOf('data-cl-dot="true"'),
  closedLoopSrc.indexOf('Focused Detail Popover')
);
assert.equal(markerBlock.includes('pointer-events-auto'), false, 'ClosedLoop markers must be pointer-events-none');
assert.equal(markerBlock.includes('onMouseDown'), false, 'ClosedLoop markers must not stopPropagation on mousedown');

const terminalSrc = fs.readFileSync(
  path.join(root, 'src/features/lwc-chart/LwcThreePaneTerminal.tsx'),
  'utf8'
);
assert.equal(
  terminalSrc.includes('<g className="pointer-events-auto">'),
  false,
  'LwcThreePaneTerminal Inducement SVG groups must be pointer-events-none'
);
const heatmapBlock = terminalSrc.slice(
  terminalSrc.indexOf('ref={heatmapZoneRef}'),
  terminalSrc.indexOf('data-chart-floating', terminalSrc.indexOf('ref={heatmapZoneRef}'))
);
assert.equal(
  heatmapBlock.includes('pointer-events-none'),
  true,
  'Full-height heatmap strip must be pointer-events-none so left-mouse pan passes through'
);

console.log('ALL_CHART_PAN_THROUGH_TESTS_PASSED');
