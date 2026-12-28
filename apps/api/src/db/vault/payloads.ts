import type { Answer, FramedTopic, SnapshotSafety, StatementId, StepDecision, StepVersion, TopicId } from '@ltw/engine';

/**
 * What each encrypted vault column holds. These are stored as JSON inside a sealed
 * payload, so adding an optional field needs no migration. Values are ids, never text
 * (texts live in resource files).
 *
 * Fields still waiting on decisions are marked; nothing here decides them.
 */

/** snapshot.payload_enc (brief 4, 10.3: answers, scores, pattern, links). */
export interface SnapshotPayload {
  answers: Record<StatementId, Answer>;
  /** Screen 9a role ids (`roles.ids` in content/snapshot-rules.json). Kept so the step engine can use them later (not in v1). */
  roles: string[];
  /** Screen 9a, id from content/snapshot-options.json. */
  periods: string;
  /** Screen 9b ids; used only for the treatment note (brief 5.5). */
  treatments: string[];
  /** Screen 10: ticked items and their outcome (null = no outcome question). The step engine works out which cards they remove (brief 4.5). */
  tried: Record<string, string | null>;
  /** Fits her life: time, energy, quiet place (brief 5.3, 5.4). Ids from the rules. */
  fitsLife: { minutes: number; energy: string; quietPlace: boolean | null };
  topicScores: Record<TopicId, number>;
  areaWords: Record<TopicId, string>;
  /** At most three, ordered by the rules (`herWords`). */
  herWords: StatementId[];
  unanswered: StatementId[];
  pattern: string;
  links: string[];
  /** Screen 13 framing and the rule that decided it. */
  framedTopic: FramedTopic;
  /** Safety flags from the Snapshot rules (brief 8.2). */
  safety: SnapshotSafety;
  /** Cards rejected before saving ("I've tried this before", "Not for me right now"). */
  rejectedBeforeSave: { cardId: string; kind: 'tried_before' | 'not_for_me' }[];
}

/** decision_log.details_enc (brief 5, CLAUDE.md rule 6). Display in the console: [QUESTION Q5]. */
export type DecisionDetailsPayload = SnapshotDecisionDetails | StepDecisionDetails | RuleDecisionDetails;

/** The Snapshot result (kind snapshot): what she was shown on screen 12 and what it came from. */
export interface SnapshotDecisionDetails {
  /** sha256 of the canonical engine input. */
  inputsDigest: string;
  source: 'snapshot';
  /** When the server computed the result, before the account existed (plan Q2). */
  completedAt: string;
  safety: SnapshotSafety;
  topicScores: Record<TopicId, number>;
  outcome: { pattern: string; links: string[]; framedTopic: FramedTopic; herWords: StatementId[] };
}

/** A step decision (kinds first_step, new_step, review_step). */
export interface StepDecisionDetails {
  /** sha256 of the canonical engine input, so a replay can prove "same inputs". */
  inputsDigest: string;
  /** Cards that passed the filters with their points, best first; the first one was chosen. */
  candidates: StepDecision['log']['candidates'];
  /** Cards in play that were removed, and by which filters. */
  filtered: StepDecision['log']['filtered'];
  tie: StepDecision['log']['tie'];
  reasonKey: string;
  version: StepVersion;
}

/**
 * A rule decision after a check-in (kinds safety, pattern, offer): what was counted, which
 * rules fired and with which content versions, so any message can be explained (CLAUDE.md rule 6).
 */
export interface RuleDecisionDetails {
  /** sha256 of the canonical rule input. */
  inputsDigest: string;
  source: 'checkin';
  checkinDate: string;
  /** What the rules counted (engine AfterCheckinResult.log). */
  counted: Record<string, unknown>;
  /** What she was shown. */
  outcome: { askSafetyQuestion: boolean; warningsShown: string[]; pattern: { reason: string; n: number; m: number } | null; offer: boolean };
}

/** step.payload_enc. */
export interface StepPayload {
  /** "Chosen for you because…" (brief 5.4): `statement:s1`, `topic:sleep`, `diary:felt_hot`, `time` or `fallback`. */
  reasonKey: string;
  /** Review outcome that ended the step, if any (brief 7.1). */
  outcome: string | null;
}

export type DayRating = 0 | 1 | 2 | 3 | 4;
export type Tried = 'yes' | 'partly' | 'no';

/** checkin.payload_enc. Fields from brief 6.1 ("Stored per check-in"). */
export interface CheckinPayload {
  dayRating: DayRating;
  tried: Tried;
  /** Only when tried = 'no'. */
  barrier: 'time' | 'energy' | 'space_or_privacy' | 'forgot' | 'didnt_feel_right' | null;
  /** 0–3, the topic question for her step. */
  topicAnswer: 0 | 1 | 2 | 3;
  /** Sleep only: No · Once · A few times · Many times. */
  wakings: 0 | 1 | 2 | 3 | null;
  /** Reason ids from the matrix (5.6). "Not sure" may be stored but never counts (CLAUDE.md rule 13). */
  reasons: string[];
  /** "Anything else today?": other topics and their one answer (0–3). */
  otherTopics: { topic: TopicId; answer: 0 | 1 | 2 | 3 }[];
  unusualBleeding: boolean;
  /** Screen 21 report from this check-in, if any. */
  unusualReport: 'bleeding' | 'lump' | 'weight_loss' | 'something_else' | null;
}

/** card_answer.payload_enc (brief 6.2). Option ids from the card's `opts`; `didnt_happen` for `na` cards. */
export interface CardAnswerPayload {
  answer: string;
}

/** review.payload_enc (brief 7.1). */
export interface ReviewPayload {
  statementAnswers: Record<StatementId, 0 | 1 | 2 | 3>;
  otherTopics: { topic: TopicId; compared: 'better' | 'same' | 'harder' }[];
  stepEase: string;
  somethingElse: string[];
  startScore: number;
  nowScore: number;
  triedSum: number;
  outcome: string;
}

/** pattern_event.payload_enc (brief 6.4). */
export interface PatternPayload {
  reasonKey: string;
  n: number;
  m: number;
}

export interface SealedPayloads {
  snapshot: SnapshotPayload;
  decision_log: DecisionDetailsPayload;
  step: StepPayload;
  checkin: CheckinPayload;
  card_answer: CardAnswerPayload;
  review: ReviewPayload;
  pattern_event: PatternPayload;
}
