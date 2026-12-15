import type { Snapshot } from './analytics.js';

/**
 * Deterministic, rule-based management briefing. No AI service is used.
 * Every statement carries the records it is derived from (`refs`).
 * When data is insufficient the briefing says so explicitly.
 */

type Lang = 'th' | 'en';
export interface BriefingItem { text: string; refs: string[]; severity: 'info' | 'warning' | 'critical' }
export interface BriefingSection { key: string; title: string; items: BriefingItem[] }

const T = {
  th: {
    s1: 'สรุปผู้บริหาร', s2: 'การเปลี่ยนแปลงสำคัญ', s3: 'กรณีวิกฤต', s4: 'อายุรถในศูนย์', s5: 'คอขวดอะไหล่', s6: 'ผลการดำเนินงานดีลเลอร์',
    s7: 'งานซ่อมซ้ำ', s8: 'ผลกระทบต่อลูกค้า', s9: 'งานค้างเกินกำหนด', s10: 'สิ่งที่ผู้บริหารต้องตัดสินใจ', none: 'ไม่มีรายการ', insufficient: 'ข้อมูลไม่เพียงพอสำหรับสรุปประเด็นนี้',
  },
  en: {
    s1: 'Executive Summary', s2: 'Key Operational Changes', s3: 'Critical Cases', s4: 'Vehicle Aging', s5: 'Parts Bottlenecks', s6: 'Dealer Performance',
    s7: 'Repeat Repair', s8: 'Customer Impact', s9: 'Overdue Actions', s10: 'Management Decisions Required', none: 'No items', insufficient: 'Insufficient information to draw a conclusion on this point',
  },
};

const delta = (cur: number, prev: number | null | undefined, lang: Lang) => {
  if (prev === null || prev === undefined) return '';
  const d = cur - prev;
  if (d === 0) return lang === 'th' ? ' (เท่าเดิม)' : ' (unchanged)';
  return lang === 'th' ? ` (${d > 0 ? '+' : ''}${d} จากช่วงก่อน)` : ` (${d > 0 ? '+' : ''}${d} vs previous)`;
};

