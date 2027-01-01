import { useSyncExternalStore } from 'react';
import type { DrawingToolId } from './proChartContracts';

export type RadialActionCategory = 'TRADING' | 'DRAWING' | 'CHART';

export type RadialActionTone = 'cyan' | 'long' | 'short' | 'amber' | 'neutral';

export type RadialActionId =
  // Trading & Order Actions (Paper Book)
  | 'order_limit_long'
  | 'order_limit_short'
  | 'order_set_sl'
  | 'order_set_tp'
  | 'order_market_long'
  | 'order_market_short'
  | 'order_break_even'
  | 'order_close_position'
  | 'order_cancel_pending'
  // In place of the long and short orders while a position is open
  | 'position_increase'
  | 'position_reduce'
  | 'position_increase_now'
  | 'position_reduce_now'
  // Drawing Tools & Switches
  | 'draw_drop_hline'
  | 'draw_trend_line'
  | 'draw_trend_ray'
  | 'draw_trend_horizontal'
  | 'draw_trend_vertical'
  | 'draw_fib_retracement'
  | 'draw_fib_extension'
  | 'draw_parallel_channel'
  | 'draw_pattern_rectangle'
  | 'draw_position_long'
  | 'draw_position_short'
  | 'draw_price_range'
  | 'draw_brush'
  | 'draw_text_note'
  | 'draw_ruler_measure'
  | 'draw_cursor_crosshair'
  | 'flag_magnet'
  | 'flag_stay_in_mode'
  | 'flag_lock_drawings'
  | 'flag_toggle_visibility'
  | 'draw_clear_all'
  // Chart & Workspace Actions
  | 'chart_reset_zoom'
  | 'chart_copy_price'
  | 'chart_toggle_object_tree'
  | 'chart_open_strategy_builder'
  | 'chart_open_radial_config';

export interface RadialActionDef {
  id: RadialActionId;
  category: RadialActionCategory;
  /** Short 1-2 word label rendered inside the compact radial slice. */
  shortLabel: string;
  /** Full German label shown in the center hub hover readout & Config catalog. */
  label: string;
  /** Concise explanation of what happens on click. */
  description: string;
  tone: RadialActionTone;
  /** True when the action acts directly on the clicked chart price level. */
  usesClickedPrice?: boolean;
  /** True when the action submits an immediate market order (eligible for 2-click confirm). */
  isMarketOrder?: boolean;
  /** Associated drawing tool ID when selecting a drawing tool. */
  drawingToolId?: DrawingToolId;
}

