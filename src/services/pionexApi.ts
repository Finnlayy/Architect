import { auth } from './firebase';

export class PionexApiError extends Error {
  constructor(message: string, public code: string, public status = 0) { super(message); }
}
export async function tradingAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new PionexApiError('Sign in to access private trading.', 'SIGN_IN_REQUIRED', 401);
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}
export async function pionexRequest<T>(path: string, body?: unknown): Promise<T> {
  const headers = await tradingAuthHeaders();
  let response: Response;
  try {
    response = await fetch(`/api/pionex${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store', signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new PionexApiError('Response unavailable. Refresh order history before attempting a new order.', 'NETWORK_UNCERTAIN');
  }
  let result: { ok?: boolean; data?: T; error?: { code?: string; message?: string } };
  try { result = await response.json(); }
  catch { throw new PionexApiError('Trading API returned an unreadable response. Check the backend connection.', 'NETWORK_UNCERTAIN'); }
  if (!response.ok || result.ok !== true) throw new PionexApiError(
    result.error?.message || 'Trading operation was rejected.', result.error?.code || 'REQUEST_FAILED', response.status);
  return result.data as T;
}
