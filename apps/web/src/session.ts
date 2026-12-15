/**
 * Sign-in state on the phone.
 *
 * - The refresh token lives only in an httpOnly cookie that scripts can't read. The access
 *   token is kept in memory, never in storage.
 * - `ltw.signedIn.v1` only says "try a refresh on start", so a signed-out visitor makes no call.
 * - `ltw.pendingSave.v1` holds what screen 16 sends when she opens the sign-in link (her email,
 *   the screen-2 ticket, the terms version, marketing and reminder choices). No health answer.
 * - `ltw.savedSnapshot.v1` keeps the Snapshot answers on the phone after the account is created.
 *   Uploading them to the account waits on Q2 and DM-1 (meeting 18 Dec).
 *
 * Every key starts with `ltw.`, so an exit (clearDraft) removes all of them (CLAUDE.md rule 9).
 */
import type { Registration } from './api.js';
import { DRAFT_KEY } from './storage.js';
import type { SnapshotDraft } from './types.js';

export const SIGNED_IN_KEY = 'ltw.signedIn.v1';
export const PENDING_SAVE_KEY = 'ltw.pendingSave.v1';
export const SAVED_SNAPSHOT_KEY = 'ltw.savedSnapshot.v1';

function safely(fn: () => void): void {
  try {
    fn();
  } catch {
    // Storage blocked or full.
  }
}

export function markSignedIn(storage: Storage, on: boolean): void {
  safely(() => (on ? storage.setItem(SIGNED_IN_KEY, '1') : storage.removeItem(SIGNED_IN_KEY)));
}

export function isMarkedSignedIn(storage: Storage): boolean {
  try {
    return storage.getItem(SIGNED_IN_KEY) === '1';
  } catch {
    return false;
  }
}

export function savePending(storage: Storage, r: Registration): void {
  safely(() => storage.setItem(PENDING_SAVE_KEY, JSON.stringify(r)));
}

export function loadPending(storage: Storage): Registration | undefined {
  try {
    const raw = storage.getItem(PENDING_SAVE_KEY);
    return raw ? (JSON.parse(raw) as Registration) : undefined;
  } catch {
    return undefined;
  }
}

export function clearPending(storage: Storage): void {
  safely(() => storage.removeItem(PENDING_SAVE_KEY));
}

/** After the account is created: keep the answers for the later upload, end the Snapshot draft. */
export function keepSavedSnapshot(storage: Storage, draft: SnapshotDraft): void {
  safely(() => {
    storage.setItem(SAVED_SNAPSHOT_KEY, JSON.stringify(draft));
    storage.removeItem(DRAFT_KEY);
  });
}

/** Reads `#signin=<token>` from a sign-in link. */
export function signInTokenFromHash(hash: string): string | undefined {
  const m = /^#signin=([A-Za-z0-9_-]{16,256})$/.exec(hash);
  return m?.[1];
}

/** Her time zone from the phone (brief 9.5). */
export function phoneTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
