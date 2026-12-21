import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseCardCatalog,
  parseCheckinRules,
  parseCheckinSafetyRules,
  parseReasonMatrix,
  parseEntryRules,
  parseSnapshotOptions,
  parseSnapshotRules,
  parseSnapshotSafetyRules,
  type CardMeta,
  type CheckinRules,
  type CheckinSafetyRules,
  type EntryRules,
  type ReasonMatrix,
  type SnapshotOptions,
  type SnapshotRules,
  type SnapshotSafetyRules,
} from '@ltw/engine';
import { z } from 'zod';
import type { ConsentVersions } from '../auth/service.js';

/** Content the API needs, parsed and validated once at startup. */
export interface ApiContent {
  snapshotRules: SnapshotRules;
  snapshotSafetyRules: SnapshotSafetyRules;
  /** Option ids for screens 9a (periods), 9b, 10 and 11 (brief 4.5). */
  snapshotOptions: SnapshotOptions;
  /** Screens 2-3 exit rules (brief 8.1), [PROVISIONAL]. */
  entryRules: EntryRules;
  /** Consent text versions the server accepts (brief 9.4). */
  consentVersions: ConsentVersions;
  /** Daily check-in (brief 6.1, 6.2, 6.4). */
  checkinRules: CheckinRules;
  /** Safety routes while she uses the app (brief 8.3), [PROVISIONAL]. */
  checkinSafetyRules: CheckinSafetyRules;
  /** Reason -> card matrix (brief 5.6). */
  reasonMatrix: ReasonMatrix;
  /**
   * Card catalog (brief 5.1, card JSON). `content/cards.json` is not in the repo yet: the card
   * JSON has not been delivered. Without it the check-in still works, without the card question.
   */
  cards: CardMeta[];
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
  const snapshotOptions = parseSnapshotOptions(read('snapshot-options.json'));
  const entryRules = parseEntryRules(read('safety-entry.json'));
  const consentVersions = parseConsentVersions(read('consent-versions.json'));
  const checkinRules = parseCheckinRules(read('checkin-rules.json'));
  const reasonMatrix = parseReasonMatrix(read('reason-matrix.json'));
  const checkinSafetyRules = parseCheckinSafetyRules(read('safety-checkin.json'), checkinRules, reasonMatrix);
  const cards = existsSync(join(dir, 'cards.json')) ? parseCardCatalog(read('cards.json')) : [];
  return { snapshotRules, snapshotSafetyRules, snapshotOptions, entryRules, consentVersions, checkinRules, checkinSafetyRules, reasonMatrix, cards };
}

/**
 * Stand-in cards for local development only (infra/dev/cards.fixture.json): the four fallback
 * cards named in brief 5.4, with made-up timings. Never used in production or in content.
 */
export const devCardsFixture = fileURLToPath(new URL('../../../../infra/dev/cards.fixture.json', import.meta.url));

export function loadDevCards(file: string = devCardsFixture): CardMeta[] {
  return parseCardCatalog(JSON.parse(readFileSync(file, 'utf8')));
}
