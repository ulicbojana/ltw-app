import type { Condition, ScaleAnswer, StatementId, TopicId } from './types.js';

/** What a condition can look at. Built once per Snapshot by the scorer. */
export interface ConditionContext {
  topicScore(topic: TopicId): number;
  /** Points for the statement, or null when it is unanswered ("Prefer not to say"). */
  statementPoints(statement: StatementId): number | null;
  answerPoints(answer: ScaleAnswer): number;
  hasRoleOtherThanNone(): boolean;
  chosenTopic(): TopicId;
}

export function evaluate(condition: Condition, ctx: ConditionContext): boolean {
  if ('all' in condition) return condition.all.every((c) => evaluate(c, ctx));
  if ('any' in condition) return condition.any.some((c) => evaluate(c, ctx));
  if ('topicScoreAtLeast' in condition) {
    const { topic, min } = condition.topicScoreAtLeast;
    return ctx.topicScore(topic) >= min;
  }
  if ('statementAtLeast' in condition) {
    const { statement, answer } = condition.statementAtLeast;
    const points = ctx.statementPoints(statement);
    // An unanswered statement never meets a threshold.
    return points !== null && points >= ctx.answerPoints(answer);
  }
  if ('hasRoleOtherThanNone' in condition) return ctx.hasRoleOtherThanNone();
  if ('chosenTopicIs' in condition) return ctx.chosenTopic() === condition.chosenTopicIs;
  if ('always' in condition) return true;
  throw new Error(`Unknown condition: ${JSON.stringify(condition)}`);
}
