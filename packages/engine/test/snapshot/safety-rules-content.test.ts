import { describe, expect, it } from 'vitest';
import rulesJson from '../../../../content/snapshot-rules.json';
import safetyJson from '../../../../content/safety-snapshot.json';
import copy from '../../../../resources/en/snapshot.json';
import { parseSnapshotRules, parseSnapshotSafetyRules, RulesError, scoreSnapshot } from '../../src/snapshot/index.js';
import { input, rules, score } from './helpers.js';

describe('8.2 Snapshot safety flags [PROVISIONAL thresholds]', () => {
  it('asks 6a when m3 is Often', () => {
    expect(score(input({ m3: 'often' })).safety.showSafetyQuestion).toBe(true);
  });

  it('asks 6a when m3 is Almost always', () => {
    expect(score(input({ m3: 'almostAlways' })).safety.showSafetyQuestion).toBe(true);
  });

  it('asks 6a when m4 is Almost always', () => {
    expect(score(input({ m4: 'almostAlways' })).safety.showSafetyQuestion).toBe(true);
  });

  it('does not ask 6a for m3 Sometimes or m4 Often', () => {
    const r = score(input({ m3: 'sometimes', m4: 'often' }));
    expect(r.safety.showSafetyQuestion).toBe(false);
    expect(r.safety.doctorWarning).toBe(false);
  });

  it('warns on the result only when m3 and m4 are both Almost always', () => {
    expect(score(input({ m3: 'almostAlways', m4: 'almostAlways' })).safety.doctorWarning).toBe(true);
    expect(score(input({ m3: 'almostAlways', m4: 'often' })).safety.doctorWarning).toBe(false);
  });

  it('the warning changes nothing else in the result (Ivana, 28 Dec 2026)', () => {
    const r = score(input({ m3: 'almostAlways', m4: 'almostAlways' }));
    expect(r.pattern).toBeTruthy();
    expect(r.herWords).toEqual(expect.arrayContaining(['m3', 'm4']));
    expect(r.framedTopic.status).toBe('resolved');
  });

  it('most often per area: the first of her words there, null when she has none', () => {
    const r = score(input({ m2: 'often', m3: 'almostAlways', s4: 'sometimes' }));
    expect(r.mostOften).toEqual({ sleep: null, mood: 'm3', focus: null, body: null });
  });

  it('reads thresholds from data: a changed threshold changes the result without code changes', () => {
    const edited = structuredClone(safetyJson);
    edited.rules.showSafetyQuestion.any[0]!.statementAtLeast.answer = 'almostAlways';
    const safety = parseSnapshotSafetyRules(edited, rules);
    expect(scoreSnapshot(input({ m3: 'often' }), rules, safety).safety.showSafetyQuestion).toBe(false);
  });

  it('is marked PROVISIONAL', () => {
    expect(safetyJson.status).toBe('PROVISIONAL');
  });
});

describe('rules validation', () => {
  it('accepts the shipped rules', () => {
    expect(() => parseSnapshotRules(rulesJson)).not.toThrow();
  });

  it('rejects roles without the "none" id', () => {
    const bad = structuredClone(rulesJson);
    bad.roles.ids = ['work', 'children'];
    expect(() => parseSnapshotRules(bad)).toThrow(/noneId/);
  });

  it('rejects a herWords answer order from weakest to strongest', () => {
    const bad = structuredClone(rulesJson);
    bad.herWords.answers = ['often', 'almostAlways'];
    expect(() => parseSnapshotRules(bad)).toThrow(/strongest/);
  });

  it('rejects a tie order that misses a topic', () => {
    const bad = structuredClone(rulesJson);
    bad.framing.tieOrder = ['sleep', 'mood', 'focus'];
    expect(() => parseSnapshotRules(bad)).toThrow(/framing.tieOrder/);
  });

  it('rejects area word bands with a gap', () => {
    const bad = structuredClone(rulesJson);
    bad.areaWords[1]!.min = 7;
    expect(() => parseSnapshotRules(bad)).toThrow(/cover score 6/);
  });

  it('rejects a condition with an unknown statement', () => {
    const bad = structuredClone(rulesJson);
    (bad.links[3]!.when as { all: Array<{ statementAtLeast?: { statement: string } }> }).all[0]!.statementAtLeast!.statement =
      'x1';
    expect(() => parseSnapshotRules(bad)).toThrow(RulesError);
  });

  it('rejects rules whose last pattern can fail to match', () => {
    const bad = structuredClone(rulesJson);
    bad.patterns.pop();
    expect(() => parseSnapshotRules(bad)).toThrow(/last pattern/);
  });

  it('rejects an unknown condition type', () => {
    const bad = structuredClone(rulesJson) as { patterns: Array<{ when: unknown }> };
    bad.patterns[3]!.when = { scoreAbove: 6 };
    expect(() => parseSnapshotRules(bad)).toThrow(/unknown condition/);
  });
});

describe('resource file covers every id the engine returns', () => {
  it('has copy for every statement, area word, pattern and link', () => {
    for (const id of Object.values(rules.statements).flat()) expect(copy.statements).toHaveProperty(id);
    for (const b of rules.areaWords) expect(copy.areaWords).toHaveProperty(b.key);
    for (const p of rules.patterns) expect(copy.patterns).toHaveProperty(p.id);
    for (const l of rules.links) expect(copy.links).toHaveProperty(l.id);
    for (const t of rules.topics) expect(copy.topics).toHaveProperty(t);
  });
});
