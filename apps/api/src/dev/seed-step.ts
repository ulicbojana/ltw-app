/**
 * LOCAL DEVELOPMENT ONLY. Gives a signed-up account a test step with day 1 in the past, so the
 * check-in (screen 19) can be tried on a later day without waiting. Saving on screen 16 already
 * stores the real first step (brief 5); this replaces it.
 *
 *   npm run dev:seed-step -w @ltw/api -- --email you@example.com [--topic sleep] [--days-ago 1]
 *
 * --topic     sleep | mood | focus | body (default: her topic from the saved Snapshot, else
 *             sleep). The card is that topic's fallback card from brief 5.4 (C06, N1, N5, C17).
 * --days-ago  how many days ago day 1 was (default 1, so today is day 2). The step starts on day 1.
 *
 * A Snapshot saved on screen 16 keeps its answers; only its day 1 moves. An account without one gets
 * a marked empty Snapshot. Running it again replaces the test step and day 1, and deletes her
 * check-ins (they would not fit the new day 1).
 */
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { localDateIn, TOPIC_IDS, addDays, type TopicId } from '@ltw/engine';
import { authKeysFromEnv, emailHmac } from '../auth/keys.js';
import { createKysely, createPool } from '../db/pg.js';
import type { IdentityDatabase } from '../db/identity/schema.js';
import type { VaultDatabase } from '../db/vault/schema.js';
import { localVaultKeysFromEnv } from '../db/vault/env.js';
import { VaultKeyring, DataKeyGoneError } from '../db/vault/keyring.js';
import { seal } from '../db/vault/crypto.js';
import type { SnapshotPayload } from '../db/vault/payloads.js';

const FALLBACK_CARD: Record<TopicId, string> = { sleep: 'C06', mood: 'N1', focus: 'N5', body: 'C17' };

if (process.env.NODE_ENV === 'production') throw new Error('dev:seed-step is for local development only');

const { values } = parseArgs({
  options: { email: { type: 'string' }, topic: { type: 'string' }, 'days-ago': { type: 'string', default: '1' } },
});
const daysAgo = Number(values['days-ago']);
if (!values.email || (values.topic !== undefined && !TOPIC_IDS.includes(values.topic as TopicId)) || !Number.isInteger(daysAgo) || daysAgo < 0 || daysAgo > 60) {
  console.error('Usage: npm run dev:seed-step -w @ltw/api -- --email you@example.com [--topic sleep|mood|focus|body] [--days-ago 0-60]');
  process.exit(1);
}
const idUrl = process.env.IDENTITY_DATABASE_URL;
const vaultUrl = process.env.VAULT_DATABASE_URL;
if (!idUrl || !vaultUrl) throw new Error('IDENTITY_DATABASE_URL and VAULT_DATABASE_URL must be set (.env)');

const identity = createKysely<IdentityDatabase>(createPool(idUrl));
const vault = createKysely<VaultDatabase>(createPool(vaultUrl));
try {
  const { keys } = authKeysFromEnv(process.env);
  const user = await identity
    .selectFrom('app_user')
    .select(['pid', 'time_zone'])
    .where('email_hmac', '=', emailHmac(keys, values.email))
    .executeTakeFirst();
  if (!user) throw new Error('No account with that email. Sign up through screen 16 first.');
  const { pid } = user;
  const keyring = new VaultKeyring(vault, localVaultKeysFromEnv(process.env).provider);
  let key: Uint8Array;
  try {
    key = await keyring.dataKey(pid);
  } catch (err) {
    if (!(err instanceof DataKeyGoneError)) throw err;
    key = await keyring.createSubject(pid);
  }
  const day1 = addDays(localDateIn(user.time_zone, new Date()), -daysAgo);
  const saved = await vault.selectFrom('snapshot').select(['id', 'chosen_topic']).where('pid', '=', pid).executeTakeFirst();
  const topic = (values.topic as TopicId | undefined) ?? saved?.chosen_topic ?? 'sleep';
  const empty: SnapshotPayload = {
    answers: {},
    roles: [],
    periods: '',
    treatments: [],
    tried: {},
    fitsLife: { minutes: 0, energy: '', quietPlace: null },
    topicScores: { sleep: 0, mood: 0, focus: 0, body: 0 },
    areaWords: { sleep: '', mood: '', focus: '', body: '' },
    herWords: [],
    unanswered: [],
    pattern: 'dev-seed',
    links: [],
    framedTopic: { status: 'resolved', topic, by: 'her_topic' },
    safety: { safetyRulesVersion: 'dev-seed', showSafetyQuestion: false, doctorWarning: false },
    rejectedBeforeSave: [],
  };
  await vault.transaction().execute(async (tx) => {
    await tx.deleteFrom('checkin').where('pid', '=', pid).execute();
    await tx.deleteFrom('step').where('pid', '=', pid).execute();
    if (saved) {
      await tx.updateTable('snapshot').set({ day1_local_date: day1 }).where('id', '=', saved.id).execute();
    } else {
      await tx
        .insertInto('snapshot')
        .values({
          id: randomUUID(),
          pid,
          completed_local_date: day1,
          day1_local_date: day1,
          time_zone: user.time_zone,
          chosen_topic: topic,
          rules_version: 'dev-seed',
          safety_rules_version: 'dev-seed',
          payload_enc: seal(key, { table: 'snapshot', pid }, empty),
        })
        .execute();
    }
    await tx
      .insertInto('step')
      .values({
        id: randomUUID(),
        pid,
        card_id: FALLBACK_CARD[topic],
        topic,
        version: 'standard',
        status: 'active',
        start_local_date: day1,
        content_version: 'dev-seed',
        payload_enc: seal(key, { table: 'step', pid }, { reasonKey: 'dev-seed', outcome: null }),
      })
      .execute();
  });
  console.log(`Test step ${FALLBACK_CARD[topic]} (${topic}) set. Day 1 = ${day1} in ${user.time_zone}. Open the account and tap the check-in.`);
} finally {
  await identity.destroy();
  await vault.destroy();
}
