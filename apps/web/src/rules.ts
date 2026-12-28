/**
 * Structure the client needs to draw the Snapshot screens: which statements belong to
 * which topic, which safety-check items exist, which statement allows "Prefer not to say".
 * Read from the same content files the server uses, so screens and engine cannot drift.
 * The client never evaluates a rule from these files: decisions come from the API. (The one rule
 * the phone runs, offline, uses values the server sends: see outbox.ts, plan Q3.)
 */
import snapshotRules from '../../../content/snapshot-rules.json';
import snapshotOptions from '../../../content/snapshot-options.json';
import entryRules from '../../../content/safety-entry.json';
import type { TopicId } from './types.js';

export const TOPICS = snapshotRules.topics as TopicId[];
export const STATEMENTS = snapshotRules.statements as Record<TopicId, string[]>;
export const PREFER_NOT_TO_SAY_FOR: readonly string[] = snapshotRules.preferNotToSay.allowedFor;
export const ROLE_NONE_ID: string = snapshotRules.roles.noneId;
/** Screen 10 items with no outcome question (brief 4.5). */
export const TRIED_WITHOUT_OUTCOME: readonly string[] = snapshotOptions.tried.withoutOutcome;
/** Screen 9b: "None of these" and "Prefer not to say" are exclusive (brief 4.5). */
export const MEDICINES_EXCLUSIVE: readonly string[] = snapshotOptions.treatments.exclusive;
/** Screen 2: where the − / + buttons start when the age field is empty. */
export const AGE_START: number = entryRules.age.rangeMin;
export const SAFETY_CHECK_ITEMS: readonly string[] = entryRules.safetyCheckItems.map((i) => i.id);

/** Screen 4 order: her topic first, then the rest in the rules' order (brief 4.1). */
export function topicOrder(chosen: TopicId): TopicId[] {
  return [chosen, ...TOPICS.filter((t) => t !== chosen)];
}
