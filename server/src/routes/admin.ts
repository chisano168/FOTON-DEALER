import { Router } from 'express';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma, withSystem } from '../db.js';
import { parse, paging, qstr, zOptStr } from '../lib/http.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { hashSecret, validatePasswordStrength } from '../auth/crypto.js';
import { db, requirePerm, type Ctx } from '../auth/context.js';
import { DEALER_ROLES, PERMISSIONS, REGIONAL_ROLES, setPermissionMatrix } from '../auth/permissions.js';
import { DEFAULT_SETTINGS, getSettings } from '../services/settings.js';

export const adminRouter = Router();

const ROLES = [...REGIONAL_ROLES, ...DEALER_ROLES] as [Role, ...Role[]];
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const pinSchema = z.string().regex(/^\d{6}$/, 'PIN must be exactly 6 digits');

const dealerPublic = {
  id: true, code: true, name: true, nameEn: true, themeColor: true, logoPath: true, address: true, province: true,
  phone: true, email: true, status: true, regionalManagerId: true, createdAt: true, updatedAt: true, pinLockedUntil: true,
} as const;

// ───────── Dealers ─────────
adminRouter.get('/dealers', requirePerm('dealer.manage'), async (req, res) => {
  const items = await db(req.ctx!, (tx) => tx.dealer.findMany({
    select: { ...dealerPublic, regionalManager: { select: { id: true, fullName: true } }, serviceCenters: true, _count: { select: { users: true } } },
    orderBy: { code: 'asc' },
  }), { allDealers: true });
  res.json({ items });
});

const dealerSchema = z.object({
  code: z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(2).max(200),
  nameEn: zOptStr(200),
  pin: pinSchema.optional(),
  themeColor: hexColor.optional(),
  address: zOptStr(500),
  province: zOptStr(100),
  phone: zOptStr(50),
  email: zOptStr(200),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  regionalManagerId: z.string().uuid().nullable().optional(),
});

adminRouter.post('/dealers', requirePerm('dealer.manage'), async (req, res) => {
  const body = parse(dealerSchema.extend({ pin: pinSchema }), req.body);
  const ctx = req.ctx!;
  const dealer = await withSystem(async (tx) => {
    if (await tx.dealer.findUnique({ where: { code: body.code.toUpperCase() } })) throw conflict('Dealer code already exists');
    const { pin, ...rest } = body;
    const d = await tx.dealer.create({ data: { ...rest, code: body.code.toUpperCase(), pinHash: await hashSecret(pin) }, select: dealerPublic });
    await tx.serviceCenter.create({ data: { dealerId: d.id, code: 'MAIN', name: `${d.name} — Main Service Center` } });
    await audit(tx, ctx, { action: 'CREATE', entity: 'Dealer', entityId: d.id, dealerId: d.id, after: d });
    return d;
  });
  res.status(201).json(dealer);
});

