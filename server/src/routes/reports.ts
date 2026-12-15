import { Router } from 'express';
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma, withScope } from '../db.js';
import { config } from '../config.js';
import { parse, qstr } from '../lib/http.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { addDays, bkkDate, bkkEndOfDayExclusive, bkkStartOfDay, isValidDateStr } from '../lib/time.js';
import { requirePerm, type Ctx } from '../auth/context.js';
import { computeSnapshot } from '../services/analytics.js';
import { buildBriefing } from '../services/briefing.js';
import { getSettings } from '../services/settings.js';
import { renderPdf, type ReportInput } from '../reports/pdf.js';
import { renderCsv, renderXlsx } from '../reports/tabular.js';
import { lbl } from '../reports/labels.js';

export const reportsRouter = Router();

export const REPORT_TYPES = ['DAILY', 'WEEKLY', 'MONTHLY', 'DEALER_PERFORMANCE', 'AGING', 'PARTS', 'REPEAT', 'WARRANTY', 'FOLLOWUP', 'TECHNICIAN', 'CRITICAL'] as const;
const MIME = { PDF: 'application/pdf', XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', CSV: 'text/csv; charset=utf-8' } as const;
const EXT = { PDF: 'pdf', XLSX: 'xlsx', CSV: 'csv' } as const;

export function resolvePeriod(type: string, date: string, from?: string, to?: string) {
  if (from && to) return { from, to };
  if (type === 'WEEKLY') return { from: addDays(date, -6), to: date };
  if (type === 'MONTHLY') {
    const first = `${date.slice(0, 7)}-01`;
    const nextMonth = new Date(`${first}T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const last = addDays(nextMonth.toISOString().slice(0, 10), -1);
    const today = bkkDate();
    return { from: first, to: last > today ? today : last };
  }
  return { from: date, to: date };
}

/** Generate a report file and record it. Scope is validated by the caller. */
export async function generateReport(ctx: Ctx, opts: { type: string; from: string; to: string; dealerIds: string[]; language: 'th' | 'en'; format: 'PDF' | 'XLSX' | 'CSV' }) {
  const report = await prisma.report.create({ data: { type: opts.type, periodStart: opts.from, periodEnd: opts.to, dealerIds: opts.dealerIds, language: opts.language, format: opts.format, generatedById: ctx.user.id } });
  try {
    const input = await withScope({ dealerIds: opts.dealerIds }, async (tx) => {
      const days = Math.round((bkkStartOfDay(opts.to).getTime() - bkkStartOfDay(opts.from).getTime()) / 86400000) + 1;
      const snapshot = await computeSnapshot(tx, { dealerIds: opts.dealerIds, from: opts.from, to: opts.to });
      const prev = await computeSnapshot(tx, { dealerIds: opts.dealerIds, from: addDays(opts.from, -days), to: addDays(opts.to, -days) });
      const settings = await getSettings(tx);
      const endExcl = bkkEndOfDayExclusive(opts.to);
      const pos = await tx.dealerPurchaseOrder.findMany({
        where: { dealerId: { in: opts.dealerIds }, poDate: { lt: endExcl }, OR: [{ actualArrivalAt: null }, { actualArrivalAt: { gte: bkkStartOfDay(opts.from) } }], status: { not: 'CANCELLED' } },
        include: { ro: { select: { roNumber: true } } }, orderBy: { poDate: 'asc' },
      });
      const dealers = snapshot.dealers;
      const scopeLabel = dealers.length === 1 ? `${dealers[0].code} ${dealers[0].name}` : `${lbl('allDealers', opts.language)} (${dealers.map((d) => d.code).join(', ')})`;
      const r: ReportInput = {
        type: opts.type, lang: opts.language, snapshot, briefing: buildBriefing(snapshot, prev, opts.language), scopeLabel,
        organization: settings.report.organization, footerNote: settings.report.footerNote,
        pos: pos.map((p) => ({ dealerCode: dealers.find((d) => d.id === p.dealerId)?.code ?? '', poNumber: p.poNumber, supplier: p.supplier, partNumber: p.partNumber, quantity: p.quantity, expectedArrivalAt: p.expectedArrivalAt, status: p.actualArrivalAt && p.actualArrivalAt < endExcl ? 'RECEIVED' : p.status, roNumber: p.ro?.roNumber ?? null })),
      };
      return r;
    }, { timeout: 120000 });
    const buf = opts.format === 'PDF' ? await renderPdf(input) : opts.format === 'XLSX' ? await renderXlsx(input) : renderCsv(input);
    const dir = path.join(config.storageDir, 'reports');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${report.id}.${EXT[opts.format]}`);
    await fs.writeFile(file, buf);
    const done = await prisma.report.update({ where: { id: report.id }, data: { status: 'READY', filePath: path.relative(config.storageDir, file), fileSize: buf.length } });
    await prisma.auditLog.create({ data: { actorId: ctx.user.id, actorName: ctx.user.fullName, actorRole: ctx.user.role, action: 'REPORT_GENERATE', entity: 'Report', entityId: report.id, after: { type: opts.type, from: opts.from, to: opts.to, format: opts.format, dealers: opts.dealerIds.length }, ip: ctx.ip } });
    return done;
  } catch (e) {
    await prisma.report.update({ where: { id: report.id }, data: { status: 'FAILED', error: String((e as Error).message).slice(0, 1000) } });
    throw e;
  }
}

function canAccessReport(ctx: Ctx, r: { generatedById: string; dealerIds: string[] }) {
  // Every dealer in the report must be within the user's CURRENT authorization.
  return r.dealerIds.length > 0 && r.dealerIds.every((id) => ctx.accessibleDealerIds.includes(id));
}

const genSchema = z.object({
  type: z.enum(REPORT_TYPES).default('DAILY'),
  date: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  dealerIds: z.union([z.literal('ALL'), z.array(z.string().uuid()).min(1)]).default('ALL'),
  language: z.enum(['th', 'en']).default('th'),
  format: z.enum(['PDF', 'XLSX', 'CSV']).default('PDF'),
});

reportsRouter.post('/', requirePerm('report.generate'), async (req, res) => {
  const ctx = req.ctx!;
  const body = parse(genSchema, req.body);
  const date = body.date ?? bkkDate();
  if (!isValidDateStr(date) || (body.from && !isValidDateStr(body.from)) || (body.to && !isValidDateStr(body.to))) throw badRequest('Invalid date');
  const { from, to } = resolvePeriod(body.type, date, body.from, body.to);
  if (from > to) throw badRequest('Invalid date range');
  if (from > bkkDate()) throw badRequest('Cannot report on a future date');
  let dealerIds: string[];
  if (body.dealerIds === 'ALL') dealerIds = ctx.dealerIds;
  else {
    for (const id of body.dealerIds) if (!ctx.accessibleDealerIds.includes(id)) throw forbidden();
    dealerIds = body.dealerIds;
  }
  if (!dealerIds.length) throw badRequest('No dealers in scope');
  const r = await generateReport(ctx, { type: body.type, from, to, dealerIds, language: body.language, format: body.format });
  res.status(201).json(r);
});

reportsRouter.get('/', requirePerm('report.view'), async (req, res) => {
  const ctx = req.ctx!;
  const rows = await prisma.report.findMany({ where: { dealerIds: { hasSome: ctx.accessibleDealerIds } }, orderBy: { generatedAt: 'desc' }, take: 300 });
  const visible = rows.filter((r) => canAccessReport(ctx, r));
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(visible.map((r) => r.generatedById))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  res.json({ items: visible.map((r) => ({ ...r, filePath: undefined, generatedByName: users.get(r.generatedById) })) });
});

reportsRouter.get('/:id/download', requirePerm('report.view'), async (req, res) => {
  const ctx = req.ctx!;
  const r = await prisma.report.findUnique({ where: { id: String(req.params.id) } });
  if (!r || !canAccessReport(ctx, r) || r.status !== 'READY' || !r.filePath) throw notFound();
  const abs = path.resolve(config.storageDir, r.filePath);
  if (!abs.startsWith(path.resolve(config.storageDir) + path.sep)) throw notFound();
  const name = `FOTON_${r.type}_${r.periodStart}${r.periodEnd !== r.periodStart ? `_${r.periodEnd}` : ''}.${EXT[r.format]}`;
  res.setHeader('Content-Type', MIME[r.format]);
  res.setHeader('Content-Disposition', `${qstr(req.query.inline) === '1' && r.format === 'PDF' ? 'inline' : 'attachment'}; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(await fs.readFile(abs));
});

reportsRouter.post('/:id/regenerate', requirePerm('report.generate'), async (req, res) => {
  const ctx = req.ctx!;
  const r = await prisma.report.findUnique({ where: { id: String(req.params.id) } });
  if (!r || !canAccessReport(ctx, r)) throw notFound();
  const out = await generateReport(ctx, { type: r.type, from: r.periodStart, to: r.periodEnd, dealerIds: r.dealerIds, language: r.language as 'th' | 'en', format: r.format });
  res.status(201).json(out);
});

void audit;
