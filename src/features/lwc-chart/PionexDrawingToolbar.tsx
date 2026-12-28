import React, { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  TrendingUp,
  AlignJustify,
  Shapes,
  ArrowUpDown,
  Brush,
  Type,
  Smile,
  Ruler,
  ZoomIn,
  Magnet,
  PenTool,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Trash2,
  ChevronRight,
} from 'lucide-react';
import {
  PIONEX_DRAWING_TOOL_GROUPS,
  type DrawingToolGroupDef,
  type DrawingToolId,
  type DrawingToolbarFlags,
} from './proChartContracts';
import { isTypingTarget } from './ChartDrawingLayer';

// By key position, because Alt changes the letter on some keyboards
const SHORTCUTS: Record<string, DrawingToolId> = {
  KeyT: 'trend_line',
  KeyH: 'trend_horizontal',
  KeyV: 'trend_vertical',
  KeyF: 'fib_retracement',
};

interface PionexDrawingToolbarProps {
  activeTool: DrawingToolId;
  onSelectTool: (tool: DrawingToolId) => void;
  /** Puts the active tool away, back to the last used cursor. */
  onLeaveTool: () => void;
  flags: DrawingToolbarFlags;
  onToggleFlag: (key: keyof DrawingToolbarFlags) => void;
  drawingsCount: number;
  onClearAllDrawings: () => void;
}

function renderGroupIcon(groupId: string) {
  const cls = 'w-3.5 h-3.5';
  switch (groupId) {
    case 'cursor':
      return <Crosshair className={cls} />;
    case 'lines':
      return <TrendingUp className={cls} />;
    case 'fib':
      return <AlignJustify className={cls} />;
    case 'patterns':
      return <Shapes className={cls} />;
    case 'positions':
      return <ArrowUpDown className={cls} />;
    case 'brush':
      return <Brush className={cls} />;
    case 'text':
      return <Type className={cls} />;
    case 'stamp':
    default:
      return <Smile className={cls} />;
  }
}

interface ToolTooltipContent {
  title: string;
  description: string;
  shortcut?: string;
  badge?: string;
  hint?: string;
}

const ToolHoverCard: React.FC<{ content: ToolTooltipContent; alignBottom?: boolean }> = ({
  content,
  alignBottom = false,
}) => (
  <div
    role="tooltip"
    className={`pointer-events-none absolute left-full ml-2 z-[60] w-[224px] bg-[#0C1017]/95 backdrop-blur-sm border border-[#2A3548] shadow-xl px-2.5 py-2 text-left ${
      alignBottom ? 'bottom-0' : 'top-1/2 -translate-y-1/2'
    }`}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11px] font-semibold text-[#E6EDF3] leading-tight">
        {content.title}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        {content.badge && (
          <span className="px-1 py-0.5 text-[9px] font-mono font-semibold border border-[#2A3548] bg-[#131A26] text-[#CBD5E1] leading-none">
            {content.badge}
          </span>
        )}
        {content.shortcut && (
          <span className="px-1 py-0.5 text-[9px] font-mono border border-[#1E293B] bg-[#0B0F17] text-[#7DD3FC] leading-none">
            {content.shortcut}
          </span>
        )}
      </div>
    </div>
    <p className="mt-1 text-[10px] leading-snug text-[#94A3B8]">
      {content.description}
    </p>
    {content.hint && (
      <p className="mt-1 text-[9px] font-mono text-[#64748B] leading-tight">
        {content.hint}
      </p>
    )}
  </div>
);

