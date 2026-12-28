import { createHash } from 'node:crypto';
import {
  cardView,
  selectStep,
  showsTreatmentNote,
  snapshotChecks,
  type Card,
  type CardView,
  type SnapshotExtras,
  type SnapshotInput,
  type SnapshotRules,
  type SnapshotSafetyRules,
  type StepContent,
  type StepDecision,
  type StepInput,
  type StepReason,
  type StepVersion,
} from '@ltw/engine';

/**
 * The first step (brief 5). Computed with the result (nothing stored), carried by the phone in the
 * sealed decision record, and written to the vault when she saves on screen 16.
 */

export interface FirstStepContent extends StepContent {
  snapshotRules: SnapshotRules;
  snapshotSafetyRules: SnapshotSafetyRules;
  /** Changes with every change of cards.json. */
  cardsVersion: string;
}

export type RejectionKind = 'tried_before' | 'not_for_me';
export interface RejectedCard {
  cardId: string;
  kind: RejectionKind;
}

export type StepAnswers = Omit<SnapshotExtras, 'periods'> & { rejected: RejectedCard[] };

/** The part of the decision record that belongs to the step. */
export interface StepRecord {
  inputsDigest: string;
  contentVersion: string;
  decision: StepDecision;
}

/** Which rules and cards made a decision (brief 5: "rules version"). */
export function stepContentVersion(c: FirstStepContent): string {
  return [c.stepRules.version, c.cardsVersion, c.reasonMatrix.version, c.stepFallback.version].join('+');
}

/** Quiet place counts only when the question applied (brief 4.5); not asked = null. */
export function quietPlaceAnswer(input: SnapshotInput, quietPlace: boolean | null, c: FirstStepContent): boolean | null {
  return snapshotChecks(input, c.snapshotRules, c.snapshotSafetyRules).askQuietPlace ? quietPlace : null;
}

function firstStepInput(input: SnapshotInput, a: StepAnswers, c: FirstStepContent): StepInput {
  return {
    topic: input.chosenTopic,
    answers: input.answers,
    minutes: a.fitsLife.minutes,
    energy: a.fitsLife.energy,
    quietPlace: quietPlaceAnswer(input, a.fitsLife.quietPlace, c),
    tried: a.tried,
    rejected: a.rejected.map((r) => r.cardId),
    noChangeFamilies: [],
    currentCardId: null,
    diaryReason: null,
  };
}

/** sha256 of the canonical step input: the same in any key or rejection order. */
function digest(i: StepInput): string {
  const sorted = <T>(o: Record<string, T>) => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1));
  const canonical = { ...i, answers: sorted(i.answers), tried: sorted(i.tried), rejected: [...new Set(i.rejected)].sort() };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function firstStepDigest(input: SnapshotInput, a: StepAnswers, c: FirstStepContent): string {
  return digest(firstStepInput(input, a, c));
}

export function pickFirstStep(input: SnapshotInput, a: StepAnswers, c: FirstStepContent): StepRecord {
  const stepInput = firstStepInput(input, a, c);
  return { inputsDigest: digest(stepInput), contentVersion: stepContentVersion(c), decision: selectStep(stepInput, c) };
}

export interface StepResponse {
  contentVersion: string;
  version: StepVersion;
  fallback: boolean;
  reason: StepReason | null;
  treatmentNote: boolean;
  card: CardView;
}

/** What the phone shows. The points and filters stay in the sealed record. */
export function stepResponse(r: StepRecord, treatments: string[], c: FirstStepContent): StepResponse {
  const card: Card = c.cards.find((x) => x.id === r.decision.cardId)!;
  const { version, fallback, reason } = r.decision;
  return {
    contentVersion: r.contentVersion,
    version,
    fallback,
    reason,
    treatmentNote: showsTreatmentNote(card, treatments, c.stepRules),
    card: cardView(card, version),
  };
}

/** Short form of the reason for the vault, for example `statement:s1`. */
export function reasonKey(d: StepDecision): string {
  if (d.fallback || !d.reason) return 'fallback';
  switch (d.reason.kind) {
    case 'diary':
      return `diary:${d.reason.reason}`;
    case 'statement':
      return `statement:${d.reason.statement}`;
    case 'topic':
      return `topic:${d.reason.topic}`;
    case 'time':
      return 'time';
  }
}
