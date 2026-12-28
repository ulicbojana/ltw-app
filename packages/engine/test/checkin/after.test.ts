import { describe, expect, it } from 'vitest';
import { evaluateAfterCheckin, parseCheckinSafetyRules } from '../../src/index.js';
import safetyJson from '../../../../content/safety-checkin.json';
import { after, matrix, rec, rules, safety } from './helpers.js';

const run = (over: Parameters<typeof after>[0]) => evaluateAfterCheckin(after(over), rules, safety, matrix);

describe('Very low 3 days in a row (brief 8.3, 12.3)', () => {
  const low = { dayRating: 0 as const };
  it('warns and asks 6a again in that check-in', () => {
    const r = run({ history: [rec('2027-02-08', low), rec('2027-02-09', low), rec('2027-02-10', low)] });
    expect(r.safety.firing).toEqual(['very_low_streak']);
    expect(r.safety.show).toEqual(['very_low_streak']);
    expect(r.safety.askSafetyQuestion).toBe(true);
  });

  it('two days are not enough; a Low day breaks it', () => {
    expect(run({ history: [rec('2027-02-09', low), rec('2027-02-10', low)] }).safety.askSafetyQuestion).toBe(false);
    expect(
      run({ history: [rec('2027-02-08', low), rec('2027-02-09', { dayRating: 1 }), rec('2027-02-10', low)] }).safety.firing,
    ).toEqual([]);
  });

  it('counts check-ins, not calendar days, all within the last 7 days (Ivana, 28 Dec 2026)', () => {
    // A skipped day does not break the streak.
    expect(run({ history: [rec('2027-02-06', low), rec('2027-02-08', low), rec('2027-02-10', low)] }).safety.askSafetyQuestion).toBe(true);
    // 4 Feb is the 7th day back from 10 Feb; 3 Feb is outside.
    expect(run({ history: [rec('2027-02-04', low), rec('2027-02-08', low), rec('2027-02-10', low)] }).safety.askSafetyQuestion).toBe(true);
    expect(run({ history: [rec('2027-02-03', low), rec('2027-02-08', low), rec('2027-02-10', low)] }).safety.firing).toEqual([]);
  });

  it('fires only when today is part of the streak', () => {
    expect(run({ history: [rec('2027-02-07', low), rec('2027-02-08', low), rec('2027-02-09', low)] }).safety.firing).toEqual([]);
  });

  it('the warning repeats at most once a week', () => {
    const history = [rec('2027-02-08', low), rec('2027-02-09', low), rec('2027-02-10', low)];
    const r = run({ history, warnings: [{ warning: 'very_low_streak', lastShownAt: new Date('2027-02-06T12:00:00Z'), closed: true }] });
    expect(r.safety.show).toEqual([]);
    const weekLater = run({ history, warnings: [{ warning: 'very_low_streak', lastShownAt: new Date('2027-02-03T12:00:00Z'), closed: true }] });
    expect(weekLater.safety.show).toEqual(['very_low_streak']);
  });

  describe('6a once per streak (Ivana, 28 Dec 2026)', () => {
    const days = (from: number, to: number, dayRating: 0 | 1 = 0) =>
      Array.from({ length: to - from + 1 }, (_, i) => rec(`2027-02-${String(from + i).padStart(2, '0')}`, { dayRating }));
    const ask = (history: ReturnType<typeof days>, lastSafetyQuestionOn: string | null) => run({ history, lastSafetyQuestionOn }).safety.askSafetyQuestion;

    it('not again on the same day or the next days of the same streak', () => {
      expect(ask(days(8, 10), '2027-02-10')).toBe(false);
      expect(ask(days(7, 10), '2027-02-09')).toBe(false);
      expect(ask(days(4, 10), '2027-02-04')).toBe(false);
    });

    it('again after 7 days when the streak goes on', () => {
      expect(ask(days(4, 10), '2027-02-03')).toBe(true);
    });

    it('a better answer starts a new streak, which can ask again within 7 days', () => {
      const history = [...days(4, 6), ...days(7, 7, 1), ...days(8, 10)];
      expect(ask(history, '2027-02-06')).toBe(true);
      expect(ask(history, '2027-02-10')).toBe(false);
    });

    it('a question she never answered is asked again at the next check-in of the streak', () => {
      expect(ask(days(7, 10), null)).toBe(true);
    });

    it('reads the numbers from data', () => {
      const edited = parseCheckinSafetyRules({ ...safetyJson, veryLowStreak: { ...safetyJson.veryLowStreak, safetyQuestionRepeatDays: 3 } }, rules, matrix);
      expect(evaluateAfterCheckin(after({ history: days(5, 10), lastSafetyQuestionOn: '2027-02-07' }), rules, edited, matrix).safety.askSafetyQuestion).toBe(true);
      expect(() => parseCheckinSafetyRules({ ...safetyJson, veryLowStreak: { ...safetyJson.veryLowStreak, withinDays: 2 } }, rules, matrix)).toThrow(/withinDays/);
    });
  });
});

