import { useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, Columns3, Package, Wrench } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { STATUS, useI18n } from '../lib/i18n';
import { AgingBadge, Badge, Button, ErrorBox, Field, Loading, Modal, PageHeader, Textarea, useToast } from '../components/ui';
import { DealerFilter } from '../components/filters';
import type { JobListItem } from './Jobs';

type KanbanJob = JobListItem & { tasks: { technicianId: string | null; status: string }[] };
interface Kanban { columns: string[]; items: KanbanJob[]; transitions: Record<string, string[]> }

/** Kanban: drag a card to a column (only allowed transitions accept the drop) or use the move buttons on touch devices. */
export default function Board() {
  const { t, L, pick } = useI18n();
  const { can, me } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [dealerId, setDealerId] = useState('');
  const [dragging, setDragging] = useState<KanbanJob | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [pending, setPending] = useState<{ job: KanbanJob; to: string } | null>(null);
  const [remarks, setRemarks] = useState('');
  const res = useQuery({ queryKey: ['kanban', dealerId], queryFn: () => api.get<Kanban>(`/jobs/kanban${qs({ dealerId })}`), refetchInterval: 60000 });
  const move = useMutation({
    mutationFn: ({ job, to, remarks }: { job: KanbanJob; to: string; remarks?: string }) => api.post(`/jobs/${job.id}/status`, { status: to, remarks: remarks || null }),
    onSuccess: () => { toast.ok(); setPending(null); setRemarks(''); qc.invalidateQueries({ queryKey: ['kanban'] }); qc.invalidateQueries({ queryKey: ['jobs'] }); },
    onError: (e) => { toast.error(e); qc.invalidateQueries({ queryKey: ['kanban'] }); },
  });
  const allowed = (j: KanbanJob, to: string) => to !== 'DELIVERED' && to !== 'CANCELLED' && (res.data?.transitions[j.status]?.includes(to) ?? false);
  const canMove = can('job.status');
  const multi = !!me?.isRegional && !me.activeDealerId;
  const dealerCode = (id: string) => me?.dealers.find((d) => d.id === id)?.code;

  const onDrop = (e: DragEvent, col: string) => {
    e.preventDefault(); setOver(null);
    if (dragging && dragging.status !== col && allowed(dragging, col)) setPending({ job: dragging, to: col });
    setDragging(null);
  };

  return (
    <div>
      <PageHeader title={t('navKanban')} icon={<Columns3 className="size-5" />}
        subtitle={pick('ลากการ์ดไปยังคอลัมน์ที่อนุญาต — อายุงานนับจากวันรับรถเสมอ ไม่รีเซ็ตเมื่อเปลี่ยนสถานะ', 'Drag a card to an allowed column — aging always counts from reception and never resets on status change')}
        actions={<DealerFilter value={dealerId} onChange={setDealerId} />} />
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : (
        <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6">
          <div className="flex min-w-max gap-3">
            {res.data!.columns.map((col) => {
              const items = res.data!.items.filter((j) => j.status === col);
              const droppable = !!dragging && dragging.status !== col && allowed(dragging, col);
              return (
                <section key={col} aria-label={L(STATUS, col)}
                  onDragOver={(e) => { if (droppable) { e.preventDefault(); setOver(col); } }} onDragLeave={() => setOver((o) => (o === col ? null : o))} onDrop={(e) => onDrop(e, col)}
                  className={`flex w-[280px] shrink-0 flex-col rounded-2xl border bg-ink/[0.025] transition dark:bg-white/[0.02] ${over === col ? 'border-brand ring-4 ring-brand/15' : droppable ? 'border-brand/40 border-dashed' : 'border-transparent'} ${dragging && !droppable && dragging.status !== col ? 'opacity-50' : ''}`}>
                  <header className="flex items-center justify-between px-3.5 pb-2 pt-3">
                    <h2 className="text-[13px] font-semibold text-ink-2">{L(STATUS, col)}</h2>
                    <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-bold tabular text-ink shadow-[0_1px_2px_rgb(11_19_36/0.06)]">{items.length}</span>
                  </header>
                  <div className="flex max-h-[calc(100vh-240px)] flex-col gap-2 overflow-y-auto px-2 pb-2">
                    {items.map((j) => (
                      <article key={j.id} draggable={canMove} onDragStart={() => setDragging(j)} onDragEnd={() => { setDragging(null); setOver(null); }}
                        className={`rounded-xl border bg-surface p-3 shadow-card transition hover:-translate-y-0.5 hover:shadow-lift ${j.vehicleDown ? 'border-crit/40' : 'border-line/70'} ${canMove ? 'cursor-grab active:cursor-grabbing' : ''}`}>
                        <button className="block w-full text-left" onClick={() => nav(`/jobs/${j.id}`)}>
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-brand">{j.jobNo}</p>
                            <AgingBadge days={j.agingDays} compact />
                          </div>
                          <p className="mt-0.5 text-sm font-medium">{j.vehicle.registration ?? j.vehicle.vin}</p>
                          <p className="truncate text-xs text-ink-2">{j.vehicle.modelNameSnapshot ?? '—'}</p>
                          <p className="truncate text-xs text-ink-3">{j.customer?.name ?? ''}</p>
                        </button>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {multi && <Badge tone="brand">{dealerCode(j.dealerId)}</Badge>}
                          {j.vehicleDown && <Badge tone="crit" icon={<AlertOctagon className="size-3" />}>{t('vehicleDown')}</Badge>}
                          {j.ros.length > 0 && <Badge icon={<Package className="size-3" />}>{j.ros.length} RO</Badge>}
                          {j.tasks.length > 0 && <Badge icon={<Wrench className="size-3" />}>{j.tasks.length}</Badge>}
                          {j.delays.length === 0 && j.agingDays >= 7 && <Badge tone="warn">{pick('ไม่ระบุเหตุล่าช้า', 'No delay reason')}</Badge>}
                        </div>
                        {canMove && (
                          <div className="mt-2 flex flex-wrap gap-1 border-t border-line pt-2 md:hidden">
                            {(res.data!.transitions[j.status] ?? []).filter((s) => s !== 'CANCELLED' && s !== 'DELIVERED').map((s) => (
                              <button key={s} onClick={() => setPending({ job: j, to: s })} className="rounded-md bg-brand/10 px-2 py-1 text-xs font-medium text-brand">→ {L(STATUS, s)}</button>
                            ))}
                          </div>
                        )}
                      </article>
                    ))}
                    {!items.length && <p className="px-1 py-6 text-center text-xs text-ink-3">{t('noData')}</p>}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
      <Modal open={!!pending} onClose={() => setPending(null)} title={t('changeStatus')}
        footer={<><Button variant="secondary" onClick={() => setPending(null)}>{t('cancel')}</Button>
          <Button loading={move.isPending} disabled={pending?.to === 'CANCELLED' && remarks.trim().length < 5} onClick={() => pending && move.mutate({ ...pending, remarks })}>{t('confirm')}</Button></>}>
        {pending && (
          <div className="space-y-3">
            <p className="text-sm"><span className="font-semibold">{pending.job.jobNo}</span>: {L(STATUS, pending.job.status)} → <span className="font-semibold">{L(STATUS, pending.to)}</span></p>
            {pending.to === 'DELIVERED' ? null : (
              <Field label={t('remarks')} required={pending.to === 'CANCELLED'}><Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
