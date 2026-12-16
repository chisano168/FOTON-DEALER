import { useState } from 'react';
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

/** Period presets + custom range. Single row above the charts; dates appear only for a custom range. */
export function PeriodFilter({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const { t, lang } = useI18n();
  const [custom, setCustom] = useState(value.preset === 'custom');
  const presets: [string, string][] = [['today', t('today')], ['yesterday', t('yesterday')], ['7d', t('last7')], ['30d', t('last30')], ['mtd', t('thisMonth')]];
  const seg = 'rounded-lg px-3 py-1.5 text-[13px] font-semibold transition';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex flex-wrap rounded-xl border border-line/70 bg-surface/80 p-1 shadow-[0_1px_2px_rgb(11_19_36/0.04)] backdrop-blur">
        {presets.map(([k, l]) => (
          <button key={k} onClick={() => { setCustom(false); onChange(presetPeriod(k)); }}
            className={clsx(seg, value.preset === k && !custom ? 'bg-midnight text-white shadow-lift dark:bg-brand' : 'text-ink-2 hover:text-ink')}>{l}</button>
        ))}
        <button onClick={() => setCustom(true)} className={clsx(seg, 'flex items-center gap-1.5', custom ? 'bg-midnight text-white shadow-lift dark:bg-brand' : 'text-ink-2 hover:text-ink')}>
          <CalendarDays className="size-3.5" />{lang === 'th' ? 'กำหนดเอง' : 'Custom'}
        </button>
      </div>
      {custom && (
        <div className="flex items-center gap-1.5 animate-fade">
          <Input type="date" className="h-9 w-[150px]" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ from: e.target.value, to: value.to < e.target.value ? e.target.value : value.to, preset: 'custom' })} aria-label={t('from')} />
          <span className="text-ink-3">–</span>
          <Input type="date" className="h-9 w-[150px]" value={value.to} min={value.from} max={bkkToday()} onChange={(e) => e.target.value && onChange({ from: value.from, to: e.target.value, preset: 'custom' })} aria-label={t('to')} />
        </div>
      )}
    </div>
  );
}

/** Dealer filter (regional users). Server re-validates every id. */
export function DealerFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { me } = useAuth();
  const { t, pick } = useI18n();
  if (!me?.isRegional || me.activeDealerId || me.dealers.length < 2) return null;
  return (
    <Select className="h-9 w-auto min-w-[180px] max-w-[260px]" value={value} onChange={(e) => onChange(e.target.value)} aria-label={t('dealer')}>
      <option value="">{t('allDealers')}</option>
      {me.dealers.map((d) => <option key={d.id} value={d.id}>{d.code} · {pick(d.name, d.nameEn)}</option>)}
    </Select>
  );
}
