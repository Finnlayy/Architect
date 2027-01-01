import crypto from 'node:crypto';
import type {
  PionexMarketType,
  PionexOpenOrder,
  PionexOrderSide,
  PionexOrderType,
  PionexPositionSide,
  PionexSymbolRules,
} from '../../../types/pionexExecution.ts';

/**
 * Dedicated Pionex TRADE REST client — strictly separated from PionexReadOnlyClient.
 * Uses ONLY PIONEX_TRADE_API_KEY and PIONEX_TRADE_API_SECRET.
 * NEVER exposes withdrawal or transfer endpoints.
 */

const PIONEX_BASE_URL = 'https://api.pionex.com';
const REQUEST_TIMEOUT_MS = 9000;
const SYMBOL_CACHE_TTL_MS = 5 * 60 * 1000;

const ALLOWED_TRADE_PATHS = new Set<string>([
  // Public symbol metadata
  '/api/v1/common/symbols',
  // Spot Trade API
  '/api/v1/trade/order',
  '/api/v1/trade/allOrders',
  '/api/v1/trade/openOrders',
  // Perpetual Futures Trade API
  '/uapi/v1/trade/order',
  '/uapi/v1/trade/openOrders',
]);

export type PionexTradeFetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface PionexTradeCredentials {
  apiKey: string;
  apiSecret: string;
}

export interface PionexTradeApiResponse<T> {
  ok: boolean;
  status: number;
  data?: T;
  errorCode?: 'NOT_CONFIGURED' | 'RATE_LIMITED' | 'AUTH_ERROR' | 'UPSTREAM_ERROR' | 'PARSE_ERROR';
  errorMessage?: string;
}

