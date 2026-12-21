import { evaluate, type ConditionContext } from './conditions.js';
import { SnapshotInputError } from './score.js';
import type { Answer, Condition, SnapshotRules, SnapshotSafetyRules, StatementId, TopicId } from './types.js';

/** Answers given so far, while she is still in the Snapshot. */
export interface PartialSnapshotInput {
  chosenTopic: TopicId;
  answers: Partial<Record<StatementId, Answer>>;
}

/**
 * Screen-flow decisions the client needs before the Snapshot is complete.
 * `null` means "not enough answers yet to decide"; the client must not guess.
 */
export interface SnapshotChecks {
  rulesVersion: string;
  safety: {
    safetyRulesVersion: string;
    /** Screen 6a straight after Mood (brief 8.2). */
    showSafetyQuestion: boolean | null;
    /** [PROVISIONAL] What "Close" on the crisis screen leads to after 6a "Yes". */
    onCloseAfterYes: SnapshotSafetyRules['afterSafetyYes']['onClose'];
  };
  /** Screen 11 quiet-place question (brief 4.5). */
  askQuietPlace: boolean | null;
}

/** Statement ids a condition looks at. */
export function statementsIn(condition: Condition): StatementId[] {
  if ('all' in condition) return condition.all.flatMap(statementsIn);
  if ('any' in condition) return condition.any.flatMap(statementsIn);
  if ('statementAtLeast' in condition) return [condition.statementAtLeast.statement];
  return [];
}

/** Topics whose score a condition looks at. */
function topicsIn(condition: Condition): TopicId[] {
  if ('all' in condition) return condition.all.flatMap(topicsIn);
  if ('any' in condition) return condition.any.flatMap(topicsIn);
  if ('topicScoreAtLeast' in condition) return [condition.topicScoreAtLeast.topic];
  return [];
}

/**
 * Evaluates the Snapshot flow conditions on the answers given so far. Pure and
 * deterministic; stores nothing. A condition is evaluated only when every statement
 * it looks at (directly, or through a topic score) has been answered; otherwise the
 * result is null.
 */
export function snapshotChecks(
  input: PartialSnapshotInput,
  rules: SnapshotRules,
  safetyRules: SnapshotSafetyRules,
): SnapshotChecks {
  if (!rules.topics.includes(input.chosenTopic)) {
    throw new SnapshotInputError(`Unknown chosen topic "${String(input.chosenTopic)}"`);
  }
  const known = new Set(rules.topics.flatMap((t) => rules.statements[t]));
  const points = new Map<StatementId, number | null>();
  for (const [id, answer] of Object.entries(input.answers)) {
    if (!known.has(id)) throw new SnapshotInputError(`Unknown statement "${id}"`);
    if (answer === undefined) continue;
    if (answer === 'preferNotToSay') {
      if (!rules.preferNotToSay.allowedFor.includes(id)) {
        throw new SnapshotInputError(`"Prefer not to say" is not allowed for "${id}"`);
      }
      points.set(id, null);
    } else if (Object.hasOwn(rules.answerPoints, answer)) {
      points.set(id, rules.answerPoints[answer]);
    } else {
      throw new SnapshotInputError(`Invalid answer "${String(answer)}" for "${id}"`);
    }
  }

  const ctx: ConditionContext = {
    topicScore: (topic) =>
      rules.statements[topic].reduce((sum, id) => sum + (points.get(id) ?? rules.preferNotToSay.points), 0),
    statementPoints: (id) => points.get(id) ?? null,
    answerPoints: (answer) => rules.answerPoints[answer],
    // Roles (screen 9a) come after these checks; a condition on them is never decided here.
    hasRoleOtherThanNone: () => {
      throw new SnapshotInputError('Roles are not known during the Snapshot checks');
    },
    chosenTopic: () => input.chosenTopic,
  };

  const decide = (condition: Condition): boolean | null => {
    const needed = [
      ...statementsIn(condition),
      ...topicsIn(condition).flatMap((t) => rules.statements[t]),
    ];
    if (needed.some((id) => !points.has(id))) return null;
    return evaluate(condition, ctx);
  };

  return {
    rulesVersion: rules.version,
    safety: {
      safetyRulesVersion: safetyRules.version,
      showSafetyQuestion: decide(safetyRules.rules.showSafetyQuestion),
      onCloseAfterYes: safetyRules.afterSafetyYes.onClose,
    },
    askQuietPlace: decide(rules.quietPlaceQuestion),
  };
}
