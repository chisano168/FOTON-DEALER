import { describe, it, expect, beforeAll } from 'vitest';
import { dealerSetup, receive, newVehicle, daysAgo, createUser, login } from './helpers.js';
import { prisma, withScope } from '../src/db.js';
import { addDays, bkkDate } from '../src/lib/time.js';

describe('Vehicle reception → delivery workflow', () => {
  let S: Awaited<ReturnType<typeof dealerSetup>>;
  beforeAll(async () => { S = await dealerSetup(); });

  it('generates a unique job number and records the initial status', async () => {
    const v = await newVehicle(S.c, S.customer.id);
    const j = await receive(S.c, v.id);
    expect(j.jobNo).toMatch(new RegExp(`^${S.dealer.code}-\\d{6}-\\d{3}$`));
    const d = (await S.c.get(`/jobs/${j.id}`)).body;
    expect(d.statusHistory).toHaveLength(1);
    expect(d.statusHistory[0].toStatus).toBe('VEHICLE_RECEIVED');
  });

  it('prevents a second open job for the same vehicle', async () => {
    const v = await newVehicle(S.c);
    await receive(S.c, v.id);
    const r = await S.c.post('/jobs', { vehicleId: v.id, receivedAt: new Date().toISOString(), complaint: 'Another complaint here' });
    expect(r.status).toBe(409);
  });

  it('saves a draft and submits it later', async () => {
    const v = await newVehicle(S.c);
    const r = await S.c.post('/jobs', { vehicleId: v.id, receivedAt: new Date().toISOString(), complaint: 'Draft complaint text', draft: true });
    expect(r.body.status).toBe('DRAFT');
    const sub = await S.c.post(`/jobs/${r.body.id}/submit`);
    expect(sub.body.status).toBe('VEHICLE_RECEIVED');
  });

  it('runs the full workflow with controlled transitions, QC gate and follow-ups', async () => {
    const v = await newVehicle(S.c, S.customer.id);
    const recv = daysAgo(3);
    const j = await receive(S.c, v.id, recv, { inspection: { exteriorCondition: 'Good', fuelLevel: '1/2', accessories: ['Spare tyre'] } });
    // invalid jump
    expect((await S.c.post(`/jobs/${j.id}/status`, { status: 'REPAIR_COMPLETED' })).status).toBe(409);
    expect((await S.c.post(`/jobs/${j.id}/status`, { status: 'DELIVERED' })).status).toBe(400);
    // diagnosis moves to UNDER_DIAGNOSIS and keeps complaint separate from findings
    const dg = await S.c.post(`/jobs/${j.id}/diagnoses`, { dtc: 'P0299', findings: 'Turbo boost low', rootCause: 'Leaking intercooler hose', failedComponent: 'Intercooler hose', recommendedRepair: 'Replace hose' });
    expect(dg.status).toBe(201);
    let d = (await S.c.get(`/jobs/${j.id}`)).body;
    expect(d.status).toBe('UNDER_DIAGNOSIS');
    expect(d.complaint).toMatch(/Engine warning/);
    // parts
    const ro = await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'ro-2026/00123', submittedAt: new Date().toISOString(), lines: [{ partNumber: 'p-1001', qtyOrdered: 2 }] });
    expect(ro.status).toBe(201);
    d = (await S.c.get(`/jobs/${j.id}`)).body;
    expect(d.status).toBe('WAITING_PARTS');
    const line = ro.body.lines[0];
    await S.c.post(`/parts/lines/${line.id}/deliveries`, { receivedAt: new Date().toISOString(), qty: 2 });
    d = (await S.c.get(`/jobs/${j.id}`)).body;
    expect(d.status).toBe('PARTS_RECEIVED');
    // repair
    const t = await S.c.post(`/jobs/${j.id}/tasks`, { type: 'PART_REPLACEMENT', description: 'Replace intercooler hose', status: 'IN_PROGRESS' });
    expect(t.status).toBe(201);
    expect((await S.c.get(`/jobs/${j.id}`)).body.status).toBe('UNDER_REPAIR');
    await S.c.patch(`/jobs/tasks/${t.body.id}`, { status: 'DONE' });
    expect((await S.c.post(`/jobs/${j.id}/status`, { status: 'REPAIR_COMPLETED' })).status).toBe(200);
    // delivery blocked before QC
    const early = await S.c.post(`/jobs/${j.id}/delivery`, { deliveredAt: new Date().toISOString(), customerRep: 'Mr. Driver', repairSummary: 'Replaced hose', customerConfirmed: true });
    expect(early.status).toBe(409);
    // QC with a failed mandatory item → cannot move to waiting delivery
    const tpl = (await S.c.get(`/jobs/${j.id}/qc-template`)).body;
    const results = tpl.items.map((i: { key: string; labelEn: string; mandatory: boolean }) => ({ key: i.key, label: i.labelEn, mandatory: i.mandatory, passed: true }));
    results[0].passed = false;
    expect((await S.c.post(`/jobs/${j.id}/qc`, { templateId: tpl.id, results })).body.passed).toBe(false);
    expect((await S.c.post(`/jobs/${j.id}/status`, { status: 'WAITING_DELIVERY' })).status).toBe(409);
    results[0].passed = true;
    expect((await S.c.post(`/jobs/${j.id}/qc`, { templateId: tpl.id, results })).body.passed).toBe(true);
    expect((await S.c.post(`/jobs/${j.id}/road-tests`, { required: true, testedAt: new Date().toISOString(), driverName: 'Tester', distanceKm: 12, result: 'PASS' })).status).toBe(201);
    expect((await S.c.post(`/jobs/${j.id}/status`, { status: 'WAITING_DELIVERY' })).status).toBe(200);
    const deliveredAt = new Date();
    const del = await S.c.post(`/jobs/${j.id}/delivery`, { deliveredAt: deliveredAt.toISOString(), customerRep: 'Mr. Driver', repairSummary: 'Replaced intercooler hose', customerConfirmed: true, odometer: 120500 });
    expect(del.status).toBe(201);
    // Follow-ups: Day 3,6,9,12,15,30 in Asia/Bangkok
    const fus = del.body.followUps.map((f: { dayOffset: number; scheduledDate: string }) => [f.dayOffset, f.scheduledDate.slice(0, 10)]);
    expect(fus).toEqual([3, 6, 9, 12, 15, 30].map((n) => [n, addDays(bkkDate(deliveredAt), n)]));
    d = (await S.c.get(`/jobs/${j.id}`)).body;
    expect(d.status).toBe('DELIVERED');
    expect(new Date(d.receivedAt).getTime()).toBe(recv.getTime());
    expect(d.agingDays).toBe(3);
    // every transition is recorded
    const chain = d.statusHistory.map((h: { toStatus: string }) => h.toStatus);
    expect(chain).toEqual(['VEHICLE_RECEIVED', 'UNDER_DIAGNOSIS', 'WAITING_PARTS', 'PARTS_RECEIVED', 'UNDER_REPAIR', 'REPAIR_COMPLETED', 'QUALITY_CONTROL', 'WAITING_DELIVERY', 'DELIVERED']);
    // closed jobs cannot be changed
    expect((await S.c.patch(`/jobs/${j.id}`, { complaint: 'changed after delivery' })).status).toBe(409);
    // audit log
    const audits = await prisma.auditLog.count({ where: { entityId: j.id, action: 'STATUS_CHANGE' } });
    expect(audits).toBeGreaterThanOrEqual(7);
  });

  it('QC override requires authorization and a justification', async () => {
    const adv = await createUser('SERVICE_ADVISOR', S.dealer.id);
    const a = await login(adv.username, { code: S.dealer.code });
    const v = await newVehicle(S.c);
    const j = await receive(S.c, v.id);
    await S.c.post(`/jobs/${j.id}/status`, { status: 'UNDER_DIAGNOSIS' });
    await S.c.post(`/jobs/${j.id}/status`, { status: 'UNDER_REPAIR' });
    await S.c.post(`/jobs/${j.id}/status`, { status: 'REPAIR_COMPLETED' });
    const body = { deliveredAt: new Date().toISOString(), customerRep: 'Customer', repairSummary: 'Urgent release', customerConfirmed: true, qcOverrideReason: 'Customer insisted on urgent release' };
    await withScope({ dealerIds: [S.dealer.id] }, (tx) => tx.serviceJob.update({ where: { id: j.id }, data: { status: 'QUALITY_CONTROL' } }));
    expect((await a.post(`/jobs/${j.id}/delivery`, body)).status).toBe(409); // advisor lacks qc.override
    const ok = await S.c.post(`/jobs/${j.id}/delivery`, body);
    expect(ok.status).toBe(201);
    expect(ok.body.delivery.qcOverride).toBe(true);
  });

  it('technicians cannot cancel jobs or set non-workshop statuses', async () => {
    const tech = await createUser('TECHNICIAN', S.dealer.id);
    const t = await login(tech.username, { code: S.dealer.code });
    const v = await newVehicle(S.c);
    const j = await receive(S.c, v.id);
    expect((await t.post(`/jobs/${j.id}/status`, { status: 'CANCELLED', remarks: 'cancel by tech' })).status).toBe(403);
    expect((await t.post(`/jobs/${j.id}/status`, { status: 'UNDER_DIAGNOSIS' })).status).toBe(200);
    expect((await t.post('/master/customers', { name: 'x' })).status).toBe(403);
  });

  it('cancellation needs a reason and closes the job', async () => {
    const v = await newVehicle(S.c);
    const j = await receive(S.c, v.id);
    expect((await S.c.post(`/jobs/${j.id}/status`, { status: 'CANCELLED' })).status).toBe(400);
    const r = await S.c.post(`/jobs/${j.id}/status`, { status: 'CANCELLED', remarks: 'Customer withdrew the vehicle' });
    expect(r.body.closedAt).toBeTruthy();
  });
});