export const PionexDrawingToolbar: React.FC<PionexDrawingToolbarProps> = React.memo(({
  activeTool,
  onSelectTool,
  onLeaveTool,
  flags,
  onToggleFlag,
  drawingsCount,
  onClearAllDrawings,
}) => {
  const [openFlyoutGroup, setOpenFlyoutGroup] = useState<string | null>(null);
  const [confirmTrash, setConfirmTrash] = useState<boolean>(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredSubId, setHoveredSubId] = useState<DrawingToolId | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: PointerEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) {
        setOpenFlyoutGroup(null);
        setConfirmTrash(false);
        setHoveredKey(null);
        setHoveredSubId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenFlyoutGroup(null);
        setConfirmTrash(false);
        setHoveredKey(null);
        setHoveredSubId(null);
        if (!activeTool.startsWith('cursor_')) {
          onLeaveTool();
        }
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !isTypingTarget(e.target)) {
        const tool = SHORTCUTS[e.code];
        if (!tool) return;
        e.preventDefault();
        onSelectTool(tool);
      }
    };
    // Capture phase: the chart stops the event while a tool is active
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activeTool, onSelectTool, onLeaveTool]);

  const isGroupActive = (group: DrawingToolGroupDef) =>
    group.subTools.some((st) => st.id === activeTool);

  return (
    <div
      ref={railRef}
      className="relative z-40 w-[38px] shrink-0 bg-[#0B0F17] border-r border-[#1B2230] flex flex-col items-center py-1.5 gap-0.5 select-none"
      aria-label="TradingView / Pionex Zeichentools"
      onMouseLeave={() => {
        setHoveredKey(null);
        setHoveredSubId(null);
      }}
    >
      {/* Primary 8 Drawing Tool Groups (with Flyout Sub-Menus) */}
      {PIONEX_DRAWING_TOOL_GROUPS.map((group) => {
        const active = isGroupActive(group);
        const flyoutOpen = openFlyoutGroup === group.groupId;
        const activeSub =
          group.subTools.find((st) => st.id === activeTool) ?? group.subTools[0];
        const hasMultiple = group.subTools.length > 1;
        const showTooltip = hoveredKey === group.groupId && !flyoutOpen;

        return (
          <div key={group.groupId} className="relative w-full flex justify-center">
            <button
              type="button"
              onMouseEnter={() => setHoveredKey(group.groupId)}
              onMouseLeave={() => setHoveredKey((k) => (k === group.groupId ? null : k))}
              onFocus={() => setHoveredKey(group.groupId)}
              onBlur={() => setHoveredKey((k) => (k === group.groupId ? null : k))}
              onClick={() => {
                if (active && hasMultiple) {
                  setOpenFlyoutGroup((prev) => (prev === group.groupId ? null : group.groupId));
                } else {
                  onSelectTool(activeSub.id);
                  setOpenFlyoutGroup(null);
                }
              }}
              onContextMenu={(e) => {
                if (!hasMultiple) return;
                e.preventDefault();
                setOpenFlyoutGroup((prev) => (prev === group.groupId ? null : group.groupId));
              }}
              aria-label={activeSub.label}
              className={`relative w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
                active
                  ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/50'
                  : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
              }`}
            >
              {renderGroupIcon(group.groupId)}
              {hasMultiple && (
                <ChevronRight
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenFlyoutGroup((prev) =>
                      prev === group.groupId ? null : group.groupId
                    );
                  }}
                  className="w-2 h-2 absolute right-0.5 bottom-0.5 opacity-60 hover:opacity-100"
                />
              )}
            </button>

            {showTooltip && (
              <ToolHoverCard
                content={{
                  title: activeSub.label,
                  description: activeSub.description,
                  shortcut: activeSub.shortcut,
                  hint: hasMultiple ? 'Erneut klicken oder Rechtsklick für weitere Tools' : undefined,
                }}
              />
            )}

            {flyoutOpen && hasMultiple && (
              <div
                className="absolute left-full top-0 ml-1 z-50 w-[196px] bg-[#0C1017] border border-[#263042] shadow-2xl py-1 font-mono text-[10px]"
                onMouseLeave={() => setHoveredSubId(null)}
              >
                <div className="px-2.5 py-1 text-[9px] uppercase tracking-wider text-[#64748B] border-b border-[#1B2230]">
                  {group.label}
                </div>
                {group.subTools.map((sub) => {
                  const subActive = activeTool === sub.id;
                  const subHovered = hoveredSubId === sub.id;
                  return (
                    <div key={sub.id} className="relative">
                      <button
                        type="button"
                        onMouseEnter={() => setHoveredSubId(sub.id)}
                        onMouseLeave={() => setHoveredSubId((id) => (id === sub.id ? null : id))}
                        onFocus={() => setHoveredSubId(sub.id)}
                        onBlur={() => setHoveredSubId((id) => (id === sub.id ? null : id))}
                        onClick={() => {
                          onSelectTool(sub.id);
                          setOpenFlyoutGroup(null);
                          setHoveredSubId(null);
                        }}
                        className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left transition-colors cursor-pointer ${
                          subActive
                            ? 'bg-[#00E5FF]/15 text-[#00E5FF] font-semibold'
                            : 'text-[#CBD5E1] hover:bg-[#131A26]'
                        }`}
                      >
                        <span>{sub.label}</span>
                        {sub.shortcut && (
                          <span className="text-[9px] text-[#64748B]">{sub.shortcut}</span>
                        )}
                      </button>

                      {subHovered && (
                        <ToolHoverCard
                          content={{
                            title: sub.label,
                            description: sub.description,
                            shortcut: sub.shortcut,
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      <div className="w-5 my-1 border-t border-[#1B2230]" />

      {/* Tool 9: Measure / Ruler */}
      <div className="relative w-full flex justify-center">
        <button
          type="button"
          onMouseEnter={() => setHoveredKey('ruler_measure')}
          onMouseLeave={() => setHoveredKey((k) => (k === 'ruler_measure' ? null : k))}
          onFocus={() => setHoveredKey('ruler_measure')}
          onBlur={() => setHoveredKey((k) => (k === 'ruler_measure' ? null : k))}
          onClick={() => {
            activeTool === 'ruler_measure' ? onLeaveTool() : onSelectTool('ruler_measure');
            setOpenFlyoutGroup(null);
          }}
          aria-label="Lineal"
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
            activeTool === 'ruler_measure'
              ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/50'
              : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
          }`}
        >
          <Ruler className="w-3.5 h-3.5" />
        </button>
        {hoveredKey === 'ruler_measure' && (
          <ToolHoverCard
            content={{
              title: 'Lineal',
              description: 'Misst Preisdifferenz, Prozentwert, Anzahl Kerzen & Zeitdauer zwischen zwei Punkten.',
              badge: activeTool === 'ruler_measure' ? 'AKTIV' : undefined,
            }}
          />
        )}
      </div>

      {/* Tool 10: Zoom-In */}
      <div className="relative w-full flex justify-center">
        <button
          type="button"
          onMouseEnter={() => setHoveredKey('zoom_in')}
          onMouseLeave={() => setHoveredKey((k) => (k === 'zoom_in' ? null : k))}
          onFocus={() => setHoveredKey('zoom_in')}
          onBlur={() => setHoveredKey((k) => (k === 'zoom_in' ? null : k))}
          onClick={() => {
            activeTool === 'zoom_in' ? onLeaveTool() : onSelectTool('zoom_in');
            setOpenFlyoutGroup(null);
          }}
          aria-label="Zoom-In"
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
            activeTool === 'zoom_in'
              ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/50'
              : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
          }`}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        {hoveredKey === 'zoom_in' && (
          <ToolHoverCard
            content={{
              title: 'Zoom-In',
              description: 'Zieht einen Bereich im Chart auf, um Kerzen und Details nah heranzuzoomen.',
              badge: activeTool === 'zoom_in' ? 'AKTIV' : undefined,
            }}
          />
        )}
      </div>

      <div className="w-5 my-1 border-t border-[#1B2230]" />

      {/* Tool 11: Magnet Mode */}
      <div className="relative w-full flex justify-center">
        <button
          type="button"
          onMouseEnter={() => setHoveredKey('magnet')}
          onMouseLeave={() => setHoveredKey((k) => (k === 'magnet' ? null : k))}
          onFocus={() => setHoveredKey('magnet')}
          onBlur={() => setHoveredKey((k) => (k === 'magnet' ? null : k))}
          onClick={() => onToggleFlag('magnetEnabled')}
          aria-pressed={flags.magnetEnabled}
          aria-label="Magnet-Modus"
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
            flags.magnetEnabled
              ? 'bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/50'
              : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
          }`}
        >
          <Magnet className="w-3.5 h-3.5" />
        </button>
        {hoveredKey === 'magnet' && (
          <ToolHoverCard
            content={{
              title: 'Magnet-Modus',
              description: 'Rastet Zeichenpunkte automatisch exakt an Open, High, Low oder Close der Kerze ein.',
              badge: flags.magnetEnabled ? 'AN' : 'AUS',
            }}
          />
        )}
      </div>

      {/* Tool 12: Stay in Drawing Mode */}
      <div className="relative w-full flex justify-center">
        <button
          type="button"
          onMouseEnter={() => setHoveredKey('stay_drawing')}
          onMouseLeave={() => setHoveredKey((k) => (k === 'stay_drawing' ? null : k))}
          onFocus={() => setHoveredKey('stay_drawing')}
          onBlur={() => setHoveredKey((k) => (k === 'stay_drawing' ? null : k))}
          onClick={() => onToggleFlag('stayInDrawingMode')}
          aria-pressed={flags.stayInDrawingMode}
          aria-label="Zeichenmodus aktiv halten"
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
            flags.stayInDrawingMode
              ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/50'
              : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
          }`}
        >
          <PenTool className="w-3.5 h-3.5" />
        </button>
        {hoveredKey === 'stay_drawing' && (
          <ToolHoverCard
            content={{
              title: 'Zeichenmodus halten',
              description: 'Lässt das gewählte Werkzeug aktiv, um mehrere Zeichnungen direkt nacheinander zu setzen.',
              badge: flags.stayInDrawingMode ? 'AN' : 'AUS',
            }}
          />
        )}
      </div>

      {/* Tool 13: Lock All Drawings */}
      <div className="relative w-full flex justify-center">
        <button
          type="button"
          onMouseEnter={() => setHoveredKey('lock_drawings')}
          onMouseLeave={() => setHoveredKey((k) => (k === 'lock_drawings' ? null : k))}
          onFocus={() => setHoveredKey('lock_drawings')}
          onBlur={() => setHoveredKey((k) => (k === 'lock_drawings' ? null : k))}
          onClick={() => onToggleFlag('drawingsLocked')}
          aria-pressed={flags.drawingsLocked}
          aria-label={flags.drawingsLocked ? 'Alle Zeichnungen entsperren' : 'Alle Zeichnungen sperren'}
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
            flags.drawingsLocked
              ? 'bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/50'
              : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
          }`}
        >
          {flags.drawingsLocked ? (
            <Lock className="w-3.5 h-3.5" />
          ) : (
            <Unlock className="w-3.5 h-3.5" />
          )}
        </button>
        {hoveredKey === 'lock_drawings' && (
          <ToolHoverCard
            alignBottom
            content={{
              title: flags.drawingsLocked ? 'Zeichnungen entsperren' : 'Zeichnungen sperren',
              description: flags.drawingsLocked
                ? 'Zeichnungen sind fixiert — klicken, um sie wieder verschieben zu können.'
                : 'Schützt alle Linien und Zonen vor versehentlichem Verschieben.',
              badge: flags.drawingsLocked ? 'GESPERRT' : 'FREI',
            }}
          />
        )}
      </div>

      {/* Tool 14: Hide / Show All Drawings */}
      <div className="relative w-full flex justify-center">
        <button
          type="button"
          onMouseEnter={() => setHoveredKey('toggle_visibility')}
          onMouseLeave={() => setHoveredKey((k) => (k === 'toggle_visibility' ? null : k))}
          onFocus={() => setHoveredKey('toggle_visibility')}
          onBlur={() => setHoveredKey((k) => (k === 'toggle_visibility' ? null : k))}
          onClick={() => onToggleFlag('drawingsVisible')}
          aria-pressed={!flags.drawingsVisible}
          aria-label={flags.drawingsVisible ? 'Alle Zeichnungen ausblenden' : 'Alle Zeichnungen einblenden'}
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors cursor-pointer ${
            !flags.drawingsVisible
              ? 'bg-[#A855F7]/15 text-[#C084FC] border border-[#A855F7]/50'
              : 'text-[#8B95A5] hover:text-[#E6EDF3] hover:bg-[#131A26] border border-transparent'
          }`}
        >
          {flags.drawingsVisible ? (
            <Eye className="w-3.5 h-3.5" />
          ) : (
            <EyeOff className="w-3.5 h-3.5" />
          )}
        </button>
        {hoveredKey === 'toggle_visibility' && (
          <ToolHoverCard
            alignBottom
            content={{
              title: flags.drawingsVisible ? 'Zeichnungen ausblenden' : 'Zeichnungen einblenden',
              description: flags.drawingsVisible
                ? 'Blendet alle Zeichnungen vorübergehend aus, ohne sie zu löschen.'
                : 'Macht alle ausgeblendeten Zeichnungen wieder sichtbar.',
              badge: flags.drawingsVisible ? 'SICHTBAR' : 'VERBORGEN',
            }}
          />
        )}
      </div>

      {/* Tool 15: Trash / Delete All Drawings */}
      <div
        className="relative w-full flex justify-center"
        onMouseEnter={() => setHoveredKey('trash_drawings')}
        onMouseLeave={() => setHoveredKey((k) => (k === 'trash_drawings' ? null : k))}
      >
        <button
          type="button"
          disabled={drawingsCount === 0}
          onFocus={() => setHoveredKey('trash_drawings')}
          onBlur={() => setHoveredKey((k) => (k === 'trash_drawings' ? null : k))}
          onClick={() => {
            if (drawingsCount > 0) setConfirmTrash((v) => !v);
          }}
          aria-label="Alle Zeichnungen löschen"
          className={`w-[30px] h-[28px] flex items-center justify-center transition-colors ${
            drawingsCount === 0
              ? 'text-[#3B4454] cursor-default'
              : confirmTrash
                ? 'bg-[#F23645]/20 text-[#F23645] border border-[#F23645]/60 cursor-pointer'
                : 'text-[#8B95A5] hover:text-[#F23645] hover:bg-[#131A26] cursor-pointer'
          }`}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        {hoveredKey === 'trash_drawings' && !confirmTrash && (
          <ToolHoverCard
            alignBottom
            content={{
              title: 'Alle Zeichnungen löschen',
              description:
                drawingsCount > 0
                  ? 'Entfernt sämtliche Zeichnungen im aktuellen Chart (mit Rückfrage).'
                  : 'Aktuell sind keine Zeichnungen im Chart vorhanden.',
              badge: `${drawingsCount}`,
            }}
          />
        )}

        {confirmTrash && drawingsCount > 0 && (
          <div className="absolute left-full bottom-0 ml-1 z-50 w-[190px] bg-[#0C1017] border border-[#F23645]/50 shadow-2xl p-2 font-mono text-[10px]">
            <div className="text-[#E6EDF3] font-semibold">
              {drawingsCount} Zeichnung{drawingsCount === 1 ? '' : 'en'} entfernen?
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onClearAllDrawings();
                  setConfirmTrash(false);
                }}
                className="flex-1 px-2 py-1 bg-[#F23645]/20 border border-[#F23645]/60 text-[#FCA5A5] hover:bg-[#F23645]/30 cursor-pointer"
              >
                Löschen
              </button>
              <button
                type="button"
                onClick={() => setConfirmTrash(false)}
                className="px-2 py-1 border border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3] cursor-pointer"
              >
                Abbruch
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
