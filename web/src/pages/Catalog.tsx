import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, ExternalLink, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { LABELS, useI18n } from '../lib/i18n';
import { fmtDateTime } from '../lib/format';
import { Badge, Button, Card, Checkbox, Empty, ErrorBox, Field, Input, Loading, Modal, Notice, PageHeader, Pill, Select, Table, Tabs, useToast } from '../components/ui';

interface CatModel {
  id: string; officialName: string; sourceType: string; productCategory: string | null; vehicleType: string | null; engineType: string | null; fuelType: string | null; powertrain: string;
  productUrl: string | null; imageUrl: string | null; status: string; catalogVersion: number; lastVerifiedAt: string | null; internalCategoryCode: string | null; vehicleCount: number;
  aliases: { id: string; alias: string; original: string }[]; specs: Record<string, string> | null;
}
interface Discovered { sourceKey: string; officialName: string; productCategory: string | null; productUrl?: string }
interface SyncRun {
  id: string; trigger: string; startedAt: string; finishedAt: string | null; status: string; sourceUrl: string; pagesFetched: number; error: string | null; appliedAt: string | null;
  diff: { added: Discovered[]; changed: { id: string; sourceKey: string; before: Record<string, unknown>; after: Discovered }[]; missing: { id: string; sourceKey: string; officialName: string }[]; unchanged: number; errors: string[] } | null;
}
type Cat = { code: string; nameTh: string; nameEn: string };

/** Official FOTON Vehicle Model Master: sync from the official website (preview → approve), manual transcription fallback, aliases. */
export default function Catalog() {
  const { t, pick } = useI18n();
  const [tab, setTab] = useState<'models' | 'sync'>('models');
  return (
    <div>
      <PageHeader title={t('navCatalog')} icon={<BookOpen className="size-5" />}
        subtitle={pick('ข้อมูลรุ่นจากเว็บไซต์ทางการ cpfoton.co.th — ทุกการเปลี่ยนแปลงต้องดูตัวอย่างและอนุมัติก่อน ไม่ลบประวัติ', 'Models from the official cpfoton.co.th website — every change is previewed and approved; history is never deleted')} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'models', label: pick('รุ่นรถ', 'Models') }, { key: 'sync', label: pick('ซิงค์ข้อมูล', 'Synchronization') }]} />
      <div className="mt-4">{tab === 'models' ? <ModelsTab /> : <SyncTab />}</div>
    </div>
  );
}

