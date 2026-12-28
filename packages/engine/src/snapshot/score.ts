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

  const rankedWords = rankHerWords(input, rules);
  const mostOften = Object.fromEntries(
    rules.topics.map((t) => [t, rankedWords.find((id) => rules.statements[t].includes(id)) ?? null]),
  ) as Record<TopicId, StatementId | null>;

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
      doctorWarning: evaluate(safetyRules.rules.doctorWarning, ctx),
    },
    topicOrder,
    topicScores,
    areaWords,
    herWords: rankedWords.slice(0, rules.herWords.max),
    mostOften,
    unanswered,
    pattern: pattern.id,
    links,
    framedTopic: frameTopic(topicScores, input, rules),
  };
}

/**
 * "Her words" (brief 4.2; Ivana, 17 Dec 2026): at most `max` statements. Stronger answers first
 * (Almost always, then Often); on a tie her chosen topic first, then `tieOrder`, then the
 * statement's place in its topic (s1, s2...).
 */
function rankHerWords(input: SnapshotInput, rules: SnapshotRules): StatementId[] {
  const { answers, tieOrder } = rules.herWords;
  const topicRank = [input.chosenTopic, ...tieOrder.filter((t) => t !== input.chosenTopic)];
  const candidates = topicRank.flatMap((topic, ti) =>
    rules.statements[topic].flatMap((id, si) => {
      const answer = input.answers[id];
      const rank = answers.indexOf(answer as (typeof answers)[number]);
      return rank === -1 ? [] : [{ id, rank, ti, si }];
    }),
  );
  candidates.sort((a, b) => a.rank - b.rank || a.ti - b.ti || a.si - b.si);
  return candidates.map((c) => c.id);
}

/**
 * Screen 13 (brief 4.4): frame the highest-scoring topic; on a tie, her own topic. A tie
 * without her topic (Ivana, 17 Dec 2026): the topic with more `countAnswer` answers, then `tieOrder`.
 */
function frameTopic(scores: Record<TopicId, number>, input: SnapshotInput, rules: SnapshotRules): FramedTopic {
  const max = Math.max(...rules.topics.map((t) => scores[t]));
  const top = rules.topics.filter((t) => scores[t] === max);
  if (top.length === 1) return { status: 'resolved', topic: top[0]!, by: 'highest_score' };
  if (top.includes(input.chosenTopic)) return { status: 'resolved', topic: input.chosenTopic, by: 'her_topic' };
  const { countAnswer, tieOrder } = rules.framing;
  const count = (t: TopicId) => rules.statements[t].filter((id) => input.answers[id] === countAnswer).length;
  const most = Math.max(...top.map(count));
  const withMost = top.filter((t) => count(t) === most);
  if (withMost.length === 1) return { status: 'resolved', topic: withMost[0]!, by: 'count_answer' };
  return { status: 'resolved', topic: tieOrder.find((t) => withMost.includes(t))!, by: 'tie_order' };
}

function validateInput(input: SnapshotInput, rules: SnapshotRules, allStatements: StatementId[]) {
  if (!rules.topics.includes(input.chosenTopic)) {
    throw new SnapshotInputError(`Unknown chosen topic "${String(input.chosenTopic)}"`);
  }
  if (!Array.isArray(input.roles)) throw new SnapshotInputError('roles must be an array');
  // Screen 9a (Ivana, 17 Dec 2026): known ids only, each once; "None of these" excludes the others.
  for (const role of input.roles) {
    if (!rules.roles.ids.includes(role)) throw new SnapshotInputError(`Unknown role "${String(role)}"`);
  }
  if (new Set(input.roles).size !== input.roles.length) throw new SnapshotInputError('roles has duplicates');
  if (input.roles.includes(rules.roles.noneId) && input.roles.length > 1) {
    throw new SnapshotInputError(`"${rules.roles.noneId}" cannot be combined with other roles`);
  }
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
