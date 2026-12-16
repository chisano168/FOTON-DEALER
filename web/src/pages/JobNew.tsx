import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertOctagon, Car, Check, ChevronLeft, ChevronRight, ClipboardCheck, ImagePlus, MessageSquareWarning, Plus, Search, X } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n, COMPLAINT_CATS, LABELS } from '../lib/i18n';
import { fromLocalInput, toLocalInput } from '../lib/format';
import { Badge, Button, Card, Checkbox, Field, Input, Notice, PageHeader, Select, Textarea, useDebounced, useToast, errorText } from '../components/ui';
import { emptyVehicle, SignaturePad, vehicleBody, VehicleFields, type VehicleFormValue } from '../components/pickers';

interface VehicleLite { id: string; vin: string; registration: string | null; modelNameSnapshot: string | null; modelSourceType: string; powertrain: string; customer: { id: string; name: string } | null }

const ACCESSORIES: [string, string][] = [['ยางอะไหล่', 'Spare tyre'], ['แม่แรง', 'Jack'], ['ชุดเครื่องมือ', 'Tool kit'], ['สามเหลี่ยมฉุกเฉิน', 'Warning triangle'], ['ถังดับเพลิง', 'Fire extinguisher'], ['วิทยุ/จอ', 'Radio / display'], ['กุญแจสำรอง', 'Spare key'], ['สายชาร์จ EV', 'EV charging cable'], ['เล่มทะเบียน/เอกสาร', 'Registration documents']];

