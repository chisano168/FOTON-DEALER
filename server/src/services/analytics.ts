import type { JobStatus } from '@prisma/client';
import type { Tx } from '../db.js';
import { agingDays, bkkDate, bkkEndOfDayExclusive, bkkStartOfDay, daysBetween, dateOnly } from '../lib/time.js';
import { getSettings } from './settings.js';

/**
 * Period snapshot used by BOTH the Command Center and the reports, so numbers
 * always match. Every figure is derived from database records:
 * - workshop state "as of" the end of the period comes from job_status_history,
 *   delay start/resolve dates, parts delivery dates and closing dates;
 * - values that have no history are labelled in `notes` as current values.
 */

export interface SnapshotOptions {
  dealerIds: string[];
  from: string; // YYYY-MM-DD (Asia/Bangkok) inclusive
  to: string; // inclusive
  now?: Date;
}

export type Snapshot = Awaited<ReturnType<typeof computeSnapshot>>;

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export async function computeSnapshot(tx: Tx, o: SnapshotOptions) {
  const now = o.now ?? new Date();
  const fromAt = bkkStartOfDay(o.from);
  const endExcl = bkkEndOfDayExclusive(o.to);
  /** The instant the snapshot represents: end of period, or now if the period includes today. */
  const asOf = endExcl > now ? now : new Date(endExcl.getTime() - 1);
  const isCurrent = endExcl > now;
  const settings = await getSettings(tx);
  const th = settings.agingThresholds;
  const notes: string[] = [];

  const [dealers, delayCats, jobs] = await Promise.all([
    tx.dealer.findMany({ where: { id: { in: o.dealerIds } }, select: { id: true, code: true, name: true, themeColor: true }, orderBy: { code: 'asc' } }),
    tx.delayCategory.findMany({ orderBy: { sortOrder: 'asc' } }),
    tx.serviceJob.findMany({
      where: {
        dealerId: { in: o.dealerIds }, status: { not: 'DRAFT' }, receivedAt: { lt: endExcl },
        OR: [{ closedAt: null }, { closedAt: { gte: fromAt } }],
      },
      include: {
        vehicle: { select: { vin: true, registration: true, modelNameSnapshot: true, powertrain: true } },
        customer: { select: { name: true, type: true } },
        statusHistory: { orderBy: { changedAt: 'asc' }, select: { toStatus: true, fromStatus: true, changedAt: true } },
        delays: true,
        ros: { include: { lines: { include: { deliveries: true } } } },
        tasks: { select: { technicianId: true, status: true, startedAt: true, completedAt: true, createdAt: true } },
      },
    }),
  ]);
  const dealerMap = new Map(dealers.map((d) => [d.id, d]));
  const catName = new Map(delayCats.map((c) => [c.code, { th: c.nameTh, en: c.nameEn }]));

  const statusAt = (j: (typeof jobs)[number], at: Date): JobStatus => {
    let s: JobStatus = 'VEHICLE_RECEIVED';
    for (const h of j.statusHistory) { if (h.changedAt <= at) s = h.toStatus; else break; }
    return s === 'DRAFT' ? 'VEHICLE_RECEIVED' : s;
  };
  const openAt = (j: (typeof jobs)[number], at: Date) => j.receivedAt <= at && (!j.closedAt || j.closedAt > at);

  const inPeriod = (d: Date | null | undefined) => !!d && d >= fromAt && d < endExcl;

  const intake = jobs.filter((j) => inPeriod(j.receivedAt));
  const carriedForward = jobs.filter((j) => j.receivedAt < fromAt && openAt(j, new Date(fromAt.getTime() - 1)));
  const completedIds = new Set(jobs.filter((j) => j.statusHistory.some((h) => h.toStatus === 'REPAIR_COMPLETED' && inPeriod(h.changedAt))).map((j) => j.id));
  const completed = jobs.filter((j) => completedIds.has(j.id));
  const delivered = jobs.filter((j) => j.status === 'DELIVERED' && inPeriod(j.deliveredAt));
  const cancelled = jobs.filter((j) => j.status === 'CANCELLED' && inPeriod(j.closedAt));
  const updated = jobs.filter((j) => j.statusHistory.some((h, i) => i > 0 && inPeriod(h.changedAt)) && !inPeriod(j.receivedAt));
  const open = jobs.filter((j) => openAt(j, asOf));

  const activeDelays = (j: (typeof jobs)[number]) => j.delays.filter((d) => d.startedAt <= asOf && (!d.resolvedAt || d.resolvedAt > asOf));
  const partsState = (j: (typeof jobs)[number]) => j.ros
    .filter((ro) => ro.submittedAt <= asOf && !(ro.status === 'CANCELLED' && ro.statusUpdatedAt <= asOf))
    .map((ro) => {
      const lines = ro.lines.map((l) => {
        const rec = l.deliveries.filter((d) => d.receivedAt <= asOf).reduce((s, d) => s + d.qty, 0);
        return { partNumber: l.partNumber, description: l.description, ordered: l.qtyOrdered, received: Math.min(rec, l.qtyOrdered), outstanding: Math.max(0, l.qtyOrdered - rec) };
      });
      return { roId: ro.id, roNumber: ro.roNumber, submittedAt: ro.submittedAt, expectedArrivalAt: ro.expectedArrivalAt, currentStatus: ro.status, lines, outstanding: lines.reduce((s, l) => s + l.outstanding, 0) };
    });

  const wipRows = open.map((j) => {
    const age = agingDays(j.receivedAt, asOf);
    const delays = activeDelays(j);
    const parts = partsState(j).filter((p) => p.outstanding > 0);
    const band = age >= th.critical ? 'CRITICAL' : age >= th.escalation ? 'ESCALATION' : age >= th.warning ? 'WARNING' : age >= th.monitor ? 'MONITOR' : 'NORMAL';
    const nextDelay = delays[0];
    return {
      jobId: j.id, jobNo: j.jobNo, dealerId: j.dealerId, dealerCode: dealerMap.get(j.dealerId)?.code ?? '', dealerName: dealerMap.get(j.dealerId)?.name ?? '',
      serviceCenterId: j.serviceCenterId, vin: j.vehicle.vin, registration: j.vehicle.registration, model: j.modelNameSnapshot ?? j.vehicle.modelNameSnapshot,
      modelId: j.modelIdSnapshot, modelSource: j.modelSourceSnapshot, powertrain: j.vehicle.powertrain,
      customer: j.customer?.name ?? null, customerType: j.customer?.type ?? null, receivedAt: j.receivedAt, agingDays: age, band,
      status: statusAt(j, asOf), priority: j.priority, vehicleDown: j.vehicleDown, complaint: j.complaint, complaintCategory: j.complaintCategory,
      delayCategories: delays.map((d) => d.categoryCode), delayDetails: delays.map((d) => d.details).join(' | '),
      responsible: nextDelay?.responsibleName ?? null, nextAction: nextDelay?.nextAction ?? null, nextActionDueAt: nextDelay?.nextActionDueAt ?? null,
      customerImpact: nextDelay?.customerImpact ?? null, escalation: nextDelay?.escalation ?? 'NONE',
      expectedCompletion: nextDelay?.expectedResolutionAt ?? j.expectedDeliveryAt, lastUpdate: j.lastProgressAt,
      partsWaiting: parts.length > 0, roNumbers: parts.map((p) => p.roNumber),
      partsOutstanding: parts.flatMap((p) => p.lines.filter((l) => l.outstanding > 0).map((l) => `${l.partNumber} x${l.outstanding}`)),
      factorySupport: j.factorySupportStatus, advisorId: j.advisorId,
    };
  }).sort((a, b) => b.agingDays - a.agingDays);
  if (isCurrent) notes.push('Snapshot reflects live records at generation time.');
  notes.push('Factory technical support status and job priority have no change history; current recorded values are shown.');

  const critical = wipRows.filter((r) => r.vehicleDown || r.priority === 'CRITICAL' || r.agingDays >= th.critical);
  const partsWaitingRows = wipRows.filter((r) => r.partsWaiting);

  // Parts lines (for RO tracking tables)
  const partsLines = open.flatMap((j) => partsState(j).flatMap((p) => p.lines.filter((l) => l.outstanding > 0).map((l) => ({
    dealerCode: dealerMap.get(j.dealerId)?.code ?? '', jobId: j.id, jobNo: j.jobNo, vin: j.vehicle.vin, registration: j.vehicle.registration, model: j.modelNameSnapshot,
    roNumber: p.roNumber, submittedAt: p.submittedAt, expectedArrivalAt: p.expectedArrivalAt, roStatus: p.currentStatus,
    partNumber: l.partNumber, description: l.description, ordered: l.ordered, received: l.received, outstanding: l.outstanding,
    overdue: !!p.expectedArrivalAt && p.expectedArrivalAt < asOf, agingDays: agingDays(j.receivedAt, asOf),
  }))));

  // Delay root cause at asOf
  const delayByCat: Record<string, { code: string; nameTh: string; nameEn: string; count: number; byDealer: Record<string, number> }> = {};
  for (const r of wipRows) for (const c of r.delayCategories) {
    delayByCat[c] ??= { code: c, nameTh: catName.get(c)?.th ?? c, nameEn: catName.get(c)?.en ?? c, count: 0, byDealer: {} };
    delayByCat[c].count++;
    delayByCat[c].byDealer[r.dealerCode] = (delayByCat[c].byDealer[r.dealerCode] ?? 0) + 1;
  }
  const delayedWithoutReason = wipRows.filter((r) => r.agingDays >= th.warning && r.delayCategories.length === 0);

  // Status distribution at asOf
  const statusDist: Record<string, number> = {};
  for (const r of wipRows) statusDist[r.status] = (statusDist[r.status] ?? 0) + 1;

  // Other modules (period-aware)
  const [warranty, repeats, followUps, actions, technicians, models] = await Promise.all([
    tx.warrantyClaim.findMany({ where: { dealerId: { in: o.dealerIds }, claimDate: { lt: endExcl } }, include: { job: { select: { jobNo: true } } } }),
    tx.repeatRepairCandidate.findMany({ where: { dealerId: { in: o.dealerIds }, createdAt: { lt: endExcl } } }),
    tx.followUp.findMany({ where: { dealerId: { in: o.dealerIds }, scheduledDate: { lt: dateOnly(bkkDate(endExcl)) } }, include: { job: { select: { jobNo: true, customer: { select: { name: true } } } } } }),
    tx.managementAction.findMany({ where: { dealerId: { in: o.dealerIds }, createdAt: { lt: endExcl } } }),
    tx.user.findMany({ where: { dealerId: { in: o.dealerIds }, role: { in: ['TECHNICIAN', 'WORKSHOP_SUPERVISOR'] } }, select: { id: true, fullName: true, dealerId: true, skills: true, dailyCapacityHours: true, active: true } }),
    tx.officialVehicleModel.findMany({ select: { id: true, officialName: true, productCategory: true, internalCategoryCode: true, sourceType: true } }),
  ]);

  const FINAL_W = ['APPROVED', 'REJECTED', 'CLOSED'];
  const warrantyPending = warranty.filter((c) => c.status !== 'DRAFT' && (!FINAL_W.includes(c.status) || c.statusUpdatedAt > asOf));
  const warrantyRows = warrantyPending.map((c) => ({ dealerCode: dealerMap.get(c.dealerId)?.code, claimNo: c.claimNo, jobNo: c.job.jobNo, status: FINAL_W.includes(c.status) && c.statusUpdatedAt > asOf ? 'PENDING (at period end)' : c.status, claimDate: c.claimDate, days: Math.floor(daysBetween(c.submittedAt ?? c.claimDate, asOf)), failedComponent: c.failedComponent }));

  const repeatRows = repeats.map((r) => ({ ...r, jobNo: jobs.find((j) => j.id === r.jobId)?.jobNo ?? null, statusAtEnd: r.reviewedAt && r.reviewedAt <= asOf ? r.status : 'CANDIDATE' }));

  const asOfDay = dateOnly(bkkDate(asOf));
  const fuDueInPeriod = followUps.filter((f) => f.scheduledDate >= dateOnly(o.from) && f.scheduledDate <= dateOnly(o.to));
  const fuDoneInPeriod = followUps.filter((f) => f.status === 'DONE' && inPeriod(f.contactedAt));
  const fuOverdue = followUps.filter((f) => f.scheduledDate < asOfDay && (f.status === 'PENDING' || (f.contactedAt && f.contactedAt > asOf && f.status === 'DONE')));
  const satisfaction = avg(fuDoneInPeriod.map((f) => f.satisfaction).filter((x): x is number => typeof x === 'number'));

  const actionsOpen = actions.filter((a) => !a.closedAt || a.closedAt > asOf).filter((a) => a.status !== 'CANCELLED' || (a.closedAt && a.closedAt > asOf));
  const actionsOverdue = actionsOpen.filter((a) => a.dueAt < asOf);

  // Technician workload at asOf
  const techRows = technicians.map((t) => {
    const tasks = jobs.flatMap((j) => j.tasks.map((x) => ({ ...x, jobId: j.id, jobOpen: openAt(j, asOf) }))).filter((x) => x.technicianId === t.id);
    const active = tasks.filter((x) => x.startedAt && x.startedAt <= asOf && (!x.completedAt || x.completedAt > asOf) && x.status !== 'CANCELLED');
    const pending = tasks.filter((x) => x.createdAt <= asOf && !x.startedAt && x.status === 'PENDING');
    const done = tasks.filter((x) => inPeriod(x.completedAt));
    const jobsAssigned = new Set(tasks.filter((x) => x.jobOpen).map((x) => x.jobId));
    return { id: t.id, name: t.fullName, dealerCode: dealerMap.get(t.dealerId ?? '')?.code ?? '', skills: t.skills, capacityHours: t.dailyCapacityHours, activeJobs: jobsAssigned.size, activeTasks: active.length, pendingTasks: pending.length, completedTasks: done.length };
  }).filter((t) => t.activeJobs + t.pendingTasks + t.completedTasks + t.activeTasks > 0 || true);
  const reworkByTech: Record<string, number> = {};
  const confirmedRepeatJobs = new Set(repeatRows.filter((r) => r.statusAtEnd === 'CONFIRMED').map((r) => r.previousJobId));
  for (const j of jobs) if (confirmedRepeatJobs.has(j.id)) for (const t of j.tasks) if (t.technicianId) reworkByTech[t.technicianId] = (reworkByTech[t.technicianId] ?? 0) + 1;

  // Dealer performance
  const dealerRows = dealers.map((d) => {
    const dj = (xs: typeof jobs) => xs.filter((j) => j.dealerId === d.id);
    const w = wipRows.filter((r) => r.dealerId === d.id);
    const del = dj(delivered);
    const tat = avg(del.map((j) => daysBetween(j.receivedAt, j.deliveredAt!)));
    const fuDue = fuDueInPeriod.filter((f) => f.dealerId === d.id);
    const fuDone = fuDue.filter((f) => f.status === 'DONE' && f.contactedAt && f.contactedAt <= asOf);
    const sat = avg(fuDoneInPeriod.filter((f) => f.dealerId === d.id).map((f) => f.satisfaction).filter((x): x is number => typeof x === 'number'));
    return {
      dealerId: d.id, code: d.code, name: d.name, color: d.themeColor,
      intake: dj(intake).length, completed: dj(completed).length, delivered: del.length, wip: w.length,
      over7: w.filter((r) => r.agingDays >= th.warning).length, over14: w.filter((r) => r.agingDays >= th.escalation).length, over30: w.filter((r) => r.agingDays >= th.critical).length,
      avgAgingOpen: avg(w.map((r) => r.agingDays)), avgTurnaroundDays: tat,
      partsWaiting: w.filter((r) => r.partsWaiting).length, critical: w.filter((r) => r.vehicleDown || r.priority === 'CRITICAL').length,
      repeat: repeatRows.filter((r) => r.dealerId === d.id && r.statusAtEnd !== 'DISMISSED').length,
      warrantyPending: warrantyPending.filter((c) => c.dealerId === d.id).length,
      followUpDue: fuDue.length, followUpCompletion: fuDue.length ? Math.round((fuDone.length / fuDue.length) * 100) : null,
      satisfaction: sat, delayedWithoutReason: delayedWithoutReason.filter((r) => r.dealerId === d.id).length,
      ev: w.filter((r) => r.powertrain === 'EV').length,
    };
  });

  // Model breakdown (standardized: official/approved model id; custom shown separately)
  const modelName = new Map(models.map((m) => [m.id, m]));
  const modelKey = (j: { modelIdSnapshot: string | null; modelNameSnapshot: string | null; modelSourceSnapshot: string | null }) =>
    j.modelIdSnapshot ? j.modelIdSnapshot : 'CUSTOM';
  const byModel: Record<string, { key: string; name: string; category: string | null; intake: number; delivered: number; wip: number; over7: number }> = {};
  const touch = (j: (typeof jobs)[number]) => {
    const k = modelKey(j);
    byModel[k] ??= { key: k, name: k === 'CUSTOM' ? 'CUSTOM / UNVERIFIED MODEL' : modelName.get(k)?.officialName ?? j.modelNameSnapshot ?? k, category: k === 'CUSTOM' ? null : modelName.get(k)?.productCategory ?? null, intake: 0, delivered: 0, wip: 0, over7: 0 };
    return byModel[k];
  };
  for (const j of intake) touch(j).intake++;
  for (const j of delivered) touch(j).delivered++;
  for (const r of wipRows) { const j = jobs.find((x) => x.id === r.jobId)!; const m = touch(j); m.wip++; if (r.agingDays >= th.warning) m.over7++; }

  // Daily timeline (period events)
  const timeline: { at: Date; jobId: string; jobNo: string; dealerCode?: string; event: string; from: string | null; vehicle: string; model: string | null }[] = jobs.flatMap((j) => j.statusHistory.filter((h) => inPeriod(h.changedAt)).map((h) => ({
    at: h.changedAt, jobId: j.id, jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, event: h.fromStatus ? h.toStatus : 'VEHICLE_RECEIVED', from: h.fromStatus,
    vehicle: j.vehicle.registration ?? j.vehicle.vin, model: j.modelNameSnapshot,
  })));
  for (const j of jobs) for (const ro of j.ros) {
    if (inPeriod(ro.submittedAt)) timeline.push({ at: ro.submittedAt, jobId: j.id, jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, event: 'PARTS_ORDERED', from: null, vehicle: j.vehicle.registration ?? j.vehicle.vin, model: `RO ${ro.roNumber}` });
    for (const l of ro.lines) for (const d of l.deliveries) if (inPeriod(d.receivedAt)) timeline.push({ at: d.receivedAt, jobId: j.id, jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, event: 'PARTS_RECEIVED', from: null, vehicle: j.vehicle.registration ?? j.vehicle.vin, model: `RO ${ro.roNumber} ${l.partNumber} x${d.qty}` });
  }
  timeline.sort((a, b) => a.at.getTime() - b.at.getTime());

  const kpis = {
    totalInWorkshop: wipRows.length,
    newJobs: intake.length,
    completedJobs: completed.length,
    delivered: delivered.length,
    cancelled: cancelled.length,
    updatedJobs: updated.length,
    carriedForward: carriedForward.length,
    activeWip: wipRows.filter((r) => !['WAITING_DELIVERY'].includes(r.status)).length,
    over7: wipRows.filter((r) => r.agingDays >= th.warning).length,
    over14: wipRows.filter((r) => r.agingDays >= th.escalation).length,
    over30: wipRows.filter((r) => r.agingDays >= th.critical).length,
    critical: critical.length,
    vehicleDown: wipRows.filter((r) => r.vehicleDown).length,
    partsWaiting: partsWaitingRows.length,
    partsLinesOutstanding: partsLines.length,
    warrantyPending: warrantyPending.length,
    factorySupportPending: wipRows.filter((r) => r.factorySupport === 'REQUESTED' || r.factorySupport === 'IN_PROGRESS').length,
    overdueFollowUps: fuOverdue.length,
    repeatRepairs: repeatRows.filter((r) => r.statusAtEnd !== 'DISMISSED').length,
    repeatConfirmed: repeatRows.filter((r) => r.statusAtEnd === 'CONFIRMED').length,
    noRecentUpdate: isCurrent ? wipRows.filter((r) => daysBetween(r.lastUpdate, now) >= settings.alertRules.noProgressDays).length : null,
    delayedWithoutReason: delayedWithoutReason.length,
    avgTurnaroundDays: avg(delivered.map((j) => daysBetween(j.receivedAt, j.deliveredAt!))),
    openActions: actionsOpen.length,
    overdueActions: actionsOverdue.length,
    followUpsDue: fuDueInPeriod.length,
    followUpsDone: fuDoneInPeriod.length,
    satisfaction,
  };

  return {
    period: { from: o.from, to: o.to, asOf, isCurrent, generatedAt: now }, thresholds: th, dealers, kpis, notes,
    wip: wipRows, critical, partsWaiting: partsWaitingRows, partsLines, delayedWithoutReason,
    delayRootCause: Object.values(delayByCat).sort((a, b) => b.count - a.count), statusDistribution: statusDist,
    intake: intake.map((j) => ({ jobId: j.id, jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, receivedAt: j.receivedAt, vin: j.vehicle.vin, registration: j.vehicle.registration, model: j.modelNameSnapshot, customer: j.customer?.name, complaint: j.complaint, priority: j.priority, vehicleDown: j.vehicleDown })),
    completed: completed.map((j) => ({ jobId: j.id, jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, receivedAt: j.receivedAt, completedAt: j.statusHistory.filter((h) => h.toStatus === 'REPAIR_COMPLETED' && inPeriod(h.changedAt)).pop()?.changedAt, model: j.modelNameSnapshot, registration: j.vehicle.registration })),
    deliveredRows: delivered.map((j) => ({ jobId: j.id, jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, receivedAt: j.receivedAt, deliveredAt: j.deliveredAt, turnaroundDays: Math.round(daysBetween(j.receivedAt, j.deliveredAt!) * 10) / 10, model: j.modelNameSnapshot, registration: j.vehicle.registration, customer: j.customer?.name })),
    carriedForwardRows: carriedForward.map((j) => ({ jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, receivedAt: j.receivedAt })),
    updatedRows: updated.map((j) => ({ jobNo: j.jobNo, dealerCode: dealerMap.get(j.dealerId)?.code, status: statusAt(j, asOf) })),
    warranty: warrantyRows, repeats: repeatRows,
    followUps: { due: fuDueInPeriod.length, done: fuDoneInPeriod.length, overdue: fuOverdue.map((f) => ({ jobNo: f.job.jobNo, customer: f.job.customer?.name, dayOffset: f.dayOffset, scheduled: f.scheduledDate.toISOString().slice(0, 10), dealerCode: dealerMap.get(f.dealerId)?.code })), satisfaction, unresolved: fuDoneInPeriod.filter((f) => f.escalationCandidate).length },
    actions: actionsOpen.map((a) => ({ id: a.id, title: a.title, dealerCode: dealerMap.get(a.dealerId)?.code, responsible: a.responsible, priority: a.priority, dueAt: a.dueAt, status: a.status, overdue: a.dueAt < asOf })),
    technicians: techRows.map((t) => ({ ...t, rework: reworkByTech[t.id] ?? 0 })),
    dealerPerformance: dealerRows, models: Object.values(byModel).sort((a, b) => b.wip + b.intake - (a.wip + a.intake)), timeline,
  };
}
