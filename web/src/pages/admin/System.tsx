import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseBackup, Play, Plus, Trash2 } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { fmtDateTime } from '../../lib/format';
import { Badge, Button, Card, Checkbox, ErrorBox, Field, Input, Loading, Modal, Notice, Pager, Pill, Table, useToast } from '../../components/ui';

/* ───────── Settings ───────── */
type Settings = {
  agingThresholds: { monitor: number; warning: number; escalation: number; critical: number };
  followUpDays: number[]; alertRules: Record<string, number>; repeatWindowDays: number; complaintCategories: string[]; loginShowDealerList: boolean;
  report: { organization: string; footerNote: string }; catalogSync: { enabled: boolean; cron: string }; backup: { enabled: boolean; cron: string; retentionDays: number };
};
type Cat = { code: string; nameTh: string; nameEn: string; sortOrder: number; active: boolean };

function useSave(key: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({ mutationFn: (value: unknown) => api.put(`/admin/settings/${key}`, { value }), onSuccess: () => { toast.ok(); qc.invalidateQueries({ queryKey: ['admin-settings'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); }, onError: toast.error });
}

export function SettingsAdmin() {
  const { pick } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const res = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.get<Settings>('/admin/settings') });
  const run = useMutation({ mutationFn: () => api.post<{ created?: number; resolved?: number }>('/system/alerts/run'), onSuccess: (r) => toast.ok(pick(`ประเมินการแจ้งเตือนแล้ว ${JSON.stringify(r)}`, `Alert engine ran: ${JSON.stringify(r)}`)), onError: toast.error });
  if (res.isLoading) return <Loading />;
  if (res.error) return <ErrorBox error={res.error} />;
  const s = res.data!;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Thresholds value={s.agingThresholds} />
      <SimpleSettings s={s} />
      <AlertRules value={s.alertRules} />
      <Schedules s={s} />
      <CategoryEditor title={pick('สาเหตุความล่าช้า', 'Delay categories')} queryKey="admin-delay-cats" load={() => api.get<{ items: Cat[] }>('/admin/delay-categories')} save={(items) => api.put('/admin/delay-categories', { items })} />
      {can('catalog.manage') && <CategoryEditor title={pick('หมวดรุ่นภายใน', 'Internal model categories')} queryKey="internal-categories" load={() => api.get<{ items: Cat[] }>('/catalog/categories')} save={(items) => api.put('/admin/internal-categories', { items })} />}
      <QcTemplates />
      <Card title={pick('เครื่องมือ', 'Tools')}>
        <p className="mb-3 text-sm text-ink-2">{pick('การแจ้งเตือนประเมินอัตโนมัติตามรอบเวลา กดเพื่อประเมินทันที', 'Alerts are evaluated on a schedule; run the engine now if needed.')}</p>
        <Button variant="secondary" icon={<Play className="size-4" />} loading={run.isPending} onClick={() => run.mutate()}>{pick('ประเมินการแจ้งเตือนทันที', 'Run alert engine now')}</Button>
      </Card>
    </div>
  );
}

function Thresholds({ value }: { value: Settings['agingThresholds'] }) {
  const { t, pick } = useI18n();
  const [v, setV] = useState(value);
  const save = useSave('agingThresholds');
  const ok = v.monitor < v.warning && v.warning < v.escalation && v.escalation < v.critical && v.monitor >= 1;
  return (
    <Card title={pick('เกณฑ์อายุงาน (วัน)', 'Aging thresholds (days)')} actions={<Button size="sm" disabled={!ok} loading={save.isPending} onClick={() => save.mutate(v)}>{t('save')}</Button>}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(['monitor', 'warning', 'escalation', 'critical'] as const).map((k) => (
          <Field key={k} label={k}><Input type="number" min={1} value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} /></Field>
        ))}
      </div>
      {!ok && <p className="mt-2 text-sm text-crit">{pick('ค่าต้องเรียงจากน้อยไปมาก', 'Values must be increasing')}</p>}
      <p className="mt-2 text-xs text-ink-3">{pick('เปลี่ยนเฉพาะการจัดกลุ่มและการแจ้งเตือน — วันรับรถและอายุงานจริงไม่เปลี่ยน', 'Changes banding and alerts only — reception dates and actual aging never change.')}</p>
    </Card>
  );
}

