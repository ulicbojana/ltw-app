import { daysBetween, type LocalDate } from './dates.js';

/** The part of the "Very low" rule (brief 8.3) needed to evaluate it. [PROVISIONAL] values. */
export interface VeryLowStreakRule {
  dayRatingAtMost: number;
  /** How many check-ins in a row. A day without a check-in does not break the row. */
  length: number;
  /** All of them must fall in the last this many days, today included. */
  withinDays: number;
  /** 6a is asked once per streak, and again this many days later if the streak goes on. */
  safetyQuestionRepeatDays: number;
}

export interface DayRatingOn {
  localDate: LocalDate;
  dayRating: number;
}

/**
 * "Very low" N times in a row (brief 8.3; Ivana, 28 Dec 2026). Pure, no clock, no imports beyond
 * date helpers, so the phone can run this one rule offline (plan Q3) with the same code as the
 * server. Counts check-ins, not calendar days. Fires only when today's check-in is the last one.
 */
export function veryLowStreakFires(
  checkins: readonly DayRatingOn[],
  today: LocalDate,
  rule: VeryLowStreakRule,
): { dates: LocalDate[]; fired: boolean } {
  const past = checkins.filter((c) => c.localDate <= today).sort((a, b) => (a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0));
  const last = past.slice(-rule.length);
  const dates = last.map((c) => c.localDate);
  if (last.length < rule.length || last[last.length - 1]!.localDate !== today) return { dates, fired: false };
  const allLow = last.every((c) => c.dayRating <= rule.dayRatingAtMost);
  const recent = daysBetween(last[0]!.localDate, today) < rule.withinDays;
  return { dates, fired: allLow && recent };
}

/**
 * Whether 6a is asked now: the streak fires, and she has not already answered 6a in this same
 * streak within `safetyQuestionRepeatDays`. Any better day rating since then starts a new streak.
 * `checkins` must cover at least the last `safetyQuestionRepeatDays` days.
 */
export function veryLowSafetyQuestionDue(
  checkins: readonly DayRatingOn[],
  today: LocalDate,
  rule: VeryLowStreakRule,
  lastAnsweredOn: LocalDate | null,
): boolean {
  if (!veryLowStreakFires(checkins, today, rule).fired) return false;
  if (lastAnsweredOn === null || daysBetween(lastAnsweredOn, today) >= rule.safetyQuestionRepeatDays) return true;
  return checkins.some((c) => c.localDate >= lastAnsweredOn && c.localDate <= today && c.dayRating > rule.dayRatingAtMost);
}
