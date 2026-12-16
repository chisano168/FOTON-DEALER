import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileBarChart2, FileDown, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { bkkToday, fmtDateTime } from '../lib/format';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Loading, Modal, Notice, PageHeader, Pill, Select, Table, useToast } from '../components/ui';
import type { Period } from '../components/filters';

export const REPORT_TYPES: Record<string, [string, string]> = {
  DAILY: ['รายงานประจำวัน', 'Daily Management Report'],
  WEEKLY: ['รายงานประจำสัปดาห์', 'Weekly Report'],
  MONTHLY: ['รายงานประจำเดือน', 'Monthly Report'],
  DEALER_PERFORMANCE: ['ผลการดำเนินงานรายศูนย์', 'Dealer Performance'],
  AGING: ['อายุงานรถในศูนย์', 'Vehicle Aging'],
  PARTS: ['อะไหล่และ FOTON RO', 'Parts & FOTON RO'],
  REPEAT: ['งานซ่อมซ้ำ', 'Repeat Repair'],
  WARRANTY: ['การรับประกัน', 'Warranty'],
  FOLLOWUP: ['การติดตามลูกค้า', 'Customer Follow-up'],
  TECHNICIAN: ['ประสิทธิภาพช่าง', 'Technician Productivity'],
  CRITICAL: ['เคสวิกฤต', 'Critical Cases'],
};

interface GenForm { type: string; date: string; from: string; to: string; custom: boolean; format: 'PDF' | 'XLSX' | 'CSV'; language: 'th' | 'en'; dealerIds: string[] }

function ReportDialog({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: Partial<GenForm> }) {
  const { t, lang, pick } = useI18n();
  const { me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState<GenForm>({ type: 'DAILY', date: bkkToday(), from: bkkToday(), to: bkkToday(), custom: false, format: 'PDF', language: lang, dealerIds: [], ...initial });
  const multi = !!me?.isRegional && !me.activeDealerId && me.dealers.length > 1;
  const gen = useMutation({
    mutationFn: () => api.post('/reports', {
      type: f.type, format: f.format, language: f.language,
      ...(f.custom ? { from: f.from, to: f.to } : { date: f.date }),
      dealerIds: f.dealerIds.length ? f.dealerIds : 'ALL',
    }),
    onSuccess: (r: { id: string; status: string; error?: string }) => {
      void qc.invalidateQueries({ queryKey: ['reports'] });
      if (r.status === 'READY') {
        toast.ok(lang === 'th' ? 'สร้างรายงานเรียบร้อย กำลังดาวน์โหลด…' : 'Report ready — downloading…');
        window.location.href = `/api/v1/reports/${r.id}/download`;
        onClose();
      } else toast.error(r.error ?? 'Report failed');
    },
    onError: (e) => toast.error(e),
  });
  const th = lang === 'th';
  return (
    <Modal open={open} onClose={onClose} title={t('generateDailyReport')} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={gen.isPending} icon={<FileDown className="size-4" />} onClick={() => gen.mutate()}>{t('generate')}</Button></>}>
      <div className="space-y-4">
        <Field label={t('reportType')}>
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.entries(REPORT_TYPES).map(([k, v]) => <option key={k} value={k}>{v[th ? 0 : 1]}</option>)}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          {f.custom ? <>
            <Field label={t('from')}><Input type="date" value={f.from} max={bkkToday()} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
            <Field label={t('to')}><Input type="date" value={f.to} max={bkkToday()} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          </> : (
            <Field label={f.type === 'WEEKLY' ? (th ? 'วันสุดท้ายของสัปดาห์' : 'Week ending') : f.type === 'MONTHLY' ? (th ? 'เดือนของวันที่' : 'Month of date') : t('date')}>
              <Input type="date" value={f.date} max={bkkToday()} onChange={(e) => setF({ ...f, date: e.target.value })} />
            </Field>
          )}
          <div className="flex items-end pb-2"><Checkbox label={th ? 'กำหนดช่วงวันที่เอง' : 'Custom date range'} checked={f.custom} onChange={(v) => setF({ ...f, custom: v })} /></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('format')}>
            <div className="grid grid-cols-3 gap-1.5">
              {(['PDF', 'XLSX', 'CSV'] as const).map((x) => (
                <button key={x} type="button" onClick={() => setF({ ...f, format: x })}
                  className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 text-sm font-semibold ${f.format === x ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-2 hover:bg-surface-2'}`}>
                  {x === 'PDF' ? <FileText className="size-4" /> : x === 'XLSX' ? <FileSpreadsheet className="size-4" /> : <FileBarChart2 className="size-4" />}{x}
                </button>
              ))}
            </div>
          </Field>
          <Field label={t('language')}>
            <Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value as 'th' | 'en' })}><option value="th">ภาษาไทย</option><option value="en">English</option></Select>
          </Field>
        </div>
        {multi && (
          <Field label={t('dealer')} hint={th ? 'ไม่เลือก = ทุกศูนย์ที่คุณมีสิทธิ์' : 'None selected = all dealers you can access'}>
            <div className="grid max-h-40 gap-1.5 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
              {me!.dealers.map((d) => <Checkbox key={d.id} label={`${d.code} · ${pick(d.name, d.nameEn)}`} checked={f.dealerIds.includes(d.id)} onChange={(v) => setF({ ...f, dealerIds: v ? [...f.dealerIds, d.id] : f.dealerIds.filter((x) => x !== d.id) })} />)}
            </div>
          </Field>
        )}
        <Notice>{th ? 'รายงานย้อนหลังคำนวณจากประวัติสถานะ ณ วันที่นั้น ไม่ใช่สถานะปัจจุบัน ตัวเลขในรายงานตรงกับแดชบอร์ดสำหรับช่วงเวลาเดียวกัน' : 'Historical reports are computed from the status history as of that date, not current status. Figures match the dashboard for the same period.'}</Notice>
      </div>
    </Modal>
  );
}