function SimpleSettings({ s }: { s: Settings }) {
  const { t, pick } = useI18n();
  const [days, setDays] = useState(s.followUpDays.join(', '));
  const [repeat, setRepeat] = useState(s.repeatWindowDays);
  const [show, setShow] = useState(s.loginShowDealerList);
  const [rep, setRep] = useState(s.report);
  const a = useSave('followUpDays'), b = useSave('repeatWindowDays'), c = useSave('loginShowDealerList'), d = useSave('report');
  const parsed = days.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0);
  return (
    <Card title={pick('การทำงานทั่วไป', 'General')}>
      <div className="grid gap-3">
        <div className="flex items-end gap-2"><Field className="flex-1" label={pick('วันติดตามหลังส่งมอบ', 'Follow-up days after delivery')}><Input value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Button size="sm" variant="secondary" disabled={!parsed.length} loading={a.isPending} onClick={() => a.mutate(parsed)}>{t('save')}</Button></div>
        <div className="flex items-end gap-2"><Field className="flex-1" label={pick('ช่วงตรวจจับงานซ่อมซ้ำ (วัน)', 'Repeat-repair window (days)')}><Input type="number" min={1} value={repeat} onChange={(e) => setRepeat(Number(e.target.value))} /></Field>
          <Button size="sm" variant="secondary" loading={b.isPending} onClick={() => b.mutate(repeat)}>{t('save')}</Button></div>
        <div className="flex items-center justify-between gap-2"><Checkbox label={pick('แสดงรายชื่อศูนย์ในหน้าเข้าสู่ระบบ', 'Show dealer list on login page')} checked={show} onChange={setShow} />
          <Button size="sm" variant="secondary" loading={c.isPending} onClick={() => c.mutate(show)}>{t('save')}</Button></div>
        <Field label={pick('ชื่อองค์กรในรายงาน', 'Report organization')}><Input value={rep.organization} onChange={(e) => setRep({ ...rep, organization: e.target.value })} /></Field>
        <div className="flex items-end gap-2"><Field className="flex-1" label={pick('หมายเหตุท้ายรายงาน', 'Report footer note')}><Input value={rep.footerNote} onChange={(e) => setRep({ ...rep, footerNote: e.target.value })} /></Field>
          <Button size="sm" variant="secondary" loading={d.isPending} onClick={() => d.mutate(rep)}>{t('save')}</Button></div>
      </div>
    </Card>
  );
}

function AlertRules({ value }: { value: Record<string, number> }) {
  const { t, pick } = useI18n();
  const [v, setV] = useState(value);
  const save = useSave('alertRules');
  return (
    <Card title={pick('เกณฑ์การแจ้งเตือน (วัน)', 'Alert rules (days)')} actions={<Button size="sm" loading={save.isPending} onClick={() => save.mutate(v)}>{t('save')}</Button>}>
      <div className="grid grid-cols-2 gap-3">
        {Object.keys(v).map((k) => <Field key={k} label={<span className="font-mono text-xs">{k}</span>}><Input type="number" min={0} value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} /></Field>)}
      </div>
    </Card>
  );
}

function Schedules({ s }: { s: Settings }) {
  const { t, pick } = useI18n();
  const [cs, setCs] = useState(s.catalogSync);
  const [bk, setBk] = useState(s.backup);
  const a = useSave('catalogSync'), b = useSave('backup');
  return (
    <Card title={pick('งานตามกำหนดเวลา (Asia/Bangkok)', 'Scheduled jobs (Asia/Bangkok)')}>
      <div className="grid gap-3">
        <p className="text-sm font-semibold">{pick('ซิงค์แค็ตตาล็อกรุ่น', 'Catalog sync')}</p>
        <div className="flex flex-wrap items-end gap-2"><Checkbox label={pick('เปิด', 'Enabled')} checked={cs.enabled} onChange={(v) => setCs({ ...cs, enabled: v })} />
          <Field className="flex-1" label="cron"><Input className="font-mono" value={cs.cron} onChange={(e) => setCs({ ...cs, cron: e.target.value })} /></Field>
          <Button size="sm" variant="secondary" loading={a.isPending} onClick={() => a.mutate(cs)}>{t('save')}</Button></div>
        <p className="text-sm font-semibold">{pick('สำรองข้อมูล', 'Backup')}</p>
        <div className="flex flex-wrap items-end gap-2"><Checkbox label={pick('เปิด', 'Enabled')} checked={bk.enabled} onChange={(v) => setBk({ ...bk, enabled: v })} />
          <Field className="flex-1" label="cron"><Input className="font-mono" value={bk.cron} onChange={(e) => setBk({ ...bk, cron: e.target.value })} /></Field>
          <Field className="w-28" label={pick('เก็บ (วัน)', 'Keep (days)')}><Input type="number" min={1} value={bk.retentionDays} onChange={(e) => setBk({ ...bk, retentionDays: Number(e.target.value) })} /></Field>
          <Button size="sm" variant="secondary" loading={b.isPending} onClick={() => b.mutate(bk)}>{t('save')}</Button></div>
        <p className="text-xs text-ink-3">{pick('การเปลี่ยนเวลาจะมีผลหลังรีสตาร์ทเซิร์ฟเวอร์', 'Schedule changes take effect after a server restart.')}</p>
      </div>
    </Card>
  );
}

