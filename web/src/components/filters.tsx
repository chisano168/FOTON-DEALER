import { CalendarDays } from 'lucide-react';
import clsx from 'clsx';
import { useI18n } from '../lib/i18n';
import { useAuth } from '../lib/auth';
import { bkkToday } from '../lib/format';
import { Input, Select } from './ui';

export interface Period { from: string; to: string; preset: string }
export const todayPeriod = (): Period => ({ from: bkkToday(), to: bkkToday(), preset: 'today' });

export function presetPeriod(p: string): Period {
  const today = bkkToday();
  switch (p) {
    case 'yesterday': return { from: bkkToday(-1), to: bkkToday(-1), preset: p };
    case '7d': return { from: bkkToday(-6), to: today, preset: p };
    case '30d': return { from: bkkToday(-29), to: today, preset: p };
    case 'mtd': return { from: `${today.slice(0, 8)}01`, to: today, preset: p };
    default: return { from: today, to: today, preset: 'today' };
  }
}

/** Period presets + custom range. Single row above the charts. */
export function PeriodFilter({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const { t } = useI18n();
  const presets: [string, string][] = [['today', t('today')], ['yesterday', t('yesterday')], ['7d', t('last7')], ['30d', t('last30')], ['mtd', t('thisMonth')]];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex flex-wrap rounded-lg border border-line bg-surface-2 p-0.5">
        {presets.map(([k, l]) => (
          <button key={k} onClick={() => onChange(presetPeriod(k))}
            className={clsx('rounded-md px-2.5 py-1.5 text-xs font-semibold transition sm:text-sm', value.preset === k ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}>{l}</button>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <CalendarDays className="size-4 text-ink-3" />
        <Input type="date" className="h-9 w-[140px]" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ from: e.target.value, to: value.to < e.target.value ? e.target.value : value.to, preset: 'custom' })} aria-label={t('from')} />
        <span className="text-ink-3">–</span>
        <Input type="date" className="h-9 w-[140px]" value={value.to} min={value.from} max={bkkToday()} onChange={(e) => e.target.value && onChange({ from: value.from, to: e.target.value, preset: 'custom' })} aria-label={t('to')} />
      </div>
    </div>
  );
}

/** Dealer filter (regional users). Server re-validates every id. */
export function DealerFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { me } = useAuth();
  const { t, pick } = useI18n();
  if (!me?.isRegional || me.activeDealerId || me.dealers.length < 2) return null;
  return (
    <Select className="h-9 w-auto min-w-[180px]" value={value} onChange={(e) => onChange(e.target.value)} aria-label={t('dealer')}>
      <option value="">{t('allDealers')}</option>
      {me.dealers.map((d) => <option key={d.id} value={d.id}>{d.code} · {pick(d.name, d.nameEn)}</option>)}
    </Select>
  );
}
