import type { AlertPriority, Prisma } from '@prisma/client';
import { withSystem, type Tx } from '../db.js';
import { agingDays, bkkDate, dateOnly, daysBetween } from '../lib/time.js';
import { getSettings } from './settings.js';
import { config } from '../config.js';

/**
 * Rule-based alert engine.
 * - One alert per condition, keyed by dedupeKey → no duplicates on refresh.
 * - Escalates the same alert (level/priority) instead of creating new ones.
 * - Acknowledgement and resolution are separate states.
 * - Auto-resolves only when the underlying condition is no longer true.
 */

export interface Cond {
  dealerId: string;
  type: string;
  key: string;
  priority: AlertPriority;
  level: number;
  jobId?: string | null;
  vehicleId?: string | null;
  assignedToId?: string | null;
  evidence: Record<string, unknown>;
}

const PRI_RANK: Record<AlertPriority, number> = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

type Lang = 'th' | 'en';
type Ev = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TEXT: Record<string, (e: Ev) => Record<Lang, [string, string, string]>> = {
  AGING: (e) => ({
    en: [`Vehicle ${e.registration ?? e.vin} in workshop ${e.agingDays} days`, `Job ${e.jobNo} (${e.model}) received ${e.receivedDate} has been in the workshop for ${e.agingDays} days (threshold ${e.level} days). Status: ${e.status}. Delay reasons: ${e.delays || 'NOT RECORDED'}.`, e.delays ? 'Review the recorded delay, confirm next action and expected completion with the dealer.' : 'Record the delay reason, responsible person, next action and expected completion date.'],
    th: [`รถ ${e.registration ?? e.vin} อยู่ในศูนย์ ${e.agingDays} วัน`, `งาน ${e.jobNo} (${e.model}) รับรถ ${e.receivedDate} อยู่ในศูนย์บริการ ${e.agingDays} วัน (เกณฑ์ ${e.level} วัน) สถานะ: ${e.status} สาเหตุล่าช้า: ${e.delays || 'ยังไม่บันทึก'}`, e.delays ? 'ทบทวนสาเหตุล่าช้า ยืนยันขั้นตอนถัดไปและวันคาดว่าจะเสร็จกับดีลเลอร์' : 'บันทึกสาเหตุล่าช้า ผู้รับผิดชอบ ขั้นตอนถัดไป และวันคาดว่าจะเสร็จ'],
  }),
  VEHICLE_DOWN: (e) => ({
    en: [`Critical vehicle-down: ${e.registration ?? e.vin}`, `Job ${e.jobNo} — customer vehicle is not drivable (${e.agingDays} days). Customer: ${e.customer ?? '-'}.`, 'Prioritize parts and technician allocation; update the customer daily.'],
    th: [`รถจอดเสีย (วิกฤต): ${e.registration ?? e.vin}`, `งาน ${e.jobNo} — รถลูกค้าใช้งานไม่ได้ (${e.agingDays} วัน) ลูกค้า: ${e.customer ?? '-'}`, 'จัดลำดับความสำคัญอะไหล่และช่าง แจ้งความคืบหน้าลูกค้าทุกวัน'],
  }),
  NO_PROGRESS: (e) => ({
    en: [`No progress update for ${e.days} days: ${e.jobNo}`, `Last recorded progress ${e.lastProgress}. Status: ${e.status}.`, 'Update the job status or record the current delay reason.'],
    th: [`ไม่มีการอัปเดตความคืบหน้า ${e.days} วัน: ${e.jobNo}`, `อัปเดตล่าสุด ${e.lastProgress} สถานะ: ${e.status}`, 'อัปเดตสถานะงาน หรือบันทึกสาเหตุล่าช้าปัจจุบัน'],
  }),
  NO_DELAY_REASON: (e) => ({
    en: [`Delay reason missing: ${e.jobNo}`, `Vehicle has been in the workshop ${e.agingDays} days without a recorded delay reason.`, 'Record delay category, explanation, responsible person and next action.'],
    th: [`ยังไม่บันทึกสาเหตุล่าช้า: ${e.jobNo}`, `รถอยู่ในศูนย์ ${e.agingDays} วัน แต่ไม่มีการบันทึกสาเหตุล่าช้า`, 'บันทึกประเภทสาเหตุ รายละเอียด ผู้รับผิดชอบ และขั้นตอนถัดไป'],
  }),
  NO_ETA: (e) => ({
    en: [`No expected completion date: ${e.jobNo}`, `Vehicle in workshop ${e.agingDays} days without an expected delivery date.`, 'Set an expected completion/delivery date.'],
    th: [`ยังไม่กำหนดวันคาดว่าจะเสร็จ: ${e.jobNo}`, `รถอยู่ในศูนย์ ${e.agingDays} วัน ยังไม่มีวันคาดว่าจะส่งมอบ`, 'กำหนดวันคาดว่าจะซ่อมเสร็จ/ส่งมอบ'],
  }),
  NEXT_ACTION_OVERDUE: (e) => ({
    en: [`Overdue next action: ${e.jobNo}`, `"${e.nextAction}" was due ${e.due} (responsible: ${e.responsible}).`, 'Complete the action or update it with a new due date and explanation.'],
    th: [`ขั้นตอนถัดไปเกินกำหนด: ${e.jobNo}`, `"${e.nextAction}" ครบกำหนด ${e.due} (ผู้รับผิดชอบ: ${e.responsible})`, 'ดำเนินการให้เสร็จ หรืออัปเดตกำหนดใหม่พร้อมเหตุผล'],
  }),
  EXPECTED_DELIVERY_MISSED: (e) => ({
    en: [`Expected delivery missed: ${e.jobNo}`, `Expected delivery ${e.expected} has passed. Status: ${e.status}.`, 'Inform the customer and set a revised delivery date with reason.'],
    th: [`เลยกำหนดส่งมอบ: ${e.jobNo}`, `กำหนดส่งมอบ ${e.expected} ผ่านไปแล้ว สถานะ: ${e.status}`, 'แจ้งลูกค้าและกำหนดวันส่งมอบใหม่พร้อมเหตุผล'],
  }),
  RO_NO_UPDATE: (e) => ({
    en: [`FOTON RO ${e.roNumber}: no status update for ${e.days} days`, `Job ${e.jobNo}. Current status ${e.roStatus}.`, 'Check the order in the FOTON system and update the RO status.'],
    th: [`FOTON RO ${e.roNumber}: ไม่มีการอัปเดตสถานะ ${e.days} วัน`, `งาน ${e.jobNo} สถานะปัจจุบัน ${e.roStatus}`, 'ตรวจสอบคำสั่งซื้อในระบบ FOTON และอัปเดตสถานะ RO'],
  }),
  RO_UNCONFIRMED: (e) => ({
    en: [`FOTON RO ${e.roNumber} awaiting confirmation ${e.days} days`, `Submitted ${e.submitted}. Job ${e.jobNo}.`, 'Follow up order confirmation with FOTON parts.'],
    th: [`FOTON RO ${e.roNumber} รอยืนยัน ${e.days} วัน`, `ส่งคำสั่งซื้อ ${e.submitted} งาน ${e.jobNo}`, 'ติดตามการยืนยันคำสั่งซื้อกับฝ่ายอะไหล่ FOTON'],
  }),
  PARTS_NOT_SHIPPED: (e) => ({
    en: [`Parts not shipped: RO ${e.roNumber}`, `Confirmed ${e.confirmed}, not shipped after ${e.days} days. Job ${e.jobNo}.`, 'Request shipment date from FOTON parts.'],
    th: [`อะไหล่ยังไม่จัดส่ง: RO ${e.roNumber}`, `ยืนยัน ${e.confirmed} ยังไม่จัดส่งหลัง ${e.days} วัน งาน ${e.jobNo}`, 'สอบถามวันจัดส่งจากฝ่ายอะไหล่ FOTON'],
  }),
  PARTS_OVERDUE: (e) => ({
    en: [`Parts overdue: RO ${e.roNumber}`, `Expected arrival ${e.expected} exceeded. Outstanding: ${e.outstanding}. Job ${e.jobNo}.`, 'Escalate to FOTON parts and update the expected arrival date.'],
    th: [`อะไหล่เกินกำหนด: RO ${e.roNumber}`, `กำหนดเข้า ${e.expected} เลยกำหนด ค้างรับ: ${e.outstanding} งาน ${e.jobNo}`, 'ยกระดับไปยังฝ่ายอะไหล่ FOTON และอัปเดตวันคาดว่าจะได้รับ'],
  }),
  PARTS_PARTIAL: (e) => ({
    en: [`Partial delivery: RO ${e.roNumber}`, `Outstanding parts: ${e.outstanding}. Job ${e.jobNo}.`, 'Confirm delivery date of the remaining parts.'],
    th: [`ได้รับอะไหล่บางส่วน: RO ${e.roNumber}`, `อะไหล่ค้างรับ: ${e.outstanding} งาน ${e.jobNo}`, 'ยืนยันวันส่งอะไหล่ที่เหลือ'],
  }),
  PARTS_BACKORDER: (e) => ({
    en: [`Backorder: RO ${e.roNumber}`, `Parts are backordered. Job ${e.jobNo}.`, 'Request an ETA and consider alternative sourcing; inform the customer.'],
    th: [`อะไหล่ Backorder: RO ${e.roNumber}`, `อะไหล่อยู่ระหว่าง backorder งาน ${e.jobNo}`, 'ขอวันคาดว่าจะได้รับ พิจารณาแหล่งทดแทน และแจ้งลูกค้า'],
  }),
  INCORRECT_PART: (e) => ({
    en: [`Incorrect part number reported: RO ${e.roNumber}`, `Part ${e.partNumber}. Job ${e.jobNo}.`, 'Verify the correct part number and re-order if required.'],
    th: [`แจ้งเลขอะไหล่ไม่ถูกต้อง: RO ${e.roNumber}`, `อะไหล่ ${e.partNumber} งาน ${e.jobNo}`, 'ตรวจสอบเลขอะไหล่ที่ถูกต้อง และสั่งใหม่หากจำเป็น'],
  }),
  PARTS_RECEIVED_IDLE: (e) => ({
    en: [`Parts received but repair not started: ${e.jobNo}`, `All parts received ${e.received}; no repair task in progress.`, 'Assign a technician and start the repair.'],
    th: [`ได้รับอะไหล่แล้วแต่ยังไม่เริ่มซ่อม: ${e.jobNo}`, `ได้รับอะไหล่ครบ ${e.received} ยังไม่มีงานซ่อมที่กำลังดำเนินการ`, 'มอบหมายช่างและเริ่มซ่อม'],
  }),
  STILL_WAITING_PARTS: (e) => ({
    en: [`Vehicle still "waiting parts" after parts arrival: ${e.jobNo}`, `All RO lines are fully received but job status is ${e.status}.`, 'Update the job status and start the repair.'],
    th: [`สถานะยัง "รออะไหล่" ทั้งที่อะไหล่มาแล้ว: ${e.jobNo}`, `อะไหล่ทุกรายการได้รับครบแล้ว แต่สถานะงานยังเป็น ${e.status}`, 'อัปเดตสถานะงานและเริ่มซ่อม'],
  }),
  PO_DELAY: (e) => ({
    en: [`Dealer PO overdue: ${e.poNumber}`, `Supplier ${e.supplier}, expected ${e.expected}.`, 'Follow up with the supplier.'],
    th: [`PO ดีลเลอร์เกินกำหนด: ${e.poNumber}`, `ผู้ขาย ${e.supplier} กำหนด ${e.expected}`, 'ติดตามกับผู้ขาย'],
  }),
  WARRANTY_PENDING: (e) => ({
    en: [`Warranty claim pending ${e.days} days: ${e.claimNo}`, `Status ${e.claimStatus}. Job ${e.jobNo}.`, 'Follow up the claim decision or supply the requested information.'],
    th: [`เคลมรับประกันค้าง ${e.days} วัน: ${e.claimNo}`, `สถานะ ${e.claimStatus} งาน ${e.jobNo}`, 'ติดตามผลการพิจารณาเคลม หรือส่งข้อมูลเพิ่มเติมที่ขอ'],
  }),
  FACTORY_SUPPORT: (e) => ({
    en: [`Factory technical support pending ${e.days} days: ${e.jobNo}`, `Support status ${e.supportStatus}${e.ref ? `, ref ${e.ref}` : ''}.`, 'Escalate to FOTON factory technical support.'],
    th: [`รอการสนับสนุนทางเทคนิคจากโรงงาน ${e.days} วัน: ${e.jobNo}`, `สถานะ ${e.supportStatus}${e.ref ? ` เลขอ้างอิง ${e.ref}` : ''}`, 'ยกระดับไปยังฝ่ายเทคนิคโรงงาน FOTON'],
  }),
  REPEAT_REPAIR: (e) => ({
    en: [`Possible repeat repair: ${e.jobNo}`, `Previous job ${e.previousJobNo}. Match: ${e.reasons}.`, 'Review and confirm or dismiss the repeat repair candidate.'],
    th: [`อาจเป็นงานซ่อมซ้ำ: ${e.jobNo}`, `งานก่อนหน้า ${e.previousJobNo} เหตุผล: ${e.reasons}`, 'ตรวจสอบและยืนยัน/ปฏิเสธว่าเป็นงานซ่อมซ้ำ'],
  }),
  FOLLOWUP_OVERDUE: (e) => ({
    en: [`Customer follow-up overdue: ${e.jobNo} (Day ${e.dayOffset})`, `Scheduled ${e.scheduled}. Customer ${e.customer ?? '-'}.`, 'Call the customer and record the result.'],
    th: [`ติดตามลูกค้าเกินกำหนด: ${e.jobNo} (วันที่ ${e.dayOffset})`, `กำหนด ${e.scheduled} ลูกค้า ${e.customer ?? '-'}`, 'โทรติดตามลูกค้าและบันทึกผล'],
  }),
  FOLLOWUP_UNRESOLVED: (e) => ({
    en: [`Customer reports problem not resolved: ${e.jobNo}`, `Follow-up Day ${e.dayOffset}: ${e.result ?? ''}`, 'Arrange re-inspection; consider escalation.'],
    th: [`ลูกค้าแจ้งว่าปัญหายังไม่หาย: ${e.jobNo}`, `ติดตามวันที่ ${e.dayOffset}: ${e.result ?? ''}`, 'นัดตรวจซ้ำ และพิจารณายกระดับ'],
  }),
  ACTION_OVERDUE: (e) => ({
    en: [`Management action overdue: ${e.title}`, `Due ${e.due}. Responsible: ${e.responsible}. Status ${e.actionStatus}.`, 'Escalate to the dealer principal and agree a new commitment.'],
    th: [`งานสั่งการผู้บริหารเกินกำหนด: ${e.title}`, `ครบกำหนด ${e.due} ผู้รับผิดชอบ: ${e.responsible} สถานะ ${e.actionStatus}`, 'ยกระดับถึงผู้บริหารดีลเลอร์ และกำหนดวันดำเนินการใหม่'],
  }),
};

