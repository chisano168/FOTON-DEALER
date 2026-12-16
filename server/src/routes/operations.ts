import { Router } from 'express';
import { z } from 'zod';
import type { Prisma, WarrantyStatus } from '@prisma/client';
import { prisma } from '../db.js';
import { parse, paging, qstr, zOptStr, zOptDate, zDate } from '../lib/http.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { addDays, bkkDate, dateOnly, daysBetween } from '../lib/time.js';
import { db, requirePerm, writeDealerId } from '../auth/context.js';
import { assertWritableJob, jobInScope } from '../services/jobs.js';
import { alertText, queueAlertRun } from '../services/alerts.js';

export const opsRouter = Router();

// ═════════ Warranty ═════════
const WSTATUS = ['DRAFT', 'SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'INFO_REQUIRED', 'CLOSED'] as const;
const warrantySchema = z.object({
  claimNo: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
  claimDate: zDate, failureDate: zOptDate, odometer: z.number().int().min(0).nullable().optional(),
  partNumber: zOptStr(60), failedComponent: zOptStr(200), failureDescription: z.string().trim().min(5).max(4000),
  rootCause: zOptStr(2000), repairDetails: zOptStr(4000), submittedAt: zOptDate,
  status: z.enum(WSTATUS).default('DRAFT'), approvedAt: zOptDate, rejectionReason: zOptStr(2000),
  amount: z.number().min(0).max(1e10).nullable().optional(),
});

opsRouter.get('/warranty', requirePerm('warranty.view'), async (req, res) => {
  const ctx = req.ctx!;
  const { skip, take, page, pageSize } = paging(req.query);
  const status = qstr(req.query.status);
  const q = qstr(req.query.q);
  const where: Prisma.WarrantyClaimWhereInput = {
    dealerId: { in: ctx.dealerIds },
    ...(status ? { status: { in: status.split(',') as WarrantyStatus[] } } : {}),
    ...(q ? { OR: [{ claimNo: { contains: q, mode: 'insensitive' } }, { partNumber: { contains: q, mode: 'insensitive' } }, { job: { jobNo: { contains: q, mode: 'insensitive' } } }] } : {}),
  };
  const showAmount = ctx.perms.has('warranty.write') || ctx.isRegional;
  const [items, total, byStatus] = await db(ctx, (tx) => Promise.all([
    tx.warrantyClaim.findMany({ where, skip, take, orderBy: { claimDate: 'desc' }, include: { job: { select: { id: true, jobNo: true, modelNameSnapshot: true, vehicle: { select: { vin: true, registration: true } } } } } }),
    tx.warrantyClaim.count({ where }),
    tx.warrantyClaim.groupBy({ by: ['status', 'dealerId'], where: { dealerId: { in: ctx.dealerIds } }, _count: true }),
  ]));
  const now = new Date();
  res.json({
    items: items.map((c) => ({ ...c, amount: showAmount ? c.amount : null, agingDays: Math.floor(daysBetween(c.submittedAt ?? c.claimDate, c.approvedAt ?? now)) })),
    total, page, pageSize, byStatus,
  });
});

opsRouter.post('/jobs/:jobId/warranty', requirePerm('warranty.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(warrantySchema, req.body);
  const c = await db(ctx, async (tx) => {
    const j = await jobInScope(tx, ctx, req.params.jobId as string);
    if (await tx.warrantyClaim.findFirst({ where: { dealerId: j.dealerId, claimNo: body.claimNo } })) throw conflict('Claim number already exists');
    const c = await tx.warrantyClaim.create({ data: { ...body, submittedAt: body.submittedAt ?? (body.status !== 'DRAFT' ? new Date() : null), dealerId: j.dealerId, jobId: j.id, vehicleId: j.vehicleId, createdById: ctx.user.id } });
    await audit(tx, ctx, { action: 'CREATE', entity: 'WarrantyClaim', entityId: c.id, dealerId: j.dealerId, after: c });
    return c;
  });
  queueAlertRun();
  res.status(201).json(c);
});

opsRouter.patch('/warranty/:id', requirePerm('warranty.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(warrantySchema.partial(), req.body);
  const c = await db(ctx, async (tx) => {
    const before = await tx.warrantyClaim.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    if (body.status === 'REJECTED' && !body.rejectionReason && !before.rejectionReason) throw badRequest('Rejection reason is required');
    const data: Prisma.WarrantyClaimUpdateInput = { ...body };
    if (body.status && body.status !== before.status) data.statusUpdatedAt = new Date();
    if (body.status === 'SUBMITTED' && !before.submittedAt && !body.submittedAt) data.submittedAt = new Date();
    if (body.status === 'APPROVED' && !before.approvedAt && !body.approvedAt) data.approvedAt = new Date();
    const c = await tx.warrantyClaim.update({ where: { id: before.id }, data });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'WarrantyClaim', entityId: c.id, dealerId: c.dealerId, before, after: c });
    return c;
  });
  queueAlertRun();
  res.json(c);
});

