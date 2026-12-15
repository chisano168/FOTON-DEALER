import type { JobStatus } from '@prisma/client';
import type { Tx } from '../db.js';
import type { Ctx } from '../auth/context.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { bkkDate } from '../lib/time.js';

/** Allowed manual transitions. DELIVERED is only reachable through the delivery workflow. */
export const TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  DRAFT: ['VEHICLE_RECEIVED', 'CANCELLED'],
  VEHICLE_RECEIVED: ['WAITING_DIAGNOSIS', 'UNDER_DIAGNOSIS', 'CANCELLED'],
  WAITING_DIAGNOSIS: ['UNDER_DIAGNOSIS', 'CANCELLED'],
  UNDER_DIAGNOSIS: ['WAITING_CUSTOMER_APPROVAL', 'WAITING_PARTS', 'UNDER_REPAIR', 'WAITING_DIAGNOSIS', 'CANCELLED'],
  WAITING_CUSTOMER_APPROVAL: ['UNDER_DIAGNOSIS', 'WAITING_PARTS', 'UNDER_REPAIR', 'CANCELLED'],
  WAITING_PARTS: ['PARTS_RECEIVED', 'UNDER_REPAIR', 'CANCELLED'],
  PARTS_RECEIVED: ['UNDER_REPAIR', 'WAITING_PARTS'],
  UNDER_REPAIR: ['REPAIR_COMPLETED', 'WAITING_PARTS', 'UNDER_DIAGNOSIS', 'WAITING_CUSTOMER_APPROVAL'],
  REPAIR_COMPLETED: ['QUALITY_CONTROL', 'UNDER_REPAIR'],
  QUALITY_CONTROL: ['ROAD_TEST', 'WAITING_DELIVERY', 'UNDER_REPAIR'],
  ROAD_TEST: ['WAITING_DELIVERY', 'UNDER_REPAIR', 'QUALITY_CONTROL'],
  WAITING_DELIVERY: ['UNDER_REPAIR'],
  DELIVERED: [],
  CANCELLED: [],
};

/** Statuses a technician may set (workshop-floor stages only). */
const TECHNICIAN_TARGETS: JobStatus[] = ['UNDER_DIAGNOSIS', 'WAITING_PARTS', 'UNDER_REPAIR', 'REPAIR_COMPLETED'];

export const OPEN_STATUSES: JobStatus[] = [
  'VEHICLE_RECEIVED', 'WAITING_DIAGNOSIS', 'UNDER_DIAGNOSIS', 'WAITING_CUSTOMER_APPROVAL', 'WAITING_PARTS', 'PARTS_RECEIVED',
  'UNDER_REPAIR', 'REPAIR_COMPLETED', 'QUALITY_CONTROL', 'ROAD_TEST', 'WAITING_DELIVERY',
];

/** Allocate the next job number for a dealer: <DEALERCODE>-<YYMMDD>-<NNN> (Asia/Bangkok day). */
export async function nextJobNo(tx: Tx, dealerId: string, dealerCode: string, at = new Date()): Promise<string> {
  const day = bkkDate(at).replace(/-/g, '').slice(2);
  const rows = await tx.$queryRaw<{ seq: number }[]>`
    INSERT INTO "job_counters" ("dealerId", "day", "seq") VALUES (${dealerId}, ${day}, 1)
    ON CONFLICT ("dealerId", "day") DO UPDATE SET "seq" = "job_counters"."seq" + 1
    RETURNING "seq"`;
  return `${dealerCode}-${day}-${String(rows[0].seq).padStart(3, '0')}`;
}

export async function recordStatus(
  tx: Tx, ctx: Ctx | null, job: { id: string; dealerId: string; status: JobStatus }, to: JobStatus, remarks?: string | null, at = new Date(),
) {
  await tx.jobStatusHistory.create({
    data: { dealerId: job.dealerId, jobId: job.id, fromStatus: job.status, toStatus: to, changedAt: at, changedById: ctx?.user.id ?? null, remarks: remarks ?? null },
  });
  const data: Record<string, unknown> = { status: to, statusChangedAt: at, lastProgressAt: at };
  if (to === 'REPAIR_COMPLETED') data.repairCompletedAt = at;
  if (to === 'DELIVERED') { data.deliveredAt = at; data.closedAt = at; data.closeReason = 'DELIVERED'; }
  if (to === 'CANCELLED') { data.closedAt = at; data.closeReason = remarks ? `CANCELLED: ${remarks}` : 'CANCELLED'; }
  await tx.serviceJob.update({ where: { id: job.id }, data });
  await audit(tx, ctx, { action: 'STATUS_CHANGE', entity: 'ServiceJob', entityId: job.id, dealerId: job.dealerId, before: { status: job.status }, after: { status: to, remarks } });
}

/** Validated manual status change (Kanban / workflow buttons). */
export async function changeStatus(tx: Tx, ctx: Ctx, jobId: string, to: JobStatus, remarks?: string | null) {
  const job = await tx.serviceJob.findFirst({ where: { id: jobId, dealerId: { in: ctx.dealerIds } } });
  if (!job) throw notFound();
  if (job.status === to) return job;
  if (to === 'DELIVERED') throw badRequest('Use the delivery form to deliver a vehicle (QC check required)');
  if (!TRANSITIONS[job.status].includes(to)) throw conflict(`Status change ${job.status} → ${to} is not allowed`);
  if (to === 'CANCELLED') {
    if (!ctx.perms.has('job.cancel')) throw forbidden('Cancelling a job requires authorization');
    if (!remarks || remarks.trim().length < 5) throw badRequest('A cancellation reason is required');
  }
  if (ctx.user.role === 'TECHNICIAN' && !TECHNICIAN_TARGETS.includes(to)) throw forbidden('Technicians may only update diagnosis and repair stages');
  if (to === 'WAITING_DELIVERY') {
    const qc = await tx.qualityCheck.findFirst({ where: { jobId }, orderBy: { completedAt: 'desc' } });
    if (!qc || (!qc.passed && !qc.overrideReason)) throw conflict('Quality control must be passed (or formally overridden) before the vehicle can wait for delivery');
  }
  if (to === 'VEHICLE_RECEIVED' && job.status === 'DRAFT') throw badRequest('Use submit reception to finalize a draft');
  await recordStatus(tx, ctx, job, to, remarks);
  return tx.serviceJob.findUniqueOrThrow({ where: { id: jobId } });
}

export async function touchProgress(tx: Tx, jobId: string, at = new Date()) {
  await tx.serviceJob.update({ where: { id: jobId }, data: { lastProgressAt: at } });
}

/** Load a job in scope or throw 404 (never reveals existence outside scope). */
export async function jobInScope(tx: Tx, ctx: Ctx, jobId: string) {
  const job = await tx.serviceJob.findFirst({ where: { id: jobId, dealerId: { in: ctx.dealerIds } } });
  if (!job) throw notFound();
  return job;
}

export function assertWritableJob(job: { status: JobStatus }) {
  if (job.status === 'DELIVERED' || job.status === 'CANCELLED') throw conflict('This job is closed and can no longer be changed');
}
