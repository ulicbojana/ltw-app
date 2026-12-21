import { describe, expect, it } from 'vitest';
import {
  answerOptions,
  canContinue,
  emptyDraft,
  goBack,
  goForward,
  screenSequence,
  scoreRequest,
  toggleExclusive,
  withRecord,
} from '../src/flow.js';
import { MEDICINES_EXCLUSIVE } from '../src/rules.js';
import type { SnapshotDraft } from '../src/types.js';

const draft = (patch: Partial<SnapshotDraft> = {}): SnapshotDraft => ({ ...emptyDraft(), ...patch });

describe('screen order (brief 4.1)', () => {
  it('puts her topic first, then Sleep, Mood, Focus, Body', () => {
    expect(screenSequence(draft({ chosenTopic: 'focus' }))).toEqual([
      'welcome', 'consent', 'safetyCheck', 'topic',
      'statements:focus', 'statements:sleep', 'statements:mood', 'statements:body',
      'aboutYou', 'medicines', 'tried', 'fitsLife', 'result', 'save',
    ]);
  });

  it('puts 6a straight after Mood only when the server says so', () => {
    const seq = screenSequence(draft({ chosenTopic: 'body', showSafetyQuestion: true }));
    expect(seq.slice(4, 9)).toEqual(['statements:body', 'statements:sleep', 'statements:mood', 'safetyQuestion', 'statements:focus']);
    expect(screenSequence(draft({ chosenTopic: 'mood', showSafetyQuestion: false }))).not.toContain('safetyQuestion');
  });

  it('back keeps answers', () => {
    let d = draft({ screen: 'statements:sleep', chosenTopic: 'sleep', answers: { s1: 'often' } });
    d = goForward(d);
    expect(d.screen).toBe('statements:mood');
    d = goBack(d);
    expect(d.screen).toBe('statements:sleep');
    expect(d.answers.s1).toBe('often');
  });
});

describe('canContinue', () => {
  it('needs consent and an age on screen 2', () => {
    expect(canContinue(draft({ screen: 'consent', age: 45 }))).toBe(false);
    expect(canContinue(draft({ screen: 'consent', consentHealth: true }))).toBe(false);
    expect(canContinue(draft({ screen: 'consent', consentHealth: true, age: 45 }))).toBe(true);
  });

  it('needs every statement of the topic answered', () => {
    const answers = { s1: 'never', s2: 'never', s3: 'never' } as const;
    expect(canContinue(draft({ screen: 'statements:sleep', answers }))).toBe(false);
    expect(canContinue(draft({ screen: 'statements:sleep', answers: { ...answers, s4: 'often' } }))).toBe(true);
  });

  it('needs an outcome under each ticked item on screen 10, except items without one', () => {
    expect(canContinue(draft({ screen: 'tried', tried: { writing: null } }))).toBe(false);
    expect(canContinue(draft({ screen: 'tried', tried: { writing: 'helped', supplements: null } }))).toBe(true);
    expect(canContinue(draft({ screen: 'tried' }))).toBe(true);
  });

  it('needs the quiet-place answer only when it is asked', () => {
    const base = { screen: 'fitsLife' as const, time: '5' as const, energy: 'low' as const };
    expect(canContinue(draft({ ...base, askQuietPlace: false }))).toBe(true);
    expect(canContinue(draft({ ...base, askQuietPlace: true }))).toBe(false);
    expect(canContinue(draft({ ...base, askQuietPlace: true, quietPlace: 'notReally' }))).toBe(true);
  });
});

describe('options', () => {
  it('offers "Prefer not to say" only for b4', () => {
    expect(answerOptions('b4')).toContain('preferNotToSay');
    expect(answerOptions('m3')).not.toContain('preferNotToSay');
    expect(answerOptions('m3')).toEqual(['never', 'sometimes', 'often', 'almostAlways']);
  });

  it('9b: "None of these" and "Prefer not to say" exclude the rest', () => {
    expect(toggleExclusive(['hrt', 'thyroid'], 'none', MEDICINES_EXCLUSIVE)).toEqual(['none']);
    expect(toggleExclusive(['none'], 'hrt', MEDICINES_EXCLUSIVE)).toEqual(['hrt']);
    expect(toggleExclusive(['hrt'], 'hrt', MEDICINES_EXCLUSIVE)).toEqual([]);
  });

  it('the score request carries only what the engine needs', () => {
    const d = draft({ chosenTopic: 'sleep', answers: { s1: 'often' }, roles: ['none'], medicines: ['hrt'], tried: { writing: 'helped' } });
    expect(scoreRequest(d)).toEqual({ chosenTopic: 'sleep', answers: { s1: 'often' }, roles: ['none'] });
  });
});

describe('decision record (plan Q2)', () => {
  const d = { ...emptyDraft(), chosenTopic: 'sleep' as const, answers: { s1: 'often' as const }, roles: ['none'] };
  const r = (record: string | null, rulesVersion = 'r1') => ({ record, rulesVersion, safety: { safetyRulesVersion: 's1' } }) as never;

  it('keeps the first record when the same result is shown again: day 1 is the day she completed it', () => {
    const first = withRecord(d, r('a'));
    expect(first.record).toBe('a');
    expect(withRecord(first, r('b')).record).toBe('a');
  });

  it('takes a new record when her answers or the rules changed', () => {
    const first = withRecord(d, r('a'));
    expect(withRecord({ ...first, answers: { s1: 'never' } }, r('b')).record).toBe('b');
    expect(withRecord(first, r('b', 'r2')).record).toBe('b');
  });
});
