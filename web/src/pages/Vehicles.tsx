import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Car, Pencil, Plus, Search } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LABELS, useI18n } from '../lib/i18n';
import { fmtDate } from '../lib/format';
import { Badge, Button, Card, DL, ErrorBox, Input, Loading, Modal, Notice, PageHeader, Pager, Pill, StatusBadge, Table, useDebounced, useToast } from '../components/ui';
import { VehicleFields, emptyVehicle, vehicleBody, type VehicleFormValue } from '../components/pickers';

interface Vehicle {
  id: string; dealerId: string; vin: string; registration: string | null; modelId: string | null; modelSourceType: string; modelNameSnapshot: string; modelVerificationStatus: string;
  powertrain: string; fleetNumber: string | null; color: string | null; engineNumber: string | null; motorNumber: string | null; batteryInfo: string | null; odometer: number | null;
  warrantyStart: string | null; warrantyEnd: string | null; lastServiceDate: string | null; notes: string | null; customer: { id: string; name: string; type?: string } | null;
}
interface VehicleDetail extends Vehicle {
  jobs: { id: string; jobNo: string; receivedAt: string; status: string; complaint: string; odometer: number | null; deliveredAt: string | null; diagnoses: { rootCause: string | null; failedComponent: string | null }[] }[];
  customRequest: { status: string; submittedName: string; reviewNote: string | null } | null;
}

const toForm = (v: Vehicle): VehicleFormValue => ({
  ...emptyVehicle(), vin: v.vin, registration: v.registration ?? '', powertrain: v.powertrain, fleetNumber: v.fleetNumber ?? '', color: v.color ?? '', engineNumber: v.engineNumber ?? '',
  motorNumber: v.motorNumber ?? '', batteryInfo: v.batteryInfo ?? '', odometer: v.odometer?.toString() ?? '', warrantyStart: v.warrantyStart?.slice(0, 10) ?? '', warrantyEnd: v.warrantyEnd?.slice(0, 10) ?? '',
  customer: v.customer ? { id: v.customer.id, name: v.customer.name, type: v.customer.type ?? '' } : null, notes: v.notes ?? '',
  model: v.modelId ? { modelId: v.modelId } : {},
});

function VehicleModal({ initial, onClose }: { initial?: Vehicle; onClose: (id?: string) => void }) {
  const { t, pick } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState<VehicleFormValue>(() => (initial ? toForm(initial) : emptyVehicle()));
  const [changeModel, setChangeModel] = useState(!initial);
  const m = useMutation({
    mutationFn: () => initial ? api.patch(`/master/vehicles/${initial.id}`, vehicleBody(v, changeModel)) : api.post('/master/vehicles', vehicleBody(v, true)),
    onSuccess: (r: { id: string }) => { toast.ok(); qc.invalidateQueries({ queryKey: ['vehicles'] }); qc.invalidateQueries({ queryKey: ['vehicle'] }); onClose(r.id); }, onError: toast.error,
  });
  const modelOk = !changeModel || !!v.model.modelId || !!v.model.customModel?.name?.trim();
  return (
    <Modal open onClose={() => onClose()} size="xl" title={initial ? `${t('edit')} · ${initial.registration ?? initial.vin}` : pick('เพิ่มรถ', 'New vehicle')}
      footer={<><Button variant="secondary" onClick={() => onClose()}>{t('cancel')}</Button><Button loading={m.isPending} disabled={v.vin.trim().length < 5 || !modelOk} onClick={() => m.mutate()}>{t('save')}</Button></>}>
      {initial && !changeModel && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-line p-3">
          <div><p className="text-xs text-ink-3">{t('model')}</p><p className="font-medium">{initial.modelNameSnapshot}</p></div>
          <Button size="sm" variant="secondary" onClick={() => setChangeModel(true)}>{pick('เปลี่ยนรุ่นรถ', 'Change model')}</Button>
        </div>
      )}
      <VehicleFields v={v} set={setV} showModel={changeModel} />
    </Modal>
  );
}

