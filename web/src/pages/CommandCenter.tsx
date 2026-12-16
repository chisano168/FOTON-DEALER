import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  AlertOctagon, Boxes, Car, CheckCircle2, ClipboardPlus, Clock3, FileDown, GripVertical, Hourglass, LayoutGrid, Maximize2, Minimize2,
  Plus, RefreshCw, Sparkles, Trash2, Truck, Wrench, XCircle, Factory, PhoneCall, Repeat2, ShieldCheck, ListChecks, Gauge,
} from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n, STATUS, LABELS } from '../lib/i18n';
import { BAND_LABEL, fmtDate, fmtDateTime, num, relTime, type Band } from '../lib/format';
import { AgingBadge, Badge, Button, Card, Empty, ErrorBox, Kpi, Modal, Skeleton, StatusBadge, Table, useToast, type Column } from '../components/ui';
import { AGING_RAMP, Columns, RankedBars } from '../components/charts';
import { DealerFilter, PeriodFilter, todayPeriod, type Period } from '../components/filters';
import { GenerateReportButton } from './Reports';

/* ───────── Snapshot types (mirrors server computeSnapshot) ───────── */
export interface WipRow {
  jobId: string; jobNo: string; dealerId: string; dealerCode: string; dealerName: string; vin: string; registration: string | null; model: string | null; modelSource: string;
  powertrain: string; customer: string | null; receivedAt: string; agingDays: number; band: Band; status: string; priority: string; vehicleDown: boolean; complaint: string;
  delayCategories: string[]; delayDetails: string; responsible: string | null; nextAction: string | null; nextActionDueAt: string | null; expectedCompletion: string | null;
  lastUpdate: string; partsWaiting: boolean; roNumbers: string[]; partsOutstanding: string[]; factorySupport: string;
}
type Kpis = Record<string, number | null>;
export interface Snapshot {
  period: { from: string; to: string; asOf: string; isCurrent: boolean; generatedAt: string };
  thresholds: { monitor: number; warning: number; escalation: number; critical: number };
  dealers: { id: string; code: string; name: string; themeColor: string }[];
  kpis: Kpis; previousKpis: Kpis | null; notes: string[];
  wip: WipRow[]; critical: WipRow[]; partsWaiting: WipRow[]; delayedWithoutReason: WipRow[];
  partsLines: { dealerCode: string; jobId: string; jobNo: string; registration: string | null; model: string | null; roNumber: string; roStatus: string; partNumber: string; description: string | null; ordered: number; received: number; outstanding: number; overdue: boolean; agingDays: number; expectedArrivalAt: string | null }[];
  delayRootCause: { code: string; nameTh: string; nameEn: string; count: number; byDealer: Record<string, number> }[];
  statusDistribution: Record<string, number>;
  intake: { jobId: string; jobNo: string; dealerCode: string; receivedAt: string; registration: string | null; model: string | null; customer: string | null; complaint: string; vehicleDown: boolean }[];
  deliveredRows: { jobId: string; jobNo: string; dealerCode: string; deliveredAt: string; turnaroundDays: number; registration: string | null; model: string | null; customer: string | null }[];
  technicians: { id: string; name: string; dealerCode: string; activeJobs: number; activeTasks: number; pendingTasks: number; completedTasks: number; rework: number; capacityHours: number | null }[];
  dealerPerformance: { dealerId: string; code: string; name: string; color: string; intake: number; completed: number; delivered: number; wip: number; over7: number; over14: number; over30: number; avgAgingOpen: number | null; avgTurnaroundDays: number | null; partsWaiting: number; critical: number; repeat: number; warrantyPending: number; followUpDue: number; followUpCompletion: number | null; satisfaction: number | null; delayedWithoutReason: number; ev: number }[];
  models: { key: string; name: string; intake: number; delivered: number; wip: number; over7: number }[];
  timeline: { at: string; jobId: string; jobNo: string; dealerCode: string; event: string; from: string | null; vehicle: string | null; model: string | null }[];
  followUps: { due: number; done: number; overdue: unknown[]; satisfaction: number | null; unresolved: number };
}

export function useSnapshot(period: Period, dealerId: string) {
  return useQuery<Snapshot>({
    queryKey: ['snapshot', period.from, period.to, dealerId],
    queryFn: () => api.get(`/analytics/snapshot${qs({ from: period.from, to: period.to, dealerId })}`),
    refetchInterval: period.to === period.from && period.preset === 'today' ? 120_000 : false,
  });
}

/* ───────── Drill-down ───────── */
type Drill = { title: string; rows: WipRow[] } | null;

