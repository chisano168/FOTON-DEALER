import { describe, it, expect } from 'vitest';
import { dealerSetup, receive, newVehicle, daysAgo } from './helpers.js';
import { prisma } from '../src/db.js';
import { runAlertEngine } from '../src/services/alerts.js';
import { sys } from './helpers.js';

const alertsFor = (jobId: string, type?: string) => sys((tx) => tx.alert.findMany({ where: { jobId, ...(type ? { type } : {}) } }));

describe('Vehicle aging alerts', () => {
  it('no aging alert at 6 days; alert generated on day 7 (not day 8)', async () => {
    const S = await dealerSetup();
    const j6 = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(6));
    const j7 = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(7));
    await runAlertEngine();
    expect(await alertsFor(j6.id, 'AGING')).toHaveLength(0);
    const a = await alertsFor(j7.id, 'AGING');
    expect(a).toHaveLength(1);
    expect(a[0].level).toBe(7);
    expect(a[0].priority).toBe('MEDIUM');
  });

  it('does not duplicate on re-evaluation; escalates the same alert at 14 and 30 days', async () => {
    const S = await dealerSetup();
    const recv = daysAgo(8);
    const j = await receive(S.c, (await newVehicle(S.c)).id, recv);
    await runAlertEngine();
    await runAlertEngine();
    let a = await alertsFor(j.id, 'AGING');
    expect(a).toHaveLength(1);
    // acknowledge — must stay OPEN
    expect((await S.c.post(`/ops/alerts/${a[0].id}/acknowledge`)).status).toBe(200);
    a = await alertsFor(j.id, 'AGING');
    expect(a[0].acknowledgedAt).not.toBeNull();
    expect(a[0].resolution).toBe('OPEN');
    // simulate time passing to day 14 and 30
    await runAlertEngine(new Date(recv.getTime() + 14 * 86400000));
    a = await alertsFor(j.id, 'AGING');
    expect(a).toHaveLength(1);
    expect(a[0].level).toBe(14);
    expect(a[0].priority).toBe('HIGH');
    expect(a[0].acknowledgedAt).toBeNull(); // escalation requires fresh acknowledgement
    await runAlertEngine(new Date(recv.getTime() + 30 * 86400000));
    a = await alertsFor(j.id, 'AGING');
    expect(a[0].level).toBe(30);
    expect(a[0].priority).toBe('CRITICAL');
  });

  it('flags missing delay reason and missing ETA, then clears them when recorded', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(9));
    await runAlertEngine();
    expect((await alertsFor(j.id, 'NO_DELAY_REASON'))[0]?.resolution).toBe('OPEN');
    expect((await alertsFor(j.id, 'NO_ETA'))[0]?.resolution).toBe('OPEN');
    const r = await S.c.post(`/jobs/${j.id}/delays`, {
      categoryCode: 'WAITING_PARTS', details: 'Turbocharger on backorder from FOTON', responsibleName: 'Parts Officer', startedAt: daysAgo(5).toISOString(),
      nextAction: 'Chase ETA with FOTON parts', nextActionDueAt: new Date(Date.now() + 86400000).toISOString(), expectedResolutionAt: new Date(Date.now() + 5 * 86400000).toISOString(), customerImpact: 'Fleet truck off road',
    });
    expect(r.status).toBe(201);
    await runAlertEngine();
    expect((await alertsFor(j.id, 'NO_DELAY_REASON'))[0].resolution).toBe('RESOLVED');
    expect((await alertsFor(j.id, 'NO_ETA'))[0].resolution).toBe('RESOLVED');
    const aging = (await alertsFor(j.id, 'AGING'))[0];
    expect((aging.evidence as { delays: string }).delays).toMatch(/Waiting for Parts/);
  });

  it('closing an alert manually requires a note and is separate from acknowledgement', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(8));
    await runAlertEngine();
    const a = (await alertsFor(j.id, 'AGING'))[0];
    expect((await S.c.post(`/ops/alerts/${a.id}/close`, {})).status).toBe(400);
    expect((await S.c.post(`/ops/alerts/${a.id}/close`, { note: 'Discussed with RSM; accepted' })).status).toBe(200);
    await runAlertEngine();
    expect((await alertsFor(j.id, 'AGING'))[0].resolution).toBe('CLOSED');
  });

  it('auto-resolves aging alerts when the vehicle is delivered', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(7));
    await runAlertEngine();
    await sys((tx) => tx.serviceJob.update({ where: { id: j.id }, data: { status: 'DELIVERED', closedAt: new Date(), deliveredAt: new Date() } }));
    await runAlertEngine();
    const a = (await alertsFor(j.id, 'AGING'))[0];
    expect(a.resolution).toBe('RESOLVED');
    expect(a.resolutionNote).toMatch(/condition is no longer present/);
  });

  it('notifies the regional manager for high priority alerts', async () => {
    const S = await dealerSetup();
    const rsm = await prisma.user.create({ data: { username: `rsm${Date.now()}`, fullName: 'RSM', role: 'REGIONAL_SERVICE_MANAGER', passwordHash: 'x' } });
    await prisma.regionalAssignment.create({ data: { userId: rsm.id, dealerId: S.dealer.id } });
    await receive(S.c, (await newVehicle(S.c)).id, daysAgo(15));
    await runAlertEngine();
    expect(await prisma.notification.count({ where: { userId: rsm.id } })).toBeGreaterThan(0);
  });
});