function VehicleView({ id }: { id: string }) {
  const { t, L, pick, lang } = useI18n();
  const { can } = useAuth();
  const [edit, setEdit] = useState(false);
  const res = useQuery({ queryKey: ['vehicle', id], queryFn: () => api.get<VehicleDetail>(`/master/vehicles/${id}`) });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const v = res.data!;
  return (
    <div>
      <Link to="/vehicles" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-2 hover:text-ink"><ChevronLeft className="size-4" />{t('navVehicles')}</Link>
      <PageHeader title={v.registration ?? v.vin} icon={<Car className="size-5" />} subtitle={`${v.vin} · ${v.modelNameSnapshot}`}
        actions={can('vehicle.write') && <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>{t('edit')}</Button>} />
      {v.modelSourceType === 'CUSTOM' && (
        <div className="mb-4"><Notice tone="warn">{t('unverifiedModel')} — {pick('สถานะการตรวจสอบรุ่น', 'Model review status')}: <Pill value={v.customRequest?.status ?? 'PENDING_MODEL_REVIEW'} />{v.customRequest?.reviewNote ? ` · ${v.customRequest.reviewNote}` : ''}</Notice></div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t('details')}>
          <DL cols={1} items={[
            [t('model'), <span key="m" className="flex flex-wrap items-center gap-1">{v.modelNameSnapshot} <Pill value={v.modelSourceType} /></span>],
            [t('powertrain'), L(LABELS, v.powertrain)], [t('customer'), v.customer ? v.customer.name : '—'],
            [pick('เลขรถในกอง', 'Fleet number'), v.fleetNumber ?? '—'], [pick('สี', 'Color'), v.color ?? '—'],
            [v.powertrain === 'EV' ? pick('เลขมอเตอร์', 'Motor number') : pick('เลขเครื่องยนต์', 'Engine number'), (v.powertrain === 'EV' ? v.motorNumber : v.engineNumber) ?? '—'],
            ...(v.batteryInfo ? [[pick('แบตเตอรี่', 'Battery'), v.batteryInfo] as [string, string]] : []),
            [t('odometer'), v.odometer?.toLocaleString() ?? '—'],
            [pick('การรับประกัน', 'Warranty'), v.warrantyEnd ? `${fmtDate(v.warrantyStart, lang)} – ${fmtDate(v.warrantyEnd, lang)}` : '—'],
            [pick('เข้ารับบริการล่าสุด', 'Last service'), fmtDate(v.lastServiceDate, lang)],
          ]} />
        </Card>
        <Card className="lg:col-span-2" pad={false} title={`${pick('ประวัติงานซ่อม', 'Service history')} (${v.jobs.length})`}>
          <Table rows={v.jobs} rowKey={(j) => j.id} columns={[
            { key: 'no', header: t('jobNo'), render: (j) => <Link className="font-semibold text-brand hover:underline" to={`/jobs/${j.id}`}>{j.jobNo}</Link> },
            { key: 'd', header: t('receivedAt'), render: (j) => <span className="text-xs">{fmtDate(j.receivedAt, lang)}</span> },
            { key: 'c', header: t('complaint'), render: (j) => <span className="line-clamp-2 max-w-[260px] text-xs">{j.complaint}</span> },
            { key: 'r', header: pick('สาเหตุ', 'Root cause'), render: (j) => <span className="line-clamp-2 max-w-[200px] text-xs text-ink-2">{j.diagnoses.map((d) => d.failedComponent ?? d.rootCause).filter(Boolean).join(', ') || '—'}</span> },
            { key: 's', header: t('status'), render: (j) => <StatusBadge status={j.status} /> },
          ]} />
        </Card>
      </div>
      {edit && <VehicleModal initial={v} onClose={() => setEdit(false)} />}
    </div>
  );
}

export default function Vehicles() {
  const { id } = useParams();
  if (id) return <VehicleView id={id} />;
  return <VehicleList />;
}

function VehicleList() {
  const { t, L, pick, lang } = useI18n();
  const { can, me } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const res = useQuery({
    queryKey: ['vehicles', dq, page],
    queryFn: () => api.get<{ items: Vehicle[]; total: number; page: number; pageSize: number }>(`/master/vehicles${qs({ q: dq, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });
  const writable = can('vehicle.write') && !(me?.isRegional && !me.activeDealerId);
  const code = (id: string) => me?.dealers.find((d) => d.id === id)?.code;
  return (
    <div>
      <PageHeader title={t('navVehicles')} icon={<Car className="size-5" />}
        actions={writable && <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{pick('เพิ่มรถ', 'New vehicle')}</Button>} />
      <Card pad={false}>
        <div className="relative border-b border-line p-3">
          <Search className="pointer-events-none absolute left-6 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <Input className="pl-9" placeholder={pick('ค้นหา VIN ทะเบียน รุ่น เลขรถในกอง', 'Search VIN, registration, model, fleet no.')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
          <>
            <Table<Vehicle> rows={res.data!.items} rowKey={(r) => r.id} onRowClick={(r) => nav(`/vehicles/${r.id}`)} columns={[
              { key: 'reg', header: t('registration'), render: (r) => <div><p className="font-medium">{r.registration ?? '—'}</p>{me?.isRegional && <p className="text-xs text-ink-2">{code(r.dealerId)}</p>}</div> },
              { key: 'vin', header: t('vin'), render: (r) => <span className="font-mono text-xs">{r.vin}</span> },
              { key: 'm', header: t('model'), render: (r) => <div className="max-w-[220px]"><p className="truncate text-sm">{r.modelNameSnapshot}</p>{r.modelSourceType === 'CUSTOM' && <Badge tone="warn">{t('unverifiedModel')}</Badge>}</div> },
              { key: 'p', header: t('powertrain'), render: (r) => <Badge>{L(LABELS, r.powertrain)}</Badge> },
              { key: 'c', header: t('customer'), render: (r) => <span className="line-clamp-1 max-w-[200px] text-sm">{r.customer?.name ?? '—'}</span> },
              { key: 'l', header: pick('เข้ารับบริการล่าสุด', 'Last service'), render: (r) => <span className="text-xs">{fmtDate(r.lastServiceDate, lang)}</span> },
            ]} />
            <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
          </>
        )}
      </Card>
      {creating && <VehicleModal onClose={(id) => { setCreating(false); if (id) nav(`/vehicles/${id}`); }} />}
    </div>
  );
}
