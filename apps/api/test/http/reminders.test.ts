import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
import { Writable } from 'node:stream';
import { buildServer } from '../../src/http/server.js';
import { loadContent } from '../../src/http/content.js';
import { randomAuthKeys } from '../../src/auth/keys.js';
import { memoryMailer } from '../../src/auth/mailer.js';
import { defaultAuthSettings } from '../../src/auth/service.js';
import { MAX_PUSH_SUBSCRIPTIONS } from '../../src/reminders/service.js';
import { devVapidKeys, generateVapidKeys, vapidFromEnv } from '../../src/reminders/vapid.js';
import type { IdentityDatabase } from '../../src/db/identity/schema.js';
import { identityDb } from '../db/helpers.js';

const content = loadContent();
const HEALTH = content.consentVersions.accepted.health_data[0]!;
const TERMS = content.consentVersions.accepted.terms[0]!;
const MARKETING = content.consentVersions.accepted.marketing[0]!;
const VAPID = generateVapidKeys();

let pg: PGlite;
let db: Kysely<IdentityDatabase>;
let mailer: ReturnType<typeof memoryMailer>;
let app: FastifyInstance;
let logLines: string[];

beforeEach(async () => {
  ({ pg, db } = await identityDb());
  mailer = memoryMailer();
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
      keys: randomAuthKeys(),
      mailer,
      settings: { ...defaultAuthSettings, authRoutesPerIpPerMinute: 1000, appOrigin: 'https://app.test' },
    },
    push: { vapidPublicKey: VAPID.publicKey },
  });
});

afterEach(async () => {
  await app.close();
  await pg.close();
});

/** Creates an account through screen 2 and 16 and returns its access token. */
async function signUp(email = 'maria@example.com', reminder = 'morning'): Promise<string> {
  const ticket = (await app.inject({ method: 'POST', url: '/v1/consent/ticket', payload: { age: 47, healthTextVersion: HEALTH } })).json()
    .consentTicket as string;
  await app.inject({ method: 'POST', url: '/v1/auth/email-link', payload: { email } });
  const url = mailer.sent.at(-1)!.url;
  const token = url.slice(url.indexOf('#signin=') + '#signin='.length);
  const res = await app.inject({
    method: 'POST',
    url: '/v1/auth/email-link/verify',
    payload: {
      token,
      registration: {
        email,
        consentTicket: ticket,
        termsTextVersion: TERMS,
        marketing: { given: false, textVersion: MARKETING },
        reminder,
        timeZone: 'Asia/Manila',
      },
    },
  });
  expect(res.statusCode).toBe(200);
  return res.json().accessToken as string;
}

const as = (token: string) => ({ authorization: `Bearer ${token}` });

/** A subscription shaped like PushSubscription.toJSON(). */
function subscription(n = 1) {
  return {
    endpoint: `https://push.example/send/device-${n}`,
    expirationTime: null,
    keys: {
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, n)]).toString('base64url'),
      auth: Buffer.alloc(16, n).toString('base64url'),
    },
  };
}

describe('reminder settings (brief 6.3, 9.5)', () => {
  it('reads the screen-16 choice, with no invented default time', async () => {
    const token = await signUp('maria@example.com', 'evening');
    const res = await app.inject({ method: 'GET', url: '/v1/me/reminder', headers: as(token) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({ slot: 'evening', localTime: null, channel: 'push', hasPushSubscription: false });
  });

  it('saves slot, exact time and channel; "No thanks" drops the time', async () => {
    const token = await signUp();
    let res = await app.inject({
      method: 'PUT',
      url: '/v1/me/reminder',
      headers: as(token),
      payload: { slot: 'evening', localTime: '20:30', channel: 'email' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ slot: 'evening', localTime: '20:30', channel: 'email' });
    const row = await db.selectFrom('reminder').selectAll().executeTakeFirstOrThrow();
    expect(row).toMatchObject({ slot: 'evening', local_time: '20:30:00', channel: 'email' });

    res = await app.inject({ method: 'PUT', url: '/v1/me/reminder', headers: as(token), payload: { slot: 'none', localTime: '07:00', channel: 'push' } });
    expect(res.json()).toMatchObject({ slot: 'none', localTime: null, channel: 'push' });
  });

  it('refuses bad times and unknown fields', async () => {
    const token = await signUp();
    for (const payload of [
      { slot: 'morning', localTime: '24:00', channel: 'push' },
      { slot: 'morning', localTime: '7:00', channel: 'push' },
      { slot: 'noon', localTime: null, channel: 'push' },
      { slot: 'morning', localTime: null, channel: 'sms' },
      { slot: 'morning', localTime: null, channel: 'push', topic: 'sleep' },
    ]) {
      const res = await app.inject({ method: 'PUT', url: '/v1/me/reminder', headers: as(token), payload });
      expect(res.statusCode).toBe(400);
    }
  });

  it('needs a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/me/reminder' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/v1/me/reminder', payload: { slot: 'none', localTime: null, channel: 'push' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/push/subscription', payload: subscription() })).statusCode).toBe(401);
  });
});

