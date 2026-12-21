import { describe, expect, it } from 'vitest';
import { SnapshotInputError } from '../../src/snapshot/index.js';
import { input, score } from './helpers.js';

describe('4.2 topic scores', () => {
  it('scores 0 for every topic when all answers are Never', () => {
    expect(score(input()).topicScores).toEqual({ sleep: 0, mood: 0, focus: 0, body: 0 });
  });

  it('scores 12 for every topic when all answers are Almost always', () => {
    const all = Object.fromEntries(
      ['s1', 's2', 's3', 's4', 'm1', 'm2', 'm3', 'm4', 'f1', 'f2', 'f3', 'f4', 'b1', 'b2', 'b3', 'b4'].map((id) => [
        id,
        'almostAlways',
      ]),
    );
    expect(score(input(all)).topicScores).toEqual({ sleep: 12, mood: 12, focus: 12, body: 12 });
  });

  it('uses Never 0, Sometimes 1, Often 2, Almost always 3', () => {
    const r = score(input({ s1: 'never', s2: 'sometimes', s3: 'often', s4: 'almostAlways' }));
    expect(r.topicScores.sleep).toBe(6);
  });

  it('adds only the statements of each topic', () => {
    const r = score(input({ m1: 'often', f2: 'sometimes', b3: 'almostAlways' }));
    expect(r.topicScores).toEqual({ sleep: 0, mood: 2, focus: 1, body: 3 });
  });
});

describe('4.2 b4 "Prefer not to say"', () => {
  it('counts as 0, is marked unanswered and is never among her words', () => {
    const r = score(input({ b1: 'often', b4: 'preferNotToSay' }));
    expect(r.topicScores.body).toBe(2);
    expect(r.unanswered).toEqual(['b4']);
    expect(r.herWords).not.toContain('b4');
  });

  it('leaves unanswered empty when b4 is answered', () => {
    expect(score(input({ b4: 'often' })).unanswered).toEqual([]);
  });

  it('is rejected for any statement other than b4', () => {
    expect(() => score(input({ m3: 'preferNotToSay' }))).toThrow(SnapshotInputError);
  });
});

describe('4.2 word for an area', () => {
  const cases: Array<[number, string]> = [
    [0, 'not_much'],
    [2, 'not_much'],
    [3, 'a_little'],
    [5, 'a_little'],
    [6, 'quite_a_bit'],
    [8, 'quite_a_bit'],
    [9, 'a_lot'],
    [12, 'a_lot'],
  ];
  // Build a focus score from f1..f4 (no focus statement feeds a link or pattern beyond focus >= 6).
  const answersFor = (score: number) => {
    const scale = ['never', 'sometimes', 'often', 'almostAlways'] as const;
    const ids = ['f1', 'f2', 'f3', 'f4'] as const;
    const out: Record<string, (typeof scale)[number]> = {};
    let left = score;
    for (const id of ids) {
      const p = Math.min(3, left);
      out[id] = scale[p]!;
      left -= p;
    }
    return out;
  };

  it.each(cases)('focus score %i → %s', (s, key) => {
    const r = score(input(answersFor(s)));
    expect(r.topicScores.focus).toBe(s);
    expect(r.areaWords.focus).toBe(key);
  });
});

