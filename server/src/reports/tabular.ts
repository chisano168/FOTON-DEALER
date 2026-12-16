import ExcelJS from 'exceljs';
import type { ReportInput } from './pdf.js';
import { lbl, statusLabel, type Lang } from './labels.js';

type Sheet = { name: string; columns: { header: string; key: string; width: number; type?: 'date' | 'datetime' | 'number' }[]; rows: Record<string, unknown>[] };

/** Build the 12 standard worksheets from a report snapshot. */
export function buildSheets(input: ReportInput): Sheet[] {
  const { snapshot: s, lang } = input;
  const L = (k: string) => lbl(k, lang);
  const wipCols = [
    { header: L('jobNo'), key: 'jobNo', width: 18 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: 'VIN', key: 'vin', width: 20 },
    { header: 'Registration', key: 'registration', width: 14 }, { header: L('model'), key: 'model', width: 22 }, { header: L('customer'), key: 'customer', width: 24 },
    { header: L('received'), key: 'receivedAt', width: 18, type: 'datetime' as const }, { header: L('days'), key: 'agingDays', width: 8, type: 'number' as const },
    { header: L('status'), key: 'statusLabel', width: 18 }, { header: 'Priority', key: 'priority', width: 10 }, { header: 'Vehicle down', key: 'vehicleDown', width: 12 },
    { header: L('delay'), key: 'delays', width: 24 }, { header: 'Delay details', key: 'delayDetails', width: 36 }, { header: L('responsible'), key: 'responsible', width: 18 },
    { header: L('nextAction'), key: 'nextAction', width: 30 }, { header: 'Next action due', key: 'nextActionDueAt', width: 14, type: 'date' as const },
    { header: 'Expected completion', key: 'expectedCompletion', width: 16, type: 'date' as const }, { header: L('ro'), key: 'ros', width: 20 },
    { header: 'Parts outstanding', key: 'parts', width: 30 }, { header: 'Customer impact', key: 'customerImpact', width: 24 }, { header: 'Last update', key: 'lastUpdate', width: 18, type: 'datetime' as const },
  ];
  const wipRow = (r: (typeof s.wip)[number]) => ({ ...r, statusLabel: statusLabel(r.status, lang), delays: r.delayCategories.join(', '), ros: r.roNumbers.join(', '), parts: r.partsOutstanding.join(', '), vehicleDown: r.vehicleDown ? 'YES' : '' });

  const k = s.kpis as Record<string, unknown>;
  const summaryRows = [
    { item: L('period'), value: `${s.period.from} – ${s.period.to}` },
    { item: L('asOf'), value: s.period.asOf },
    { item: L('scope'), value: input.scopeLabel },
    ...Object.entries(k).map(([key, value]) => ({ item: lbl(key, lang), value })),
    ...input.briefing.flatMap((sec) => sec.items.map((it) => ({ item: sec.title, value: it.text + (it.refs.length ? `  [Ref: ${it.refs.join(', ')}]` : '') }))),
    ...s.notes.map((n) => ({ item: L('notes'), value: n })),
  ];

  return [
    { name: '1 Executive Summary', columns: [{ header: 'Item', key: 'item', width: 34 }, { header: 'Value', key: 'value', width: 120 }], rows: summaryRows },
    {
      name: '2 Dealer Performance',
      columns: [
        { header: 'Code', key: 'code', width: 10 }, { header: L('dealer'), key: 'name', width: 28 }, { header: L('intake'), key: 'intake', width: 9, type: 'number' }, { header: L('completedJobs'), key: 'completed', width: 11, type: 'number' },
        { header: L('delivered'), key: 'delivered', width: 10, type: 'number' }, { header: L('wip'), key: 'wip', width: 8, type: 'number' }, { header: '≥7d', key: 'over7', width: 7, type: 'number' },
        { header: '≥14d', key: 'over14', width: 7, type: 'number' }, { header: '≥30d', key: 'over30', width: 7, type: 'number' }, { header: 'Avg aging open', key: 'avgAgingOpen', width: 12, type: 'number' },
        { header: L('avgTurnaroundDays'), key: 'avgTurnaroundDays', width: 14, type: 'number' }, { header: L('partsWaiting'), key: 'partsWaiting', width: 10, type: 'number' },
        { header: L('critical'), key: 'critical', width: 9, type: 'number' }, { header: L('repeatRepairs'), key: 'repeat', width: 10, type: 'number' }, { header: L('warrantyPending'), key: 'warrantyPending', width: 10, type: 'number' },
        { header: 'Follow-ups due', key: 'followUpDue', width: 10, type: 'number' }, { header: L('followUpCompletion'), key: 'followUpCompletion', width: 12, type: 'number' }, { header: L('satisfaction'), key: 'satisfaction', width: 11, type: 'number' },
        { header: 'Delayed w/o reason', key: 'delayedWithoutReason', width: 12, type: 'number' },
      ],
      rows: s.dealerPerformance,
    },
    {
      name: '3 Daily Job Intake',
      columns: [{ header: L('jobNo'), key: 'jobNo', width: 18 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: L('received'), key: 'receivedAt', width: 18, type: 'datetime' }, { header: 'VIN', key: 'vin', width: 20 }, { header: 'Registration', key: 'registration', width: 14 }, { header: L('model'), key: 'model', width: 22 }, { header: L('customer'), key: 'customer', width: 24 }, { header: L('complaint'), key: 'complaint', width: 50 }, { header: 'Priority', key: 'priority', width: 10 }],
      rows: s.intake,
    },
    {
      name: '4 Job Completion',
      columns: [{ header: 'Type', key: 'kind', width: 12 }, { header: L('jobNo'), key: 'jobNo', width: 18 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: 'Registration', key: 'registration', width: 14 }, { header: L('model'), key: 'model', width: 22 }, { header: L('received'), key: 'receivedAt', width: 18, type: 'datetime' }, { header: 'Completed / delivered', key: 'at', width: 20, type: 'datetime' }, { header: L('tat'), key: 'turnaroundDays', width: 8, type: 'number' }],
      rows: [...s.completed.map((r) => ({ ...r, kind: 'COMPLETED', at: r.completedAt })), ...s.deliveredRows.map((r) => ({ ...r, kind: 'DELIVERED', at: r.deliveredAt }))],
    },
    { name: '5 Work in Progress', columns: wipCols, rows: s.wip.map(wipRow) },
    { name: '6 Vehicle Aging', columns: [{ header: 'Band', key: 'band', width: 12 }, ...wipCols], rows: s.wip.filter((r) => r.agingDays >= s.thresholds.warning).map(wipRow) },
    { name: '7 Critical Cases', columns: wipCols, rows: s.critical.map(wipRow) },
    {
      name: '8 Parts & FOTON RO',
      columns: [{ header: 'FOTON RO', key: 'roNumber', width: 16 }, { header: L('jobNo'), key: 'jobNo', width: 18 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: 'VIN', key: 'vin', width: 20 }, { header: 'Registration', key: 'registration', width: 14 }, { header: L('model'), key: 'model', width: 20 }, { header: 'RO submitted', key: 'submittedAt', width: 14, type: 'date' }, { header: L('part'), key: 'partNumber', width: 16 }, { header: 'Description', key: 'description', width: 28 }, { header: 'Ordered', key: 'ordered', width: 9, type: 'number' }, { header: 'Received', key: 'received', width: 9, type: 'number' }, { header: 'Outstanding', key: 'outstanding', width: 11, type: 'number' }, { header: L('expected'), key: 'expectedArrivalAt', width: 14, type: 'date' }, { header: 'Overdue', key: 'overdueTxt', width: 9 }, { header: 'RO status (current)', key: 'roStatus', width: 18 }, { header: 'Vehicle aging', key: 'agingDays', width: 10, type: 'number' }],
      rows: s.partsLines.map((r) => ({ ...r, overdueTxt: r.overdue ? 'YES' : '' })),
    },
    { name: '9 Warranty', columns: [{ header: L('claimNo'), key: 'claimNo', width: 16 }, { header: L('jobNo'), key: 'jobNo', width: 18 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: L('status'), key: 'status', width: 20 }, { header: 'Claim date', key: 'claimDate', width: 14, type: 'date' }, { header: 'Days pending', key: 'days', width: 12, type: 'number' }, { header: 'Failed component', key: 'failedComponent', width: 26 }], rows: s.warranty },
    { name: '10 Follow-up', columns: [{ header: L('jobNo'), key: 'jobNo', width: 18 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: L('customer'), key: 'customer', width: 26 }, { header: 'Day', key: 'dayOffset', width: 6, type: 'number' }, { header: L('scheduled'), key: 'scheduled', width: 14 }], rows: s.followUps.overdue },
    { name: '11 Repeat Repair', columns: [{ header: L('jobNo'), key: 'jobNo', width: 18 }, { header: 'Previous job id', key: 'previousJobId', width: 38 }, { header: 'Status at period end', key: 'statusAtEnd', width: 18 }, { header: 'Score', key: 'score', width: 8, type: 'number' }, { header: 'Match reasons', key: 'reasonsTxt', width: 60 }], rows: s.repeats.map((r) => ({ ...r, reasonsTxt: (r.reasons as string[]).join(', ') })) },
    { name: '12 Management Actions', columns: [{ header: L('title'), key: 'title', width: 40 }, { header: L('dealer'), key: 'dealerCode', width: 10 }, { header: L('responsible'), key: 'responsible', width: 20 }, { header: L('priority'), key: 'priority', width: 10 }, { header: L('due'), key: 'dueAt', width: 14, type: 'date' }, { header: L('status'), key: 'status', width: 14 }, { header: 'Overdue', key: 'overdueTxt', width: 9 }], rows: s.actions.map((a) => ({ ...a, overdueTxt: a.overdue ? 'YES' : '' })) },
  ];
}

