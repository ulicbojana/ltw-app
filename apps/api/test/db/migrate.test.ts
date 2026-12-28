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

  it('vault 0004: keeps day 1 of existing rows and removes stored answers to 6a (Ivana, 28 Dec 2026)', async () => {
    const pg = await newPGlite();
    const client = pgliteMigrationClient(pg);
    const migrations = await loadMigrations('vault');
    await migrate(client, 'vault', migrations.slice(0, 3));
    const pid = '00000000-0000-4000-8000-000000000001';
    await pg.exec(`
      insert into vault_subject (pid) values ('${pid}');
      insert into snapshot (id, pid, completed_local_date, time_zone, chosen_topic, rules_version, safety_rules_version, payload_enc)
        values ('${pid}', '${pid}', '2026-12-20', 'Asia/Manila', 'sleep', 'r', 's', '\\x00');
      insert into safety_event (id, pid, type, screen, safety_content_version) values
        (gen_random_uuid(), '${pid}', 'safety_question_asked', 'checkin', 's'),
        (gen_random_uuid(), '${pid}', 'safety_question_answer_yes', 'checkin', 's'),
        (gen_random_uuid(), '${pid}', 'safety_question_answer_no', 'checkin', 's');`);
    await migrate(client, 'vault', migrations);
    expect((await pg.query('select day1_local_date from snapshot')).rows).toEqual([{ day1_local_date: '2026-12-20' }]);
    const types = (await pg.query<{ type: string }>('select type from safety_event order by type')).rows.map((r) => r.type);
    expect(types).toEqual(['safety_question_answered', 'safety_question_answered', 'safety_question_asked']);
    // Still append-only afterwards.
    await expect(pg.exec(`update safety_event set type = 'x'`)).rejects.toThrow(/append-only/);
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
