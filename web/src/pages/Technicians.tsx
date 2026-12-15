import { useState } from 'react';
import { HardHat } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Table } from '../components/ui';
import { RankedBars } from '../components/charts';
import { DealerFilter, PeriodFilter, todayPeriod } from '../components/filters';
import { useSnapshot } from './CommandCenter';

/** Technician workload from recorded repair tasks (no estimates are invented). */
export default function Technicians() {
  const { t, pick } = useI18n();
  const { me } = useAuth();
  const [period, setPeriod] = useState(todayPeriod);
  const [dealerId, setDealerId] = useState('');
  const snap = useSnapshot(period, dealerId);
  const rows = [...(snap.data?.technicians ?? [])].sort((a, b) => b.activeTasks + b.pendingTasks - (a.activeTasks + a.pendingTasks));
  const multi = !!me?.isRegional && !me.activeDealerId;
  return (
    <div>
      <PageHeader title={t('navTechnicians')} icon={<HardHat className="size-5" />}
        subtitle={pick('คำนวณจากงานซ่อมที่มอบหมายในระบบ', 'Calculated from repair tasks assigned in the system')} />
      <div className="mb-4 flex flex-wrap items-center gap-2"><PeriodFilter value={period} onChange={setPeriod} /><DealerFilter value={dealerId} onChange={setDealerId} /></div>
      {snap.isLoading ? <Loading /> : snap.error ? <ErrorBox error={snap.error} /> : !rows.length ? <Card><Empty title={pick('ยังไม่มีข้อมูลช่าง', 'No technician data yet')} /></Card> : (
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-2" title={pick('งานที่กำลังทำ + รอทำ', 'Active + pending tasks')}>
            <RankedBars data={rows.slice(0, 12).map((r) => ({ key: r.id, label: multi ? `${r.name} · ${r.dealerCode}` : r.name, value: r.activeTasks + r.pendingTasks }))} unit={pick('งาน', 'tasks')} />
          </Card>
          <Card className="lg:col-span-3" pad={false} title={pick('รายละเอียด', 'Detail')}>
            <Table rows={rows} rowKey={(r) => r.id} columns={[
              { key: 'n', header: t('technician'), render: (r) => <div><p className="font-medium">{r.name}</p>{multi && <Badge>{r.dealerCode}</Badge>}</div> },
              { key: 'j', header: pick('รถที่ดูแล', 'Vehicles'), align: 'right', render: (r) => <span className="tabular">{r.activeJobs}</span> },
              { key: 'a', header: pick('กำลังทำ', 'In progress'), align: 'right', render: (r) => <span className="tabular">{r.activeTasks}</span> },
              { key: 'p', header: pick('รอทำ', 'Pending'), align: 'right', render: (r) => <span className="tabular">{r.pendingTasks}</span> },
              { key: 'c', header: pick('เสร็จในช่วง', 'Completed'), align: 'right', render: (r) => <span className="tabular">{r.completedTasks}</span> },
              { key: 'r', header: pick('งานแก้ซ้ำ', 'Rework'), align: 'right', render: (r) => r.rework ? <Badge tone="warn">{r.rework}</Badge> : <span className="tabular text-ink-3">0</span> },
            ]} />
          </Card>
        </div>
      )}
    </div>
  );
}
