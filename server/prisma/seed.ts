/**
 * Reference-data seed (idempotent). Creates NO operational data:
 * permission matrix, delay categories, internal vehicle categories,
 * default QC checklist, and the first Super Admin account.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/auth/permissions.js';

const prisma = new PrismaClient();

export const DELAY_CATEGORIES = [
  ['WAITING_PARTS', 'รออะไหล่', 'Waiting for Parts'],
  ['WAITING_FACTORY_SUPPORT', 'รอการสนับสนุนทางเทคนิคจากโรงงาน FOTON', 'Waiting for FOTON Factory Technical Support'],
  ['WAITING_WARRANTY_APPROVAL', 'รออนุมัติการรับประกัน', 'Waiting for Warranty Approval'],
  ['WAITING_CUSTOMER_APPROVAL', 'รอลูกค้าอนุมัติ', 'Waiting for Customer Approval'],
  ['DIFFICULT_DIAGNOSIS', 'วินิจฉัยยาก', 'Difficult Diagnosis'],
  ['TECHNICIAN_AVAILABILITY', 'ช่างไม่ว่าง/ไม่เพียงพอ', 'Technician Availability'],
  ['WORKSHOP_CAPACITY', 'พื้นที่/ช่องซ่อมไม่เพียงพอ', 'Workshop Capacity'],
  ['REPEAT_FAILURE', 'อาการเสียซ้ำ', 'Repeat Failure'],
  ['SUPPLIER_DELAY', 'ผู้ขายภายนอกล่าช้า', 'Supplier Delay'],
  ['EXTERNAL_CAUSE', 'สาเหตุภายนอก', 'External Cause'],
  ['OTHER', 'อื่น ๆ', 'Other'],
] as const;

export const INTERNAL_CATEGORIES = [
  ['TRACTOR_HEAD', 'หัวลาก', 'Tractor Head'],
  ['TRUCK_10W', 'รถบรรทุก 10 ล้อ', '10-Wheel Truck'],
  ['TRUCK_6W_HEAVY', 'รถบรรทุก 6 ล้อ (ใหญ่)', '6-Wheel Heavy Truck'],
  ['TRUCK_6W_MEDIUM', 'รถบรรทุก 6 ล้อ (กลาง)', '6-Wheel Medium Truck'],
  ['TRUCK_4W', 'รถบรรทุก 4 ล้อ', '4-Wheel Truck'],
  ['CONCRETE_MIXER', 'รถโม่ปูน', 'Concrete Mixer'],
  ['BUS_MINIBUS', 'รถบัส/มินิบัส', 'Bus / Minibus'],
  ['ELECTRIC_TRUCK', 'รถบรรทุกไฟฟ้า', 'Electric Truck'],
  ['ELECTRIC_PICKUP', 'รถกระบะไฟฟ้า', 'Electric Pickup'],
  ['ELECTRIC_VAN', 'รถตู้ไฟฟ้า', 'Electric Van'],
  ['OTHER_CV', 'รถเพื่อการพาณิชย์อื่น ๆ', 'Other Commercial Vehicle'],
] as const;

export const DEFAULT_QC_ITEMS = [
  ['repair_verified', 'ตรวจสอบงานซ่อมตามใบสั่งงานแล้ว', 'Repair operation verified', true],
  ['no_abnormal_noise', 'ไม่มีเสียงผิดปกติ', 'No abnormal noise', true],
  ['no_warning_lights', 'ไม่มีไฟเตือนบนหน้าปัด', 'No warning lights', true],
  ['no_active_dtc', 'ไม่มีรหัสปัญหา (DTC) ที่ต้องแก้ไข', 'No active DTC requiring attention', true],
  ['electrical_checked', 'ตรวจระบบไฟฟ้าแล้ว', 'Electrical systems checked', true],
  ['mechanical_checked', 'ตรวจระบบกลไกแล้ว', 'Mechanical systems checked', true],
  ['fluids_checked', 'ตรวจระดับของเหลวแล้ว', 'Fluid levels checked', true],
  ['safety_checked', 'ตรวจรายการด้านความปลอดภัยแล้ว', 'Safety-related items checked', true],
  ['documents_complete', 'เอกสารงานซ่อมครบถ้วน', 'Repair documentation completed', true],
  ['vehicle_clean', 'ทำความสะอาดรถก่อนส่งมอบ', 'Vehicle cleaned before delivery', false],
] as const;

export async function seedReference(p: PrismaClient = prisma) {
  await p.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
    for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      const existing = await tx.rolePermission.count({ where: { role: role as never } });
      if (existing === 0) await tx.rolePermission.createMany({ data: perms.map((permission) => ({ role: role as never, permission })) });
    }
    for (const [i, [code, nameTh, nameEn]] of DELAY_CATEGORIES.entries()) {
      await tx.delayCategory.upsert({ where: { code }, create: { code, nameTh, nameEn, sortOrder: i }, update: {} });
    }
    for (const [i, [code, nameTh, nameEn]] of INTERNAL_CATEGORIES.entries()) {
      await tx.internalCategory.upsert({ where: { code }, create: { code, nameTh, nameEn, sortOrder: i }, update: {} });
    }
    if ((await tx.qcChecklistTemplate.count()) === 0) {
      await tx.qcChecklistTemplate.create({ data: { name: 'Standard QC (all models)', items: DEFAULT_QC_ITEMS.map(([key, labelTh, labelEn, mandatory]) => ({ key, labelTh, labelEn, mandatory })) } });
    }
  });
}

async function main() {
  await seedReference();
  const admins = await prisma.user.count({ where: { role: 'SUPER_ADMIN' } });
  if (admins === 0) {
    const username = (process.env.SEED_ADMIN_USERNAME ?? 'admin').toLowerCase();
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (!password || password.length < 10 || password.includes('CHANGE_ME')) throw new Error('Set SEED_ADMIN_PASSWORD (min 10 chars) in .env before seeding');
    await prisma.user.create({ data: { username, fullName: 'System Administrator', role: 'SUPER_ADMIN', passwordHash: await hash(password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 }), mustChangePassword: true } });
    console.log(`Created Super Admin "${username}" (password change required at first login).`);
  }
  console.log('Reference data seeded.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
}
