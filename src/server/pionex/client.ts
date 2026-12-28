import { createHmac } from 'node:crypto';
import JSONbigFactory from 'json-bigint';
import type { PionexCredentials } from './credentials';
import { PionexError, ensure } from './contracts';
import { acquirePionexBudget, pausePionexRequests } from './budget';

const JSONbig = JSONbigFactory({ storeAsString: true, strict: true, protoAction: 'error', constructorAction: 'error' });
type Method = 'GET' | 'POST' | 'DELETE';
interface ClientOptions {
  now?: () => number;
  budget?: (weight: number) => Promise<void>;
  fetch?: (url: string, options: RequestInit) => Promise<Response>;
}
export class PionexClient {
  constructor(private credentials: PionexCredentials | null, private options: ClientOptions = {}) {}
  get configured(): boolean { return !!this.credentials; }
  async request(
    method: Method, path: string, query: Record<string, string> = {}, body?: object,
    beforeDispatch?: () => void,
  ): Promise<any> {
    ensure(/^\/api\/v1\/[a-zA-Z/]+$/.test(path), 'INVALID_PATH', 'Unsupported Pionex endpoint');
    const isPrivate = !path.startsWith('/api/v1/market/') && path !== '/api/v1/common/symbols';
    if (isPrivate) ensure(this.credentials, 'CREDENTIALS_MISSING', 'Pionex credentials are not configured.', 503);
    const weight = /symbols|openOrders|allOrders|fills/.test(path) ? 5 : 1;
    await (this.options.budget || acquirePionexBudget)(weight);
    beforeDispatch?.();
    const values = { ...query, ...(isPrivate ? { timestamp: String((this.options.now || Date.now)()) } : {}) };
    const canonical = Object.keys(values).sort().map((key) => `${key}=${values[key]}`).join('&');
    const route = path + (canonical ? `?${canonical}` : '');
    const text = body ? JSONbig.stringify(body) : '';
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (isPrivate && this.credentials) {
      headers['PIONEX-KEY'] = this.credentials.key;
      headers['PIONEX-SIGNATURE'] = createHmac('sha256', this.credentials.secret)
        .update(method + route + text).digest('hex');
    }
    let response: Response;
    try {
      response = await (this.options.fetch || fetch)('https://api.pionex.com' + route, {
        method, headers, ...(text ? { body: text } : {}), signal: AbortSignal.timeout(4500), redirect: 'error',
      });
    } catch {
      throw new PionexError('UPSTREAM_UNCERTAIN', 'Pionex response unavailable; any dispatched write must be reconciled.', 502);
    }
    if (response.status === 429) {
      pausePionexRequests();
      throw new PionexError('UPSTREAM_RATE_LIMIT', 'Pionex rate limit reached; requests paused for at least 60 seconds.', 429);
    }
    let result: any;
    try { result = JSONbig.parse(await response.text()); }
    catch { throw new PionexError('UPSTREAM_UNCERTAIN', 'Pionex returned an unreadable response; reconcile writes.', 502); }
    if (!response.ok || result?.result !== true) {
      const code = typeof result?.code === 'string' && /^[A-Z0-9_ ]{1,80}$/.test(result.code)
        ? result.code : 'UPSTREAM_UNCERTAIN';
      // Never reflect upstream messages or request metadata.
      throw new PionexError(code, `Pionex request failed (${code}). Check permissions, funds, and connection status.`, 502);
    }
    return result.data ?? {};
  }
}