export const RADIAL_ACTION_CATALOG: readonly RadialActionDef[] = [
  // ---- TRADING & ORDERS (Paper Book) ----
  {
    id: 'order_limit_long',
    category: 'TRADING',
    shortLabel: 'Limit Long',
    label: 'Limit / Stop Long am Kurs',
    description: 'Platziert eine Paper-Long-Order direkt auf dem geklickten Preisniveau (Limit unter Kurs, Stop darüber).',
    tone: 'long',
    usesClickedPrice: true,
  },
  {
    id: 'order_limit_short',
    category: 'TRADING',
    shortLabel: 'Limit Short',
    label: 'Limit / Stop Short am Kurs',
    description: 'Platziert eine Paper-Short-Order direkt auf dem geklickten Preisniveau (Limit über Kurs, Stop darunter).',
    tone: 'short',
    usesClickedPrice: true,
  },
  {
    id: 'order_set_sl',
    category: 'TRADING',
    shortLabel: 'SL setzen',
    label: 'Stop-Loss am Kurs setzen',
    description: 'Verschiebt den Stop-Loss der offenen Paper-Position dieses Symbols sofort auf den geklickten Kurs.',
    tone: 'short',
    usesClickedPrice: true,
  },
  {
    id: 'order_set_tp',
    category: 'TRADING',
    shortLabel: 'TP setzen',
    label: 'Take-Profit am Kurs setzen',
    description: 'Verschiebt den Take-Profit der offenen Paper-Position dieses Symbols sofort auf den geklickten Kurs.',
    tone: 'long',
    usesClickedPrice: true,
  },
  {
    id: 'order_market_long',
    category: 'TRADING',
    shortLabel: 'Buy Market',
    label: 'Market Long auslösen',
    description: 'Eröffnet sofort eine Paper-Long-Position zum aktuellen Marktpreis.',
    tone: 'long',
    isMarketOrder: true,
  },
  {
    id: 'order_market_short',
    category: 'TRADING',
    shortLabel: 'Sell Market',
    label: 'Market Short auslösen',
    description: 'Führt sofort eine Paper-Sell-/Short-Order zum aktuellen Marktpreis aus.',
    tone: 'short',
    isMarketOrder: true,
  },
  {
    id: 'order_break_even',
    category: 'TRADING',
    shortLabel: 'Break-Even',
    label: 'SL auf Break-Even ziehen',
    description: 'Zieht den Stop-Loss der offenen Paper-Position direkt auf den Einstiegskurs nach.',
    tone: 'amber',
  },
  {
    id: 'order_close_position',
    category: 'TRADING',
    shortLabel: 'Close Pos',
    label: 'Offene Position schließen',
    description: 'Schließt die aktive Paper-Position für das aktuelle Symbol zum Marktpreis.',
    tone: 'short',
    isMarketOrder: true,
  },
  {
    id: 'order_cancel_pending',
    category: 'TRADING',
    shortLabel: 'Cancel Lim',
    label: 'Pending Limit-Orders löschen',
    description: 'Storniert alle offenen Chart-Limit-/Stop-Orders für das aktuelle Symbol.',
    tone: 'amber',
  },

  // ---- DRAWING TOOLS & SWITCHES ----
  {
    id: 'draw_drop_hline',
    category: 'DRAWING',
    shortLabel: 'H-Linie @Px',
    label: 'Horizontale Linie sofort am Kurs',
    description: 'Zeichnet ohne zweiten Klick sofort eine horizontale Support-/Widerstandslinie am geklickten Kurs.',
    tone: 'cyan',
    usesClickedPrice: true,
  },
  {
    id: 'draw_trend_line',
    category: 'DRAWING',
    shortLabel: 'Trendlinie',
    label: 'Trendlinie zeichnen',
    description: 'Aktiviert das Trendlinien-Werkzeug für zwei Kurs-Ankerpunkte.',
    tone: 'cyan',
    drawingToolId: 'trend_line',
  },
  {
    id: 'draw_trend_ray',
    category: 'DRAWING',
    shortLabel: 'Strahl',
    label: 'Strahl zeichnen',
    description: 'Aktiviert den nach rechts unbegrenzten Trendstrahl.',
    tone: 'cyan',
    drawingToolId: 'trend_ray',
  },
  {
    id: 'draw_trend_horizontal',
    category: 'DRAWING',
    shortLabel: 'H-Linie Tool',
    label: 'Horizontale Linie (Werkzeug)',
    description: 'Aktiviert das Werkzeug für horizontale Preislinien.',
    tone: 'cyan',
    drawingToolId: 'trend_horizontal',
  },
  {
    id: 'draw_trend_vertical',
    category: 'DRAWING',
    shortLabel: 'V-Linie',
    label: 'Vertikale Zeitlinie',
    description: 'Aktiviert das Werkzeug zum Markieren eines festen Zeitpunkts.',
    tone: 'cyan',
    drawingToolId: 'trend_vertical',
  },
  {
    id: 'draw_fib_retracement',
    category: 'DRAWING',
    shortLabel: 'Fibonacci',
    label: 'Fib-Retracement',
    description: 'Aktiviert das Fibonacci-Retracement-Werkzeug (0.382 / 0.5 / 0.618).',
    tone: 'cyan',
    drawingToolId: 'fib_retracement',
  },
  {
    id: 'draw_fib_extension',
    category: 'DRAWING',
    shortLabel: 'Fib Ext',
    label: 'Trend-Fib-Extension',
    description: 'Aktiviert die Fibonacci-Kursziel-Projektion.',
    tone: 'cyan',
    drawingToolId: 'fib_extension',
  },
  {
    id: 'draw_parallel_channel',
    category: 'DRAWING',
    shortLabel: 'Kanal',
    label: 'Paralleler Kanal',
    description: 'Aktiviert den Trendkanal mit paralleler Ober- und Unterkante.',
    tone: 'cyan',
    drawingToolId: 'parallel_channel',
  },
  {
    id: 'draw_pattern_rectangle',
    category: 'DRAWING',
    shortLabel: 'Zone',
    label: 'Rechteck / Zone',
    description: 'Aktiviert das Rechteck-Werkzeug für Supply-/Demand-Zonen.',
    tone: 'cyan',
    drawingToolId: 'pattern_rectangle',
  },
  {
    id: 'draw_position_long',
    category: 'DRAWING',
    shortLabel: 'CRV Long',
    label: 'Long-Position (CRV-Planer)',
    description: 'Aktiviert das visuelle Long-CRV-Planungswerkzeug im Chart.',
    tone: 'long',
    drawingToolId: 'position_long',
  },
  {
    id: 'draw_position_short',
    category: 'DRAWING',
    shortLabel: 'CRV Short',
    label: 'Short-Position (CRV-Planer)',
    description: 'Aktiviert das visuelle Short-CRV-Planungswerkzeug im Chart.',
    tone: 'short',
    drawingToolId: 'position_short',
  },
  {
    id: 'draw_price_range',
    category: 'DRAWING',
    shortLabel: 'Spanne',
    label: 'Preisspanne / Prognose',
    description: 'Aktiviert das Preisspannen-Werkzeug mit Prozent- & Delta-Anzeige.',
    tone: 'cyan',
    drawingToolId: 'price_range_forecast',
  },
  {
    id: 'draw_brush',
    category: 'DRAWING',
    shortLabel: 'Pinsel',
    label: 'Pinsel (Freihand)',
    description: 'Aktiviert den Freihand-Pinsel für schnelle Chart-Skizzen.',
    tone: 'cyan',
    drawingToolId: 'brush',
  },
  {
    id: 'draw_text_note',
    category: 'DRAWING',
    shortLabel: 'Notiz',
    label: 'Textnotiz setzen',
    description: 'Aktiviert das Textnotiz-Werkzeug für Chart-Kommentare.',
    tone: 'cyan',
    drawingToolId: 'text_note',
  },
  {
    id: 'draw_ruler_measure',
    category: 'DRAWING',
    shortLabel: 'Messen',
    label: 'Messlineal',
    description: 'Aktiviert das Messlineal für Preis-, Prozent- und Kerzenabstand.',
    tone: 'cyan',
    drawingToolId: 'ruler_measure',
  },
  {
    id: 'draw_cursor_crosshair',
    category: 'DRAWING',
    shortLabel: 'Cursor',
    label: 'Fadenkreuz (Werkzeug beenden)',
    description: 'Wechselt sofort zurück zum Standard-Fadenkreuz.',
    tone: 'neutral',
    drawingToolId: 'cursor_crosshair',
  },
  {
    id: 'flag_magnet',
    category: 'DRAWING',
    shortLabel: 'Magnet',
    label: 'OHLC-Magnet umschalten',
    description: 'Schaltet das automatische Einrasten an Kerzen-Hochs und -Tiefs um.',
    tone: 'amber',
  },
  {
    id: 'flag_stay_in_mode',
    category: 'DRAWING',
    shortLabel: 'Dauermodus',
    label: 'Im Zeichenmodus bleiben',
    description: 'Hält das gewählte Zeichenwerkzeug nach dem Zeichnen aktiv.',
    tone: 'amber',
  },
  {
    id: 'flag_lock_drawings',
    category: 'DRAWING',
    shortLabel: 'Sperren',
    label: 'Zeichnungen sperren',
    description: 'Schützt alle Zeichnungen vor versehentlichem Verschieben.',
    tone: 'amber',
  },
  {
    id: 'flag_toggle_visibility',
    category: 'DRAWING',
    shortLabel: 'An/Aus',
    label: 'Zeichnungen ein-/ausblenden',
    description: 'Blendet alle gezeichneten Objekte temporär ein oder aus.',
    tone: 'neutral',
  },
  {
    id: 'draw_clear_all',
    category: 'DRAWING',
    shortLabel: 'Clear Draw',
    label: 'Alle Zeichnungen löschen',
    description: 'Entfernt sämtliche Zeichnungen auf dem aktuellen Symbol.',
    tone: 'short',
  },

  // ---- CHART & WORKSPACE ACTIONS ----
  {
    id: 'chart_reset_zoom',
    category: 'CHART',
    shortLabel: 'Reset View',
    label: 'Chart-Zoom zurücksetzen',
    description: 'Stellt die Standard-Ansicht und Auto-Skalierung des Charts wieder her.',
    tone: 'neutral',
  },
  {
    id: 'chart_copy_price',
    category: 'CHART',
    shortLabel: 'Preis kop.',
    label: 'Klickpreis kopieren',
    description: 'Kopiert das exakt geklickte Kursniveau in die Zwischenablage.',
    tone: 'neutral',
    usesClickedPrice: true,
  },
  {
    id: 'chart_toggle_object_tree',
    category: 'CHART',
    shortLabel: 'Objektbaum',
    label: 'Objektbaum ein-/ausblenden',
    description: 'Öffnet oder schließt die Ebenen- und Zeichenobjekt-Liste im Chart.',
    tone: 'neutral',
  },
  {
    id: 'chart_open_strategy_builder',
    category: 'CHART',
    shortLabel: 'Builder',
    label: 'Strategie-Builder öffnen',
    description: 'Öffnet den visuellen Strategie-Builder aus dem Terminal.',
    tone: 'cyan',
  },
  {
    id: 'chart_open_radial_config',
    category: 'CHART',
    shortLabel: 'Config',
    label: 'Rechtsklick-Config öffnen',
    description: 'Wechselt direkt in den Konfigurations-Tab für dieses Radialmenü.',
    tone: 'neutral',
  },
];

