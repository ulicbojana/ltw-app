import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
import { buildServer } from '../../src/http/server.js';
import { loadContent } from '../../src/http/content.js';
import { REFRESH_COOKIE } from '../../src/http/auth.js';
import { emailHmac, openEmail, randomAuthKeys, type AuthKeys } from '../../src/auth/keys.js';
import { memoryMailer } from '../../src/auth/mailer.js';
import { defaultAuthSettings } from '../../src/auth/service.js';
import type { IdentityDatabase } from '../../src/db/identity/schema.js';
import { identityDb } from '../db/helpers.js';

const content = loadContent();
const HEALTH = content.consentVersions.accepted.health_data[0]!;
const TERMS = content.consentVersions.accepted.terms[0]!;
const MARKETING = content.consentVersions.accepted.marketing[0]!;
const EMAIL = 'Maria.Santos@Example.com';

let pg: PGlite;
let db: Kysely<IdentityDatabase>;
let keys: AuthKeys;
let mailer: ReturnType<typeof memoryMailer>;
let now: Date;
let logLines: string[];
let app: FastifyInstance;

beforeEach(async () => {
  ({ pg, db } = await identityDb());
  keys = randomAuthKeys();
  mailer = memoryMailer();
  now = new Date();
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
    rateLimitPerMinute: 1000,
    auth: {
      db,
      keys,
      mailer,
      settings: { ...defaultAuthSettings, authRoutesPerIpPerMinute: 1000, appOrigin: 'https://app.test', secureCookies: true },
      now: () => now,
    },
  });
});

afterEach(async () => {
  await app.close();
  await pg.close();
});

const post = (url: string, payload?: object, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url, ...(payload ? { payload } : {}), headers });

async function ticket(age = 47): Promise<string> {
  const res = await post('/v1/consent/ticket', { age, healthTextVersion: HEALTH });
  expect(res.statusCode).toBe(200);
  return res.json().consentTicket as string;
}

/** Requests a link and returns the token from the last email. */
async function linkFor(email = EMAIL): Promise<string> {
  const res = await post('/v1/auth/email-link', { email });
  expect(res.statusCode).toBe(202);
  const url = mailer.sent.at(-1)!.url;
  return url.slice(url.indexOf('#signin=') + '#signin='.length);
}

function registration(consentTicket: string, over: Record<string, unknown> = {}) {
  return {
    email: EMAIL,
    consentTicket,
    termsTextVersion: TERMS,
    marketing: { given: false, textVersion: MARKETING },
    reminder: 'evening',
    timeZone: 'Asia/Manila',
    ...over,
  };
}

const refreshCookie = (res: LightMyRequestResponse) => res.cookies.find((c) => c.name === REFRESH_COOKIE);

async function createAccount(over: Record<string, unknown> = {}) {
  const t = await ticket();
  const token = await linkFor();
  const res = await post('/v1/auth/email-link/verify', { token, registration: registration(t, over) });
  expect(res.statusCode).toBe(200);
  return res;
}

