import type { Answer, ScaleAnswer, StatementId, TopicId } from '../snapshot/types.js';
import type { CardMeta } from '../checkin/types.js';

/** Types for the step engine (brief 5). Ids only, except the card text, which is content. */

/** One card, with the field names of the card JSON (brief 5.1; structure final, Ivana 28 Dec 2026). */
export interface Card extends CardMeta {
  /** Family, for example "Wind-down". */
  fam: string;
  /** Minutes a day. */
  min: number;
  /** Effort: 1 (easy) or 2. */
  burden: 1 | 2;
  /** Snapshot statements the card answers. Empty: the card enters only through the diary (5.3). */
  signals: StatementId[];
  /** Needs a quiet place at night. */
  quiet: boolean;
  /** Shows the treatment note (5.5). */
  medNote: boolean;
  when: string;
  need: string;
  steps: string[];
  /** Optional extra blocks: [title, text]. */
  extra: [string, string][];
  /** null: the card has no lighter version. */
  lighter: string | null;
  next: string | null;
  whenNot: string;
  whyShort: string;
  how: string;
  notice: string;
}

export type StepVersion = 'lighter' | 'standard' | 'next';

/** content/step-rules.json. */
export interface StepRules {
  version: string;
  date: string;
  points: {
    topic: number;
    topicSignal: { atLeast: ScaleAnswer; points: number };
    matrixPlace: number[];
    /** energy id -> effort -> points. */
    energyEffort: Record<string, Record<string, number>>;
  };
  reasonStatementAtLeast: ScaleAnswer;
  lighterWhenEnergy: string[];
  /** Screen 10: these outcomes remove these cards (4.5). */
  triedRemoves: { outcomes: string[]; cards: Record<string, string[]> };
  treatmentNoteFor: string[];
}

/** content/step-fallback.json (5.4). */
export interface StepFallback {
  version: string;
  cardVersion: 'lighter';
  byTopic: Record<TopicId, string>;
}

/** What picks a step. The first step, a step from the diary and one after a review differ only here. */
export interface StepInput {
  topic: TopicId;
  answers: Record<StatementId, Answer>;
  minutes: number;
  energy: string;
  /** false removes cards that need a quiet place; null (not asked) keeps them (4.5). */
  quietPlace: boolean | null;
  /** Screen 10: item -> outcome. */
  tried: Record<string, string | null>;
  /** "I've tried this before", "Not for me right now", or set aside after a review. */
  rejected: string[];
  /** Families that already showed no change in this topic. */
  noChangeFamilies: string[];
  /** Her step now, when a new one is chosen. */
  currentCardId: string | null;
  /** Strongest reason in her diary for this topic; "Not sure" never counts (CLAUDE.md rule 13). */
  diaryReason: string | null;
}

/** "Chosen for you because…": the first that applies (5.4). */
export type StepReason =
  | { kind: 'diary'; reason: string }
  | { kind: 'statement'; statement: StatementId }
  | { kind: 'topic'; topic: TopicId }
  | { kind: 'time' };

export type StepFilter = 'rejected' | 'tried_before_snapshot' | 'no_quiet_place' | 'family_no_change' | 'current_step';

export interface StepCandidate {
  cardId: string;
  points: { topic: number; signal: number; topicSignal: number; diary: number; energy: number };
  total: number;
}

export interface StepDecision {
  cardId: string;
  version: StepVersion;
  /** No card passed the filters (5.4). */
  fallback: boolean;
  /** null for the fallback, which has its own line. */
  reason: StepReason | null;
  /** Everything needed to explain the choice (CLAUDE.md rule 6). Candidates are best first. */
  log: {
    candidates: StepCandidate[];
    filtered: { cardId: string; filters: StepFilter[] }[];
    /** Cards level on points at the top, and what decided between the first two. */
    tie: { cardIds: string[]; decidedBy: 'effort' | 'minutes' | 'library_order' } | null;
  };
}

/** The card as shown to her, in the chosen version. */
export interface CardView {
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
}