/** Not in the catalog: these appear by themselves while a position is open. */
const POSITION_ACTIONS: readonly RadialActionDef[] = [
  {
    id: 'position_increase',
    category: 'TRADING',
    shortLabel: 'Vergrößern',
    label: 'Position am Kurs vergrößern',
    description: 'Vergrößert die offene Position, sobald der geklickte Kurs erreicht ist.',
    tone: 'cyan',
    usesClickedPrice: true,
  },
  {
    id: 'position_reduce',
    category: 'TRADING',
    shortLabel: 'Reduzieren',
    label: 'Position am Kurs reduzieren',
    description: 'Verkleinert die offene Position, sobald der geklickte Kurs erreicht ist.',
    tone: 'amber',
    usesClickedPrice: true,
  },
  {
    id: 'position_increase_now',
    category: 'TRADING',
    shortLabel: '+ Sofort',
    label: 'Position sofort vergrößern',
    description: 'Vergrößert die offene Position zum aktuellen Marktpreis.',
    tone: 'cyan',
  },
  {
    id: 'position_reduce_now',
    category: 'TRADING',
    shortLabel: '- Sofort',
    label: 'Position sofort reduzieren',
    description: 'Verkleinert die offene Position zum aktuellen Marktpreis.',
    tone: 'amber',
  },
];

