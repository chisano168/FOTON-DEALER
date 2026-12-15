import { Router } from 'express';
import { z } from 'zod';
import type { JobStatus, Prisma } from '@prisma/client';
import { parse, paging, qstr, zOptStr, zOptDate, zDate } from '../lib/http.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { addDays, agingDays, bkkDate, bkkStartOfDay } from '../lib/time.js';
import { db, requirePerm, writeDealerId, type Ctx } from '../auth/context.js';
import type { Tx } from '../db.js';
import { OPEN_STATUSES, TRANSITIONS, assertWritableJob, changeStatus, jobInScope, nextJobNo, recordStatus, touchProgress } from '../services/jobs.js';
import { technicianIdsValid } from './master.js';
import { createFollowUpsForDelivery } from '../services/followups.js';
import { detectRepeatCandidates } from '../services/repeat.js';
import { queueAlertRun } from '../services/alerts.js';
import { getSetting } from '../services/settings.js';

export const jobsRouter = Router();

const PRIORITY = z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']);
const STATUS = z.enum(Object.keys(TRANSITIONS) as [JobStatus, ...JobStatus[]]);

// ───────── List / Kanban ─────────
function jobFilters(ctx: Ctx, q: Record<string, unknown>): Prisma.ServiceJobWhereInput {
  const dealerId = qstr(q.dealerId);
  const where: Prisma.ServiceJobWhereInput = { dealerId: dealerId && ctx.dealerIds.includes(dealerId) ? dealerId : { in: ctx.dealerIds } };
  const status = qstr(q.status);
  if (status) where.status = { in: status.split(',') as JobStatus[] };
  else if (q.includeDrafts !== '1') where.status = { not: 'DRAFT' };
  if (q.open === '1') where.closedAt = null;
  if (qstr(q.serviceCenterId)) where.serviceCenterId = qstr(q.serviceCenterId);
  if (qstr(q.priority)) where.priority = qstr(q.priority) as never;
  if (qstr(q.modelId)) where.modelIdSnapshot = qstr(q.modelId);
  if (qstr(q.customerType)) where.customer = { type: qstr(q.customerType) as never };
  if (qstr(q.technicianId)) where.OR = [{ tasks: { some: { technicianId: qstr(q.technicianId) } } }, { diagnoses: { some: { technicianId: qstr(q.technicianId) } } }];
  if (q.vehicleDown === '1') where.vehicleDown = true;
  const agingMin = Number(q.agingMin);
  // Aging = Bangkok calendar days since reception: received before the start of (today - agingMin + 1).
  if (agingMin > 0) where.receivedAt = { lt: bkkStartOfDay(addDays(bkkDate(), -agingMin + 1)) };
  const search = qstr(q.q);
  if (search) {
    where.AND = [{ OR: [
      { jobNo: { contains: search, mode: 'insensitive' } },
      { vehicle: { vin: { contains: search, mode: 'insensitive' } } },
      { vehicle: { registration: { contains: search, mode: 'insensitive' } } },
      { customer: { name: { contains: search, mode: 'insensitive' } } },
      { complaint: { contains: search, mode: 'insensitive' } },
    ] }];
  }
  return where;
}

const listInclude = {
  vehicle: { select: { id: true, vin: true, registration: true, modelNameSnapshot: true, modelSourceType: true, powertrain: true } },
  customer: { select: { id: true, name: true, type: true } },
  delays: { where: { resolvedAt: null }, select: { categoryCode: true, nextAction: true, nextActionDueAt: true, expectedResolutionAt: true, responsibleName: true } },
  ros: { select: { roNumber: true, status: true, expectedArrivalAt: true } },
} satisfies Prisma.ServiceJobInclude;

export function decorateJob<T extends { receivedAt: Date; closedAt: Date | null; deliveredAt?: Date | null }>(j: T) {
  return { ...j, agingDays: agingDays(j.receivedAt, j.closedAt ?? new Date()) };
}

