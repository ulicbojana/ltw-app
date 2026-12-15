import { LocalKeyProvider } from './crypto.js';

/** Fixed master key for local development only (32 bytes). Never used in production. */
const DEV_VAULT_MASTER_KEY = Buffer.from('ltw-local-development-vault-key!', 'utf8').toString('base64');

/**
 * Key provider for the local vault: VAULT_LOCAL_MASTER_KEY, or the fixed development key.
 * LocalKeyProvider itself refuses to run in production.
 */
export function localVaultKeysFromEnv(env: NodeJS.ProcessEnv = process.env): { provider: LocalKeyProvider; usedDevKey: boolean } {
  const usedDevKey = !env.VAULT_LOCAL_MASTER_KEY;
  return { provider: LocalKeyProvider.fromEnv({ ...env, VAULT_LOCAL_MASTER_KEY: env.VAULT_LOCAL_MASTER_KEY || DEV_VAULT_MASTER_KEY }), usedDevKey };
}
