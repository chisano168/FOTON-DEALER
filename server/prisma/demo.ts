/**
 * TRAINING / DEMO DATA — never use in production.
 *
 * Creates three clearly-labelled demo dealers (code prefix "DEMO") with staff,
 * customers, vehicles and jobs in realistic stages. All operational records are
 * created through the real API, so every business rule (aging, status flow,
 * QC gate, follow-ups, alerts) applies exactly as for real data.
 *
 * Vehicle models are entered as "OTHER / MODEL NOT LISTED" custom models marked
 * (DEMO), so they appear in Pending Model Review rather than pretending to be
 * official FOTON catalog records. FOTON RO numbers below are fictitious training
 * references prefixed "DEMO-" — they are typed in as a user would, never generated.
 *
 * Usage:  npm run db:demo            (refuses when NODE_ENV=production)
 *         DEMO_PASSWORD=... npm run db:demo
 */
import 'dotenv/config';
import request from 'supertest';
import { prisma, withSystem } from '../src/db.js';
import { hashSecret } from '../src/auth/crypto.js';
import { seedReference } from './seed.js';
import { setPermissionMatrix } from '../src/auth/permissions.js';
import { runAlertEngine } from '../src/services/alerts.js';
import type { Role } from '@prisma/client';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to load demo data in production.');
  process.exit(1);
}

const PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo-Training-2026';
const PIN = process.env.DEMO_PIN ?? '246810';
const DAY = 86400000;
const ago = (d: number, h = 9) => { const t = new Date(Date.now() - d * DAY); t.setUTCHours(h - 7, 15, 0, 0); return t; };

