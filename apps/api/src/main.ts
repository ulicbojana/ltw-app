import { buildServer } from './http/server.js';
import { authKeysFromEnv } from './auth/keys.js';
import { consoleMailer } from './auth/mailer.js';
import { vapidFromEnv } from './reminders/vapid.js';
import { defaultAuthSettings, type AuthSettings } from './auth/service.js';
import { createKysely, createPool } from './db/pg.js';
import type { IdentityDatabase } from './db/identity/schema.js';
import type { VaultDatabase } from './db/vault/schema.js';
import { localVaultKeysFromEnv } from './db/vault/env.js';
import { VaultKeyring } from './db/vault/keyring.js';
import { loadContent, loadDevCards } from './http/content.js';

const env = process.env;
const production = env.NODE_ENV === 'production';
const port = Number(env.PORT ?? 3000);
const host = env.HOST ?? '0.0.0.0';
const rateLimitPerMinute = env.RATE_LIMIT_PER_MINUTE ? Number(env.RATE_LIMIT_PER_MINUTE) : undefined;

/**
 * Accounts and sign-in need the identity database. Without IDENTITY_DATABASE_URL (local work on
 * the Snapshot screens only) the API starts without those routes; in production it must be set.
 */
function authFromEnv() {
  const url = env.IDENTITY_DATABASE_URL;
  if (!url) {
    if (production) throw new Error('IDENTITY_DATABASE_URL is required in production');
    console.warn('[ltw] IDENTITY_DATABASE_URL is not set: account and sign-in routes are off. Run npm run db:up and copy .env.example to .env.');
    return undefined;
  }
  // The email provider is not chosen yet (plan 8). Until it is, production cannot start.
  if (production) throw new Error('No email provider is configured; the console mailer is for local development only');
  const { keys, usedDevKeys } = authKeysFromEnv(env);
  if (usedDevKeys) console.warn('[ltw] Using local development keys for sign-in (AUTH_* not set). Never use these outside your own computer.');
  const settings: AuthSettings = {
    ...defaultAuthSettings,
    appOrigin: env.APP_ORIGIN ?? defaultAuthSettings.appOrigin,
    // Browsers drop Secure cookies on plain http, which is what local development uses.
    secureCookies: (env.APP_ORIGIN ?? defaultAuthSettings.appOrigin).startsWith('https://'),
  };
  return { db: createKysely<IdentityDatabase>(createPool(url)), keys, mailer: consoleMailer(), settings };
}

/** Web Push keys (reminders, brief 6.3). Local development uses fixed development keys. */
function pushFromEnv() {
  const { keys, usedDevKeys } = vapidFromEnv(env, production);
  if (usedDevKeys) console.warn('[ltw] Using local development keys for Web Push (VAPID_PRIVATE_KEY not set). Never use these outside your own computer.');
  return { vapidPublicKey: keys.publicKey };
}

/**
 * The vault (check-in answers). Needs VAULT_DATABASE_URL. The key service for production is not
 * chosen yet (plan 7), so production refuses to start with a vault until it is wired in.
 */
function vaultFromEnv() {
  const url = env.VAULT_DATABASE_URL;
  if (!url) {
    if (production) throw new Error('VAULT_DATABASE_URL is required in production');
    console.warn('[ltw] VAULT_DATABASE_URL is not set: check-in routes are off.');
    return undefined;
  }
  if (production) throw new Error('No key service is configured for the vault; the local key provider is for development only');
  const { provider, usedDevKey } = localVaultKeysFromEnv(env);
  if (usedDevKey) console.warn('[ltw] Using the local development vault key (VAULT_LOCAL_MASTER_KEY not set). Never use it outside your own computer.');
  const db = createKysely<VaultDatabase>(createPool(url));
  return { vault: db, keyring: new VaultKeyring(db, provider) };
}

/** Content; outside production, stand-in cards until content/cards.json exists. */
function contentFromEnv() {
  const content = loadContent();
  if (content.cards.length === 0 && !production) {
    console.warn('[ltw] content/cards.json is missing: using the development card fixture (infra/dev/cards.fixture.json).');
    return { ...content, cards: loadDevCards() };
  }
  return content;
}

const auth = authFromEnv();
const vault = auth ? vaultFromEnv() : undefined;
const app = await buildServer({
  content: contentFromEnv(),
  trustProxy: env.TRUST_PROXY === 'true',
  ...(rateLimitPerMinute !== undefined ? { rateLimitPerMinute } : {}),
  ...(auth ? { auth, push: pushFromEnv() } : {}),
  ...(vault ? { vault } : {}),
});
await app.listen({ port, host });
