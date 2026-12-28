import { RulesError } from '../snapshot/rules.js';
import { TOPIC_IDS, type TopicId } from '../snapshot/types.js';
import type { CardMeta, CheckinRules, CheckinSafetyRules, ReasonEntry, ReasonMatrix, ReasonWarningRule } from './types.js';

/**
 * Validates the check-in content files. A bad edit fails at load time (the server does not
 * start) instead of asking wrong questions or missing a safety route.
 */

function fail(message: string): never {
  throw new RulesError(message);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string' || v.length === 0) fail(`${path} must be a non-empty string`);
  return v;
}

function int(v: unknown, path: string, min = 0): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min) fail(`${path} must be an integer >= ${min}`);
  return v;
}

function ids(v: unknown, path: string, opts: { length?: number; allowEmpty?: boolean } = {}): string[] {
  if (!Array.isArray(v) || (!opts.allowEmpty && v.length === 0)) fail(`${path} must be a non-empty array`);
  const list = v.map((x, i) => str(x, `${path}[${i}]`));
  if (new Set(list).size !== list.length) fail(`${path} has duplicates`);
  if (opts.length !== undefined && list.length !== opts.length) fail(`${path} must have ${opts.length} entries`);
  return list;
}

function isTopic(v: unknown): v is TopicId {
  return typeof v === 'string' && (TOPIC_IDS as readonly string[]).includes(v);
}

function topic(v: unknown, path: string): TopicId {
  if (!isTopic(v)) fail(`${path} must be a topic`);
  return v;
}

export function parseReasonMatrix(raw: unknown): ReasonMatrix {
  if (!isObject(raw)) fail('reason matrix must be an object');
  if (!isObject(raw.topics)) fail('reason matrix needs topics');
  const topics = {} as Record<TopicId, ReasonEntry[]>;
  for (const t of TOPIC_IDS) {
    const list = raw.topics[t];
    if (!Array.isArray(list) || list.length === 0) fail(`topics.${t} must be a non-empty array`);
    const seen = new Set<string>();
    topics[t] = list.map((e, i) => {
      const p = `topics.${t}[${i}]`;
      if (!isObject(e)) fail(`${p} must be an object`);
      const id = str(e.id, `${p}.id`);
      if (seen.has(id)) fail(`topics.${t} has duplicate reason "${id}"`);
      seen.add(id);
      if (e.countsAsReason !== undefined && typeof e.countsAsReason !== 'boolean') fail(`${p}.countsAsReason must be boolean`);
      return { id, cards: ids(e.cards, `${p}.cards`), countsAsReason: e.countsAsReason !== false };
    });
  }
  return { version: str(raw.version, 'version'), date: str(raw.date, 'date'), topics };
}

export function parseCheckinRules(raw: unknown): CheckinRules {
  if (!isObject(raw)) fail('check-in rules must be an object');
  const tried = ids(raw.tried, 'tried');
  const barrierWhenTried = str(raw.barrierWhenTried, 'barrierWhenTried');
  if (!tried.includes(barrierWhenTried)) fail('barrierWhenTried must be one of tried');
  // The stored types use these exact ids (vault CheckinPayload).
  if (tried.join() !== 'yes,partly,no') fail('tried must be ["yes", "partly", "no"]');

  if (!isObject(raw.topicQuestion)) fail('topicQuestion must be an object');
  const topicQuestion = {} as Record<TopicId, string[]>;
  for (const t of TOPIC_IDS) topicQuestion[t] = ids(raw.topicQuestion[t], `topicQuestion.${t}`, { length: 4 });

  const w = raw.wakings;
  if (!isObject(w)) fail('wakings must be an object');
  const wakingOptions = ids(w.options, 'wakings.options', { length: 4 });
  const reasonsFromValue = int(w.reasonsFromValue, 'wakings.reasonsFromValue');
  if (reasonsFromValue > 3) fail('wakings.reasonsFromValue must be 0-3');

  const tl = raw.triedLastNightCards;
  if (!isObject(tl)) fail('triedLastNightCards must be an object');

  const cq = raw.cardQuestion;
  if (!isObject(cq) || !isObject(cq.offsetDays)) fail('cardQuestion needs offsetDays');

  const dtz = raw.dayTimeZone;
  if (!isObject(dtz) || (dtz.value !== 'snapshot' && dtz.value !== 'phone')) fail('dayTimeZone.value must be "snapshot" or "phone"');

  const pattern = raw.pattern;
  const mm = raw.membershipMessage;
  if (!isObject(pattern) || !isObject(mm)) fail('pattern and membershipMessage must be objects');

  return {
    version: str(raw.version, 'version'),
    date: str(raw.date, 'date'),
    dayTimeZone: dtz.value,
    dayRating: ids(raw.dayRating, 'dayRating', { length: 5 }),
    tried,
    barrierWhenTried,
    barriers: ids(raw.barriers, 'barriers'),
    topicQuestion,
    wakings: { topic: topic(w.topic, 'wakings.topic'), options: wakingOptions, reasonsFromValue },
    anythingElseExtras: ids(raw.anythingElseExtras, 'anythingElseExtras', { allowEmpty: true }),
    triedLastNightCards: { status: str(tl.status, 'triedLastNightCards.status'), cardIds: ids(tl.cardIds, 'triedLastNightCards.cardIds', { allowEmpty: true }) },
    cardQuestion: {
      offsetDays: { next: int(cq.offsetDays.next, 'cardQuestion.offsetDays.next', 1), day3: int(cq.offsetDays.day3, 'cardQuestion.offsetDays.day3', 1) },
      maxDelayDays: int(cq.maxDelayDays, 'cardQuestion.maxDelayDays'),
      defaultOptions: ids(cq.defaultOptions, 'cardQuestion.defaultOptions'),
      didntHappenOption: str(cq.didntHappenOption, 'cardQuestion.didntHappenOption'),
    },
    pattern: { minCount: int(pattern.minCount, 'pattern.minCount', 1), windowDays: int(pattern.windowDays, 'pattern.windowDays', 1) },
    membershipMessage: { maxPerWindow: int(mm.maxPerWindow, 'membershipMessage.maxPerWindow'), windowDays: int(mm.windowDays, 'membershipMessage.windowDays', 1) },
  };
}

