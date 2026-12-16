import { describe, it, expect, beforeAll } from 'vitest';
import ExcelJS from 'exceljs';
import { dealerSetup, receive, newVehicle, daysAgo, sys, createUser, login } from './helpers.js';
import { withScope } from '../src/db.js';
import { computeSnapshot } from '../src/services/analytics.js';
import { addDays, bkkDate } from '../src/lib/time.js';

describe('Reporting accuracy', () => {
  let S: Awaited<ReturnType<typeof dealerSetup>>;
  let old: { id: string; jobNo: string }, today1: { id: string }, today2: { id: string }, delivered: { id: string };
  const today = bkkDate();

  beforeAll(async () => {
    S = await dealerSetup();
    old = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(20));
    // old job changes status today — must NOT count as a new job
    await S.c.post(`/jobs/${old.id}/status`, { status: 'UNDER_DIAGNOSIS' });
    today1 = await receive(S.c, (await newVehicle(S.c)).id, new Date(Date.now() - 60000));
    today2 = await receive(S.c, (await newVehicle(S.c)).id, new Date(Date.now() - 30000), { vehicleDown: true });
    delivered = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(5));
    await sys(async (tx) => {
      const at = new Date(Date.now() - 10000);
      await tx.jobStatusHistory.create({ data: { dealerId: S.dealer.id, jobId: delivered.id, fromStatus: 'VEHICLE_RECEIVED', toStatus: 'REPAIR_COMPLETED', changedAt: at } });
      await tx.jobStatusHistory.create({ data: { dealerId: S.dealer.id, jobId: delivered.id, fromStatus: 'REPAIR_COMPLETED', toStatus: 'DELIVERED', changedAt: at } });
      await tx.serviceJob.update({ where: { id: delivered.id }, data: { status: 'DELIVERED', deliveredAt: at, closedAt: at, repairCompletedAt: at } });
    });
  });

  it('separates new, updated, completed, delivered, open and carried-forward jobs', async () => {
    const s = await withScope({ dealerIds: [S.dealer.id] }, (tx) => computeSnapshot(tx, { dealerIds: [S.dealer.id], from: today, to: today }));
    expect(s.intake.map((r) => r.jobId).sort()).toEqual([today1.id, today2.id].sort());
    expect(s.kpis.newJobs).toBe(2);
    expect(s.updatedRows.map((r) => r.jobNo)).toContain(old.jobNo);
    expect(s.kpis.delivered).toBe(1);
    expect(s.kpis.completedJobs).toBe(1);
    expect(s.kpis.totalInWorkshop).toBe(3);
    expect(s.kpis.carriedForward).toBe(2); // old + delivered were open at start of today
    expect(s.kpis.over14).toBe(1);
    expect(s.kpis.vehicleDown).toBe(1);
    // matches raw database counts
    const raw = await sys((tx) => tx.serviceJob.count({ where: { dealerId: S.dealer.id, closedAt: null, status: { not: 'DRAFT' } } }));
    expect(s.kpis.totalInWorkshop).toBe(raw);
  });

  it('historical reports use the state at that date, not current values', async () => {
    const tenDaysAgo = addDays(today, -10);
    const s = await withScope({ dealerIds: [S.dealer.id] }, (tx) => computeSnapshot(tx, { dealerIds: [S.dealer.id], from: tenDaysAgo, to: tenDaysAgo }));
    expect(s.wip.map((r) => r.jobId)).toEqual([old.id]);
    expect(s.wip[0].status).toBe('VEHICLE_RECEIVED'); // status today is UNDER_DIAGNOSIS
    expect(s.wip[0].agingDays).toBe(10);
    expect(s.kpis.newJobs).toBe(0);
    expect(s.kpis.delivered).toBe(0);
    expect(s.period.isCurrent).toBe(false);
  });

  it('API snapshot equals report dataset; generates PDF, XLSX (12 sheets) and CSV', async () => {
    const api = (await S.c.get(`/analytics/snapshot?date=${today}`)).body;
    expect(api.kpis.newJobs).toBe(2);
    const pdf = await S.c.post('/reports', { type: 'DAILY', format: 'PDF', language: 'th' });
    expect(pdf.status).toBe(201);
    const pdfFile = await S.c.get(`/reports/${pdf.body.id}/download`).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); });
    expect(pdfFile.status).toBe(200);
    expect((pdfFile.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const xlsx = await S.c.post('/reports', { type: 'DAILY', format: 'XLSX', language: 'en' });
    const xf = await S.c.get(`/reports/${xlsx.body.id}/download`).buffer(true).parse((res, cb) => { const b: Buffer[] = []; res.on('data', (c: Buffer) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xf.body as Buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['1 Executive Summary', '2 Dealer Performance', '3 Daily Job Intake', '4 Job Completion', '5 Work in Progress', '6 Vehicle Aging', '7 Critical Cases', '8 Parts & FOTON RO', '9 Warranty', '10 Follow-up', '11 Repeat Repair', '12 Management Actions']);
    expect(wb.getWorksheet('3 Daily Job Intake')!.rowCount).toBe(3); // header + 2
    expect(wb.getWorksheet('5 Work in Progress')!.views[0].state).toBe('frozen');
    const csv = await S.c.post('/reports', { type: 'WEEKLY', format: 'CSV' });
    const cf = await S.c.get(`/reports/${csv.body.id}/download`);
    const lines = cf.text.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0].split(',')[0]).toBe('jobNo');
    expect(lines.length).toBe(1 + 3);
    const hist = (await S.c.get('/reports')).body.items;
    expect(hist.length).toBeGreaterThanOrEqual(3);
    expect(hist[0].filePath).toBeUndefined();
  });

  it('produces a rule-based briefing with traceable references', async () => {
    expect((await S.c.get(`/analytics/briefing?date=${today}`)).status).toBe(403); // dealer users have no regional briefing
    const rsm = await createUser('REGIONAL_SERVICE_MANAGER', null, { assigned: [S.dealer.id] });
    const rc = await login(rsm.username);
    const b = (await rc.get(`/analytics/briefing?date=${today}&lang=en&dealerId=${S.dealer.id}`)).body;
    expect(b.kpis.newJobs).toBe(2);
    expect(b.sections.map((s: { key: string }) => s.key)).toEqual(['executive', 'changes', 'critical', 'aging', 'parts', 'dealers', 'repeat', 'customer', 'overdue', 'decisions']);
    const critical = b.sections.find((s: { key: string }) => s.key === 'critical');
    expect(critical.items.some((i: { refs: string[] }) => i.refs.length > 0)).toBe(true);
  });
});