export function buildBriefing(s: Snapshot, prev: Snapshot | null, lang: Lang): BriefingSection[] {
  const t = T[lang];
  const k = s.kpis;
  const p = prev?.kpis;
  const th = s.thresholds;
  const jobs = (rows: { jobNo: string }[], n = 12) => rows.slice(0, n).map((r) => r.jobNo);
  const catLabel = (c: { nameTh: string; nameEn: string }) => (lang === 'th' ? c.nameTh : c.nameEn);
  const sections: BriefingSection[] = [];

  // 1. Executive summary
  const exec: BriefingItem[] = [];
  exec.push({
    severity: 'info',
    refs: [],
    text: lang === 'th'
      ? `ช่วง ${s.period.from}${s.period.to !== s.period.from ? ` ถึง ${s.period.to}` : ''}: รับรถใหม่ ${k.newJobs} คัน${delta(k.newJobs, p?.newJobs, lang)} ซ่อมเสร็จ ${k.completedJobs} คัน ส่งมอบ ${k.delivered} คัน รถคงค้างในศูนย์ ${k.totalInWorkshop} คัน${delta(k.totalInWorkshop, p?.totalInWorkshop, lang)}`
      : `Period ${s.period.from}${s.period.to !== s.period.from ? ` to ${s.period.to}` : ''}: ${k.newJobs} vehicles received${delta(k.newJobs, p?.newJobs, lang)}, ${k.completedJobs} repairs completed, ${k.delivered} delivered. ${k.totalInWorkshop} vehicles remain in workshops${delta(k.totalInWorkshop, p?.totalInWorkshop, lang)}.`,
  });
  if (k.over7 > 0) {
    const top = s.delayRootCause.slice(0, 2);
    const over7 = s.wip.filter((r) => r.agingDays >= th.warning);
    exec.push({
      severity: k.over30 > 0 ? 'critical' : 'warning',
      refs: jobs(over7),
      text: lang === 'th'
        ? `มีรถอยู่ในศูนย์เกิน ${th.warning} วัน ${k.over7} คัน (เกิน ${th.escalation} วัน ${k.over14} คัน, เกิน ${th.critical} วัน ${k.over30} คัน)${top.length ? ` สาเหตุที่บันทึกมากที่สุด: ${top.map((c) => `${catLabel(c)} (${c.count})`).join(', ')}` : ''}${k.delayedWithoutReason ? ` และมี ${k.delayedWithoutReason} คันที่ยังไม่บันทึกสาเหตุ` : ''}`
        : `${k.over7} vehicles exceed the ${th.warning}-day aging threshold (${k.over14} over ${th.escalation} days, ${k.over30} over ${th.critical} days).${top.length ? ` Main recorded delay categories: ${top.map((c) => `${catLabel(c)} (${c.count})`).join(', ')}.` : ''}${k.delayedWithoutReason ? ` ${k.delayedWithoutReason} have no recorded delay reason.` : ''}`,
    });
  } else {
    exec.push({ severity: 'info', refs: [], text: lang === 'th' ? `ไม่มีรถที่อยู่ในศูนย์เกิน ${th.warning} วัน` : `No vehicle exceeds the ${th.warning}-day aging threshold.` });
  }
  if (k.avgTurnaroundDays !== null) {
    exec.push({ severity: 'info', refs: jobs(s.deliveredRows), text: lang === 'th' ? `ระยะเวลาซ่อมเฉลี่ย (รับรถ→ส่งมอบ) ของรถที่ส่งมอบในช่วงนี้ ${k.avgTurnaroundDays} วัน` : `Average turnaround (reception→delivery) for vehicles delivered in the period: ${k.avgTurnaroundDays} days.` });
  }
  sections.push({ key: 'executive', title: t.s1, items: exec });

  // 2. Key changes
  const changes: BriefingItem[] = [];
  if (p) {
    const pairs: [string, string, number, number][] = [
      ['รถในศูนย์', 'Vehicles in workshop', k.totalInWorkshop, p.totalInWorkshop],
      [`เกิน ${th.warning} วัน`, `Over ${th.warning} days`, k.over7, p.over7],
      ['รออะไหล่', 'Waiting parts', k.partsWaiting, p.partsWaiting],
      ['กรณีวิกฤต', 'Critical cases', k.critical, p.critical],
      ['ติดตามลูกค้าเกินกำหนด', 'Overdue follow-ups', k.overdueFollowUps, p.overdueFollowUps],
    ];
    for (const [lt, le, c, pv] of pairs) if (c !== pv) changes.push({ severity: c > pv ? 'warning' : 'info', refs: [], text: `${lang === 'th' ? lt : le}: ${pv} → ${c}` });
    if (!changes.length) changes.push({ severity: 'info', refs: [], text: lang === 'th' ? 'ตัวชี้วัดหลักไม่เปลี่ยนแปลงจากช่วงก่อนหน้า' : 'Key indicators unchanged versus the previous period.' });
  } else changes.push({ severity: 'info', refs: [], text: t.insufficient });
  sections.push({ key: 'changes', title: t.s2, items: changes });

  // 3. Critical cases
  sections.push({
    key: 'critical', title: t.s3,
    items: s.critical.length ? s.critical.slice(0, 15).map((r) => ({
      severity: 'critical' as const, refs: [r.jobNo],
      text: `${r.jobNo} · ${r.dealerCode} · ${r.registration ?? r.vin} (${r.model}) · ${r.agingDays} ${lang === 'th' ? 'วัน' : 'days'}${r.vehicleDown ? (lang === 'th' ? ' · รถจอดเสีย' : ' · vehicle down') : ''} · ${r.delayCategories.length ? r.delayCategories.join(', ') : lang === 'th' ? 'ยังไม่บันทึกสาเหตุ' : 'no delay reason recorded'}${r.nextAction ? ` · ${lang === 'th' ? 'ถัดไป' : 'next'}: ${r.nextAction}` : ''}`,
    })) : [{ severity: 'info', refs: [], text: t.none }],
  });

  // 4. Aging
  const bands = [th.warning, th.escalation, th.critical].map((b) => s.wip.filter((r) => r.agingDays >= b).length);
  sections.push({
    key: 'aging', title: t.s4,
    items: [
      { severity: bands[2] ? 'critical' : bands[0] ? 'warning' : 'info', refs: jobs(s.wip.filter((r) => r.agingDays >= th.warning)), text: lang === 'th' ? `≥${th.warning} วัน: ${bands[0]} · ≥${th.escalation} วัน: ${bands[1]} · ≥${th.critical} วัน: ${bands[2]}` : `≥${th.warning}d: ${bands[0]} · ≥${th.escalation}d: ${bands[1]} · ≥${th.critical}d: ${bands[2]}` },
      ...(s.delayedWithoutReason.length ? [{ severity: 'warning' as const, refs: jobs(s.delayedWithoutReason), text: lang === 'th' ? `รถเกิน ${th.warning} วันที่ยังไม่บันทึกสาเหตุล่าช้า: ${s.delayedWithoutReason.length} คัน` : `Vehicles over ${th.warning} days without a recorded delay reason: ${s.delayedWithoutReason.length}` }] : []),
    ],
  });

  // 5. Parts
  const overdueLines = s.partsLines.filter((l) => l.overdue);
  sections.push({
    key: 'parts', title: t.s5,
    items: s.partsWaiting.length ? [
      { severity: 'warning', refs: jobs(s.partsWaiting), text: lang === 'th' ? `รถรออะไหล่ ${s.partsWaiting.length} คัน รายการอะไหล่ค้างรับ ${s.partsLines.length} รายการ (เลยกำหนด ${overdueLines.length})` : `${s.partsWaiting.length} vehicles waiting for parts; ${s.partsLines.length} outstanding part lines (${overdueLines.length} past expected arrival).` },
      ...overdueLines.slice(0, 10).map((l) => ({ severity: 'warning' as const, refs: [l.jobNo, `RO ${l.roNumber}`], text: `RO ${l.roNumber} · ${l.partNumber} x${l.outstanding} · ${l.jobNo} (${l.dealerCode}) · ${lang === 'th' ? 'กำหนด' : 'expected'} ${l.expectedArrivalAt ? l.expectedArrivalAt.toISOString().slice(0, 10) : '-'}` })),
    ] : [{ severity: 'info', refs: [], text: t.none }],
  });

  // 6. Dealer performance (workload-aware wording, no blame)
  const dp = [...s.dealerPerformance].sort((a, b) => b.over7 - a.over7);
  sections.push({
    key: 'dealers', title: t.s6,
    items: dp.length ? dp.filter((d) => d.wip > 0 || d.intake > 0).slice(0, 10).map((d) => ({
      severity: d.over14 > 0 ? 'warning' as const : 'info' as const, refs: [d.code],
      text: lang === 'th'
        ? `${d.code} ${d.name}: รับรถ ${d.intake} · ส่งมอบ ${d.delivered} · คงค้าง ${d.wip} · เกิน ${th.warning} วัน ${d.over7} (${d.wip ? Math.round((d.over7 / d.wip) * 100) : 0}% ของงานคงค้าง) · รออะไหล่ ${d.partsWaiting}`
        : `${d.code} ${d.name}: intake ${d.intake} · delivered ${d.delivered} · WIP ${d.wip} · over ${th.warning}d ${d.over7} (${d.wip ? Math.round((d.over7 / d.wip) * 100) : 0}% of WIP) · parts waiting ${d.partsWaiting}`,
    })) : [{ severity: 'info', refs: [], text: t.insufficient }],
  });

  // 7. Repeat repair
  const reps = s.repeats.filter((r) => r.statusAtEnd !== 'DISMISSED');
  sections.push({
    key: 'repeat', title: t.s7,
    items: reps.length ? [{ severity: 'warning', refs: reps.map((r) => r.jobNo ?? '').filter(Boolean).slice(0, 12), text: lang === 'th' ? `งานที่อาจเป็นการซ่อมซ้ำ ${reps.length} รายการ (ยืนยันแล้ว ${reps.filter((r) => r.statusAtEnd === 'CONFIRMED').length}, รอตรวจสอบ ${reps.filter((r) => r.statusAtEnd === 'CANDIDATE').length})` : `${reps.length} repeat-repair cases (${reps.filter((r) => r.statusAtEnd === 'CONFIRMED').length} confirmed, ${reps.filter((r) => r.statusAtEnd === 'CANDIDATE').length} awaiting review).` }] : [{ severity: 'info', refs: [], text: t.none }],
  });

  // 8. Customer impact
  const fleetDown = s.wip.filter((r) => r.customerType && r.customerType !== 'INDIVIDUAL' && (r.agingDays >= th.warning || r.vehicleDown));
  const impact: BriefingItem[] = [];
  if (fleetDown.length) impact.push({ severity: 'warning', refs: jobs(fleetDown), text: lang === 'th' ? `ลูกค้ากลุ่มฟลีท/องค์กรได้รับผลกระทบ ${new Set(fleetDown.map((r) => r.customer)).size} ราย (${fleetDown.length} คัน): ${[...new Set(fleetDown.map((r) => r.customer))].slice(0, 5).join(', ')}` : `${new Set(fleetDown.map((r) => r.customer)).size} fleet/corporate customers affected (${fleetDown.length} vehicles): ${[...new Set(fleetDown.map((r) => r.customer))].slice(0, 5).join(', ')}` });
  if (s.followUps.unresolved) impact.push({ severity: 'warning', refs: [], text: lang === 'th' ? `ลูกค้าแจ้งว่าปัญหายังไม่หายหลังส่งมอบ ${s.followUps.unresolved} ราย` : `${s.followUps.unresolved} customers reported unresolved issues after delivery.` });
  if (s.followUps.satisfaction !== null) impact.push({ severity: 'info', refs: [], text: lang === 'th' ? `คะแนนความพึงพอใจเฉลี่ย ${s.followUps.satisfaction}/5 จากการติดตาม ${s.followUps.done} ครั้ง` : `Average satisfaction ${s.followUps.satisfaction}/5 from ${s.followUps.done} follow-up calls.` });
  if (!impact.length) impact.push({ severity: 'info', refs: [], text: t.insufficient });
  sections.push({ key: 'customer', title: t.s8, items: impact });

  // 9. Overdue
  const overdue: BriefingItem[] = [];
  const od = s.actions.filter((a) => a.overdue);
  if (od.length) overdue.push({ severity: 'warning', refs: od.map((a) => a.title).slice(0, 8), text: lang === 'th' ? `งานสั่งการเกินกำหนด ${od.length} รายการ` : `${od.length} management actions overdue.` });
  if (s.followUps.overdue.length) overdue.push({ severity: 'warning', refs: s.followUps.overdue.map((f) => f.jobNo).slice(0, 12), text: lang === 'th' ? `การติดตามลูกค้าเกินกำหนด ${s.followUps.overdue.length} รายการ` : `${s.followUps.overdue.length} customer follow-ups overdue.` });
  const nextOverdue = s.wip.filter((r) => r.nextActionDueAt && r.nextActionDueAt < s.period.asOf);
  if (nextOverdue.length) overdue.push({ severity: 'warning', refs: jobs(nextOverdue), text: lang === 'th' ? `ขั้นตอนถัดไปของงานล่าช้าเลยกำหนด ${nextOverdue.length} งาน` : `${nextOverdue.length} delayed jobs have an overdue next action.` });
  if (!overdue.length) overdue.push({ severity: 'info', refs: [], text: t.none });
  sections.push({ key: 'overdue', title: t.s9, items: overdue });

  // 10. Decisions required (rule-based triggers)
  const decisions: BriefingItem[] = [];
  const over30 = s.wip.filter((r) => r.agingDays >= th.critical);
  if (over30.length) decisions.push({ severity: 'critical', refs: jobs(over30), text: lang === 'th' ? `อนุมัติการแก้ไขเร่งด่วนสำหรับรถค้างเกิน ${th.critical} วัน (${over30.length} คัน) เช่น จัดหาอะไหล่ทดแทน/ขอการสนับสนุนจากโรงงาน` : `Approve escalation for ${over30.length} vehicles over ${th.critical} days (e.g. alternative parts sourcing or factory support).` });
  const mgmt = s.wip.filter((r) => r.escalation === 'MANAGEMENT');
  if (mgmt.length) decisions.push({ severity: 'critical', refs: jobs(mgmt), text: lang === 'th' ? `งานที่ดีลเลอร์ยกระดับถึงผู้บริหาร ${mgmt.length} งาน` : `${mgmt.length} jobs escalated by dealers for management decision.` });
  const fs = s.wip.filter((r) => r.factorySupport === 'REQUESTED' || r.factorySupport === 'IN_PROGRESS');
  if (fs.length) decisions.push({ severity: 'warning', refs: jobs(fs), text: lang === 'th' ? `ติดตามการสนับสนุนทางเทคนิคจากโรงงาน ${fs.length} งาน` : `Follow up factory technical support on ${fs.length} jobs.` });
  if (overdueLines.length >= 3) decisions.push({ severity: 'warning', refs: [...new Set(overdueLines.map((l) => `RO ${l.roNumber}`))].slice(0, 10), text: lang === 'th' ? 'หารือกับฝ่ายอะไหล่ FOTON เรื่องอะไหล่ค้างส่งหลายรายการ' : 'Raise overdue parts with FOTON parts management (multiple overdue RO lines).' });
  if (!decisions.length) decisions.push({ severity: 'info', refs: [], text: lang === 'th' ? 'ไม่มีประเด็นที่ต้องตัดสินใจตามเกณฑ์ที่กำหนด' : 'No items meet the decision-required rules.' });
  sections.push({ key: 'decisions', title: t.s10, items: decisions });

  return sections;
}
