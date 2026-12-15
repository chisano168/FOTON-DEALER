import { useState } from 'react';
import { Clock3 } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { Card, ErrorBox, Loading, PageHeader, Table, Empty } from '../components/ui';
import { RankedBars } from '../components/charts';
import { DealerFilter, PeriodFilter, todayPeriod } from '../components/filters';
import { WipTable, useSnapshot } from './CommandCenter';

/** Delay root cause analysis: categories recorded on open jobs, by dealer, plus jobs still missing a reason. */
export default function Delays() {
  const { t, pick } = useI18n();
  const { me } = useAuth();
  const [period, setPeriod] = useState(todayPeriod);
  const [dealerId, setDealerId] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const snap = useSnapshot(period, dealerId);
  const multi = !!me?.isRegional && !me.activeDealerId;
  const rc = snap.data?.delayRootCause ?? [];
  const dealerCodes = [...new Set(rc.flatMap((r) => Object.keys(r.byDealer)))].sort();
  const catRows = cat ? (snap.data?.wip ?? []).filter((r) => r.delayCategories.includes(cat)) : [];

  return (
    <div>
      <PageHeader title={t('navDelays')} icon={<Clock3 className="size-5" />}
        subtitle={pick('สาเหตุความล่าช้าของรถที่ยังอยู่ในศูนย์ ณ สิ้นช่วงเวลาที่เลือก', 'Delay causes of vehicles still in the workshop at the end of the selected period')} />
      <div className="mb-4 flex flex-wrap items-center gap-2"><PeriodFilter value={period} onChange={setPeriod} /><DealerFilter value={dealerId} onChange={setDealerId} /></div>
      {snap.isLoading ? <Loading /> : snap.error ? <ErrorBox error={snap.error} /> : (
        <div className="grid gap-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={pick('สาเหตุความล่าช้า', 'Delay root causes')} subtitle={pick('คลิกแท่งเพื่อดูรายการรถ', 'Click a bar to list vehicles')}>
              <RankedBars data={rc.map((r) => ({ key: r.code, label: pick(r.nameTh, r.nameEn), value: r.count }))} unit={t('vehicles')} onSelect={(d) => setCat(d.key)}
                empty={<Empty title={pick('ไม่มีความล่าช้าที่บันทึกไว้', 'No recorded delays')} />} />
            </Card>
            <Card pad={false} title={pick('แยกตามศูนย์บริการ', 'By dealer')}>
              <Table rows={rc} rowKey={(r) => r.code} dense columns={[
                { key: 'c', header: pick('สาเหตุ', 'Cause'), render: (r) => <span className="text-sm">{pick(r.nameTh, r.nameEn)}</span> },
                ...dealerCodes.map((d) => ({ key: d, header: d, align: 'right' as const, render: (r: typeof rc[number]) => <span className="tabular">{r.byDealer[d] ?? 0}</span> })),
                { key: 't', header: t('total'), align: 'right', render: (r) => <span className="font-semibold tabular">{r.count}</span> },
              ]} />
            </Card>
          </div>
          {cat && (
            <Card pad={false} title={`${pick('รถที่ล่าช้าเพราะ', 'Vehicles delayed by')}: ${pick(rc.find((r) => r.code === cat)?.nameTh ?? cat, rc.find((r) => r.code === cat)?.nameEn ?? cat)}`}>
              <WipTable rows={catRows} showDealer={multi} />
            </Card>
          )}
          <Card pad={false} title={pick('งานล่าช้าที่ยังไม่ระบุสาเหตุ', 'Delayed jobs without a recorded reason')} subtitle={pick('ต้องบันทึกสาเหตุ ผู้รับผิดชอบ และขั้นตอนถัดไป', 'Record cause, owner and next action')}>
            <WipTable rows={snap.data!.delayedWithoutReason} showDealer={multi} />
          </Card>
        </div>
      )}
    </div>
  );
}
