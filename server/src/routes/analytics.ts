import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { parse, qstr, normalizeIdent } from '../lib/http.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { addDays, bkkDate, bkkEndOfDayExclusive, bkkStartOfDay, daysBetween, isValidDateStr, agingDays } from '../lib/time.js';
import { db, requirePerm, type Ctx } from '../auth/context.js';
import { computeSnapshot } from '../services/analytics.js';
import { buildBriefing } from '../services/briefing.js';

export const analyticsRouter = Router();

export function periodFrom(q: Record<string, unknown>) {
  const today = bkkDate();
  const from = qstr(q.from) ?? qstr(q.date) ?? today;
  const to = qstr(q.to) ?? qstr(q.date) ?? from;
  if (!isValidDateStr(from) || !isValidDateStr(to) || from > to) throw badRequest('Invalid date range');
  const days = Math.round((bkkStartOfDay(to).getTime() - bkkStartOfDay(from).getTime()) / 86400000) + 1;
  if (days > 400) throw badRequest('Date range too long (max 400 days)');
  return { from, to, days };
}

export function scopeDealers(ctx: Ctx, requested?: string): string[] {
  if (!requested) return ctx.dealerIds;
  const ids = requested.split(',');
  for (const id of ids) if (!ctx.accessibleDealerIds.includes(id)) throw forbidden();
  return ids;
}

function prevPeriod(from: string, to: string, days: number) {
  return { from: addDays(from, -days), to: addDays(to, -days) };
}

analyticsRouter.get('/snapshot', requirePerm('job.view'), async (req: Request, res) => {
  const ctx = req.ctx!;
  const { from, to, days } = periodFrom(req.query);
  const dealerIds = scopeDealers(ctx, qstr(req.query.dealerId));
  const out = await db(ctx, async (tx) => {
    const cur = await computeSnapshot(tx, { dealerIds, from, to });
    const prev = req.query.compare === '0' ? null : await computeSnapshot(tx, { dealerIds, ...prevPeriod(from, to, days) });
    return { ...cur, previousKpis: prev?.kpis ?? null, previousPeriod: prev?.period ?? null };
  }, { allDealers: true, timeout: 60000 });
  res.json(out);
});

analyticsRouter.get('/briefing', requirePerm('briefing.view'), async (req, res) => {
  const ctx = req.ctx!;
  const { from, to, days } = periodFrom(req.query);
  const lang = qstr(req.query.lang) === 'en' ? 'en' : (qstr(req.query.lang) ?? ctx.user.language) === 'en' ? 'en' : 'th';
  const dealerIds = scopeDealers(ctx, qstr(req.query.dealerId));
  const out = await db(ctx, async (tx) => {
    const cur = await computeSnapshot(tx, { dealerIds, from, to });
    const prev = await computeSnapshot(tx, { dealerIds, ...prevPeriod(from, to, days) });
    return { period: cur.period, kpis: cur.kpis, sections: buildBriefing(cur, prev, lang), notes: cur.notes };
  }, { allDealers: true, timeout: 60000 });
  res.json(out);
});

