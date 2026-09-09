/**
 * Kraken private REST clients (spot + futures).
 * Never logs key/secret material. Surfaces Invalid key / authenticationError clearly.
 */

import crypto from 'crypto';
import https from 'https';
import type { KrakenCredentialSet } from './krakenCredentials';

export interface PrivateApiResult<T = any> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  /** True when exchange rejected credentials */
  authFailure?: boolean;
}

/**
 * Always-increasing nonce for Kraken spot (and futures header).
 * Nanosecond-scale (Date.now()*1e6) stays above ms/µs counters used by kraken-cli
 * and other clients sharing the same key. Local monotonic bump prevents same-tick
 * reuse/regression (Math.random offsets previously caused EAPI:Invalid nonce).
 */
let lastNonce = 0n;
function nextNonce(): string {
  let n = BigInt(Date.now()) * 1_000_000n;
  if (n <= lastNonce) n = lastNonce + 1n;
  lastNonce = n;
  return n.toString();
}

function httpsJson(
  hostname: string,
  pathName: string,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body?: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname,
        path: pathName,
        method,
        headers: {
          ...headers,
          ...(body
            ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }
            : {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: raw }));
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function isSpotAuthFailure(errors: string[] | undefined, message?: string): boolean {
  const joined = [...(errors || []), message || ''].join(' ').toLowerCase();
  return (
    joined.includes('invalid key') ||
    joined.includes('invalid signature') ||
    joined.includes('permission denied') ||
    joined.includes('eapi:invalid') ||
    joined.includes('unauthorized')
  );
}

function isFuturesAuthFailure(payload: any, message?: string): boolean {
  const err =
    payload?.error ||
    payload?.message ||
    payload?.result ||
    message ||
    '';
  const s = String(err).toLowerCase();
  return (
    s.includes('authenticationerror') ||
    s.includes('authentication') ||
    s.includes('invalid') ||
    s.includes('unauthorized') ||
    payload?.error === 'authenticationError'
  );
}

/** Spot private API (api.kraken.com) */
export async function spotPrivateRequest(
  creds: KrakenCredentialSet,
  pathName: string,
  params: Record<string, string | number> = {}
): Promise<PrivateApiResult> {
  try {
    const nonce = nextNonce();
    const bodyObj: Record<string, string> = {
      nonce,
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    };
    const body = new URLSearchParams(bodyObj).toString();

    // API-Sign = HMAC-SHA512(path + SHA256(nonce + POST data), base64-decoded secret)
    const secret = Buffer.from(creds.apiSecret, 'base64');
    const hash = crypto.createHash('sha256').update(nonce + body).digest();
    const hmac = crypto
      .createHmac('sha512', secret)
      .update(Buffer.concat([Buffer.from(pathName), hash]))
      .digest('base64');

    const res = await httpsJson(
      'api.kraken.com',
      pathName,
      'POST',
      {
        'API-Key': creds.apiKey,
        'API-Sign': hmac,
        'User-Agent': 'OMEGA-NIO/1.0',
      },
      body
    );

    let parsed: any = {};
    try {
      parsed = JSON.parse(res.body);
    } catch {
      return { ok: false, status: res.status, error: 'Invalid JSON from Kraken spot API' };
    }

    const errors: string[] = Array.isArray(parsed.error) ? parsed.error : [];
    if (errors.length > 0) {
      const msg = errors.join('; ');
      return {
        ok: false,
        status: res.status,
        error: msg,
        authFailure: isSpotAuthFailure(errors, msg),
        data: parsed,
      };
    }

    return { ok: true, status: res.status, data: parsed.result };
  } catch (err: any) {
    return { ok: false, status: 0, error: err?.message || 'Spot private request failed' };
  }
}

/**
 * Futures private API (futures.kraken.com).
 * Official Authent: SHA256(postData + nonce + endpointPath) then HMAC-SHA512 with
 * base64-decoded secret. endpointPath is WITHOUT the `/derivatives` prefix
 * (e.g. `/api/v3/accounts`); HTTP still hits `/derivatives/api/v3/...`.
 */
