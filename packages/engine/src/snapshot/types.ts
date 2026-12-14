/**
 * Types for Snapshot scoring (brief 4.2-4.4).
 * Rules, thresholds and ids come from content files; nothing here carries user-facing text.
 */

export type TopicId = 'sleep' | 'mood' | 'focus' | 'body';
export const TOPIC_IDS: readonly TopicId[] = ['sleep', 'mood', 'focus', 'body'];

/** Answers to a statement. `preferNotToSay` is only valid where the rules allow it (b4). */
export type ScaleAnswer = 'never' | 'sometimes' | 'often' | 'almostAlways';
export type Answer = ScaleAnswer | 'preferNotToSay';
export const SCALE_ANSWERS: readonly ScaleAnswer[] = ['never', 'sometimes', 'often', 'almostAlways'];

export type StatementId = string;

/** Condition language shared by pattern, link and safety rules. */
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { topicScoreAtLeast: { topic: TopicId; min: number } }
  | { statementAtLeast: { statement: StatementId; answer: ScaleAnswer } }
  | { hasRoleOtherThanNone: true }
  | { chosenTopicIs: TopicId }
  | { always: true };

export interface AreaWordBand {
  min: number;
  max: number;
  key: string;
}

export interface RuleEntry {
  id: string;
  when: Condition;
}

export interface SnapshotRules {
  version: string;
  date: string;
  topics: TopicId[];
  statements: Record<TopicId, StatementId[]>;
  answerPoints: Record<ScaleAnswer, number>;
  preferNotToSay: { allowedFor: StatementId[]; points: number };
  areaWords: AreaWordBand[];
  herWordsMinAnswer: ScaleAnswer;
  roles: { noneId: string };
  patterns: RuleEntry[];
  maxLinks: number;
  links: RuleEntry[];
  /** Screen 11: when the quiet-place question is asked (brief 4.5). */
  quietPlaceQuestion: Condition;
}

/** [PROVISIONAL] safety thresholds for the Snapshot (brief 8.2). */
export interface SnapshotSafetyRules {
  version: string;
  date: string;
  status: string;
  rules: {
    showSafetyQuestion: Condition;
    stopPersonalisation: Condition;
  };
}

export interface SnapshotInput {
  /** Topic she chose on screen 4 ("What's hardest"). */
  chosenTopic: TopicId;
  /** One answer per statement id, all 16 required. */
  answers: Record<StatementId, Answer>;
  /** Role ids from screen 9a. The "None of these" id is set in the rules. */
  roles: string[];
}

/**
 * Screen 13 framing. A tie between top topics that does not include her own topic
 * is not covered by the brief, so it is returned as unresolved instead of guessed.
 */
export type FramedTopic =
  | { status: 'resolved'; topic: TopicId }
  | { status: 'unresolved_tie'; topics: TopicId[] };

export interface SnapshotSafety {
  safetyRulesVersion: string;
  /** Show screen 6a straight after Mood. */
  showSafetyQuestion: boolean;
  /** No step in this session. */
  personalisationStopped: boolean;
}

export interface SnapshotResult {
  rulesVersion: string;
  /** Safety comes first: consumers must act on this before pattern, links or step. */
  safety: SnapshotSafety;
  /** Order of screens 5-8: her topic first, then the rest in the rules' topic order. */
  topicOrder: TopicId[];
  topicScores: Record<TopicId, number>;
  /** Resource keys for the word for each area. */
  areaWords: Record<TopicId, string>;
  /** Statements answered Often or Almost always, in the order she saw them. */
  herWords: StatementId[];
  /** Statements marked unanswered ("Prefer not to say"). */
  unanswered: StatementId[];
  /** Pattern id (resource key). */
  pattern: string;
  /** Link ids (resource keys), at most `maxLinks`, in rule order. */
  links: string[];
  framedTopic: FramedTopic;
}
