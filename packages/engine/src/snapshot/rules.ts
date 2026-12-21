import {
  AFTER_SAFETY_YES_CLOSE,
  SCALE_ANSWERS,
  TOPIC_IDS,
  type Condition,
  type SnapshotRules,
  type SnapshotSafetyRules,
  type StatementId,
  type TopicId,
} from './types.js';

/**
 * Validates rules loaded from content files (they are data, editable without a release),
 * so a bad edit fails loudly at load time instead of scoring wrongly.
 */

export class RulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RulesError';
  }
}

function fail(message: string): never {
  throw new RulesError(message);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function requireString(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) fail(`${path} must be a non-empty string`);
  return v;
}

function isTopic(v: unknown): v is TopicId {
  return typeof v === 'string' && (TOPIC_IDS as readonly string[]).includes(v);
}

function isScaleAnswer(v: unknown): v is (typeof SCALE_ANSWERS)[number] {
  return typeof v === 'string' && (SCALE_ANSWERS as readonly string[]).includes(v);
}

function validateCondition(c: unknown, statementIds: Set<StatementId>, path: string): Condition {
  if (!isObject(c)) fail(`${path} must be an object`);
  const keys = Object.keys(c);
  if (keys.length !== 1) fail(`${path} must have exactly one key, got ${keys.join(', ')}`);
  const key = keys[0];
  const value = c[key as string];
  switch (key) {
    case 'all':
    case 'any':
      if (!Array.isArray(value) || value.length === 0) fail(`${path}.${key} must be a non-empty array`);
      value.forEach((v, i) => validateCondition(v, statementIds, `${path}.${key}[${i}]`));
      break;
    case 'topicScoreAtLeast':
      if (!isObject(value) || !isTopic(value.topic) || typeof value.min !== 'number') {
        fail(`${path}.topicScoreAtLeast needs a valid topic and a numeric min`);
      }
      break;
    case 'statementAtLeast':
      if (!isObject(value) || typeof value.statement !== 'string' || !statementIds.has(value.statement)) {
        fail(`${path}.statementAtLeast has an unknown statement`);
      }
      if (!isScaleAnswer(value.answer)) fail(`${path}.statementAtLeast has an unknown answer`);
      break;
    case 'chosenTopicIs':
      if (!isTopic(value)) fail(`${path}.chosenTopicIs must be a topic`);
      break;
    case 'hasRoleOtherThanNone':
    case 'always':
      if (value !== true) fail(`${path}.${key} must be true`);
      break;
    default:
      fail(`${path} has unknown condition "${key}"`);
  }
  return c as Condition;
}

function validateRuleList(list: unknown, statementIds: Set<StatementId>, path: string) {
  if (!Array.isArray(list) || list.length === 0) fail(`${path} must be a non-empty array`);
  const seen = new Set<string>();
  return list.map((entry, i) => {
    if (!isObject(entry)) fail(`${path}[${i}] must be an object`);
    const id = requireString(entry.id, `${path}[${i}].id`);
    if (seen.has(id)) fail(`${path} has duplicate id "${id}"`);
    seen.add(id);
    return { id, when: validateCondition(entry.when, statementIds, `${path}[${i}].when`) };
  });
}