export function alertText(type: string, evidence: unknown, lang: Lang) {
  const f = TEXT[type];
  if (!f) return { title: type, description: '', recommendedAction: '' };
  const [title, description, recommendedAction] = f((evidence ?? {}) as Ev)[lang];
  return { title, description, recommendedAction };
}

const d = (x: Date | null | undefined) => (x ? bkkDate(x) : '-');

export async function collectConditions(tx: Tx, now = new Date()): Promise<Cond[]> {
  const s = await getSettings(tx);
  const th = s.agingThresholds;
  const r = s.alertRules;
  const conds: Cond[] = [];
  const delayCats = new Map((await tx.delayCategory.findMany()).map((c) => [c.code, c.nameEn]));

  const jobs = await tx.serviceJob.findMany({
    where: { closedAt: null, status: { not: 'DRAFT' } },
    include: {
      vehicle: { select: { vin: true, registration: true, modelNameSnapshot: true } },
      customer: { select: { name: true } },
      delays: { where: { resolvedAt: null } },
      tasks: { select: { status: true } },
      ros: { include: { lines: { include: { deliveries: true } } } },
    },
  });

  for (const j of jobs) {
    const age = agingDays(j.receivedAt, now);
    const base = {
      jobNo: j.jobNo, vin: j.vehicle.vin, registration: j.vehicle.registration, model: j.modelNameSnapshot ?? j.vehicle.modelNameSnapshot,
      receivedDate: d(j.receivedAt), agingDays: age, status: j.status, customer: j.customer?.name,
      delays: j.delays.map((x) => delayCats.get(x.categoryCode) ?? x.categoryCode).join(', '),
    };
    const common = { dealerId: j.dealerId, jobId: j.id, vehicleId: j.vehicleId, assignedToId: j.advisorId };

    const level = age >= th.critical ? th.critical : age >= th.escalation ? th.escalation : age >= th.warning ? th.warning : 0;
    if (level) {
      conds.push({ ...common, type: 'AGING', key: `AGING:${j.id}`, level, priority: level >= th.critical ? 'CRITICAL' : level >= th.escalation ? 'HIGH' : 'MEDIUM', evidence: { ...base, level } });
    }
    if (j.vehicleDown) conds.push({ ...common, type: 'VEHICLE_DOWN', key: `VEHICLE_DOWN:${j.id}`, level: 1, priority: 'CRITICAL', evidence: base });
    const idle = daysBetween(j.lastProgressAt, now);
    if (idle >= r.noProgressDays) {
      conds.push({ ...common, type: 'NO_PROGRESS', key: `NO_PROGRESS:${j.id}`, level: 1, priority: 'MEDIUM', evidence: { ...base, days: Math.floor(idle), lastProgress: d(j.lastProgressAt) } });
    }
    if (age >= th.warning && j.delays.length === 0) conds.push({ ...common, type: 'NO_DELAY_REASON', key: `NO_DELAY_REASON:${j.id}`, level: 1, priority: 'HIGH', evidence: base });
    if (age >= r.noEtaFromDays && !j.expectedDeliveryAt) conds.push({ ...common, type: 'NO_ETA', key: `NO_ETA:${j.id}`, level: 1, priority: 'MEDIUM', evidence: base });
    if (j.expectedDeliveryAt && j.expectedDeliveryAt < now) {
      conds.push({ ...common, type: 'EXPECTED_DELIVERY_MISSED', key: `EXPECTED_DELIVERY_MISSED:${j.id}:${d(j.expectedDeliveryAt)}`, level: 1, priority: 'HIGH', evidence: { ...base, expected: d(j.expectedDeliveryAt) } });
    }
    for (const dl of j.delays) {
      if (dl.nextActionDueAt && dl.nextActionDueAt < now) {
        conds.push({ ...common, assignedToId: dl.responsibleUserId ?? j.advisorId, type: 'NEXT_ACTION_OVERDUE', key: `NEXT_ACTION_OVERDUE:${dl.id}:${d(dl.nextActionDueAt)}`, level: 1, priority: 'HIGH', evidence: { ...base, nextAction: dl.nextAction, due: d(dl.nextActionDueAt), responsible: dl.responsibleName } });
      }
    }
    if ((j.factorySupportStatus === 'REQUESTED' || j.factorySupportStatus === 'IN_PROGRESS')) {
      const since = j.statusChangedAt < j.receivedAt ? j.receivedAt : j.lastProgressAt;
      const days = Math.floor(daysBetween(since, now));
      if (days >= r.factorySupportDays) conds.push({ ...common, type: 'FACTORY_SUPPORT', key: `FACTORY_SUPPORT:${j.id}`, level: 1, priority: 'HIGH', evidence: { ...base, days, supportStatus: j.factorySupportStatus, ref: j.factorySupportRef } });
    }

    // Parts conditions
    let allReceived = j.ros.length > 0;
    let lastReceipt: Date | null = null;
    for (const ro of j.ros) {
      if (ro.status === 'CANCELLED') continue;
      const lineState = ro.lines.map((l) => {
        const rec = l.deliveries.reduce((s2, x) => s2 + x.qty, 0);
        for (const x of l.deliveries) if (!lastReceipt || x.receivedAt > lastReceipt) lastReceipt = x.receivedAt;
        return { l, rec, out: Math.max(0, l.qtyOrdered - rec) };
      });
      const outstanding = lineState.filter((x) => x.out > 0);
      if (outstanding.length || ro.lines.length === 0) allReceived = false;
      const outText = outstanding.map((x) => `${x.l.partNumber} x${x.out}`).join(', ');
      const pc = { ...common, assignedToId: ro.createdById ?? j.advisorId };
      const roBase = { ...base, roNumber: ro.roNumber, roStatus: ro.status, outstanding: outText };
      const final = ro.status === 'FULLY_RECEIVED';
      const staleDays = Math.floor(daysBetween(ro.statusUpdatedAt, now));
      if (!final && staleDays >= r.roNoUpdateDays) conds.push({ ...pc, type: 'RO_NO_UPDATE', key: `RO_NO_UPDATE:${ro.id}`, level: 1, priority: 'MEDIUM', evidence: { ...roBase, days: staleDays } });
      const sinceSubmit = Math.floor(daysBetween(ro.submittedAt, now));
      if (ro.status === 'SUBMITTED' && !ro.confirmedAt && sinceSubmit >= r.roConfirmDays) conds.push({ ...pc, type: 'RO_UNCONFIRMED', key: `RO_UNCONFIRMED:${ro.id}`, level: 1, priority: 'MEDIUM', evidence: { ...roBase, days: sinceSubmit, submitted: d(ro.submittedAt) } });
      if (ro.confirmedAt && !ro.shippedAt && ['CONFIRMED', 'PROCESSING'].includes(ro.status)) {
        const ds = Math.floor(daysBetween(ro.confirmedAt, now));
        if (ds >= r.roShipDays) conds.push({ ...pc, type: 'PARTS_NOT_SHIPPED', key: `PARTS_NOT_SHIPPED:${ro.id}`, level: 1, priority: 'HIGH', evidence: { ...roBase, days: ds, confirmed: d(ro.confirmedAt) } });
      }
      if (ro.expectedArrivalAt && ro.expectedArrivalAt < now && outstanding.length) {
        conds.push({ ...pc, type: 'PARTS_OVERDUE', key: `PARTS_OVERDUE:${ro.id}:${d(ro.expectedArrivalAt)}`, level: 1, priority: 'HIGH', evidence: { ...roBase, expected: d(ro.expectedArrivalAt) } });
      }
      if (outstanding.length && lineState.some((x) => x.rec > 0)) conds.push({ ...pc, type: 'PARTS_PARTIAL', key: `PARTS_PARTIAL:${ro.id}`, level: 1, priority: 'LOW', evidence: roBase });
      if (ro.status === 'BACKORDERED') conds.push({ ...pc, type: 'PARTS_BACKORDER', key: `PARTS_BACKORDER:${ro.id}`, level: 1, priority: 'HIGH', evidence: roBase });
      for (const x of lineState) if (x.l.incorrectPart) conds.push({ ...pc, type: 'INCORRECT_PART', key: `INCORRECT_PART:${x.l.id}`, level: 1, priority: 'HIGH', evidence: { ...roBase, partNumber: x.l.partNumber } });
    }
    if (allReceived && lastReceipt) {
      const inProgress = j.tasks.some((t) => t.status === 'IN_PROGRESS' || t.status === 'DONE');
      const since = Math.floor(daysBetween(lastReceipt, now));
      if (j.status === 'WAITING_PARTS') conds.push({ ...common, type: 'STILL_WAITING_PARTS', key: `STILL_WAITING_PARTS:${j.id}`, level: 1, priority: 'HIGH', evidence: base });
      else if (j.status === 'PARTS_RECEIVED' && !inProgress && since >= r.partsReceivedIdleDays) {
        conds.push({ ...common, type: 'PARTS_RECEIVED_IDLE', key: `PARTS_RECEIVED_IDLE:${j.id}`, level: 1, priority: 'MEDIUM', evidence: { ...base, received: d(lastReceipt) } });
      }
    }
  }

  // Dealer POs
  const pos = await tx.dealerPurchaseOrder.findMany({ where: { actualArrivalAt: null, expectedArrivalAt: { lt: now }, status: { notIn: ['CANCELLED', 'FULLY_RECEIVED'] } } });
  for (const p of pos) conds.push({ dealerId: p.dealerId, jobId: p.jobId, type: 'PO_DELAY', key: `PO_DELAY:${p.id}`, level: 1, priority: 'MEDIUM', assignedToId: p.createdById, evidence: { poNumber: p.poNumber, supplier: p.supplier, expected: d(p.expectedArrivalAt) } });

  // Warranty
  const claims = await tx.warrantyClaim.findMany({ where: { status: { in: ['SUBMITTED', 'PENDING', 'INFO_REQUIRED'] } }, include: { job: { select: { jobNo: true } } } });
  for (const c of claims) {
    const days = Math.floor(daysBetween(c.submittedAt ?? c.claimDate, now));
    if (days >= r.warrantyPendingDays) conds.push({ dealerId: c.dealerId, jobId: c.jobId, vehicleId: c.vehicleId, type: 'WARRANTY_PENDING', key: `WARRANTY_PENDING:${c.id}`, level: 1, priority: c.status === 'INFO_REQUIRED' ? 'HIGH' : 'MEDIUM', assignedToId: c.createdById, evidence: { claimNo: c.claimNo, claimStatus: c.status, days, jobNo: c.job.jobNo } });
  }

  // Repeat repair candidates
  const reps = await tx.repeatRepairCandidate.findMany({ where: { status: 'CANDIDATE' } });
  if (reps.length) {
    const ids = [...new Set(reps.flatMap((x) => [x.jobId, x.previousJobId]))];
    const jm = new Map((await tx.serviceJob.findMany({ where: { id: { in: ids } }, select: { id: true, jobNo: true, vehicleId: true } })).map((x) => [x.id, x]));
    for (const c of reps) conds.push({ dealerId: c.dealerId, jobId: c.jobId, vehicleId: jm.get(c.jobId)?.vehicleId, type: 'REPEAT_REPAIR', key: `REPEAT_REPAIR:${c.id}`, level: 1, priority: 'MEDIUM', evidence: { jobNo: jm.get(c.jobId)?.jobNo, previousJobNo: jm.get(c.previousJobId)?.jobNo, reasons: (c.reasons as string[]).join(', '), score: c.score } });
  }

  // Follow-ups
  const today = dateOnly(bkkDate(now));
  const fus = await tx.followUp.findMany({
    where: { OR: [{ status: 'PENDING', scheduledDate: { lt: today } }, { escalationCandidate: true }] },
    include: { job: { select: { jobNo: true, vehicleId: true, customer: { select: { name: true } } } } },
  });
  for (const f of fus) {
    if (f.status === 'PENDING' && f.scheduledDate < today) conds.push({ dealerId: f.dealerId, jobId: f.jobId, vehicleId: f.job.vehicleId, type: 'FOLLOWUP_OVERDUE', key: `FOLLOWUP_OVERDUE:${f.id}:${f.scheduledDate.toISOString().slice(0, 10)}`, level: 1, priority: 'LOW', assignedToId: f.assignedToId, evidence: { jobNo: f.job.jobNo, dayOffset: f.dayOffset, scheduled: f.scheduledDate.toISOString().slice(0, 10), customer: f.job.customer?.name } });
    if (f.escalationCandidate) conds.push({ dealerId: f.dealerId, jobId: f.jobId, vehicleId: f.job.vehicleId, type: 'FOLLOWUP_UNRESOLVED', key: `FOLLOWUP_UNRESOLVED:${f.id}`, level: 1, priority: 'HIGH', assignedToId: f.assignedToId, evidence: { jobNo: f.job.jobNo, dayOffset: f.dayOffset, result: f.contactResult } });
  }

  // Management actions
  const acts = await tx.managementAction.findMany({ where: { status: { notIn: ['COMPLETED', 'CANCELLED'] }, dueAt: { lt: now } } });
  for (const a of acts) conds.push({ dealerId: a.dealerId, jobId: a.jobId, type: 'ACTION_OVERDUE', key: `ACTION_OVERDUE:${a.id}`, level: 1, priority: a.priority === 'CRITICAL' ? 'CRITICAL' : 'HIGH', assignedToId: a.responsibleUserId, evidence: { title: a.title, due: d(a.dueAt), responsible: a.responsible, actionStatus: a.status } });

  return conds;
}

