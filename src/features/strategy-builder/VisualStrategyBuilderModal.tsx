import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Download,
  FileJson,
  GripVertical,
  History,
  Play,
  Redo2,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { OHLCVCandle, StrategyDefinition, TimeframeId as Timeframe } from '../../types/terminal';
import {
  buildChartRuleSpec,
  buildPlainGermanRuleText,
  buildStrategyDefinitionFromChartRule,
  computeChartRuleEconomics,
  evaluateChartRuleReference,
  generateChartRulePineV6,
  inferTickSize,
  parseChartRuleJson,
  parseSymbolPair,
  roundToTick,
  timeframeToSeconds,
  validateChartRuleDraft,
  type ChartRuleDirection,
  type ChartRuleDistanceUnit,
  type ChartRuleDraft,
  type ChartRuleFilterKind,
  type ChartRuleSpecV1,
  type ChartRuleTriggerKind,
  type DrawnPositionStrategySeed,
} from './chartRuleEngine';
import {
  deleteChartRuleVersion,
  loadSavedChartRules,
  saveChartRuleVersion,
  type SavedChartRuleEntry,
} from './chartRuleLibrary';

export interface VisualStrategyBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCVCandle[];
  dataOrigin: string;
  baseStrategy: StrategyDefinition;
  initialSeed?: DrawnPositionStrategySeed | null;
  onSaveStrategy: (strategy: StrategyDefinition, spec: ChartRuleSpecV1) => void;
  onOpenInBacktestStudio: (strategy: StrategyDefinition, spec: ChartRuleSpecV1) => void;
}

type LineRole = 'entry' | 'stop' | 'target';
type PreviewTab = 'RULE' | 'PINE' | 'JSON' | 'VERSIONS';

interface DragBlockPayload {
  group: 'trigger' | 'filter';
  id: ChartRuleTriggerKind | ChartRuleFilterKind;
}

const TRIGGER_BLOCKS: Array<{
  id: ChartRuleTriggerKind;
  title: string;
  subtitle: string;
}> = [
  {
    id: 'fixed',
    title: 'Preislinie',
    subtitle: 'Schlusskurs kreuzt die feste Referenzlinie (ab Erstellung)',
  },
  {
    id: 'break',
    title: '20er-Ausbruch',
    subtitle: 'Schlusskurs kreuzt 20er-Hoch (Long) bzw. 20er-Tief (Short)',
  },
  {
    id: 'ema',
    title: 'EMA 20 kreuzen',
    subtitle: 'Schlusskurs kreuzt EMA 20 auf bestätigter Kerze',
  },
];

const FILTER_BLOCKS: Array<{
  id: ChartRuleFilterKind;
  title: string;
  subtitle: string;
}> = [
  {
    id: 'trend',
    title: 'EMA 50 Trend',
    subtitle: 'Schlusskurs liegt über (Long) bzw. unter (Short) EMA 50',
  },
  {
    id: 'vol',
    title: 'Volumen-Filter',
    subtitle: 'Kerzenvolumen liegt über dem 20er-Volumendurchschnitt',
  },
];

const LEVERAGE_PRESETS = [1, 3, 5, 10, 20] as const;

const CHART_W = 760;
const CHART_H = 310;
const PAD_L = 12;
const PAD_R = 88;
const PAD_T = 18;
const PAD_B = 22;

function buildFallbackSampleCandles(basePrice: number, barSeconds: number): OHLCVCandle[] {
  const start = Math.floor(Date.now() / 1000 - 80 * barSeconds) * 1000;
  const out: OHLCVCandle[] = [];
  let p = basePrice > 0 ? basePrice : 65000;
  for (let i = 0; i < 80; i++) {
    const wave = Math.sin(i * 0.24) * 0.0022 + Math.cos(i * 0.11) * 0.0014;
    const open = p;
    const close = open * (1 + wave);
    const high = Math.max(open, close) * (1 + 0.0012 + (i % 3) * 0.0004);
    const low = Math.min(open, close) * (1 - 0.0012 - ((i + 1) % 3) * 0.0004);
    out.push({
      time: start + i * barSeconds * 1000,
      open,
      high,
      low,
      close,
      volume: 120 + ((i * 37) % 190),
    });
    p = close;
  }
  return out;
}