export function WipTable({ rows, showDealer, dense }: { rows: WipRow[]; showDealer?: boolean; dense?: boolean }) {
  const { t, L, lang } = useI18n();
  const nav = useNavigate();
  const cols: Column<WipRow>[] = [
    { key: 'job', header: t('jobNo'), render: (r) => <span className="whitespace-nowrap font-semibold text-brand">{r.jobNo}</span> },
    ...(showDealer ? [{ key: 'dealer', header: t('dealer'), render: (r: WipRow) => <Badge>{r.dealerCode}</Badge> }] : []),
    { key: 'veh', header: t('registration'), render: (r) => <div><p className="font-medium">{r.registration ?? r.vin}</p><p className="text-xs text-ink-2">{r.model ?? '—'}</p></div> },
    { key: 'aging', header: t('aging'), render: (r) => <AgingBadge days={r.agingDays} compact /> },
    { key: 'status', header: t('status'), render: (r) => <div className="flex flex-wrap items-center gap-1"><StatusBadge status={r.status} />{r.vehicleDown && <Badge tone="crit" icon={<AlertOctagon className="size-3" />}>{t('vehicleDown')}</Badge>}</div> },
    { key: 'delay', header: t('delays'), render: (r) => r.delayCategories.length ? <span className="text-xs">{r.delayDetails || r.delayCategories.join(', ')}</span> : <span className="text-xs font-semibold text-crit">{lang === 'th' ? 'ยังไม่ระบุเหตุ' : 'No reason recorded'}</span> },
    { key: 'next', header: t('nextAction'), render: (r) => <div className="text-xs"><p>{r.nextAction ?? '—'}</p>{r.responsible && <p className="text-ink-2">{r.responsible}</p>}</div> },
    { key: 'ro', header: 'FOTON RO', render: (r) => <span className="text-xs">{r.roNumbers.join(', ') || '—'}</span> },
    { key: 'upd', header: t('lastUpdate'), render: (r) => <span className="text-xs text-ink-2">{relTime(r.lastUpdate, lang)}</span> },
  ];
  void L;
  return <Table columns={cols} rows={rows} rowKey={(r) => r.jobId} onRowClick={(r) => nav(`/jobs/${r.jobId}`)} dense={dense} />;
}

/* ───────── Widgets ───────── */
type Size = 'sm' | 'md' | 'lg' | 'xl';
interface Widget { id: string; type: string; size: Size }
interface Ctx { s: Snapshot; drill: (title: string, rows: WipRow[]) => void; multi: boolean }

const SPAN: Record<Size, string> = { sm: 'xl:col-span-3 lg:col-span-6', md: 'xl:col-span-6 lg:col-span-6', lg: 'xl:col-span-8 lg:col-span-12', xl: 'col-span-12' };

function delta(s: Snapshot, k: string) {
  const a = s.kpis[k], b = s.previousKpis?.[k];
  return typeof a === 'number' && typeof b === 'number' ? a - b : null;
}

