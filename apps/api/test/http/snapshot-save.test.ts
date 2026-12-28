import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
import { scoreSnapshot } from '@ltw/engine';
import { buildServer } from '../../src/http/server.js';
import { loadContent } from '../../src/http/content.js';
import { randomAuthKeys, type AuthKeys } from '../../src/auth/keys.js';
import { memoryMailer } from '../../src/auth/mailer.js';
import { defaultAuthSettings } from '../../src/auth/service.js';
import { LocalKeyProvider, newDataKey, open } from '../../src/db/vault/crypto.js';
import { VaultKeyring } from '../../src/db/vault/keyring.js';
import type { IdentityDatabase } from '../../src/db/identity/schema.js';
import type { VaultDatabase } from '../../src/db/vault/schema.js';
import { identityDb, vaultDb } from '../db/helpers.js';

const content = loadContent();
const accepted = content.consentVersions.accepted;
const HEALTH = accepted.health_data[0]!;
const TZ = 'Asia/Manila';

let idPg: PGlite;
let vPg: PGlite;
let identity: Kysely<IdentityDatabase>;
let vault: Kysely<VaultDatabase>;
let keyring: VaultKeyring;
let keys: AuthKeys;
let mailer: ReturnType<typeof memoryMailer>;
let app: FastifyInstance;
let logLines: string[];
let now: Date;

const options = () => ({
  rateLimitPerMinute: 10_000,
  auth: { db: identity, keys, mailer, settings: { ...defaultAuthSettings, authRoutesPerIpPerMinute: 1000 }, now: () => now },
  vault: { vault, keyring },
});

beforeEach(async () => {
  [{ pg: idPg, db: identity }, { pg: vPg, db: vault }] = await Promise.all([identityDb(), vaultDb()]);
  keyring = new VaultKeyring(vault, new LocalKeyProvider(newDataKey(), 'test'));
  keys = randomAuthKeys();
  mailer = memoryMailer();
  // The identity trigger compares ticket lifetimes with the real clock, so stay close to it.
  now = new Date();
  logLines = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logLines.push(String(chunk));
      cb();
    },
  });
  app = await buildServer({ content, logger: { level: 'trace', stream }, ...options() });
});

afterEach(async () => {
  await app.close();
  await Promise.all([idPg.close(), vPg.close()]);
});

