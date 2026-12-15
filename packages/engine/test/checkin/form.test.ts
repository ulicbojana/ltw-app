import { describe, expect, it } from 'vitest';
import {
  addDays,
  answersFromValues,
  cardQuestionDue,
  checkinForm,
  CheckinInputError,
  dayNumber,
  isLocalDate,
  localDateIn,
  RulesError,
  parseCheckinRules,
  parseCardCatalog,
  validateCheckin,
} from '../../src/index.js';
import rulesJson from '../../../../content/checkin-rules.json';
import { card, matrix, rules, step } from './helpers.js';

describe('dates', () => {
  it('counts day numbers from 1 (CLAUDE.md rule 1)', () => {
    expect(dayNumber('2027-02-01', '2027-02-01')).toBe(1);
    expect(dayNumber('2027-02-01', '2027-02-02')).toBe(2);
    expect(dayNumber('2027-02-27', '2027-03-01')).toBe(3);
    expect(() => dayNumber('2027-02-02', '2027-02-01')).toThrow(RangeError);
  });

  it('finds her local date from the time zone', () => {
    const now = new Date('2027-02-01T17:30:00Z');
    expect(localDateIn('Asia/Manila', now)).toBe('2027-02-02');
    expect(localDateIn('America/New_York', now)).toBe('2027-02-01');
  });

  it('validates dates', () => {
    expect(isLocalDate('2027-02-28')).toBe(true);
    expect(isLocalDate('2027-02-30')).toBe(false);
    expect(isLocalDate('2027-2-1')).toBe(false);
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
  });
});

describe('rules files', () => {
  it('refuses a broken file', () => {
    expect(() => parseCheckinRules({ ...rulesJson, dayRating: ['a', 'b'] })).toThrow(RulesError);
    expect(() => parseCheckinRules({ ...rulesJson, tried: ['yes', 'no', 'partly'] })).toThrow(RulesError);
  });

  it('marks Not sure as never a reason (CLAUDE.md rule 13)', () => {
    expect(matrix.topics.sleep.find((r) => r.id === 'not_sure')?.countsAsReason).toBe(false);
    expect(matrix.topics.focus.find((r) => r.id === 'not_sure')?.countsAsReason).toBe(false);
    expect(matrix.topics.sleep.find((r) => r.id === 'felt_hot')?.countsAsReason).toBe(true);
  });

  it('reads a card catalog', () => {
    expect(parseCardCatalog({ cards: [{ id: 'X', themes: ['mood'], checkWhen: 'day3', na: true }] })).toEqual([
      { id: 'X', themes: ['mood'], checkWhen: 'day3', opts: null, na: true },
    ]);
    expect(() => parseCardCatalog([{ id: 'X', themes: ['mood'], checkWhen: 'day2' }])).toThrow(RulesError);
  });
});

describe('card question timing (brief 6.2)', () => {
  const s = step({ startLocalDate: '2027-02-01' });
  it('next = day 2, moved at most 2 days, then skipped', () => {
    expect(cardQuestionDue(s, '2027-02-01', rules)).toBeNull();
    expect(cardQuestionDue(s, '2027-02-02', rules)).toBe('next');
    expect(cardQuestionDue(s, '2027-02-04', rules)).toBe('next');
    expect(cardQuestionDue(s, '2027-02-05', rules)).toBeNull();
  });

  it('day3 arrives on day 3, not day 2 (brief 12.3)', () => {
    const d3 = step({ startLocalDate: '2027-02-01', card: card({ checkWhen: 'day3' }) });
    expect(dayNumber('2027-02-01', '2027-02-03')).toBe(3);
    expect(cardQuestionDue(d3, '2027-02-02', rules)).toBeNull();
    expect(cardQuestionDue(d3, '2027-02-03', rules)).toBe('day3');
    expect(cardQuestionDue(d3, '2027-02-05', rules)).toBe('day3');
    expect(cardQuestionDue(d3, '2027-02-06', rules)).toBeNull();
  });

  it('asks once per step, never for week, never without card data', () => {
    expect(cardQuestionDue(step({ answeredTimings: ['next'] }), '2027-02-02', rules)).toBeNull();
    expect(cardQuestionDue(step({ card: card({ checkWhen: 'week' }) }), '2027-02-08', rules)).toBeNull();
    expect(cardQuestionDue(step({ card: null }), '2027-02-02', rules)).toBeNull();
  });
});