function CategoryEditor({ title, queryKey, load, save }: { title: string; queryKey: string; load: () => Promise<{ items: Cat[] }>; save: (items: Cat[]) => Promise<unknown> }) {
  const { t, pick } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const res = useQuery({ queryKey: [queryKey], queryFn: load });
  const [rows, setRows] = useState<Cat[] | null>(null);
  useEffect(() => { if (res.data && !rows) setRows(res.data.items.map(({ code, nameTh, nameEn, sortOrder, active }) => ({ code, nameTh, nameEn, sortOrder, active }))); }, [res.data, rows]);
  const m = useMutation({ mutationFn: () => save(rows!.map((r, i) => ({ ...r, code: r.code.trim().toUpperCase(), sortOrder: i }))), onSuccess: () => { toast.ok(); qc.invalidateQueries({ queryKey: [queryKey] }); qc.invalidateQueries({ queryKey: ['lookups'] }); }, onError: toast.error });
  if (res.isLoading || !rows) return <Card title={title}><Loading /></Card>;
  const valid = rows.every((r) => /^[A-Za-z0-9_]{2,40}$/.test(r.code.trim()) && r.nameTh.trim() && r.nameEn.trim());
  return (
    <Card title={title} actions={<Button size="sm" disabled={!valid} loading={m.isPending} onClick={() => m.mutate()}>{t('save')}</Button>}>
      <div className="grid gap-2">
        {rows.map((r, i) => {
          const existing = res.data!.items.some((x) => x.code === r.code);
          return (
            <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-center gap-2">
              <Input className="h-9 font-mono text-xs uppercase" value={r.code} disabled={existing} placeholder="CODE" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))} />
              <Input className="h-9" value={r.nameTh} placeholder="ไทย" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, nameTh: e.target.value } : x)))} />
              <Input className="h-9" value={r.nameEn} placeholder="English" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, nameEn: e.target.value } : x)))} />
              <Checkbox label="" checked={r.active} onChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, active: v } : x)))} />
            </div>
          );
        })}
        <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setRows([...rows, { code: '', nameTh: '', nameEn: '', sortOrder: rows.length, active: true }])}>{t('add')}</Button>
        <p className="text-xs text-ink-3">{pick('ปิดการใช้งานแทนการลบ เพื่อรักษาประวัติ', 'Deactivate instead of deleting to preserve history.')}</p>
      </div>
    </Card>
  );
}

