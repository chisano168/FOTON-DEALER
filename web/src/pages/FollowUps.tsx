import { useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PhoneCall, Star } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { bkkToday, fmtDate, fmtDateTime } from '../lib/format';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pager, Pill, Segmented, Textarea, useToast } from '../components/ui';

interface FollowUp {
  id: string; dealerId: string; jobId: string; dayOffset: number; scheduledDate: string; status: string; attempts: number; overdue: boolean; escalationCandidate: boolean;
  contactedAt: string | null; contactResult: string | null; satisfaction: number | null; problemResolved: boolean | null; complaintExists: boolean | null; furtherAction: string | null; nextFollowUpDate: string | null;
  job: { id: string; jobNo: string; deliveredAt: string | null; modelNameSnapshot: string | null; vehicle: { vin: string; registration: string | null }; customer: { name: string; contactPerson: string | null; phone: string | null; preferredContact: string | null } | null };
}

type Outcome = 'CONTACTED' | 'NO_ANSWER' | 'CANCELLED';

/** Post-delivery follow-ups on Day 3/6/9/12/15/30 (scheduled by the server in Asia/Bangkok time). */
export default function FollowUps() {
  const { t, pick, lang } = useI18n();
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [scope, setScope] = useState('due');
  const [page, setPage] = useState(1);
  const [rec, setRec] = useState<FollowUp | null>(null);
  const [clearing, setClearing] = useState<FollowUp | null>(null);
  const [clearNote, setClearNote] = useState('');
  const empty = { outcome: 'CONTACTED' as Outcome, contactResult: '', satisfaction: 0, problemResolved: true, complaintExists: false, furtherAction: '', nextFollowUpDate: '' };
  const [f, setF] = useState(empty);
  const res = useQuery({
    queryKey: ['followups', scope, page],
    queryFn: () => api.get<{ items: FollowUp[]; total: number; page: number; pageSize: number }>(`/ops/followups${qs({ scope, page, pageSize: 30 })}`),
    placeholderData: keepPreviousData,
  });
  const done = () => { toast.ok(); qc.invalidateQueries({ queryKey: ['followups'] }); };
  const save = useMutation({
    mutationFn: () => api.post(`/ops/followups/${rec!.id}/result`, {
      outcome: f.outcome, contactResult: f.contactResult || null,
      ...(f.outcome === 'CONTACTED' ? { satisfaction: f.satisfaction || null, problemResolved: f.problemResolved, complaintExists: f.complaintExists, furtherAction: f.furtherAction || null } : {}),
      nextFollowUpDate: f.nextFollowUpDate || null,
    }),
    onSuccess: () => { setRec(null); done(); }, onError: toast.error,
  });
  const clear = useMutation({ mutationFn: () => api.post(`/ops/followups/${clearing!.id}/clear-escalation`, { note: clearNote }), onSuccess: () => { setClearing(null); setClearNote(''); done(); }, onError: toast.error });
  const valid = f.outcome !== 'CANCELLED' || f.contactResult.trim().length > 0;
  const code = (id: string) => me?.dealers.find((d) => d.id === id)?.code;

  return (
    <div>
      <PageHeader title={t('navFollowUps')} icon={<PhoneCall className="size-5" />}
        subtitle={pick('ติดตามลูกค้าหลังส่งมอบรถ วันที่ 3, 6, 9, 12, 15 และ 30 — ระบบสร้างรายการให้อัตโนมัติ', 'Customer follow-up after delivery on Day 3, 6, 9, 12, 15 and 30 — scheduled automatically')} />
      <div className="mb-3">
        <Segmented value={scope} onChange={(v) => { setScope(v); setPage(1); }} options={[
          { key: 'due', label: pick('ถึงกำหนดวันนี้', 'Due') }, { key: 'overdue', label: pick('เลยกำหนด', 'Overdue') }, { key: 'upcoming', label: pick('กำลังจะถึง', 'Upcoming') },
          { key: 'escalation', label: pick('ปัญหายังไม่หาย', 'Unresolved') }, { key: 'done', label: pick('เสร็จแล้ว', 'Done') }]} />
      </div>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !res.data!.items.length ? (
        <Card><Empty icon={<PhoneCall className="size-8" />} title={pick('ไม่มีรายการติดตาม', 'No follow-ups here')} /></Card>
      ) : (
        <Card pad={false}>
          <ul className="divide-y divide-line">
            {res.data!.items.map((x) => (
              <li key={x.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
                <div className="flex size-12 shrink-0 flex-col items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <span className="text-[10px] font-semibold uppercase">{pick('วันที่', 'Day')}</span><span className="text-lg font-bold leading-none tabular">{x.dayOffset}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link to={`/jobs/${x.job.id}?tab=followup`} className="font-semibold text-brand hover:underline">{x.job.jobNo}</Link>
                    <span className="text-sm">{x.job.vehicle.registration ?? x.job.vehicle.vin}</span>
                    {me?.isRegional && <Badge tone="brand">{code(x.dealerId)}</Badge>}
                    <Pill value={x.status} />
                    {x.overdue && <Badge tone="crit">{pick('เลยกำหนด', 'Overdue')}</Badge>}
                    {x.attempts > 0 && x.status === 'PENDING' && <Badge tone="warn">{pick('ติดต่อไม่ได้', 'No answer')} ×{x.attempts}</Badge>}
                    {x.escalationCandidate && <Badge tone="serious">{pick('ต้องติดตามต่อ', 'Needs escalation')}</Badge>}
                  </div>
                  <p className="text-sm text-ink-2">{x.job.customer?.name ?? '—'}{x.job.customer?.contactPerson ? ` · ${x.job.customer.contactPerson}` : ''}
                    {x.job.customer?.phone && <> · <a className="text-brand" href={`tel:${x.job.customer.phone}`}>{x.job.customer.phone}</a></>}</p>
                  <p className="text-xs text-ink-3">{pick('กำหนด', 'Scheduled')} {fmtDate(x.scheduledDate, lang)} · {pick('ส่งมอบ', 'Delivered')} {fmtDate(x.job.deliveredAt, lang)}</p>
                  {x.contactResult && <p className="mt-1 text-sm">{x.contactResult}{x.satisfaction ? <span className="ml-2 inline-flex items-center gap-0.5 text-warn"><Star className="size-3.5 fill-current" />{x.satisfaction}/5</span> : null}</p>}
                  {x.furtherAction && <p className="whitespace-pre-line text-xs text-ink-2">{x.furtherAction}</p>}
                  {x.contactedAt && <p className="text-xs text-ink-3">{fmtDateTime(x.contactedAt, lang)}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  {can('followup.write') && x.status === 'PENDING' && <Button size="sm" onClick={() => { setRec(x); setF(empty); }}>{pick('บันทึกผล', 'Record result')}</Button>}
                  {can('followup.write') && x.escalationCandidate && <Button size="sm" variant="secondary" onClick={() => setClearing(x)}>{pick('ปิดการติดตามปัญหา', 'Clear escalation')}</Button>}
                </div>
              </li>
            ))}
          </ul>
          <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
        </Card>
      )}

      <Modal open={!!rec} onClose={() => setRec(null)} title={`${pick('บันทึกผลการติดตาม', 'Record follow-up')} · ${rec?.job.jobNo ?? ''} (${pick('วันที่', 'Day')} ${rec?.dayOffset ?? ''})`} size="lg"
        footer={<><Button variant="secondary" onClick={() => setRec(null)}>{t('cancel')}</Button><Button loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>{t('save')}</Button></>}>
        <div className="grid gap-3">
          <Segmented<Outcome> value={f.outcome} onChange={(v) => setF({ ...f, outcome: v })} options={[
            { key: 'CONTACTED', label: pick('ติดต่อได้', 'Contacted') }, { key: 'NO_ANSWER', label: pick('ติดต่อไม่ได้ (นัดโทรใหม่)', 'No answer (retry)') }, { key: 'CANCELLED', label: pick('ยกเลิก', 'Cancel') }]} />
          <Field label={f.outcome === 'CANCELLED' ? t('reason') : pick('ผลการติดต่อ', 'Contact result')} required={f.outcome === 'CANCELLED'}>
            <Textarea value={f.contactResult} onChange={(e) => setF({ ...f, contactResult: e.target.value })} />
          </Field>
          {f.outcome === 'CONTACTED' && (
            <>
              <Field label={pick('ความพึงพอใจ', 'Satisfaction')}>
                <div className="flex gap-1" role="radiogroup">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={f.satisfaction === n} aria-label={`${n}`} onClick={() => setF({ ...f, satisfaction: f.satisfaction === n ? 0 : n })}
                      className="rounded p-1 text-warn"><Star className={`size-7 ${n <= f.satisfaction ? 'fill-current' : ''}`} /></button>
                  ))}
                </div>
              </Field>
              <div className="flex flex-wrap gap-4">
                <Checkbox label={pick('ปัญหาได้รับการแก้ไขแล้ว', 'Problem resolved')} checked={f.problemResolved} onChange={(v) => setF({ ...f, problemResolved: v })} />
                <Checkbox label={pick('ลูกค้ามีข้อร้องเรียน', 'Customer has a complaint')} checked={f.complaintExists} onChange={(v) => setF({ ...f, complaintExists: v })} />
              </div>
              {(!f.problemResolved || f.complaintExists) && <p className="text-sm text-serious">{pick('รายการนี้จะถูกส่งต่อเป็นปัญหาที่ต้องติดตาม', 'This will be flagged for escalation')}</p>}
              <Field label={pick('สิ่งที่ต้องทำต่อ', 'Further action')}><Textarea value={f.furtherAction} onChange={(e) => setF({ ...f, furtherAction: e.target.value })} /></Field>
            </>
          )}
          {f.outcome !== 'CANCELLED' && (
            <Field label={f.outcome === 'NO_ANSWER' ? pick('วันที่โทรใหม่ (ค่าเริ่มต้น พรุ่งนี้)', 'Retry date (default tomorrow)') : pick('นัดติดตามครั้งถัดไป', 'Next follow-up date')}>
              <Input type="date" min={bkkToday()} value={f.nextFollowUpDate} onChange={(e) => setF({ ...f, nextFollowUpDate: e.target.value })} />
            </Field>
          )}
        </div>
      </Modal>
      <Modal open={!!clearing} onClose={() => setClearing(null)} title={pick('ปิดการติดตามปัญหา', 'Clear escalation')}
        footer={<><Button variant="secondary" onClick={() => setClearing(null)}>{t('cancel')}</Button><Button loading={clear.isPending} disabled={clearNote.trim().length < 3} onClick={() => clear.mutate()}>{t('confirm')}</Button></>}>
        <Field label={pick('การดำเนินการที่ทำแล้ว', 'What was done')} required><Textarea value={clearNote} onChange={(e) => setClearNote(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}
