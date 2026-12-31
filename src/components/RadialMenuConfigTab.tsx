import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  MousePointerClick,
  RotateCcw,
  Search,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {
  RADIAL_ACTION_CATALOG,
  RADIAL_ACTION_MAP,
  RADIAL_PRESETS,
  applyRadialPreset,
  getRadialSlotClockLabel,
  resetRadialMenuConfig,
  updateRadialMenuConfig,
  useRadialMenuConfig,
  type RadialActionCategory,
  type RadialActionId,
  type RadialActionTone,
  type RadialSlotCount,
} from '../features/lwc-chart/radialMenuConfig';
import {
  TerminalRadialContextMenu,
  renderRadialActionIcon,
} from '../features/lwc-chart/TerminalRadialContextMenu';

interface RadialMenuConfigTabProps {
  /** 'workspace' = full main nav tab, 'studio' = embedded dock tab in Backtest Studio. */
  variant: 'workspace' | 'studio';
  activeSymbol?: string;
  referencePrice?: number | null;
  terminalOrderSizeUsd?: number;
  onReturnToTerminal?: () => void;
}

const CATEGORY_TABS: ReadonlyArray<{ id: 'ALL' | RadialActionCategory; label: string }> = [
  { id: 'ALL', label: 'Alle Funktionen' },
  { id: 'TRADING', label: 'Trading & Orders' },
  { id: 'DRAWING', label: 'Zeichen-Tools' },
  { id: 'CHART', label: 'Chart-Aktionen' },
];

function categoryGermanName(cat: RadialActionCategory): string {
  switch (cat) {
    case 'TRADING':
      return 'Trading & Order';
    case 'DRAWING':
      return 'Zeichnen';
    case 'CHART':
      return 'Chart';
  }
}

function toneTextClass(tone: RadialActionTone): string {
  switch (tone) {
    case 'long':
      return 'text-[#10B981]';
    case 'short':
      return 'text-[#F23645]';
    case 'amber':
      return 'text-[#F59E0B]';
    case 'cyan':
      return 'text-[#00E5FF]';
    case 'neutral':
    default:
      return 'text-[#CBD5E1]';
  }
}