function ModelsTab() {
  const { t, L, pick } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const [aliasFor, setAliasFor] = useState<CatModel | null>(null);
  const [alias, setAlias] = useState('');
  const res = useQuery({ queryKey: ['catalog-models'], queryFn: () => api.get<{ items: CatModel[]; sourceUrl: string }>('/catalog/models') });
  const cats = useQuery({ queryKey: ['internal-categories'], queryFn: () => api.get<{ items: Cat[] }>('/catalog/categories') });
  const inv = () => qc.invalidateQueries({ queryKey: ['catalog-models'] });
  const patch = useMutation({ mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.patch(`/catalog/models/${id}`, body), onSuccess: () => { toast.ok(); inv(); }, onError: toast.error });
  const addAlias = useMutation({ mutationFn: () => api.post('/catalog/aliases', { alias, modelId: aliasFor!.id }), onSuccess: () => { toast.ok(); setAlias(''); inv(); }, onError: toast.error });
  const delAlias = useMutation({ mutationFn: (id: string) => api.del(`/catalog/aliases/${id}`), onSuccess: () => { toast.ok(); inv(); }, onError: toast.error });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const items = res.data!.items.filter((m) => !status || m.status === status);
  const live = aliasFor ? res.data!.items.find((m) => m.id === aliasFor.id) ?? aliasFor : null;
  return (
    <Card pad={false} title={`${items.length} ${pick('รุ่น', 'models')}`} actions={
      <div className="flex flex-wrap gap-2">
        <Select className="h-9 w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('status')}: {t('all')}</option>{['ACTIVE', 'PENDING_REVIEW', 'INACTIVE'].map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}
        </Select>
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>{pick('บันทึกรุ่นด้วยตนเอง', 'Manual entry')}</Button>
      </div>}>
      {!items.length ? <Empty title={pick('ยังไม่มีรุ่นในแค็ตตาล็อก — เริ่มซิงค์หรือบันทึกด้วยตนเอง', 'Catalog is empty — run a sync or add models manually')} /> : (
        <Table<CatModel> rows={items} rowKey={(m) => m.id} columns={[
          { key: 'n', header: t('model'), render: (m) => <div className="max-w-[260px]"><p className="font-medium">{m.officialName}</p>
            <div className="mt-0.5 flex flex-wrap gap-1"><Pill value={m.sourceType} />{m.productCategory && <Badge>{m.productCategory}</Badge>}<Badge>v{m.catalogVersion}</Badge></div></div> },
          { key: 'spec', header: pick('ข้อมูลจากแหล่ง', 'Source data'), render: (m) => <span className="text-xs text-ink-2">{[m.vehicleType, m.engineType, m.fuelType, L(LABELS, m.powertrain)].filter((x) => x && x !== '—').join(' · ') || pick('ไม่มีข้อมูลจากแหล่ง', 'Not provided by source')}</span> },
          { key: 'cat', header: pick('หมวดภายใน', 'Internal category'), render: (m) => (
            <Select className="h-8 w-[150px] text-xs" value={m.internalCategoryCode ?? ''} onChange={(e) => patch.mutate({ id: m.id, body: { internalCategoryCode: e.target.value || null } })}>
              <option value="">{t('none')}</option>{(cats.data?.items ?? []).map((c) => <option key={c.code} value={c.code}>{pick(c.nameTh, c.nameEn)}</option>)}
            </Select>) },
          { key: 'st', header: t('status'), render: (m) => (
            <Select className="h-8 w-[130px] text-xs" value={m.status} onChange={(e) => patch.mutate({ id: m.id, body: { status: e.target.value } })}>
              {['ACTIVE', 'PENDING_REVIEW', 'INACTIVE'].map((s) => <option key={s} value={s}>{L(LABELS, s)}</option>)}
            </Select>) },
          { key: 'v', header: t('vehicles'), align: 'right', render: (m) => <span className="tabular">{m.vehicleCount}</span> },
          { key: 'al', header: pick('ชื่อเรียกอื่น', 'Aliases'), render: (m) => <button className="text-xs text-brand hover:underline" onClick={() => setAliasFor(m)}>{m.aliases.length} {pick('รายการ', 'alias(es)')}</button> },
          { key: 'u', header: '', render: (m) => m.productUrl ? <a href={m.productUrl} target="_blank" rel="noopener noreferrer" className="text-ink-3 hover:text-brand" aria-label="source"><ExternalLink className="size-4" /></a> : null },
        ]} />
      )}
      {adding && <ManualModel sourceUrl={res.data!.sourceUrl} cats={cats.data?.items ?? []} onClose={() => setAdding(false)} />}
      <Modal open={!!live} onClose={() => setAliasFor(null)} title={`${pick('ชื่อเรียกอื่น', 'Aliases')}: ${live?.officialName ?? ''}`}>
        <ul className="mb-3 space-y-1">
          {live?.aliases.map((a) => (
            <li key={a.id} className="flex items-center justify-between rounded-md bg-surface-2 px-3 py-1.5 text-sm"><span>{a.original} <span className="text-xs text-ink-3">({a.alias})</span></span>
              <Button size="sm" variant="ghost" aria-label={t('delete')} icon={<Trash2 className="size-4" />} onClick={() => delAlias.mutate(a.id)} /></li>
          ))}
          {!live?.aliases.length && <li className="text-sm text-ink-3">{t('none')}</li>}
        </ul>
        <div className="flex gap-2"><Input value={alias} onChange={(e) => setAlias(e.target.value)} placeholder={pick('เช่น ชื่อสะกดแบบอื่น', 'e.g. alternative spelling')} />
          <Button loading={addAlias.isPending} disabled={alias.trim().length < 2} onClick={() => addAlias.mutate()}>{t('add')}</Button></div>
      </Modal>
    </Card>
  );
}

