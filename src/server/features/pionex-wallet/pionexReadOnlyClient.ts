import crypto from 'node:crypto';
import { normalizeDecimalString, tryParseDecimal } from './decimalMath';

/**
 * Strictly READ-ONLY Pionex REST client.
 * Allowed endpoints ONLY:
 *   - GET /api/v1/wallet/balancesFull
 *   - GET /api/v1/account/balances
 * NEVER exposes order placement, cancellation, quote, transfer, or withdrawal methods.
 */

const PIONEX_ALLOWED_BASE_URL = 'https://api.pionex.com';
const ALLOWED_READONLY_PATHS = new Set<string>([
  '/api/v1/wallet/balancesFull',
  '/api/v1/account/balances',
]);
const REQUEST_TIMEOUT_MS = 8000;

export type PionexFetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface PionexCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface PionexBalancesFullRaw {
  grandTotalUsdt: string;
  grandTotalBtc: string | null;
  groups: Array<{
    groupKey: string;
    label: string;
    totalUsdt: string;
    totalBtc: string | null;
    isKnownGroup: boolean;
  }>;
}

export interface PionexSpotBalanceRaw {
  coin: string;
  free: string;
  frozen: string;
}

export interface PionexCallResult<T> {
  ok: boolean;
  data?: T;
  errorCode?: 'NOT_CONFIGURED' | 'RATE_LIMITED' | 'AUTH_ERROR' | 'UPSTREAM_ERROR' | 'PARSE_ERROR';
  errorMessage?: string;
  retryAfterMs?: number;
}

const KNOWN_GROUP_LABELS: Record<string, string> = {
  spot: 'Spot',
  spotBalance: 'Spot',
  future: 'Futures',
  futures: 'Futures',
  perpetual: 'Perpetual Futures',
  bot: 'Trading Bots',
  bots: 'Trading Bots',
  earn: 'Earn / Staking',
  staking: 'Staking',
  structured: 'Structured Products',
  dual: 'Dual Investment',
  funding: 'Funding',
  margin: 'Margin',
};

