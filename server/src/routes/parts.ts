import { Router } from 'express';
import { z } from 'zod';
import type { PartsOrderStatus, Prisma } from '@prisma/client';
import { parse, paging, qstr, zOptStr, zOptDate, zDate } from '../lib/http.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { agingDays, daysBetween } from '../lib/time.js';
import { db, requirePerm, writeDealerId } from '../auth/context.js';
import type { Tx } from '../db.js';
import { assertWritableJob, jobInScope, recordStatus, touchProgress, TRANSITIONS } from '../services/jobs.js';
import { queueAlertRun } from '../services/alerts.js';

export const partsRouter = Router();

const STATUSES = ['DRAFT', 'SUBMITTED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'BACKORDERED', 'DELAYED', 'CANCELLED'] as const;
const zStatus = z.enum(STATUSES);
/** FOTON RO numbers are external references: accept as typed (trimmed, upper-cased), never generated. */
const zRoNumber = z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9/_.-]+$/, 'RO number may contain letters, digits and / _ . - only').transform((s) => s.toUpperCase());

const lineSchema = z.object({
  partNumber: z.string().trim().min(2).max(60).transform((s) => s.toUpperCase()),
  description: zOptStr(300),
  qtyOrdered: z.number().int().min(1).max(100000),
  remarks: zOptStr(500),
});

function lineSummary(lines: { qtyOrdered: number; deliveries: { qty: number }[] }[]) {
  let ordered = 0, received = 0;
  for (const l of lines) { ordered += l.qtyOrdered; received += Math.min(l.qtyOrdered, l.deliveries.reduce((s, d) => s + d.qty, 0)); }
  return { ordered, received, outstanding: ordered - received };
}

/** Derive receipt status from deliveries (never downgrades a cancelled order). */
async function syncRoReceiptStatus(tx: Tx, roId: string) {
  const ro = await tx.fotonRo.findUniqueOrThrow({ where: { id: roId }, include: { lines: { include: { deliveries: true } } } });
  if (ro.status === 'CANCELLED') return ro;
  const s = lineSummary(ro.lines);
  let status: PartsOrderStatus = ro.status;
  if (s.ordered > 0 && s.outstanding === 0) status = 'FULLY_RECEIVED';
  else if (s.received > 0) status = 'PARTIALLY_RECEIVED';
  if (status !== ro.status) await tx.fotonRo.update({ where: { id: ro.id }, data: { status, statusUpdatedAt: new Date() } });
  return ro;
}

// ───────── FOTON RO ─────────
partsRouter.get('/ros', requirePerm('parts.view'), async (req, res) => {
  const ctx = req.ctx!;
  const { skip, take, page, pageSize } = paging(req.query);
  const q = qstr(req.query.q);
  const status = qstr(req.query.status);
  const where: Prisma.FotonRoWhereInput = {
    dealerId: { in: ctx.dealerIds },
    ...(status ? { status: { in: status.split(',') as PartsOrderStatus[] } } : {}),
    ...(req.query.outstanding === '1' ? { status: { notIn: ['FULLY_RECEIVED', 'CANCELLED'] } } : {}),
    ...(q ? { OR: [
      { roNumber: { contains: q, mode: 'insensitive' } },
      { lines: { some: { partNumber: { contains: q, mode: 'insensitive' } } } },
      { job: { jobNo: { contains: q, mode: 'insensitive' } } },
      { job: { vehicle: { vin: { contains: q, mode: 'insensitive' } } } },
    ] } : {}),
  };
  const [items, total] = await db(ctx, (tx) => Promise.all([
    tx.fotonRo.findMany({ where, skip, take, orderBy: { submittedAt: 'desc' }, include: { lines: { include: { deliveries: true } }, job: { select: { id: true, jobNo: true, status: true, receivedAt: true, closedAt: true, vehicle: { select: { vin: true, registration: true, modelNameSnapshot: true } } } }, pos: { select: { poNumber: true } } } }),
    tx.fotonRo.count({ where }),
  ]));
  res.json({ items: items.map((r) => ({ ...r, summary: lineSummary(r.lines) })), total, page, pageSize });
});