/** The wheel while a position is open: buying adds to a long and reduces a short, selling the reverse. */
export function radialSlotsForPosition(
  slots: readonly RadialActionId[],
  side: 'LONG' | 'SHORT' | null | undefined
): RadialActionId[] {
  if (!side) return [...slots];
  const buys = side === 'LONG' ? 'position_increase' : 'position_reduce';
  const sells = side === 'LONG' ? 'position_reduce' : 'position_increase';
  const swap: Partial<Record<RadialActionId, RadialActionId>> = {
    order_limit_long: buys,
    order_limit_short: sells,
    order_market_long: `${buys}_now`,
    order_market_short: `${sells}_now`,
  };
  return slots.map((id) => swap[id] ?? id);
}

export const RADIAL_ACTION_MAP: Readonly<Record<RadialActionId, RadialActionDef>> =
  [...RADIAL_ACTION_CATALOG, ...POSITION_ACTIONS].reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<RadialActionId, RadialActionDef>
  );

export type RadialSlotCount = 6 | 8 | 10;
export type RadialSizePreset = 'compact' | 'standard';

export interface RadialMenuConfig {
  version: 1;
  enabled: boolean;
  slotCount: RadialSlotCount;
  slots: RadialActionId[];
  sizePreset: RadialSizePreset;
  useCustomOrderSize: boolean;
  customOrderSizeUsd: number;
  confirmMarketOrders: boolean;
}

export interface RadialPresetDef {
  id: 'balanced' | 'scalper' | 'charting';
  name: string;
  description: string;
  slotCount: RadialSlotCount;
  slots: RadialActionId[];
}