const BKK = 7 * 3600 * 1000;
/** Excel has no timezone: write Bangkok wall-clock time. */
const toExcelDate = (v: unknown) => (v instanceof Date ? new Date(v.getTime() + BKK) : v);

export async function renderXlsx(input: ReportInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SENTINEL Aftersales Command';
  wb.created = new Date();
  for (const sh of buildSheets(input)) {
    const ws = wb.addWorksheet(sh.name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = sh.columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
    for (const r of sh.rows) {
      const row: Record<string, unknown> = {};
      for (const c of sh.columns) {
        let v = (r as Record<string, unknown>)[c.key];
        if (Array.isArray(v)) v = v.join(', ');
        row[c.key] = toExcelDate(v ?? null);
      }
      ws.addRow(row);
    }
    sh.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      if (c.type === 'date') col.numFmt = 'yyyy-mm-dd';
      if (c.type === 'datetime') col.numFmt = 'yyyy-mm-dd hh:mm';
      col.alignment = { vertical: 'top', wrapText: (c.width ?? 10) >= 24 };
    });
    const header = ws.getRow(1);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1C1F24' } };
    header.alignment = { vertical: 'middle' };
    header.height = 20;
    if (sh.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sh.columns.length } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? new Date(v.getTime() + BKK).toISOString().slice(0, 16).replace('T', ' ') : Array.isArray(v) ? v.join('; ') : String(v);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV: the primary structured dataset (work in progress / aging), UTF-8 with BOM for Excel Thai support. */
export function renderCsv(input: ReportInput, sheetIndex = 4): Buffer {
  const sh = buildSheets(input)[sheetIndex];
  const lines = [sh.columns.map((c) => csvCell(c.key)).join(',')];
  for (const r of sh.rows) lines.push(sh.columns.map((c) => csvCell((r as Record<string, unknown>)[c.key])).join(','));
  return Buffer.from('﻿' + lines.join('\r\n'), 'utf8');
}

export type { Lang };