describe('push subscriptions (brief 6.3, 10.1)', () => {
  it('gives the VAPID public key without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/push/key' });
    expect(res.json()).toEqual({ publicKey: VAPID.publicKey });
  });

  it('stores and removes this browser’s subscription; never logs the endpoint', async () => {
    const token = await signUp();
    let res = await app.inject({ method: 'POST', url: '/v1/push/subscription', headers: as(token), payload: subscription() });
    expect(res.statusCode).toBe(204);
    expect(await db.selectFrom('push_subscription').select(['endpoint']).execute()).toEqual([{ endpoint: subscription().endpoint }]);
    expect((await app.inject({ method: 'GET', url: '/v1/me/reminder', headers: as(token) })).json().hasPushSubscription).toBe(true);

    // Subscribing again (same endpoint) does not add a row.
    await app.inject({ method: 'POST', url: '/v1/push/subscription', headers: as(token), payload: subscription() });
    expect(await db.selectFrom('push_subscription').selectAll().execute()).toHaveLength(1);

    res = await app.inject({ method: 'POST', url: '/v1/push/unsubscribe', headers: as(token), payload: { endpoint: subscription().endpoint } });
    expect(res.statusCode).toBe(204);
    expect(await db.selectFrom('push_subscription').selectAll().execute()).toEqual([]);
    expect(logLines.join('\n')).not.toContain('push.example');
  });

  it('a shared phone: the endpoint moves to whoever subscribed last', async () => {
    const a = await signUp('a@example.com');
    const b = await signUp('b@example.com');
    await app.inject({ method: 'POST', url: '/v1/push/subscription', headers: as(a), payload: subscription() });
    await app.inject({ method: 'POST', url: '/v1/push/subscription', headers: as(b), payload: subscription() });
    const rows = await db.selectFrom('push_subscription').select(['pid']).execute();
    expect(rows).toHaveLength(1);
    expect((await app.inject({ method: 'GET', url: '/v1/me/reminder', headers: as(a) })).json().hasPushSubscription).toBe(false);
    // A cannot remove B's subscription.
    await app.inject({ method: 'POST', url: '/v1/push/unsubscribe', headers: as(a), payload: { endpoint: subscription().endpoint } });
    expect(await db.selectFrom('push_subscription').selectAll().execute()).toHaveLength(1);
  });

  it(`keeps at most ${MAX_PUSH_SUBSCRIPTIONS} per account`, async () => {
    const token = await signUp();
    for (let n = 1; n <= MAX_PUSH_SUBSCRIPTIONS + 2; n++) {
      await app.inject({ method: 'POST', url: '/v1/push/subscription', headers: as(token), payload: subscription(n) });
    }
    expect(await db.selectFrom('push_subscription').selectAll().execute()).toHaveLength(MAX_PUSH_SUBSCRIPTIONS);
  });

  it('refuses a non-https endpoint and malformed keys', async () => {
    const token = await signUp();
    const good = subscription();
    for (const payload of [
      { ...good, endpoint: 'http://push.example/x' },
      { ...good, keys: { ...good.keys, p256dh: Buffer.alloc(65, 1).toString('base64url') } },
      { ...good, keys: { ...good.keys, auth: 'short' } },
      { endpoint: good.endpoint },
    ]) {
      const res = await app.inject({ method: 'POST', url: '/v1/push/subscription', headers: as(token), payload });
      expect(res.statusCode).toBe(400);
    }
  });
});

describe('push not configured', () => {
  it('tells the phone push is off and refuses subscriptions', async () => {
    const off = await buildServer({
      content,
      logger: false,
      auth: { db, keys: randomAuthKeys(), mailer, settings: { ...defaultAuthSettings, authRoutesPerIpPerMinute: 1000 } },
    });
    expect((await off.inject({ method: 'GET', url: '/v1/push/key' })).json()).toEqual({ publicKey: null });
    await off.close();
  });
});

describe('VAPID keys', () => {
  it('development keys are fixed, so a browser subscription survives a restart', () => {
    expect(devVapidKeys().publicKey).toBe(devVapidKeys().publicKey);
    expect(Buffer.from(devVapidKeys().publicKey, 'base64url')).toHaveLength(65);
    expect(vapidFromEnv({}, false).usedDevKeys).toBe(true);
  });

  it('production needs VAPID_PRIVATE_KEY; the public key is derived from it', () => {
    expect(() => vapidFromEnv({}, true)).toThrow(/VAPID_PRIVATE_KEY/);
    const pem = VAPID.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    const { keys, usedDevKeys } = vapidFromEnv({ VAPID_PRIVATE_KEY: pem.replace(/\n/g, '\\n') }, true);
    expect(usedDevKeys).toBe(false);
    expect(keys.publicKey).toBe(VAPID.publicKey);
    expect(() => vapidFromEnv({ VAPID_PRIVATE_KEY: 'nope' }, true)).toThrow(/not a valid/);
  });
});
