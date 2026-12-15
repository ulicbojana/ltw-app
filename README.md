# LTW

Self-help app for perimenopause and menopause. Rules: `CLAUDE.md` and `LTW_Developer_Brief_v1_final.pdf` (the brief wins).

## Setup

Node LTS, then:

```
npm ci          # installs exactly what package-lock.json says (use this, not npm install)
npm run check   # typecheck + tests
npm test        # tests only
```

CI (`.github/workflows/ci.yml`) runs `npm ci` and `npm run check` on every pull request and every push to `main`.

## Snapshot scoring (brief 4.2–4.4, safety flags from 8.2)

`packages/engine/src/snapshot/` (package `@ltw/engine`) — a pure, deterministic function, meant to run on the server:

```ts
scoreSnapshot(input, rules, safetyRules) // → SnapshotResult
```

It returns ids only (pattern, links, area words); the text comes from resource files.

| What | Where | Notes |
|---|---|---|
| Statements, points, area-word bands, pattern rules, link rules, max links | `content/snapshot-rules.json` | Data, versioned (`version`). Validated on load by `parseSnapshotRules`. |
| Snapshot safety thresholds (6a, stop personalisation) | `content/safety-snapshot.json` | **[PROVISIONAL]** until the safety reviewer confirms. Changes need safety reviewer + Ivana. |
| User-facing text | `resources/en/snapshot.json` | **Placeholder** taken from the brief; must be replaced word for word from Screen Copy v5.1 + Corrections v7 (or v5.2). |

The result carries `rulesVersion` and `safety.safetyRulesVersion`, so a stored snapshot records which rules produced it (brief 10.3).

Safety comes first: callers must act on `result.safety` before showing pattern, links or a step.

### Open questions (not decided here; see brief 1 — raise in the shared channel)

Checked against the brief on 14 Dec 2026: none of the four is answered there.

1. **Screen 13 tie without her topic.** Brief 4.4 (end): "On screen 13 the topic with the highest score is framed … on a tie, her own topic is framed." That does not cover a tie between two other topics (e.g. she chose Sleep, Mood = Body = 8). The scorer returns `{ status: 'unresolved_tie', topics }` instead of choosing. **Open.**
2. **Order of "her words".** Brief 4.2 (under the statement table): "Her words: on the result, the statements she answered Often or Almost always." No order is given. Current order: her chosen topic first, then Sleep, Mood, Focus, Body (the order she saw them), statements in s1..s4 order. **Open.**
3. **Pattern and links when personalisation stops** (m3 and m4 both Almost always). Brief 8.2: "Personalisation stops: no step in that session." It says nothing about the pattern name and links. The scorer still computes them and sets `safety.personalisationStopped`. **Open.**
4. **Role ids for screen 9a.** Brief 4.1 lists 9a only as "Periods and roles"; 4.4 link rule 3 names only "None of these". No role values are listed (they may be in Screen Copy, which is not in this repo). The "None of these" id is set in the rules (`roles.noneId`, currently `"none"`). **Open.**

## API (plan section 6.1)

`apps/api/src/http/` — Fastify server. Start it with `npm start -w @ltw/api` (`PORT`, `HOST`, `RATE_LIMIT_PER_MINUTE`, `TRUST_PROXY=true` behind a proxy).

### `POST /v1/snapshot/score` — compute only, nothing stored

Body: `{ chosenTopic, answers: { s1: "never" | "sometimes" | "often" | "almostAlways" | "preferNotToSay", ... }, roles: [...] }`. Runs `scoreSnapshot` with the rules in `content/` and returns ids only, with `safety` first and `stored: false`.

- **Stores nothing and writes no decision log.** Before screen 16 the server only computes (brief 9.4). Whether a decision log is written before an account exists is open question **Q2** (`docs/technical-plan.md`, section 12); until it is decided this route has no database access.
- Request bodies are never logged; request log lines carry method, route, status and time only (no IP). Error responses never echo submitted values.
- Topic scores are not returned (area words only).
- Rate limited per IP; `Cache-Control: no-store`.
- When `safety.personalisationStopped` is true, pattern and links are still returned as the engine computes them (open question 3 above).

### `POST /v1/snapshot/entry` and `POST /v1/snapshot/checks` — compute only, nothing stored

