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

  it('counts check-ins by default; calendar days is a setting', () => {
    const history = [rec('2027-02-06', low), rec('2027-02-08', low), rec('2027-02-10', low)];
    expect(run({ history }).safety.askSafetyQuestion).toBe(true);
    const cal = parseCheckinSafetyRules({ ...safetyJson, veryLowStreak: { ...safetyJson.veryLowStreak, streakCounts: 'calendar_days' } }, rules, matrix);
    expect(evaluateAfterCheckin(after({ history }), rules, cal, matrix).safety.askSafetyQuestion).toBe(false);
  });

  it('fires only when today is part of the streak', () => {
    expect(run({ history: [rec('2027-02-07', low), rec('2027-02-08', low), rec('2027-02-09', low)] }).safety.firing).toEqual([]);
  });

  it('the warning repeats at most once a week; 6a is still asked', () => {
    const history = [rec('2027-02-08', low), rec('2027-02-09', low), rec('2027-02-10', low)];
    const r = run({ history, warnings: [{ warning: 'very_low_streak', lastShownAt: new Date('2027-02-06T12:00:00Z'), closed: true }] });
    expect(r.safety.show).toEqual([]);
    expect(r.safety.askSafetyQuestion).toBe(true);
    const weekLater = run({ history, warnings: [{ warning: 'very_low_streak', lastShownAt: new Date('2027-02-03T12:00:00Z'), closed: true }] });
    expect(weekLater.safety.show).toEqual(['very_low_streak']);
  });

  it('6a is not asked twice on the same day', () => {
    const history = [rec('2027-02-08', low), rec('2027-02-09', low), rec('2027-02-10', low)];
    expect(run({ history, safetyQuestionAnsweredToday: true }).safety.askSafetyQuestion).toBe(false);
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