export const RadialMenuConfigTab: React.FC<RadialMenuConfigTabProps> = ({
  variant,
  activeSymbol = 'BTC/USD',
  referencePrice = null,
  terminalOrderSizeUsd = 50,
  onReturnToTerminal,
}) => {
  const config = useRadialMenuConfig();
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(0);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | RadialActionCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const safeSelectedIdx = Math.min(selectedSlotIdx, Math.max(0, config.slots.length - 1));
  const selectedActionId = config.slots[safeSelectedIdx];
  const selectedActionDef = RADIAL_ACTION_MAP[selectedActionId];

  const notifySaved = (msg: string) => {
    setSavedToast(msg);
    window.setTimeout(() => {
      setSavedToast((prev) => (prev === msg ? null : prev));
    }, 2200);
  };

  const handleAssignActionToSlot = (actionId: RadialActionId) => {
    updateRadialMenuConfig((prev) => {
      const nextSlots = [...prev.slots];
      nextSlots[safeSelectedIdx] = actionId;
      return { ...prev, slots: nextSlots };
    });
    const def = RADIAL_ACTION_MAP[actionId];
    notifySaved(
      `Slot ${safeSelectedIdx + 1} (${getRadialSlotClockLabel(safeSelectedIdx, config.slotCount)}) → ${def.label}`
    );
  };

  const handleMoveSlot = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= config.slots.length) return;
    updateRadialMenuConfig((prev) => {
      const nextSlots = [...prev.slots];
      const tmp = nextSlots[index];
      nextSlots[index] = nextSlots[target];
      nextSlots[target] = tmp;
      return { ...prev, slots: nextSlots };
    });
    setSelectedSlotIdx(target);
  };

  const handleSetSlotCount = (count: RadialSlotCount) => {
    updateRadialMenuConfig((prev) => ({ ...prev, slotCount: count }));
    setSelectedSlotIdx((prev) => Math.min(prev, count - 1));
    notifySaved(`Radial-Aufteilung auf ${count} Segmente geändert`);
  };

  const handleApplyPreset = (presetId: 'balanced' | 'scalper' | 'charting') => {
    const preset = RADIAL_PRESETS.find((p) => p.id === presetId);
    applyRadialPreset(presetId);
    setSelectedSlotIdx(0);
    if (preset) notifySaved(`Vorlage „${preset.name}“ aktiviert`);
  };

  const handleReset = () => {
    resetRadialMenuConfig();
    setSelectedSlotIdx(0);
    notifySaved('Auf Werkseinstellungen zurückgesetzt');
  };

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return RADIAL_ACTION_CATALOG.filter((item) => {
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.shortLabel.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        categoryGermanName(item.category).toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, searchQuery]);

  const effectivePreviewUsd = config.useCustomOrderSize
    ? config.customOrderSizeUsd
    : terminalOrderSizeUsd;

  const previewPrice =
    referencePrice && Number.isFinite(referencePrice) && referencePrice > 0
      ? referencePrice
      : 94250.0;

  return (
    <div
      className={`w-full bg-[#07090E] text-[#E6EDF3] flex flex-col ${
        variant === 'workspace' ? 'flex-1 min-h-0 overflow-y-auto' : 'min-h-0 overflow-y-auto'
      }`}
    >
      {/* Top Bar */}
      <div className="px-4 py-3 bg-[#0C1017] border-b border-[#1B2230] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <MousePointerClick className="w-4 h-4 text-[#00E5FF] shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#E6EDF3] leading-tight">
              Rechtsklick-Radialmenü Konfiguration
            </h2>
            <p className="text-[11px] text-[#94A3B8] mt-0.5">
              Gilt exklusiv im Terminal-Chart · Synchron mit Backtest Studio · Sofort gespeichert
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {savedToast && (
            <span className="flex items-center gap-1.5 text-[11px] font-mono text-[#10B981] mr-2">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[260px]">{savedToast}</span>
            </span>
          )}

          <button
            type="button"
            onClick={handleReset}
            className="px-3 py-1.5 bg-[#07090E] border border-[#1B2230] hover:border-[#2A3548] text-[11px] font-mono text-[#94A3B8] hover:text-[#E6EDF3] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Standard</span>
          </button>

          {variant === 'workspace' && onReturnToTerminal && (
            <button
              type="button"
              onClick={onReturnToTerminal}
              className="px-3 py-1.5 bg-[#00E5FF]/15 border border-[#00E5FF]/60 hover:bg-[#00E5FF]/25 text-[11px] font-mono font-semibold text-[#00E5FF] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Zum Terminal-Chart</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Split */}
      <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-5 max-w-[1440px] w-full mx-auto">
        {/* LEFT COLUMN (5 cols): Live Wheel Preview, Presets & Behavior Settings */}
        <div className="xl:col-span-5 flex flex-col gap-4">
          {/* Interactive Wheel Preview */}
          <section className="bg-[#0C1017] border border-[#1B2230] p-4 flex flex-col items-center">
            <div className="w-full flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[#1B2230]">
              <div>
                <h3 className="text-xs font-semibold text-[#E6EDF3]">Interaktive Rad-Vorschau</h3>
                <p className="text-[11px] text-[#94A3B8]">
                  Segment anklicken, um eine Funktion zuzuweisen
                </p>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#00E5FF] whitespace-nowrap shrink-0">
                Slot {safeSelectedIdx + 1}/{config.slotCount} ·{' '}
                {getRadialSlotClockLabel(safeSelectedIdx, config.slotCount)}
              </span>
            </div>

            <div className="py-3 flex items-center justify-center w-full bg-[#07090E] border border-[#1B2230]">
              <TerminalRadialContextMenu
                x={0}
                y={0}
                containerWidth={340}
                containerHeight={340}
                config={config}
                context={{
                  symbol: activeSymbol,
                  clickedPrice: previewPrice,
                  livePrice: previewPrice * 1.004,
                  effectiveOrderSizeUsd: effectivePreviewUsd,
                  hasOpenPosition: true,
                  openPositionSide: 'LONG',
                  pendingOrdersCount: 1,
                }}
                onExecuteAction={() => {}}
                onClose={() => {}}
                previewMode
                selectedSlotIndex={safeSelectedIdx}
                onSelectSlotIndex={(idx) => setSelectedSlotIdx(idx)}
              />
            </div>

            {/* Quick Presets */}
            <div className="w-full mt-4 pt-3 border-t border-[#1B2230]">
              <div className="text-[11px] font-medium text-[#94A3B8] mb-2">
                Schnell-Vorlagen (Presets)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {RADIAL_PRESETS.map((preset) => {
                  const isCurrent =
                    config.slotCount === preset.slotCount &&
                    preset.slots.every((id, i) => config.slots[i] === id);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleApplyPreset(preset.id)}
                      title={preset.description}
                      className={`px-2.5 py-2 text-left border transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#00E5FF]/15 border-[#00E5FF]/60 text-[#E6EDF3]'
                          : 'bg-[#07090E] border-[#1B2230] text-[#CBD5E1] hover:border-[#2A3548]'
                      }`}
                    >
                      <div className="text-[11px] font-semibold truncate">{preset.name}</div>
                      <div className="text-[10px] text-[#94A3B8] mt-0.5 line-clamp-2 leading-snug">
                        {preset.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Behavior & Order Rules */}
          <section className="bg-[#0C1017] border border-[#1B2230] p-4 flex flex-col gap-3.5">
            <div className="flex items-center gap-2 pb-2.5 border-b border-[#1B2230]">
              <Sliders className="w-3.5 h-3.5 text-[#00E5FF]" />
              <h3 className="text-xs font-semibold text-[#E6EDF3]">Verhalten & Order-Regeln</h3>
            </div>

            {/* Master Enable */}
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-[#E6EDF3]">
                  Rechtsklick-Radialmenü im Terminal aktiv
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Deaktivieren stellt das Standard-Browsermenü wieder her.
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => {
                  updateRadialMenuConfig((prev) => ({ ...prev, enabled: e.target.checked }));
                  notifySaved(e.target.checked ? 'Radialmenü aktiviert' : 'Radialmenü deaktiviert');
                }}
                className="w-4 h-4 accent-[#00E5FF] cursor-pointer shrink-0"
              />
            </label>

            {/* Slot Count */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#1B2230]">
              <div>
                <div className="text-xs font-medium text-[#E6EDF3]">Anzahl Segmente</div>
                <div className="text-[11px] text-[#94A3B8]">Gleichmäßig im Kreis angeordnet</div>
              </div>
              <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 shrink-0">
                {([6, 8, 10] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => handleSetSlotCount(cnt)}
                    className={`px-2.5 py-1 text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 cursor-pointer ${
                      config.slotCount === cnt
                        ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-bold'
                        : 'text-[#94A3B8] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {cnt} Slots
                  </button>
                ))}
              </div>
            </div>

            {/* Wheel Size */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#1B2230]">
              <div>
                <div className="text-xs font-medium text-[#E6EDF3]">Rad-Größe am Cursor</div>
                <div className="text-[11px] text-[#94A3B8]">Kompakt spart Mausweg beim Scalping</div>
              </div>
              <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 shrink-0">
                {(
                  [
                    { id: 'compact', label: 'Kompakt' },
                    { id: 'standard', label: 'Standard' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      updateRadialMenuConfig((prev) => ({ ...prev, sizePreset: opt.id }));
                      notifySaved(`Größe: ${opt.label}`);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                      config.sizePreset === opt.id
                        ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-bold'
                        : 'text-[#94A3B8] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 2-Click Confirm for Market Orders */}
            <label className="flex items-center justify-between gap-3 pt-2 border-t border-[#1B2230] cursor-pointer">
              <div>
                <div className="text-xs font-medium text-[#E6EDF3] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <span>2-Klick-Schutz für sofortige Market-Orders</span>
                </div>
                <div className="text-[11px] text-[#94A3B8]">
                  Limit-Orders, SL &amp; TP lösen direkt per 1 Klick aus; Market-Buy/Sell/Close bestätigen.
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.confirmMarketOrders}
                onChange={(e) => {
                  updateRadialMenuConfig((prev) => ({
                    ...prev,
                    confirmMarketOrders: e.target.checked,
                  }));
                  notifySaved(
                    e.target.checked ? 'Market-Schutz aktiviert' : 'Market-Orders auf 1-Klick gestellt'
                  );
                }}
                className="w-4 h-4 accent-[#F59E0B] cursor-pointer shrink-0"
              />
            </label>

            {/* Order Size Override */}
            <div className="pt-2 border-t border-[#1B2230] flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-[#E6EDF3]">
                    Paper-Ordergröße für Rechtsklick-Orders
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Aktiv: <span className="font-mono tabular-nums text-[#E6EDF3]">${effectivePreviewUsd}</span> (nur isoliertes Paper-Buch)
                  </div>
                </div>
                <div className="flex items-center bg-[#07090E] border border-[#1B2230] p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      updateRadialMenuConfig((prev) => ({ ...prev, useCustomOrderSize: false }))
                    }
                    className={`px-2 py-1 text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                      !config.useCustomOrderSize
                        ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-bold'
                        : 'text-[#94A3B8] hover:text-[#E6EDF3]'
                    }`}
                  >
                    Terminal (${Math.round(terminalOrderSizeUsd)})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateRadialMenuConfig((prev) => ({ ...prev, useCustomOrderSize: true }))
                    }
                    className={`px-2 py-1 text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                      config.useCustomOrderSize
                        ? 'bg-[#00E5FF]/20 text-[#00E5FF] font-bold'
                        : 'text-[#94A3B8] hover:text-[#E6EDF3]'
                    }`}
                  >
                    Eigener Wert
                  </button>
                </div>
              </div>

              {config.useCustomOrderSize && (
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono text-[#94A3B8]">Betrag (USD):</span>
                  <input
                    type="number"
                    min={1}
                    max={1000000}
                    step={5}
                    value={config.customOrderSizeUsd}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val >= 1) {
                        updateRadialMenuConfig((prev) => ({
                          ...prev,
                          customOrderSizeUsd: val,
                        }));
                      }
                    }}
                    className="w-28 px-2 py-1 bg-[#07090E] border border-[#2A3548] text-xs font-mono tabular-nums text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
                  />
                  {[10, 25, 50, 100].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() =>
                        updateRadialMenuConfig((prev) => ({ ...prev, customOrderSizeUsd: amt }))
                      }
                      className={`px-2 py-1 text-[10px] font-mono tabular-nums border cursor-pointer ${
                        config.customOrderSizeUsd === amt
                          ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                          : 'border-[#1B2230] bg-[#07090E] text-[#94A3B8] hover:text-[#E6EDF3]'
                      }`}
                    >
                      ${amt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN (7 cols): Slot Assignment List + Full Action Catalog */}
        <div className="xl:col-span-7 flex flex-col gap-4 min-w-0">
          {/* Active Slots Order */}
          <section className="bg-[#0C1017] border border-[#1B2230] p-4">
            <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-[#1B2230]">
              <div>
                <h3 className="text-xs font-semibold text-[#E6EDF3]">
                  Aktive Segmente im Uhrzeigersinn ({config.slots.length})
                </h3>
                <p className="text-[11px] text-[#94A3B8]">
                  Wähle einen Slot aus und klicke unten im Katalog auf die gewünschte Funktion.
                </p>
              </div>
              <span className="text-[11px] font-mono text-[#94A3B8] whitespace-nowrap shrink-0">
                Aktiv: Slot {safeSelectedIdx + 1} · {selectedActionDef.shortLabel}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {config.slots.map((actionId, idx) => {
                const def = RADIAL_ACTION_MAP[actionId];
                const isSelected = idx === safeSelectedIdx;
                return (
                  <div
                    key={`slot-${idx}`}
                    onClick={() => setSelectedSlotIdx(idx)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedSlotIdx(idx);
                      }
                    }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#131A26] border-[#00E5FF] text-[#E6EDF3]'
                        : 'bg-[#07090E] border-[#1B2230] text-[#CBD5E1] hover:border-[#2A3548]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-[10px] font-mono tabular-nums text-[#64748B] w-14 shrink-0">
                        {idx + 1}. {getRadialSlotClockLabel(idx, config.slotCount)}
                      </span>
                      <span className={`shrink-0 ${toneTextClass(def.tone)}`}>
                        {renderRadialActionIcon(def.id, 'w-3.5 h-3.5')}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{def.label}</div>
                        <div className="text-[10px] text-[#64748B] truncate">
                          {categoryGermanName(def.category)}
                          {def.usesClickedPrice ? ' · nutzt Klickpreis' : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMoveSlot(idx, -1);
                        }}
                        title="Im Uhrzeigersinn nach vorne verschieben"
                        className="p-1 text-[#94A3B8] hover:text-[#E6EDF3] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === config.slots.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMoveSlot(idx, 1);
                        }}
                        title="Im Uhrzeigersinn nach hinten verschieben"
                        className="p-1 text-[#94A3B8] hover:text-[#E6EDF3] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Action Catalog */}
          <section className="bg-[#0C1017] border border-[#1B2230] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1B2230]">
              <div>
                <h3 className="text-xs font-semibold text-[#E6EDF3]">
                  Funktions-Katalog für Slot {safeSelectedIdx + 1} (
                  {getRadialSlotClockLabel(safeSelectedIdx, config.slotCount)})
                </h3>
                <p className="text-[11px] text-[#94A3B8]">
                  Klicke eine Funktion an, um sie direkt auf das ausgewählte Segment zu legen.
                </p>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Funktion suchen..."
                  className="w-full pl-8 pr-2.5 py-1.5 bg-[#07090E] border border-[#1B2230] focus:border-[#00E5FF] focus:outline-none text-xs text-[#E6EDF3] placeholder:text-[#64748B]"
                />
              </div>
            </div>

            {/* Category Filter Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {CATEGORY_TABS.map((tab) => {
                const isActive = categoryFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`px-3 py-1.5 text-[11px] font-medium border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#00E5FF]/15 border-[#00E5FF]/60 text-[#00E5FF]'
                        : 'bg-[#07090E] border-[#1B2230] text-[#94A3B8] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Catalog Items */}
            {filteredCatalog.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#94A3B8] bg-[#07090E] border border-[#1B2230]">
                Keine passenden Funktionen für „{searchQuery}“ gefunden.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-[420px] overflow-y-auto pr-1">
                {filteredCatalog.map((item) => {
                  const isAssignedHere = selectedActionId === item.id;
                  const assignedSlotIndices = config.slots
                    .map((id, i) => (id === item.id ? i + 1 : -1))
                    .filter((n) => n > 0);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleAssignActionToSlot(item.id)}
                      className={`text-left px-3 py-2.5 border transition-colors flex items-start gap-2.5 cursor-pointer ${
                        isAssignedHere
                          ? 'bg-[#00E5FF]/12 border-[#00E5FF] text-[#E6EDF3]'
                          : 'bg-[#07090E] border-[#1B2230] hover:border-[#2A3548] text-[#CBD5E1]'
                      }`}
                    >
                      <span className={`mt-0.5 shrink-0 ${toneTextClass(item.tone)}`}>
                        {renderRadialActionIcon(item.id, 'w-4 h-4')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#E6EDF3] truncate">
                            {item.label}
                          </span>
                          {assignedSlotIndices.length > 0 && (
                            <span className="text-[10px] font-mono tabular-nums text-[#00E5FF] whitespace-nowrap shrink-0">
                              Slot {assignedSlotIndices.join(', ')}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#94A3B8] mt-0.5 leading-snug">
                          {item.description}
                        </p>
                        <div className="mt-1 text-[10px] font-mono text-[#64748B]">
                          {categoryGermanName(item.category)} · Rad-Text: {item.shortLabel}
                          {item.usesClickedPrice ? ' · Klickpreis' : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
