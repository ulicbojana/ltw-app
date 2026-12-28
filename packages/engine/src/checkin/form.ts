import { TOPIC_IDS, type TopicId } from '../snapshot/types.js';
import { addDays, daysBetween, dayNumber, type LocalDate } from './dates.js';
import type {
  CardQuestionTiming,
  CheckinAnswers,
  CheckinForm,
  CheckinRules,
  CheckinValues,
  ReasonMatrix,
  StepContext,
} from './types.js';
import { UNUSUAL_REPORTS } from './types.js';

export class CheckinInputError extends Error {
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'CheckinInputError';
  }
}

/**
 * Card question timing (brief 6.2). The card asks once per step, at its `checkWhen`:
 * next = day 2 (the first day after the day she got the step), day3 = day 3. A missed check-in
 * moves the question to the next one, at most `maxDelayDays` later; after that it is skipped.
 * `week` is asked in the weekly review, never in the check-in.
 *
 * Reading used here (README check-in question 20): the target day is counted from the step's
 * start date, and the question goes to the first check-in on or after it.
 */
export function cardQuestionDue(step: StepContext, today: LocalDate, rules: CheckinRules): CardQuestionTiming | null {
  const card = step.card;
  if (!card || card.checkWhen === 'week') return null;
  if (step.answeredTimings.includes(card.checkWhen)) return null;
  const target = addDays(step.startLocalDate, rules.cardQuestion.offsetDays[card.checkWhen]);
  const late = daysBetween(target, today);
  return late >= 0 && late <= rules.cardQuestion.maxDelayDays ? card.checkWhen : null;
}

/** What today's check-in asks (brief 6.1). Pure: the server passes in her step and dates. */
export function checkinForm(
  input: { day1: LocalDate; today: LocalDate; step: StepContext },
  rules: CheckinRules,
  matrix: ReasonMatrix,
): CheckinForm {
  const { step, today } = input;
  const topic = step.topic;
  const timing = cardQuestionDue(step, today, rules);
  const card = step.card;
  let cardQuestion: CheckinForm['cardQuestion'] = null;
  if (timing && card) {
    const options = [...rules.cardQuestion.defaultOptions];
    if (card.na) options.push(rules.cardQuestion.didntHappenOption);
    cardQuestion = { timing, options, question: card.check, labels: card.opts };
  }
  return {
    localDate: today,
    dayNumber: dayNumber(input.day1, today),
    topic,
    cardId: step.cardId,
    cardTitle: card?.title ?? null,
    triedWhen: rules.triedLastNightCards.cardIds.includes(step.cardId) ? 'last_night' : 'yesterday',
    dayRating: rules.dayRating,
    tried: rules.tried,
    barrierWhenTried: rules.barrierWhenTried,
    barriers: rules.barriers,
    topicOptions: rules.topicQuestion[topic],
    wakings: topic === rules.wakings.topic ? { options: rules.wakings.options, reasonsFromValue: rules.wakings.reasonsFromValue } : null,
    reasons: matrix.topics[topic].map((r) => r.id),
    cardQuestion,
    otherTopics: TOPIC_IDS.filter((t) => t !== topic),
    otherTopicOptions: Object.fromEntries(TOPIC_IDS.filter((t) => t !== topic).map((t) => [t, rules.topicQuestion[t]])),
    extras: rules.anythingElseExtras,
  };
}

function indexIn(list: string[], value: unknown, field: string): number {
  const i = typeof value === 'string' ? list.indexOf(value) : -1;
  if (i < 0) throw new CheckinInputError(field, `${field} is not one of the options`);
  return i;
}

/**
 * Checks answers against today's form and turns option ids into stored values.
 * Required (brief 6.1): day rating, tried, the topic question, and for Sleep the wakings.
 * Everything else is optional. Throws CheckinInputError for anything not in the form.
 */
