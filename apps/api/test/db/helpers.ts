import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { Kysely, PostgresDialect } from 'kysely';
import { loadMigrations, migrate, type MigrationClient, type StoreName } from '../../src/db/migrate.js';
import type { IdentityDatabase } from '../../src/db/identity/schema.js';
import type { VaultDatabase } from '../../src/db/vault/schema.js';

/**
 * Tests run on PGlite: real PostgreSQL compiled to WebAssembly, in-process. No Docker or
 * server is needed (works the same on Windows, Linux and CI). Each test gets a fresh database.
 */

// Same type handling as apps/api/src/db/pg.ts: date and int8 stay strings.
const parsers = { 1082: (v: string) => v, 20: (v: string) => v };

export async function newPGlite(loadDataDir?: Blob | File): Promise<PGlite> {
  return PGlite.create(loadDataDir ? { parsers, loadDataDir } : { parsers });
}

export function pgliteMigrationClient(db: PGlite): MigrationClient {
  return {
    async exec(sql) {
      await db.exec(sql);
    },
    async query<R>(sql: string, params: unknown[] = []) {
      const res = await db.query<R>(sql, params);
      return { rows: res.rows };
    },
  };
}

function commandOf(sql: string): 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'MERGE' {
  const word = /^\s*(?:with\b[\s\S]*?\)\s*)?(\w+)/i.exec(sql)?.[1]?.toUpperCase();
  return word === 'INSERT' || word === 'UPDATE' || word === 'DELETE' || word === 'MERGE' ? word : 'SELECT';
}

/** Kysely over PGlite through the `pg`-shaped pool interface of PostgresDialect. */
export function kyselyOver<DB>(db: PGlite): Kysely<DB> {
  const client = {
    async query(sql: string, parameters: readonly unknown[]) {
      const res = await db.query<Record<string, unknown>>(sql, parameters as unknown[]);
      return { command: commandOf(sql), rowCount: res.affectedRows ?? res.rows.length, rows: res.rows };
    },
    release() {},
  };
  const pool = {
    async connect() {
      return client;
    },
    async end() {},
  };
  // The pool shape matches what PostgresDialect calls; the cast avoids importing pg types here.
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool: pool as never }) });
}

const migratedImages = new Map<StoreName, Promise<Blob | File>>();

/** A fresh database with all migrations applied. Migrates once per store and test file, then copies. */
export async function migratedDb(store: StoreName): Promise<PGlite> {
  let image = migratedImages.get(store);
  if (!image) {
    image = (async () => {
      const db = await newPGlite();
      await migrate(pgliteMigrationClient(db), store, await loadMigrations(store));
      const dump = await db.dumpDataDir('none');
      await db.close();
      return dump;
    })();
    migratedImages.set(store, image);
  }
  return newPGlite(await image);
}

export async function identityDb(): Promise<{ pg: PGlite; db: Kysely<IdentityDatabase> }> {
  const pg = await migratedDb('identity');
  return { pg, db: kyselyOver<IdentityDatabase>(pg) };
}

export async function vaultDb(): Promise<{ pg: PGlite; db: Kysely<VaultDatabase> }> {
  const pg = await migratedDb('vault');
  return { pg, db: kyselyOver<VaultDatabase>(pg) };
}

/** Columns per table and view in the public schema, as the database reports them. */
export async function columnsInDb(pg: PGlite): Promise<Record<string, string[]>> {
  const { rows } = await pg.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns
     where table_schema = 'public' order by table_name, ordinal_position`,
  );
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.table_name] ??= []).push(r.column_name);
  return out;
}

export const uuid = randomUUID;
export const bytes = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'utf8'));
export const inHours = (h: number): Date => new Date(Date.now() + h * 3_600_000);
