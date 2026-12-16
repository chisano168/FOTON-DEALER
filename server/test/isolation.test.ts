import { describe, it, expect, beforeAll } from 'vitest';
import { createUser, dealerSetup, login, receive, ensureReference, createDealer, uniq, sys } from './helpers.js';
import { withScope, prisma } from '../src/db.js';
import { runAlertEngine } from '../src/services/alerts.js';

describe('Dealer data isolation', () => {
  let A: Awaited<ReturnType<typeof dealerSetup>>, B: Awaited<ReturnType<typeof dealerSetup>>;
  let jobB: { id: string; jobNo: string }, roB: { id: string; roNumber: string };
  let attB: string, reportB: string;

  beforeAll(async () => {
    await ensureReference();
    A = await dealerSetup();
    B = await dealerSetup();
    jobB = await receive(B.c, B.vehicle.id, new Date(Date.now() - 9 * 86400000));
    roB = (await B.c.post(`/parts/jobs/${jobB.id}/ros`, { roNumber: 'RO-B-SECRET-1', submittedAt: new Date().toISOString(), lines: [{ partNumber: 'PB-001', qtyOrdered: 1 }] })).body;
    const att = await B.c.agent.post('/api/v1/system/attachments').set('x-csrf-token', B.c.csrf).field('entityType', 'JOB').field('entityId', jobB.id).attach('file', Buffer.from('%PDF-1.4\n%test'), 'b.pdf');
    attB = att.body.id;
    reportB = (await B.c.post('/reports', { type: 'DAILY', format: 'CSV' })).body.id;
    await runAlertEngine();
  });

  it('cannot read another dealer’s job, vehicle or customer by id (404, not 403)', async () => {
    expect((await A.c.get(`/jobs/${jobB.id}`)).status).toBe(404);
    expect((await A.c.get(`/master/vehicles/${B.vehicle.id}`)).status).toBe(404);
    expect((await A.c.get(`/master/customers/${B.customer.id}`)).status).toBe(404);
  });

  it('cannot modify another dealer’s records through the API', async () => {
    expect((await A.c.patch(`/jobs/${jobB.id}`, { complaint: 'hacked complaint text' })).status).toBe(404);
    expect((await A.c.post(`/jobs/${jobB.id}/status`, { status: 'UNDER_DIAGNOSIS' })).status).toBe(404);
    expect((await A.c.patch(`/parts/ros/${roB.id}`, { status: 'CANCELLED' })).status).toBe(404);
    expect((await A.c.post(`/parts/jobs/${jobB.id}/ros`, { roNumber: 'X1234', submittedAt: new Date().toISOString(), lines: [{ partNumber: 'P1', qtyOrdered: 1 }] })).status).toBe(404);
    expect((await A.c.post('/jobs', { vehicleId: B.vehicle.id, receivedAt: new Date().toISOString(), complaint: 'steal vehicle' })).status).toBe(400);
  });

  it('ignores a dealerId injected by the browser', async () => {
    const r = await A.c.post('/master/customers', { name: 'Injected', dealerId: B.dealer.id });
    expect(r.status).toBe(201);
    expect(r.body.dealerId).toBe(A.dealer.id);
  });

  it('lists, search and global search never include another dealer’s data', async () => {
    const jobs = await A.c.get('/jobs?dealerId=' + B.dealer.id);
    expect(jobs.body.items.every((j: { dealerId: string }) => j.dealerId === A.dealer.id)).toBe(true);
    const s1 = await A.c.get(`/analytics/search?q=${jobB.jobNo}`);
    expect(s1.body.results).toHaveLength(0);
    const s2 = await A.c.get('/analytics/search?q=RO-B-SECRET');
    expect(s2.body.results).toHaveLength(0);
    const s3 = await A.c.get(`/analytics/search?q=${B.vehicle.vin}`);
    expect(s3.body.results).toHaveLength(0);
    const ros = await A.c.get('/parts/ros?q=RO-B-SECRET');
    expect(ros.body.items).toHaveLength(0);
    const alerts = await A.c.get('/ops/alerts?resolution=ALL');
    expect(alerts.body.items.every((a: { dealerId: string }) => a.dealerId === A.dealer.id)).toBe(true);
  });

  it('dashboards and snapshots only count the user’s dealer', async () => {
    const snapA = await A.c.get('/analytics/snapshot');
    expect(snapA.body.wip.every((r: { dealerId: string }) => r.dealerId === A.dealer.id)).toBe(true);
    expect((await A.c.get(`/analytics/snapshot?dealerId=${B.dealer.id}`)).status).toBe(403);
  });

  it('cannot download another dealer’s attachment or report', async () => {
    expect((await A.c.get(`/system/attachments/${attB}`)).status).toBe(404);
    expect((await B.c.get(`/system/attachments/${attB}`)).status).toBe(200);
    expect((await A.c.get(`/reports/${reportB}/download`)).status).toBe(404);
    expect((await A.c.post('/reports', { type: 'DAILY', format: 'CSV', dealerIds: [B.dealer.id] })).status).toBe(403);
    const hist = await A.c.get('/reports');
    expect(hist.body.items.find((r: { id: string }) => r.id === reportB)).toBeUndefined();
  });

  it('dealer users cannot switch dealer', async () => {
    expect((await A.c.post('/auth/switch-dealer', { dealerId: B.dealer.id })).status).toBe(403);
  });

  it('PostgreSQL Row-Level Security blocks cross-tenant reads and writes even if app filters are missing', async () => {
    const seen = await withScope({ dealerIds: [A.dealer.id] }, (tx) => tx.serviceJob.findMany({ where: { id: jobB.id } }));
    expect(seen).toHaveLength(0);
    const all = await withScope({ dealerIds: [A.dealer.id] }, (tx) => tx.fotonRo.findMany());
    expect(all.every((r) => r.dealerId === A.dealer.id)).toBe(true);
    await expect(withScope({ dealerIds: [A.dealer.id] }, (tx) => tx.customer.create({ data: { dealerId: B.dealer.id, code: 'X', name: 'X' } }))).rejects.toThrow(/row-level security/i);
    const none = await prisma.serviceJob.findMany(); // no tenant context at all
    expect(none).toHaveLength(0);
  });

  it('regional managers see only assigned dealers and switching is audited', async () => {
    const rsm = await createUser('REGIONAL_SERVICE_MANAGER', null, { assigned: [A.dealer.id] });
    const c = await login(rsm.username);
    expect((await c.get(`/jobs/${jobB.id}`)).status).toBe(404);
    const me = await c.get('/auth/me');
    expect(me.body.dealers.map((d: { id: string }) => d.id)).toEqual([A.dealer.id]);
    expect((await c.post('/auth/switch-dealer', { dealerId: B.dealer.id })).status).toBe(403);
    expect((await c.post('/auth/switch-dealer', { dealerId: A.dealer.id })).status).toBe(200);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'DEALER_SWITCH', actorId: rsm.id } });
    expect(audit?.dealerId).toBe(A.dealer.id);
    const other = await createDealer(uniq('Z'));
    expect((await c.post('/ops/actions', { dealerId: other.id, title: 'Not my dealer', responsible: 'Someone', dueAt: new Date().toISOString() })).status).toBe(403);
  });

  it('super admin sees all dealers; regional viewer cannot write', async () => {
    const sa = await createUser('SUPER_ADMIN', null);
    const c = await login(sa.username);
    expect((await c.get(`/jobs/${jobB.id}`)).status).toBe(200);
    const viewer = await createUser('REGIONAL_VIEWER', null, { assigned: [A.dealer.id] });
    const v = await login(viewer.username);
    expect((await v.post('/ops/actions', { dealerId: A.dealer.id, title: 'x', responsible: 'x', dueAt: new Date().toISOString() })).status).toBe(403);
    void sys;
  });
});
