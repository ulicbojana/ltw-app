import pg from 'pg';
import { loadMigrations, migrate, type StoreName } from './migrate.js';
import { pgMigrationClient } from './pg.js';

/**
 * npm run db:migrate -- identity   (uses IDENTITY_DATABASE_URL)
 * npm run db:migrate -- vault      (uses VAULT_DATABASE_URL)
 */
const URL_VARS: Record<StoreName, string> = {
  identity: 'IDENTITY_DATABASE_URL',
  vault: 'VAULT_DATABASE_URL',
};

async function main(): Promise<void> {
  const store = process.argv[2];
  if (store !== 'identity' && store !== 'vault') {
    console.error('usage: db:migrate -- identity|vault');
    process.exit(2);
  }
  const url = process.env[URL_VARS[store]];
  if (!url) {
    console.error(`${URL_VARS[store]} is not set`);
    process.exit(2);
  }
  if (url === process.env[URL_VARS[store === 'identity' ? 'vault' : 'identity']]) {
    console.error('IDENTITY_DATABASE_URL and VAULT_DATABASE_URL must point to different databases');
    process.exit(2);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { applied } = await migrate(pgMigrationClient(client), store, await loadMigrations(store));
    console.log(applied.length ? `${store}: applied ${applied.join(', ')}` : `${store}: up to date`);
  } finally {
    await client.end();
  }
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});
