import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Palette } from 'lucide-react';
import {
  APP_THEME_LIST,
  AppThemeId,
  CANDLE_PALETTE_EVENT,
  CandlePaletteOverride,
  loadCandlePaletteOverride,
  saveCandlePaletteOverride,
} from '../theme/themeStore';

interface ThemeSwitcherMenuProps {
  activeTheme: AppThemeId;
  onSelectTheme: (id: AppThemeId) => void;
}

const CANDLE_MODES: Array<{
  id: CandlePaletteOverride;
  label: string;
  up: string;
  down: string;
}> = [
  { id: 'grey-yellow', label: 'Grau ↑ Gelb ↓', up: '#9CA3AF', down: '#FACC15' },
  { id: 'theme', label: 'Theme', up: '', down: '' },
  { id: 'green-red', label: 'Grün ↑ Rot ↓', up: '#089981', down: '#F23645' },
];

export const ThemeSwitcherMenu: React.FC<ThemeSwitcherMenuProps> = ({
  activeTheme,
  onSelectTheme,
}) => {
  const [open, setOpen] = useState(false);
  const [candleMode, setCandleMode] = useState<CandlePaletteOverride>(() =>
    loadCandlePaletteOverride()
  );
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 48, right: 12 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<CandlePaletteOverride>).detail;
      if (detail === 'theme' || detail === 'grey-yellow' || detail === 'green-red') {
        setCandleMode(detail);
      }
    };
    window.addEventListener(CANDLE_PALETTE_EVENT, sync);
    return () => window.removeEventListener(CANDLE_PALETTE_EVENT, sync);
  }, []);

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    setMenuPos({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onReposition = () => updatePosition();
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open]);

  const current = APP_THEME_LIST.find((t) => t.id === activeTheme) || APP_THEME_LIST[0];

  const handleSelectCandleMode = (mode: CandlePaletteOverride) => {
    setCandleMode(mode);
    saveCandlePaletteOverride(mode);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        title={`Live-Theme wechseln (aktiv: ${current.label})`}
        className={`p-1.5 border transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
          open || activeTheme !== 'quant'
            ? 'bg-[#07090E] border-[#F59E0B]/60 text-[#F59E0B]'
            : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#00E5FF]/40'
        }`}
      >
        <Palette className="w-3.5 h-3.5" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: menuPos.top, right: menuPos.right }}
            className="fixed z-[120] w-72 max-h-[80vh] overflow-y-auto bg-[#0C1017] border border-[#263042] shadow-2xl p-2 space-y-1.5"
          >
            {/* Independent Main Candle Color Override */}
            <div className="pb-2 border-b border-[#1B2230] space-y-1.5">
              <div className="px-1.5 text-[10px] font-mono uppercase tracking-wider text-[#8B95A5]">
                Hauptkerzen (Hoch / Runter)
              </div>
              <div className="grid grid-cols-3 gap-1">
                {CANDLE_MODES.map((m) => {
                  const active = candleMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleSelectCandleMode(m.id)}
                      className={`px-1.5 py-1.5 border text-[9.5px] font-mono flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#131924] border-[#FACC15]/70 text-[#F8FAFC]'
                          : 'bg-[#07090E] border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
                      }`}
                    >
                      {m.up && m.down && (
                        <span className="flex items-center gap-0.5 shrink-0">
                          <span
                            className="w-1.5 h-2.5 inline-block"
                            style={{ backgroundColor: m.up }}
                          />
                          <span
                            className="w-1.5 h-2.5 inline-block"
                            style={{ backgroundColor: m.down }}
                          />
                        </span>
                      )}
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-[#8B95A5]">
              Farbpalette ({APP_THEME_LIST.length})
            </div>

            <div className="space-y-0.5">
              {APP_THEME_LIST.map((theme) => {
                const isActive = theme.id === activeTheme;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => {
                      onSelectTheme(theme.id);
                      setOpen(false);
                    }}
                    className={`w-full px-2 py-1.5 text-left flex items-center justify-between gap-2 transition-colors border cursor-pointer ${
                      isActive
                        ? 'bg-[#131924] border-[#263042]'
                        : 'bg-transparent border-transparent hover:bg-[#111722]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex items-center shrink-0">
                        <span
                          className="w-2.5 h-5 border border-white/15"
                          style={{ backgroundColor: theme.swatchPrimary }}
                        />
                        <span
                          className="w-2.5 h-5 border border-white/15 -ml-0.5"
                          style={{ backgroundColor: theme.accentBull }}
                          title="Hoch"
                        />
                        <span
                          className="w-2.5 h-5 border border-white/15 -ml-0.5"
                          style={{ backgroundColor: theme.accentBear }}
                          title="Runter"
                        />
                        <span
                          className="w-2 h-5 border border-white/15 -ml-0.5"
                          style={{ backgroundColor: theme.swatchAccent }}
                          title="Akzent"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#E6EDF3] truncate">
                          {theme.label}
                        </div>
                        <div className="text-[10px] font-mono text-[#8B95A5] truncate">
                          {theme.shortDesc}
                        </div>
                      </div>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
