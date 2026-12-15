import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search, ShieldCheck } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LABELS, useI18n } from '../lib/i18n';
import { fmtDate, num } from '../lib/format';
import { Card, ErrorBox, Input, Loading, PageHeader, Pager, Pill, Table, useDebounced } from '../components/ui';

interface Claim {
  id: string; dealerId: string; claimNo: string; claimDate: string; status: string; partNumber: string | null; failedComponent: string | null; failureDescription: string;
  submittedAt: string | null; approvedAt: string | null; rejectionReason: string | null; amount: number | null; agingDays: number; statusUpdatedAt: string | null;
  job: { id: string; jobNo: string; modelNameSnapshot: string | null; vehicle: { vin: string; registration: string | null } };
}
const STATUSES = ['DRAFT', 'SUBMITTED', 'PENDING', 'INFO_REQUIRED', 'APPROVED', 'REJECTED', 'CLOSED'];

/** Warranty claim register. Claims are created and edited from the job's Warranty tab. */
export default function Warranty() {
  const { t, L, pick, lang } = useI18n();
  const { me } = useAuth();
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const res = useQuery({
    queryKey: ['warranty', status, dq, page],
    queryFn: () => api.get<{ items: Claim[]; total: number; page: number; pageSize: number; byStatus: { status: string; dealerId: string; _count: number }[] }>(`/ops/warranty${qs({ status, q: dq, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  const count = (s: string) => (res.data?.byStatus ?? []).filter((b) => b.status === s).reduce((a, b) => a + b._count, 0);
  const code = (id: string) => me?.dealers.find((d) => d.id === id)?.code;
  return (
    <div>
      <PageHeader title={t('navWarranty')} icon={<ShieldCheck className="size-5" />}
        subtitle={pick('สร้างและแก้ไขเคลมได้จากแท็บ "การรับประกัน" ในหน้างานซ่อม', 'Create and edit claims from the Warranty tab of a job')} />
      <div className="mb-4 flex flex-wrap gap-2">
        <button onClick={() => { setStatus(''); setPage(1); }} className={`rounded-lg border px-3 py-2 text-sm ${!status ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line bg-surface'}`}>{t('all')}</button>
        {STATUSES.map((s) => (
          <button key={s} onClick={() => { setStatus(s); setPage(1); }} className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${status === s ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line bg-surface'}`}>
            {L(LABELS, s)} <span className="tabular font-semibold">{count(s)}</span>
          </button>
        ))}
      </div>
      <Card pad={false}>
        <div className="relative border-b border-line p-3">
          <Search className="pointer-events-none absolute left-6 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <Input className="pl-9" placeholder={pick('ค้นหาเลขเคลม เลขอะไหล่ เลขงาน', 'Search claim no., part no., job no.')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
          <>
            <Table<Claim> rows={res.data!.items} rowKey={(r) => r.id} onRowClick={(r) => nav(`/jobs/${r.job.id}?tab=warranty`)} columns={[
              { key: 'no', header: pick('เลขเคลม', 'Claim no.'), render: (r) => <div><p className="font-mono font-semibold">{r.claimNo}</p>{me?.isRegional && <p className="text-xs text-ink-2">{code(r.dealerId)}</p>}</div> },
              { key: 'st', header: t('status'), render: (r) => <Pill value={r.status} /> },
              { key: 'job', header: t('jobNo'), render: (r) => <div><p className="font-semibold text-brand">{r.job.jobNo}</p><p className="text-xs text-ink-2">{r.job.vehicle.registration ?? r.job.vehicle.vin}</p></div> },
              { key: 'cmp', header: pick('ชิ้นส่วนที่เสีย', 'Failed component'), render: (r) => <div className="max-w-[240px]"><p className="text-sm">{r.failedComponent ?? r.partNumber ?? '—'}</p><p className="line-clamp-1 text-xs text-ink-2">{r.failureDescription}</p></div> },
              { key: 'd', header: pick('วันที่เคลม', 'Claim date'), render: (r) => <span className="text-xs">{fmtDate(r.claimDate, lang)}</span> },
              { key: 'age', header: pick('ระยะเวลารออนุมัติ', 'Days pending'), align: 'right', render: (r) => <span className="tabular">{r.agingDays}</span> },
              { key: 'amt', header: pick('มูลค่า', 'Amount'), align: 'right', render: (r) => <span className="tabular">{r.amount === null ? '—' : num(Number(r.amount), 2)}</span> },
              { key: 'rej', header: pick('เหตุผลปฏิเสธ', 'Rejection'), render: (r) => <span className="line-clamp-1 max-w-[180px] text-xs text-ink-2">{r.rejectionReason ?? ''}</span> },
            ]} />
            <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