export function readPionexTradeCredentialsFromEnv(
  env: NodeJS.ProcessEnv = process.env
): PionexTradeCredentials | null {
  const apiKey = (env['PIONEX_TRADE_API_KEY'] || '').trim();
  const apiSecret = (env['PIONEX_TRADE_API_SECRET'] || '').trim();
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

/**
 * Builds an exact Pionex HMAC-SHA256 signed request per official Pionex Open API docs:
 *  1. Sort query params (incl. timestamp) ASCII-ascending without URL-encoding values.
 *  2. Canonical string = METHOD + path + '?' + sortedQuery + (rawBodyJson for POST/DELETE).
 *  3. HMAC-SHA256 hex digest -> PIONEX-SIGNATURE header.
 */
export function buildSignedPionexTradeRequest(params: {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  creds: PionexTradeCredentials;
  timestampMs?: number;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}): { url: string; headers: Record<string, string>; bodyJson?: string; canonicalPayload: string } {
  if (!ALLOWED_TRADE_PATHS.has(params.path)) {
    throw new Error(`Pionex Trade-Client blockiert nicht freigegebenen Pfad: ${params.path}`);
  }
  const ts = params.timestampMs ?? Date.now();
  const queryMap: Record<string, string> = {
    ...(params.query || {}),
    timestamp: String(ts),
  };
  const sortedQuery = Object.keys(queryMap)
    .sort()
    .map((k) => `${k}=${queryMap[k]}`)
    .join('&');
  const pathUrl = `${params.path}?${sortedQuery}`;
  const bodyJson =
    (params.method === 'POST' || params.method === 'DELETE') && params.body
      ? JSON.stringify(params.body)
      : undefined;
  const canonicalPayload = `${params.method}${pathUrl}${bodyJson || ''}`;
  const signature = crypto
    .createHmac('sha256', params.creds.apiSecret)
    .update(canonicalPayload)
    .digest('hex');

  return {
    url: `${PIONEX_BASE_URL}${pathUrl}`,
    headers: {
      'PIONEX-KEY': params.creds.apiKey,
      'PIONEX-SIGNATURE': signature,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    bodyJson,
    canonicalPayload,
  };
}

export class PionexTradeClient {
  private readonly fetchFn: PionexTradeFetchFn;
  private readonly envGetter: () => NodeJS.ProcessEnv;
  private readonly nowFn: () => number;
  private readonly symbolCache = new Map<string, { fetchedAt: number; rules: Map<string, PionexSymbolRules> }>();

  constructor(deps?: {
    fetchFn?: PionexTradeFetchFn;
    envGetter?: () => NodeJS.ProcessEnv;
    nowFn?: () => number;
  }) {
    this.fetchFn = deps?.fetchFn ?? ((url, init) => fetch(url, init));
    this.envGetter = deps?.envGetter ?? (() => process.env);
    this.nowFn = deps?.nowFn ?? (() => Date.now());
  }

  isConfigured(): boolean {
    return readPionexTradeCredentialsFromEnv(this.envGetter()) !== null;
  }

  async fetchSymbolRules(
    marketType: PionexMarketType,
    pionexSymbol: string
  ): Promise<PionexSymbolRules | null> {
    const key = marketType;
    const now = this.nowFn();
    const cached = this.symbolCache.get(key);
    if (cached && now - cached.fetchedAt < SYMBOL_CACHE_TTL_MS) {
      return cached.rules.get(pionexSymbol) ?? null;
    }

    try {
      const url = `${PIONEX_BASE_URL}/api/v1/common/symbols?type=${marketType}`;
      const res = await this.fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) return cached?.rules.get(pionexSymbol) ?? null;
      const json = (await res.json()) as {
        result?: boolean;
        data?: { symbols?: Array<Record<string, unknown>> };
      };
      const rows = Array.isArray(json?.data?.symbols) ? json.data.symbols : [];
      const rulesMap = new Map<string, PionexSymbolRules>();
      const fetchedAtUtc = new Date(now).toISOString();
      for (const r of rows) {
        const sym = String(r['symbol'] || '').trim().toUpperCase();
        if (!sym) continue;
        rulesMap.set(sym, {
          symbol: sym,
          marketType,
          baseCurrency: String(r['baseCurrency'] || sym.split('_')[0] || ''),
          quoteCurrency: String(r['quoteCurrency'] || 'USDT'),
          basePrecision: Math.max(0, Math.min(10, Number(r['basePrecision'] ?? 6) || 6)),
          quotePrecision: Math.max(0, Math.min(10, Number(r['quotePrecision'] ?? 2) || 2)),
          minTradeSize: String(r['minTradeSize'] ?? '0.0001'),
          minAmount: String(r['minAmount'] ?? '10'),
          maxTradeSize: r['maxTradeSize'] ? String(r['maxTradeSize']) : undefined,
          enable: r['enable'] !== false,
          fetchedAtUtc,
          source: 'PIONEX_COMMON_SYMBOLS',
        });
      }
      if (rulesMap.size > 0) {
        this.symbolCache.set(key, { fetchedAt: now, rules: rulesMap });
      }
      return rulesMap.get(pionexSymbol) ?? null;
    } catch {
      return cached?.rules.get(pionexSymbol) ?? null;
    }
  }

  private async signedRequest<T>(params: {
    method: 'GET' | 'POST' | 'DELETE';
    path: string;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  }): Promise<PionexTradeApiResponse<T>> {
    const creds = readPionexTradeCredentialsFromEnv(this.envGetter());
    if (!creds) {
      return {
        ok: false,
        status: 503,
        errorCode: 'NOT_CONFIGURED',
        errorMessage:
          'PIONEX_TRADE_API_KEY und PIONEX_TRADE_API_SECRET fehlen in Settings > Secrets.',
      };
    }

    const req = buildSignedPionexTradeRequest({
      method: params.method,
      path: params.path,
      creds,
      timestampMs: this.nowFn(),
      query: params.query,
      body: params.body,
    });

    try {
      const res = await this.fetchFn(req.url, {
        method: params.method,
        headers: req.headers,
        body: req.bodyJson,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.status === 429) {
        return {
          ok: false,
          status: 429,
          errorCode: 'RATE_LIMITED',
          errorMessage: 'Pionex API Rate-Limit erreicht (HTTP 429). Bitte kurz warten.',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          status: res.status,
          errorCode: 'AUTH_ERROR',
          errorMessage: String(
            json?.['message'] || 'Pionex Trade-API-Authentifizierung abgelehnt (Key/Rechte/IP prüfen).'
          ),
        };
      }
      if (!json) {
        return {
          ok: false,
          status: res.status || 502,
          errorCode: 'PARSE_ERROR',
          errorMessage: 'Ungültige JSON-Antwort von Pionex.',
        };
      }
      if (!res.ok || json['result'] === false) {
        return {
          ok: false,
          status: res.ok ? 400 : res.status,
          errorCode: 'UPSTREAM_ERROR',
          errorMessage: String(
            json['message'] || json['code'] || `Pionex Fehler (HTTP ${res.status})`
          ),
        };
      }

      return {
        ok: true,
        status: res.status,
        data: (json['data'] ?? json) as T,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        status: 504,
        errorCode: 'UPSTREAM_ERROR',
        errorMessage:
          err instanceof Error ? err.message : 'Verbindung zur Pionex Trade-API fehlgeschlagen.',
      };
    }
  }

  async placeOrder(
    marketType: PionexMarketType,
    body: Record<string, unknown>
  ): Promise<PionexTradeApiResponse<{ orderId: string; clientOrderId?: string }>> {
    const path = marketType === 'PERP' ? '/uapi/v1/trade/order' : '/api/v1/trade/order';
    const res = await this.signedRequest<Record<string, unknown>>({
      method: 'POST',
      path,
      body,
    });
    if (!res.ok) return res as PionexTradeApiResponse<{ orderId: string; clientOrderId?: string }>;
    const raw = res.data || {};
    const orderId = String(raw['orderId'] ?? raw['order_id'] ?? '');
    const clientOrderId = raw['clientOrderId'] ? String(raw['clientOrderId']) : undefined;
    return { ok: true, status: res.status, data: { orderId, clientOrderId } };
  }

  async cancelOrder(
    marketType: PionexMarketType,
    symbol: string,
    orderId: string
  ): Promise<PionexTradeApiResponse<{ canceled: boolean }>> {
    const path = marketType === 'PERP' ? '/uapi/v1/trade/order' : '/api/v1/trade/order';
    const res = await this.signedRequest<Record<string, unknown>>({
      method: 'DELETE',
      path,
      body: { symbol, orderId },
    });
    if (!res.ok) return res as PionexTradeApiResponse<{ canceled: boolean }>;
    return { ok: true, status: res.status, data: { canceled: true } };
  }

  async cancelAllSpotOrders(symbol: string): Promise<PionexTradeApiResponse<{ canceled: boolean }>> {
    const res = await this.signedRequest<Record<string, unknown>>({
      method: 'DELETE',
      path: '/api/v1/trade/allOrders',
      body: { symbol },
    });
    if (!res.ok) return res as PionexTradeApiResponse<{ canceled: boolean }>;
    return { ok: true, status: res.status, data: { canceled: true } };
  }

  async listOpenOrders(
    marketType: PionexMarketType,
    symbol?: string
  ): Promise<PionexTradeApiResponse<PionexOpenOrder[]>> {
    const path = marketType === 'PERP' ? '/uapi/v1/trade/openOrders' : '/api/v1/trade/openOrders';
    const query: Record<string, string> = {};
    if (symbol) query['symbol'] = symbol;
    const res = await this.signedRequest<{ orders?: Array<Record<string, unknown>> }>({
      method: 'GET',
      path,
      query,
    });
    if (!res.ok) return res as PionexTradeApiResponse<PionexOpenOrder[]>;

    const rows = Array.isArray(res.data?.orders)
      ? res.data.orders
      : Array.isArray(res.data)
        ? (res.data as Array<Record<string, unknown>>)
        : [];
    const mapped: PionexOpenOrder[] = rows.map((row) => ({
      orderId: String(row['orderId'] ?? ''),
      clientOrderId: row['clientOrderId'] ? String(row['clientOrderId']) : null,
      symbol: String(row['symbol'] || symbol || ''),
      marketType,
      side: String(row['side'] || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : ('BUY' as PionexOrderSide),
      type: String(row['type'] || 'LIMIT').toUpperCase() === 'MARKET' ? 'MARKET' : ('LIMIT' as PionexOrderType),
      price: String(row['price'] ?? '0'),
      size: String(row['size'] ?? '0'),
      filledSize: String(row['filledSize'] ?? '0'),
      status: String(row['status'] || 'OPEN'),
      positionSide: row['positionSide']
        ? (String(row['positionSide']).toUpperCase() as PionexPositionSide)
        : undefined,
      reduceOnly: typeof row['reduceOnly'] === 'boolean' ? row['reduceOnly'] : undefined,
      createTimeMs: Number(row['createTime'] ?? this.nowFn()) || this.nowFn(),
    }));
    return { ok: true, status: res.status, data: mapped };
  }
}