const WIDGETS: Record<string, { title: [string, string]; icon: ReactNode; size: Size; regional?: boolean; render: (c: Ctx) => ReactNode }> = {
  aging: {
    title: ['การกระจายอายุงานรถในศูนย์', 'Vehicle aging distribution'], icon: <Hourglass className="size-4" />, size: 'md',
    render: ({ s, drill }) => {
      const bands: Band[] = ['NORMAL', 'MONITOR', 'WARNING', 'ESCALATION', 'CRITICAL'];
      const th = s.thresholds;
      const range: Record<Band, string> = { NORMAL: `0–${th.monitor - 1}`, MONITOR: `${th.monitor}–${th.warning - 1}`, WARNING: `${th.warning}–${th.escalation - 1}`, ESCALATION: `${th.escalation}–${th.critical - 1}`, CRITICAL: `${th.critical}+` };
      return <AgingChart s={s} bands={bands} range={range} drill={drill} />;
    },
  },
  critical: {
    title: ['เคสวิกฤต (รถจอดเสีย / เกินกำหนด)', 'Critical cases'], icon: <AlertOctagon className="size-4" />, size: 'xl',
    render: ({ s, multi }) => s.critical.length ? <WipTable rows={s.critical.slice(0, 12)} showDealer={multi} dense /> : <AllClear />,
  },
  dealers: {
    title: ['ผลการดำเนินงานรายศูนย์', 'Dealer performance'], icon: <Truck className="size-4" />, size: 'xl', regional: true,
    render: ({ s }) => <DealerTable s={s} />,
  },
  delays: {
    title: ['สาเหตุความล่าช้า', 'Delay root causes'], icon: <Clock3 className="size-4" />, size: 'md',
    render: ({ s, drill }) => <DelayBars s={s} drill={drill} />,
  },
  status: {
    title: ['งานตามสถานะ', 'Jobs by status'], icon: <LayoutGrid className="size-4" />, size: 'md',
    render: ({ s, drill }) => <StatusBars s={s} drill={drill} />,
  },
  parts: {
    title: ['อะไหล่ค้างรับ (FOTON RO)', 'Outstanding parts (FOTON RO)'], icon: <Boxes className="size-4" />, size: 'lg',
    render: ({ s }) => <PartsTable s={s} />,
  },
  technicians: {
    title: ['ภาระงานช่าง', 'Technician workload'], icon: <Wrench className="size-4" />, size: 'md',
    render: ({ s }) => <TechBars s={s} />,
  },
  timeline: {
    title: ['ความเคลื่อนไหวล่าสุด', 'Activity timeline'], icon: <RefreshCw className="size-4" />, size: 'sm',
    render: ({ s }) => <Timeline s={s} />,
  },
  intake: {
    title: ['รับรถใหม่ในช่วงนี้', 'Vehicles received in period'], icon: <ClipboardPlus className="size-4" />, size: 'md',
    render: ({ s }) => <IntakeList s={s} />,
  },
  delivered: {
    title: ['ส่งมอบรถในช่วงนี้', 'Vehicles delivered in period'], icon: <CheckCircle2 className="size-4" />, size: 'md',
    render: ({ s }) => <DeliveredList s={s} />,
  },
  models: {
    title: ['งานในศูนย์ตามรุ่นรถ', 'Workshop load by model'], icon: <Car className="size-4" />, size: 'md',
    render: ({ s }) => <RankedBars data={s.models.filter((m) => m.wip > 0).sort((a, b) => b.wip - a.wip).slice(0, 10).map((m) => ({ key: m.key, label: m.name, value: m.wip, color: m.key === 'CUSTOM' ? 'var(--series-2)' : undefined, hint: `>7d: ${m.over7}` }))} />,
  },
  noReason: {
    title: ['ล่าช้าแต่ยังไม่ระบุเหตุผล', 'Delayed without a recorded reason'], icon: <XCircle className="size-4" />, size: 'lg',
    render: ({ s, multi }) => s.delayedWithoutReason.length ? <WipTable rows={s.delayedWithoutReason} showDealer={multi} dense /> : <AllClear />,
  },
};
const DEFAULT_LAYOUT: Widget[] = ['critical', 'aging', 'delays', 'dealers', 'parts', 'timeline', 'status', 'technicians', 'intake', 'delivered', 'models', 'noReason']
  .map((type) => ({ id: type, type, size: WIDGETS[type].size }));

