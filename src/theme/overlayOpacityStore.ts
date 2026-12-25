export interface OverlayOpacityState {
  heatmapOpacity: number; // 0 .. 1
  footprintOpacity: number; // 0 .. 1
  defaultMtfOpacity: number; // 0 .. 1
}

const STORAGE_KEY = 'terminal.overlayOpacity.v1';
export const OVERLAY_OPACITY_EVENT = 'terminal-overlay-opacity-change';

const DEFAULTS: OverlayOpacityState = {
  heatmapOpacity: 0.94,
  footprintOpacity: 0.82,
  defaultMtfOpacity: 0.55,
};

function clamp01(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(1, n)) * 100) / 100;
}

export function loadOverlayOpacity(): OverlayOpacityState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OverlayOpacityState>;
      return {
        heatmapOpacity: clamp01(parsed.heatmapOpacity, DEFAULTS.heatmapOpacity),
        footprintOpacity: clamp01(parsed.footprintOpacity, DEFAULTS.footprintOpacity),
        defaultMtfOpacity: clamp01(parsed.defaultMtfOpacity, DEFAULTS.defaultMtfOpacity),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULTS };
}

export function updateOverlayOpacity(
  patch: Partial<OverlayOpacityState>
): OverlayOpacityState {
  const prev = loadOverlayOpacity();
  const next: OverlayOpacityState = {
    heatmapOpacity:
      patch.heatmapOpacity !== undefined
        ? clamp01(patch.heatmapOpacity, prev.heatmapOpacity)
        : prev.heatmapOpacity,
    footprintOpacity:
      patch.footprintOpacity !== undefined
        ? clamp01(patch.footprintOpacity, prev.footprintOpacity)
        : prev.footprintOpacity,
    defaultMtfOpacity:
      patch.defaultMtfOpacity !== undefined
        ? clamp01(patch.defaultMtfOpacity, prev.defaultMtfOpacity)
        : prev.defaultMtfOpacity,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<OverlayOpacityState>(OVERLAY_OPACITY_EVENT, { detail: next })
    );
  }
  return next;
}
