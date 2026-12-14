import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { SealedPayloads } from './payloads.js';
import { vaultSealedColumns, type SealedTable } from './schema.js';

/**
 * Envelope encryption for the vault (technical plan 4.2, [ASSUMPTION A1]).
 *
 * - Each user has her own 256-bit data key. It is stored only wrapped (encrypted) by a master
 *   key in the key service (KMS), in `data_key`.
 * - Payloads are sealed with AES-256-GCM. The associated data binds a payload to its table,
 *   column and pid, so a payload copied into another user's row or another table fails to open.
 * - Deleting her `data_key` row makes her payloads unreadable (crypto-shredding). Limits of this
 *   for backups: docs/data-model.md [DM-1].
 *
 * Sealed format: 0x01 | iv (12 bytes) | tag (16 bytes) | ciphertext.
 */

const FORMAT_V1 = 0x01;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export class VaultCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultCryptoError';
  }
}

/** Wraps and unwraps data keys. Production uses the cloud KMS (provider not chosen yet: plan 7). */
export interface KeyProvider {
  /** Reference stored with each wrapped key (e.g. KMS key id). */
  readonly keyRef: string;
  wrap(dataKey: Uint8Array): Promise<Uint8Array>;
  unwrap(wrapped: Uint8Array, keyRef: string): Promise<Uint8Array>;
}

export interface SealContext {
  table: SealedTable;
  pid: string;
}

function aadFor(ctx: SealContext): Buffer {
  return Buffer.from(`ltw-vault:v1:${ctx.table}.${vaultSealedColumns[ctx.table]}:${ctx.pid}`, 'utf8');
}

function checkKey(key: Uint8Array): void {
  if (key.byteLength !== KEY_BYTES) throw new VaultCryptoError(`data key must be ${KEY_BYTES} bytes`);
}

export function newDataKey(): Uint8Array {
  return new Uint8Array(randomBytes(KEY_BYTES));
}

function encrypt(key: Uint8Array, plaintext: Buffer, aad: Buffer): Uint8Array {
  checkKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return new Uint8Array(Buffer.concat([Buffer.from([FORMAT_V1]), iv, cipher.getAuthTag(), ct]));
}

function decrypt(key: Uint8Array, sealed: Uint8Array, aad: Buffer): Buffer {
  checkKey(key);
  const buf = Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength);
  if (buf.length < 1 + IV_BYTES + TAG_BYTES || buf[0] !== FORMAT_V1) {
    throw new VaultCryptoError('not a sealed vault payload');
  }
  const iv = buf.subarray(1, 1 + IV_BYTES);
  const tag = buf.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES);
  const ct = buf.subarray(1 + IV_BYTES + TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  } catch {
    throw new VaultCryptoError('payload cannot be opened (wrong key, wrong row, or changed)');
  }
}

export function seal<T extends SealedTable>(key: Uint8Array, ctx: SealContext & { table: T }, value: SealedPayloads[T]): Uint8Array {
  return encrypt(key, Buffer.from(JSON.stringify(value), 'utf8'), aadFor(ctx));
}

export function open<T extends SealedTable>(key: Uint8Array, ctx: SealContext & { table: T }, sealed: Uint8Array): SealedPayloads[T] {
  return JSON.parse(decrypt(key, sealed, aadFor(ctx)).toString('utf8')) as SealedPayloads[T];
}

/**
 * Master key held in memory, for local development and tests only.
 * Refused when NODE_ENV is "production": production keys live in the key service.
 */
export class LocalKeyProvider implements KeyProvider {
  readonly keyRef: string;
  readonly #masterKey: Uint8Array;

  constructor(masterKey: Uint8Array, id = 'dev') {
    if (process.env.NODE_ENV === 'production') {
      throw new VaultCryptoError('LocalKeyProvider is not allowed in production; use the key service');
    }
    checkKey(masterKey);
    this.#masterKey = masterKey;
    this.keyRef = `local:${id}`;
  }

  /** Reads a base64 32-byte key from VAULT_LOCAL_MASTER_KEY. */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): LocalKeyProvider {
    const raw = env.VAULT_LOCAL_MASTER_KEY;
    if (!raw) throw new VaultCryptoError('VAULT_LOCAL_MASTER_KEY is not set');
    return new LocalKeyProvider(new Uint8Array(Buffer.from(raw, 'base64')));
  }

  async wrap(dataKey: Uint8Array): Promise<Uint8Array> {
    checkKey(dataKey);
    return encrypt(this.#masterKey, Buffer.from(dataKey), Buffer.from(this.keyRef, 'utf8'));
  }

  async unwrap(wrapped: Uint8Array, keyRef: string): Promise<Uint8Array> {
    if (keyRef !== this.keyRef) throw new VaultCryptoError(`key ${keyRef} is not held by this provider`);
    return new Uint8Array(decrypt(this.#masterKey, wrapped, Buffer.from(keyRef, 'utf8')));
  }
}