export function validateCheckin(
  answers: CheckinAnswers,
  form: CheckinForm,
): { values: CheckinValues; cardAnswer: { timing: CardQuestionTiming; answer: string } | null } {
  const dayRating = indexIn(form.dayRating, answers.dayRating, 'dayRating') as CheckinValues['dayRating'];
  const triedIdx = indexIn(form.tried, answers.tried, 'tried');
  const tried = form.tried[triedIdx] as CheckinValues['tried'];

  let barrier: string | null = null;
  if (answers.barrier !== undefined && answers.barrier !== null) {
    if (tried !== form.barrierWhenTried) throw new CheckinInputError('barrier', 'barrier is only asked after No');
    barrier = form.barriers[indexIn(form.barriers, answers.barrier, 'barrier')]!;
  }

  const topicAnswer = indexIn(form.topicOptions, answers.topicAnswer, 'topicAnswer') as CheckinValues['topicAnswer'];

  let wakings: CheckinValues['wakings'] = null;
  if (form.wakings) {
    wakings = indexIn(form.wakings.options, answers.wakings, 'wakings') as NonNullable<CheckinValues['wakings']>;
  } else if (answers.wakings !== undefined && answers.wakings !== null) {
    throw new CheckinInputError('wakings', 'wakings are only asked for Sleep');
  }

  const reasons = answers.reasons ?? [];
  if (reasons.length > 0) {
    // Sleep: reasons only when she woke at least once (brief 6.1).
    if (form.wakings && (wakings ?? 0) < form.wakings.reasonsFromValue) {
      throw new CheckinInputError('reasons', 'reasons are only asked when she woke in the night');
    }
    for (const r of reasons) if (!form.reasons.includes(r)) throw new CheckinInputError('reasons', 'unknown reason');
    if (new Set(reasons).size !== reasons.length) throw new CheckinInputError('reasons', 'duplicate reason');
  }
  // Keep matrix order so the stored value does not depend on tap order.
  const orderedReasons = form.reasons.filter((r) => reasons.includes(r));

  let cardAnswer: { timing: CardQuestionTiming; answer: string } | null = null;
  if (answers.cardAnswer !== undefined && answers.cardAnswer !== null) {
    if (!form.cardQuestion) throw new CheckinInputError('cardAnswer', 'no card question today');
    indexIn(form.cardQuestion.options, answers.cardAnswer, 'cardAnswer');
    cardAnswer = { timing: form.cardQuestion.timing, answer: answers.cardAnswer };
  }

  const otherTopics: CheckinValues['otherTopics'] = [];
  const seen = new Set<TopicId>();
  for (const o of answers.otherTopics ?? []) {
    if (!form.otherTopics.includes(o.topic) || seen.has(o.topic)) throw new CheckinInputError('otherTopics', 'topic not offered');
    seen.add(o.topic);
    const v = indexIn(form.otherTopicOptions[o.topic] ?? [], o.answer, 'otherTopics') as 0 | 1 | 2 | 3;
    otherTopics.push({ topic: o.topic, answer: v });
  }

  const unusualBleeding = answers.unusualBleeding === true;
  if (unusualBleeding && !form.extras.includes('unusual_bleeding')) throw new CheckinInputError('unusualBleeding', 'not offered');

  const unusualReport = answers.unusualReport ?? null;
  if (unusualReport !== null && !UNUSUAL_REPORTS.includes(unusualReport)) throw new CheckinInputError('unusualReport', 'unknown report');

  return {
    values: {
      dayRating,
      tried,
      barrier,
      topicAnswer,
      wakings,
      reasons: orderedReasons,
      otherTopics: TOPIC_IDS.flatMap((t) => otherTopics.filter((o) => o.topic === t)),
      unusualBleeding,
      unusualReport,
    },
    cardAnswer,
  };
}

/** Turns stored values back into option ids (to prefill an edit of today's check-in). */
export function answersFromValues(values: CheckinValues, form: CheckinForm, rules: CheckinRules, cardAnswer: string | null): CheckinAnswers {
  return {
    dayRating: form.dayRating[values.dayRating]!,
    tried: values.tried,
    barrier: values.barrier,
    topicAnswer: form.topicOptions[values.topicAnswer]!,
    wakings: form.wakings && values.wakings !== null ? form.wakings.options[values.wakings]! : null,
    reasons: values.reasons.filter((r) => form.reasons.includes(r)),
    cardAnswer,
    otherTopics: values.otherTopics.map((o) => ({ topic: o.topic, answer: rules.topicQuestion[o.topic][o.answer]! })),
    unusualBleeding: values.unusualBleeding,
    unusualReport: values.unusualReport,
  };
}
