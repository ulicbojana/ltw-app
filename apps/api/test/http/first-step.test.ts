import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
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

/** The first step (brief 5): picked with the result, stored with the Snapshot on screen 16. */

const content = loadContent();
const accepted = content.consentVersions.accepted;
const TZ = 'Asia/Manila';
const EMAIL = 'maria@example.com';

let idPg: PGlite;
let vPg: PGlite;
let identity: Kysely<IdentityDatabase>;
let vault: Kysely<VaultDatabase>;
let keyring: VaultKeyring;
let keys: AuthKeys;
let mailer: ReturnType<typeof memoryMailer>;
let app: FastifyInstance;
let now: Date;

const start = (c = content) =>
  buildServer({
    content: c,
    logger: false,
    rateLimitPerMinute: 10_000,
    auth: { db: identity, keys, mailer, settings: { ...defaultAuthSettings, authRoutesPerIpPerMinute: 1000 }, now: () => now },
    vault: { vault, keyring },
  });

beforeEach(async () => {
  [{ pg: idPg, db: identity }, { pg: vPg, db: vault }] = await Promise.all([identityDb(), vaultDb()]);
  keyring = new VaultKeyring(vault, new LocalKeyProvider(newDataKey(), 'test'));
  keys = randomAuthKeys();
  mailer = memoryMailer();
  now = new Date();
  app = await start();
});

afterEach(async () => {
  await app.close();
  await Promise.all([idPg.close(), vPg.close()]);
});

const post = (url: string, payload: object, token?: string) =>
  app.inject({ method: 'POST', url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });

const allNever = Object.fromEntries(Object.values(content.snapshotRules.statements).flat().map((id) => [id, 'never']));
const INPUT = { chosenTopic: 'sleep', answers: { ...allNever, s3: 'almostAlways', s4: 'often' }, roles: ['work'] };
const STEP = { treatments: ['hrt'], tried: {} as Record<string, string | null>, fitsLife: { minutes: 5, energy: 'some', quietPlace: true }, rejected: [] as object[] };
const score = async (step: object | undefined = STEP, input: object = INPUT) => post('/v1/snapshot/score', { ...input, ...(step && { step }) });

async function signUp(): Promise<{ token: string; consentTicket: string }> {
  const consentTicket = (await post('/v1/consent/ticket', { age: 47, healthTextVersion: accepted.health_data[0] })).json().consentTicket as string;
  await post('/v1/auth/email-link', { email: EMAIL });
  const registration = {
    email: EMAIL,
    consentTicket,
    termsTextVersion: accepted.terms[0],
    marketing: { given: false, textVersion: accepted.marketing[0] },
    reminder: 'none',
    timeZone: TZ,
  };
  const res = await post('/v1/auth/email-link/verify', { token: mailer.sent.at(-1)!.url.split('#signin=')[1]!, registration });
  return { token: res.json().accessToken, consentTicket };
}
const save = (who: { token: string; consentTicket: string }, record: string, step: typeof STEP = STEP, over: object = {}) =>
  post('/v1/snapshot', { consentTicket: who.consentTicket, record, ...INPUT, periods: 'irregular', ...step, ...over }, who.token);

describe('first step with the result', () => {
  it('comes back with the card text, the version, the reason and the treatment note; nothing is stored', async () => {
    const res = await score();
    expect(res.statusCode).toBe(200);
    // s3 Almost always: C08 has 3 + 3 + 1. It needs 10 minutes and she has 5: the lighter version.
    const card = content.cards.find((c) => c.id === 'C08')!;
    expect(res.json()).toMatchObject({
      stored: false,
      step: {
        version: 'lighter',
        fallback: false,
        reason: { kind: 'statement', statement: 's3' },
        treatmentNote: false,
        card: { id: 'C08', title: 'A cooler night', steps: [card.lighter], whenNot: card.whenNot },
      },
    });
    // The points stay on the server side of the seal.
    expect(res.body).not.toMatch(/candidates|filtered|"points"/);
    expect(await vault.selectFrom('decision_log').select('id').execute()).toEqual([]);
    expect(await vault.selectFrom('step').select('id').execute()).toEqual([]);
  });

  it('a rejected card gives the next one; without the step part there is no step', async () => {
    const next = (await score({ ...STEP, rejected: [{ cardId: 'C08', kind: 'not_for_me' }] })).json().step;
    expect(next).toMatchObject({ card: { id: 'C18' }, treatmentNote: true });
    expect((await post('/v1/snapshot/score', INPUT)).json().step).toBeNull();
  });

  it('m3 and m4 both Almost always still get a step (Ivana, 28 Dec 2026)', async () => {
    const res = await score(STEP, { ...INPUT, chosenTopic: 'mood', answers: { ...allNever, m3: 'almostAlways', m4: 'almostAlways' } });
    expect(res.json().step.card.id).toBe('N16');
  });

  it('refuses unknown options without echoing them', async () => {
    const res = await score({ ...STEP, treatments: ['zz-secret'] });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('zz-secret');
  });

  it('the sealed record with a long decision log still fits the save request', async () => {
    const all = Object.fromEntries(Object.keys(allNever).map((id) => [id, 'almostAlways']));
    const rejected = content.cards.map((c) => ({ cardId: c.id, kind: 'not_for_me' }));
    for (const r of [[], rejected.slice(0, 5), rejected]) {
      expect((await score({ ...STEP, rejected: r }, { ...INPUT, answers: all })).json().record.length).toBeLessThan(8192);
    }
  });
});

