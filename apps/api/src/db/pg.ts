import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { MigrationClient } from './migrate.js';

/**
 * Connections for running servers. Identity and vault use separate URLs and separate
 * credentials (plan 4.2); nothing here lets one pool reach both.
 *
 * `date` (OID 1082) stays a 'YYYY-MM-DD' string: her calendar date must never be shifted
 * by the server's time zone. `int8` (OID 20) stays a string.
 */
pg.types.setTypeParser(1082, (v: string) => v);
pg.types.setTypeParser(20, (v: string) => v);

export function createPool(connectionString: string, max = 10): pg.Pool {
  return new pg.Pool({ connectionString, max });
}

export function createKysely<DB>(pool: pg.Pool): Kysely<DB> {
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

export function pgMigrationClient(client: pg.ClientBase): MigrationClient {
  return {
    async exec(sql) {
      await client.query(sql);
    },
    async query<R>(sql: string, params: unknown[] = []) {
      const res = await client.query(sql, params);
      return { rows: res.rows as R[] };
    },
  };
}
