import { daysBetween, type LocalDate } from './dates.js';

/** The part of the "Very low N days in a row" rule (brief 8.3) needed to evaluate it. [PROVISIONAL] values. */
export interface VeryLowStreakRule {
  dayRatingAtMost: number;
  length: number;
  streakCounts: 'checkins' | 'calendar_days';
}

/**
 * "Very low" N days in a row (brief 8.3). Pure, no clock, no imports beyond date helpers, so the
 * phone can run this one rule offline (plan Q3, Ivana 17 Dec 2026) with the same code as the
 * server. Fires only when today's check-in is the last of the streak.
 */
export function veryLowStreakFires(
  checkins: readonly { localDate: LocalDate; dayRating: number }[],
  today: LocalDate,
  rule: VeryLowStreakRule,
): { dates: LocalDate[]; fired: boolean } {
  const past = checkins.filter((c) => c.localDate <= today).sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
  const last = past.slice(-rule.length);
  const dates = last.map((c) => c.localDate);
  if (last.length < rule.length || last[last.length - 1]!.localDate !== today) return { dates, fired: false };
  const allLow = last.every((c) => c.dayRating <= rule.dayRatingAtMost);
  const consecutive =
    rule.streakCounts === 'checkins' || last.every((c, i) => i === 0 || daysBetween(last[i - 1]!.localDate, c.localDate) === 1);
  return { dates, fired: allLow && consecutive };
}