function AgingChart({ s, bands, range, drill }: { s: Snapshot; bands: Band[]; range: Record<Band, string>; drill: Ctx['drill'] }) {
  const { lang } = useI18n();
  const i = lang === 'th' ? 0 : 1;
  const data = bands.map((b, idx) => ({ key: b, label: `${BAND_LABEL[b][i]} (${range[b]})`, value: s.wip.filter((w) => w.band === b).length, color: AGING_RAMP[idx] }));
  return <Columns data={data} onSelect={(d) => drill(d.label, s.wip.filter((w) => w.band === d.key))} />;
}
function DelayBars({ s, drill }: { s: Snapshot; drill: Ctx['drill'] }) {
  const { pick } = useI18n();
  return <RankedBars data={s.delayRootCause.filter((d) => d.count > 0).map((d) => ({ key: d.code, label: pick(d.nameTh, d.nameEn), value: d.count }))} onSelect={(d) => drill(d.label, s.wip.filter((w) => w.delayCategories.includes(d.key)))} />;
}
function StatusBars({ s, drill }: { s: Snapshot; drill: Ctx['drill'] }) {
  const { L } = useI18n();
  const data = Object.entries(s.statusDistribution).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, label: L(STATUS, k), value: v }));
  return <RankedBars data={data} onSelect={(d) => drill(d.label, s.wip.filter((w) => w.status === d.key))} />;
}
function TechBars({ s }: { s: Snapshot }) {
  const data = [...s.technicians].sort((a, b) => b.activeTasks + b.pendingTasks - (a.activeTasks + a.pendingTasks)).slice(0, 10)
    .map((x) => ({ key: x.id, label: `${x.name} · ${x.dealerCode}`, value: x.activeTasks + x.pendingTasks, hint: `jobs ${x.activeJobs}` }));
  return <RankedBars data={data} />;
}
function DealerTable({ s }: { s: Snapshot }) {
  const { lang } = useI18n();
  const { switchDealer } = useAuth();
  const th = lang === 'th';
  const rows = [...s.dealerPerformance].sort((a, b) => b.over14 - a.over14 || b.wip - a.wip);
  const cols: Column<Snapshot['dealerPerformance'][number]>[] = [
    { key: 'd', header: th ? 'ศูนย์' : 'Dealer', render: (r) => <div className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: r.color }} /><div><p className="font-semibold">{r.code}</p><p className="max-w-[200px] truncate text-xs text-ink-2">{r.name}</p></div></div> },
    { key: 'wip', header: th ? 'ในศูนย์' : 'In workshop', align: 'right', render: (r) => r.wip },
    { key: 'in', header: th ? 'รับใหม่' : 'New', align: 'right', render: (r) => r.intake },
    { key: 'dl', header: th ? 'ส่งมอบ' : 'Delivered', align: 'right', render: (r) => r.delivered },
    { key: '7', header: '>7d', align: 'right', render: (r) => <span className={clsx(r.over7 > 0 && 'font-semibold text-warn')}>{r.over7}</span> },
    { key: '14', header: '>14d', align: 'right', render: (r) => <span className={clsx(r.over14 > 0 && 'font-semibold text-serious')}>{r.over14}</span> },
    { key: '30', header: '>30d', align: 'right', render: (r) => <span className={clsx(r.over30 > 0 && 'font-bold text-crit')}>{r.over30}</span> },
    { key: 'crit', header: th ? 'วิกฤต' : 'Critical', align: 'right', render: (r) => r.critical },
    { key: 'parts', header: th ? 'รออะไหล่' : 'Parts wait', align: 'right', render: (r) => r.partsWaiting },
    { key: 'nr', header: th ? 'ไม่ระบุเหตุ' : 'No reason', align: 'right', render: (r) => <span className={clsx(r.delayedWithoutReason > 0 && 'font-semibold text-crit')}>{r.delayedWithoutReason}</span> },
    { key: 'avg', header: th ? 'อายุเฉลี่ย' : 'Avg age', align: 'right', render: (r) => num(r.avgAgingOpen, 1) },
    { key: 'tat', header: 'TAT', align: 'right', render: (r) => num(r.avgTurnaroundDays, 1) },
    { key: 'fu', header: th ? 'ติดตาม %' : 'Follow-up %', align: 'right', render: (r) => (r.followUpCompletion === null ? '—' : `${Math.round(r.followUpCompletion * 100)}%`) },
  ];
  return <Table columns={cols} rows={rows} rowKey={(r) => r.dealerId} onRowClick={(r) => void switchDealer(r.dealerId)} dense />;
}
function PartsTable({ s }: { s: Snapshot }) {
  const { t, L } = useI18n();
  const nav = useNavigate();
  const rows = [...s.partsLines].sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.agingDays - a.agingDays).slice(0, 15);
  return <Table dense rows={rows} rowKey={(r) => `${r.roNumber}-${r.partNumber}-${r.jobId}`} onRowClick={(r) => nav(`/jobs/${r.jobId}`)} columns={[
    { key: 'ro', header: t('roNumber'), render: (r) => <span className="font-semibold">{r.roNumber}</span> },
    { key: 'job', header: t('jobNo'), render: (r) => <span className="text-xs">{r.jobNo}<br /><span className="text-ink-2">{r.registration}</span></span> },
    { key: 'p', header: t('partNumber'), render: (r) => <span className="text-xs">{r.partNumber}<br /><span className="text-ink-2">{r.description}</span></span> },
    { key: 'o', header: t('outstanding'), align: 'right', render: (r) => <span className="font-semibold">{r.outstanding}/{r.ordered}</span> },
    { key: 'st', header: t('status'), render: (r) => <div className="flex gap-1"><Badge tone={r.roStatus === 'PARTIALLY_RECEIVED' ? 'warn' : 'info'}>{L(LABELS, r.roStatus)}</Badge>{r.overdue && <Badge tone="crit">overdue</Badge>}</div> },
    { key: 'a', header: t('aging'), render: (r) => <AgingBadge days={r.agingDays} compact /> },
  ]} />;
}
function Timeline({ s }: { s: Snapshot }) {
  const { L, lang } = useI18n();
  const items = s.timeline.slice(0, 14);
  if (!items.length) return <Empty />;
  return (
    <ol className="relative space-y-3 border-l border-line pl-4">
      {items.map((e, i) => (
        <li key={i} className="relative">
          <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-surface bg-brand" />
          <Link to={`/jobs/${e.jobId}`} className="block rounded-md hover:bg-surface-2">
            <p className="text-xs text-ink-3">{fmtDateTime(e.at, lang)} · {e.dealerCode}</p>
            <p className="text-sm text-ink"><span className="font-semibold">{e.jobNo}</span> → {L(STATUS, e.event)}</p>
            <p className="text-xs text-ink-2">{e.vehicle} {e.model ? `· ${e.model}` : ''}</p>
          </Link>
        </li>
      ))}
    </ol>
  );
}
function IntakeList({ s }: { s: Snapshot }) {
  const { lang } = useI18n();
  const nav = useNavigate();
  return <Table dense rows={s.intake} rowKey={(r) => r.jobId} onRowClick={(r) => nav(`/jobs/${r.jobId}`)} columns={[
    { key: 'j', header: 'Job', render: (r) => <span className="font-semibold">{r.jobNo}</span> },
    { key: 'v', header: lang === 'th' ? 'รถ' : 'Vehicle', render: (r) => <span className="text-xs">{r.registration}<br /><span className="text-ink-2">{r.model}</span></span> },
    { key: 'c', header: lang === 'th' ? 'อาการ' : 'Complaint', render: (r) => <span className="line-clamp-2 text-xs">{r.complaint}</span> },
    { key: 'd', header: lang === 'th' ? 'รับเมื่อ' : 'Received', render: (r) => <span className="text-xs">{fmtDateTime(r.receivedAt, lang)}</span> },
  ]} />;
}
function DeliveredList({ s }: { s: Snapshot }) {
  const { lang } = useI18n();
  const nav = useNavigate();
  return <Table dense rows={s.deliveredRows} rowKey={(r) => r.jobId} onRowClick={(r) => nav(`/jobs/${r.jobId}`)} columns={[
    { key: 'j', header: 'Job', render: (r) => <span className="font-semibold">{r.jobNo}</span> },
    { key: 'v', header: lang === 'th' ? 'รถ' : 'Vehicle', render: (r) => <span className="text-xs">{r.registration}<br /><span className="text-ink-2">{r.model}</span></span> },
    { key: 't', header: 'TAT', align: 'right', render: (r) => `${num(r.turnaroundDays, 1)} ${lang === 'th' ? 'วัน' : 'd'}` },
    { key: 'd', header: lang === 'th' ? 'ส่งมอบ' : 'Delivered', render: (r) => <span className="text-xs">{fmtDateTime(r.deliveredAt, lang)}</span> },
  ]} />;
}