export function GenerateReportButton({ period, dealerId }: { period?: Period; dealerId?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const single = period && period.from === period.to;
  return (
    <>
      <Button icon={<FileDown className="size-4" />} onClick={() => setOpen(true)}>{t('generateDailyReport')}</Button>
      {open && <ReportDialog open onClose={() => setOpen(false)} initial={period ? { ...(single ? { date: period.from } : { custom: true, from: period.from, to: period.to }), dealerIds: dealerId ? [dealerId] : [] } : undefined} />}
    </>
  );
}

export default function Reports() {
  const { t, lang } = useI18n();
  const { can, me } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['reports'], queryFn: () => api.get('/reports') });
  const regen = useMutation({ mutationFn: (id: string) => api.post(`/reports/${id}/regenerate`), onSuccess: () => { toast.ok(); void qc.invalidateQueries({ queryKey: ['reports'] }); }, onError: (e) => toast.error(e) });
  const th = lang === 'th';
  const dealerCode = (ids: string[]) => ids.map((id) => me?.dealers.find((d) => d.id === id)?.code ?? '…').join(', ');
  type R = { id: string; type: string; periodStart: string; periodEnd: string; dealerIds: string[]; language: string; format: string; status: string; fileSize: number | null; error: string | null; generatedAt: string; generatedByName?: string };
  return (
    <div>
      <PageHeader title={t('navReports')} icon={<FileText className="size-5" />} subtitle={th ? 'สร้างรายงาน PDF / Excel / CSV และดาวน์โหลดย้อนหลัง' : 'Generate PDF / Excel / CSV reports and download past ones'}
        actions={can('report.generate') && <GenerateReportButton />} />
      <Card title={t('reportHistory')} pad={false}>
        {q.isLoading ? <Loading /> : q.error ? <div className="p-4"><ErrorBox error={q.error} /></div> : (
          <Table<R> rows={q.data.items} rowKey={(r) => r.id} columns={[
            { key: 'type', header: t('reportType'), render: (r) => <span className="font-semibold">{REPORT_TYPES[r.type]?.[th ? 0 : 1] ?? r.type}</span> },
            { key: 'period', header: th ? 'ช่วงเวลา' : 'Period', render: (r) => <span className="tabular">{r.periodStart}{r.periodEnd !== r.periodStart && ` → ${r.periodEnd}`}</span> },
            { key: 'dealers', header: t('dealer'), render: (r) => <span className="text-xs">{r.dealerIds.length > 3 ? `${r.dealerIds.length} ${th ? 'ศูนย์' : 'dealers'}` : dealerCode(r.dealerIds)}</span> },
            { key: 'fmt', header: t('format'), render: (r) => <Badge>{r.format} · {r.language.toUpperCase()}</Badge> },
            { key: 'st', header: t('status'), render: (r) => r.status === 'READY' ? <Badge tone="ok">READY</Badge> : <span title={r.error ?? ''}><Pill value={r.status === 'FAILED' ? 'FAILED' : r.status} /></span> },
            { key: 'by', header: th ? 'สร้างโดย' : 'Generated by', render: (r) => <span className="text-xs">{r.generatedByName}<br /><span className="text-ink-2">{fmtDateTime(r.generatedAt, lang)}</span></span> },
            { key: 'a', header: '', align: 'right', render: (r) => (
              <div className="flex justify-end gap-1">
                {r.status === 'READY' && <a href={`/api/v1/reports/${r.id}/download`} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand/10 px-3 text-sm font-semibold text-brand hover:bg-brand/15"><Download className="size-4" />{t('download')}</a>}
                {can('report.generate') && <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} loading={regen.isPending && regen.variables === r.id} onClick={() => regen.mutate(r.id)} title={t('regenerate')} />}
              </div>
            ) },
          ]} />
        )}
      </Card>
      <p className="mt-3 text-xs text-ink-3">{th ? 'การสร้างใหม่ใช้ข้อมูลปัจจุบันสำหรับช่วงเวลาเดิม และเก็บไฟล์เดิมไว้ในประวัติ' : 'Regenerating recomputes the same period from current records; the original file stays in history.'}</p>
    </div>
  );
}
