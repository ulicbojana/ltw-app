/**
 * Offline check-in (brief 6.1, 10.1; plan 3.3): a check-in made offline waits here and is sent
 * when the connection returns (on the `online` event and when the app opens). The server keys
 * check-ins by her local date, so a resend edits instead of duplicating, and the `clientId` lets
 * it recognise the same check-in (acceptance 12.1 #6: "syncs once").
 *
 * Also keeps the last check-in form (questions, topic and card id, no answers), so the check-in
 * can be filled in offline.
 *
 * Every key starts with `ltw.`, so an exit or sign-out clean-up removes them (CLAUDE.md rule 9).
 */
import type { CheckinForm, CheckinSaveBody, CheckinToday, OfflineSafety } from './api.js';
// The same pure function the server runs (plan Q3: the phone checks this one rule itself, offline).
import { veryLowSafetyQuestionDue } from '../../../packages/engine/src/checkin/streak.js';

export const OUTBOX_KEY = 'ltw.checkinOutbox.v1';
export const FORM_KEY = 'ltw.checkinForm.v3';
/**
 * 6a answered in a check-in, not yet confirmed by the server: only that she answered and whether the
 * crisis screen opened. Her answer is not kept, not even here (Ivana, 28 Dec 2026).
 */
export const SAFETY_OUTBOX_KEY = 'ltw.safetyEventOutbox.v2';

export interface SafetyEvent {
  crisisShown: boolean;
}

/** What is kept for an offline check-in: the form, the zone days are counted in, the offline safety rule. */
export interface CachedCheckin {
  form: CheckinForm;
  dayTimeZone: string;
  offlineSafety: OfflineSafety;
}

export type Outbox = Record<string, CheckinSaveBody>;

function read<T>(storage: Storage, key: string): T | undefined {
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function write(storage: Storage, key: string, value: unknown): void {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked.
  }
}

export function loadOutbox(storage: Storage): Outbox {
  return read<Outbox>(storage, OUTBOX_KEY) ?? {};
}

/** Queues (or replaces) the check-in for that date. */
export function queueCheckin(storage: Storage, localDate: string, body: CheckinSaveBody): void {
  write(storage, OUTBOX_KEY, { ...loadOutbox(storage), [localDate]: body });
}

export function removeQueued(storage: Storage, localDate: string, clientId: string): void {
  const box = loadOutbox(storage);
  if (box[localDate]?.clientId !== clientId) return; // Edited again meanwhile: keep the newer one.
  delete box[localDate];
  if (Object.keys(box).length === 0) {
    try {
      storage.removeItem(OUTBOX_KEY);
    } catch {
      // Nothing to remove.
    }
  } else write(storage, OUTBOX_KEY, box);
}

export function cacheForm(storage: Storage, today: Pick<CheckinToday, 'form' | 'dayTimeZone' | 'offlineSafety'>): void {
  write(storage, FORM_KEY, { form: today.form, dayTimeZone: today.dayTimeZone, offlineSafety: today.offlineSafety } satisfies CachedCheckin);
}

export function loadCached(storage: Storage): CachedCheckin | undefined {
  return read<CachedCheckin>(storage, FORM_KEY);
}

/**
 * The cached form for an offline check-in on `localDate`. A form from an earlier day keeps the
 * same questions but drops the card question (its timing belongs to that day); the server
 * decides the day number when it arrives.
 */
export function cachedFormFor(storage: Storage, localDate: string): CheckinForm | undefined {
  const form = loadCached(storage)?.form;
  if (!form) return undefined;
  return form.localDate === localDate ? form : { ...form, localDate, cardQuestion: null };
}

/**
 * Remembers that she answered 6a on this check-in, so the offline rule asks once per streak.
 */
export function rememberSafetyQuestion(storage: Storage, localDate: string): void {
  const cached = loadCached(storage);
  if (!cached) return;
  const last = cached.offlineSafety.lastSafetyQuestionOn;
  if (last !== null && last >= localDate) return;
  write(storage, FORM_KEY, { ...cached, offlineSafety: { ...cached.offlineSafety, lastSafetyQuestionOn: localDate } });
}

/**
 * Remembers this check-in's day rating, so the offline rule sees it next time. Keeps only as
 * many as the rule needs (date and rating, nothing else).
 */
export function rememberDayRating(storage: Storage, localDate: string, dayRatingId: string): void {
  const cached = loadCached(storage);
  if (!cached) return;
  const dayRating = cached.form.dayRating.indexOf(dayRatingId);
  if (dayRating < 0) return;
  const rule = cached.offlineSafety.veryLowStreak;
  const recent = [...cached.offlineSafety.recent.filter((c) => c.localDate !== localDate), { localDate, dayRating }]
    .sort((a, b) => (a.localDate < b.localDate ? -1 : 1))
    .slice(-Math.max(rule.length, rule.withinDays, rule.safetyQuestionRepeatDays));
  write(storage, FORM_KEY, { ...cached, offlineSafety: { ...cached.offlineSafety, recent } });
}

/**
 * Plan Q3 (Ivana, 17 Dec 2026): a check-in saved without internet that makes "Very low" N times in
 * a row asks 6a at once, once per streak, from the check-ins kept on the phone. Call after rememberDayRating.
 */
export function offlineSafetyQuestionDue(storage: Storage, localDate: string): boolean {
  const s = loadCached(storage)?.offlineSafety;
  if (!s || !s.veryLowStreak.askSafetyQuestion) return false;
  return veryLowSafetyQuestionDue(s.recent, localDate, s.veryLowStreak, s.lastSafetyQuestionOn);
}

export function loadSafetyEvents(storage: Storage): Record<string, SafetyEvent> {
  return read<Record<string, SafetyEvent>>(storage, SAFETY_OUTBOX_KEY) ?? {};
}

export function queueSafetyEvent(storage: Storage, localDate: string, event: SafetyEvent): void {
  write(storage, SAFETY_OUTBOX_KEY, { ...loadSafetyEvents(storage), [localDate]: event });
}

export function removeSafetyEvent(storage: Storage, localDate: string): void {
  const box = loadSafetyEvents(storage);
  delete box[localDate];
  if (Object.keys(box).length === 0) {
    try {
      storage.removeItem(SAFETY_OUTBOX_KEY);
    } catch {
      // Nothing to remove.
    }
  } else write(storage, SAFETY_OUTBOX_KEY, box);
}

/** Her calendar date on this phone, 'YYYY-MM-DD'. */
export function phoneLocalDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Her calendar date in the zone her days are counted in (plan Q6: the Snapshot's zone), so an
 * offline check-in gets the same date the server would give it. Falls back to the phone's date.
 */
export function localDateIn(timeZone: string | undefined, now: Date = new Date()): string {
  if (!timeZone) return phoneLocalDate(now);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return phoneLocalDate(now);
  }
}

export function newClientId(): string {
  return crypto.randomUUID();
}
