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
| Snapshot safety thresholds (6a, doctor warning) | `content/safety-snapshot.json` | **[PROVISIONAL]** until the safety reviewer confirms. Changes need safety reviewer + Ivana. |
| User-facing text | `resources/en/snapshot.json` | Word for word from Screen Copy v5.1 with Ivana's corrections (`docs/copy-corrections.md`). |

The result carries `rulesVersion` and `safety.safetyRulesVersion`, so a stored snapshot records which rules produced it (brief 10.3).

Safety comes first: callers must act on `result.safety` before showing pattern, links or a step.

### Snapshot questions answered by Ivana (17 Dec 2026)

1. **Screen 13 tie without her topic.** The topic with more "Almost always" answers is framed; if still equal, the fixed order Sleep, Mood, Focus, Body. `framing` in `content/snapshot-rules.json`. `framedTopic.by` says which rule decided.
2. **Order of "her words".** At most three. Almost always first, then Often. On a tie her chosen topic first, then Sleep, Mood, Focus, Body, then statement order (s1, s2...). `herWords` in the rules.
3. **After "Yes" on 6a and "Close"** (temporary). The Snapshot ends on a calm screen with a Support link: no pattern, links, areas, step or offer. When she comes back she continues where she stopped, and 6a is asked again if its condition still holds. Built as the [PROVISIONAL] setting `afterSafetyYes.onClose` in `content/safety-snapshot.json` (`calm_end`, or `result_without_step` if the safety reviewer decides so); the server sends it with the 6a decision. **m3 and m4 both Almost always, 6a "No"** (Ivana, 28 Dec 2026): the Snapshot goes on to the result and the first step as usual, and the result also shows the warning from screen 12 (`safety.doctorWarning`). The same after "Prefer not to say", which also shows the Support link (brief 8.2).
4. **9a role ids:** `work`, `children`, `carer` (parent or relative), `home`, `none`. "none" excludes the others; the engine refuses unknown or combined ids. Stored with the Snapshot so they can feed the step engine later (not in v1). Labels from Screen Copy v5.1.

## API (plan section 6.1)

`apps/api/src/http/` — Fastify server. Start it with `npm start -w @ltw/api` (`PORT`, `HOST`, `RATE_LIMIT_PER_MINUTE`, `TRUST_PROXY=true` behind a proxy).

### `POST /v1/snapshot/score` — compute only, nothing stored

Body: `{ chosenTopic, answers: { s1: "never" | "sometimes" | "often" | "almostAlways" | "preferNotToSay", ... }, roles: [...] }`. Runs `scoreSnapshot` with the rules in `content/` and returns ids only, with `safety` first and `stored: false`.

- **Stores nothing.** Before screen 16 the server only computes (brief 9.4), so this route has no database access. The decision record goes back to the phone in `record` (plan Q2, Ivana 17 Dec 2026) and is stored only when she saves, see `POST /v1/snapshot`. It is sealed (AES-GCM): the phone carries it but cannot read or change it. `null` when accounts are off.
- Request bodies are never logged; request log lines carry method, route, status and time only (no IP). Error responses never echo submitted values.
- Topic scores are not returned (area words only).
- Rate limited per IP; `Cache-Control: no-store`.
- `safety.doctorWarning` only adds a warning on the result; pattern, links and step are not affected (question 3).
- `mostOften`: per area, the first of her words there, for "Most often, [her statement]" on screen 12.

### `POST /v1/snapshot/entry` and `POST /v1/snapshot/checks` — compute only, nothing stored

Screen-flow decisions the client needs before the Snapshot is complete. Same logging and storage rules as `/score`.

- `/entry` — body `{ age?, safetyItems? }`, returns `{ exit }` (exit type or `null`). Screens 2 and 3, brief 8.1. Values in `content/safety-entry.json` **[PROVISIONAL]**.
- `/checks` — body `{ chosenTopic, answers }` (answers so far), returns `safety.showSafetyQuestion` (6a, brief 8.2), `safety.onCloseAfterYes` (the [PROVISIONAL] calm-end setting, question 3 above) and `askQuietPlace` (screen 11, brief 4.5; the condition is `quietPlaceQuestion` in `content/snapshot-rules.json`). `null` means the answers so far do not decide it; the client never guesses.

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
- Not built yet: Google sign-in (needs an OAuth client; it must use the same consent-ticket route), country guess for crisis numbers, push permission after the reminder choice, screen 17 offer, screen 18 (a stand-in shows "signed in" with sign-out buttons).

