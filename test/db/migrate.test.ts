import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checksumOf, loadMigrations, migrate, MigrationError } from '../../src/db/migrate.js';
import { migratedDb, newPGlite, pgliteMigrationClient } from './helpers.js';

describe('migration runner', () => {
  it('loads both stores in sequence', async () => {
    for (const store of ['identity', 'vault'] as const) {
      const ms = await loadMigrations(store);
      expect(ms.map((m) => m.version)).toEqual(ms.map((_, i) => String(i + 1).padStart(4, '0')));
    }
  });

  it('applies everything once and is a no-op the second time', async () => {
    const pg = await newPGlite();
    const client = pgliteMigrationClient(pg);
    const migrations = await loadMigrations('vault');
    expect((await migrate(client, 'vault', migrations)).applied).toEqual(migrations.map((m) => `${m.version}_${m.name}`));
    expect((await migrate(client, 'vault', migrations)).applied).toEqual([]);
    await pg.close();
  });

  it('refuses to put identity tables into the vault database, and the reverse', async () => {
    const vault = await migratedDb('vault');
    await expect(migrate(pgliteMigrationClient(vault), 'identity', await loadMigrations('identity'))).rejects.toThrow(
      /holds vault migrations/,
    );
    const identity = await migratedDb('identity');
    await expect(migrate(pgliteMigrationClient(identity), 'vault', await loadMigrations('vault'))).rejects.toThrow(
      /holds identity migrations/,
    );
    await Promise.all([vault.close(), identity.close()]);
  });

  it('refuses when an applied migration was edited', async () => {
    const pg = await migratedDb('vault');
    const [first, ...rest] = await loadMigrations('vault');
    const edited = { ...first!, sql: `${first!.sql}\n-- edit`, checksum: checksumOf(`${first!.sql}\n-- edit`) };
    await expect(migrate(pgliteMigrationClient(pg), 'vault', [edited, ...rest])).rejects.toThrow(/changed after it was applied/);
    await pg.close();
  });

  it('treats Windows line endings as the same file', () => {
    expect(checksumOf('a\r\nb\r\n')).toBe(checksumOf('a\nb\n'));
  });

  it('rolls back a failing migration completely', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltw-mig-'));
    await writeFile(join(dir, '0001_ok.sql'), 'create table a (x int);');
    await writeFile(join(dir, '0002_bad.sql'), 'create table b (x int); select * from missing_table;');
    const pg = await newPGlite();
    await expect(migrate(pgliteMigrationClient(pg), 'vault', await loadMigrations('vault', dir))).rejects.toThrow(MigrationError);
    const { rows } = await pg.query<{ t: string }>(`select table_name as t from information_schema.tables where table_schema = 'public' order by 1`);
    expect(rows.map((r) => r.t)).toEqual(['a', 'schema_migrations']);
    await pg.close();
  });

  it('rejects badly named or out-of-sequence files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ltw-mig-'));
    await writeFile(join(dir, '0002_skip.sql'), 'select 1;');
    await expect(loadMigrations('vault', dir)).rejects.toThrow(/out of sequence/);
    const dir2 = await mkdtemp(join(tmpdir(), 'ltw-mig-'));
    await writeFile(join(dir2, 'init.sql'), 'select 1;');
    await expect(loadMigrations('vault', dir2)).rejects.toThrow(/bad migration file name/);
  });
});