export default function JobNew() {
  const { t, lang, L } = useI18n();
  const { me } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const th = lang === 'th';
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Step 1 — vehicle
  const [vq, setVq] = useState('');
  const dvq = useDebounced(vq.trim(), 250);
  const [vehicle, setVehicle] = useState<VehicleLite | null>(null);
  const [newVeh, setNewVeh] = useState<VehicleFormValue | null>(null);
  const found = useQuery({ queryKey: ['vehicles', 'pick', dvq], queryFn: () => api.get(`/master/vehicles${qs({ q: dvq, pageSize: 8 })}`), enabled: dvq.length >= 2 && !vehicle });
  const lookups = useQuery({ queryKey: ['lookups'], queryFn: () => api.get('/master/lookups') });

  // Step 2 — complaint
  const [j, setJ] = useState({ receivedAt: toLocalInput(new Date()), complaint: '', complaintCategory: '', priority: 'NORMAL', vehicleDown: false, drivableStatus: '', frequency: '', operatingConditions: '', warningLights: '', customerRequest: '', expectedDeliveryAt: '', serviceCenterId: '', advisorId: me?.user.id ?? '' });
  // Step 3 — inspection
  const [ins, setIns] = useState({ odometer: '', fuelLevel: '', socPercent: '', exteriorCondition: '', existingDamage: '', notes: '', accessories: [] as string[] });
  const [signature, setSignature] = useState<string | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);

  const isEv = vehicle?.powertrain === 'EV' || newVeh?.powertrain === 'EV';
  const vehicleOk = !!vehicle || (!!newVeh && newVeh.vin.trim().length >= 5 && (!!newVeh.model.modelId || (newVeh.model.customModel?.name?.trim().length ?? 0) >= 2));
  const complaintOk = j.complaint.trim().length >= 3 && !!j.receivedAt;
  const steps = [
    { label: th ? 'รถ' : 'Vehicle', icon: <Car className="size-4" />, ok: vehicleOk },
    { label: th ? 'อาการ' : 'Complaint', icon: <MessageSquareWarning className="size-4" />, ok: complaintOk },
    { label: th ? 'ตรวจสภาพรับรถ' : 'Inspection', icon: <ClipboardCheck className="size-4" />, ok: true },
    { label: th ? 'ตรวจทานและยืนยัน' : 'Review', icon: <Check className="size-4" />, ok: true },
  ];
  const staff: { id: string; fullName: string; role: string }[] = lookups.data?.staff ?? [];

  const submit = async (draft: boolean) => {
    setBusy(true); setErr(null);
    try {
      let vehicleId = vehicle?.id;
      if (!vehicleId && newVeh) {
        const v = await api.post('/master/vehicles', vehicleBody(newVeh));
        vehicleId = v.id;
        setVehicle({ id: v.id, vin: v.vin, registration: v.registration, modelNameSnapshot: v.modelNameSnapshot, modelSourceType: v.modelSourceType, powertrain: v.powertrain, customer: newVeh.customer ? { id: newVeh.customer.id, name: newVeh.customer.name } : null });
        setNewVeh(null);
      }
      const num = (s: string) => (s === '' ? null : Number(s));
      const job = await api.post('/jobs', {
        vehicleId, draft, receivedAt: fromLocalInput(j.receivedAt), complaint: j.complaint, complaintCategory: j.complaintCategory || null, priority: j.priority, vehicleDown: j.vehicleDown,
        drivableStatus: j.drivableStatus || null, frequency: j.frequency || null, operatingConditions: j.operatingConditions || null, warningLights: j.warningLights || null,
        customerRequest: j.customerRequest || null, expectedDeliveryAt: j.expectedDeliveryAt ? fromLocalInput(j.expectedDeliveryAt) : null, odometer: num(ins.odometer),
        serviceCenterId: j.serviceCenterId || null, advisorId: j.advisorId || null,
        inspection: { odometer: num(ins.odometer), fuelLevel: ins.fuelLevel || null, socPercent: num(ins.socPercent), exteriorCondition: ins.exteriorCondition || null, existingDamage: ins.existingDamage || null, notes: ins.notes || null, accessories: ins.accessories, customerSignature: signature },
      });
      let failed = 0;
      for (const p of photos) {
        const fd = new FormData(); fd.append('entityType', 'RECEPTION'); fd.append('entityId', job.id); fd.append('file', p);
        try { await api.post('/system/attachments', fd); } catch { failed++; }
      }
      toast.ok(draft ? (th ? `บันทึกร่าง ${job.jobNo} แล้ว` : `Draft ${job.jobNo} saved`) : (th ? `รับรถเข้าซ่อมแล้ว — เลขที่งาน ${job.jobNo}` : `Vehicle received — job ${job.jobNo}`));
      if (failed) toast.error(th ? `อัปโหลดรูปไม่สำเร็จ ${failed} ไฟล์ — เพิ่มได้ที่หน้างาน` : `${failed} photo(s) failed — add them on the job page`);
      nav(`/jobs/${job.id}`);
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('navNewJob')} icon={<Plus className="size-5" />} subtitle={th ? 'อายุงานจะเริ่มนับจากวันและเวลารับรถที่บันทึกนี้ และจะไม่ถูกรีเซ็ต' : 'Aging starts from the reception date/time recorded here and is never reset.'} />

      <ol className="mb-5 grid grid-cols-4 gap-2">
        {steps.map((s, i) => (
          <li key={i}>
            <button type="button" onClick={() => (i < step || steps.slice(0, i).every((x) => x.ok)) && setStep(i)}
              className={clsx('flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm font-semibold transition',
                i === step ? 'border-brand bg-brand/8 text-brand' : i < step ? 'border-ok/30 bg-ok/5 text-ok' : 'border-line text-ink-3')}>
              <span className={clsx('grid size-7 shrink-0 place-items-center rounded-full', i === step ? 'bg-brand text-brand-ink' : i < step ? 'bg-ok text-white' : 'bg-surface-2')}>{i < step ? <Check className="size-4" /> : i + 1}</span>
              <span className="hidden truncate sm:inline">{s.label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Card title={th ? 'ค้นหารถ หรือเพิ่มรถคันใหม่' : 'Find the vehicle or add a new one'}>
          {vehicle ? (
            <div className="flex items-center gap-3 rounded-xl border border-ok/30 bg-ok/5 p-4">
              <Car className="size-8 text-ok" />
              <div className="flex-1"><p className="text-lg font-bold text-ink">{vehicle.registration ?? vehicle.vin}</p><p className="text-sm text-ink-2">{vehicle.vin} · {vehicle.modelNameSnapshot} {vehicle.modelSourceType === 'CUSTOM' && <Badge tone="warn">{t('unverifiedModel')}</Badge>}</p><p className="text-sm text-ink-2">{vehicle.customer?.name}</p></div>
              <Button variant="ghost" icon={<X className="size-4" />} onClick={() => setVehicle(null)}>{th ? 'เปลี่ยน' : 'Change'}</Button>
            </div>
          ) : newVeh ? (
            <div>
              <div className="mb-3 flex items-center justify-between"><p className="font-semibold text-ink">{th ? 'ข้อมูลรถคันใหม่' : 'New vehicle details'}</p><Button size="sm" variant="ghost" onClick={() => setNewVeh(null)}>{t('cancel')}</Button></div>
              <VehicleFields v={newVeh} set={setNewVeh} />
            </div>
          ) : (
            <div>
              <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-ink-3" />
                <Input autoFocus className="h-12 pl-10 text-base" placeholder={th ? 'พิมพ์ทะเบียนรถ หรือ เลข VIN' : 'Type plate number or VIN'} value={vq} onChange={(e) => setVq(e.target.value)} /></div>
              <div className="mt-3 space-y-2">
                {(found.data?.items ?? []).map((v: VehicleLite) => (
                  <button key={v.id} onClick={() => setVehicle(v)} className="flex w-full items-center gap-3 rounded-xl border border-line p-3 text-left transition hover:border-brand/50 hover:bg-surface-2">
                    <Car className="size-6 text-ink-3" />
                    <span className="flex-1"><span className="block font-semibold text-ink">{v.registration ?? '—'} <span className="font-normal text-ink-2">· {v.vin}</span></span><span className="block text-sm text-ink-2">{v.modelNameSnapshot} · {v.customer?.name ?? '—'}</span></span>
                    <ChevronRight className="size-5 text-ink-3" />
                  </button>
                ))}
                {dvq.length >= 2 && found.data && !found.data.items.length && <p className="py-2 text-sm text-ink-2">{th ? 'ไม่พบรถ — เพิ่มรถคันใหม่ได้ด้านล่าง' : 'No vehicle found — add a new one below.'}</p>}
              </div>
              <Button className="mt-4 w-full" size="lg" variant="secondary" icon={<Plus className="size-5" />} onClick={() => setNewVeh({ ...emptyVehicle(), vin: /^[A-Z0-9]{11,}$/i.test(vq.trim()) ? vq.trim().toUpperCase() : '', registration: /^[A-Z0-9]{11,}$/i.test(vq.trim()) ? '' : vq.trim() })}>
                {th ? 'เพิ่มรถคันใหม่' : 'Add a new vehicle'}
              </Button>
            </div>
          )}
        </Card>
      )}

      {step === 1 && (
        <Card title={th ? 'อาการที่ลูกค้าแจ้งและสภาพรถ' : 'Customer complaint & vehicle condition'}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('receivedAt')} required hint={th ? 'วันเวลาที่รถเข้าศูนย์จริง' : 'Actual date/time the vehicle arrived'}><Input type="datetime-local" value={j.receivedAt} onChange={(e) => setJ({ ...j, receivedAt: e.target.value })} max={toLocalInput(new Date())} /></Field>
            <Field label={t('complaintCategory')}>
              <Select value={j.complaintCategory} onChange={(e) => setJ({ ...j, complaintCategory: e.target.value })}>
                <option value="">—</option>
                {(lookups.data?.complaintCategories ?? Object.keys(COMPLAINT_CATS)).map((c: string) => <option key={c} value={c}>{L(COMPLAINT_CATS, c)}</option>)}
              </Select>
            </Field>
            <Field label={t('complaint')} required className="sm:col-span-2" hint={th ? 'บันทึกตามคำพูดลูกค้า (แยกจากผลวินิจฉัยของช่าง)' : "Record in the customer's words (kept separate from the technician's findings)"}>
              <Textarea className="min-h-[110px] text-base" value={j.complaint} onChange={(e) => setJ({ ...j, complaint: e.target.value })} />
            </Field>
            <Field label={th ? 'เกิดบ่อยแค่ไหน' : 'Frequency'}><Input value={j.frequency} onChange={(e) => setJ({ ...j, frequency: e.target.value })} placeholder={th ? 'เช่น ทุกครั้งที่ขึ้นเนิน' : 'e.g. every uphill climb'} /></Field>
            <Field label={th ? 'ไฟเตือนที่แสดง' : 'Warning lights'}><Input value={j.warningLights} onChange={(e) => setJ({ ...j, warningLights: e.target.value })} /></Field>
            <Field label={th ? 'สภาพการใช้งานขณะเกิดอาการ' : 'Operating conditions'} className="sm:col-span-2"><Input value={j.operatingConditions} onChange={(e) => setJ({ ...j, operatingConditions: e.target.value })} /></Field>
            <Field label={th ? 'ความต้องการของลูกค้า' : 'Customer request'} className="sm:col-span-2"><Input value={j.customerRequest} onChange={(e) => setJ({ ...j, customerRequest: e.target.value })} /></Field>
            <Field label={t('priority')}><Select value={j.priority} onChange={(e) => setJ({ ...j, priority: e.target.value })}>{['LOW', 'NORMAL', 'HIGH', 'CRITICAL'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}</Select></Field>
            <Field label={t('expectedDelivery')}><Input type="datetime-local" value={j.expectedDeliveryAt} onChange={(e) => setJ({ ...j, expectedDeliveryAt: e.target.value })} /></Field>
            {(lookups.data?.serviceCenters?.length ?? 0) > 1 && (
              <Field label={th ? 'สาขา/ศูนย์ซ่อม' : 'Service center'}><Select value={j.serviceCenterId} onChange={(e) => setJ({ ...j, serviceCenterId: e.target.value })}><option value="">—</option>{lookups.data.serviceCenters.map((s: { id: string; name: string }) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            )}
            <Field label={t('advisor')}><Select value={j.advisorId} onChange={(e) => setJ({ ...j, advisorId: e.target.value })}><option value="">—</option>{staff.filter((s) => ['SERVICE_ADVISOR', 'DEALER_SERVICE_MANAGER', 'WORKSHOP_SUPERVISOR'].includes(s.role)).map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}</Select></Field>
            <div className={clsx('flex items-center gap-3 rounded-xl border p-3 sm:col-span-2', j.vehicleDown ? 'border-crit/40 bg-crit/5' : 'border-line')}>
              <AlertOctagon className={clsx('size-6', j.vehicleDown ? 'text-crit' : 'text-ink-3')} />
              <div className="flex-1"><p className="font-semibold text-ink">{t('vehicleDown')}</p><p className="text-xs text-ink-2">{th ? 'รถลูกค้าไม่สามารถใช้งานได้ — จะถูกจัดเป็นเคสวิกฤตและแจ้งเตือนทันที' : 'Customer cannot operate the vehicle — flagged as critical with an immediate alert'}</p></div>
              <Checkbox label="" checked={j.vehicleDown} onChange={(v) => setJ({ ...j, vehicleDown: v, priority: v && j.priority === 'NORMAL' ? 'CRITICAL' : j.priority })} />
            </div>
          </div>
        </Card>
      )}

      {step === 2 && (
        <Card title={th ? 'ตรวจสภาพรถตอนรับ' : 'Reception inspection'}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('odometer')}><Input type="number" min={0} inputMode="numeric" value={ins.odometer} onChange={(e) => setIns({ ...ins, odometer: e.target.value })} /></Field>
            {isEv
              ? <Field label={th ? 'ระดับแบตเตอรี่ (SoC %)' : 'Battery (SoC %)'}><Input type="number" min={0} max={100} value={ins.socPercent} onChange={(e) => setIns({ ...ins, socPercent: e.target.value })} /></Field>
              : <Field label={th ? 'ระดับน้ำมัน' : 'Fuel level'}><Select value={ins.fuelLevel} onChange={(e) => setIns({ ...ins, fuelLevel: e.target.value })}><option value="">—</option>{['E', '1/4', '1/2', '3/4', 'F'].map((x) => <option key={x}>{x}</option>)}</Select></Field>}
            <div />
            <Field label={th ? 'สภาพภายนอก' : 'Exterior condition'} className="sm:col-span-3"><Input value={ins.exteriorCondition} onChange={(e) => setIns({ ...ins, exteriorCondition: e.target.value })} /></Field>
            <Field label={th ? 'ความเสียหายเดิมที่พบ' : 'Existing damage'} className="sm:col-span-3"><Textarea value={ins.existingDamage} onChange={(e) => setIns({ ...ins, existingDamage: e.target.value })} /></Field>
          </div>
          <p className="mb-2 mt-4 text-sm font-medium text-ink">{th ? 'อุปกรณ์ที่อยู่ในรถ' : 'Accessories in the vehicle'}</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {ACCESSORIES.map(([a, b]) => { const v = th ? a : b; return <Checkbox key={b} label={v} checked={ins.accessories.includes(v)} onChange={(c) => setIns({ ...ins, accessories: c ? [...ins.accessories, v] : ins.accessories.filter((x) => x !== v) })} />; })}
          </div>
          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-medium text-ink">{t('photos')}</p>
              <div className="grid grid-cols-4 gap-2">
                {photos.map((p, i) => (
                  <div key={i} className="relative aspect-square overflow-hidden rounded-lg border border-line">
                    <img src={URL.createObjectURL(p)} alt="" className="size-full object-cover" />
                    <button onClick={() => setPhotos(photos.filter((_, k) => k !== i))} className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white" aria-label="remove"><X className="size-3.5" /></button>
                  </div>
                ))}
                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line text-ink-3 hover:border-brand hover:text-brand">
                  <ImagePlus className="size-6" /><span className="text-xs font-semibold">{t('add')}</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple className="hidden" onChange={(e) => { setPhotos([...photos, ...Array.from(e.target.files ?? [])].slice(0, 20)); e.target.value = ''; }} />
                </label>
              </div>
            </div>
            <div><p className="mb-2 text-sm font-medium text-ink">{t('signature')}</p><SignaturePad value={signature} onChange={setSignature} /></div>
          </div>
          <Field label={t('remarks')} className="mt-4"><Textarea value={ins.notes} onChange={(e) => setIns({ ...ins, notes: e.target.value })} /></Field>
        </Card>
      )}

      {step === 3 && (
        <Card title={th ? 'ตรวจทานก่อนยืนยัน' : 'Review before confirming'}>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div><dt className="text-ink-2">{th ? 'รถ' : 'Vehicle'}</dt><dd className="font-semibold text-ink">{vehicle ? `${vehicle.registration ?? ''} · ${vehicle.vin}` : newVeh ? `${newVeh.registration} · ${newVeh.vin.toUpperCase()} (${th ? 'รถใหม่' : 'new'})` : '—'}</dd></div>
            <div><dt className="text-ink-2">{t('receivedAt')}</dt><dd className="font-semibold text-ink">{j.receivedAt.replace('T', ' ')}</dd></div>
            <div className="sm:col-span-2"><dt className="text-ink-2">{t('complaint')}</dt><dd className="whitespace-pre-wrap text-ink">{j.complaint}</dd></div>
            <div><dt className="text-ink-2">{t('priority')}</dt><dd className="text-ink">{L(LABELS, j.priority)} {j.vehicleDown && <Badge tone="crit">{t('vehicleDown')}</Badge>}</dd></div>
            <div><dt className="text-ink-2">{t('photos')} / {t('signature')}</dt><dd className="text-ink">{photos.length} · {signature ? '✓' : '—'}</dd></div>
          </dl>
          <Notice>{th ? 'เมื่อยืนยัน ระบบจะออกเลขที่งานและเริ่มนับอายุงานทันที ส่วน "บันทึกร่าง" จะยังไม่นับเป็นรถในศูนย์' : 'Confirming issues a job number and starts the aging clock. "Save draft" keeps it out of workshop counts.'}</Notice>
        </Card>
      )}

      {err && <div className="mt-4"><Notice tone="crit">{err}</Notice></div>}

      <div className="sticky bottom-0 mt-5 flex items-center justify-between gap-2 border-t border-line bg-page/90 py-3 backdrop-blur">
        <Button variant="secondary" size="lg" icon={<ChevronLeft className="size-5" />} disabled={step === 0} onClick={() => setStep(step - 1)}>{t('back')}</Button>
        <div className="flex gap-2">
          {step >= 1 && <Button variant="secondary" size="lg" loading={busy} disabled={!vehicleOk || !complaintOk} onClick={() => submit(true)}>{t('saveDraft')}</Button>}
          {step < 3
            ? <Button size="lg" disabled={!steps[step].ok} onClick={() => setStep(step + 1)}>{t('next')}<ChevronRight className="size-5" /></Button>
            : <Button size="lg" loading={busy} disabled={!vehicleOk || !complaintOk} icon={<Check className="size-5" />} onClick={() => submit(false)}>{th ? 'ยืนยันรับรถ' : 'Confirm reception'}</Button>}
        </div>
      </div>
    </div>
  );
}