describe('Vehicle aging clock', () => {
  it('does not reset on status change, transfer or technician change and the DB forbids editing it', async () => {
    const S = await dealerSetup();
    const v = await newVehicle(S.c);
    const recv = daysAgo(10);
    const j = await receive(S.c, v.id, recv);
    await S.c.post(`/jobs/${j.id}/status`, { status: 'UNDER_DIAGNOSIS' });
    await S.c.post(`/jobs/${j.id}/status`, { status: 'WAITING_PARTS' });
    const sc = (await S.c.get('/master/lookups')).body.serviceCenters[0];
    const sc2 = await prisma.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('app.bypass_rls','on',true)`; return tx.serviceCenter.create({ data: { dealerId: S.dealer.id, code: 'BR2', name: 'Branch 2' } }); });
    expect((await S.c.post(`/jobs/${j.id}/transfer`, { toCenterId: sc2.id, reason: 'Specialist EV bay' })).status).toBe(201);
    void sc;
    const d = (await S.c.get(`/jobs/${j.id}`)).body;
    expect(new Date(d.receivedAt).getTime()).toBe(recv.getTime());
    expect(d.agingDays).toBe(10);
    expect((await S.c.patch(`/jobs/${j.id}`, { receivedAt: new Date().toISOString() })).status).toBe(409);
    await expect(withScope({ dealerIds: [S.dealer.id] }, (tx) => tx.serviceJob.update({ where: { id: j.id }, data: { receivedAt: new Date() } }))).rejects.toThrow(/immutable/);
  });
});

describe('Aging filter', () => {
  it('includes a vehicle received late on the boundary day (calendar-day aging)', async () => {
    const S = await dealerSetup();
    const lateBoundary = daysAgo(7, 22); // 22:00 Bangkok, 7 calendar days ago
    const early = await receive(S.c, (await newVehicle(S.c)).id, lateBoundary);
    const recent = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(6, 1));
    const ids = (await S.c.get('/jobs?agingMin=7&pageSize=100')).body.items.map((j: { id: string; agingDays: number }) => j.id);
    expect(ids).toContain(early.id);
    expect(ids).not.toContain(recent.id);
  });
});