const post = (url: string, payload: object, token?: string) =>
  app.inject({ method: 'POST', url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

function answers(over: Record<string, string> = {}) {
  const all = Object.values(content.snapshotRules.statements).flat();
  return { ...Object.fromEntries(all.map((id) => [id, 'never'])), ...over };
}
const INPUT = { chosenTopic: 'mood', answers: answers({ m1: 'often', m2: 'almostAlways', s2: 'often' }), roles: ['work', 'carer'] };
const EXTRAS = {
  periods: 'changing',
  treatments: ['hrt'],
  tried: { writing: 'no_change', supplements: null },
  fitsLife: { minutes: 15, energy: 'low', quietPlace: false },
};

const ticketFor = async () => (await post('/v1/consent/ticket', { age: 47, healthTextVersion: HEALTH })).json().consentTicket as string;
const recordFor = async (input: object = INPUT) => (await post('/v1/snapshot/score', input)).json().record as string;

async function signIn(email: string, consentTicket?: string): Promise<{ status: string; token: string }> {
  await post('/v1/auth/email-link', { email });
  const token = mailer.sent.at(-1)!.url.split('#signin=')[1]!;
  const registration = consentTicket && {
    email,
    consentTicket,
    termsTextVersion: accepted.terms[0],
    marketing: { given: false, textVersion: accepted.marketing[0] },
    reminder: 'none',
    timeZone: TZ,
  };
  const res = await post('/v1/auth/email-link/verify', { token, ...(registration ? { registration } : {}) });
  expect(res.statusCode).toBe(200);
  return { status: res.json().status, token: res.json().accessToken };
}
const pidOf = async (n = 0) => (await identity.selectFrom('app_user').select('pid').orderBy('created_at').execute())[n]!.pid;
const nothingStored = async () => {
  for (const table of ['vault_subject', 'snapshot', 'decision_log', 'safety_event'] as const) {
    expect(await vault.selectFrom(table).selectAll().execute(), table).toEqual([]);
  }
};

describe('POST /v1/snapshot (screen 16, plan Q2)', () => {
  it('before she saves, nothing is stored: scoring and consent leave no trace', async () => {
    await ticketFor();
    const res = await post('/v1/snapshot/score', INPUT);
    expect(res.json().stored).toBe(false);
    expect(res.json().record).toMatch(/^v1\./);
    await nothingStored();
  });

  it('stores the answers sealed, the result and one decision record, under day 1', async () => {
    const ticket = await ticketFor();
    const record = await recordFor();
    const { token } = await signIn('maria@example.com', ticket);
    const res = await post('/v1/snapshot', { consentTicket: ticket, record, ...INPUT, ...EXTRAS }, token);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({ stored: true, alreadySaved: false });

    const pid = await pidOf();
    const key = await keyring.dataKey(pid);
    const expected = scoreSnapshot(INPUT as never, content.snapshotRules, content.snapshotSafetyRules);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);

    const snap = await vault.selectFrom('snapshot').selectAll().executeTakeFirstOrThrow();
    expect(snap).toMatchObject({
      pid,
      completed_local_date: today,
      time_zone: TZ,
      chosen_topic: 'mood',
      rules_version: content.snapshotRules.version,
      safety_rules_version: content.snapshotSafetyRules.version,
    });
    expect(Buffer.from(snap.payload_enc).toString('latin1')).not.toContain('almostAlways');
    const payload = open(key, { table: 'snapshot', pid }, snap.payload_enc);
    expect(payload).toMatchObject({ ...EXTRAS, answers: INPUT.answers, roles: INPUT.roles, topicScores: expected.topicScores, pattern: expected.pattern });

    // The first step has its own record: first-step.test.ts.
    const logs = await vault.selectFrom('decision_log').selectAll().where('kind', '=', 'snapshot').execute();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ pid, kind: 'snapshot', local_date: today, day_number: 1, content_version: content.snapshotRules.version });
    expect(open(key, { table: 'decision_log', pid }, logs[0]!.details_enc)).toMatchObject({
      source: 'snapshot',
      completedAt: now.toISOString(),
      safety: expected.safety,
      outcome: { pattern: expected.pattern, links: expected.links },
    });
    // The identity database learns nothing about her answers, and the log neither.
    expect(logLines.join('')).not.toMatch(/almostAlways|changing|hrt|no_change/);
  });

  /** 23:55 in Manila on some day near now, and that date. */
  const lateEvening = () => {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);
    return { date, at: new Date(`${date}T23:55:00+08:00`) };
  };
  const nextDate = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const dates = () => vault.selectFrom('snapshot').select(['completed_local_date', 'day1_local_date']).executeTakeFirstOrThrow();

  it('day 1 is the day she saved her account, not the day she completed the Snapshot (Ivana, 28 Dec 2026)', async () => {
    const { date, at } = lateEvening();
    now = at;
    const ticket = await ticketFor();
    const record = await recordFor();
    now = new Date(at.getTime() + 10 * 60_000); // 00:05 the next day
    const { token } = await signIn('maria@example.com', ticket);
    await post('/v1/snapshot', { consentTicket: ticket, record, ...INPUT, ...EXTRAS }, token);
    expect(await dates()).toEqual({ completed_local_date: date, day1_local_date: nextDate(date) });
    expect(await vault.selectFrom('decision_log').select(['kind', 'local_date', 'day_number']).orderBy('kind').execute()).toEqual([
      { kind: 'first_step', local_date: nextDate(date), day_number: 1 },
      { kind: 'snapshot', local_date: nextDate(date), day_number: 1 },
    ]);
  });

  it('day 1 stays the day of the account when the upload arrives after midnight', async () => {
    const { date, at } = lateEvening();
    now = at;
    const ticket = await ticketFor();
    const record = await recordFor();
    const { token } = await signIn('maria@example.com', ticket);
    now = new Date(at.getTime() + 10 * 60_000);
    expect((await post('/v1/snapshot', { consentTicket: ticket, record, ...INPUT, ...EXTRAS }, token)).statusCode).toBe(200);
    expect((await dates()).day1_local_date).toBe(date);
  });

  it('an account that already existed starts day 1 when the Snapshot is saved in it', async () => {
    const { date, at } = lateEvening();
    now = at;
    await signIn('maria@example.com', await ticketFor());
    now = new Date(at.getTime() + 10 * 60_000);
    const second = await ticketFor();
    const { token } = await signIn('maria@example.com', second);
    await post('/v1/snapshot', { consentTicket: second, record: await recordFor(), ...INPUT, ...EXTRAS }, token);
    expect((await dates()).day1_local_date).toBe(nextDate(date));
  });

  it('6a asked in the Snapshot leaves one safety event and no answer', async () => {
    const input = { ...INPUT, answers: answers({ m3: 'almostAlways', m4: 'almostAlways' }) };
    const ticket = await ticketFor();
    const { token } = await signIn('maria@example.com', ticket);
    const body = { consentTicket: ticket, record: await recordFor(input), ...input, ...EXTRAS };
    // The request has no place for the answer: one that carries it is refused.
    expect((await post('/v1/snapshot', { ...body, safetyAnswer: 'no' }, token)).statusCode).toBe(400);
    expect((await post('/v1/snapshot', body, token)).statusCode).toBe(200);
    expect(await vault.selectFrom('safety_event').select(['type', 'screen']).execute()).toEqual([{ type: 'safety_question_asked', screen: '6a' }]);
  });

  it('stores what she saw, even if the rules changed before she saved', async () => {
    const ticket = await ticketFor();
    const record = await recordFor();
    const { token } = await signIn('maria@example.com', ticket);
    await app.close();
    app = await buildServer({ content: { ...content, snapshotRules: { ...content.snapshotRules, version: 'newer' } }, logger: false, ...options() });
    expect((await post('/v1/snapshot', { consentTicket: ticket, record, ...INPUT, ...EXTRAS }, token)).statusCode).toBe(200);
    expect((await vault.selectFrom('snapshot').select('rules_version').executeTakeFirstOrThrow()).rules_version).toBe(content.snapshotRules.version);
  });

  it('sent again (also twice at once), it is stored once', async () => {
    const ticket = await ticketFor();
    const body = { consentTicket: ticket, record: await recordFor(), ...INPUT, ...EXTRAS };
    const { token } = await signIn('maria@example.com', ticket);
    const both = await Promise.all([post('/v1/snapshot', body, token), post('/v1/snapshot', body, token)]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    expect((await post('/v1/snapshot', body, token)).json()).toEqual({ stored: true, alreadySaved: true });
    expect(await vault.selectFrom('snapshot').select('id').execute()).toHaveLength(1);
    expect((await vault.selectFrom('decision_log').select('kind').execute()).map((l) => l.kind).sort()).toEqual(['first_step', 'snapshot']);
    expect(await vault.selectFrom('step').select('id').execute()).toHaveLength(1);
  });

  it('refuses a record that was changed or belongs to other answers', async () => {
    const ticket = await ticketFor();
    const record = await recordFor();
    const { token } = await signIn('maria@example.com', ticket);
    const other = await recordFor({ ...INPUT, answers: answers() });
    for (const bad of [other, `${record.slice(0, -4)}AAAA`, 'v1.x', 'nonsense']) {
      const res = await post('/v1/snapshot', { consentTicket: ticket, record: bad, ...INPUT, ...EXTRAS }, token);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('record_invalid');
    }
    await nothingStored();
  });

  it('on a shared phone, one woman\'s Snapshot never lands in another account', async () => {
    const mariaTicket = await ticketFor();
    const body = { consentTicket: mariaTicket, record: await recordFor(), ...INPUT, ...EXTRAS };
    await signIn('maria@example.com', mariaTicket);
    const { token: ana } = await signIn('ana@example.com', await ticketFor());
    const res = await post('/v1/snapshot', body, ana);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('other_account');
    await nothingStored();
  });

  it('an existing account keeps its first Snapshot; without one, a new Snapshot is stored', async () => {
    const first = await ticketFor();
    const { token } = await signIn('maria@example.com', first);
    // She saved again with a new ticket before the first Snapshot ever arrived.
    const second = await ticketFor();
    const again = await signIn('maria@example.com', second);
    expect(again.status).toBe('signed_in');
    const body = { consentTicket: second, record: await recordFor(), ...INPUT, ...EXTRAS };
    expect((await post('/v1/snapshot', body, again.token)).json()).toEqual({ stored: true, alreadySaved: false });
    const res = await post('/v1/snapshot', { ...body, consentTicket: await ticketFor() }, token);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('snapshot_exists');
  });

  it('needs a session, a ticket, and a health-data consent that still stands', async () => {
    const ticket = await ticketFor();
    const body = { consentTicket: ticket, record: await recordFor(), ...INPUT, ...EXTRAS };
    expect((await post('/v1/snapshot', body)).statusCode).toBe(401);
    const { token } = await signIn('maria@example.com', ticket);
    expect((await post('/v1/snapshot', { ...body, consentTicket: 'forged.ticket' }, token)).json().error).toBe('consent_required');
    await identity.insertInto('consent').values({ pid: await pidOf(), type: 'health_data', state: 'withdrawn', text_version: HEALTH }).execute();
    expect((await post('/v1/snapshot', body, token)).json().error).toBe('consent_required');
    await nothingStored();
  });

  it('refuses unknown options without echoing them; ignores quiet place when it was not asked', async () => {
    const ticket = await ticketFor();
    const input = { chosenTopic: 'focus', answers: answers(), roles: ['none'] };
    const { token } = await signIn('maria@example.com', ticket);
    const body = { consentTicket: ticket, record: await recordFor(input), ...input, ...EXTRAS };
    const bad = await post('/v1/snapshot', { ...body, treatments: ['zz-secret'] }, token);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('invalid_snapshot');
    expect(bad.body).not.toContain('zz-secret');
    expect((await post('/v1/snapshot', body, token)).statusCode).toBe(200);
    const pid = await pidOf();
    const row = await vault.selectFrom('snapshot').select('payload_enc').executeTakeFirstOrThrow();
    expect(open(await keyring.dataKey(pid), { table: 'snapshot', pid }, row.payload_enc).fitsLife.quietPlace).toBeNull();
  });

  it('after a failed vault write the same request works again', async () => {
    const ticket = await ticketFor();
    const body = { consentTicket: ticket, record: await recordFor(), ...INPUT, ...EXTRAS };
    const { token } = await signIn('maria@example.com', ticket);
    await vPg.exec('alter table decision_log rename to decision_log_off');
    expect((await post('/v1/snapshot', body, token)).statusCode).toBe(500);
    await vPg.exec('alter table decision_log_off rename to decision_log');
    await nothingStored(); // One transaction: no half-saved Snapshot.
    expect((await post('/v1/snapshot', body, token)).json()).toEqual({ stored: true, alreadySaved: false });
  });
});