jobsRouter.get('/', requirePerm('job.view'), async (req, res) => {
  const ctx = req.ctx!;
  const { skip, take, page, pageSize } = paging(req.query);
  const where = jobFilters(ctx, req.query);
  const sort = qstr(req.query.sort) ?? 'receivedAt';
  const orderBy: Prisma.ServiceJobOrderByWithRelationInput = sort === 'updated' ? { lastProgressAt: 'desc' } : sort === 'oldest' ? { receivedAt: 'asc' } : { receivedAt: 'desc' };
  const [items, total] = await db(ctx, (tx) => Promise.all([
    tx.serviceJob.findMany({ where, skip, take, orderBy, include: listInclude }),
    tx.serviceJob.count({ where }),
  ]));
  res.json({ items: items.map(decorateJob), total, page, pageSize });
});

jobsRouter.get('/kanban', requirePerm('job.view'), async (req, res) => {
  const ctx = req.ctx!;
  const where = { ...jobFilters(ctx, req.query), closedAt: null, status: { in: OPEN_STATUSES } };
  const items = await db(ctx, (tx) => tx.serviceJob.findMany({
    where, orderBy: { receivedAt: 'asc' }, take: 500,
    include: { ...listInclude, tasks: { where: { status: { in: ['PENDING', 'IN_PROGRESS'] } }, select: { technicianId: true, status: true } } },
  }));
  res.json({ columns: OPEN_STATUSES, items: items.map(decorateJob), transitions: TRANSITIONS });
});

// ───────── Detail ─────────
jobsRouter.get('/:id', requirePerm('job.view'), async (req, res) => {
  const ctx = req.ctx!;
  const job = await db(ctx, async (tx) => {
    const j = await tx.serviceJob.findFirst({
      where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } },
      include: {
        vehicle: true, customer: true, inspection: true,
        statusHistory: { orderBy: { changedAt: 'asc' } },
        diagnoses: { orderBy: { diagnosedAt: 'asc' } },
        tasks: { orderBy: { createdAt: 'asc' } },
        delays: { orderBy: { startedAt: 'desc' } },
        ros: { include: { lines: { include: { deliveries: true } }, pos: true }, orderBy: { submittedAt: 'asc' } },
        pos: true, warranty: true,
        qc: { orderBy: { completedAt: 'desc' } }, roadTests: { orderBy: { createdAt: 'desc' } },
        delivery: true, followUps: { orderBy: { dayOffset: 'asc' } }, transfers: true,
      },
    });
    if (!j) return null;
    const [dealer, center, repeats, alerts, attachments, staff] = await Promise.all([
      tx.dealer.findUnique({ where: { id: j.dealerId }, select: { id: true, code: true, name: true, themeColor: true } }),
      j.serviceCenterId ? tx.serviceCenter.findUnique({ where: { id: j.serviceCenterId } }) : null,
      tx.repeatRepairCandidate.findMany({ where: { jobId: j.id } }),
      tx.alert.findMany({ where: { jobId: j.id }, orderBy: { triggeredAt: 'desc' } }),
      tx.attachment.findMany({ where: { jobId: j.id, deletedAt: null }, select: { id: true, entityType: true, entityId: true, fileName: true, mimeType: true, size: true, createdAt: true } }),
      tx.user.findMany({ where: { dealerId: j.dealerId }, select: { id: true, fullName: true, role: true } }),
    ]);
    const prevJobs = repeats.length ? await tx.serviceJob.findMany({ where: { id: { in: repeats.map((r) => r.previousJobId) } }, include: { diagnoses: true, tasks: true } }) : [];
    return { ...decorateJob(j), dealer, serviceCenter: center, repeats: repeats.map((r) => ({ ...r, previousJob: prevJobs.find((p) => p.id === r.previousJobId) ?? null })), alerts, attachments, staff, allowedTransitions: TRANSITIONS[j.status] };
  });
  if (!job) throw notFound();
  res.json(job);
});

