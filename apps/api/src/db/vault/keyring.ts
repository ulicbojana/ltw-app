import type { Kysely } from 'kysely';
import { newDataKey, VaultCryptoError, type KeyProvider } from './crypto.js';
import type { VaultDatabase } from './schema.js';

export class DataKeyGoneError extends VaultCryptoError {
  constructor(pid: string) {
    super(`no data key for ${pid} (never created, or shredded)`);
    this.name = 'DataKeyGoneError';
  }
}

/**
 * Per-user data keys in the vault. `createSubject` runs when the account is saved
 * (screen 16); `shred` runs when she deletes her account.
 */
export class VaultKeyring {
  constructor(
    private readonly db: Kysely<VaultDatabase>,
    private readonly provider: KeyProvider,
  ) {}

  /** Creates her vault subject and data key. Returns the plain key for immediate use. */
  async createSubject(pid: string, db: Kysely<VaultDatabase> = this.db): Promise<Uint8Array> {
    const key = newDataKey();
    const wrapped = await this.provider.wrap(key);
    await db.insertInto('vault_subject').values({ pid }).execute();
    await db.insertInto('data_key').values({ pid, wrapped_key: wrapped, key_ref: this.provider.keyRef }).execute();
    return key;
  }

  async dataKey(pid: string, db: Kysely<VaultDatabase> = this.db): Promise<Uint8Array> {
    const row = await db.selectFrom('data_key').select(['wrapped_key', 'key_ref']).where('pid', '=', pid).executeTakeFirst();
    if (!row) throw new DataKeyGoneError(pid);
    return this.provider.unwrap(row.wrapped_key, row.key_ref);
  }

  /**
   * Crypto-shredding: deletes her data key and, by cascade, every vault row for her.
   * Returns whether anything was there. Backups: see docs/data-model.md [DM-1].
   */
  async shred(pid: string, db: Kysely<VaultDatabase> = this.db): Promise<boolean> {
    const result = await db.deleteFrom('vault_subject').where('pid', '=', pid).executeTakeFirst();
    return result.numDeletedRows > 0n;
  }
}
