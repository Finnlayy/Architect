import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  Search,
  X,
} from 'lucide-react';
import {
  PIONEX_CHART_STYLE_OPTIONS,
  PIONEX_INDICATOR_CATALOG,
  type ChartPriceBasis,
  type PionexChartStyle,
} from './proChartContracts';

/* ----------------------------------------------------------------------------
 * Crisp Mini-SVG Icons matching Pionex Chart Style Dropdown
 * ---------------------------------------------------------------------------- */

function ChartStyleIcon({ styleId }: { styleId: PionexChartStyle }) {
  switch (styleId) {
    case 'hollow_candles':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
          <line x1="4.5" y1="2" x2="4.5" y2="14" />
          <rect x="2.75" y="5" width="3.5" height="6" fill="#07090E" />
          <line x1="11.5" y1="3" x2="11.5" y2="13" />
          <rect x="9.75" y="5.5" width="3.5" height="4.5" fill="currentColor" />
        </svg>
      );
    case 'candles':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
          <line x1="4.5" y1="2" x2="4.5" y2="14" />
          <rect x="2.75" y="4.5" width="3.5" height="6.5" fill="currentColor" />
          <line x1="11.5" y1="3" x2="11.5" y2="13.5" />
          <rect x="9.75" y="6" width="3.5" height="5" fill="currentColor" />
        </svg>
      );
    case 'heikin_ashi':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
          <line x1="4" y1="3" x2="4" y2="13" />
          <rect x="2.5" y="6" width="3" height="5" fill="currentColor" />
          <line x1="8.5" y1="2" x2="8.5" y2="11" />
          <rect x="7" y="4" width="3" height="5" fill="currentColor" />
          <line x1="13" y1="1.5" x2="13" y2="9" />
          <rect x="11.5" y="2.5" width="3" height="4.5" fill="currentColor" />
        </svg>
      );
    case 'bars':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.3">
          <path d="M5 3v10M3 6h2M5 10h2M11 2v11M9 9h2M11 5h2" />
        </svg>
      );
    case 'area':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
          <path d="M2 12L5.5 7.5L9 9.5L14 4V13H2Z" fill="currentColor" fillOpacity="0.2" />
          <path d="M2 12L5.5 7.5L9 9.5L14 4" />
        </svg>
      );
    case 'baseline':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.2">
          <line x1="1.5" y1="8.5" x2="14.5" y2="8.5" strokeDasharray="2 2" strokeOpacity="0.6" />
          <path d="M2 11.5L5.5 5.5L9.5 10.5L14 4.5" />
        </svg>
      );
    case 'columns':
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="currentColor">
          <rect x="2" y="8" width="2.5" height="6" />
          <rect x="6.5" y="4" width="2.5" height="10" />
          <rect x="11" y="6" width="2.5" height="8" />
        </svg>
      );
    case 'high_low':
    default:
      return (
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.4">
          <rect x="3" y="4" width="3" height="8" />
          <rect x="10" y="2.5" width="3" height="9" />
        </svg>
      );
  }
}

/* ----------------------------------------------------------------------------
 * 1. Pionex Chart Style Selector Dropdown
 * ---------------------------------------------------------------------------- */

interface ChartStyleDropdownProps {
  value: PionexChartStyle;
  onChange: (style: PionexChartStyle) => void;
}