type QcItem = { key: string; labelTh: string; labelEn: string; mandatory: boolean };
type QcT = { id: string; name: string; modelId: string | null; items: QcItem[]; active: boolean };
function QcTemplates() {
  const { t, pick } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const res = useQuery({ queryKey: ['qc-templates'], queryFn: () => api.get<{ items: QcT[] }>('/admin/qc-templates') });
  const [edit, setEdit] = useState<QcT | null>(null);
  const m = useMutation({
    mutationFn: () => { const body = { name: edit!.name, items: edit!.items, active: edit!.active }; return edit!.id ? api.patch(`/admin/qc-templates/${edit!.id}`, body) : api.post('/admin/qc-templates', body); },
    onSuccess: () => { toast.ok(); setEdit(null); qc.invalidateQueries({ queryKey: ['qc-templates'] }); }, onError: toast.error,
  });
  const valid = !!edit && edit.name.trim().length >= 2 && edit.items.length > 0 && edit.items.every((i) => i.key.trim() && i.labelTh.trim() && i.labelEn.trim());
  return (
    <Card title={pick('แบบตรวจสอบคุณภาพ (QC)', 'QC checklists')} actions={<Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setEdit({ id: '', name: '', modelId: null, items: [{ key: 'item1', labelTh: '', labelEn: '', mandatory: true }], active: true })}>{t('add')}</Button>}>
      {res.isLoading ? <Loading /> : (
        <ul className="divide-y divide-line">
          {(res.data?.items ?? []).map((q) => (
            <li key={q.id} className="flex items-center justify-between py-2">
              <div><p className="font-medium">{q.name}</p><p className="text-xs text-ink-2">{q.items.length} {pick('รายการ', 'items')} · {q.items.filter((i) => i.mandatory).length} {pick('บังคับ', 'mandatory')}</p></div>
              <div className="flex items-center gap-2">{!q.active && <Badge>{pick('ปิด', 'Inactive')}</Badge>}<Button size="sm" variant="ghost" onClick={() => setEdit(structuredClone(q))}>{t('edit')}</Button></div>
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} size="xl" title={pick('แบบตรวจสอบคุณภาพ', 'QC checklist')}
        footer={<><Button variant="secondary" onClick={() => setEdit(null)}>{t('cancel')}</Button><Button disabled={!valid} loading={m.isPending} onClick={() => m.mutate()}>{t('save')}</Button></>}>
        {edit && (
          <div className="grid gap-3">
            <div className="flex items-end gap-3"><Field className="flex-1" label={pick('ชื่อ', 'Name')}><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Checkbox label={pick('ใช้งาน', 'Active')} checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} /></div>
            {edit.items.map((it, i) => (
              <div key={i} className="grid grid-cols-[110px_1fr_1fr_auto_auto] items-center gap-2">
                <Input className="h-9 font-mono text-xs" value={it.key} onChange={(e) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)) })} />
                <Input className="h-9" placeholder="ไทย" value={it.labelTh} onChange={(e) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === i ? { ...x, labelTh: e.target.value } : x)) })} />
                <Input className="h-9" placeholder="English" value={it.labelEn} onChange={(e) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === i ? { ...x, labelEn: e.target.value } : x)) })} />
                <Checkbox label={pick('บังคับ', 'Req.')} checked={it.mandatory} onChange={(v) => setEdit({ ...edit, items: edit.items.map((x, j) => (j === i ? { ...x, mandatory: v } : x)) })} />
                <Button size="sm" variant="ghost" aria-label={t('delete')} icon={<Trash2 className="size-4" />} onClick={() => setEdit({ ...edit, items: edit.items.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setEdit({ ...edit, items: [...edit.items, { key: `item${edit.items.length + 1}`, labelTh: '', labelEn: '', mandatory: false }] })}>{t('add')}</Button>
          </div>
        )}
      </Modal>
    </Card>
  );
}

/* ───────── Audit ───────── */
interface Audit { id: string; at: string; actorName: string | null; actorRole: string | null; dealerId: string | null; action: string; entity: string; entityId: string | null; ip: string | null; before: unknown; after: unknown }
export function AuditAdmin() {
  const { pick, lang } = useI18n();
  const { me } = useAuth();
  const [entity, setEntity] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [view, setView] = useState<Audit | null>(null);
  const res = useQuery({ queryKey: ['audit', entity, action, page], queryFn: () => api.get<{ items: Audit[]; total: number; page: number; pageSize: number }>(`/admin/audit${qs({ entity, action, page, pageSize: 50 })}`), placeholderData: keepPreviousData });
  const code = (id: string | null) => (id ? me?.dealers.find((d) => d.id === id)?.code ?? '' : '');
  return (
    <Card pad={false} subtitle={pick('บันทึกแบบเพิ่มได้อย่างเดียว ไม่สามารถแก้ไขหรือลบได้', 'Append-only — entries cannot be edited or deleted')} title={pick('บันทึกการใช้งาน', 'Audit log')}>
      <div className="flex flex-wrap gap-2 border-b border-line p-3">
        <Input className="h-9 w-48" placeholder="Entity (e.g. ServiceJob)" value={entity} onChange={(e) => { setEntity(e.target.value.trim()); setPage(1); }} />
        <Input className="h-9 w-48" placeholder="Action (e.g. LOGIN)" value={action} onChange={(e) => { setAction(e.target.value.trim().toUpperCase()); setPage(1); }} />
      </div>
      {res.isLoading ? <Loading /> : res.error ? <div className="p-4"><ErrorBox error={res.error} /></div> : (
        <>
          <Table<Audit> dense rows={res.data!.items} rowKey={(a) => a.id} onRowClick={setView} columns={[
            { key: 't', header: pick('เวลา', 'Time'), render: (a) => <span className="whitespace-nowrap text-xs tabular">{fmtDateTime(a.at, lang)}</span> },
            { key: 'u', header: pick('ผู้ใช้', 'Actor'), render: (a) => <div className="text-sm">{a.actorName ?? '—'}<p className="text-xs text-ink-3">{a.actorRole}</p></div> },
            { key: 'a', header: pick('การกระทำ', 'Action'), render: (a) => <Badge>{a.action}</Badge> },
            { key: 'e', header: pick('ข้อมูล', 'Entity'), render: (a) => <span className="font-mono text-xs">{a.entity}{a.entityId ? ` · ${a.entityId.slice(0, 8)}` : ''}</span> },
            { key: 'd', header: pick('ศูนย์', 'Dealer'), render: (a) => <span className="text-xs">{code(a.dealerId)}</span> },
            { key: 'ip', header: 'IP', render: (a) => <span className="font-mono text-xs text-ink-3">{a.ip ?? ''}</span> },
          ]} />
          <Pager page={res.data!.page} pageSize={res.data!.pageSize} total={res.data!.total} onPage={setPage} />
        </>
      )}
      <Modal open={!!view} onClose={() => setView(null)} size="xl" title={`${view?.action ?? ''} · ${view?.entity ?? ''}`}>
        {view && (
          <div className="grid gap-3 md:grid-cols-2">
            {(['before', 'after'] as const).map((k) => (
              <div key={k}><p className="mb-1 text-xs font-semibold uppercase text-ink-3">{k}</p>
                <pre className="max-h-[50vh] overflow-auto rounded-lg bg-surface-2 p-3 text-xs">{view[k] ? JSON.stringify(view[k], null, 2) : '—'}</pre></div>
            ))}
          </div>
        )}
      </Modal>
    </Card>
  );
}

