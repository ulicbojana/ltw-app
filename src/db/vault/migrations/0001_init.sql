-- Vault database, first migration.
--
-- Every health answer and everything derived from it (brief 10.4): Snapshot, steps, check-ins,
-- card answers, reviews, patterns, warnings, safety events, decision logs.
-- It never holds email, name, Google id, IP, payment or device data. The only link to the
-- identity database is `pid`.
--
-- Encryption [ASSUMPTION A1]: answer content is in `*_enc` columns, encrypted by the app with
-- the user's own data key (src/db/vault/crypto.ts). In clear are only the columns the server
-- needs to find and order rows: pid, dates, day numbers, topic id, card id, states, versions.
-- What each encrypted payload holds is typed in src/db/vault/payloads.ts.
--
-- Day numbers count from 1 (CLAUDE.md rule 1); every day_number column checks it.
-- Markers: see the identity migration header.

-- ---------------------------------------------------------------------------------------------
-- Subjects and keys

-- One row per account in the vault. Every other table hangs off it with on delete cascade,
-- so deleting the subject deletes all her rows in one statement.
create table vault_subject (
  pid         uuid primary key,
  created_at  timestamptz not null default now()
);

-- Her data key, wrapped (encrypted) by the key service. Deleting this row is the
-- crypto-shredding step. Kept in its own table so it can move to a separate key store
-- with a shorter backup life, see [DM-1].
create table data_key (
  pid          uuid primary key references vault_subject (pid) on delete cascade,
  wrapped_key  bytea not null,
  -- Which master key wrapped it (KMS key id / alias, or 'local:<id>' in dev and tests).
  key_ref      text not null,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Snapshot (brief 4, 10.3)

create table snapshot (
  id                     uuid primary key,
  pid                    uuid not null unique references vault_subject (pid) on delete cascade,
  -- Day 1 (CLAUDE.md rule 1). One Snapshot per account, since it defines day 1.
  completed_local_date   date not null,
  time_zone              text not null,
  chosen_topic           text not null check (chosen_topic in ('sleep', 'mood', 'focus', 'body')),
  rules_version          text not null,
  safety_rules_version   text not null,
  -- Answers (incl. 9a roles, 9b, screen 10, fits-life), scores, area words, her words, pattern,
  -- links, framing, safety flags. Open points that only change this payload: README questions 1-4.
  payload_enc            bytea not null,
  created_at             timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Steps and card filters (brief 5)

create table decision_log (
  id               uuid primary key,
  -- Pre-account decisions are not logged here: [QUESTION Q2]. If Q2 picks an anonymous log,
  -- a new migration relaxes this column.
  pid              uuid not null references vault_subject (pid) on delete cascade,
  kind             text not null check (kind in ('first_step', 'new_step', 'review_step', 'pattern', 'offer', 'safety')),
  local_date       date not null,
  day_number       integer not null check (day_number >= 1),
  content_version  text not null,
  chosen_card_id   text,
  fallback_used    boolean not null default false,
  -- Candidate cards, points, which filter removed what, reason, digest of inputs (CLAUDE.md rule 6).
  -- Which of these the admin console may show: [QUESTION Q5].
  details_enc      bytea not null,
  created_at       timestamptz not null default now()
);
create index decision_log_pid_date_idx on decision_log (pid, local_date);

create table step (
  id               uuid primary key,
  pid              uuid not null references vault_subject (pid) on delete cascade,
  card_id          text not null,
  topic            text not null check (topic in ('sleep', 'mood', 'focus', 'body')),
  version          text not null check (version in ('lighter', 'standard', 'next')),
  status           text not null check (status in ('active', 'replaced', 'set_aside', 'ended')),
  start_local_date date not null,
  end_local_date   date,
  content_version  text not null,
  decision_log_id  uuid references decision_log (id) on delete set null,
  -- Reason key ("Chosen for you because"), outcome.
  payload_enc      bytea not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (end_local_date is null or end_local_date >= start_local_date),
  check ((status = 'active') = (end_local_date is null))
);
-- One step at a time.
create unique index step_one_active_idx on step (pid) where status = 'active';

-- Filter input (brief 5.2). Screen-10 removals live in the Snapshot payload.
create table card_rejection (
  id          uuid primary key,
  pid         uuid not null references vault_subject (pid) on delete cascade,
  card_id     text not null,
  kind        text not null check (kind in ('tried_before', 'not_for_me', 'set_aside_after_review')),
  local_date  date not null,
  created_at  timestamptz not null default now()
);
create index card_rejection_pid_idx on card_rejection (pid);

-- ---------------------------------------------------------------------------------------------
-- Daily check-in (brief 6.1)

create table checkin (
  id               uuid primary key,
  pid              uuid not null references vault_subject (pid) on delete cascade,
  -- Her calendar date, in the time zone she was in when she checked in.
  local_date       date not null,
  day_number       integer not null check (day_number >= 1),
  time_zone        text not null,
  topic            text not null check (topic in ('sleep', 'mood', 'focus', 'body')),
  step_id          uuid references step (id) on delete set null,
  content_version  text not null,
  -- Id made on the phone, so a resend from the offline outbox is recognised.
  client_id        uuid not null,
  -- Day rating, tried, barrier, topic answer, wakings, reasons, other topics, unusual report.
  payload_enc      bytea not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- One check-in per calendar day in her time zone; opening it again edits it (CLAUDE.md rule 12).
  -- How day_number behaves when she changes time zone: [QUESTION Q6], not constrained here.
  unique (pid, local_date),
  unique (pid, client_id)
);

-- Card question, once per step and timing (brief 6.2).
create table card_answer (
  id          uuid primary key,
  pid         uuid not null references vault_subject (pid) on delete cascade,
  step_id     uuid not null references step (id) on delete cascade,
  timing      text not null check (timing in ('next', 'day3', 'week')),
  local_date  date not null,
  payload_enc bytea not null,
  created_at  timestamptz not null default now(),
  unique (step_id, timing)
);

-- ---------------------------------------------------------------------------------------------
-- Weekly review (brief 7.1)

create table review (
  id               uuid primary key,
  pid              uuid not null references vault_subject (pid) on delete cascade,
  step_id          uuid not null references step (id) on delete cascade,
  week_n           integer not null check (week_n >= 1),
  local_date       date not null,
  content_version  text not null,
  -- Answers, start/now scores, tried sum, outcome.
  payload_enc      bytea not null,
  created_at       timestamptz not null default now(),
  unique (step_id, week_n)
);

-- ---------------------------------------------------------------------------------------------
-- Patterns (brief 6.4)

create table pattern_event (
  id           uuid primary key,
  pid          uuid not null references vault_subject (pid) on delete cascade,
  -- At most one pattern message per check-in.
  checkin_id   uuid not null unique references checkin (id) on delete cascade,
  topic        text not null check (topic in ('sleep', 'mood', 'focus', 'body')),
  local_date   date not null,
  with_offer   boolean not null,
  -- Reason key, n, m.
  payload_enc  bytea not null,
  created_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------
-- Safety (brief 8). Thresholds and texts are content [PROVISIONAL], never stored here.

-- A warning stays in the account until she closes it (brief 8.3). The once-a-week repeat
-- rule is engine logic; this keeps what it needs.
create table warning_state (
  id             uuid primary key,
  pid            uuid not null references vault_subject (pid) on delete cascade,
  warning_type   text not null,
  first_shown_at timestamptz not null,
  last_shown_at  timestamptz not null,
  closed_at      timestamptz,
  check (last_shown_at >= first_shown_at)
);
create unique index warning_state_open_idx on warning_state (pid, warning_type) where closed_at is null;

-- Every safety or warning event: type, date, screen (brief 8.5).
-- pid may be null for an event before an account: whether such events are stored at all
-- is tied to [QUESTION Q2]; what the safety reviewer sees is [QUESTION Q8].
-- Exits through the safety or age check never write here (CLAUDE.md rule 9).
create table safety_event (
  id                      uuid primary key,
  pid                     uuid references vault_subject (pid) on delete cascade,
  type                    text not null,
  screen                  text not null,
  local_date              date,
  at                      timestamptz not null default now(),
  safety_content_version  text not null
);
create index safety_event_at_idx on safety_event (at);

-- ---------------------------------------------------------------------------------------------
-- Append-only: decision logs and safety events are records, not state.

create function vault_append_only() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'check_violation';
end $$;

create trigger decision_log_no_update before update on decision_log
  for each row execute function vault_append_only();
create trigger safety_event_no_update before update on safety_event
  for each row execute function vault_append_only();
