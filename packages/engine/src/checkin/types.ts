import type { TopicId } from '../snapshot/types.js';
import type { LocalDate } from './dates.js';

/**
 * Types for the daily check-in (brief 6.1, 6.2, 6.4) and the safety routes while she uses the
 * app (brief 8.3). Ids only; every label comes from resource files.
 */

export interface ReasonEntry {
  id: string;
  /** Card ids in matrix order (place in scoring, brief 5.3). */
  cards: string[];
  /** false for "Not sure": never a pattern, never a reason (CLAUDE.md rule 13). */
  countsAsReason: boolean;
}

/** content/reason-matrix.json (brief 5.6). */
export interface ReasonMatrix {
  version: string;
  date: string;
  topics: Record<TopicId, ReasonEntry[]>;
}

export type CardQuestionTiming = 'next' | 'day3' | 'week';

/** content/checkin-rules.json. */
export interface CheckinRules {
  version: string;
  date: string;
  /** Which zone counts her days and reminders: where she did the Snapshot, or the phone's (plan Q6). */
  dayTimeZone: 'snapshot' | 'phone';
  /** Index = value 0-4. */
  dayRating: string[];
  tried: string[];
  barrierWhenTried: string;
  barriers: string[];
  /** Index = value 0-3. */
  topicQuestion: Record<TopicId, string[]>;
  wakings: { topic: TopicId; options: string[]; reasonsFromValue: number };
  anythingElseExtras: string[];
  triedLastNightCards: { status: string; cardIds: string[] };
  cardQuestion: {
    offsetDays: Record<'next' | 'day3', number>;
    maxDelayDays: number;
    defaultOptions: string[];
    didntHappenOption: string;
  };
  pattern: { minCount: number; windowDays: number };
  membershipMessage: { maxPerWindow: number; windowDays: number };
}

export interface ReasonWarningRule {
  warning: string;
  topic: TopicId;
  reason: string;
  /** Wakings value (0-3) the night must reach, or null for any. */
  minWakings: number | null;
  minNights: number;
  windowDays: number;
}

/** content/safety-checkin.json, [PROVISIONAL] (brief 8.3). */
export interface CheckinSafetyRules {
  version: string;
  date: string;
  status: string;
  veryLowStreak: {
    warning: string;
    dayRatingAtMost: number;
    length: number;
    withinDays: number;
    askSafetyQuestion: boolean;
    safetyQuestionRepeatDays: number;
  };
  reasonWarnings: ReasonWarningRule[];
  warningRepeatDays: number;
}

/** The fields of a card that the check-in needs (brief 5.1; JSON field names). The whole card is `Card` in ../step. */
export interface CardMeta {
  id: string;
  title: string;
  themes: TopicId[];
  /** Card question timing. */
  checkWhen: CardQuestionTiming;
  /** The card question. */
  check: string;
  /** Answer texts, better first; null = default Easier · Same · Harder. Answers are stored by position, not by text. */
  opts: string[] | null;
  /** Also offers "It didn't happen". */
  na: boolean;
}

/** Her current step, as the check-in sees it. */
export interface StepContext {
  cardId: string;
  topic: TopicId;
  startLocalDate: LocalDate;
  /** null when the card is not in the card catalog (no card question then). */
  card: CardMeta | null;
  /** Timings already answered for this step. */
  answeredTimings: CardQuestionTiming[];
}

