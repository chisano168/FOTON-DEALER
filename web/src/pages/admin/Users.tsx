import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { ROLES, useI18n } from '../../lib/i18n';
import { fmtDateTime } from '../../lib/format';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Loading, Modal, Notice, Select, Table, useDebounced, useToast } from '../../components/ui';

interface AdminUser {
  id: string; username: string; fullName: string; email: string | null; phone: string | null; role: string; dealerId: string | null; serviceCenterId: string | null; active: boolean;
  language: string; skills: string[]; dailyCapacityHours: number | null; lockedUntil: string | null; lastLoginAt: string | null; assignments: { dealerId: string }[];
}
const REGIONAL = ['SUPER_ADMIN', 'REGIONAL_SERVICE_MANAGER', 'REGIONAL_VIEWER'];

export function UsersAdmin() {
  const { t, L, pick, lang } = useI18n();
  const { me } = useAuth();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [dealerId, setDealerId] = useState('');
  const [edit, setEdit] = useState<AdminUser | 'new' | null>(null);
  const res = useQuery({ queryKey: ['admin-users', dq, dealerId], queryFn: () => api.get<{ items: AdminUser[] }>(`/admin/users${qs({ q: dq, dealerId })}`) });
  const code = (id: string | null) => (id ? me?.dealers.find((d) => d.id === id)?.code ?? '?' : pick('ภูมิภาค', 'Regional'));
  return (
    <Card pad={false}>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" />
          <Input className="pl-9" placeholder={pick('ค้นหาชื่อผู้ใช้หรือชื่อ', 'Search username or name')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="w-auto" value={dealerId} onChange={(e) => setDealerId(e.target.value)}>
          <option value="">{t('allDealers')}</option>{me?.dealers.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}
        </Select>
        <Button icon={<Plus className="size-4" />} onClick={() => setEdit('new')}>{pick('เพิ่มผู้ใช้', 'New user')}</Button>
      </div>
      {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
        <Table<AdminUser> rows={res.data!.items} rowKey={(u) => u.id} onRowClick={(u) => setEdit(u)} columns={[
          { key: 'u', header: t('username'), render: (u) => <div><p className="font-mono text-sm font-semibold">{u.username}</p><p className="text-sm">{u.fullName}</p></div> },
          { key: 'r', header: pick('บทบาท', 'Role'), render: (u) => <Badge tone={REGIONAL.includes(u.role) ? 'brand' : 'neutral'}>{L(ROLES, u.role)}</Badge> },
          { key: 'd', header: t('dealer'), render: (u) => <span className="text-sm">{code(u.dealerId)}{u.assignments.length ? ` → ${u.assignments.map((a) => code(a.dealerId)).join(', ')}` : ''}</span> },
          { key: 's', header: t('status'), render: (u) => <div className="flex flex-wrap gap-1">{u.active ? <Badge tone="ok">{pick('ใช้งาน', 'Active')}</Badge> : <Badge>{pick('ปิดใช้งาน', 'Disabled')}</Badge>}{u.lockedUntil && Date.parse(u.lockedUntil) > Date.now() && <Badge tone="crit">{pick('ถูกล็อก', 'Locked')}</Badge>}</div> },
          { key: 'l', header: pick('เข้าระบบล่าสุด', 'Last login'), render: (u) => <span className="text-xs">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt, lang) : '—'}</span> },
        ]} />
      )}
      {edit && <UserForm user={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}

function UserForm({ user, onClose }: { user: AdminUser | null; onClose: () => void }) {
  const { t, L, pick } = useI18n();
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const lookups = useQuery({ queryKey: ['admin-dealers'], enabled: !!me?.permissions.includes('dealer.manage'), queryFn: () => api.get<{ items: { id: string; code: string; serviceCenters: { id: string; name: string }[] }[] }>('/admin/dealers') });
  const [f, setF] = useState({
    username: user?.username ?? '', password: '', fullName: user?.fullName ?? '', email: user?.email ?? '', phone: user?.phone ?? '', role: user?.role ?? 'SERVICE_ADVISOR',
    dealerId: user?.dealerId ?? me?.activeDealerId ?? '', serviceCenterId: user?.serviceCenterId ?? '', active: user?.active ?? true, language: user?.language ?? 'th',
    skills: user?.skills.join(', ') ?? '', dailyCapacityHours: user?.dailyCapacityHours?.toString() ?? '', assigned: user?.assignments.map((a) => a.dealerId) ?? [] as string[],
  });
  const regional = REGIONAL.includes(f.role);
  const centers = useMemo(() => lookups.data?.items.find((d) => d.id === f.dealerId)?.serviceCenters ?? [], [lookups.data, f.dealerId]);
  const m = useMutation({
    mutationFn: () => {
      const o = (s: string) => (s.trim() ? s.trim() : null);
      const body: Record<string, unknown> = {
        fullName: f.fullName.trim(), email: o(f.email), phone: o(f.phone), role: f.role, dealerId: regional ? null : f.dealerId || null, serviceCenterId: regional ? null : f.serviceCenterId || null,
        active: f.active, language: f.language, skills: f.skills.split(',').map((s) => s.trim()).filter(Boolean), dailyCapacityHours: f.dailyCapacityHours ? Number(f.dailyCapacityHours) : null,
        assignedDealerIds: regional ? f.assigned : [],
      };
      if (f.password) body.password = f.password;
      return user ? api.patch(`/admin/users/${user.id}`, body) : api.post('/admin/users', { ...body, username: f.username.trim(), password: f.password });
    },
    onSuccess: () => { toast.ok(); qc.invalidateQueries({ queryKey: ['admin-users'] }); onClose(); }, onError: toast.error,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const valid = f.fullName.trim().length >= 2 && (user || (f.username.trim().length >= 3 && f.password.length >= 10)) && (regional || !!f.dealerId);
  return (
    <Modal open onClose={onClose} size="lg" title={user ? `${t('edit')} · ${user.username}` : pick('เพิ่มผู้ใช้', 'New user')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>{t('save')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('username')} required><Input value={f.username} disabled={!!user} onChange={set('username')} autoComplete="off" /></Field>
        <Field label={pick('ชื่อ-นามสกุล', 'Full name')} required><Input value={f.fullName} onChange={set('fullName')} /></Field>
        <Field label={user ? pick('ตั้งรหัสผ่านใหม่ (เว้นว่างหากไม่เปลี่ยน)', 'New password (blank = unchanged)') : t('password')} required={!user} hint={t('passwordRule')}>
          <Input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" />
        </Field>
        <Field label={pick('บทบาท', 'Role')} required>
          <Select value={f.role} onChange={set('role')}>{Object.keys(ROLES).filter((r) => r !== 'SUPER_ADMIN' || me?.user.role === 'SUPER_ADMIN').map((r) => <option key={r} value={r}>{L(ROLES, r)}</option>)}</Select>
        </Field>
        {!regional && (
          <>
            <Field label={t('dealer')} required>
              <Select value={f.dealerId} onChange={(e) => setF({ ...f, dealerId: e.target.value, serviceCenterId: '' })}><option value="">—</option>{me?.dealers.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.name}</option>)}</Select>
            </Field>
            <Field label={pick('ศูนย์ซ่อม', 'Service center')}>
              <Select value={f.serviceCenterId} onChange={set('serviceCenterId')}><option value="">{t('none')}</option>{centers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            </Field>
          </>
        )}
        <Field label="Email"><Input value={f.email} onChange={set('email')} /></Field>
        <Field label={pick('โทรศัพท์', 'Phone')}><Input value={f.phone} onChange={set('phone')} /></Field>
        {f.role === 'TECHNICIAN' && (
          <>
            <Field label={pick('ความชำนาญ (คั่นด้วย ,)', 'Skills (comma separated)')}><Input value={f.skills} onChange={set('skills')} /></Field>
            <Field label={pick('ชั่วโมงทำงาน/วัน', 'Capacity hours/day')}><Input type="number" min={0} max={24} value={f.dailyCapacityHours} onChange={set('dailyCapacityHours')} /></Field>
          </>
        )}
        <Field label={t('language')}><Select value={f.language} onChange={set('language')}><option value="th">ไทย</option><option value="en">English</option></Select></Field>
        <div className="flex items-end"><Checkbox label={pick('เปิดใช้งานบัญชี', 'Account active')} checked={f.active} onChange={(v) => setF({ ...f, active: v })} /></div>
      </div>
      {regional && f.role !== 'SUPER_ADMIN' && (
        <div className="mt-4">
          <p className="mb-2 text-sm font-semibold">{pick('ศูนย์บริการที่ดูแล', 'Assigned dealers')}</p>
          <div className="flex flex-wrap gap-3">{me?.dealers.map((d) => <Checkbox key={d.id} label={d.code} checked={f.assigned.includes(d.id)} onChange={(v) => setF({ ...f, assigned: v ? [...f.assigned, d.id] : f.assigned.filter((x) => x !== d.id) })} />)}</div>
        </div>
      )}
      {user && <div className="mt-3"><Notice tone="info">{pick('การเปลี่ยนบทบาท ศูนย์ รหัสผ่าน หรือปิดบัญชี จะออกจากระบบผู้ใช้นี้ทันที รหัสผ่านใหม่ต้องเปลี่ยนเมื่อเข้าระบบครั้งแรก', 'Changing role, dealer or password, or disabling the account signs the user out immediately. A reset password must be changed at next sign-in.')}</Notice></div>}
    </Modal>
  );
}

export function PermissionsAdmin() {
  const { t, L, pick } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const res = useQuery({ queryKey: ['admin-perms'], queryFn: () => api.get<{ permissions: string[]; roles: string[]; matrix: { role: string; permission: string }[] }>('/admin/permissions') });
  const [draft, setDraft] = useState<Record<string, Set<string>> | null>(null);
  const [role, setRole] = useState('REGIONAL_SERVICE_MANAGER');
  const save = useMutation({
    mutationFn: () => api.put(`/admin/permissions/${role}`, { permissions: [...(cur ?? [])] }),
    onSuccess: () => { toast.ok(); setDraft(null); qc.invalidateQueries({ queryKey: ['admin-perms'] }); }, onError: toast.error,
  });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const base = new Set(res.data!.matrix.filter((m) => m.role === role).map((m) => m.permission));
  const cur = draft?.[role] ?? base;
  const toggle = (p: string, v: boolean) => { const n = new Set(cur); if (v) n.add(p); else n.delete(p); setDraft({ ...(draft ?? {}), [role]: n }); };
  const groups = res.data!.permissions.reduce<Record<string, string[]>>((a, p) => { const g = p.split('.')[0]; (a[g] ??= []).push(p); return a; }, {});
  const dirty = !!draft?.[role];
  return (
    <Card title={pick('สิทธิ์ตามบทบาท', 'Role permissions')} subtitle={pick('ตรวจสอบที่ฝั่งเซิร์ฟเวอร์ทุกคำขอ — ข้อมูลยังคงแยกตามศูนย์บริการเสมอ', 'Enforced on the server for every request — dealer data isolation always applies')}
      actions={<div className="flex gap-2"><Select className="h-9 w-auto" value={role} onChange={(e) => setRole(e.target.value)}>{res.data!.roles.filter((r) => r !== 'SUPER_ADMIN').map((r) => <option key={r} value={r}>{L(ROLES, r)}</option>)}</Select>
        <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>{t('save')}</Button></div>}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(groups).map(([g, ps]) => (
          <div key={g} className="rounded-lg border border-line p-3">
            <p className="mb-2 text-xs font-semibold uppercase text-ink-3">{g}</p>
            <div className="grid gap-1.5">{ps.map((p) => <Checkbox key={p} label={<span className="font-mono text-xs">{p}</span>} checked={cur.has(p)} onChange={(v) => toggle(p, v)} />)}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}