### `POST /v1/snapshot` — the Snapshot is stored (screen 16; brief 9.4, plan Q2)

Code: `apps/api/src/snapshot/`. Needs both databases. The phone calls it right after the account is created, with a session, and sends the answers (screens 5-11) together with the sealed decision record.

- **Stored in the vault, in one transaction:** the `snapshot` row (all answers sealed with her data key) and a `decision_log` row of kind `snapshot` (vault migration 0003). What is stored is the result she saw, with the rule versions of that moment.
- **Day 1 is the day she saves her account** (screen 16; Ivana, 28 Dec 2026), in her time zone: the day the account is created, when she opens the link. An upload that arrives later (offline) does not move it. `snapshot.day1_local_date`; the day she completed the Snapshot stays in `completed_local_date`.
- **Nothing is lost if the connection drops.** The two databases cannot share a transaction, so the phone keeps the Snapshot (`ltw.savedSnapshot.v1`) until the server confirms it, and sends it again on the next start or when the connection returns. Then no copy of her answers stays on the phone. A repeat is recognised and changes nothing.
- **Never in the wrong account.** The Snapshot goes only to the account that used its screen-2 ticket (shared phones), and only while the health-data consent stands.
- One Snapshot per account (DM-6): an address that already has one keeps the first (`snapshot_exists`), and the new answers stay on the phone.
- Option ids for screens 9a (periods), 9b, 10 and 11: `content/snapshot-options.json`, read by both the screens and the server.
- Not stored: her answer to 6a. When 6a was asked, saving writes a `safety_event` that says only that (question 9).

## PWA (`apps/web`, plan section 3)

Preact + Vite, no UI kit. Screens 1–11, the result (12), the crisis screen, the exit screens and Support (15). Rules are not evaluated on the phone: entry exits, 6a, the quiet-place question and the result all come from the API. The one exception, decided by Ivana (plan Q3), is "Very low N days in a row" in a check-in saved offline: the phone runs the server's own function with values the server sent, so 6a is asked at once.

```
npm start -w @ltw/api          # API on :3000
npm run dev -w @ltw/web        # dev server, proxies /v1 to :3000
npm run build -w @ltw/web && npm run size -w @ltw/web   # production build + JS budget check
npm run preview -w @ltw/web    # serve the build (with the service worker)
```

