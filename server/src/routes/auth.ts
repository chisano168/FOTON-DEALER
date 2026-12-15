import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma, withSystem } from '../db.js';
import { config } from '../config.js';
import { parse } from '../lib/http.js';
import { HttpError, badRequest, forbidden } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { dummyVerify, hashSecret, randomToken, sha256, validatePasswordStrength, verifySecret } from '../auth/crypto.js';
import { SESSION_COOKIE, cookieOptions, requireAuth, type Ctx, db } from '../auth/context.js';
import { isRegionalRole, DEALER_ROLES } from '../auth/permissions.js';
import { getSetting } from '../services/settings.js';

export const authRouter = Router();

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const GENERIC = 'Login details are incorrect, or this login is temporarily locked. Please check and try again.';

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many login attempts. Please wait 15 minutes.' } },
});

const loginSchema = z.object({
  mode: z.enum(['dealer', 'regional']),
  dealerCode: z.string().trim().max(40).optional(),
  pin: z.string().trim().max(12).optional(),
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const body = parse(loginSchema, req.body);
  const username = body.username.toLowerCase();
  const now = new Date();
  const fail = async (userId?: string, dealerId?: string, pinFailed?: boolean, pwFailed?: boolean) => {
    await withSystem(async (tx) => {
      await tx.loginAttempt.create({ data: { key: `user:${username}`, ip: req.ip, success: false } });
      if (userId && pwFailed) {
        const u = await tx.user.update({ where: { id: userId }, data: { failedLogins: { increment: 1 } } });
        if (u.failedLogins >= MAX_FAILS) {
          await tx.user.update({ where: { id: userId }, data: { lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60000), failedLogins: 0 } });
        }
      }
      if (dealerId && pinFailed) {
        const d = await tx.dealer.update({ where: { id: dealerId }, data: { pinFailedCount: { increment: 1 } } });
        if (d.pinFailedCount >= MAX_FAILS) {
          await tx.dealer.update({ where: { id: dealerId }, data: { pinLockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60000), pinFailedCount: 0 } });
        }
      }
      await tx.auditLog.create({ data: { action: 'LOGIN_FAILED', entity: 'User', entityId: userId ?? null, actorName: username, dealerId: dealerId ?? null, ip: req.ip ?? null } });
    });
    throw new HttpError(401, 'LOGIN_FAILED', GENERIC);
  };

  const user = await prisma.user.findUnique({ where: { username } });
  let dealer: { id: string; pinHash: string; status: string; pinLockedUntil: Date | null } | null = null;

  if (body.mode === 'dealer') {
    if (!body.dealerCode || !body.pin) throw badRequest('Dealer code and PIN are required');
    dealer = await withSystem((tx) => tx.dealer.findUnique({ where: { code: body.dealerCode!.toUpperCase() }, select: { id: true, pinHash: true, status: true, pinLockedUntil: true } }));
    // Always run both verifications so response time does not reveal which part failed.
    const pinOk = dealer ? await verifySecret(dealer.pinHash, body.pin) : await dummyVerify(body.pin);
    const pwOk = user ? await verifySecret(user.passwordHash, body.password) : await dummyVerify(body.password);
    const dealerLocked = !!dealer?.pinLockedUntil && dealer.pinLockedUntil > now;
    const userLocked = !!user?.lockedUntil && user.lockedUntil > now;
    const membershipOk = !!user && !!dealer && user.dealerId === dealer.id && DEALER_ROLES.includes(user.role);
    if (!dealer || dealer.status !== 'ACTIVE' || !user || !user.active || dealerLocked || userLocked || !pinOk || !pwOk || !membershipOk) {
      return fail(user?.id, dealer?.id, !!dealer && !pinOk && !dealerLocked, !!user && !pwOk && !userLocked);
    }
  } else {
    const pwOk = user ? await verifySecret(user.passwordHash, body.password) : await dummyVerify(body.password);
    const userLocked = !!user?.lockedUntil && user.lockedUntil > now;
    if (!user || !user.active || userLocked || !pwOk || !isRegionalRole(user.role)) {
      return fail(user?.id, undefined, false, !!user && !pwOk && !userLocked);
    }
  }

  const token = randomToken(32);
  const csrf = randomToken(24);
  const expiresAt = new Date(now.getTime() + config.sessionHours * 3600 * 1000);
  await withSystem(async (tx) => {
    await tx.session.create({
      data: { tokenHash: sha256(token), csrfToken: csrf, userId: user!.id, activeDealerId: dealer?.id ?? null, expiresAt, ip: req.ip, userAgent: req.get('user-agent')?.slice(0, 300) },
    });
    await tx.user.update({ where: { id: user!.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: now } });
    if (dealer) await tx.dealer.update({ where: { id: dealer.id }, data: { pinFailedCount: 0, pinLockedUntil: null } });
    await tx.loginAttempt.create({ data: { key: `user:${username}`, ip: req.ip, success: true } });
    await tx.auditLog.create({ data: { action: 'LOGIN', entity: 'User', entityId: user!.id, actorId: user!.id, actorName: user!.fullName, actorRole: user!.role, dealerId: dealer?.id ?? null, ip: req.ip ?? null } });
  });
  res.cookie(SESSION_COOKIE, token, cookieOptions(config.sessionHours * 3600 * 1000));
  res.json({ ok: true, mustChangePassword: user!.mustChangePassword });
});

