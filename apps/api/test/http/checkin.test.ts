import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
import { Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { buildServer } from '../../src/http/server.js';
import { loadContent } from '../../src/http/content.js';
import { randomAuthKeys } from '../../src/auth/keys.js';
import { memoryMailer } from '../../src/auth/mailer.js';
import { defaultAuthSettings } from '../../src/auth/service.js';
import { LocalKeyProvider, newDataKey, open, seal } from '../../src/db/vault/crypto.js';
import { VaultKeyring } from '../../src/db/vault/keyring.js';
import type { IdentityDatabase } from '../../src/db/identity/schema.js';
import type { VaultDatabase } from '../../src/db/vault/schema.js';
import type { SnapshotPayload } from '../../src/db/vault/payloads.js';
import { identityDb, vaultDb } from '../db/helpers.js';

const base = loadContent();
// Test cards only (the real card JSON is not in the repo yet).
const content = {
  ...base,
  cards: [
    { id: 'C06', themes: ['sleep' as const], checkWhen: 'next' as const, opts: null, na: false },
    { id: 'N1', themes: ['mood' as const], checkWhen: 'day3' as const, opts: null, na: true },
  ],
};
const HEALTH = content.consentVersions.accepted.health_data[0]!;
const TERMS = content.consentVersions.accepted.terms[0]!;
const MARKETING = content.consentVersions.accepted.marketing[0]!;
const TZ = 'Asia/Manila';

let idPg: PGlite;
let vPg: PGlite;
let identity: Kysely<IdentityDatabase>;
let vault: Kysely<VaultDatabase>;
let keyring: VaultKeyring;
let app: FastifyInstance;
let logLines: string[];
let mailerRef: ReturnType<typeof memoryMailer>;
/** Test clock: 10:00 in Manila on 2 Feb 2027 (day 2 when day 1 is 1 Feb). */
let now: Date;
const setManila = (date: string, time = '10:00') => (now = new Date(`${date}T${time}:00+08:00`));

beforeEach(async () => {
  ({ pg: idPg, db: identity } = await identityDb());
  ({ pg: vPg, db: vault } = await vaultDb());
  keyring = new VaultKeyring(vault, new LocalKeyProvider(newDataKey(), 'test'));
  setManila('2027-02-02');
  logLines = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logLines.push(String(chunk));
      cb();
    },
  });
  app = await buildServer({
    content,
    logger: { level: 'trace', stream },
    rateLimitPerMinute: 10_000,
    auth: {
      db: identity,
      keys: randomAuthKeys(),
      mailer: (mailerRef = memoryMailer()),
      // The test clock jumps days; keep the session alive across them.
      settings: { ...defaultAuthSettings, authRoutesPerIpPerMinute: 1000, appOrigin: 'https://app.test', accessTokenTtlMs: 60 * 86_400_000, sessionTtlMs: 60 * 86_400_000 },
      now: () => now,
    },
    vault: { vault, keyring },
  });
});

afterEach(async () => {
  await app.close();
  await idPg.close();
  await vPg.close();
});

let lastUrl = '';
async function verifyLast(email: string, ticket: string): Promise<string> {
  const token = lastUrl.slice(lastUrl.indexOf('#signin=') + '#signin='.length);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/email-link/verify',
    payload: {
      token,
      registration: { email, consentTicket: ticket, termsTextVersion: TERMS, marketing: { given: false, textVersion: MARKETING }, reminder: 'none', timeZone: TZ },
    },
  });
  expect(res.statusCode).toBe(200);
  return res.json().accessToken as string;
}

/** Writes what the step engine and the saved Snapshot will write later. */
async function seedJourney(pid: string, opts: { topic?: 'sleep' | 'mood'; cardId?: string; day1?: string } = {}) {
  const topic = opts.topic ?? 'sleep';
  const key = await keyring.createSubject(pid);
  const day1 = opts.day1 ?? '2027-02-01';
  await vault
    .insertInto('snapshot')
    .values({
      id: randomUUID(),
      pid,
      completed_local_date: day1,
      day1_local_date: day1,
      time_zone: TZ,
      chosen_topic: topic,
      rules_version: 't',
      safety_rules_version: 't',
      payload_enc: seal(key, { table: 'snapshot', pid }, {} as SnapshotPayload),
    })
    .execute();
  await vault
    .insertInto('step')
    .values({
      id: randomUUID(),
      pid,
      card_id: opts.cardId ?? (topic === 'sleep' ? 'C06' : 'N1'),
      topic,
      version: 'standard',
      status: 'active',
      start_local_date: day1,
      content_version: 't',
      payload_enc: seal(key, { table: 'step', pid }, { reasonKey: 't', outcome: null }),
    })
    .execute();
  return key;
}

