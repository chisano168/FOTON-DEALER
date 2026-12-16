import PDFDocument from 'pdfkit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Snapshot } from '../services/analytics.js';
import type { BriefingSection } from '../services/briefing.js';
import { lbl, statusLabel, type Lang } from './labels.js';
import { fmtDateTime, bkkDate } from '../lib/time.js';

const here = path.dirname(fileURLToPath(import.meta.url));
function fontPath(name: string) {
  const candidates = [path.resolve(here, '../../assets/fonts', name), path.resolve(here, '../../../assets/fonts', name), path.resolve(process.cwd(), 'assets/fonts', name)];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

const C = { graphite: '#0a1228', ink: '#111418', grey: '#6b7280', line: '#d9dde3', soft: '#f3f5f8', blue: '#1d5fd1', red: '#c8352b', amber: '#b7791f', green: '#2f855a' };

export interface ReportInput {
  type: string;
  lang: Lang;
  snapshot: Snapshot;
  briefing: BriefingSection[];
  scopeLabel: string;
  organization: string;
  footerNote: string;
  pos: { dealerCode: string; poNumber: string; supplier: string; partNumber: string; quantity: number; expectedArrivalAt: Date | null; status: string; roNumber: string | null }[];
}

const d = (x: Date | string | null | undefined) => (x ? (typeof x === 'string' ? x : bkkDate(x)) : '-');

export function renderPdf(input: ReportInput): Promise<Buffer> {
  const { lang, snapshot: s } = input;
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margins: { top: 54, bottom: 46, left: 40, right: 40 }, bufferPages: true, info: { Title: `${lbl(input.type, lang)} ${s.period.from}`, Author: input.organization, Creator: 'SENTINEL Aftersales Command' } });
  doc.registerFont('R', fontPath('Sarabun-Regular.ttf'));
  doc.registerFont('B', fontPath('Sarabun-Bold.ttf'));
  doc.registerFont('S', fontPath('Sarabun-SemiBold.ttf'));
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const W = doc.page.width - 80;
  const bottom = () => doc.page.height - doc.page.margins.bottom;

  const ensure = (h: number) => { if (doc.y + h > bottom()) doc.addPage(); };
  const heading = (text: string) => {
    ensure(60);
    doc.moveDown(0.6);
    const y = doc.y;
    doc.rect(40, y, 4, 16).fill('#2456e8');
    doc.fillColor(C.ink).font('B').fontSize(13).text(text, 50, y - 1, { width: W - 10 });
    doc.moveDown(0.3);
  };
  const para = (text: string, color = C.graphite, size = 9.5) => { ensure(20); doc.fillColor(color).font('R').fontSize(size).text(text, 40, doc.y, { width: W }); };

  type Col = { h: string; w: number; get: (r: any) => string | number | null | undefined; align?: 'left' | 'right' | 'center' }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const table = (cols: Col[], rows: any[], max = 500) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!rows.length) { para(lbl('none', lang), C.grey, 9); return; }
    const total = cols.reduce((a, c) => a + c.w, 0);
    const widths = cols.map((c) => (c.w / total) * W);
    const drawHeader = () => {
      const y = doc.y;
      doc.rect(40, y, W, 18).fill(C.graphite);
      let x = 40;
      cols.forEach((c, i) => { doc.fillColor('#ffffff').font('S').fontSize(8).text(c.h, x + 4, y + 4, { width: widths[i] - 8, align: c.align ?? 'left', lineBreak: false, ellipsis: true }); x += widths[i]; });
      doc.y = y + 18;
    };
    ensure(40);
    drawHeader();
    rows.slice(0, max).forEach((r, ri) => {
      const vals = cols.map((c) => { const v = c.get(r); return v === null || v === undefined || v === '' ? '-' : String(v); });
      doc.font('R').fontSize(8);
      const h = Math.max(16, ...vals.map((v, i) => doc.heightOfString(v, { width: widths[i] - 8 }) + 6));
      if (doc.y + h > bottom()) { doc.addPage(); drawHeader(); }
      const y = doc.y;
      if (ri % 2 === 1) doc.rect(40, y, W, h).fill(C.soft);
      let x = 40;
      vals.forEach((v, i) => { doc.fillColor(C.ink).font('R').fontSize(8).text(v, x + 4, y + 3, { width: widths[i] - 8, align: cols[i].align ?? 'left' }); x += widths[i]; });
      doc.moveTo(40, y + h).lineTo(40 + W, y + h).lineWidth(0.4).strokeColor(C.line).stroke();
      doc.y = y + h;
    });
    if (rows.length > max) para(`… ${rows.length - max} more rows in the XLSX/CSV export`, C.grey, 8);
    doc.x = 40;
  };
  const barChart = (title: string, data: { label: string; value: number; color?: string }[]) => {
    if (!data.length) return;
    const h = 18 + data.length * 16;
    ensure(h + 10);
    doc.fillColor(C.grey).font('S').fontSize(9).text(title, 40, doc.y);
    const max = Math.max(1, ...data.map((x) => x.value));
    let y = doc.y + 4;
    for (const x of data) {
      doc.fillColor(C.ink).font('R').fontSize(8).text(x.label, 40, y + 2, { width: 170, lineBreak: false, ellipsis: true });
      const bw = ((W - 230) * x.value) / max;
      doc.rect(215, y + 2, Math.max(1, bw), 10).fill(x.color ?? C.blue);
      doc.fillColor(C.ink).font('S').fontSize(8).text(String(x.value), 220 + bw, y + 2);
      y += 16;
    }
    doc.y = y + 4;
    doc.x = 40;
  };

  // ── Cover / header
  doc.rect(0, 0, doc.page.width, 92).fill(C.graphite);
  doc.rect(0, 89, doc.page.width, 3).fill('#2456e8');
  // SENTINEL mark: faceted shield with an angular "S" (same geometry as the web logo)
  doc.save().translate(34, 10).scale(0.66);
  const shield = 'M32 5 L54 12 V32 C54 45 45 54 32 60 C19 54 10 45 10 32 V12 Z';
  doc.path(shield).fill(doc.linearGradient(20, 5, 44, 60).stop(0, '#5cb2ff').stop(0.5, '#2456e8').stop(1, '#14328f'));
  doc.path('M41 21 H26 L23 24 V29 L26 32 H38 L41 35 V40 L38 43 H23').lineWidth(5).lineCap('square').lineJoin('miter').strokeColor('#ffffff').stroke();
  doc.restore();
  doc.fillColor('#ffffff').font('B').fontSize(20).text('SENTINEL', 78, 18, { characterSpacing: 3, lineBreak: false });
  const markW = doc.widthOfString('SENTINEL', { characterSpacing: 3 });
  doc.font('R').fontSize(8).fillColor('#9fb0d4').text('AFTERSALES COMMAND', 78 + markW + 12, 27, { characterSpacing: 2, lineBreak: false });
  doc.fillColor('#ffffff').font('S').fontSize(13).text(`${lbl(input.type, lang)} — ${lbl('reportTitle', lang)}`, 40, 54);
  doc.fillColor('#c9d2df').font('R').fontSize(9)
    .text(`${lbl('period', lang)}: ${s.period.from}${s.period.to !== s.period.from ? ` – ${s.period.to}` : ''}   ·   ${lbl('asOf', lang)}: ${fmtDateTime(s.period.asOf)} (Asia/Bangkok)   ·   ${lbl('generated', lang)}: ${fmtDateTime(s.period.generatedAt)}   ·   ${lbl('scope', lang)}: ${input.scopeLabel}`, 40, 74, { width: W });
  doc.y = 106;

  // ── A. Executive summary
  heading(lbl('A', lang));
  const k = s.kpis as Record<string, number | null>;
  const kpiKeys = ['totalInWorkshop', 'newJobs', 'completedJobs', 'delivered', 'carriedForward', 'over7', 'over14', 'over30', 'critical', 'partsWaiting', 'warrantyPending', 'factorySupportPending', 'overdueFollowUps', 'repeatRepairs', 'avgTurnaroundDays'];
  const per = 5, cw = W / per;
  let rowY = doc.y;
  kpiKeys.forEach((key, i) => {
    if (i % per === 0) { ensure(48); rowY = doc.y; }
    const x = 40 + (i % per) * cw;
    const y = rowY;
    doc.roundedRect(x + 2, y, cw - 4, 40, 4).fillAndStroke('#ffffff', C.line);
    const val = k[key];
    const color = ['over14', 'over30', 'critical'].includes(key) && (val ?? 0) > 0 ? C.red : key === 'over7' && (val ?? 0) > 0 ? C.amber : C.ink;
    doc.fillColor(color).font('B').fontSize(15).text(val === null || val === undefined ? '-' : String(val), x + 10, y + 4, { width: cw - 20 });
    doc.fillColor(C.grey).font('R').fontSize(7.5).text(lbl(key, lang), x + 10, y + 25, { width: cw - 20, lineBreak: false, ellipsis: true });
    if (i % per === per - 1 || i === kpiKeys.length - 1) doc.y = y + 46;
  });
  doc.moveDown(0.3);
  doc.fillColor(C.ink).font('S').fontSize(10).text(lbl('briefing', lang), 40, doc.y);
  for (const sec of input.briefing.filter((b) => ['executive', 'decisions'].includes(b.key))) {
    for (const it of sec.items) {
      ensure(24);
      const col = it.severity === 'critical' ? C.red : it.severity === 'warning' ? C.amber : C.blue;
      const y = doc.y + 2;
      doc.circle(46, y + 5, 2.5).fill(col);
      doc.fillColor(C.ink).font('R').fontSize(9).text(it.text, 54, y, { width: W - 14 });
      if (it.refs.length) doc.fillColor(C.grey).fontSize(7.5).text(`Ref: ${it.refs.join(', ')}`, 54, doc.y, { width: W - 14 });
    }
  }
  if (s.notes.length) { doc.moveDown(0.3); para(`${lbl('notes', lang)}: ${s.notes.join(' ')}`, C.grey, 7.5); }

  barChart(lang === 'th' ? 'รถคงค้างตามดีลเลอร์' : 'Work in progress by dealer', s.dealerPerformance.filter((x) => x.wip > 0).map((x) => ({ label: `${x.code} ${x.name}`, value: x.wip })));

  const wipCols: Col[] = [
    { h: lbl('jobNo', lang), w: 11, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode },
    { h: lbl('vehicle', lang), w: 11, get: (r) => r.registration ?? r.vin }, { h: lbl('model', lang), w: 11, get: (r) => r.model },
    { h: lbl('customer', lang), w: 11, get: (r) => r.customer }, { h: lbl('received', lang), w: 7, get: (r) => d(r.receivedAt) },
    { h: lbl('days', lang), w: 4, get: (r) => r.agingDays, align: 'right' }, { h: lbl('status', lang), w: 9, get: (r) => statusLabel(r.status, lang) },
    { h: lbl('delay', lang), w: 11, get: (r) => r.delayCategories.join(', ') }, { h: lbl('ro', lang), w: 8, get: (r) => r.roNumbers.join(', ') },
    { h: lbl('nextAction', lang), w: 14, get: (r) => r.nextAction },
  ];

  heading(`${lbl('B', lang)} (${s.intake.length})`);
  table([
    { h: lbl('jobNo', lang), w: 11, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('received', lang), w: 9, get: (r) => fmtDateTime(r.receivedAt) },
    { h: lbl('vehicle', lang), w: 11, get: (r) => r.registration ?? r.vin }, { h: lbl('model', lang), w: 11, get: (r) => r.model }, { h: lbl('customer', lang), w: 12, get: (r) => r.customer },
    { h: lbl('complaint', lang), w: 26, get: (r) => r.complaint }, { h: lbl('priority', lang), w: 6, get: (r) => (r.vehicleDown ? 'DOWN' : r.priority) },
  ], s.intake);
  heading(`${lbl('C', lang)} (${s.completed.length})`);
  table([{ h: lbl('jobNo', lang), w: 12, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('vehicle', lang), w: 12, get: (r) => r.registration }, { h: lbl('model', lang), w: 14, get: (r) => r.model }, { h: lbl('received', lang), w: 9, get: (r) => d(r.receivedAt) }, { h: lbl('completedAt', lang), w: 10, get: (r) => fmtDateTime(r.completedAt) }], s.completed);
  heading(`${lbl('D', lang)} (${s.deliveredRows.length})`);
  table([{ h: lbl('jobNo', lang), w: 12, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('vehicle', lang), w: 12, get: (r) => r.registration }, { h: lbl('model', lang), w: 14, get: (r) => r.model }, { h: lbl('customer', lang), w: 14, get: (r) => r.customer }, { h: lbl('received', lang), w: 9, get: (r) => d(r.receivedAt) }, { h: lbl('deliveredAt', lang), w: 10, get: (r) => fmtDateTime(r.deliveredAt) }, { h: lbl('tat', lang), w: 5, get: (r) => r.turnaroundDays, align: 'right' }], s.deliveredRows);
  para(`${lbl('carriedForward', lang)}: ${s.carriedForwardRows.length} · ${lbl('updatedJobs', lang)}: ${s.updatedRows.length}`, C.grey, 8.5);

  heading(`${lbl('E', lang)} (${s.wip.length})`);
  table(wipCols, s.wip, 120);
  const th = s.thresholds;
  heading(`${lbl('F', lang).replace('7', String(th.warning))} (${s.wip.filter((r) => r.agingDays >= th.warning).length})`);
  table(wipCols, s.wip.filter((r) => r.agingDays >= th.warning && r.agingDays < th.escalation));
  heading(`${lbl('G', lang).replace('14', String(th.escalation))} (${s.wip.filter((r) => r.agingDays >= th.escalation).length})`);
  table(wipCols, s.wip.filter((r) => r.agingDays >= th.escalation && r.agingDays < th.critical));
  heading(`${lbl('H', lang).replace('30', String(th.critical))} (${s.wip.filter((r) => r.agingDays >= th.critical).length})`);
  table(wipCols, s.wip.filter((r) => r.agingDays >= th.critical));
  heading(`${lbl('I', lang)} (${s.critical.length})`);
  table(wipCols, s.critical);

  heading(`${lbl('J', lang)} (${s.partsLines.length})`);
  table([
    { h: lbl('ro', lang), w: 10, get: (r) => r.roNumber }, { h: lbl('jobNo', lang), w: 11, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode },
    { h: lbl('vehicle', lang), w: 10, get: (r) => r.registration ?? r.vin }, { h: lbl('part', lang), w: 11, get: (r) => r.partNumber }, { h: 'Description', w: 16, get: (r) => r.description },
    { h: lbl('qty', lang), w: 5, get: (r) => `${r.outstanding}/${r.ordered}`, align: 'right' }, { h: lbl('expected', lang), w: 8, get: (r) => `${d(r.expectedArrivalAt)}${r.overdue ? ' !' : ''}` },
    { h: lbl('status', lang), w: 9, get: (r) => r.roStatus }, { h: lbl('days', lang), w: 4, get: (r) => r.agingDays, align: 'right' },
  ], s.partsLines);
  heading(`${lbl('K', lang)} (${input.pos.length})`);
  table([{ h: lbl('poNumber', lang), w: 10, get: (r) => r.poNumber }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('supplier', lang), w: 14, get: (r) => r.supplier }, { h: lbl('ro', lang), w: 10, get: (r) => r.roNumber }, { h: lbl('part', lang), w: 10, get: (r) => r.partNumber }, { h: 'Qty', w: 4, get: (r) => r.quantity, align: 'right' }, { h: lbl('expected', lang), w: 8, get: (r) => d(r.expectedArrivalAt) }, { h: lbl('status', lang), w: 9, get: (r) => r.status }], input.pos);
  heading(`${lbl('L', lang)} (${s.warranty.length})`);
  table([{ h: lbl('claimNo', lang), w: 10, get: (r) => r.claimNo }, { h: lbl('jobNo', lang), w: 11, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('status', lang), w: 12, get: (r) => r.status }, { h: 'Component', w: 14, get: (r) => r.failedComponent }, { h: lbl('days', lang), w: 5, get: (r) => r.days, align: 'right' }], s.warranty);
  const fs = s.wip.filter((r) => r.factorySupport === 'REQUESTED' || r.factorySupport === 'IN_PROGRESS');
  heading(`${lbl('M', lang)} (${fs.length})`);
  table(wipCols, fs);
  heading(`${lbl('N', lang)} (${s.repeats.filter((r) => r.statusAtEnd !== 'DISMISSED').length})`);
  table([{ h: lbl('jobNo', lang), w: 12, get: (r) => r.jobNo }, { h: lbl('status', lang), w: 10, get: (r) => r.statusAtEnd }, { h: 'Score', w: 5, get: (r) => Math.round(r.score * 100) + '%' }, { h: 'Match', w: 30, get: (r) => (r.reasons as string[]).join(', ') }], s.repeats.filter((r) => r.statusAtEnd !== 'DISMISSED'));
  heading(lbl('O', lang));
  para(lang === 'th' ? `ครบกำหนดในช่วง: ${s.followUps.due} · ติดตามสำเร็จ: ${s.followUps.done} · เกินกำหนด: ${s.followUps.overdue.length} · ปัญหายังไม่หาย: ${s.followUps.unresolved} · ความพึงพอใจเฉลี่ย: ${s.followUps.satisfaction ?? '-'}` : `Due in period: ${s.followUps.due} · Completed: ${s.followUps.done} · Overdue: ${s.followUps.overdue.length} · Unresolved issues: ${s.followUps.unresolved} · Avg satisfaction: ${s.followUps.satisfaction ?? '-'}`);
  table([{ h: lbl('jobNo', lang), w: 12, get: (r) => r.jobNo }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('customer', lang), w: 16, get: (r) => r.customer }, { h: 'Day', w: 4, get: (r) => r.dayOffset }, { h: lbl('scheduled', lang), w: 8, get: (r) => r.scheduled }], s.followUps.overdue);

  heading(lbl('P', lang));
  table([
    { h: lbl('dealer', lang), w: 14, get: (r) => `${r.code} ${r.name}` }, { h: lbl('intake', lang), w: 5, get: (r) => r.intake, align: 'right' }, { h: lbl('delivered', lang), w: 5, get: (r) => r.delivered, align: 'right' },
    { h: lbl('wip', lang), w: 5, get: (r) => r.wip, align: 'right' }, { h: '≥7d', w: 4, get: (r) => r.over7, align: 'right' }, { h: '≥14d', w: 4, get: (r) => r.over14, align: 'right' }, { h: '≥30d', w: 4, get: (r) => r.over30, align: 'right' },
    { h: lbl('tat', lang), w: 5, get: (r) => r.avgTurnaroundDays, align: 'right' }, { h: lbl('partsWaiting', lang), w: 6, get: (r) => r.partsWaiting, align: 'right' }, { h: lbl('repeatRepairs', lang), w: 6, get: (r) => r.repeat, align: 'right' },
    { h: lbl('warrantyPending', lang), w: 6, get: (r) => r.warrantyPending, align: 'right' }, { h: lbl('followUpCompletion', lang), w: 6, get: (r) => r.followUpCompletion, align: 'right' }, { h: lbl('satisfaction', lang), w: 6, get: (r) => r.satisfaction, align: 'right' },
  ], s.dealerPerformance);
  para(lang === 'th' ? 'หมายเหตุ: การเปรียบเทียบดีลเลอร์ควรพิจารณาร่วมกับปริมาณงานและความซับซ้อนของงาน (แสดงสัดส่วนต่อปริมาณงานคงค้าง)' : 'Note: dealer comparisons should be read together with workload and case complexity; ratios are shown relative to WIP.', C.grey, 7.5);
  heading(lbl('Q', lang));
  table([{ h: lbl('technician', lang), w: 16, get: (r) => r.name }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('activeJobs', lang), w: 6, get: (r) => r.activeJobs, align: 'right' }, { h: lbl('pendingTasks', lang), w: 6, get: (r) => r.pendingTasks, align: 'right' }, { h: lbl('completedTasks', lang), w: 6, get: (r) => r.completedTasks, align: 'right' }, { h: lbl('rework', lang), w: 5, get: (r) => r.rework, align: 'right' }, { h: 'Skills', w: 18, get: (r) => r.skills.join(', ') }], s.technicians);
  heading(lbl('R', lang));
  barChart(lang === 'th' ? 'จำนวนงานตามสาเหตุล่าช้า (ณ สิ้นช่วง)' : 'Jobs by recorded delay category (at period end)', s.delayRootCause.map((c) => ({ label: lang === 'th' ? c.nameTh : c.nameEn, value: c.count, color: C.amber })));
  if (s.delayedWithoutReason.length) para(lang === 'th' ? `รถเกิน ${th.warning} วันที่ยังไม่บันทึกสาเหตุ: ${s.delayedWithoutReason.map((r) => r.jobNo).join(', ')}` : `Over ${th.warning} days without a recorded reason: ${s.delayedWithoutReason.map((r) => r.jobNo).join(', ')}`, C.red, 8.5);
  heading(lbl('S', lang));
  for (const sec of input.briefing.filter((b) => b.key === 'decisions' || b.key === 'overdue')) for (const it of sec.items) para(`• ${it.text}${it.refs.length ? `  [${it.refs.join(', ')}]` : ''}`, C.ink, 9);
  table([{ h: lbl('title', lang), w: 26, get: (r) => r.title }, { h: lbl('dealer', lang), w: 6, get: (r) => r.dealerCode }, { h: lbl('responsible', lang), w: 12, get: (r) => r.responsible }, { h: lbl('priority', lang), w: 6, get: (r) => r.priority }, { h: lbl('due', lang), w: 8, get: (r) => `${d(r.dueAt)}${r.overdue ? ' !' : ''}` }, { h: lbl('status', lang), w: 8, get: (r) => r.status }], s.actions);

  // Footer with page numbers
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - 30;
    doc.moveTo(40, y - 6).lineTo(doc.page.width - 40, y - 6).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.fillColor(C.grey).font('R').fontSize(7.5).text(`${input.organization} · ${input.footerNote}`, 40, y, { width: W - 120, lineBreak: false, ellipsis: true });
    doc.text(`${lbl('page', lang)} ${i + 1} ${lbl('of', lang)} ${range.count}`, doc.page.width - 160, y, { width: 120, align: 'right', lineBreak: false });
  }
  doc.end();
  return new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
}
