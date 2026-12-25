export type AppThemeId =
  | 'quant'
  | 'amber-slate'
  | 'arctic-mono'
  | 'graphite-gold'
  | 'cobalt-night'
  | 'emerald-slate'
  | 'obsidian-arcane'
  | 'midnight-violet'
  | 'warm-grimoire';

export type CandlePaletteOverride = 'theme' | 'grey-yellow' | 'green-red';

export interface AppThemeTokens {
  id: AppThemeId;
  label: string;
  shortDesc: string;
  swatchPrimary: string;
  swatchSecondary: string;
  swatchAccent: string;
  bgCanvas: string;
  bgPanel: string;
  bgElevated: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textMuted: string;
  accentPrimary: string;
  accentBull: string;
  accentBear: string;
  accentGold: string;
  accentInfo: string;
  gridColor: string;
  emaFast: string;
  emaSlow: string;
  vwap: string;
}

export const APP_THEMES: Record<AppThemeId, AppThemeTokens> = {
  quant: {
    id: 'quant',
    label: 'Quant Cyber',
    shortDesc: 'Standard Cyan-Terminal',
    swatchPrimary: '#07090E',
    swatchSecondary: '#0C1017',
    swatchAccent: '#00E5FF',
    bgCanvas: '#07090E',
    bgPanel: '#0C1017',
    bgElevated: '#131924',
    border: '#1B2230',
    borderStrong: '#263042',
    textPrimary: '#E6EDF3',
    textMuted: '#8B95A5',
    accentPrimary: '#00E5FF',
    accentBull: '#089981',
    accentBear: '#F23645',
    accentGold: '#F59E0B',
    accentInfo: '#38BDF8',
    gridColor: 'rgba(27, 34, 48, 0.55)',
    emaFast: '#00E5FF',
    emaSlow: '#F59E0B',
    vwap: '#A855F7',
  },
  'amber-slate': {
    id: 'amber-slate',
    label: 'Amber Slate',
    shortDesc: 'Klar · Hoch Grau / Runter Gelb',
    swatchPrimary: '#0B0D10',
    swatchSecondary: '#141921',
    swatchAccent: '#FACC15',
    bgCanvas: '#0B0D10',
    bgPanel: '#11151B',
    bgElevated: '#181E27',
    border: '#242B36',
    borderStrong: '#343E4D',
    textPrimary: '#F1F5F9',
    textMuted: '#94A3B8',
    accentPrimary: '#38BDF8',
    accentBull: '#9CA3AF',
    accentBear: '#FACC15',
    accentGold: '#FACC15',
    accentInfo: '#38BDF8',
    gridColor: 'rgba(36, 43, 54, 0.6)',
    emaFast: '#38BDF8',
    emaSlow: '#F97316',
    vwap: '#C084FC',
  },
  'arctic-mono': {
    id: 'arctic-mono',
    label: 'Arctic Mono',
    shortDesc: 'Minimal · Hoch Weiß / Runter Blau',
    swatchPrimary: '#090C11',
    swatchSecondary: '#131822',
    swatchAccent: '#3B82F6',
    bgCanvas: '#090C11',
    bgPanel: '#0F141D',
    bgElevated: '#161D29',
    border: '#222B3A',
    borderStrong: '#323F54',
    textPrimary: '#F8FAFC',
    textMuted: '#94A3B8',
    accentPrimary: '#60A5FA',
    accentBull: '#E2E8F0',
    accentBear: '#3B82F6',
    accentGold: '#FBBF24',
    accentInfo: '#38BDF8',
    gridColor: 'rgba(34, 43, 58, 0.55)',
    emaFast: '#60A5FA',
    emaSlow: '#FBBF24',
    vwap: '#A78BFA',
  },
  'graphite-gold': {
    id: 'graphite-gold',
    label: 'Graphite Gold',
    shortDesc: 'Ruhig · Silber / Bernstein',
    swatchPrimary: '#0C0C0E',
    swatchSecondary: '#16161A',
    swatchAccent: '#F59E0B',
    bgCanvas: '#0C0C0E',
    bgPanel: '#121216',
    bgElevated: '#1A1A20',
    border: '#27272F',
    borderStrong: '#3A3A46',
    textPrimary: '#F4F4F5',
    textMuted: '#A1A1AA',
    accentPrimary: '#F59E0B',
    accentBull: '#A1A1AA',
    accentBear: '#F59E0B',
    accentGold: '#FBBF24',
    accentInfo: '#60A5FA',
    gridColor: 'rgba(39, 39, 47, 0.6)',
    emaFast: '#38BDF8',
    emaSlow: '#F59E0B',
    vwap: '#D4D4D8',
  },
  'cobalt-night': {
    id: 'cobalt-night',
    label: 'Cobalt Night',
    shortDesc: 'Farbenblind-klar · Teal / Orange',
    swatchPrimary: '#060A14',
    swatchSecondary: '#0E1526',
    swatchAccent: '#2DD4BF',
    bgCanvas: '#060A14',
    bgPanel: '#0C1220',
    bgElevated: '#131C30',
    border: '#1F2C47',
    borderStrong: '#2D4066',
    textPrimary: '#E8EEF9',
    textMuted: '#8DA0C2',
    accentPrimary: '#2DD4BF',
    accentBull: '#2DD4BF',
    accentBear: '#FB923C',
    accentGold: '#FACC15',
    accentInfo: '#60A5FA',
    gridColor: 'rgba(31, 44, 71, 0.55)',
    emaFast: '#2DD4BF',
    emaSlow: '#FB923C',
    vwap: '#818CF8',
  },
  'emerald-slate': {
    id: 'emerald-slate',
    label: 'Emerald Slate',
    shortDesc: 'Hoher Kontrast · Smaragd / Coral',
    swatchPrimary: '#070B0A',
    swatchSecondary: '#101715',
    swatchAccent: '#22C55E',
    bgCanvas: '#070B0A',
    bgPanel: '#0D1412',
    bgElevated: '#141E1B',
    border: '#1E2D29',
    borderStrong: '#2C413B',
    textPrimary: '#ECFDF5',
    textMuted: '#8AA39B',
    accentPrimary: '#22C55E',
    accentBull: '#22C55E',
    accentBear: '#F43F5E',
    accentGold: '#FACC15',
    accentInfo: '#38BDF8',
    gridColor: 'rgba(30, 45, 41, 0.55)',
    emaFast: '#38BDF8',
    emaSlow: '#FACC15',
    vwap: '#A78BFA',
  },
  'obsidian-arcane': {
    id: 'obsidian-arcane',
    label: 'Obsidian Arcane',
    shortDesc: 'Arcane Monitor · Elfenbein & Amethyst',
    swatchPrimary: '#09090D',
    swatchSecondary: '#101116',
    swatchAccent: '#9B7EDE',
    bgCanvas: '#09090D',
    bgPanel: '#101116',
    bgElevated: '#161821',
    border: '#232632',
    borderStrong: '#34384A',
    textPrimary: '#ECE7DC',
    textMuted: '#8B8996',
    accentPrimary: '#9B7EDE',
    accentBull: '#43C59E',
    accentBear: '#E06469',
    accentGold: '#D8A24A',
    accentInfo: '#6BA3D6',
    gridColor: 'rgba(42, 44, 58, 0.55)',
    emaFast: '#9B7EDE',
    emaSlow: '#D8A24A',
    vwap: '#6BA3D6',
  },
  'midnight-violet': {
    id: 'midnight-violet',
    label: 'Midnight Violet',
    shortDesc: 'Stärkerer Amethyst-Kontrast',
    swatchPrimary: '#0A0812',
    swatchSecondary: '#120F1D',
    swatchAccent: '#B392F0',
    bgCanvas: '#0A0812',
    bgPanel: '#120F1D',
    bgElevated: '#191529',
    border: '#2A233F',
    borderStrong: '#3F3460',
    textPrimary: '#F1ECF9',
    textMuted: '#968EB0',
    accentPrimary: '#B392F0',
    accentBull: '#3DD5B0',
    accentBear: '#F06A7E',
    accentGold: '#E6B35A',
    accentInfo: '#79B8FF',
    gridColor: 'rgba(48, 39, 74, 0.6)',
    emaFast: '#B392F0',
    emaSlow: '#E6B35A',
    vwap: '#79B8FF',
  },
  'warm-grimoire': {
    id: 'warm-grimoire',
    label: 'Warm Grimoire',
    shortDesc: 'Pergament-Gold & Espresso',
    swatchPrimary: '#0D0B09',
    swatchSecondary: '#14110E',
    swatchAccent: '#DFA852',
    bgCanvas: '#0D0B09',
    bgPanel: '#14110E',
    bgElevated: '#1C1814',
    border: '#2B241E',
    borderStrong: '#40362C',
    textPrimary: '#F2E7D5',
    textMuted: '#9B8F7E',
    accentPrimary: '#DFA852',
    accentBull: '#58C18A',
    accentBear: '#D96B5C',
    accentGold: '#DFA852',
    accentInfo: '#7BA9C9',
    gridColor: 'rgba(54, 45, 36, 0.55)',
    emaFast: '#DFA852',
    emaSlow: '#B589D6',
    vwap: '#7BA9C9',
  },
};

