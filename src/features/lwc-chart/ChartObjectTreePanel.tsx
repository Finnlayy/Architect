import React from 'react';
import {
  Eye,
  EyeOff,
  Layers,
  Lock,
  Unlock,
  Plus,
  Trash2,
  X,
  Activity,
  PenTool,
  Sparkles,
} from 'lucide-react';
import {
  MTF_LAYER_PALETTE,
  PIONEX_CHART_STYLE_OPTIONS,
  type ChartDrawingObject,
  type ChartPriceBasis,
  type MtfShadowLayerConfig,
  type MtfTimeframeId,
  type PionexChartStyle,
} from './proChartContracts';

export interface ObjectTreeIndicatorEntry {
  id: string;
  label: string;
  visible: boolean;
  accentColor: string;
  wiredStatus: 'LIVE' | 'BLUEPRINT';
  onToggle: () => void;
}

interface ChartObjectTreePanelProps {
  symbol: string;
  frontTimeframe: string;
  chartStyle: PionexChartStyle;
  priceBasis: ChartPriceBasis;
  mtfEnabled: boolean;
  mtfLayers: MtfShadowLayerConfig[];
  onToggleMtfEnabled: () => void;
  onToggleMtfLayerVisible: (tf: MtfTimeframeId) => void;
  onRemoveMtfLayer: (tf: MtfTimeframeId) => void;
  showClosedLoopDots: boolean;
  onToggleClosedLoopDots: () => void;
  closedLoopLiveCount: number;
  closedLoopUiPreview: boolean;
  onToggleClosedLoopUiPreview: () => void;
  indicators: ObjectTreeIndicatorEntry[];
  onOpenIndicatorsModal: () => void;
  drawings: ChartDrawingObject[];
  drawingsVisible: boolean;
  onToggleDrawingVisible: (id: string) => void;
  onToggleDrawingLocked: (id: string) => void;
  onDeleteDrawing: (id: string) => void;
  onQuickAddBlueprintDrawing: () => void;
  onClose: () => void;
}

