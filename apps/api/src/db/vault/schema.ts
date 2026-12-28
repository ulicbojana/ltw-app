import type { ColumnType, Generated } from 'kysely';
import type { TopicId } from '@ltw/engine';
import type { ColumnsComplete, ColumnsOf } from '../columns.js';

/**
 * Kysely types for the vault database. They mirror apps/api/src/db/vault/migrations/*.sql.
 * `*_enc` columns hold sealed payloads (apps/api/src/db/vault/crypto.ts); what each one contains is
 * typed in apps/api/src/db/vault/payloads.ts.
 *
 * Ids are made by the app (UUID), so a payload can be sealed before the row is inserted.
 */

type CreatedAt = ColumnType<Date, Date | string | undefined, never>;
type Timestamp = ColumnType<Date, Date | string, Date | string>;
/** 'YYYY-MM-DD', her calendar date. */
type LocalDate = string;
/** Sealed payload (see crypto.ts). */
type Sealed = Uint8Array;

export type StepVersion = 'lighter' | 'standard' | 'next';
export type StepStatus = 'active' | 'replaced' | 'set_aside' | 'ended';
export type DecisionKind = 'snapshot' | 'first_step' | 'new_step' | 'review_step' | 'pattern' | 'offer' | 'safety';
export type RejectionKind = 'tried_before' | 'not_for_me' | 'set_aside_after_review';
export type CardQuestionTiming = 'next' | 'day3' | 'week';

export interface VaultSubjectTable {
  pid: string;
  created_at: CreatedAt;
}

export interface DataKeyTable {
  pid: string;
  wrapped_key: Uint8Array;
  key_ref: string;
  created_at: CreatedAt;
}

export interface SnapshotTable {
  id: string;
  pid: string;
  completed_local_date: LocalDate;
  /** Day 1: the day she saved her account on screen 16. */
  day1_local_date: LocalDate;
  time_zone: string;
  chosen_topic: TopicId;
  rules_version: string;
  safety_rules_version: string;
  payload_enc: Sealed;
  created_at: CreatedAt;
}

export interface DecisionLogTable {
  id: string;
  pid: string;
  kind: DecisionKind;
  local_date: LocalDate;
  day_number: number;
  content_version: string;
  chosen_card_id: string | null;
  fallback_used: Generated<boolean>;
  details_enc: Sealed;
  created_at: CreatedAt;
}

export interface StepTable {
  id: string;
  pid: string;
  card_id: string;
  topic: TopicId;
  version: StepVersion;
  status: StepStatus;
  start_local_date: LocalDate;
  end_local_date: LocalDate | null;
  content_version: string;
  decision_log_id: string | null;
  payload_enc: Sealed;
  created_at: CreatedAt;
  updated_at: Generated<Date>;
}

export interface CardRejectionTable {
  id: string;
  pid: string;
  card_id: string;
  kind: RejectionKind;
  local_date: LocalDate;
  created_at: CreatedAt;
}

export interface CheckinTable {
  id: string;
  pid: string;
  local_date: LocalDate;
  day_number: number;
  /** The zone her day was counted in (`dayTimeZone` in the check-in rules). */
  time_zone: string;
  /** The zone her phone reported when she checked in (plan Q6). */
  reported_time_zone: string;
  topic: TopicId;
  step_id: string | null;
  content_version: string;
  client_id: string;
  payload_enc: Sealed;
  created_at: CreatedAt;
  updated_at: Generated<Date>;
}

export interface CardAnswerTable {
  id: string;
  pid: string;
  step_id: string;
  timing: CardQuestionTiming;
  local_date: LocalDate;
  payload_enc: Sealed;
  created_at: CreatedAt;
}

export interface ReviewTable {
  id: string;
  pid: string;
  step_id: string;
  week_n: number;
  local_date: LocalDate;
  content_version: string;
  payload_enc: Sealed;
  created_at: CreatedAt;
}

export interface PatternEventTable {
  id: string;
  pid: string;
  checkin_id: string;
  topic: TopicId;
  local_date: LocalDate;
  with_offer: boolean;
  payload_enc: Sealed;
  created_at: CreatedAt;
}

export interface WarningStateTable {
  id: string;
  pid: string;
  warning_type: string;
  first_shown_at: Timestamp;
  last_shown_at: Timestamp;
  closed_at: Timestamp | null;
}

export interface SafetyEventTable {
  id: string;
  pid: string | null;
  type: string;
  screen: string;
  local_date: LocalDate | null;
  at: CreatedAt;
  safety_content_version: string;
}

export interface VaultSchemaMigrationsTable {
  store: 'identity' | 'vault';
  version: string;
  name: string;
  checksum: string;
  applied_at: CreatedAt;
}

export interface VaultDatabase {
  vault_subject: VaultSubjectTable;
  data_key: DataKeyTable;
  snapshot: SnapshotTable;
  decision_log: DecisionLogTable;
  step: StepTable;
  card_rejection: CardRejectionTable;
  checkin: CheckinTable;
  card_answer: CardAnswerTable;
  review: ReviewTable;
  pattern_event: PatternEventTable;
  warning_state: WarningStateTable;
  safety_event: SafetyEventTable;
  schema_migrations: VaultSchemaMigrationsTable;
}

/** Column names per table, compared with the real database in tests. */
export const vaultColumns = {
  vault_subject: ['pid', 'created_at'],
  data_key: ['pid', 'wrapped_key', 'key_ref', 'created_at'],
  snapshot: ['id', 'pid', 'completed_local_date', 'time_zone', 'chosen_topic', 'rules_version', 'safety_rules_version', 'payload_enc', 'created_at', 'day1_local_date'],
  decision_log: ['id', 'pid', 'kind', 'local_date', 'day_number', 'content_version', 'chosen_card_id', 'fallback_used', 'details_enc', 'created_at'],
  step: ['id', 'pid', 'card_id', 'topic', 'version', 'status', 'start_local_date', 'end_local_date', 'content_version', 'decision_log_id', 'payload_enc', 'created_at', 'updated_at'],
  card_rejection: ['id', 'pid', 'card_id', 'kind', 'local_date', 'created_at'],
  checkin: ['id', 'pid', 'local_date', 'day_number', 'time_zone', 'topic', 'step_id', 'content_version', 'client_id', 'payload_enc', 'created_at', 'updated_at', 'reported_time_zone'],
  card_answer: ['id', 'pid', 'step_id', 'timing', 'local_date', 'payload_enc', 'created_at'],
  review: ['id', 'pid', 'step_id', 'week_n', 'local_date', 'content_version', 'payload_enc', 'created_at'],
  pattern_event: ['id', 'pid', 'checkin_id', 'topic', 'local_date', 'with_offer', 'payload_enc', 'created_at'],
  warning_state: ['id', 'pid', 'warning_type', 'first_shown_at', 'last_shown_at', 'closed_at'],
  safety_event: ['id', 'pid', 'type', 'screen', 'local_date', 'at', 'safety_content_version'],
  schema_migrations: ['store', 'version', 'name', 'checksum', 'applied_at'],
} as const satisfies ColumnsOf<VaultDatabase>;

export const vaultColumnsComplete: ColumnsComplete<VaultDatabase, typeof vaultColumns> = true;

/** Encrypted columns: the only place answer content may live in the vault. */
export const vaultSealedColumns = {
  snapshot: 'payload_enc',
  decision_log: 'details_enc',
  step: 'payload_enc',
  checkin: 'payload_enc',
  card_answer: 'payload_enc',
  review: 'payload_enc',
  pattern_event: 'payload_enc',
} as const;

export type SealedTable = keyof typeof vaultSealedColumns;