// ───────── Reception ─────────
const receptionSchema = z.object({
  vehicleId: z.string().uuid(),
  serviceCenterId: z.string().uuid().nullable().optional(),
  receivedAt: zDate,
  advisorId: z.string().uuid().nullable().optional(),
  priority: PRIORITY.default('NORMAL'),
  vehicleDown: z.boolean().default(false),
  drivableStatus: zOptStr(60),
  complaint: z.string().trim().min(3).max(4000),
  complaintCategory: zOptStr(60),
  frequency: zOptStr(100),
  operatingConditions: zOptStr(1000),
  warningLights: zOptStr(500),
  customerRequest: zOptStr(2000),
  odometer: z.number().int().min(0).max(10_000_000).nullable().optional(),
  expectedDeliveryAt: zOptDate,
  draft: z.boolean().default(false),
  inspection: z.object({
    exteriorCondition: zOptStr(1000), existingDamage: zOptStr(1000), fuelLevel: zOptStr(30),
    socPercent: z.number().int().min(0).max(100).nullable().optional(), odometer: z.number().int().min(0).nullable().optional(),
    accessories: z.array(z.string().max(100)).max(50).optional(), notes: zOptStr(2000), customerSignature: z.string().max(400_000).startsWith('data:image/png;base64,').nullable().optional(),
  }).optional(),
});

jobsRouter.post('/', requirePerm('job.create'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(receptionSchema, req.body);
  const dealerId = writeDealerId(ctx);
  if (body.receivedAt.getTime() > Date.now() + 10 * 60000) throw badRequest('Reception time cannot be in the future');
  const job = await db(ctx, async (tx) => {
    const vehicle = await tx.vehicle.findFirst({ where: { id: body.vehicleId, dealerId, deletedAt: null } });
    if (!vehicle) throw badRequest('Vehicle not found');
    const open = await tx.serviceJob.findFirst({ where: { vehicleId: vehicle.id, closedAt: null, status: { not: 'DRAFT' } } });
    if (open && !body.draft) throw conflict(`This vehicle already has an open job (${open.jobNo})`);
    if (body.serviceCenterId && !(await tx.serviceCenter.findFirst({ where: { id: body.serviceCenterId, dealerId } }))) throw badRequest('Service center not found');
    await technicianIdsValid(tx, dealerId, [body.advisorId]);
    const dealer = await tx.dealer.findUniqueOrThrow({ where: { id: dealerId } });
    const jobNo = await nextJobNo(tx, dealerId, dealer.code, body.receivedAt);
    const status: JobStatus = body.draft ? 'DRAFT' : 'VEHICLE_RECEIVED';
    const j = await tx.serviceJob.create({
      data: {
        dealerId, jobNo, vehicleId: vehicle.id, customerId: vehicle.customerId, serviceCenterId: body.serviceCenterId ?? null,
        advisorId: body.advisorId ?? ctx.user.id, receivedAt: body.receivedAt, priority: body.vehicleDown ? 'CRITICAL' : body.priority,
        vehicleDown: body.vehicleDown, drivableStatus: body.drivableStatus, complaint: body.complaint, complaintCategory: body.complaintCategory,
        frequency: body.frequency, operatingConditions: body.operatingConditions, warningLights: body.warningLights, customerRequest: body.customerRequest,
        odometer: body.odometer ?? null, expectedDeliveryAt: body.expectedDeliveryAt ?? null, status, statusChangedAt: body.receivedAt, lastProgressAt: new Date(),
        modelIdSnapshot: vehicle.modelId, modelNameSnapshot: vehicle.modelNameSnapshot, modelSourceSnapshot: vehicle.modelSourceType, createdById: ctx.user.id,
      },
    });
    await tx.jobStatusHistory.create({ data: { dealerId, jobId: j.id, fromStatus: null, toStatus: status, changedAt: body.receivedAt, changedById: ctx.user.id, remarks: body.draft ? 'Draft saved' : 'Vehicle received' } });
    if (body.inspection) {
      await tx.receptionInspection.create({ data: { ...body.inspection, accessories: body.inspection.accessories ?? undefined, dealerId, jobId: j.id } });
    }
    if (body.odometer && (!vehicle.odometer || body.odometer > vehicle.odometer)) await tx.vehicle.update({ where: { id: vehicle.id }, data: { odometer: body.odometer } });
    await audit(tx, ctx, { action: body.draft ? 'CREATE_DRAFT' : 'CREATE', entity: 'ServiceJob', entityId: j.id, dealerId, after: j });
    if (!body.draft) await detectRepeatCandidates(tx, j.id);
    return j;
  });
  queueAlertRun();
  res.status(201).json(job);
});

