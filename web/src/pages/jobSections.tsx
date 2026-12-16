import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Boxes, CheckCircle2, CircleDashed, ClipboardCheck, Factory, PackageCheck, Plus, ShieldCheck, Stethoscope, Truck, Wrench, XCircle, PhoneCall } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n, LABELS } from '../lib/i18n';
import { bkkToday, fmtDate, fmtDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import { Badge, Button, Card, Checkbox, DL, Empty, Field, Input, Modal, Notice, Pill, Select, Textarea, useToast } from '../components/ui';
import { SignaturePad } from '../components/pickers';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Job = any;

export function useJobMutate(jobId: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return async (fn: () => Promise<unknown>, okText?: string) => {
    try {
      const r = await fn();
      toast.ok(okText);
      await Promise.all([qc.invalidateQueries({ queryKey: ['job', jobId] }), qc.invalidateQueries({ queryKey: ['jobs'] }), qc.invalidateQueries({ queryKey: ['snapshot'] })]);
      return r ?? true;
    } catch (e) { toast.error(e); return false; }
  };
}

function staffName(job: Job, id: string | null | undefined) { return job.staff?.find((s: { id: string }) => s.id === id)?.fullName ?? '—'; }
function StaffSelect({ job, value, onChange, roles }: { job: Job; value: string; onChange: (v: string) => void; roles?: string[] }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {(job.staff ?? []).filter((s: { role: string }) => !roles || roles.includes(s.role)).map((s: { id: string; fullName: string }) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
    </Select>
  );
}
const TECH_ROLES = ['TECHNICIAN', 'WORKSHOP_SUPERVISOR', 'DEALER_SERVICE_MANAGER'];

function SectionHead({ icon, title, action }: { icon: ReactNode; title: ReactNode; action?: ReactNode }) {
  return <div className="mb-3 flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-base font-bold text-ink"><span className="text-ink-3">{icon}</span>{title}</h3>{action}</div>;
}

/* ═════════ Diagnosis ═════════ */
export function DiagnosisSection({ job, writable }: { job: Job; writable: boolean }) {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ technicianId: '', dtc: '', procedure: '', findings: '', measurements: '', rootCause: '', failedComponent: '', result: '', recommendedRepair: '', notes: '', factorySupportRequired: false });
  const save = async () => {
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v === '' ? null : v]));
    if (await run(() => api.post(`/jobs/${job.id}/diagnoses`, body))) setOpen(false);
  };
  return (
    <div>
      <Notice>{th ? 'อาการที่ลูกค้าแจ้ง' : 'Customer complaint'}: <span className="font-semibold">{job.complaint}</span></Notice>
      <div className="mt-4">
        <SectionHead icon={<Stethoscope className="size-4" />} title={th ? 'ผลการวินิจฉัยของช่าง' : 'Technician diagnosis'}
          action={writable && can('diagnosis.write') && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>{t('add')}</Button>} />
        {!job.diagnoses.length ? <Empty title={th ? 'ยังไม่มีการวินิจฉัย' : 'No diagnosis recorded yet'} /> : (
          <div className="space-y-3">
            {job.diagnoses.map((d: any) => (
              <Card key={d.id} title={<span className="flex items-center gap-2">{d.failedComponent ?? (th ? 'การวินิจฉัย' : 'Diagnosis')}{d.factorySupportRequired && <Badge tone="warn" icon={<Factory className="size-3" />}>{th ? 'ต้องการโรงงานสนับสนุน' : 'Factory support'}</Badge>}</span>}
                subtitle={`${fmtDateTime(d.diagnosedAt, lang)} · ${staffName(job, d.technicianId)}`}>
                <DL cols={2} items={[
                  ['DTC', d.dtc], [th ? 'ขั้นตอนตรวจ' : 'Procedure', d.procedure], [th ? 'สิ่งที่พบ' : 'Findings', d.findings], [th ? 'ค่าที่วัดได้' : 'Measurements', d.measurements],
                  [th ? 'สาเหตุที่แท้จริง' : 'Root cause', d.rootCause], [th ? 'ผลการตรวจ' : 'Result', d.result], [th ? 'แนวทางซ่อม' : 'Recommended repair', d.recommendedRepair], [t('remarks'), d.notes],
                ]} />
              </Card>
            ))}
          </div>
        )}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={th ? 'บันทึกผลการวินิจฉัย' : 'Record diagnosis'} size="lg"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button onClick={save}>{t('save')}</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('technician')}><StaffSelect job={job} value={f.technicianId} onChange={(v) => setF({ ...f, technicianId: v })} roles={TECH_ROLES} /></Field>
          <Field label="DTC"><Input value={f.dtc} onChange={(e) => setF({ ...f, dtc: e.target.value })} placeholder="P0299, U0100…" /></Field>
          <Field label={th ? 'ขั้นตอนการตรวจ' : 'Diagnostic procedure'} className="sm:col-span-2"><Textarea value={f.procedure} onChange={(e) => setF({ ...f, procedure: e.target.value })} /></Field>
          <Field label={th ? 'สิ่งที่พบ' : 'Findings'} className="sm:col-span-2"><Textarea value={f.findings} onChange={(e) => setF({ ...f, findings: e.target.value })} /></Field>
          <Field label={th ? 'ค่าที่วัดได้' : 'Measurements'}><Input value={f.measurements} onChange={(e) => setF({ ...f, measurements: e.target.value })} /></Field>
          <Field label={th ? 'ชิ้นส่วนที่เสีย' : 'Failed component'}><Input value={f.failedComponent} onChange={(e) => setF({ ...f, failedComponent: e.target.value })} /></Field>
          <Field label={th ? 'สาเหตุที่แท้จริง' : 'Root cause'}><Input value={f.rootCause} onChange={(e) => setF({ ...f, rootCause: e.target.value })} /></Field>
          <Field label={th ? 'ผลการตรวจ' : 'Result'}><Input value={f.result} onChange={(e) => setF({ ...f, result: e.target.value })} /></Field>
          <Field label={th ? 'แนวทางการซ่อม' : 'Recommended repair'} className="sm:col-span-2"><Textarea value={f.recommendedRepair} onChange={(e) => setF({ ...f, recommendedRepair: e.target.value })} /></Field>
          <Field label={t('remarks')} className="sm:col-span-2"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
          <Checkbox label={th ? 'ต้องการการสนับสนุนทางเทคนิคจากโรงงาน FOTON' : 'Requires FOTON factory technical support'} checked={f.factorySupportRequired} onChange={(v) => setF({ ...f, factorySupportRequired: v })} />
        </div>
      </Modal>
    </div>
  );
}