export const ChartObjectTreePanel: React.FC<ChartObjectTreePanelProps> = React.memo(({
  symbol,
  frontTimeframe,
  chartStyle,
  priceBasis,
  mtfEnabled,
  mtfLayers,
  onToggleMtfEnabled,
  onToggleMtfLayerVisible,
  onRemoveMtfLayer,
  showClosedLoopDots,
  onToggleClosedLoopDots,
  closedLoopLiveCount,
  closedLoopUiPreview,
  onToggleClosedLoopUiPreview,
  indicators,
  onOpenIndicatorsModal,
  drawings,
  drawingsVisible,
  onToggleDrawingVisible,
  onToggleDrawingLocked,
  onDeleteDrawing,
  onQuickAddBlueprintDrawing,
  onClose,
}) => {
  const styleLabel =
    PIONEX_CHART_STYLE_OPTIONS.find((s) => s.id === chartStyle)?.label ?? 'Candles';

  return (
    <aside
      className="w-[248px] shrink-0 bg-[#0B0F17] border-l border-[#1B2230] flex flex-col font-mono text-[10px] select-none overflow-hidden"
      aria-label="Object Tree"
    >
      {/* Header */}
      <div className="h-9 px-2.5 flex items-center justify-between border-b border-[#1B2230] bg-[#0C1017] shrink-0">
        <div className="flex items-center gap-1.5 text-[#E6EDF3] font-semibold tracking-wide">
          <Layers className="w-3.5 h-3.5 text-[#00E5FF]" />
          <span>Object tree</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Object tree schließen"
          className="p-0.5 text-[#64748B] hover:text-[#E6EDF3] transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scrollable Layer Tree */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1B2230]">
        {/* 1. Primary Front Series */}
        <div className="p-2 space-y-1">
          <div className="text-[9px] uppercase tracking-wider text-[#64748B]">
            Front-Chart
          </div>
          <div className="px-2 py-1.5 bg-[#07090E] border border-[#1B2230] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[#E6EDF3] font-semibold truncate">
                {symbol} · {frontTimeframe.toUpperCase()}
              </div>
              <div className="text-[9px] text-[#8B95A5] truncate">
                {styleLabel} · {priceBasis === 'mark' ? 'Mark Price' : 'Last Price'}
              </div>
            </div>
            <span className="w-2 h-2 rounded-full bg-[#00E5FF] shrink-0" />
          </div>
        </div>

        {/* 2. Multi-Timeframe (MTF) Shadow Layers */}
        <div className="p-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[9px] uppercase tracking-wider text-[#64748B]">
              MTF-Schatten ({mtfLayers.length})
            </span>
            <button
              type="button"
              onClick={onToggleMtfEnabled}
              className={`px-1.5 py-0.5 text-[9px] border transition-colors cursor-pointer ${
                mtfEnabled
                  ? 'border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]'
                  : 'border-[#1B2230] text-[#64748B] hover:text-[#CBD5E1]'
              }`}
            >
              MTF: {mtfEnabled ? 'AN' : 'AUS'}
            </button>
          </div>

          {mtfLayers.length === 0 ? (
            <div className="px-2 py-1.5 bg-[#07090E] border border-[#1B2230]/70 text-[9px] text-[#64748B] leading-relaxed">
              Aktiviere oben neben den Timeframes das <span className="text-[#00E5FF]">MTF</span>-Feld
              und wähle weitere höhere Timeframes als Schattenkerzen dazu.
            </div>
          ) : (
            <div className="space-y-1">
              {mtfLayers.map((layer) => {
                const pal = MTF_LAYER_PALETTE[layer.timeframe];
                return (
                  <div
                    key={layer.timeframe}
                    className={`px-2 py-1 border flex items-center justify-between gap-1.5 transition-colors ${
                      layer.visible
                        ? 'bg-[#07090E] border-[#1B2230] text-[#E6EDF3]'
                        : 'bg-[#07090E]/40 border-[#1B2230]/50 text-[#566173]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 border shrink-0"
                        style={{
                          backgroundColor: pal.bullFill,
                          borderColor: pal.accent,
                        }}
                      />
                      <span className="font-semibold tabular-nums">
                        {layer.timeframe.toUpperCase()} Schatten
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleMtfLayerVisible(layer.timeframe)}
                        title={layer.visible ? 'Layer ausblenden' : 'Layer einblenden'}
                        className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3] cursor-pointer"
                      >
                        {layer.visible ? (
                          <Eye className="w-3 h-3" />
                        ) : (
                          <EyeOff className="w-3 h-3 text-[#566173]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveMtfLayer(layer.timeframe)}
                        title="MTF-Layer entfernen"
                        className="p-0.5 text-[#64748B] hover:text-[#F23645] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. Closed-Loop 3-Bar Breakout Markers */}
        <div className="p-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[9px] uppercase tracking-wider text-[#64748B] flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5 text-[#22C55E]" />
              Closed-Loop 3-Bar
            </span>
            <button
              type="button"
              onClick={onToggleClosedLoopDots}
              title={showClosedLoopDots ? 'Punkte ausblenden' : 'Punkte einblenden'}
              className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3] cursor-pointer"
            >
              {showClosedLoopDots ? (
                <Eye className="w-3 h-3 text-[#22C55E]" />
              ) : (
                <EyeOff className="w-3 h-3 text-[#566173]" />
              )}
            </button>
          </div>
          <div className="px-2 py-1.5 bg-[#07090E] border border-[#1B2230] space-y-1.5">
            <div className="flex items-center justify-between text-[9px] tabular-nums">
              <span className="text-[#94A3B8]">Live-Punkte im Chart</span>
              <span className="text-[#E6EDF3] font-semibold">{closedLoopLiveCount}</span>
            </div>
            <div className="flex items-center gap-2 text-[8px] text-[#8B95A5]">
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#22C55E] shadow-[0_0_6px_rgba(34,197,94,0.8)]" />
                3/3
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
                S3
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#94A3B8] opacity-50" />
                2/3
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleClosedLoopUiPreview}
              className={`w-full px-1.5 py-1 text-[9px] border transition-colors cursor-pointer ${
                closedLoopUiPreview
                  ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#7DD3FC]'
                  : 'border-[#1B2230] text-[#8B95A5] hover:text-[#E6EDF3]'
              }`}
            >
              {closedLoopUiPreview ? 'UI-Vorschau (S2/Blau/Grün): AN' : 'UI-Vorschau-Punkte testen'}
            </button>
          </div>
        </div>

        {/* 4. Active Indicators & Strategies */}
        <div className="p-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[9px] uppercase tracking-wider text-[#64748B] flex items-center gap-1">
              <Activity className="w-2.5 h-2.5" />
              Indikatoren ({indicators.filter((i) => i.visible).length}/{indicators.length})
            </span>
            <button
              type="button"
              onClick={onOpenIndicatorsModal}
              title="Indikator hinzufügen"
              className="px-1 py-0.5 text-[9px] text-[#00E5FF] hover:bg-[#00E5FF]/10 flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Hinzufügen</span>
            </button>
          </div>
          <div className="space-y-1">
            {indicators.map((ind) => (
              <div
                key={ind.id}
                className={`px-2 py-1 border flex items-center justify-between gap-1.5 transition-colors ${
                  ind.visible
                    ? 'bg-[#07090E] border-[#1B2230] text-[#CBD5E1]'
                    : 'bg-[#07090E]/35 border-[#1B2230]/40 text-[#566173]'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: ind.visible ? ind.accentColor : '#334155' }}
                  />
                  <span className="truncate">{ind.label}</span>
                  {ind.wiredStatus === 'BLUEPRINT' && (
                    <span className="text-[8px] px-1 border border-[#334155] text-[#64748B] shrink-0">
                      REMIX
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={ind.onToggle}
                  title={ind.visible ? 'Ausblenden' : 'Einblenden'}
                  className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3] shrink-0 cursor-pointer"
                >
                  {ind.visible ? (
                    <Eye className="w-3 h-3" />
                  ) : (
                    <EyeOff className="w-3 h-3 text-[#566173]" />
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 5. Drawings */}
        <div className="p-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[9px] uppercase tracking-wider text-[#64748B] flex items-center gap-1">
              <PenTool className="w-2.5 h-2.5" />
              Zeichnungen ({drawings.length})
            </span>
            <button
              type="button"
              onClick={onQuickAddBlueprintDrawing}
              title="Aktives Werkzeug als Eintrag testen"
              className="px-1 py-0.5 text-[9px] text-[#00E5FF] hover:bg-[#00E5FF]/10 flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>Test-Eintrag</span>
            </button>
          </div>
          {drawings.length === 0 ? (
            <div className="px-2 py-1.5 bg-[#07090E] border border-[#1B2230]/70 text-[9px] text-[#64748B] leading-relaxed">
              Keine Zeichnungen abgelegt. Wähle links ein Werkzeug — interaktive Canvas-Engine ist per Schnittstelle fürs Remix vorbereitet.
            </div>
          ) : (
            <div className="space-y-1">
              {drawings.map((d) => {
                const effVisible = drawingsVisible && d.visible;
                return (
                  <div
                    key={d.id}
                    className={`px-2 py-1 border flex items-center justify-between gap-1 ${
                      effVisible
                        ? 'bg-[#07090E] border-[#1B2230] text-[#CBD5E1]'
                        : 'bg-[#07090E]/35 border-[#1B2230]/40 text-[#566173]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2 h-0.5 shrink-0"
                        style={{ backgroundColor: d.color }}
                      />
                      <span className="truncate">{d.label}</span>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleDrawingVisible(d.id)}
                        title={d.visible ? 'Ausblenden' : 'Einblenden'}
                        className="p-0.5 text-[#8B95A5] hover:text-[#E6EDF3] cursor-pointer"
                      >
                        {d.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleDrawingLocked(d.id)}
                        title={d.locked ? 'Entsperren' : 'Sperren'}
                        className="p-0.5 text-[#8B95A5] hover:text-[#F59E0B] cursor-pointer"
                      >
                        {d.locked ? (
                          <Lock className="w-3 h-3 text-[#F59E0B]" />
                        ) : (
                          <Unlock className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteDrawing(d.id)}
                        title="Löschen"
                        className="p-0.5 text-[#64748B] hover:text-[#F23645] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
});