export function parseCheckinSafetyRules(raw: unknown, rules: CheckinRules, matrix: ReasonMatrix): CheckinSafetyRules {
  if (!isObject(raw)) fail('check-in safety rules must be an object');
  const v = raw.veryLowStreak;
  if (!isObject(v)) fail('veryLowStreak must be an object');
  if (typeof v.askSafetyQuestion !== 'boolean') fail('veryLowStreak.askSafetyQuestion must be boolean');
  const length = int(v.length, 'veryLowStreak.length', 1);
  const withinDays = int(v.withinDays, 'veryLowStreak.withinDays', 1);
  // One check-in per day, so a shorter window could never hold the streak and 6a would never be asked.
  if (withinDays < length) fail('veryLowStreak.withinDays must be at least veryLowStreak.length');
  const dayRatingAtMost = int(v.dayRatingAtMost, 'veryLowStreak.dayRatingAtMost');
  if (dayRatingAtMost >= rules.dayRating.length) fail('veryLowStreak.dayRatingAtMost is out of range');

  if (!Array.isArray(raw.reasonWarnings)) fail('reasonWarnings must be an array');
  const reasonWarnings = raw.reasonWarnings.map((r, i): ReasonWarningRule => {
    const p = `reasonWarnings[${i}]`;
    if (!isObject(r)) fail(`${p} must be an object`);
    const t = topic(r.topic, `${p}.topic`);
    const reason = str(r.reason, `${p}.reason`);
    const entry = matrix.topics[t].find((e) => e.id === reason);
    if (!entry) fail(`${p}.reason "${reason}" is not a ${t} reason in the matrix`);
    const minWakings = r.minWakings === null ? null : int(r.minWakings, `${p}.minWakings`);
    if (minWakings !== null && minWakings > 3) fail(`${p}.minWakings must be 0-3 or null`);
    return {
      warning: str(r.warning, `${p}.warning`),
      topic: t,
      reason,
      minWakings,
      minNights: int(r.minNights, `${p}.minNights`, 1),
      windowDays: int(r.windowDays, `${p}.windowDays`, 1),
    };
  });
  const warningIds = [str(v.warning, 'veryLowStreak.warning'), ...reasonWarnings.map((r) => r.warning)];
  if (new Set(warningIds).size !== warningIds.length) fail('warning ids must be unique');

  return {
    version: str(raw.version, 'version'),
    date: str(raw.date, 'date'),
    status: str(raw.status, 'status'),
    veryLowStreak: {
      warning: warningIds[0]!,
      dayRatingAtMost,
      length,
      withinDays,
      askSafetyQuestion: v.askSafetyQuestion,
      safetyQuestionRepeatDays: int(v.safetyQuestionRepeatDays, 'veryLowStreak.safetyQuestionRepeatDays', 1),
    },
    reasonWarnings,
    warningRepeatDays: int(raw.warningRepeatDays, 'warningRepeatDays', 1),
  };
}

/** Every warning id the rules can raise (resource keys, warning_state.warning_type). */
export function warningIds(safety: CheckinSafetyRules): string[] {
  return [safety.veryLowStreak.warning, ...safety.reasonWarnings.map((r) => r.warning)];
}

/**
 * Card catalog: the structured fields from the card JSON (brief 5.1, source 4). Only the fields
 * the check-in needs are read; the step engine will read the rest.
 */
export function parseCardCatalog(raw: unknown): CardMeta[] {
  const list = isObject(raw) ? raw.cards : raw;
  if (!Array.isArray(list)) fail('card catalog must be an array or { cards: [] }');
  const seen = new Set<string>();
  return list.map((c, i) => {
    const p = `cards[${i}]`;
    if (!isObject(c)) fail(`${p} must be an object`);
    const id = str(c.id, `${p}.id`);
    if (seen.has(id)) fail(`duplicate card "${id}"`);
    seen.add(id);
    if (!Array.isArray(c.themes) || c.themes.length === 0) fail(`${p}.themes must be a non-empty array`);
    const themes = c.themes.map((t, j) => topic(t, `${p}.themes[${j}]`));
    const checkWhen = c.checkWhen ?? null;
    if (checkWhen !== null && checkWhen !== 'next' && checkWhen !== 'day3' && checkWhen !== 'week') fail(`${p}.checkWhen must be next, day3 or week`);
    const opts = c.opts === undefined || c.opts === null ? null : ids(c.opts, `${p}.opts`);
    if (c.na !== undefined && typeof c.na !== 'boolean') fail(`${p}.na must be boolean`);
    return { id, themes, checkWhen, opts, na: c.na === true };
  });
}
