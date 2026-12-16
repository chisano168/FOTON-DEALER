import clsx from 'clsx';
import { useId } from 'react';

/** SENTINEL geometry, shared with favicon.svg, the PWA icons and the PDF header. */
export const SHIELD_PATH = 'M32 5L54 12V32C54 45 45 54 32 60C19 54 10 45 10 32V12Z';
export const S_PATH = 'M41 21H26L23 24V29L26 32H38L41 35V40L38 43H23';

/** SENTINEL mark: a faceted shield carrying an angular "S". */
export function LogoMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="SENTINEL">
      <defs>
        <linearGradient id={`sn-${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
          <stop offset="0" stopColor="#5cb2ff" />
          <stop offset="0.5" stopColor="#2456e8" />
          <stop offset="1" stopColor="#14328f" />
        </linearGradient>
      </defs>
      <path d={SHIELD_PATH} fill={`url(#sn-${id})`} />
      <path d={SHIELD_PATH} fill="none" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.2" transform="translate(3.2 3.6) scale(0.9)" />
      <path d={S_PATH} fill="none" stroke="#ffffff" strokeWidth="5" strokeLinecap="square" strokeLinejoin="miter" />
    </svg>
  );
}

/** Mark + wordmark. `tone="light"` for navy backgrounds. */
export function Logo({ tone = 'light', tagline = true, className }: { tone?: 'light' | 'dark'; tagline?: boolean; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-2.5', className)}>
      <LogoMark className="size-10 shrink-0" />
      <span className="leading-none">
        <span className={clsx('block font-[family-name:var(--font-display)] text-[18px] font-bold uppercase tracking-[0.16em] [font-stretch:118%]', tone === 'light' ? 'text-white' : 'text-ink')}>Sentinel</span>
        {tagline && <span className={clsx('mt-1.5 block text-[9px] font-semibold uppercase tracking-[0.3em]', tone === 'light' ? 'text-white/45' : 'text-ink-3')}>Aftersales Command</span>}
      </span>
    </span>
  );
}
