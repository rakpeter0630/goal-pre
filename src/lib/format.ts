/** Formatting helpers. Server-rendered dates use UTC so output is deterministic. */

export function percent(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined ? '—' : `${(value * 100).toFixed(digits)}%`;
}

export function decimal(value: number | null | undefined, digits = 2): string {
  return value === null || value === undefined ? '—' : value.toFixed(digits);
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateLongFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false });

export const formatDateUtc = (iso: string) => dateFmt.format(new Date(iso));
export const formatLongDateUtc = (iso: string) => dateLongFmt.format(new Date(iso));
export const formatTimeUtc = (iso: string) => `${timeFmt.format(new Date(iso))} UTC`;

export function relativeTime(iso: string | null, now: Date): string {
  if (!iso) return 'never';
  const seconds = Math.round((now.getTime() - Date.parse(iso)) / 1000);
  const abs = Math.abs(seconds);
  const suffix = seconds >= 0 ? 'ago' : 'from now';
  if (abs < 60) return seconds >= 0 ? 'just now' : 'in under a minute';
  if (abs < 3600) return `${Math.round(abs / 60)} min ${suffix}`;
  if (abs < 86_400) return `${Math.round(abs / 3600)} h ${suffix}`;
  return `${Math.round(abs / 86_400)} d ${suffix}`;
}

/** YYYY-MM-DD for the UTC day containing `date`. */
export const isoDay = (date: Date) => date.toISOString().slice(0, 10);

export function utcDayRange(day: string): { from: Date; to: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const from = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(from.getTime()) || isoDay(from) !== day) return null;
  return { from, to: new Date(from.getTime() + 86_400_000) };
}

export const OUTCOME_LABEL = { home: 'Home win', draw: 'Draw', away: 'Away win' } as const;