describe('POST /v1/consent/ticket (screen 2)', () => {
  it('returns a ticket when she may continue, and stores nothing', async () => {
    const res = await post('/v1/consent/ticket', { age: 47, healthTextVersion: HEALTH });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toMatchObject({ stored: false, exit: null });
    expect(typeof res.json().consentTicket).toBe('string');
    expect(await db.selectFrom('consent_ticket').selectAll().execute()).toEqual([]);
    expect(await db.selectFrom('consent').selectAll().execute()).toEqual([]);
  });

  it('gives no ticket on an age exit, and stores nothing', async () => {
    for (const [age, exit] of [[16, 'under_18'], [30, 'age'], [60, 'age']] as const) {
      const res = await post('/v1/consent/ticket', { age, healthTextVersion: HEALTH });
      expect(res.json()).toEqual({ stored: false, exit, consentTicket: null });
    }
    expect(await db.selectFrom('consent_ticket').selectAll().execute()).toEqual([]);
  });

  it('refuses a consent text version the server does not know', async () => {
    const res = await post('/v1/consent/ticket', { age: 47, healthTextVersion: 'made-up-1' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('unknown_text_version');
  });
});

describe('POST /v1/auth/email-link', () => {
  it('sends a link with the token in the fragment and stores only its hash', async () => {
    const token = await linkFor();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.url.startsWith('https://app.test/#signin=')).toBe(true);
    const rows = await db.selectFrom('email_link_token').selectAll().execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.purpose).toBe('sign_in');
    expect(Buffer.from(rows[0]!.email_hmac!)).toEqual(Buffer.from(emailHmac(keys, EMAIL)));
    expect(Buffer.from(rows[0]!.token_hash).toString('utf8')).not.toContain(token);
    expect(rows[0]!.expires_at.getTime() - now.getTime()).toBe(defaultAuthSettings.signInLinkTtlMs);
  });

  it('answers the same for a known address, an unknown one, and over the per-email limit', async () => {
    await createAccount();
    const known = await post('/v1/auth/email-link', { email: EMAIL });
    const unknown = await post('/v1/auth/email-link', { email: 'nobody@example.com' });
    expect(known.statusCode).toBe(202);
    expect(unknown.statusCode).toBe(202);
    expect(known.json()).toEqual(unknown.json());

    mailer.sent.length = 0;
    for (let i = 0; i < defaultAuthSettings.signInLinksPerEmailPerHour + 2; i++) {
      const res = await post('/v1/auth/email-link', { email: 'limit@example.com' });
      expect(res.statusCode).toBe(202);
      expect(res.json()).toEqual(known.json());
    }
    expect(mailer.sent).toHaveLength(defaultAuthSettings.signInLinksPerEmailPerHour);
  });

  it('rejects something that is not an email address without echoing it', async () => {
    const res = await post('/v1/auth/email-link', { email: 'not-an-email' });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('not-an-email');
  });
});

