import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, FileText, Info, Printer } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { fmtDateTime } from '../lib/format';
import { Button, Card, ErrorBox, Loading, PageHeader } from '../components/ui';
import { DealerFilter, PeriodFilter, todayPeriod } from '../components/filters';
import { GenerateReportButton } from './Reports';

interface BriefingItem { text: string; refs: string[]; severity: 'info' | 'warning' | 'critical' }
interface Briefing { period: { from: string; to: string; asOf: string; isCurrent: boolean }; sections: { key: string; title: string; items: BriefingItem[] }[]; notes: string[] }

const SEV = {
  critical: { icon: AlertOctagon, cls: 'text-crit' },
  warning: { icon: AlertTriangle, cls: 'text-warn' },
  info: { icon: Info, cls: 'text-[var(--series-1)]' },
} as const;

/** Rule-based management briefing. Every statement is generated from records and lists the job numbers it came from. */
export default function BriefingPage() {
  const { t, lang, pick } = useI18n();
  const [period, setPeriod] = useState(todayPeriod);
  const [dealerId, setDealerId] = useState('');
  const res = useQuery({
    queryKey: ['briefing', period.from, period.to, dealerId, lang],
    queryFn: () => api.get<Briefing>(`/analytics/briefing${qs({ from: period.from, to: period.to, dealerId, lang })}`),
  });
  return (
    <div>
      <PageHeader title={t('navBriefing')} icon={<FileText className="size-5" />}
        subtitle={pick('สรุปอัตโนมัติจากกฎที่ตรวจสอบได้ — ทุกข้อความอ้างอิงเลขที่งานต้นทาง ไม่ใช้ AI แบบเสียเงิน', 'Rule-based summary — every statement references its source jobs. No paid AI service.')}
        actions={<div className="no-print flex gap-2"><Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => window.print()}>{pick('พิมพ์', 'Print')}</Button><GenerateReportButton /></div>} />
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <PeriodFilter value={period} onChange={setPeriod} />
        <DealerFilter value={dealerId} onChange={setDealerId} />
      </div>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} onRetry={() => res.refetch()} /> : (
        <>
          <p className="mb-3 text-sm text-ink-2">
            {t('asOf')} {fmtDateTime(res.data!.period.asOf, lang)} · {res.data!.period.from === res.data!.period.to ? res.data!.period.from : `${res.data!.period.from} – ${res.data!.period.to}`}
            {!res.data!.period.isCurrent && <> · {pick('ข้อมูลย้อนหลัง ณ สิ้นวัน', 'historical, as of end of day')}</>}
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            {res.data!.sections.map((s) => (
              <Card key={s.key} title={s.title} className={s.key === 'executive' ? 'lg:col-span-2' : ''}>
                {!s.items.length ? <p className="text-sm text-ink-3">{t('insufficient')}</p> : (
                  <ul className="space-y-3">
                    {s.items.map((it, i) => {
                      const S = SEV[it.severity] ?? SEV.info;
                      return (
                        <li key={i} className="flex gap-2.5">
                          <S.icon className={`mt-0.5 size-4 shrink-0 ${S.cls}`} aria-label={it.severity} />
                          <div className="min-w-0">
                            <p className="text-sm leading-relaxed">{it.text}</p>
                            {it.refs.length > 0 && (
                              <p className="mt-1 flex flex-wrap gap-1 text-xs">
                                <span className="text-ink-3">{t('evidence')}:</span>
                                {it.refs.slice(0, 12).map((r) => <Link key={r} to={`/jobs?q=${encodeURIComponent(r)}&open=0`} className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-brand hover:underline">{r}</Link>)}
                                {it.refs.length > 12 && <span className="text-ink-3">+{it.refs.length - 12}</span>}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
            ))}
          </div>
          {res.data!.notes.length > 0 && <ul className="mt-4 list-disc pl-5 text-xs text-ink-3">{res.data!.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </>
      )}
    </div>
  );
}
