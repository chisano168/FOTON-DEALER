import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withSystem } from '../db.js';
import { parse, paging, qstr, zOptStr, zOptDate, normalizeIdent } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { db, requirePerm, writeDealerId, type Ctx } from '../auth/context.js';
import type { Tx } from '../db.js';
import { getSetting } from '../services/settings.js';
import { normalizeModelName } from '../services/catalog.js';

export const masterRouter = Router();

// ───────── Lookups for forms ─────────
masterRouter.get('/lookups', async (req, res) => {
  const ctx = req.ctx!;
  const data = await db(ctx, async (tx) => {
    const [serviceCenters, delayCategories, settings, internalCategories, staff] = await Promise.all([
      tx.serviceCenter.findMany({ where: { dealerId: { in: ctx.dealerIds }, active: true }, orderBy: { code: 'asc' } }),
      tx.delayCategory.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } }),
      getSetting(tx, 'complaintCategories'),
      tx.internalCategory.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } }),
      tx.user.findMany({
        where: { dealerId: { in: ctx.dealerIds }, active: true },
        select: { id: true, fullName: true, role: true, dealerId: true, skills: true, serviceCenterId: true },
        orderBy: { fullName: 'asc' },
      }),
    ]);
    const thresholds = await getSetting(tx, 'agingThresholds');
    return { serviceCenters, delayCategories, complaintCategories: settings, internalCategories, staff, agingThresholds: thresholds };
  });
  res.json(data);
});

// ───────── Customers ─────────
const customerSchema = z.object({
  name: z.string().trim().min(1).max(200),
  type: z.enum(['INDIVIDUAL', 'FLEET', 'CORPORATE', 'GOVERNMENT']).default('INDIVIDUAL'),
  taxId: zOptStr(30), contactPerson: zOptStr(200), fleetManager: zOptStr(200),
  phone: zOptStr(50), email: z.union([z.string().trim().email().max(200), z.literal(''), z.null()]).optional().transform((v) => v || null),
  address: zOptStr(500), fleetSize: z.number().int().min(0).max(100000).nullable().optional(),
  importance: z.enum(['STANDARD', 'KEY', 'STRATEGIC']).optional(), preferredContact: zOptStr(50), notes: zOptStr(2000),
  dealerId: z.string().uuid().optional(),
});

masterRouter.get('/customers', requirePerm('customer.view'), async (req, res) => {
  const ctx = req.ctx!;
  const q = qstr(req.query.q);
  const type = qstr(req.query.type);
  const { skip, take, page, pageSize } = paging(req.query);
  const where: Prisma.CustomerWhereInput = {
    dealerId: { in: ctx.dealerIds }, deletedAt: null,
    ...(type ? { type: type as never } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }, { code: { contains: q, mode: 'insensitive' } }, { contactPerson: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  const [items, total] = await db(ctx, (tx) => Promise.all([
    tx.customer.findMany({ where, skip, take, orderBy: { name: 'asc' }, include: { _count: { select: { vehicles: true, jobs: true } } } }),
    tx.customer.count({ where }),
  ]));
  res.json({ items, total, page, pageSize });
});

masterRouter.get('/customers/:id', requirePerm('customer.view'), async (req, res) => {
  const ctx = req.ctx!;
  const c = await db(ctx, (tx) => tx.customer.findFirst({
    where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds }, deletedAt: null },
    include: { vehicles: { where: { deletedAt: null } }, jobs: { orderBy: { receivedAt: 'desc' }, take: 50, include: { vehicle: { select: { vin: true, registration: true, modelNameSnapshot: true } } } } },
  }));
  if (!c) throw notFound();
  res.json(c);
});

async function nextCustomerCode(tx: Tx, dealerId: string) {
  const n = await tx.customer.count({ where: { dealerId } });
  return `C${String(n + 1).padStart(5, '0')}`;
}

masterRouter.post('/customers', requirePerm('customer.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(customerSchema, req.body);
  const dealerId = writeDealerId(ctx, body.dealerId);
  const c = await db(ctx, async (tx) => {
    const { dealerId: _d, ...rest } = body;
    const c = await tx.customer.create({ data: { ...rest, dealerId, code: await nextCustomerCode(tx, dealerId) } });
    await audit(tx, ctx, { action: 'CREATE', entity: 'Customer', entityId: c.id, dealerId, after: c });
    return c;
  });
  res.status(201).json(c);
});