partsRouter.post('/jobs/:jobId/ros', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    roNumber: zRoNumber, submittedAt: zDate, expectedArrivalAt: zOptDate, status: zStatus.default('SUBMITTED'), remarks: zOptStr(1000),
    lines: z.array(lineSchema).min(1).max(100), setJobWaitingParts: z.boolean().default(true),
  }), req.body);
  const ro = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.jobId as string);
    assertWritableJob(j);
    if (body.submittedAt.getTime() > Date.now() + 10 * 60000) throw badRequest('Order submission date cannot be in the future');
    const dup = await tx.fotonRo.findFirst({ where: { dealerId: j.dealerId, roNumber: body.roNumber, jobId: j.id } });
    if (dup) throw conflict('This FOTON RO number is already recorded on this job');
    const ro = await tx.fotonRo.create({
      data: {
        dealerId: j.dealerId, jobId: j.id, vehicleId: j.vehicleId, roNumber: body.roNumber, submittedAt: body.submittedAt, expectedArrivalAt: body.expectedArrivalAt ?? null,
        status: body.status, remarks: body.remarks, createdById: ctx.user.id,
        confirmedAt: ['CONFIRMED', 'PROCESSING', 'SHIPPED'].includes(body.status) ? new Date() : null,
        lines: { create: body.lines.map((l) => ({ ...l, dealerId: j.dealerId })) },
      },
      include: { lines: true },
    });
    if (body.setJobWaitingParts && j.status !== 'WAITING_PARTS' && TRANSITIONS[j.status].includes('WAITING_PARTS')) await recordStatus(tx, ctx, j, 'WAITING_PARTS', `Parts ordered — FOTON RO ${ro.roNumber}`);
    await touchProgress(tx, j.id);
    await audit(tx, ctx, { action: 'CREATE', entity: 'FotonRo', entityId: ro.id, dealerId: j.dealerId, after: ro });
    return ro;
  });
  queueAlertRun();
  res.status(201).json(ro);
});

partsRouter.patch('/ros/:id', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    status: zStatus, expectedArrivalAt: zOptDate, confirmedAt: zOptDate, shippedAt: zOptDate, remarks: zOptStr(1000), roNumber: zRoNumber,
  }).partial(), req.body);
  const ro = await db(ctx, async (tx) => {
    const before = await tx.fotonRo.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    const data: Prisma.FotonRoUpdateInput = { ...body, statusUpdatedAt: new Date() };
    if (body.status === 'CONFIRMED' && !before.confirmedAt && !body.confirmedAt) data.confirmedAt = new Date();
    if (body.status === 'SHIPPED' && !before.shippedAt && !body.shippedAt) data.shippedAt = new Date();
    const ro = await tx.fotonRo.update({ where: { id: before.id }, data });
    await touchProgress(tx, before.jobId);
    await audit(tx, ctx, { action: 'UPDATE', entity: 'FotonRo', entityId: ro.id, dealerId: ro.dealerId, before, after: ro });
    return ro;
  });
  queueAlertRun();
  res.json(ro);
});

partsRouter.post('/ros/:id/lines', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(lineSchema, req.body);
  const line = await db(ctx, async (tx) => {
    const ro = await tx.fotonRo.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!ro) throw notFound();
    const l = await tx.partsOrderLine.create({ data: { ...body, dealerId: ro.dealerId, roId: ro.id } });
    await audit(tx, ctx, { action: 'CREATE', entity: 'PartsOrderLine', entityId: l.id, dealerId: ro.dealerId, after: l });
    return l;
  });
  res.status(201).json(line);
});

partsRouter.patch('/lines/:id', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(lineSchema.partial().extend({ incorrectPart: z.boolean().optional() }), req.body);
  const line = await db(ctx, async (tx) => {
    const before = await tx.partsOrderLine.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    const l = await tx.partsOrderLine.update({ where: { id: before.id }, data: body });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'PartsOrderLine', entityId: l.id, dealerId: l.dealerId, before, after: l });
    await syncRoReceiptStatus(tx, l.roId);
    return l;
  });
  queueAlertRun();
  res.json(line);
});