const updateSchema = receptionSchema.omit({ vehicleId: true, draft: true, inspection: true }).partial();

jobsRouter.patch('/:id', requirePerm('job.update'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(updateSchema, req.body);
  const job = await db(ctx, async (tx) => {
    const before = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(before);
    if (body.receivedAt && before.status !== 'DRAFT' && body.receivedAt.getTime() !== before.receivedAt.getTime()) {
      throw conflict('The original reception date cannot be changed after submission (it is the workshop aging clock)');
    }
    if (body.receivedAt && before.status === 'DRAFT') await tx.$executeRaw`SELECT set_config('app.allow_reception_edit', 'on', true)`;
    await technicianIdsValid(tx, before.dealerId, [body.advisorId]);
    const data: Prisma.ServiceJobUpdateInput = { ...body, lastProgressAt: new Date() } as never;
    if (body.vehicleDown) (data as Record<string, unknown>).priority = 'CRITICAL';
    const j = await tx.serviceJob.update({ where: { id: before.id }, data });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'ServiceJob', entityId: j.id, dealerId: j.dealerId, before, after: j });
    return j;
  });
  queueAlertRun();
  res.json(job);
});

jobsRouter.post('/:id/submit', requirePerm('job.create'), async (req, res) => {
  const ctx = req.ctx!;
  const job = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    if (j.status !== 'DRAFT') throw conflict('Only draft receptions can be submitted');
    const open = await tx.serviceJob.findFirst({ where: { vehicleId: j.vehicleId, closedAt: null, status: { notIn: ['DRAFT'] }, id: { not: j.id } } });
    if (open) throw conflict(`This vehicle already has an open job (${open.jobNo})`);
    await recordStatus(tx, ctx, j, 'VEHICLE_RECEIVED', 'Reception submitted');
    await detectRepeatCandidates(tx, j.id);
    return tx.serviceJob.findUniqueOrThrow({ where: { id: j.id } });
  });
  queueAlertRun();
  res.json(job);
});

jobsRouter.put('/:id/inspection', requirePerm('job.update'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(receptionSchema.shape.inspection.unwrap(), req.body);
  const r = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    const data = { ...body, accessories: body.accessories ?? undefined };
    const r = await tx.receptionInspection.upsert({ where: { jobId: j.id }, create: { ...data, dealerId: j.dealerId, jobId: j.id }, update: data });
    await audit(tx, ctx, { action: 'UPSERT', entity: 'ReceptionInspection', entityId: r.id, dealerId: j.dealerId, after: r });
    return r;
  });
  res.json(r);
});

// ───────── Status workflow ─────────
jobsRouter.post('/:id/status', requirePerm('job.status'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({ status: STATUS, remarks: zOptStr(1000) }), req.body);
  const job = await db(ctx, (tx) => changeStatus(tx, ctx, req.params.id as string, body.status, body.remarks));
  queueAlertRun();
  res.json(job);
});

jobsRouter.post('/:id/transfer', requirePerm('job.update'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({ toCenterId: z.string().uuid(), reason: z.string().trim().min(3).max(500) }), req.body);
  const t = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    if (!(await tx.serviceCenter.findFirst({ where: { id: body.toCenterId, dealerId: j.dealerId } }))) throw badRequest('Service center not found');
    // The original receivedAt (aging clock) is deliberately preserved.
    const t = await tx.jobTransfer.create({ data: { dealerId: j.dealerId, jobId: j.id, fromCenterId: j.serviceCenterId, toCenterId: body.toCenterId, reason: body.reason, transferredById: ctx.user.id } });
    await tx.serviceJob.update({ where: { id: j.id }, data: { serviceCenterId: body.toCenterId, lastProgressAt: new Date() } });
    await audit(tx, ctx, { action: 'TRANSFER', entity: 'ServiceJob', entityId: j.id, dealerId: j.dealerId, before: { serviceCenterId: j.serviceCenterId }, after: t });
    return t;
  });
  res.status(201).json(t);
});

