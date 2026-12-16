import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { fmtDate } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Loading, Modal, Notice, PageHeader, Pill, Segmented, Select, Table, Textarea, useDebounced, useToast } from '../components/ui';

interface Req {
  id: string; dealerId: string; submittedName: string; vehicleType: string | null; fuelType: string | null; engineType: string | null; description: string | null; reason: string | null;
  status: string; reviewNote: string | null; reviewedAt: string | null; createdAt: string; dealer?: { code: string; name: string }; vehicleCount: number;
}
type Action = 'MAP' | 'APPROVE_PROMOTE' | 'REQUEST_INFO' | 'REJECT';

/** Review of dealer "OTHER / MODEL NOT LISTED" submissions. Nothing is merged automatically. */
export default function ModelReview() {
  const { t, pick, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('PENDING_MODEL_REVIEW');
  const [rev, setRev] = useState<Req | null>(null);
  const [f, setF] = useState({ action: 'MAP' as Action, modelId: '', standardizedName: '', internalCategoryCode: '', note: '' });
  const [mq, setMq] = useState('');
  const dmq = useDebounced(mq);
  const res = useQuery({ queryKey: ['custom-requests', status], queryFn: () => api.get<{ items: Req[] }>(`/catalog/custom-requests${qs({ status })}`) });
  const models = useQuery({ queryKey: ['models', dmq], enabled: !!rev && f.action === 'MAP', queryFn: () => api.get<{ items: { id: string; officialName: string; productCategory: string | null; sourceType: string }[] }>(`/master/models${qs({ q: dmq })}`) });
  const cats = useQuery({ queryKey: ['internal-categories'], queryFn: () => api.get<{ items: { code: string; nameTh: string; nameEn: string }[] }>('/catalog/categories') });
  const m = useMutation({
    mutationFn: () => api.post<{ vehiclesLinked: number }>(`/catalog/custom-requests/${rev!.id}/review`, {
      action: f.action, note: f.note,
      ...(f.action === 'MAP' ? { modelId: f.modelId } : {}),
      ...(f.action === 'APPROVE_PROMOTE' ? { standardizedName: f.standardizedName || undefined, internalCategoryCode: f.internalCategoryCode || undefined } : {}),
    }),
    onSuccess: (r) => { toast.ok(pick(`บันทึกแล้ว · เชื่อมรถ ${r.vehiclesLinked} คัน`, `Saved · ${r.vehiclesLinked} vehicle(s) linked`)); setRev(null); qc.invalidateQueries({ queryKey: ['custom-requests'] }); }, onError: toast.error,
  });
  const open = (r: Req) => { setRev(r); setF({ action: 'MAP', modelId: '', standardizedName: r.submittedName, internalCategoryCode: '', note: '' }); setMq(''); };
  const valid = f.note.trim().length >= 3 && (f.action !== 'MAP' || !!f.modelId);
  const reviewable = (s: string) => s === 'PENDING_MODEL_REVIEW' || s === 'INFO_REQUESTED';

  return (
    <div>
      <PageHeader title={t('navModelReview')} icon={<ClipboardCheck className="size-5" />}
        subtitle={pick('รุ่นรถที่ศูนย์บริการกรอกเอง (OTHER / MODEL NOT LISTED) — ต้องตรวจสอบและจับคู่ด้วยคน ระบบไม่รวมอัตโนมัติจากชื่อ', 'Dealer-entered models (OTHER / MODEL NOT LISTED) — reviewed and mapped by a person; never merged automatically by name')} />
      <div className="mb-3">
        <Segmented value={status} onChange={setStatus} options={[
          { key: 'PENDING_MODEL_REVIEW', label: pick('รอตรวจสอบ', 'Pending') }, { key: 'INFO_REQUESTED', label: pick('ขอข้อมูลเพิ่ม', 'Info requested') },
          { key: 'MAPPED', label: pick('จับคู่แล้ว', 'Mapped') }, { key: 'APPROVED', label: pick('อนุมัติเป็นรุ่นใหม่', 'Approved') }, { key: 'REJECTED', label: pick('ปฏิเสธ', 'Rejected') }, { key: '', label: t('all') }]} />
      </div>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !res.data!.items.length ? <Card><Empty title={pick('ไม่มีรายการ', 'Nothing to review')} /></Card> : (
        <Card pad={false}>
          <Table<Req> rows={res.data!.items} rowKey={(r) => r.id} columns={[
            { key: 'n', header: pick('ชื่อที่ศูนย์กรอก', 'Submitted name'), render: (r) => <div><p className="font-medium">{r.submittedName}</p><p className="text-xs text-ink-2">{[r.vehicleType, r.fuelType, r.engineType].filter(Boolean).join(' · ')}</p></div> },
            { key: 'd', header: t('dealer'), render: (r) => <Badge tone="brand">{r.dealer?.code ?? '—'}</Badge> },
            { key: 'v', header: t('vehicles'), align: 'right', render: (r) => <span className="tabular">{r.vehicleCount}</span> },
            { key: 'r', header: t('reason'), render: (r) => <span className="line-clamp-2 max-w-[240px] text-xs text-ink-2">{r.reason ?? r.description ?? '—'}</span> },
            { key: 's', header: t('status'), render: (r) => <div><Pill value={r.status} />{r.reviewNote && <p className="mt-1 line-clamp-2 max-w-[200px] text-xs text-ink-2">{r.reviewNote}</p>}</div> },
            { key: 'c', header: t('date'), render: (r) => <span className="text-xs">{fmtDate(r.createdAt, lang)}</span> },
            { key: 'a', header: '', render: (r) => reviewable(r.status) ? <Button size="sm" onClick={() => open(r)}>{pick('ตรวจสอบ', 'Review')}</Button> : null },
          ]} />
        </Card>
      )}
      <Modal open={!!rev} onClose={() => setRev(null)} size="lg" title={`${pick('ตรวจสอบรุ่น', 'Review model')}: ${rev?.submittedName ?? ''}`}
        footer={<><Button variant="secondary" onClick={() => setRev(null)}>{t('cancel')}</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>{t('confirm')}</Button></>}>
        <div className="grid gap-3">
          <Segmented<Action> value={f.action} onChange={(a) => setF({ ...f, action: a })} options={[
            { key: 'MAP', label: pick('จับคู่กับรุ่นที่มีอยู่', 'Map to existing') }, { key: 'APPROVE_PROMOTE', label: pick('อนุมัติเป็นรุ่นใหม่', 'Approve as new') },
            { key: 'REQUEST_INFO', label: pick('ขอข้อมูลเพิ่ม', 'Request info') }, { key: 'REJECT', label: pick('ปฏิเสธ', 'Reject') }]} />
          {f.action === 'MAP' && (
            <>
              <Field label={t('searchModel')}><Input value={mq} onChange={(e) => setMq(e.target.value)} placeholder={rev?.submittedName} /></Field>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-line">
                {models.isLoading ? <Loading /> : (models.data?.items ?? []).map((x) => (
                  <label key={x.id} className={`flex cursor-pointer items-center gap-2 border-b border-line px-3 py-2 text-sm last:border-0 ${f.modelId === x.id ? 'bg-brand/10' : 'hover:bg-surface-2'}`}>
                    <input type="radio" name="model" checked={f.modelId === x.id} onChange={() => setF({ ...f, modelId: x.id })} />
                    <span className="flex-1">{x.officialName}</span>{x.productCategory && <Badge>{x.productCategory}</Badge>}<Pill value={x.sourceType} />
                  </label>
                ))}
                {models.data && !models.data.items.length && <p className="p-3 text-sm text-ink-3">{t('noOfficialModels')}</p>}
              </div>
              <p className="text-xs text-ink-3">{pick('ชื่อที่ศูนย์กรอกจะถูกบันทึกเป็นชื่อเรียกอื่น (alias) ของรุ่นนี้ และรถที่เกี่ยวข้องจะถูกนับรวมกับรุ่นมาตรฐาน', 'The submitted name is saved as an alias of this model and linked vehicles will be reported under the standardized model.')}</p>
            </>
          )}
          {f.action === 'APPROVE_PROMOTE' && (
            <>
              <Notice tone="warn">{pick('จะสร้างเป็นรุ่น "REGIONAL APPROVED" (ไม่ใช่รุ่นทางการจากเว็บไซต์ FOTON) ห้ามเพิ่มสเปกที่ไม่มีหลักฐาน', 'Creates a REGIONAL APPROVED model (not an official FOTON website model). Do not add unverified specifications.')}</Notice>
              <Field label={pick('ชื่อรุ่นมาตรฐาน', 'Standardized name')}><Input value={f.standardizedName} onChange={(e) => setF({ ...f, standardizedName: e.target.value })} /></Field>
              <Field label={pick('หมวดภายใน', 'Internal category')}>
                <Select value={f.internalCategoryCode} onChange={(e) => setF({ ...f, internalCategoryCode: e.target.value })}>
                  <option value="">{t('none')}</option>
                  {(cats.data?.items ?? []).map((c) => <option key={c.code} value={c.code}>{pick(c.nameTh, c.nameEn)}</option>)}
                </Select>
              </Field>
            </>
          )}
          <Field label={f.action === 'REQUEST_INFO' ? pick('ข้อมูลที่ต้องการ', 'Information needed') : t('note')} required hint={pick('ศูนย์บริการจะได้รับการแจ้งเตือนพร้อมข้อความนี้', 'The dealer is notified with this note')}>
            <Textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
