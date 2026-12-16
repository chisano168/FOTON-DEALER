import clsx from 'clsx';
import { useId } from 'react';

/**
 * PITWALL mark: a forward-leaning, chamfered "P" with three speed streaks.
 * Streaks use currentColor so the mark works on carbon (white) and light (ink) surfaces.
 */
export function LogoMark({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="PITWALL">
      <defs>
        <linearGradient id={`pw-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff5a36" />
          <stop offset="0.55" stopColor="#e8132b" />
          <stop offset="1" stopColor="#a50d1c" />
        </linearGradient>
      </defs>
      <g transform="translate(9 0) skewX(-14)">
        <g fill="currentColor" opacity="0.92">
          <rect x="6" y="20" width="12" height="4" rx="0.5" />
          <rect x="1" y="28" width="17" height="4" rx="0.5" />
          <rect x="9" y="36" width="9" height="4" rx="0.5" />
        </g>
        <path fillRule="evenodd" fill={`url(#pw-${id})`}
          d="M22 12H44L50 18V30L44 36H30V52H22Z M30 19H41L43 21V27L41 29H30Z" />
      </g>
    </svg>
  );
}

/** Mark + wordmark. `tone="light"` for carbon backgrounds. */
export function Logo({ tone = 'light', tagline = true, className }: { tone?: 'light' | 'dark'; tagline?: boolean; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-2.5', className)}>
      <LogoMark className={clsx('size-10 shrink-0', tone === 'light' ? 'text-white' : 'text-ink')} />
      <span className="leading-none">
        <span className={clsx('font-display block text-[19px] font-extrabold uppercase tracking-[0.02em]', tone === 'light' ? 'text-white' : 'text-ink')}>Pitwall</span>
        {tagline && <span className={clsx('mt-1 block text-[9px] font-semibold uppercase tracking-[0.3em]', tone === 'light' ? 'text-white/45' : 'text-ink-3')}>Aftersales Command</span>}
      </span>
    </span>
  );
}
