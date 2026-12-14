# LTW

Self-help app for perimenopause and menopause. Rules: `CLAUDE.md` and `LTW_Developer_Brief_v1_final.pdf` (the brief wins).

## Setup

Node LTS, then:

```
npm install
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

## Data model (plan section 4)

`apps/api/src/db/` (package `@ltw/api`) — two separate PostgreSQL databases, identity and vault, linked only by the pseudonymous `pid`. Plain SQL migrations, Kysely types, per-user envelope encryption for the vault. Details, what the database enforces, and what still waits on open questions: `docs/data-model.md`.

```
npm run db:migrate -- identity   # IDENTITY_DATABASE_URL
npm run db:migrate -- vault      # VAULT_DATABASE_URL
```

Tests run on PGlite (PostgreSQL in WebAssembly), so `npm test` needs no Docker or database server.

The technical plan's open questions (Q1–Q11) are in `docs/technical-plan.md`, section 12.