function ManualModel({ sourceUrl, cats, onClose }: { sourceUrl: string; cats: Cat[]; onClose: () => void }) {
  const { t, L, pick } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const origin = (() => { try { return new URL(sourceUrl).origin; } catch { return ''; } })();
  const [f, setF] = useState({ officialName: '', productUrl: `${origin}/`, productCategory: '', vehicleType: '', engineType: '', fuelType: '', powertrain: 'UNKNOWN', imageUrl: '', brochureUrl: '', internalCategoryCode: '' });
  const [specs, setSpecs] = useState<[string, string][]>([]);
  const m = useMutation({
    mutationFn: () => api.post('/catalog/models', {
      ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() ? v.trim() : null])), powertrain: f.powertrain, officialName: f.officialName.trim(), productUrl: f.productUrl.trim(),
      specs: specs.length ? Object.fromEntries(specs.filter(([k, v]) => k.trim() && v.trim())) : undefined,
    }),
    onSuccess: () => { toast.ok(); qc.invalidateQueries({ queryKey: ['catalog-models'] }); onClose(); }, onError: toast.error,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} size="lg" title={pick('บันทึกรุ่นจากหน้าเว็บไซต์ทางการ', 'Transcribe an official model page')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={m.isPending} disabled={f.officialName.trim().length < 2 || !f.productUrl.startsWith(origin)} onClick={() => m.mutate()}>{t('save')}</Button></>}>
      <Notice tone="info">{pick(`คัดลอกเฉพาะข้อมูลที่แสดงบนหน้าเว็บไซต์ทางการ (${origin}) ช่องที่ไม่มีข้อมูลให้เว้นว่าง ห้ามเดาสเปก`, `Copy only what the official page (${origin}) shows. Leave unknown fields empty — never guess specifications.`)}</Notice>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label={pick('ชื่อรุ่นตามเว็บไซต์', 'Official name')} required><Input value={f.officialName} onChange={set('officialName')} /></Field>
        <Field label={pick('URL หน้ารุ่นบนเว็บไซต์ทางการ', 'Official product page URL')} required><Input value={f.productUrl} onChange={set('productUrl')} /></Field>
        <Field label={pick('หมวดสินค้า (ตามเว็บไซต์)', 'Product category (as on site)')}><Input value={f.productCategory} onChange={set('productCategory')} /></Field>
        <Field label={pick('ประเภทรถ', 'Vehicle type')}><Input value={f.vehicleType} onChange={set('vehicleType')} /></Field>
        <Field label={pick('เครื่องยนต์/มอเตอร์', 'Engine / motor')}><Input value={f.engineType} onChange={set('engineType')} /></Field>
        <Field label={pick('เชื้อเพลิง', 'Fuel')}><Input value={f.fuelType} onChange={set('fuelType')} /></Field>
        <Field label={t('powertrain')}><Select value={f.powertrain} onChange={set('powertrain')}>{['ICE', 'EV', 'HYBRID', 'UNKNOWN'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}</Select></Field>
        <Field label={pick('หมวดภายใน', 'Internal category')}><Select value={f.internalCategoryCode} onChange={set('internalCategoryCode')}><option value="">{t('none')}</option>{cats.map((c) => <option key={c.code} value={c.code}>{pick(c.nameTh, c.nameEn)}</option>)}</Select></Field>
        <Field label={pick('URL รูปภาพ', 'Image URL')}><Input value={f.imageUrl} onChange={set('imageUrl')} /></Field>
        <Field label={pick('URL โบรชัวร์', 'Brochure URL')}><Input value={f.brochureUrl} onChange={set('brochureUrl')} /></Field>
      </div>
      <div className="mt-4">
        <p className="mb-2 text-sm font-semibold">{pick('สเปกเพิ่มเติม (ตามที่ระบุในเว็บไซต์)', 'Additional specifications (as stated on the site)')}</p>
        {specs.map(([k, v], i) => (
          <div key={i} className="mb-2 flex gap-2">
            <Input value={k} placeholder={pick('หัวข้อ', 'Label')} onChange={(e) => setSpecs(specs.map((s, j) => (j === i ? [e.target.value, s[1]] : s)))} />
            <Input value={v} placeholder={pick('ค่า', 'Value')} onChange={(e) => setSpecs(specs.map((s, j) => (j === i ? [s[0], e.target.value] : s)))} />
            <Button variant="ghost" aria-label={t('delete')} icon={<X className="size-4" />} onClick={() => setSpecs(specs.filter((_, j) => j !== i))} />
          </div>
        ))}
        <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setSpecs([...specs, ['', '']])}>{t('add')}</Button>
      </div>
    </Modal>
  );
}

