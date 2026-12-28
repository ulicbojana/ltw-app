# LTW — Technical plan (DRAFT)

| | |
|---|---|
| Status | **Draft for review** — not agreed. Milestone "Technical plan" is due **18 Dec 2026** (brief 3). |
| Covers | Stack, data model, hosting, engine port plan (what "done" means for this milestone in brief 3). |
| Sources | `LTW_Developer_Brief_v1_final.pdf` (the brief wins), `CLAUDE.md`, existing Snapshot scoring module in `src/snapshot/`. |
| Decides | Nothing that the brief marks [OPEN] or [PROVISIONAL], and nothing owned by Ivana, Rastko, the safety reviewer or counsel. |

## How to read this draft

- **[PROPOSAL]** — a technical choice the brief leaves to the developer (brief 10: "The developer chooses the technologies"). Needs agreement at the 18 Dec review, but no one outside the dev side has to decide it.
- **[ASSUMPTION]** — something the brief does not say, that this plan assumes so it can go on. Each one is listed in section 11 and must be confirmed or corrected.
- **[OPEN] / [PROVISIONAL]** — as in the brief. Built as settings or clean slots; no value is invented here.
- **[QUESTION Qn]** — a gap or conflict found while writing this plan. Listed in section 12 with who should answer. Per brief 1, these go to the shared channel; none is decided here.

---

## 1. Architecture at a glance

```
                         ┌──────────────────────────────┐
  Phone (PWA / TWA) ───► │ API (Node, TypeScript)       │──► Identity DB  (user, consent, sessions,
  - Snapshot offline-ish │  - auth (Google, email link) │                  subscription, reminder…)
  - check-in offline     │  - engine (pure package)     │──► Vault DB     (all health answers,
  - IndexedDB queue      │  - content bundle (versioned)│                  decision log, safety_event)
                         │  - webhooks (Paddle, Play,   │──► Analytics    (events only, no content)
                         │    local provider)           │──► KMS          (data keys for the vault)
                         └──────────┬───────────────────┘
                                    │ jobs
                         ┌──────────▼───────────────────┐
                         │ Worker / scheduler           │──► push (web push), email provider,
                         │ reminders, reviews, day 7/14,│    Phoebe (codes + events only)
                         │ reconciliation, deletion     │
                         └──────────────────────────────┘
  Admin console (separate app, team only, 2FA, roles) ──► content versions, crisis numbers,
                                                          decision logs by pseudonymous ID, audit log
  Waitlist page (separate, static + one endpoint)     ──► its own small store
```

Main ideas:

1. **One pure engine package.** Every rule (Snapshot scoring, step selection, check-in patterns, review outcome, safety routes, offer cap, card-question timing) is a pure function: `(state, contentBundle, now) → decision + log entry`. No I/O, no clock, no randomness inside. The existing `src/snapshot/scoreSnapshot` already follows this shape and becomes the first part of it. This gives determinism (CLAUDE.md rule 6), the adjustable test clock (brief 11.2) and the 40+ fixture journeys (brief 11.3) almost for free.
2. **Two databases, not two schemas.** Identity and health data live in separate database instances with separate credentials, linked only by a pseudonymous ID (brief 10.4). See section 4.
3. **Content is a versioned bundle.** Cards, matrix, thresholds, pattern rules, safety values, crisis numbers and copy are published as immutable, versioned bundles. The engine records the bundle version on every decision (brief 10.2). See section 5.
4. **Server decides, phone displays.** The engine runs only on the server (CLAUDE.md rule 11). The phone keeps answers locally until screen 16 and queues offline check-ins; it never runs the rules. Exceptions in section 3.3 (crisis fallback list).

---

## 2. Stack [PROPOSAL]

