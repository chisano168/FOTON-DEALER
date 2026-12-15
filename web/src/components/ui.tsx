import { createContext, forwardRef, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Loader2, X, XCircle, Inbox, AlertOctagon } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useI18n, STATUS, LABELS } from '../lib/i18n';
import { BAND_LABEL, bandOf, type Band, type Thresholds } from '../lib/format';

/* ───────── Buttons ───────── */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-brand-ink hover:brightness-110 shadow-sm',
  secondary: 'bg-surface text-ink border border-line hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-surface-2 hover:text-ink',
  danger: 'bg-crit text-white hover:brightness-110',
  subtle: 'bg-brand/10 text-brand hover:bg-brand/15',
};
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode }>(
  ({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-all duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none select-none whitespace-nowrap',
        size === 'sm' && 'h-8 px-3 text-sm', size === 'md' && 'h-10 px-4 text-sm', size === 'lg' && 'h-12 px-6 text-base',
        VARIANTS[variant], className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  ),
);

/* ───────── Cards / layout ───────── */
export function Card({ className, children, title, actions, subtitle, pad = true }: { className?: string; children?: ReactNode; title?: ReactNode; actions?: ReactNode; subtitle?: ReactNode; pad?: boolean }) {
  return (
    <section className={clsx('rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)] animate-fade-up', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] font-semibold text-ink">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-ink-2">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={clsx(pad && 'p-4')}>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions, icon }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3 animate-fade">
      <div className="flex min-w-0 items-center gap-3">
        {icon && <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">{icon}</div>}
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-ink-2">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
    </div>
  );
}

/* ───────── Form fields ───────── */
export function Field({ label, hint, error, required, children, className }: { label?: ReactNode; hint?: ReactNode; error?: string; required?: boolean; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      {label && <span className="mb-1 block text-sm font-medium text-ink">{label}{required && <span className="ml-0.5 text-crit">*</span>}</span>}
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-ink-2">{hint}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-crit">{error}</span>}
    </label>
  );
}
const inputBase = 'rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-ink-3 transition focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand/15 disabled:opacity-60';
/** Width defaults to full unless the caller sets an explicit w-* class (no class-merging library needed). */
const withW = (c?: string) => (c && /(^|\s)w-/.test(c) ? '' : 'w-full');
const inputCls = inputBase;
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={clsx(inputCls, withW(className), 'h-10', className)} {...p} />);
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => <textarea ref={ref} className={clsx(inputCls, withW(className), 'min-h-[84px] py-2', className)} {...p} />);
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...p }, ref) => (
  <select ref={ref} className={clsx(inputCls, withW(className), 'h-10 pr-8', className)} {...p}>{children}</select>
));
export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink select-none">
      <input type="checkbox" className="size-4 rounded accent-[var(--brand)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/* ───────── Badges ───────── */