function SyncTab() {
  const { pick, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const [deactivate, setDeactivate] = useState(false);
  const runs = useQuery({
    queryKey: ['sync-runs'], queryFn: () => api.get<{ items: SyncRun[]; lastAppliedAt: string | null }>('/catalog/sync-runs'),
    refetchInterval: (q) => (q.state.data?.items.some((r) => r.status === 'RUNNING') ? 3000 : false),
  });
  const inv = () => { qc.invalidateQueries({ queryKey: ['sync-runs'] }); qc.invalidateQueries({ queryKey: ['catalog-models'] }); };
  const start = useMutation({ mutationFn: () => api.post('/catalog/sync'), onSuccess: () => { toast.info(pick('เริ่มซิงค์แล้ว กำลังอ่านเว็บไซต์ทางการ…', 'Sync started — reading the official website…')); inv(); }, onError: toast.error });
  const apply = useMutation({ mutationFn: (id: string) => api.post(`/catalog/sync-runs/${id}/apply`, { deactivateMissing: deactivate }), onSuccess: () => { toast.ok(); inv(); }, onError: toast.error });
  const discard = useMutation({ mutationFn: (id: string) => api.post(`/catalog/sync-runs/${id}/discard`), onSuccess: () => { toast.ok(); inv(); }, onError: toast.error });
  if (runs.isLoading) return <Loading />;
  if (runs.error) return <ErrorBox error={runs.error} />;
  const running = runs.data!.items.some((r) => r.status === 'RUNNING');
  return (
    <div className="grid gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">{pick('ซิงค์จากเว็บไซต์ทางการ', 'Sync from the official website')}</p>
            <p className="text-sm text-ink-2">{pick('อ่านหน้าสาธารณะตามความถี่ที่เหมาะสม ไม่ข้ามการยืนยันตัวตนหรือ CAPTCHA ผลลัพธ์ต้องอนุมัติก่อนใช้', 'Reads public pages at a polite rate, never bypasses authentication or CAPTCHAs. Results must be approved before use.')}</p>
            <p className="mt-1 text-xs text-ink-3">{pick('อนุมัติล่าสุด', 'Last applied')}: {runs.data!.lastAppliedAt ? fmtDateTime(runs.data!.lastAppliedAt, lang) : '—'}</p>
          </div>
          <Button icon={<RefreshCw className={`size-4 ${running ? 'animate-spin' : ''}`} />} loading={start.isPending} disabled={running} onClick={() => start.mutate()}>{running ? pick('กำลังซิงค์…', 'Syncing…') : pick('เริ่มซิงค์', 'Start sync')}</Button>
        </div>
      </Card>
      {!runs.data!.items.length ? <Card><Empty title={pick('ยังไม่เคยซิงค์', 'No sync runs yet')} /></Card> : runs.data!.items.map((r) => (
        <Card key={r.id}>
          <div className="flex flex-wrap items-center gap-2">
            <Pill value={r.status} /><Badge>{r.trigger}</Badge>
            <span className="text-sm text-ink-2">{fmtDateTime(r.startedAt, lang)} · {r.pagesFetched} {pick('หน้า', 'pages')}</span>
          </div>
          {r.error && <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-2 text-xs text-crit">{r.error}</pre>}
          {r.diff && (
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <DiffList title={pick('รุ่นใหม่', 'Added')} tone="ok" items={r.diff.added.map((a) => `${a.officialName}${a.productCategory ? ` · ${a.productCategory}` : ''}`)} />
              <DiffList title={pick('มีการเปลี่ยนแปลง', 'Changed')} tone="warn" items={r.diff.changed.map((c) => `${String(c.before.officialName ?? c.sourceKey)} → ${c.after.officialName}`)} />
              <DiffList title={pick('ไม่พบบนเว็บไซต์', 'Missing on site')} tone="crit" items={r.diff.missing.map((m) => m.officialName)} />
              <p className="text-xs text-ink-3 md:col-span-3">{pick('ไม่เปลี่ยนแปลง', 'Unchanged')}: {r.diff.unchanged}</p>
            </div>
          )}
          {r.status === 'PREVIEW_READY' && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <Checkbox label={pick('ตั้งรุ่นที่ไม่พบเป็น "ไม่ใช้งาน" (ไม่ลบ)', 'Mark missing models INACTIVE (never deleted)')} checked={deactivate} onChange={setDeactivate} />
              <div className="flex gap-2">
                <Button variant="secondary" loading={discard.isPending} onClick={() => discard.mutate(r.id)}>{pick('ยกเลิก', 'Discard')}</Button>
                <Button loading={apply.isPending} onClick={() => apply.mutate(r.id)}>{pick('อนุมัติและนำไปใช้', 'Approve & apply')}</Button>
              </div>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}

function DiffList({ title, items, tone }: { title: string; items: string[]; tone: 'ok' | 'warn' | 'crit' }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <p className="mb-1 flex items-center gap-2 text-sm font-semibold">{title}<Badge tone={tone}>{items.length}</Badge></p>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs text-ink-2">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}

