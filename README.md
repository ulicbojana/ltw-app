# LTW

Self-help app for perimenopause and menopause. Rules: `CLAUDE.md` and `LTW_Developer_Brief_v1_final.pdf` (the brief wins).

## Setup

Node LTS, then:

```
npm install
npm run check   # typecheck + tests
npm test        # tests only
```

## Snapshot scoring (brief 4.2–4.4, safety flags from 8.2)

`src/snapshot/` — a pure, deterministic function, meant to run on the server:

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

1. **Screen 13 tie without her topic.** "On a tie, her own topic is framed" does not cover a tie between two other topics (e.g. she chose Sleep, Mood = Body = 8). The scorer returns `{ status: 'unresolved_tie', topics }` instead of choosing.
2. **Order of "her words".** The brief does not say. Current order: her chosen topic first, then Sleep, Mood, Focus, Body (the order she saw them), statements in s1..s4 order.
3. **Pattern and links when personalisation stops** (m3 and m4 both Almost always). 8.2 says no step that session; it does not say whether the pattern name and links still show. The scorer still computes them and sets `safety.personalisationStopped`.
4. **Role ids for screen 9a.** The brief lists no role values. The "None of these" id is set in the rules (`roles.noneId`, currently `"none"`).
