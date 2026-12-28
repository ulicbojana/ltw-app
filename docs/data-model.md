# LTW — Data model (in code)

| | |
|---|---|
| Status | **Draft**, follows `docs/technical-plan.md` section 4. Part of the 18 Dec 2026 review. |
| Code | `apps/api/src/db/` (schemas, migrations, runner, vault encryption), tests in `apps/api/test/db/` |
| Decides | Nothing the brief marks [OPEN] or [PROVISIONAL], nothing in plan questions Q1–Q11 or README questions 1–4. |

## Two databases

| Database | Migrations | Types | Holds |
|---|---|---|---|
| Identity | `apps/api/src/db/identity/migrations/` | `apps/api/src/db/identity/schema.ts` | user, consent (+ screen-2 ticket), sessions, email links, reminders, push, subscription, payment events, offer events, admin users and roles, audit log, content versions and approvals |
| Vault | `apps/api/src/db/vault/migrations/` | `apps/api/src/db/vault/schema.ts` | vault subject, data key, snapshot, step, card rejection, check-in, card answer, review, pattern event, warning state, safety event, decision log |

They are separate databases with separate URLs (`IDENTITY_DATABASE_URL`, `VAULT_DATABASE_URL`), linked only by `pid` (brief 10.4). Each database records which store it is, and the runner refuses to apply one store's migrations to the other.

```
npm run db:migrate -- identity
npm run db:migrate -- vault
```

Migrations are plain SQL files `0001_name.sql`, applied in order, each in a transaction. An applied file must never be edited: the runner compares checksums and stops. Windows line endings do not change the checksum (`.gitattributes` keeps `.sql` files LF as well).

## What the database itself enforces

| Rule | Where | Source |
|---|---|---|
| No account without the screen-2 health-data consent (valid ticket, used by this account) and the screen-16 terms consent, in the same transaction. Google sign-in included. | identity: `app_user_consent_check` trigger | brief 9.4, 12.3 |
| Consents are separate rows per type, never edited; withdrawing adds a row; `consent_current` shows the latest per type. | identity: `consent` + trigger, `consent_current` view | brief 9.4 |
| A reminder link always names her and the day. | identity: `email_link_token` checks | brief 6.3 |
| Each payment webhook event is handled once per channel. | identity: `payment_event` unique | brief 9.3 |
| Audit log cannot be edited or deleted. | identity: trigger | brief 8, 10.2 |
| Content starts as a draft; published content cannot change; safety content needs two sign-offs by two different people holding the safety-reviewer and product-owner roles. | identity: `content_version_guard` trigger | brief 8, 10.2 |
| Day numbers are at least 1. | vault: every `day_number` column | CLAUDE.md rule 1 |
| One check-in per calendar day (her local date); a resend from the offline outbox is recognised by `client_id`. | vault: `checkin` unique | brief 6.1, CLAUDE.md rule 12 |
| One active step at a time. | vault: partial unique index | brief 9.1 |
| Card question once per step and timing. | vault: `card_answer` unique | brief 6.2 |
| At most one pattern message per check-in. | vault: `pattern_event` unique | brief 6.4 |
| One open warning per type. | vault: partial unique index | brief 8.3 |
| Decision logs and safety events are never edited. | vault: triggers | brief 5, 8.5 |
| No vault row without a vault subject; deleting the subject deletes all her rows and her key. | vault: foreign keys, cascade | plan 4.2 |
| `date` columns stay `YYYY-MM-DD` strings, never shifted by a server time zone. | `apps/api/src/db/pg.ts`, tested | CLAUDE.md rule 12 |

Everything that is a value (thresholds, link lifetimes, offer caps, the deletion period) stays in content or settings, not in the schema.

## Vault encryption ([ASSUMPTION A1])

