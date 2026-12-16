import { useMemo, useState } from 'react';
import { Download, Hourglass } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { BAND_LABEL, type Band } from '../lib/format';
import { Button, Card, ErrorBox, Loading, PageHeader, Segmented } from '../components/ui';
import { RankedBars, AGING_RAMP } from '../components/charts';
import { DealerFilter, todayPeriod } from '../components/filters';
import { useAuth } from '../lib/auth';
import { WipTable, downloadCsv, useSnapshot } from './CommandCenter';

const BANDS: Band[] = ['NORMAL', 'MONITOR', 'WARNING', 'ESCALATION', 'CRITICAL'];

/** Vehicle aging — always counted from the original reception date. */
export default function Aging() {
  const { t, lang, pick } = useI18n();
  const { me } = useAuth();
  const [dealerId, setDealerId] = useState('');
  const [band, setBand] = useState<'ALL' | Band>('ALL');
  const [period] = useState(todayPeriod);
  const snap = useSnapshot(period, dealerId);
  const th = snap.data?.thresholds;
  const ranges = th ? {
    NORMAL: `0–${th.monitor - 1}`, MONITOR: `${th.monitor}–${th.warning - 1}`, WARNING: `${th.warning}–${th.escalation - 1}`,
    ESCALATION: `${th.escalation}–${th.critical - 1}`, CRITICAL: `${th.critical}+`,
  } : null;
  const data = useMemo(() => BANDS.map((b, i) => ({
    key: b, label: `${BAND_LABEL[b][lang === 'th' ? 0 : 1]} (${ranges?.[b] ?? ''} ${t('days')})`,
    value: snap.data?.wip.filter((r) => r.band === b).length ?? 0, color: AGING_RAMP[i],
  })), [snap.data, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = (snap.data?.wip ?? []).filter((r) => band === 'ALL' || r.band === band).sort((a, b) => b.agingDays - a.agingDays);
  const multi = !!me?.isRegional && !me.activeDealerId;

  return (
    <div>
      <PageHeader title={t('navAging')} icon={<Hourglass className="size-5" />}
        subtitle={pick('นับจากวันรับรถครั้งแรก ไม่รีเซ็ตเมื่อเปลี่ยนสถานะหรือย้ายศูนย์', 'Counted from the original reception date — never reset by status changes or transfers')}
        actions={<DealerFilter value={dealerId} onChange={setDealerId} />} />
      {snap.isLoading ? <Loading /> : snap.error ? <ErrorBox error={snap.error} /> : (
        <div className="grid gap-4">
          <Card title={pick('การกระจายอายุงานรถในศูนย์', 'Aging distribution of vehicles in workshop')} subtitle={`${snap.data!.wip.length} ${t('vehicles')}`}>
            <RankedBars data={data} unit={t('vehicles')} onSelect={(d) => setBand(d.key as Band)} />
          </Card>
          <Card pad={false} title={pick('รายการรถ', 'Vehicles')} actions={
            <div className="flex flex-wrap items-center gap-2">
              <Segmented value={band} onChange={setBand} options={[{ key: 'ALL' as const, label: t('all') }, ...BANDS.map((b) => ({ key: b, label: BAND_LABEL[b][lang === 'th' ? 0 : 1] }))]} />
              <Button size="sm" variant="secondary" icon={<Download className="size-4" />} onClick={() => downloadCsv(`aging_${band}`, rows, lang)}>CSV</Button>
            </div>}>
            <WipTable rows={rows} showDealer={multi} />
          </Card>
        </div>
      )}
    </div>
  );
}
