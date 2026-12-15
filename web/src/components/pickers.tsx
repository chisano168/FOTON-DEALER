import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, ChevronDown, FileText, ImagePlus, Loader2, PenLine, Plus, Search, Trash2, Upload, Zap } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useI18n, LABELS } from '../lib/i18n';
import { fmtDateTime } from '../lib/format';
import { Badge, Button, Field, Input, Modal, Notice, Select, Textarea, useDebounced, useToast } from './ui';

/* ───────── Vehicle model picker ───────── */
export interface ModelOption { id: string; officialName: string; sourceType: string; productCategory: string | null; vehicleType: string | null; fuelType: string | null; powertrain: string; imageUrl: string | null }
export interface ModelChoice { modelId?: string | null; customModel?: { name: string; vehicleType?: string; fuelType?: string; engineType?: string; description?: string; reason?: string } }

export function ModelPicker({ value, onChange }: { value: ModelChoice; onChange: (v: ModelChoice) => void }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 200);
  const box = useRef<HTMLDivElement>(null);
  const models = useQuery({ queryKey: ['models', dq], queryFn: () => api.get(`/master/models${qs({ q: dq })}`) });
  const all = useQuery({ queryKey: ['models', ''], queryFn: () => api.get('/master/models') });
  const items: ModelOption[] = models.data?.items ?? [];
  const selected: ModelOption | undefined = (all.data?.items ?? []).find((m: ModelOption) => m.id === value.modelId) ?? items.find((m) => m.id === value.modelId);
  const isCustom = !!value.customModel;
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const groups = items.reduce<Record<string, ModelOption[]>>((acc, m) => { (acc[m.productCategory ?? '—'] ??= []).push(m); return acc; }, {});
  const th = lang === 'th';

  return (
    <div className="space-y-3">
      <div ref={box} className="relative">
        <button type="button" onClick={() => setOpen((o) => !o)}
          className="flex h-12 w-full items-center gap-2 rounded-lg border border-line bg-surface px-3 text-left text-sm focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand/15">
          {selected ? <><span className="flex-1 truncate font-semibold text-ink">{selected.officialName}</span><Badge tone={selected.sourceType === 'OFFICIAL' ? 'ok' : 'brand'}>{LABELS[selected.sourceType]?.[th ? 0 : 1]}</Badge></>
            : isCustom ? <><span className="flex-1 truncate font-semibold text-ink">{t('otherModel')}</span><Badge tone="warn">{t('pendingModelReview')}</Badge></>
            : <span className="flex-1 text-ink-3">{t('selectModel')}</span>}
          <ChevronDown className="size-4 text-ink-3" />
        </button>
        {open && (
          <div className="absolute left-0 right-0 top-14 z-30 rounded-xl border border-line bg-surface p-2 shadow-xl animate-fade-up">
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
              <Input autoFocus className="pl-9" placeholder={t('searchModel')} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="scroll-thin max-h-72 overflow-y-auto">
              {models.isLoading && <p className="p-3 text-sm text-ink-2">{t('loading')}</p>}
              {!models.isLoading && !items.length && <p className="p-3 text-sm text-ink-2">{dq ? t('noData') : t('noOfficialModels')}</p>}
              {Object.entries(groups).map(([cat, ms]) => (
                <div key={cat} className="mb-1">
                  <p className="px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-ink-3">{cat}</p>
                  {ms.map((m) => (
                    <button key={m.id} type="button" onClick={() => { onChange({ modelId: m.id }); setOpen(false); }}
                      className={clsx('flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface-2', value.modelId === m.id && 'bg-brand/8')}>
                      {m.imageUrl ? <img src={m.imageUrl} alt="" className="h-8 w-12 rounded object-cover" loading="lazy" referrerPolicy="no-referrer" /> : <span className="grid h-8 w-12 place-items-center rounded bg-surface-2 text-ink-3">{m.powertrain === 'EV' ? <Zap className="size-4" /> : '—'}</span>}
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink">{m.officialName}</span><span className="block truncate text-xs text-ink-2">{[m.vehicleType, m.fuelType, LABELS[m.powertrain]?.[th ? 0 : 1]].filter(Boolean).join(' · ')}</span></span>
                      {m.sourceType !== 'OFFICIAL' && <Badge tone="brand">{LABELS[m.sourceType]?.[th ? 0 : 1]}</Badge>}
                      {value.modelId === m.id && <Check className="size-4 text-brand" />}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <button type="button" onClick={() => { onChange({ customModel: { name: q || '' } }); setOpen(false); }}
              className="mt-1 flex w-full items-center gap-2 rounded-lg border border-dashed border-warn/50 px-3 py-2.5 text-left text-sm font-semibold text-ink hover:bg-warn/8">
              <Plus className="size-4 text-warn" />{t('otherModel')}
            </button>
          </div>
        )}
      </div>
      {isCustom && (
        <div className="space-y-3 rounded-xl border border-warn/40 bg-warn/5 p-3 animate-fade-up">
          <Notice tone="warn">{th ? 'รุ่นนี้จะถูกบันทึกเป็น "รอตรวจสอบรุ่นรถ" และแสดงแยกในรายงานจนกว่าผู้จัดการภูมิภาคจะตรวจสอบ' : 'This model will be saved as PENDING MODEL REVIEW and reported separately until regional review.'}</Notice>
          <Field label={t('customModelName')} required><Input value={value.customModel!.name} onChange={(e) => onChange({ customModel: { ...value.customModel!, name: e.target.value } })} maxLength={120} /></Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={th ? 'ประเภทรถ' : 'Vehicle type'}><Input value={value.customModel!.vehicleType ?? ''} onChange={(e) => onChange({ customModel: { ...value.customModel!, vehicleType: e.target.value } })} /></Field>
            <Field label={th ? 'เชื้อเพลิง' : 'Fuel type'}><Input value={value.customModel!.fuelType ?? ''} onChange={(e) => onChange({ customModel: { ...value.customModel!, fuelType: e.target.value } })} /></Field>
            <Field label={th ? 'เครื่องยนต์/มอเตอร์' : 'Engine / motor'}><Input value={value.customModel!.engineType ?? ''} onChange={(e) => onChange({ customModel: { ...value.customModel!, engineType: e.target.value } })} /></Field>
          </div>
          <Field label={th ? 'เหตุผลที่ไม่มีในรายการ' : 'Why is it not listed?'}><Input value={value.customModel!.reason ?? ''} onChange={(e) => onChange({ customModel: { ...value.customModel!, reason: e.target.value } })} /></Field>
        </div>
      )}
    </div>
  );
}

/* ───────── Customer picker (search + quick create) ───────── */
export interface CustomerLite { id: string; name: string; type: string; phone?: string | null; code?: string }
export function CustomerPicker({ value, onChange }: { value: CustomerLite | null; onChange: (c: CustomerLite | null) => void }) {
  const { t, lang, L } = useI18n();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const [creating, setCreating] = useState(false);
  const res = useQuery({ queryKey: ['customers', 'pick', dq], queryFn: () => api.get(`/master/customers${qs({ q: dq, pageSize: 8 })}`), enabled: !value });
  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5">
        <div className="min-w-0 flex-1"><p className="truncate font-semibold text-ink">{value.name}</p><p className="text-xs text-ink-2">{L(LABELS, value.type)} {value.phone ? `· ${value.phone}` : ''}</p></div>
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>{lang === 'th' ? 'เปลี่ยน' : 'Change'}</Button>
      </div>
    );
  }
  return (
    <div>
      <div className="flex gap-2">
        <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" /><Input className="pl-9" placeholder={lang === 'th' ? 'ค้นหาชื่อลูกค้า / เบอร์โทร' : 'Search customer name / phone'} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Button variant="secondary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{t('add')}</Button>
      </div>
      <div className="mt-2 space-y-1">
        {(res.data?.items ?? []).map((c: CustomerLite) => (
          <button key={c.id} type="button" onClick={() => onChange(c)} className="flex w-full items-center gap-3 rounded-lg border border-line px-3 py-2 text-left hover:border-brand/40 hover:bg-surface-2">
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink">{c.name}</span><span className="text-xs text-ink-2">{c.code} · {L(LABELS, c.type)} {c.phone ? `· ${c.phone}` : ''}</span></span>
          </button>
        ))}
      </div>
      {creating && <CustomerForm open onClose={() => setCreating(false)} onSaved={(c) => { setCreating(false); onChange(c); }} />}
    </div>
  );
}

export function CustomerForm({ open, onClose, onSaved, initial }: { open: boolean; onClose: () => void; onSaved: (c: CustomerLite) => void; initial?: Record<string, unknown> & { id?: string } }) {
  const { t, lang, L } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const th = lang === 'th';
  const [f, setF] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = { type: 'INDIVIDUAL', importance: 'STANDARD' };
    if (initial) for (const [k, v] of Object.entries(initial)) if (v !== null && v !== undefined && typeof v !== 'object') o[k] = String(v);
    return o;
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name, type: f.type, phone: f.phone || null, email: f.email || null, taxId: f.taxId || null, contactPerson: f.contactPerson || null, fleetManager: f.fleetManager || null, address: f.address || null, fleetSize: f.fleetSize ? Number(f.fleetSize) : null, importance: f.importance, preferredContact: f.preferredContact || null, notes: f.notes || null };
      const c = initial?.id ? await api.patch(`/master/customers/${initial.id}`, body) : await api.post('/master/customers', body);
      toast.ok(); void qc.invalidateQueries({ queryKey: ['customers'] }); onSaved(c);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const fld = (k: string, label: string, props: Record<string, unknown> = {}) => <Field label={label}><Input value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></Field>;
  return (
    <Modal open={open} onClose={onClose} title={initial?.id ? t('edit') : (th ? 'เพิ่มลูกค้า' : 'New customer')} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={busy} disabled={!f.name?.trim()} onClick={save}>{t('save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={th ? 'ชื่อลูกค้า / บริษัท' : 'Customer / company name'} required className="sm:col-span-2"><Input value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={th ? 'ประเภท' : 'Type'}><Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{['INDIVIDUAL', 'FLEET', 'CORPORATE', 'GOVERNMENT'].map((x) => <option key={x} value={x}>{L(LABELS, x)}</option>)}</Select></Field>
        <Field label={th ? 'ระดับความสำคัญ' : 'Importance'}><Select value={f.importance} onChange={(e) => setF({ ...f, importance: e.target.value })}>{['STANDARD', 'KEY', 'STRATEGIC'].map((x) => <option key={x} value={x}>{L(LABELS, x)}</option>)}</Select></Field>
        {fld('phone', th ? 'โทรศัพท์' : 'Phone', { inputMode: 'tel' })}
        {fld('email', 'Email', { type: 'email' })}
        {fld('contactPerson', th ? 'ผู้ติดต่อ' : 'Contact person')}
        {fld('taxId', th ? 'เลขผู้เสียภาษี' : 'Tax ID')}
        {f.type !== 'INDIVIDUAL' && <>{fld('fleetManager', th ? 'ผู้จัดการกองรถ' : 'Fleet manager')}{fld('fleetSize', th ? 'จำนวนรถในกอง' : 'Fleet size', { type: 'number', min: 0 })}</>}
        {fld('preferredContact', th ? 'ช่องทางติดต่อที่สะดวก' : 'Preferred contact')}
        <Field label={th ? 'ที่อยู่' : 'Address'} className="sm:col-span-2"><Textarea value={f.address ?? ''} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label={t('remarks')} className="sm:col-span-2"><Textarea value={f.notes ?? ''} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/* ───────── Vehicle form ───────── */
export interface VehicleFormValue { vin: string; registration: string; model: ModelChoice; powertrain: string; fleetNumber: string; color: string; engineNumber: string; motorNumber: string; batteryInfo: string; odometer: string; warrantyStart: string; warrantyEnd: string; customer: CustomerLite | null; notes: string }
export const emptyVehicle = (): VehicleFormValue => ({ vin: '', registration: '', model: {}, powertrain: 'UNKNOWN', fleetNumber: '', color: '', engineNumber: '', motorNumber: '', batteryInfo: '', odometer: '', warrantyStart: '', warrantyEnd: '', customer: null, notes: '' });
export function vehicleBody(v: VehicleFormValue, includeModel = true) {
  const opt = (s: string) => (s.trim() ? s.trim() : null);
  return {
    vin: v.vin.trim().toUpperCase(), registration: opt(v.registration),
    ...(includeModel ? (v.model.modelId ? { modelId: v.model.modelId } : v.model.customModel ? { customModel: Object.fromEntries(Object.entries(v.model.customModel).filter(([, x]) => x)) } : {}) : {}),
    powertrain: v.powertrain, fleetNumber: opt(v.fleetNumber), color: opt(v.color), engineNumber: opt(v.engineNumber), motorNumber: opt(v.motorNumber), batteryInfo: opt(v.batteryInfo),
    odometer: v.odometer ? Number(v.odometer) : null, warrantyStart: v.warrantyStart ? new Date(`${v.warrantyStart}T00:00:00+07:00`).toISOString() : null,
    warrantyEnd: v.warrantyEnd ? new Date(`${v.warrantyEnd}T00:00:00+07:00`).toISOString() : null, customerId: v.customer?.id ?? null, notes: opt(v.notes),
  };
}
export function VehicleFields({ v, set, showModel = true }: { v: VehicleFormValue; set: (v: VehicleFormValue) => void; showModel?: boolean }) {
  const { t, lang, L } = useI18n();
  const th = lang === 'th';
  const ev = v.powertrain === 'EV' || v.powertrain === 'HYBRID';
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('vin')} required hint={th ? 'ตรวจสอบจากเล่มทะเบียน/ตัวรถ' : 'Check against registration book / chassis'}><Input className="uppercase tabular" value={v.vin} onChange={(e) => set({ ...v, vin: e.target.value })} maxLength={40} /></Field>
        <Field label={t('registration')}><Input value={v.registration} onChange={(e) => set({ ...v, registration: e.target.value })} maxLength={40} /></Field>
      </div>
      {showModel && <Field label={t('model')} required><ModelPicker value={v.model} onChange={(m) => set({ ...v, model: m })} /></Field>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('powertrain')}><Select value={v.powertrain} onChange={(e) => set({ ...v, powertrain: e.target.value })}>{['ICE', 'EV', 'HYBRID', 'UNKNOWN'].map((x) => <option key={x} value={x}>{L(LABELS, x)}</option>)}</Select></Field>
        <Field label={th ? 'เลขรถในกอง' : 'Fleet number'}><Input value={v.fleetNumber} onChange={(e) => set({ ...v, fleetNumber: e.target.value })} /></Field>
        <Field label={th ? 'สี' : 'Color'}><Input value={v.color} onChange={(e) => set({ ...v, color: e.target.value })} /></Field>
        {!ev && <Field label={th ? 'เลขเครื่องยนต์' : 'Engine number'}><Input value={v.engineNumber} onChange={(e) => set({ ...v, engineNumber: e.target.value })} /></Field>}
        {ev && <Field label={th ? 'เลขมอเตอร์' : 'Motor number'}><Input value={v.motorNumber} onChange={(e) => set({ ...v, motorNumber: e.target.value })} /></Field>}
        {ev && <Field label={th ? 'ข้อมูลแบตเตอรี่' : 'Battery info'}><Input value={v.batteryInfo} onChange={(e) => set({ ...v, batteryInfo: e.target.value })} /></Field>}
        <Field label={t('odometer')}><Input type="number" min={0} value={v.odometer} onChange={(e) => set({ ...v, odometer: e.target.value })} /></Field>
        <Field label={th ? 'เริ่มรับประกัน' : 'Warranty start'}><Input type="date" value={v.warrantyStart} onChange={(e) => set({ ...v, warrantyStart: e.target.value })} /></Field>
        <Field label={th ? 'สิ้นสุดรับประกัน' : 'Warranty end'}><Input type="date" value={v.warrantyEnd} onChange={(e) => set({ ...v, warrantyEnd: e.target.value })} /></Field>
      </div>
      <Field label={t('customer')}><CustomerPicker value={v.customer} onChange={(c) => set({ ...v, customer: c })} /></Field>
    </div>
  );
}

/* ───────── Signature pad ───────── */
export function SignaturePad({ value, onChange }: { value: string | null; onChange: (dataUrl: string | null) => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio; c.height = c.offsetHeight * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio); ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827';
    if (value) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0, c.offsetWidth, c.offsetHeight); img.src = value; }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  return (
    <div>
      <div className="relative rounded-xl border-2 border-dashed border-line bg-white">
        <canvas ref={ref} className="h-40 w-full touch-none rounded-xl" aria-label={t('signature')}
          onPointerDown={(e) => { drawing.current = true; const [x, y] = pos(e); const ctx = ref.current!.getContext('2d')!; ctx.beginPath(); ctx.moveTo(x, y); ref.current!.setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (!drawing.current) return; const [x, y] = pos(e); const ctx = ref.current!.getContext('2d')!; ctx.lineTo(x, y); ctx.stroke(); dirty.current = true; }}
          onPointerUp={() => { drawing.current = false; if (dirty.current) onChange(ref.current!.toDataURL('image/png')); }} />
        {!value && <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-gray-400"><span className="flex items-center gap-2"><PenLine className="size-4" />{t('signature')}</span></span>}
      </div>
      <div className="mt-1.5 flex justify-end">
        <Button type="button" size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); dirty.current = false; onChange(null); }}>{t('clearSignature')}</Button>
      </div>
    </div>
  );
}