const as = (token: string) => ({ authorization: `Bearer ${token}` });
const sleepAnswers = (over: Record<string, unknown> = {}) => ({ dayRating: 'ok', tried: 'yes', topicAnswer: 'ok', wakings: 'no', ...over });

async function put(token: string, date: string, answers: Record<string, unknown>, clientId: string = randomUUID()) {
  return app.inject({ method: 'PUT', url: `/v1/checkin/${date}`, headers: as(token), payload: { clientId, timeZone: TZ, answers } });
}

describe('check-in API', () => {
  let token: string;
  let pid: string;

  it('answers no_step until a Snapshot and step exist', async () => {
    ({ token, pid } = await signUpCapture());
    const res = await app.inject({ method: 'GET', url: `/v1/checkin/today?timeZone=${TZ}`, headers: as(token) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('no_step');
  });

  it('needs a session', async () => {
    const res = await app.inject({ method: 'GET', url: `/v1/checkin/today?timeZone=${TZ}` });
    expect(res.statusCode).toBe(401);
  });

  it('gives today\'s questions with day numbers from 1', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    const res = await app.inject({ method: 'GET', url: `/v1/checkin/today?timeZone=${TZ}`, headers: as(token) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { form, saved } = res.json();
    expect(form).toMatchObject({ localDate: '2027-02-02', dayNumber: 2, topic: 'sleep', cardId: 'C06', cardQuestion: { timing: 'next' } });
    expect(saved).toBeNull();
  });

  it('counts days in the Snapshot time zone and stores the phone zone with each check-in (plan Q6)', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid); // Snapshot done in Manila.
    setManila('2027-02-02', '23:30'); // Already 3 Feb in Tokyo.
    const manila = (await app.inject({ method: 'GET', url: `/v1/checkin/today?timeZone=${TZ}`, headers: as(token) })).json();
    expect(manila.form.localDate).toBe('2027-02-02');
    expect(manila.dayTimeZone).toBe(TZ);
    // She travelled: the phone says Tokyo, but her day is still counted in Manila.
    const tokyo = (await app.inject({ method: 'GET', url: '/v1/checkin/today?timeZone=Asia/Tokyo', headers: as(token) })).json();
    expect(tokyo.form.localDate).toBe('2027-02-02');
    expect(tokyo.dayTimeZone).toBe(TZ);
    const res = await app.inject({
      method: 'PUT',
      url: '/v1/checkin/2027-02-02',
      headers: as(token),
      payload: { clientId: randomUUID(), timeZone: 'Asia/Tokyo', answers: sleepAnswers() },
    });
    expect(res.statusCode).toBe(200);
    // 3 Feb is still the future in Manila.
    const future = await app.inject({
      method: 'PUT',
      url: '/v1/checkin/2027-02-03',
      headers: as(token),
      payload: { clientId: randomUUID(), timeZone: 'Asia/Tokyo', answers: sleepAnswers() },
    });
    expect(future.statusCode).toBe(400);
    const row = await vault.selectFrom('checkin').select(['time_zone', 'reported_time_zone']).where('pid', '=', pid).executeTakeFirstOrThrow();
    expect(row).toEqual({ time_zone: TZ, reported_time_zone: 'Asia/Tokyo' });

    const bad = await app.inject({ method: 'GET', url: '/v1/checkin/today?timeZone=Mars/Base', headers: as(token) });
    expect(bad.statusCode).toBe(400);
  });

  it('dayTimeZone "phone" switches to the phone zone without a code change', async () => {
    const rules = content.checkinRules as { dayTimeZone: 'snapshot' | 'phone' };
    rules.dayTimeZone = 'phone';
    try {
      ({ token, pid } = await signUpCapture());
      await seedJourney(pid);
      setManila('2027-02-02', '23:30');
      const tokyo = (await app.inject({ method: 'GET', url: '/v1/checkin/today?timeZone=Asia/Tokyo', headers: as(token) })).json();
      expect(tokyo.form.localDate).toBe('2027-02-03');
      expect(tokyo.dayTimeZone).toBe('Asia/Tokyo');
    } finally {
      rules.dayTimeZone = 'snapshot';
    }
  });

  it('stores answers sealed; a second check-in the same day edits the first (brief 6.1)', async () => {
    ({ token, pid } = await signUpCapture());
    const key = await seedJourney(pid);
    const first = await put(token, '2027-02-02', sleepAnswers({ cardAnswer: 'easier' }));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ stored: true, dayNumber: 2, edited: false });
    const second = await put(token, '2027-02-02', sleepAnswers({ dayRating: 'good', cardAnswer: 'same' }));
    expect(second.json().edited).toBe(true);

    const rows = await vault.selectFrom('checkin').selectAll().where('pid', '=', pid).execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ local_date: '2027-02-02', day_number: 2, topic: 'sleep' });
    expect(Buffer.from(rows[0]!.payload_enc).toString('utf8')).not.toContain('good');
    expect(open(key, { table: 'checkin', pid }, rows[0]!.payload_enc).dayRating).toBe(3);
    const answers = await vault.selectFrom('card_answer').selectAll().where('pid', '=', pid).execute();
    expect(answers).toHaveLength(1);
    expect(open(key, { table: 'card_answer', pid }, answers[0]!.payload_enc).answer).toBe('same');

    const today = (await app.inject({ method: 'GET', url: `/v1/checkin/today?timeZone=${TZ}`, headers: as(token) })).json();
    expect(today.saved).toMatchObject({ dayRating: 'good', tried: 'yes', topicAnswer: 'ok', wakings: 'no', cardAnswer: 'same' });
    expect(today.form.cardQuestion).toMatchObject({ timing: 'next' });
  });

  it('a resend from the offline outbox is the same check-in; its id cannot move to another day', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    const clientId = randomUUID();
    expect((await put(token, '2027-02-02', sleepAnswers(), clientId)).statusCode).toBe(200);
    expect((await put(token, '2027-02-02', sleepAnswers(), clientId)).json().edited).toBe(true);
    setManila('2027-02-03');
    const moved = await put(token, '2027-02-03', sleepAnswers(), clientId);
    expect(moved.statusCode).toBe(409);
    expect(moved.json().error).toBe('client_id_conflict');
  });

  it('accepts a late offline check-in, never a future one or one before day 1', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    setManila('2027-02-04');
    const late = await put(token, '2027-02-02', sleepAnswers());
    expect(late.statusCode).toBe(200);
    expect(late.json().dayNumber).toBe(2);
    expect((await put(token, '2027-02-05', sleepAnswers())).json().error).toBe('invalid_date');
    expect((await put(token, '2027-01-31', sleepAnswers())).json().error).toBe('invalid_date');
    expect((await put(token, '2027-02-30', sleepAnswers())).statusCode).toBe(400);
  });

  it('refuses answers outside the form, naming only the field', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    const res = await put(token, '2027-02-02', sleepAnswers({ reasons: ['secret-reason-value'] , wakings: 'once' }));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_answers', field: 'reasons' });
    expect(res.body).not.toContain('secret-reason-value');
    expect((await put(token, '2027-02-02', { dayRating: 'ok', tried: 'yes', topicAnswer: 'ok' })).json().field).toBe('wakings');
  });

  it('Very low 3 days in a row: warning, 6a again, safety events, decision log (brief 8.3)', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    let res;
    for (const d of ['2027-02-02', '2027-02-03', '2027-02-04']) {
      setManila(d);
      res = await put(token, d, sleepAnswers({ dayRating: 'very_low' }));
    }
    expect(res!.json().after.safety).toEqual({ askSafetyQuestion: true, warnings: ['very_low_streak'] });
    const events = await vault.selectFrom('safety_event').select(['type', 'screen']).where('pid', '=', pid).execute();
    expect(events).toEqual(
      expect.arrayContaining([
        { type: 'warning_very_low_streak', screen: 'after_checkin' },
        { type: 'safety_question_asked', screen: 'checkin' },
      ]),
    );
    const logs = await vault.selectFrom('decision_log').select(['kind', 'day_number']).where('pid', '=', pid).execute();
    expect(logs).toEqual([{ kind: 'safety', day_number: 4 }]);

    const yes = await app.inject({ method: 'POST', url: '/v1/checkin/2027-02-04/safety-question', headers: as(token), payload: { crisisShown: true } });
    expect(yes.statusCode).toBe(204);
    // The answer has no place in the request, and what is stored does not say it.
    const old = await app.inject({ method: 'POST', url: '/v1/checkin/2027-02-04/safety-question', headers: as(token), payload: { answer: 'yes' } });
    expect(old.statusCode).toBe(400);
    const types = (await vault.selectFrom('safety_event').select('type').where('pid', '=', pid).execute()).map((e) => e.type).sort();
    expect(types).toEqual(['crisis_shown', 'safety_question_answered', 'safety_question_asked', 'warning_very_low_streak']);
    // Editing the check-in the same day does not ask 6a again.
    const again = await put(token, '2027-02-04', sleepAnswers({ dayRating: 'very_low' }));
    expect(again.json().after.safety.askSafetyQuestion).toBe(false);
    // Nor do the next days of the same streak, until 7 days have passed (Ivana, 28 Dec 2026).
    const asked: boolean[] = [];
    for (const d of ['05', '06', '07', '08', '09', '10', '11']) {
      setManila(`2027-02-${d}`);
      asked.push((await put(token, `2027-02-${d}`, sleepAnswers({ dayRating: 'very_low' }))).json().after.safety.askSafetyQuestion);
    }
    expect(asked).toEqual([false, false, false, false, false, false, true]);

    // The warning stays in the account until she closes it.
    expect((await app.inject({ method: 'GET', url: '/v1/warnings', headers: as(token) })).json()).toEqual({ warnings: ['very_low_streak'] });
    expect((await app.inject({ method: 'POST', url: '/v1/warnings/very_low_streak/close', headers: as(token) })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/v1/warnings', headers: as(token) })).json()).toEqual({ warnings: [] });
    expect((await app.inject({ method: 'POST', url: '/v1/warnings/nope/close', headers: as(token) })).statusCode).toBe(404);
  });

  it('gives the phone what it needs to ask 6a offline: the rule and her last day ratings only (plan Q3)', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    for (const d of ['2027-02-02', '2027-02-03']) {
      setManila(d);
      await put(token, d, sleepAnswers({ dayRating: 'very_low' }));
    }
    setManila('2027-02-04');
    const today = (await app.inject({ method: 'GET', url: `/v1/checkin/today?timeZone=${TZ}`, headers: as(token) })).json();
    expect(today.offlineSafety).toEqual({
      safetyRulesVersion: content.checkinSafetyRules.version,
      veryLowStreak: { warning: 'very_low_streak', dayRatingAtMost: 0, length: 3, withinDays: 7, askSafetyQuestion: true, safetyQuestionRepeatDays: 7 },
      lastSafetyQuestionOn: null,
      recent: [
        { localDate: '2027-02-02', dayRating: 0 },
        { localDate: '2027-02-03', dayRating: 0 },
      ],
    });
  });

  it('pattern with one offer for a free user, capped at 2 in 7 days (brief 6.4)', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    const hot = sleepAnswers({ wakings: 'once', reasons: ['felt_hot'] });
    const results = [];
    for (const d of ['2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06']) {
      setManila(d);
      results.push((await put(token, d, hot)).json().after);
    }
    expect(results[1].pattern).toBeNull();
    expect(results[2]).toMatchObject({ pattern: { reason: 'felt_hot', n: 3, m: 3, unit: 'nights' }, offer: true });
    expect(results[3]).toMatchObject({ pattern: { n: 4 }, offer: true });
    expect(results[4]).toMatchObject({ pattern: { n: 5 }, offer: false });
    // Editing today's check-in keeps one pattern row and adds no offer.
    await put(token, '2027-02-06', hot);
    expect(await vault.selectFrom('pattern_event').select('id').where('pid', '=', pid).execute()).toHaveLength(3);
    const offers = await identity.selectFrom('offer_event').select(['source']).where('pid', '=', pid).execute();
    expect(offers).toEqual([{ source: 'after_checkin' }, { source: 'after_checkin' }]);
  });

  it('screen 21 stores a safety event only', async () => {
    ({ token, pid } = await signUpCapture());
    const res = await app.inject({ method: 'POST', url: '/v1/unusual', headers: as(token), payload: { report: 'lump', timeZone: TZ, fromCheckin: false } });
    expect(res.statusCode).toBe(204);
    const events = await vault.selectFrom('safety_event').select(['type', 'screen', 'local_date']).where('pid', '=', pid).execute();
    expect(events).toEqual([{ type: 'unusual_lump', screen: '21', local_date: '2027-02-02' }]);
  });

  it('never logs answers', async () => {
    ({ token, pid } = await signUpCapture());
    await seedJourney(pid);
    await put(token, '2027-02-02', sleepAnswers({ wakings: 'many_times', reasons: ['needed_toilet'] }));
    const all = logLines.join('\n');
    expect(all).not.toContain('needed_toilet');
    expect(all).not.toContain('many_times');
  });
});

/** Signs up through screens 2 and 16, reading the link from the memory mailer. */
async function signUpCapture(email = 'maria@example.com'): Promise<{ token: string; pid: string }> {
  const ticket = (await app.inject({ method: 'POST', url: '/v1/consent/ticket', payload: { age: 47, healthTextVersion: HEALTH } })).json()
    .consentTicket as string;
  await app.inject({ method: 'POST', url: '/v1/auth/email-link', payload: { email } });
  lastUrl = mailerRef.sent.at(-1)!.url;
  const token = await verifyLast(email, ticket);
  const pid = (await identity.selectFrom('app_user').select('pid').executeTakeFirstOrThrow()).pid;
  return { token, pid };
}