function AllClear() {
  const { lang } = useI18n();
  return <Empty icon={<CheckCircle2 className="size-6 text-ok" />} title={lang === 'th' ? 'ไม่มีรายการในขณะนี้' : 'Nothing here right now'} />;
}

/* ───────── Layout persistence ───────── */
function useLayout() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();
  const layouts = useQuery({ queryKey: ['layouts'], queryFn: () => api.get('/analytics/layouts') });
  const saved = (layouts.data?.items ?? []).find((l: { isDefault: boolean }) => l.isDefault) ?? layouts.data?.items?.[0];
  const [widgets, setWidgets] = useState<Widget[]>(DEFAULT_LAYOUT);
  useEffect(() => {
    if (saved?.widgets?.length) setWidgets((saved.widgets as Widget[]).filter((w) => WIDGETS[w.type]));
  }, [saved?.id, saved?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: (w: Widget[]) => saved ? api.put(`/analytics/layouts/${saved.id}`, { widgets: w, isDefault: true }) : api.post('/analytics/layouts', { name: 'My dashboard', widgets: w, isDefault: true }),
    onSuccess: () => { toast.ok(t('layoutSaved')); void qc.invalidateQueries({ queryKey: ['layouts'] }); },
    onError: (e) => toast.error(e),
  });
  return { widgets, setWidgets, save, canCustomize: can('dashboard.customize') };
}

