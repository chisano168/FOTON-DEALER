import { Router } from 'express';
import { z } from 'zod';
import { prisma, withSystem, type Tx } from '../db.js';
import { config } from '../config.js';
import { parse, qstr, zOptStr } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { db, requirePerm, type Ctx } from '../auth/context.js';
import { applyCatalogSync, normalizeModelName, runCatalogSync } from '../services/catalog.js';

export const catalogRouter = Router();

catalogRouter.get('/models', requirePerm('catalog.manage'), async (_req, res) => {
  const [items, counts] = await Promise.all([
    prisma.officialVehicleModel.findMany({ include: { aliases: true, internalCategory: true }, orderBy: [{ status: 'asc' }, { productCategory: 'asc' }, { officialName: 'asc' }] }),
    withSystem((tx) => tx.vehicle.groupBy({ by: ['modelId'], _count: true })),
  ]);
  const cm = new Map(counts.map((c) => [c.modelId, c._count]));
  res.json({ items: items.map((m) => ({ ...m, vehicleCount: cm.get(m.id) ?? 0 })), sourceUrl: config.catalogSourceUrl });
});

/** Manual transcription of an official model page (fallback when automated sync cannot read the site). */
catalogRouter.post('/models', requirePerm('catalog.manage'), async (req, res) => {
  const ctx = req.ctx!;
  const origin = new URL(config.catalogSourceUrl).origin;
  const body = parse(z.object({
    officialName: z.string().trim().min(2).max(120),
    productUrl: z.string().url().refine((u) => new URL(u).origin === origin, `Product URL must be on the official site (${origin})`),
    productCategory: zOptStr(120), vehicleType: zOptStr(120), engineType: zOptStr(200), fuelType: zOptStr(80),
    powertrain: z.enum(['ICE', 'EV', 'HYBRID', 'UNKNOWN']).default('UNKNOWN'), imageUrl: zOptStr(500), brochureUrl: zOptStr(500),
    internalCategoryCode: zOptStr(40), specs: z.record(z.string(), z.string().max(300)).optional(),
  }), req.body);
  const m = await withSystem(async (tx) => {
    const sourceKey = new URL(body.productUrl).pathname.replace(/\/+$/, '').replace(/^\/(th|en)\//, '/');
    if (await tx.officialVehicleModel.findUnique({ where: { sourceKey } })) throw conflict('This official product page is already in the catalog');
    const m = await tx.officialVehicleModel.create({
      data: { ...body, specs: { ...(body.specs ?? {}), _entry: 'manual transcription from official page' }, sourceKey, normalizedName: normalizeModelName(body.officialName), sourceType: 'OFFICIAL', sourceWebsite: origin, lastVerifiedAt: new Date(), status: 'ACTIVE' },
    });
    await audit(tx, ctx, { action: 'CREATE_MANUAL', entity: 'OfficialVehicleModel', entityId: m.id, after: m });
    return m;
  });
  res.status(201).json(m);
});

catalogRouter.patch('/models/:id', requirePerm('catalog.manage'), async (req, res) => {
  const ctx = req.ctx!;
  // Official source fields are owned by the sync; admins only change internal classification and status.
  const body = parse(z.object({ internalCategoryCode: z.string().max(40).nullable().optional(), status: z.enum(['ACTIVE', 'INACTIVE', 'PENDING_REVIEW']).optional() }), req.body);
  const m = await withSystem(async (tx) => {
    const before = await tx.officialVehicleModel.findUnique({ where: { id: req.params.id as string } });
    if (!before) throw notFound();
    const m = await tx.officialVehicleModel.update({ where: { id: before.id }, data: body });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'OfficialVehicleModel', entityId: m.id, before, after: m });
    return m;
  });
  res.json(m);
});

catalogRouter.get('/categories', async (_req, res) => {
  res.json({ items: await prisma.internalCategory.findMany({ orderBy: { sortOrder: 'asc' } }) });
});

// ───────── Synchronization ─────────
catalogRouter.post('/sync', requirePerm('catalog.manage'), async (req, res) => {
  const ctx = req.ctx!;
  const running = await prisma.catalogSyncRun.findFirst({ where: { status: 'RUNNING', startedAt: { gt: new Date(Date.now() - 30 * 60000) } } });
  if (running) throw conflict('A synchronization is already running');
  // Run in background; the client polls the run list.
  void runCatalogSync(ctx, 'MANUAL').catch((e) => console.error('[catalog] sync error', e));
  res.status(202).json({ ok: true });
});