export const APP_THEME_LIST: AppThemeTokens[] = [
  APP_THEMES['amber-slate'],
  APP_THEMES['arctic-mono'],
  APP_THEMES['graphite-gold'],
  APP_THEMES['cobalt-night'],
  APP_THEMES['emerald-slate'],
  APP_THEMES.quant,
  APP_THEMES['obsidian-arcane'],
  APP_THEMES['midnight-violet'],
  APP_THEMES['warm-grimoire'],
];

const STORAGE_KEY = 'omega_app_theme_v1';
const CANDLE_STORAGE_KEY = 'omega_candle_palette_v1';
export const THEME_CHANGE_EVENT = 'omega-theme-change';
export const CANDLE_PALETTE_EVENT = 'omega-candle-palette-change';

export function loadSavedThemeId(): AppThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) as AppThemeId | null;
    if (raw && raw in APP_THEMES) return raw;
  } catch {
    // Ignore storage errors
  }
  return 'quant';
}

export function getActiveThemeTokens(): AppThemeTokens {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-omega-theme') as AppThemeId | null;
    if (attr && attr in APP_THEMES) return APP_THEMES[attr];
  }
  return APP_THEMES[loadSavedThemeId()];
}

export function applyAppTheme(themeId: AppThemeId): void {
  const safeId: AppThemeId = themeId in APP_THEMES ? themeId : 'quant';
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-omega-theme', safeId);
  }
  try {
    localStorage.setItem(STORAGE_KEY, safeId);
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AppThemeId>(THEME_CHANGE_EVENT, { detail: safeId }));
  }
}

export function loadCandlePaletteOverride(): CandlePaletteOverride {
  try {
    const raw = localStorage.getItem(CANDLE_STORAGE_KEY) as CandlePaletteOverride | null;
    if (raw === 'theme' || raw === 'grey-yellow' || raw === 'green-red') return raw;
  } catch {
    // Ignore storage errors
  }
  return 'grey-yellow';
}

export function saveCandlePaletteOverride(mode: CandlePaletteOverride): void {
  try {
    localStorage.setItem(CANDLE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<CandlePaletteOverride>(CANDLE_PALETTE_EVENT, { detail: mode }));
  }
}

export function resolveCandleColors(
  theme: AppThemeTokens,
  override: CandlePaletteOverride = loadCandlePaletteOverride()
): { up: string; down: string } {
  if (override === 'grey-yellow') {
    return { up: '#9CA3AF', down: '#FACC15' };
  }
  if (override === 'green-red') {
    return { up: '#089981', down: '#F23645' };
  }
  return { up: theme.accentBull, down: theme.accentBear };
}