/* ───────── Page ───────── */
export default function CommandCenter() {
  const { t, lang } = useI18n();
  const { me, can, activeDealer } = useAuth();
  const nav = useNavigate();
  const [period, setPeriod] = useState<Period>(todayPeriod);
  const [dealerId, setDealerId] = useState('');
  const snap = useSnapshot(period, dealerId);
  const [drill, setDrill] = useState<Drill>(null);
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const L = useLayout();
  const th = lang === 'th';
  const multi = !!me?.isRegional && !me.activeDealerId && !dealerId;

  const s = snap.data;
  const visible = useMemo(() => L.widgets.filter((w) => WIDGETS[w.type] && (!WIDGETS[w.type].regional || multi)), [L.widgets, multi]);
  const doDrill = (title: string, rows: WipRow[]) => setDrill({ title, rows });

  const move = (from: string, to: string) => {
    if (from === to) return;
    const arr = [...L.widgets];
    const a = arr.findIndex((w) => w.id === from), b = arr.findIndex((w) => w.id === to);
    const [x] = arr.splice(a, 1); arr.splice(b, 0, x);
    L.setWidgets(arr);
  };
  const cycleSize = (id: string) => L.setWidgets(L.widgets.map((w) => w.id === id ? { ...w, size: (['sm', 'md', 'lg', 'xl'] as Size[])[(['sm', 'md', 'lg', 'xl'].indexOf(w.size) + 1) % 4] } : w));
  const remove = (id: string) => L.setWidgets(L.widgets.filter((w) => w.id !== id));
  const missing = Object.keys(WIDGETS).filter((k) => !L.widgets.some((w) => w.type === k) && (!WIDGETS[k].regional || multi));

  const title = me?.isRegional && !activeDealer ? t('navCommand') : (th ? 'ภาพรวมศูนย์บริการ' : 'Dealer Overview');
  const k = s?.kpis ?? {};
  const kpis: { key: string; label: string; icon: ReactNode; tone?: 'crit' | 'warn' | 'serious' | 'ok'; down?: boolean; rows?: (s: Snapshot) => WipRow[]; to?: string }[] = [
    { key: 'totalInWorkshop', label: th ? 'รถในศูนย์ทั้งหมด' : 'Vehicles in workshop', icon: <Car className="size-5" />, down: true, rows: (x) => x.wip },
    { key: 'newJobs', label: th ? 'รับรถใหม่' : 'New jobs', icon: <ClipboardPlus className="size-5" /> },
    { key: 'delivered', label: th ? 'ส่งมอบแล้ว' : 'Delivered', icon: <CheckCircle2 className="size-5" />, tone: 'ok' },
    { key: 'over7', label: th ? 'เกิน 7 วัน' : 'Over 7 days', icon: <Hourglass className="size-5" />, tone: 'warn', down: true, rows: (x) => x.wip.filter((w) => w.agingDays >= x.thresholds.warning) },
    { key: 'over14', label: th ? 'เกิน 14 วัน' : 'Over 14 days', icon: <Hourglass className="size-5" />, tone: 'serious', down: true, rows: (x) => x.wip.filter((w) => w.agingDays >= x.thresholds.escalation) },
    { key: 'over30', label: th ? 'เกิน 30 วัน' : 'Over 30 days', icon: <AlertOctagon className="size-5" />, tone: 'crit', down: true, rows: (x) => x.wip.filter((w) => w.agingDays >= x.thresholds.critical) },
    { key: 'vehicleDown', label: th ? 'รถจอดเสีย' : 'Vehicle down', icon: <AlertOctagon className="size-5" />, tone: 'crit', down: true, rows: (x) => x.wip.filter((w) => w.vehicleDown) },
    { key: 'partsWaiting', label: th ? 'รออะไหล่' : 'Waiting parts', icon: <Boxes className="size-5" />, tone: 'warn', down: true, rows: (x) => x.partsWaiting },
    { key: 'delayedWithoutReason', label: th ? 'ล่าช้าไม่ระบุเหตุ' : 'Delayed, no reason', icon: <XCircle className="size-5" />, tone: 'crit', down: true, rows: (x) => x.delayedWithoutReason },
    { key: 'factorySupportPending', label: th ? 'รอโรงงานสนับสนุน' : 'Factory support', icon: <Factory className="size-5" />, down: true, rows: (x) => x.wip.filter((w) => ['REQUESTED', 'IN_PROGRESS'].includes(w.factorySupport)) },
    { key: 'warrantyPending', label: th ? 'รับประกันรออนุมัติ' : 'Warranty pending', icon: <ShieldCheck className="size-5" />, down: true, to: '/warranty' },
    { key: 'overdueFollowUps', label: th ? 'ติดตามลูกค้าเลยกำหนด' : 'Follow-ups overdue', icon: <PhoneCall className="size-5" />, tone: 'warn', down: true, to: '/followups' },
    { key: 'repeatRepairs', label: th ? 'อาจซ่อมซ้ำ' : 'Repeat candidates', icon: <Repeat2 className="size-5" />, down: true, to: '/repeats' },
    { key: 'openActions', label: th ? 'งานสั่งการค้าง' : 'Open actions', icon: <ListChecks className="size-5" />, down: true, to: '/actions' },
    { key: 'avgTurnaroundDays', label: th ? 'เวลาซ่อมเฉลี่ย (วัน)' : 'Avg turnaround (days)', icon: <Gauge className="size-5" />, down: true },
  ];

  const heroKeys = ['totalInWorkshop', 'newJobs', 'delivered', 'avgTurnaroundDays'];
  const hero = kpis.filter((x) => heroKeys.includes(x.key));
  const risks = kpis.filter((x) => !heroKeys.includes(x.key));
  const active = s ? risks.filter((x) => (k[x.key] ?? 0) > 0) : [];
  const heroLabel: Record<string, string> = th
    ? { totalInWorkshop: 'รถในศูนย์', newJobs: 'รับใหม่', delivered: 'ส่งมอบ', avgTurnaroundDays: 'ซ่อมเฉลี่ย (วัน)' }
    : { totalInWorkshop: 'In workshop', newJobs: 'New', delivered: 'Delivered', avgTurnaroundDays: 'Avg days' };

  return (
    <div>
      {/* ───── Hero ───── */}
      <section className="clip-cut relative mb-6 overflow-hidden rounded-md bg-premium p-5 sm:p-7 animate-fade-up">
        <div aria-hidden className="kerb absolute inset-x-0 bottom-0 h-[3px] opacity-80" />
        <div aria-hidden className="pointer-events-none absolute -right-10 top-8 h-[3px] w-1/2 -rotate-[8deg] bg-gradient-to-l from-brand to-transparent" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 text-xs font-medium text-white/55">
              <span className={clsx('inline-flex items-center gap-1.5 rounded-[3px] px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.14em]', s?.period.isCurrent ? 'bg-brand text-white' : 'bg-white/10 text-white/70')}>
                <span className={clsx('size-1.5 rounded-full', s?.period.isCurrent ? 'animate-live bg-white' : 'bg-white/50')} />
                {s?.period.isCurrent ? (th ? 'สด' : 'Live') : (th ? 'ย้อนหลัง' : 'Historical')}
              </span>
              {s ? fmtDateTime(s.period.asOf, lang) : '…'}
            </div>
            <h1 className="font-display mt-2 text-[26px] font-extrabold uppercase leading-none text-white sm:text-[34px]">{title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 no-print">
            {can('briefing.view') && (
              <button onClick={() => nav('/briefing')} className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/15 bg-white/[0.07] px-4 text-sm font-semibold text-white backdrop-blur transition hover:bg-white/[0.13]">
                <Sparkles className="size-4 text-brand-2" />{t('navBriefing')}
              </button>
            )}
            {can('report.generate') && <GenerateReportButton period={period} dealerId={dealerId} />}
          </div>
        </div>
        <div className="relative mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-md bg-white/[0.08] sm:grid-cols-4">
          {hero.map((x) => {
            const v = k[x.key];
            const d = s ? delta(s, x.key) : null;
            const good = d !== null && d !== 0 && (x.key === 'delivered' || x.key === 'newJobs' ? d > 0 : d < 0);
            return (
              <button key={x.key} disabled={!s || !x.rows} onClick={() => s && x.rows && doDrill(x.label, x.rows(s))}
                className="group bg-[#0a1228]/80 p-4 text-left transition enabled:hover:bg-[#13204a] sm:p-5">
                <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-white/55"><span aria-hidden className="h-3 w-[3px] -skew-x-[14deg] bg-brand" />{heroLabel[x.key]}</p>
                <div className="mt-2 flex items-end gap-2">
                  <span className="font-display text-[36px] font-bold leading-none text-white sm:text-[44px]">
                    {!s ? '—' : v === null || v === undefined ? <span className="text-base text-white/40">{t('insufficient')}</span> : num(v as number, 1)}
                  </span>
                  {d !== null && d !== 0 && (
                    <span className={clsx('mb-1 rounded-[3px] px-1.5 py-0.5 text-[11px] font-bold tabular', good ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300')}>
                      {d > 0 ? '▲' : '▼'} {Math.abs(Math.round(d * 10) / 10)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* ───── Filters ───── */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2 no-print">
        <div className="flex flex-wrap items-center gap-2"><PeriodFilter value={period} onChange={setPeriod} /><DealerFilter value={dealerId} onChange={setDealerId} /></div>
        <div className="flex items-center gap-1.5">
          <Button variant="ghost" size="sm" aria-label={t('refresh')} title={t('refresh')} icon={<RefreshCw className={clsx('size-4', snap.isFetching && 'animate-spin')} />} onClick={() => void snap.refetch()} />
          {L.canCustomize && (editing
            ? <><Button size="sm" variant="secondary" onClick={() => L.setWidgets(DEFAULT_LAYOUT)}>{t('resetLayout')}</Button><Button size="sm" loading={L.save.isPending} onClick={() => { L.save.mutate(L.widgets); setEditing(false); }}>{t('doneCustomizing')}</Button></>
            : <Button size="sm" variant="ghost" aria-label={t('customize')} title={t('customize')} icon={<LayoutGrid className="size-4" />} onClick={() => setEditing(true)} />)}
        </div>
      </div>

      {snap.error && <ErrorBox error={snap.error} onRetry={() => void snap.refetch()} />}

      {/* ───── Needs attention: only what is non-zero ───── */}
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-[15px] font-semibold text-ink">{th ? 'ต้องจัดการ' : 'Needs attention'}</h2>
        {s && <span className="rounded-full bg-ink/[0.06] px-2 text-xs font-semibold text-ink-2 tabular">{active.length}</span>}
      </div>
      <div className="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {!s && [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[116px] rounded-2xl" />)}
        {s && active.map((x) => (
          <Kpi key={x.key} label={x.label} icon={x.icon} tone={x.tone}
            value={num(k[x.key] as number, 1)} delta={delta(s, x.key)} goodWhenDown={x.down}
            onClick={x.rows ? () => doDrill(x.label, x.rows!(s)) : x.to ? () => nav(x.to!) : undefined} />
        ))}
        {s && !active.length && (
          <div className="card-premium col-span-full flex items-center gap-3 p-5">
            <span className="grid size-10 place-items-center rounded-xl bg-ok/10 text-ok"><CheckCircle2 className="size-5" /></span>
            <p className="font-semibold text-ink">{th ? 'ทุกอย่างปกติ ไม่มีเรื่องค้าง' : 'All clear — nothing needs attention'}</p>
          </div>
        )}
      </div>

      {editing && missing.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-brand/40 bg-brand/5 p-3">
          <span className="text-sm font-semibold text-ink">{t('addWidget')}:</span>
          {missing.map((m) => <Button key={m} size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => L.setWidgets([...L.widgets, { id: `${m}-${Date.now()}`, type: m, size: WIDGETS[m].size }])}>{WIDGETS[m].title[th ? 0 : 1]}</Button>)}
        </div>
      )}

      <div className="grid grid-cols-12 gap-4">
        {visible.map((w) => {
          const def = WIDGETS[w.type];
          return (
            <div key={w.id} className={clsx('col-span-12', SPAN[w.size], editing && 'cursor-move', dragId === w.id && 'opacity-40')}
              draggable={editing} onDragStart={() => setDragId(w.id)} onDragEnd={() => setDragId(null)}
              onDragOver={(e) => { if (editing) e.preventDefault(); }} onDrop={() => dragId && move(dragId, w.id)}>
              <Card className={clsx('h-full', editing && 'ring-2 ring-brand/30')}
                title={<span className="flex items-center gap-2">{editing && <GripVertical className="size-4 text-ink-3" />}<span className="text-ink-3">{def.icon}</span>{def.title[th ? 0 : 1]}</span>}
                actions={editing ? <>
                  <button onClick={() => cycleSize(w.id)} className="rounded-md p-1 text-ink-2 hover:bg-surface-2" aria-label="resize">{w.size === 'xl' ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</button>
                  <button onClick={() => remove(w.id)} className="rounded-md p-1 text-crit hover:bg-crit/10" aria-label="remove"><Trash2 className="size-4" /></button>
                </> : undefined}>
                {s ? def.render({ s, drill: doDrill, multi }) : <Skeleton className="h-40" />}
              </Card>
            </div>
          );
        })}
      </div>

      {s?.notes?.length ? <p className="mt-4 text-xs text-ink-3">{s.notes.join(' · ')}</p> : null}

      <Modal open={!!drill} onClose={() => setDrill(null)} title={<>{drill?.title} <span className="text-ink-3">({drill?.rows.length})</span></>} size="xl"
        footer={<Button variant="secondary" icon={<FileDown className="size-4" />} onClick={() => drill && downloadCsv(drill.title, drill.rows, lang)}>CSV</Button>}>
        {drill && (drill.rows.length ? <WipTable rows={drill.rows} showDealer={multi} /> : <Empty />)}
      </Modal>
    </div>
  );
}

/** Client-side CSV of the exact rows being viewed (formula-injection safe). */
export function downloadCsv(name: string, rows: WipRow[], lang: string) {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['jobNo', 'dealer', 'registration', 'vin', 'model', 'customer', 'receivedAt', 'agingDays', 'status', 'vehicleDown', 'delay', 'responsible', 'nextAction', 'foton_ro'];
  const lines = rows.map((r) => [r.jobNo, r.dealerCode, r.registration, r.vin, r.model, r.customer, fmtDate(r.receivedAt, lang as 'th'), r.agingDays, r.status, r.vehicleDown ? 'Y' : '', r.delayDetails, r.responsible, r.nextAction, r.roNumbers.join(' ')].map(esc).join(','));
  const blob = new Blob(['﻿' + [head.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name.replace(/[^\p{L}\p{N}]+/gu, '_')}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