function calcEma(values: number[], length: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < length) return out;
  const k = 2 / (length + 1);
  let sum = 0;
  for (let i = 0; i < length; i++) sum += values[i];
  let ema = sum / length;
  out[length - 1] = ema;
  for (let i = length; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function formatPriceByTick(price: number, tickSize: number): string {
  if (!Number.isFinite(price)) return '—';
  const decimals = Math.max(0, Math.min(6, Math.ceil(-Math.log10(Math.max(tickSize, 1e-6)))));
  return price.toLocaleString('de-DE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatUsdt(value: number, maxDecimals = 4): string {
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: maxDecimals,
  })} USDT`;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createInitialDraft(params: {
  symbol: string;
  timeframe: Timeframe;
  candles: OHLCVCandle[];
  dataOrigin: string;
  baseStrategy: StrategyDefinition;
  seed?: DrawnPositionStrategySeed | null;
}): ChartRuleDraft {
  const effectiveSymbol = params.seed?.symbol || params.symbol || 'BTC/USDT';
  const effectiveTf = params.seed?.timeframe || params.timeframe || '15m';
  const { base, quote } = parseSymbolPair(effectiveSymbol);
  const lastClose =
    params.candles.length > 0 ? params.candles[params.candles.length - 1].close : 65000;
  const entryRaw = params.seed?.entryPrice && params.seed.entryPrice > 0 ? params.seed.entryPrice : lastClose;
  const tickSize = inferTickSize(entryRaw);
  const direction: ChartRuleDirection = params.seed?.direction || 'Long';

  const entryPrice = roundToTick(entryRaw, tickSize);
  const defaultStopDelta = Math.max(tickSize * 2, entryPrice * 0.00385);
  const defaultTargetDelta = Math.max(tickSize * 4, entryPrice * 0.0077);

  const stopPrice = roundToTick(
    params.seed?.stopPrice && params.seed.stopPrice > 0
      ? params.seed.stopPrice
      : direction === 'Long'
      ? entryPrice - defaultStopDelta
      : entryPrice + defaultStopDelta,
    tickSize
  );
  const targetPrice = roundToTick(
    params.seed?.targetPrice && params.seed.targetPrice > 0
      ? params.seed.targetPrice
      : direction === 'Long'
      ? entryPrice + defaultTargetDelta
      : entryPrice - defaultTargetDelta,
    tickSize
  );

  // Default 0.010 BTC (or ~650 USDT notional for non-BTC assets, stepped cleanly)
  const defaultQty =
    base === 'BTC'
      ? 0.01
      : Math.max(0.01, Number((Math.min(650, Math.max(50, params.baseStrategy.initialCapital * 0.65)) / Math.max(entryPrice, 0.0001)).toFixed(3)));

  return {
    name: '',
    parentId: null,
    symbol: effectiveSymbol,
    baseAsset: base,
    quoteAsset: quote,
    timeframe: effectiveTf,
    barSeconds: timeframeToSeconds(effectiveTf),
    direction,
    triggerKind: params.seed ? 'fixed' : 'break',
    filters: ['trend'],
    entryPrice,
    stopPrice,
    targetPrice,
    quantity: defaultQty,
    minQty: base === 'BTC' ? 0.001 : 0.001,
    qtyStep: 0.001,
    tickSize,
    leverage: 10,
    initialCapitalUSDT: Math.max(100, Math.round(params.baseStrategy.initialCapital || 1000)),
    feePercentPerSide: 0.05,
    distanceUnit: 'percent',
    drawingMeta: {
      drawingId: params.seed?.drawingId,
      symbol: effectiveSymbol,
      timeframe: effectiveTf,
      barSeconds: timeframeToSeconds(effectiveTf),
      anchorTimeSec: params.seed?.anchorTimeSec,
      dataOrigin: params.dataOrigin || 'host_chart_live',
      priceBasis: 'last_trade',
    },
  };
}

export const VisualStrategyBuilderModal: React.FC<VisualStrategyBuilderModalProps> = ({
  isOpen,
  onClose,
  symbol,
  timeframe,
  candles,
  dataOrigin,
  baseStrategy,
  initialSeed,
  onSaveStrategy,
  onOpenInBacktestStudio,
}) => {
  const [draft, setDraft] = useState<ChartRuleDraft>(() =>
    createInitialDraft({ symbol, timeframe, candles, dataOrigin, baseStrategy, seed: initialSeed })
  );
  const [undoStack, setUndoStack] = useState<ChartRuleDraft[]>([]);
  const [redoStack, setRedoStack] = useState<ChartRuleDraft[]>([]);
  const [savedVersions, setSavedVersions] = useState<SavedChartRuleEntry[]>(() => loadSavedChartRules());
  const [previewTab, setPreviewTab] = useState<PreviewTab>('RULE');
  const [dropNotice, setDropNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [dragHoverZone, setDragHoverZone] = useState<'trigger' | 'filter' | null>(null);
  const [draggingBlock, setDraggingBlock] = useState<DragBlockPayload | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [importJsonText, setImportJsonText] = useState('');
  const [showImportBox, setShowImportBox] = useState(false);

  // Active SVG price-line pointer drag state
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [activeDrag, setActiveDrag] = useState<{
    role: LineRole;
    pointerId: number;
    snapshot: ChartRuleDraft;
  } | null>(null);

  // Re-initialize cleanly whenever modal opens or initialSeed changes
  useEffect(() => {
    if (!isOpen) return;
    const next = createInitialDraft({
      symbol,
      timeframe,
      candles,
      dataOrigin,
      baseStrategy,
      seed: initialSeed,
    });
    setDraft(next);
    setUndoStack([]);
    setRedoStack([]);
    setSavedVersions(loadSavedChartRules());
    setDropNotice(
      initialSeed
        ? {
            kind: 'info',
            text: `Zeichnung übernommen (${initialSeed.direction}) — wähle jetzt Auslöser & Filter oder verschiebe die Linien.`,
          }
        : null
    );
    setActiveDrag(null);
  }, [isOpen, initialSeed, symbol, timeframe, dataOrigin]);

  const commitDraftChange = useCallback((updater: (prev: ChartRuleDraft) => ChartRuleDraft) => {
    setDraft((prev) => {
      const next = updater(prev);
      setUndoStack((u) => [...u.slice(-39), prev]);
      setRedoStack([]);
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prevUndo) => {
      if (prevUndo.length === 0) return prevUndo;
      const previous = prevUndo[prevUndo.length - 1];
      setDraft((curr) => {
        setRedoStack((r) => [...r.slice(-39), curr]);
        return previous;
      });
      return prevUndo.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      if (prevRedo.length === 0) return prevRedo;
      const next = prevRedo[prevRedo.length - 1];
      setDraft((curr) => {
        setUndoStack((u) => [...u.slice(-39), curr]);
        return next;
      });
      return prevRedo.slice(0, -1);
    });
  }, []);

  // Cancel in-flight drag on Escape or window blur; support Ctrl+Z / Ctrl+Y
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeDrag) {
          e.preventDefault();
          setDraft(activeDrag.snapshot);
          setActiveDrag(null);
          setDropNotice({ kind: 'info', text: 'Linien-Drag abgebrochen — vorheriger Wert wiederhergestellt.' });
          return;
        }
        onClose();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        if (redoStack.length > 0) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    const onBlur = () => {
      if (activeDrag) {
        setDraft(activeDrag.snapshot);
        setActiveDrag(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [isOpen, activeDrag, onClose, undoStack.length, redoStack.length, handleUndo, handleRedo]);

  // Display candles (prefer real host candles; fall back transparently if < 10)
  const usingFallbackCandles = candles.length < 10;
  const chartCandles = useMemo(() => {
    if (!usingFallbackCandles) return candles.slice(-76);
    return buildFallbackSampleCandles(draft.entryPrice, draft.barSeconds);
  }, [candles, usingFallbackCandles, draft.entryPrice, draft.barSeconds]);

  const economics = useMemo(() => computeChartRuleEconomics(draft), [draft]);
  const validation = useMemo(() => validateChartRuleDraft(draft), [draft]);

  // Stable creation timestamp per open session unless saved explicitly
  const [sessionTimestampMs] = useState(() => Date.now());
  const currentSpec = useMemo(
    () => buildChartRuleSpec(draft, sessionTimestampMs),
    [draft, sessionTimestampMs]
  );
  const plainRuleText = useMemo(() => buildPlainGermanRuleText(currentSpec), [currentSpec]);
  const pinePreviewStrict = useMemo(
    () => generateChartRulePineV6(currentSpec, { includeStrictSymbolGuard: true }),
    [currentSpec]
  );
  const jsonPreview = useMemo(() => JSON.stringify(currentSpec, null, 2), [currentSpec]);

  // Reference causal preview on loaded candles (for non-fixed triggers or current history)
  const refEval = useMemo(() => {
    if (!validation.valid || candles.length < 55) return null;
    // For previewing fixed price line signals over history we still keep earliestBarOpenMs strict so it shows 0 retroactive signals!
    return evaluateChartRuleReference(candles, currentSpec);
  }, [candles, currentSpec, validation.valid]);

  // Chart price range & coordinate mapping
  const chartGeometry = useMemo(() => {
    const plotW = CHART_W - PAD_L - PAD_R;
    const plotH = CHART_H - PAD_T - PAD_B;
    const allPrices: number[] = [draft.entryPrice, draft.stopPrice, draft.targetPrice];
    for (const c of chartCandles) {
      allPrices.push(c.high, c.low);
    }
    const rawMin = Math.min(...allPrices.filter(Number.isFinite));
    const rawMax = Math.max(...allPrices.filter(Number.isFinite));
    const span = Math.max(rawMax - rawMin, draft.entryPrice * 0.004, (draft.tickSize ?? 0.01) * 10);
    const minP = rawMin - span * 0.1;
    const maxP = rawMax + span * 0.1;
    const yForPrice = (price: number) => PAD_T + ((maxP - price) / (maxP - minP)) * plotH;
    const priceForY = (y: number) => {
      const clamped = Math.max(PAD_T, Math.min(PAD_T + plotH, y));
      return maxP - ((clamped - PAD_T) / plotH) * (maxP - minP);
    };
    const count = Math.max(1, chartCandles.length);
    const stepX = plotW / count;
    const xForIndex = (i: number) => PAD_L + (i + 0.5) * stepX;

    const closes = chartCandles.map((c) => c.close);
    const ema20 = calcEma(closes, 20);
    const ema50 = calcEma(closes, 50);

    return {
      plotW,
      plotH,
      minP,
      maxP,
      yForPrice,
      priceForY,
      xForIndex,
      candleW: Math.max(2, Math.min(8, stepX * 0.64)),
      ema20,
      ema50,
    };
  }, [chartCandles, draft.entryPrice, draft.stopPrice, draft.targetPrice, draft.tickSize]);

  const tickSize = draft.tickSize ?? inferTickSize(draft.entryPrice);

  const clampLinePrice = useCallback(
    (role: LineRole, candidate: number, current: ChartRuleDraft): number => {
      const rounded = roundToTick(Math.max(tickSize, candidate), tickSize);
      const minGap = tickSize;
      if (role === 'entry') return rounded;
      if (current.direction === 'Long') {
        if (role === 'stop') return Math.min(rounded, roundToTick(current.entryPrice - minGap, tickSize));
        return Math.max(rounded, roundToTick(current.entryPrice + minGap, tickSize));
      } else {
        if (role === 'stop') return Math.max(rounded, roundToTick(current.entryPrice + minGap, tickSize));
        return Math.min(rounded, roundToTick(current.entryPrice - minGap, tickSize));
      }
    },
    [tickSize]
  );

  const updateLinePriceLive = useCallback(
    (role: LineRole, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const svgY = ((clientY - rect.top) / Math.max(1, rect.height)) * CHART_H;
      const rawPrice = chartGeometry.priceForY(svgY);
      setDraft((prev) => {
        const nextPrice = clampLinePrice(role, rawPrice, prev);
        if (role === 'entry') {
          const ds = prev.entryPrice - prev.stopPrice;
          const dt = prev.targetPrice - prev.entryPrice;
          return {
            ...prev,
            entryPrice: nextPrice,
            stopPrice: roundToTick(Math.max(tickSize, nextPrice - ds), tickSize),
            targetPrice: roundToTick(Math.max(tickSize, nextPrice + dt), tickSize),
          };
        }
        return role === 'stop' ? { ...prev, stopPrice: nextPrice } : { ...prev, targetPrice: nextPrice };
      });
    },
    [chartGeometry, clampLinePrice, tickSize]
  );

  const handleLinePointerDown = (role: LineRole, e: React.PointerEvent<SVGGElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without pointer capture
    }
    setActiveDrag({ role, pointerId: e.pointerId, snapshot: { ...draft } });
  };

  const handleLinePointerMove = (role: LineRole, e: React.PointerEvent<SVGGElement>) => {
    if (!activeDrag || activeDrag.role !== role || activeDrag.pointerId !== e.pointerId) return;
    e.preventDefault();
    updateLinePriceLive(role, e.clientY);
  };

  const handleLinePointerUp = (role: LineRole, e: React.PointerEvent<SVGGElement>) => {
    if (!activeDrag || activeDrag.role !== role || activeDrag.pointerId !== e.pointerId) return;
    e.preventDefault();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const snap = activeDrag.snapshot;
    setActiveDrag(null);
    setUndoStack((u) => [...u.slice(-39), snap]);
    setRedoStack([]);
  };

  const handleLineKeyDown = (role: LineRole, e: React.KeyboardEvent<SVGGElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const mult = e.shiftKey ? 10 : 1;
    const delta = (e.key === 'ArrowUp' ? 1 : -1) * tickSize * mult;
    commitDraftChange((prev) => {
      if (role === 'entry') {
        const nextEntry = roundToTick(Math.max(tickSize, prev.entryPrice + delta), tickSize);
        const ds = prev.entryPrice - prev.stopPrice;
        const dt = prev.targetPrice - prev.entryPrice;
        return {
          ...prev,
          entryPrice: nextEntry,
          stopPrice: roundToTick(Math.max(tickSize, nextEntry - ds), tickSize),
          targetPrice: roundToTick(Math.max(tickSize, nextEntry + dt), tickSize),
        };
      }
      const cur = role === 'stop' ? prev.stopPrice : prev.targetPrice;
      const clamped = clampLinePrice(role, cur + delta, prev);
      return role === 'stop' ? { ...prev, stopPrice: clamped } : { ...prev, targetPrice: clamped };
    });
  };

  const handleToggleDirection = (nextDir: ChartRuleDirection) => {
    if (nextDir === draft.direction) return;
    commitDraftChange((prev) => {
      const dsAbs = Math.max(tickSize, Math.abs(prev.entryPrice - prev.stopPrice));
      const dtAbs = Math.max(tickSize, Math.abs(prev.targetPrice - prev.entryPrice));
      const stopPrice =
        nextDir === 'Long'
          ? roundToTick(Math.max(tickSize, prev.entryPrice - dsAbs), tickSize)
          : roundToTick(prev.entryPrice + dsAbs, tickSize);
      const targetPrice =
        nextDir === 'Long'
          ? roundToTick(prev.entryPrice + dtAbs, tickSize)
          : roundToTick(Math.max(tickSize, prev.entryPrice - dtAbs), tickSize);
      return { ...prev, direction: nextDir, stopPrice, targetPrice };
    });
  };

  const handleAssignTrigger = (triggerKind: ChartRuleTriggerKind) => {
    commitDraftChange((prev) => ({ ...prev, triggerKind }));
    setDropNotice({ kind: 'info', text: `Auslöser aktiv: ${TRIGGER_BLOCKS.find((b) => b.id === triggerKind)?.title}` });
  };

  const handleToggleFilter = (filterKind: ChartRuleFilterKind) => {
    commitDraftChange((prev) => {
      const exists = prev.filters.includes(filterKind);
      return {
        ...prev,
        filters: exists ? prev.filters.filter((f) => f !== filterKind) : [...prev.filters, filterKind],
      };
    });
  };

  const handleDropOnZone = (zone: 'trigger' | 'filter', e: React.DragEvent) => {
    e.preventDefault();
    setDragHoverZone(null);
    let payload: DragBlockPayload | null = draggingBlock;
    if (!payload) {
      try {
        const raw = e.dataTransfer.getData('application/x-omega-rule-block');
        if (raw) payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }
    setDraggingBlock(null);
    if (!payload) return;

    if (zone === 'trigger' && payload.group !== 'trigger') {
      setDropNotice({
        kind: 'error',
        text: 'Filter-Bausteine gehören in den Bereich „UND · Filter“, nicht in „WENN · Auslöser“.',
      });
      return;
    }
    if (zone === 'filter' && payload.group !== 'filter') {
      setDropNotice({
        kind: 'error',
        text: 'Auslöser-Bausteine gehören in den Bereich „WENN · Auslöser“, nicht in „UND · Filter“.',
      });
      return;
    }

    if (zone === 'trigger') {
      handleAssignTrigger(payload.id as ChartRuleTriggerKind);
    } else {
      const fid = payload.id as ChartRuleFilterKind;
      if (!draft.filters.includes(fid)) {
        handleToggleFilter(fid);
        setDropNotice({ kind: 'info', text: `Filter hinzugefügt: ${FILTER_BLOCKS.find((b) => b.id === fid)?.title}` });
      } else {
        setDropNotice({ kind: 'info', text: 'Dieser Filter ist bereits aktiv.' });
      }
    }
  };

  const buildAndPersistEntry = (nowMs: number) => {
    const spec = buildChartRuleSpec(draft, nowMs);
    const strategyDef = buildStrategyDefinitionFromChartRule(spec, baseStrategy, draft.name);
    const strictPine = generateChartRulePineV6(spec, { includeStrictSymbolGuard: true });
    const nextVersions = saveChartRuleVersion({
      name: strategyDef.name,
      versionHash: spec.versionHash,
      parentId: draft.parentId ?? null,
      spec,
      pineV6: strictPine,
    });
    setSavedVersions(nextVersions);
    return { spec, strategyDef, strictPine };
  };

  const handleSaveAction = () => {
    if (!validation.valid) return;
    const { spec, strategyDef } = buildAndPersistEntry(Date.now());
    onSaveStrategy(strategyDef, spec);
    setDropNotice({
      kind: 'info',
      text: `Strategie „${strategyDef.name}“ gespeichert (Hash ${spec.versionHash.slice(0, 8)} · Paper/Live unberührt).`,
    });
  };

  const handleOpenBacktestAction = () => {
    if (!validation.valid) return;
    const { spec, strategyDef } = buildAndPersistEntry(Date.now());
    onOpenInBacktestStudio(strategyDef, spec);
    onClose();
  };

  const handleDownloadPine = () => {
    if (!validation.valid) return;
    const slug = `${draft.baseAsset}-${draft.direction}-${draft.leverage}x-${currentSpec.versionHash.slice(0, 6)}`.toLowerCase();
    downloadTextFile(`${slug}.pine`, pinePreviewStrict, 'text/plain;charset=utf-8');
  };

  const handleDownloadJson = () => {
    if (!validation.valid) return;
    const slug = `${draft.baseAsset}-${draft.direction}-${draft.leverage}x-${currentSpec.versionHash.slice(0, 6)}`.toLowerCase();
    downloadTextFile(`${slug}.json`, jsonPreview, 'application/json;charset=utf-8');
  };

  const handleCopyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleLoadVersion = (entry: SavedChartRuleEntry) => {
    const s = entry.spec;
    const trig: ChartRuleTriggerKind =
      s.trigger.right.kind === 'price'
        ? 'fixed'
        : s.trigger.right.kind === 'ema_close'
        ? 'ema'
        : 'break';
    const filters: ChartRuleFilterKind[] = [];
    if (s.allOf.some((f) => f.left === 'close')) filters.push('trend');
    if (s.allOf.some((f) => f.left === 'volume')) filters.push('vol');

    commitDraftChange((prev) => ({
      ...prev,
      name: entry.name,
      parentId: entry.versionHash,
      symbol: s.market.symbol,
      baseAsset: s.market.base,
      quoteAsset: s.market.quote,
      timeframe: s.market.timeframe,
      barSeconds: s.market.barSeconds,
      direction: s.direction,
      triggerKind: trig,
      filters,
      entryPrice: s.example.price,
      stopPrice: s.example.stop,
      targetPrice: s.example.target,
      quantity: s.order.quantityBase,
      leverage: s.model.leverage,
      initialCapitalUSDT: s.model.initialCapitalUSDT,
      feePercentPerSide: s.model.feePercentPerSide,
      distanceUnit: s.exits.unit === 'signal_close_fraction' ? 'percent' : 'points',
    }));
    setDropNotice({ kind: 'info', text: `Version ${entry.versionHash.slice(0, 8)} als Basis geladen (Parent verknüpft).` });
  };

  const handleImportJson = () => {
    const parsed = parseChartRuleJson(importJsonText);
    if (parsed.ok === false) {
      setDropNotice({ kind: 'error', text: parsed.error });
      return;
    }
    const s = parsed.spec;
    handleLoadVersion({
      id: 'imported',
      name: `${s.market.base} ${s.direction} Import`,
      versionHash: s.versionHash,
      parentId: s.parentId,
      savedAtMs: Date.now(),
      spec: s,
      pineV6: generateChartRulePineV6(s, { includeStrictSymbolGuard: true }),
    });
    setImportJsonText('');
    setShowImportBox(false);
  };

  const breakoutLevel = useMemo(() => {
    if (chartCandles.length < 21) return null;
    const prior20 = chartCandles.slice(-21, -1);
    return draft.direction === 'Long'
      ? Math.max(...prior20.map((c) => c.high))
      : Math.min(...prior20.map((c) => c.low));
  }, [chartCandles, draft.direction]);

  if (!isOpen) return null;

  const entryY = chartGeometry.yForPrice(draft.entryPrice);
  const stopY = chartGeometry.yForPrice(draft.stopPrice);
  const targetY = chartGeometry.yForPrice(draft.targetPrice);

  const ema20Path = chartGeometry.ema20
    .map((v, i) => (Number.isFinite(v) ? `${i === 0 || !Number.isFinite(chartGeometry.ema20[i - 1]) ? 'M' : 'L'}${chartGeometry.xForIndex(i).toFixed(1)},${chartGeometry.yForPrice(v).toFixed(1)}` : ''))
    .filter(Boolean)
    .join(' ');
  const ema50Path = chartGeometry.ema50
    .map((v, i) => (Number.isFinite(v) ? `${i === 0 || !Number.isFinite(chartGeometry.ema50[i - 1]) ? 'M' : 'L'}${chartGeometry.xForIndex(i).toFixed(1)},${chartGeometry.yForPrice(v).toFixed(1)}` : ''))
    .filter(Boolean)
    .join(' ');

  const priceAxisTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const p = chartGeometry.maxP - t * (chartGeometry.maxP - chartGeometry.minP);
    return { y: PAD_T + t * chartGeometry.plotH, label: formatPriceByTick(p, tickSize) };
  });

  const lineConfigs: Array<{
    role: LineRole;
    label: string;
    price: number;
    y: number;
    color: string;
    dash?: string;
  }> = [
    { role: 'target', label: 'ZIEL (TP)', price: draft.targetPrice, y: targetY, color: '#089981' },
    { role: 'entry', label: draft.triggerKind === 'fixed' ? 'AUSLÖSER' : 'REFERENZ', price: draft.entryPrice, y: entryY, color: '#00E5FF', dash: draft.triggerKind === 'fixed' ? undefined : '5 3' },
    { role: 'stop', label: 'STOPP (SL)', price: draft.stopPrice, y: stopY, color: '#F23645' },
  ];

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Visueller Futures Strategie-Builder"
    >
      <div className="w-full max-w-[1340px] max-h-[94vh] bg-[#07090E] border border-[#1B2230] text-[#E6EDF3] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#0C1017] border-b border-[#1B2230]">
          <div className="flex items-center gap-2.5 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-[#00E5FF] shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[13px] font-semibold tracking-wide text-[#E6EDF3]">
                  Visueller Futures Strategie-Builder
                </h2>
                <span className="px-1.5 py-0.5 text-[10px] font-mono border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]">
                  {draft.symbol} · {draft.timeframe}
                </span>
                <span className="px-1.5 py-0.5 text-[10px] font-mono border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]">
                  NUR SIMULATION · allowLive: false
                </span>
                {usingFallbackCandles && (
                  <span className="px-1.5 py-0.5 text-[10px] font-mono border border-[#F59E0B]/50 text-[#F59E0B]">
                    Beispieldaten (weniger als 10 Live-Kerzen)
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#8B95A5] truncate">
                Linien im Chart ziehen, Regelbausteine per Drag &amp; Drop kombinieren, exakt rechnen und direkt im Backtest Studio prüfen.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              title="Rückgängig (Strg+Z)"
              className="px-2 py-1 text-[11px] font-mono border border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50 disabled:opacity-40 flex items-center gap-1 cursor-pointer disabled:cursor-default"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Zurück</span>
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              title="Wiederholen (Strg+Y)"
              className="px-2 py-1 text-[11px] font-mono border border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50 disabled:opacity-40 flex items-center gap-1 cursor-pointer disabled:cursor-default"
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Vor</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Schließen (Esc)"
              className="p-1.5 border border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#F23645]/60 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body Grid: Left Interactive Chart + Preview / Right Blocks + Position Model */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#1B2230]">
          {/* LEFT COLUMN (7 cols): Interactive Drag Chart + Futures Economics + Code/Rule Tabs */}
          <div className="lg:col-span-7 flex flex-col min-w-0 divide-y divide-[#1B2230]">
            {/* Interactive Candlestick & Drag-Line Chart */}
            <div className="p-3 bg-[#07090E]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono">
                <div className="flex items-center gap-2">
                  <span className="text-[#8B95A5] uppercase tracking-wider text-[10px]">
                    Chart-Editor (Linien ziehen oder Fokus + ↑/↓)
                  </span>
                  <span className="text-[#64748B]">|</span>
                  <span className="text-[#CBD5E1]">
                    Quelle: {usingFallbackCandles ? 'Demo-Kerzen' : dataOrigin || 'Host-Chart'}
                  </span>
                </div>
                {refEval && (
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="text-[#00E5FF]">
                      Referenz-Signale ({candles.length} Kerzen): {refEval.totalTrades}
                    </span>
                    {refEval.ambiguousIntrabarCount > 0 && (
                      <span className="px-1.5 py-0.5 border border-[#F59E0B]/50 bg-[#F59E0B]/10 text-[#F59E0B]">
                        {refEval.ambiguousIntrabarCount}× Intrabar SL+TP mehrdeutig
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="relative border border-[#1B2230] bg-[#05070B] select-none">
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                  className="w-full h-[270px] sm:h-[310px] block"
                  style={{ touchAction: 'none' }}
                >
                  {/* Grid & Right Axis */}
                  {priceAxisTicks.map((t, idx) => (
                    <g key={idx}>
                      <line
                        x1={PAD_L}
                        x2={CHART_W - PAD_R}
                        y1={t.y}
                        y2={t.y}
                        stroke="#1B2230"
                        strokeWidth={0.7}
                        strokeDasharray="2 3"
                      />
                      <text
                        x={CHART_W - PAD_R + 6}
                        y={t.y + 3}
                        fill="#64748B"
                        fontSize={10}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {t.label}
                      </text>
                    </g>
                  ))}

                  {/* Shaded TP and SL Zones */}
                  <rect
                    x={PAD_L}
                    y={Math.min(entryY, targetY)}
                    width={chartGeometry.plotW}
                    height={Math.max(1, Math.abs(targetY - entryY))}
                    fill="#089981"
                    fillOpacity={0.1}
                  />
                  <rect
                    x={PAD_L}
                    y={Math.min(entryY, stopY)}
                    width={chartGeometry.plotW}
                    height={Math.max(1, Math.abs(stopY - entryY))}
                    fill="#F23645"
                    fillOpacity={0.11}
                  />

                  {/* Candlesticks */}
                  {chartCandles.map((c, i) => {
                    const x = chartGeometry.xForIndex(i);
                    const yHigh = chartGeometry.yForPrice(c.high);
                    const yLow = chartGeometry.yForPrice(c.low);
                    const yOpen = chartGeometry.yForPrice(c.open);
                    const yClose = chartGeometry.yForPrice(c.close);
                    const up = c.close >= c.open;
                    const color = up ? '#089981' : '#F23645';
                    return (
                      <g key={c.time + '-' + i}>
                        <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth={1} opacity={0.85} />
                        <rect
                          x={x - chartGeometry.candleW / 2}
                          y={Math.min(yOpen, yClose)}
                          width={chartGeometry.candleW}
                          height={Math.max(1.2, Math.abs(yClose - yOpen))}
                          fill={color}
                          opacity={0.9}
                        />
                      </g>
                    );
                  })}

                  {/* Active indicator previews */}
                  {draft.triggerKind === 'ema' && ema20Path && (
                    <path d={ema20Path} fill="none" stroke="#38BDF8" strokeWidth={1.35} opacity={0.9} />
                  )}
                  {draft.filters.includes('trend') && ema50Path && (
                    <path d={ema50Path} fill="none" stroke="#F59E0B" strokeWidth={1.35} opacity={0.85} />
                  )}
                  {draft.triggerKind === 'break' && breakoutLevel !== null && (
                    <line
                      x1={PAD_L}
                      x2={CHART_W - PAD_R}
                      y1={chartGeometry.yForPrice(breakoutLevel)}
                      y2={chartGeometry.yForPrice(breakoutLevel)}
                      stroke="#A855F7"
                      strokeWidth={1.1}
                      strokeDasharray="3 3"
                    />
                  )}

                  {/* Draggable Entry / Stop / Target Lines */}
                  {lineConfigs.map((ln) => {
                    const isDraggingThis = activeDrag?.role === ln.role;
                    const clampedY = Math.max(PAD_T + 2, Math.min(CHART_H - PAD_B - 2, ln.y));
                    return (
                      <g
                        key={ln.role}
                        role="slider"
                        tabIndex={0}
                        aria-label={`${ln.label} Preis`}
                        aria-valuenow={ln.price}
                        onPointerDown={(e) => handleLinePointerDown(ln.role, e)}
                        onPointerMove={(e) => handleLinePointerMove(ln.role, e)}
                        onPointerUp={(e) => handleLinePointerUp(ln.role, e)}
                        onPointerCancel={() => {
                          if (activeDrag?.role === ln.role) {
                            setDraft(activeDrag.snapshot);
                            setActiveDrag(null);
                          }
                        }}
                        onKeyDown={(e) => handleLineKeyDown(ln.role, e)}
                        className="cursor-ns-resize focus:outline-none"
                      >
                        {/* Wide invisible hit target for comfortable touch & mouse dragging */}
                        <rect
                          x={PAD_L}
                          y={clampedY - 10}
                          width={CHART_W - PAD_L}
                          height={20}
                          fill="transparent"
                        />
                        <line
                          x1={PAD_L}
                          x2={CHART_W - PAD_R}
                          y1={clampedY}
                          y2={clampedY}
                          stroke={ln.color}
                          strokeWidth={isDraggingThis ? 2.4 : 1.6}
                          strokeDasharray={ln.dash}
                        />
                        {/* Left pill tag */}
                        <rect
                          x={PAD_L + 4}
                          y={clampedY - 9}
                          width={74}
                          height={17}
                          fill="#0C1017"
                          stroke={ln.color}
                          strokeWidth={isDraggingThis ? 1.5 : 1}
                        />
                        <text
                          x={PAD_L + 10}
                          y={clampedY + 3}
                          fill={ln.color}
                          fontSize={9.5}
                          fontWeight={600}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {ln.label}
                        </text>
                        {/* Right price box */}
                        <rect
                          x={CHART_W - PAD_R + 2}
                          y={clampedY - 9}
                          width={PAD_R - 6}
                          height={18}
                          fill={ln.color}
                        />
                        <text
                          x={CHART_W - PAD_R + 6}
                          y={clampedY + 3.5}
                          fill="#07090E"
                          fontSize={10}
                          fontWeight={700}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {formatPriceByTick(ln.price, tickSize)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Futures 10x Exact Economics Strip */}
            <div className="p-3 bg-[#0C1017]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#8B95A5]">
                  Exakte Futures-Ökonomie ({draft.leverage}× Simulations-Hebel · Gebühr {draft.feePercentPerSide} %/Seite)
                </span>
                <span className="text-[10px] font-mono text-[#64748B]">
                  Bei fester Menge ändert der Hebel nur die Startmargin, nicht Stopp-Verlust oder Ziel-Gewinn.
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 font-mono">
                <div className="p-2 bg-[#07090E] border border-[#1B2230]">
                  <div className="text-[9px] text-[#64748B] uppercase">Positionswert</div>
                  <div className="text-[12px] text-[#E6EDF3] font-semibold mt-0.5 tabular-nums">
                    {formatUsdt(economics.notionalUsd, 2)}
                  </div>
                </div>
                <div className="p-2 bg-[#07090E] border border-[#1B2230]">
                  <div className="text-[9px] text-[#64748B] uppercase">Startmargin ≈</div>
                  <div className="text-[12px] text-[#00E5FF] font-semibold mt-0.5 tabular-nums">
                    {formatUsdt(economics.marginUsd, 2)}
                  </div>
                </div>
                <div className="p-2 bg-[#07090E] border border-[#F23645]/35">
                  <div className="text-[9px] text-[#F23645] uppercase">Verlust am Stopp ≈</div>
                  <div className="text-[12px] text-[#F23645] font-semibold mt-0.5 tabular-nums">
                    -{formatUsdt(economics.stopLossEstUsd, 5)}
                  </div>
                  <div className="text-[9px] text-[#8B95A5] tabular-nums">
                    -{economics.stopDistancePct.toFixed(2)} %
                  </div>
                </div>
                <div className="p-2 bg-[#07090E] border border-[#089981]/35">
                  <div className="text-[9px] text-[#10B981] uppercase">Gewinn am Ziel ≈</div>
                  <div className="text-[12px] text-[#10B981] font-semibold mt-0.5 tabular-nums">
                    {economics.targetProfitEstUsd >= 0 ? '+' : ''}
                    {formatUsdt(economics.targetProfitEstUsd, 5)}
                  </div>
                  <div className="text-[9px] text-[#8B95A5] tabular-nums">
                    +{economics.targetDistancePct.toFixed(2)} %
                  </div>
                </div>
                <div className="p-2 bg-[#07090E] border border-[#1B2230]">
                  <div className="text-[9px] text-[#64748B] uppercase">Netto-CRV</div>
                  <div className="text-[12px] text-[#E6EDF3] font-semibold mt-0.5 tabular-nums">
                    {economics.netRiskReward !== null ? `${economics.netRiskReward.toFixed(2)} : 1` : '—'}
                  </div>
                  <div className="text-[9px] text-[#64748B]">nach Gebühren</div>
                </div>
                <div className="p-2 bg-[#07090E] border border-[#1B2230]">
                  <div className="text-[9px] text-[#64748B] uppercase">Hash</div>
                  <div className="text-[11px] text-[#CBD5E1] font-semibold mt-0.5 tabular-nums">
                    {currentSpec.versionHash.slice(0, 10)}
                  </div>
                  <div className="text-[9px] text-[#64748B]">chart-rule/1</div>
                </div>
              </div>
            </div>

            {/* Tabs: Plain-German Rule / Pine v6 / JSON / Saved Versions */}
            <div className="p-3 bg-[#07090E] flex-1 flex flex-col min-h-[210px]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['RULE', 'Regelvorschau'],
                      ['PINE', 'Pine Script v6'],
                      ['JSON', 'Regel-JSON'],
                      ['VERSIONS', `Versionen (${savedVersions.length})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPreviewTab(id)}
                      className={`px-2.5 py-1 text-[11px] font-mono border cursor-pointer transition-colors ${
                        previewTab === id
                          ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                          : 'border-[#1B2230] bg-[#0C1017] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {previewTab === 'PINE' && (
                  <button
                    type="button"
                    onClick={() => handleCopyText('pine', pinePreviewStrict)}
                    className="px-2 py-1 text-[10px] font-mono border border-[#1B2230] bg-[#0C1017] text-[#CBD5E1] hover:border-[#00E5FF]/50 flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'pine' ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                    {copiedKey === 'pine' ? 'Kopiert' : 'Pine kopieren'}
                  </button>
                )}
                {previewTab === 'JSON' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowImportBox((v) => !v)}
                      className="px-2 py-1 text-[10px] font-mono border border-[#1B2230] bg-[#0C1017] text-[#CBD5E1] hover:border-[#00E5FF]/50 cursor-pointer"
                    >
                      JSON laden
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyText('json', jsonPreview)}
                      className="px-2 py-1 text-[10px] font-mono border border-[#1B2230] bg-[#0C1017] text-[#CBD5E1] hover:border-[#00E5FF]/50 flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'json' ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'json' ? 'Kopiert' : 'JSON kopieren'}
                    </button>
                  </div>
                )}
              </div>

              {previewTab === 'RULE' && (
                <div className="p-3 bg-[#0C1017] border border-[#1B2230] text-[12px] leading-relaxed text-[#E6EDF3] space-y-2">
                  <p>{plainRuleText}</p>
                  <p className="text-[11px] text-[#8B95A5] font-mono">
                    Hinweis: Simulations-Entwurf ohne Börsen-Hebeländerung, Funding oder Liquidationsmodell. Kein automatischer Live-Handel (allowLive: false).
                  </p>
                </div>
              )}

              {previewTab === 'PINE' && (
                <pre className="p-2.5 bg-[#05070B] border border-[#1B2230] text-[11px] font-mono text-[#CBD5E1] overflow-x-auto max-h-[210px] leading-relaxed">
                  {pinePreviewStrict}
                </pre>
              )}

              {previewTab === 'JSON' && (
                <div className="space-y-2">
                  {showImportBox && (
                    <div className="p-2 bg-[#0C1017] border border-[#00E5FF]/40 space-y-1.5">
                      <textarea
                        value={importJsonText}
                        onChange={(e) => setImportJsonText(e.target.value)}
                        rows={4}
                        placeholder="chart-rule/1 JSON hier einfügen..."
                        className="w-full p-2 bg-[#07090E] border border-[#1B2230] text-[11px] font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowImportBox(false)}
                          className="px-2 py-1 text-[10px] font-mono border border-[#1B2230] text-[#8B95A5] cursor-pointer"
                        >
                          Abbrechen
                        </button>
                        <button
                          type="button"
                          onClick={handleImportJson}
                          className="px-2.5 py-1 text-[10px] font-mono border border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF] cursor-pointer"
                        >
                          Importieren
                        </button>
                      </div>
                    </div>
                  )}
                  <pre className="p-2.5 bg-[#05070B] border border-[#1B2230] text-[11px] font-mono text-[#CBD5E1] overflow-x-auto max-h-[210px] leading-relaxed">
                    {jsonPreview}
                  </pre>
                </div>
              )}

              {previewTab === 'VERSIONS' && (
                <div className="space-y-1.5 max-h-[210px] overflow-y-auto">
                  {savedVersions.length === 0 ? (
                    <div className="p-3 bg-[#0C1017] border border-[#1B2230] text-[11px] font-mono text-[#64748B]">
                      Noch keine Regel-Version lokal gespeichert. Speichere deinen ersten Entwurf rechts unten.
                    </div>
                  ) : (
                    savedVersions.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0C1017] border border-[#1B2230] text-[11px] font-mono"
                      >
                        <div className="min-w-0">
                          <div className="text-[#E6EDF3] truncate">{v.name}</div>
                          <div className="text-[10px] text-[#64748B]">
                            #{v.versionHash.slice(0, 8)} · {v.spec.market.symbol} {v.spec.market.timeframe} · {v.spec.direction} · {v.spec.model.leverage}×
                            {v.parentId ? ` · Parent ${v.parentId.slice(0, 6)}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleLoadVersion(v)}
                            className="px-2 py-0.5 border border-[#00E5FF]/50 text-[#00E5FF] hover:bg-[#00E5FF]/10 cursor-pointer"
                          >
                            Laden
                          </button>
                          <button
                            type="button"
                            onClick={() => setSavedVersions(deleteChartRuleVersion(v.id))}
                            title="Version entfernen"
                            className="p-1 border border-[#1B2230] text-[#8B95A5] hover:text-[#F23645] cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN (5 cols): 01 Rule Blocks (Drag & Drop) + 02 Position Model + Validation + Actions */}
          <div className="lg:col-span-5 flex flex-col min-w-0 divide-y divide-[#1B2230] bg-[#090D14]">
            {/* 01 · Regelbausteine */}
            <div className="p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#00E5FF] font-semibold">
                  01 · Regelbausteine (Drag &amp; Drop oder Klick)
                </span>
                <History className="w-3.5 h-3.5 text-[#64748B]" />
              </div>

              {/* Palette */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono text-[#8B95A5] uppercase">Auslöser-Palette</div>
                  {TRIGGER_BLOCKS.map((blk) => {
                    const active = draft.triggerKind === blk.id;
                    return (
                      <div
                        key={blk.id}
                        draggable
                        onDragStart={(e) => {
                          const payload: DragBlockPayload = { group: 'trigger', id: blk.id };
                          setDraggingBlock(payload);
                          e.dataTransfer.setData('application/x-omega-rule-block', JSON.stringify(payload));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        onDragEnd={() => {
                          setDraggingBlock(null);
                          setDragHoverZone(null);
                        }}
                        onClick={() => handleAssignTrigger(blk.id)}
                        className={`p-2 border cursor-grab active:cursor-grabbing transition-colors flex items-start gap-1.5 ${
                          active
                            ? 'border-[#00E5FF]/70 bg-[#00E5FF]/12 text-[#E6EDF3]'
                            : 'border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/40'
                        }`}
                      >
                        <GripVertical className="w-3.5 h-3.5 text-[#64748B] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono font-semibold">{blk.title}</div>
                          <div className="text-[10px] text-[#8B95A5] leading-snug">{blk.subtitle}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono text-[#8B95A5] uppercase">Filter-Palette</div>
                  {FILTER_BLOCKS.map((blk) => {
                    const active = draft.filters.includes(blk.id);
                    return (
                      <div
                        key={blk.id}
                        draggable
                        onDragStart={(e) => {
                          const payload: DragBlockPayload = { group: 'filter', id: blk.id };
                          setDraggingBlock(payload);
                          e.dataTransfer.setData('application/x-omega-rule-block', JSON.stringify(payload));
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                        onDragEnd={() => {
                          setDraggingBlock(null);
                          setDragHoverZone(null);
                        }}
                        onClick={() => handleToggleFilter(blk.id)}
                        className={`p-2 border cursor-grab active:cursor-grabbing transition-colors flex items-start gap-1.5 ${
                          active
                            ? 'border-[#F59E0B]/70 bg-[#F59E0B]/12 text-[#E6EDF3]'
                            : 'border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#F59E0B]/40'
                        }`}
                      >
                        <GripVertical className="w-3.5 h-3.5 text-[#64748B] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-mono font-semibold">{blk.title}</div>
                          <div className="text-[10px] text-[#8B95A5] leading-snug">{blk.subtitle}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Drop Zones */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragHoverZone('trigger');
                  }}
                  onDragLeave={() => setDragHoverZone(null)}
                  onDrop={(e) => handleDropOnZone('trigger', e)}
                  className={`p-2 border border-dashed transition-colors ${
                    dragHoverZone === 'trigger'
                      ? 'border-[#00E5FF] bg-[#00E5FF]/15'
                      : 'border-[#1B2230] bg-[#07090E]'
                  }`}
                >
                  <div className="text-[10px] font-mono uppercase text-[#00E5FF] mb-1">WENN · Auslöser</div>
                  <div className="px-2 py-1 bg-[#0C1017] border border-[#00E5FF]/50 text-[11px] font-mono text-[#E6EDF3]">
                    {TRIGGER_BLOCKS.find((b) => b.id === draft.triggerKind)?.title}
                  </div>
                </div>

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragHoverZone('filter');
                  }}
                  onDragLeave={() => setDragHoverZone(null)}
                  onDrop={(e) => handleDropOnZone('filter', e)}
                  className={`p-2 border border-dashed transition-colors ${
                    dragHoverZone === 'filter'
                      ? 'border-[#F59E0B] bg-[#F59E0B]/15'
                      : 'border-[#1B2230] bg-[#07090E]'
                  }`}
                >
                  <div className="text-[10px] font-mono uppercase text-[#F59E0B] mb-1">UND · Filter</div>
                  {draft.filters.length === 0 ? (
                    <div className="text-[10px] font-mono text-[#64748B] py-1">
                      Kein Zusatzfilter (hier ablegen)
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {draft.filters.map((fid) => (
                        <button
                          key={fid}
                          type="button"
                          onClick={() => handleToggleFilter(fid)}
                          title="Filter entfernen"
                          className="px-1.5 py-0.5 bg-[#0C1017] border border-[#F59E0B]/50 text-[10px] font-mono text-[#F59E0B] hover:border-[#F23645] flex items-center gap-1 cursor-pointer"
                        >
                          <span>{FILTER_BLOCKS.find((b) => b.id === fid)?.title}</span>
                          <X className="w-2.5 h-2.5" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {dropNotice && (
                <div
                  className={`px-2.5 py-1.5 text-[11px] font-mono border ${
                    dropNotice.kind === 'error'
                      ? 'border-[#F23645]/60 bg-[#F23645]/10 text-[#F23645]'
                      : 'border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#CBD5E1]'
                  }`}
                >
                  {dropNotice.text}
                </div>
              )}
            </div>

            {/* 02 · Positionsmodell */}
            <div className="p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider text-[#00E5FF] font-semibold">
                  02 · Positionsmodell &amp; Preislinien
                </span>
                <div className="flex border border-[#1B2230]">
                  {(['Long', 'Short'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => handleToggleDirection(dir)}
                      className={`px-3 py-0.5 text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                        draft.direction === dir
                          ? dir === 'Long'
                            ? 'bg-[#089981] text-[#07090E]'
                            : 'bg-[#F23645] text-white'
                          : 'bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>

              {/* Strategy Name */}
              <div>
                <label className="block text-[10px] font-mono text-[#8B95A5] mb-0.5">
                  Strategiename (optional)
                </label>
                <input
                  type="text"
                  value={draft.name || ''}
                  onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  placeholder={`${draft.baseAsset} ${draft.direction} ${draft.leverage}× Entwurf`}
                  className="w-full px-2 py-1 bg-[#07090E] border border-[#1B2230] text-[12px] font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
                />
              </div>

              {/* Entry / Stop / Target numeric fields */}
              <div className="grid grid-cols-3 gap-2 font-mono">
                <div>
                  <label className="block text-[10px] text-[#00E5FF] mb-0.5">Referenz</label>
                  <input
                    type="number"
                    step={tickSize}
                    value={draft.entryPrice}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) commitDraftChange((p) => ({ ...p, entryPrice: val }));
                    }}
                    className="w-full px-2 py-1 bg-[#07090E] border border-[#00E5FF]/40 text-[12px] text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#00E5FF]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#F23645] mb-0.5">Stopp (SL)</label>
                  <input
                    type="number"
                    step={tickSize}
                    value={draft.stopPrice}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) commitDraftChange((p) => ({ ...p, stopPrice: val }));
                    }}
                    className="w-full px-2 py-1 bg-[#07090E] border border-[#F23645]/40 text-[12px] text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#F23645]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#10B981] mb-0.5">Ziel (TP)</label>
                  <input
                    type="number"
                    step={tickSize}
                    value={draft.targetPrice}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) commitDraftChange((p) => ({ ...p, targetPrice: val }));
                    }}
                    className="w-full px-2 py-1 bg-[#07090E] border border-[#089981]/40 text-[12px] text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#089981]"
                  />
                </div>
              </div>

              {/* Quantity, Leverage, Fee, Distance Unit */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono">
                <div>
                  <label className="block text-[10px] text-[#8B95A5] mb-0.5">
                    Menge ({draft.baseAsset})
                  </label>
                  <input
                    type="number"
                    step={draft.qtyStep ?? 0.001}
                    value={draft.quantity}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) commitDraftChange((p) => ({ ...p, quantity: val }));
                    }}
                    className="w-full px-2 py-1 bg-[#07090E] border border-[#1B2230] text-[12px] text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#00E5FF]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-[#8B95A5] mb-0.5">Gebühr / Seite (%)</label>
                  <input
                    type="number"
                    step={0.01}
                    min={0}
                    max={2}
                    value={draft.feePercentPerSide}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) commitDraftChange((p) => ({ ...p, feePercentPerSide: val }));
                    }}
                    className="w-full px-2 py-1 bg-[#07090E] border border-[#1B2230] text-[12px] text-[#E6EDF3] tabular-nums focus:outline-none focus:border-[#00E5FF]"
                  />
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-[10px] text-[#8B95A5] mb-0.5">Abstandsart</label>
                  <select
                    value={draft.distanceUnit}
                    onChange={(e) =>
                      commitDraftChange((p) => ({
                        ...p,
                        distanceUnit: e.target.value as ChartRuleDistanceUnit,
                      }))
                    }
                    className="w-full px-2 py-1 bg-[#07090E] border border-[#1B2230] text-[12px] text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
                  >
                    <option value="percent">Prozent (%)</option>
                    <option value="points">{draft.quoteAsset} je {draft.baseAsset}</option>
                  </select>
                </div>
              </div>

              {/* Leverage selector 1x - 20x */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 font-mono">
                <span className="text-[10px] text-[#8B95A5]">Simulations-Hebel (1×–20×):</span>
                <div className="flex items-center gap-1">
                  {LEVERAGE_PRESETS.map((lev) => (
                    <button
                      key={lev}
                      type="button"
                      onClick={() => commitDraftChange((p) => ({ ...p, leverage: lev }))}
                      className={`px-2 py-0.5 text-[11px] border cursor-pointer ${
                        draft.leverage === lev
                          ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF] font-semibold'
                          : 'border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {lev}×
                    </button>
                  ))}
                  <input
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={draft.leverage}
                    onChange={(e) => {
                      const val = Math.round(Number(e.target.value));
                      if (Number.isFinite(val)) commitDraftChange((p) => ({ ...p, leverage: val }));
                    }}
                    aria-label="Benutzerdefinierter Hebel"
                    className="w-12 px-1.5 py-0.5 bg-[#07090E] border border-[#1B2230] text-[11px] text-[#E6EDF3] text-center tabular-nums focus:outline-none focus:border-[#00E5FF]"
                  />
                </div>
              </div>
            </div>

            {/* 03 · Validation & Actions */}
            <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
              <div className="space-y-1.5">
                {validation.errors.map((err, i) => (
                  <div
                    key={`err-${i}`}
                    className="flex items-start gap-2 px-2.5 py-1.5 bg-[#F23645]/10 border border-[#F23645]/50 text-[11px] font-mono text-[#F23645]"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{err}</span>
                  </div>
                ))}
                {validation.warnings.map((warn, i) => (
                  <div
                    key={`warn-${i}`}
                    className="flex items-start gap-2 px-2.5 py-1.5 bg-[#F59E0B]/10 border border-[#F59E0B]/40 text-[11px] font-mono text-[#F59E0B]"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{warn}</span>
                  </div>
                ))}
              </div>

              <div className="space-y-2 pt-2">
                <button
                  type="button"
                  disabled={!validation.valid}
                  onClick={handleOpenBacktestAction}
                  className="w-full py-2 px-3 bg-[#00E5FF] hover:bg-[#38BDF8] disabled:bg-[#1B2230] disabled:text-[#64748B] text-[#07090E] font-mono font-bold text-[12px] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Im Backtest Studio öffnen &amp; testen
                </button>

                <button
                  type="button"
                  disabled={!validation.valid}
                  onClick={handleSaveAction}
                  className="w-full py-1.5 px-3 border border-[#089981]/70 bg-[#089981]/15 hover:bg-[#089981]/25 disabled:opacity-40 text-[#10B981] font-mono font-semibold text-[11px] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  Als Strategie speichern (Paper/Live unberührt)
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!validation.valid}
                    onClick={handleDownloadPine}
                    className="py-1.5 px-2 border border-[#1B2230] bg-[#07090E] hover:border-[#00E5FF]/50 disabled:opacity-40 text-[#CBD5E1] font-mono text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Code2 className="w-3.5 h-3.5 text-[#00E5FF]" />
                    <Download className="w-3 h-3" />
                    Pine v6 (.pine)
                  </button>
                  <button
                    type="button"
                    disabled={!validation.valid}
                    onClick={handleDownloadJson}
                    className="py-1.5 px-2 border border-[#1B2230] bg-[#07090E] hover:border-[#00E5FF]/50 disabled:opacity-40 text-[#CBD5E1] font-mono text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <FileJson className="w-3.5 h-3.5 text-[#F59E0B]" />
                    <Download className="w-3 h-3" />
                    Regel-JSON (.json)
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default VisualStrategyBuilderModal;