/** Record a (partial) receipt against an RO line. Supports multiple delivery dates. */
partsRouter.post('/lines/:id/deliveries', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({ receivedAt: zDate, qty: z.number().int().min(1).max(100000), notes: zOptStr(500) }), req.body);
  const out = await db(ctx, async (tx) => {
    const line = await tx.partsOrderLine.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } }, include: { deliveries: true, ro: true } });
    if (!line) throw notFound();
    if (line.ro.status === 'CANCELLED') throw conflict('RO is cancelled');
    const already = line.deliveries.reduce((s, d) => s + d.qty, 0);
    if (already + body.qty > line.qtyOrdered) throw badRequest(`Quantity exceeds outstanding (${line.qtyOrdered - already})`);
    if (body.receivedAt < line.ro.submittedAt) throw badRequest('Receipt date cannot be before order submission');
    if (body.receivedAt.getTime() > Date.now() + 10 * 60000) throw badRequest('Receipt date cannot be in the future');
    const d = await tx.partsDelivery.create({ data: { ...body, dealerId: line.dealerId, lineId: line.id, receivedById: ctx.user.id } });
    if (!line.ro.shippedAt) await tx.fotonRo.update({ where: { id: line.roId }, data: { shippedAt: body.receivedAt } });
    await syncRoReceiptStatus(tx, line.roId);
    // When every RO on the job is fully received, move WAITING_PARTS → PARTS_RECEIVED
    const job = await tx.serviceJob.findUniqueOrThrow({ where: { id: line.ro.jobId }, include: { ros: { include: { lines: { include: { deliveries: true } } } } } });
    const allIn = job.ros.filter((r) => r.status !== 'CANCELLED').every((r) => lineSummary(r.lines).outstanding === 0);
    if (allIn && job.status === 'WAITING_PARTS') await recordStatus(tx, ctx, job, 'PARTS_RECEIVED', 'All ordered parts received');
    await touchProgress(tx, job.id);
    await audit(tx, ctx, { action: 'RECEIVE', entity: 'PartsDelivery', entityId: d.id, dealerId: line.dealerId, after: d });
    return d;
  });
  queueAlertRun();
  res.status(201).json(out);
});

// ───────── Dealer purchase orders (separate from FOTON RO) ─────────
const poSchema = z.object({
  poNumber: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
  poDate: zDate, supplier: z.string().trim().min(2).max(200), supplierContact: zOptStr(200),
  roId: z.string().uuid().nullable().optional(), jobId: z.string().uuid().nullable().optional(),
  partNumber: z.string().trim().min(2).max(60).transform((s) => s.toUpperCase()), quantity: z.number().int().min(1),
  expectedArrivalAt: zOptDate, actualArrivalAt: zOptDate,
  cost: z.number().min(0).max(1e10).nullable().optional(), status: zStatus.default('SUBMITTED'), remarks: zOptStr(1000),
});

partsRouter.get('/pos', requirePerm('parts.view'), async (req, res) => {
  const ctx = req.ctx!;
  const q = qstr(req.query.q);
  const { skip, take, page, pageSize } = paging(req.query);
  const where: Prisma.DealerPurchaseOrderWhereInput = {
    dealerId: { in: ctx.dealerIds },
    ...(q ? { OR: [{ poNumber: { contains: q, mode: 'insensitive' } }, { partNumber: { contains: q, mode: 'insensitive' } }, { supplier: { contains: q, mode: 'insensitive' } }, { ro: { roNumber: { contains: q, mode: 'insensitive' } } }] } : {}),
  };
  const canCost = ctx.perms.has('parts.write') || ctx.isRegional;
  const [items, total] = await db(ctx, (tx) => Promise.all([
    tx.dealerPurchaseOrder.findMany({ where, skip, take, orderBy: { poDate: 'desc' }, include: { ro: { select: { roNumber: true } }, job: { select: { id: true, jobNo: true } } } }),
    tx.dealerPurchaseOrder.count({ where }),
  ]));
  res.json({ items: items.map((p) => ({ ...p, cost: canCost ? p.cost : null })), total, page, pageSize });
});

partsRouter.post('/pos', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(poSchema, req.body);
  const dealerId = writeDealerId(ctx);
  const po = await db(ctx, async (tx) => {
    if (body.roId && !(await tx.fotonRo.findFirst({ where: { id: body.roId, dealerId } }))) throw badRequest('RO not found');
    if (body.jobId && !(await tx.serviceJob.findFirst({ where: { id: body.jobId, dealerId } }))) throw badRequest('Job not found');
    const po = await tx.dealerPurchaseOrder.create({ data: { ...body, dealerId, createdById: ctx.user.id } });
    await audit(tx, ctx, { action: 'CREATE', entity: 'DealerPurchaseOrder', entityId: po.id, dealerId, after: po });
    return po;
  });
  queueAlertRun();
  res.status(201).json(po);
});

partsRouter.patch('/pos/:id', requirePerm('parts.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(poSchema.partial(), req.body);
  const po = await db(ctx, async (tx) => {
    const before = await tx.dealerPurchaseOrder.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    if (body.roId && !(await tx.fotonRo.findFirst({ where: { id: body.roId, dealerId: before.dealerId } }))) throw badRequest('RO not found');
    const po = await tx.dealerPurchaseOrder.update({ where: { id: before.id }, data: body });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'DealerPurchaseOrder', entityId: po.id, dealerId: po.dealerId, before, after: po });
    return po;
  });
  queueAlertRun();
  res.json(po);
});

