import type { Request, Response, NextFunction } from 'express';
import type { Role } from '@prisma/client';
import { prisma, withScope, withSystem, type Tx } from '../db.js';
import { sha256 } from './crypto.js';
import { config } from '../config.js';
import { forbidden, unauthorized, badRequest } from '../lib/errors.js';
import { permissionsFor, isRegionalRole, type Permission } from './permissions.js';

export const SESSION_COOKIE = 'fsc_session';

export interface Ctx {
  user: { id: string; username: string; fullName: string; role: Role; dealerId: string | null; language: string };
  sessionId: string;
  csrfToken: string;
  perms: Set<string>;
  /** All dealers this user is authorized for. */
  accessibleDealerIds: string[];
  /** Dealers in the current view (dealer switcher). Subset of accessible. */
  dealerIds: string[];
  activeDealerId: string | null;
  isRegional: boolean;
  /** Set when an administrator issued a temporary password; only /auth routes work until it is changed. */
  mustChangePassword: boolean;
  ip: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      ctx?: Ctx;
    }
  }
}

export async function accessibleDealers(user: { id: string; role: Role; dealerId: string | null }): Promise<string[]> {
  return withSystem(async (tx) => {
    if (user.role === 'SUPER_ADMIN') {
      return (await tx.dealer.findMany({ select: { id: true } })).map((d) => d.id);
    }
    if (isRegionalRole(user.role)) {
      const [assigned, managed] = await Promise.all([
        tx.regionalAssignment.findMany({ where: { userId: user.id }, select: { dealerId: true } }),
        tx.dealer.findMany({ where: { regionalManagerId: user.id }, select: { id: true } }),
      ]);
      return [...new Set([...assigned.map((a) => a.dealerId), ...managed.map((d) => d.id)])];
    }
    if (!user.dealerId) return [];
    const d = await tx.dealer.findUnique({ where: { id: user.dealerId }, select: { status: true } });
    return d && d.status === 'ACTIVE' ? [user.dealerId] : [];
  });
}

/** Resolve session from cookie; attaches req.ctx when valid. */
export async function sessionMiddleware(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token || typeof token !== 'string') return next();
    const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    const now = new Date();
    if (!session || session.revokedAt || session.expiresAt < now || !session.user.active) return next();
    const accessible = await accessibleDealers(session.user);
    let active = session.activeDealerId;
    if (active && !accessible.includes(active)) active = null;
    const isRegional = isRegionalRole(session.user.role);
    // Dealer users are pinned to the dealer they authenticated with.
    if (!isRegional && (!active || active !== session.user.dealerId)) return next();
    req.ctx = {
      user: {
        id: session.user.id, username: session.user.username, fullName: session.user.fullName,
        role: session.user.role, dealerId: session.user.dealerId, language: session.user.language,
      },
      sessionId: session.id,
      csrfToken: session.csrfToken,
      perms: permissionsFor(session.user.role),
      accessibleDealerIds: accessible,
      dealerIds: active ? [active] : accessible,
      activeDealerId: active,
      isRegional,
      mustChangePassword: session.user.mustChangePassword,
      ip: req.ip ?? null,
    };
    // Sliding activity timestamp (throttled to 1/min)
    if (now.getTime() - session.lastSeenAt.getTime() > 60_000) {
      await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
    }
    next();
  } catch (e) {
    next(e);
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.ctx) return next(unauthorized());
  // CSRF: state-changing requests must echo the session's CSRF token in a header.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const h = req.get('x-csrf-token');
    if (!h || h !== req.ctx.csrfToken) return next(forbidden('Invalid or missing CSRF token'));
  }
  next();
}

/** Blocks every API except /auth/* until a temporary password has been replaced. */
export function requirePasswordCurrent(req: Request, _res: Response, next: NextFunction) {
  if (req.ctx?.mustChangePassword) return next(forbidden('Password change required before continuing'));
  next();
}

export function requirePerm(...perms: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.ctx) return next(unauthorized());
    for (const p of perms) if (!req.ctx.perms.has(p)) return next(forbidden());
    next();
  };
}

export function can(ctx: Ctx, p: Permission) {
  return ctx.perms.has(p);
}

/** Run a DB transaction restricted (by RLS) to the dealers in the current view. */
export function db<T>(ctx: Ctx, fn: (tx: Tx) => Promise<T>, opts?: { timeout?: number; allDealers?: boolean }) {
  return withScope({ dealerIds: opts?.allDealers ? ctx.accessibleDealerIds : ctx.dealerIds }, fn, opts);
}

/** Dealer id for creating dealer-owned records. Never taken from the client for dealer users. */
export function writeDealerId(ctx: Ctx, requested?: string | null): string {
  if (!ctx.isRegional) {
    if (!ctx.activeDealerId) throw forbidden();
    return ctx.activeDealerId;
  }
  const id = requested ?? ctx.activeDealerId;
  if (!id) throw badRequest('Select a dealer first');
  if (!ctx.accessibleDealerIds.includes(id)) throw forbidden();
  return id;
}

export function cookieOptions(maxAgeMs?: number) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax' as const,
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}