- Each woman has her own 256-bit data key, stored only wrapped by a master key (`data_key`). Production wraps with the cloud key service; the provider is not chosen yet (plan 7). `LocalKeyProvider` is for development and tests and refuses to start when `NODE_ENV=production`.
- Answer content lives only in the `*_enc` columns (AES-256-GCM). The sealed payload is bound to its table and `pid`, so a payload copied to another row of another woman, or to another table, does not open.
- In clear: ids, `pid`, dates, day numbers, topic id, card id, states, content versions. Payload contents are typed in `apps/api/src/db/vault/payloads.ts`.
- `VaultKeyring.shred(pid)` deletes her key and all her vault rows.

## Points raised while building this (not decided here)

| # | Point | Why it matters | Suggested owner |
|---|---|---|---|
| DM-1 | **Crypto-shredding and backups.** The wrapped data key sits in the same vault database, so a backup holds both her rows and her wrapped key. While the master key in the key service is alive, a restored backup can still be read. Plan 4.2 says shredding makes backups unreadable; as designed, that holds only if the key store is backed up separately with a short life, or each woman has her own key-service key (cost), or we rely on backups expiring within the period counsel confirms [PROVISIONAL]. `data_key` is its own table so it can move. Saving the Snapshot is built without this decision, because production refuses to start until a key service is chosen; decide it before real data. | Brief 10.4: deleted accounts leave backups within the confirmed period. | Developer sign-off (brief 10.4), counsel for the period |
| DM-2 | **Content store location.** Plan 4.1 lists a separate content store; here `content_version` and `content_approval` live in the identity database (no health data in them). | Fewer databases to run. Easy to move. | Developer (18 Dec review) |
| DM-3 | **What survives account deletion.** Today deleting `app_user` removes consents, subscriptions and offer events too. Counsel may want proof of consent or payment records kept for a time. | Brief 9.5, 10.4 (deletion period [PROVISIONAL]). | Counsel |
| DM-4 | **Plan 4.3 vs A1.** Plan table 4.3 lists check-in fields (day rating, tried, reasons…) as plain columns; assumption A1 says answers are encrypted and only query fields stay in clear. This code follows A1: those fields are in `checkin.payload_enc`. | Plan should say one thing. | Developer (18 Dec review) |
| DM-5 | **Safety events after deletion.** `safety_event` rows are deleted with her vault subject, so the safety reviewer's audit trail loses them. Keeping them without `pid` is possible. | Brief 8.5 (audit) vs 9.5 (delete). Tied to Q8. | Safety reviewer, counsel |
| DM-6 | **One Snapshot per account.** `snapshot.pid` is unique. Day 1 (`snapshot.day1_local_date`, vault migration 0004) is the day she saved her account; `completed_local_date` is the day she completed the Snapshot. The brief has no retake. | If a retake is added, day counting needs a rule. | Ivana |

## Parts waiting on open questions

| Question | What is built now | What may change |
|---|---|---|
| Q2 pre-account decision log | **Answered and built:** the record is stored on saving, as `decision_log.kind = 'snapshot'` (vault migration 0003). `decision_log.pid` stays required; nothing before screen 16 is stored. | The first step has its own record, `kind = 'first_step'`. |
| Q2 / Q8 safety events before an account | **Answered (28 Dec 2026):** an event before the account is only counted, never linked to her. On saving, `safety_event` gets only that 6a was asked (screen `6a`). Her answer is stored nowhere; migration 0004 removes it from older check-in events. | [PROVISIONAL] until counsel and the safety reviewer confirm. |
| Q4 analytics properties | No analytics store in this change. | Built once Q4 is answered. |
| Q5 decision log in the console | Candidates, points, filters and reason are in `details_enc`. | Q5 decides which of these the console may show. |
| Q6 time-zone changes | Only "one check-in per local date" is enforced; each check-in stores its `time_zone`. No rule on `day_number` across a change. | Q6 decides the algorithm; a constraint may follow. |
| README 1–4 (screen 13 tie, order of her words, pattern when personalisation stops, 9a role ids) | All live inside `snapshot.payload_enc`, so none needs a schema change. | Payload shape only. |
| A8 admin roles | Role list as in the plan. | Role names. |

Not in this change: analytics store, waitlist store, identity-side email encryption, the KMS key provider, repositories/queries for the API.
