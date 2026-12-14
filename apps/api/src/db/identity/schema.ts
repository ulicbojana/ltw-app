import type { ColumnType, Generated } from 'kysely';
import type { ColumnsComplete, ColumnsOf } from '../columns.js';

/**
 * Kysely types for the identity database. They mirror
 * apps/api/src/db/identity/migrations/*.sql; `identityColumns` below is checked against the
 * migrated database in apps/api/test/db/identity.test.ts, and against these types by the compiler.
 *
 * No health answers here (brief 10.4).
 */

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type CreatedAt = ColumnType<Date, Date | string | undefined, never>;
/** `date` columns stay 'YYYY-MM-DD' strings (her calendar date, never shifted by a server time zone). */
type LocalDate = string;
/** int8 comes back as a string so it never loses precision. */
type Int8Id = ColumnType<string, never, never>;

export type SignInMethod = 'google' | 'email';
export type Plan = 'free' | 'member';
export type ConsentType = 'health_data' | 'terms' | 'marketing';
export type ConsentState = 'given' | 'withdrawn';
export type PaymentChannel = 'paddle' | 'google_play' | 'local';
export type SubscriptionStatus = 'pending' | 'active' | 'grace' | 'on_hold' | 'paused' | 'canceled' | 'expired';
export type OfferSource = 'snapshot_saved' | 'day_7' | 'day_14' | 'after_checkin';
/** [ASSUMPTION A8] */
export type AdminRole = 'content_editor' | 'safety_approver' | 'product_owner' | 'engineer' | 'admin';
export type ContentStatus = 'draft' | 'approved' | 'published' | 'retired';

export interface AppUserTable {
  pid: Generated<string>;
  sign_in_method: SignInMethod;
  email_enc: Uint8Array;
  email_hmac: Uint8Array;
  google_sub_hmac: Uint8Array | null;
  country: string | null;
  country_source: 'auto' | 'set' | null;
  time_zone: string;
  plan: Generated<Plan>;
  created_at: CreatedAt;
  deletion_requested_at: Timestamp | null;
}

export interface ConsentTicketTable {
  id: Generated<string>;
  health_text_version: string;
  given_at: CreatedAt;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  used_by_pid: string | null;
}

export interface ConsentTable {
  id: Int8Id;
  pid: string;
  type: ConsentType;
  state: ConsentState;
  text_version: string;
  at: CreatedAt;
  ticket_id: string | null;
}

export interface ConsentCurrentView {
  pid: string;
  type: ConsentType;
  state: ConsentState;
  text_version: string;
  at: Date;
}

export interface AuthSessionTable {
  id: Generated<string>;
  pid: string;
  refresh_hash: Uint8Array;
  created_at: CreatedAt;
  last_used_at: Timestamp | null;
  expires_at: Timestamp;
  revoked_at: Timestamp | null;
}

export interface EmailLinkTokenTable {
  token_hash: Uint8Array;
  purpose: 'sign_in' | 'reminder';
  email_hmac: Uint8Array | null;
  pid: string | null;
  local_date: LocalDate | null;
  created_at: CreatedAt;
  expires_at: Timestamp;
  used_at: Timestamp | null;
}

export interface ReminderTable {
  pid: string;
  slot: 'morning' | 'evening' | 'none';
  /** 'HH:MM:SS' in her time zone. */
  local_time: string | null;
  channel: 'push' | 'email';
  last_sent_at: Timestamp | null;
  last_opened_at: Timestamp | null;
  updated_at: Generated<Date>;
}

export interface PushSubscriptionTable {
  id: Generated<string>;
  pid: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: CreatedAt;
  failed_count: Generated<number>;
}

export interface SubscriptionTable {
  id: Generated<string>;
  pid: string;
  channel: PaymentChannel;
  external_id: string;
  status: SubscriptionStatus;
  period: 'monthly' | 'yearly';
  current_period_end: Timestamp | null;
  created_at: CreatedAt;
  updated_at: Generated<Date>;
}

export interface PaymentEventTable {
  id: Generated<string>;
  channel: PaymentChannel;
  external_event_id: string;
  subscription_id: string | null;
  signature_ok: boolean;
  received_at: CreatedAt;
  processed_at: Timestamp | null;
}

export interface OfferEventTable {
  id: Generated<string>;
  pid: string;
  source: OfferSource;
  shown_at: CreatedAt;
  accepted_at: Timestamp | null;
}