// ═════════ Customer follow-up ═════════
opsRouter.get('/followups', requirePerm('followup.view'), async (req, res) => {
  const ctx = req.ctx!;
  const scope = qstr(req.query.scope) ?? 'due';
  const today = dateOnly(bkkDate());
  const where: Prisma.FollowUpWhereInput = { dealerId: { in: ctx.dealerIds } };
  if (scope === 'due') Object.assign(where, { status: 'PENDING', scheduledDate: { lte: today } });
  else if (scope === 'overdue') Object.assign(where, { status: 'PENDING', scheduledDate: { lt: today } });
  else if (scope === 'upcoming') Object.assign(where, { status: 'PENDING', scheduledDate: { gt: today } });
  else if (scope === 'escalation') Object.assign(where, { escalationCandidate: true });
  else if (scope === 'done') Object.assign(where, { status: { in: ['DONE', 'CANCELLED'] } });
  const { skip, take, page, pageSize } = paging(req.query);
  const [items, total] = await db(ctx, (tx) => Promise.all([
    tx.followUp.findMany({
      where, skip, take, orderBy: [{ scheduledDate: 'asc' }, { dayOffset: 'asc' }],
      include: { job: { select: { id: true, jobNo: true, deliveredAt: true, modelNameSnapshot: true, vehicle: { select: { vin: true, registration: true } }, customer: { select: { name: true, contactPerson: true, phone: true, preferredContact: true } } } } },
    }),
    tx.followUp.count({ where }),
  ]));
  res.json({ items: items.map((f) => ({ ...f, overdue: f.status === 'PENDING' && f.scheduledDate < today })), total, page, pageSize });
});

opsRouter.post('/followups/:id/result', requirePerm('followup.write'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    outcome: z.enum(['CONTACTED', 'NO_ANSWER', 'CANCELLED']),
    contactResult: zOptStr(2000),
    satisfaction: z.number().int().min(1).max(5).nullable().optional(),
    problemResolved: z.boolean().nullable().optional(),
    complaintExists: z.boolean().nullable().optional(),
    furtherAction: zOptStr(1000),
    nextFollowUpDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  }), req.body);
  const f = await db(ctx, async (tx) => {
    const before = await tx.followUp.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    if (before.status !== 'PENDING' && before.status !== 'NO_ANSWER') throw conflict('Follow-up already completed');
    const now = new Date();
    let data: Prisma.FollowUpUpdateInput;
    if (body.outcome === 'NO_ANSWER') {
      // Retry: keep the task open and move it to the retry date (default next day)
      const retry = body.nextFollowUpDate ?? addDays(bkkDate(now), 1);
      data = { status: 'PENDING', attempts: { increment: 1 }, contactResult: body.contactResult ?? 'No answer', scheduledDate: dateOnly(retry), nextFollowUpDate: dateOnly(retry), contactedAt: now };
    } else if (body.outcome === 'CANCELLED') {
      if (!body.contactResult) throw badRequest('Reason is required');
      data = { status: 'CANCELLED', contactResult: body.contactResult, completedById: ctx.user.id };
    } else {
      const unresolved = body.problemResolved === false || body.complaintExists === true;
      data = {
        status: 'DONE', attempts: { increment: 1 }, contactedAt: now, contactResult: body.contactResult, satisfaction: body.satisfaction ?? null,
        problemResolved: body.problemResolved ?? null, complaintExists: body.complaintExists ?? null, furtherAction: body.furtherAction ?? null,
        nextFollowUpDate: body.nextFollowUpDate ? dateOnly(body.nextFollowUpDate) : null, escalationCandidate: unresolved, completedById: ctx.user.id,
      };
    }
    const f = await tx.followUp.update({ where: { id: before.id }, data });
    await audit(tx, ctx, { action: `FOLLOWUP_${body.outcome}`, entity: 'FollowUp', entityId: f.id, dealerId: f.dealerId, before, after: f });
    return f;
  });
  queueAlertRun();
  res.json(f);
});