jobsRouter.post('/:id/factory-support', requirePerm('diagnosis.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({ status: z.enum(['NOT_REQUIRED', 'REQUESTED', 'IN_PROGRESS', 'RESOLVED']), ref: zOptStr(100) }), req.body);
  const j = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    const u = await tx.serviceJob.update({ where: { id: j.id }, data: { factorySupportStatus: body.status, factorySupportRef: body.ref ?? j.factorySupportRef, lastProgressAt: new Date() } });
    await audit(tx, ctx, { action: 'FACTORY_SUPPORT', entity: 'ServiceJob', entityId: j.id, dealerId: j.dealerId, before: { status: j.factorySupportStatus }, after: body });
    return u;
  });
  queueAlertRun();
  res.json(j);
});

// ───────── Diagnosis ─────────
const diagnosisSchema = z.object({
  technicianId: z.string().uuid().nullable().optional(),
  diagnosedAt: zDate.optional(),
  dtc: zOptStr(500), procedure: zOptStr(4000), findings: zOptStr(4000), rootCause: zOptStr(2000), measurements: zOptStr(4000),
  result: zOptStr(2000), failedComponent: zOptStr(200), notes: zOptStr(4000), recommendedRepair: zOptStr(4000),
  factorySupportRequired: z.boolean().default(false),
});

jobsRouter.post('/:id/diagnoses', requirePerm('diagnosis.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(diagnosisSchema, req.body);
  const d = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    if (j.status === 'DRAFT') throw conflict('Submit the reception before diagnosis');
    await technicianIdsValid(tx, j.dealerId, [body.technicianId]);
    const d = await tx.diagnosis.create({ data: { ...body, technicianId: body.technicianId ?? (ctx.user.role === 'TECHNICIAN' ? ctx.user.id : null), diagnosedAt: body.diagnosedAt ?? new Date(), dealerId: j.dealerId, jobId: j.id, createdById: ctx.user.id } });
    if (body.factorySupportRequired && j.factorySupportStatus === 'NOT_REQUIRED') {
      await tx.serviceJob.update({ where: { id: j.id }, data: { factorySupportStatus: 'REQUESTED' } });
    }
    if (j.status === 'VEHICLE_RECEIVED' || j.status === 'WAITING_DIAGNOSIS') await recordStatus(tx, ctx, j, 'UNDER_DIAGNOSIS', 'Diagnosis recorded');
    await touchProgress(tx, j.id);
    await audit(tx, ctx, { action: 'CREATE', entity: 'Diagnosis', entityId: d.id, dealerId: j.dealerId, after: d });
    await detectRepeatCandidates(tx, j.id);
    return d;
  });
  queueAlertRun();
  res.status(201).json(d);
});

// ───────── Repair tasks ─────────
const taskSchema = z.object({
  type: z.enum(['PART_REPLACEMENT', 'MECHANICAL_REPAIR', 'ELECTRICAL_REPAIR', 'ADJUSTMENT', 'SOFTWARE_UPDATE', 'PROGRAMMING', 'CALIBRATION', 'INSPECTION', 'OTHER']),
  description: z.string().trim().min(2).max(2000),
  technicianId: z.string().uuid().nullable().optional(),
  startedAt: zOptDate, completedAt: zOptDate,
  status: z.enum(['PENDING', 'IN_PROGRESS', 'DONE', 'CANCELLED']).default('PENDING'),
  remarks: zOptStr(2000),
  partsUsed: z.array(z.object({ partNumber: z.string().trim().max(60), description: z.string().trim().max(200).optional(), qty: z.number().min(0) })).max(50).optional(),
});

