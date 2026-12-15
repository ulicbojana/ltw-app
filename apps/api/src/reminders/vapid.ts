import { createECDH, createHash, createPrivateKey, generateKeyPairSync, type KeyObject } from 'node:crypto';

/**
 * Web Push server keys (VAPID, RFC 8292; plan 2: our own keys, no third-party push SDK).
 *
 * - `publicKey` goes to the phone (applicationServerKey): the uncompressed P-256 point,
 *   65 bytes, base64url.
 * - `privateKey` signs the push requests. Sending is not built yet (it comes with the
 *   reminder scheduler and the check-in), but the pair must be fixed before real phones
 *   subscribe: a subscription only works with the key it was made with.
 */
export interface VapidKeys {
  publicKey: string;
  privateKey: KeyObject;
}

export class VapidKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VapidKeyError';
  }
}

const b64url = (buf: Uint8Array) => Buffer.from(buf).toString('base64url');

function publicPointOf(key: KeyObject): string {
  const jwk = key.export({ format: 'jwk' });
  if (jwk.crv !== 'P-256' || !jwk.x || !jwk.y) throw new VapidKeyError('VAPID key must be a P-256 key');
  return b64url(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
}

/** A fresh random pair (tests, and the one-off command that makes production keys). */
export function generateVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { publicKey: publicPointOf(privateKey), privateKey };
}

/**
 * Fixed local-only pair, derived from a label like the AUTH_* development keys, so a
 * browser's subscription keeps working after the API restarts. Never used in production.
 */
export function devVapidKeys(): VapidKeys {
  const d = createHash('sha256').update('ltw-local-development-only:vapid').digest();
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const point = ecdh.getPublicKey();
  const privateKey = createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: b64url(d), x: b64url(point.subarray(1, 33)), y: b64url(point.subarray(33, 65)) },
  });
  return { publicKey: b64url(point), privateKey };
}

/**
 * VAPID_PRIVATE_KEY: the private key as PKCS#8 PEM (newlines may be written as \n).
 * The public key is derived from it, so the two can never disagree.
 */
export function vapidFromEnv(env: Record<string, string | undefined>, production: boolean): { keys: VapidKeys; usedDevKeys: boolean } {
  const pem = env.VAPID_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (!pem) {
    if (production) throw new VapidKeyError('VAPID_PRIVATE_KEY is required in production');
    return { keys: devVapidKeys(), usedDevKeys: true };
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(pem);
  } catch {
    throw new VapidKeyError('VAPID_PRIVATE_KEY is not a valid PKCS#8 PEM key');
  }
  return { keys: { publicKey: publicPointOf(privateKey), privateKey }, usedDevKeys: false };
}
