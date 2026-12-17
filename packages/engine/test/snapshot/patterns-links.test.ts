import { describe, expect, it } from 'vitest';
import { input, score } from './helpers.js';

describe('4.3 pattern name (first rule that matches)', () => {
  it('1. Tired but wired: Sleep >= 6 and s1 >= Often', () => {
    expect(score(input({ s1: 'often', s4: 'almostAlways', s2: 'sometimes' })).pattern).toBe('tired_but_wired');
  });

  it('1. Tired but wired: Sleep >= 6 and m1 >= Often', () => {
    expect(score(input({ s2: 'almostAlways', s4: 'almostAlways', m1: 'often' })).pattern).toBe('tired_but_wired');
  });

  it('1. Tired but wired: Sleep >= 6 and m2 >= Often', () => {
    expect(score(input({ s2: 'almostAlways', s4: 'almostAlways', m2: 'almostAlways' })).pattern).toBe(
      'tired_but_wired',
    );
  });

  it('1 wins over 2 when both match', () => {
    const r = score(input({ s1: 'almostAlways', s4: 'almostAlways', f1: 'almostAlways', f2: 'almostAlways' }));
    expect(r.pattern).toBe('tired_but_wired');
  });

  it('not 1 when Sleep is 5, even with s1 Often', () => {
    const r = score(input({ s1: 'often', s4: 'almostAlways' }));
    expect(r.topicScores.sleep).toBe(5);
    expect(r.pattern).toBe('a_lot_on_your_plate');
  });

  it('not 1 when m1, m2 and s1 are only Sometimes', () => {
    const r = score(input({ s1: 'sometimes', s2: 'almostAlways', s4: 'almostAlways', m1: 'sometimes', m2: 'sometimes' }));
    expect(r.topicScores.sleep).toBe(7);
    expect(r.pattern).toBe('a_lot_on_your_plate');
  });

  it('2. Running on empty: Sleep >= 6 and Focus >= 6', () => {
    const r = score(input({ s2: 'almostAlways', s4: 'almostAlways', f1: 'almostAlways', f2: 'almostAlways' }));
    expect(r.pattern).toBe('running_on_empty');
  });

  it('3. Running hot: Body >= 6 and b1 >= Often', () => {
    expect(score(input({ b1: 'often', b2: 'almostAlways', b3: 'sometimes' })).pattern).toBe('running_hot');
  });

  it('3. Running hot: Body >= 6 and s3 >= Often (b1 low)', () => {
    expect(score(input({ s3: 'often', b2: 'almostAlways', b3: 'almostAlways' })).pattern).toBe('running_hot');
  });

  it('not 3 when Body >= 6 but b1 and s3 below Often', () => {
    const r = score(input({ b2: 'almostAlways', b3: 'almostAlways', b1: 'sometimes', s3: 'sometimes' }));
    expect(r.pattern).toBe('a_lot_on_your_plate');
  });

  it('2 wins over 3 when both match', () => {
    const r = score(
      input({ s2: 'almostAlways', s3: 'almostAlways', f1: 'almostAlways', f2: 'almostAlways', b1: 'almostAlways', b2: 'almostAlways' }),
    );
    expect(r.pattern).toBe('running_on_empty');
  });

  it('4. Stretched thin: Mood >= 6', () => {
    expect(score(input({ m3: 'almostAlways', m4: 'almostAlways' })).pattern).toBe('stretched_thin');
  });

  it('4 wins over 5', () => {
    expect(
      score(input({ m3: 'almostAlways', m4: 'almostAlways', f1: 'almostAlways', f2: 'almostAlways' })).pattern,
    ).toBe('stretched_thin');
  });

  it('5. Foggy days: Focus >= 6', () => {
    expect(score(input({ f3: 'almostAlways', f4: 'almostAlways' })).pattern).toBe('foggy_days');
  });

  it('6. Otherwise: A lot on your plate', () => {
    expect(score(input()).pattern).toBe('a_lot_on_your_plate');
    expect(score(input({ m1: 'almostAlways', m2: 'often' })).pattern).toBe('a_lot_on_your_plate');
  });
});

