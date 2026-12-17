import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalKeyProvider, newDataKey, open, seal, VaultCryptoError } from '../../src/db/vault/crypto.js';
import { DataKeyGoneError, VaultKeyring } from '../../src/db/vault/keyring.js';
import type { CheckinPayload } from '../../src/db/vault/payloads.js';
import { vaultColumns, vaultSealedColumns, type VaultDatabase } from '../../src/db/vault/schema.js';
import { columnsInDb, uuid, vaultDb } from './helpers.js';

let pg: PGlite;
let db: Kysely<VaultDatabase>;
let keyring: VaultKeyring;

beforeEach(async () => {
  ({ pg, db } = await vaultDb());
  keyring = new VaultKeyring(db, new LocalKeyProvider(newDataKey(), 'test'));
});

afterEach(async () => {
  await pg.close();
});

const checkinPayload: CheckinPayload = {
  dayRating: 1,
  tried: 'partly',
  barrier: null,
  topicAnswer: 1,
  wakings: 2,
  reasons: ['woke_hot', 'not_sure'],
  otherTopics: [{ topic: 'mood', answer: 1 }],
  unusualBleeding: false,
  unusualReport: null,
};

async function subject(): Promise<{ pid: string; key: Uint8Array }> {
  const pid = uuid();
  return { pid, key: await keyring.createSubject(pid) };
}

async function insertCheckin(pid: string, key: Uint8Array, localDate: string, dayNumber: number) {
  const id = uuid();
  await db
    .insertInto('checkin')
    .values({
      id,
      pid,
      local_date: localDate,
      day_number: dayNumber,
      time_zone: 'Asia/Manila',
      reported_time_zone: 'Asia/Manila',
      topic: 'sleep',
      content_version: 'rules-2027-01',
      client_id: uuid(),
      payload_enc: seal(key, { table: 'checkin', pid }, checkinPayload),
    })
    .execute();
  return id;
}

async function insertStep(pid: string, key: Uint8Array, status: 'active' | 'ended' = 'active') {
  const id = uuid();
  await db
    .insertInto('step')
    .values({
      id,
      pid,
      card_id: 'C05',
      topic: 'sleep',
      version: 'standard',
      status,
      start_local_date: '2027-02-01',
      end_local_date: status === 'active' ? null : '2027-02-08',
      content_version: 'rules-2027-01',
      payload_enc: seal(key, { table: 'step', pid }, { reasonKey: 'reason.topic_chosen', outcome: null }),
    })
    .execute();
  return id;
}

describe('vault schema', () => {
  it('matches the Kysely types table by table', async () => {
    expect(await columnsInDb(pg)).toEqual(Object.fromEntries(Object.entries(vaultColumns).map(([t, c]) => [t, [...c]])));
  });

  it('has no column that could identify her', () => {
    const forbidden = /email|name|phone|google|sub_hmac|ip_?addr|^ip$|device|payment|address|birth/i;
    for (const [table, cols] of Object.entries(vaultColumns)) {
      if (table === 'schema_migrations') continue;
      for (const col of cols) expect(col, `${table}.${col}`).not.toMatch(forbidden);
    }
  });

  it('every sealed column is bytea', async () => {
    const { rows } = await pg.query<{ table_name: string; column_name: string; data_type: string }>(
      `select table_name, column_name, data_type from information_schema.columns
       where table_schema = 'public' and column_name like '%\\_enc'`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.table_name, r.column_name]))).toEqual(vaultSealedColumns);
    expect(new Set(rows.map((r) => r.data_type))).toEqual(new Set(['bytea']));
  });
});

