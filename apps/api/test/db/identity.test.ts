import type { PGlite } from '@electric-sql/pglite';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { identityColumns, type IdentityDatabase } from '../../src/db/identity/schema.js';
import { bytes, columnsInDb, identityDb, inHours, uuid } from './helpers.js';

let pg: PGlite;
let db: Kysely<IdentityDatabase>;

beforeEach(async () => {
  ({ pg, db } = await identityDb());
});

afterEach(async () => {
  await pg.close();
});

async function ticket(expiresInHours = 1): Promise<string> {
  const row = await db
    .insertInto('consent_ticket')
    .values({ health_text_version: 'consent-v1', expires_at: inHours(expiresInHours) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

interface AccountOpts {
  ticketId?: string | null;
  withTerms?: boolean;
  method?: 'google' | 'email';
}

/** The screen-16 save, as the API will do it: one transaction. */
async function createAccount(opts: AccountOpts = {}): Promise<string> {
  const pid = uuid();
  const ticketId = opts.ticketId === undefined ? await ticket() : opts.ticketId;
  const method = opts.method ?? 'email';
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto('app_user')
      .values({
        pid,
        sign_in_method: method,
        email_enc: bytes('sealed-email'),
        email_hmac: bytes(`hmac-${pid}`),
        google_sub_hmac: method === 'google' ? bytes(`sub-${pid}`) : null,
        time_zone: 'Asia/Manila',
      })
      .execute();
    if (ticketId) {
      await trx.updateTable('consent_ticket').set({ used_at: new Date(), used_by_pid: pid }).where('id', '=', ticketId).execute();
      await trx
        .insertInto('consent')
        .values({ pid, type: 'health_data', state: 'given', text_version: 'consent-v1', ticket_id: ticketId })
        .execute();
    }
    if (opts.withTerms ?? true) {
      await trx.insertInto('consent').values({ pid, type: 'terms', state: 'given', text_version: 'terms-v1' }).execute();
    }
  });
  return pid;
}

describe('identity schema', () => {
  it('matches the Kysely types table by table', async () => {
    expect(await columnsInDb(pg)).toEqual(Object.fromEntries(Object.entries(identityColumns).map(([t, c]) => [t, [...c]])));
  });

  it('has no column that could hold a health answer', () => {
    const forbidden = /answer|payload|rating|checkin|snapshot|symptom|reason|topic|step|wak|mood|sleep|note/i;
    for (const [table, cols] of Object.entries(identityColumns)) {
      for (const col of cols) expect(`${table}.${col}`).not.toMatch(forbidden);
    }
  });
});

describe('every route into an account passes screen 2 (brief 9.4, 12.3)', () => {
  it('creates an account with a screen-2 ticket and terms consent', async () => {
    const pid = await createAccount();
    const user = await db.selectFrom('app_user').selectAll().where('pid', '=', pid).executeTakeFirstOrThrow();
    expect(user.plan).toBe('free');
  });

  it('refuses an account without the screen-2 consent, Google sign-in included', async () => {
    await expect(createAccount({ ticketId: null, method: 'google' })).rejects.toThrow(/screen-2/);
    await expect(createAccount({ ticketId: null, method: 'email' })).rejects.toThrow(/screen-2/);
    expect(await db.selectFrom('app_user').select('pid').execute()).toHaveLength(0);
  });

  it('refuses an account inserted outside a transaction', async () => {
    await expect(
      pg.query(`insert into app_user (sign_in_method, email_enc, email_hmac, time_zone) values ('email', '\\x00', '\\x01', 'UTC')`),
    ).rejects.toThrow(/screen-2/);
  });

  it('refuses an account without terms consent (screen 16)', async () => {
    await expect(createAccount({ withTerms: false })).rejects.toThrow(/terms/);
  });

  it('refuses an expired ticket', async () => {
    const t = await ticket(1);
    await pg.query(`update consent_ticket set given_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' where id = $1`, [t]);
    await expect(createAccount({ ticketId: t })).rejects.toThrow(/screen-2/);
  });

  it('lets one ticket create only one account', async () => {
    const t = await ticket();
    await createAccount({ ticketId: t });
    await expect(createAccount({ ticketId: t })).rejects.toThrow(/unique|duplicate/i);
  });

  it('needs a Google subject for Google sign-in', async () => {
    const t = await ticket();
    const pid = uuid();
    await expect(
      db.transaction().execute(async (trx) => {
        await trx
          .insertInto('app_user')
          .values({ pid, sign_in_method: 'google', email_enc: bytes('e'), email_hmac: bytes('h'), time_zone: 'UTC' })
          .execute();
        await trx.updateTable('consent_ticket').set({ used_by_pid: pid }).where('id', '=', t).execute();
      }),
    ).rejects.toThrow(/check constraint/i);
  });
});

describe('consents (brief 9.4)', () => {
  it('are stored separately and withdrawn one at a time, as new rows', async () => {
    const pid = await createAccount();
    await db.insertInto('consent').values({ pid, type: 'marketing', state: 'given', text_version: 'mkt-v1' }).execute();
    await db.insertInto('consent').values({ pid, type: 'marketing', state: 'withdrawn', text_version: 'mkt-v1' }).execute();

    const current = await db.selectFrom('consent_current').selectAll().where('pid', '=', pid).orderBy('type').execute();
    expect(current.map((c) => [c.type, c.state])).toEqual([
      ['health_data', 'given'],
      ['marketing', 'withdrawn'],
      ['terms', 'given'],
    ]);
    expect(await db.selectFrom('consent').select('id').where('pid', '=', pid).execute()).toHaveLength(4);
  });

  it('cannot be edited after the fact', async () => {
    const pid = await createAccount();
    await expect(db.updateTable('consent').set({ text_version: 'other' }).where('pid', '=', pid).execute()).rejects.toThrow(
      /append-only/,
    );
  });

  it('only the health-data consent can point at a screen-2 ticket', async () => {
    const pid = await createAccount();
    const t = await ticket();
    await expect(
      db.insertInto('consent').values({ pid, type: 'marketing', state: 'given', text_version: 'v', ticket_id: t }).execute(),
    ).rejects.toThrow(/check constraint/i);
  });
});

describe('email links (brief 6.3)', () => {
  it('a reminder link must name her and the day', async () => {
    const pid = await createAccount();
    await expect(
      db.insertInto('email_link_token').values({ token_hash: bytes('t1'), purpose: 'reminder', pid, expires_at: inHours(36) }).execute(),
    ).rejects.toThrow(/check constraint/i);
    await db
      .insertInto('email_link_token')
      .values({ token_hash: bytes('t2'), purpose: 'reminder', pid, local_date: '2027-02-03', expires_at: inHours(36) })
      .execute();
    const row = await db.selectFrom('email_link_token').select('local_date').where('purpose', '=', 'reminder').executeTakeFirstOrThrow();
    expect(row.local_date).toBe('2027-02-03');
  });
});

describe('membership and offers', () => {
  it('handles each payment webhook event once per channel', async () => {
    const values = { channel: 'paddle' as const, external_event_id: 'evt_1', signature_ok: true };
    await db.insertInto('payment_event').values(values).execute();
    await expect(db.insertInto('payment_event').values(values).execute()).rejects.toThrow(/unique|duplicate/i);
    await db.insertInto('payment_event').values({ ...values, channel: 'google_play' }).execute();
  });

  it('counts offers in a 7-day window', async () => {
    const pid = await createAccount();
    const days = (d: number) => new Date(Date.now() - d * 86_400_000);
    await db.insertInto('offer_event').values([
      { pid, source: 'snapshot_saved', shown_at: days(8) },
      { pid, source: 'after_checkin', shown_at: days(3) },
      { pid, source: 'day_7', shown_at: days(1) },
    ]).execute();
    const { count } = await db
      .selectFrom('offer_event')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('pid', '=', pid)
      .where('shown_at', '>', days(7))
      .executeTakeFirstOrThrow();
    expect(Number(count)).toBe(2);
  });

  it('a reminder slot may wait for its exact time; "No thanks" has none (0002)', async () => {
    const pid = await createAccount();
    await db.insertInto('reminder').values({ pid, slot: 'evening', local_time: null, channel: 'push' }).execute();
    await expect(
      db.updateTable('reminder').set({ slot: 'none', local_time: '07:30' }).where('pid', '=', pid).execute(),
    ).rejects.toThrow();
  });

  it('deleting an account removes everything that points at it', async () => {
    const pid = await createAccount();
    await db.insertInto('reminder').values({ pid, slot: 'morning', local_time: '07:30', channel: 'push' }).execute();
    await db.insertInto('offer_event').values({ pid, source: 'snapshot_saved' }).execute();
    await db.deleteFrom('app_user').where('pid', '=', pid).execute();
    for (const t of ['consent', 'reminder', 'offer_event'] as const) {
      expect(await db.selectFrom(t).select('pid').where('pid', '=', pid).execute()).toHaveLength(0);
    }
  });
});

describe('admin side (brief 8, 10.2)', () => {
  async function admin(roles: Array<'safety_approver' | 'product_owner' | 'content_editor'>): Promise<string> {
    const { id } = await db.insertInto('admin_user').values({ email: `${uuid()}@team.example` }).returning('id').executeTakeFirstOrThrow();
    for (const role of roles) await db.insertInto('admin_role_grant').values({ admin_user_id: id, role }).execute();
    return id;
  }

  async function draft(kind: string, safety: boolean): Promise<string> {
    const { id } = await db
      .insertInto('content_version')
      .values({ kind, version: '2027-01-10.1', requires_safety_signoff: safety, bundle: JSON.stringify({ a: 1 }), checksum: 'c1' })
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  const publish = (id: string) =>
    db.updateTable('content_version').set({ status: 'published', published_at: new Date() }).where('id', '=', id).execute();

  it('the audit log cannot be edited or deleted', async () => {
    const who = await admin(['content_editor']);
    await db.insertInto('audit_log').values({ admin_user_id: who, action: 'edit', target_kind: 'card', target_ref: 'C05' }).execute();
    await expect(db.updateTable('audit_log').set({ action: 'x' }).execute()).rejects.toThrow(/append-only/);
    await expect(db.deleteFrom('audit_log').execute()).rejects.toThrow(/append-only/);
  });

  it('safety content cannot be marked as not needing sign-off', async () => {
    await expect(draft('safety_checkin', false)).rejects.toThrow(/check constraint/i);
    await expect(draft('crisis_numbers', false)).rejects.toThrow(/check constraint/i);
  });

  it('safety content needs the safety reviewer and the product owner, two people', async () => {
    const id = await draft('safety_checkin', true);
    await expect(publish(id)).rejects.toThrow(/two sign-offs/);

    const reviewer = await admin(['safety_approver']);
    await db.insertInto('content_approval').values({ content_version_id: id, admin_user_id: reviewer, role: 'safety_approver' }).execute();
    await expect(publish(id)).rejects.toThrow(/two sign-offs/);

    // An approval by someone without the role does not count.
    const editor = await admin(['content_editor']);
    await db.insertInto('content_approval').values({ content_version_id: id, admin_user_id: editor, role: 'product_owner' }).execute();
    await expect(publish(id)).rejects.toThrow(/two sign-offs/);

    await db.deleteFrom('content_approval').where('admin_user_id', '=', editor).execute();
    const owner = await admin(['product_owner']);
    await db.insertInto('content_approval').values({ content_version_id: id, admin_user_id: owner, role: 'product_owner' }).execute();
    await publish(id);
  });

  it('one person holding both roles is not two sign-offs', async () => {
    const id = await draft('safety_checkin', true);
    const both = await admin(['safety_approver', 'product_owner']);
    await db.insertInto('content_approval').values([
      { content_version_id: id, admin_user_id: both, role: 'safety_approver' },
      { content_version_id: id, admin_user_id: both, role: 'product_owner' },
    ]).execute();
    await expect(publish(id)).rejects.toThrow(/two sign-offs/);
  });

  it('a published version cannot change or go back to draft', async () => {
    const id = await draft('cards', false);
    await publish(id);
    await expect(db.updateTable('content_version').set({ bundle: JSON.stringify({ a: 2 }) }).where('id', '=', id).execute()).rejects.toThrow(
      /cannot change/,
    );
    await expect(db.updateTable('content_version').set({ status: 'draft', published_at: null }).where('id', '=', id).execute()).rejects.toThrow(
      /cannot move/,
    );
  });

  it('content cannot be inserted already published', async () => {
    await expect(
      db
        .insertInto('content_version')
        .values({ kind: 'cards', version: 'v', status: 'published', published_at: new Date(), requires_safety_signoff: false, bundle: '{}', checksum: 'c' })
        .execute(),
    ).rejects.toThrow(/draft/);
  });
});
