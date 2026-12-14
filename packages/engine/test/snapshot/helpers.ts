import rulesJson from '../../../../content/snapshot-rules.json';
import safetyJson from '../../../../content/safety-snapshot.json';
import {
  parseSnapshotRules,
  parseSnapshotSafetyRules,
  scoreSnapshot,
  type Answer,
  type SnapshotInput,
  type TopicId,
} from '../../src/snapshot/index.js';

export const rules = parseSnapshotRules(rulesJson);
export const safetyRules = parseSnapshotSafetyRules(safetyJson, rules);

export const ALL_STATEMENTS = [
  's1', 's2', 's3', 's4',
  'm1', 'm2', 'm3', 'm4',
  'f1', 'f2', 'f3', 'f4',
  'b1', 'b2', 'b3', 'b4',
] as const;

/** Builds a complete input: every statement "never" unless overridden. */
export function input(
  overrides: Partial<Record<(typeof ALL_STATEMENTS)[number], Answer>> = {},
  opts: { chosenTopic?: TopicId; roles?: string[] } = {},
): SnapshotInput {
  const answers: Record<string, Answer> = {};
  for (const id of ALL_STATEMENTS) answers[id] = overrides[id] ?? 'never';
  return { chosenTopic: opts.chosenTopic ?? 'sleep', answers, roles: opts.roles ?? ['none'] };
}

export function score(i: SnapshotInput) {
  return scoreSnapshot(i, rules, safetyRules);
}
