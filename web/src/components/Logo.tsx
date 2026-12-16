import clsx from 'clsx';

/** APEX geometry, shared with favicon.svg, the PWA icons and the PDF header. */
export const APEX_PATH = 'M32 8L56 54H44L32 30L20 54H8Z M27.5 46H36.5L39 51H25Z';

/** APEX mark: a single-colour peak; it takes the surrounding text colour. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label="APEX">
      <path d={APEX_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}

/** Mark + wordmark. `tone="light"` for dark backgrounds, `"dark"` for light ones. */
export function Logo({ tone = 'light', tagline = true, className }: { tone?: 'light' | 'dark'; tagline?: boolean; className?: string }) {
  const fg = tone === 'light' ? 'text-white' : 'text-ink';
  return (
    <span className={clsx('inline-flex items-center gap-3', fg, className)}>
      <LogoMark className="size-9 shrink-0" />
      <span className="leading-none">
        <span className="block text-[19px] font-semibold tracking-[0.2em]">APEX</span>
        {tagline && <span className="mt-1.5 block text-[9px] font-medium uppercase tracking-[0.3em] opacity-50">Aftersales Platform</span>}
      </span>
    </span>
  );
}