// ───────── Vehicle Model Intelligence ─────────
analyticsRouter.get('/models', requirePerm('job.view'), async (req, res) => {
  const ctx = req.ctx!;
  const { from, to } = periodFrom({ from: qstr(req.query.from) ?? addDays(bkkDate(), -89), to: qstr(req.query.to) ?? bkkDate() });
  const dealerIds = scopeDealers(ctx, qstr(req.query.dealerId));
  const category = qstr(req.query.category);
  const powertrain = qstr(req.query.powertrain);
  const serviceCenterId = qstr(req.query.serviceCenterId);
  const status = qstr(req.query.status);
  const fromAt = bkkStartOfDay(from), endExcl = bkkEndOfDayExclusive(to);
  const data = await db(ctx, async (tx) => {
    const [models, th] = await Promise.all([
      tx.officialVehicleModel.findMany({ include: { internalCategory: true } }),
      tx.systemSetting.findUnique({ where: { key: 'agingThresholds' } }),
    ]);
    const thr = (th?.value as { warning: number; escalation: number; critical: number }) ?? { warning: 7, escalation: 14, critical: 30 };
    const mm = new Map(models.map((m) => [m.id, m]));
    const jobs = await tx.serviceJob.findMany({
      where: {
        dealerId: { in: dealerIds }, status: status ? (status as never) : { not: 'DRAFT' }, receivedAt: { lt: endExcl },
        OR: [{ closedAt: null }, { receivedAt: { gte: fromAt } }, { closedAt: { gte: fromAt } }],
        ...(serviceCenterId ? { serviceCenterId } : {}),
        ...(powertrain ? { vehicle: { powertrain: powertrain as never } } : {}),
      },
      include: {
        vehicle: { select: { id: true, powertrain: true } }, diagnoses: { select: { failedComponent: true, rootCause: true } }, warranty: { select: { id: true } },
        ros: { include: { lines: { include: { deliveries: true } } } },
      },
    });
    const repeats = await tx.repeatRepairCandidate.findMany({ where: { dealerId: { in: dealerIds }, status: { in: ['CANDIDATE', 'CONFIRMED'] } }, select: { jobId: true, status: true } });
    const repeatSet = new Map(repeats.map((r) => [r.jobId, r.status]));
    const now = new Date();
    type Agg = {
      key: string; modelId: string | null; name: string; sourceType: string; category: string | null; internalCategory: string | null;
      totalJobs: number; vehicles: Set<string>; newJobs: number; completed: number; active: number; over7: number; over14: number; over30: number;
      repeat: number; repeatConfirmed: number; warranty: number; partsWaiting: number; tat: number[]; leadTimes: number[];
      complaints: Record<string, number>; components: Record<string, number>; rootCauses: Record<string, number>; jobIds: string[];
    };
    const agg = new Map<string, Agg>();
    for (const j of jobs) {
      const m = j.modelIdSnapshot ? mm.get(j.modelIdSnapshot) : null;
      if (category && m?.productCategory !== category && m?.internalCategoryCode !== category) continue;
      const key = m ? m.id : 'CUSTOM';
      let a = agg.get(key);
      if (!a) {
        a = {
          key, modelId: m?.id ?? null, name: m ? m.officialName : 'CUSTOM / UNVERIFIED MODEL', sourceType: m ? m.sourceType : 'CUSTOM', category: m?.productCategory ?? null,
          internalCategory: m?.internalCategory?.nameEn ?? null, totalJobs: 0, vehicles: new Set(), newJobs: 0, completed: 0, active: 0, over7: 0, over14: 0, over30: 0,
          repeat: 0, repeatConfirmed: 0, warranty: 0, partsWaiting: 0, tat: [], leadTimes: [], complaints: {}, components: {}, rootCauses: {}, jobIds: [],
        };
        agg.set(key, a);
      }
      a.totalJobs++; a.vehicles.add(j.vehicleId); a.jobIds.push(j.id);
      if (j.receivedAt >= fromAt) a.newJobs++;
      if (j.deliveredAt && j.deliveredAt >= fromAt && j.deliveredAt < endExcl) { a.completed++; a.tat.push(daysBetween(j.receivedAt, j.deliveredAt)); }
      if (!j.closedAt) {
        a.active++;
        const age = agingDays(j.receivedAt, now);
        if (age >= thr.warning) a.over7++;
        if (age >= thr.escalation) a.over14++;
        if (age >= thr.critical) a.over30++;
        if (j.ros.some((r) => r.status !== 'CANCELLED' && r.lines.some((l) => l.deliveries.reduce((s, d) => s + d.qty, 0) < l.qtyOrdered))) a.partsWaiting++;
      }
      if (repeatSet.has(j.id)) { a.repeat++; if (repeatSet.get(j.id) === 'CONFIRMED') a.repeatConfirmed++; }
      a.warranty += j.warranty.length;
      const cc = j.complaintCategory ?? 'UNSPECIFIED';
      a.complaints[cc] = (a.complaints[cc] ?? 0) + 1;
      for (const d of j.diagnoses) {
        if (d.failedComponent) a.components[d.failedComponent.trim().toUpperCase()] = (a.components[d.failedComponent.trim().toUpperCase()] ?? 0) + 1;
        if (d.rootCause) { const rc = d.rootCause.trim().slice(0, 60); a.rootCauses[rc] = (a.rootCauses[rc] ?? 0) + 1; }
      }
      for (const ro of j.ros) if (ro.status === 'FULLY_RECEIVED') {
        const last = ro.lines.flatMap((l) => l.deliveries.map((d) => d.receivedAt.getTime())).sort().pop();
        if (last) a.leadTimes.push((last - ro.submittedAt.getTime()) / 86400000);
      }
    }
    const top = (o: Record<string, number>) => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, v]) => ({ key: k, count: v }));
    const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);
    const items = [...agg.values()].map((a) => ({
      key: a.key, modelId: a.modelId, name: a.name, sourceType: a.sourceType, category: a.category, internalCategory: a.internalCategory,
      totalJobs: a.totalJobs, vehicles: a.vehicles.size, newJobs: a.newJobs, completed: a.completed, active: a.active, over7: a.over7, over14: a.over14, over30: a.over30,
      repeat: a.repeat, repeatConfirmed: a.repeatConfirmed, warranty: a.warranty, partsWaiting: a.partsWaiting, avgTurnaroundDays: avg(a.tat), avgPartsLeadTimeDays: avg(a.leadTimes),
      topComplaints: top(a.complaints), topComponents: top(a.components), rootCauses: top(a.rootCauses),
    })).sort((x, y) => y.totalJobs - x.totalJobs);
    const categories = [...new Set(models.map((m) => m.productCategory).filter(Boolean))];
    return { period: { from, to }, items, categories, unmappedCustom: items.find((i) => i.key === 'CUSTOM')?.totalJobs ?? 0 };
  }, { allDealers: true, timeout: 60000 });
  res.json(data);
});

