import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, Pencil, Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { fmtDateTime } from '../../lib/format';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Loading, Modal, Notice, Pill, Select, useToast } from '../../components/ui';

interface Center { id: string; dealerId: string; code: string; name: string; address: string | null; phone: string | null; contactName: string | null; operatingHours: string | null; bayCapacity: number | null; active: boolean }
interface Dealer {
  id: string; code: string; name: string; nameEn: string | null; themeColor: string; address: string | null; province: string | null; phone: string | null; email: string | null; status: string;
  regionalManagerId: string | null; pinLockedUntil: string | null; regionalManager: { id: string; fullName: string } | null; serviceCenters: Center[]; _count: { users: number };
}

export function DealersAdmin() {
  const { pick, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const { refresh } = useAuth();
  const [edit, setEdit] = useState<Dealer | 'new' | null>(null);
  const [pinFor, setPinFor] = useState<Dealer | null>(null);
  const [centerFor, setCenterFor] = useState<{ dealer: Dealer; center?: Center } | null>(null);
  const res = useQuery({ queryKey: ['admin-dealers'], queryFn: () => api.get<{ items: Dealer[] }>('/admin/dealers') });
  const inv = () => { qc.invalidateQueries({ queryKey: ['admin-dealers'] }); void refresh(); };
  const unlock = useMutation({ mutationFn: (id: string) => api.post(`/admin/dealers/${id}/unlock-pin`), onSuccess: () => { toast.ok(); inv(); }, onError: toast.error });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const locked = (d: Dealer) => d.pinLockedUntil && Date.parse(d.pinLockedUntil) > Date.now();
  return (
    <div className="grid gap-4">
      <div className="flex justify-end"><Button icon={<Plus className="size-4" />} onClick={() => setEdit('new')}>{pick('เพิ่มศูนย์บริการ', 'New dealer')}</Button></div>
      {res.data!.items.map((d) => (
        <Card key={d.id}>
          <div className="flex flex-wrap items-start gap-3">
            <span className="mt-1 size-4 rounded-full" style={{ background: d.themeColor }} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5"><span className="font-mono font-semibold">{d.code}</span><Pill value={d.status} />{locked(d) && <Badge tone="crit" icon={<Lock className="size-3" />}>{pick('PIN ถูกล็อก', 'PIN locked')} · {fmtDateTime(d.pinLockedUntil, lang)}</Badge>}</div>
              <p className="font-medium">{d.name}{d.nameEn ? <span className="text-ink-2"> · {d.nameEn}</span> : null}</p>
              <p className="text-sm text-ink-2">{[d.province, d.phone, d.email].filter(Boolean).join(' · ') || '—'} · {d._count.users} {pick('ผู้ใช้', 'users')}{d.regionalManager ? ` · RSM: ${d.regionalManager.fullName}` : ''}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {locked(d) && <Button size="sm" variant="secondary" loading={unlock.isPending} onClick={() => unlock.mutate(d.id)}>{pick('ปลดล็อก PIN', 'Unlock PIN')}</Button>}
              <Button size="sm" variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setPinFor(d)}>{pick('ตั้ง PIN ใหม่', 'Reset PIN')}</Button>
              <Button size="sm" variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(d)}>{pick('แก้ไข', 'Edit')}</Button>
            </div>
          </div>
          <div className="mt-3 border-t border-line pt-3">
            <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold">{pick('ศูนย์ซ่อม / สาขา', 'Service centers')}</p>
              <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setCenterFor({ dealer: d })}>{pick('เพิ่ม', 'Add')}</Button></div>
            <div className="flex flex-wrap gap-2">
              {d.serviceCenters.map((c) => (
                <button key={c.id} onClick={() => setCenterFor({ dealer: d, center: c })} className={`rounded-lg border px-3 py-2 text-left text-sm hover:border-brand/40 ${c.active ? 'border-line' : 'border-dashed border-line opacity-60'}`}>
                  <p className="font-medium"><span className="font-mono text-xs text-ink-3">{c.code}</span> {c.name}</p>
                  <p className="text-xs text-ink-2">{c.bayCapacity ? `${c.bayCapacity} ${pick('ช่องซ่อม', 'bays')}` : ''}{c.active ? '' : ` · ${pick('ปิดใช้งาน', 'inactive')}`}</p>
                </button>
              ))}
            </div>
          </div>
        </Card>
      ))}
      {edit && <DealerForm dealer={edit === 'new' ? null : edit} onClose={() => { setEdit(null); inv(); }} />}
      {pinFor && <PinReset dealer={pinFor} onClose={() => { setPinFor(null); inv(); }} />}
      {centerFor && <CenterForm dealer={centerFor.dealer} center={centerFor.center} onClose={() => { setCenterFor(null); inv(); }} />}
    </div>
  );
}

