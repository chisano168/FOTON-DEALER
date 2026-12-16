import { describe, it, expect } from 'vitest';
import { dealerSetup, receive, newVehicle, daysAgo, sys } from './helpers.js';
import { runAlertEngine } from '../src/services/alerts.js';
import { withScope } from '../src/db.js';
import { createFollowUpsForDelivery } from '../src/services/followups.js';

async function deliver(S: Awaited<ReturnType<typeof dealerSetup>>, jobId: string, at: Date) {
  await sys(async (tx) => {
    await tx.serviceJob.update({ where: { id: jobId }, data: { status: 'DELIVERED', deliveredAt: at, closedAt: at } });
    await createFollowUpsForDelivery(tx, jobId, at, S.mgr.id);
  });
}

describe('Customer follow-up', () => {
  it('creates persistent follow-ups, supports no-answer retry and escalates unresolved complaints', async () => {
    const S = await dealerSetup();
    const j = await receive(S.c, (await newVehicle(S.c, S.customer.id)).id, daysAgo(12));
    await deliver(S, j.id, daysAgo(8));
    const due = (await S.c.get('/ops/followups?scope=overdue')).body.items.filter((f: { jobId: string }) => f.jobId === j.id);
    expect(due.map((f: { dayOffset: number }) => f.dayOffset)).toEqual([3, 6]);
    await runAlertEngine();
    expect(await sys((tx) => tx.alert.count({ where: { jobId: j.id, type: 'FOLLOWUP_OVERDUE', resolution: 'OPEN' } }))).toBe(2);
    const na = await S.c.post(`/ops/followups/${due[0].id}/result`, { outcome: 'NO_ANSWER' });
    expect(na.body.status).toBe('PENDING');
    expect(na.body.attempts).toBe(1);
    const done = await S.c.post(`/ops/followups/${due[1].id}/result`, { outcome: 'CONTACTED', contactResult: 'Noise came back', satisfaction: 2, problemResolved: false, complaintExists: true });
    expect(done.body.escalationCandidate).toBe(true);
    await runAlertEngine();
    expect(await sys((tx) => tx.alert.count({ where: { jobId: j.id, type: 'FOLLOWUP_UNRESOLVED', resolution: 'OPEN' } }))).toBe(1);
  });
});

describe('Repeat repair detection', () => {
  it('flags a candidate (not confirmed) and lets an authorized user confirm it', async () => {
    const S = await dealerSetup();
    const v = await newVehicle(S.c);
    const first = await receive(S.c, v.id, daysAgo(40), { complaint: 'Clutch slipping under load', complaintCategory: 'CLUTCH' });
    await S.c.post(`/jobs/${first.id}/diagnoses`, { failedComponent: 'Clutch disc', rootCause: 'Worn clutch disc' });
    await deliver(S, first.id, daysAgo(35));
    const second = await receive(S.c, v.id, daysAgo(1), { complaint: 'Clutch slipping again when loaded', complaintCategory: 'CLUTCH' });
    await S.c.post(`/jobs/${second.id}/diagnoses`, { failedComponent: 'Clutch disc', rootCause: 'Clutch disc worn' });
    const reps = (await S.c.get('/ops/repeats')).body.items.filter((r: { jobId: string }) => r.jobId === second.id);
    expect(reps).toHaveLength(1);
    expect(reps[0].status).toBe('CANDIDATE');
    expect(reps[0].previousJobId).toBe(first.id);
    expect(reps[0].reasons).toContain('SAME_FAILED_COMPONENT');
    const r = await S.c.post(`/ops/repeats/${reps[0].id}/review`, { status: 'CONFIRMED', note: 'Same clutch failure within 5 weeks' });
    expect(r.body.status).toBe('CONFIRMED');
    // re-detection never overrides the human decision
    await S.c.post(`/jobs/${second.id}/diagnoses`, { failedComponent: 'Clutch disc' });
    const again = await withScope({ dealerIds: [S.dealer.id] }, (tx) => tx.repeatRepairCandidate.findUniqueOrThrow({ where: { id: reps[0].id } }));
    expect(again.status).toBe('CONFIRMED');
  });

  it('does not flag unrelated jobs outside the window', async () => {
    const S = await dealerSetup();
    const v = await newVehicle(S.c);
    const first = await receive(S.c, v.id, daysAgo(200), { complaintCategory: 'BRAKE', complaint: 'Brake squeal' });
    await deliver(S, first.id, daysAgo(190));
    const second = await receive(S.c, v.id, daysAgo(1), { complaintCategory: 'ELECTRICAL', complaint: 'Radio not working' });
    const reps = (await S.c.get('/ops/repeats')).body.items.filter((r: { jobId: string }) => r.jobId === second.id);
    expect(reps).toHaveLength(0);
  });
});