async function notifyFor(tx: Tx, c: Cond, title: string, escalated: boolean) {
  if (PRI_RANK[c.priority] < PRI_RANK.HIGH && !c.assignedToId) return;
  const [dealer, assigned, managers] = await Promise.all([
    tx.dealer.findUnique({ where: { id: c.dealerId }, select: { regionalManagerId: true } }),
    tx.regionalAssignment.findMany({ where: { dealerId: c.dealerId, user: { role: 'REGIONAL_SERVICE_MANAGER', active: true } }, select: { userId: true } }),
    tx.user.findMany({ where: { dealerId: c.dealerId, active: true, role: { in: ['DEALER_SERVICE_MANAGER', 'DEALER_PRINCIPAL'] } }, select: { id: true } }),
  ]);
  const recipients = new Set<string>();
  if (c.assignedToId) recipients.add(c.assignedToId);
  if (PRI_RANK[c.priority] >= PRI_RANK.HIGH) {
    if (dealer?.regionalManagerId) recipients.add(dealer.regionalManagerId);
    for (const a of assigned) recipients.add(a.userId);
    for (const m of managers) recipients.add(m.id);
  }
  if (!recipients.size) return;
  await tx.notification.createMany({
    data: [...recipients].map((userId) => ({ userId, dealerId: c.dealerId, title: `${escalated ? '[ESCALATED] ' : ''}${title}`, link: c.jobId ? `/jobs/${c.jobId}` : '/alerts' })),
  });
}

