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
  | 'result';

/** Screens shown on top of the flow; never saved, so a refresh returns to the flow. */
export type OverlayId = 'crisis' | 'support' | 'approach' | 'privacy' | 'notMedical';

/** Everything she has entered before saving (brief 9.4: stays on her phone). */
export interface SnapshotDraft {
  screen: ScreenId;
  history: ScreenId[];
  age?: number | undefined;
  consentHealth: boolean;
  consentTextVersion?: string | undefined;
  safetyItems: string[];
  /** She ticked "None of these apply to me" on screen 3. */
  safetyNone: boolean;
  chosenTopic?: TopicId | undefined;
  answers: Partial<Record<string, Answer>>;
  /** Server decision after Mood (brief 8.2). */
  showSafetyQuestion?: boolean | undefined;
  safetyAnswer?: SafetyAnswer | undefined;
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
}

/** Ids from POST /v1/snapshot/score. Topic scores are never sent (words only). */
export interface ScoreResponse {
  stored: false;
  safety: { safetyRulesVersion: string; showSafetyQuestion: boolean; personalisationStopped: boolean };
  rulesVersion: string;
  topicOrder: TopicId[];
  areaWords: Record<TopicId, string>;
  herWords: string[];
  unanswered: string[];
  pattern: string;
  links: string[];
}
