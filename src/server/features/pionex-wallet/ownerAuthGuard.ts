import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { OwnerAuthSessionInfo } from '../../../types/pionexWallet';

export interface AuthenticatedOwnerSession {
  token: string;
  ownerId: string;
  issuedAtUtc: string;
  expiresAtMs: number;
}

export interface AuthenticatedOwnerRequest extends Request {
  walletOwner?: AuthenticatedOwnerSession;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MIN_PASSCODE_LEN = 8;

type OwnerCacheInvalidator = (ownerId: string) => void;

export class OwnerAuthService {
  private readonly sessions = new Map<string, AuthenticatedOwnerSession>();
  private readonly invalidators = new Set<OwnerCacheInvalidator>();
  private claimedOwner: { ownerId: string; salt: string; hashHex: string } | null = null;
  private readonly envGetter: () => NodeJS.ProcessEnv;

  constructor(envGetter: () => NodeJS.ProcessEnv = () => process.env) {
    this.envGetter = envGetter;
  }

  registerCacheInvalidator(fn: OwnerCacheInvalidator): void {
    this.invalidators.add(fn);
  }

  private getConfiguredEnvOwner(): { ownerId: string; passcode: string } | null {
    const env = this.envGetter();
    const ownerId = (env.PIONEX_WALLET_OWNER_ID || 'owner-primary').trim();
    const passcode = (env.PIONEX_WALLET_OWNER_PASSCODE || '').trim();
    if (!passcode) return null;
    return { ownerId, passcode };
  }

  getAuthStatus(req: Request): OwnerAuthSessionInfo {
    const envOwner = this.getConfiguredEnvOwner();
    const session = this.resolveTokenFromRequest(req);
    const configured = Boolean(envOwner || this.claimedOwner);
    return {
      schemaVersion: 1,
      authenticated: Boolean(session),
      ownerId: session?.ownerId ?? null,
      authMode: envOwner ? 'ENV_PASSCODE' : 'FIRST_RUN_CLAIM',
      configured,
      sessionExpiresAtUtc: session ? new Date(session.expiresAtMs).toISOString() : null,
    };
  }

