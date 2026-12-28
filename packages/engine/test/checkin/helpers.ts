import rulesJson from '../../../../content/checkin-rules.json';
import safetyJson from '../../../../content/safety-checkin.json';
import matrixJson from '../../../../content/reason-matrix.json';
import {
  parseCheckinRules,
  parseCheckinSafetyRules,
  parseReasonMatrix,
  type AfterCheckinInput,
  type CardMeta,
  type CheckinRecord,
  type CheckinValues,
  type StepContext,
  type TopicId,
} from '../../src/index.js';

export const rules = parseCheckinRules(rulesJson);
export const matrix = parseReasonMatrix(matrixJson);
export const safety = parseCheckinSafetyRules(safetyJson, rules, matrix);

/** Test card only (not real card data). */
export const card = (over: Partial<CardMeta> = {}): CardMeta => ({ id: 'C06', title: 'Breathe slowly', check: 'Test question?', themes: ['sleep'], checkWhen: 'next', opts: null, na: false, ...over });

export const step = (over: Partial<StepContext> = {}): StepContext => ({
  cardId: 'C06',
  topic: 'sleep',
  startLocalDate: '2027-02-01',
  card: card(),
  answeredTimings: [],
  ...over,
});

export const values = (over: Partial<CheckinValues> = {}): CheckinValues => ({
  dayRating: 2,
  tried: 'yes',
  barrier: null,
  topicAnswer: 2,
  wakings: 0,
  reasons: [],
  otherTopics: [],
  unusualBleeding: false,
  unusualReport: null,
  ...over,
});

export const rec = (localDate: string, over: Partial<CheckinValues> = {}, topic: TopicId = 'sleep'): CheckinRecord => ({
  localDate,
  topic,
  values: values(over),
});

export const after = (over: Partial<AfterCheckinInput> = {}): AfterCheckinInput => ({
  today: '2027-02-10',
  now: new Date('2027-02-10T12:00:00Z'),
  topic: 'sleep',
  history: [],
  warnings: [],
  safetyQuestionAnsweredToday: false,
  plan: 'free',
  offersInWindow: 0,
  offerAlreadyShownToday: false,
  ...over,
});
