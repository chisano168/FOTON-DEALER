import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertOctagon, Info, Package, Search } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LABELS, useI18n } from '../lib/i18n';
import { fmtDate, num } from '../lib/format';
import { AgingBadge, Badge, Card, ErrorBox, Input, Kpi, Loading, Notice, PageHeader, Pager, Pill, Select, Table, Tabs, useDebounced } from '../components/ui';
import { RankedBars } from '../components/charts';

interface WaitingLine {
  dealer?: { id: string; code: string; name: string }; jobId: string; jobNo: string; jobStatus: string; vehicleDown: boolean; registration: string | null; vin: string; model: string | null; customer?: string;
  agingDays: number; roId: string; roNumber: string; roStatus: string; submittedAt: string; expectedArrivalAt: string | null; overdue: boolean; daysSinceOrder: number;
  lineId: string; partNumber: string; description: string | null; qtyOrdered: number; qtyReceived: number; qtyOutstanding: number; incorrectPart: boolean;
}
interface RoItem {
  id: string; dealerId: string; roNumber: string; status: string; submittedAt: string; confirmedAt: string | null; shippedAt: string | null; expectedArrivalAt: string | null; remarks: string | null;
  job: { id: string; jobNo: string; status: string; vehicle: { vin: string; registration: string | null; modelNameSnapshot: string | null } };
  pos: { poNumber: string }[]; summary: { ordered: number; received: number; outstanding: number };
  lines: { id: string; partNumber: string; description: string | null; qtyOrdered: number; incorrectPart: boolean; deliveries: { qty: number; receivedAt: string }[] }[];
}
interface PoItem { id: string; dealerId: string; poNumber: string; poDate: string; supplier: string | null; partNumber: string | null; description: string | null; quantity: number; cost: number | null; status: string; expectedArrivalAt: string | null; ro: { roNumber: string } | null; job: { id: string; jobNo: string } | null }
interface LeadTime { sample: { ros: number; completed: number }; averageDays: Record<string, number | null>; byDealer: { dealerId: string; avgTotalDays: number | null; completed: number }[]; note: string }

const RO_STATUSES = ['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'BACKORDERED', 'DELAYED', 'CANCELLED'];

export default function Parts() {
  const { t, pick } = useI18n();
  const [tab, setTab] = useState<'waiting' | 'ros' | 'pos' | 'lead'>('waiting');
  return (
    <div>
      <PageHeader title={t('navParts')} icon={<Package className="size-5" />}
        subtitle={pick('FOTON RO คือเลขอ้างอิงจากระบบ FOTON (บันทึกตามจริง ระบบไม่สร้างเลขเอง) — แยกจากเลข PO ของศูนย์บริการ', 'FOTON RO is the reference issued by FOTON (typed in as received — never generated) and is separate from the dealer PO')} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'waiting', label: pick('อะไหล่ค้างรับ', 'Outstanding parts') }, { key: 'ros', label: 'FOTON RO' },
        { key: 'pos', label: pick('PO ของศูนย์', 'Dealer PO') }, { key: 'lead', label: pick('ระยะเวลารออะไหล่', 'Lead time') }]} />
      <div className="mt-4">
        {tab === 'waiting' && <Waiting />}
        {tab === 'ros' && <Ros />}
        {tab === 'pos' && <Pos />}
        {tab === 'lead' && <Lead />}
      </div>
    </div>
  );
}

