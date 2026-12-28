import type { RequestHandler } from 'express';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface OwnerAuthOptions {
  owners: string[];
  origins: string[];
  verify: (token: string) => Promise<string>;
}
export const rejectClientOutboundPreview: RequestHandler = (_req, res) => {
  res.status(410).json({
    success: false, transmitted: false,
    error: 'Client-authored exchange acknowledgments are disabled. The server gateway owns outbound status.',
  });
};
export function requireTradingOwner(options: OwnerAuthOptions): RequestHandler {
  const rates = new Map<string, { start: number; count: number }>();
  return async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const fail = (status: number, code: string, message: string) => {
      res.status(status).json({ ok: false, error: { code, message } });
    };
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const rate = rates.get(ip);
    if (rate && now - rate.start < 60_000) {
      if (++rate.count > 120) { fail(429, 'RATE_LIMIT', 'Too many private requests. Retry shortly.'); return; }
    } else rates.set(ip, { start: now, count: 1 });
    if (rates.size > 1000) for (const [key, value] of rates) if (now - value.start > 60_000) rates.delete(key);
    const origin = req.get('origin');
    if (origin && !options.origins.includes(origin)) {
      fail(403, 'ORIGIN_DENIED', 'This origin is not permitted for trading.'); return;
    }
    const match = /^Bearer (\S+)$/.exec(req.get('authorization') || '');
    if (!match) { fail(401, 'SIGN_IN_REQUIRED', 'Sign in to access private trading information.'); return; }
    let uid: string;
    try { uid = await options.verify(match[1]); }
    catch { fail(401, 'INVALID_SESSION', 'Your session is invalid or expired. Sign in again.'); return; }
    if (!options.owners.includes(uid)) {
      fail(403, 'OWNER_REQUIRED', 'This account is not an authorized trading owner.'); return;
    }
    res.locals.tradingOwner = uid;
    next();
  };
}
export function createTradingOwnerAuth(): RequestHandler {
  const owners = (process.env.TRADING_OWNER_UIDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origins = (process.env.TRADING_APP_ORIGINS || process.env.APP_URL || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (process.env.NODE_ENV !== 'production') origins.push('http://localhost:3000', 'http://127.0.0.1:3000');
  return requireTradingOwner({
    owners, origins,
    verify: async (token) => {
      const name = 'pionex-trading-owner';
      const app = getApps().find((a) => a.name === name) || initializeApp({
        credential: applicationDefault(),
        ...(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : {}),
      }, name);
      return (await getAuth(app).verifyIdToken(token, true)).uid;
    },
  });
}