describe('4.2 her words (order and cap: Ivana, 17 Dec 2026)', () => {
  it('lists statements answered Often or Almost always, not Sometimes', () => {
    const r = score(input({ s1: 'often', s2: 'sometimes', f4: 'often' }));
    expect(r.herWords).toEqual(['s1', 'f4']);
  });

  it('puts Almost always before Often', () => {
    const r = score(input({ s1: 'often', s2: 'sometimes', m3: 'almostAlways', f4: 'often' }));
    expect(r.herWords).toEqual(['m3', 's1', 'f4']);
  });

  it('shows at most three', () => {
    const r = score(input({ s1: 'often', m1: 'often', f1: 'often', b1: 'often' }, { chosenTopic: 'focus' }));
    expect(r.herWords).toHaveLength(3);
  });

  it('on a tie: her chosen topic first, then Sleep, Mood, Focus, Body', () => {
    const r = score(input({ s1: 'often', m1: 'often', f1: 'often', b1: 'often' }, { chosenTopic: 'focus' }));
    expect(r.herWords).toEqual(['f1', 's1', 'm1']);
  });

  it('within a topic: statement order (s1, s2...)', () => {
    const r = score(input({ b3: 'almostAlways', b1: 'almostAlways', s4: 'almostAlways', m2: 'often' }, { chosenTopic: 'body' }));
    expect(r.herWords).toEqual(['b1', 'b3', 's4']);
  });

  it('an Almost always from another topic beats an Often from her topic', () => {
    const r = score(input({ b1: 'often', b2: 'often', b3: 'often', m4: 'almostAlways' }, { chosenTopic: 'body' }));
    expect(r.herWords).toEqual(['m4', 'b1', 'b2']);
  });

  it('never lists "Prefer not to say"', () => {
    const r = score(input({ b4: 'preferNotToSay' }, { chosenTopic: 'body' }));
    expect(r.herWords).toEqual([]);
  });
});

describe('9a roles (Ivana, 17 Dec 2026)', () => {
  it('accepts the role ids from the rules', () => {
    expect(() => score(input({}, { roles: ['work', 'children', 'carer', 'home'] }))).not.toThrow();
  });

  it('refuses an unknown role id', () => {
    expect(() => score(input({}, { roles: ['caring_parents'] }))).toThrow(SnapshotInputError);
  });

  it('refuses "none" together with another role', () => {
    expect(() => score(input({}, { roles: ['none', 'work'] }))).toThrow(SnapshotInputError);
  });

  it('refuses a role given twice', () => {
    expect(() => score(input({}, { roles: ['work', 'work'] }))).toThrow(SnapshotInputError);
  });
});

describe('4.1 topic order for screens 5-8', () => {
  it.each([
    ['sleep', ['sleep', 'mood', 'focus', 'body']],
    ['mood', ['mood', 'sleep', 'focus', 'body']],
    ['focus', ['focus', 'sleep', 'mood', 'body']],
    ['body', ['body', 'sleep', 'mood', 'focus']],
  ] as const)('chosen %s → %j', (chosen, order) => {
    expect(score(input({}, { chosenTopic: chosen })).topicOrder).toEqual(order);
  });
});

describe('input validation', () => {
  it('rejects a missing answer', () => {
    const i = input();
    delete i.answers.f3;
    expect(() => score(i)).toThrow(/Missing answer for "f3"/);
  });

  it('rejects an unknown statement', () => {
    const i = input();
    i.answers.x9 = 'often';
    expect(() => score(i)).toThrow(/Unknown statement "x9"/);
  });

  it('rejects an invalid answer value', () => {
    const i = input();
    (i.answers as Record<string, string>).s1 = 'notSure';
    expect(() => score(i)).toThrow(SnapshotInputError);
  });

  it('rejects an answer value that is an Object prototype key', () => {
    const i = input();
    (i.answers as Record<string, string>).s1 = 'toString';
    expect(() => score(i)).toThrow(SnapshotInputError);
  });

  it('rejects an unknown chosen topic', () => {
    expect(() => score(input({}, { chosenTopic: 'energy' as never }))).toThrow(SnapshotInputError);
  });
});

describe('determinism and versioning', () => {
  it('returns the same result for the same input', () => {
    const i = input({ s1: 'often', s4: 'almostAlways', m2: 'often', f1: 'sometimes' }, { roles: ['carer'] });
    expect(score(i)).toEqual(score(structuredClone(i)));
  });

  it('records the rules versions used', () => {
    const r = score(input());
    expect(r.rulesVersion).toBe('snapshot-rules-1.2.0');
    expect(r.safety.safetyRulesVersion).toBe('safety-snapshot-0.2.0');
  });
});
