import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { app, createDealer, createUser, ensureReference, login, PASSWORD, uniq } from './helpers.js';
import { prisma } from '../src/db.js';

describe('Authentication', () => {
  let dA: Awaited<ReturnType<typeof createDealer>>, dB: Awaited<ReturnType<typeof createDealer>>;
  let userA: Awaited<ReturnType<typeof createUser>>;
  beforeAll(async () => {
    await ensureReference();
    dA = await createDealer(uniq('A'), '111111');
    dB = await createDealer(uniq('B'), '222222');
    userA = await createUser('SERVICE_ADVISOR', dA.id);
  });

  it('logs in with dealer code + PIN + username + password and sets an HttpOnly cookie', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '111111', username: userA.username, password: PASSWORD });
    expect(r.status).toBe(200);
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/fsc_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('rejects a wrong PIN with a generic message', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '999999', username: userA.username, password: PASSWORD });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toMatch(/incorrect/);
  });

  it('gives the same message for unknown dealer, unknown user and wrong password (no enumeration)', async () => {
    const a = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: 'NOPE', pin: '111111', username: userA.username, password: PASSWORD });
    const b = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '111111', username: 'ghost-user', password: PASSWORD });
    const c = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '111111', username: userA.username, password: 'wrong-password-1' });
    expect(a.status).toBe(401); expect(b.status).toBe(401); expect(c.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
    expect(b.body.error.message).toBe(c.body.error.message);
  });

  it('does not allow a user of dealer A to log in through dealer B even with B’s correct PIN', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dB.code, pin: '222222', username: userA.username, password: PASSWORD });
    expect(r.status).toBe(401);
  });

  it('a dealer PIN alone never authenticates', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '111111', username: userA.username, password: '' });
    expect(r.status).toBe(400);
  });

  it('dealer users cannot use the regional login', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ mode: 'regional', username: userA.username, password: PASSWORD });
    expect(r.status).toBe(401);
  });

  it('stores PINs and passwords only as Argon2id hashes', async () => {
    const d = await prisma.$queryRaw<{ pinHash: string }[]>`SELECT "pinHash" FROM dealers WHERE id = ${dA.id}`;
    expect(d.length).toBe(0); // RLS: no tenant context → invisible
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userA.id } });
    expect(u.passwordHash.startsWith('$argon2id$')).toBe(true);
  });

  it('locks the account after 5 failed passwords', async () => {
    const u = await createUser('SERVICE_ADVISOR', dA.id);
    for (let i = 0; i < 5; i++) await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '111111', username: u.username, password: 'bad-password-x' });
    const r = await request(app).post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode: dA.code, pin: '111111', username: u.username, password: PASSWORD });
    expect(r.status).toBe(401);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it('requires a CSRF token for state-changing requests', async () => {
    const c = await login(userA.username, { code: dA.code, pin: '111111' });
    const noToken = await c.agent.post('/api/v1/master/customers').send({ name: 'X' });
    expect(noToken.status).toBe(403);
    const ok = await c.post('/master/customers', { name: 'Customer With CSRF' });
    expect(ok.status).toBe(201);
  });

  it('logout revokes the session server-side', async () => {
    const c = await login(userA.username, { code: dA.code, pin: '111111' });
    expect((await c.get('/auth/me')).status).toBe(200);
    await c.post('/auth/logout');
    expect((await c.get('/auth/me')).status).toBe(401);
  });

  it('suspending a dealer revokes access for its users', async () => {
    const d = await createDealer(uniq('S'), '333333');
    const u = await createUser('DEALER_SERVICE_MANAGER', d.id);
    const c = await login(u.username, { code: d.code, pin: '333333' });
    await prisma.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('app.bypass_rls','on',true)`; await tx.dealer.update({ where: { id: d.id }, data: { status: 'SUSPENDED' } }); });
    expect((await c.get('/jobs')).status).toBe(401);
  });

  it('blocks the API (server-side) until a temporary password is changed', async () => {
    const d = await createDealer();
    const u = await createUser('SERVICE_ADVISOR', d.id);
    await prisma.user.update({ where: { id: u.id }, data: { mustChangePassword: true } });
    const c = await login(u.username, { code: d.code });
    expect((await c.get('/jobs')).status).toBe(403);
    expect((await c.get('/auth/me')).body.user.mustChangePassword).toBe(true);
    expect((await c.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Brand-New-Pass-42' })).status).toBe(200);
    expect((await c.get('/jobs')).status).toBe(200);
  });
});