adminRouter.patch('/dealers/:id', requirePerm('dealer.manage'), async (req, res) => {
  const body = parse(dealerSchema.partial(), req.body);
  const ctx = req.ctx!;
  const updated = await withSystem(async (tx) => {
    const before = await tx.dealer.findUnique({ where: { id: req.params.id as string }, select: dealerPublic });
    if (!before) throw notFound();
    const { pin, ...rest } = body;
    const data: Record<string, unknown> = { ...rest };
    if (rest.code) data.code = rest.code.toUpperCase();
    if (pin) Object.assign(data, { pinHash: await hashSecret(pin), pinFailedCount: 0, pinLockedUntil: null });
    const d = await tx.dealer.update({ where: { id: before.id }, data, select: dealerPublic });
    await audit(tx, ctx, { action: pin ? 'UPDATE_WITH_PIN_RESET' : 'UPDATE', entity: 'Dealer', entityId: d.id, dealerId: d.id, before, after: d });
    if (rest.status === 'SUSPENDED') {
      // Revoke sessions of the dealer's staff immediately
      const staff = await tx.user.findMany({ where: { dealerId: d.id }, select: { id: true } });
      await tx.session.updateMany({ where: { userId: { in: staff.map((s) => s.id) }, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    return d;
  });
  res.json(updated);
});

adminRouter.post('/dealers/:id/unlock-pin', requirePerm('dealer.manage'), async (req, res) => {
  await withSystem(async (tx) => {
    await tx.dealer.update({ where: { id: req.params.id as string }, data: { pinFailedCount: 0, pinLockedUntil: null } });
    await audit(tx, req.ctx!, { action: 'PIN_UNLOCK', entity: 'Dealer', entityId: req.params.id as string, dealerId: req.params.id as string });
  });
  res.json({ ok: true });
});

// ───────── Service centers ─────────
const centerSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(200),
  address: zOptStr(500), phone: zOptStr(50), contactName: zOptStr(200), operatingHours: zOptStr(200),
  bayCapacity: z.number().int().min(0).max(500).nullable().optional(),
  active: z.boolean().optional(),
});

adminRouter.post('/dealers/:id/service-centers', requirePerm('dealer.manage'), async (req, res) => {
  const body = parse(centerSchema, req.body);
  const dealerId = req.params.id as string;
  const sc = await withSystem(async (tx) => {
    const c = await tx.serviceCenter.create({ data: { ...body, code: body.code.toUpperCase(), dealerId } });
    await audit(tx, req.ctx!, { action: 'CREATE', entity: 'ServiceCenter', entityId: c.id, dealerId, after: c });
    return c;
  });
  res.status(201).json(sc);
});

adminRouter.patch('/service-centers/:id', requirePerm('dealer.manage'), async (req, res) => {
  const body = parse(centerSchema.partial(), req.body);
  const sc = await withSystem(async (tx) => {
    const before = await tx.serviceCenter.findUnique({ where: { id: req.params.id as string } });
    if (!before) throw notFound();
    const c = await tx.serviceCenter.update({ where: { id: before.id }, data: body });
    await audit(tx, req.ctx!, { action: 'UPDATE', entity: 'ServiceCenter', entityId: c.id, dealerId: c.dealerId, before, after: c });
    return c;
  });
  res.json(sc);
});

// ───────── Users ─────────
const userSelect = {
  id: true, username: true, fullName: true, email: true, phone: true, role: true, dealerId: true, serviceCenterId: true,
  active: true, language: true, skills: true, dailyCapacityHours: true, lockedUntil: true, lastLoginAt: true, createdAt: true,
  assignments: { select: { dealerId: true } },
} as const;

/** Super Admin manages everyone; other holders of user.manage only users of their accessible dealers. */
function canManageUsersOf(ctx: Ctx, dealerId: string | null) {
  if (ctx.user.role === 'SUPER_ADMIN') return true;
  return !!dealerId && ctx.accessibleDealerIds.includes(dealerId);
}

adminRouter.get('/users', requirePerm('user.manage'), async (req, res) => {
  const dealerId = qstr(req.query.dealerId);
  const q = qstr(req.query.q);
  const ctx = req.ctx!;
  const items = await prisma.user.findMany({
    where: {
      ...(ctx.user.role === 'SUPER_ADMIN' ? {} : { dealerId: { in: ctx.accessibleDealerIds } }),
      ...(dealerId ? { dealerId } : {}),
      ...(q ? { OR: [{ username: { contains: q, mode: 'insensitive' } }, { fullName: { contains: q, mode: 'insensitive' } }] } : {}),
    },
    select: userSelect,
    orderBy: [{ role: 'asc' }, { username: 'asc' }],
  });
  res.json({ items });
});

const userSchema = z.object({
  username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/),
  password: z.string().min(1).max(200),
  fullName: z.string().trim().min(2).max(200),
  email: zOptStr(200), phone: zOptStr(50),
  role: z.enum(ROLES),
  dealerId: z.string().uuid().nullable().optional(),
  serviceCenterId: z.string().uuid().nullable().optional(),
  active: z.boolean().optional(),
  language: z.enum(['th', 'en']).optional(),
  skills: z.array(z.string().trim().max(80)).max(30).optional(),
  dailyCapacityHours: z.number().min(0).max(24).nullable().optional(),
  assignedDealerIds: z.array(z.string().uuid()).optional(),
  mustChangePassword: z.boolean().optional(),
});

function validateRoleDealer(role: Role, dealerId: string | null | undefined) {
  if (DEALER_ROLES.includes(role) && !dealerId) throw badRequest('Dealer users must belong to a dealer');
  if (REGIONAL_ROLES.includes(role) && dealerId) throw badRequest('Regional users must not belong to a dealer');
}

adminRouter.post('/users', requirePerm('user.manage'), async (req, res) => {
  const body = parse(userSchema, req.body);
  const ctx = req.ctx!;
  if (!canManageUsersOf(ctx, body.dealerId ?? null)) throw forbidden();
  validateRoleDealer(body.role, body.dealerId);
  const weak = validatePasswordStrength(body.password);
  if (weak) throw badRequest(weak);
  const user = await withSystem(async (tx) => {
    const username = body.username.toLowerCase();
    if (await tx.user.findUnique({ where: { username } })) throw conflict('Username already exists');
    const { password, assignedDealerIds, ...rest } = body;
    const u = await tx.user.create({
      data: { ...rest, username, passwordHash: await hashSecret(password), mustChangePassword: body.mustChangePassword ?? true },
      select: { id: true },
    });
    if (assignedDealerIds?.length && REGIONAL_ROLES.includes(body.role)) {
      await tx.regionalAssignment.createMany({ data: assignedDealerIds.map((dealerId) => ({ userId: u.id, dealerId })) });
    }
    const out = await tx.user.findUniqueOrThrow({ where: { id: u.id }, select: userSelect });
    await audit(tx, ctx, { action: 'CREATE', entity: 'User', entityId: u.id, dealerId: body.dealerId ?? null, after: out });
    return out;
  });
  res.status(201).json(user);
});

adminRouter.patch('/users/:id', requirePerm('user.manage'), async (req, res) => {
  const body = parse(userSchema.partial().omit({ username: true }), req.body);
  const ctx = req.ctx!;
  const user = await withSystem(async (tx) => {
    const before = await tx.user.findUnique({ where: { id: req.params.id as string }, select: userSelect });
    if (!before) throw notFound();
    if (!canManageUsersOf(ctx, before.dealerId)) throw forbidden();
    const role = body.role ?? before.role;
    const dealerId = body.dealerId === undefined ? before.dealerId : body.dealerId;
    validateRoleDealer(role, dealerId);
    const { password, assignedDealerIds, ...rest } = body;
    const data: Record<string, unknown> = { ...rest };
    if (password) {
      const weak = validatePasswordStrength(password);
      if (weak) throw badRequest(weak);
      data.passwordHash = await hashSecret(password);
      data.mustChangePassword = true;
      data.failedLogins = 0;
      data.lockedUntil = null;
    }
    await tx.user.update({ where: { id: before.id }, data });
    if (assignedDealerIds) {
      await tx.regionalAssignment.deleteMany({ where: { userId: before.id } });
      if (REGIONAL_ROLES.includes(role)) {
        await tx.regionalAssignment.createMany({ data: assignedDealerIds.map((d) => ({ userId: before.id, dealerId: d })) });
      }
    }
    // Any change to role, dealer, password or active state revokes existing sessions
    if (password || body.role || body.dealerId !== undefined || body.active === false) {
      await tx.session.updateMany({ where: { userId: before.id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    const after = await tx.user.findUniqueOrThrow({ where: { id: before.id }, select: userSelect });
    await audit(tx, ctx, { action: password ? 'UPDATE_WITH_PASSWORD_RESET' : 'UPDATE', entity: 'User', entityId: before.id, dealerId: after.dealerId, before, after });
    return after;
  });
  res.json(user);
});

// ───────── Role permissions ─────────
adminRouter.get('/permissions', requirePerm('user.manage'), async (_req, res) => {
  const rows = await prisma.rolePermission.findMany();
  res.json({ permissions: PERMISSIONS, roles: ROLES, matrix: rows });
});

adminRouter.put('/permissions/:role', requirePerm('user.manage'), async (req, res) => {
  const role = parse(z.enum(ROLES), req.params.role);
  if (role === 'SUPER_ADMIN') throw badRequest('Super Admin permissions cannot be reduced');
  const { permissions } = parse(z.object({ permissions: z.array(z.enum(PERMISSIONS)) }), req.body);
  await withSystem(async (tx) => {
    const before = await tx.rolePermission.findMany({ where: { role } });
    await tx.rolePermission.deleteMany({ where: { role } });
    await tx.rolePermission.createMany({ data: permissions.map((permission) => ({ role, permission })) });
    await audit(tx, req.ctx!, { action: 'UPDATE', entity: 'RolePermission', entityId: role, before: before.map((b) => b.permission), after: permissions });
  });
  setPermissionMatrix(await prisma.rolePermission.findMany());
  res.json({ ok: true });
});

// ───────── System settings ─────────
adminRouter.get('/settings', requirePerm('settings.manage'), async (_req, res) => {
  res.json(await withSystem((tx) => getSettings(tx)));
});

const settingValidators: Record<string, z.ZodTypeAny> = {
  agingThresholds: z.object({ monitor: z.number().int().min(1), warning: z.number().int().min(1), escalation: z.number().int().min(1), critical: z.number().int().min(1) })
    .refine((v) => v.monitor < v.warning && v.warning < v.escalation && v.escalation < v.critical, 'Thresholds must be increasing'),
  followUpDays: z.array(z.number().int().min(1).max(365)).min(1).max(20),
  alertRules: z.object(Object.fromEntries(Object.keys(DEFAULT_SETTINGS.alertRules).map((k) => [k, z.number().min(0).max(365)]))),
  repeatWindowDays: z.number().int().min(1).max(730),
  complaintCategories: z.array(z.string().trim().min(1).max(60)).min(1).max(100),
  loginShowDealerList: z.boolean(),
  report: z.object({ organization: z.string().max(200), footerNote: z.string().max(500) }),
  catalogSync: z.object({ enabled: z.boolean(), cron: z.string().max(60) }),
  backup: z.object({ enabled: z.boolean(), cron: z.string().max(60), retentionDays: z.number().int().min(1).max(3650) }),
};

adminRouter.put('/settings/:key', requirePerm('settings.manage'), async (req, res) => {
  const key = req.params.key as string;
  const v = settingValidators[key];
  if (!v) throw notFound('Unknown setting');
  const value = parse(v, req.body.value);
  await withSystem(async (tx) => {
    const before = await tx.systemSetting.findUnique({ where: { key } });
    await tx.systemSetting.upsert({ where: { key }, create: { key, value, updatedById: req.ctx!.user.id }, update: { value, updatedById: req.ctx!.user.id } });
    await audit(tx, req.ctx!, { action: 'UPDATE', entity: 'SystemSetting', entityId: key, before: before?.value, after: value });
  });
  res.json({ ok: true });
});

// ───────── Delay categories ─────────
adminRouter.get('/delay-categories', requirePerm('settings.manage'), async (_req, res) => {
  res.json({ items: await prisma.delayCategory.findMany({ orderBy: { sortOrder: 'asc' } }) });
});
adminRouter.put('/delay-categories', requirePerm('settings.manage'), async (req, res) => {
  const items = parse(z.array(z.object({
    code: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_]+$/), nameTh: z.string().trim().min(1).max(120), nameEn: z.string().trim().min(1).max(120),
    sortOrder: z.number().int(), active: z.boolean(),
  })).max(60), req.body.items);
  await withSystem(async (tx) => {
    const before = await tx.delayCategory.findMany();
    for (const it of items) await tx.delayCategory.upsert({ where: { code: it.code }, create: it, update: it });
    await audit(tx, req.ctx!, { action: 'UPDATE', entity: 'DelayCategory', before, after: items });
  });
  res.json({ ok: true });
});

// ───────── QC templates ─────────
const qcItem = z.object({ key: z.string().trim().min(1).max(60), labelTh: z.string().trim().min(1).max(200), labelEn: z.string().trim().min(1).max(200), mandatory: z.boolean() });
adminRouter.get('/qc-templates', requirePerm('settings.manage'), async (_req, res) => {
  res.json({ items: await prisma.qcChecklistTemplate.findMany({ orderBy: { createdAt: 'asc' } }) });
});
adminRouter.post('/qc-templates', requirePerm('settings.manage'), async (req, res) => {
  const body = parse(z.object({ name: z.string().trim().min(2).max(120), modelId: z.string().uuid().nullable().optional(), items: z.array(qcItem).min(1).max(60), active: z.boolean().optional() }), req.body);
  const t = await withSystem(async (tx) => {
    const t = await tx.qcChecklistTemplate.create({ data: body });
    await audit(tx, req.ctx!, { action: 'CREATE', entity: 'QcChecklistTemplate', entityId: t.id, after: t });
    return t;
  });
  res.status(201).json(t);
});
adminRouter.patch('/qc-templates/:id', requirePerm('settings.manage'), async (req, res) => {
  const body = parse(z.object({ name: z.string().trim().min(2).max(120), modelId: z.string().uuid().nullable(), items: z.array(qcItem).min(1).max(60), active: z.boolean() }).partial(), req.body);
  const t = await withSystem(async (tx) => {
    const before = await tx.qcChecklistTemplate.findUnique({ where: { id: req.params.id as string } });
    if (!before) throw notFound();
    const t = await tx.qcChecklistTemplate.update({ where: { id: before.id }, data: body });
    await audit(tx, req.ctx!, { action: 'UPDATE', entity: 'QcChecklistTemplate', entityId: t.id, before, after: t });
    return t;
  });
  res.json(t);
});

// ───────── Internal categories ─────────
adminRouter.put('/internal-categories', requirePerm('catalog.manage'), async (req, res) => {
  const items = parse(z.array(z.object({ code: z.string().trim().regex(/^[A-Z0-9_]+$/), nameTh: z.string().trim().min(1), nameEn: z.string().trim().min(1), sortOrder: z.number().int(), active: z.boolean() })).max(60), req.body.items);
  await withSystem(async (tx) => {
    for (const it of items) await tx.internalCategory.upsert({ where: { code: it.code }, create: it, update: it });
    await audit(tx, req.ctx!, { action: 'UPDATE', entity: 'InternalCategory', after: items });
  });
  res.json({ ok: true });
});

// ───────── Audit log ─────────
adminRouter.get('/audit', requirePerm('audit.view'), async (req, res) => {
  const ctx = req.ctx!;
  const { skip, take, page, pageSize } = paging(req.query);
  const entity = qstr(req.query.entity);
  const action = qstr(req.query.action);
  const entityId = qstr(req.query.entityId);
  // Non-super-admins only see audit entries for their accessible dealers
  const where = {
    ...(entity ? { entity } : {}),
    ...(action ? { action } : {}),
    ...(entityId ? { entityId } : {}),
    ...(ctx.user.role === 'SUPER_ADMIN' ? {} : { dealerId: { in: ctx.dealerIds } }),
  };
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { at: 'desc' }, skip, take }),
    prisma.auditLog.count({ where }),
  ]);
  res.json({ items: items.map((i) => ({ ...i, id: i.id.toString() })), total, page, pageSize });
});
