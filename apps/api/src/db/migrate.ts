import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * Plain-SQL migration runner (technical plan section 2: "Kysely + plain SQL migrations").
 *
 * Identity and vault are two separate databases (plan 4.1, brief 10.4). Each one records
 * which store it is in `schema_migrations.store`, and the runner refuses to apply one
 * store's migrations to the other store's database.
 */

export type StoreName = 'identity' | 'vault';

/** The two operations the runner needs. Adapters exist for `pg` (apps/api/src/db/pg.ts) and PGlite (tests). */
export interface MigrationClient {
  /** Runs a script that may hold several statements, without parameters. */
  exec(sql: string): Promise<void>;
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

export interface Migration {
  /** Four-digit prefix of the file name, e.g. "0001". */
  version: string;
  name: string;
  sql: string;
  /** sha256 of the file with line endings normalised to LF (Windows checkouts stay valid). */
  checksum: string;
}

export class MigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export function migrationsDir(store: StoreName): string {
  return fileURLToPath(new URL(`./${store}/migrations/`, import.meta.url));
}

export function checksumOf(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

export async function loadMigrations(store: StoreName, dir = migrationsDir(store)): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const migrations: Migration[] = [];
  for (const file of files) {
    const m = FILE_PATTERN.exec(file);
    if (!m) throw new MigrationError(`${store}: bad migration file name "${file}" (expected 0001_name.sql)`);
    const sql = await readFile(`${dir}/${file}`, 'utf8');
    migrations.push({ version: m[1] as string, name: m[2] as string, sql, checksum: checksumOf(sql) });
  }
  migrations.forEach((mig, i) => {
    const expected = String(i + 1).padStart(4, '0');
    if (mig.version !== expected) {
      throw new MigrationError(`${store}: migration ${mig.version}_${mig.name} out of sequence (expected ${expected})`);
    }
  });
  return migrations;
}

interface AppliedRow {
  store: string;
  version: string;
  name: string;
  checksum: string;
}

/** Arbitrary but fixed key so two deploys cannot migrate the same database at once. */
const ADVISORY_LOCK_KEY = 7_423_001;

/**
 * Applies pending migrations in order, each in its own transaction.
 * Refuses when: the database belongs to the other store, an applied migration was edited,
 * or the database has migrations this code does not know.
 */
export async function migrate(
  client: MigrationClient,
  store: StoreName,
  migrations: Migration[],
): Promise<{ applied: string[] }> {
  await client.exec(`
    create table if not exists schema_migrations (
      store      text not null check (store in ('identity', 'vault')),
      version    text primary key,
      name       text not null,
      checksum   text not null,
      applied_at timestamptz not null default now()
    );
  `);
  await client.query('select pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
  try {
    const { rows } = await client.query<AppliedRow>(
      'select store, version, name, checksum from schema_migrations order by version',
    );
    const other = rows.find((r) => r.store !== store);
    if (other) {
      throw new MigrationError(
        `refusing to apply ${store} migrations: this database holds ${other.store} migrations. ` +
          'Identity and vault must be separate databases.',
      );
    }
    const known = new Map(migrations.map((m) => [m.version, m]));
    for (const row of rows) {
      const m = known.get(row.version);
      if (!m) throw new MigrationError(`${store}: database has migration ${row.version}_${row.name} that this code does not know`);
      if (m.checksum !== row.checksum) {
        throw new MigrationError(
          `${store}: migration ${row.version}_${row.name} was changed after it was applied. Add a new migration instead.`,
        );
      }
    }
    const done = new Set(rows.map((r) => r.version));
    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.version)) continue;
      await client.exec('begin');
      try {
        await client.exec(m.sql);
        await client.query('insert into schema_migrations (store, version, name, checksum) values ($1, $2, $3, $4)', [
          store,
          m.version,
          m.name,
          m.checksum,
        ]);
        await client.exec('commit');
      } catch (err) {
        await client.exec('rollback');
        throw new MigrationError(`${store}: migration ${m.version}_${m.name} failed: ${(err as Error).message}`);
      }
      applied.push(`${m.version}_${m.name}`);
    }
    return { applied };
  } finally {
    await client.query('select pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
  }
}
