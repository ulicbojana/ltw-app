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
  /** "Her words" on the result (brief 4.2; order and cap: Ivana, 17 Dec 2026). */
  herWords: {
    max: number;
    /** Answers that count, strongest first; this is also the first sort key. */
    answers: ScaleAnswer[];
    /** Topic order after her chosen topic, for ties. */
    tieOrder: TopicId[];
  };
  /** Screen 13 tie-break when the tie does not include her topic (Ivana, 17 Dec 2026). */
  framing: { countAnswer: ScaleAnswer; tieOrder: TopicId[] };
  /** Screen 9a: allowed role ids; `noneId` ("None of these") excludes the others. */
  roles: { ids: string[]; noneId: string };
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
    /** Warning on the result that it's worth talking to a doctor. The result and first step go on as usual (Ivana, 28 Dec 2026). */
    doctorWarning: Condition;
  };
  /** [PROVISIONAL] What follows "Close" on the crisis screen after 6a "Yes". */
  afterSafetyYes: { onClose: AfterSafetyYesClose };
}

/**
 * `calm_end`: the Snapshot ends on a calm screen with a Support link, nothing else; she resumes
 * later where she stopped and 6a is asked again if it still applies. `result_without_step`: the
 * Snapshot goes on and the result shows without a step.
 */
export type AfterSafetyYesClose = 'calm_end' | 'result_without_step';
export const AFTER_SAFETY_YES_CLOSE: readonly AfterSafetyYesClose[] = ['calm_end', 'result_without_step'];

export interface SnapshotInput {
  /** Topic she chose on screen 4 ("What's hardest"). */
  chosenTopic: TopicId;
  /** One answer per statement id, all 16 required. */
  answers: Record<StatementId, Answer>;
  /** Role ids from screen 9a. The "None of these" id is set in the rules. */
  roles: string[];
}

/**
 * Screen 13 framing. Always resolved. `by` says which rule decided it, so the choice can be
 * explained: the highest score, her own topic on a tie, more "Almost always" answers, or the fixed order.
 */
export interface FramedTopic {
  status: 'resolved';
  topic: TopicId;
  by: 'highest_score' | 'her_topic' | 'count_answer' | 'tie_order';
}

export interface SnapshotSafety {
  safetyRulesVersion: string;
  /** Show screen 6a straight after Mood. */
  showSafetyQuestion: boolean;
  /** Show the doctor warning on the result (screen 12). It does not stop the pattern or the step. */
  doctorWarning: boolean;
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
  /** At most `herWords.max` statements: Almost always first, then Often; ties by her topic, tieOrder, statement order. */
  herWords: StatementId[];
  /**
   * Screen 12, "Most often, [her statement]" under each area: the first statement of that topic in
   * the "her words" order (same answers count), or null when she has none there.
   */
  mostOften: Record<TopicId, StatementId | null>;
  /** Statements marked unanswered ("Prefer not to say"). */
  unanswered: StatementId[];
  /** Pattern id (resource key). */
  pattern: string;
  /** Link ids (resource keys), at most `maxLinks`, in rule order. */
  links: string[];
  framedTopic: FramedTopic;
}
