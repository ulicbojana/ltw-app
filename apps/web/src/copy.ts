import app from '../../../resources/en/app.json';
import snapshot from '../../../resources/en/snapshot.json';
import checkin from '../../../resources/en/checkin.json';
import step from '../../../resources/en/step.json';

/**
 * All user-facing text comes from resource files (CLAUDE.md rule 2). Code only holds keys.
 * `t('consent.title')` reads resources/en/app.json; `t('snapshot.statements.s1')` reads
 * resources/en/snapshot.json; `t('checkin.title')` reads resources/en/checkin.json; `t('step.title')` reads resources/en/step.json. Placeholders like {number} are filled from `vars`.
 */
const bundles: Record<string, unknown> = { ...app, snapshot, checkin, step };

function lookup(key: string): unknown {
  let node: unknown = bundles;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !(part in node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

export class MissingCopyError extends Error {}

export function t(key: string, vars: Record<string, string> = {}): string {
  const value = lookup(key);
  if (typeof value !== 'string') {
    // Fail loudly in development and tests; a missing string is a bug, never invented text.
    if (import.meta.env.DEV || import.meta.env.MODE === 'test') throw new MissingCopyError(`Missing copy: ${key}`);
    return '';
  }
  return value.replace(/\{(\w+)\}/g, (_, name: string) => vars[name] ?? `{${name}}`);
}

/** Whether this optional line exists (for example the small line on an exit). */
export function hasCopy(key: string): boolean {
  return typeof lookup(key) === 'string';
}

/** A list of strings (for example exit questions). */
export function tList(key: string): string[] {
  const value = lookup(key);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Option ids under a key, in file order (for example `tried.items`). */
export function optionIds(key: string): string[] {
  const value = lookup(key);
  return typeof value === 'object' && value !== null ? Object.keys(value) : [];
}
