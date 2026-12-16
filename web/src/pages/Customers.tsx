import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LABELS, useI18n } from '../lib/i18n';
import { fmtDate } from '../lib/format';
import { Badge, Button, Card, DL, ErrorBox, Input, Loading, Modal, PageHeader, Pager, Select, StatusBadge, Table, useDebounced, useToast } from '../components/ui';
import { CustomerForm } from '../components/pickers';

interface Customer {
  id: string; dealerId: string; code: string; name: string; type: string; phone: string | null; email: string | null; contactPerson: string | null; taxId: string | null;
  fleetSize: number | null; importance: string; address: string | null; notes: string | null; preferredContact: string | null; fleetManager: string | null; _count: { vehicles: number; jobs: number };
}
interface CustomerDetail extends Omit<Customer, '_count'> {
  vehicles: { id: string; vin: string; registration: string | null; modelNameSnapshot: string; modelSourceType: string }[];
  jobs: { id: string; jobNo: string; receivedAt: string; status: string; complaint: string; vehicle: { registration: string | null; vin: string } }[];
}

export default function Customers() {
  const { t, L, pick, lang } = useI18n();
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ initial?: Customer } | null>(null);
  const [view, setView] = useState<string | null>(null);
  const [del, setDel] = useState<Customer | null>(null);
  const res = useQuery({
    queryKey: ['customers', dq, type, page],
    queryFn: () => api.get<{ items: Customer[]; total: number; page: number; pageSize: number }>(`/master/customers${qs({ q: dq, type, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  const detail = useQuery({ queryKey: ['customer', view], enabled: !!view, queryFn: () => api.get<CustomerDetail>(`/master/customers/${view}`) });
  const remove = useMutation({
    mutationFn: () => api.del(`/master/customers/${del!.id}`),
    onSuccess: () => { toast.ok(); setDel(null); qc.invalidateQueries({ queryKey: ['customers'] }); }, onError: toast.error,
  });
  const writable = can('customer.write') && !(me?.isRegional && !me.activeDealerId);
  return (
    <div>
      <PageHeader title={t('navCustomers')} icon={<Users className="size-5" />}
        actions={writable && <Button icon={<Plus className="size-4" />} onClick={() => setForm({})}>{pick('เพิ่มลูกค้า', 'New customer')}</Button>} />
      {can('customer.write') && !writable && <p className="mb-3 text-sm text-ink-2">{pick('เลือกศูนย์บริการที่มุมขวาบนก่อนเพิ่มลูกค้า', 'Select a dealer (top right) before adding customers')}</p>}
      <Card pad={false}>
        <div className="flex flex-wrap gap-2 border-b border-line p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
            <Input className="pl-9" placeholder={pick('ค้นหาชื่อ โทรศัพท์ รหัส ผู้ติดต่อ', 'Search name, phone, code, contact')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
          </div>
          <Select className="w-auto" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
            <option value="">{pick('ทุกประเภท', 'All types')}</option>
            {['INDIVIDUAL', 'FLEET', 'CORPORATE', 'GOVERNMENT'].map((x) => <option key={x} value={x}>{L(LABELS, x)}</option>)}
          </Select>
        </div>
        {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
          <>
            <Table<Customer> rows={res.data!.items} rowKey={(r) => r.id} onRowClick={(r) => setView(r.id)} columns={[
              { key: 'code', header: pick('รหัส', 'Code'), render: (r) => <span className="font-mono text-xs">{r.code}</span> },
              { key: 'name', header: pick('ชื่อ', 'Name'), render: (r) => <div><p className="font-medium">{r.name}</p>{r.contactPerson && <p className="text-xs text-ink-2">{r.contactPerson}</p>}</div> },
              { key: 'type', header: pick('ประเภท', 'Type'), render: (r) => <div className="flex gap-1"><Badge>{L(LABELS, r.type)}</Badge>{r.importance !== 'STANDARD' && <Badge tone="brand">{L(LABELS, r.importance)}</Badge>}</div> },
              { key: 'phone', header: pick('โทรศัพท์', 'Phone'), render: (r) => r.phone ?? '—' },
              { key: 'veh', header: t('vehicles'), align: 'right', render: (r) => <span className="tabular">{r._count.vehicles}</span> },
              { key: 'jobs', header: t('jobs'), align: 'right', render: (r) => <span className="tabular">{r._count.jobs}</span> },
              ...(writable ? [{ key: 'act', header: '', render: (r: Customer) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="ghost" aria-label={t('edit')} icon={<Pencil className="size-4" />} onClick={() => setForm({ initial: r })} />
                  <Button size="sm" variant="ghost" aria-label={t('delete')} icon={<Trash2 className="size-4" />} onClick={() => setDel(r)} />
                </div>) }] : []),
            ]} />
            <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      {form && <CustomerForm open onClose={() => setForm(null)} onSaved={() => setForm(null)} initial={form.initial as unknown as Record<string, unknown> & { id?: string }} />}
      <Modal open={!!view} onClose={() => setView(null)} title={detail.data?.name ?? t('loading')} size="xl">
        {detail.isLoading ? <Loading /> : detail.error ? <ErrorBox error={detail.error} /> : detail.data && (
          <div className="space-y-4">
            <DL cols={3} items={[
              [pick('รหัส', 'Code'), detail.data.code], [pick('ประเภท', 'Type'), L(LABELS, detail.data.type)], [pick('ความสำคัญ', 'Importance'), L(LABELS, detail.data.importance)],
              [pick('โทรศัพท์', 'Phone'), detail.data.phone ?? '—'], ['Email', detail.data.email ?? '—'], [pick('ผู้ติดต่อ', 'Contact'), detail.data.contactPerson ?? '—'],
              [pick('เลขผู้เสียภาษี', 'Tax ID'), detail.data.taxId ?? '—'], [pick('จำนวนรถในกอง', 'Fleet size'), detail.data.fleetSize ?? '—'], [pick('ที่อยู่', 'Address'), detail.data.address ?? '—'],
            ]} />
            <div>
              <h3 className="mb-2 text-sm font-semibold">{t('vehicles')} ({detail.data.vehicles.length})</h3>
              <div className="flex flex-wrap gap-2">
                {detail.data.vehicles.map((v) => (
                  <Link key={v.id} to={`/vehicles/${v.id}`} className="rounded-lg border border-line px-3 py-2 text-sm hover:border-brand/40">
                    <p className="font-medium">{v.registration ?? v.vin}</p><p className="text-xs text-ink-2">{v.modelNameSnapshot}</p>
                  </Link>
                ))}
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">{pick('ประวัติงานซ่อม', 'Service history')}</h3>
              <Table rows={detail.data.jobs} rowKey={(j) => j.id} dense columns={[
                { key: 'no', header: t('jobNo'), render: (j) => <Link className="font-semibold text-brand hover:underline" to={`/jobs/${j.id}`}>{j.jobNo}</Link> },
                { key: 'd', header: t('receivedAt'), render: (j) => <span className="text-xs">{fmtDate(j.receivedAt, lang)}</span> },
                { key: 'v', header: t('registration'), render: (j) => j.vehicle.registration ?? j.vehicle.vin },
                { key: 'c', header: t('complaint'), render: (j) => <span className="line-clamp-1 text-xs">{j.complaint}</span> },
                { key: 's', header: t('status'), render: (j) => <StatusBadge status={j.status} /> },
              ]} />
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!del} onClose={() => setDel(null)} title={t('delete')}
        footer={<><Button variant="secondary" onClick={() => setDel(null)}>{t('cancel')}</Button><Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>{t('delete')}</Button></>}>
        <p className="text-sm">{pick(`ลบลูกค้า "${del?.name}" ออกจากรายการ? ประวัติงานซ่อมจะยังคงอยู่ (ลบไม่ได้หากมีงานเปิดอยู่)`, `Remove "${del?.name}" from the list? Service history is kept (not allowed while jobs are open).`)}</p>
      </Modal>
    </div>
  );
}