type Tone = 'neutral' | 'brand' | 'ok' | 'warn' | 'serious' | 'crit' | 'info';
const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-ink-2 border-line',
  brand: 'bg-brand/10 text-brand border-brand/20',
  ok: 'bg-ok/10 text-ok border-ok/25',
  warn: 'bg-warn/12 text-warn border-warn/30',
  serious: 'bg-serious/12 text-serious border-serious/30',
  crit: 'bg-crit/10 text-crit border-crit/30',
  info: 'bg-[var(--series-1)]/10 text-[var(--series-1)] border-[var(--series-1)]/25',
};
export function Badge({ tone = 'neutral', children, className, icon }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode }) {
  return <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-semibold', TONES[tone], className)}>{icon}{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: 'neutral', VEHICLE_RECEIVED: 'info', WAITING_DIAGNOSIS: 'warn', UNDER_DIAGNOSIS: 'info', WAITING_CUSTOMER_APPROVAL: 'warn',
  WAITING_PARTS: 'serious', PARTS_RECEIVED: 'brand', UNDER_REPAIR: 'brand', REPAIR_COMPLETED: 'ok', QUALITY_CONTROL: 'brand', ROAD_TEST: 'brand',
  WAITING_DELIVERY: 'ok', DELIVERED: 'ok', CANCELLED: 'neutral',
};
export function StatusBadge({ status }: { status: string }) {
  const { L } = useI18n();
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{L(STATUS, status)}</Badge>;
}
const GENERIC_TONE: Record<string, Tone> = {
  CRITICAL: 'crit', HIGH: 'serious', MEDIUM: 'warn', NORMAL: 'neutral', LOW: 'neutral', OPEN: 'warn', RESOLVED: 'ok', CLOSED: 'neutral',
  FULLY_RECEIVED: 'ok', PARTIALLY_RECEIVED: 'warn', BACKORDERED: 'crit', DELAYED: 'crit', SUBMITTED: 'info', CONFIRMED: 'brand', SHIPPED: 'brand', CANCELLED: 'neutral',
  APPROVED: 'ok', REJECTED: 'crit', PENDING: 'warn', INFO_REQUIRED: 'warn', COMPLETED: 'ok', IN_PROGRESS: 'brand', ACKNOWLEDGED: 'info', WAITING: 'warn',
  CANDIDATE: 'warn', DISMISSED: 'neutral', DRAFT: 'neutral', MAPPED: 'ok', PENDING_MODEL_REVIEW: 'warn', INFO_REQUESTED: 'warn', ACTIVE: 'ok', INACTIVE: 'neutral', PENDING_REVIEW: 'warn',
  OFFICIAL: 'ok', REGIONAL_APPROVED: 'brand', CUSTOM: 'warn', PASS: 'ok', FAIL: 'crit', PREVIEW_READY: 'warn', APPLIED: 'ok', FAILED: 'crit', RUNNING: 'info', DONE: 'ok', CONTACTED: 'ok', NO_ANSWER: 'warn',
};
export function Pill({ value, map = LABELS }: { value: string | null | undefined; map?: Record<string, readonly [string, string]> }) {
  const { L } = useI18n();
  if (!value) return <span className="text-ink-3">—</span>;
  return <Badge tone={GENERIC_TONE[value] ?? 'neutral'}>{L(map, value)}</Badge>;
}

const BAND_TONE: Record<Band, Tone> = { NORMAL: 'ok', MONITOR: 'info', WARNING: 'warn', ESCALATION: 'serious', CRITICAL: 'crit' };
/** Aging always shows icon + number + label — never color alone. */
export function AgingBadge({ days, thresholds, compact }: { days: number; thresholds?: Thresholds; compact?: boolean }) {
  const { lang } = useI18n();
  const b = bandOf(days, thresholds);
  const Icon = b === 'CRITICAL' ? AlertOctagon : b === 'ESCALATION' || b === 'WARNING' ? AlertTriangle : b === 'MONITOR' ? Info : CheckCircle2;
  return (
    <Badge tone={BAND_TONE[b]} icon={<Icon className="size-3.5" />} className="tabular">
      {days} {lang === 'th' ? 'วัน' : days === 1 ? 'day' : 'days'}{!compact && <span className="font-normal opacity-80">· {BAND_LABEL[b][lang === 'th' ? 0 : 1]}</span>}
    </Badge>
  );
}

