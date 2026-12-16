import clsx from 'clsx';
import { useId } from 'react';

/** APEX geometry, shared with favicon.svg, the PWA icons and the PDF header. */
export const PEAK_PATH = 'M32 9L56 55H44.5L32 31L19.5 55H8Z';
export const APEX_BAR = 'M24.5 44H39.5L42.6 50H21.4Z';

/** APEX mark: a brushed-silver peak with a teal apex line. */
export function LogoMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="APEX">
      <defs>
        <linearGradient id={`ax-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#c9ced3" />
          <stop offset="1" stopColor="#7d858d" />
        </linearGradient>
      </defs>
      <path d={PEAK_PATH} fill={`url(#ax-${id})`} />
      <path d={APEX_BAR} fill="#00c4b4" />
    </svg>
  );
}

/** Mark + wordmark. `tone="light"` for dark backgrounds. */
export function Logo({ tone = 'light', tagline = true, className }: { tone?: 'light' | 'dark'; tagline?: boolean; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-3', className)}>
      <span className={clsx('grid size-10 shrink-0 place-items-center rounded-xl', tone === 'dark' && 'bg-[#0e0f11]')}><LogoMark className="size-8" /></span>
      <span className="leading-none">
        <span className={clsx('block text-[19px] font-semibold tracking-[0.28em]', tone === 'light' ? 'text-silver' : 'text-ink')}>APEX</span>
        {tagline && <span className={clsx('mt-1.5 block text-[9px] font-medium uppercase tracking-[0.3em]', tone === 'light' ? 'text-white/45' : 'text-ink-3')}>Aftersales Command</span>}
      </span>
    </span>
  );
}
