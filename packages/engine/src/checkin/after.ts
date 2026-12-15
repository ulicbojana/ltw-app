import { addDays, daysBetween, type LocalDate } from './dates.js';
import type {
  AfterCheckinInput,
  AfterCheckinResult,
  CheckinRecord,
  CheckinRules,
  CheckinSafetyRules,
  PatternResult,
  ReasonMatrix,
} from './types.js';

/**
 * What she sees after the check-in (screen 20): safety routes from brief 8.3 first, then at most
 * one pattern (6.4), then the membership message for a free user, within the cap.
 * Pure and deterministic: same input and same content versions give the same result.
 *
 * Not here yet: "new step for a member" (needs the step engine, brief 5), "other topic 3+ in 7
 * days" (shown in the weekly review, brief 7.1), and the review-based warnings.
 */

function inWindow(history: CheckinRecord[], today: LocalDate, days: number): CheckinRecord[] {
  const from = addDays(today, -(days - 1));
  return history.filter((c) => c.localDate >= from && c.localDate <= today);
}

function byDate(a: CheckinRecord, b: CheckinRecord): number {
  return a.localDate < b.localDate ? -1 : a.localDate > b.localDate ? 1 : 0;
}

/** "Very low" N days in a row (brief 8.3). What "in a row" counts is a setting (README question 23). */
function veryLowStreak(input: AfterCheckinInput, safety: CheckinSafetyRules): { dates: LocalDate[]; fired: boolean } {
  const rule = safety.veryLowStreak;
  const past = input.history.filter((c) => c.localDate <= input.today).sort(byDate);
  const last = past.slice(-rule.length);
  const dates = last.map((c) => c.localDate);
  if (last.length < rule.length || last[last.length - 1]!.localDate !== input.today) return { dates, fired: false };
  const allLow = last.every((c) => c.values.dayRating <= rule.dayRatingAtMost);
  const consecutive =
    rule.streakCounts === 'checkins' || last.every((c, i) => i === 0 || daysBetween(last[i - 1]!.localDate, c.localDate) === 1);
  return { dates, fired: allLow && consecutive };
}

export function evaluateAfterCheckin(
  input: AfterCheckinInput,
  rules: CheckinRules,
  safety: CheckinSafetyRules,
  matrix: ReasonMatrix,
): AfterCheckinResult {
  const { today, now } = input;

  // ---- Safety (brief 8.3) ----
  const streak = veryLowStreak(input, safety);
  const reasonWarnings = safety.reasonWarnings.map((r) => {
    const nights = inWindow(input.history, today, r.windowDays).filter(
      (c) =>
        c.topic === r.topic &&
        c.values.reasons.includes(r.reason) &&
        (r.minWakings === null || (c.values.wakings ?? -1) >= r.minWakings),
    ).length;
    return { warning: r.warning, nights, fired: nights >= r.minNights };
  });
  const firing = [...(streak.fired ? [safety.veryLowStreak.warning] : []), ...reasonWarnings.filter((r) => r.fired).map((r) => r.warning)];

  // A warning does not repeat more than once in `warningRepeatDays` (brief 8.3).
  const repeatMs = safety.warningRepeatDays * 86_400_000;
  const show = firing.filter((w) => {
    const shown = input.warnings.filter((s) => s.warning === w);
    return shown.every((s) => now.getTime() - s.lastShownAt.getTime() >= repeatMs);
  });

  const askSafetyQuestion =
    streak.fired &&
    safety.veryLowStreak.askSafetyQuestion &&
    !input.safetyQuestionAnsweredToday &&
    (safety.veryLowStreak.safetyQuestionEveryTime || show.includes(safety.veryLowStreak.warning));

  // ---- Pattern (brief 6.4): same reason N times in the last 7 days for her topic ----
  const window = inWindow(input.history, today, rules.pattern.windowDays);
  const topicDays = window.filter((c) => c.topic === input.topic);
  const counts: Record<string, number> = {};
  const reasons = matrix.topics[input.topic];
  for (const r of reasons) {
    if (!r.countsAsReason) continue; // "Not sure" never enters a pattern (CLAUDE.md rule 13).
    counts[r.id] = topicDays.filter((c) => c.values.reasons.includes(r.id)).length;
  }
  // At most one pattern message per check-in. Highest count first, then matrix order
  // (README check-in question 25).
  let best: { id: string; n: number } | null = null;
  for (const r of reasons) {
    const n = counts[r.id];
    if (n === undefined || n < rules.pattern.minCount) continue;
    if (!best || n > best.n) best = { id: r.id, n };
  }
  // Only on a check-in that reported the reason today, so an edit or a quiet day does not repeat it.
  const todayRecord = input.history.find((c) => c.localDate === today);
  const pattern: PatternResult | null =
    best && todayRecord && todayRecord.values.reasons.includes(best.id)
      ? { topic: input.topic, reason: best.id, n: best.n, m: topicDays.length, unit: input.topic === 'sleep' ? 'nights' : 'days' }
      : null;

  // ---- Membership message (brief 6.4): free users, at most N in any 7 days ----
  const offer =
    pattern !== null &&
    input.plan === 'free' &&
    (input.offerAlreadyShownToday || input.offersInWindow < rules.membershipMessage.maxPerWindow);

  return {
    safety: { askSafetyQuestion, firing, show },
    pattern,
    offer,
    log: {
      checkinRulesVersion: rules.version,
      safetyRulesVersion: safety.version,
      matrixVersion: matrix.version,
      veryLowStreak: streak,
      reasonWarnings,
      patternCounts: counts,
      window: { from: addDays(today, -(rules.pattern.windowDays - 1)), to: today, checkins: window.length },
    },
  };
}