/* ───────── Feedback states ───────── */
export function Spinner({ className }: { className?: string }) { return <Loader2 className={clsx('size-5 animate-spin text-ink-3', className)} />; }
export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-2"><Spinner />{label ?? t('loading')}</div>;
}
export function Skeleton({ className }: { className?: string }) { return <div className={clsx('animate-pulse rounded-lg bg-surface-2', className)} />; }
export function Empty({ title, hint, icon, action }: { title?: ReactNode; hint?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <div className="grid size-12 place-items-center rounded-2xl bg-surface-2 text-ink-3">{icon ?? <Inbox className="size-6" />}</div>
      <p className="font-semibold text-ink">{title ?? t('noData')}</p>
      {hint && <p className="max-w-md text-sm text-ink-2">{hint}</p>}
      {action}
    </div>
  );
}
export function errorText(e: unknown, t: ReturnType<typeof useI18n>['t']) {
  if (e instanceof ApiError) {
    if (e.status === 0) return t('errorNetwork');
    if (e.status === 403) return e.message || t('errorForbidden');
    if (e.details?.length) return `${e.message}: ${e.details.map((d) => `${d.path} — ${d.message}`).join('; ')}`;
    return e.message || t('errorGeneric');
  }
  return t('errorGeneric');
}
export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex items-start gap-3 rounded-xl border border-crit/30 bg-crit/5 p-4 text-sm text-ink">
      <XCircle className="mt-0.5 size-5 shrink-0 text-crit" />
      <div className="flex-1">{errorText(error, t)}</div>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>{t('refresh')}</Button>}
    </div>
  );
}
export function Notice({ tone = 'info', children, icon }: { tone?: 'info' | 'warn' | 'crit' | 'ok'; children: ReactNode; icon?: ReactNode }) {
  const cls = { info: 'border-[var(--series-1)]/25 bg-[var(--series-1)]/6', warn: 'border-warn/30 bg-warn/8', crit: 'border-crit/30 bg-crit/6', ok: 'border-ok/30 bg-ok/6' }[tone];
  const I = { info: Info, warn: AlertTriangle, crit: AlertOctagon, ok: CheckCircle2 }[tone];
  const ic = { info: 'text-[var(--series-1)]', warn: 'text-warn', crit: 'text-crit', ok: 'text-ok' }[tone];
  return <div className={clsx('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm text-ink', cls)}>{icon ?? <I className={clsx('mt-0.5 size-4 shrink-0', ic)} />}<div className="min-w-0 flex-1">{children}</div></div>;
}