- Answers stay on the phone (`localStorage`, key `ltw.snapshot.draft.v1`) until screen 16; refresh and Back keep them. Every exit clears them and records only `exit_shown {type}` (the analytics sender is a seam until the events endpoint exists).
- Service worker (`scripts/sw-template.js`): precaches the shell so the crisis screen and its built-in numbers open offline; **never caches `/v1/`**.
- Crisis numbers: `content/crisis-numbers.json` **[PROVISIONAL]** is the built-in fallback list. Helplines from Screen Copy v5.1, screen 15, and the emergency numbers from brief 8.2 (911 / 999). **The safety reviewer must confirm every number before real users see them.**
- Copy: `resources/en/app.json` is Screen Copy v5.1 with Ivana's corrections. Strings that v5.1 does not have are marked `[PLACEHOLDER]` (question 36).
- Design tokens in `src/styles/tokens.css` (placeholder values until Iva's design). rem units, tap targets ≥ 44 px, body text 16 px.
- CI builds the PWA and fails if the JS is over 190 KB gzipped (brief limit 200 KB). Today: about 25 KB.

### Open questions from the PWA screens (not decided here; raise in the shared channel)

5. **Several items ticked on screen 3.** Brief 8.1 gives one exit per item but no order. `exitOrder` in `content/safety-entry.json` follows the order of the 8.1 table. **Open** (safety reviewer, Ivana).
6. **Where "Close" on the crisis screen leads.** Answered by Ivana (17 Dec 2026), temporary: the calm end, see Snapshot question 3.
7. **Age on screen 2.** Brief 8.1 gives the bands (under 18, outside 38–55) but not how she enters her age. Answered by Screen Copy v5.1: a field with − / +. From an empty field the buttons start at 38. Under 18 and outside 38-55 are two different exits (`under_18`, `age`).
8. **Offline mid-Snapshot.** Exits, 6a and the quiet-place question are decided on the server, so offline she sees "can't connect, try again" and stays on the screen. Brief 10.1 asks for offline only for the check-in and the crisis numbers. **Open** whether that is acceptable (Ivana).
9. **Her answer to 6a, and safety events before an account.** Answered by Ivana (28 Dec 2026), **[PROVISIONAL]** until counsel and the safety reviewer confirm. The answer is stored nowhere and never sent to the server. Recorded in the vault: 6a asked, 6a answered (not what; needed to ask once per streak), crisis screen opened. "Yes" before the account exists is only counted, with no link to her: the app raises the anonymous event `safety_route {screen: "crisis"}`, but **nothing counts it yet**, because the events endpoint (brief 11.1) is not built. While she is still in the Snapshot, "No" or "Prefer not to say" stays on her phone with the other answers (the result needs it for the Support link) and is dropped when she saves.
10. **9a periods options and roles.** Answered by Screen Copy v5.1.

### Open questions from accounts and sign-in (not decided here; raise in the shared channel)

11. **Is the reminder choice required on screen 16?** Brief 9.4: "reminder Morning · Evening · No thanks, nothing pre-selected". Not said whether she can save without choosing. Now she must pick one (No thanks is a choice). **Open** (Ivana).
12. **Default times for Morning and Evening.** Not in the brief; the exact time is set in settings (9.5). Stored as "slot, no exact time yet" (migration 0002). **Open** (Ivana).
13. **Sign-in link opened in another browser.** Screen 16 keeps the registration on the phone until she opens the link. If the email app opens the link in a different browser, there is nothing to attach, so she is told to start at screen 2. Copy says "open it on this phone". **Open** whether that is acceptable, or the server should hold the pending registration (Ivana).
14. **Lifetimes.** Sign-in link 15 min, consent ticket 24 h, access 15 min, session 30 days sliding. Not in the brief (only the reminder link's 36 h is). **Open** for the security review.
15. **Sign out on a shared phone.** Solved by the upload: the answers leave the phone as soon as the account has them. Signing out tries once more to send a Snapshot still waiting; if that fails, it stays on the phone until the same account signs in again.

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

## Daily check-in (screens 19, 20, 21; brief 6.1, 6.2, 6.4, 8.3, 8.4)

| What | Where |
|---|---|
| Rules (questions, option ids, card-question timing, pattern and offer cap) | `content/checkin-rules.json` |
| Reason -> card matrix (brief 5.6, also read by the step engine) | `content/reason-matrix.json` |
| Safety thresholds while she uses the app **[PROVISIONAL]** | `content/safety-checkin.json` (changes need the safety reviewer and Ivana) |
| Engine (pure): form, answer check, card question, safety, patterns | `packages/engine/src/checkin/` |
| API and storage (vault, sealed answers) | `apps/api/src/checkin/service.ts`, `apps/api/src/http/checkin.ts` |
| PWA screens and offline outbox | `apps/web/src/screens/checkin.tsx`, `apps/web/src/outbox.ts` |
| Copy | `resources/en/checkin.json` (Screen Copy v5.1; `[PLACEHOLDER]` where v5.1 has no text) |

| Route | What it does |
| --- | --- |
| `GET /v1/checkin/today?timeZone=…` | Today's questions (ids) and, if she already checked in today, her answers to edit. `409 no_step` until she has a saved Snapshot and a step. |
| `PUT /v1/checkin/{localDate}` | Saves or edits (one per local date, CLAUDE.md rule 12). Returns safety first, then pattern and offer. |
| `POST /v1/checkin/{localDate}/safety-question` | `{crisisShown}`: she answered 6a (brief 8.3). The answer is not sent; the phone opens the crisis screen itself, at once. |
| `GET /v1/warnings`, `POST /v1/warnings/{id}/close` | Warnings stay in the account until she closes them (8.3). |
| `POST /v1/unusual` | Screen 21 (8.4). Stores a `safety_event` only. |

- Day 1, the topic and the card come from the vault rows written on screen 16 (see "First step" below). To try a later day without waiting: `npm run dev:seed-step -w @ltw/api -- --email you@example.com --topic sleep` (local only; replaces the step with a test one).
- The card title, the card question and its answer texts come from `content/cards.json` with the form. Her answer is stored by position (`easier`, `same`, `harder` = better, same, worse), so card texts can change without touching stored answers.
- Answers are sealed in the vault with her data key; only date, day number, topic, step and ids are in clear. Every warning, 6a question and screen-21 report is a `safety_event`; her answer to 6a is not stored (question 9). Every rule message (safety, pattern, offer) writes a `decision_log` row with what was counted and the content versions.
- Membership offer after a pattern: free users only, at most 2 in any 7 days (counts every `offer_event`). The offer screen (17) is not built, so screen 20 shows only the offer line.
- Time zone (plan Q6, Ivana 17 Dec 2026): her days count in the zone where she did the Snapshot (`dayTimeZone` in `content/checkin-rules.json`; `phone` switches to the phone's zone). Each check-in also stores the zone the phone reported (`checkin.reported_time_zone`, vault migration 0002), so that switch stays possible. `GET /v1/checkin/today` returns `dayTimeZone`, and an offline check-in is dated in it.
- Offline: the check-in opens from the last form kept on the phone, is saved in `ltw.checkinOutbox.v1`, and is sent on the `online` event or the next app start. A resend edits the same day (acceptance 12.1 #6). Background Sync in the service worker is not used yet.
- Vault connection: `VAULT_DATABASE_URL` in `.env` (and `VAULT_LOCAL_MASTER_KEY`, or the fixed development key). Production does not start with a vault until the key service is chosen (plan 7).
- Not built yet: new step for a member after a pattern (the engine can score it, see step question K3), "other topic 3+ times" (weekly review), the review-based warnings, the reminder sender and the 36-hour reminder link.

### Open questions from the check-in (not decided here; raise in the shared channel)

19. **"Did you get to try [step] yesterday?" on the day the step starts.** On day 1 (or the day a new step starts) she has not had the step yet. The brief lists the question as always required. Now it is always asked. Screen Copy v5.1 has a "Your first check-in (day 1)", with the same question. Either there is no check-in on day 1, or day 1 needs a check-in without this question. **Open** (Ivana).
20. **Card question after a missed day.** Brief 6.2 says both "day3 = the second check-in after that day" and (12.3) that the day-3 question must arrive on day 3. Now: the target is the step's start date + 1 (next) or + 2 (day3), asked at the first check-in on or after it, at most 2 days late. **Open** (Ivana).
21. **Which cards are "evening and night cards"** ("last night" in question 2). The card JSON has no such field. `triedLastNightCards.cardIds` in `content/checkin-rules.json` is empty. **Open** (Ivana).
22. **Is "What got in the way?" required after No?** Not marked; now optional. **Open** (Ivana).
23. **"Very low 3 days in a row": check-ins or calendar days?** Answered by Ivana (28 Dec 2026), **[PROVISIONAL]**: check-ins. The last three are all Very low and all in the last 7 days, today included; a skipped day does not break the streak (`length`, `withinDays`).
24. **6a again every time the streak holds?** Answered by Ivana (28 Dec 2026), **[PROVISIONAL]**: once per streak, and again after 7 days if it goes on (`safetyQuestionRepeatDays`). Any better answer starts a new streak, which can ask again. Our reading: a 6a she closed without answering does not count as asked, so it comes back at her next check-in in the streak.
25. **Pattern details.** "[n] of your last [m] nights": m is now the number of her check-ins in the 7 days. Two reasons at once: higher count first, then matrix order. The pattern shows only on a check-in that reports that reason that day (otherwise it would show, with an offer, every day for a week). **Open** (Ivana).
26. **"Nothing clear" (Mood)** counts as a reason now; only "Not sure" is excluded in the brief. **Open** (Ivana).
27. **Late offline check-ins and editing past days.** Now any date from day 1 to today is accepted (a check-in made offline can arrive days later). The brief only says the same day edits. **Open** (Ivana).
28. **Safety route for a check-in made offline** (plan Q3). Answered by Ivana (17 Dec 2026): the phone checks "Very low" N days in a row itself and asks 6a at once, also offline. Built: the rule values and her last day ratings come with `GET /v1/checkin/today`; an offline 6a answer is sent right after its check-in syncs, so 6a is not asked twice.
29. **After "Yes" on 6a in the check-in** the crisis screen opens and nothing else from that check-in follows (pattern, offer). **Open** (safety reviewer, Ivana).
30. **Card JSON and Recommendation Library v7.** Received 28 Dec 2026: `content/cards.json`, see "First step".
31. **Copy:** answered by Screen Copy v5.1, except the strings in question 36.

### Open question from saving the Snapshot

32. **Saving days after completing.** Answered by Ivana (28 Dec 2026): day 1 is the day she saves her account, so nothing is missed. Our reading: that is the day she opens the sign-in link, because the account does not exist before.

### Open questions from Screen Copy v5.1 (for Ivana)

33. **"Her words" on screen 12.** v5.1 turns her statements into "You're exhausted, but can't switch off at night…", but gives that wording only for s1 and s2. Now the statements show as she read them. The other 14 are needed.
34. **"You've felt very low three days in a row."** With question 23 the three check-ins may not be three days in a row. The text is as in v5.1.
35. **Our approach: the 13 links.** v5.1 says "as in v5", which is not in the repo. Paragraph 1 refers to "the guidance and research listed on this page", so the links are needed before launch.
36. **Strings with no text in v5.1**, marked `[PLACEHOLDER]`: sign-in and "check your email" screens, push and reminder settings, the calm end after 6a "Yes", the "Prefer not to say" link to Support, errors on screen 16, saved offline, and the pattern sentences except "you woke up hot" and "work set it off".
37. **Screen 20 after day 7.** "On day 7 we'll see together if it's helping" shows after every check-in, also after day 7 and to free users.

## First step (screens 12, 13, 14; brief 5)

| What | Where |
|---|---|
| The 31 cards, exactly Ivana's JSON file | `content/cards.json` |
| Points, screen-10 removals, lighter-version rule, treatment-note triggers | `content/step-rules.json` |
| Reason -> card matrix, fallback cards | `content/reason-matrix.json`, `content/step-fallback.json` |
| Engine (pure): `selectStep`, `cardView`, checks between the files | `packages/engine/src/step/` |
| Picking with the result, storing on saving | `apps/api/src/step/service.ts`, `apps/api/src/snapshot/service.ts` |
| Card, "Not for me right now", "Change what matters first" | `apps/web/src/screens/step.tsx`, copy in `resources/en/step.json` |

- **Replacing the card text:** overwrite `content/cards.json` with Ivana's new file and run `npm test`. The server refuses to start if the file is broken (missing field, unknown statement, a card the matrix needs is gone). The version is made from the file's content, so every change gets a new one.
- `POST /v1/snapshot/score` takes an optional `step` part (9b, 10, 11 and the cards she turned down) and returns the card. Nothing is stored; the decision travels in the sealed record. Without `step` (after 6a "Yes") there is no step.
- `POST /v1/snapshot` stores the step she saw: `step` (starts on day 1), a `decision_log` row of kind `first_step` (points of every candidate, which filter removed what, what decided a tie, content version), and `card_rejection`. `withoutStep: true` stores none.
- `selectStep` also takes a diary reason, families without change and the current step (one routine for every step, brief 5), but only the first step is wired up. New steps for members and steps after a review are not built.
- Not built on screen 12: the "Plan" lines (Tonight/Today, Each day, Day 7), because they need question 21. Screen 13 shows the topics without the subtitles from screen 4.

### Open questions from the step engine (for Ivana)

- **K1. The fallback card can be one she already turned down.** Example: topic Body, "Moved more" and "Breathing" did not help. After she turns down two cards she gets C17 (Three gentle stretches), which screen 10 removed. Built word for word from brief 5.4. **Open.**
- **K2. Treatment note.** Brief 5.5: on the card, only for the 10 `medNote` cards. Screen Copy v5.1: on the result whenever she ticked a treatment. Built as the brief says. **Open.**
- **K3. Step from the diary.** Brief 5.3 scores the matrix place together with other points, so the first card in the matrix does not always win; brief 6.4 and the Library say "the first card in the matrix". The Library and Screen Copy also say 3 of 4 days, the brief 3 times in 7 days (built). Needed before new steps for members. **Open.**
- **K4. C17 never wins as a first step in Body** unless C07 is removed: C07 answers the same statement, has the same effort and minutes, and comes earlier in the library. **Open** whether that is intended.
- **K5. Lighter version.** Only the steps have a lighter text. "When" stays and can contradict it (C01: "30 minutes before bed" next to "Ten minutes before bed"). Extra blocks are hidden in the lighter version. **Open.**
- **K6. "Chosen for you because…"** has no text for each reason. Placeholders in `resources/en/step.json` (`reason.*`, also the labels `when` and `need`). **Open.**
- **K7. "Good to know": safety or practical.** The Library keeps safety notes visible and puts practical ones behind a tap; the JSON does not say which is which. All are visible now. **Open.**
- **K8. Reasons on screen 14** are not used or stored: no source says what they change. **Open.**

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
- Before screen 16 nothing is stored (brief 9.4). The account routes use the identity database; saving the Snapshot and the check-in use the vault.

CI also runs a separate job that starts this same `docker-compose.yml` and applies the migrations to real PostgreSQL, so a migration that only works in PGlite is caught.

The technical plan's open questions (Q1–Q11) are in `docs/technical-plan.md`, section 12, with Ivana's answers of 17 Dec 2026 in 12.1. Her copy corrections to Screen Copy v5.1: `docs/copy-corrections.md`.