export function parseSnapshotRules(raw: unknown): SnapshotRules {
  if (!isObject(raw)) fail('rules must be an object');
  const version = requireString(raw.version, 'version');
  const date = requireString(raw.date, 'date');

  if (!Array.isArray(raw.topics) || raw.topics.length !== TOPIC_IDS.length || !raw.topics.every(isTopic)) {
    fail(`topics must list each of ${TOPIC_IDS.join(', ')} once`);
  }
  const topics = raw.topics as TopicId[];
  if (new Set(topics).size !== topics.length) fail('topics has duplicates');

  if (!isObject(raw.statements)) fail('statements must be an object');
  const statementIds = new Set<StatementId>();
  const statements = {} as Record<TopicId, StatementId[]>;
  for (const topic of topics) {
    const list = raw.statements[topic];
    if (!Array.isArray(list) || list.length === 0) fail(`statements.${topic} must be a non-empty array`);
    for (const id of list) {
      const s = requireString(id, `statements.${topic}[]`);
      if (statementIds.has(s)) fail(`statement "${s}" appears twice`);
      statementIds.add(s);
    }
    statements[topic] = list as StatementId[];
  }

  if (!isObject(raw.answerPoints)) fail('answerPoints must be an object');
  const answerPoints = {} as SnapshotRules['answerPoints'];
  let lastPoints = -Infinity;
  for (const a of SCALE_ANSWERS) {
    const p = raw.answerPoints[a];
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 0) fail(`answerPoints.${a} must be a non-negative integer`);
    if (p <= lastPoints) fail('answerPoints must increase from never to almostAlways');
    lastPoints = p;
    answerPoints[a] = p;
  }

  const pnts = raw.preferNotToSay;
  if (!isObject(pnts) || !Array.isArray(pnts.allowedFor) || typeof pnts.points !== 'number') {
    fail('preferNotToSay needs allowedFor[] and points');
  }
  for (const s of pnts.allowedFor) {
    if (typeof s !== 'string' || !statementIds.has(s)) fail(`preferNotToSay.allowedFor has unknown statement "${String(s)}"`);
  }

  // Area word bands must cover every possible topic score exactly once.
  if (!Array.isArray(raw.areaWords) || raw.areaWords.length === 0) fail('areaWords must be a non-empty array');
  const areaWords = raw.areaWords.map((b, i) => {
    if (!isObject(b) || typeof b.min !== 'number' || typeof b.max !== 'number' || b.min > b.max) {
      fail(`areaWords[${i}] needs min <= max`);
    }
    return { min: b.min, max: b.max, key: requireString(b.key, `areaWords[${i}].key`) };
  });
  const maxPoints = answerPoints.almostAlways;
  for (const topic of topics) {
    const maxScore = statements[topic].length * maxPoints;
    for (let score = 0; score <= maxScore; score++) {
      const hits = areaWords.filter((b) => score >= b.min && score <= b.max).length;
      if (hits !== 1) fail(`areaWords must cover score ${score} exactly once (found ${hits})`);
    }
  }

  const topicOrderList = (v: unknown, path: string): TopicId[] => {
    if (!Array.isArray(v) || v.length !== topics.length || !v.every(isTopic) || new Set(v).size !== v.length) {
      fail(`${path} must list each topic once`);
    }
    return v as TopicId[];
  };

  const hw = raw.herWords;
  if (!isObject(hw)) fail('herWords must be an object');
  if (typeof hw.max !== 'number' || !Number.isInteger(hw.max) || hw.max < 1) fail('herWords.max must be a positive integer');
  if (!Array.isArray(hw.answers) || hw.answers.length === 0 || !hw.answers.every(isScaleAnswer) || new Set(hw.answers).size !== hw.answers.length) {
    fail('herWords.answers must be a non-empty list of scale answers');
  }
  const hwAnswers = hw.answers as SnapshotRules['herWords']['answers'];
  for (let i = 1; i < hwAnswers.length; i++) {
    if (answerPoints[hwAnswers[i]!] >= answerPoints[hwAnswers[i - 1]!]) fail('herWords.answers must go from strongest to weakest');
  }
  const herWords = { max: hw.max, answers: hwAnswers, tieOrder: topicOrderList(hw.tieOrder, 'herWords.tieOrder') };

  const fr = raw.framing;
  if (!isObject(fr)) fail('framing must be an object');
  if (!isScaleAnswer(fr.countAnswer)) fail('framing.countAnswer must be a scale answer');
  const framing = { countAnswer: fr.countAnswer, tieOrder: topicOrderList(fr.tieOrder, 'framing.tieOrder') };

  if (!isObject(raw.roles)) fail('roles must be an object');
  const noneId = requireString(raw.roles.noneId, 'roles.noneId');
  if (!Array.isArray(raw.roles.ids) || raw.roles.ids.length === 0) fail('roles.ids must be a non-empty array');
  const roleIds = raw.roles.ids.map((r, i) => requireString(r, `roles.ids[${i}]`));
  if (new Set(roleIds).size !== roleIds.length) fail('roles.ids has duplicates');
  if (!roleIds.includes(noneId)) fail('roles.ids must include roles.noneId');

  const patterns = validateRuleList(raw.patterns, statementIds, 'patterns');
  // The scorer must always return a pattern ("Otherwise" in 4.3).
  const lastPattern = patterns[patterns.length - 1];
  if (!lastPattern || !('always' in lastPattern.when)) fail('the last pattern must be { "always": true }');

  if (typeof raw.maxLinks !== 'number' || !Number.isInteger(raw.maxLinks) || raw.maxLinks < 0) {
    fail('maxLinks must be a non-negative integer');
  }
  const links = validateRuleList(raw.links, statementIds, 'links');
  const quietPlaceQuestion = validateCondition(raw.quietPlaceQuestion, statementIds, 'quietPlaceQuestion');

  return {
    version,
    date,
    topics,
    statements,
    answerPoints,
    preferNotToSay: { allowedFor: pnts.allowedFor as StatementId[], points: pnts.points },
    areaWords,
    herWords,
    framing,
    roles: { ids: roleIds, noneId },
    patterns,
    maxLinks: raw.maxLinks,
    links,
    quietPlaceQuestion,
  };
}

export function parseSnapshotSafetyRules(raw: unknown, snapshotRules: SnapshotRules): SnapshotSafetyRules {
  if (!isObject(raw)) fail('safety rules must be an object');
  const statementIds = new Set(Object.values(snapshotRules.statements).flat());
  if (!isObject(raw.rules)) fail('safety rules need a rules object');
  const after = raw.afterSafetyYes;
  if (!isObject(after) || !(AFTER_SAFETY_YES_CLOSE as readonly unknown[]).includes(after.onClose)) {
    fail(`safety.afterSafetyYes.onClose must be one of ${AFTER_SAFETY_YES_CLOSE.join(', ')}`);
  }
  return {
    version: requireString(raw.version, 'safety.version'),
    date: requireString(raw.date, 'safety.date'),
    status: requireString(raw.status, 'safety.status'),
    rules: {
      showSafetyQuestion: validateCondition(raw.rules.showSafetyQuestion, statementIds, 'safety.rules.showSafetyQuestion'),
      stopPersonalisation: validateCondition(raw.rules.stopPersonalisation, statementIds, 'safety.rules.stopPersonalisation'),
    },
    afterSafetyYes: { onClose: after.onClose as SnapshotSafetyRules['afterSafetyYes']['onClose'] },
  };
}