export function readPionexCredentialsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): PionexCredentials | null {
  const apiKey = (env.PIONEX_API_KEY || '').trim();
  const apiSecret = (env.PIONEX_API_SECRET || '').trim();
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

export function buildSignedReadOnlyGetRequest(
  path: string,
  creds: PionexCredentials,
  timestampMs: number = Date.now(),
  extraQuery: Record<string, string> = {}
): { url: string; headers: Record<string, string> } {
  if (!ALLOWED_READONLY_PATHS.has(path)) {
    throw new Error(`Read-Only Pionex-Client blockiert nicht freigegebenen Pfad: ${path}`);
  }
  const params: Record<string, string> = {
    ...extraQuery,
    timestamp: String(timestampMs),
  };
  const sortedQuery = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  const pathUrl = `${path}?${sortedQuery}`;
  const payload = `GET${pathUrl}`;
  const signature = crypto
    .createHmac('sha256', creds.apiSecret)
    .update(payload)
    .digest('hex');

  return {
    url: `${PIONEX_ALLOWED_BASE_URL}${pathUrl}`,
    headers: {
      'PIONEX-KEY': creds.apiKey,
      'PIONEX-SIGNATURE': signature,
      'Content-Type': 'application/json',
    },
  };
}

export class PionexReadOnlyClient {
  private readonly fetchFn: PionexFetchFn;
  private readonly envGetter: () => NodeJS.ProcessEnv;
  private readonly nowFn: () => number;

  constructor(deps?: {
    fetchFn?: PionexFetchFn;
    envGetter?: () => NodeJS.ProcessEnv;
    nowFn?: () => number;
  }) {
    this.fetchFn = deps?.fetchFn ?? ((url, init) => fetch(url, init));
    this.envGetter = deps?.envGetter ?? (() => process.env);
    this.nowFn = deps?.nowFn ?? (() => Date.now());
  }

  isConfigured(): boolean {
    return readPionexCredentialsFromEnv(this.envGetter()) !== null;
  }

  private async executeSignedGet(path: string): Promise<PionexCallResult<any>> {
    const creds = readPionexCredentialsFromEnv(this.envGetter());
    if (!creds) {
      return {
        ok: false,
        errorCode: 'NOT_CONFIGURED',
        errorMessage: 'PIONEX_API_KEY und PIONEX_API_SECRET sind nicht auf dem Server konfiguriert.',
      };
    }

    const { url, headers } = buildSignedReadOnlyGetRequest(path, creds, this.nowFn());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        return {
          ok: false,
          errorCode: 'UPSTREAM_ERROR',
          errorMessage: `Unerwartete Weiterleitung von Pionex (HTTP ${response.status}).`,
        };
      }

      if (response.status === 429) {
        const retryHeader = response.headers.get('retry-after');
        const retrySec = retryHeader ? Number.parseFloat(retryHeader) : NaN;
        const retryAfterMs =
          Number.isFinite(retrySec) && retrySec > 0 ? Math.min(120_000, retrySec * 1000) : 30_000;
        return {
          ok: false,
          errorCode: 'RATE_LIMITED',
          errorMessage: 'Pionex Rate-Limit erreicht (HTTP 429). Abruf wird gedrosselt.',
          retryAfterMs,
        };
      }

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          errorCode: 'AUTH_ERROR',
          errorMessage: `Pionex API-Berechtigung abgelehnt (HTTP ${response.status}). Bitte Read-Only API-Key prüfen.`,
        };
      }

      const json = (await response.json().catch(() => null)) as any;
      if (!response.ok || !json || json.result === false) {
        const codeStr = json?.code ? ` (${String(json.code)})` : '';
        return {
          ok: false,
          errorCode: response.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
          errorMessage: `Pionex API-Fehler${codeStr}: ${String(json?.message || `HTTP ${response.status}`)}`,
        };
      }

      return { ok: true, data: json.data ?? json };
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? 'Zeitüberschreitung beim Abruf der Pionex Read-Only API.'
          : 'Netzwerkfehler beim Abruf der Pionex Read-Only API.';
      return {
        ok: false,
        errorCode: 'UPSTREAM_ERROR',
        errorMessage: msg,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchBalancesFull(): Promise<PionexCallResult<PionexBalancesFullRaw>> {
    const res = await this.executeSignedGet('/api/v1/wallet/balancesFull');
    if (!res.ok) return res;
    try {
      const parsed = parseBalancesFullPayload(res.data);
      return { ok: true, data: parsed };
    } catch (err: any) {
      return {
        ok: false,
        errorCode: 'PARSE_ERROR',
        errorMessage: err?.message || 'Antwort von /api/v1/wallet/balancesFull konnte nicht geparst werden.',
      };
    }
  }

  async fetchSpotBalances(): Promise<PionexCallResult<PionexSpotBalanceRaw[]>> {
    const res = await this.executeSignedGet('/api/v1/account/balances');
    if (!res.ok) return res;
    try {
      const parsed = parseSpotBalancesPayload(res.data);
      return { ok: true, data: parsed };
    } catch (err: any) {
      return {
        ok: false,
        errorCode: 'PARSE_ERROR',
        errorMessage: err?.message || 'Antwort von /api/v1/account/balances konnte nicht geparst werden.',
      };
    }
  }
}