describe('checkinForm (brief 6.1)', () => {
  it('Sleep asks wakings and the sleep reasons', () => {
    const f = checkinForm({ day1: '2027-02-01', today: '2027-02-02', step: step() }, rules, matrix);
    expect(f.dayNumber).toBe(2);
    expect(f.topic).toBe('sleep');
    expect(f.wakings?.options).toEqual(['no', 'once', 'a_few_times', 'many_times']);
    expect(f.reasons).toContain('felt_hot');
    expect(f.otherTopics).toEqual(['mood', 'focus', 'body']);
    expect(f.extras).toEqual(['unusual_bleeding']);
    expect(f.cardQuestion).toEqual({ timing: 'next', options: ['easier', 'same', 'harder'] });
    expect(f.triedWhen).toBe('yesterday');
  });

  it('Mood has no wakings; na adds "It didn\'t happen"', () => {
    const f = checkinForm(
      { day1: '2027-02-01', today: '2027-02-02', step: step({ topic: 'mood', cardId: 'N1', card: card({ id: 'N1', themes: ['mood'], na: true }) }) },
      rules,
      matrix,
    );
    expect(f.wakings).toBeNull();
    expect(f.topicOptions).toEqual(['low', 'up_and_down', 'steady', 'good']);
    expect(f.cardQuestion?.options).toEqual(['easier', 'same', 'harder', 'didnt_happen']);
    expect(f.otherTopics).toEqual(['sleep', 'focus', 'body']);
  });

  it('uses "last night" only for cards listed in the rules', () => {
    const r = { ...rules, triedLastNightCards: { status: 'OPEN', cardIds: ['C06'] } };
    expect(checkinForm({ day1: '2027-02-01', today: '2027-02-02', step: step() }, r, matrix).triedWhen).toBe('last_night');
  });
});

describe('validateCheckin', () => {
  const form = checkinForm({ day1: '2027-02-01', today: '2027-02-02', step: step() }, rules, matrix);
  const base = { dayRating: 'low', tried: 'no', topicAnswer: 'poor', wakings: 'a_few_times' };

  it('turns ids into stored values, reasons in matrix order', () => {
    const r = validateCheckin(
      { ...base, barrier: 'energy', reasons: ['needed_toilet', 'felt_hot'], cardAnswer: 'same', otherTopics: [{ topic: 'mood', answer: 'steady' }] },
      form,
    );
    expect(r.values).toMatchObject({ dayRating: 1, tried: 'no', barrier: 'energy', topicAnswer: 1, wakings: 2, reasons: ['felt_hot', 'needed_toilet'] });
    expect(r.values.otherTopics).toEqual([{ topic: 'mood', answer: 2 }]);
    expect(r.cardAnswer).toEqual({ timing: 'next', answer: 'same' });
    expect(answersFromValues(r.values, form, rules, 'same')).toMatchObject({ ...base, barrier: 'energy', reasons: ['felt_hot', 'needed_toilet'] });
  });

  it('requires the three questions and, for Sleep, wakings', () => {
    expect(() => validateCheckin({ ...base, dayRating: '' }, form)).toThrow(CheckinInputError);
    expect(() => validateCheckin({ ...base, tried: 'maybe' }, form)).toThrow(CheckinInputError);
    expect(() => validateCheckin({ ...base, topicAnswer: 'steady' }, form)).toThrow(CheckinInputError);
    expect(() => validateCheckin({ ...base, wakings: null }, form)).toThrow(CheckinInputError);
  });

  it('refuses answers to questions not asked', () => {
    expect(() => validateCheckin({ ...base, tried: 'yes', barrier: 'time' }, form)).toThrow(/only asked after No/);
    expect(() => validateCheckin({ ...base, wakings: 'no', reasons: ['felt_hot'] }, form)).toThrow(/woke/);
    expect(() => validateCheckin({ ...base, reasons: ['work'] }, form)).toThrow(/unknown reason/);
    expect(() => validateCheckin({ ...base, otherTopics: [{ topic: 'sleep', answer: 'ok' }] }, form)).toThrow(CheckinInputError);
    const noQuestion = checkinForm({ day1: '2027-02-01', today: '2027-02-10', step: step() }, rules, matrix);
    expect(() => validateCheckin({ ...base, cardAnswer: 'same' }, noQuestion)).toThrow(/no card question/);
  });

  it('stores Not sure but keeps it as an answer only', () => {
    expect(validateCheckin({ ...base, reasons: ['not_sure'] }, form).values.reasons).toEqual(['not_sure']);
  });
});
