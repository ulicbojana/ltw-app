/**
 * Keeps the unsaved Snapshot on her phone (brief 4.1: a refresh or a closed app does
 * not lose progress; 9.4: answers stay on the phone until screen 16). Nothing here is
 * sent anywhere. `clearDraft` is used on every exit route (CLAUDE.md rule 9).
 */
import { emptyDraft } from './flow.js';
import type { SnapshotDraft } from './types.js';

export const DRAFT_KEY = 'ltw.snapshot.draft.v1';

export function loadDraft(storage: Storage = localStorage): SnapshotDraft {
  try {
    const raw = storage.getItem(DRAFT_KEY);
    if (!raw) return emptyDraft();
    const parsed = JSON.parse(raw) as SnapshotDraft;
    return { ...emptyDraft(), ...parsed };
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(d: SnapshotDraft, storage: Storage = localStorage): void {
  try {
    storage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    // Storage full or blocked (private mode): the Snapshot still works, it just won't survive a refresh.
  }
}

/** Removes every local answer. Also drops anything else the app keeps under its prefix. */
export function clearDraft(storage: Storage = localStorage): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k?.startsWith('ltw.')) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
    sessionStorage.clear();
  } catch {
    // Nothing to clear.
  }
}