| Part | Proposal | Why | Alternatives considered |
|---|---|---|---|
| Language | TypeScript everywhere (strict) | Existing module is TS; one language for engine, API, client and fixtures; shared types for content files. | — |
| Repo layout | npm workspaces monorepo: `packages/engine`, `packages/content-schema`, `apps/api`, `apps/worker`, `apps/web`, `apps/admin`, `apps/waitlist`, `infra/` | Engine shared by API, worker and test environment; one CI. | Separate repos (more overhead, no gain at this size). |
| Client UI | **Preact + Vite**, no UI kit | Snapshot JS budget is < 200 KB gzipped (brief 10.1). Preact runtime is a few KB; leaves room for copy, i18n and the service worker. | SvelteKit (also small; less familiar to most reviewers); React (bigger runtime, still possible). |
| Client routing/state | Small router + plain stores; route-level code splitting (Snapshot bundle separate from account, check-in, admin) | Keep the Snapshot path tiny; budget checked in CI. | — |
| Offline | Service worker built with **Workbox**; **IndexedDB** for unsaved Snapshot answers and the check-in outbox; Background Sync where available, retry on `online`/app open elsewhere | Brief 4.1 (refresh keeps progress), 6.1 and 10.1 (offline check-in). | — |
| i18n / copy | All strings in `resources/<lang>/*.json`, keys only in code; ICU message format for counts ("[n] of your last [m] nights") | CLAUDE.md rule 2; plural-safe for later languages. | — |
| Design tokens | CSS custom properties generated from a tokens JSON (from Iva) | Theme changes without touching screens (brief 10.1). | — |
| Android | PWA wrapped as **Trusted Web Activity** with Bubblewrap; Digital Asset Links; **Google Play Billing via the Digital Goods API** inside the TWA | Brief 10.1, 9.3. No separate native code. | Capacitor (adds native code; brief asks for a wrap without separate code). |
| API | **Node LTS + Fastify**, request/response validated with **zod** schemas shared with the client | Fast, small, schema-first; easy to keep bodies out of logs. | NestJS (heavier), Express (less built-in validation/logging control). |
| Database | **PostgreSQL** (managed), two instances: `identity` and `vault` (section 4) | Relational fits the data model; row-level constraints for "one check-in per local day". | — |
| DB access | **Kysely** (typed SQL query builder) + plain SQL migrations | Explicit SQL, no hidden queries touching the wrong DB. | Prisma (one client per DB is awkward), Drizzle (fine too). |
| Jobs / scheduler | **pg-boss** (Postgres-backed queue) in `apps/worker` | No extra infrastructure; jobs are transactional with the data; per-user scheduled jobs in her time zone. | Cloud scheduler + queue service (more processors, more moving parts). |
| Push | Standard **Web Push** with our own VAPID keys (`web-push` library) | No third-party push SDK. Payloads carry no health data (section 6.4). | FCM SDK (adds a processor and an SDK). |
| Email | Transactional email provider with EU/APAC data handling and a DPA; SPF, DKIM, DMARC on our domain | Sign-in links and reminder fallback (brief 10.2). Vendor choice: see section 8. | — |
| Analytics | **Own events table** in a separate analytics schema/DB + a funnel view in the admin console | Brief 11.1: self-hosted or in an accepted region; "a simple funnel view is enough". Fewer processors, no third-party script on any page. | Self-hosted Umami/PostHog (more to run; PostHog's client SDK must not be used). |
| Error tracking | Self-hosted **GlitchTip** (Sentry-compatible) or Sentry with a DPA, with request-body scrubbing on by default and a deny-list of health fields | Brief 10.4. | — |
| Admin console | Separate app and deploy (`apps/admin`), same API codebase but separate routes and auth; team sign-in via Google Workspace with enforced 2FA; roles | Brief 10.2. | — |
| Testing | **Vitest** (already used); engine fixtures as JSON journeys; Playwright for end-to-end and accessibility (axe) checks; Lighthouse CI on throttled 4G for the Snapshot | Brief 11.3, 12.1. | — |
| IaC | **Terraform** | Brief 12.2 (infrastructure as code); region as a variable (section 7). | Pulumi (fine; Terraform is more widely reviewable). |
| CI | Typecheck, tests, fixture suite, bundle-size check, dependency scanning (`npm audit` + OSV-Scanner), secret scanning, Lighthouse | Brief 10.4, 12.1. CI host depends on where the LTW-owned repo lives [QUESTION Q1]. | — |

Not used, on purpose: any third-party analytics or ads SDK (CLAUDE.md rule 7), any AI service, passwords, Sign in with Apple, any native iOS code.

---

## 3. Client (PWA)

### 3.1 Before the account (screens 1–16)

- Answers live only in IndexedDB on the phone (brief 9.4). Back navigation and refresh restore them (brief 4.1).
- To show the result, the client calls `POST /v1/snapshot/score` with the answers. The server runs the engine and returns ids only (pattern, links, area words, step, safety flags). **Nothing is stored and the body is not logged** (endpoint is on a body-logging deny-list; rate limited per IP).
- Rejected cards before saving ("I've tried this before", "Not for me right now") stay in the local state and are sent with the next score call and with the save.
- **Exit on screens 2–3 (age, safety check):** the client clears all local answers (IndexedDB, in-memory state, any cached responses) and sends only the anonymous `exit_shown {type}` event, with no ID and no IP stored (CLAUDE.md rule 9).
- **Pre-account decision logs:** the record travels to the phone with the result, sealed, and is stored on saving (Q2, section 12.1).

### 3.2 Screen 16 and every route into an account

- Account creation is a single server endpoint that **requires a consent record from screen 2 in the same flow** (a short-lived, signed "consent ticket" issued when screen 2 is completed). Google callback, email link and "Already started? Sign in" for an unknown identity all land on screen 2 if no ticket exists. This is enforced on the server, not only in the UI, to fix the prototype bug (brief 9.4, 12.3).
- On save: the account and its consents (health data, terms, marketing — each its own record with text version and timestamp) are created first in the identity database; then the phone sends the answers and the decision record to `POST /v1/snapshot`, which writes the vault in one transaction. If the second call fails, the phone keeps the Snapshot and sends it again (built 21 Dec 2026; this replaces the compensating delete planned earlier, which would have cost her the account when the vault was briefly down). The chosen step and the cards she turned down are stored in the same transaction (built 28 Dec 2026).

### 3.3 Offline and safety on the phone

- **Check-in outbox:** the check-in is saved locally with her local date and sent when online. The server is the source of truth for "one per calendar day" (upsert on `(pid, local_date)`), so a resend or a second check-in that day edits the first (brief 6.1, 12.1 #6).
- **Crisis screen fallback:** the service worker pre-caches the crisis screen and a **built-in fallback list of numbers** shipped with each content bundle. If the live numbers fail to load, the fallback shows; the screen can never render empty (CLAUDE.md rule 10). The fallback list itself is safety content [PROVISIONAL] and follows the two-sign-off rule.
- **Safety question after a check-in (8.3):** the decision whether to ask 6a again comes from the server. If the check-in is made offline, the server's answer arrives on sync. [QUESTION Q3] covers what the phone shows when the check-in is offline and the "Very low 3 days in a row" route would fire.
- Shared phones: local answers are cleared on sign-out and on exit routes. [ASSUMPTION A4] No extra on-device encryption in v1 (browser storage keys would live on the same device, so the gain is small).

### 3.4 Performance and accessibility budget (checked in CI)

- Snapshot route JS < 200 KB gzipped (hard CI fail at 190 KB to keep headroom).
- Lighthouse on throttled 4G, mid-range Android profile: first load < 3 s.
- Playwright + axe for WCAG 2.2 AA on Snapshot, check-in and crisis screen; tap targets ≥ 44×44 px, body text ≥ 16 px, respects system text size (rem units only).

---

## 4. Data model and health-data separation

### 4.1 Stores

| Store | What lives there | Who/what can read it |
|---|---|---|
| **Identity DB** | user, auth, consent, subscription, payment events, reminder settings, push subscriptions, offer events, admin users, audit log | API, worker, admin console (limited views) |
| **Vault DB** | every health answer and everything derived from it: snapshot, step, checkin, card_answer, review, pattern_event, warning state, safety_event, decision_log | API and worker only, through the vault module. **No admin-console route reads answers.** No individual team access (brief 10.4). |
| **Analytics store** | events from brief 11.1, no answer content | Admin funnel view. See [QUESTION Q4] about some listed properties. |
| **Content store** | versioned content bundles, crisis numbers, change requests and sign-offs | Admin console (edit), API/worker (read published versions) |
| **Waitlist store** | waitlist emails, place in line, consent to its own privacy notice | Waitlist endpoint; separate from the app [ASSUMPTION A6] |

The link between identity and vault is the **pseudonymous ID (`pid`)**: a random UUID created at account creation. The vault never holds email, name, Google subject, IP, payment data or device data. The identity DB never holds answers.

### 4.2 Encryption

- TLS 1.2+ everywhere, including API → DB (brief 10.4).
- Managed-DB encryption at rest for all stores.
- **Vault: application-level envelope encryption, one data key per user.** Answer payloads (JSON columns) are encrypted with the user's data key; the data key is stored encrypted by a KMS key. Columns needed for queries (pid, local_date, day number, topic id, card id, content version) stay in clear in the vault; the free text and answer payloads are encrypted. [ASSUMPTION A1]
- **Deletion by crypto-shredding:** on delete, the user's data key is destroyed and rows are hard-deleted. Backups that still contain rows can no longer be read, which helps meet "deleted accounts leave the backups within the period counsel confirms" [PROVISIONAL] (brief 10.4). Backups are still rotated out on that schedule.
- Identity DB: email stored encrypted, with a keyed hash (HMAC) for lookup.
- Separate DB credentials per service; the admin service has **no credentials for the vault** at all, except a narrow, logged read path for decision logs (see [QUESTION Q5]).
- Production DB access limited to named engineers, through a logged bastion / IAM auth (brief 10.4).

### 4.3 Tables (minimum from brief 10.3, plus what the rules need)

Built in `apps/api/src/db/` (14 Dec 2026). Differences from this section and new points (DM-1 to DM-6) are in `docs/data-model.md`.

Day numbers count from 1 everywhere (CLAUDE.md rule 1). Every engine-produced row stores the `content_version` it used.

**Identity DB**

| Table | Key fields | Notes |
|---|---|---|
| `user` | `pid` (UUID, PK), `sign_in_method` (google / email), `email_enc`, `email_hmac`, `google_sub_hmac`, `country`, `country_source` (auto / set), `time_zone`, `plan_cache`, `created_at`, `deleted_at` | `plan_cache` is derived from `subscription`; source of truth is the subscription table. |
| `auth_session` | `id`, `pid`, `refresh_hash`, `expires_at`, `revoked_at`, `device_label` | Short sessions with refresh; "sign out everywhere" revokes all (brief 10.2). |
| `email_link_token` | `hash`, `purpose` (sign_in / reminder), `pid?`, `local_date?`, `expires_at`, `used_at` | Reminder tokens: single use, 36 h, open only that day's check-in (brief 6.3). |
| `consent` | `id`, `pid?`, `type` (health_data / terms / marketing), `text_version`, `state` (given / withdrawn), `at` | Append-only history; each type withdrawable on its own (brief 9.4). `pid` is null for the screen-2 ticket until the account exists. |
| `reminder` | `pid`, `slot` (morning / evening / none), `local_time`, `channel` (push / email), `last_sent_at`, `last_opened_at` | |
| `push_subscription` | `id`, `pid`, `endpoint`, `keys`, `created_at`, `failed_count` | |
| `subscription` | `id`, `pid`, `channel` (paddle / google_play / local), `external_id`, `status`, `period` (monthly / yearly), `current_period_end`, `updated_at` | One membership status across channels (brief 9.3). |
| `payment_event` | `id`, `channel`, `external_event_id` (unique), `received_at`, `signature_ok`, `processed_at` | Idempotent webhook handling; payload kept only as long as needed. |
| `offer_event` | `id`, `pid`, `source` (1 / 2 / 3 / after_checkin), `shown_at`, `clicked_at` | Needed for the "2 in any 7 days" cap (brief 6.4). Holds no reason or topic. |
| `admin_user`, `admin_role` | team members, roles | |
| `audit_log` | `who`, `what`, `before_ref`, `after_ref`, `at` | Append-only; who changed what in the console (brief 8, 10.2). |

**Vault DB**

| Table | Key fields | Notes |
|---|---|---|
| `snapshot` | `id`, `pid`, `completed_local_date`, `day1_local_date` (= day 1, the day she saved her account), `answers_enc`, `topic_scores`, `pattern_id`, `link_ids`, `chosen_topic`, `meds_enc` (9b), `tried_enc` (10), `fits_life` (time, energy, quiet place), `content_version`, `safety_content_version` | Answers to 9b are used only for the treatment note (brief 4.5). |
| `step` | `id`, `pid`, `card_id`, `version` (lighter / standard / next), `start_local_date`, `end_local_date`, `outcome`, `reason_key`, `status` (active / rejected / set_aside / ended), `decision_log_id` | |
| `card_rejection` | `pid`, `card_id`, `kind` (tried_before / not_for_me / set_aside_after_review), `at` | Filter input (brief 5.2). |
| `checkin` | `id`, `pid`, `local_date`, `day_number`, `topic`, `day_rating`, `tried`, `barrier`, `topic_answer`, `wakings`, `reasons[]`, `other_topics_enc`, `unusual_report`, `created_at`, `updated_at`, `client_id` | Unique `(pid, local_date)`. Fields from brief 6.1. |
| `card_answer` | `id`, `pid`, `step_id`, `when` (next / day3 / week), `answer`, `local_date` | |
| `review` | `id`, `pid`, `step_id`, `week_n`, `answers_enc`, `start_score`, `now_score`, `tried_sum`, `outcome`, `content_version` | Brief 7.1. |
| `pattern_event` | `id`, `pid`, `topic`, `reason_key`, `n`, `m`, `local_date`, `with_offer` | At most one per check-in (brief 6.4). |
| `warning_state` | `pid`, `warning_type`, `first_shown_at`, `last_shown_at`, `closed_at` | "Stays until she closes it"; "not more than once a week" (brief 8.3). |
| `safety_event` | `id`, `pid?`, `type`, `screen`, `at`, `safety_content_version` | Brief 8.5. `pid` is null for events before an account; exits store nothing here (only `exit_shown` in analytics). |
| `decision_log` | `id`, `pid`, `kind` (first_step / new_step / review_step / pattern / offer / safety), `local_date`, `day_number`, `content_version`, `inputs_digest`, `candidates[]` (card, points breakdown), `filtered[]` (card, filter), `chosen`, `reason_key`, `fallback_used` | Brief 5, CLAUDE.md rule 6. What the admin may see: [QUESTION Q5]. |
| `data_key` | `pid`, `wrapped_key`, `kms_key_id`, `created_at`, `destroyed_at` | Crypto-shredding. |

**Content store**

| Table | Key fields |
|---|---|
| `content_version` | `version`, `kind` (rules / cards / matrix / safety / crisis_numbers / copy), `status` (draft / approved / published / retired), `bundle_json`, `created_by`, `approved_by[]`, `published_at`, `fixture_run_id` |
| `crisis_numbers` | part of a `safety`-kind bundle: per country, label key, number, emergency number |

**Analytics store**

| Table | Key fields |
|---|---|
| `event` | `name`, `at`, `subject` (pid or null), `props` (allow-listed keys only), `app_version` |

Not stored at all: "Notes for her doctor" are generated on request from check-ins (brief 7.5) [ASSUMPTION A2]; the Snapshot result before screen 16; anything from the exit routes; IP addresses (used in memory only to guess country, then dropped).

### 4.4 Days and time zones

- `day_number` is computed by the server from `snapshot.day1_local_date` (day 1) and the check-in's `local_date` in her time zone at the time of the check-in.
- Rule needed: a time-zone change must never count a day twice or skip one (brief 9.5). The brief does not define the exact algorithm for crossing the date line or a jump of more than a day. [QUESTION Q6]
- The test environment overrides "now" through the clock service (section 9); the engine never reads the system clock.

---

## 5. Content as data

- The repo keeps the **source** of every content file (`content/*.json`, `resources/en/*.json`) with a JSON schema in `packages/content-schema`. The current `snapshot-rules.json` and `safety-snapshot.json` already follow this pattern.
- The admin console edits a **draft version**. Before a draft can be published, CI-equivalent checks run on the server: schema validation, and the **full fixture suite** against the draft. Any fixture whose output changes is listed; the change cannot be published until someone with the right role accepts those differences (brief 11.3: changes that alter a fixture's output must be deliberate and reviewed).
- **Safety content** (thresholds, safety texts, crisis numbers, fallback list, warning repetition) needs **two sign-offs: safety reviewer and Ivana** before publish (brief 8, 10.2). Enforced by the console's workflow, recorded in `audit_log`.
- Published versions are immutable. The engine loads the current published bundle at decision time and stores its version on every row it writes. Rolling back = publishing an older bundle as a new version.
- The repo and the console must not drift: [ASSUMPTION A3] the console is the source of truth for production content after launch, and a nightly export commits the published bundles back to the repo (or the reverse). To agree at the review.
- Copy in `resources/en/` is still a **placeholder** taken from the brief; it must be replaced word for word from Screen Copy v5.1 + Corrections v7 (or v5.2) (CLAUDE.md rule 2, brief 12.4: v5.2 was due 4 Dec).

---

## 6. Server parts

### 6.1 API (selected endpoints)

| Endpoint | Notes |
|---|---|
| `POST /v1/snapshot/score` | Stateless, no storage, body not logged. |
| `POST /v1/snapshot` | Screen 16, signed in. Stores the answers and the decision record in the vault. |
| `POST /v1/consent/ticket` | Screen 2; returns a short-lived signed ticket. |
| `POST /v1/account` | Requires a consent ticket; creates identity + vault records. |
| `GET/POST /v1/auth/google/*`, `POST /v1/auth/email-link` | Rate limited per IP and per email hash (brief 10.4). |
| `PUT /v1/checkin/{local_date}` | Idempotent upsert; returns safety route first, then pattern/offer/step (CLAUDE.md rule 5). |
| `POST /v1/review` | Members only; returns outcome and next step. |
| `GET /v1/account` | Day, warnings, step, area words, progress words (words only, never numbers). |
| `GET /v1/notes` | Plain-text and on-screen notes for her doctor. |
| `GET /v1/export`, `DELETE /v1/account`, `POST /v1/consent/{type}/withdraw` | Brief 9.5, 10.4. |
| `POST /v1/webhooks/{paddle,google-play,local}` | Signature check, idempotent by external event id. |
| `GET /v1/crisis-numbers?country=` | Cached; fallback list also in the client bundle. |

Response order on every endpoint that can trigger a safety route: **safety first**, then pattern, offer, step. The engine returns one ordered list of "what to show" items and the client renders them in that order.

### 6.2 Worker jobs

- Reminder per user at her local time; skipped if today's check-in exists; push first, email if push is not allowed or fails (brief 6.3).
- Opening weekly reviews, day 7 and day 14 screens (by her local date).
- Daily payment reconciliation for all channels (brief 9.3).
- Deletion and consent-withdrawal processing (stop health-data processing immediately; delete within the [PROVISIONAL] period).
- Phoebe sync: only pid, plan, offer shown / accepted, referral code (brief 10.4). Implemented as an allow-listed payload builder with a test that fails if any other field appears.

### 6.3 Payments

- Paddle (web), Google Play Billing (TWA), local provider later (EBANX / dLocal / Xendit — not chosen; Rastko's decision).
- One `subscription` table; membership = any active row. Google Play purchases are verified server-side with the Play Developer API; real-time developer notifications via Pub/Sub push to our webhook [ASSUMPTION A5: Pub/Sub counts as a processor/sub-processor under Google Play and needs to be on the list].
- Refund wording and cancel flow are [PROVISIONAL] (counsel); prices in PHP/MYR and the founders' offer are [OPEN] — prices are content, not code.

### 6.4 Logs, errors, push and email payloads

- Structured logs with an allow-list of fields; request and response bodies are never logged. A CI test sends a fixture check-in through the API and asserts that no answer value appears in captured logs, error reports or analytics.
- Error tracking strips bodies, query strings and headers except an allow-list.
- Push and email text is generic copy from resources ("How are you today?"), never her topic, step title or anything from her diary. [ASSUMPTION A7] — the brief does not say what the reminder text contains; Screen Copy decides the words.

---

## 7. Hosting [PROPOSAL, region OPEN]

| Item | Proposal |
|---|---|
| Shape | Containers (API, worker, admin) on a managed container service; managed PostgreSQL ×2 (+ analytics); managed KMS; object storage for encrypted backups/exports; CDN for the PWA static files. |
| Provider | **AWS** as the lead option (managed Postgres, KMS, container service, Singapore region for staging, more APAC regions to choose from later); **Google Cloud** as the alternative (Cloud Run, Cloud SQL, Cloud KMS; Play Billing notifications already need Google Pub/Sub). Both work with this design; choice to be agreed on 18 Dec. Regions available at decision time must be checked, not assumed. |
| Region | **[OPEN]** — counsel and the company's country decide (brief 10.4, due 22 Jan). Terraform takes `region` as a variable for every stateful resource; staging uses **Singapore** (brief 10.4). Nothing in code assumes a region. |
| Environments | `dev` (local Docker Compose), `staging` (same code and content as production, adjustable clock, payment sandboxes), `production`. Test-clock code is present in all builds but **switched off by configuration in production** and refused by the server there. |
| Backups | Encrypted automated backups for each DB; restore tested monthly in staging and documented in the runbook (brief 10.4, 12.2). |
| Monitoring | Uptime, error rate, failed payments, failed reminders → alerts to the team (brief 12.2). Self-hosted or provider-native; no health data in metrics labels. |
| Admin console | Separate hostname, team SSO with 2FA, optionally IP-restricted. |
| Waitlist | Static page + one small endpoint and its own store; no tracking pixels (CLAUDE.md rule 7); own privacy notice. Due 8 Jan 2027. |

### Processors to list in the repo (`docs/processors.md`, to create)

Each needs a signed DPA before it touches real data (brief 10.4). Candidates: hosting provider; email provider; error tracking (if not self-hosted); Paddle; Google (Play Billing, Pub/Sub, Google sign-in); local payment provider; Phoebe; browser push services (Google FCM endpoint, Mozilla, Apple — payloads are end-to-end encrypted by Web Push, but they still see endpoint metadata). Brief 10.4 names push as a processor category; whether the browser gateways need a DPA is [QUESTION Q7]; analytics (none if self-hosted on our own infrastructure).

---

## 8. Admin console

- Roles [ASSUMPTION A8]: `content_editor`, `safety_approver` (safety reviewer), `product_owner` (Ivana), `engineer` (decision-log viewer), `admin`.
- Can: edit cards, matrix, texts, thresholds, crisis numbers, Our approach sources; run the fixture suite on a draft; approve and publish; view decision logs by pseudonymous ID; view the analytics funnel; view the audit log.
- Cannot: show any user's answers; search users by email; export health data. Support requests that need a user's account (for example deletion help) go through the user's own settings, not the console [ASSUMPTION A9].

---

## 9. Test environment and engine tests

- **Clock service:** every request and job takes "now" from a clock service. In staging, a per-test-user offset moves "today" ("Next day", "Jump to day 7/14"); jobs for that user run as if the day passed (brief 11.2).
- **Profiles:** seeded test users (wakes up hot, mood, doesn't do the step, "Very low" three days, toilet waking, bad dreams, two families without change), each able to reach its safety route without typing.
- **Decision log viewer** per day in staging.
- **Fixture journeys:** `packages/engine/fixtures/*.json` = Snapshot + 14 days of check-ins/reviews + expected outputs per day. Target ≥ 40, covering every item in brief 11.3. Ivana can add cases as JSON (a small template and a script to record expected output from a draft, for review).
- Payments in sandbox (Paddle sandbox, Play test track).

---

## 10. Engine port plan

The prototype (v5 HTML) holds behaviour; the brief holds the rules. Porting means re-implementing the rules from the brief as pure functions with fixtures, **not** copying prototype code (it counts days from 0 and has the bugs in brief 12.3).

| Order | Part | Brief | Status |
|---|---|---|---|
| 1 | Snapshot scoring: topic scores, area words, her words, pattern, links, screen-13 framing, 6a / stop-personalisation flags | 4.2–4.4, 8.2 | **Done** in `packages/engine/src/snapshot` (71 tests). 4 open questions still waiting (README). |
| 2 | Content schema for cards (JSON fields from 5.1, `medNote` pending), matrix, filters input | 5.1, 5.6 | Next. Needs Cards JSON and Library v7. |
| 3 | Step selection: filters → points → ties → version → reason line → fallback; decision log | 5.2–5.5 | |
| 4 | Check-in evaluation: card-question timing (incl. missed days), patterns, offer cap, other-topic offer, 3-day pause | 6.1–6.4 | |
| 5 | Safety routes during use: "Very low" ×3, toilet waking, bad dreams, two families, Harder; repetition rule | 8.3–8.4 | Values in a [PROVISIONAL] safety bundle. |
| 6 | Weekly review outcome table and progress words; day 7 / day 14 content; notes for her doctor | 7.1–7.5 | "≥ 2 points" threshold [PROVISIONAL]. |
| 7 | Membership gating (free vs member), never a block on core features | 9.1 | |
| 8 | Fixture suite to ≥ 40 journeys; staging wiring; Ivana review | 11.3 | |

Everything returns ids and resource keys only; text comes from resource files.

### Rough schedule against the milestones

| Dates | Work |
|---|---|
| 14–18 Dec | This plan; agree stack, data model, hosting approach; repo moved to LTW-owned host [QUESTION Q1]. |
| 19 Dec – 8 Jan | Waitlist page (8 Jan); monorepo, IaC for staging (Singapore), auth + consent flow, engine parts 2–3. |
| 9 Jan | Report if 23 Jan is at risk (brief 3). |
| 9–23 Jan | Engine parts 4–8; check-in offline; reminders; payments sandbox; admin console; feature-complete in staging (23 Jan). |
| 23 Jan – 1 Feb | Android TWA build (29 Jan), independent code review, safety walk-through, fixes. |

---

## 11. Assumptions in this draft (to confirm)

| # | Assumption | Why it matters |
|---|---|---|
| A1 | Vault uses per-user application-level encryption for answer payloads, with some query fields in clear (pid, dates, topic, card id, versions). | Balance between query needs and protection; reviewer of architecture/security (brief 10.4) should agree. |
| A2 | Notes for her doctor are generated on request, not stored. | Less stored data. |
| A3 | After launch the admin console is the source of truth for content, exported back to the repo. | Avoids two diverging sources. |
| A4 | No extra encryption of local (on-phone) answers in v1; cleared on exit and sign-out. | Shared-phone risk is real; small gain from browser-side keys. |
| A5 | Google Pub/Sub (for Play notifications) is listed as a processor. | DPA list. |
| A6 | The waitlist uses its own small store, not the app's identity DB; moving people into closed-test waves exports emails only. | Its own privacy notice (brief 10.5). |
| A7 | Push and email reminders contain only generic copy, no topic or step title. | Lock-screen privacy. |
| A8 | Admin roles as listed in section 8. | Two-sign-off rule. |
| A9 | The team has no tool to look up a user by email in the console. | "No individual team access to answers". |
| A10 | The waitlist "teaser mini-check" runs only in the browser and sends no answers. | Brief 10.5 does not say; otherwise it would be health data on the waitlist. |

---

## 12. Open questions found while writing this plan

None of these is decided here. Per brief 1, raise in the shared channel within one working day.

Each question was checked against the brief on 14 Dec 2026. "What the brief says" quotes the closest text; **Verdict** says whether that text answers the question.

| # | Question | What the brief says | Verdict | Suggested owner |
|---|---|---|---|---|
| Q1 | Where does the LTW-owned repo live (GitHub org, other)? It decides CI and who holds the rights. The current repo is local only. | 3 (11 Dec milestone): "Repo (owned by LTW)"; 12.2: "a repository owned by LTW, with full rights transferred". No host named. | **Open.** Ownership is set; the host is not. | Rastko / Ivana |
| Q2 | **Decision log before an account.** Options: (a) log nothing before save and, on save, re-run the engine deterministically with the same content version and write the log then; (b) store an anonymous log without pid. | 5 (intro): the engine "writes every decision to a log"; 12.1 #3: "every step in staging has a decision log entry". 9.4: before screen 16 the engine "computes and returns the result without storing anything". | **Open — the two rules conflict** for the first step and for steps shown before saving. | Ivana (+ counsel) |
| Q3 | **Offline check-in and the safety route.** If "Very low" for the third day in a row is entered offline, the server cannot run the 8.3 route until sync. Is asking 6a after sync acceptable, or must the phone evaluate this one rule (against "engine on the server")? | 6.1: the check-in "must work offline and sync"; 8.3: "Very low" 3 days in a row → warning and 6a asked again "in that check-in"; 10.2: "Engine on the server, not on the phone". 8.5 covers offline only for the crisis-screen numbers. | **Open — the brief does not cover this case.** | Safety reviewer, Ivana |
| Q4 | **Analytics properties that look like health context.** Options: drop them, keep them without pid (funnel loses per-user steps), or keep the analytics store inside the vault boundary. | 11.1 lists `snapshot_completed` → "her topic, duration", `step_shown / step_rejected` → "card, rejection reason", `pattern_shown` → "topic, reason". Same section: "An event never carries the content of an answer, only what happened"; 10.4: "Analytics records events, never the content of answers". | **Open — the event table and the rule pull against each other.** Whether topic/reason count as "content of an answer" is not defined. | Ivana, counsel |
| Q5 | **What the admin console shows in a decision log.** The log contains inputs derived from answers (reasons, signal answers, points). Which fields may the console show, and who has this role? | 10.2: "view decision logs by pseudonymous ID only" and "It does not show any user's answers"; 5: log holds "candidate cards, points, which filter removed what, rules version"; 11.2: "Decision log visible for every day" (test environment). | **Open.** The brief lists what the log holds but not which of it the console may display in production. | Ivana, counsel |
| Q6 | **Time-zone change rule.** Exact algorithm when she crosses the date line or moves by more than a day. Proposal for discussion: day number by local calendar date at check-in time, "no two check-ins on the same day number", "a skipped calendar date counts as a missed day". | 9.5: "Time zone comes from the phone"; "a day is never counted twice and never skipped". 6.1: "One check-in per calendar day in her time zone". | **Requirement answered, algorithm open.** The brief states the outcome, not how to reach it on a date-line jump. | Ivana |
| Q7 | Do browser push services (Google FCM endpoint for Chrome, Apple, Mozilla) need a DPA? | 10.4: "Every processor (hosting, email, push, payments, analytics, error tracking) has a signed data processing agreement". 10.1: "Push via web push". | **Partly answered.** Push is named as a processor category, so it goes on the list. Whether the browser vendors' push gateways count (and whether a DPA can be signed with them) is still for counsel. | Counsel |
| Q8 | **Safety reviewer's audit view of `safety_event`.** Aggregated counts only, or per pseudonymous ID? | 8.5: stored "so the safety reviewer can audit the routes"; 10.2: the console "does not show any user's answers"; 10.4: "no individual team access to answers". | **Open.** | Safety reviewer, counsel |
| Q9 | Country for crisis numbers from time zone and IP. | 8.5: "Country comes from time zone and IP; she can change it in settings." 10.4: "Server logs without health data". | **Answered: IP is used.** Not storing the IP is this plan's proposal (section 4.3). The geo-IP database and its licence are a technical choice for the developer, not a question for counsel. | — (dev choice) |
| Q10 | Items from 12.4 whose dates have passed or are near, and that block parts of this plan: account screen name, Screen Copy v5.2, `medNote` + final card wording, safety values. Current status? | 12.4: account screen name — Ivana, 4 Dec; Screen Copy v5.2 — Ivana, 4 Dec; `medNote` and final card wording — Ivana, 18 Dec; crisis numbers, safety question, thresholds — safety reviewer, 18 Dec. | **Open.** The brief gives owners and dates, not status; the brief cannot answer whether they were delivered. | Ivana, safety reviewer |
| Q11 | Still open from the Snapshot module (README): screen-13 tie without her topic; order of "her words"; pattern/links when personalisation stops; 9a role ids. | See the README, which quotes the brief for each one (4.1, 4.2, 4.4, 8.2). | **All four open.** | Ivana |

### 12.1 Answers from Ivana (17 Dec 2026)

Ivana answered Q1–Q11 on 17 Dec 2026. Where she wrote "temporary" or "proposal", the value is built as a setting that can change without a release. "Built" points to the code; "Waits" says what is still needed.

| # | Answer | Status |
|---|---|---|
| Q1 | Repo on the developer's account, or on Land8's account if there is one. For Rastko. | **Open (Rastko).** The repo stays where it is for now. |
| Q2 | The decision record travels with the result to the phone and is sent to the server only on saving (screen 16), together with the answers. If she does not save, nothing stays. | **Built (21 Dec 2026).** `apps/api/src/snapshot/`, `POST /v1/snapshot`, `apps/web/src/App.tsx`. `/v1/snapshot/score` keeps storing nothing. The record covers the Snapshot result; since 28 Dec 2026 also the first step. |
| Q3 | The phone itself checks "three days Very low" from the check-ins kept on it and asks 6a straight away, also without internet. | **Built.** `packages/engine/src/checkin/streak.ts` (one pure function for server and phone), `offlineSafety` in `GET /v1/checkin/today`, `apps/web/src/outbox.ts`. An offline 6a answer is sent right after its check-in syncs. This is the one rule that runs on the phone (CLAUDE.md rule 11 otherwise holds). |
| Q4 | Analytics carries the topic only. Reasons and cards stay in the protected part of the database; the team sees them only through aggregate reports. | **Decided.** `apps/web/src/analytics.ts` sends no answers, reasons or cards. `step_shown` / `step_rejected` and `pattern_shown` (brief 11.1) will carry the topic only when they are built. |
| Q5 | Proposal: the console shows the user's code (pid), date, rules version, chosen card, the rule or filter that decided, and the points total. Never statements or answers. Ivana and the developer see decision records; the safety reviewer only safety events; Rastko content and settings. Two-step sign-in; every opening of a record is logged. | **Proposal, not built.** The admin console is not started. |
| Q6 | Days and reminders follow the zone where she did the Snapshot. Store the phone's zone with every check-in, so the app can switch to the phone's zone later if women complain. | **Built for days.** `dayTimeZone` in `content/checkin-rules.json` (`snapshot` / `phone`), vault migration 0002 (`checkin.reported_time_zone`). The reminder sender (not built) must use the same zone. |
| Q7 | Push without any health content and without a name: only "Time for your check-in". | **Built as copy.** `resources/en/notifications.json`. The reminder sender is not built yet. |
| Q8 | Safety events shown in aggregate by default. The flow per user code only when a specific case is checked, and every such opening is logged. | **Decided, not built** (admin console). |
| Q9 | (Answered by the brief.) | — |
| Q10 | The dates in 12.4 no longer apply; nothing blocks: build everything as settings with temporary values. Crisis numbers, the safety question and thresholds: temporarily as in Screen Copy v5.1 and the brief. Screen 18 stays "Home". `medNote` is in the card JSON. Go/no-go depends on the four numbers in 11.1; limits come later; a simple overview of the four numbers if not hard. | **Decided.** Safety values stay [PROVISIONAL] settings. Screen Copy v5.1 is still not in the repo, so its crisis numbers and the 6a wording cannot be copied yet. The four-number overview needs the analytics events endpoint first (not built). |
| Q11 | S1–S4, see README questions 1–4. | **Built.** `framing`, `herWords`, `roles` in `content/snapshot-rules.json`; `afterSafetyYes` in `content/safety-snapshot.json`. |

Copy corrections to Screen Copy v5.1 from the same message: `docs/copy-corrections.md`.

Ivana's answers of 28 Dec 2026 (day 1, the doctor warning on the result, 6a, the "Very low" streak) are in the README questions 3, 9, 23, 24 and 32. Screen Copy v5.1 has arrived, so the note under Q10 about missing crisis numbers and 6a wording no longer applies.

Items the brief already marks [OPEN] / [PROVISIONAL] and this plan only leaves room for: data region; prices in PHP/MYR; founders' offer; go/no-go criteria; refund and cancel wording; deletion period; all safety thresholds, texts and crisis numbers; the "≥ 2 points" review threshold; account screen name.

---

## 13. Sign-off needed (brief 10.4)

Architecture, security and health-data storage are signed off by an experienced developer; an independent developer reviews the code before the closed test. This draft is the starting point for that sign-off, not the sign-off itself.