function Waiting() {
  const { t, pick, lang } = useI18n();
  const { me } = useAuth();
  const nav = useNavigate();
  const [filter, setFilter] = useState<'all' | 'down' | 'overdue' | 'wrong'>('all');
  const res = useQuery({ queryKey: ['parts-waiting'], queryFn: () => api.get<{ items: WaitingLine[] }>('/parts/waiting') });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const all = res.data!.items;
  const rows = all.filter((r) => filter === 'all' || (filter === 'down' && r.vehicleDown) || (filter === 'overdue' && r.overdue) || (filter === 'wrong' && r.incorrectPart))
    .sort((a, b) => Number(b.vehicleDown) - Number(a.vehicleDown) || b.daysSinceOrder - a.daysSinceOrder);
  const multi = !!me?.isRegional && !me.activeDealerId;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={pick('รายการค้างรับ', 'Outstanding lines')} value={all.length} onClick={() => setFilter('all')} />
        <Kpi label={pick('รถจอดเสียรออะไหล่', 'Vehicle-down waiting')} value={new Set(all.filter((r) => r.vehicleDown).map((r) => r.jobId)).size} tone="crit" onClick={() => setFilter('down')} />
        <Kpi label={pick('เกินวันคาดว่าได้รับ', 'Past expected arrival')} value={all.filter((r) => r.overdue).length} tone="serious" onClick={() => setFilter('overdue')} />
        <Kpi label={pick('อะไหล่ผิด', 'Incorrect parts')} value={all.filter((r) => r.incorrectPart).length} tone="warn" onClick={() => setFilter('wrong')} />
      </div>
      <Card pad={false}>
        <Table<WaitingLine> rows={rows} rowKey={(r) => r.lineId} onRowClick={(r) => nav(`/jobs/${r.jobId}?tab=parts`)} columns={[
          { key: 'ro', header: 'FOTON RO', render: (r) => <div><p className="font-mono font-semibold">{r.roNumber}</p><Pill value={r.roStatus} /></div> },
          { key: 'part', header: t('partNumber'), render: (r) => <div><p className="font-mono text-sm">{r.partNumber}</p><p className="max-w-[180px] truncate text-xs text-ink-2">{r.description ?? ''}</p>{r.incorrectPart && <Badge tone="warn">{pick('อะไหล่ผิด', 'Incorrect')}</Badge>}</div> },
          { key: 'qty', header: `${t('qtyReceived')}/${t('qtyOrdered')}`, align: 'right', render: (r) => <span className="tabular">{r.qtyReceived}/{r.qtyOrdered}</span> },
          { key: 'job', header: t('jobNo'), render: (r) => <div><p className="font-semibold text-brand">{r.jobNo}</p>{multi && <p className="text-xs text-ink-2">{r.dealer?.code}</p>}</div> },
          { key: 'veh', header: t('registration'), render: (r) => <div><p className="text-sm">{r.registration ?? r.vin}</p><p className="max-w-[160px] truncate text-xs text-ink-2">{r.model}</p></div> },
          { key: 'age', header: t('aging'), render: (r) => <div className="flex flex-wrap gap-1"><AgingBadge days={r.agingDays} compact />{r.vehicleDown && <Badge tone="crit" icon={<AlertOctagon className="size-3" />}>{t('vehicleDown')}</Badge>}</div> },
          { key: 'ord', header: pick('สั่งเมื่อ', 'Ordered'), render: (r) => <span className="text-xs">{fmtDate(r.submittedAt, lang)} · {r.daysSinceOrder} {t('days')}</span> },
          { key: 'eta', header: pick('คาดว่าได้รับ', 'Expected'), render: (r) => r.expectedArrivalAt ? <span className={`text-xs ${r.overdue ? 'font-semibold text-crit' : ''}`}>{fmtDate(r.expectedArrivalAt, lang)}</span> : <Badge tone="warn">{pick('ไม่ทราบ', 'Unknown')}</Badge> },
        ]} />
      </Card>
    </div>
  );
}