export function parseBalancesFullPayload(data: any): PionexBalancesFullRaw {
  if (!data || typeof data !== 'object') {
    throw new Error('Leere Antwort für Gesamtvermögen.');
  }

  const totalObj = data.total ?? data.grandTotal ?? data.summary ?? data;
  const rawUsdt =
    totalObj.totalUsdt ??
    totalObj.usdt ??
    totalObj.totalUSDT ??
    totalObj.USDT ??
    data.totalUsdt ??
    data.grandTotalUsdt;
  const rawBtc =
    totalObj.totalBtc ??
    totalObj.btc ??
    totalObj.totalBTC ??
    totalObj.BTC ??
    data.totalBtc ??
    data.grandTotalBtc ??
    null;

  if (rawUsdt === undefined || rawUsdt === null || !tryParseDecimal(rawUsdt)) {
    throw new Error('Offizielles Gesamtvermögen in USDT fehlt in balancesFull.');
  }
  const grandTotalUsdt = normalizeDecimalString(rawUsdt);
  const grandTotalBtc =
    rawBtc !== null && rawBtc !== undefined && tryParseDecimal(rawBtc)
      ? normalizeDecimalString(rawBtc)
      : null;

  const groups: PionexBalancesFullRaw['groups'] = [];
  const rawGroups = Array.isArray(data.groups)
    ? data.groups
    : Array.isArray(data.accounts)
      ? data.accounts
      : Array.isArray(data.balances)
        ? data.balances
        : null;

  if (rawGroups) {
    for (const item of rawGroups) {
      if (!item || typeof item !== 'object') continue;
      const key = String(item.group ?? item.accountType ?? item.type ?? item.name ?? '').trim();
      const usdtVal = item.totalUsdt ?? item.usdt ?? item.totalUSDT ?? item.valueUsdt;
      if (!key || usdtVal === undefined || usdtVal === null || !tryParseDecimal(usdtVal)) continue;
      const btcVal = item.totalBtc ?? item.btc ?? item.totalBTC ?? null;
      const lower = key.toLowerCase();
      const known = KNOWN_GROUP_LABELS[lower];
      groups.push({
        groupKey: key,
        label: known ?? key,
        totalUsdt: normalizeDecimalString(usdtVal),
        totalBtc:
          btcVal !== null && btcVal !== undefined && tryParseDecimal(btcVal)
            ? normalizeDecimalString(btcVal)
            : null,
        isKnownGroup: Boolean(known),
      });
    }
  } else {
    // Support keyed object format (e.g. { spot: { usdt: ... }, unknownBucket: { usdt: ... } })
    const reserved = new Set([
      'total',
      'grandTotal',
      'summary',
      'totalUsdt',
      'totalUSDT',
      'totalBtc',
      'totalBTC',
      'grandTotalUsdt',
      'grandTotalBtc',
      'usdt',
      'btc',
      'USDT',
      'BTC',
    ]);
    for (const [key, val] of Object.entries(data)) {
      if (reserved.has(key) || !val || typeof val !== 'object') continue;
      const obj = val as Record<string, any>;
      const usdtVal = obj.totalUsdt ?? obj.usdt ?? obj.totalUSDT ?? obj.valueUsdt;
      if (usdtVal === undefined || usdtVal === null || !tryParseDecimal(usdtVal)) continue;
      const btcVal = obj.totalBtc ?? obj.btc ?? obj.totalBTC ?? null;
      const lower = key.toLowerCase();
      const known = KNOWN_GROUP_LABELS[lower];
      groups.push({
        groupKey: key,
        label: known ?? key,
        totalUsdt: normalizeDecimalString(usdtVal),
        totalBtc:
          btcVal !== null && btcVal !== undefined && tryParseDecimal(btcVal)
            ? normalizeDecimalString(btcVal)
            : null,
        isKnownGroup: Boolean(known),
      });
    }
  }

  return { grandTotalUsdt, grandTotalBtc, groups };
}

export function parseSpotBalancesPayload(data: any): PionexSpotBalanceRaw[] {
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.balances)
      ? data.balances
      : null;
  if (!list) {
    throw new Error('Spot-Bestandsliste fehlt in /api/v1/account/balances.');
  }
  const result: PionexSpotBalanceRaw[] = [];
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const coin = String(row.coin ?? row.asset ?? '').trim().toUpperCase();
    if (!coin) continue;
    const freeRaw = row.free ?? row.available ?? '0';
    const frozenRaw = row.frozen ?? row.locked ?? '0';
    if (!tryParseDecimal(freeRaw) || !tryParseDecimal(frozenRaw)) continue;
    result.push({
      coin,
      free: normalizeDecimalString(freeRaw),
      frozen: normalizeDecimalString(frozenRaw),
    });
  }
  return result;
}
