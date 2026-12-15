import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Check, CheckCheck, ClipboardPlus } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ALERT_TYPES, useI18n } from '../lib/i18n';
import { fmtDateTime, relTime } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pager, Pill, Segmented, Select, Textarea, useToast } from '../components/ui';
import { ActionForm } from './Actions';

export interface AlertItem {
  id: string; dealerId: string; type: string; priority: string; level: number; jobId: string | null; title: string; description: string;
  evidence: Record<string, unknown> | null; recommendedAction: string | null; triggeredAt: string; lastEvaluatedAt: string;
  acknowledgedAt: string | null; acknowledgedByName: string | null; resolution: string; resolvedAt: string | null; resolutionNote: string | null; assignedToName: string | null;
}

const PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

export default function Alerts() {
  const { t, L, lang, pick } = useI18n();
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const resolution = sp.get('resolution') ?? 'OPEN';
  const type = sp.get('type') ?? '';
  const priority = sp.get('priority') ?? '';
  const unack = sp.get('unack') === '1';
  const page = Number(sp.get('page') ?? 1);
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setSp(n, { replace: true }); };
  const [closing, setClosing] = useState<AlertItem | null>(null);
  const [note, setNote] = useState('');
  const [actionFor, setActionFor] = useState<AlertItem | null>(null);

  const res = useQuery({
    queryKey: ['alerts', resolution, type, priority, unack, page, lang],
    queryFn: () => api.get<{ items: AlertItem[]; total: number; page: number; pageSize: number; counts: { _count: number; type: string; priority: string }[] }>(
      `/ops/alerts${qs({ resolution, type, priority, unacknowledged: unack ? '1' : '', page, pageSize: 30, lang })}`),
    placeholderData: keepPreviousData,
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['alerts'] }); qc.invalidateQueries({ queryKey: ['alertCount'] }); };
  const ack = useMutation({ mutationFn: (id: string) => api.post(`/ops/alerts/${id}/acknowledge`), onSuccess: () => { toast.ok(); refresh(); }, onError: toast.error });
  const close = useMutation({
    mutationFn: () => api.post(`/ops/alerts/${closing!.id}/close`, { note }),
    onSuccess: () => { toast.ok(); setClosing(null); setNote(''); refresh(); }, onError: toast.error,
  });

  const counts = res.data?.counts ?? [];
  const byPriority = (p: string) => counts.filter((c) => c.priority === p).reduce((s, c) => s + c._count, 0);
  const types = [...new Set(counts.map((c) => c.type))];
  const multi = !!me?.isRegional && !me.activeDealerId;
  const dealerCode = (id: string) => me?.dealers.find((d) => d.id === id)?.code;

  return (
    <div>
      <PageHeader title={t('navAlerts')} icon={<BellRing className="size-5" />}
        subtitle={pick('การรับทราบ ≠ การแก้ไข: การแจ้งเตือนจะปิดเองเมื่อเงื่อนไขหมดไป หรือปิดด้วยตนเองพร้อมบันทึกเหตุผล', 'Acknowledging is not resolving: alerts resolve automatically when the condition clears, or are closed manually with a note.')} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {PRIORITIES.map((p) => (
          <button key={p} onClick={() => set('priority', priority === p ? '' : p)}
            className={`rounded-xl border bg-surface p-3 text-left transition hover:border-brand/40 ${priority === p ? 'border-brand ring-2 ring-brand/20' : 'border-line'}`}>
            <Pill value={p} />
            <p className="mt-2 text-2xl font-bold tabular">{byPriority(p)}</p>
            <p className="text-xs text-ink-3">{pick('เปิดอยู่', 'open')}</p>
          </button>
        ))}
      </div>
      <Card pad={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <Segmented value={resolution} onChange={(v) => set('resolution', v)} options={[
            { key: 'OPEN', label: pick('เปิดอยู่', 'Open') }, { key: 'RESOLVED', label: pick('แก้ไขแล้ว', 'Resolved') },
            { key: 'CLOSED', label: pick('ปิดโดยผู้ใช้', 'Closed') }, { key: 'ALL', label: t('all') }]} />
          <Select className="w-auto" value={type} onChange={(e) => set('type', e.target.value)} aria-label={pick('ประเภท', 'Type')}>
            <option value="">{pick('ทุกประเภท', 'All types')}</option>
            {(types.length ? types : Object.keys(ALERT_TYPES)).map((k) => <option key={k} value={k}>{L(ALERT_TYPES, k)}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={unack} onChange={(e) => set('unack', e.target.checked ? '1' : '')} />
            {pick('ยังไม่รับทราบเท่านั้น', 'Unacknowledged only')}
          </label>
        </div>
        {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : !res.data!.items.length ? (
          <Empty icon={<CheckCheck className="size-8" />} title={pick('ไม่มีการแจ้งเตือนในตัวกรองนี้', 'No alerts match this filter')} />
        ) : (
          <ul className="divide-y divide-line">
            {res.data!.items.map((a) => (
              <li key={a.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-start">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill value={a.priority} />
                    <Badge>{L(ALERT_TYPES, a.type)}</Badge>
                    {a.type === 'AGING' ? <Badge tone="serious">≥ {a.level} {t('days')}</Badge> : a.level > 1 && <Badge tone="crit">{pick('ยกระดับ', 'Escalated')} L{a.level}</Badge>}
                    {multi && <Badge tone="brand">{dealerCode(a.dealerId)}</Badge>}
                    {a.resolution !== 'OPEN' && <Pill value={a.resolution} />}
                    {a.acknowledgedAt && a.resolution === 'OPEN' && <Badge tone="info" icon={<Check className="size-3" />}>{t('acknowledged')}</Badge>}
                  </div>
                  <p className="mt-1.5 font-semibold">{a.title}</p>
                  <p className="text-sm text-ink-2">{a.description}</p>
                  {a.recommendedAction && <p className="mt-1 text-sm"><span className="font-medium text-ink-2">{t('recommendedAction')}: </span>{a.recommendedAction}</p>}
                  <p className="mt-1.5 text-xs text-ink-3">
                    {pick('เกิดขึ้น', 'Triggered')} {fmtDateTime(a.triggeredAt, lang)} · {relTime(a.triggeredAt, lang)}
                    {a.assignedToName && <> · {t('responsible')}: {a.assignedToName}</>}
                    {a.acknowledgedByName && <> · {t('acknowledged')}: {a.acknowledgedByName}</>}
                    {a.resolutionNote && <> · {t('note')}: {a.resolutionNote}</>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {a.jobId && <Link to={`/jobs/${a.jobId}`}><Button size="sm" variant="secondary">{pick('เปิดงาน', 'Open job')}</Button></Link>}
                  {a.resolution === 'OPEN' && !a.acknowledgedAt && can('alert.ack') && <Button size="sm" variant="secondary" loading={ack.isPending && ack.variables === a.id} onClick={() => ack.mutate(a.id)}>{t('acknowledge')}</Button>}
                  {a.resolution === 'OPEN' && can('action.manage') && <Button size="sm" variant="ghost" icon={<ClipboardPlus className="size-4" />} onClick={() => setActionFor(a)}>{pick('สั่งการ', 'Assign action')}</Button>}
                  {a.resolution === 'OPEN' && can('alert.close') && <Button size="sm" variant="ghost" onClick={() => setClosing(a)}>{t('resolveClose')}</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {res.data && <Pager page={res.data.page} pageSize={res.data.pageSize} total={res.data.total} onPage={(p) => set('page', String(p))} />}
      </Card>

      <Modal open={!!closing} onClose={() => setClosing(null)} title={t('resolveClose')}
        footer={<><Button variant="secondary" onClick={() => setClosing(null)}>{t('cancel')}</Button><Button loading={close.isPending} disabled={note.trim().length < 5} onClick={() => close.mutate()}>{t('confirm')}</Button></>}>
        <p className="mb-3 text-sm text-ink-2">{closing?.title}</p>
        <Field label={pick('บันทึกการแก้ไข (อย่างน้อย 5 ตัวอักษร)', 'Resolution note (min. 5 characters)')} required>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="mt-2 text-xs text-ink-3">{pick('หากเงื่อนไขยังคงอยู่ ระบบจะสร้างการแจ้งเตือนใหม่ในการประเมินรอบถัดไป', 'If the underlying condition persists, the engine will raise a new alert on its next evaluation.')}</p>
      </Modal>
      {actionFor && <ActionForm open onClose={() => setActionFor(null)} initial={{ dealerId: actionFor.dealerId, jobId: actionFor.jobId, alertId: actionFor.id, title: actionFor.title, description: actionFor.recommendedAction ?? '' }} />}
    </div>
  );
}