export async function futuresPrivateRequest(
  creds: KrakenCredentialSet,
  pathName: string,
  postData: Record<string, string | number> = {},
  method: 'GET' | 'POST' = 'GET'
): Promise<PrivateApiResult> {
  try {
    const nonce = nextNonce();
    const post = new URLSearchParams(
      Object.fromEntries(Object.entries(postData).map(([k, v]) => [k, String(v)]))
    ).toString();

    // Strip accidental /derivatives prefix for signing; keep for HTTP.
    const signPath = pathName.startsWith('/derivatives')
      ? pathName.slice('/derivatives'.length) || '/'
      : pathName.startsWith('/')
        ? pathName
        : `/${pathName}`;
    const httpPath = signPath.startsWith('/derivatives')
      ? signPath
      : `/derivatives${signPath}`;

    // Authent = base64(HMAC-SHA512(SHA256(postData + nonce + endpointPath), b64decode(secret)))
    const hash = crypto.createHash('sha256').update(post + nonce + signPath).digest();
    let secretBuf: Buffer;
    try {
      secretBuf = Buffer.from(creds.apiSecret, 'base64');
    } catch {
      secretBuf = Buffer.from(creds.apiSecret);
    }
    const signature = crypto.createHmac('sha512', secretBuf).update(hash).digest('base64');

    const headers: Record<string, string> = {
      APIKey: creds.apiKey,
      Authent: signature,
      Nonce: nonce,
      'User-Agent': 'OMEGA-NIO/1.0',
    };

    const fullPath =
      method === 'GET' && post
        ? `${httpPath}?${post}`
        : httpPath;

    const res = await httpsJson(
      'futures.kraken.com',
      fullPath,
      method,
      headers,
      method === 'POST' ? post : undefined
    );

    let parsed: any = {};
    try {
      parsed = JSON.parse(res.body);
    } catch {
      return { ok: false, status: res.status, error: 'Invalid JSON from Kraken Futures API' };
    }

    const result = String(parsed.result || '').toLowerCase();
    const errName = parsed.error || parsed.msg || parsed.message;
    if (result === 'error' || errName) {
      const msg = typeof errName === 'string' ? errName : JSON.stringify(errName || parsed);
      return {
        ok: false,
        status: res.status,
        error: msg,
        authFailure: isFuturesAuthFailure(parsed, msg),
        data: parsed,
      };
    }

    return { ok: true, status: res.status, data: parsed };
  } catch (err: any) {
    return { ok: false, status: 0, error: err?.message || 'Futures private request failed' };
  }
}

export async function probeSpotAuth(creds: KrakenCredentialSet): Promise<PrivateApiResult> {
  return spotPrivateRequest(creds, '/0/private/Balance', {});
}

export async function probeFuturesAuth(creds: KrakenCredentialSet): Promise<PrivateApiResult> {
  return futuresPrivateRequest(creds, '/api/v3/accounts', {}, 'GET');
}

export async function spotAddOrder(
  creds: KrakenCredentialSet,
  params: Record<string, string | number>
): Promise<PrivateApiResult> {
  return spotPrivateRequest(creds, '/0/private/AddOrder', params);
}

export async function spotCancelOrder(
  creds: KrakenCredentialSet,
  txid: string
): Promise<PrivateApiResult> {
  return spotPrivateRequest(creds, '/0/private/CancelOrder', { txid });
}

/** Futures sendorder */
export async function futuresSendOrder(
  creds: KrakenCredentialSet,
  params: Record<string, string | number>
): Promise<PrivateApiResult> {
  return futuresPrivateRequest(creds, '/api/v3/sendorder', params, 'POST');
}

export async function futuresCancelOrder(
  creds: KrakenCredentialSet,
  orderId: string
): Promise<PrivateApiResult> {
  return futuresPrivateRequest(creds, '/api/v3/cancelorder', { order_id: orderId }, 'POST');
}
