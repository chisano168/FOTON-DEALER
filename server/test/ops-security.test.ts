import { describe, it, expect } from 'vitest';
import { dealerSetup, receive, createUser, login, sys } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a0d10000000049454e44ae426082', 'hex');

describe('Management Action Center', () => {
  it('assigns actions, lets dealers update progress but not re-plan, and requires a comment to complete', async () => {
    const S = await dealerSetup();
    const job = await receive(S.c, S.vehicle.id);
    const rsm = await createUser('REGIONAL_SERVICE_MANAGER', null, { assigned: [S.dealer.id] });
    const rc = await login(rsm.username);
    // Dealer cannot create regional actions
    expect((await S.c.post('/ops/actions', { title: 'Escalate parts', responsible: 'Manager', dueAt: '2027-01-10' })).status).toBe(403);
    const a = await rc.post('/ops/actions', { dealerId: S.dealer.id, jobId: job.id, title: 'Escalate parts shortage', responsible: 'Service Manager', responsibleUserId: S.mgr.id, priority: 'HIGH', dueAt: '2027-01-10' });
    expect(a.status).toBe(201);
    const notes = (await S.c.get('/ops/notifications')).body.items;
    expect(notes.some((n: { title: string }) => n.title.includes('Escalate parts shortage'))).toBe(true);
    expect((await S.c.patch(`/ops/actions/${a.body.id}`, { status: 'IN_PROGRESS', comment: 'Called parts team' })).status).toBe(200);
    expect((await S.c.patch(`/ops/actions/${a.body.id}`, { dueAt: '2027-03-01' })).status).toBe(403);
    expect((await S.c.patch(`/ops/actions/${a.body.id}`, { status: 'COMPLETED' })).status).toBe(400);
    const done = await S.c.patch(`/ops/actions/${a.body.id}`, { status: 'COMPLETED', comment: 'Parts received and fitted' });
    expect(done.body.status).toBe('COMPLETED');
    // Another dealer cannot see it
    const B = await dealerSetup();
    expect((await B.c.patch(`/ops/actions/${a.body.id}`, { status: 'IN_PROGRESS', comment: 'x' })).status).toBe(404);
  });
});

describe('File uploads', () => {
  it('accepts real images, rejects disguised files and keeps attachments dealer-isolated', async () => {
    const S = await dealerSetup();
    const job = await receive(S.c, S.vehicle.id);
    const up = (buf: Buffer, name: string, entityId = job.id, c = S.c) =>
      c.agent.post('/api/v1/system/attachments').set('x-csrf-token', c.csrf).field('entityType', 'JOB').field('entityId', entityId).attach('file', buf, name);
    const ok = await up(PNG, 'photo.png');
    expect(ok.status).toBe(201);
    expect(ok.body.mimeType).toBe('image/png');
    const fake = await up(Buffer.from('<script>alert(1)</script>'), 'evil.png');
    expect(fake.status).toBe(400);
    const exe = await up(Buffer.from('MZ\x90\x00binary'), 'tool.pdf');
    expect(exe.status).toBe(400);
    const dl = await S.c.get(`/system/attachments/${ok.body.id}`);
    expect(dl.status).toBe(200);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    const B = await dealerSetup();
    expect((await B.c.get(`/system/attachments/${ok.body.id}`)).status).toBe(404);
    expect((await up(PNG, 'x.png', job.id, B.c)).status).toBe(404);
  });
});

describe('Audit log', () => {
  it('records changes without secrets and cannot be altered', async () => {
    const S = await dealerSetup();
    await S.c.post('/auth/change-password', { currentPassword: 'Test-Password-123', newPassword: 'New-Password-456' });
    const logs = await sys((tx) => tx.auditLog.findMany({ where: { actorId: S.mgr.id } }));
    expect(logs.length).toBeGreaterThan(0);
    const dump = JSON.stringify(logs.map((l) => ({ ...l, id: String(l.id) })));
    expect(dump).not.toMatch(/argon2|New-Password-456|Test-Password-123/);
    await expect(sys((tx) => tx.auditLog.updateMany({ where: { actorId: S.mgr.id }, data: { action: 'TAMPERED' } }))).rejects.toThrow();
    await expect(sys((tx) => tx.auditLog.deleteMany({ where: { actorId: S.mgr.id } }))).rejects.toThrow();
  });
});