authRouter.get('/login-options', async (_req, res) => {
  const show = await withSystem((tx) => getSetting(tx, 'loginShowDealerList'));
  const dealers = show
    ? await withSystem((tx) => tx.dealer.findMany({ where: { status: 'ACTIVE' }, select: { code: true, name: true, themeColor: true }, orderBy: { code: 'asc' } }))
    : [];
  res.json({ showDealerList: show, dealers });
});

export async function mePayload(ctx: Ctx) {
  const dealers = await db(ctx, (tx) =>
    tx.dealer.findMany({
      where: { id: { in: ctx.accessibleDealerIds } },
      select: { id: true, code: true, name: true, nameEn: true, themeColor: true, logoPath: true, status: true, province: true },
      orderBy: { code: 'asc' },
    }), { allDealers: true });
  const u = await prisma.user.findUnique({ where: { id: ctx.user.id }, select: { theme: true, mustChangePassword: true, language: true } });
  return {
    user: { ...ctx.user, theme: u?.theme ?? 'light', language: u?.language ?? 'th', mustChangePassword: u?.mustChangePassword ?? false },
    permissions: [...ctx.perms],
    isRegional: ctx.isRegional,
    dealers,
    activeDealerId: ctx.activeDealerId,
    csrfToken: ctx.csrfToken,
  };
}

authRouter.get('/me', async (req, res) => {
  if (!req.ctx) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Not signed in' } });
  res.json(await mePayload(req.ctx));
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  await prisma.session.update({ where: { id: req.ctx!.sessionId }, data: { revokedAt: new Date() } });
  res.clearCookie(SESSION_COOKIE, cookieOptions());
  res.json({ ok: true });
});

authRouter.post('/switch-dealer', requireAuth, async (req, res) => {
  const ctx = req.ctx!;
  if (!ctx.isRegional) throw forbidden('Dealer users cannot switch dealer');
  const { dealerId } = parse(z.object({ dealerId: z.string().uuid().nullable() }), req.body);
  if (dealerId && !ctx.accessibleDealerIds.includes(dealerId)) throw forbidden();
  await withSystem(async (tx) => {
    await tx.session.update({ where: { id: ctx.sessionId }, data: { activeDealerId: dealerId } });
    await audit(tx, ctx, { action: 'DEALER_SWITCH', entity: 'Session', entityId: ctx.sessionId, dealerId, after: { dealerId } });
  });
  res.json({ ok: true });
});

authRouter.post('/preferences', requireAuth, async (req, res) => {
  const body = parse(z.object({ language: z.enum(['th', 'en']).optional(), theme: z.enum(['light', 'dark']).optional() }), req.body);
  await prisma.user.update({ where: { id: req.ctx!.user.id }, data: body });
  res.json({ ok: true });
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(1).max(200) }), req.body);
  const ctx = req.ctx!;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } });
  if (!(await verifySecret(user.passwordHash, body.currentPassword))) throw badRequest('Current password is incorrect');
  const weak = validatePasswordStrength(body.newPassword);
  if (weak) throw badRequest(weak);
  await withSystem(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash: await hashSecret(body.newPassword), mustChangePassword: false } });
    // Revoke all other sessions
    await tx.session.updateMany({ where: { userId: user.id, id: { not: ctx.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, ctx, { action: 'PASSWORD_CHANGE', entity: 'User', entityId: user.id });
  });
  res.json({ ok: true });
});