Screen-flow decisions the client needs before the Snapshot is complete. Same logging and storage rules as `/score`.

- `/entry` — body `{ age?, safetyItems? }`, returns `{ exit }` (exit type or `null`). Screens 2 and 3, brief 8.1. Values in `content/safety-entry.json` **[PROVISIONAL]**.
- `/checks` — body `{ chosenTopic, answers }` (answers so far), returns `safety.showSafetyQuestion` (6a, brief 8.2) and `askQuietPlace` (screen 11, brief 4.5; the condition is `quietPlaceQuestion` in `content/snapshot-rules.json`). `null` means the answers so far do not decide it; the client never guesses.

### Accounts and sign-in (screen 16; brief 9.4, 10.2)

Code: `apps/api/src/auth/` and `apps/api/src/http/auth.ts`. Registered only when `IDENTITY_DATABASE_URL` is set (run `npm run db:up` and `npm run db:migrate:all` first); without it the API starts with the Snapshot routes only.

| Route | What it does |
| --- | --- |
| `POST /v1/consent/ticket` | Screen 2. Age check (same rules as `/entry`) and, if she may continue, a **signed** consent ticket with the health-data text version. **Stores nothing**: the ticket is written only when the account is created, so an exit on screen 2 or 3 leaves no trace (rule 9). |
| `POST /v1/auth/email-link` | Sends a sign-in link. Always `202` with the same body (never reveals whether an account exists). Limits: per IP, and per email address per hour. |
| `POST /v1/auth/email-link/verify` | Opens the link (single use, 15 min). Existing account: signs in. No account + screen-16 `registration` with a valid ticket: creates the account (user, screen-2 consent with the time she ticked it, terms consent, marketing only if ticked, reminder choice) in one transaction, then signs in. No account and no registration: `no_account`, and the PWA starts at screen 2. |
| `POST /v1/auth/refresh` | New access token from the httpOnly refresh cookie (rotated on every use). |
| `POST /v1/auth/sign-out`, `POST /v1/auth/sign-out-all` | This device / all devices (brief 10.2). Takes effect at once. |
| `GET /v1/me` | Sign-in method, plan, time zone. No email, no answers. |

- **No email is sent yet.** The email provider is not chosen (plan 8). The dev mailer prints the link in the API terminal; open it in the browser. Production refuses to start until a provider is wired in.
- Sessions: a short access token (15 min, kept in memory on the phone) plus a refresh token in an httpOnly, `SameSite=Strict` cookie limited to `/v1/auth` (30 days, sliding). Every authenticated call checks the session row, so sign-out works immediately.
- Email is stored sealed (AES-GCM, identity-side key) plus an HMAC for lookup; never in clear, never in logs. Keys: `AUTH_EMAIL_ENC_KEY`, `AUTH_EMAIL_HMAC_KEY`, `AUTH_TOKEN_KEY` (see `.env.example`); local development falls back to fixed dev keys with a warning, production refuses to start without them.
- Accepted consent text versions: `content/consent-versions.json` (placeholder versions; a test checks they match the resource files).
- **Snapshot answers are not uploaded to the account yet** (waits on Q2 and DM-1). After the account is created the PWA keeps them on the phone under `ltw.savedSnapshot.v1`.
- Not built yet: Google sign-in (needs an OAuth client; it must use the same consent-ticket route), country guess for crisis numbers, push permission after the reminder choice, screen 17 offer, screen 18 (a stand-in shows "signed in" with sign-out buttons).

## PWA (`apps/web`, plan section 3)

Preact + Vite, no UI kit. Screens 1–11, the result (12), the crisis screen, the exit screens and Support (15). Rules are never evaluated on the phone: entry exits, 6a, the quiet-place question and the result all come from the API.

```
npm start -w @ltw/api          # API on :3000
npm run dev -w @ltw/web        # dev server, proxies /v1 to :3000
npm run build -w @ltw/web && npm run size -w @ltw/web   # production build + JS budget check
npm run preview -w @ltw/web    # serve the build (with the service worker)
```