catalogRouter.get('/sync-runs', requirePerm('catalog.manage'), async (_req, res) => {
  const items = await prisma.catalogSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30 });
  const lastApplied = items.find((i) => i.status === 'APPLIED');
  res.json({ items, lastAppliedAt: lastApplied?.appliedAt ?? null });
});

catalogRouter.post('/sync-runs/:id/apply', requirePerm('catalog.manage'), async (req, res) => {
  const { deactivateMissing } = parse(z.object({ deactivateMissing: z.boolean().default(false) }), req.body);
  try {
    res.json(await applyCatalogSync(req.ctx!, req.params.id as string, { deactivateMissing }));
  } catch (e) {
    throw badRequest((e as Error).message);
  }
});

catalogRouter.post('/sync-runs/:id/discard', requirePerm('catalog.manage'), async (req, res) => {
  await withSystem(async (tx) => {
    const r = await tx.catalogSyncRun.findUnique({ where: { id: req.params.id as string } });
    if (!r || r.status !== 'PREVIEW_READY') throw badRequest('Run is not a pending preview');
    await tx.catalogSyncRun.update({ where: { id: r.id }, data: { status: 'DISCARDED' } });
    await audit(tx, req.ctx!, { action: 'CATALOG_SYNC_DISCARD', entity: 'CatalogSyncRun', entityId: r.id });
  });
  res.json({ ok: true });
});

// ───────── Custom model review ─────────
catalogRouter.get('/custom-requests', requirePerm('model.review'), async (req, res) => {
  const ctx = req.ctx!;
  const status = qstr(req.query.status);
  if (status && !['PENDING_MODEL_REVIEW', 'INFO_REQUESTED', 'APPROVED', 'MAPPED', 'REJECTED'].includes(status)) throw badRequest('Unknown status filter');
  const items = await db(ctx, async (tx) => {
    const rows = await tx.customModelRequest.findMany({ where: { dealerId: { in: ctx.dealerIds }, ...(status ? { status: status as never } : {}) }, orderBy: { createdAt: 'desc' }, take: 300 });
    const vehicles = await tx.vehicle.groupBy({ by: ['customModelRequestId'], where: { customModelRequestId: { in: rows.map((r) => r.id) } }, _count: true });
    const dealers = new Map((await tx.dealer.findMany({ where: { id: { in: ctx.dealerIds } }, select: { id: true, code: true, name: true } })).map((d) => [d.id, d]));
    const vc = new Map(vehicles.map((v) => [v.customModelRequestId, v._count]));
    return rows.map((r) => ({ ...r, dealer: dealers.get(r.dealerId), vehicleCount: vc.get(r.id) ?? 0 }));
  });
  res.json({ items });
});

async function linkVehiclesToModel(tx: Tx, requestId: string, model: { id: string; sourceType: 'OFFICIAL' | 'REGIONAL_APPROVED' | 'CUSTOM'; catalogVersion: number }) {
  // Vehicles become standardized; their original name snapshot is kept for audit.
  const vs = await tx.vehicle.findMany({ where: { customModelRequestId: requestId }, select: { id: true } });
  await tx.vehicle.updateMany({ where: { customModelRequestId: requestId }, data: { modelId: model.id, modelSourceType: model.sourceType, modelVerificationStatus: 'VERIFIED', modelCatalogVersion: model.catalogVersion } });
  // Jobs recorded with no standardized model now aggregate under the reviewed model.
  await tx.serviceJob.updateMany({ where: { vehicleId: { in: vs.map((v) => v.id) }, modelIdSnapshot: null }, data: { modelIdSnapshot: model.id, modelSourceSnapshot: model.sourceType } });
  return vs.length;
}