function DealerForm({ dealer, onClose }: { dealer: Dealer | null; onClose: () => void }) {
  const { t, pick } = useI18n();
  const toast = useToast();
  const users = useQuery({ queryKey: ['admin-users', ''], queryFn: () => api.get<{ items: { id: string; fullName: string; role: string }[] }>('/admin/users') });
  const [f, setF] = useState({
    code: dealer?.code ?? '', name: dealer?.name ?? '', nameEn: dealer?.nameEn ?? '', themeColor: dealer?.themeColor ?? '#1d5fd1', address: dealer?.address ?? '', province: dealer?.province ?? '',
    phone: dealer?.phone ?? '', email: dealer?.email ?? '', status: dealer?.status ?? 'ACTIVE', regionalManagerId: dealer?.regionalManagerId ?? '', pin: '',
  });
  const m = useMutation({
    mutationFn: () => {
      const o = (s: string) => (s.trim() ? s.trim() : null);
      const body = { code: f.code.trim(), name: f.name.trim(), nameEn: o(f.nameEn), themeColor: f.themeColor, address: o(f.address), province: o(f.province), phone: o(f.phone), email: o(f.email), status: f.status, regionalManagerId: f.regionalManagerId || null };
      return dealer ? api.patch(`/admin/dealers/${dealer.id}`, body) : api.post('/admin/dealers', { ...body, pin: f.pin });
    },
    onSuccess: () => { toast.ok(); onClose(); }, onError: toast.error,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const valid = f.code.trim().length >= 2 && f.name.trim().length >= 2 && (dealer || /^\d{6}$/.test(f.pin));
  return (
    <Modal open onClose={onClose} size="lg" title={dealer ? `${pick('แก้ไข', 'Edit')} ${dealer.code}` : pick('เพิ่มศูนย์บริการ', 'New dealer')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>{t('save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('dealerCode')} required><Input className="uppercase" value={f.code} onChange={set('code')} /></Field>
        <Field label={t('status')}><Select value={f.status} onChange={set('status')}><option value="ACTIVE">ACTIVE</option><option value="SUSPENDED">SUSPENDED</option></Select></Field>
        <Field label={pick('ชื่อ (ไทย)', 'Name (Thai)')} required><Input value={f.name} onChange={set('name')} /></Field>
        <Field label={pick('ชื่อ (อังกฤษ)', 'Name (English)')}><Input value={f.nameEn} onChange={set('nameEn')} /></Field>
        <Field label={pick('จังหวัด', 'Province')}><Input value={f.province} onChange={set('province')} /></Field>
        <Field label={pick('สีประจำศูนย์', 'Theme color')}><div className="flex gap-2"><input type="color" value={f.themeColor} onChange={set('themeColor')} className="h-10 w-14 rounded border border-line" aria-label="color" /><Input value={f.themeColor} onChange={set('themeColor')} /></div></Field>
        <Field label={pick('โทรศัพท์', 'Phone')}><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label="Email"><Input value={f.email} onChange={set('email')} /></Field>
        <Field label={pick('ที่อยู่', 'Address')} className="sm:col-span-2"><Input value={f.address} onChange={set('address')} /></Field>
        <Field label={pick('ผู้จัดการภูมิภาคที่ดูแล', 'Regional manager')}>
          <Select value={f.regionalManagerId} onChange={set('regionalManagerId')}><option value="">—</option>
            {(users.data?.items ?? []).filter((u) => u.role === 'REGIONAL_SERVICE_MANAGER').map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</Select>
        </Field>
        {!dealer && <Field label={t('dealerPin')} required hint={pick('ตัวเลข 6 หลัก — ใช้ร่วมกับชื่อผู้ใช้และรหัสผ่านเสมอ', '6 digits — always used together with username and password')}><Input inputMode="numeric" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></Field>}
      </div>
      {dealer && f.status === 'SUSPENDED' && dealer.status !== 'SUSPENDED' && <div className="mt-3"><Notice tone="warn">{pick('การระงับจะออกจากระบบผู้ใช้ทุกคนของศูนย์นี้ทันที', 'Suspending signs out every user of this dealer immediately.')}</Notice></div>}
    </Modal>
  );
}

function PinReset({ dealer, onClose }: { dealer: Dealer; onClose: () => void }) {
  const { t, pick } = useI18n();
  const toast = useToast();
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const m = useMutation({ mutationFn: () => api.patch(`/admin/dealers/${dealer.id}`, { pin }), onSuccess: () => { toast.ok(); onClose(); }, onError: toast.error });
  return (
    <Modal open onClose={onClose} title={`${pick('ตั้ง PIN ใหม่', 'Reset PIN')} · ${dealer.code}`}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={m.isPending} disabled={!/^\d{6}$/.test(pin) || pin !== pin2} onClick={() => m.mutate()}>{t('save')}</Button></>}>
      <div className="grid gap-3">
        <Field label={pick('PIN ใหม่ (6 หลัก)', 'New PIN (6 digits)')}><Input type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="new-password" /></Field>
        <Field label={pick('ยืนยัน PIN', 'Confirm PIN')} error={pin2 && pin !== pin2 ? t('passwordMismatch') : undefined}><Input type="password" inputMode="numeric" maxLength={6} value={pin2} onChange={(e) => setPin2(e.target.value.replace(/\D/g, ''))} autoComplete="new-password" /></Field>
        <p className="text-xs text-ink-3">{pick('PIN ถูกเก็บแบบเข้ารหัสทางเดียว ผู้ดูแลระบบไม่สามารถดู PIN เดิมได้ — แจ้ง PIN ใหม่ให้ศูนย์ผ่านช่องทางที่ปลอดภัย', 'PINs are stored as one-way hashes and cannot be viewed. Share the new PIN with the dealer through a secure channel.')}</p>
      </div>
    </Modal>
  );
}

function CenterForm({ dealer, center, onClose }: { dealer: Dealer; center?: Center; onClose: () => void }) {
  const { t, pick } = useI18n();
  const toast = useToast();
  const [f, setF] = useState({ code: center?.code ?? '', name: center?.name ?? '', address: center?.address ?? '', phone: center?.phone ?? '', contactName: center?.contactName ?? '', operatingHours: center?.operatingHours ?? '', bayCapacity: center?.bayCapacity?.toString() ?? '', active: center?.active ?? true });
  const m = useMutation({
    mutationFn: () => {
      const o = (s: string) => (s.trim() ? s.trim() : null);
      const body = { code: f.code.trim(), name: f.name.trim(), address: o(f.address), phone: o(f.phone), contactName: o(f.contactName), operatingHours: o(f.operatingHours), bayCapacity: f.bayCapacity ? Number(f.bayCapacity) : null, active: f.active };
      return center ? api.patch(`/admin/service-centers/${center.id}`, body) : api.post(`/admin/dealers/${dealer.id}/service-centers`, body);
    },
    onSuccess: () => { toast.ok(); onClose(); }, onError: toast.error,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title={`${dealer.code} · ${center ? pick('แก้ไขศูนย์ซ่อม', 'Edit service center') : pick('เพิ่มศูนย์ซ่อม', 'New service center')}`}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={m.isPending} disabled={!f.code.trim() || f.name.trim().length < 2} onClick={() => m.mutate()}>{t('save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={pick('รหัส', 'Code')} required><Input className="uppercase" value={f.code} onChange={set('code')} /></Field>
        <Field label={pick('ชื่อ', 'Name')} required><Input value={f.name} onChange={set('name')} /></Field>
        <Field label={pick('ผู้ติดต่อ', 'Contact')}><Input value={f.contactName} onChange={set('contactName')} /></Field>
        <Field label={pick('โทรศัพท์', 'Phone')}><Input value={f.phone} onChange={set('phone')} /></Field>
        <Field label={pick('เวลาทำการ', 'Operating hours')}><Input value={f.operatingHours} onChange={set('operatingHours')} /></Field>
        <Field label={pick('จำนวนช่องซ่อม', 'Bay capacity')}><Input type="number" min={0} value={f.bayCapacity} onChange={set('bayCapacity')} /></Field>
        <Field label={pick('ที่อยู่', 'Address')} className="sm:col-span-2"><Input value={f.address} onChange={set('address')} /></Field>
        <Checkbox label={pick('เปิดใช้งาน', 'Active')} checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
      </div>
    </Modal>
  );
}

