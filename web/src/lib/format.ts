import type { Lang } from './i18n';

const TZ = 'Asia/Bangkok';

export function fmtDate(v: string | Date | null | undefined, lang: Lang = 'th') {
  if (!v) return '—';
  const d = typeof v === 'string' ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(v: string | Date | null | undefined, lang: Lang = 'th') {
  if (!v) return '—';
  const d = typeof v === 'string' ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(lang === 'th' ? 'th-TH' : 'en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function relTime(v: string | Date | null | undefined, lang: Lang = 'th') {
  if (!v) return '—';
  const d = typeof v === 'string' ? new Date(v) : v;
  const s = Math.round((Date.now() - d.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(lang === 'th' ? 'th' : 'en', { numeric: 'auto' });
  if (Math.abs(s) < 60) return rtf.format(-s, 'second');
  if (Math.abs(s) < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
}

/** Today's date (YYYY-MM-DD) in Asia/Bangkok. */
export function bkkToday(offsetDays = 0) {
  const d = new Date(Date.now() + 7 * 3600_000 + offsetDays * 86400_000);
  return d.toISOString().slice(0, 10);
}

/** <input type="datetime-local"> value in Bangkok time ↔ ISO. */
export function toLocalInput(v: string | Date | null | undefined) {
  if (!v) return '';
  const d = typeof v === 'string' ? new Date(v) : v;
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16);
}
export function fromLocalInput(s: string) {
  if (!s) return null;
  return new Date(`${s}:00+07:00`).toISOString();
}

export const num = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined || Number.isNaN(n) ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });

export type Band = 'NORMAL' | 'MONITOR' | 'WARNING' | 'ESCALATION' | 'CRITICAL';
export interface Thresholds { monitor: number; warning: number; escalation: number; critical: number }
export const DEFAULT_THRESHOLDS: Thresholds = { monitor: 4, warning: 7, escalation: 14, critical: 30 };

export function bandOf(days: number, t: Thresholds = DEFAULT_THRESHOLDS): Band {
  if (days >= t.critical) return 'CRITICAL';
  if (days >= t.escalation) return 'ESCALATION';
  if (days >= t.warning) return 'WARNING';
  if (days >= t.monitor) return 'MONITOR';
  return 'NORMAL';
}

export const BAND_LABEL: Record<Band, [string, string]> = {
  NORMAL: ['ปกติ', 'Normal'],
  MONITOR: ['เฝ้าระวัง', 'Monitor'],
  WARNING: ['เตือน', 'Warning'],
  ESCALATION: ['ยกระดับ', 'Escalation'],
  CRITICAL: ['วิกฤต', 'Critical'],
};