catalogRouter.post('/custom-requests/:id/review', requirePerm('model.review'), async (req, res) => {
  const ctx: Ctx = req.ctx!;
  const body = parse(z.object({
    action: z.enum(['MAP', 'APPROVE_PROMOTE', 'REQUEST_INFO', 'REJECT']),
    modelId: z.string().uuid().optional(),
    standardizedName: z.string().trim().min(2).max(120).optional(),
    internalCategoryCode: z.string().max(40).optional(),
    note: z.string().trim().min(3).max(1000),
  }), req.body);
  const out = await db(ctx, async (tx) => {
    const r = await tx.customModelRequest.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!r) throw notFound();
    if (r.status === 'MAPPED' || r.status === 'APPROVED' || r.status === 'REJECTED') throw conflict('This submission has already been reviewed');
    let mappedModelId: string | null = null;
    let vehicles = 0;
    if (body.action === 'MAP') {
      if (!body.modelId) throw badRequest('Select the model to map to');
      const m = await tx.officialVehicleModel.findUnique({ where: { id: body.modelId } });
      if (!m) throw badRequest('Model not found');
      mappedModelId = m.id;
      vehicles = await linkVehiclesToModel(tx, r.id, m);
      const alias = normalizeModelName(r.submittedName);
      if (alias && alias !== m.normalizedName) await tx.modelAlias.upsert({ where: { alias }, create: { alias, original: r.submittedName, modelId: m.id, createdById: ctx.user.id }, update: {} });
    } else if (body.action === 'APPROVE_PROMOTE') {
      const name = body.standardizedName ?? r.submittedName;
      const m = await tx.officialVehicleModel.create({
        data: { sourceKey: `regional:${r.id}`, officialName: name, normalizedName: normalizeModelName(name), sourceType: 'REGIONAL_APPROVED', vehicleType: r.vehicleType, fuelType: r.fuelType, engineType: r.engineType, powertrain: /ev|electric|ไฟฟ้า/i.test(`${r.fuelType} ${name}`) ? 'EV' : 'UNKNOWN', internalCategoryCode: body.internalCategoryCode ?? null, status: 'ACTIVE', specs: { _entry: 'regional approved custom model', submittedName: r.submittedName } },
      });
      mappedModelId = m.id;
      vehicles = await linkVehiclesToModel(tx, r.id, m);
    } else if (body.action === 'REJECT' && !body.note) throw badRequest('Reason is required');
    const status = body.action === 'MAP' ? 'MAPPED' : body.action === 'APPROVE_PROMOTE' ? 'APPROVED' : body.action === 'REQUEST_INFO' ? 'INFO_REQUESTED' : 'REJECTED';
    const u = await tx.customModelRequest.update({ where: { id: r.id }, data: { status, mappedModelId, reviewNote: body.note, reviewedById: ctx.user.id, reviewedAt: new Date() } });
    if (r.submittedById) await tx.notification.create({ data: { userId: r.submittedById, dealerId: r.dealerId, title: `Custom model "${r.submittedName}": ${status}`, body: body.note, link: '/vehicles' } });
    await audit(tx, ctx, { action: `CUSTOM_MODEL_${status}`, entity: 'CustomModelRequest', entityId: r.id, dealerId: r.dealerId, before: r, after: { ...u, vehiclesLinked: vehicles } });
    return { ...u, vehiclesLinked: vehicles };
  });
  res.json(out);
});

// ───────── Aliases ─────────
catalogRouter.post('/aliases', requirePerm('catalog.manage'), async (req, res) => {
  const body = parse(z.object({ alias: z.string().trim().min(2).max(120), modelId: z.string().uuid() }), req.body);
  const a = await withSystem(async (tx) => {
    const norm = normalizeModelName(body.alias);
    if (await tx.modelAlias.findUnique({ where: { alias: norm } })) throw conflict('Alias already mapped');
    const a = await tx.modelAlias.create({ data: { alias: norm, original: body.alias, modelId: body.modelId, createdById: req.ctx!.user.id } });
    await audit(tx, req.ctx!, { action: 'CREATE', entity: 'ModelAlias', entityId: a.id, after: a });
    return a;
  });
  res.status(201).json(a);
});
catalogRouter.delete('/aliases/:id', requirePerm('catalog.manage'), async (req, res) => {
  await withSystem(async (tx) => {
    const a = await tx.modelAlias.findUnique({ where: { id: req.params.id as string } });
    if (!a) throw notFound();
    await tx.modelAlias.delete({ where: { id: a.id } });
    await audit(tx, req.ctx!, { action: 'DELETE', entity: 'ModelAlias', entityId: a.id, before: a });
  });
  res.json({ ok: true });
});
