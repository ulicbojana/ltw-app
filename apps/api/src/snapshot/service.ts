import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  localDateIn,
  snapshotChecks,
  validateSnapshotExtras,
  type SnapshotExtras,
  type SnapshotInput,
  type SnapshotOptions,
  type SnapshotRules,
  type SnapshotSafetyRules,
} from '@ltw/engine';
import { checkSaveConsent, type AuthDeps } from '../auth/service.js';
import type { VaultDatabase } from '../db/vault/schema.js';
import type { SnapshotPayload } from '../db/vault/payloads.js';
import { seal } from '../db/vault/crypto.js';
import { DataKeyGoneError, type VaultKeyring } from '../db/vault/keyring.js';
import { openSnapshotRecord, snapshotInputsDigest, snapshotRecordKey } from './record.js';

/**
 * Saves the Snapshot with the account (screen 16; brief 9.4, plan Q2).
 *
 * Runs right after the account is created. Identity and vault are two databases and cannot share
 * a transaction, so the phone keeps the answers until this call succeeds and sends them again if
 * it did not; saving the same Snapshot twice changes nothing.
 */

export interface SnapshotSaveDeps {
  auth: AuthDeps;
  vault: Kysely<VaultDatabase>;
  keyring: VaultKeyring;
  content: { snapshotRules: SnapshotRules; snapshotSafetyRules: SnapshotSafetyRules; snapshotOptions: SnapshotOptions };
}

export interface SnapshotSaveInput {
  /** The screen-2 ticket this Snapshot was made under; ties it to this account. */
  consentTicket: string;
  /** Sealed decision record from /v1/snapshot/score. */
  record: string;
  input: SnapshotInput;
  extras: SnapshotExtras;
}

export class SnapshotSaveError extends Error {
  constructor(
    readonly code: 'record_invalid' | 'snapshot_exists',
    message: string,
  ) {
    super(message);
    this.name = 'SnapshotSaveError';
  }
}

const isUniqueViolation = (err: unknown) => (err as { code?: unknown } | null)?.code === '23505';

export async function saveSnapshot(deps: SnapshotSaveDeps, pid: string, s: SnapshotSaveInput): Promise<{ alreadySaved: boolean }> {
  const { usedForThisAccount } = await checkSaveConsent(deps.auth, pid, s.consentTicket);

  // One Snapshot per account, since it defines day 1 (DM-6). A resend of the same one is fine.
  const exists = async () => (await deps.vault.selectFrom('snapshot').select('id').where('pid', '=', pid).executeTakeFirst()) !== undefined;
  const answerExisting = () => {
    if (usedForThisAccount) return { alreadySaved: true };
    throw new SnapshotSaveError('snapshot_exists', 'This account already has a Snapshot');
  };
  if (await exists()) return answerExisting();

  const record = openSnapshotRecord(snapshotRecordKey(deps.auth.keys), s.record);
  if (!record || record.inputsDigest !== snapshotInputsDigest(s.input)) {
    throw new SnapshotSaveError('record_invalid', 'The decision record does not match the answers');
  }
  validateSnapshotExtras(s.extras, deps.content.snapshotOptions);
  // Quiet place counts only when the question applied (brief 4.5).
  const { askQuietPlace } = snapshotChecks(s.input, deps.content.snapshotRules, deps.content.snapshotSafetyRules);

  // Day 1 is the day she saved her account on screen 16 (CLAUDE.md rule 1; Ivana, 28 Dec 2026): the day
  // the account was created, also when this upload arrives later because she was offline. An account
  // that existed before this Snapshot starts on the day the Snapshot is saved in it.
  const user = await deps.auth.db.selectFrom('app_user').select(['time_zone', 'created_at']).where('pid', '=', pid).executeTakeFirstOrThrow();
  const now = deps.auth.now ? deps.auth.now() : new Date();
  const day1 = localDateIn(user.time_zone, usedForThisAccount ? new Date(user.created_at) : now);
  const completedOn = localDateIn(user.time_zone, record.completedAt);
  const { result } = record;

  const payload: SnapshotPayload = {
    answers: s.input.answers,
    roles: s.input.roles,
    periods: s.extras.periods,
    treatments: s.extras.treatments,
    tried: s.extras.tried,
    fitsLife: { ...s.extras.fitsLife, quietPlace: askQuietPlace ? s.extras.fitsLife.quietPlace : null },
    topicScores: result.topicScores,
    areaWords: result.areaWords,
    herWords: result.herWords,
    unanswered: result.unanswered,
    pattern: result.pattern,
    links: result.links,
    framedTopic: result.framedTopic,
    safety: result.safety,
    rejectedBeforeSave: [],
  };

  try {
    await deps.vault.transaction().execute(async (tx) => {
      let key: Uint8Array;
      try {
        key = await deps.keyring.dataKey(pid, tx);
      } catch (err) {
        if (!(err instanceof DataKeyGoneError)) throw err;
        key = await deps.keyring.createSubject(pid, tx);
      }
      await tx
        .insertInto('snapshot')
        .values({
          id: randomUUID(),
          pid,
          completed_local_date: completedOn,
          day1_local_date: day1,
          time_zone: user.time_zone,
          chosen_topic: s.input.chosenTopic,
          rules_version: result.rulesVersion,
          safety_rules_version: result.safety.safetyRulesVersion,
          payload_enc: seal(key, { table: 'snapshot', pid }, payload),
        })
        .execute();
      await tx
        .insertInto('decision_log')
        .values({
          id: randomUUID(),
          pid,
          kind: 'snapshot',
          local_date: day1,
          day_number: 1,
          content_version: result.rulesVersion,
          details_enc: seal(key, { table: 'decision_log', pid }, {
            source: 'snapshot',
            inputsDigest: record.inputsDigest,
            completedAt: record.completedAt.toISOString(),
            safety: result.safety,
            topicScores: result.topicScores,
            outcome: { pattern: result.pattern, links: result.links, framedTopic: result.framedTopic, herWords: result.herWords },
          }),
        })
        .execute();
      // 6a was asked in this Snapshot (brief 8.5). Only that it was asked: her answer is not stored
      // anywhere, and a crisis screen opened before the account existed is not linked to her.
      if (result.safety.showSafetyQuestion) {
        await tx
          .insertInto('safety_event')
          .values({
            id: randomUUID(),
            pid,
            type: 'safety_question_asked',
            screen: '6a',
            local_date: completedOn,
            at: record.completedAt,
            safety_content_version: result.safety.safetyRulesVersion,
          })
          .execute();
      }
    });
  } catch (err) {
    // Sent twice at the same time (two tabs): the other one won.
    if (isUniqueViolation(err) && (await exists())) return answerExisting();
    throw err;
  }
  return { alreadySaved: false };
}