opsRouter.post('/followups/:id/clear-escalation', requirePerm('followup.write'), async (req, res) => {
  const ctx = req.ctx!;
  const { note } = parse(z.object({ note: z.string().trim().min(3).max(1000) }), req.body);
  await db(ctx, async (tx) => {
    const f = await tx.followUp.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!f) throw notFound();
    await tx.followUp.update({ where: { id: f.id }, data: { escalationCandidate: false, furtherAction: `${f.furtherAction ?? ''}\n[Escalation cleared] ${note}`.trim() } });
    await audit(tx, ctx, { action: 'CLEAR_ESCALATION', entity: 'FollowUp', entityId: f.id, dealerId: f.dealerId, after: { note } });
  });
  queueAlertRun();
  res.json({ ok: true });
});

// ═════════ Repeat repair review ═════════
opsRouter.get('/repeats', requirePerm('job.view'), async (req, res) => {
  const ctx = req.ctx!;
  const status = qstr(req.query.status);
  const items = await db(ctx, async (tx) => {
    const rows = await tx.repeatRepairCandidate.findMany({ where: { dealerId: { in: ctx.dealerIds }, ...(status ? { status: status as never } : {}) }, orderBy: { createdAt: 'desc' }, take: 300 });
    const ids = [...new Set(rows.flatMap((r) => [r.jobId, r.previousJobId]))];
    const jobs = await tx.serviceJob.findMany({
      where: { id: { in: ids } },
      include: { vehicle: { select: { vin: true, registration: true } }, diagnoses: { select: { rootCause: true, failedComponent: true, findings: true } }, tasks: { select: { description: true, partsUsed: true } }, ros: { select: { lines: { select: { partNumber: true, description: true } } } } },
    });
    const jm = new Map(jobs.map((j) => [j.id, j]));
    return rows.map((r) => ({ ...r, job: jm.get(r.jobId), previousJob: jm.get(r.previousJobId) }));
  });
  res.json({ items });
});

opsRouter.post('/repeats/:id/review', requirePerm('repeat.review'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({ status: z.enum(['CONFIRMED', 'DISMISSED']), note: z.string().trim().min(3).max(1000) }), req.body);
  const r = await db(ctx, async (tx) => {
    const before = await tx.repeatRepairCandidate.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    const r = await tx.repeatRepairCandidate.update({ where: { id: before.id }, data: { status: body.status, reviewNote: body.note, reviewedById: ctx.user.id, reviewedAt: new Date() } });
    await audit(tx, ctx, { action: `REPEAT_${body.status}`, entity: 'RepeatRepairCandidate', entityId: r.id, dealerId: r.dealerId, before, after: r });
    return r;
  });
  queueAlertRun();
  res.json(r);
});