async function applyTaskSideEffects(tx: Tx, ctx: Ctx, jobId: string) {
  const j = await tx.serviceJob.findUniqueOrThrow({ where: { id: jobId } });
  const tasks = await tx.repairTask.findMany({ where: { jobId } });
  const anyActive = tasks.some((t) => t.status === 'IN_PROGRESS');
  if (anyActive && ['UNDER_DIAGNOSIS', 'WAITING_CUSTOMER_APPROVAL', 'PARTS_RECEIVED', 'VEHICLE_RECEIVED', 'WAITING_DIAGNOSIS'].includes(j.status)) {
    if (TRANSITIONS[j.status].includes('UNDER_REPAIR')) await recordStatus(tx, ctx, j, 'UNDER_REPAIR', 'Repair task started');
  }
  await touchProgress(tx, jobId);
}

jobsRouter.post('/:id/tasks', requirePerm('repair.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(taskSchema, req.body);
  const t = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    await technicianIdsValid(tx, j.dealerId, [body.technicianId]);
    const t = await tx.repairTask.create({
      data: { ...body, partsUsed: body.partsUsed ?? undefined, dealerId: j.dealerId, jobId: j.id, startedAt: body.startedAt ?? (body.status === 'IN_PROGRESS' ? new Date() : null), completedAt: body.completedAt ?? (body.status === 'DONE' ? new Date() : null) },
    });
    await audit(tx, ctx, { action: 'CREATE', entity: 'RepairTask', entityId: t.id, dealerId: j.dealerId, after: t });
    await applyTaskSideEffects(tx, ctx, j.id);
    return t;
  });
  queueAlertRun();
  res.status(201).json(t);
});

jobsRouter.patch('/tasks/:taskId', requirePerm('repair.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(taskSchema.partial(), req.body);
  const t = await db(ctx, async (tx) => {
    const before = await tx.repairTask.findFirst({ where: { id: req.params.taskId as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    const j = await jobInScope(tx, ctx, before.jobId);
    assertWritableJob(j);
    if (ctx.user.role === 'TECHNICIAN' && before.technicianId && before.technicianId !== ctx.user.id) throw forbidden('This task is assigned to another technician');
    await technicianIdsValid(tx, j.dealerId, [body.technicianId]);
    const data: Record<string, unknown> = { ...body, partsUsed: body.partsUsed ?? undefined };
    if (body.status === 'IN_PROGRESS' && !before.startedAt && !body.startedAt) data.startedAt = new Date();
    if (body.status === 'DONE' && !body.completedAt) data.completedAt = new Date();
    const t = await tx.repairTask.update({ where: { id: before.id }, data });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'RepairTask', entityId: t.id, dealerId: t.dealerId, before, after: t });
    await applyTaskSideEffects(tx, ctx, j.id);
    return t;
  });
  queueAlertRun();
  res.json(t);
});

// ───────── Delay / root cause ─────────
const delaySchema = z.object({
  categoryCode: z.string().trim().min(2).max(40),
  details: z.string().trim().min(5).max(4000),
  responsibleName: z.string().trim().min(2).max(200),
  responsibleUserId: z.string().uuid().nullable().optional(),
  startedAt: zDate,
  nextAction: z.string().trim().min(3).max(1000),
  nextActionDueAt: zOptDate,
  expectedResolutionAt: zOptDate,
  customerImpact: zOptStr(1000),
  escalation: z.enum(['NONE', 'DEALER_ESCALATED', 'REGIONAL_ESCALATED', 'MANAGEMENT']).default('NONE'),
});

jobsRouter.post('/:id/delays', requirePerm('delay.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(delaySchema, req.body);
  const d = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    if (!(await tx.delayCategory.findUnique({ where: { code: body.categoryCode } }))) throw badRequest('Unknown delay category');
    await technicianIdsValid(tx, j.dealerId, [body.responsibleUserId]);
    const d = await tx.jobDelay.create({ data: { ...body, dealerId: j.dealerId, jobId: j.id, createdById: ctx.user.id } });
    if (body.expectedResolutionAt && !j.expectedDeliveryAt) await tx.serviceJob.update({ where: { id: j.id }, data: { expectedDeliveryAt: body.expectedResolutionAt } });
    await touchProgress(tx, j.id);
    await audit(tx, ctx, { action: 'CREATE', entity: 'JobDelay', entityId: d.id, dealerId: j.dealerId, after: d });
    return d;
  });
  queueAlertRun();
  res.status(201).json(d);
});

