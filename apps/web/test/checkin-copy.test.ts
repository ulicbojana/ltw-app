import { describe, expect, it } from 'vitest';
import rules from '../../../content/checkin-rules.json';
import matrix from '../../../content/reason-matrix.json';
import safety from '../../../content/safety-checkin.json';
import copy from '../../../resources/en/checkin.json';

/** Every id the check-in rules can show has a label in resources (CLAUDE.md rule 2). */
const has = (path: string): boolean => {
  let node: unknown = copy;
  for (const p of path.split('.')) {
    if (typeof node !== 'object' || node === null || !(p in node)) return false;
    node = (node as Record<string, unknown>)[p];
  }
  return typeof node === 'string' && node.length > 0;
};

const topics = ['sleep', 'mood', 'focus', 'body'] as const;

describe('check-in copy covers the rules', () => {
  it('questions and options', () => {
    const missing: string[] = [];
    const need = (k: string) => has(k) || missing.push(k);
    rules.dayRating.forEach((id) => need(`dayRating.options.${id}`));
    rules.tried.forEach((id) => need(`tried.options.${id}`));
    rules.barriers.forEach((id) => need(`barrier.options.${id}`));
    rules.wakings.options.forEach((id) => need(`wakings.options.${id}`));
    rules.anythingElseExtras.forEach((id) => need(`anythingElse.extras.${id}`));
    [...rules.cardQuestion.defaultOptions, rules.cardQuestion.didntHappenOption].forEach((id) => need(`cardQuestion.options.${id}`));
    for (const t of topics) {
      need(`topics.${t}`);
      need(`topicQuestion.${t}.question`);
      need(`reasons.question.${t}`);
      rules.topicQuestion[t].forEach((id) => need(`topicQuestion.${t}.options.${id}`));
      for (const r of matrix.topics[t] as { id: string; countsAsReason?: boolean }[]) {
        need(`reasons.options.${t}.${r.id}`);
        if (r.countsAsReason !== false) need(`pattern.phrase.${t}.${r.id}`);
      }
    }
    need(`warnings.${safety.veryLowStreak.warning}`);
    safety.reasonWarnings.forEach((w) => need(`warnings.${w.warning}`));
    expect(missing).toEqual([]);
  });
});