// ═════════ Alerts ═════════
opsRouter.get('/alerts', requirePerm('alert.view'), async (req, res) => {
  const ctx = req.ctx!;
  const lang = (qstr(req.query.lang) ?? ctx.user.language) === 'en' ? 'en' : 'th';
  const { skip, take, page, pageSize } = paging(req.query);
  const resolution = qstr(req.query.resolution) ?? 'OPEN';
  const type = qstr(req.query.type);
  const priority = qstr(req.query.priority);
  const where: Prisma.AlertWhereInput = {
    dealerId: { in: ctx.dealerIds },
    ...(resolution !== 'ALL' ? { resolution: resolution as never } : {}),
    ...(type ? { type: { in: type.split(',') } } : {}),
    ...(priority ? { priority: { in: priority.split(',') as never } } : {}),
    ...(req.query.unacknowledged === '1' ? { acknowledgedAt: null } : {}),
    ...(req.query.jobId ? { jobId: String(req.query.jobId) } : {}),
  };
  const [items, total, counts] = await db(ctx, (tx) => Promise.all([
    tx.alert.findMany({ where, skip, take, orderBy: [{ priority: 'desc' }, { triggeredAt: 'desc' }] }),
    tx.alert.count({ where }),
    tx.alert.groupBy({ by: ['type', 'priority'], where: { dealerId: { in: ctx.dealerIds }, resolution: 'OPEN' }, _count: true }),
  ]));
  const userIds = [...new Set(items.flatMap((a) => [a.assignedToId, a.acknowledgedById, a.resolvedById]).filter(Boolean) as string[])];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  res.json({
    items: items.map((a) => ({ ...a, ...alertText(a.type, a.evidence, lang), assignedToName: a.assignedToId ? users.get(a.assignedToId) : null, acknowledgedByName: a.acknowledgedById ? users.get(a.acknowledgedById) : null })),
    total, page, pageSize, counts,
  });
});

opsRouter.post('/alerts/:id/acknowledge', requirePerm('alert.ack'), async (req, res) => {
  const ctx = req.ctx!;
  const a = await db(ctx, async (tx) => {
    const a = await tx.alert.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!a) throw notFound();
    // Acknowledging does NOT resolve the alert.
    const u = await tx.alert.update({ where: { id: a.id }, data: { acknowledgedAt: new Date(), acknowledgedById: ctx.user.id } });
    await audit(tx, ctx, { action: 'ALERT_ACK', entity: 'Alert', entityId: a.id, dealerId: a.dealerId });
    return u;
  });
  res.json(a);
});

opsRouter.post('/alerts/:id/close', requirePerm('alert.close'), async (req, res) => {
  const ctx = req.ctx!;
  const { note } = parse(z.object({ note: z.string().trim().min(5).max(1000) }), req.body);
  const a = await db(ctx, async (tx) => {
    const a = await tx.alert.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!a) throw notFound();
    if (a.resolution !== 'OPEN') throw conflict('Alert is not open');
    const u = await tx.alert.update({ where: { id: a.id }, data: { resolution: 'CLOSED', resolvedAt: new Date(), resolvedById: ctx.user.id, resolutionNote: note } });
    await audit(tx, ctx, { action: 'ALERT_CLOSE', entity: 'Alert', entityId: a.id, dealerId: a.dealerId, after: { note } });
    return u;
  });
  res.json(a);
});

// ═════════ Management actions ═════════
const actionSchema = z.object({
  dealerId: z.string().uuid().optional(),
  title: z.string().trim().min(3).max(300),
  description: zOptStr(4000),
  jobId: z.string().uuid().nullable().optional(),
  alertId: z.string().uuid().nullable().optional(),
  responsible: z.string().trim().min(2).max(200),
  responsibleUserId: z.string().uuid().nullable().optional(),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']).default('NORMAL'),
  dueAt: zDate,
});

