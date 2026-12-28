import {
  CtraderEnvironment,
  CtraderExecutionMode,
  CtraderPropStatusPayload,
  PropFirmPersistentState,
  PropFirmPreset,
  PropFirmStrategySnapshot,
  StrategyDefinition,
  TimeframeId,
  VerifiedPropFirmSetup,
} from '../types/terminal';

const LOCAL_SETUPS_FALLBACK_KEY = 'omega_prop_firm_verified_setups_v1';

function saveLocalSetupsMirror(setups: VerifiedPropFirmSetup[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_SETUPS_FALLBACK_KEY, JSON.stringify(setups.slice(0, 100)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalSetupsMirror(): VerifiedPropFirmSetup[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_SETUPS_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VerifiedPropFirmSetup[]) : [];
  } catch {
    return [];
  }
}

/** null when the server can't be reached, which must not look like "no challenges". */
export async function fetchPropFirmState(): Promise<PropFirmPersistentState | null> {
  try {
    const resp = await fetch('/api/prop-firm/state');
    const data = await resp.json();
    if (!resp.ok || !data?.success || !data?.state) {
      throw new Error(data?.error || 'Prop-Firm Status konnte nicht geladen werden.');
    }
    const rawState = data.state as PropFirmPersistentState;
    const liveSessions = Array.isArray(rawState.liveSessions)
      ? rawState.liveSessions
      : rawState.activeLive
        ? [rawState.activeLive]
        : [];
    const normalized: PropFirmPersistentState = {
      ...rawState,
      liveSessions,
      activeLive: liveSessions[0] || null,
      maxConcurrentLiveSessions: rawState.maxConcurrentLiveSessions || 10,
    };
    if (normalized.setups.length > 0) {
      saveLocalSetupsMirror(normalized.setups);
    } else {
      const local = loadLocalSetupsMirror();
      if (local.length > 0) {
        return { ...normalized, setups: local };
      }
    }
    return normalized;
  } catch {
    return null;
  }
}

export async function persistVerifiedPropFirmSetup(
  setup: VerifiedPropFirmSetup
): Promise<VerifiedPropFirmSetup[]> {
  const localCurrent = loadLocalSetupsMirror();
  const nextLocal = [setup, ...localCurrent.filter((s) => s.id !== setup.id)].slice(0, 100);
  saveLocalSetupsMirror(nextLocal);

  try {
    const resp = await fetch('/api/prop-firm/setups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setup }),
    });
    const data = await resp.json();
    if (!resp.ok || !data?.success || !Array.isArray(data?.setups)) {
      throw new Error(data?.error || 'Setup konnte nicht am Server gespeichert werden.');
    }
    saveLocalSetupsMirror(data.setups as VerifiedPropFirmSetup[]);
    return data.setups as VerifiedPropFirmSetup[];
  } catch {
    return nextLocal;
  }
}