export const RADIAL_PRESETS: readonly RadialPresetDef[] = [
  {
    id: 'balanced',
    name: 'Ausgewogen (Standard)',
    description: 'Kombiniert Limit-Orders, SL/TP am Kurs und die wichtigsten Zeichen-Tools.',
    slotCount: 8,
    slots: [
      'order_limit_long',
      'order_set_tp',
      'draw_drop_hline',
      'draw_trend_line',
      'order_limit_short',
      'order_set_sl',
      'draw_fib_retracement',
      'chart_reset_zoom',
    ],
  },
  {
    id: 'scalper',
    name: 'Scalper & Execution',
    description: 'Voller Fokus auf Blitz-Orders, Limit/Stop am Kurs, SL, TP, Break-Even & Close.',
    slotCount: 8,
    slots: [
      'order_limit_long',
      'order_market_long',
      'order_set_tp',
      'order_break_even',
      'order_limit_short',
      'order_market_short',
      'order_set_sl',
      'order_close_position',
    ],
  },
  {
    id: 'charting',
    name: 'Chart-Analyse & Zeichnen',
    description: 'Alle Kern-Zeichenwerkzeuge inkl. H-Linie am Kurs, Fib, Zonen, CRV & Magnet.',
    slotCount: 8,
    slots: [
      'draw_trend_line',
      'draw_drop_hline',
      'draw_fib_retracement',
      'draw_pattern_rectangle',
      'draw_position_long',
      'draw_position_short',
      'draw_ruler_measure',
      'flag_magnet',
    ],
  },
];

const FALLBACK_FILL_ORDER: readonly RadialActionId[] = [
  'order_limit_long',
  'order_set_tp',
  'draw_drop_hline',
  'draw_trend_line',
  'order_limit_short',
  'order_set_sl',
  'draw_fib_retracement',
  'chart_reset_zoom',
  'order_break_even',
  'chart_open_radial_config',
];

export const DEFAULT_RADIAL_MENU_CONFIG: RadialMenuConfig = {
  version: 1,
  enabled: true,
  slotCount: 8,
  slots: [...RADIAL_PRESETS[0].slots],
  sizePreset: 'compact',
  useCustomOrderSize: false,
  customOrderSizeUsd: 50,
  confirmMarketOrders: true,
};

export const RADIAL_MENU_STORAGE_KEY = 'omega_terminal_radial_menu_config_v1';

export function isValidRadialActionId(id: unknown): id is RadialActionId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(RADIAL_ACTION_MAP, id);
}

export function normalizeRadialMenuConfig(raw: unknown): RadialMenuConfig {
  const def = DEFAULT_RADIAL_MENU_CONFIG;
  if (!raw || typeof raw !== 'object') {
    return { ...def, slots: [...def.slots] };
  }
  const obj = raw as Partial<RadialMenuConfig>;
  const slotCount: RadialSlotCount =
    obj.slotCount === 6 || obj.slotCount === 8 || obj.slotCount === 10 ? obj.slotCount : def.slotCount;
  const rawSlots = Array.isArray(obj.slots) ? obj.slots.filter(isValidRadialActionId) : [...def.slots];

  const slots: RadialActionId[] = [];
  for (let i = 0; i < slotCount; i++) {
    if (rawSlots[i]) {
      slots.push(rawSlots[i]);
    } else {
      const candidate =
        FALLBACK_FILL_ORDER.find((id) => !slots.includes(id)) ??
        RADIAL_ACTION_CATALOG[i % RADIAL_ACTION_CATALOG.length].id;
      slots.push(candidate);
    }
  }

  const rawCustomUsd = Number(obj.customOrderSizeUsd);
  const customOrderSizeUsd =
    Number.isFinite(rawCustomUsd) && rawCustomUsd >= 1 && rawCustomUsd <= 1_000_000
      ? Math.round(rawCustomUsd * 100) / 100
      : def.customOrderSizeUsd;

  return {
    version: 1,
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : def.enabled,
    slotCount,
    slots,
    sizePreset: obj.sizePreset === 'standard' ? 'standard' : 'compact',
    useCustomOrderSize:
      typeof obj.useCustomOrderSize === 'boolean' ? obj.useCustomOrderSize : def.useCustomOrderSize,
    customOrderSizeUsd,
    confirmMarketOrders:
      typeof obj.confirmMarketOrders === 'boolean' ? obj.confirmMarketOrders : def.confirmMarketOrders,
  };
}

let cachedConfig: RadialMenuConfig | null = null;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const fn of listeners) fn();
}