opsRouter.get('/actions', requirePerm('action.view'), async (req, res) => {
  const ctx = req.ctx!;
  const status = qstr(req.query.status);
  const where: Prisma.ManagementActionWhereInput = {
    dealerId: { in: ctx.dealerIds },
    ...(status === 'ACTIVE' ? { status: { notIn: ['COMPLETED', 'CANCELLED'] } } : status ? { status: status as never } : {}),
    ...(req.query.overdue === '1' ? { dueAt: { lt: new Date() }, status: { notIn: ['COMPLETED', 'CANCELLED'] } } : {}),
  };
  const items = await db(ctx, (tx) => tx.managementAction.findMany({ where, orderBy: [{ status: 'asc' }, { dueAt: 'asc' }], include: { comments: { orderBy: { createdAt: 'asc' } } }, take: 500 }));
  const userIds = [...new Set(items.flatMap((a) => [a.createdById, ...a.comments.map((c) => c.authorId)]))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  const now = new Date();
  res.json({ items: items.map((a) => ({ ...a, overdue: a.dueAt < now && !['COMPLETED', 'CANCELLED'].includes(a.status), createdByName: users.get(a.createdById), comments: a.comments.map((c) => ({ ...c, authorName: users.get(c.authorId) })) })) });
});

opsRouter.post('/actions', requirePerm('action.manage'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(actionSchema, req.body);
  const dealerId = writeDealerId(ctx, body.dealerId);
  const a = await db(ctx, async (tx) => {
    if (body.jobId && !(await tx.serviceJob.findFirst({ where: { id: body.jobId, dealerId } }))) throw badRequest('Job not found for this dealer');
    if (body.responsibleUserId && !(await tx.user.findFirst({ where: { id: body.responsibleUserId, dealerId } }))) throw badRequest('Responsible user does not belong to this dealer');
    const { dealerId: _d, ...rest } = body;
    const a = await tx.managementAction.create({ data: { ...rest, dealerId, createdById: ctx.user.id } });
    if (a.responsibleUserId) await tx.notification.create({ data: { userId: a.responsibleUserId, dealerId, title: `Management action assigned: ${a.title}`, link: '/actions' } });
    await audit(tx, ctx, { action: 'CREATE', entity: 'ManagementAction', entityId: a.id, dealerId, after: a });
    return a;
  }, { allDealers: true });
  res.status(201).json(a);
});

opsRouter.patch('/actions/:id', requirePerm('action.update'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(z.object({
    status: z.enum(['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING', 'COMPLETED', 'CANCELLED']).optional(),
    comment: zOptStr(4000),
    dueAt: zOptDate, priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'CRITICAL']).optional(), responsible: z.string().trim().min(2).max(200).optional(),
  }), req.body);
  const a = await db(ctx, async (tx) => {
    const before = await tx.managementAction.findFirst({ where: { id: req.params.id as string, dealerId: { in: ctx.dealerIds } } });
    if (!before) throw notFound();
    // Dealers update progress; only action managers may re-plan, cancel or change priority/deadline.
    const managing = ctx.perms.has('action.manage');
    if (!managing && (body.dueAt || body.priority || body.responsible || body.status === 'CANCELLED')) throw forbidden('Only the regional manager can change deadline, priority, responsibility or cancel');
    if ((body.status === 'COMPLETED' || body.status === 'CANCELLED') && !body.comment) throw badRequest('A comment is required to complete or cancel an action');
    const data: Prisma.ManagementActionUpdateInput = {};
    if (body.status) { data.status = body.status; if (['COMPLETED', 'CANCELLED'].includes(body.status)) data.closedAt = new Date(); }
    if (body.dueAt) { data.dueAt = body.dueAt; data.escalated = false; }
    if (body.priority) data.priority = body.priority;
    if (body.responsible) data.responsible = body.responsible;
    const a = await tx.managementAction.update({ where: { id: before.id }, data });
    if (body.comment) await tx.managementActionComment.create({ data: { dealerId: a.dealerId, actionId: a.id, authorId: ctx.user.id, body: body.comment } });
    await audit(tx, ctx, { action: 'UPDATE', entity: 'ManagementAction', entityId: a.id, dealerId: a.dealerId, before, after: { ...a, comment: body.comment } });
    return a;
  });
  queueAlertRun();
  res.json(a);
});

// ═════════ Notifications ═════════
opsRouter.get('/notifications', async (req, res) => {
  const ctx = req.ctx!;
  const items = await prisma.notification.findMany({ where: { userId: ctx.user.id, OR: [{ dealerId: null }, { dealerId: { in: ctx.accessibleDealerIds } }] }, orderBy: { createdAt: 'desc' }, take: 50 });
  const unread = await prisma.notification.count({ where: { userId: ctx.user.id, readAt: null } });
  res.json({ items, unread });
});
opsRouter.post('/notifications/read', async (req, res) => {
  const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(200).optional() }), req.body);
  await prisma.notification.updateMany({ where: { userId: req.ctx!.user.id, readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
  res.json({ ok: true });
});

void assertWritableJob;
