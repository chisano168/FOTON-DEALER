import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListChecks, MessageSquare, Plus } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LABELS, ROLES, useI18n } from '../lib/i18n';
import { fmtDate, fmtDateTime, fromLocalInput, toLocalInput } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pill, Segmented, Select, Textarea, useToast } from '../components/ui';

interface ActionItem {
  id: string; dealerId: string; title: string; description: string | null; jobId: string | null; alertId: string | null; responsible: string;
  priority: string; dueAt: string; status: string; overdue: boolean; escalated: boolean; createdAt: string; createdByName?: string; closedAt: string | null;
  comments: { id: string; body: string; createdAt: string; authorName?: string }[];
}
interface Lookups { staff: { id: string; fullName: string; role: string; dealerId: string }[] }

const STATUSES = ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'WAITING', 'COMPLETED', 'CANCELLED'];

export function ActionForm({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: { dealerId?: string; jobId?: string | null; alertId?: string | null; title?: string; description?: string } }) {
  const { t, pick, L } = useI18n();
  const { me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const lookups = useQuery({ queryKey: ['lookups', me?.activeDealerId], queryFn: () => api.get<Lookups>('/master/lookups') });
  const [f, setF] = useState({
    dealerId: initial?.dealerId ?? me?.activeDealerId ?? '', title: initial?.title ?? '', description: initial?.description ?? '',
    responsible: '', responsibleUserId: '', priority: 'HIGH', dueAt: toLocalInput(new Date(Date.now() + 2 * 86400000)),
  });
  const staff = (lookups.data?.staff ?? []).filter((s) => !f.dealerId || s.dealerId === f.dealerId);
  const m = useMutation({
    mutationFn: () => api.post('/ops/actions', {
      dealerId: f.dealerId || undefined, title: f.title, description: f.description || null, jobId: initial?.jobId ?? null, alertId: initial?.alertId ?? null,
      responsible: f.responsible, responsibleUserId: f.responsibleUserId || null, priority: f.priority, dueAt: fromLocalInput(f.dueAt),
    }),
    onSuccess: () => { toast.ok(); qc.invalidateQueries({ queryKey: ['actions'] }); onClose(); }, onError: toast.error,
  });
  const valid = f.dealerId && f.title.trim().length >= 3 && f.responsible.trim().length >= 2 && f.dueAt;
  return (
    <Modal open={open} onClose={onClose} title={pick('สร้างงานสั่งการ', 'New management action')} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>{t('create')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('dealer')} required>
          <Select value={f.dealerId} disabled={!!initial?.dealerId || !!me?.activeDealerId} onChange={(e) => setF({ ...f, dealerId: e.target.value, responsibleUserId: '' })}>
            <option value="">—</option>
            {me?.dealers.map((d) => <option key={d.id} value={d.id}>{d.code} · {pick(d.name, d.nameEn)}</option>)}
          </Select>
        </Field>
        <Field label={t('priority')}>
          <Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            {['CRITICAL', 'HIGH', 'NORMAL', 'LOW'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}
          </Select>
        </Field>
        <Field label={pick('หัวข้อ', 'Title')} required className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label={t('details')} className="sm:col-span-2"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label={t('responsible')} required hint={pick('ชื่อหรือตำแหน่ง', 'Name or role')}><Input value={f.responsible} onChange={(e) => setF({ ...f, responsible: e.target.value })} /></Field>
        <Field label={pick('ผู้ใช้ที่รับผิดชอบ (แจ้งเตือน)', 'Responsible user (notified)')}>
          <Select value={f.responsibleUserId} onChange={(e) => { const s = staff.find((x) => x.id === e.target.value); setF({ ...f, responsibleUserId: e.target.value, responsible: f.responsible || s?.fullName || '' }); }}>
            <option value="">{t('none')}</option>
            {staff.map((s) => <option key={s.id} value={s.id}>{s.fullName} · {L(ROLES, s.role)}</option>)}
          </Select>
        </Field>
        <Field label={t('dueDate')} required><Input type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function Actions() {
  const { t, pick, lang, L } = useI18n();
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('ACTIVE');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ActionItem | null>(null);
  const [upd, setUpd] = useState({ status: '', comment: '', dueAt: '', priority: '' });
  const res = useQuery({ queryKey: ['actions', status], queryFn: () => api.get<{ items: ActionItem[] }>(`/ops/actions${status === 'ALL' ? '' : status === 'OVERDUE' ? '?overdue=1' : `?status=${status}`}`) });
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {};
      if (upd.status && upd.status !== editing!.status) body.status = upd.status;
      if (upd.comment.trim()) body.comment = upd.comment.trim();
      if (can('action.manage')) {
        if (upd.priority && upd.priority !== editing!.priority) body.priority = upd.priority;
        if (upd.dueAt && upd.dueAt !== toLocalInput(editing!.dueAt)) body.dueAt = fromLocalInput(upd.dueAt);
      }
      return api.patch(`/ops/actions/${editing!.id}`, body);
    },
    onSuccess: () => { toast.ok(); setEditing(null); qc.invalidateQueries({ queryKey: ['actions'] }); }, onError: toast.error,
  });
  const openEdit = (a: ActionItem) => { setEditing(a); setUpd({ status: a.status, comment: '', dueAt: toLocalInput(a.dueAt), priority: a.priority }); };
  const needsComment = ['COMPLETED', 'CANCELLED'].includes(upd.status) && upd.status !== editing?.status;
  const dealerCode = (id: string) => me?.dealers.find((d) => d.id === id)?.code;
  const statusOptions = can('action.manage') ? STATUSES : STATUSES.filter((s) => s !== 'CANCELLED');

  return (
    <div>
      <PageHeader title={t('navActions')} icon={<ListChecks className="size-5" />}
        subtitle={pick('งานที่ผู้จัดการภูมิภาคสั่งการให้ศูนย์บริการ พร้อมกำหนดเวลาและผู้รับผิดชอบ', 'Instructions from regional management to dealers, with owner and deadline')}
        actions={can('action.manage') && <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>{pick('สร้างงานสั่งการ', 'New action')}</Button>} />
      <div className="mb-3">
        <Segmented value={status} onChange={setStatus} options={[
          { key: 'ACTIVE', label: pick('กำลังดำเนินการ', 'Active') }, { key: 'OVERDUE', label: pick('เกินกำหนด', 'Overdue') },
          { key: 'COMPLETED', label: L(LABELS, 'COMPLETED') }, { key: 'ALL', label: t('all') }]} />
      </div>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !res.data!.items.length ? (
        <Card><Empty icon={<ListChecks className="size-8" />} title={pick('ไม่มีงานสั่งการ', 'No management actions')} /></Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {res.data!.items.map((a) => (
            <Card key={a.id} className={a.overdue ? 'border-crit/40' : ''}>
              <div className="flex flex-wrap items-center gap-1.5">
                <Pill value={a.status} /><Pill value={a.priority} />
                {a.overdue && <Badge tone="crit">{pick('เกินกำหนด', 'Overdue')}</Badge>}
                {a.escalated && <Badge tone="serious">{pick('ยกระดับแล้ว', 'Escalated')}</Badge>}
                {me?.isRegional && <Badge tone="brand">{dealerCode(a.dealerId)}</Badge>}
              </div>
              <p className="mt-2 font-semibold">{a.title}</p>
              {a.description && <p className="mt-1 whitespace-pre-line text-sm text-ink-2">{a.description}</p>}
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-xs text-ink-3">{t('responsible')}</dt><dd>{a.responsible}</dd></div>
                <div><dt className="text-xs text-ink-3">{t('dueDate')}</dt><dd className={a.overdue ? 'font-semibold text-crit' : ''}>{fmtDateTime(a.dueAt, lang)}</dd></div>
                <div><dt className="text-xs text-ink-3">{pick('สั่งการโดย', 'Assigned by')}</dt><dd>{a.createdByName ?? '—'} · {fmtDate(a.createdAt, lang)}</dd></div>
                {a.jobId && <div><dt className="text-xs text-ink-3">{pick('งานที่เกี่ยวข้อง', 'Related job')}</dt><dd><Link className="text-brand hover:underline" to={`/jobs/${a.jobId}`}>{pick('เปิดงาน', 'Open job')} →</Link></dd></div>}
              </dl>
              {a.comments.length > 0 && (
                <ul className="mt-3 space-y-2 border-t border-line pt-3">
                  {a.comments.map((c) => (
                    <li key={c.id} className="flex gap-2 text-sm"><MessageSquare className="mt-0.5 size-4 shrink-0 text-ink-3" />
                      <div><p className="whitespace-pre-line">{c.body}</p><p className="text-xs text-ink-3">{c.authorName} · {fmtDateTime(c.createdAt, lang)}</p></div></li>
                  ))}
                </ul>
              )}
              {can('action.update') && !['COMPLETED', 'CANCELLED'].includes(a.status) && (
                <div className="mt-3 flex justify-end"><Button size="sm" variant="secondary" onClick={() => openEdit(a)}>{pick('อัปเดตความคืบหน้า', 'Update progress')}</Button></div>
              )}
            </Card>
          ))}
        </div>
      )}
      {creating && <ActionForm open onClose={() => setCreating(false)} />}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.title ?? ''}
        footer={<><Button variant="secondary" onClick={() => setEditing(null)}>{t('cancel')}</Button><Button loading={save.isPending} disabled={needsComment && !upd.comment.trim()} onClick={() => save.mutate()}>{t('save')}</Button></>}>
        <div className="grid gap-3">
          <Field label={t('status')}>
            <Select value={upd.status} onChange={(e) => setUpd({ ...upd, status: e.target.value })}>
              {statusOptions.map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}
            </Select>
          </Field>
          {can('action.manage') && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('dueDate')}><Input type="datetime-local" value={upd.dueAt} onChange={(e) => setUpd({ ...upd, dueAt: e.target.value })} /></Field>
              <Field label={t('priority')}><Select value={upd.priority} onChange={(e) => setUpd({ ...upd, priority: e.target.value })}>{['CRITICAL', 'HIGH', 'NORMAL', 'LOW'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}</Select></Field>
            </div>
          )}
          <Field label={pick('ความคิดเห็น / ความคืบหน้า', 'Comment / progress')} required={needsComment}
            hint={needsComment ? pick('ต้องระบุเมื่อปิดหรือยกเลิกงาน', 'Required to complete or cancel') : undefined}>
            <Textarea value={upd.comment} onChange={(e) => setUpd({ ...upd, comment: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