/* ───────── Modal / Drawer ───────── */
export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    setTimeout(() => ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus(), 30);
    return () => { window.removeEventListener('keydown', k); prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade" onClick={onClose} />
      <div ref={ref} className={clsx('relative flex max-h-[92vh] w-full flex-col rounded-t-2xl border border-line bg-surface shadow-2xl animate-fade-up sm:rounded-2xl',
        size === 'sm' && 'sm:max-w-md', size === 'md' && 'sm:max-w-xl', size === 'lg' && 'sm:max-w-3xl', size === 'xl' && 'sm:max-w-5xl')}>
        <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-base font-bold text-ink">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-ink-2 hover:bg-surface-2" aria-label="close"><X className="size-5" /></button>
        </header>
        <div className="scroll-thin overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/* ───────── Tabs ───────── */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="scroll-thin -mx-1 mb-4 flex gap-1 overflow-x-auto border-b border-line px-1" role="tablist">
      {tabs.map((tb) => (
        <button key={tb.key} role="tab" aria-selected={value === tb.key} onClick={() => onChange(tb.key)}
          className={clsx('relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors',
            value === tb.key ? 'border-brand text-brand' : 'border-transparent text-ink-2 hover:text-ink')}>
          {tb.label}
          {tb.count !== undefined && tb.count > 0 && <span className="rounded-full bg-surface-2 px-1.5 text-xs text-ink-2 tabular">{tb.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { key: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-surface-2 p-0.5">
      {options.map((o) => (
        <button key={o.key} onClick={() => onChange(o.key)} className={clsx('rounded-md px-3 py-1.5 text-sm font-semibold transition', value === o.key ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink')}>{o.label}</button>
      ))}
    </div>
  );
}

/* ───────── Table ───────── */
export interface Column<T> { key: string; header: ReactNode; render: (row: T) => ReactNode; className?: string; align?: 'right' | 'center' }
export function Table<T>({ columns, rows, rowKey, onRowClick, empty, dense }: { columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string; onRowClick?: (r: T) => void; empty?: ReactNode; dense?: boolean }) {
  if (!rows.length) return <>{empty ?? <Empty />}</>;
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide text-ink-2">
            {columns.map((c) => <th key={c.key} className={clsx('whitespace-nowrap px-3 py-2.5', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>{c.header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={clsx('border-b border-line/70 last:border-0 transition-colors', onRowClick && 'cursor-pointer hover:bg-surface-2')}>
              {columns.map((c) => <td key={c.key} className={clsx('px-3 align-middle text-ink', dense ? 'py-1.5' : 'py-2.5', c.align === 'right' && 'text-right tabular', c.align === 'center' && 'text-center', c.className)}>{c.render(r)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-sm text-ink-2">
      <span className="tabular">{t('total')} {total}</span>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)} icon={<ChevronLeft className="size-4" />} aria-label="prev" />
        <span className="tabular">{page} / {pages}</span>
        <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)} icon={<ChevronRight className="size-4" />} aria-label="next" />
      </div>
    </div>
  );
}

/* ───────── KPI tile ───────── */
export function Kpi({ label, value, sub, delta, goodWhenDown, tone, icon, onClick }: { label: ReactNode; value: ReactNode; sub?: ReactNode; delta?: number | null; goodWhenDown?: boolean; tone?: Tone; icon?: ReactNode; onClick?: () => void }) {
  const { t } = useI18n();
  const hasDelta = delta !== undefined && delta !== null && delta !== 0;
  const good = hasDelta && (goodWhenDown ? delta! < 0 : delta! > 0);
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp onClick={onClick} title={onClick ? t('drillDown') : undefined}
      className={clsx('group relative flex min-h-[104px] flex-col justify-between overflow-hidden rounded-xl border border-line bg-surface p-3.5 text-left transition-all animate-fade-up',
        onClick && 'hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-md')}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-medium leading-tight text-ink-2">{label}</span>
        {icon && <span className={clsx('shrink-0', tone === 'crit' ? 'text-crit' : tone === 'warn' ? 'text-warn' : tone === 'serious' ? 'text-serious' : tone === 'ok' ? 'text-ok' : 'text-ink-3')}>{icon}</span>}
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <span className={clsx('text-[28px] font-bold leading-none tracking-tight', tone === 'crit' ? 'text-crit' : 'text-ink')}>{value}</span>
        {hasDelta && (
          <span className={clsx('text-xs font-semibold tabular', good ? 'text-ok' : 'text-crit')} title={t('vsPrevious')}>
            {delta! > 0 ? '▲' : '▼'} {Math.abs(delta!)}
          </span>
        )}
      </div>
      {sub && <span className="mt-1 text-xs text-ink-3">{sub}</span>}
    </Comp>
  );
}

/* ───────── Toasts ───────── */
interface ToastItem { id: number; tone: 'ok' | 'crit' | 'info'; text: string }
const ToastCtx = createContext<(tone: ToastItem['tone'], text: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((tone: ToastItem['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'crit' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(92vw,380px)] flex-col gap-2" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-line bg-surface p-3 text-sm text-ink shadow-lg animate-slide-in">
            {i.tone === 'ok' ? <CheckCircle2 className="size-5 shrink-0 text-ok" /> : i.tone === 'crit' ? <XCircle className="size-5 shrink-0 text-crit" /> : <Info className="size-5 shrink-0 text-[var(--series-1)]" />}
            <span className="flex-1">{i.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export function useToast() {
  const push = useContext(ToastCtx);
  const { t } = useI18n();
  return {
    ok: (text?: string) => push('ok', text ?? t('saved')),
    info: (text: string) => push('info', text),
    error: (e: unknown) => push('crit', typeof e === 'string' ? e : errorText(e, t)),
  };
}

/* ───────── Misc ───────── */
export function DL({ items, cols = 2 }: { items: [ReactNode, ReactNode][]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={clsx('grid gap-x-6 gap-y-3 text-sm', cols === 2 && 'sm:grid-cols-2', cols === 3 && 'sm:grid-cols-3')}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-ink-2">{k}</dt>
          <dd className="mt-0.5 break-words font-medium text-ink">{v === null || v === undefined || v === '' ? <span className="text-ink-3">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function useUid() { return useId().replace(/:/g, ''); }

/** Debounced value hook for search boxes. */
export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}