export const ChartStyleDropdown: React.FC<ChartStyleDropdownProps> = React.memo(({
  value,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const current = PIONEX_CHART_STYLE_OPTIONS.find((s) => s.id === value) ?? PIONEX_CHART_STYLE_OPTIONS[3];

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={`Chart-Stil: ${current.label}`}
        className={`px-1.5 py-0.5 text-[10px] font-mono border flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
          open
            ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
            : 'border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50'
        }`}
      >
        <ChartStyleIcon styleId={value} />
        <span className="hidden xl:inline">{current.label}</span>
        <ChevronDown className="w-2.5 h-2.5 opacity-75" />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-[204px] bg-[#0C1017] border border-[#263042] shadow-2xl py-1 font-mono text-[10px]">
          {PIONEX_CHART_STYLE_OPTIONS.map((opt) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00E5FF]/15 text-[#00E5FF] font-semibold'
                    : 'text-[#CBD5E1] hover:bg-[#131A26]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <ChartStyleIcon styleId={opt.id} />
                  <span>{opt.label}</span>
                </span>
                <span className="flex items-center gap-1">
                  {!opt.liveReady && (
                    <span className="text-[8px] px-1 border border-[#334155] text-[#64748B]">
                      REMIX
                    </span>
                  )}
                  {active && <Check className="w-3 h-3 text-[#00E5FF]" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

/* ----------------------------------------------------------------------------
 * 2. Last Price / Mark Price Selector
 * ---------------------------------------------------------------------------- */

interface PriceBasisDropdownProps {
  value: ChartPriceBasis;
  onChange: (basis: ChartPriceBasis) => void;
}

export const PriceBasisDropdown: React.FC<PriceBasisDropdownProps> = React.memo(({
  value,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="Preisbasis wählen (Last Price / Mark Price)"
        className={`px-1.5 py-0.5 text-[10px] font-mono border flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer ${
          value === 'mark'
            ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24]'
            : open
              ? 'border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF]'
              : 'border-[#1B2230] bg-[#07090E] text-[#CBD5E1] hover:border-[#00E5FF]/50'
        }`}
      >
        <span>{value === 'mark' ? 'Mark Price' : 'Last Price'}</span>
        <ChevronDown className="w-2.5 h-2.5 opacity-75" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 z-50 w-[168px] bg-[#0C1017] border border-[#263042] shadow-2xl py-1 font-mono text-[10px]">
          {(
            [
              { id: 'last' as ChartPriceBasis, label: 'Last Price', tag: 'LIVE' },
              { id: 'mark' as ChartPriceBasis, label: 'Mark Price', tag: 'REMIX' },
            ]
          ).map((item) => {
            const active = value === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChange(item.id);
                  setOpen(false);
                }}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#00E5FF]/15 text-[#00E5FF] font-semibold'
                    : 'text-[#CBD5E1] hover:bg-[#131A26]'
                }`}
              >
                <span>{item.label}</span>
                <span className="flex items-center gap-1">
                  {item.tag === 'REMIX' && (
                    <span className="text-[8px] px-1 border border-[#334155] text-[#64748B]">
                      REMIX
                    </span>
                  )}
                  {active && <Check className="w-3 h-3 text-[#00E5FF]" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

/* ----------------------------------------------------------------------------
 * 3. Pionex Indicators Search Modal
 * ---------------------------------------------------------------------------- */

interface IndicatorsSearchModalProps {
  open: boolean;
  onClose: () => void;
  activeMap: Record<string, boolean>;
  onToggleIndicator: (id: string) => void;
}

export const IndicatorsSearchModal: React.FC<IndicatorsSearchModalProps> = React.memo(({
  open,
  onClose,
  activeMap,
  onToggleIndicator,
}) => {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'LIVE' | 'ACTIVE'>('ALL');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PIONEX_INDICATOR_CATALOG.filter((item) => {
      if (filterMode === 'LIVE' && item.wiredStatus !== 'LIVE') return false;
      if (filterMode === 'ACTIVE' && !activeMap[item.id]) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [query, filterMode, activeMap]);

  if (!open) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Indicators"
        className="w-full max-w-[540px] max-h-[78vh] bg-[#0C1017] border border-[#263042] shadow-2xl flex flex-col font-mono text-[11px] overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#1B2230] flex items-center justify-between">
          <div className="flex items-center gap-2 text-[#E6EDF3] font-semibold text-xs">
            <Activity className="w-4 h-4 text-[#00E5FF]" />
            <span>Indicators</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#64748B] hover:text-[#E6EDF3] transition-colors cursor-pointer"
            aria-label="Schließen"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input + Segmented Filter */}
        <div className="px-4 py-2.5 border-b border-[#1B2230] space-y-2 bg-[#07090E]">
          <div className="relative flex items-center">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 pointer-events-none" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search indicators & strategies…"
              className="w-full pl-8 pr-3 py-1.5 bg-[#0C1017] border border-[#1B2230] focus:border-[#00E5FF]/70 focus:outline-none text-[#E6EDF3] placeholder:text-[#566173] text-[11px]"
            />
          </div>
          <div className="flex items-center gap-1.5 text-[10px]">
            {(
              [
                { id: 'ALL', label: `Alle (${PIONEX_INDICATOR_CATALOG.length})` },
                {
                  id: 'ACTIVE',
                  label: `Aktiv (${PIONEX_INDICATOR_CATALOG.filter((i) => activeMap[i.id]).length})`,
                },
                {
                  id: 'LIVE',
                  label: `Live-Engine (${PIONEX_INDICATOR_CATALOG.filter((i) => i.wiredStatus === 'LIVE').length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`px-2 py-0.5 border transition-colors cursor-pointer ${
                  filterMode === tab.id
                    ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                    : 'border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Column Header */}
        <div className="px-4 py-1.5 border-b border-[#1B2230] text-[9px] uppercase tracking-wider text-[#64748B] flex items-center justify-between bg-[#090D14]">
          <span>SCRIPT NAME</span>
          <span>STATUS</span>
        </div>

        {/* Script List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#1B2230]/60">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-[#64748B] text-[11px]">
              Kein passender Indikator für „{query}“ gefunden.
            </div>
          ) : (
            filtered.map((item) => {
              const active = Boolean(activeMap[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onToggleIndicator(item.id)}
                  className={`w-full px-4 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    active ? 'bg-[#00E5FF]/8' : 'hover:bg-[#131A26]/80'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: item.accentColor }}
                      />
                      <span
                        className={`font-medium truncate ${
                          active ? 'text-[#00E5FF]' : 'text-[#E6EDF3]'
                        }`}
                      >
                        {item.name}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-4 text-[9px] text-[#8B95A5] truncate">
                      {item.category} · {item.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.wiredStatus === 'BLUEPRINT' && (
                      <span className="px-1.5 py-0.5 text-[8px] border border-[#334155] text-[#94A3B8]">
                        REMIX
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 text-[9px] border font-semibold ${
                        active
                          ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#4ADE80]'
                          : 'border-[#1B2230] text-[#64748B]'
                      }`}
                    >
                      {active ? 'AKTIV' : 'AUS'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
