/**
 * Snapshot screen order (brief 4.1). Pure functions over the draft, so the order is
 * testable without a browser. Decisions that depend on rules (6a, quiet place, exits)
 * are made by the API and arrive here as fields on the draft.
 */
import { optionIds } from './copy.js';
import { PREFER_NOT_TO_SAY_FOR, ROLE_NONE_ID, STATEMENTS, topicOrder, TRIED_WITHOUT_OUTCOME } from './rules.js';
import type { ScoreBody, SnapshotSaveBody } from './api.js';
import type { ScoreResponse, ScreenId, SnapshotDraft, TopicId } from './types.js';

export function emptyDraft(): SnapshotDraft {
  return {
    screen: 'welcome',
    history: [],
    consentHealth: false,
    safetyItems: [],
    safetyNone: false,
    answers: {},
    roles: [],
    medicines: [],
    tried: {},
    rejected: [],
  };
}

/** Every screen in order for this draft, from welcome to saving (16). */
export function screenSequence(d: SnapshotDraft): ScreenId[] {
  const seq: ScreenId[] = ['welcome', 'consent', 'safetyCheck', 'topic'];
  if (d.chosenTopic) {
    for (const topic of topicOrder(d.chosenTopic)) {
      seq.push(`statements:${topic}`);
      // 6a comes straight after Mood, only when the server says so (brief 4.1, 8.2).
      if (topic === 'mood' && d.showSafetyQuestion) seq.push('safetyQuestion');
    }
  }
  seq.push('aboutYou', 'medicines', 'tried', 'fitsLife', 'result', 'save');
  return seq;
}

export function nextScreen(d: SnapshotDraft): ScreenId {
  const seq = screenSequence(d);
  const i = seq.indexOf(d.screen);
  return seq[Math.min(i + 1, seq.length - 1)]!;
}

/** Moves forward and remembers where she came from (back keeps answers, brief 4.1). */
export function goForward(d: SnapshotDraft, to: ScreenId = nextScreen(d)): SnapshotDraft {
  return { ...d, history: [...d.history, d.screen], screen: to };
}

export function goBack(d: SnapshotDraft): SnapshotDraft {
  const prev = d.history[d.history.length - 1];
  if (!prev) return d;
  return { ...d, screen: prev, history: d.history.slice(0, -1) };
}

export function topicOfScreen(screen: ScreenId): TopicId | null {
  return screen.startsWith('statements:') ? (screen.slice('statements:'.length) as TopicId) : null;
}

/** Can she continue from the current screen? Validation of what is on screen only. */
export function canContinue(d: SnapshotDraft): boolean {
  const topic = topicOfScreen(d.screen);
  if (topic) return STATEMENTS[topic].every((id) => d.answers[id] !== undefined);
  switch (d.screen) {
    case 'consent':
      return d.consentHealth && d.age !== undefined;
    case 'safetyCheck':
      return d.safetyNone || d.safetyItems.length > 0;
    case 'topic':
      return d.chosenTopic !== undefined;
    case 'safetyQuestion':
      return d.safetyAnswer !== undefined;
    case 'aboutYou':
      return d.periods !== undefined && d.roles.length > 0;
    case 'medicines':
      return d.medicines.length > 0;
    case 'tried':
      return Object.entries(d.tried).every(([id, o]) => TRIED_WITHOUT_OUTCOME.includes(id) || o !== null);
    case 'fitsLife':
      return d.time !== undefined && d.energy !== undefined && (!d.askQuietPlace || d.quietPlace !== undefined);
    case 'save':
      return looksLikeEmail(d.saveEmail) && d.saveReminder !== undefined;
    default:
      return true;
  }
}

/** Multi-select where some options exclude all others (9a "None of these", 9b). */
export function toggleExclusive(selected: string[], id: string, exclusive: readonly string[]): string[] {
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  if (exclusive.includes(id)) return [id];
  return [...selected.filter((s) => !exclusive.includes(s)), id];
}

export const ROLES_EXCLUSIVE: readonly string[] = [ROLE_NONE_ID];

/** "Prefer not to say" is offered only where the rules allow it (b4). */
export function answerOptions(statement: string): string[] {
  const scale = optionIds('snapshot.answers').filter((a) => a !== 'preferNotToSay');
  return PREFER_NOT_TO_SAY_FOR.includes(statement) ? [...scale, 'preferNotToSay'] : scale;
}

const scoringAnswers = (d: SnapshotDraft) => ({ chosenTopic: d.chosenTopic!, answers: d.answers, roles: d.roles });

const fitsLife = (d: SnapshotDraft) => ({ minutes: Number(d.time), energy: d.energy!, quietPlace: d.quietPlace === undefined ? null : d.quietPlace === 'yes' });

/**
 * Body for POST /v1/snapshot/score. `step` (9b, 10, 11 and the cards she turned down) asks for a
 * first step too; it is left out after 6a "Yes" (no step in this session, brief 8.2).
 */
export function scoreRequest(d: SnapshotDraft): ScoreBody {
  const base = scoringAnswers(d);
  if (d.personalisationStoppedThisSession || !d.time || !d.energy || d.medicines.length === 0) return base;
  return { ...base, step: { treatments: d.medicines, tried: d.tried, fitsLife: fitsLife(d), rejected: d.rejected } };
}

/** Turns a card down (brief 5.5). */
export function rejectCard(d: SnapshotDraft, cardId: string, kind: 'tried_before' | 'not_for_me'): SnapshotDraft {
  return { ...d, rejected: [...d.rejected.filter((r) => r.cardId !== cardId), { cardId, kind }] };
}

/**
 * Keeps the decision record that came with the result (plan Q2). The same result shown again keeps
 * the first record, because day 1 is the day she completed the Snapshot, not the day she looked at
 * it again. Changed answers or rules bring a new one.
 */
export function withRecord(d: SnapshotDraft, r: ScoreResponse): SnapshotDraft {
  if (!r.record) return d;
  const recordFor = JSON.stringify([scoreRequest(d), r.rulesVersion, r.safety.safetyRulesVersion, r.step?.contentVersion]);
  return d.record && d.recordFor === recordFor ? d : { ...d, record: r.record, recordFor };
}

/** Body for POST /v1/snapshot (screen 16), or null when the Snapshot on the phone is not finished. */
export function saveBody(d: SnapshotDraft): SnapshotSaveBody | null {
  if (!d.record || !d.consentTicket || !d.chosenTopic || !d.periods || !d.time || !d.energy) return null;
  return {
    consentTicket: d.consentTicket,
    record: d.record,
    ...scoringAnswers(d),
    periods: d.periods,
    treatments: d.medicines,
    tried: d.tried,
    fitsLife: fitsLife(d),
    rejected: d.rejected,
    ...(d.personalisationStoppedThisSession && { withoutStep: true }),
  };
}

/** Light check before sending; the server does the real validation. */
export function looksLikeEmail(value: string | undefined): value is string {
  return value !== undefined && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.trim().length <= 254;
}