  claimFirstRunOwner(ownerIdRaw: string, passcodeRaw: string): AuthenticatedOwnerSession {
    const envOwner = this.getConfiguredEnvOwner();
    if (envOwner) {
      throw new Error('Eigentümer-Passcode ist bereits über Server-Umgebungsvariablen konfiguriert.');
    }
    if (this.claimedOwner) {
      throw new Error('Lokaler Eigentümer wurde bereits eingerichtet. Bitte regulär anmelden.');
    }
    const ownerId = sanitizeOwnerId(ownerIdRaw);
    const passcode = String(passcodeRaw || '').trim();
    if (passcode.length < MIN_PASSCODE_LEN) {
      throw new Error(`Passcode muss mindestens ${MIN_PASSCODE_LEN} Zeichen lang sein.`);
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hashHex = crypto.scryptSync(passcode, salt, 64).toString('hex');
    this.claimedOwner = { ownerId, salt, hashHex };
    return this.issueSession(ownerId);
  }

  login(ownerIdRaw: string, passcodeRaw: string): {
    ok: boolean;
    status: 200 | 401 | 403;
    error?: string;
    session?: AuthenticatedOwnerSession;
  } {
    const requestedOwner = sanitizeOwnerId(ownerIdRaw || 'owner-primary');
    const passcode = String(passcodeRaw || '').trim();
    if (!passcode) {
      return { ok: false, status: 401, error: 'Passcode erforderlich.' };
    }

    const envOwner = this.getConfiguredEnvOwner();
    if (envOwner) {
      if (requestedOwner !== envOwner.ownerId) {
        return {
          ok: false,
          status: 403,
          error: 'Unberechtigter Eigentümer für dieses Server-Wallet-Konto.',
        };
      }
      if (!timingSafeStringEqual(passcode, envOwner.passcode)) {
        return { ok: false, status: 401, error: 'Ungültige Zugangsdaten.' };
      }
      return { ok: true, status: 200, session: this.issueSession(envOwner.ownerId) };
    }

    if (!this.claimedOwner) {
      return {
        ok: false,
        status: 401,
        error: 'Noch kein Wallet-Eigentümer eingerichtet. Bitte Ersteinrichtung abschließen.',
      };
    }

    if (requestedOwner !== this.claimedOwner.ownerId) {
      return {
        ok: false,
        status: 403,
        error: 'Zugriff auf fremdes Eigentümer-Konto verweigert.',
      };
    }
    const derived = crypto.scryptSync(passcode, this.claimedOwner.salt, 64).toString('hex');
    if (!timingSafeStringEqual(derived, this.claimedOwner.hashHex)) {
      return { ok: false, status: 401, error: 'Ungültige Zugangsdaten.' };
    }
    return { ok: true, status: 200, session: this.issueSession(this.claimedOwner.ownerId) };
  }

  logout(token: string | null): { clearedOwnerId: string | null } {
    if (!token) return { clearedOwnerId: null };
    const session = this.sessions.get(token) ?? null;
    this.sessions.delete(token);
    if (session) {
      this.invalidateOwnerCaches(session.ownerId);
      return { clearedOwnerId: session.ownerId };
    }
    return { clearedOwnerId: null };
  }

  invalidateOwnerCaches(ownerId: string): void {
    for (const fn of this.invalidators) {
      try {
        fn(ownerId);
      } catch {
        // Cache invalidation must never crash logout
      }
    }
  }

  issueSession(ownerId: string): AuthenticatedOwnerSession {
    // Revoke any previous sessions for other owners on switch and clear their caches
    for (const [tok, existing] of this.sessions.entries()) {
      if (existing.ownerId !== ownerId) {
        this.sessions.delete(tok);
        this.invalidateOwnerCaches(existing.ownerId);
      }
    }
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const session: AuthenticatedOwnerSession = {
      token,
      ownerId,
      issuedAtUtc: new Date(now).toISOString(),
      expiresAtMs: now + SESSION_TTL_MS,
    };
    this.sessions.set(token, session);
    return session;
  }

  resolveTokenFromRequest(req: Request): AuthenticatedOwnerSession | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (Date.now() > session.expiresAtMs) {
      this.sessions.delete(token);
      this.invalidateOwnerCaches(session.ownerId);
      return null;
    }
    return session;
  }

  getAuthorizedOwnerId(): string | null {
    const envOwner = this.getConfiguredEnvOwner();
    if (envOwner) return envOwner.ownerId;
    return this.claimedOwner?.ownerId ?? null;
  }

  requireOwnerMiddleware() {
    return (req: AuthenticatedOwnerRequest, res: Response, next: NextFunction) => {
      applyNoStoreHeaders(res);
      const session = this.resolveTokenFromRequest(req);
      if (!session) {
        res.status(401).json({
          success: false,
          code: 'UNAUTHORIZED',
          error: 'Eigentümer-Authentifizierung für Pionex-Wallet erforderlich.',
        });
        return;
      }
      const expectedOwner = this.getAuthorizedOwnerId();
      if (expectedOwner && session.ownerId !== expectedOwner) {
        res.status(403).json({
          success: false,
          code: 'FORBIDDEN_OWNER',
          error: 'Zugriff verweigert: Sitzung gehört zu einem anderen Eigentümer.',
        });
        return;
      }
      const requestedOwnerHeader = req.headers['x-wallet-owner-id'];
      if (
        typeof requestedOwnerHeader === 'string' &&
        requestedOwnerHeader.trim() &&
        requestedOwnerHeader.trim() !== session.ownerId
      ) {
        res.status(403).json({
          success: false,
          code: 'FORBIDDEN_OWNER_MISMATCH',
          error: 'Zugriff verweigert: Angeforderter Eigentümer stimmt nicht mit der Sitzung überein.',
        });
        return;
      }
      req.walletOwner = session;
      next();
    };
  }
}

export function applyNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Vary', 'Authorization');
}

export function sanitizeOwnerId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '');
  if (!cleaned || cleaned.length > 64) {
    throw new Error('Ungültige Eigentümer-ID (erlaubt: 1–64 alphanumerische Zeichen, . _ -).');
  }
  return cleaned;
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