// ───────── Parts waiting dashboard ─────────
partsRouter.get('/waiting', requirePerm('parts.view'), async (req, res) => {
  const ctx = req.ctx!;
  const now = new Date();
  const rows = await db(ctx, async (tx) => {
    const ros = await tx.fotonRo.findMany({
      where: { dealerId: { in: ctx.dealerIds }, status: { notIn: ['FULLY_RECEIVED', 'CANCELLED'] }, job: { closedAt: null } },
      include: { lines: { include: { deliveries: true } }, job: { include: { vehicle: { select: { vin: true, registration: true, modelNameSnapshot: true } }, customer: { select: { name: true } } } } },
      orderBy: { submittedAt: 'asc' },
    });
    const dealers = new Map((await tx.dealer.findMany({ where: { id: { in: ctx.dealerIds } }, select: { id: true, code: true, name: true } })).map((d) => [d.id, d]));
    return ros.flatMap((ro) => ro.lines.map((l) => {
      const rec = l.deliveries.reduce((s, d) => s + d.qty, 0);
      return {
        dealer: dealers.get(ro.dealerId), jobId: ro.jobId, jobNo: ro.job.jobNo, jobStatus: ro.job.status, vehicleDown: ro.job.vehicleDown,
        vin: ro.job.vehicle.vin, registration: ro.job.vehicle.registration, model: ro.job.modelNameSnapshot ?? ro.job.vehicle.modelNameSnapshot, customer: ro.job.customer?.name,
        agingDays: agingDays(ro.job.receivedAt, now), roId: ro.id, roNumber: ro.roNumber, roStatus: ro.status, submittedAt: ro.submittedAt, expectedArrivalAt: ro.expectedArrivalAt,
        overdue: !!ro.expectedArrivalAt && ro.expectedArrivalAt < now, daysSinceOrder: Math.floor(daysBetween(ro.submittedAt, now)),
        lineId: l.id, partNumber: l.partNumber, description: l.description, qtyOrdered: l.qtyOrdered, qtyReceived: rec, qtyOutstanding: Math.max(0, l.qtyOrdered - rec), incorrectPart: l.incorrectPart,
      };
    })).filter((r) => r.qtyOutstanding > 0);
  });
  res.json({ items: rows });
});

// ───────── Parts lead time (actual dates only) ─────────
partsRouter.get('/lead-time', requirePerm('parts.view'), async (req, res) => {
  const ctx = req.ctx!;
  const from = qstr(req.query.from) ? new Date(`${qstr(req.query.from)}T00:00:00+07:00`) : new Date(Date.now() - 90 * 86400000);
  const data = await db(ctx, async (tx) => {
    const ros = await tx.fotonRo.findMany({ where: { dealerId: { in: ctx.dealerIds }, submittedAt: { gte: from }, status: { not: 'CANCELLED' } }, include: { lines: { include: { deliveries: true } } } });
    const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
    const sub2conf: number[] = [], conf2ship: number[] = [], ship2rec: number[] = [], total: number[] = [];
    const perDealer = new Map<string, number[]>();
    for (const ro of ros) {
      const firstRec = ro.lines.flatMap((l) => l.deliveries.map((d) => d.receivedAt)).sort((a, b) => a.getTime() - b.getTime());
      const full = ro.status === 'FULLY_RECEIVED' ? firstRec[firstRec.length - 1] : null;
      if (ro.confirmedAt) sub2conf.push(daysBetween(ro.submittedAt, ro.confirmedAt));
      if (ro.confirmedAt && ro.shippedAt) conf2ship.push(daysBetween(ro.confirmedAt, ro.shippedAt));
      if (ro.shippedAt && full) ship2rec.push(daysBetween(ro.shippedAt, full));
      if (full) {
        const t = daysBetween(ro.submittedAt, full);
        total.push(t);
        perDealer.set(ro.dealerId, [...(perDealer.get(ro.dealerId) ?? []), t]);
      }
    }
    return {
      sample: { ros: ros.length, completed: total.length },
      averageDays: { submissionToConfirmation: avg(sub2conf), confirmationToShipment: avg(conf2ship), shipmentToReceipt: avg(ship2rec), total: avg(total) },
      byDealer: [...perDealer.entries()].map(([dealerId, xs]) => ({ dealerId, avgTotalDays: avg(xs), completed: xs.length })),
      note: 'Calculated only from recorded actual dates. Orders without the relevant dates are excluded from each stage.',
    };
  });
  res.json(data);
});
