-- Identity database, first migration.
--
-- Holds who she is, how she signs in, consents, reminders, membership and the team side
-- (admin users, audit log, content versions). It never holds a health answer: those live
-- in the vault database, linked only by the pseudonymous id `pid` (brief 10.4, CLAUDE.md rule 8).
--
-- Markers used in comments:
--   [PROVISIONAL] / [OPEN]  as in the brief.
--   [ASSUMPTION An]          from docs/technical-plan.md section 11.
--   [QUESTION Qn]            open question in docs/technical-plan.md section 12.
--   [DM-n]                   new point raised while building this, listed in docs/data-model.md.

-- ---------------------------------------------------------------------------------------------
-- Users

create table app_user (
  -- Pseudonymous id: random, created on screen 16, the only link to the vault.
  pid                    uuid primary key default gen_random_uuid(),
  sign_in_method         text not null check (sign_in_method in ('google', 'email')),
  -- Email is encrypted with an identity-side key (never a vault key); the HMAC is for lookup.
  email_enc              bytea not null,
  email_hmac             bytea not null unique,
  google_sub_hmac        bytea unique,
  -- Country for crisis numbers (brief 8.5): ISO 3166-1 alpha-2, guessed or set by her.
  country                text check (country ~ '^[A-Z]{2}$'),
  country_source         text check (country_source in ('auto', 'set')),
  -- IANA time zone name from the phone (brief 9.5). Day counting across a change: [QUESTION Q6].
  time_zone              text not null check (length(time_zone) between 1 and 64),
  -- Cache only; the source of truth is `subscription` (brief 9.3).
  plan                   text not null default 'free' check (plan in ('free', 'member')),
  created_at             timestamptz not null default now(),
  -- Set when she asks to delete. The row is removed within the period counsel confirms [PROVISIONAL].
  deletion_requested_at  timestamptz,
  check (sign_in_method <> 'google' or google_sub_hmac is not null),
  check ((country is null) = (country_source is null))
);

-- ---------------------------------------------------------------------------------------------
-- Consent (brief 9.4)
--
-- Screen 2 comes before the account exists, so the health-data consent is first recorded as a
-- ticket. Account creation must use a ticket: enforced below by a trigger, so no route
-- (Google sign-in included) can create an account that skipped screen 2 (brief 12.3).

create table consent_ticket (
  id                   uuid primary key default gen_random_uuid(),
  health_text_version  text not null check (length(health_text_version) > 0),
  given_at             timestamptz not null default now(),
  -- Lifetime is a setting in the API, not fixed here.
  expires_at           timestamptz not null,
  used_at              timestamptz,
  used_by_pid          uuid unique references app_user (pid) on delete set null,
  check (expires_at > given_at)
);

-- Append-only history. Health data, terms and marketing are separate rows, each with its
-- own text version and time, each withdrawable on its own. Current state: consent_current.
create table consent (
  id            bigint generated always as identity primary key,
  pid           uuid not null references app_user (pid) on delete cascade,
  type          text not null check (type in ('health_data', 'terms', 'marketing')),
  state         text not null check (state in ('given', 'withdrawn')),
  text_version  text not null check (length(text_version) > 0),
  at            timestamptz not null default now(),
  -- Only the first health-data consent (screen 2) points at its ticket.
  ticket_id     uuid unique references consent_ticket (id),
  check (ticket_id is null or (type = 'health_data' and state = 'given'))
);
create index consent_pid_type_idx on consent (pid, type, id desc);

create view consent_current as
  select distinct on (pid, type) pid, type, state, text_version, at
  from consent
  order by pid, type, id desc;

create function consent_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'consent is append-only: add a new row to withdraw or give consent'
    using errcode = 'check_violation';
end $$;

create trigger consent_no_update before update on consent
  for each row execute function consent_is_append_only();

-- Every new account needs, in the same transaction: a health-data consent that used a
-- screen-2 ticket (still valid, used by this pid), and the terms consent from screen 16.
create function app_user_requires_consent() returns trigger language plpgsql as $$
begin
  if not exists (
    select 1
    from consent c
    join consent_ticket t on t.id = c.ticket_id
    where c.pid = new.pid
      and c.type = 'health_data'
      and c.state = 'given'
      and t.used_by_pid = new.pid
      and t.expires_at > now()
  ) then
    raise exception 'account % has no screen-2 health-data consent (every route into an account passes screen 2)', new.pid
      using errcode = 'check_violation';
  end if;
  if not exists (
    select 1 from consent c where c.pid = new.pid and c.type = 'terms' and c.state = 'given'
  ) then
    raise exception 'account % has no terms consent from screen 16', new.pid
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

