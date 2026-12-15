import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Identity-side secrets (plan 4.2). None of these is a vault key: the identity database and
 * the vault never share a key.
 *
 * - emailEncKey: AES-256-GCM key for `app_user.email_enc` (so we can send her email).
 * - emailHmacKey: HMAC-SHA256 key for `email_hmac` (lookup without storing the address in clear).
 * - tokenKey: HMAC-SHA256 key that signs consent tickets and access tokens.
 *
 * Production reads them from the secret store (provider chosen with hosting, plan 7).
 */
export interface AuthKeys {
  emailEncKey: Uint8Array;
  emailHmacKey: Uint8Array;
  tokenKey: Uint8Array;
}

const KEY_BYTES = 32;

export class AuthKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthKeyError';
  }
}

function decodeKey(name: string, value: string): Uint8Array {
  const key = Buffer.from(value, 'base64');
  if (key.byteLength !== KEY_BYTES) throw new AuthKeyError(`${name} must be ${KEY_BYTES} bytes, base64-encoded`);
  return new Uint8Array(key);
}

/** Local-only keys, derived from a fixed label. Never accepted when NODE_ENV=production. */
function devKey(label: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(`ltw-local-development-only:${label}`).digest());
}

const ENV_NAMES = {
  emailEncKey: 'AUTH_EMAIL_ENC_KEY',
  emailHmacKey: 'AUTH_EMAIL_HMAC_KEY',
  tokenKey: 'AUTH_TOKEN_KEY',
} as const;

/**
 * Reads the keys from the environment. Outside production a missing key falls back to a fixed
 * development key (so `npm start` works without setup) and `usedDevKeys` is true.
 */
export function authKeysFromEnv(env: NodeJS.ProcessEnv = process.env): { keys: AuthKeys; usedDevKeys: boolean } {
  const production = env.NODE_ENV === 'production';
  let usedDevKeys = false;
  const read = (field: keyof AuthKeys): Uint8Array => {
    const name = ENV_NAMES[field];
    const value = env[name];
    if (value) return decodeKey(name, value);
    if (production) throw new AuthKeyError(`${name} is required in production`);
    usedDevKeys = true;
    return devKey(field);
  };
  const keys = { emailEncKey: read('emailEncKey'), emailHmacKey: read('emailHmacKey'), tokenKey: read('tokenKey') };
  const distinct = new Set(Object.values(keys).map((k) => Buffer.from(k).toString('hex')));
  if (distinct.size !== 3) throw new AuthKeyError('AUTH_* keys must all be different');
  return { keys, usedDevKeys };
}

/** Random keys, for tests. */
export function randomAuthKeys(): AuthKeys {
  return {
    emailEncKey: new Uint8Array(randomBytes(KEY_BYTES)),
    emailHmacKey: new Uint8Array(randomBytes(KEY_BYTES)),
    tokenKey: new Uint8Array(randomBytes(KEY_BYTES)),
  };
}

// ---------------------------------------------------------------------------------------------
// Email

/**
 * One address, one account: trim and lower-case. Dots and "+tags" are kept (they can be
 * different mailboxes on some providers).
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailHmac(keys: AuthKeys, email: string): Uint8Array {
  return new Uint8Array(createHmac('sha256', keys.emailHmacKey).update(`ltw-email:v1:${normalizeEmail(email)}`).digest());
}

const EMAIL_AAD = Buffer.from('ltw-identity:v1:app_user.email_enc', 'utf8');
const FORMAT_V1 = 0x01;

/** Sealed format: 0x01 | iv (12) | tag (16) | ciphertext. */
export function sealEmail(keys: AuthKeys, email: string): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys.emailEncKey, iv);
  cipher.setAAD(EMAIL_AAD);
  const ct = Buffer.concat([cipher.update(normalizeEmail(email), 'utf8'), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([FORMAT_V1]), iv, cipher.getAuthTag(), ct]));
}

export function openEmail(keys: AuthKeys, sealed: Uint8Array): string {
  const buf = Buffer.from(sealed);
  if (buf[0] !== FORMAT_V1 || buf.byteLength < 29) throw new AuthKeyError('unknown email format');
  const decipher = createDecipheriv('aes-256-gcm', keys.emailEncKey, buf.subarray(1, 13));
  decipher.setAAD(EMAIL_AAD);
  decipher.setAuthTag(buf.subarray(13, 29));
  return Buffer.concat([decipher.update(buf.subarray(29)), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------------------------------------
// Opaque random tokens (email links, refresh tokens): only a hash is stored.

export function newOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
}

// ---------------------------------------------------------------------------------------------
// Signed tokens (consent tickets, access tokens): `base64url(json).base64url(hmac)`.
// The `typ` field keeps one kind from being accepted as another.

export function signToken(keys: AuthKeys, typ: string, claims: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify({ typ, ...claims }), 'utf8').toString('base64url');
  const mac = createHmac('sha256', keys.tokenKey).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/** Returns the claims if the signature and `typ` match, otherwise null. Expiry is checked by the caller. */
export function verifyToken(keys: AuthKeys, typ: string, token: string): Record<string, unknown> | null {
  if (token.length > 2048) return null;
  const [body, mac, extra] = token.split('.');
  if (!body || !mac || extra !== undefined) return null;
  const expected = createHmac('sha256', keys.tokenKey).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.byteLength !== expected.byteLength || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    if (typeof claims !== 'object' || claims === null || (claims as { typ?: unknown }).typ !== typ) return null;
    return claims as Record<string, unknown>;
  } catch {
    return null;
  }
}
