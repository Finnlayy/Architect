import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Palette, RotateCcw, X } from 'lucide-react';
import {
  APP_THEME_LIST,
  AppThemeId,
  AppThemeTokens,
  CANDLE_PALETTE_EVENT,
  CLASSIC_THEMES,
  CandlePaletteOverride,
  SIGNATURE_THEMES,
  loadCandlePaletteOverride,
  previewAppTheme,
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
  const [draftTheme, setDraftTheme] = useState<AppThemeId>(activeTheme);
  const [candleMode, setCandleMode] = useState<CandlePaletteOverride>(() =>
    loadCandlePaletteOverride()
  );
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 48, right: 12 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const committedThemeRef = useRef<AppThemeId>(activeTheme);

  useEffect(() => {
    committedThemeRef.current = activeTheme;
    if (!open) {
      setDraftTheme(activeTheme);
    }
  }, [activeTheme, open]);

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

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    setMenuPos({
      top: rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
    });
  }, []);

  const handleCancel = useCallback(() => {
    const committed = committedThemeRef.current;
    setDraftTheme(committed);
    previewAppTheme(committed);
    setOpen(false);
  }, []);

  const handleApply = useCallback(
    (targetId?: AppThemeId) => {
      const next = targetId ?? draftTheme;
      committedThemeRef.current = next;
      setDraftTheme(next);
      onSelectTheme(next);
      setOpen(false);
    },
    [draftTheme, onSelectTheme]
  );

  const handlePreview = useCallback((id: AppThemeId) => {
    setDraftTheme(id);
    previewAppTheme(id);
  }, []);

  const handleReset = useCallback(() => {
    committedThemeRef.current = 'quant';
    setDraftTheme('quant');
    onSelectTheme('quant');
    setOpen(false);
  }, [onSelectTheme]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      handleCancel();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancel();
      }
    };
    const onReposition = () => updatePosition();
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updatePosition, handleCancel]);

  const current = APP_THEME_LIST.find((t) => t.id === activeTheme) || APP_THEME_LIST[0];
  const draftTokens: AppThemeTokens =
    APP_THEME_LIST.find((t) => t.id === draftTheme) || current;
  const isPreviewDirty = draftTheme !== activeTheme;

  const handleSelectCandleMode = (mode: CandlePaletteOverride) => {
    setCandleMode(mode);
    saveCandlePaletteOverride(mode);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            handleCancel();
          } else {
            setDraftTheme(activeTheme);
            setOpen(true);
          }
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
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
            role="dialog"
            aria-label="Theme-Auswahl mit Live-Vorschau"
            style={{ top: menuPos.top, right: menuPos.right }}
            className="fixed z-[120] w-[392px] max-w-[calc(100vw-16px)] max-h-[84vh] flex flex-col bg-[#0C1017] border border-[#263042] shadow-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[#1B2230] bg-[#090D14] shrink-0">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold tracking-wide text-[#E6EDF3] uppercase">
                  Theme-Auswahl
                </div>
                <div className="text-[10px] font-mono text-[#8B95A5] truncate">
                  {isPreviewDirty
                    ? `Vorschau: ${draftTokens.label}`
                    : `Aktiv: ${current.label}`}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancel}
                aria-label="Theme-Menü schließen"
                title="Schließen (Esc)"
                className="p-1 text-[#8B95A5] hover:text-[#E6EDF3] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="overflow-y-auto p-2.5 space-y-3">
              {/* 5 Signature Cover-Card Themes */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-0.5 text-[10px] font-mono uppercase tracking-wider text-[#8B95A5]">
                  <span>Themeboard ({SIGNATURE_THEMES.length})</span>
                  <span className="text-[9px] text-[#64748B]">Klick = Vorschau</span>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Themeboard-Themes"
                  className="grid grid-cols-5 gap-1.5"
                >
                  {SIGNATURE_THEMES.map((theme) => {
                    const isSelected = theme.id === draftTheme;
                    const isCommitted = theme.id === activeTheme;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => handlePreview(theme.id)}
                        onDoubleClick={() => handleApply(theme.id)}
                        title={`${theme.label} — ${theme.shortDesc} (Doppelklick zum direkten Anwenden)`}
                        className="group relative h-[112px] overflow-hidden border text-left transition-all cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#00E5FF]"
                        style={{
                          backgroundColor: theme.swatchPrimary,
                          backgroundImage: theme.coverImage
                            ? `url(${theme.coverImage})`
                            : undefined,
                          backgroundSize: theme.coverBackgroundSize || 'cover',
                          backgroundPosition: theme.coverBackgroundPosition || 'center',
                          borderColor: isSelected ? theme.swatchAccent : '#1B2230',
                          boxShadow: isSelected
                            ? `inset 0 0 0 1px ${theme.swatchAccent}`
                            : undefined,
                        }}
                      >
                        {/* Dark scrim for crisp caption readability */}
                        <div
                          className="absolute inset-0 transition-opacity"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(4,6,10,0.08) 0%, rgba(4,6,10,0.28) 54%, rgba(4,6,10,0.92) 100%)',
                          }}
                        />

                        {/* Active/Selected marker */}
                        {(isSelected || isCommitted) && (
                          <span
                            className="absolute top-1 right-1 w-4 h-4 flex items-center justify-center border"
                            style={{
                              backgroundColor: isSelected
                                ? theme.swatchAccent
                                : 'rgba(7,9,14,0.85)',
                              borderColor: theme.swatchAccent,
                              color: isSelected ? '#05070B' : theme.swatchAccent,
                            }}
                          >
                            <Check className="w-2.5 h-2.5 stroke-[2.75]" />
                          </span>
                        )}

                        {/* Label & micro color bar */}
                        <div className="absolute inset-x-0 bottom-0 p-1.5 space-y-1">
                          <div className="flex items-center gap-0.5">
                            <span
                              className="h-1 flex-1"
                              style={{ backgroundColor: theme.accentBull }}
                            />
                            <span
                              className="h-1 flex-1"
                              style={{ backgroundColor: theme.accentBear }}
                            />
                            <span
                              className="h-1 flex-1"
                              style={{ backgroundColor: theme.swatchAccent }}
                            />
                          </div>
                          <div className="text-[9.5px] leading-tight font-semibold text-[#F8FAFC] truncate">
                            {theme.label}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Independent Main Candle Color Override */}
              <div className="pt-2 border-t border-[#1B2230] space-y-1.5">
                <div className="px-0.5 text-[10px] font-mono uppercase tracking-wider text-[#8B95A5]">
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

              {/* 9 Classic Themes */}
              <div className="pt-2 border-t border-[#1B2230] space-y-1.5">
                <div className="px-0.5 text-[10px] font-mono uppercase tracking-wider text-[#8B95A5]">
                  Weitere Paletten ({CLASSIC_THEMES.length})
                </div>

                <div
                  role="radiogroup"
                  aria-label="Weitere Farbpaletten"
                  className="grid grid-cols-2 gap-1"
                >
                  {CLASSIC_THEMES.map((theme) => {
                    const isSelected = theme.id === draftTheme;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => handlePreview(theme.id)}
                        onDoubleClick={() => handleApply(theme.id)}
                        className={`w-full px-2 py-1.5 text-left flex items-center justify-between gap-1.5 transition-colors border cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#00E5FF] ${
                          isSelected
                            ? 'bg-[#131924] border-[#263042]'
                            : 'bg-transparent border-[#1B2230]/70 hover:bg-[#111722]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="flex items-center shrink-0">
                            <span
                              className="w-2 h-4 border border-white/15"
                              style={{ backgroundColor: theme.swatchPrimary }}
                            />
                            <span
                              className="w-2 h-4 border border-white/15 -ml-0.5"
                              style={{ backgroundColor: theme.accentBull }}
                              title="Hoch"
                            />
                            <span
                              className="w-2 h-4 border border-white/15 -ml-0.5"
                              style={{ backgroundColor: theme.accentBear }}
                              title="Runter"
                            />
                            <span
                              className="w-1.5 h-4 border border-white/15 -ml-0.5"
                              style={{ backgroundColor: theme.swatchAccent }}
                              title="Akzent"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-[#E6EDF3] truncate">
                              {theme.label}
                            </div>
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="w-3 h-3 text-[#00E5FF] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Action Footer: Reset / Cancel / Apply */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-[#1B2230] bg-[#090D14] shrink-0">
              <button
                type="button"
                disabled={activeTheme === 'quant' && draftTheme === 'quant'}
                onClick={handleReset}
                title="Auf Standard-Theme (Quant Cyber) zurücksetzen"
                className="inline-flex items-center gap-1 px-2 py-1 border border-[#1B2230] bg-[#07090E] text-[10px] font-mono text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#263042] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Zurücksetzen</span>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCancel}
                  className="px-2.5 py-1 border border-[#1B2230] bg-[#07090E] text-[10px] font-mono text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#263042] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  onClick={() => handleApply()}
                  className="px-3 py-1 border border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[10px] font-mono font-semibold text-[#00E5FF] hover:bg-[#00E5FF]/25 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Anwenden
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