export function loadRadialMenuConfig(): RadialMenuConfig {
  if (cachedConfig) return cachedConfig;
  if (typeof window === 'undefined') {
    cachedConfig = normalizeRadialMenuConfig(DEFAULT_RADIAL_MENU_CONFIG);
    return cachedConfig;
  }
  try {
    const raw = window.localStorage.getItem(RADIAL_MENU_STORAGE_KEY);
    if (!raw) {
      cachedConfig = normalizeRadialMenuConfig(DEFAULT_RADIAL_MENU_CONFIG);
      return cachedConfig;
    }
    cachedConfig = normalizeRadialMenuConfig(JSON.parse(raw));
    return cachedConfig;
  } catch {
    cachedConfig = normalizeRadialMenuConfig(DEFAULT_RADIAL_MENU_CONFIG);
    return cachedConfig;
  }
}

export function saveRadialMenuConfig(next: RadialMenuConfig): RadialMenuConfig {
  const normalized = normalizeRadialMenuConfig(next);
  cachedConfig = normalized;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RADIAL_MENU_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore sandbox storage quota/privacy errors
    }
  }
  emitChange();
  return normalized;
}

export function updateRadialMenuConfig(
  updater: (prev: RadialMenuConfig) => RadialMenuConfig
): RadialMenuConfig {
  return saveRadialMenuConfig(updater(loadRadialMenuConfig()));
}

export function applyRadialPreset(presetId: RadialPresetDef['id']): RadialMenuConfig {
  const preset = RADIAL_PRESETS.find((p) => p.id === presetId) ?? RADIAL_PRESETS[0];
  return updateRadialMenuConfig((prev) => ({
    ...prev,
    slotCount: preset.slotCount,
    slots: [...preset.slots],
  }));
}

export function resetRadialMenuConfig(): RadialMenuConfig {
  return saveRadialMenuConfig(DEFAULT_RADIAL_MENU_CONFIG);
}

export function subscribeRadialMenuConfig(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window !== 'undefined') {
    const onStorage = (e: StorageEvent) => {
      if (e.key === RADIAL_MENU_STORAGE_KEY) {
        cachedConfig = null;
        loadRadialMenuConfig();
        listener();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener('storage', onStorage);
    };
  }
  return () => {
    listeners.delete(listener);
  };
}

export function useRadialMenuConfig(): RadialMenuConfig {
  return useSyncExternalStore(
    subscribeRadialMenuConfig,
    loadRadialMenuConfig,
    () => DEFAULT_RADIAL_MENU_CONFIG
  );
}

/** Human-readable clock-face position for a slot index (0 = 12 Uhr, clockwise). */
export function getRadialSlotClockLabel(index: number, total: number): string {
  const hoursFloat = ((index / Math.max(1, total)) * 12) % 12;
  const wholeHours = Math.floor(hoursFloat);
  const mins = Math.round((hoursFloat - wholeHours) * 60);
  const displayHour = wholeHours === 0 ? 12 : wholeHours;
  if (mins === 0) return `${displayHour} Uhr`;
  return `${displayHour}:${String(mins).padStart(2, '0')} Uhr`;
}

/* ============================================================================
 * TERMINAL PENDING LIMIT / STOP ORDERS (Paper Execution Bridge)
 * ============================================================================ */

export interface TerminalPendingOrder {
  id: string;
  strategyId: string;
  symbol: string;
  side: 'buy' | 'sell';
  kind: 'LIMIT' | 'STOP';
  price: number;
  sizeUsd: number;
  createdAt: number;
}

export function classifyTerminalOrderKind(
  side: 'buy' | 'sell',
  targetPrice: number,
  livePrice: number | null
): 'LIMIT' | 'STOP' {
  if (livePrice === null || !Number.isFinite(livePrice) || livePrice <= 0) return 'LIMIT';
  if (side === 'buy') {
    return targetPrice <= livePrice ? 'LIMIT' : 'STOP';
  }
  return targetPrice >= livePrice ? 'LIMIT' : 'STOP';
}

export function shouldTriggerTerminalPendingOrder(
  order: Pick<TerminalPendingOrder, 'side' | 'kind' | 'price'>,
  livePrice: number
): boolean {
  if (!Number.isFinite(livePrice) || livePrice <= 0 || !Number.isFinite(order.price) || order.price <= 0) {
    return false;
  }
  if (order.side === 'buy') {
    return order.kind === 'LIMIT' ? livePrice <= order.price : livePrice >= order.price;
  }
  return order.kind === 'LIMIT' ? livePrice >= order.price : livePrice <= order.price;
}