/** What the check-in asks today. Ids only. */
export interface CheckinForm {
  localDate: LocalDate;
  dayNumber: number;
  topic: TopicId;
  cardId: string;
  /** From the card data; null when the card is no longer in the catalog. */
  cardTitle: string | null;
  /** "yesterday", or "last night" for evening and night cards. */
  triedWhen: 'yesterday' | 'last_night';
  dayRating: string[];
  tried: string[];
  barrierWhenTried: string;
  barriers: string[];
  topicOptions: string[];
  /** Sleep only (required there). */
  wakings: { options: string[]; reasonsFromValue: number } | null;
  reasons: string[];
  /**
   * `options` are ids (cardQuestion.defaultOptions, then "It didn't happen"); `labels` are the
   * card's own answer texts for the first ones, or null for the default texts.
   */
  cardQuestion: { timing: CardQuestionTiming; options: string[]; question: string; labels: string[] | null } | null;
  /** "Anything else today?": topics other than hers, then extras (Unusual bleeding). */
  otherTopics: TopicId[];
  /** The one short question of each other topic (same answers as the topic question). */
  otherTopicOptions: Partial<Record<TopicId, string[]>>;
  extras: string[];
}

/** What the phone sends. Option ids, as in the form. */
export interface CheckinAnswers {
  dayRating: string;
  tried: string;
  barrier?: string | null;
  topicAnswer: string;
  wakings?: string | null;
  reasons?: string[];
  cardAnswer?: string | null;
  otherTopics?: { topic: TopicId; answer: string }[];
  unusualBleeding?: boolean;
  unusualReport?: UnusualReport | null;
}

export type UnusualReport = 'bleeding' | 'lump' | 'weight_loss' | 'something_else';
export const UNUSUAL_REPORTS: readonly UnusualReport[] = ['bleeding', 'lump', 'weight_loss', 'something_else'];

/** A saved check-in as stored (values, not labels). Matches the vault CheckinPayload. */
export interface CheckinValues {
  dayRating: 0 | 1 | 2 | 3 | 4;
  tried: 'yes' | 'partly' | 'no';
  barrier: string | null;
  topicAnswer: 0 | 1 | 2 | 3;
  wakings: 0 | 1 | 2 | 3 | null;
  reasons: string[];
  otherTopics: { topic: TopicId; answer: 0 | 1 | 2 | 3 }[];
  unusualBleeding: boolean;
  unusualReport: UnusualReport | null;
}

export interface CheckinRecord {
  localDate: LocalDate;
  topic: TopicId;
  values: CheckinValues;
}

export interface WarningStateInput {
  warning: string;
  lastShownAt: Date;
  closed: boolean;
}

export interface AfterCheckinInput {
  today: LocalDate;
  now: Date;
  topic: TopicId;
  /** Her check-ins, today's included (any order). */
  history: CheckinRecord[];
  warnings: WarningStateInput[];
  /** Date of the check-in where she last answered 6a (that she answered, never what). */
  lastSafetyQuestionOn: LocalDate | null;
  plan: 'free' | 'member';
  /** Membership messages (offers) shown in the last window (brief 6.4 cap). */
  offersInWindow: number;
  /** An offer was already shown for today's check-in (an edit must not add another). */
  offerAlreadyShownToday: boolean;
}

export interface PatternResult {
  topic: TopicId;
  reason: string;
  n: number;
  m: number;
  unit: 'nights' | 'days';
}

/**
 * After the check-in (screen 20). Safety comes first (CLAUDE.md rule 5): the phone shows
 * `safety` before `pattern` and `offer`.
 */
export interface AfterCheckinResult {
  safety: {
    askSafetyQuestion: boolean;
    /** Warnings whose rule holds today. */
    firing: string[];
    /** Warnings to show now (firing and not shown in the last repeat window). */
    show: string[];
  };
  pattern: PatternResult | null;
  offer: boolean;
  /** What fired and why; goes to the decision log (CLAUDE.md rule 6). */
  log: {
    checkinRulesVersion: string;
    safetyRulesVersion: string;
    matrixVersion: string;
    veryLowStreak: { dates: LocalDate[]; fired: boolean; lastSafetyQuestionOn: LocalDate | null };
    reasonWarnings: { warning: string; nights: number; fired: boolean }[];
    patternCounts: Record<string, number>;
    window: { from: LocalDate; to: LocalDate; checkins: number };
  };
}
