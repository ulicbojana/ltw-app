import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import type { SnapshotInput, SnapshotResult } from '@ltw/engine';
import type { AuthKeys } from '../auth/keys.js';
import type { StepRecord } from '../step/service.js';

/**
 * Decision record of a Snapshot result (plan Q2, Ivana 17 Dec 2026). The server stores nothing
 * before screen 16, so the record goes to the phone with the result and comes back with the
 * answers when she saves. What is then stored is what she actually saw, with the rule versions
 * of that moment, even if the rules changed in between.
 *
 * It is sealed (AES-256-GCM), so the phone can only carry it: it cannot be changed, and the topic
 * scores in it are not readable there (the API returns area words only). `inputsDigest` ties it to
 * the exact answers it was computed from.
 */
export interface SnapshotRecord {
  /** When the server computed the result: the moment she completed the Snapshot. */
  completedAt: Date;
  inputsDigest: string;
  result: SnapshotResult;
  /** The step she was shown, with its own digest; null when no step was asked for. */
  step: StepRecord | null;
}

const PREFIX = 'v1.';
const AAD = Buffer.from('ltw-snapshot-record:v1', 'utf8');
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Separate key, derived from the token key, so a record can never pass as another token. */
export function snapshotRecordKey(keys: AuthKeys): Uint8Array {
  return new Uint8Array(createHmac('sha256', keys.tokenKey).update('ltw-snapshot-record:v1').digest());
}

/** sha256 of the canonical engine input: same answers give the same digest, in any key order. */
export function snapshotInputsDigest(input: SnapshotInput): string {
  const canonical = {
    chosenTopic: input.chosenTopic,
    answers: Object.entries(input.answers).sort(([a], [b]) => (a < b ? -1 : 1)),
    roles: [...input.roles].sort(),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function sealSnapshotRecord(key: Uint8Array, record: SnapshotRecord): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(AAD);
  const ct = Buffer.concat([cipher.update(JSON.stringify(record), 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64url');
}

/** null when the record was changed, cut, or sealed with another key. */
export function openSnapshotRecord(key: Uint8Array, sealed: string): SnapshotRecord | null {
  if (!sealed.startsWith(PREFIX)) return null;
  const buf = Buffer.from(sealed.slice(PREFIX.length), 'base64url');
  if (buf.byteLength <= IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, IV_BYTES));
    decipher.setAAD(AAD);
    decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    const text = Buffer.concat([decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
    const r = JSON.parse(text) as Omit<SnapshotRecord, 'completedAt'> & { completedAt: string };
    return { ...r, completedAt: new Date(r.completedAt) };
  } catch {
    return null;
  }
}