masterRouter.patch('/customers/:id', requirePerm('customer.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(customerSchema.partial().omit({ dealerId: true }), req.body);
  const c = await db(ctx, async (tx) => {
    const before = await tx.customer.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds }, deletedAt: null } });
    if (!before) throw notFound();
    const c = await tx.customer.update({ where: { id: before.id }, data: body });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'Customer', entityId: c.id, dealerId: c.dealerId, before, after: c });
    return c;
  });
  res.json(c);
});

masterRouter.delete('/customers/:id', requirePerm('customer.write'), async (req, res) => {
  const ctx = req.ctx!;
  await db(ctx, async (tx) => {
    const before = await tx.customer.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds }, deletedAt: null } });
    if (!before) throw notFound();
    const open = await tx.serviceJob.count({ where: { customerId: before.id, closedAt: null } });
    if (open) throw conflict('Customer has open service jobs');
    await tx.customer.update({ where: { id: before.id }, data: { deletedAt: new Date() } });
    await audit(tx, ctx, { action: 'SOFT_DELETE', entity: 'Customer', entityId: before.id, dealerId: before.dealerId });
  });
  res.json({ ok: true });
});

// ───────── Vehicle models (catalog lookup for dealers) ─────────
masterRouter.get('/models', async (req, res) => {
  const q = qstr(req.query.q);
  const category = qstr(req.query.category);
  const norm = q ? normalizeModelName(q) : undefined;
  const items = await prisma.officialVehicleModel.findMany({
    where: {
      status: 'ACTIVE',
      ...(category ? { OR: [{ productCategory: category }, { internalCategoryCode: category }] } : {}),
      ...(q ? { OR: [
        { officialName: { contains: q, mode: 'insensitive' } },
        { normalizedName: { contains: norm } },
        { aliases: { some: { alias: { contains: norm } } } },
      ] } : {}),
    },
    select: { id: true, officialName: true, sourceType: true, productCategory: true, vehicleType: true, fuelType: true, powertrain: true, engineType: true, imageUrl: true, internalCategoryCode: true, catalogVersion: true, productUrl: true },
    orderBy: [{ productCategory: 'asc' }, { officialName: 'asc' }],
    take: 200,
  });
  const categories = await prisma.officialVehicleModel.findMany({ where: { status: 'ACTIVE', productCategory: { not: null } }, distinct: ['productCategory'], select: { productCategory: true } });
  res.json({ items, categories: categories.map((c) => c.productCategory) });
});

// ───────── Vehicles ─────────
const vehicleSchema = z.object({
  vin: z.string().trim().min(5).max(40),
  registration: zOptStr(40),
  modelId: z.string().uuid().nullable().optional(),
  customModel: z.object({
    name: z.string().trim().min(2).max(120), vehicleType: zOptStr(100), fuelType: zOptStr(60), engineType: zOptStr(120),
    description: zOptStr(1000), reason: zOptStr(500),
  }).optional(),
  vehicleType: zOptStr(100), engineNumber: zOptStr(60), motorNumber: zOptStr(60), batteryInfo: zOptStr(200),
  fleetNumber: zOptStr(60), color: zOptStr(60), fuelType: zOptStr(60),
  powertrain: z.enum(['ICE', 'EV', 'HYBRID', 'UNKNOWN']).optional(),
  customerId: z.string().uuid().nullable().optional(),
  warrantyStart: zOptDate, warrantyEnd: zOptDate,
  odometer: z.number().int().min(0).max(10_000_000).nullable().optional(),
  location: zOptStr(200), attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(), notes: zOptStr(2000),
  dealerId: z.string().uuid().optional(),
});

/** Resolve model fields for a vehicle: official/approved model or a new custom-model request. */
export async function resolveModel(tx: Tx, ctx: Ctx, dealerId: string, body: { modelId?: string | null; customModel?: z.infer<typeof vehicleSchema>['customModel'] }) {
  if (body.modelId) {
    const m = await tx.officialVehicleModel.findUnique({ where: { id: body.modelId } });
    if (!m || m.status === 'INACTIVE') throw badRequest('Selected vehicle model is not available');
    return {
      modelId: m.id, modelSourceType: m.sourceType, modelNameSnapshot: m.officialName, modelCatalogVersion: m.catalogVersion,
      modelVerificationStatus: 'VERIFIED', customModelRequestId: null,
      defaults: { vehicleType: m.vehicleType, fuelType: m.fuelType, powertrain: m.powertrain },
    };
  }
  if (body.customModel) {
    const cm = body.customModel;
    const req = await tx.customModelRequest.create({
      data: { dealerId, submittedName: cm.name, vehicleType: cm.vehicleType, fuelType: cm.fuelType, engineType: cm.engineType, description: cm.description, reason: cm.reason, submittedById: ctx.user.id },
    });
    await audit(tx, ctx, { action: 'CREATE', entity: 'CustomModelRequest', entityId: req.id, dealerId, after: req });
    return {
      modelId: null, modelSourceType: 'CUSTOM' as const, modelNameSnapshot: cm.name, modelCatalogVersion: null,
      modelVerificationStatus: 'UNVERIFIED', customModelRequestId: req.id,
      defaults: { vehicleType: cm.vehicleType ?? null, fuelType: cm.fuelType ?? null, powertrain: undefined },
    };
  }
  throw badRequest('Select a vehicle model from the official catalog, or choose OTHER / MODEL NOT LISTED');
}

