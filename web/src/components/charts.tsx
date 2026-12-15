/**
 * Chart primitives (Recharts) following the validated default palette:
 * one series = slot 1, thin rounded bars, hairline grid, hover tooltip, no dual axes.
 * Status meaning is never carried by colour alone — aging bars carry labels.
 */
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis, LabelList } from 'recharts';
import { useState, type ReactNode } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import { useI18n } from '../lib/i18n';

export interface BarDatum { key: string; label: string; value: number; color?: string; hint?: string }

function Tip({ active, payload }: { active?: boolean; payload?: { payload: BarDatum }[] }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="font-semibold text-ink">{d.label}</p>
      <p className="tabular text-ink-2">{d.value.toLocaleString()}{d.hint ? ` · ${d.hint}` : ''}</p>
    </div>
  );
}

/** Ranked horizontal bars — magnitude comparison across nominal categories. */
export function RankedBars({ data, onSelect, height, unit, empty }: { data: BarDatum[]; onSelect?: (d: BarDatum) => void; height?: number; unit?: string; empty?: ReactNode }) {
  const { t, pick } = useI18n();
  const [table, setTable] = useState(false);
  if (!data.length || data.every((d) => d.value === 0)) return <div className="py-8 text-center text-sm text-ink-2">{empty ?? t('noData')}</div>;
  const h = height ?? Math.max(120, data.length * 34 + 24);
  return (
    <div>
      <div className="mb-1 flex justify-end">
        <button onClick={() => setTable((x) => !x)} className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="toggle table view">
          {table ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}{table ? pick('กราฟ', 'Chart') : pick('ตาราง', 'Table')}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <tbody>{data.map((d) => <tr key={d.key} className="border-b border-line/60 last:border-0"><td className="py-1.5 text-ink">{d.label}</td><td className="py-1.5 text-right font-semibold tabular text-ink">{d.value.toLocaleString()}{unit ? ` ${unit}` : ''}</td></tr>)}</tbody>
        </table>
      ) : (
        <ResponsiveContainer width="100%" height={h}>
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 40, bottom: 0, left: 0 }} barCategoryGap={8}>
            <CartesianGrid horizontal={false} stroke="var(--chart-grid)" />
            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--ink-2)' }} axisLine={{ stroke: 'var(--chart-axis)' }} tickLine={false} />
            <YAxis type="category" dataKey="label" width={150} tick={{ fontSize: 12, fill: 'var(--ink)' }} axisLine={false} tickLine={false} interval={0} />
            <Tooltip content={<Tip />} cursor={{ fill: 'var(--surface-2)' }} />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={20} onClick={(d) => onSelect?.(d as unknown as BarDatum)} className={onSelect ? 'cursor-pointer' : undefined}>
              {data.map((d) => <Cell key={d.key} fill={d.color ?? 'var(--series-1)'} />)}
              <LabelList dataKey="value" position="right" style={{ fontSize: 11, fill: 'var(--ink-2)', fontWeight: 600 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

/** Vertical columns for ordered categories (e.g. aging bands). */
export function Columns({ data, onSelect, height = 220 }: { data: BarDatum[]; onSelect?: (d: BarDatum) => void; height?: number }) {
  const { t } = useI18n();
  if (!data.length) return <div className="py-8 text-center text-sm text-ink-2">{t('noData')}</div>;
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: -18 }} barCategoryGap="22%">
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--ink)' }} axisLine={{ stroke: 'var(--chart-axis)' }} tickLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--ink-2)' }} axisLine={false} tickLine={false} />
        <Tooltip content={<Tip />} cursor={{ fill: 'var(--surface-2)' }} />
        <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={56} onClick={(d) => onSelect?.(d as unknown as BarDatum)} className={onSelect ? 'cursor-pointer' : undefined}>
          {data.map((d) => <Cell key={d.key} fill={d.color ?? 'var(--series-1)'} />)}
          <LabelList dataKey="value" position="top" style={{ fontSize: 12, fill: 'var(--ink)', fontWeight: 700 }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Aging bands as an ordinal blue ramp (validated ordinal steps 250 → 650). */
export const AGING_RAMP = ['#84b9f3', '#519ced', '#257de0', '#1b64be', '#0f4a96'];
