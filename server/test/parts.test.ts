import { describe, it, expect } from 'vitest';
import { dealerSetup, receive, newVehicle, daysAgo, sys } from './helpers.js';
import { runAlertEngine } from '../src/services/alerts.js';

describe('FOTON RO & parts', () => {
  it('stores the externally provided RO number exactly (normalized case) and never generates one', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id);
    expect((await S.c.post(`/parts/jobs/${j.id}/ros`, { submittedAt: new Date().toISOString(), lines: [{ partNumber: 'P1', qtyOrdered: 1 }] })).status).toBe(400);
    const r = await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'th-ro-778899', submittedAt: new Date().toISOString(), lines: [{ partNumber: 'p1', qtyOrdered: 1 }] });
    expect(r.body.roNumber).toBe('TH-RO-778899');
    const found = await S.c.get('/parts/ros?q=778899');
    expect(found.body.items.map((x: { roNumber: string }) => x.roNumber)).toEqual(['TH-RO-778899']);
    const search = await S.c.get('/analytics/search?q=TH-RO-778899');
    expect(search.body.results[0].type).toBe('ro');
    expect((await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'bad ro!!', submittedAt: new Date().toISOString(), lines: [{ partNumber: 'P1', qtyOrdered: 1 }] })).status).toBe(400);
  });

  it('supports multiple ROs per job, multiple lines and partial deliveries', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id);
    const ro1 = (await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'RO-A1', submittedAt: daysAgo(2).toISOString(), lines: [{ partNumber: 'P-1', qtyOrdered: 4 }, { partNumber: 'P-2', qtyOrdered: 1 }] })).body;
    const ro2 = (await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'RO-A2', submittedAt: daysAgo(1).toISOString(), lines: [{ partNumber: 'P-3', qtyOrdered: 2 }] })).body;
    const l1 = ro1.lines.find((l: { partNumber: string }) => l.partNumber === 'P-1');
    expect((await S.c.post(`/parts/lines/${l1.id}/deliveries`, { receivedAt: new Date().toISOString(), qty: 3 })).status).toBe(201);
    expect((await S.c.post(`/parts/lines/${l1.id}/deliveries`, { receivedAt: new Date().toISOString(), qty: 2 })).status).toBe(400); // exceeds outstanding
    let list = (await S.c.get('/parts/ros?q=RO-A1')).body.items[0];
    expect(list.status).toBe('PARTIALLY_RECEIVED');
    expect(list.summary).toEqual({ ordered: 5, received: 3, outstanding: 2 });
    const waiting = (await S.c.get('/parts/waiting')).body.items.filter((x: { jobId: string }) => x.jobId === j.id);
    expect(waiting.map((w: { partNumber: string; qtyOutstanding: number }) => `${w.partNumber}:${w.qtyOutstanding}`).sort()).toEqual(['P-1:1', 'P-2:1', 'P-3:2']);
    await runAlertEngine();
    const partial = await sys((tx) => tx.alert.findMany({ where: { jobId: j.id, type: 'PARTS_PARTIAL' } }));
    expect(partial).toHaveLength(1);
    void ro2;
  });

  it('keeps Dealer PO separate from FOTON RO and does not require it', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id);
    const ro = (await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'RO-PO-LINK', submittedAt: new Date().toISOString(), lines: [{ partNumber: 'X-1', qtyOrdered: 1 }] })).body;
    const po = await S.c.post('/parts/pos', { poNumber: 'po-555', poDate: new Date().toISOString(), supplier: 'Local Supplier', partNumber: 'X-1', quantity: 1, roId: ro.id, jobId: j.id, expectedArrivalAt: daysAgo(1).toISOString() });
    expect(po.status).toBe(201);
    expect(po.body.poNumber).toBe('PO-555');
    expect(po.body.roId).toBe(ro.id);
    const roAfter = (await S.c.get('/parts/ros?q=RO-PO-LINK')).body.items[0];
    expect(roAfter.roNumber).toBe('RO-PO-LINK');
    expect(roAfter.pos[0].poNumber).toBe('PO-555');
    await runAlertEngine();
    expect(await sys((tx) => tx.alert.count({ where: { type: 'PO_DELAY', dedupeKey: `PO_DELAY:${po.body.id}` } }))).toBe(1);
  });

  it('raises parts overdue / still-waiting alerts from actual dates', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(4));
    await S.c.post(`/jobs/${j.id}/status`, { status: 'UNDER_DIAGNOSIS' });
    const ro = (await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'RO-LATE', submittedAt: daysAgo(4).toISOString(), expectedArrivalAt: daysAgo(1).toISOString(), lines: [{ partNumber: 'L-1', qtyOrdered: 1 }] })).body;
    await runAlertEngine();
    expect(await sys((tx) => tx.alert.count({ where: { jobId: j.id, type: 'PARTS_OVERDUE', resolution: 'OPEN' } }))).toBe(1);
    // receive but force the job to remain WAITING_PARTS → still-waiting alert
    await S.c.post(`/parts/lines/${ro.lines[0].id}/deliveries`, { receivedAt: new Date().toISOString(), qty: 1 });
    await sys((tx) => tx.serviceJob.update({ where: { id: j.id }, data: { status: 'WAITING_PARTS' } }));
    await runAlertEngine();
    expect(await sys((tx) => tx.alert.count({ where: { jobId: j.id, type: 'STILL_WAITING_PARTS', resolution: 'OPEN' } }))).toBe(1);
    expect(await sys((tx) => tx.alert.count({ where: { jobId: j.id, type: 'PARTS_OVERDUE', resolution: 'OPEN' } }))).toBe(0);
  });

  it('calculates lead time only from actual dates', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c)).id, daysAgo(10));
    const ro = (await S.c.post(`/parts/jobs/${j.id}/ros`, { roNumber: 'RO-LT', submittedAt: daysAgo(10).toISOString(), lines: [{ partNumber: 'LT-1', qtyOrdered: 1 }] })).body;
    await S.c.patch(`/parts/ros/${ro.id}`, { status: 'CONFIRMED', confirmedAt: daysAgo(8).toISOString() });
    await S.c.patch(`/parts/ros/${ro.id}`, { status: 'SHIPPED', shippedAt: daysAgo(5).toISOString() });
    await S.c.post(`/parts/lines/${ro.lines[0].id}/deliveries`, { receivedAt: daysAgo(2).toISOString(), qty: 1 });
    const lt = (await S.c.get('/parts/lead-time')).body;
    expect(lt.averageDays.submissionToConfirmation).toBe(2);
    expect(lt.averageDays.confirmationToShipment).toBe(3);
    expect(lt.averageDays.shipmentToReceipt).toBe(3);
    expect(lt.averageDays.total).toBe(8);
  });
});
