import { describe, expect, it } from 'vitest';
import entryJson from '../../../../content/safety-entry.json';
import {
  checkEntry,
  EntryInputError,
  EntryRulesError,
  parseEntryRules,
  parseSnapshotRules,
  parseSnapshotSafetyRules,
  RulesError,
  snapshotChecks,
  SnapshotInputError,
} from '../../src/snapshot/index.js';
import { rules, safetyRules } from './helpers.js';
import rulesJson from '../../../../content/snapshot-rules.json';
import safetyJson from '../../../../content/safety-snapshot.json';

const mood = (m3: string, m4: string) => ({ m1: 'never', m2: 'never', m3, m4 }) as never;

describe('snapshotChecks: screen 6a (brief 8.2)', () => {
  it('asks 6a when m3 is Often or more', () => {
    expect(snapshotChecks({ chosenTopic: 'mood', answers: mood('often', 'never') }, rules, safetyRules).safety.showSafetyQuestion).toBe(true);
    expect(snapshotChecks({ chosenTopic: 'mood', answers: mood('almostAlways', 'never') }, rules, safetyRules).safety.showSafetyQuestion).toBe(true);
  });

  it('asks 6a when m4 is Almost always, not when Often', () => {
    expect(snapshotChecks({ chosenTopic: 'sleep', answers: mood('never', 'almostAlways') }, rules, safetyRules).safety.showSafetyQuestion).toBe(true);
    expect(snapshotChecks({ chosenTopic: 'sleep', answers: mood('sometimes', 'often') }, rules, safetyRules).safety.showSafetyQuestion).toBe(false);
  });

  it('returns null (not a guess) until m3 and m4 are answered', () => {
    const r = snapshotChecks({ chosenTopic: 'sleep', answers: { m3: 'never' } as never }, rules, safetyRules);
    expect(r.safety.showSafetyQuestion).toBeNull();
    expect(r.safety.safetyRulesVersion).toBe(safetyRules.version);
  });

  it('rejects unknown statements and answers', () => {
    expect(() => snapshotChecks({ chosenTopic: 'sleep', answers: { x9: 'never' } as never }, rules, safetyRules)).toThrow(SnapshotInputError);
    expect(() => snapshotChecks({ chosenTopic: 'sleep', answers: { m3: 'preferNotToSay' } as never }, rules, safetyRules)).toThrow(SnapshotInputError);
    expect(() => snapshotChecks({ chosenTopic: 'nope' as never, answers: {} }, rules, safetyRules)).toThrow(SnapshotInputError);
  });
});

describe('snapshotChecks: after 6a "Yes" and Close [PROVISIONAL setting]', () => {
  it('sends the setting with the 6a decision (calm end, Ivana 17 Dec 2026)', () => {
    const r = snapshotChecks({ chosenTopic: 'mood', answers: mood('often', 'never') }, rules, safetyRules);
    expect(r.safety.onCloseAfterYes).toBe('calm_end');
  });

  it('is read from data: the safety reviewer can switch to the result without a step', () => {
    const edited = parseSnapshotSafetyRules({ ...safetyJson, afterSafetyYes: { onClose: 'result_without_step' } }, rules);
    expect(snapshotChecks({ chosenTopic: 'mood', answers: mood('often', 'never') }, rules, edited).safety.onCloseAfterYes).toBe('result_without_step');
  });

  it('refuses an unknown value', () => {
    expect(() => parseSnapshotSafetyRules({ ...safetyJson, afterSafetyYes: { onClose: 'show_offer' } }, rules)).toThrow(RulesError);
  });
});

describe('snapshotChecks: quiet-place question (brief 4.5)', () => {
  it('asks when her topic is Sleep, whatever s2 is', () => {
    expect(snapshotChecks({ chosenTopic: 'sleep', answers: { s2: 'never' } }, rules, safetyRules).askQuietPlace).toBe(true);
  });
  it('asks when s2 is Often or more', () => {
    expect(snapshotChecks({ chosenTopic: 'body', answers: { s2: 'often' } }, rules, safetyRules).askQuietPlace).toBe(true);
  });
  it('does not ask otherwise', () => {
    expect(snapshotChecks({ chosenTopic: 'focus', answers: { s2: 'sometimes' } }, rules, safetyRules).askQuietPlace).toBe(false);
  });
  it('is null before s2 is answered', () => {
    expect(snapshotChecks({ chosenTopic: 'focus', answers: {} }, rules, safetyRules).askQuietPlace).toBeNull();
  });
  it('rules must carry the condition', () => {
    const { quietPlaceQuestion: _, ...rest } = rulesJson as Record<string, unknown>;
    expect(() => parseSnapshotRules(rest)).toThrow(RulesError);
    expect(() => parseSnapshotRules({ ...rulesJson, quietPlaceQuestion: { chosenTopicIs: 'nope' } })).toThrow(RulesError);
  });
});

describe('checkEntry (brief 8.1)', () => {
  const entry = parseEntryRules(entryJson);

  it.each([
    [17, 'under_18'],
    [18, 'age'],
    [37, 'age'],
    [38, null],
    [55, null],
    [56, 'age'],
  ])('age %i → %s', (age, exit) => {
    expect(checkEntry({ age }, entry).exit).toBe(exit);
  });

  it('continues when nothing is ticked', () => {
    expect(checkEntry({ safetyItems: [] }, entry)).toEqual({ entryRulesVersion: entry.version, exit: null });
  });

  it('any ticked item leads to its exit', () => {
    for (const item of entry.safetyCheckItems) {
      expect(checkEntry({ safetyItems: [item.id] }, entry).exit).toBe(item.exit);
    }
  });

  it('with several items, the first exit in exitOrder wins', () => {
    expect(checkEntry({ safetyItems: ['weight_loss_or_lump', 'recent_birth_breastfeeding'] }, entry).exit).toBe('pregnancy');
  });

  it('rejects bad input', () => {
    expect(() => checkEntry({ age: 40.5 }, entry)).toThrow(EntryInputError);
    expect(() => checkEntry({ safetyItems: ['unknown'] }, entry)).toThrow(EntryInputError);
  });

  it('rejects broken rules', () => {
    expect(() => parseEntryRules({ ...entryJson, exitOrder: [] })).toThrow(EntryRulesError);
    expect(() => parseEntryRules({ ...entryJson, safetyCheckItems: [{ id: 'x', exit: 'nowhere' }] })).toThrow(EntryRulesError);
    expect(() => parseEntryRules({ ...entryJson, age: { min: 18, rangeMin: 60, rangeMax: 50, underAgeExit: 'under_18', outOfRangeExit: 'age' } })).toThrow(EntryRulesError);
  });
});