// ───────── Dashboard layouts ─────────
const widgetSchema = z.object({ id: z.string().max(60), type: z.string().max(60), size: z.enum(['sm', 'md', 'lg', 'xl']).default('md'), settings: z.record(z.string(), z.unknown()).optional() });
analyticsRouter.get('/layouts', async (req, res) => {
  res.json({ items: await prisma.dashboardLayout.findMany({ where: { userId: req.ctx!.user.id }, orderBy: { createdAt: 'asc' } }) });
});
analyticsRouter.post('/layouts', requirePerm('dashboard.customize'), async (req, res) => {
  const body = parse(z.object({ name: z.string().trim().min(1).max(80), widgets: z.array(widgetSchema).max(40), isDefault: z.boolean().optional() }), req.body);
  const uid = req.ctx!.user.id;
  if ((await prisma.dashboardLayout.count({ where: { userId: uid } })) >= 12) throw badRequest('Maximum 12 layouts');
  if (body.isDefault) await prisma.dashboardLayout.updateMany({ where: { userId: uid }, data: { isDefault: false } });
  res.status(201).json(await prisma.dashboardLayout.create({ data: { ...body, widgets: body.widgets as never, userId: uid } }));
});
analyticsRouter.put('/layouts/:id', requirePerm('dashboard.customize'), async (req, res) => {
  const body = parse(z.object({ name: z.string().trim().min(1).max(80), widgets: z.array(widgetSchema).max(40), isDefault: z.boolean() }).partial(), req.body);
  const uid = req.ctx!.user.id;
  const l = await prisma.dashboardLayout.findFirst({ where: { id: req.params.id as string, userId: uid } });
  if (!l) throw notFound();
  if (body.isDefault) await prisma.dashboardLayout.updateMany({ where: { userId: uid }, data: { isDefault: false } });
  res.json(await prisma.dashboardLayout.update({ where: { id: l.id }, data: { ...body, widgets: body.widgets as never } }));
});
analyticsRouter.delete('/layouts/:id', requirePerm('dashboard.customize'), async (req, res) => {
  await prisma.dashboardLayout.deleteMany({ where: { id: req.params.id as string, userId: req.ctx!.user.id } });
  res.json({ ok: true });
});