export interface AdminUserTable {
  id: Generated<string>;
  email: string;
  created_at: CreatedAt;
  disabled_at: Timestamp | null;
}

export interface AdminRoleGrantTable {
  admin_user_id: string;
  role: AdminRole;
  granted_at: CreatedAt;
}

export interface AuditLogTable {
  id: Int8Id;
  admin_user_id: string | null;
  action: string;
  target_kind: string;
  target_ref: string;
  before_ref: string | null;
  after_ref: string | null;
  at: CreatedAt;
}

export interface ContentVersionTable {
  id: Generated<string>;
  kind: string;
  version: string;
  status: Generated<ContentStatus>;
  requires_safety_signoff: boolean;
  bundle: ColumnType<unknown, string, string>;
  checksum: string;
  created_by: string | null;
  created_at: CreatedAt;
  published_at: Timestamp | null;
}

export interface ContentApprovalTable {
  content_version_id: string;
  admin_user_id: string;
  role: AdminRole;
  approved_at: CreatedAt;
}

export interface SchemaMigrationsTable {
  store: 'identity' | 'vault';
  version: string;
  name: string;
  checksum: string;
  applied_at: CreatedAt;
}

export interface IdentityDatabase {
  app_user: AppUserTable;
  consent_ticket: ConsentTicketTable;
  consent: ConsentTable;
  consent_current: ConsentCurrentView;
  auth_session: AuthSessionTable;
  email_link_token: EmailLinkTokenTable;
  reminder: ReminderTable;
  push_subscription: PushSubscriptionTable;
  subscription: SubscriptionTable;
  payment_event: PaymentEventTable;
  offer_event: OfferEventTable;
  admin_user: AdminUserTable;
  admin_role_grant: AdminRoleGrantTable;
  audit_log: AuditLogTable;
  content_version: ContentVersionTable;
  content_approval: ContentApprovalTable;
  schema_migrations: SchemaMigrationsTable;
}

/** Column names per table/view, compared with the real database in tests. */
export const identityColumns = {
  app_user: ['pid', 'sign_in_method', 'email_enc', 'email_hmac', 'google_sub_hmac', 'country', 'country_source', 'time_zone', 'plan', 'created_at', 'deletion_requested_at'],
  consent_ticket: ['id', 'health_text_version', 'given_at', 'expires_at', 'used_at', 'used_by_pid'],
  consent: ['id', 'pid', 'type', 'state', 'text_version', 'at', 'ticket_id'],
  consent_current: ['pid', 'type', 'state', 'text_version', 'at'],
  auth_session: ['id', 'pid', 'refresh_hash', 'created_at', 'last_used_at', 'expires_at', 'revoked_at'],
  email_link_token: ['token_hash', 'purpose', 'email_hmac', 'pid', 'local_date', 'created_at', 'expires_at', 'used_at'],
  reminder: ['pid', 'slot', 'local_time', 'channel', 'last_sent_at', 'last_opened_at', 'updated_at'],
  push_subscription: ['id', 'pid', 'endpoint', 'p256dh', 'auth', 'created_at', 'failed_count'],
  subscription: ['id', 'pid', 'channel', 'external_id', 'status', 'period', 'current_period_end', 'created_at', 'updated_at'],
  payment_event: ['id', 'channel', 'external_event_id', 'subscription_id', 'signature_ok', 'received_at', 'processed_at'],
  offer_event: ['id', 'pid', 'source', 'shown_at', 'accepted_at'],
  admin_user: ['id', 'email', 'created_at', 'disabled_at'],
  admin_role_grant: ['admin_user_id', 'role', 'granted_at'],
  audit_log: ['id', 'admin_user_id', 'action', 'target_kind', 'target_ref', 'before_ref', 'after_ref', 'at'],
  content_version: ['id', 'kind', 'version', 'status', 'requires_safety_signoff', 'bundle', 'checksum', 'created_by', 'created_at', 'published_at'],
  content_approval: ['content_version_id', 'admin_user_id', 'role', 'approved_at'],
  schema_migrations: ['store', 'version', 'name', 'checksum', 'applied_at'],
} as const satisfies ColumnsOf<IdentityDatabase>;

export const identityColumnsComplete: ColumnsComplete<IdentityDatabase, typeof identityColumns> = true;