/* ───────── Backups ───────── */
interface Backup { id: string; kind: string; trigger: string; startedAt: string; finishedAt: string | null; status: string; filePath: string | null; size: string | null; checksum: string | null; verifiedAt: string | null; verifyResult: string | null; error: string | null }
export function BackupsAdmin() {
  const { pick, lang } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();
  const res = useQuery({ queryKey: ['backups'], queryFn: () => api.get<{ items: Backup[] }>('/system/backups') });
  const run = useMutation({ mutationFn: (kind: 'DATABASE' | 'FILES') => api.post('/system/backups', { kind }), onSuccess: () => { toast.ok(); qc.invalidateQueries({ queryKey: ['backups'] }); }, onError: (e) => { toast.error(e); qc.invalidateQueries({ queryKey: ['backups'] }); } });
  const mb = (s: string | null) => (s ? `${(Number(s) / 1048576).toFixed(2)} MB` : '—');
  return (
    <div className="grid gap-4">
      <Notice tone="warn">{pick('ไฟล์สำรองยังไม่ถือว่าใช้ได้จนกว่าจะทดสอบกู้คืนสำเร็จ — ดูขั้นตอนใน docs/BACKUP_RESTORE.md และรัน scripts/restore-test.sh เป็นประจำ เก็บสำเนาไว้นอกเครื่องเซิร์ฟเวอร์ด้วย', 'A backup is not considered valid until a restore has been tested — follow docs/BACKUP_RESTORE.md and run scripts/restore-test.sh regularly. Keep a copy off the server.')}</Notice>
      <Card title={pick('สำรองข้อมูลทันที', 'Back up now')} actions={<div className="flex gap-2">
        <Button size="sm" icon={<DatabaseBackup className="size-4" />} loading={run.isPending && run.variables === 'DATABASE'} onClick={() => run.mutate('DATABASE')}>{pick('ฐานข้อมูล', 'Database')}</Button>
        <Button size="sm" variant="secondary" loading={run.isPending && run.variables === 'FILES'} onClick={() => run.mutate('FILES')}>{pick('ไฟล์แนบ', 'Files')}</Button></div>}>
        {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : (
          <Table<Backup> dense rows={res.data!.items} rowKey={(b) => b.id} columns={[
            { key: 't', header: pick('เวลา', 'Time'), render: (b) => <span className="text-xs">{fmtDateTime(b.startedAt, lang)}</span> },
            { key: 'k', header: pick('ประเภท', 'Kind'), render: (b) => <span className="text-xs">{b.kind} · {b.trigger}</span> },
            { key: 's', header: pick('สถานะ', 'Status'), render: (b) => <Pill value={b.status === 'SUCCESS' ? 'DONE' : b.status} /> },
            { key: 'z', header: pick('ขนาด', 'Size'), align: 'right', render: (b) => <span className="tabular text-xs">{mb(b.size)}</span> },
            { key: 'f', header: pick('ไฟล์', 'File'), render: (b) => <span className="break-all font-mono text-xs text-ink-2">{b.filePath?.split('/').pop() ?? ''}{b.checksum ? ` · sha256 ${b.checksum.slice(0, 12)}…` : ''}</span> },
            { key: 'v', header: pick('ตรวจสอบ', 'Verified'), render: (b) => <span className="text-xs">{b.verifyResult ?? b.error ?? '—'}</span> },
          ]} />
        )}
      </Card>
    </div>
  );
}
