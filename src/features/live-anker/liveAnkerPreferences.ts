import {
  LIVE_ANKER_HORIZONS,
  LIVE_ANKER_VISIBLE_CANDLES,
  LiveAnkerHorizonMinutes,
  LiveAnkerHostProfile,
  LiveAnkerPreferencesV2,
  LiveAnkerSizeMode,
} from '../../shared/liveAnkerContracts';

const STORAGE_KEY_V2 = 'liveAnker:v2';

const DEFAULT_PREFERENCES: LiveAnkerPreferencesV2 = {
  version: 2,
  enabledByProfile: {
    TERMINAL: false,
    LIVESTREAM: false,
    BACKTEST: false,
  },
  horizon: 5,
  sizeMode: 'full',
  visibleCandles: LIVE_ANKER_VISIBLE_CANDLES,
  showFactorDetails: false,
  showHealthInspector: false,
};

function isValidHorizon(val: unknown): val is LiveAnkerHorizonMinutes {
  return typeof val === 'number' && (LIVE_ANKER_HORIZONS as readonly number[]).includes(val);
}

function isValidSizeMode(val: unknown): val is LiveAnkerSizeMode {
  return val === 'full' || val === 'mini';
}

function sanitizeVisibleCandles(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return LIVE_ANKER_VISIBLE_CANDLES;
  return Math.max(5, Math.min(240, Math.round(n)));
}

export function loadLiveAnkerPreferences(): LiveAnkerPreferencesV2 {
  if (typeof window === 'undefined') return { ...DEFAULT_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_V2);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREFERENCES };
    const ep = parsed.enabledByProfile && typeof parsed.enabledByProfile === 'object'
      ? parsed.enabledByProfile
      : {};
    return {
      version: 2,
      enabledByProfile: {
        TERMINAL: Boolean(ep.TERMINAL),
        LIVESTREAM: Boolean(ep.LIVESTREAM),
        BACKTEST: Boolean(ep.BACKTEST),
      },
      horizon: isValidHorizon(parsed.horizon) ? parsed.horizon : DEFAULT_PREFERENCES.horizon,
      sizeMode: isValidSizeMode(parsed.sizeMode) ? parsed.sizeMode : DEFAULT_PREFERENCES.sizeMode,
      visibleCandles: sanitizeVisibleCandles(parsed.visibleCandles),
      showFactorDetails: Boolean(parsed.showFactorDetails),
      showHealthInspector: Boolean(parsed.showHealthInspector),
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function saveLiveAnkerPreferences(next: LiveAnkerPreferencesV2): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function updateLiveAnkerProfileEnabled(
  profile: LiveAnkerHostProfile,
  enabled: boolean
): LiveAnkerPreferencesV2 {
  const cur = loadLiveAnkerPreferences();
  const next: LiveAnkerPreferencesV2 = {
    ...cur,
    enabledByProfile: {
      ...cur.enabledByProfile,
      [profile]: enabled,
    },
  };
  saveLiveAnkerPreferences(next);
  return next;
}