export async function runAlertEngine(now = new Date()) {
  return withSystem(async (tx) => {
    const conds = await collectConditions(tx, now);
    const byKey = new Map(conds.map((c) => [c.key, c]));
    const existing = await tx.alert.findMany({ where: { OR: [{ resolution: 'OPEN' }, { dedupeKey: { in: [...byKey.keys()] } }] } });
    const exMap = new Map(existing.map((e) => [e.dedupeKey, e]));
    let created = 0, escalated = 0, resolved = 0, reopened = 0;
    for (const c of conds) {
      const t = alertText(c.type, c.evidence, 'en');
      const e = exMap.get(c.key);
      const data = {
        priority: c.priority, level: c.level, title: t.title, description: t.description, recommendedAction: t.recommendedAction,
        evidence: c.evidence as Prisma.InputJsonValue, lastEvaluatedAt: now, jobId: c.jobId ?? null, vehicleId: c.vehicleId ?? null, assignedToId: c.assignedToId ?? null,
      };
      if (!e) {
        await tx.alert.create({ data: { ...data, dealerId: c.dealerId, type: c.type, dedupeKey: c.key, triggeredAt: now } });
        await notifyFor(tx, c, t.title, false);
        created++;
      } else if (e.resolution === 'OPEN') {
        const up = c.level > e.level;
        await tx.alert.update({ where: { id: e.id }, data: { ...data, ...(up ? { acknowledgedAt: null, acknowledgedById: null } : {}) } });
        if (up) { await notifyFor(tx, c, t.title, true); escalated++; }
      } else if (e.resolution === 'RESOLVED' || c.level > e.level) {
        // Condition recurred (auto-resolved earlier) or escalated past a manual closure
        await tx.alert.update({ where: { id: e.id }, data: { ...data, resolution: 'OPEN', resolvedAt: null, resolvedById: null, resolutionNote: null, acknowledgedAt: null, acknowledgedById: null, triggeredAt: now } });
        await notifyFor(tx, c, t.title, c.level > e.level);
        reopened++;
      }
    }
    for (const e of existing) {
      if (e.resolution === 'OPEN' && !byKey.has(e.dedupeKey)) {
        await tx.alert.update({ where: { id: e.id }, data: { resolution: 'RESOLVED', resolvedAt: now, resolutionNote: 'Resolved automatically: the underlying condition is no longer present.', lastEvaluatedAt: now } });
        resolved++;
      }
    }
    // Mark overdue management actions as escalated
    await tx.managementAction.updateMany({ where: { status: { notIn: ['COMPLETED', 'CANCELLED'] }, dueAt: { lt: now }, escalated: false }, data: { escalated: true } });
    return { conditions: conds.length, created, escalated, reopened, resolved };
  }, { timeout: 120000 });
}

// Debounced trigger after mutations so dashboards reflect changes quickly.
let timer: NodeJS.Timeout | null = null;
let running = false;
export function queueAlertRun() {
  if (config.isTest) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    timer = null;
    if (running) return queueAlertRun();
    running = true;
    try { await runAlertEngine(); } catch (e) { console.error('[alerts] engine error', e); } finally { running = false; }
  }, 2000);
}
