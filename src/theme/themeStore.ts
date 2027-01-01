export type AppThemeId =
  | 'quant'
  | 'tidal-grid'
  | 'ion-pulse'
  | 'prism-stack'
  | 'arbor'
  | 'lime-flux'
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
  tier?: 'signature' | 'classic';
  coverImage?: string;
  coverBackgroundSize?: string;
  coverBackgroundPosition?: string;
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
  'tidal-grid': {
    id: 'tidal-grid',
    label: 'Tidal Grid',
    shortDesc: 'Petrol & Mint · Datenraster',
    tier: 'signature',
    coverImage: '/assets/aistudio/tidal-grid_751ad329.png',
    swatchPrimary: '#050C0F',
    swatchSecondary: '#09151A',
    swatchAccent: '#2EE6B8',
    bgCanvas: '#050C0F',
    bgPanel: '#09151A',
    bgElevated: '#102229',
    border: '#18313A',
    borderStrong: '#234552',
    textPrimary: '#E6F5F1',
    textMuted: '#88ADA8',
    accentPrimary: '#2EE6B8',
    accentBull: '#2EE6B8',
    accentBear: '#F06470',
    accentGold: '#F5B942',
    accentInfo: '#38D4E6',
    gridColor: 'rgba(24, 49, 58, 0.6)',
    emaFast: '#2EE6B8',
    emaSlow: '#F5B942',
    vwap: '#38D4E6',
  },
  'ion-pulse': {
    id: 'ion-pulse',
    label: 'Ion Pulse',
    shortDesc: 'Nachtblau · Cyan & Pink',
    tier: 'signature',
    coverImage: '/assets/aistudio/ion-pulse_888d812c.png',
    swatchPrimary: '#050712',
    swatchSecondary: '#0A1022',
    swatchAccent: '#00E5FF',
    bgCanvas: '#050712',
    bgPanel: '#0A1022',
    bgElevated: '#121B36',
    border: '#1B294D',
    borderStrong: '#293C6E',
    textPrimary: '#ECF2FF',
    textMuted: '#8FA4CF',
    accentPrimary: '#00E5FF',
    accentBull: '#00E5FF',
    accentBear: '#FF3B9A',
    accentGold: '#FBBF24',
    accentInfo: '#38BDF8',
    gridColor: 'rgba(27, 41, 77, 0.58)',
    emaFast: '#00E5FF',
    emaSlow: '#FF3B9A',
    vwap: '#C084FC',
  },
  'prism-stack': {
    id: 'prism-stack',
    label: 'Prism Stack',
    shortDesc: 'Indigo · Violett & Amber',
    tier: 'signature',
    coverImage: '/assets/aistudio/prism-stack_7c9b1c45.png',
    swatchPrimary: '#080612',
    swatchSecondary: '#110D22',
    swatchAccent: '#A855F7',
    bgCanvas: '#080612',
    bgPanel: '#110D22',
    bgElevated: '#1A1434',
    border: '#2A2050',
    borderStrong: '#3E3072',
    textPrimary: '#F3EEFF',
    textMuted: '#A296C6',
    accentPrimary: '#A855F7',
    accentBull: '#34D399',
    accentBear: '#F472B6',
    accentGold: '#F59E0B',
    accentInfo: '#818CF8',
    gridColor: 'rgba(42, 32, 80, 0.6)',
    emaFast: '#C084FC',
    emaSlow: '#F59E0B',
    vwap: '#818CF8',
  },
  arbor: {
    id: 'arbor',
    label: 'Arbor',
    shortDesc: 'Graphit & Silber · Klar',
    tier: 'signature',
    coverImage: '/assets/aistudio/Themeboard_9e21f4df.png',
    coverBackgroundSize: '500% 100%',
    coverBackgroundPosition: '75% center',
    swatchPrimary: '#090A0C',
    swatchSecondary: '#111316',
    swatchAccent: '#D5DDE6',
    bgCanvas: '#090A0C',
    bgPanel: '#111316',
    bgElevated: '#191C21',
    border: '#262A32',
    borderStrong: '#393F4B',
    textPrimary: '#EEF1F5',
    textMuted: '#98A2B0',
    accentPrimary: '#D5DDE6',
    accentBull: '#22C55E',
    accentBear: '#EF4444',
    accentGold: '#D8A852',
    accentInfo: '#94A3B8',
    gridColor: 'rgba(38, 42, 50, 0.6)',
    emaFast: '#D5DDE6',
    emaSlow: '#D8A852',
    vwap: '#94A3B8',
  },
  'lime-flux': {
    id: 'lime-flux',
    label: 'Lime Flux',
    shortDesc: 'Schwarzgrün & Lime',
    tier: 'signature',
    coverImage: '/assets/aistudio/lime-flux_d143ba44.png',
    swatchPrimary: '#040905',
    swatchSecondary: '#0A130B',
    swatchAccent: '#A3E635',
    bgCanvas: '#040905',
    bgPanel: '#0A130B',
    bgElevated: '#112013',
    border: '#1B321D',
    borderStrong: '#2A4B2C',
    textPrimary: '#EDFCE9',
    textMuted: '#8CAA8F',
    accentPrimary: '#A3E635',
    accentBull: '#A3E635',
    accentBear: '#F43F5E',
    accentGold: '#FACC15',
    accentInfo: '#34D399',
    gridColor: 'rgba(27, 50, 29, 0.6)',
    emaFast: '#A3E635',
    emaSlow: '#FACC15',
    vwap: '#34D399',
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

export const SIGNATURE_THEMES: AppThemeTokens[] = [
  APP_THEMES['tidal-grid'],
  APP_THEMES['ion-pulse'],
  APP_THEMES['prism-stack'],
  APP_THEMES.arbor,
  APP_THEMES['lime-flux'],
];

export const CLASSIC_THEMES: AppThemeTokens[] = [
  APP_THEMES.quant,
  APP_THEMES['amber-slate'],
  APP_THEMES['arctic-mono'],
  APP_THEMES['graphite-gold'],
  APP_THEMES['cobalt-night'],
  APP_THEMES['emerald-slate'],
  APP_THEMES['obsidian-arcane'],
  APP_THEMES['midnight-violet'],
  APP_THEMES['warm-grimoire'],
];

export const APP_THEME_LIST: AppThemeTokens[] = [
  ...SIGNATURE_THEMES,
  ...CLASSIC_THEMES,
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

/**
 * Live-preview a theme without writing to localStorage so Cancel can cleanly restore
 * the committed theme without recreating charts, sockets, or audio contexts.
 */
export function previewAppTheme(themeId: AppThemeId): void {
  const safeId: AppThemeId = themeId in APP_THEMES ? themeId : 'quant';
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-omega-theme', safeId);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<AppThemeId>(THEME_CHANGE_EVENT, { detail: safeId }));
  }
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