- Answers stay on the phone (`localStorage`, key `ltw.snapshot.draft.v1`) until screen 16; refresh and Back keep them. Every exit clears them and records only `exit_shown {type}` (the analytics sender is a seam until the events endpoint exists).
- Service worker (`scripts/sw-template.js`): precaches the shell so the crisis screen and its built-in numbers open offline; **never caches `/v1/`**.
- Crisis numbers: `content/crisis-numbers.json` **[PROVISIONAL]** is the built-in fallback list. Only the emergency numbers from brief 8.2 (911 / 999) are in it; helplines are empty until the safety reviewer sends them.
- Copy: `resources/en/app.json` is a **placeholder**. Strings listed in `_fromBrief` are quoted from the brief; the rest (marked `[PLACEHOLDER]` where it is safety text or has invented ids) must be replaced from Screen Copy.
- Design tokens in `src/styles/tokens.css` (placeholder values until Iva's design). rem units, tap targets ≥ 44 px, body text 16 px.
- CI builds the PWA and fails if the JS is over 190 KB gzipped (brief limit 200 KB). Today: about 16 KB.

### Open questions from the PWA screens (not decided here; raise in the shared channel)

5. **Several items ticked on screen 3.** Brief 8.1 gives one exit per item but no order. `exitOrder` in `content/safety-entry.json` follows the order of the 8.1 table. **Open** (safety reviewer, Ivana).
6. **Where "Close" on the crisis screen leads.** Brief 8.2 only names the "Close" button. Now it continues the Snapshot with personalisation stopped for the session. **Open** (safety reviewer, Ivana).
7. **Age on screen 2.** Brief 8.1 gives the bands (under 18, outside 38–55) but not how she enters her age. Now a number in years. **Open** (Screen Copy).
8. **Offline mid-Snapshot.** Exits, 6a and the quiet-place question are decided on the server, so offline she sees "can't connect, try again" and stays on the screen. Brief 10.1 asks for offline only for the check-in and the crisis numbers. **Open** whether that is acceptable (Ivana).
9. **safety_event before an account.** Brief 8.5 stores every safety event; 9.4 stores nothing before screen 16. The 6a route currently stores nothing. Same family as Q2. **Open** (Ivana, counsel).
10. **9a periods options and roles.** Not in the brief; ids and labels are placeholders (see also question 4). **Open** (Screen Copy).

### Open questions from accounts and sign-in (not decided here; raise in the shared channel)

11. **Is the reminder choice required on screen 16?** Brief 9.4: "reminder Morning · Evening · No thanks, nothing pre-selected". Not said whether she can save without choosing. Now she must pick one (No thanks is a choice). **Open** (Ivana).
12. **Default times for Morning and Evening.** Not in the brief; the exact time is set in settings (9.5). Stored as "slot, no exact time yet" (migration 0002). **Open** (Ivana).
13. **Sign-in link opened in another browser.** Screen 16 keeps the registration on the phone until she opens the link. If the email app opens the link in a different browser, there is nothing to attach, so she is told to start at screen 2. Copy says "open it on this phone". **Open** whether that is acceptable, or the server should hold the pending registration (Ivana).
14. **Lifetimes.** Sign-in link 15 min, consent ticket 24 h, access 15 min, session 30 days sliding. Not in the brief (only the reminder link's 36 h is). **Open** for the security review.
15. **Sign out on a shared phone.** Signing out keeps the saved Snapshot answers on the phone until they can be uploaded (Q2, DM-1). **Open** (Ivana, counsel).

## Reminders and push permission (brief 6.3, 9.5)

After the account is created on screen 16 (not screens 17 or 18: in the brief those are Membership and Account).

| What | Where |
|---|---|
| Reminder settings: Morning · Evening · No thanks, exact time, push or email | `GET` / `PUT /v1/me/reminder` (`apps/api/src/http/reminders.ts`, table `reminder`) |
| This browser's push subscription | `POST /v1/push/subscription`, `POST /v1/push/unsubscribe` (table `push_subscription`, at most 10 per account) |
| VAPID public key for the browser | `GET /v1/push/key` (`null` when push is not configured) |
| Push question after saving, settings screen | `apps/web/src/screens/reminders.tsx`, `apps/web/src/push.ts` |
| Showing a reminder and opening it | `apps/web/scripts/sw-template.js` (`push`, `notificationclick`) |

- Push permission is asked only after she picked Morning or Evening, on a screen of its own, and the browser prompt opens only when she taps the button (brief 6.3: never on first load). No question for "No thanks", for a plain sign-in, on a phone without push (iPhone not on the home screen), or when notifications are blocked.
- "Not now" or a "no" in the browser prompt: reminders go by email (brief 6.3). The channel stays her choice in settings; the scheduler will send push only when the channel is push and a subscription exists.
- Signing out on a phone also ends that phone's subscription (shared phones).
- A tap on a reminder opens only pages on our own site. The text is generic copy from resources, never her topic or step (plan 6.4).
- Keys: `VAPID_PRIVATE_KEY` in `.env` (see `.env.example`). Left empty, local development uses a fixed development key; production does not start without one.
- `npm run dev -w @ltw/web` has no service worker, so push shows as unavailable there. To try push locally: `npm run build -w @ltw/web` and `npm run preview -w @ltw/web` (Chrome, http://localhost:4173).
- **Not built yet:** the scheduler that sends reminders, the email fallback, and the signed 36-hour check-in link. They need the check-in (screen 19) first.

### Open questions from reminders (not decided here; raise in the shared channel)

16. **Push question and offer 1.** Brief 9.2 puts offer 1 (screen 17) "after saving the Snapshot", and 6.3 asks for push permission after she picks a time. The order of the two is not given. Now: the push question comes first, then the account; offer 1 is not built. **Open** (Ivana).
17. **Copy for the push question and settings.** Not in the brief; all strings are `[PLACEHOLDER]` in `resources/en/app.json` (`push.*`, `reminders.*`). **Open** (Screen Copy).
18. **Exact time and the slot.** Settings let her set any time, also 21:00 with "Morning" chosen. The brief does not say whether the exact time must fall inside the slot. **Open** (Ivana). Default times for Morning and Evening are still question 12; the scheduler needs them.

## Data model (plan section 4)

`apps/api/src/db/` (package `@ltw/api`) — two separate PostgreSQL databases, identity and vault, linked only by the pseudonymous `pid`. Plain SQL migrations, Kysely types, per-user envelope encryption for the vault. Details, what the database enforces, and what still waits on open questions: `docs/data-model.md`.

```
npm run db:migrate -- identity   # IDENTITY_DATABASE_URL
npm run db:migrate -- vault      # VAULT_DATABASE_URL
npm run db:migrate:all           # both, identity first
```

Tests run on PGlite (PostgreSQL in WebAssembly), so `npm test` and CI's main job need no Docker or database server.

### Local PostgreSQL with Docker

For running the API against a real database on your computer (plan section 7: `dev` = local Docker Compose). Needs Docker Desktop running.

```
copy .env.example .env      # Windows (macOS/Linux: cp .env.example .env)
npm run db:up               # start Postgres and wait until it is ready
npm run db:migrate:all      # create the tables in both databases
npm run dev -w @ltw/api     # API on http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run db:up` | Starts the container (`docker-compose.yml`) and waits for it. Data is kept between restarts. |
| `npm run db:down` | Stops the container. Data is kept. |
| `npm run db:reset` | Deletes all local data and starts empty. Run `db:migrate:all` again afterwards. |

- One local server (PostgreSQL 19, the same major version PGlite runs in the tests) with two databases, `ltw_identity` and `ltw_vault`. Each has its own user, and neither user can connect to the other database (`infra/local/postgres/init/`). Production uses two managed instances instead (plan 4.1).
- The port is bound to `127.0.0.1` only. If 5432 is already taken (for example by a Postgres installed on Windows), set `LTW_PG_PORT` in `.env` and change the port in both URLs.
- `.env` is read by `db:migrate`, `start` and `dev` in `apps/api`. Variables already set in your shell win over `.env`.
- The passwords in `docker-compose.yml`, the init script and `.env.example` are for this local container only.
- The init script runs only on the first start with an empty volume. If you change it, run `npm run db:reset`.
- The API routes do not use the database yet: before screen 16 nothing is stored (brief 9.4, open question Q2). The database is ready for the account and check-in routes.

CI also runs a separate job that starts this same `docker-compose.yml` and applies the migrations to real PostgreSQL, so a migration that only works in PGlite is caught.

The technical plan's open questions (Q1–Q11) are in `docs/technical-plan.md`, section 12.