describe('4.4 links between areas', () => {
  it('1. (s1 or s2) and (m1 or m2)', () => {
    expect(score(input({ s2: 'often', m2: 'often' })).links).toEqual(['nights_and_shorter_fuse']);
  });

  it('2. (s1 or s2) and (f1 or f2)', () => {
    expect(score(input({ s1: 'often', f2: 'almostAlways' })).links).toEqual(['broken_nights_and_focus']);
  });

  it('3. s4 and a role other than "None of these"', () => {
    expect(score(input({ s4: 'often' }, { roles: ['carer'] })).links).toEqual(['load_you_carry']);
  });

  it('3 does not match with only "None of these"', () => {
    expect(score(input({ s4: 'often' }, { roles: ['none'] })).links).toEqual([]);
  });

  it('3 does not match with no roles', () => {
    expect(score(input({ s4: 'often' }, { roles: [] })).links).toEqual([]);
  });

  it('4. s3 and b1', () => {
    expect(score(input({ s3: 'often', b1: 'often' })).links).toEqual(['heat_day_and_night']);
  });

  it('5. m4 and f4', () => {
    expect(score(input({ m4: 'often', f4: 'often' })).links).toEqual(['not_yourself_and_doubting']);
  });

  it('6. m3 and s4', () => {
    expect(score(input({ m3: 'often', s4: 'often' })).links).toEqual(['low_and_running_on_empty']);
  });

  it('needs Often or more on both sides (Sometimes does not count)', () => {
    expect(score(input({ s1: 'often', m1: 'sometimes' })).links).toEqual([]);
    expect(score(input({ s3: 'sometimes', b1: 'almostAlways' })).links).toEqual([]);
  });

  it('returns at most 2, in rule order', () => {
    const r = score(
      input({ s1: 'often', m1: 'often', f1: 'often', s3: 'often', b1: 'often', m4: 'often', f4: 'often' }),
    );
    expect(r.links).toEqual(['nights_and_shorter_fuse', 'broken_nights_and_focus']);
  });

  it('keeps rule order, not answer order, when later rules match', () => {
    const r = score(input({ m3: 'often', s4: 'often', s3: 'often', b1: 'often', m4: 'often', f4: 'often' }));
    expect(r.links).toEqual(['heat_day_and_night', 'not_yourself_and_doubting']);
  });
});

describe('4.4 framed topic on screen 13', () => {
  it('frames the topic with the highest score', () => {
    const r = score(input({ m1: 'almostAlways', f1: 'often' }, { chosenTopic: 'focus' }));
    expect(r.framedTopic).toEqual({ status: 'resolved', topic: 'mood', by: 'highest_score' });
  });

  it('frames her own topic on a tie that includes it', () => {
    const r = score(input({ m1: 'often', b2: 'often' }, { chosenTopic: 'body' }));
    expect(r.framedTopic).toEqual({ status: 'resolved', topic: 'body', by: 'her_topic' });
  });

  it('frames her own topic when all scores are 0', () => {
    expect(score(input({}, { chosenTopic: 'mood' })).framedTopic).toEqual({ status: 'resolved', topic: 'mood', by: 'her_topic' });
  });

  // Ivana, 17 Dec 2026 (README question 1).
  it('a tie without her topic: the topic with more Almost always answers', () => {
    // Mood 3+3 = 6 (two Almost always), Body 2+2+2 = 6 (none).
    const r = score(input({ m1: 'almostAlways', m2: 'almostAlways', b1: 'often', b2: 'often', b3: 'often' }, { chosenTopic: 'sleep' }));
    expect(r.framedTopic).toEqual({ status: 'resolved', topic: 'mood', by: 'count_answer' });
  });

  it('a tie without her topic, same Almost always count: Sleep, Mood, Focus, Body', () => {
    const r = score(input({ m1: 'often', b2: 'often' }, { chosenTopic: 'sleep' }));
    expect(r.framedTopic).toEqual({ status: 'resolved', topic: 'mood', by: 'tie_order' });
    const r2 = score(input({ f1: 'almostAlways', b2: 'almostAlways' }, { chosenTopic: 'mood' }));
    expect(r2.framedTopic).toEqual({ status: 'resolved', topic: 'focus', by: 'tie_order' });
  });
});