describe('reason warnings (brief 8.3)', () => {
  it('toilet with A few times or more on 3 of the last 7 nights', () => {
    const t = { reasons: ['needed_toilet'], wakings: 2 as const };
    const r = run({ history: [rec('2027-02-04', t), rec('2027-02-07', t), rec('2027-02-10', t)] });
    expect(r.safety.firing).toEqual(['toilet_waking']);
    const once = { reasons: ['needed_toilet'], wakings: 1 as const };
    expect(run({ history: [rec('2027-02-04', t), rec('2027-02-07', t), rec('2027-02-10', once)] }).safety.firing).toEqual([]);
    // Outside the 7-night window.
    expect(run({ history: [rec('2027-02-03', t), rec('2027-02-07', t), rec('2027-02-10', t)] }).safety.firing).toEqual([]);
  });

  it('bad dreams on 4 of the last 7 nights', () => {
    const d = { reasons: ['bad_dream'], wakings: 1 as const };
    const three = [rec('2027-02-05', d), rec('2027-02-08', d), rec('2027-02-10', d)];
    expect(run({ history: three }).safety.firing).toEqual([]);
    expect(run({ history: [...three, rec('2027-02-09', d)] }).safety.firing).toEqual(['bad_dreams']);
  });
});

describe('patterns and the membership message (brief 6.4)', () => {
  const hot = { reasons: ['felt_hot'], wakings: 1 as const };
  const three = [rec('2027-02-06', hot), rec('2027-02-08', hot), rec('2027-02-09', {}), rec('2027-02-10', hot)];

  it('same reason 3 times in 7 days: n of m nights, with an offer for a free user', () => {
    const r = run({ history: three });
    expect(r.pattern).toEqual({ topic: 'sleep', reason: 'felt_hot', n: 3, m: 4, unit: 'nights' });
    expect(r.offer).toBe(true);
  });

  it('Not sure never makes a pattern (CLAUDE.md rule 13)', () => {
    const ns = { reasons: ['not_sure'], wakings: 1 as const };
    expect(run({ history: [rec('2027-02-08', ns), rec('2027-02-09', ns), rec('2027-02-10', ns)] }).pattern).toBeNull();
  });

  it('units are days outside Sleep', () => {
    const w = { reasons: ['work'], wakings: null };
    const r = run({ topic: 'mood', history: [rec('2027-02-08', w, 'mood'), rec('2027-02-09', w, 'mood'), rec('2027-02-10', w, 'mood')] });
    expect(r.pattern).toMatchObject({ reason: 'work', unit: 'days', n: 3, m: 3 });
  });

  it('at most one pattern: highest count, then matrix order', () => {
    const both = { reasons: ['felt_hot', 'mind_busy'], wakings: 1 as const };
    const r = run({ history: [rec('2027-02-07', both), rec('2027-02-08', both), rec('2027-02-10', both)] });
    expect(r.pattern?.reason).toBe('felt_hot');
    const busy = { reasons: ['mind_busy'], wakings: 1 as const };
    const r2 = run({ history: [rec('2027-02-06', busy), rec('2027-02-07', both), rec('2027-02-08', both), rec('2027-02-10', both)] });
    expect(r2.pattern?.reason).toBe('mind_busy');
  });

  it('cap: no offer after 2 in 7 days, pattern still shows; members get no offer', () => {
    const capped = run({ history: three, offersInWindow: 2 });
    expect(capped.pattern).not.toBeNull();
    expect(capped.offer).toBe(false);
    expect(run({ history: three, plan: 'member' }).offer).toBe(false);
    // Editing today's check-in keeps the offer already shown without counting a new one.
    expect(run({ history: three, offersInWindow: 2, offerAlreadyShownToday: true }).offer).toBe(true);
  });

  it('only on a day that reported the reason', () => {
    const quiet = [rec('2027-02-06', hot), rec('2027-02-08', hot), rec('2027-02-09', hot), rec('2027-02-10', {})];
    expect(run({ history: quiet }).pattern).toBeNull();
  });

  it('logs what it counted', () => {
    const r = run({ history: three });
    expect(r.log.patternCounts.felt_hot).toBe(3);
    expect(r.log.patternCounts).not.toHaveProperty('not_sure');
    expect(r.log.window).toEqual({ from: '2027-02-04', to: '2027-02-10', checkins: 4 });
  });
});