/* ═════════ Repair tasks ═════════ */
const TASK_TYPES: Record<string, [string, string]> = {
  PART_REPLACEMENT: ['เปลี่ยนอะไหล่', 'Part replacement'], MECHANICAL_REPAIR: ['ซ่อมเครื่องกล', 'Mechanical repair'], ELECTRICAL_REPAIR: ['ซ่อมไฟฟ้า', 'Electrical repair'],
  ADJUSTMENT: ['ปรับตั้ง', 'Adjustment'], SOFTWARE_UPDATE: ['อัปเดตซอฟต์แวร์', 'Software update'], PROGRAMMING: ['โปรแกรม', 'Programming'], CALIBRATION: ['คาลิเบรต', 'Calibration'],
  INSPECTION: ['ตรวจสอบ', 'Inspection'], OTHER: ['อื่น ๆ', 'Other'],
};
export function RepairSection({ job, writable }: { job: Job; writable: boolean }) {
  const { t, lang, L } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ type: 'PART_REPLACEMENT', description: '', technicianId: '', status: 'PENDING', remarks: '', parts: '' });
  const editable = writable && can('repair.write');
  const save = async () => {
    const partsUsed = f.parts.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [pn, qty, ...d] = l.split(/[,;\t]/).map((x) => x.trim()); return { partNumber: pn, qty: Number(qty) || 1, description: d.join(' ') || undefined }; });
    if (await run(() => api.post(`/jobs/${job.id}/tasks`, { type: f.type, description: f.description, technicianId: f.technicianId || null, status: f.status, remarks: f.remarks || null, partsUsed: partsUsed.length ? partsUsed : undefined }))) {
      setOpen(false); setF({ ...f, description: '', remarks: '', parts: '' });
    }
  };
  const setStatus = (id: string, status: string) => run(() => api.patch(`/jobs/tasks/${id}`, { status }));
  return (
    <div>
      <SectionHead icon={<Wrench className="size-4" />} title={th ? 'งานซ่อม' : 'Repair tasks'} action={editable && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>{t('add')}</Button>} />
      {!job.tasks.length ? <Empty title={th ? 'ยังไม่มีงานซ่อม' : 'No repair tasks yet'} /> : (
        <div className="space-y-2">
          {job.tasks.map((x: any) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3">
              <span className={clsx('grid size-9 place-items-center rounded-lg', x.status === 'DONE' ? 'bg-ok/10 text-ok' : x.status === 'IN_PROGRESS' ? 'bg-brand/10 text-brand' : 'bg-surface-2 text-ink-3')}>
                {x.status === 'DONE' ? <CheckCircle2 className="size-5" /> : x.status === 'CANCELLED' ? <XCircle className="size-5" /> : x.status === 'IN_PROGRESS' ? <Wrench className="size-5" /> : <CircleDashed className="size-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{x.description}</p>
                <p className="text-xs text-ink-2">{L(TASK_TYPES, x.type)} · {staffName(job, x.technicianId)} {x.startedAt && `· ${th ? 'เริ่ม' : 'start'} ${fmtDateTime(x.startedAt, lang)}`} {x.completedAt && `· ${th ? 'เสร็จ' : 'done'} ${fmtDateTime(x.completedAt, lang)}`}</p>
                {Array.isArray(x.partsUsed) && x.partsUsed.length > 0 && <p className="mt-1 text-xs text-ink-2">{th ? 'อะไหล่ที่ใช้' : 'Parts used'}: {x.partsUsed.map((p: any) => `${p.partNumber} ×${p.qty}`).join(', ')}</p>}
              </div>
              <Pill value={x.status} />
              {editable && x.status !== 'DONE' && x.status !== 'CANCELLED' && (
                <div className="flex gap-1">
                  {x.status === 'PENDING' && <Button size="sm" variant="subtle" onClick={() => setStatus(x.id, 'IN_PROGRESS')}>{th ? 'เริ่มงาน' : 'Start'}</Button>}
                  <Button size="sm" variant="subtle" onClick={() => setStatus(x.id, 'DONE')}>{th ? 'เสร็จแล้ว' : 'Done'}</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={th ? 'เพิ่มงานซ่อม' : 'Add repair task'} size="lg"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button disabled={f.description.trim().length < 2} onClick={save}>{t('save')}</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={th ? 'ประเภทงาน' : 'Task type'}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.keys(TASK_TYPES).map((k) => <option key={k} value={k}>{L(TASK_TYPES, k)}</option>)}</Select></Field>
          <Field label={t('technician')}><StaffSelect job={job} value={f.technicianId} onChange={(v) => setF({ ...f, technicianId: v })} roles={TECH_ROLES} /></Field>
          <Field label={t('details')} required className="sm:col-span-2"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <Field label={t('status')}><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['PENDING', 'IN_PROGRESS', 'DONE'].map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}</Select></Field>
          <Field label={t('remarks')}><Input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
          <Field label={th ? 'อะไหล่ที่ใช้ (บรรทัดละรายการ: รหัส, จำนวน, รายละเอียด)' : 'Parts used (one per line: part no, qty, description)'} className="sm:col-span-2"><Textarea className="font-mono text-xs" value={f.parts} onChange={(e) => setF({ ...f, parts: e.target.value })} placeholder="1104010-T0000, 1, Oil filter" /></Field>
        </div>
      </Modal>
    </div>
  );
}

/* ═════════ Parts & FOTON RO ═════════ */
const RO_STATUSES = ['SUBMITTED', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'BACKORDERED', 'DELAYED', 'CANCELLED'];
export function PartsSection({ job, writable }: { job: Job; writable: boolean }) {
  const { t, lang, L } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const editable = writable && can('parts.write');
  const [roOpen, setRoOpen] = useState(false);
  const [ro, setRo] = useState({ roNumber: '', submittedAt: toLocalInput(new Date()), expectedArrivalAt: '', remarks: '', lines: [{ partNumber: '', description: '', qtyOrdered: '1' }] });
  const [recv, setRecv] = useState<{ line: any; ro: any } | null>(null);
  const [rq, setRq] = useState({ qty: '1', receivedAt: toLocalInput(new Date()), notes: '' });
  const [poOpen, setPoOpen] = useState<string | null>(null);
  const [po, setPo] = useState({ poNumber: '', poDate: bkkToday(), supplier: '', partNumber: '', quantity: '1', expectedArrivalAt: '', remarks: '' });
  const [edit, setEdit] = useState<any>(null);

  const saveRo = async () => {
    const body = { roNumber: ro.roNumber, submittedAt: fromLocalInput(ro.submittedAt), expectedArrivalAt: ro.expectedArrivalAt ? fromLocalInput(ro.expectedArrivalAt) : null, remarks: ro.remarks || null,
      lines: ro.lines.filter((l) => l.partNumber.trim()).map((l) => ({ partNumber: l.partNumber, description: l.description || null, qtyOrdered: Number(l.qtyOrdered) })) };
    if (await run(() => api.post(`/parts/jobs/${job.id}/ros`, body))) { setRoOpen(false); setRo({ roNumber: '', submittedAt: toLocalInput(new Date()), expectedArrivalAt: '', remarks: '', lines: [{ partNumber: '', description: '', qtyOrdered: '1' }] }); }
  };
  const saveRecv = async () => {
    if (!recv) return;
    if (await run(() => api.post(`/parts/lines/${recv.line.id}/deliveries`, { qty: Number(rq.qty), receivedAt: fromLocalInput(rq.receivedAt), notes: rq.notes || null }))) setRecv(null);
  };
  const savePo = async () => {
    if (await run(() => api.post('/parts/pos', { ...po, roId: poOpen === 'none' ? null : poOpen, jobId: job.id, quantity: Number(po.quantity), poDate: new Date(`${po.poDate}T09:00:00+07:00`).toISOString(), expectedArrivalAt: po.expectedArrivalAt ? new Date(`${po.expectedArrivalAt}T09:00:00+07:00`).toISOString() : null, remarks: po.remarks || null }))) setPoOpen(null);
  };
  const saveEdit = async () => {
    if (await run(() => api.patch(`/parts/ros/${edit.id}`, { status: edit.status, expectedArrivalAt: edit.expectedArrivalAt ? fromLocalInput(edit.expectedArrivalAt) : null, confirmedAt: edit.confirmedAt ? fromLocalInput(edit.confirmedAt) : null, shippedAt: edit.shippedAt ? fromLocalInput(edit.shippedAt) : null, remarks: edit.remarks || null }))) setEdit(null);
  };

  return (
    <div>
      <SectionHead icon={<Boxes className="size-4" />} title="FOTON RO" action={editable && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setRoOpen(true)}>{th ? 'บันทึก FOTON RO' : 'Record FOTON RO'}</Button>} />
      {!job.ros.length ? <Empty title={th ? 'ยังไม่มี FOTON RO' : 'No FOTON RO recorded'} hint={t('roHint')} /> : (
        <div className="space-y-3">
          {job.ros.map((r: any) => {
            const ordered = r.lines.reduce((s: number, l: any) => s + l.qtyOrdered, 0);
            const received = r.lines.reduce((s: number, l: any) => s + l.deliveries.reduce((a: number, d: any) => a + d.qty, 0), 0);
            return (
              <Card key={r.id} title={<span className="flex items-center gap-2"><span className="tabular">{r.roNumber}</span><Pill value={r.status} /></span>}
                subtitle={`${th ? 'ส่งคำสั่ง' : 'Submitted'} ${fmtDateTime(r.submittedAt, lang)} · ${th ? 'ยืนยัน' : 'Confirmed'} ${fmtDate(r.confirmedAt, lang)} · ${th ? 'จัดส่ง' : 'Shipped'} ${fmtDate(r.shippedAt, lang)} · ETA ${fmtDate(r.expectedArrivalAt, lang)}`}
                actions={editable && <Button size="sm" variant="ghost" onClick={() => setEdit({ id: r.id, status: r.status, expectedArrivalAt: toLocalInput(r.expectedArrivalAt), confirmedAt: toLocalInput(r.confirmedAt), shippedAt: toLocalInput(r.shippedAt), remarks: r.remarks ?? '' })}>{t('edit')}</Button>}>
                <div className="mb-2 h-2 overflow-hidden rounded-full bg-surface-2" title={`${received}/${ordered}`}><div className="h-full rounded-full bg-ok transition-all" style={{ width: `${ordered ? (received / ordered) * 100 : 0}%` }} /></div>
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-ink-2"><th className="py-1">{t('partNumber')}</th><th>{t('details')}</th><th className="text-right">{t('qtyOrdered')}</th><th className="text-right">{t('qtyReceived')}</th><th className="text-right">{t('outstanding')}</th><th /></tr></thead>
                  <tbody>
                    {r.lines.map((l: any) => {
                      const got = l.deliveries.reduce((a: number, d: any) => a + d.qty, 0);
                      return (
                        <tr key={l.id} className="border-t border-line/70">
                          <td className="py-1.5 font-semibold tabular">{l.partNumber} {l.incorrectPart && <Badge tone="crit" icon={<AlertTriangle className="size-3" />}>{th ? 'ผิดรุ่น' : 'Incorrect'}</Badge>}</td>
                          <td className="text-xs text-ink-2">{l.description}{l.deliveries.length > 0 && <span className="block">{l.deliveries.map((d: any) => `${fmtDate(d.receivedAt, lang)}: ${d.qty}`).join(' · ')}</span>}</td>
                          <td className="text-right tabular">{l.qtyOrdered}</td>
                          <td className="text-right tabular">{got}</td>
                          <td className={clsx('text-right font-semibold tabular', l.qtyOrdered - got > 0 ? 'text-serious' : 'text-ok')}>{l.qtyOrdered - got}</td>
                          <td className="text-right">
                            {editable && l.qtyOrdered - got > 0 && r.status !== 'CANCELLED' && <Button size="sm" variant="subtle" icon={<PackageCheck className="size-4" />} onClick={() => { setRecv({ line: l, ro: r }); setRq({ qty: String(l.qtyOrdered - got), receivedAt: toLocalInput(new Date()), notes: '' }); }}>{t('receiveParts')}</Button>}
                            {editable && <Button size="sm" variant="ghost" onClick={() => run(() => api.patch(`/parts/lines/${l.id}`, { incorrectPart: !l.incorrectPart }))}>{l.incorrectPart ? '✓' : (th ? 'แจ้งผิดรุ่น' : 'Flag incorrect')}</Button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {r.pos?.length > 0 && <p className="mt-2 text-xs text-ink-2">{t('poNumber')}: {r.pos.map((p: any) => `${p.poNumber} (${p.supplier})`).join(', ')}</p>}
                {editable && <Button className="mt-2" size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => { setPoOpen(r.id); setPo({ ...po, partNumber: r.lines[0]?.partNumber ?? '' }); }}>{th ? 'เพิ่ม PO ของศูนย์ (ถ้ามี)' : 'Add dealer PO (optional)'}</Button>}
              </Card>
            );
          })}
        </div>
      )}
      {job.pos?.filter((p: any) => !p.roId).length > 0 && (
        <div className="mt-4"><p className="mb-1 text-sm font-semibold text-ink">{t('poNumber')}</p>
          {job.pos.filter((p: any) => !p.roId).map((p: any) => <p key={p.id} className="text-sm text-ink-2">{p.poNumber} · {p.supplier} · {p.partNumber} ×{p.quantity} · <Pill value={p.status} /></p>)}
        </div>
      )}
      {editable && <Button className="mt-3" size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setPoOpen('none')}>{th ? 'PO ภายนอก (ไม่ผูก RO)' : 'External PO (no RO)'}</Button>}

      <Modal open={roOpen} onClose={() => setRoOpen(false)} title={th ? 'บันทึก FOTON RO' : 'Record FOTON RO'} size="lg"
        footer={<><Button variant="secondary" onClick={() => setRoOpen(false)}>{t('cancel')}</Button><Button disabled={!ro.roNumber.trim() || !ro.lines.some((l) => l.partNumber.trim())} onClick={saveRo}>{t('save')}</Button></>}>
        <Notice tone="warn">{t('roHint')}</Notice>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label={t('roNumber')} required className="sm:col-span-3"><Input className="h-12 text-lg font-semibold uppercase tabular" value={ro.roNumber} onChange={(e) => setRo({ ...ro, roNumber: e.target.value })} maxLength={40} /></Field>
          <Field label={th ? 'วันที่ส่งคำสั่ง' : 'Submitted at'} required><Input type="datetime-local" value={ro.submittedAt} onChange={(e) => setRo({ ...ro, submittedAt: e.target.value })} /></Field>
          <Field label={th ? 'คาดว่าจะได้รับ' : 'Expected arrival'}><Input type="datetime-local" value={ro.expectedArrivalAt} onChange={(e) => setRo({ ...ro, expectedArrivalAt: e.target.value })} /></Field>
          <Field label={t('remarks')}><Input value={ro.remarks} onChange={(e) => setRo({ ...ro, remarks: e.target.value })} /></Field>
        </div>
        <p className="mb-2 mt-4 text-sm font-semibold text-ink">{th ? 'รายการอะไหล่' : 'Part lines'}</p>
        <div className="space-y-2">
          {ro.lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_1.4fr_80px_32px] gap-2">
              <Input placeholder={t('partNumber')} className="uppercase" value={l.partNumber} onChange={(e) => setRo({ ...ro, lines: ro.lines.map((x, k) => (k === i ? { ...x, partNumber: e.target.value } : x)) })} />
              <Input placeholder={t('details')} value={l.description} onChange={(e) => setRo({ ...ro, lines: ro.lines.map((x, k) => (k === i ? { ...x, description: e.target.value } : x)) })} />
              <Input type="number" min={1} value={l.qtyOrdered} onChange={(e) => setRo({ ...ro, lines: ro.lines.map((x, k) => (k === i ? { ...x, qtyOrdered: e.target.value } : x)) })} />
              <button onClick={() => setRo({ ...ro, lines: ro.lines.filter((_, k) => k !== i) })} disabled={ro.lines.length === 1} className="text-ink-3 hover:text-crit disabled:opacity-30" aria-label="remove"><XCircle className="size-5" /></button>
            </div>
          ))}
        </div>
        <Button className="mt-2" size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setRo({ ...ro, lines: [...ro.lines, { partNumber: '', description: '', qtyOrdered: '1' }] })}>{th ? 'เพิ่มรายการ' : 'Add line'}</Button>
      </Modal>

      <Modal open={!!recv} onClose={() => setRecv(null)} title={`${t('receiveParts')} — ${recv?.line.partNumber}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setRecv(null)}>{t('cancel')}</Button><Button onClick={saveRecv}>{t('save')}</Button></>}>
        <div className="space-y-3">
          <Field label={th ? 'จำนวนที่ได้รับครั้งนี้' : 'Quantity received now'} hint={th ? 'รับบางส่วนได้ ระบบจะคำนวณยอดค้างให้' : 'Partial receipt allowed; outstanding is recalculated'}><Input type="number" min={1} value={rq.qty} onChange={(e) => setRq({ ...rq, qty: e.target.value })} /></Field>
          <Field label={th ? 'วันเวลาที่ได้รับจริง' : 'Actual receipt date/time'}><Input type="datetime-local" value={rq.receivedAt} onChange={(e) => setRq({ ...rq, receivedAt: e.target.value })} /></Field>
          <Field label={t('remarks')}><Input value={rq.notes} onChange={(e) => setRq({ ...rq, notes: e.target.value })} /></Field>
        </div>
      </Modal>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={th ? 'อัปเดตสถานะ RO' : 'Update RO status'} size="md"
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('cancel')}</Button><Button onClick={saveEdit}>{t('save')}</Button></>}>
        {edit && <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('status')} className="sm:col-span-2"><Select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>{RO_STATUSES.map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}</Select></Field>
          <Field label={th ? 'วันที่ยืนยัน' : 'Confirmed at'}><Input type="datetime-local" value={edit.confirmedAt} onChange={(e) => setEdit({ ...edit, confirmedAt: e.target.value })} /></Field>
          <Field label={th ? 'วันที่จัดส่ง' : 'Shipped at'}><Input type="datetime-local" value={edit.shippedAt} onChange={(e) => setEdit({ ...edit, shippedAt: e.target.value })} /></Field>
          <Field label="ETA"><Input type="datetime-local" value={edit.expectedArrivalAt} onChange={(e) => setEdit({ ...edit, expectedArrivalAt: e.target.value })} /></Field>
          <Field label={t('remarks')}><Input value={edit.remarks} onChange={(e) => setEdit({ ...edit, remarks: e.target.value })} /></Field>
        </div>}
      </Modal>

      <Modal open={!!poOpen} onClose={() => setPoOpen(null)} title={th ? 'บันทึก PO ของศูนย์' : 'Record dealer PO'} size="md"
        footer={<><Button variant="secondary" onClick={() => setPoOpen(null)}>{t('cancel')}</Button><Button disabled={!po.poNumber.trim() || !po.supplier.trim() || !po.partNumber.trim()} onClick={savePo}>{t('save')}</Button></>}>
        <Notice>{t('poHint')}</Notice>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={t('poNumber')} required><Input className="uppercase" value={po.poNumber} onChange={(e) => setPo({ ...po, poNumber: e.target.value })} /></Field>
          <Field label={th ? 'วันที่ PO' : 'PO date'} required><Input type="date" value={po.poDate} onChange={(e) => setPo({ ...po, poDate: e.target.value })} /></Field>
          <Field label={th ? 'ผู้ขาย' : 'Supplier'} required><Input value={po.supplier} onChange={(e) => setPo({ ...po, supplier: e.target.value })} /></Field>
          <Field label={t('partNumber')} required><Input className="uppercase" value={po.partNumber} onChange={(e) => setPo({ ...po, partNumber: e.target.value })} /></Field>
          <Field label={th ? 'จำนวน' : 'Quantity'}><Input type="number" min={1} value={po.quantity} onChange={(e) => setPo({ ...po, quantity: e.target.value })} /></Field>
          <Field label="ETA"><Input type="date" value={po.expectedArrivalAt} onChange={(e) => setPo({ ...po, expectedArrivalAt: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

/* ═════════ Delays ═════════ */
export function DelaysSection({ job, writable }: { job: Job; writable: boolean }) {
  const { t, lang, pick, L } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api.get('/master/lookups') });
  const cats: { code: string; nameTh: string; nameEn: string }[] = lookups.data?.delayCategories ?? [];
  const catName = (c: string) => { const x = cats.find((k) => k.code === c); return x ? pick(x.nameTh, x.nameEn) : c; };
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ categoryCode: '', details: '', responsibleName: '', responsibleUserId: '', startedAt: toLocalInput(new Date()), nextAction: '', nextActionDueAt: '', expectedResolutionAt: '', customerImpact: '', escalation: 'NONE' });
  const [resolve, setResolve] = useState<{ id: string; note: string } | null>(null);
  const editable = writable && can('delay.write');
  const save = async () => {
    const body = { ...f, responsibleUserId: f.responsibleUserId || null, startedAt: fromLocalInput(f.startedAt), nextActionDueAt: f.nextActionDueAt ? fromLocalInput(f.nextActionDueAt) : null, expectedResolutionAt: f.expectedResolutionAt ? fromLocalInput(f.expectedResolutionAt) : null, customerImpact: f.customerImpact || null };
    if (await run(() => api.post(`/jobs/${job.id}/delays`, body))) setOpen(false);
  };
  return (
    <div>
      <SectionHead icon={<AlertTriangle className="size-4" />} title={th ? 'สาเหตุความล่าช้า' : 'Delay root cause'} action={editable && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>{th ? 'บันทึกเหตุล่าช้า' : 'Record delay'}</Button>} />
      {!job.delays.length ? <Empty title={th ? 'ไม่มีการบันทึกความล่าช้า' : 'No delays recorded'} /> : (
        <div className="space-y-2">
          {job.delays.map((d: any) => (
            <div key={d.id} className={clsx('rounded-xl border p-3', d.resolvedAt ? 'border-line opacity-75' : 'border-warn/40 bg-warn/5')}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={d.resolvedAt ? 'ok' : 'warn'}>{catName(d.categoryCode)}</Badge>
                {d.escalation !== 'NONE' && <Badge tone="crit">{L(LABELS, d.escalation)}</Badge>}
                <span className="text-xs text-ink-2">{th ? 'เริ่ม' : 'Since'} {fmtDateTime(d.startedAt, lang)}</span>
                {d.resolvedAt ? <span className="ml-auto text-xs text-ok">✓ {fmtDateTime(d.resolvedAt, lang)}</span>
                  : editable && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setResolve({ id: d.id, note: '' })}>{th ? 'แก้ไขแล้ว' : 'Mark resolved'}</Button>}
              </div>
              <p className="mt-2 text-sm text-ink">{d.details}</p>
              <DL cols={3} items={[[t('responsible'), d.responsibleName], [t('nextAction'), d.nextAction], [t('dueDate'), fmtDateTime(d.nextActionDueAt, lang)], [th ? 'คาดว่าจะแก้ไขได้' : 'Expected resolution', fmtDateTime(d.expectedResolutionAt, lang)], [th ? 'ผลกระทบต่อลูกค้า' : 'Customer impact', d.customerImpact], [th ? 'บันทึกการแก้ไข' : 'Resolution', d.resolutionNote]]} />
            </div>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={th ? 'บันทึกสาเหตุความล่าช้า' : 'Record delay'} size="lg"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button disabled={!f.categoryCode || f.details.length < 5 || f.responsibleName.length < 2 || f.nextAction.length < 3} onClick={save}>{t('save')}</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={th ? 'ประเภทสาเหตุ' : 'Category'} required><Select value={f.categoryCode} onChange={(e) => setF({ ...f, categoryCode: e.target.value })}><option value="">—</option>{cats.map((c) => <option key={c.code} value={c.code}>{pick(c.nameTh, c.nameEn)}</option>)}</Select></Field>
          <Field label={th ? 'เริ่มล่าช้าเมื่อ' : 'Delay started'} required><Input type="datetime-local" value={f.startedAt} onChange={(e) => setF({ ...f, startedAt: e.target.value })} /></Field>
          <Field label={t('details')} required className="sm:col-span-2"><Textarea value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
          <Field label={t('responsible')} required><Input value={f.responsibleName} onChange={(e) => setF({ ...f, responsibleName: e.target.value })} /></Field>
          <Field label={th ? 'ผู้รับผิดชอบ (ในระบบ)' : 'Responsible user'}><StaffSelect job={job} value={f.responsibleUserId} onChange={(v) => setF({ ...f, responsibleUserId: v, responsibleName: f.responsibleName || staffName(job, v) })} /></Field>
          <Field label={t('nextAction')} required className="sm:col-span-2"><Input value={f.nextAction} onChange={(e) => setF({ ...f, nextAction: e.target.value })} /></Field>
          <Field label={t('dueDate')}><Input type="datetime-local" value={f.nextActionDueAt} onChange={(e) => setF({ ...f, nextActionDueAt: e.target.value })} /></Field>
          <Field label={th ? 'คาดว่าจะแก้ไขได้' : 'Expected resolution'}><Input type="datetime-local" value={f.expectedResolutionAt} onChange={(e) => setF({ ...f, expectedResolutionAt: e.target.value })} /></Field>
          <Field label={th ? 'ผลกระทบต่อลูกค้า' : 'Customer impact'}><Input value={f.customerImpact} onChange={(e) => setF({ ...f, customerImpact: e.target.value })} /></Field>
          <Field label={th ? 'การยกระดับ' : 'Escalation'}><Select value={f.escalation} onChange={(e) => setF({ ...f, escalation: e.target.value })}>{['NONE', 'DEALER_ESCALATED', 'REGIONAL_ESCALATED', 'MANAGEMENT'].map((x) => <option key={x} value={x}>{L(LABELS, x)}</option>)}</Select></Field>
        </div>
      </Modal>
      <Modal open={!!resolve} onClose={() => setResolve(null)} title={th ? 'ปิดเหตุความล่าช้า' : 'Resolve delay'} size="sm"
        footer={<><Button variant="secondary" onClick={() => setResolve(null)}>{t('cancel')}</Button><Button disabled={(resolve?.note.length ?? 0) < 3} onClick={async () => { if (resolve && await run(() => api.patch(`/jobs/delays/${resolve.id}`, { resolve: true, resolutionNote: resolve.note }))) setResolve(null); }}>{t('confirm')}</Button></>}>
        <Field label={th ? 'บันทึกการแก้ไข (จำเป็น)' : 'Resolution note (required)'}><Textarea value={resolve?.note ?? ''} onChange={(e) => resolve && setResolve({ ...resolve, note: e.target.value })} /></Field>
      </Modal>
    </div>
  );
}

/* ═════════ Warranty ═════════ */
const W_STATUSES = ['DRAFT', 'SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'INFO_REQUIRED', 'CLOSED'];
export function WarrantySection({ job }: { job: Job }) {
  const { t, lang, L } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const [open, setOpen] = useState<any>(null);
  const editable = can('warranty.write');
  const blank = () => ({ claimNo: '', claimDate: bkkToday(), failureDate: '', odometer: job.inspection?.odometer?.toString() ?? '', partNumber: '', failedComponent: job.diagnoses[0]?.failedComponent ?? '', failureDescription: '', rootCause: job.diagnoses[0]?.rootCause ?? '', repairDetails: '', status: 'DRAFT', rejectionReason: '', amount: '' });
  const d = (s: string) => (s ? new Date(`${s}T09:00:00+07:00`).toISOString() : null);
  const save = async () => {
    const f = open;
    const body = { claimNo: f.claimNo, claimDate: d(f.claimDate), failureDate: d(f.failureDate), odometer: f.odometer ? Number(f.odometer) : null, partNumber: f.partNumber || null, failedComponent: f.failedComponent || null, failureDescription: f.failureDescription, rootCause: f.rootCause || null, repairDetails: f.repairDetails || null, status: f.status, rejectionReason: f.rejectionReason || null, amount: f.amount ? Number(f.amount) : null };
    if (await run(() => (f.id ? api.patch(`/ops/warranty/${f.id}`, body) : api.post(`/ops/jobs/${job.id}/warranty`, body)))) setOpen(null);
  };
  return (
    <div>
      <SectionHead icon={<ShieldCheck className="size-4" />} title={t('navWarranty')} action={editable && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(blank())}>{th ? 'สร้างเคลม' : 'New claim'}</Button>} />
      {!job.warranty.length ? <Empty title={th ? 'ไม่มีการเคลมรับประกัน' : 'No warranty claims'} /> : job.warranty.map((w: any) => (
        <Card key={w.id} className="mb-2" title={<span className="flex items-center gap-2">{w.claimNo}<Pill value={w.status} /></span>} subtitle={`${fmtDate(w.claimDate, lang)} · ${w.failedComponent ?? ''}`}
          actions={editable && <Button size="sm" variant="ghost" onClick={() => setOpen({ ...blank(), ...Object.fromEntries(Object.entries(w).map(([k, v]) => [k, v ?? ''])), claimDate: w.claimDate?.slice(0, 10) ?? '', failureDate: w.failureDate?.slice(0, 10) ?? '', amount: w.amount?.toString() ?? '', odometer: w.odometer?.toString() ?? '' })}>{t('edit')}</Button>}>
          <DL cols={3} items={[[th ? 'อาการเสีย' : 'Failure', w.failureDescription], [th ? 'สาเหตุ' : 'Root cause', w.rootCause], [t('partNumber'), w.partNumber], [th ? 'งานซ่อม' : 'Repair', w.repairDetails], [th ? 'อนุมัติ' : 'Approved', fmtDate(w.approvedAt, lang)], [th ? 'เหตุผลที่ปฏิเสธ' : 'Rejection reason', w.rejectionReason]]} />
        </Card>
      ))}
      <Modal open={!!open} onClose={() => setOpen(null)} title={open?.id ? `${t('edit')} ${open.claimNo}` : (th ? 'สร้างเคลมรับประกัน' : 'New warranty claim')} size="lg"
        footer={<><Button variant="secondary" onClick={() => setOpen(null)}>{t('cancel')}</Button><Button disabled={!open?.claimNo || (open?.failureDescription?.length ?? 0) < 5} onClick={save}>{t('save')}</Button></>}>
        {open && <div className="grid gap-3 sm:grid-cols-3">
          <Field label={th ? 'เลขที่เคลม' : 'Claim no.'} required><Input className="uppercase" value={open.claimNo} onChange={(e) => setOpen({ ...open, claimNo: e.target.value })} /></Field>
          <Field label={th ? 'วันที่เคลม' : 'Claim date'}><Input type="date" value={open.claimDate} onChange={(e) => setOpen({ ...open, claimDate: e.target.value })} /></Field>
          <Field label={t('status')}><Select value={open.status} onChange={(e) => setOpen({ ...open, status: e.target.value })}>{W_STATUSES.map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}</Select></Field>
          <Field label={th ? 'วันที่เสีย' : 'Failure date'}><Input type="date" value={open.failureDate} onChange={(e) => setOpen({ ...open, failureDate: e.target.value })} /></Field>
          <Field label={t('odometer')}><Input type="number" value={open.odometer} onChange={(e) => setOpen({ ...open, odometer: e.target.value })} /></Field>
          <Field label={t('partNumber')}><Input value={open.partNumber} onChange={(e) => setOpen({ ...open, partNumber: e.target.value })} /></Field>
          <Field label={th ? 'ชิ้นส่วนที่เสีย' : 'Failed component'} className="sm:col-span-3"><Input value={open.failedComponent} onChange={(e) => setOpen({ ...open, failedComponent: e.target.value })} /></Field>
          <Field label={th ? 'รายละเอียดอาการเสีย' : 'Failure description'} required className="sm:col-span-3"><Textarea value={open.failureDescription} onChange={(e) => setOpen({ ...open, failureDescription: e.target.value })} /></Field>
          <Field label={th ? 'สาเหตุ' : 'Root cause'} className="sm:col-span-3"><Input value={open.rootCause} onChange={(e) => setOpen({ ...open, rootCause: e.target.value })} /></Field>
          <Field label={th ? 'รายละเอียดการซ่อม' : 'Repair details'} className="sm:col-span-3"><Textarea value={open.repairDetails} onChange={(e) => setOpen({ ...open, repairDetails: e.target.value })} /></Field>
          {open.status === 'REJECTED' && <Field label={th ? 'เหตุผลที่ปฏิเสธ' : 'Rejection reason'} className="sm:col-span-3"><Input value={open.rejectionReason} onChange={(e) => setOpen({ ...open, rejectionReason: e.target.value })} /></Field>}
        </div>}
      </Modal>
    </div>
  );
}

/* ═════════ QC / Road test / Delivery ═════════ */
export function QcDeliverySection({ job, writable }: { job: Job; writable: boolean }) {
  const { t, lang, pick } = useI18n();
  const { can } = useAuth();
  const run = useJobMutate(job.id);
  const th = lang === 'th';
  const tpl = useQuery({ queryKey: ['qc-template', job.id], queryFn: () => api.get(`/jobs/${job.id}/qc-template`) });
  const [qcOpen, setQcOpen] = useState(false);
  const [results, setResults] = useState<Record<string, { passed: boolean; note: string }>>({});
  const [rt, setRt] = useState<any>(null);
  const [dl, setDl] = useState<any>(null);
  const lastQc = job.qc[0];
  const lastRt = job.roadTests[0];
  const qcStage = ['REPAIR_COMPLETED', 'QUALITY_CONTROL', 'ROAD_TEST'].includes(job.status);
  const deliverStage = ['WAITING_DELIVERY', 'QUALITY_CONTROL', 'ROAD_TEST'].includes(job.status);
  const items: { key: string; labelTh: string; labelEn: string; mandatory: boolean }[] = tpl.data?.items ?? [];
  const startQc = () => { setResults(Object.fromEntries(items.map((i) => [i.key, { passed: true, note: '' }]))); setQcOpen(true); };
  const saveQc = async () => {
    if (await run(() => api.post(`/jobs/${job.id}/qc`, { templateId: tpl.data?.id ?? null, results: items.map((i) => ({ key: i.key, label: pick(i.labelTh, i.labelEn), mandatory: i.mandatory, passed: results[i.key]?.passed ?? false, note: results[i.key]?.note || undefined })) }))) setQcOpen(false);
  };
  const saveRt = async () => {
    if (await run(() => api.post(`/jobs/${job.id}/road-tests`, { required: rt.required, result: rt.required ? rt.result : 'NOT_REQUIRED', testedAt: rt.testedAt ? fromLocalInput(rt.testedAt) : null, driverName: rt.driverName || null, distanceKm: rt.distanceKm ? Number(rt.distanceKm) : null, findings: rt.findings || null }))) setRt(null);
  };
  const saveDl = async () => {
    if (await run(() => api.post(`/jobs/${job.id}/delivery`, { deliveredAt: fromLocalInput(dl.deliveredAt), odometer: dl.odometer ? Number(dl.odometer) : null, customerRep: dl.customerRep, repairSummary: dl.repairSummary, customerConfirmed: dl.customerConfirmed, signature: dl.signature, remarks: dl.remarks || null, qcOverrideReason: dl.qcOverrideReason || null, checklist: dl.checklist }), th ? 'ส่งมอบรถแล้ว — สร้างนัดติดตามลูกค้าอัตโนมัติ' : 'Delivered — follow-ups scheduled')) setDl(null);
  };
  const qcPassed = lastQc?.passed;
  const needsOverride = !qcPassed;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title={<span className="flex items-center gap-2"><ClipboardCheck className="size-4 text-ink-3" />{t('qc')}</span>} actions={writable && qcStage && can('qc.write') && <Button size="sm" onClick={startQc}>{th ? 'ตรวจ QC' : 'Run QC'}</Button>}>
        {!lastQc ? <p className="text-sm text-ink-2">{th ? 'ยังไม่ได้ตรวจคุณภาพ' : 'Not inspected yet'}</p> : (
          <div>
            <div className="mb-2 flex items-center gap-2">{lastQc.passed ? <Badge tone="ok" icon={<CheckCircle2 className="size-3.5" />}>{th ? 'ผ่าน' : 'Passed'}</Badge> : <Badge tone="crit" icon={<XCircle className="size-3.5" />}>{th ? 'ไม่ผ่าน' : 'Failed'}</Badge>}<span className="text-xs text-ink-2">{fmtDateTime(lastQc.completedAt, lang)}</span></div>
            <ul className="space-y-1 text-sm">{(lastQc.results as any[]).map((r) => <li key={r.key} className="flex items-start gap-2">{r.passed ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-crit" />}<span>{r.label}{r.mandatory && <span className="text-crit">*</span>}{r.note && <span className="block text-xs text-ink-2">{r.note}</span>}</span></li>)}</ul>
          </div>
        )}
      </Card>
      <Card title={<span className="flex items-center gap-2"><Truck className="size-4 text-ink-3" />{th ? 'ทดลองขับ' : 'Road test'}</span>} actions={writable && qcStage && can('qc.write') && <Button size="sm" variant="secondary" onClick={() => setRt({ required: true, result: 'PASS', testedAt: toLocalInput(new Date()), driverName: '', distanceKm: '', findings: '' })}>{t('add')}</Button>}>
        {!lastRt ? <p className="text-sm text-ink-2">{th ? 'ยังไม่มีบันทึก' : 'No record'}</p> : (
          <DL cols={1} items={[[t('status'), <Pill key="r" value={lastRt.result} />], [th ? 'ผู้ขับ' : 'Driver', lastRt.driverName], [th ? 'ระยะทาง' : 'Distance', lastRt.distanceKm ? `${lastRt.distanceKm} km` : null], [th ? 'สิ่งที่พบ' : 'Findings', lastRt.findings], [t('date'), fmtDateTime(lastRt.testedAt, lang)]]} />
        )}
      </Card>
      <Card title={<span className="flex items-center gap-2"><PackageCheck className="size-4 text-ink-3" />{t('delivery')}</span>}
        actions={writable && deliverStage && can('delivery.write') && !job.delivery && <Button size="sm" onClick={() => setDl({ deliveredAt: toLocalInput(new Date()), odometer: '', customerRep: '', repairSummary: job.tasks.filter((x: any) => x.status === 'DONE').map((x: any) => x.description).join('; '), customerConfirmed: false, signature: null, remarks: '', qcOverrideReason: '', checklist: [{ label: th ? 'อธิบายงานซ่อมให้ลูกค้าแล้ว' : 'Repair explained to customer', checked: false }, { label: th ? 'คืนอะไหล่เก่า/แจ้งการทิ้ง' : 'Old parts returned / disposal explained', checked: false }, { label: th ? 'ตรวจความสะอาดรถ' : 'Vehicle cleanliness checked', checked: false }, { label: th ? 'ส่งคืนอุปกรณ์ในรถครบ' : 'Accessories returned', checked: false }] })}>{th ? 'ส่งมอบรถ' : 'Deliver'}</Button>}>
        {job.delivery ? (
          <DL cols={1} items={[[t('date'), fmtDateTime(job.delivery.deliveredAt, lang)], [th ? 'ผู้รับรถ' : 'Received by', job.delivery.customerRep], [th ? 'สรุปงานซ่อม' : 'Repair summary', job.delivery.repairSummary], ...(job.delivery.qcOverride ? [[<span key="o" className="text-crit">QC override</span>, job.delivery.qcOverrideReason] as [ReactNode, ReactNode]] : []), [t('signature'), job.delivery.signature ? <img key="s" src={job.delivery.signature} alt="signature" className="h-16 rounded border border-line bg-white" /> : null]]} />
        ) : <p className="text-sm text-ink-2">{deliverStage ? (th ? 'พร้อมส่งมอบเมื่อผ่าน QC' : 'Ready once QC is passed') : (th ? 'ต้องซ่อมเสร็จและผ่าน QC ก่อนส่งมอบ' : 'Repair must be completed and QC passed before delivery')}</p>}
      </Card>

      <Modal open={qcOpen} onClose={() => setQcOpen(false)} title={`${t('qc')} — ${tpl.data?.name ?? ''}`} size="lg"
        footer={<><Button variant="secondary" onClick={() => setQcOpen(false)}>{t('cancel')}</Button><Button onClick={saveQc}>{t('save')}</Button></>}>
        <div className="space-y-2">
          {items.map((i) => (
            <div key={i.key} className={clsx('rounded-xl border p-3', results[i.key]?.passed ? 'border-line' : 'border-crit/40 bg-crit/5')}>
              <div className="flex items-center gap-3">
                <span className="flex-1 text-sm font-medium text-ink">{pick(i.labelTh, i.labelEn)} {i.mandatory && <Badge tone="crit">{t('required')}</Badge>}</span>
                <div className="inline-flex rounded-lg border border-line p-0.5">
                  <button type="button" onClick={() => setResults({ ...results, [i.key]: { ...results[i.key], passed: true } })} className={clsx('rounded-md px-3 py-1 text-sm font-semibold', results[i.key]?.passed ? 'bg-ok text-white' : 'text-ink-2')}>{th ? 'ผ่าน' : 'Pass'}</button>
                  <button type="button" onClick={() => setResults({ ...results, [i.key]: { ...results[i.key], passed: false } })} className={clsx('rounded-md px-3 py-1 text-sm font-semibold', !results[i.key]?.passed ? 'bg-crit text-white' : 'text-ink-2')}>{th ? 'ไม่ผ่าน' : 'Fail'}</button>
                </div>
              </div>
              {!results[i.key]?.passed && <Input className="mt-2" placeholder={t('note')} value={results[i.key]?.note ?? ''} onChange={(e) => setResults({ ...results, [i.key]: { ...results[i.key], note: e.target.value } })} />}
            </div>
          ))}
        </div>
      </Modal>

      <Modal open={!!rt} onClose={() => setRt(null)} title={th ? 'บันทึกการทดลองขับ' : 'Record road test'} size="md"
        footer={<><Button variant="secondary" onClick={() => setRt(null)}>{t('cancel')}</Button><Button onClick={saveRt}>{t('save')}</Button></>}>
        {rt && <div className="grid gap-3 sm:grid-cols-2">
          <Checkbox label={th ? 'จำเป็นต้องทดลองขับ' : 'Road test required'} checked={rt.required} onChange={(v) => setRt({ ...rt, required: v })} />
          <div />
          {rt.required && <>
            <Field label={t('status')}><Select value={rt.result} onChange={(e) => setRt({ ...rt, result: e.target.value })}><option value="PASS">{th ? 'ผ่าน' : 'Pass'}</option><option value="FAIL">{th ? 'ไม่ผ่าน' : 'Fail'}</option></Select></Field>
            <Field label={t('date')} required><Input type="datetime-local" value={rt.testedAt} onChange={(e) => setRt({ ...rt, testedAt: e.target.value })} /></Field>
            <Field label={th ? 'ผู้ขับ' : 'Driver'} required><Input value={rt.driverName} onChange={(e) => setRt({ ...rt, driverName: e.target.value })} /></Field>
            <Field label={th ? 'ระยะทาง (กม.)' : 'Distance (km)'}><Input type="number" value={rt.distanceKm} onChange={(e) => setRt({ ...rt, distanceKm: e.target.value })} /></Field>
            <Field label={th ? 'สิ่งที่พบ' : 'Findings'} className="sm:col-span-2"><Textarea value={rt.findings} onChange={(e) => setRt({ ...rt, findings: e.target.value })} /></Field>
          </>}
        </div>}
      </Modal>

      <Modal open={!!dl} onClose={() => setDl(null)} title={th ? 'ส่งมอบรถให้ลูกค้า' : 'Deliver vehicle'} size="lg"
        footer={<><Button variant="secondary" onClick={() => setDl(null)}>{t('cancel')}</Button><Button disabled={!dl?.customerRep || (dl?.repairSummary?.length ?? 0) < 5 || !dl?.customerConfirmed || (needsOverride && (!can('qc.override') || (dl?.qcOverrideReason?.length ?? 0) < 5))} onClick={saveDl}>{t('confirm')}</Button></>}>
        {dl && <div className="space-y-3">
          {needsOverride && <Notice tone="crit">{can('qc.override') ? (th ? 'ยังไม่ผ่าน QC — การส่งมอบต้องระบุเหตุผลการยกเว้น (จะถูกบันทึกใน Audit log)' : 'QC not passed — delivery requires an override reason (recorded in the audit log)') : (th ? 'ยังไม่ผ่าน QC — คุณไม่มีสิทธิ์ยกเว้น กรุณาทำ QC ก่อน' : 'QC not passed — you are not authorized to override. Complete QC first.')}</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={th ? 'วันเวลาส่งมอบ' : 'Delivered at'} required><Input type="datetime-local" value={dl.deliveredAt} onChange={(e) => setDl({ ...dl, deliveredAt: e.target.value })} /></Field>
            <Field label={t('odometer')}><Input type="number" value={dl.odometer} onChange={(e) => setDl({ ...dl, odometer: e.target.value })} /></Field>
            <Field label={th ? 'ชื่อผู้รับรถ' : 'Customer representative'} required className="sm:col-span-2"><Input value={dl.customerRep} onChange={(e) => setDl({ ...dl, customerRep: e.target.value })} /></Field>
            <Field label={th ? 'สรุปงานซ่อม' : 'Repair summary'} required className="sm:col-span-2"><Textarea value={dl.repairSummary} onChange={(e) => setDl({ ...dl, repairSummary: e.target.value })} /></Field>
            {needsOverride && can('qc.override') && <Field label={th ? 'เหตุผลการยกเว้น QC' : 'QC override reason'} required className="sm:col-span-2"><Textarea value={dl.qcOverrideReason} onChange={(e) => setDl({ ...dl, qcOverrideReason: e.target.value })} /></Field>}
          </div>
          <div className="space-y-1.5">{dl.checklist.map((c: any, i: number) => <Checkbox key={i} label={c.label} checked={c.checked} onChange={(v) => setDl({ ...dl, checklist: dl.checklist.map((x: any, k: number) => (k === i ? { ...x, checked: v } : x)) })} />)}</div>
          <SignaturePad value={dl.signature} onChange={(s) => setDl({ ...dl, signature: s })} />
          <Checkbox label={<span className="font-semibold">{th ? 'ลูกค้ายืนยันรับรถ' : 'Customer confirms receipt'}</span>} checked={dl.customerConfirmed} onChange={(v) => setDl({ ...dl, customerConfirmed: v })} />
        </div>}
      </Modal>
    </div>
  );
}

/* ═════════ Follow-ups ═════════ */
export function FollowUpList({ job }: { job: Job }) {
  const { lang } = useI18n();
  const th = lang === 'th';
  if (!job.followUps.length) return <Empty icon={<PhoneCall className="size-6" />} title={th ? 'จะสร้างนัดติดตามอัตโนมัติหลังส่งมอบ (วันที่ 3, 6, 9, 12, 15, 30)' : 'Follow-ups are created automatically after delivery (day 3, 6, 9, 12, 15, 30)'} />;
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {job.followUps.map((f: any) => (
        <div key={f.id} className="rounded-xl border border-line p-3">
          <div className="flex items-center justify-between"><span className="font-bold text-ink">{th ? 'วันที่' : 'Day'} {f.dayOffset}</span><Pill value={f.status} /></div>
          <p className="text-xs text-ink-2">{fmtDate(f.scheduledDate, lang)} · {th ? 'ครั้งที่โทร' : 'attempts'} {f.attempts}</p>
          {f.contactResult && <p className="mt-1 text-sm text-ink">{f.contactResult}</p>}
          {f.satisfaction && <p className="text-xs text-ink-2">{'★'.repeat(f.satisfaction)}{'☆'.repeat(5 - f.satisfaction)}</p>}
          {f.escalationCandidate && <Badge tone="crit">{th ? 'ต้องยกระดับ' : 'Escalation'}</Badge>}
        </div>
      ))}
    </div>
  );
}
