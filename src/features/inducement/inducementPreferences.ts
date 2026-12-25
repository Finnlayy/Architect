import {
  InducementLayerKey,
  InducementLayersState,
  InducementSensitivity,
} from '../../engine/inducementAnalysis';
import { LiveAnkerHostProfile } from '../../shared/liveAnkerContracts';

export interface InducementProfilePrefs {
  enabled: boolean;
  sensitivity: InducementSensitivity;
  layers: InducementLayersState;
}

export interface InducementPreferencesMap {
  TERMINAL: InducementProfilePrefs;
  LIVESTREAM: InducementProfilePrefs;
  BACKTEST: InducementProfilePrefs;
}

const STORAGE_KEY = 'omega_inducement_prefs_v1';

const DEFAULT_LAYERS: InducementLayersState = {
  smc: true,
  wicks: true,
  rsiEma: true,
  patterns: true,
  fib: true,
};

export function createDefaultProfilePrefs(profile: LiveAnkerHostProfile): InducementProfilePrefs {
  return {
    enabled: profile === 'TERMINAL' || profile === 'LIVESTREAM',
    sensitivity: 'AUSGEWOGEN',
    layers: { ...DEFAULT_LAYERS },
  };
}

function createDefaultMap(): InducementPreferencesMap {
  return {
    TERMINAL: createDefaultProfilePrefs('TERMINAL'),
    LIVESTREAM: createDefaultProfilePrefs('LIVESTREAM'),
    BACKTEST: createDefaultProfilePrefs('BACKTEST'),
  };
}

function isValidSensitivity(val: unknown): val is InducementSensitivity {
  return val === 'KONSERVATIV' || val === 'AUSGEWOGEN' || val === 'SENSITIV';
}

function sanitizeProfile(raw: unknown, profile: LiveAnkerHostProfile): InducementProfilePrefs {
  const def = createDefaultProfilePrefs(profile);
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Record<string, unknown>;
  const rawLayers = (obj.layers && typeof obj.layers === 'object' ? obj.layers : {}) as Record<
    string,
    unknown
  >;

  return {
    enabled: typeof obj.enabled === 'boolean' ? obj.enabled : def.enabled,
    sensitivity: isValidSensitivity(obj.sensitivity) ? obj.sensitivity : def.sensitivity,
    layers: {
      smc: typeof rawLayers.smc === 'boolean' ? rawLayers.smc : def.layers.smc,
      wicks: typeof rawLayers.wicks === 'boolean' ? rawLayers.wicks : def.layers.wicks,
      rsiEma: typeof rawLayers.rsiEma === 'boolean' ? rawLayers.rsiEma : def.layers.rsiEma,
      patterns: typeof rawLayers.patterns === 'boolean' ? rawLayers.patterns : def.layers.patterns,
      fib: typeof rawLayers.fib === 'boolean' ? rawLayers.fib : def.layers.fib,
    },
  };
}

export function loadInducementPreferences(): InducementPreferencesMap {
  const defaults = createDefaultMap();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      TERMINAL: sanitizeProfile(parsed.TERMINAL, 'TERMINAL'),
      LIVESTREAM: sanitizeProfile(parsed.LIVESTREAM, 'LIVESTREAM'),
      BACKTEST: sanitizeProfile(parsed.BACKTEST, 'BACKTEST'),
    };
  } catch {
    return defaults;
  }
}

export function saveInducementProfilePrefs(
  profile: LiveAnkerHostProfile,
  prefs: InducementProfilePrefs
): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadInducementPreferences();
    current[profile] = prefs;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

export function toggleInducementLayer(
  prefs: InducementProfilePrefs,
  key: InducementLayerKey
): InducementProfilePrefs {
  return {
    ...prefs,
    layers: {
      ...prefs.layers,
      [key]: !prefs.layers[key],
    },
  };
}
