import type { Kysely } from 'kysely';
import type { IdentityDatabase } from '../db/identity/schema.js';

/**
 * Reminder settings and push subscriptions (brief 6.3, 9.5; plan 6.3). Identity database only:
 * nothing here touches the vault or any health answer.
 *
 * - `slot` is her choice from screen 16 (Morning · Evening · No thanks), changeable in settings.
 * - `localTime` is the exact time from settings, 'HH:MM' in her time zone. null means she has
 *   not set one yet. The default time behind Morning and Evening is not in the brief
 *   (README open question 12), so no default is invented here.
 * - `channel` is her preference from settings (push or email). The scheduler (not built yet)
 *   sends push only when the channel is push AND a working subscription exists; otherwise
 *   email (brief 6.3: "If push is not allowed or not delivered, send email instead").
 */

export type ReminderSlot = 'morning' | 'evening' | 'none';
export type ReminderChannel = 'push' | 'email';

export interface ReminderSettings {
  slot: ReminderSlot;
  localTime: string | null;
  channel: ReminderChannel;
  /** At least one browser push subscription is stored for her. */
  hasPushSubscription: boolean;
}

export interface ReminderUpdate {
  slot: ReminderSlot;
  localTime: string | null;
  channel: ReminderChannel;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Most subscriptions kept per account (phones and browsers); the oldest go first. Operational, not brief data. */
export const MAX_PUSH_SUBSCRIPTIONS = 10;

const toHhMm = (t: string | null) => (t === null ? null : t.slice(0, 5));

export async function getReminder(db: Kysely<IdentityDatabase>, pid: string): Promise<ReminderSettings> {
  const row = await db.selectFrom('reminder').select(['slot', 'local_time', 'channel']).where('pid', '=', pid).executeTakeFirst();
  const subs = await db
    .selectFrom('push_subscription')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('pid', '=', pid)
    .executeTakeFirstOrThrow();
  const hasPushSubscription = Number(subs.n) > 0;
  // Every account gets a reminder row on screen 16; a missing row reads as "No thanks".
  if (!row) return { slot: 'none', localTime: null, channel: 'push', hasPushSubscription };
  return { slot: row.slot, localTime: toHhMm(row.local_time), channel: row.channel, hasPushSubscription };
}

export async function updateReminder(db: Kysely<IdentityDatabase>, pid: string, u: ReminderUpdate, now: Date): Promise<ReminderSettings> {
  // "No thanks" has no time (migration 0002 check).
  const local_time = u.slot === 'none' ? null : u.localTime;
  await db
    .insertInto('reminder')
    .values({ pid, slot: u.slot, local_time, channel: u.channel, updated_at: now })
    .onConflict((oc) => oc.column('pid').doUpdateSet({ slot: u.slot, local_time, channel: u.channel, updated_at: now }))
    .execute();
  return getReminder(db, pid);
}

/**
 * Stores this browser's subscription. An endpoint belongs to one browser, so if another
 * account had it (a shared phone), it now belongs to whoever subscribed last.
 */
export async function savePushSubscription(db: Kysely<IdentityDatabase>, pid: string, s: PushSubscriptionInput, now: Date): Promise<void> {
  await db.transaction().execute(async (tx) => {
    await tx
      .insertInto('push_subscription')
      .values({ pid, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, created_at: now })
      .onConflict((oc) => oc.column('endpoint').doUpdateSet({ pid, p256dh: s.p256dh, auth: s.auth, failed_count: 0 }))
      .execute();
    const keep = tx
      .selectFrom('push_subscription')
      .select('id')
      .where('pid', '=', pid)
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(MAX_PUSH_SUBSCRIPTIONS);
    await tx.deleteFrom('push_subscription').where('pid', '=', pid).where('id', 'not in', keep).execute();
  });
}

/** Removes this browser's subscription (push turned off, or signing out on this phone). */
export async function deletePushSubscription(db: Kysely<IdentityDatabase>, pid: string, endpoint: string): Promise<void> {
  await db.deleteFrom('push_subscription').where('pid', '=', pid).where('endpoint', '=', endpoint).execute();
}

