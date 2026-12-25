import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw } from 'lucide-react';
import {
  MTF_LAYER_PALETTE,
  type MtfShadowLayerConfig,
  type MtfTimeframeId,
} from '../features/lwc-chart/proChartContracts';
import {
  OVERLAY_OPACITY_EVENT,
  loadOverlayOpacity,
  updateOverlayOpacity,
  type OverlayOpacityState,
} from '../theme/overlayOpacityStore';

interface ShadingOpacityPopoverProps {
  mtfLayers: MtfShadowLayerConfig[];
  onSetMtfLayerOpacity: (tf: MtfTimeframeId, opacity: number) => void;
}

export const ShadingOpacityPopover: React.FC<ShadingOpacityPopoverProps> = ({
  mtfLayers,
  onSetMtfLayerOpacity,
}) => {
  const [open, setOpen] = useState(false);
  const [opacityState, setOpacityState] = useState<OverlayOpacityState>(() =>
    loadOverlayOpacity()
  );
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({
    top: 48,
    right: 12,
  });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<OverlayOpacityState>).detail;
      if (detail) setOpacityState(detail);
    };
    window.addEventListener(OVERLAY_OPACITY_EVENT, sync);
    return () => window.removeEventListener(OVERLAY_OPACITY_EVENT, sync);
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
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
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

  const badgePct = mtfLayers.length > 0
    ? Math.round(
        (mtfLayers.reduce((acc, l) => acc + l.opacity, 0) / mtfLayers.length) * 100
      )
    : Math.round(opacityState.defaultMtfOpacity * 100);

  const handleReset = () => {
    const next = updateOverlayOpacity({
      heatmapOpacity: 0.94,
      footprintOpacity: 0.82,
      defaultMtfOpacity: 0.55,
    });
    setOpacityState(next);
    for (const layer of mtfLayers) {
      onSetMtfLayerOpacity(layer.timeframe, 0.55);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Transparenz / Shading einstellen (MTF-Timeframes, OB Heatmap & Volume Footprint)"
        className={`px-1.5 py-1 text-[10px] font-mono tabular-nums border flex items-center gap-0.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          open
            ? 'border-[#00E5FF]/70 bg-[#00E5FF]/15 text-[#00E5FF]'
            : mtfLayers.length > 0
            ? 'border-[#A855F7]/45 bg-[#07090E] text-[#E9D5FF] hover:border-[#00E5FF]/60'
            : 'border-[#1B2230] bg-[#07090E] text-[#8B95A5] hover:text-[#E6EDF3] hover:border-[#00E5FF]/45'
        }`}
      >
        <span>{badgePct}%</span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: menuPos.top, right: menuPos.right }}
            className="fixed z-[120] w-68 bg-[#0C1017] border border-[#263042] shadow-2xl p-2.5 space-y-2.5 font-mono text-[10px] text-[#E6EDF3]"
          >
            <div className="flex items-center justify-between pb-1.5 border-b border-[#1B2230]">
              <span className="uppercase tracking-wider text-[#8B95A5]">
                Transparenz / Shading
              </span>
              <button
                type="button"
                onClick={handleReset}
                title="Standardwerte wiederherstellen"
                className="flex items-center gap-1 text-[9px] text-[#64748B] hover:text-[#00E5FF] cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Reset</span>
              </button>
            </div>

            {/* Per-Timeframe MTF Shading Sliders */}
            <div className="space-y-1.5">
              <div className="text-[9px] uppercase tracking-wider text-[#A855F7]">
                MTF-Timeframes
              </div>
              {mtfLayers.length > 0 ? (
                mtfLayers.map((layer) => {
                  const pal = MTF_LAYER_PALETTE[layer.timeframe];
                  const pct = Math.round(layer.opacity * 100);
                  return (
                    <div key={layer.timeframe} className="space-y-0.5">
                      <div className="flex items-center justify-between tabular-nums">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 border shrink-0"
                            style={{
                              backgroundColor: pal.bullFill,
                              borderColor: pal.accent,
                            }}
                          />
                          <span className="font-semibold text-[#E6EDF3]">
                            {layer.timeframe.toUpperCase()}
                          </span>
                          {!layer.visible && (
                            <span className="text-[8px] text-[#64748B]">(aus)</span>
                          )}
                        </div>
                        <span className="text-[#CBD5E1]">{pct}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={pct}
                        onChange={(e) =>
                          onSetMtfLayerOpacity(
                            layer.timeframe,
                            Number(e.target.value) / 100
                          )
                        }
                        className="w-full h-1.5 accent-[#A855F7] bg-[#1B2230] cursor-pointer"
                      />
                    </div>
                  );
                })
              ) : (
                <div className="text-[9px] text-[#64748B] leading-snug">
                  Noch keine MTF-Layer aktiv – Standard für neue Timeframes:
                </div>
              )}

              <div className="space-y-0.5 pt-1 border-t border-[#1B2230]/70">
                <div className="flex items-center justify-between tabular-nums text-[9.5px]">
                  <span className="text-[#8B95A5]">Standard (neue MTF)</span>
                  <span className="text-[#CBD5E1]">
                    {Math.round(opacityState.defaultMtfOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={Math.round(opacityState.defaultMtfOpacity * 100)}
                  onChange={(e) =>
                    setOpacityState(
                      updateOverlayOpacity({
                        defaultMtfOpacity: Number(e.target.value) / 100,
                      })
                    )
                  }
                  className="w-full h-1.5 accent-[#A855F7] bg-[#1B2230] cursor-pointer"
                />
              </div>
            </div>

            {/* Right-side Heatmap & Volume Footprint Shading */}
            <div className="space-y-2 pt-2 border-t border-[#1B2230]">
              <div className="text-[9px] uppercase tracking-wider text-[#00E5FF]">
                Heatmap & Volume Footprint
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between tabular-nums">
                  <span className="text-[#CBD5E1]">OB Heatmap (rechts)</span>
                  <span className="text-[#00E5FF]">
                    {Math.round(opacityState.heatmapOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(opacityState.heatmapOpacity * 100)}
                  onChange={(e) =>
                    setOpacityState(
                      updateOverlayOpacity({
                        heatmapOpacity: Number(e.target.value) / 100,
                      })
                    )
                  }
                  className="w-full h-1.5 accent-[#00E5FF] bg-[#1B2230] cursor-pointer"
                />
              </div>

              <div className="space-y-0.5">
                <div className="flex items-center justify-between tabular-nums">
                  <span className="text-[#CBD5E1]">Volume Footprint</span>
                  <span className="text-[#089981]">
                    {Math.round(opacityState.footprintOpacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(opacityState.footprintOpacity * 100)}
                  onChange={(e) =>
                    setOpacityState(
                      updateOverlayOpacity({
                        footprintOpacity: Number(e.target.value) / 100,
                      })
                    )
                  }
                  className="w-full h-1.5 accent-[#089981] bg-[#1B2230] cursor-pointer"
                />
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