masterRouter.get('/vehicles', requirePerm('vehicle.view'), async (req, res) => {
  const ctx = req.ctx!;
  const q = qstr(req.query.q);
  const customerId = qstr(req.query.customerId);
  const { skip, take, page, pageSize } = paging(req.query);
  const where: Prisma.VehicleWhereInput = {
    dealerId: { in: ctx.dealerIds }, deletedAt: null,
    ...(customerId ? { customerId } : {}),
    ...(q ? { OR: [{ vin: { contains: q, mode: 'insensitive' } }, { registration: { contains: q, mode: 'insensitive' } }, { modelNameSnapshot: { contains: q, mode: 'insensitive' } }, { fleetNumber: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  const [items, total] = await db(ctx, (tx) => Promise.all([
    tx.vehicle.findMany({ where, skip, take, orderBy: { updatedAt: 'desc' }, include: { customer: { select: { id: true, name: true } } } }),
    tx.vehicle.count({ where }),
  ]));
  res.json({ items, total, page, pageSize });
});

masterRouter.get('/vehicles/:id', requirePerm('vehicle.view'), async (req, res) => {
  const ctx = req.ctx!;
  const v = await db(ctx, async (tx) => {
    const v = await tx.vehicle.findFirst({
      where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds }, deletedAt: null },
      include: { customer: true, jobs: { orderBy: { receivedAt: 'desc' }, include: { diagnoses: true, tasks: true } } },
    });
    if (!v) return null;
    const customRequest = v.customModelRequestId ? await tx.customModelRequest.findUnique({ where: { id: v.customModelRequestId } }) : null;
    return { ...v, customRequest };
  });
  if (!v) throw notFound();
  res.json(v);
});

masterRouter.post('/vehicles', requirePerm('vehicle.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(vehicleSchema, req.body);
  const dealerId = writeDealerId(ctx, body.dealerId);
  const vin = normalizeIdent(body.vin);
  const v = await db(ctx, async (tx) => {
    if (await tx.vehicle.findFirst({ where: { dealerId, vin } })) throw conflict('A vehicle with this VIN already exists in your dealer records');
    if (body.customerId && !(await tx.customer.findFirst({ where: { id: body.customerId, dealerId } }))) throw badRequest('Customer not found');
    const m = await resolveModel(tx, ctx, dealerId, body);
    const { customModel: _c, modelId: _m, dealerId: _d, ...rest } = body;
    const v = await tx.vehicle.create({
      data: {
        ...rest, dealerId, vin, registration: body.registration ? body.registration.toUpperCase() : null,
        modelId: m.modelId, modelSourceType: m.modelSourceType, modelNameSnapshot: m.modelNameSnapshot,
        modelCatalogVersion: m.modelCatalogVersion, modelVerificationStatus: m.modelVerificationStatus, customModelRequestId: m.customModelRequestId,
        vehicleType: body.vehicleType ?? m.defaults.vehicleType, fuelType: body.fuelType ?? m.defaults.fuelType,
        powertrain: body.powertrain ?? m.defaults.powertrain ?? 'UNKNOWN',
        attributes: body.attributes ?? undefined,
      },
    });
    await audit(tx, ctx, { action: 'CREATE', entity: 'Vehicle', entityId: v.id, dealerId, after: v });
    return v;
  });
  res.status(201).json(v);
});

masterRouter.patch('/vehicles/:id', requirePerm('vehicle.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(vehicleSchema.partial().omit({ dealerId: true }), req.body);
  const v = await db(ctx, async (tx) => {
    const before = await tx.vehicle.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds }, deletedAt: null } });
    if (!before) throw notFound();
    const { customModel, modelId, ...rest } = body;
    const data: Record<string, unknown> = { ...rest, attributes: body.attributes ?? undefined };
    if (rest.vin) {
      data.vin = normalizeIdent(rest.vin);
      if (data.vin !== before.vin && (await tx.vehicle.findFirst({ where: { dealerId: before.dealerId, vin: data.vin as string } }))) throw conflict('VIN already exists');
    }
    if (rest.registration) data.registration = rest.registration.toUpperCase();
    if (modelId !== undefined || customModel) {
      const m = await resolveModel(tx, ctx, before.dealerId, { modelId, customModel });
      Object.assign(data, {
        modelId: m.modelId, modelSourceType: m.modelSourceType, modelNameSnapshot: m.modelNameSnapshot, modelCatalogVersion: m.modelCatalogVersion,
        modelVerificationStatus: m.modelVerificationStatus, customModelRequestId: m.customModelRequestId,
      });
    }
    if (body.customerId && !(await tx.customer.findFirst({ where: { id: body.customerId, dealerId: before.dealerId } }))) throw badRequest('Customer not found');
    const v = await tx.vehicle.update({ where: { id: before.id }, data });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'Vehicle', entityId: v.id, dealerId: v.dealerId, before, after: v });
    return v;
  });
  res.json(v);
});

