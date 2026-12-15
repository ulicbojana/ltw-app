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
import type { CheckinForm, CheckinSaveBody } from './api.js';

export const OUTBOX_KEY = 'ltw.checkinOutbox.v1';
export const FORM_KEY = 'ltw.checkinForm.v1';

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

export function cacheForm(storage: Storage, form: CheckinForm): void {
  write(storage, FORM_KEY, form);
}

/**
 * The cached form for an offline check-in on `localDate`. A form from an earlier day keeps the
 * same questions but drops the card question (its timing belongs to that day); the server
 * decides the day number when it arrives.
 */
export function cachedFormFor(storage: Storage, localDate: string): CheckinForm | undefined {
  const form = read<CheckinForm>(storage, FORM_KEY);
  if (!form) return undefined;
  return form.localDate === localDate ? form : { ...form, localDate, cardQuestion: null };
}

/** Her calendar date on this phone, 'YYYY-MM-DD'. */
export function phoneLocalDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function newClientId(): string {
  return crypto.randomUUID();
}
