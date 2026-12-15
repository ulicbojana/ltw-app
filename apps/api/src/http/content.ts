import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseEntryRules,
  parseSnapshotRules,
  parseSnapshotSafetyRules,
  type EntryRules,
  type SnapshotRules,
  type SnapshotSafetyRules,
} from '@ltw/engine';
import { z } from 'zod';
import type { ConsentVersions } from '../auth/service.js';

/** Content the API needs, parsed and validated once at startup. */
export interface ApiContent {
  snapshotRules: SnapshotRules;
  snapshotSafetyRules: SnapshotSafetyRules;
  /** Screens 2-3 exit rules (brief 8.1), [PROVISIONAL]. */
  entryRules: EntryRules;
  /** Consent text versions the server accepts (brief 9.4). */
  consentVersions: ConsentVersions;
}

const versionList = z.array(z.string().min(1).max(64)).min(1);
const consentVersionsSchema = z.object({
  version: z.string().min(1),
  accepted: z.strictObject({ health_data: versionList, terms: versionList, marketing: versionList }),
});

export function parseConsentVersions(raw: unknown): ConsentVersions {
  const parsed = consentVersionsSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`consent-versions.json is invalid: ${parsed.error.message}`);
  return { version: parsed.data.version, accepted: parsed.data.accepted };
}

/** Repo-level `content/` folder (rules are data, not code: CLAUDE.md rule 3). */
export const defaultContentDir = fileURLToPath(new URL('../../../../content/', import.meta.url));

/**
 * Reads the rule files from disk. Any invalid file stops the server from starting
 * (parse* throw RulesError) instead of scoring with broken rules.
 * Later the content bundle comes from the admin console (plan 5); the shape stays the same.
 */
export function loadContent(dir: string = defaultContentDir): ApiContent {
  const read = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const snapshotRules = parseSnapshotRules(read('snapshot-rules.json'));
  const snapshotSafetyRules = parseSnapshotSafetyRules(read('safety-snapshot.json'), snapshotRules);
  const entryRules = parseEntryRules(read('safety-entry.json'));
  const consentVersions = parseConsentVersions(read('consent-versions.json'));
  return { snapshotRules, snapshotSafetyRules, entryRules, consentVersions };
}
