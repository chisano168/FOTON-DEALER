import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Repeat2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { fmtDate } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Pill, Segmented, Textarea, useToast } from '../components/ui';

interface JobLite { id: string; jobNo: string; receivedAt: string; deliveredAt: string | null; complaint: string; complaintCategory: string | null; vehicle: { vin: string; registration: string | null }; diagnoses: { rootCause: string | null; failedComponent: string | null; findings: string | null }[]; tasks: { description: string; partsUsed: string | null }[]; ros: { lines: { partNumber: string; description: string | null }[] }[] }
interface Candidate { id: string; dealerId: string; jobId: string; previousJobId: string; reasons: string[]; score: number; status: string; reviewNote: string | null; reviewedAt: string | null; createdAt: string; job?: JobLite; previousJob?: JobLite }

const REASONS: Record<string, [string, string]> = {
  SAME_VEHICLE_WITHIN_WINDOW: ['รถคันเดิมกลับมาในช่วงเวลาที่กำหนด', 'Same vehicle within window'],
  SAME_COMPLAINT_CATEGORY: ['ประเภทอาการเดียวกัน', 'Same complaint category'],
  SAME_FAILED_COMPONENT: ['ชิ้นส่วนที่เสียเดียวกัน', 'Same failed component'],
  SIMILAR_ROOT_CAUSE: ['สาเหตุคล้ายกัน', 'Similar root cause'],
};
function reasonLabel(r: string, pick: (th: string, en: string) => string) {
  const m = /^SIMILAR_COMPLAINT_(\d+)%$/.exec(r);
  if (m) return pick(`อาการคล้ายกัน ${m[1]}%`, `Similar complaint ${m[1]}%`);
  return REASONS[r] ? pick(REASONS[r][0], REASONS[r][1]) : r;
}

/** Repeat-repair candidates are flagged by rules; a person must confirm or dismiss each one. */
export default function Repeats() {
  const { t, pick, lang } = useI18n();
  const { can, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('CANDIDATE');
  const [review, setReview] = useState<{ c: Candidate; status: 'CONFIRMED' | 'DISMISSED' } | null>(null);
  const [note, setNote] = useState('');
  const res = useQuery({ queryKey: ['repeats', status], queryFn: () => api.get<{ items: Candidate[] }>(`/ops/repeats${status ? `?status=${status}` : ''}`) });
  const m = useMutation({
    mutationFn: () => api.post(`/ops/repeats/${review!.c.id}/review`, { status: review!.status, note }),
    onSuccess: () => { toast.ok(); setReview(null); setNote(''); qc.invalidateQueries({ queryKey: ['repeats'] }); }, onError: toast.error,
  });
  const code = (id: string) => me?.dealers.find((d) => d.id === id)?.code;
  const JobBox = ({ j, label }: { j?: JobLite; label: string }) => !j ? null : (
    <div className="min-w-0 flex-1 rounded-lg border border-line bg-surface-2/50 p-3">
      <p className="text-xs font-semibold uppercase text-ink-3">{label}</p>
      <Link to={`/jobs/${j.id}`} className="font-semibold text-brand hover:underline">{j.jobNo}</Link>
      <p className="text-xs text-ink-2">{fmtDate(j.receivedAt, lang)}</p>
      <p className="mt-1 text-sm">{j.complaint}</p>
      {j.diagnoses.map((d, i) => <p key={i} className="mt-1 text-xs text-ink-2">{t('diagnosis')}: {[d.failedComponent, d.rootCause].filter(Boolean).join(' — ') || d.findings}</p>)}
      {j.ros.flatMap((r) => r.lines).length > 0 && <p className="mt-1 text-xs text-ink-2">{t('parts')}: {j.ros.flatMap((r) => r.lines.map((l) => l.partNumber)).join(', ')}</p>}
    </div>
  );
  return (
    <div>
      <PageHeader title={t('navRepeats')} icon={<Repeat2 className="size-5" />}
        subtitle={pick('ระบบตรวจพบตามกฎ (รถคันเดิม กลับมาภายในช่วงเวลาที่กำหนด อาการ/ชิ้นส่วนคล้ายกัน) — ต้องให้ผู้รับผิดชอบยืนยันก่อนนับเป็นงานซ่อมซ้ำ', 'Flagged by rules (same vehicle returning within the window with a similar complaint/component) — counted as a repeat repair only after a person confirms it')} />
      <div className="mb-3">
        <Segmented value={status} onChange={setStatus} options={[
          { key: 'CANDIDATE', label: pick('รอตรวจสอบ', 'To review') }, { key: 'CONFIRMED', label: pick('ยืนยันแล้ว', 'Confirmed') },
          { key: 'DISMISSED', label: pick('ไม่ใช่งานซ่อมซ้ำ', 'Dismissed') }, { key: '', label: t('all') }]} />
      </div>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !res.data!.items.length ? (
        <Card><Empty icon={<Repeat2 className="size-8" />} title={pick('ไม่มีรายการ', 'Nothing here')} /></Card>
      ) : (
        <div className="grid gap-3">
          {res.data!.items.map((c) => (
            <Card key={c.id}>
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                <Pill value={c.status} />
                {c.job && c.previousJob?.deliveredAt && <Badge tone="info">{Math.max(0, Math.round((Date.parse(c.job.receivedAt) - Date.parse(c.previousJob.deliveredAt)) / 86400000))} {pick('วันหลังส่งมอบครั้งก่อน', 'days after previous delivery')}</Badge>}
                <Badge>{pick('คะแนน', 'Score')} {Math.round(c.score * 100)}%</Badge>
                {c.reasons.map((r) => <Badge key={r}>{reasonLabel(r, pick)}</Badge>)}
                {me?.isRegional && <Badge tone="brand">{code(c.dealerId)}</Badge>}
                {c.job && <span className="text-sm font-medium">{c.job.vehicle.registration ?? c.job.vehicle.vin}</span>}
              </div>
              <div className="flex flex-col gap-3 md:flex-row">
                <JobBox j={c.previousJob} label={pick('งานก่อนหน้า', 'Previous job')} />
                <JobBox j={c.job} label={pick('งานปัจจุบัน', 'Current job')} />
              </div>
              {c.reviewNote && <p className="mt-2 text-sm text-ink-2">{t('note')}: {c.reviewNote}</p>}
              {can('repeat.review') && c.status === 'CANDIDATE' && (
                <div className="mt-3 flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setReview({ c, status: 'DISMISSED' })}>{pick('ไม่ใช่งานซ่อมซ้ำ', 'Dismiss')}</Button>
                  <Button size="sm" variant="danger" onClick={() => setReview({ c, status: 'CONFIRMED' })}>{pick('ยืนยันงานซ่อมซ้ำ', 'Confirm repeat repair')}</Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!review} onClose={() => setReview(null)} title={review?.status === 'CONFIRMED' ? pick('ยืนยันงานซ่อมซ้ำ', 'Confirm repeat repair') : pick('ไม่ใช่งานซ่อมซ้ำ', 'Dismiss candidate')}
        footer={<><Button variant="secondary" onClick={() => setReview(null)}>{t('cancel')}</Button><Button loading={m.isPending} disabled={note.trim().length < 3} onClick={() => m.mutate()}>{t('confirm')}</Button></>}>
        <Field label={pick('เหตุผล', 'Reason')} required><Textarea value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}