jobsRouter.patch('/delays/:delayId', requirePerm('delay.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(delaySchema.partial().extend({ resolve: z.boolean().optional(), resolutionNote: zOptStr(1000) }), req.body);
  const d = await db(ctx, async (tx) => {
    const before = await tx.jobDelay.findFirst({ where: { id: req.params.delayId as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    const { resolve, ...rest } = body;
    if (resolve && !body.resolutionNote) throw badRequest('Resolution note is required');
    const d = await tx.jobDelay.update({ where: { id: before.id }, data: { ...rest, ...(resolve ? { resolvedAt: new Date() } : {}) } });
    await touchProgress(tx, before.jobId);
    await audit(tx, ctx, { action: resolve ? 'RESOLVE' : 'UPDATE', entity: 'JobDelay', entityId: d.id, dealerId: d.dealerId, before, after: d });
    return d;
  });
  queueAlertRun();
  res.json(d);
});

// ───────── QC & road test ─────────
jobsRouter.get('/:id/qc-template', requirePerm('job.view'), async (req, res) => {
  const ctx = req.ctx!;
  const t = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    return (j.modelIdSnapshot && (await tx.qcChecklistTemplate.findFirst({ where: { modelId: j.modelIdSnapshot, active: true } })))
      || tx.qcChecklistTemplate.findFirst({ where: { modelId: null, active: true }, orderBy: { createdAt: 'asc' } });
  });
  res.json(t);
});

jobsRouter.post('/:id/qc', requirePerm('qc.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    templateId: z.string().uuid().nullable().optional(),
    results: z.array(z.object({ key: z.string().max(60), label: z.string().max(200), mandatory: z.boolean(), passed: z.boolean(), note: z.string().max(500).optional() })).min(1).max(80),
    overrideReason: zOptStr(1000),
  }), req.body);
  const qc = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    if (!['REPAIR_COMPLETED', 'QUALITY_CONTROL', 'ROAD_TEST'].includes(j.status)) throw conflict('QC is performed after repair completion');
    // Template mandatory items must all be present
    if (body.templateId) {
      const t = await tx.qcChecklistTemplate.findUnique({ where: { id: body.templateId } });
      const items = (t?.items as { key: string; mandatory: boolean }[]) ?? [];
      for (const it of items.filter((i) => i.mandatory)) {
        if (!body.results.find((r) => r.key === it.key)) throw badRequest(`Mandatory QC item missing: ${it.key}`);
      }
    }
    const passed = body.results.filter((r) => r.mandatory).every((r) => r.passed);
    if (!passed && body.overrideReason && !ctx.perms.has('qc.override')) throw forbidden('QC override requires authorization');
    const qc = await tx.qualityCheck.create({
      data: { dealerId: j.dealerId, jobId: j.id, templateId: body.templateId ?? null, results: body.results, passed, inspectorId: ctx.user.id,
        overrideReason: !passed ? body.overrideReason ?? null : null, overrideById: !passed && body.overrideReason ? ctx.user.id : null },
    });
    if (j.status === 'REPAIR_COMPLETED') await recordStatus(tx, ctx, j, 'QUALITY_CONTROL', 'QC started');
    await touchProgress(tx, j.id);
    await audit(tx, ctx, { action: qc.overrideReason ? 'QC_OVERRIDE' : 'CREATE', entity: 'QualityCheck', entityId: qc.id, dealerId: j.dealerId, after: qc });
    return qc;
  });
  res.status(201).json(qc);
});

jobsRouter.post('/:id/road-tests', requirePerm('qc.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    required: z.boolean(), testedAt: zOptDate, driverName: zOptStr(200), distanceKm: z.number().min(0).max(5000).nullable().optional(),
    result: z.enum(['PASS', 'FAIL', 'NOT_REQUIRED']), findings: zOptStr(2000),
  }), req.body);
  const rt = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    if (body.required && body.result !== 'NOT_REQUIRED' && (!body.testedAt || !body.driverName)) throw badRequest('Road test date and driver are required');
    const rt = await tx.roadTest.create({ data: { ...body, dealerId: j.dealerId, jobId: j.id, createdById: ctx.user.id } });
    await touchProgress(tx, j.id);
    await audit(tx, ctx, { action: 'CREATE', entity: 'RoadTest', entityId: rt.id, dealerId: j.dealerId, after: rt });
    return rt;
  });
  res.status(201).json(rt);
});