describe('days and check-ins (CLAUDE.md rules 1 and 12)', () => {
  it('day numbers start at 1: day 0 is refused everywhere', async () => {
    const { pid, key } = await subject();
    await expect(insertCheckin(pid, key, '2027-02-01', 0)).rejects.toThrow(/check constraint/i);
    await expect(
      db
        .insertInto('decision_log')
        .values({ id: uuid(), pid, kind: 'first_step', local_date: '2027-02-01', day_number: 0, content_version: 'v', details_enc: new Uint8Array([1]) })
        .execute(),
    ).rejects.toThrow(/check constraint/i);
    await insertCheckin(pid, key, '2027-02-01', 1);
  });

  it('one check-in per calendar day; a resend edits the same row', async () => {
    const { pid, key } = await subject();
    const id = await insertCheckin(pid, key, '2027-02-02', 2);
    await expect(insertCheckin(pid, key, '2027-02-02', 2)).rejects.toThrow(/unique|duplicate/i);

    const edited = { ...checkinPayload, dayRating: 3 as const };
    await db
      .updateTable('checkin')
      .set({ payload_enc: seal(key, { table: 'checkin', pid }, edited), updated_at: new Date() })
      .where('pid', '=', pid)
      .where('local_date', '=', '2027-02-02')
      .execute();
    const row = await db.selectFrom('checkin').select(['id', 'payload_enc']).where('pid', '=', pid).executeTakeFirstOrThrow();
    expect(row.id).toBe(id);
    expect(open(key, { table: 'checkin', pid }, row.payload_enc).dayRating).toBe(3);
  });

  it('two women can check in on the same date', async () => {
    const a = await subject();
    const b = await subject();
    await insertCheckin(a.pid, a.key, '2027-02-02', 2);
    await insertCheckin(b.pid, b.key, '2027-02-02', 5);
  });

  it('her local date comes back exactly as stored, whatever the server time zone', async () => {
    const { pid, key } = await subject();
    await pg.exec(`set time zone 'Pacific/Kiritimati'`);
    await insertCheckin(pid, key, '2027-12-31', 1);
    await pg.exec(`set time zone 'Pacific/Pago_Pago'`);
    const row = await db.selectFrom('checkin').select('local_date').where('pid', '=', pid).executeTakeFirstOrThrow();
    expect(row.local_date).toBe('2027-12-31');
  });
});

describe('steps, card answers, patterns', () => {
  it('only one active step at a time', async () => {
    const { pid, key } = await subject();
    await insertStep(pid, key, 'ended');
    await insertStep(pid, key, 'active');
    await expect(insertStep(pid, key, 'active')).rejects.toThrow(/unique|duplicate/i);
  });

  it('an active step has no end date and an ended one has', async () => {
    const { pid, key } = await subject();
    const id = await insertStep(pid, key, 'active');
    await expect(db.updateTable('step').set({ status: 'ended' }).where('id', '=', id).execute()).rejects.toThrow(/check constraint/i);
  });

  it('the card question is answered once per step and timing (brief 6.2)', async () => {
    const { pid, key } = await subject();
    const stepId = await insertStep(pid, key);
    const answer = () =>
      db
        .insertInto('card_answer')
        .values({ id: uuid(), pid, step_id: stepId, timing: 'next', local_date: '2027-02-02', payload_enc: seal(key, { table: 'card_answer', pid }, { answer: 'easier' }) })
        .execute();
    await answer();
    await expect(answer()).rejects.toThrow(/unique|duplicate/i);
  });

  it('at most one pattern message per check-in (brief 6.4)', async () => {
    const { pid, key } = await subject();
    const checkinId = await insertCheckin(pid, key, '2027-02-04', 4);
    const pattern = () =>
      db
        .insertInto('pattern_event')
        .values({
          id: uuid(),
          pid,
          checkin_id: checkinId,
          topic: 'sleep',
          local_date: '2027-02-04',
          with_offer: true,
          payload_enc: seal(key, { table: 'pattern_event', pid }, { reasonKey: 'woke_hot', n: 3, m: 4 }),
        })
        .execute();
    await pattern();
    await expect(pattern()).rejects.toThrow(/unique|duplicate/i);
  });

  it('only one open warning of a type; a closed one can come back', async () => {
    const { pid } = await subject();
    const warn = () =>
      db.insertInto('warning_state').values({ id: uuid(), pid, warning_type: 'very_low_3_days', first_shown_at: new Date(), last_shown_at: new Date() }).execute();
    await warn();
    await expect(warn()).rejects.toThrow(/unique|duplicate/i);
    await db.updateTable('warning_state').set({ closed_at: new Date() }).where('pid', '=', pid).execute();
    await warn();
  });

  it('topics are only the four topics', async () => {
    const { pid, key } = await subject();
    await expect(
      db
        .insertInto('checkin')
        .values({
          id: uuid(), pid, local_date: '2027-02-01', day_number: 1, time_zone: 'UTC', reported_time_zone: 'UTC', topic: 'energy' as never,
          content_version: 'v', client_id: uuid(), payload_enc: seal(key, { table: 'checkin', pid }, checkinPayload),
        })
        .execute(),
    ).rejects.toThrow(/check constraint/i);
  });
});