async function main() {
  const { createApp } = await import('../src/app.js');
  const app = createApp();
  await seedReference(prisma);
  const rows = await prisma.rolePermission.findMany();
  setPermissionMatrix(rows.map((r) => ({ role: r.role, permission: r.permission })));

  if (await withSystem((tx) => tx.dealer.findFirst({ where: { code: { startsWith: 'DEMO' } } }))) {
    console.log('Demo data already present (dealers with code DEMO*). Nothing changed.');
    return;
  }
  const pwHash = await hashSecret(PASSWORD);
  const pinHash = await hashSecret(PIN);

  const dealers = await withSystem(async (tx) => {
    const defs = [
      { code: 'DEMO1', name: 'ศูนย์บริการตัวอย่าง ชลบุรี (DEMO)', nameEn: 'Demo Service Chonburi', province: 'Chonburi', themeColor: '#1d5fd1' },
      { code: 'DEMO2', name: 'ศูนย์บริการตัวอย่าง ระยอง (DEMO)', nameEn: 'Demo Service Rayong', province: 'Rayong', themeColor: '#0f8a5f' },
      { code: 'DEMO3', name: 'ศูนย์บริการตัวอย่าง ฉะเชิงเทรา (DEMO)', nameEn: 'Demo Service Chachoengsao', province: 'Chachoengsao', themeColor: '#b45309' },
    ];
    const out = [];
    for (const d of defs) {
      const dealer = await tx.dealer.create({ data: { ...d, pinHash } });
      await tx.serviceCenter.create({ data: { dealerId: dealer.id, code: 'MAIN', name: `${d.nameEn} — Main`, bayCapacity: 6 } });
      out.push(dealer);
    }
    return out;
  });

  const mkUser = (username: string, fullName: string, role: Role, dealerId: string | null) =>
    prisma.user.create({ data: { username, fullName: `${fullName} (DEMO)`, role, dealerId, passwordHash: pwHash } });

  const rsm = await mkUser('demo.rsm', 'Regional Service Manager', 'REGIONAL_SERVICE_MANAGER', null);
  await prisma.regionalAssignment.createMany({ data: dealers.map((d) => ({ userId: rsm.id, dealerId: d.id })) });
  await prisma.dealer.updateMany({ where: { id: { in: dealers.map((d) => d.id) } }, data: { regionalManagerId: rsm.id } });

  const staff: Record<string, { mgr: string; techs: string[] }> = {};
  for (const [i, d] of dealers.entries()) {
    const n = i + 1;
    const mgr = await mkUser(`demo${n}.manager`, `Service Manager ${n}`, 'DEALER_SERVICE_MANAGER', d.id);
    await mkUser(`demo${n}.advisor`, `Service Advisor ${n}`, 'SERVICE_ADVISOR', d.id);
    await mkUser(`demo${n}.parts`, `Parts Officer ${n}`, 'PARTS_OFFICER', d.id);
    const t1 = await mkUser(`demo${n}.tech1`, `Technician ${n}A`, 'TECHNICIAN', d.id);
    const t2 = await mkUser(`demo${n}.tech2`, `Technician ${n}B`, 'TECHNICIAN', d.id);
    staff[d.id] = { mgr: mgr.username, techs: [t1.id, t2.id] };
  }

  async function client(username: string, dealerCode: string) {
    const agent = request.agent(app);
    const r = await agent.post('/api/v1/auth/login').send({ mode: 'dealer', dealerCode, pin: PIN, username, password: PASSWORD });
    if (r.status !== 200) throw new Error(`demo login failed for ${username}: ${r.status}`);
    const csrf = (await agent.get('/api/v1/auth/me')).body.csrfToken as string;
    const call = async (method: 'post' | 'patch', url: string, body: object = {}) => {
      const res = await agent[method](`/api/v1${url}`).set('x-csrf-token', csrf).send(body);
      if (res.status >= 300) throw new Error(`${method.toUpperCase()} ${url} → ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    };
    return { post: (u: string, b?: object) => call('post', u, b), patch: (u: string, b?: object) => call('patch', u, b), get: async (u: string) => (await agent.get(`/api/v1${u}`)).body };
  }

  const MODELS = ['Demo Tractor 6x4 (DEMO)', 'Demo 6-Wheel Truck (DEMO)', 'Demo Electric Van (DEMO)', 'Demo 4-Wheel Truck (DEMO)'];
  const COMPLAINTS: [string, string][] = [
    ['ENGINE', 'Engine warning light on, loss of power on uphill roads'],
    ['BRAKE', 'Brake pedal feels soft, longer stopping distance'],
    ['ELECTRICAL', 'Dashboard intermittently shuts off while driving'],
    ['AIR_CONDITIONING', 'Air conditioning blows warm air'],
    ['CLUTCH', 'Clutch slipping under full load'],
    ['HV_BATTERY', 'High-voltage battery warning, reduced range'],
    ['PERIODIC_SERVICE', 'Periodic maintenance service 40,000 km'],
    ['SUSPENSION', 'Knocking noise from front suspension over bumps'],
  ];

  let roSeq = 1;
  for (const [i, d] of dealers.entries()) {
    const c = await client(staff[d.id].mgr, d.code);
    const [t1, t2] = staff[d.id].techs;
    const fleet = await c.post('/master/customers', { name: `บริษัท ขนส่งตัวอย่าง ${i + 1} จำกัด (DEMO)`, type: 'FLEET', phone: '0380000000', fleetSize: 25, importance: 'KEY', contactPerson: 'Fleet Manager (DEMO)' });
    const retail = await c.post('/master/customers', { name: `ลูกค้าตัวอย่าง ${i + 1} (DEMO)`, type: 'INDIVIDUAL', phone: '0810000000' });

    const plan: { age: number; stage: string; down?: boolean }[] = [
      { age: 0, stage: 'received' }, { age: 1, stage: 'diagnosis' }, { age: 2, stage: 'repair' },
      { age: 5, stage: 'parts' }, { age: 8, stage: 'parts-partial' }, { age: 16, stage: 'parts', down: true },
      { age: 33, stage: 'factory', down: true }, { age: 4, stage: 'delivered' }, { age: 12, stage: 'delivered-old' },
    ].slice(0, 7 + (i === 0 ? 2 : i === 1 ? 1 : 0));

    for (const [k, p] of plan.entries()) {
      const vin = `DEMO${d.code.slice(-1)}${String(k).padStart(2, '0')}${Math.random().toString(36).slice(2, 10).toUpperCase()}`.slice(0, 17);
      const model = MODELS[(i + k) % MODELS.length];
      const v = await c.post('/master/vehicles', {
        vin, registration: `${70 + k}-${1000 + i * 100 + k} DEMO`, customModel: { name: model, reason: 'Training data — not an official catalog model' },
        customerId: k % 3 === 2 ? retail.id : fleet.id, powertrain: /Electric/.test(model) ? 'EV' : 'ICE', mileage: 40000 + k * 13000,
      });
      const [cat, complaint] = COMPLAINTS[(i * 3 + k) % COMPLAINTS.length];
      const job = await c.post('/jobs', { vehicleId: v.id, receivedAt: ago(p.age).toISOString(), complaint, complaintCategory: cat, vehicleDown: !!p.down, priority: p.down ? 'CRITICAL' : 'NORMAL', inspection: { exteriorCondition: 'Normal wear', fuelLevel: '1/2', odometer: 40000 + k * 13000 } });
      if (p.stage === 'received') continue;
      await c.post(`/jobs/${job.id}/diagnoses`, { technicianId: t1, findings: 'Inspection completed (DEMO)', rootCause: 'Component wear (DEMO)', failedComponent: cat === 'BRAKE' ? 'Brake master cylinder' : cat === 'CLUTCH' ? 'Clutch disc' : 'Sensor', recommendedRepair: 'Replace affected component' });
      if (p.stage === 'diagnosis') continue;
      if (p.stage.startsWith('parts') || p.stage === 'factory' || p.stage.startsWith('delivered')) {
        const ro = await c.post(`/parts/jobs/${job.id}/ros`, { roNumber: `DEMO-RO-${String(roSeq++).padStart(5, '0')}`, submittedAt: ago(Math.max(p.age - 1, 0)).toISOString(), expectedAt: ago(Math.max(p.age - 6, -3)).toISOString(), lines: [{ partNumber: `DEMO-P${100 + k}`, description: 'Demo part', qtyOrdered: 2 }, { partNumber: `DEMO-P${200 + k}`, description: 'Demo seal kit', qtyOrdered: 1 }] });
        if (p.stage === 'parts-partial') await c.post(`/parts/lines/${ro.lines[0].id}/deliveries`, { receivedAt: ago(1).toISOString(), qty: 1 });
        if (p.stage === 'parts' && p.age > 10) await c.post(`/jobs/${job.id}/delays`, { startedAt: ago(p.age - 2).toISOString(), categoryCode: 'WAITING_PARTS', details: 'Parts on back-order at FOTON warehouse (DEMO)', responsibleName: 'Parts Officer', nextAction: 'Follow up with FOTON parts team', expectedResolutionAt: ago(-3).toISOString() });
        if (p.stage === 'factory') {
          await c.post(`/jobs/${job.id}/factory-support`, { status: 'REQUESTED', ref: 'DEMO-TS-001' });
          await c.post(`/jobs/${job.id}/delays`, { startedAt: ago(p.age - 3).toISOString(), categoryCode: 'WAITING_FACTORY_SUPPORT', details: 'Waiting for FOTON technical bulletin (DEMO)', responsibleName: 'Service Manager', nextAction: 'Escalate to regional technical team' });
        }
        if (p.stage.startsWith('delivered')) {
          for (const l of ro.lines) await c.post(`/parts/lines/${l.id}/deliveries`, { receivedAt: ago(Math.max(p.age - 2, 0)).toISOString(), qty: l.qtyOrdered });
        } else continue;
      }
      const task = await c.post(`/jobs/${job.id}/tasks`, { type: 'PART_REPLACEMENT', description: 'Replace failed component (DEMO)', technicianId: k % 2 ? t2 : t1, status: 'IN_PROGRESS', estimatedHours: 3 });
      if (p.stage === 'repair') continue;
      await c.patch(`/jobs/tasks/${task.id}`, { status: 'DONE', actualHours: 3.5 });
      await c.post(`/jobs/${job.id}/status`, { status: 'REPAIR_COMPLETED' });
      const tpl = await c.get(`/jobs/${job.id}/qc-template`);
      await c.post(`/jobs/${job.id}/qc`, { templateId: tpl.id, results: tpl.items.map((it: { key: string; labelEn: string; mandatory: boolean }) => ({ key: it.key, label: it.labelEn, mandatory: it.mandatory, passed: true })) });
      await c.post(`/jobs/${job.id}/road-tests`, { required: true, testedAt: new Date().toISOString(), driverName: 'Road Tester (DEMO)', distanceKm: 10, result: 'PASS' });
      await c.post(`/jobs/${job.id}/status`, { status: 'WAITING_DELIVERY' });
      await c.post(`/jobs/${job.id}/delivery`, { deliveredAt: new Date().toISOString(), customerRep: 'Customer Driver (DEMO)', repairSummary: 'Component replaced and road tested (DEMO)', customerConfirmed: true });
    }
  }

  await runAlertEngine();
  console.log('\nDemo data loaded (TRAINING ONLY). Sign in with:');
  console.log(`  Regional:  demo.rsm / ${PASSWORD}`);
  console.log(`  Dealer:    code DEMO1|DEMO2|DEMO3, PIN ${PIN}, user demoN.manager|advisor|parts|tech1 / ${PASSWORD}`);
  console.log('To remove demo data, recreate the (non-production) database and run db:migrate + db:seed.');
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