create constraint trigger app_user_consent_check
  after insert on app_user
  deferrable initially deferred
  for each row execute function app_user_requires_consent();

-- ---------------------------------------------------------------------------------------------
-- Sign-in (brief 10.2: no passwords; short sessions with refresh; sign out everywhere)

create table auth_session (
  id            uuid primary key default gen_random_uuid(),
  pid           uuid not null references app_user (pid) on delete cascade,
  refresh_hash  bytea not null unique,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  expires_at    timestamptz not null,
  revoked_at    timestamptz,
  check (expires_at > created_at)
);
create index auth_session_pid_idx on auth_session (pid) where revoked_at is null;

-- Email links: sign-in, and reminder links (brief 6.3: signed, single use, expire after 36 h,
-- open only that day's check-in). Only a hash of the token is stored. The lifetime is set by
-- the API; the table only requires that a reminder link names her and the day.
create table email_link_token (
  token_hash  bytea primary key,
  purpose     text not null check (purpose in ('sign_in', 'reminder')),
  email_hmac  bytea,
  pid         uuid references app_user (pid) on delete cascade,
  local_date  date,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  check (expires_at > created_at),
  check (purpose <> 'sign_in' or email_hmac is not null),
  check (purpose <> 'reminder' or (pid is not null and local_date is not null))
);
create index email_link_token_email_idx on email_link_token (email_hmac, created_at);

-- ---------------------------------------------------------------------------------------------
-- Reminders (brief 6.3)

create table reminder (
  pid             uuid primary key references app_user (pid) on delete cascade,
  slot            text not null check (slot in ('morning', 'evening', 'none')),
  -- Exact time in her time zone, from settings.
  local_time      time,
  channel         text not null check (channel in ('push', 'email')),
  last_sent_at    timestamptz,
  last_opened_at  timestamptz,
  updated_at      timestamptz not null default now(),
  check (slot = 'none' or local_time is not null)
);

create table push_subscription (
  id            uuid primary key default gen_random_uuid(),
  pid           uuid not null references app_user (pid) on delete cascade,
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  created_at    timestamptz not null default now(),
  failed_count  integer not null default 0 check (failed_count >= 0)
);
create index push_subscription_pid_idx on push_subscription (pid);

-- ---------------------------------------------------------------------------------------------
-- Membership and payments (brief 9.3). Prices are content, not stored here.
-- Retention of payment records after account deletion: [DM-3].

create table subscription (
  id                  uuid primary key default gen_random_uuid(),
  pid                 uuid not null references app_user (pid) on delete cascade,
  channel             text not null check (channel in ('paddle', 'google_play', 'local')),
  external_id         text not null,
  status              text not null check (status in ('pending', 'active', 'grace', 'on_hold', 'paused', 'canceled', 'expired')),
  period              text not null check (period in ('monthly', 'yearly')),
  current_period_end  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (channel, external_id)
);
create index subscription_pid_idx on subscription (pid);

-- Webhook receipts, for idempotent handling. The payload itself is not kept here.
create table payment_event (
  id                 uuid primary key default gen_random_uuid(),
  channel            text not null check (channel in ('paddle', 'google_play', 'local')),
  external_event_id  text not null,
  subscription_id    uuid references subscription (id) on delete set null,
  signature_ok       boolean not null,
  received_at        timestamptz not null default now(),
  processed_at       timestamptz,
  unique (channel, external_event_id)
);

-- Offers shown (brief 6.4, 9.2). Feeds the cap "at most 2 membership messages in any 7 days".
-- Holds no reason, topic or pattern.
create table offer_event (
  id           uuid primary key default gen_random_uuid(),
  pid          uuid not null references app_user (pid) on delete cascade,
  source       text not null check (source in ('snapshot_saved', 'day_7', 'day_14', 'after_checkin')),
  shown_at     timestamptz not null default now(),
  accepted_at  timestamptz
);
create index offer_event_pid_shown_idx on offer_event (pid, shown_at);

-- ---------------------------------------------------------------------------------------------
-- Team side: admin users, roles, audit log (brief 10.2)

create table admin_user (
  id           uuid primary key default gen_random_uuid(),
  -- Team member's work address (not a user of the app).
  email        text not null unique,
  created_at   timestamptz not null default now(),
  disabled_at  timestamptz
);

-- Roles from [ASSUMPTION A8].
create table admin_role_grant (
  admin_user_id  uuid not null references admin_user (id) on delete cascade,
  role           text not null check (role in ('content_editor', 'safety_approver', 'product_owner', 'engineer', 'admin')),
  granted_at     timestamptz not null default now(),
  primary key (admin_user_id, role)
);

-- Who changed what in the console. Append-only: no update, no delete.
create table audit_log (
  id             bigint generated always as identity primary key,
  admin_user_id  uuid references admin_user (id) on delete restrict,
  action         text not null,
  target_kind    text not null,
  target_ref     text not null,
  before_ref     text,
  after_ref      text,
  at             timestamptz not null default now()
);

create function audit_log_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only' using errcode = 'check_violation';
end $$;

create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_is_append_only();

-- ---------------------------------------------------------------------------------------------
-- Content versions (brief 10.2, 10.3; plan section 5)
--
-- The plan lists a separate "content store"; for v1 it lives in this database [DM-2].
-- Published bundles are immutable. Bundles flagged as safety content (thresholds, safety texts,
-- crisis numbers, fallback list) cannot be published without two sign-offs: the safety reviewer
-- and Ivana (brief 8).

create table content_version (
  id                      uuid primary key default gen_random_uuid(),
  kind                    text not null check (kind ~ '^[a-z][a-z0-9_]*$'),
  version                 text not null check (length(version) > 0),
  status                  text not null default 'draft' check (status in ('draft', 'approved', 'published', 'retired')),
  requires_safety_signoff boolean not null,
  bundle                  jsonb not null,
  checksum                text not null,
  created_by              uuid references admin_user (id) on delete restrict,
  created_at              timestamptz not null default now(),
  published_at            timestamptz,
  unique (kind, version),
  check ((status in ('published', 'retired')) = (published_at is not null)),
  -- Safety kinds can never skip the two sign-offs. Other kinds holding safety copy set the flag too.
  check (requires_safety_signoff or (kind not like 'safety%' and kind <> 'crisis_numbers'))
);

create table content_approval (
  content_version_id  uuid not null references content_version (id) on delete cascade,
  admin_user_id       uuid not null references admin_user (id) on delete restrict,
  role                text not null check (role in ('safety_approver', 'product_owner', 'content_editor', 'engineer', 'admin')),
  approved_at         timestamptz not null default now(),
  primary key (content_version_id, role)
);

-- Holder of `role` who approved this version, if that person still has the role.
create function content_approved_by(version_id uuid, wanted_role text) returns uuid language sql stable as $$
  select a.admin_user_id
  from content_approval a
  join admin_role_grant g on g.admin_user_id = a.admin_user_id and g.role = a.role
  where a.content_version_id = version_id and a.role = wanted_role
$$;

create function content_version_guard() returns trigger language plpgsql as $$
declare
  safety_by uuid;
  owner_by  uuid;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'content_version %/% must start as a draft', new.kind, new.version
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  -- Allowed moves: draft -> approved -> published -> retired (draft -> published for
  -- content without the safety flag). Nothing goes back; a rollback publishes a new version.
  if new.status is distinct from old.status and not (
       (old.status = 'draft'     and new.status in ('approved', 'published'))
    or (old.status = 'approved'  and new.status = 'published')
    or (old.status = 'published' and new.status = 'retired')) then
    raise exception 'content_version %/% cannot move from % to %', old.kind, old.version, old.status, new.status
      using errcode = 'check_violation';
  end if;
  if old.status <> 'draft' and (new.bundle is distinct from old.bundle
      or new.checksum is distinct from old.checksum
      or new.kind is distinct from old.kind
      or new.version is distinct from old.version
      or new.requires_safety_signoff is distinct from old.requires_safety_signoff) then
    raise exception 'content_version %/% is %: its content cannot change; publish a new version', old.kind, old.version, old.status
      using errcode = 'check_violation';
  end if;
  if new.status = 'published' and old.status <> 'published' and new.requires_safety_signoff then
    safety_by := content_approved_by(new.id, 'safety_approver');
    owner_by  := content_approved_by(new.id, 'product_owner');
    if safety_by is null or owner_by is null or safety_by = owner_by then
      raise exception 'safety content %/% needs two sign-offs (safety reviewer and product owner, two different people) before publishing', new.kind, new.version
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

create trigger content_version_guard before insert or update on content_version
  for each row execute function content_version_guard();