// ───────── Fleet overview (regional) ─────────
masterRouter.get('/fleet-overview', requirePerm('customer.view'), async (req, res) => {
  const ctx = req.ctx!;
  const data = await db(ctx, async (tx) => {
    const customers = await tx.customer.findMany({
      where: { dealerId: { in: ctx.dealerIds }, deletedAt: null, type: { in: ['FLEET', 'CORPORATE', 'GOVERNMENT'] } },
      include: { vehicles: { where: { deletedAt: null }, select: { id: true, modelNameSnapshot: true, location: true, warrantyEnd: true } } },
    });
    const ids = customers.map((c) => c.id);
    const jobs = await tx.serviceJob.findMany({
      where: { customerId: { in: ids }, status: { not: 'DRAFT' } },
      select: { id: true, customerId: true, receivedAt: true, closedAt: true, priority: true, vehicleDown: true, status: true, deliveredAt: true },
    });
    const repeats = await tx.repeatRepairCandidate.findMany({ where: { dealerId: { in: ctx.dealerIds }, status: { in: ['CANDIDATE', 'CONFIRMED'] } }, select: { jobId: true } });
    const repeatJobIds = new Set(repeats.map((r) => r.jobId));
    const now = Date.now();
    return customers.map((c) => {
      const cj = jobs.filter((j) => j.customerId === c.id);
      const open = cj.filter((j) => !j.closedAt);
      const downtimeDays = cj.reduce((s, j) => s + ((j.closedAt?.getTime() ?? now) - j.receivedAt.getTime()) / 86400000, 0);
      const models: Record<string, number> = {};
      for (const v of c.vehicles) models[v.modelNameSnapshot] = (models[v.modelNameSnapshot] ?? 0) + 1;
      return {
        id: c.id, dealerId: c.dealerId, name: c.name, type: c.type, taxId: c.taxId, importance: c.importance,
        totalVehicles: c.vehicles.length, models, locations: [...new Set(c.vehicles.map((v) => v.location).filter(Boolean))],
        totalJobs: cj.length, inWorkshop: open.length,
        critical: open.filter((j) => j.vehicleDown || j.priority === 'CRITICAL').length,
        repeatRepairs: cj.filter((j) => repeatJobIds.has(j.id)).length,
        underWarranty: c.vehicles.filter((v) => v.warrantyEnd && v.warrantyEnd.getTime() > now).length,
        downtimeDays: Math.round(downtimeDays * 10) / 10,
      };
    }).sort((a, b) => b.downtimeDays - a.downtimeDays);
  });
  res.json({ items: data });
});

// ───────── Custom model submissions (dealer view) ─────────
masterRouter.get('/custom-models', async (req, res) => {
  const ctx = req.ctx!;
  const items = await db(ctx, (tx) => tx.customModelRequest.findMany({ where: { dealerId: { in: ctx.dealerIds } }, orderBy: { createdAt: 'desc' }, take: 200 }));
  res.json({ items });
});

export async function technicianIdsValid(tx: Tx, dealerId: string, ids: (string | null | undefined)[]) {
  const list = ids.filter(Boolean) as string[];
  if (!list.length) return;
  const n = await tx.user.count({ where: { id: { in: list }, dealerId } });
  if (n !== new Set(list).size) throw badRequest('Assigned staff member does not belong to this dealer');
}

void withSystem;