// ───────── Delivery ─────────
jobsRouter.post('/:id/delivery', requirePerm('delivery.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    deliveredAt: zDate, odometer: z.number().int().min(0).nullable().optional(), customerRep: z.string().trim().min(2).max(200),
    checklist: z.array(z.object({ label: z.string().max(200), checked: z.boolean() })).max(50).optional(),
    repairSummary: z.string().trim().min(5).max(4000), customerConfirmed: z.boolean(),
    signature: z.string().max(400_000).startsWith('data:image/png;base64,').nullable().optional(), remarks: zOptStr(2000),
    qcOverrideReason: zOptStr(1000),
  }), req.body);
  const result = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.id as string);
    assertWritableJob(j);
    if (!['WAITING_DELIVERY', 'QUALITY_CONTROL', 'ROAD_TEST'].includes(j.status)) throw conflict('Vehicle must complete repair and QC before delivery');
    if (body.deliveredAt < j.receivedAt) throw badRequest('Delivery date cannot be before reception');
    if (body.deliveredAt.getTime() > Date.now() + 10 * 60000) throw badRequest('Delivery time cannot be in the future');
    const qc = await tx.qualityCheck.findFirst({ where: { jobId: j.id }, orderBy: { completedAt: 'desc' } });
    const roadTest = await tx.roadTest.findFirst({ where: { jobId: j.id }, orderBy: { createdAt: 'desc' } });
    const qcOk = !!qc && (qc.passed || !!qc.overrideReason);
    const rtOk = !roadTest || !roadTest.required || roadTest.result === 'PASS' || roadTest.result === 'NOT_REQUIRED';
    let override = false;
    if (!qcOk || !rtOk) {
      if (!body.qcOverrideReason || !ctx.perms.has('qc.override')) throw conflict('Mandatory QC / road test is incomplete. An authorized override with justification is required.');
      override = true;
    }
    const d = await tx.vehicleDelivery.create({
      data: { dealerId: j.dealerId, jobId: j.id, deliveredAt: body.deliveredAt, odometer: body.odometer ?? null, customerRep: body.customerRep, checklist: body.checklist ?? undefined,
        repairSummary: body.repairSummary, customerConfirmed: body.customerConfirmed, signature: body.signature ?? null, remarks: body.remarks ?? null,
        qcOverride: override, qcOverrideReason: override ? body.qcOverrideReason : null, createdById: ctx.user.id },
    });
    await recordStatus(tx, ctx, j, 'DELIVERED', override ? `Delivered with QC override: ${body.qcOverrideReason}` : 'Vehicle delivered', body.deliveredAt);
    await tx.jobDelay.updateMany({ where: { jobId: j.id, resolvedAt: null }, data: { resolvedAt: body.deliveredAt, resolutionNote: 'Closed on vehicle delivery' } });
    await tx.vehicle.update({ where: { id: j.vehicleId }, data: { lastServiceDate: body.deliveredAt, ...(body.odometer ? { odometer: body.odometer } : {}) } });
    const followUps = await createFollowUpsForDelivery(tx, j.id, body.deliveredAt, j.advisorId);
    await audit(tx, ctx, { action: override ? 'DELIVER_WITH_OVERRIDE' : 'DELIVER', entity: 'ServiceJob', entityId: j.id, dealerId: j.dealerId, after: { delivery: { ...d, signature: undefined }, followUps: followUps.length } });
    return { delivery: d, followUps };
  });
  queueAlertRun();
  res.status(201).json(result);
});

// ───────── Thresholds helper for UI ─────────
jobsRouter.get('/meta/thresholds', async (req, res) => {
  const t = await db(req.ctx!, (tx) => getSetting(tx, 'agingThresholds'));
  res.json(t);
});