export async function removeVerifiedPropFirmSetup(id: string): Promise<VerifiedPropFirmSetup[]> {
  const localFiltered = loadLocalSetupsMirror().filter((s) => s.id !== id);
  saveLocalSetupsMirror(localFiltered);

  try {
    const resp = await fetch(`/api/prop-firm/setups/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await resp.json();
    if (!resp.ok || !data?.success || !Array.isArray(data?.setups)) {
      throw new Error(data?.error || 'Setup konnte nicht gelöscht werden.');
    }
    saveLocalSetupsMirror(data.setups as VerifiedPropFirmSetup[]);
    return data.setups as VerifiedPropFirmSetup[];
  } catch {
    return localFiltered;
  }
}

export async function startLivePaperChallengeApi(params: {
  preset: PropFirmPreset;
  strategy: Partial<PropFirmStrategySnapshot>;
  /** The strategy that trades. The server keeps its own copy. */
  bot: StrategyDefinition;
  setupId?: string;
  setupLabel?: string;
  autoTradeEnabled?: boolean;
}): Promise<{ state: PropFirmPersistentState; sessionId: string }> {
  const resp = await fetch('/api/prop-firm/live/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.state) {
    throw new Error(data?.error || 'Live-Paper-Challenge konnte nicht gestartet werden.');
  }
  return {
    state: data.state as PropFirmPersistentState,
    sessionId: String(data.sessionId || data.state?.liveSessions?.[0]?.id || ''),
  };
}

export type ChallengeControl =
  | 'PAUSE' | 'RESUME' | 'RESET' | 'TOGGLE_AUTO' | 'REMOVE'
  | 'DETACH_BOT' | 'ATTACH_BOT' | 'ABANDON';

export async function controlLivePaperChallengeApi(
  action: ChallengeControl,
  sessionId?: string,
  bot?: StrategyDefinition
): Promise<PropFirmPersistentState> {
  const resp = await fetch('/api/prop-firm/live/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, sessionId, bot }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.state) {
    throw new Error(data?.error || 'Live-Paper Aktion fehlgeschlagen.');
  }
  return data.state as PropFirmPersistentState;
}

export async function openManualLivePaperOrderApi(params: {
  sessionId?: string;
  side: 'LONG' | 'SHORT';
  riskPct?: number;
  tpRMultiple?: number;
  /** One per click, so that a double click opens one position. */
  requestId: string;
}): Promise<PropFirmPersistentState> {
  const resp = await fetch('/api/prop-firm/live/order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.state) {
    throw new Error(data?.error || 'Live-Paper Order fehlgeschlagen.');
  }
  return data.state as PropFirmPersistentState;
}

export async function closeLivePaperPositionApi(
  positionId: string,
  sessionId?: string
): Promise<PropFirmPersistentState> {
  const resp = await fetch('/api/prop-firm/live/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ positionId, sessionId }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.state) {
    throw new Error(data?.error || 'Position konnte nicht geschlossen werden.');
  }
  return data.state as PropFirmPersistentState;
}

export async function tickLivePaperChallengeApi(
  sessionId?: string
): Promise<PropFirmPersistentState> {
  const resp = await fetch('/api/prop-firm/live/tick', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sessionId ? { sessionId } : {}),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.state) {
    throw new Error(data?.error || 'Live-OHLC Tick fehlgeschlagen.');
  }
  return data.state as PropFirmPersistentState;
}

// ============================================================================
// SPOTWARE cTRADER OPEN API v2.0 & DEDICATED CHALLENGE METRICS CLIENT
// ============================================================================

export async function fetchCtraderPropStatusApi(): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/status', { credentials: 'include' });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Prop-Status konnte nicht geladen werden.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function getCtraderAuthUrlApi(
  env: CtraderEnvironment
): Promise<{ authUrl: string; redirectUri: string }> {
  const resp = await fetch(`/api/ctrader/auth/url?env=${encodeURIComponent(env)}`, {
    credentials: 'include',
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.authUrl) {
    throw new Error(data?.error || 'cTrader OAuth URL konnte nicht erzeugt werden.');
  }
  return { authUrl: String(data.authUrl), redirectUri: String(data.redirectUri || '') };
}

export async function logoutCtraderApi(): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Abmeldung fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function setCtraderEnvApi(
  environment: CtraderEnvironment
): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/environment', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ environment }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Umgebungswechsel fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function selectCtraderAccountApi(
  accountId: string
): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/select-account', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Kontoauswahl fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function bindCtraderChallengeApi(params: {
  preset: PropFirmPreset;
  strategy: Partial<PropFirmStrategySnapshot>;
  strategyId?: string;
  symbol?: string;
  timeframe?: TimeframeId;
  riskPerTradePct?: number;
  maxConcurrentPositions?: number;
  safetyDailyStopPct?: number;
  safetyMaxDdStopPct?: number;
  phase?: 1 | 2 | 3;
}): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/bind', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Strategie-Bindung fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function toggleCtraderArmApi(
  executionMode: CtraderExecutionMode
): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/arm', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ executionMode }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Arm-Umschaltung fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function syncCtraderChallengeApi(): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/sync', {
    method: 'POST',
    credentials: 'include',
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Sync fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function placeManualCtraderOrderApi(params: {
  side: 'LONG' | 'SHORT';
  riskPct?: number;
}): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/order', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'cTrader Order fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function closeCtraderPositionApi(
  positionId: string
): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/close', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ positionId }),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'Position schließen fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}

export async function flattenAllCtraderApi(): Promise<CtraderPropStatusPayload> {
  const resp = await fetch('/api/ctrader/prop/flatten-all', {
    method: 'POST',
    credentials: 'include',
  });
  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.status) {
    throw new Error(data?.error || 'Notfall-Glattstellung fehlgeschlagen.');
  }
  return data.status as CtraderPropStatusPayload;
}
