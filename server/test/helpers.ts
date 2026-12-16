import request from 'supertest';
import type { Role } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { hashSecret } from '../src/auth/crypto.js';
import { seedReference } from '../prisma/seed.js';
import { setPermissionMatrix } from '../src/auth/permissions.js';

export const app = createApp();
export const PASSWORD = 'Test-Password-123';

let seeded = false;
export async function ensureReference() {
  if (seeded) return;
  await seedReference(prisma);
  setPermissionMatrix(await prisma.rolePermission.findMany());
  seeded = true;
}

let counter = 0;
export const uniq = (p = '') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`.toUpperCase();

export async function sys<T>(fn: (tx: typeof prisma) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
    return fn(tx as unknown as typeof prisma);
  });
}

export async function createDealer(code = uniq('D'), pin = '123456') {
  return sys(async (tx) => {
    const d = await tx.dealer.create({ data: { code, name: `Dealer ${code}`, pinHash: await hashSecret(pin) } });
    await tx.serviceCenter.create({ data: { dealerId: d.id, code: 'MAIN', name: `${code} Main` } });
    return d;
  });
}

export async function createUser(role: Role, dealerId: string | null, opts: { assigned?: string[]; username?: string } = {}) {
  const username = (opts.username ?? uniq('u')).toLowerCase();
  const u = await prisma.user.create({ data: { username, fullName: `User ${username}`, role, dealerId, passwordHash: await hashSecret(PASSWORD) } });
  if (opts.assigned?.length) await prisma.regionalAssignment.createMany({ data: opts.assigned.map((d) => ({ userId: u.id, dealerId: d })) });
  return u;
}

export interface Client { agent: ReturnType<typeof request.agent>; csrf: string; get: (u: string) => request.Test; post: (u: string, b?: object) => request.Test; patch: (u: string, b?: object) => request.Test; put: (u: string, b?: object) => request.Test; del: (u: string) => request.Test }

export async function login(username: string, dealer?: { code: string; pin?: string }): Promise<Client> {
  const agent = request.agent(app);
  const body = dealer ? { mode: 'dealer', dealerCode: dealer.code, pin: dealer.pin ?? '123456', username, password: PASSWORD } : { mode: 'regional', username, password: PASSWORD };
  const r = await agent.post('/api/v1/auth/login').send(body);
  if (r.status !== 200) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
  const me = await agent.get('/api/v1/auth/me');
  const csrf = me.body.csrfToken as string;
  const base = '/api/v1';
  return {
    agent, csrf,
    get: (u) => agent.get(base + u),
    post: (u, b) => agent.post(base + u).set('x-csrf-token', csrf).send(b ?? {}),
    patch: (u, b) => agent.patch(base + u).set('x-csrf-token', csrf).send(b ?? {}),
    put: (u, b) => agent.put(base + u).set('x-csrf-token', csrf).send(b ?? {}),
    del: (u) => agent.delete(base + u).set('x-csrf-token', csrf),
  };
}

/** Dealer with a service manager logged in, a customer and a vehicle. */
export async function dealerSetup() {
  await ensureReference();
  const dealer = await createDealer();
  const mgr = await createUser('DEALER_SERVICE_MANAGER', dealer.id);
  const c = await login(mgr.username, { code: dealer.code });
  const customer = (await c.post('/master/customers', { name: `Fleet ${dealer.code}`, type: 'FLEET', phone: '0800000000' })).body;
  const vehicle = (await c.post('/master/vehicles', { vin: `LVBV${uniq()}`.slice(0, 17), registration: `${dealer.code.slice(-4)}-1234`, customModel: { name: 'Test Model' }, customerId: customer.id })).body;
  return { dealer, mgr, c, customer, vehicle };
}

export async function receive(c: Client, vehicleId: string, receivedAt = new Date(), extra: object = {}) {
  const r = await c.post('/jobs', { vehicleId, receivedAt: receivedAt.toISOString(), complaint: 'Engine warning light on, loss of power', complaintCategory: 'ENGINE', ...extra });
  if (r.status !== 201) throw new Error(`receive failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export const daysAgo = (n: number, hour = 10) => {
  const d = new Date(Date.now() - n * 86400000);
  // pin to a Bangkok business hour on that day
  const bkk = new Date(d.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  return new Date(`${bkk}T${String(hour).padStart(2, '0')}:00:00+07:00`);
};

export async function newVehicle(c: Client, customerId?: string, extra: object = {}) {
  const r = await c.post('/master/vehicles', { vin: `LVBV${uniq()}`.slice(0, 17), registration: uniq('R').slice(0, 10), customModel: { name: 'Test Model' }, customerId, ...extra });
  if (r.status !== 201) throw new Error(`vehicle failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