// ───────── Global search (permission- and tenant-scoped) ─────────
analyticsRouter.get('/search', async (req, res) => {
  const ctx = req.ctx!;
  const q = qstr(req.query.q);
  if (!q || q.length < 2) return res.json({ results: [] });
  const norm = normalizeIdent(q);
  const can = (p: string) => ctx.perms.has(p);
  const out = await db(ctx, async (tx) => {
    const d = { dealerId: { in: ctx.dealerIds } };
    const ci = { contains: q, mode: 'insensitive' as const };
    const [jobs, vehicles, customers, ros, pos, lines, techs, claims] = await Promise.all([
      can('job.view') ? tx.serviceJob.findMany({ where: { ...d, OR: [{ jobNo: ci }, { modelNameSnapshot: ci }] }, take: 10, select: { id: true, jobNo: true, status: true, modelNameSnapshot: true, dealerId: true } }) : [],
      can('vehicle.view') ? tx.vehicle.findMany({ where: { ...d, deletedAt: null, OR: [{ vin: { contains: norm, mode: 'insensitive' } }, { registration: ci }, { modelNameSnapshot: ci }, { fleetNumber: ci }, { engineNumber: ci }] }, take: 10, select: { id: true, vin: true, registration: true, modelNameSnapshot: true, dealerId: true } }) : [],
      can('customer.view') ? tx.customer.findMany({ where: { ...d, deletedAt: null, OR: [{ name: ci }, { phone: { contains: q } }, { contactPerson: ci }] }, take: 10, select: { id: true, name: true, phone: true, type: true, dealerId: true } }) : [],
      can('parts.view') ? tx.fotonRo.findMany({ where: { ...d, roNumber: ci }, take: 10, select: { id: true, roNumber: true, status: true, jobId: true, dealerId: true } }) : [],
      can('parts.view') ? tx.dealerPurchaseOrder.findMany({ where: { ...d, poNumber: ci }, take: 10, select: { id: true, poNumber: true, supplier: true, jobId: true, dealerId: true } }) : [],
      can('parts.view') ? tx.partsOrderLine.findMany({ where: { ...d, partNumber: ci }, take: 10, select: { id: true, partNumber: true, description: true, ro: { select: { roNumber: true, jobId: true } }, dealerId: true } }) : [],
      tx.user.findMany({ where: { dealerId: { in: ctx.dealerIds }, role: { in: ['TECHNICIAN', 'WORKSHOP_SUPERVISOR'] }, fullName: ci }, take: 5, select: { id: true, fullName: true, dealerId: true } }),
      can('warranty.view') ? tx.warrantyClaim.findMany({ where: { ...d, claimNo: ci }, take: 5, select: { id: true, claimNo: true, jobId: true, status: true, dealerId: true } }) : [],
    ]);
    return [
      ...jobs.map((j) => ({ type: 'job', id: j.id, title: j.jobNo, subtitle: `${j.modelNameSnapshot ?? ''} · ${j.status}`, link: `/jobs/${j.id}`, dealerId: j.dealerId })),
      ...vehicles.map((v) => ({ type: 'vehicle', id: v.id, title: v.registration ?? v.vin, subtitle: `${v.vin} · ${v.modelNameSnapshot}`, link: `/vehicles/${v.id}`, dealerId: v.dealerId })),
      ...customers.map((c) => ({ type: 'customer', id: c.id, title: c.name, subtitle: `${c.type}${c.phone ? ` · ${c.phone}` : ''}`, link: `/customers/${c.id}`, dealerId: c.dealerId })),
      ...ros.map((r) => ({ type: 'ro', id: r.id, title: `FOTON RO ${r.roNumber}`, subtitle: r.status, link: `/jobs/${r.jobId}?tab=parts`, dealerId: r.dealerId })),
      ...pos.map((p) => ({ type: 'po', id: p.id, title: `PO ${p.poNumber}`, subtitle: p.supplier, link: p.jobId ? `/jobs/${p.jobId}?tab=parts` : '/parts?tab=po', dealerId: p.dealerId })),
      ...lines.map((l) => ({ type: 'part', id: l.id, title: l.partNumber, subtitle: `${l.description ?? ''} · RO ${l.ro.roNumber}`, link: `/jobs/${l.ro.jobId}?tab=parts`, dealerId: l.dealerId })),
      ...techs.map((t) => ({ type: 'technician', id: t.id, title: t.fullName, subtitle: 'Technician', link: `/jobs?technicianId=${t.id}`, dealerId: t.dealerId })),
      ...claims.map((c) => ({ type: 'warranty', id: c.id, title: `Claim ${c.claimNo}`, subtitle: c.status, link: `/jobs/${c.jobId}?tab=warranty`, dealerId: c.dealerId })),
    ];
  });
  res.json({ results: out });
});