/* ───────── Attachments ───────── */
interface Att { id: string; fileName: string; mimeType: string; size: number; createdAt: string }
export function Attachments({ entityType, entityId, canUpload, title }: { entityType: string; entityId: string; canUpload: boolean; title?: ReactNode }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const key = ['attachments', entityType, entityId];
  const list = useQuery({ queryKey: key, queryFn: () => api.get(`/system/attachments${qs({ entityType, entityId })}`) });
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(files)) {
        if (f.size > 10 * 1024 * 1024) { toast.error(`${f.name}: > 10 MB`); continue; }
        const fd = new FormData(); fd.append('entityType', entityType); fd.append('entityId', entityId); fd.append('file', await maybeCompress(f));
        await api.post('/system/attachments', fd);
      }
      toast.ok(); void qc.invalidateQueries({ queryKey: key });
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const items: Att[] = list.data?.items ?? [];
  return (
    <div>
      {title && <p className="mb-2 text-sm font-semibold text-ink">{title}</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-6">
        {items.map((a) => (
          <a key={a.id} href={`/api/v1/system/attachments/${a.id}?inline=1`} target="_blank" rel="noreferrer" className="group relative aspect-square overflow-hidden rounded-lg border border-line bg-surface-2" title={`${a.fileName} · ${fmtDateTime(a.createdAt, lang)}`}>
            {a.mimeType.startsWith('image/') ? <img src={`/api/v1/system/attachments/${a.id}`} alt={a.fileName} className="size-full object-cover transition group-hover:scale-105" loading="lazy" /> : <span className="grid size-full place-items-center text-ink-3"><FileText className="size-8" /></span>}
            <span className="absolute inset-x-0 bottom-0 truncate bg-black/50 px-1.5 py-0.5 text-[10px] text-white">{a.fileName}</span>
          </a>
        ))}
        {canUpload && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line text-ink-3 transition hover:border-brand hover:text-brand">
            {busy ? <Loader2 className="size-6 animate-spin" /> : <ImagePlus className="size-6" />}
            <span className="text-xs font-semibold">{t('upload')}</span>
            <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" className="hidden" disabled={busy} onChange={(e) => { void upload(e.target.files); e.target.value = ''; }} />
          </label>
        )}
      </div>
      {!items.length && !canUpload && <p className="text-sm text-ink-3">{t('noData')}</p>}
    </div>
  );
}

/** Downscale large phone photos before upload (keeps JPEG, max 2000px) to save bandwidth. */
async function maybeCompress(f: File): Promise<File> {
  if (!/^image\/(jpeg|png)$/.test(f.type) || f.size < 1.5 * 1024 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], f.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : f;
  } catch { return f; }
}

export { Upload };
