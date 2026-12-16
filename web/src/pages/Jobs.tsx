import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { AlertOctagon, ClipboardList, Plus, Search } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n, STATUS, LABELS } from '../lib/i18n';
import { fmtDate, relTime } from '../lib/format';
import { AgingBadge, Badge, Button, Card, Checkbox, ErrorBox, Input, Loading, PageHeader, Pager, Pill, Select, StatusBadge, Table, useDebounced } from '../components/ui';
import { DealerFilter } from '../components/filters';

export interface JobListItem {
  id: string; jobNo: string; dealerId: string; receivedAt: string; status: string; priority: string; vehicleDown: boolean; complaint: string; agingDays: number; lastProgressAt: string;
  modelNameSnapshot: string | null; expectedDeliveryAt: string | null;
  vehicle: { vin: string; registration: string | null; modelNameSnapshot: string | null; modelSourceType: string; powertrain: string };
  customer: { name: string; type: string } | null;
  delays: { categoryCode: string }[]; ros: { roNumber: string; status: string }[];
}

export default function Jobs() {
  const { t, lang, L } = useI18n();
  const { can, me } = useAuth();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const dq = useDebounced(q);
  const status = sp.get('status') ?? '';
  const open = sp.get('open') ?? '1';
  const vehicleDown = sp.get('vehicleDown') === '1';
  const agingMin = sp.get('agingMin') ?? '';
  const priority = sp.get('priority') ?? '';
  const dealerId = sp.get('dealerId') ?? '';
  const page = Number(sp.get('page') ?? 1);
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setSp(n, { replace: true }); };

  const res = useQuery({
    queryKey: ['jobs', dq, status, open, vehicleDown, agingMin, priority, dealerId, page],
    queryFn: () => api.get(`/jobs${qs({ q: dq, status, open: status ? '' : open, vehicleDown: vehicleDown ? '1' : '', agingMin, priority, dealerId, page, pageSize: 25, includeDrafts: status === 'DRAFT' ? '1' : '' })}`),
    placeholderData: keepPreviousData,
  });
  const multi = !!me?.isRegional && !me.activeDealerId;
  const dealerCode = (id: string) => me?.dealers.find((d) => d.id === id)?.code;

  return (
    <div>
      <PageHeader title={t('navJobs')} icon={<ClipboardList className="size-5" />}
        actions={can('job.create') && <Button icon={<Plus className="size-4" />} onClick={() => nav('/jobs/new')}>{t('navNewJob')}</Button>} />
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
            <Input className="pl-9" placeholder={t('searchHint')} value={q} onChange={(e) => { setQ(e.target.value); set('page', ''); }} />
          </div>
          <Select className="w-auto" value={status} onChange={(e) => set('status', e.target.value)} aria-label={t('status')}>
            <option value="">{t('status')}: {t('all')}</option>
            {Object.keys(STATUS).map((s) => <option key={s} value={s}>{L(STATUS, s)}</option>)}
          </Select>
          {!status && (
            <Select className="w-auto" value={open} onChange={(e) => set('open', e.target.value)}>
              <option value="1">{lang === 'th' ? 'เฉพาะงานที่ยังเปิด' : 'Open jobs only'}</option>
              <option value="0">{lang === 'th' ? 'รวมงานที่ปิดแล้ว' : 'Include closed'}</option>
            </Select>
          )}
          <Select className="w-auto" value={agingMin} onChange={(e) => set('agingMin', e.target.value)} aria-label={t('aging')}>
            <option value="">{t('aging')}: {t('all')}</option>
            {[4, 7, 14, 30].map((d) => <option key={d} value={d}>≥ {d} {t('days')}</option>)}
          </Select>
          <Select className="w-auto" value={priority} onChange={(e) => set('priority', e.target.value)} aria-label={t('priority')}>
            <option value="">{t('priority')}: {t('all')}</option>
            {['CRITICAL', 'HIGH', 'NORMAL', 'LOW'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}
          </Select>
          <Checkbox label={t('vehicleDown')} checked={vehicleDown} onChange={(v) => set('vehicleDown', v ? '1' : '')} />
          <DealerFilter value={dealerId} onChange={(v) => set('dealerId', v)} />
        </div>
        {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
          <>
            <Table<JobListItem> rows={res.data.items} rowKey={(r) => r.id} onRowClick={(r) => nav(`/jobs/${r.id}`)} columns={[
              { key: 'no', header: t('jobNo'), render: (r) => <div><p className="whitespace-nowrap font-semibold text-brand">{r.jobNo}</p>{multi && <p className="text-xs text-ink-2">{dealerCode(r.dealerId)}</p>}</div> },
              { key: 'veh', header: t('registration'), render: (r) => <div><p className="font-medium">{r.vehicle.registration ?? '—'}</p><p className="text-xs text-ink-2">{r.vehicle.vin}</p></div> },
              { key: 'model', header: t('model'), render: (r) => <div className="max-w-[180px]"><p className="truncate text-sm">{r.vehicle.modelNameSnapshot ?? '—'}</p>{r.vehicle.modelSourceType === 'CUSTOM' && <Badge tone="warn">{t('unverifiedModel')}</Badge>}</div> },
              { key: 'cust', header: t('customer'), render: (r) => <span className="line-clamp-1 max-w-[180px] text-sm">{r.customer?.name ?? '—'}</span> },
              { key: 'cmp', header: t('complaint'), render: (r) => <span className="line-clamp-2 max-w-[240px] text-xs text-ink-2">{r.complaint}</span> },
              { key: 'rec', header: t('receivedAt'), render: (r) => <span className="text-xs tabular">{fmtDate(r.receivedAt, lang)}</span> },
              { key: 'age', header: t('aging'), render: (r) => r.status === 'DELIVERED' || r.status === 'CANCELLED' ? <span className="text-xs text-ink-3">—</span> : <AgingBadge days={r.agingDays} compact /> },
              { key: 'st', header: t('status'), render: (r) => <div className="flex flex-wrap gap-1"><StatusBadge status={r.status} />{r.vehicleDown && <Badge tone="crit" icon={<AlertOctagon className="size-3" />}>{t('vehicleDown')}</Badge>}{r.priority !== 'NORMAL' && <Pill value={r.priority} />}</div> },
              { key: 'ro', header: 'FOTON RO', render: (r) => <span className="text-xs">{r.ros.map((x) => x.roNumber).join(', ') || '—'}</span> },
              { key: 'upd', header: t('lastUpdate'), render: (r) => <span className="text-xs text-ink-2">{relTime(r.lastProgressAt, lang)}</span> },
            ]} />
            <Pager page={res.data.page} pageSize={res.data.pageSize} total={res.data.total} onPage={(p) => set('page', String(p))} />
          </>
        )}
      </Card>
    </div>
  );
}
