import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertOctagon, ArrowRight, ArrowRightLeft, Bell, Car, ChevronLeft, Factory, History, Repeat2, Send, User } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n, STATUS, LABELS, COMPLAINT_CATS, ALERT_TYPES } from '../lib/i18n';
import { fmtDate, fmtDateTime, fromLocalInput, relTime, toLocalInput } from '../lib/format';
import { AgingBadge, Badge, Button, Card, DL, ErrorBox, Field, Input, Loading, Modal, Notice, Pill, Select, StatusBadge, Tabs, Textarea } from '../components/ui';
import { Attachments } from '../components/pickers';
import { DelaysSection, DiagnosisSection, FollowUpList, PartsSection, QcDeliverySection, RepairSection, useJobMutate, WarrantySection, type Job } from './jobSections';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Tab = 'overview' | 'diagnosis' | 'repair' | 'parts' | 'delays' | 'qc' | 'warranty' | 'followup' | 'files' | 'history';

const FLOW = ['VEHICLE_RECEIVED', 'UNDER_DIAGNOSIS', 'WAITING_PARTS', 'UNDER_REPAIR', 'REPAIR_COMPLETED', 'QUALITY_CONTROL', 'WAITING_DELIVERY', 'DELIVERED'];

export default function JobDetail() {
  const { id } = useParams();
  const { t, lang, L } = useI18n();
  const { can, me } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) ?? 'overview';
  const setTab = (v: Tab) => setSp({ tab: v }, { replace: true });
  const q = useQuery<Job>({ queryKey: ['job', id], queryFn: () => api.get(`/jobs/${id}`) });
  const run = useJobMutate(id!);
  const th = lang === 'th';
  const [statusOpen, setStatusOpen] = useState<string | null>(null);
  const [remarks, setRemarks] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [transfer, setTransfer] = useState<{ toCenterId: string; reason: string } | null>(null);
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api.get('/master/lookups') });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={() => void q.refetch()} />;
  const job = q.data;
  const open = !['DELIVERED', 'CANCELLED'].includes(job.status);
  const writable = open && job.status !== 'DRAFT' ? true : job.status === 'DRAFT';
  const flowIdx = Math.max(FLOW.indexOf(job.status), job.status === 'DELIVERED' ? FLOW.length - 1 : -1);
  const openAlerts = job.alerts.filter((a: any) => a.resolution === 'OPEN');

  const doStatus = async () => {
    if (!statusOpen) return;
    if (await run(() => api.post(`/jobs/${job.id}/status`, { status: statusOpen, remarks: remarks || null }))) { setStatusOpen(null); setRemarks(''); }
  };

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'overview', label: t('overview') },
    { key: 'diagnosis', label: t('diagnosis'), count: job.diagnoses.length },
    { key: 'repair', label: t('repair'), count: job.tasks.length },
    { key: 'parts', label: t('parts'), count: job.ros.length },
    { key: 'delays', label: t('delays'), count: job.delays.filter((d: any) => !d.resolvedAt).length },
    { key: 'qc', label: `${t('qc')} / ${t('delivery')}` },
    { key: 'warranty', label: t('navWarranty'), count: job.warranty.length },
    { key: 'followup', label: t('followUp'), count: job.followUps.length },
    { key: 'files', label: t('attachments'), count: job.attachments?.length },
    { key: 'history', label: t('history') },
  ];

  return (
    <div>
      <Link to="/jobs" className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-ink-2 hover:text-ink"><ChevronLeft className="size-4" />{t('navJobs')}</Link>

      {/* Header */}
      <div className="card-premium mb-5 p-5 animate-fade-up sm:p-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-premium text-brand-2 shadow-lift hairline-top"><Car className="size-7" /></div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold tracking-tight text-ink tabular">{job.jobNo}</h1>
              <StatusBadge status={job.status} />
              {open && job.status !== 'DRAFT' && <AgingBadge days={job.agingDays} />}
              {job.vehicleDown && <Badge tone="crit" icon={<AlertOctagon className="size-3.5" />}>{t('vehicleDown')}</Badge>}
              {job.priority !== 'NORMAL' && <Pill value={job.priority} />}
              {job.repeats?.some((r: any) => r.status !== 'DISMISSED') && <Badge tone="warn" icon={<Repeat2 className="size-3.5" />}>{th ? 'อาจเป็นงานซ่อมซ้ำ' : 'Repeat candidate'}</Badge>}
              {me?.isRegional && <Badge>{job.dealer.code}</Badge>}
            </div>
            <p className="mt-1 text-lg font-semibold text-ink">{job.vehicle.registration ?? '—'} <span className="text-sm font-normal text-ink-2">· {job.vehicle.vin}</span></p>
            <p className="text-sm text-ink-2">{job.modelNameSnapshot ?? job.vehicle.modelNameSnapshot} {job.modelSourceSnapshot === 'CUSTOM' && <Badge tone="warn">{t('unverifiedModel')}</Badge>} · {L(LABELS, job.vehicle.powertrain)} · <span className="inline-flex items-center gap-1"><User className="size-3.5" />{job.customer?.name ?? '—'}</span></p>
          </div>
          <div className="flex flex-wrap gap-2 no-print">
            {job.status === 'DRAFT' && can('job.create') && <Button icon={<Send className="size-4" />} onClick={() => run(() => api.post(`/jobs/${job.id}/submit`), th ? 'ยืนยันรับรถแล้ว' : 'Reception submitted')}>{th ? 'ยืนยันรับรถ' : 'Submit reception'}</Button>}
            {open && can('job.update') && <Button variant="secondary" onClick={() => setEditOpen(true)}>{t('edit')}</Button>}
            {open && can('job.update') && (lookups.data?.serviceCenters?.length ?? 0) > 1 && <Button variant="secondary" icon={<ArrowRightLeft className="size-4" />} onClick={() => setTransfer({ toCenterId: '', reason: '' })}>{th ? 'ย้ายศูนย์ซ่อม' : 'Transfer'}</Button>}
          </div>
        </div>

        {/* Status flow */}
        {job.status !== 'DRAFT' && job.status !== 'CANCELLED' && (
          <div className="scroll-thin mt-5 overflow-x-auto">
            <ol className="flex min-w-[720px] items-center">
              {FLOW.map((s, i) => (
                <li key={s} className="flex flex-1 items-center">
                  <div className="flex flex-col items-center gap-1">
                    <span className={clsx('grid size-7 place-items-center rounded-full text-xs font-bold transition', i < flowIdx || job.status === 'DELIVERED' ? 'bg-ok text-white' : i === flowIdx ? 'bg-brand-grad text-white shadow-glow ring-4 ring-brand/15' : 'bg-surface-2 text-ink-3')}>{i + 1}</span>
                    <span className={clsx('whitespace-nowrap text-[11px] font-semibold', i === flowIdx ? 'text-brand' : 'text-ink-3')}>{L(STATUS, s)}</span>
                  </div>
                  {i < FLOW.length - 1 && <span className={clsx('mx-1 h-0.5 flex-1 rounded', i < flowIdx ? 'bg-ok' : 'bg-line')} />}
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Allowed transitions */}
        {open && job.status !== 'DRAFT' && can('job.status') && job.allowedTransitions?.length > 0 && (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4 no-print">
            <span className="text-sm font-semibold text-ink-2">{t('moveTo')}:</span>
            {job.allowedTransitions.filter((s: string) => s !== 'DELIVERED' && (s !== 'CANCELLED' || can('job.cancel'))).map((s: string) => (
              <Button key={s} size="sm" variant={s === 'CANCELLED' ? 'ghost' : 'subtle'} className={s === 'CANCELLED' ? 'text-crit' : ''} onClick={() => setStatusOpen(s)}>
                <ArrowRight className="size-3.5" />{L(STATUS, s)}
              </Button>
            ))}
          </div>
        )}
      </div>

      {openAlerts.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-warn/25 bg-warn/[0.06] px-4 py-3 animate-fade-up">
          <span className="mr-1 flex items-center gap-1.5 text-sm font-semibold text-ink"><Bell className="size-4 text-warn" />{th ? 'ต้องทำ' : 'To do'}</span>
          {openAlerts.map((a: any) => (
            <Link key={a.id} to="/alerts" title={`${a.title} — ${a.recommendedAction ?? ''}`}
              className={clsx('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold transition hover:brightness-95', a.priority === 'CRITICAL' ? 'bg-crit/12 text-crit' : 'bg-surface text-ink shadow-[0_1px_2px_rgb(11_19_36/0.06)]')}>
              <span className={clsx('size-1.5 rounded-full', a.priority === 'CRITICAL' ? 'bg-crit' : 'bg-warn')} />{L(ALERT_TYPES, a.type)}
            </Link>
          ))}
        </div>
      )}

      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      <div className="animate-fade">
        {tab === 'overview' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title={th ? 'ข้อมูลการรับรถ' : 'Reception'} className="lg:col-span-2">
              <DL cols={3} items={[
                [t('receivedAt'), fmtDateTime(job.receivedAt, lang)], [t('advisor'), job.staff?.find((s: any) => s.id === job.advisorId)?.fullName], [t('expectedDelivery'), fmtDateTime(job.expectedDeliveryAt, lang)],
                [t('complaintCategory'), L(COMPLAINT_CATS, job.complaintCategory)], [th ? 'ความถี่' : 'Frequency', job.frequency], [th ? 'ไฟเตือน' : 'Warning lights', job.warningLights],
                [t('odometer'), job.inspection?.odometer?.toLocaleString() ?? job.odometer?.toLocaleString()], [th ? 'น้ำมัน / SoC' : 'Fuel / SoC', job.inspection?.fuelLevel ?? (job.inspection?.socPercent != null ? `${job.inspection.socPercent}%` : null)], [th ? 'ศูนย์ซ่อม' : 'Service center', job.serviceCenter?.name],
              ]} />
              <div className="mt-4 rounded-xl bg-surface-2 p-3"><p className="text-xs text-ink-2">{t('complaint')}</p><p className="mt-1 whitespace-pre-wrap text-ink">{job.complaint}</p></div>
              {job.customerRequest && <p className="mt-2 text-sm text-ink-2">{th ? 'ความต้องการลูกค้า' : 'Customer request'}: {job.customerRequest}</p>}
              {job.inspection && <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                <div><p className="text-xs text-ink-2">{th ? 'สภาพภายนอก / ความเสียหายเดิม' : 'Exterior / existing damage'}</p><p className="text-ink">{[job.inspection.exteriorCondition, job.inspection.existingDamage].filter(Boolean).join(' · ') || '—'}</p></div>
                <div><p className="text-xs text-ink-2">{th ? 'อุปกรณ์ในรถ' : 'Accessories'}</p><p className="text-ink">{(job.inspection.accessories ?? []).join(', ') || '—'}</p></div>
                {job.inspection.customerSignature && <div><p className="text-xs text-ink-2">{t('signature')}</p><img src={job.inspection.customerSignature} alt="signature" className="mt-1 h-20 rounded border border-line bg-white" /></div>}
              </div>}
            </Card>
            <div className="space-y-4">
              <Card title={th ? 'สถานะปัจจุบัน' : 'Current state'}>
                <DL cols={1} items={[
                  [th ? 'อายุงาน (นับจากวันรับรถ)' : 'Aging (from reception)', open ? <AgingBadge key="a" days={job.agingDays} /> : `${th ? 'ปิดงานเมื่อ' : 'Closed'} ${fmtDate(job.closedAt, lang)}`],
                  [th ? 'เปลี่ยนสถานะล่าสุด' : 'Status changed', relTime(job.statusChangedAt, lang)], [t('lastUpdate'), relTime(job.lastProgressAt, lang)],
                  [th ? 'การสนับสนุนจากโรงงาน' : 'Factory support', <FactorySupport key="f" job={job} />],
                  ['FOTON RO', job.ros.map((r: any) => r.roNumber).join(', ') || '—'],
                  [th ? 'เหตุล่าช้าที่ยังเปิด' : 'Open delays', job.delays.filter((d: any) => !d.resolvedAt).map((d: any) => d.categoryCode).join(', ') || '—'],
                ]} />
              </Card>
              {job.repeats?.length > 0 && <Card title={th ? 'งานซ่อมก่อนหน้าที่เกี่ยวข้อง' : 'Related previous repair'}>{job.repeats.map((r: any) => <Link key={r.id} to={`/jobs/${r.previousJobId}`} className="block text-sm text-brand">{r.previousJob?.jobNo ?? r.previousJobId.slice(0, 8)} · <Pill value={r.status} /></Link>)}</Card>}
            </div>
            <Card title={th ? 'รูปภาพตอนรับรถ' : 'Reception photos'} className="lg:col-span-3"><Attachments entityType="RECEPTION" entityId={job.id} canUpload={open && can('attachment.upload')} /></Card>
          </div>
        )}
        {tab === 'diagnosis' && <DiagnosisSection job={job} writable={writable} />}
        {tab === 'repair' && <RepairSection job={job} writable={writable} />}
        {tab === 'parts' && <PartsSection job={job} writable={writable} />}
        {tab === 'delays' && <DelaysSection job={job} writable={writable} />}
        {tab === 'qc' && <QcDeliverySection job={job} writable={writable} />}
        {tab === 'warranty' && <WarrantySection job={job} />}
        {tab === 'followup' && <FollowUpList job={job} />}
        {tab === 'files' && <Card><Attachments entityType="JOB" entityId={job.id} canUpload={can('attachment.upload')} /></Card>}
        {tab === 'history' && (
          <Card title={<span className="flex items-center gap-2"><History className="size-4 text-ink-3" />{th ? 'ประวัติสถานะ (ไม่สามารถแก้ไขได้)' : 'Status history (immutable)'}</span>}>
            <ol className="relative space-y-4 border-l-2 border-line pl-5">
              {[...job.statusHistory].reverse().map((h: any) => (
                <li key={h.id} className="relative">
                  <span className="absolute -left-[27px] top-1 size-3 rounded-full border-2 border-surface bg-brand" />
                  <p className="text-sm text-ink">{h.fromStatus ? <>{L(STATUS, h.fromStatus)} → </> : null}<span className="font-semibold">{L(STATUS, h.toStatus)}</span></p>
                  <p className="text-xs text-ink-2">{fmtDateTime(h.changedAt, lang)} · {job.staff?.find((s: any) => s.id === h.changedById)?.fullName ?? '—'}</p>
                  {h.remarks && <p className="text-xs text-ink-2">{h.remarks}</p>}
                </li>
              ))}
            </ol>
            {job.transfers?.length > 0 && <div className="mt-4 border-t border-line pt-3 text-sm">{job.transfers.map((x: any) => <p key={x.id}>{fmtDateTime(x.transferredAt, lang)} — {th ? 'ย้ายศูนย์ซ่อม' : 'Transferred'}: {x.reason}</p>)}</div>}
          </Card>
        )}
      </div>

      <Modal open={!!statusOpen} onClose={() => setStatusOpen(null)} title={`${t('changeStatus')} → ${L(STATUS, statusOpen)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setStatusOpen(null)}>{t('cancel')}</Button><Button variant={statusOpen === 'CANCELLED' ? 'danger' : 'primary'} disabled={statusOpen === 'CANCELLED' && remarks.trim().length < 3} onClick={doStatus}>{t('confirm')}</Button></>}>
        <Notice>{th ? 'อายุงานยังคงนับจากวันรับรถเดิม การเปลี่ยนสถานะจะไม่รีเซ็ตอายุงาน' : 'Aging continues from the original reception date; status changes never reset it.'}</Notice>
        <Field label={statusOpen === 'CANCELLED' ? `${t('reason')} (${t('required')})` : t('remarks')} className="mt-3"><Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
      </Modal>
      {editOpen && <EditJob job={job} onClose={() => setEditOpen(false)} />}
      <Modal open={!!transfer} onClose={() => setTransfer(null)} title={th ? 'ย้ายศูนย์ซ่อม' : 'Transfer to service center'} size="sm"
        footer={<><Button variant="secondary" onClick={() => setTransfer(null)}>{t('cancel')}</Button><Button disabled={!transfer?.toCenterId || (transfer?.reason.length ?? 0) < 3} onClick={async () => { if (transfer && await run(() => api.post(`/jobs/${job.id}/transfer`, transfer))) setTransfer(null); }}>{t('confirm')}</Button></>}>
        {transfer && <div className="space-y-3">
          <Field label={th ? 'ไปยัง' : 'To'}><Select value={transfer.toCenterId} onChange={(e) => setTransfer({ ...transfer, toCenterId: e.target.value })}><option value="">—</option>{(lookups.data?.serviceCenters ?? []).filter((s: any) => s.id !== job.serviceCenterId && s.dealerId === job.dealerId).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label={t('reason')}><Input value={transfer.reason} onChange={(e) => setTransfer({ ...transfer, reason: e.target.value })} /></Field>
        </div>}
      </Modal>
    </div>
  );
}

function FactorySupport({ job }: { job: Job }) {
  const { lang, L } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const [ref, setRef] = useState(job.factorySupportRef ?? '');
  const edit = can('diagnosis.write') && !job.closedAt;
  if (!edit) return <span><Pill value={job.factorySupportStatus} /> {job.factorySupportRef}</span>;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Factory className="size-4 text-ink-3" />
      <Select className="h-8 w-auto text-xs" value={job.factorySupportStatus} onChange={(e) => run(() => api.post(`/jobs/${job.id}/factory-support`, { status: e.target.value, ref: ref || null }))}>
        {['NOT_REQUIRED', 'REQUESTED', 'IN_PROGRESS', 'RESOLVED'].map((s) => <option key={s} value={s}>{L({ ...LABELS, RESOLVED: ['แก้ไขแล้ว', 'Resolved'] }, s)}</option>)}
      </Select>
      <Input className="h-8 w-28 text-xs" placeholder={lang === 'th' ? 'เลขอ้างอิง' : 'Ref'} value={ref} onChange={(e) => setRef(e.target.value)} onBlur={() => ref !== (job.factorySupportRef ?? '') && run(() => api.post(`/jobs/${job.id}/factory-support`, { status: job.factorySupportStatus, ref: ref || null }))} />
    </div>
  );
}

function EditJob({ job, onClose }: { job: Job; onClose: () => void }) {
  const { t, lang, L } = useI18n();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const [f, setF] = useState({ complaint: job.complaint, priority: job.priority, vehicleDown: job.vehicleDown, expectedDeliveryAt: toLocalInput(job.expectedDeliveryAt), customerRequest: job.customerRequest ?? '', warningLights: job.warningLights ?? '', receivedAt: toLocalInput(job.receivedAt) });
  const save = async () => {
    const body: Record<string, unknown> = { complaint: f.complaint, priority: f.priority, vehicleDown: f.vehicleDown, expectedDeliveryAt: f.expectedDeliveryAt ? fromLocalInput(f.expectedDeliveryAt) : null, customerRequest: f.customerRequest || null, warningLights: f.warningLights || null };
    if (job.status === 'DRAFT') body.receivedAt = fromLocalInput(f.receivedAt);
    if (await run(() => api.patch(`/jobs/${job.id}`, body))) onClose();
  };
  return (
    <Modal open onClose={onClose} title={`${t('edit')} ${job.jobNo}`} size="lg" footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button onClick={save}>{t('save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('receivedAt')} hint={job.status === 'DRAFT' ? undefined : (th ? 'ไม่สามารถแก้ไขหลังยืนยันรับรถ (ใช้เป็นจุดเริ่มนับอายุงาน)' : 'Locked after submission (it is the aging clock)')}><Input type="datetime-local" disabled={job.status !== 'DRAFT'} value={f.receivedAt} onChange={(e) => setF({ ...f, receivedAt: e.target.value })} /></Field>
        <Field label={t('expectedDelivery')}><Input type="datetime-local" value={f.expectedDeliveryAt} onChange={(e) => setF({ ...f, expectedDeliveryAt: e.target.value })} /></Field>
        <Field label={t('complaint')} className="sm:col-span-2"><Textarea value={f.complaint} onChange={(e) => setF({ ...f, complaint: e.target.value })} /></Field>
        <Field label={t('priority')}><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['LOW', 'NORMAL', 'HIGH', 'CRITICAL'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}</Select></Field>
        <Field label={th ? 'ไฟเตือน' : 'Warning lights'}><Input value={f.warningLights} onChange={(e) => setF({ ...f, warningLights: e.target.value })} /></Field>
        <Field label={th ? 'ความต้องการลูกค้า' : 'Customer request'} className="sm:col-span-2"><Input value={f.customerRequest} onChange={(e) => setF({ ...f, customerRequest: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm font-semibold text-ink sm:col-span-2"><input type="checkbox" className="size-4" checked={f.vehicleDown} onChange={(e) => setF({ ...f, vehicleDown: e.target.checked })} />{t('vehicleDown')}</label>
      </div>
    </Modal>
  );
}
