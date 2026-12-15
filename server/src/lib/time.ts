// Asia/Bangkok is UTC+7 with no daylight saving; arithmetic is exact.
export const TZ = 'Asia/Bangkok';
const OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 86400 * 1000;

/** Calendar day index in Asia/Bangkok. */
export function bkkDayIndex(d: Date): number {
  return Math.floor((d.getTime() + OFFSET_MS) / DAY_MS);
}
/** YYYY-MM-DD in Asia/Bangkok. */
export function bkkDate(d: Date = new Date()): string {
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}
/** UTC instant of 00:00 Bangkok on the given YYYY-MM-DD. */
export function bkkStartOfDay(date: string): Date {
  return new Date(`${date}T00:00:00+07:00`);
}
/** UTC instant of 00:00 Bangkok of the following day (exclusive end). */
export function bkkEndOfDayExclusive(date: string): Date {
  return new Date(bkkStartOfDay(date).getTime() + DAY_MS);
}
export function addDays(date: string, n: number): string {
  return new Date(bkkStartOfDay(date).getTime() + n * DAY_MS + OFFSET_MS).toISOString().slice(0, 10);
}
/** Workshop aging in whole calendar days (Asia/Bangkok) from reception to asOf. */
export function agingDays(receivedAt: Date, asOf: Date = new Date()): number {
  return Math.max(0, bkkDayIndex(asOf) - bkkDayIndex(receivedAt));
}
export function isValidDateStr(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(bkkStartOfDay(s).getTime());
}
/** Date for a DATE column representing a Bangkok calendar day. */
export function dateOnly(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}
export function dateOnlyStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function fmtDateTime(d: Date | null | undefined): string {
  if (!d) return '';
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
}
export function daysBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / DAY_MS;
}