describe('screen 16: creating the account', () => {
  it('creates the user, both consents, the reminder choice and a session in one go', async () => {
    const res = await createAccount();
    expect(res.json()).toMatchObject({ status: 'created' });
    expect(typeof res.json().accessToken).toBe('string');
    expect(res.json()).not.toHaveProperty('refreshToken');

    const cookie = refreshCookie(res)!;
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Strict', path: '/v1/auth' });

    const user = await db.selectFrom('app_user').selectAll().executeTakeFirstOrThrow();
    expect(user.sign_in_method).toBe('email');
    expect(user.time_zone).toBe('Asia/Manila');
    expect(user.country).toBeNull();
    // The address is sealed, never stored in clear; it opens with the identity key.
    expect(Buffer.from(user.email_enc).toString('latin1')).not.toContain('example.com');
    expect(openEmail(keys, user.email_enc)).toBe(EMAIL.toLowerCase());

    const consents = await db.selectFrom('consent').selectAll().where('pid', '=', user.pid).orderBy('id').execute();
    expect(consents.map((c) => [c.type, c.state, c.text_version])).toEqual([
      ['health_data', 'given', HEALTH],
      ['terms', 'given', TERMS],
    ]);
    const tk = await db.selectFrom('consent_ticket').selectAll().executeTakeFirstOrThrow();
    expect(tk.used_by_pid).toBe(user.pid);
    expect(consents[0]!.ticket_id).toBe(tk.id);

    const reminder = await db.selectFrom('reminder').selectAll().where('pid', '=', user.pid).executeTakeFirstOrThrow();
    expect(reminder).toMatchObject({ slot: 'evening', local_time: null, channel: 'push' });
    expect(await db.selectFrom('auth_session').selectAll().execute()).toHaveLength(1);
  });

  it('stores the screen-2 consent with the time she ticked it', async () => {
    const tickedAt = new Date(now);
    const t = await ticket();
    now = new Date(now.getTime() + 10 * 60_000);
    const token = await linkFor();
    await post('/v1/auth/email-link/verify', { token, registration: registration(t) });
    const health = await db.selectFrom('consent').selectAll().where('type', '=', 'health_data').executeTakeFirstOrThrow();
    const terms = await db.selectFrom('consent').selectAll().where('type', '=', 'terms').executeTakeFirstOrThrow();
    expect(health.at.getTime()).toBe(tickedAt.getTime());
    expect(terms.at.getTime()).toBe(now.getTime());
  });

  it('stores a marketing consent only when she ticked the box', async () => {
    await createAccount({ marketing: { given: true, textVersion: MARKETING } });
    const types = (await db.selectFrom('consent').select('type').execute()).map((c) => c.type).sort();
    expect(types).toEqual(['health_data', 'marketing', 'terms']);
  });

  it('a link works once', async () => {
    const t = await ticket();
    const token = await linkFor();
    expect((await post('/v1/auth/email-link/verify', { token, registration: registration(t) })).statusCode).toBe(200);
    const again = await post('/v1/auth/email-link/verify', { token });
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe('invalid_link');
  });

  it('an expired link does nothing', async () => {
    const t = await ticket();
    const token = await linkFor();
    now = new Date(now.getTime() + defaultAuthSettings.signInLinkTtlMs + 1);
    const res = await post('/v1/auth/email-link/verify', { token, registration: registration(t) });
    expect(res.json().error).toBe('invalid_link');
    expect(await db.selectFrom('app_user').selectAll().execute()).toEqual([]);
  });

  it('without a valid screen-2 ticket, no account is created and the link is not used up', async () => {
    const t = await ticket();
    const token = await linkFor();
    for (const bad of ['forged.ticket', `${t}x`]) {
      const res = await post('/v1/auth/email-link/verify', { token, registration: registration(bad) });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe('consent_required');
    }
    expect(await db.selectFrom('app_user').selectAll().execute()).toEqual([]);
    // Same link, valid ticket: still works.
    const ok = await post('/v1/auth/email-link/verify', { token, registration: registration(t) });
    expect(ok.json().status).toBe('created');
  });

  it('an expired ticket sends her back to screen 2', async () => {
    const t = await ticket();
    now = new Date(now.getTime() + defaultAuthSettings.consentTicketTtlMs + 1);
    const token = await linkFor();
    const res = await post('/v1/auth/email-link/verify', { token, registration: registration(t) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('consent_required');
  });

  it('a ticket signed with another key is refused', async () => {
    const other = await buildServer({
      content,
      logger: false,
      auth: { db, keys: randomAuthKeys(), mailer, settings: defaultAuthSettings },
    });
    const foreign = (await other.inject({ method: 'POST', url: '/v1/consent/ticket', payload: { age: 47, healthTextVersion: HEALTH } })).json()
      .consentTicket as string;
    await other.close();
    const token = await linkFor();
    const res = await post('/v1/auth/email-link/verify', { token, registration: registration(foreign) });
    expect(res.json().error).toBe('consent_required');
  });

  it('one ticket creates at most one account', async () => {
    const t = await ticket();
    const token1 = await linkFor();
    await post('/v1/auth/email-link/verify', { token: token1, registration: registration(t) });
    const token2 = await linkFor('other@example.com');
    const res = await post('/v1/auth/email-link/verify', { token: token2, registration: registration(t, { email: 'other@example.com' }) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('consent_required');
    expect(await db.selectFrom('app_user').selectAll().execute()).toHaveLength(1);
  });

  it('a registration only works for the address the link was sent to', async () => {
    const t = await ticket();
    const token = await linkFor();
    const res = await post('/v1/auth/email-link/verify', { token, registration: registration(t, { email: 'someone-else@example.com' }) });
    expect(res.json().error).toBe('invalid_link');
    expect(await db.selectFrom('app_user').selectAll().execute()).toEqual([]);
  });

  it('refuses unknown text versions and time zones before using the link', async () => {
    const t = await ticket();
    const token = await linkFor();
    const cases: [Record<string, unknown>, string][] = [
      [{ termsTextVersion: 'terms-made-up' }, 'unknown_text_version'],
      [{ marketing: { given: true, textVersion: 'm-made-up' } }, 'unknown_text_version'],
      [{ timeZone: 'Mars/Olympus' }, 'invalid_time_zone'],
    ];
    for (const [over, code] of cases) {
      const res = await post('/v1/auth/email-link/verify', { token, registration: registration(t, over) });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe(code);
    }
    const ok = await post('/v1/auth/email-link/verify', { token, registration: registration(t) });
    expect(ok.json().status).toBe('created');
  });

  it('requires a reminder choice (nothing is pre-selected on screen 16)', async () => {
    const t = await ticket();
    const token = await linkFor();
    const r = registration(t) as Record<string, unknown>;
    delete r.reminder;
    const res = await post('/v1/auth/email-link/verify', { token, registration: r });
    expect(res.statusCode).toBe(400);
  });
});

describe('signing in', () => {
  it('"Already started? Sign in" with a known address signs in, whatever the case and spaces', async () => {
    await createAccount();
    const token = await linkFor(' maria.santos@example.com ');
    const res = await post('/v1/auth/email-link/verify', { token });
    expect(res.json().status).toBe('signed_in');
    expect(refreshCookie(res)).toBeDefined();
    expect(await db.selectFrom('app_user').selectAll().execute()).toHaveLength(1);
    expect(await db.selectFrom('consent').selectAll().execute()).toHaveLength(2);
  });

  it('with an unknown address and no Snapshot, creates nothing: she starts at screen 2', async () => {
    const token = await linkFor('new@example.com');
    const res = await post('/v1/auth/email-link/verify', { token });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'no_account' });
    expect(refreshCookie(res)).toBeUndefined();
    expect(await db.selectFrom('app_user').selectAll().execute()).toEqual([]);
  });

  it('after a deletion request she can no longer sign in', async () => {
    await createAccount();
    await db.updateTable('app_user').set({ deletion_requested_at: now }).execute();
    const token = await linkFor();
    const res = await post('/v1/auth/email-link/verify', { token });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe('account_closed');
  });
});

describe('sessions', () => {
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const cookieHeader = (value: string) => ({ cookie: `${REFRESH_COOKIE}=${value}` });

  it('/v1/me needs a live access token and shows no email', async () => {
    const res = await createAccount();
    expect((await app.inject({ method: 'GET', url: '/v1/me' })).statusCode).toBe(401);
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(res.json().accessToken) });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ signInMethod: 'email', plan: 'free', timeZone: 'Asia/Manila' });
    expect(me.body.toLowerCase()).not.toContain('example.com');
  });

  it('an access token is short-lived', async () => {
    const res = await createAccount();
    now = new Date(now.getTime() + defaultAuthSettings.accessTokenTtlMs + 1);
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(res.json().accessToken) });
    expect(me.statusCode).toBe(401);
  });

  it('refresh rotates the refresh token; the old one stops working', async () => {
    const res = await createAccount();
    const first = refreshCookie(res)!.value;
    const r1 = await post('/v1/auth/refresh', undefined, cookieHeader(first));
    expect(r1.statusCode).toBe(200);
    const second = refreshCookie(r1)!.value;
    expect(second).not.toBe(first);
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(r1.json().accessToken) });
    expect(me.statusCode).toBe(200);
    expect((await post('/v1/auth/refresh', undefined, cookieHeader(first))).statusCode).toBe(401);
    expect((await post('/v1/auth/refresh', undefined, cookieHeader(second))).statusCode).toBe(200);
  });

  it('refresh fails after the session lifetime', async () => {
    const res = await createAccount();
    now = new Date(now.getTime() + defaultAuthSettings.sessionTtlMs + 1);
    expect((await post('/v1/auth/refresh', undefined, cookieHeader(refreshCookie(res)!.value))).statusCode).toBe(401);
  });

  it('sign out ends this session at once', async () => {
    const res = await createAccount();
    const out = await post('/v1/auth/sign-out', undefined, cookieHeader(refreshCookie(res)!.value));
    expect(out.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(res.json().accessToken) })).statusCode).toBe(401);
    expect((await post('/v1/auth/refresh', undefined, cookieHeader(refreshCookie(res)!.value))).statusCode).toBe(401);
  });

  it('sign out on all devices ends every session of the account', async () => {
    const a = await createAccount();
    const b = await post('/v1/auth/email-link/verify', { token: await linkFor() });
    expect(b.json().status).toBe('signed_in');
    const out = await post('/v1/auth/sign-out-all', undefined, bearer(a.json().accessToken));
    expect(out.statusCode).toBe(204);
    for (const s of [a, b]) {
      expect((await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(s.json().accessToken) })).statusCode).toBe(401);
    }
  });
});

describe('logging', () => {
  it('never logs an email address, a token or a ticket', async () => {
    const t = await ticket();
    const token = await linkFor();
    await post('/v1/auth/email-link/verify', { token, registration: registration(t) });
    const all = logLines.join('\n').toLowerCase();
    expect(logLines.length).toBeGreaterThan(0);
    expect(all).not.toContain('example.com');
    expect(all).not.toContain(token.toLowerCase());
    expect(all).not.toContain(t.slice(0, 20).toLowerCase());
  });
});

describe('without auth configured', () => {
  it('the account routes are not there, the Snapshot still works', async () => {
    const bare = await buildServer({ content, logger: false });
    expect((await bare.inject({ method: 'POST', url: '/v1/auth/email-link', payload: { email: EMAIL } })).statusCode).toBe(404);
    expect((await bare.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    await bare.close();
  });
});