describe('first step in the account', () => {
  it('is stored with day 1, a decision log entry and the cards she turned down; the check-in then works', async () => {
    const step = { ...STEP, rejected: [{ cardId: 'C08', kind: 'tried_before' }] };
    const shown = (await score(step)).json();
    const who = await signUp();
    expect((await save(who, shown.record, step)).json()).toEqual({ stored: true, alreadySaved: false });
    // Sent again: still one step.
    expect((await save(who, shown.record, step)).json()).toEqual({ stored: true, alreadySaved: true });

    const log = await vault.selectFrom('decision_log').selectAll().where('kind', '=', 'first_step').execute();
    expect(log).toHaveLength(1);
    const { pid } = log[0]!;
    const key = await keyring.dataKey(pid);
    const day1 = log[0]!.local_date;
    expect(log[0]).toMatchObject({ day_number: 1, chosen_card_id: 'C18', fallback_used: false, content_version: shown.step.contentVersion });
    const details = open(key, { table: 'decision_log', pid }, log[0]!.details_enc);
    expect(details).toMatchObject({ version: 'lighter', reasonKey: 'statement:s4', filtered: [{ cardId: 'C08', filters: ['rejected'] }] });
    expect((details as unknown as { candidates: { cardId: string }[] }).candidates[0]!.cardId).toBe('C18');

    const steps = await vault.selectFrom('step').selectAll().execute();
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      pid, card_id: 'C18', topic: 'sleep', version: 'lighter', status: 'active', start_local_date: day1, end_local_date: null,
      content_version: shown.step.contentVersion, decision_log_id: log[0]!.id,
    });
    expect(open(key, { table: 'step', pid }, steps[0]!.payload_enc)).toEqual({ reasonKey: 'statement:s4', outcome: null });
    expect(await vault.selectFrom('card_rejection').select(['card_id', 'kind', 'local_date']).execute()).toEqual([
      { card_id: 'C08', kind: 'tried_before', local_date: day1 },
    ]);

    const today = async () => (await app.inject({ url: `/v1/checkin/today?timeZone=${TZ}`, headers: { authorization: `Bearer ${who.token}` } })).json().form;
    expect(await today()).toMatchObject({ dayNumber: 1, topic: 'sleep', cardId: 'C18', cardTitle: 'A short walk', cardQuestion: null });
  });

  it('the card question comes on day 2 with the card\'s own text', async () => {
    const step = { ...STEP, rejected: [{ cardId: 'C08', kind: 'tried_before' }] };
    const { record } = (await score(step)).json();
    const who = await signUp();
    await save(who, record, step);
    await vPg.exec("update step set start_local_date = start_local_date - 1; update snapshot set completed_local_date = completed_local_date - 1");
    const res = await app.inject({ url: `/v1/checkin/today?timeZone=${TZ}`, headers: { authorization: `Bearer ${who.token}` } });
    expect(res.json().form.cardQuestion).toEqual({
      timing: 'next',
      options: ['easier', 'same', 'harder'],
      question: content.cards.find((c) => c.id === 'C18')!.check,
      labels: ['More', 'Same', 'Less'],
    });
  });

  it('stores the step she saw, even if the cards changed before she saved', async () => {
    const shown = (await score()).json();
    const who = await signUp();
    await app.close();
    app = await start({ ...content, cards: content.cards.filter((c) => c.id !== 'C08'), cardsVersion: 'cards-newer' });
    expect((await save(who, shown.record)).statusCode).toBe(200);
    expect(await vault.selectFrom('step').select(['card_id', 'content_version']).execute()).toEqual([{ card_id: 'C08', content_version: shown.step.contentVersion }]);
  });

  it('refuses a record made for other step answers', async () => {
    const { record } = (await score()).json();
    const who = await signUp();
    for (const bad of [
      { ...STEP, tried: { less_coffee: 'worse' } },
      { ...STEP, rejected: [{ cardId: 'C08', kind: 'not_for_me' }] },
      { ...STEP, fitsLife: { ...STEP.fitsLife, energy: 'low' } },
    ]) {
      expect((await save(who, record, bad)).json().error).toBe('record_invalid');
    }
    expect(await vault.selectFrom('step').select('id').execute()).toEqual([]);
  });

  it('a record without a step (an older Snapshot) gets its step on saving', async () => {
    const { record } = (await post('/v1/snapshot/score', INPUT)).json();
    await save(await signUp(), record);
    expect((await vault.selectFrom('step').select('card_id').execute()).map((s) => s.card_id)).toEqual(['C08']);
  });

  it('no step in a session where 6a was "Yes" (brief 8.2)', async () => {
    const { record } = (await post('/v1/snapshot/score', INPUT)).json();
    expect((await save(await signUp(), record, STEP, { withoutStep: true })).statusCode).toBe(200);
    expect(await vault.selectFrom('step').select('id').execute()).toEqual([]);
    expect((await vault.selectFrom('decision_log').select('kind').execute()).map((l) => l.kind)).toEqual(['snapshot']);
  });
});

describe('cards.json', () => {
  it('a changed file gets a new version by itself', () => {
    expect(content.cardsVersion).toMatch(/^cards-[0-9a-f]{12}$/);
    expect(loadContent().cardsVersion).toBe(content.cardsVersion);
  });
});