function Ros() {
  const { t, L, pick, lang } = useI18n();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const res = useQuery({
    queryKey: ['ros', dq, status, page],
    queryFn: () => api.get<{ items: RoItem[]; total: number; page: number; pageSize: number }>(`/parts/ros${qs({ q: dq, status, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  return (
    <Card pad={false}>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <Input className="pl-9" placeholder={pick('ค้นหา RO, เลขอะไหล่, เลขงาน, VIN', 'Search RO, part no., job no., VIN')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        <Select className="w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('status')}: {t('all')}</option>
          {RO_STATUSES.map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}
        </Select>
      </div>
      {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
        <>
          <Table<RoItem> rows={res.data!.items} rowKey={(r) => r.id} onRowClick={(r) => nav(`/jobs/${r.job.id}?tab=parts`)} columns={[
            { key: 'ro', header: 'FOTON RO', render: (r) => <span className="font-mono font-semibold">{r.roNumber}</span> },
            { key: 'st', header: t('status'), render: (r) => <Pill value={r.status} /> },
            { key: 'job', header: t('jobNo'), render: (r) => <div><p className="font-semibold text-brand">{r.job.jobNo}</p><p className="text-xs text-ink-2">{r.job.vehicle.registration ?? r.job.vehicle.vin}</p></div> },
            { key: 'lines', header: pick('รายการ', 'Lines'), render: (r) => <span className="text-xs">{r.lines.map((l) => `${l.partNumber}×${l.qtyOrdered}`).join(', ')}</span> },
            { key: 'rcv', header: `${t('qtyReceived')}/${t('qtyOrdered')}`, align: 'right', render: (r) => <span className={`tabular ${r.summary.outstanding ? 'text-warn' : 'text-ok'}`}>{r.summary.received}/{r.summary.ordered}</span> },
            { key: 'sub', header: pick('ส่งคำสั่งซื้อ', 'Submitted'), render: (r) => <span className="text-xs">{fmtDate(r.submittedAt, lang)}</span> },
            { key: 'eta', header: pick('คาดว่าได้รับ', 'Expected'), render: (r) => <span className="text-xs">{fmtDate(r.expectedArrivalAt, lang)}</span> },
            { key: 'po', header: t('poNumber'), render: (r) => <span className="text-xs">{r.pos.map((p) => p.poNumber).join(', ') || '—'}</span> },
          ]} />
          <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

function Pos() {
  const { t, pick, lang } = useI18n();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const res = useQuery({ queryKey: ['pos', dq, page], queryFn: () => api.get<{ items: PoItem[]; total: number; page: number; pageSize: number }>(`/parts/pos${qs({ q: dq, page, pageSize: 25 })}`), placeholderData: keepPreviousData });
  return (
    <Card pad={false}>
      <div className="border-b border-line p-3">
        <Notice tone="info" icon={<Info className="size-4" />}>{t('poHint')} {pick('บันทึก PO ได้จากแท็บ "อะไหล่" ในหน้างานซ่อม', 'Record a PO from the Parts tab of a job.')}</Notice>
        <div className="relative mt-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <Input className="pl-9" placeholder={pick('ค้นหา PO, ผู้จำหน่าย, เลขอะไหล่, RO', 'Search PO, supplier, part no., RO')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
      </div>
      {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
        <>
          <Table<PoItem> rows={res.data!.items} rowKey={(r) => r.id} columns={[
            { key: 'po', header: t('poNumber'), render: (r) => <span className="font-mono font-semibold">{r.poNumber}</span> },
            { key: 'd', header: t('date'), render: (r) => <span className="text-xs">{fmtDate(r.poDate, lang)}</span> },
            { key: 's', header: pick('ผู้จำหน่าย', 'Supplier'), render: (r) => r.supplier ?? '—' },
            { key: 'p', header: t('partNumber'), render: (r) => <span className="font-mono text-sm">{r.partNumber ?? '—'}</span> },
            { key: 'q', header: pick('จำนวน', 'Qty'), align: 'right', render: (r) => <span className="tabular">{r.quantity}</span> },
            { key: 'c', header: pick('มูลค่า', 'Cost'), align: 'right', render: (r) => <span className="tabular">{r.cost === null ? '—' : num(Number(r.cost), 2)}</span> },
            { key: 'ro', header: 'FOTON RO', render: (r) => <span className="font-mono text-xs">{r.ro?.roNumber ?? '—'}</span> },
            { key: 'j', header: t('jobNo'), render: (r) => r.job ? <Link className="text-brand hover:underline" to={`/jobs/${r.job.id}`}>{r.job.jobNo}</Link> : '—' },
          ]} />
          <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

function Lead() {
  const { t, pick } = useI18n();
  const { me } = useAuth();
  const res = useQuery({ queryKey: ['lead-time'], queryFn: () => api.get<LeadTime>('/parts/lead-time') });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const d = res.data!;
  const fmt = (v: number | null) => (v === null ? t('insufficient') : `${v} ${t('days')}`);
  const code = (id: string) => me?.dealers.find((x) => x.id === id)?.code ?? id.slice(0, 6);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={pick('ส่ง → ยืนยัน', 'Submitted → confirmed')} value={fmt(d.averageDays.submissionToConfirmation)} />
        <Kpi label={pick('ยืนยัน → จัดส่ง', 'Confirmed → shipped')} value={fmt(d.averageDays.confirmationToShipment)} />
        <Kpi label={pick('จัดส่ง → ได้รับ', 'Shipped → received')} value={fmt(d.averageDays.shipmentToReceipt)} />
        <Kpi label={pick('รวมทั้งหมด', 'Total lead time')} value={fmt(d.averageDays.total)} sub={`${d.sample.completed}/${d.sample.ros} RO`} />
      </div>
      <Card title={pick('ระยะเวลาเฉลี่ยตามศูนย์ (90 วันล่าสุด)', 'Average total lead time by dealer (last 90 days)')}>
        <RankedBars data={d.byDealer.filter((b) => b.avgTotalDays !== null).map((b) => ({ key: b.dealerId, label: `${code(b.dealerId)} (n=${b.completed})`, value: b.avgTotalDays! }))} unit={t('days')} />
      </Card>
      <p className="text-xs text-ink-3">{pick('คำนวณจากวันที่จริงที่บันทึกไว้เท่านั้น RO ที่ไม่มีวันที่ของขั้นตอนใดจะไม่ถูกนับในขั้นตอนนั้น', d.note)}</p>
    </div>
  );
}
