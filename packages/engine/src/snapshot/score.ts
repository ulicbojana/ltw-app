import { evaluate, type ConditionContext } from './conditions.js';
import type {
  FramedTopic,
  SnapshotInput,
  SnapshotResult,
  SnapshotRules,
  SnapshotSafetyRules,
  StatementId,
  TopicId,
} from './types.js';

export class SnapshotInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotInputError';
  }
}

/**
 * Scores a completed Snapshot (brief 4.2-4.4) and evaluates the [PROVISIONAL]
 * Snapshot safety rules (8.2). Pure and deterministic: same input and same rule
 * versions give the same result. Stores nothing; the caller decides what to persist.
 */
export function scoreSnapshot(
  input: SnapshotInput,
  rules: SnapshotRules,
  safetyRules: SnapshotSafetyRules,
): SnapshotResult {
  const allStatements = rules.topics.flatMap((t) => rules.statements[t]);
  validateInput(input, rules, allStatements);

  // Points per statement; null = unanswered ("Prefer not to say").
  const points = new Map<StatementId, number | null>();
  for (const id of allStatements) {
    const answer = input.answers[id]!;
    points.set(id, answer === 'preferNotToSay' ? null : rules.answerPoints[answer]);
  }

  const topicScores = {} as Record<TopicId, number>;
  for (const topic of rules.topics) {
    topicScores[topic] = rules.statements[topic].reduce(
      (sum, id) => sum + (points.get(id) ?? rules.preferNotToSay.points),
      0,
    );
  }

  const ctx: ConditionContext = {
    topicScore: (topic) => topicScores[topic],
    statementPoints: (id) => {
      if (!points.has(id)) throw new SnapshotInputError(`Unknown statement "${id}"`);
      return points.get(id)!;
    },
    answerPoints: (answer) => rules.answerPoints[answer],
    hasRoleOtherThanNone: () => input.roles.some((r) => r !== rules.roles.noneId),
    chosenTopic: () => input.chosenTopic,
  };

  const topicOrder = [input.chosenTopic, ...rules.topics.filter((t) => t !== input.chosenTopic)];

  const areaWords = {} as Record<TopicId, string>;
  for (const topic of rules.topics) {
    const band = rules.areaWords.find((b) => topicScores[topic] >= b.min && topicScores[topic] <= b.max);
    // parseSnapshotRules guarantees full coverage; this guards hand-built rules.
    if (!band) throw new Error(`No area word for ${topic} score ${topicScores[topic]}`);
    areaWords[topic] = band.key;
  }

  const herWordsMin = rules.answerPoints[rules.herWordsMinAnswer];
  const herWords = topicOrder
    .flatMap((t) => rules.statements[t])
    .filter((id) => {
      const p = points.get(id);
      return p !== null && p !== undefined && p >= herWordsMin;
    });

  const unanswered = allStatements.filter((id) => points.get(id) === null);

  const pattern = rules.patterns.find((p) => evaluate(p.when, ctx));
  if (!pattern) throw new Error('No pattern matched; the last pattern must always match');

  const links = rules.links
    .filter((l) => evaluate(l.when, ctx))
    .slice(0, rules.maxLinks)
    .map((l) => l.id);

  return {
    rulesVersion: rules.version,
    safety: {
      safetyRulesVersion: safetyRules.version,
      showSafetyQuestion: evaluate(safetyRules.rules.showSafetyQuestion, ctx),
      personalisationStopped: evaluate(safetyRules.rules.stopPersonalisation, ctx),
    },
    topicOrder,
    topicScores,
    areaWords,
    herWords,
    unanswered,
    pattern: pattern.id,
    links,
    framedTopic: frameTopic(topicScores, input.chosenTopic, rules.topics),
  };
}

/** Screen 13: frame the highest-scoring topic; on a tie, her own topic. */
function frameTopic(scores: Record<TopicId, number>, chosen: TopicId, topics: TopicId[]): FramedTopic {
  const max = Math.max(...topics.map((t) => scores[t]));
  const top = topics.filter((t) => scores[t] === max);
  if (top.length === 1) return { status: 'resolved', topic: top[0]! };
  if (top.includes(chosen)) return { status: 'resolved', topic: chosen };
  // Not covered by the brief (4.4): reported, not guessed.
  return { status: 'unresolved_tie', topics: top };
}

function validateInput(input: SnapshotInput, rules: SnapshotRules, allStatements: StatementId[]) {
  if (!rules.topics.includes(input.chosenTopic)) {
    throw new SnapshotInputError(`Unknown chosen topic "${String(input.chosenTopic)}"`);
  }
  if (!Array.isArray(input.roles)) throw new SnapshotInputError('roles must be an array');
  const known = new Set(allStatements);
  for (const id of Object.keys(input.answers)) {
    if (!known.has(id)) throw new SnapshotInputError(`Unknown statement "${id}"`);
  }
  for (const id of allStatements) {
    const answer = input.answers[id];
    if (answer === undefined) throw new SnapshotInputError(`Missing answer for "${id}"`);
    if (answer === 'preferNotToSay') {
      if (!rules.preferNotToSay.allowedFor.includes(id)) {
        throw new SnapshotInputError(`"Prefer not to say" is not allowed for "${id}"`);
      }
    } else if (!Object.hasOwn(rules.answerPoints, answer)) {
      throw new SnapshotInputError(`Invalid answer "${String(answer)}" for "${id}"`);
    }
  }
}
