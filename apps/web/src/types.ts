/** Ids only; every label comes from resources (CLAUDE.md rule 2). */
export type TopicId = 'sleep' | 'mood' | 'focus' | 'body';
export type Answer = 'never' | 'sometimes' | 'often' | 'almostAlways' | 'preferNotToSay';
export type SafetyAnswer = 'yes' | 'no' | 'preferNotToSay';
export type TriedOutcome = 'helped' | 'no_change' | 'worse' | 'too_hard';

export type ScreenId =
  | 'welcome'
  | 'consent'
  | 'safetyCheck'
  | 'topic'
  | `statements:${TopicId}`
  | 'safetyQuestion'
  | 'aboutYou'
  | 'medicines'
  | 'tried'
  | 'fitsLife'
  | 'result'
  | 'save';

/** Screens shown on top of the flow; never saved, so a refresh returns to the flow. */
export type OverlayId = 'crisis' | 'support' | 'approach' | 'privacy' | 'notMedical' | 'terms' | 'changeTopic' | 'notForMe';

/** Everything she has entered before saving (brief 9.4: stays on her phone). */
export interface SnapshotDraft {
  screen: ScreenId;
  history: ScreenId[];
  age?: number | undefined;
  consentHealth: boolean;
  consentTextVersion?: string | undefined;
  /** Signed proof of the screen-2 consent, from the server; needed to create the account on screen 16. */
  consentTicket?: string | undefined;
  /** Screen 2 was shown again because the ticket expired: go straight back to screen 16 after it. */
  resumeSave?: boolean | undefined;
  safetyItems: string[];
  /** She tapped "None of these apply to me" on screen 3. */
  safetyNone: boolean;
  chosenTopic?: TopicId | undefined;
  answers: Partial<Record<string, Answer>>;
  /** Server decision after Mood (brief 8.2). */
  showSafetyQuestion?: boolean | undefined;
  safetyAnswer?: SafetyAnswer | undefined;
  /** Server setting sent with the 6a decision: what "Close" on the crisis screen leads to. */
  onCloseAfterYes?: 'calm_end' | 'result_without_step' | undefined;
  /**
   * The Snapshot ended on the calm screen after 6a "Yes" (Ivana, 17 Dec 2026). When she comes back
   * she is on 6a again, and the server is asked first whether 6a still applies.
   */
  recheckSafety?: boolean | undefined;
  /** 6a "Yes" in this session: no step in this session (brief 8.2). */
  personalisationStoppedThisSession?: boolean | undefined;
  periods?: string | undefined;
  roles: string[];
  medicines: string[];
  /** Ticked items on screen 10; the outcome is null until she picks one (or for items with no outcome). */
  tried: Record<string, TriedOutcome | null>;
  time?: '5' | '15' | '30' | undefined;
  energy?: 'low' | 'some' | undefined;
  /** Server decision for screen 11 (brief 4.5). */
  askQuietPlace?: boolean | undefined;
  quietPlace?: 'yes' | 'notReally' | undefined;
  /** Cards she turned down on the result (brief 5.5), sent with the answers so the next card can be picked. */
  rejected: { cardId: string; kind: 'tried_before' | 'not_for_me' }[];
  /** Sealed decision record from the server for the result she saw; sent with the answers on saving (plan Q2). */
  record?: string | undefined;
  /** What `record` was computed from (answers and rule versions). */
  recordFor?: string | undefined;
  /** Screen 16 fields. Marketing is unticked and no reminder is pre-selected (brief 9.4). */
  saveEmail?: string | undefined;
  saveMarketing?: boolean | undefined;
  saveReminder?: 'morning' | 'evening' | 'none' | undefined;
}

/** Her first step, picked by the server. The card text is content from the server; the rest is ids. */
export interface StepView {
  contentVersion: string;
  version: 'lighter' | 'standard' | 'next';
  /** No card fitted: the gentle card of her topic (brief 5.4). */
  fallback: boolean;
  reason:
    | { kind: 'diary'; reason: string }
    | { kind: 'statement'; statement: string }
    | { kind: 'topic'; topic: TopicId }
    | { kind: 'time' }
    | null;
  treatmentNote: boolean;
  card: {
    id: string;
    title: string;
    when: string;
    need: string;
    steps: string[];
    extra: [string, string][];
    whenNot: string;
    whyShort: string;
    how: string;
    notice: string;
  };
}

/** Ids from POST /v1/snapshot/score. Topic scores are never sent (words only). */
export interface ScoreResponse {
  stored: false;
  safety: { safetyRulesVersion: string; showSafetyQuestion: boolean; doctorWarning: boolean };
  rulesVersion: string;
  topicOrder: TopicId[];
  areaWords: Record<TopicId, string>;
  herWords: string[];
  /** Screen 12, "Most often, [her statement]" per area; null when she has none there. */
  mostOften: Record<TopicId, string | null>;
  unanswered: string[];
  pattern: string;
  links: string[];
  /** Screen 13: the topic to suggest (brief 4.4). */
  framedTopic: { topic: TopicId };
  /** null when no step was asked for (after 6a "Yes", brief 8.2). */
  step: StepView | null;
  /** Sealed decision record; null when the server has accounts turned off. */
  record: string | null;
}
