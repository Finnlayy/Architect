import type {
  PionexExecutionSafetyMode,
  PionexExecutionStatus,
  PionexMarketType,
  PionexOpenOrder,
  PionexOrderIntent,
  PionexOrderResult,
  PionexStrategyAutoMode,
} from '../../types/pionexExecution';
import type { OwnerAuthSessionInfo } from '../../types/pionexWallet';

function buildHeaders(token: string | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || data?.result?.message || `HTTP ${res.status}`);
  }
  return data as T;
}

export async function fetchPionexOwnerAuthStatus(token: string | null): Promise<OwnerAuthSessionInfo> {
  const res = await fetch('/api/pionex-wallet/auth/status', {
    headers: buildHeaders(token),
    cache: 'no-store',
  });
  const data = await parseApiJson<{ success: boolean; session: OwnerAuthSessionInfo }>(res);
  return data.session;
}

export async function claimPionexOwner(
  ownerId: string,
  passcode: string
): Promise<{ token: string; ownerId: string; expiresAtUtc: string }> {
  const res = await fetch('/api/pionex-wallet/auth/claim', {
    method: 'POST',
    headers: buildHeaders(null),
    body: JSON.stringify({ ownerId, passcode }),
  });
  return parseApiJson(res);
}

export async function loginPionexOwner(
  ownerId: string,
  passcode: string
): Promise<{ token: string; ownerId: string; expiresAtUtc: string }> {
  const res = await fetch('/api/pionex-wallet/auth/login', {
    method: 'POST',
    headers: buildHeaders(null),
    body: JSON.stringify({ ownerId, passcode }),
  });
  return parseApiJson(res);
}

export async function logoutPionexOwner(token: string | null): Promise<void> {
  await fetch('/api/pionex-wallet/auth/logout', {
    method: 'POST',
    headers: buildHeaders(token),
  }).catch(() => {});
}

export async function fetchPionexExecutionStatus(
  token: string | null
): Promise<PionexExecutionStatus> {
  const res = await fetch('/api/pionex-execution/status', {
    headers: buildHeaders(token),
    cache: 'no-store',
  });
  const data = await parseApiJson<{ success: boolean; status: PionexExecutionStatus }>(res);
  return data.status;
}

export async function setPionexArmMode(
  token: string,
  payload: { mode: PionexExecutionSafetyMode; maxOrderNotionalUsd?: number; ttlMinutes?: number }
): Promise<PionexExecutionStatus> {
  const res = await fetch('/api/pionex-execution/arm', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ success: boolean; status: PionexExecutionStatus }>(res);
  return data.status;
}

export async function configurePionexStrategyAutoArm(
  token: string,
  payload: {
    enabled: boolean;
    mode?: PionexStrategyAutoMode;
    strategyId?: string;
    strategyName?: string;
    symbol?: string;
    marketType?: PionexMarketType;
    orderNotionalUsd?: number;
    maxOrdersPerHour?: number;
    cooldownSec?: number;
    acknowledgeAutonomousRisk?: boolean;
  }
): Promise<PionexExecutionStatus> {
  const res = await fetch('/api/pionex-execution/strategy-arm', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ success: boolean; status: PionexExecutionStatus }>(res);
  return data.status;
}

export async function previewPionexOrder(
  token: string | null,
  intent: PionexOrderIntent,
  referencePrice?: number | null
): Promise<PionexOrderResult> {
  const res = await fetch('/api/pionex-execution/preview', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ intent, referencePrice }),
  });
  const data = await parseApiJson<{ success: boolean; result: PionexOrderResult }>(res);
  return data.result;
}

export async function submitPionexLiveOrder(
  token: string,
  intent: PionexOrderIntent,
  referencePrice?: number | null
): Promise<{ result: PionexOrderResult; status: PionexExecutionStatus }> {
  const res = await fetch('/api/pionex-execution/order', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ intent, referencePrice }),
  });
  const data = await res.json().catch(() => ({}));
  if (data?.result) {
    return { result: data.result as PionexOrderResult, status: data.status as PionexExecutionStatus };
  }
  throw new Error(data?.error || `HTTP ${res.status}`);
}

export async function fetchPionexOpenOrders(
  token: string,
  symbol?: string
): Promise<{ orders: PionexOpenOrder[]; warnings: string[] }> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : '';
  const res = await fetch(`/api/pionex-execution/open-orders${qs}`, {
    headers: buildHeaders(token),
    cache: 'no-store',
  });
  return parseApiJson(res);
}

export async function cancelPionexOrder(
  token: string,
  marketType: PionexMarketType,
  symbol: string,
  orderId: string
): Promise<{ ok: boolean; message: string; status: PionexExecutionStatus }> {
  const res = await fetch('/api/pionex-execution/cancel', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ marketType, symbol, orderId }),
  });
  return parseApiJson(res);
}

export async function cancelAllPionexOrders(
  token: string,
  payload: { symbol?: string; disarm?: boolean; source?: 'TERMINAL_PANEL' | 'KILL_SWITCH' }
): Promise<{ canceledCount: number; errors: string[]; status: PionexExecutionStatus }> {
  const res = await fetch('/api/pionex-execution/cancel-all', {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify(payload),
  });
  return parseApiJson(res);
}
