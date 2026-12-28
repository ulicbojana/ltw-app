/**
 * Calendar dates as 'YYYY-MM-DD' strings (her local date). Pure helpers: no clock inside.
 * Day numbers count from 1 (CLAUDE.md rule 1): day 1 is the day she saved her account (screen 16).
 */

export type LocalDate = string;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(v: unknown): v is LocalDate {
  if (typeof v !== 'string') return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v;
}

function toUtcMs(d: LocalDate): number {
  if (!isLocalDate(d)) throw new RangeError(`not a calendar date: ${String(d)}`);
  return Date.parse(`${d}T00:00:00Z`);
}

export function addDays(d: LocalDate, n: number): LocalDate {
  return new Date(toUtcMs(d) + n * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / 86_400_000);
}

/**
 * Day number of `date` when day 1 is `day1`. Throws for a date before day 1.
 * How this behaves across a time-zone change is [QUESTION Q6]: today it uses her local calendar
 * date at check-in time, and the database allows one check-in per local date.
 */
export function dayNumber(day1: LocalDate, date: LocalDate): number {
  const n = daysBetween(day1, date) + 1;
  if (n < 1) throw new RangeError('date is before day 1');
  return n;
}

/** Her calendar date at `now` in an IANA time zone. Throws RangeError for an unknown zone. */
export function localDateIn(timeZone: string, now: Date): LocalDate {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
