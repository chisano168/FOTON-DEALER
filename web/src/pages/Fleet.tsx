import { useQuery } from '@tanstack/react-query';
import { Truck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { LABELS, useI18n } from '../lib/i18n';
import { num } from '../lib/format';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, Table } from '../components/ui';
import { RankedBars } from '../components/charts';

interface FleetRow { id: string; dealerId: string; name: string; type: string; importance: string; totalVehicles: number; models: Record<string, number>; locations: string[]; totalJobs: number; inWorkshop: number; critical: number; repeatRepairs: number; underWarranty: number; downtimeDays: number }

/** Fleet / corporate / government customers: workshop exposure and accumulated downtime from job records. */
export default function Fleet() {
  const { t, L, pick } = useI18n();
  const { me } = useAuth();
  const res = useQuery({ queryKey: ['fleet'], queryFn: () => api.get<{ items: FleetRow[] }>('/master/fleet-overview') });
  const code = (id: string) => me?.dealers.find((d) => d.id === id)?.code;
  return (
    <div>
      <PageHeader title={t('navFleet')} icon={<Truck className="size-5" />}
        subtitle={pick('ลูกค้ากองรถ องค์กร และหน่วยงานรัฐ — เวลาหยุดใช้งานคำนวณจากวันรับรถถึงวันปิดงาน', 'Fleet, corporate and government customers — downtime is reception-to-closure from job records')} />
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !res.data!.items.length ? <Card><Empty title={pick('ยังไม่มีลูกค้ากองรถ', 'No fleet customers yet')} /></Card> : (
        <div className="grid gap-4">
          <Card title={pick('เวลาหยุดใช้งานสะสม (วัน)', 'Accumulated downtime (days)')}>
            <RankedBars data={res.data!.items.slice(0, 10).map((r) => ({ key: r.id, label: r.name, value: r.downtimeDays }))} unit={t('days')} />
          </Card>
          <Card pad={false}>
            <Table<FleetRow> rows={res.data!.items} rowKey={(r) => r.id} columns={[
              { key: 'n', header: t('customer'), render: (r) => <div><p className="font-medium">{r.name}</p><div className="flex gap-1"><Badge>{L(LABELS, r.type)}</Badge>{me?.isRegional && <Badge tone="brand">{code(r.dealerId)}</Badge>}</div></div> },
              { key: 'v', header: t('vehicles'), align: 'right', render: (r) => <span className="tabular">{r.totalVehicles}</span> },
              { key: 'm', header: t('model'), render: (r) => <span className="text-xs text-ink-2">{Object.entries(r.models).map(([k, v]) => `${k} ×${v}`).join(', ') || '—'}</span> },
              { key: 'w', header: pick('อยู่ในศูนย์', 'In workshop'), align: 'right', render: (r) => <span className="tabular">{r.inWorkshop}</span> },
              { key: 'c', header: pick('วิกฤต/จอดเสีย', 'Critical/down'), align: 'right', render: (r) => r.critical ? <Badge tone="crit">{r.critical}</Badge> : <span className="tabular text-ink-3">0</span> },
              { key: 'j', header: pick('งานทั้งหมด', 'Total jobs'), align: 'right', render: (r) => <span className="tabular">{r.totalJobs}</span> },
              { key: 'r', header: pick('ซ่อมซ้ำ', 'Repeat'), align: 'right', render: (r) => <span className="tabular">{r.repeatRepairs}</span> },
              { key: 'u', header: pick('ในประกัน', 'Under warranty'), align: 'right', render: (r) => <span className="tabular">{r.underWarranty}</span> },
              { key: 'd', header: pick('หยุดใช้งาน (วัน)', 'Downtime (days)'), align: 'right', render: (r) => <span className="font-semibold tabular">{num(r.downtimeDays, 1)}</span> },
            ]} />
          </Card>
        </div>
      )}
    </div>
  );
}
