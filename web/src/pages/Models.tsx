import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAuth } from '../lib/auth';
import { COMPLAINT_CATS, LABELS, useI18n } from '../lib/i18n';
import { bkkToday } from '../lib/format';
import { Badge, Card, Empty, ErrorBox, Loading, Notice, PageHeader, Pill, Select, Table } from '../components/ui';
import { RankedBars } from '../components/charts';
import { DealerFilter, PeriodFilter, type Period } from '../components/filters';

interface ModelRow {
  key: string; modelId: string | null; name: string; sourceType: string; category: string | null; internalCategory: string | null; totalJobs: number; vehicles: number; newJobs: number; completed: number; active: number;
  over7: number; over14: number; over30: number; repeat: number; repeatConfirmed: number; warranty: number; partsWaiting: number; avgTurnaroundDays: number | null; avgPartsLeadTimeDays: number | null;
  topComplaints: { key: string; count: number }[]; topComponents: { key: string; count: number }[]; rootCauses: { key: string; count: number }[];
}

/** Vehicle Model Intelligence — aggregated strictly by standardized model ID; custom/unverified entries stay separate. */
export default function Models() {
  const { t, L, pick } = useI18n();
  const { can } = useAuth();
  const [period, setPeriod] = useState<Period>({ from: bkkToday(-89), to: bkkToday(), preset: 'custom' });
  const [dealerId, setDealerId] = useState('');
  const [powertrain, setPowertrain] = useState('');
  const [category, setCategory] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const res = useQuery({
    queryKey: ['model-intel', period.from, period.to, dealerId, powertrain],
    queryFn: () => api.get<{ items: ModelRow[]; categories: string[]; unmappedCustom: number }>(`/analytics/models${qs({ from: period.from, to: period.to, dealerId, powertrain })}`),
  });
  const items = (res.data?.items ?? []).filter((r) => !category || r.category === category || r.internalCategory === category);
  const selected = items.find((r) => r.key === sel) ?? null;
  return (
    <div>
      <PageHeader title={t('navModels')} icon={<BarChart3 className="size-5" />}
        subtitle={pick('รวมข้อมูลตามรหัสรุ่นมาตรฐานเท่านั้น — รุ่นที่ยังไม่ยืนยัน (CUSTOM) แยกไว้ต่างหาก ไม่รวมด้วยการเทียบชื่อ', 'Aggregated by standardized model ID only — unverified (CUSTOM) entries are kept separate and never merged by name')} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PeriodFilter value={period} onChange={setPeriod} />
        <DealerFilter value={dealerId} onChange={setDealerId} />
        <Select className="h-9 w-auto" value={powertrain} onChange={(e) => setPowertrain(e.target.value)}>
          <option value="">{t('powertrain')}: {t('all')}</option>
          {['ICE', 'EV', 'HYBRID'].map((p) => <option key={p} value={p}>{L(LABELS, p)}</option>)}
        </Select>
        {!!res.data?.categories.length && (
          <Select className="h-9 w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{pick('ทุกหมวด', 'All categories')}</option>
            {res.data.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
      </div>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : (
        <div className="grid gap-4">
          {res.data!.unmappedCustom > 0 && (
            <Notice tone="warn">
              {pick(`${res.data!.unmappedCustom} งานใช้รุ่นที่ยังไม่ได้รับการยืนยัน (CUSTOM / UNVERIFIED MODEL) — ข้อมูลรุ่นจะแม่นยำขึ้นเมื่อผู้ตรวจสอบจับคู่กับรุ่นมาตรฐาน`, `${res.data!.unmappedCustom} jobs use unverified models (CUSTOM / UNVERIFIED MODEL) — model analytics improve once reviewers map them to standardized models.`)}
              {can('model.review') && <> <Link className="font-semibold underline" to="/model-review">{t('navModelReview')} →</Link></>}
            </Notice>
          )}
          {!items.length ? <Card><Empty title={t('noData')} /></Card> : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title={pick('จำนวนงานตามรุ่น', 'Jobs by model')} subtitle={pick('คลิกเพื่อดูรายละเอียด', 'Click for detail')}>
                  <RankedBars data={items.slice(0, 12).map((r) => ({ key: r.key, label: r.name, value: r.totalJobs, color: r.sourceType === 'CUSTOM' ? 'var(--color-ink-3)' : undefined }))} unit={t('jobs')} onSelect={(d) => setSel(d.key)} />
                </Card>
                <Card title={pick('รถที่อยู่ในศูนย์เกิน 7 วัน ตามรุ่น', 'Vehicles in workshop over 7 days, by model')}>
                  <RankedBars data={items.filter((r) => r.over7 > 0).sort((a, b) => b.over7 - a.over7).slice(0, 12).map((r) => ({ key: r.key, label: r.name, value: r.over7, color: r.sourceType === 'CUSTOM' ? 'var(--color-ink-3)' : undefined }))} unit={t('vehicles')} onSelect={(d) => setSel(d.key)} />
                </Card>
              </div>
              {selected && (
                <Card title={selected.name} subtitle={<span className="flex gap-1"><Pill value={selected.sourceType} />{selected.category && <Badge>{selected.category}</Badge>}</span>}>
                  <div className="grid gap-4 md:grid-cols-3">
                    {([[pick('อาการที่พบบ่อย', 'Top complaints'), selected.topComplaints, true], [pick('ชิ้นส่วนที่เสียบ่อย', 'Top failed components'), selected.topComponents, false], [pick('สาเหตุที่พบบ่อย', 'Top root causes'), selected.rootCauses, false]] as const).map(([title, list, cat]) => (
                      <div key={title}>
                        <p className="mb-2 text-sm font-semibold">{title}</p>
                        {!list.length ? <p className="text-sm text-ink-3">{t('insufficient')}</p> : (
                          <ol className="space-y-1 text-sm">{list.map((x) => <li key={x.key} className="flex justify-between gap-2"><span className="truncate">{cat ? L(COMPLAINT_CATS, x.key) : x.key}</span><span className="tabular text-ink-2">{x.count}</span></li>)}</ol>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
              <Card pad={false}>
                <Table<ModelRow> rows={items} rowKey={(r) => r.key} onRowClick={(r) => setSel(r.key)} dense columns={[
                  { key: 'n', header: t('model'), render: (r) => <div className="max-w-[240px]"><p className="truncate font-medium">{r.name}</p><Pill value={r.sourceType} /></div> },
                  { key: 'j', header: t('jobs'), align: 'right', render: (r) => <span className="tabular">{r.totalJobs}</span> },
                  { key: 'v', header: t('vehicles'), align: 'right', render: (r) => <span className="tabular">{r.vehicles}</span> },
                  { key: 'a', header: pick('ในศูนย์', 'Active'), align: 'right', render: (r) => <span className="tabular">{r.active}</span> },
                  { key: 'o7', header: '>7', align: 'right', render: (r) => <span className="tabular">{r.over7}</span> },
                  { key: 'o30', header: '>30', align: 'right', render: (r) => <span className="tabular">{r.over30}</span> },
                  { key: 'tat', header: pick('ซ่อมเฉลี่ย (วัน)', 'Avg TAT (d)'), align: 'right', render: (r) => <span className="tabular">{r.avgTurnaroundDays ?? '—'}</span> },
                  { key: 'p', header: pick('รออะไหล่', 'Parts wait'), align: 'right', render: (r) => <span className="tabular">{r.partsWaiting}</span> },
                  { key: 'lt', header: pick('รออะไหล่เฉลี่ย (วัน)', 'Parts LT (d)'), align: 'right', render: (r) => <span className="tabular">{r.avgPartsLeadTimeDays ?? '—'}</span> },
                  { key: 'r', header: pick('ซ่อมซ้ำ', 'Repeat'), align: 'right', render: (r) => <span className="tabular">{r.repeat}{r.repeatConfirmed ? ` (${r.repeatConfirmed}✓)` : ''}</span> },
                  { key: 'w', header: pick('เคลม', 'Warranty'), align: 'right', render: (r) => <span className="tabular">{r.warranty}</span> },
                ]} />
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}