describe('records that are never edited', () => {
  it('decision logs and safety events cannot be updated', async () => {
    const { pid } = await subject();
    await db
      .insertInto('decision_log')
      .values({ id: uuid(), pid, kind: 'first_step', local_date: '2027-02-01', day_number: 1, content_version: 'v', chosen_card_id: 'C06', fallback_used: true, details_enc: new Uint8Array([1]) })
      .execute();
    await db.insertInto('safety_event').values({ id: uuid(), pid, type: 'very_low_3_days', screen: 'checkin', safety_content_version: 's1' }).execute();
    await expect(db.updateTable('decision_log').set({ chosen_card_id: 'C01' }).execute()).rejects.toThrow(/append-only/);
    await expect(db.updateTable('safety_event').set({ screen: 'x' }).execute()).rejects.toThrow(/append-only/);
  });
});

describe('encryption and crypto-shredding', () => {
  it('stores answers only as ciphertext', async () => {
    const { pid, key } = await subject();
    await insertCheckin(pid, key, '2027-02-01', 1);
    const { rows } = await pg.query<{ raw: string }>(`select encode(payload_enc, 'escape') as raw from checkin`);
    expect(rows[0]?.raw).not.toMatch(/woke_hot|dayRating|partly/);
  });

  it('a payload moved to another woman or another table does not open', async () => {
    const a = await subject();
    const b = await subject();
    const sealed = seal(a.key, { table: 'checkin', pid: a.pid }, checkinPayload);
    expect(open(a.key, { table: 'checkin', pid: a.pid }, sealed)).toEqual(checkinPayload);
    expect(() => open(a.key, { table: 'checkin', pid: b.pid }, sealed)).toThrow(VaultCryptoError);
    expect(() => open(b.key, { table: 'checkin', pid: a.pid }, sealed)).toThrow(VaultCryptoError);
    expect(() => open(a.key, { table: 'review', pid: a.pid } as never, sealed)).toThrow(VaultCryptoError);
  });

  it('a changed byte is detected', async () => {
    const { pid, key } = await subject();
    const sealed = seal(key, { table: 'checkin', pid }, checkinPayload);
    sealed.set([(sealed.at(-1) ?? 0) ^ 0x01], sealed.length - 1);
    expect(() => open(key, { table: 'checkin', pid }, sealed)).toThrow(VaultCryptoError);
  });

  it('her data key is stored only wrapped, and unwraps to the same key', async () => {
    const { pid, key } = await subject();
    const row = await db.selectFrom('data_key').selectAll().where('pid', '=', pid).executeTakeFirstOrThrow();
    expect(Buffer.from(row.wrapped_key).includes(Buffer.from(key))).toBe(false);
    expect(row.key_ref).toBe('local:test');
    expect(await keyring.dataKey(pid)).toEqual(key);
  });

  it('shredding deletes her key and all her rows, and leaves others alone', async () => {
    const a = await subject();
    const b = await subject();
    for (const s of [a, b]) {
      const stepId = await insertStep(s.pid, s.key);
      const checkinId = await insertCheckin(s.pid, s.key, '2027-02-02', 2);
      await db.updateTable('checkin').set({ step_id: stepId }).where('id', '=', checkinId).execute();
      await db.insertInto('safety_event').values({ id: uuid(), pid: s.pid, type: 't', screen: 's', safety_content_version: 'v' }).execute();
    }
    expect(await keyring.shred(a.pid)).toBe(true);

    await expect(keyring.dataKey(a.pid)).rejects.toThrow(DataKeyGoneError);
    for (const t of ['vault_subject', 'data_key', 'step', 'checkin', 'safety_event'] as const) {
      expect(await db.selectFrom(t).select('pid').where('pid', '=', a.pid).execute(), t).toHaveLength(0);
      expect(await db.selectFrom(t).select('pid').where('pid', '=', b.pid).execute(), t).toHaveLength(1);
    }
    expect(await keyring.dataKey(b.pid)).toEqual(b.key);
    expect(await keyring.shred(a.pid)).toBe(false);
  });

  it('no vault row can exist without a vault subject (and so without a key)', async () => {
    await expect(insertCheckin(uuid(), newDataKey(), '2027-02-01', 1)).rejects.toThrow(/foreign key/i);
  });

  it('the dev key provider refuses to run in production', () => {
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => new LocalKeyProvider(newDataKey())).toThrow(/not allowed in production/);
    } finally {
      process.env.NODE_ENV = before;
    }
  });
});
