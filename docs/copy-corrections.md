# Copy corrections from Ivana (17 Dec 2026)

Ivana sent these corrections against **Screen Copy v5.1**, to apply until v5.2 replaces it. This repo does not have Screen Copy v5.1 yet: most strings in `resources/en/` are still placeholders. So only the corrections that give the full new text, and that have a place in this build, are applied now. The rest wait until v5.1 (or v5.2) is in the repo, or until their screen is built.

Status: **applied** = in the resource or content file and covered by `apps/web/test/corrections.test.ts`; **already so** = the build already says this; **waits** = see the note.

| # | Screen | Correction | Status | Where |
|---|---|---|---|---|
| 1 | 23, Harder | "This week was harder. Let's set this step aside and try something else. If things keep getting harder, please talk to your doctor." (replaces "…Let's stop this step. …") | applied (screen 23 not built yet) | `resources/en/review.json` `outcomes.harder` |
| 2 | 23, No change | "You gave it a real try, and it didn't change much. That's useful to know. Let's try something different." | applied (screen 23 not built yet) | `resources/en/review.json` `outcomes.no_change` |
| 3 | 12, no card fits | Not sleep advice for everyone: the lighter version of an easy step from her topic (Sleep C06 Breathe slowly · Mood N1 Come back to the moment · Focus N5 Planned short breaks · Body C17 Three gentle stretches), with "This is a gentle place to start. We'll suggest more as your diary grows." above it. Same as brief 5.4. | applied as data (the step engine is not built yet) | `content/step-fallback.json`, `resources/en/step.json` |
| 4 | 20, message to a free user | At most 2 times in any 7 days, however many patterns (instead of "once a week"). | already so | `content/checkin-rules.json` `membershipMessage` |
| 5 | 23 | The row "Two approaches, no change" stays; its threshold is a provisional value. | waits: screen 23 and the review rules are not built. When they are, the threshold goes in a content file as [PROVISIONAL]. | — |
| 6 | 26 | The sentence about sources stays. | waits: screen 26 copy is not in the repo. Nothing to change. | — |
| 7 | 16, new | "Want a gentle reminder to check in? Morning · Evening · No thanks", nothing pre-selected. Exact time in settings; email if push does not work. | applied (screen 16, settings and the email fallback choice were already built) | `resources/en/app.json` `save.reminderLegend`, `save.reminder` |
| 8 | 3 | "I've had breast, ovarian or uterus cancer" → "I've had cancer of the breast, ovary or uterus". | waits for v5.1. The placeholder item here is "I have or have had cancer (including cancer of the breast, ovary or uterus)", which also covers cancer now (brief 8.1: "Cancer, now or before"). Replacing it with the corrected line alone would drop "now", so the whole screen-3 list must come from v5.1 together with this correction. Safety copy: needs the safety reviewer and Ivana. | `resources/en/app.json` `safetyCheck.items.cancer` |
| 9 | 12 | Pattern names are final, including "Running on empty" (v5.1 says "Low on everything (open: Iva to decide)"). | already so | `resources/en/snapshot.json` `patterns` |
| 10 | several | All places marked "Proposed change" are accepted: m1 and f4 end with "…more than I used to"; the crisis screen keeps "If you're in danger right now, call [911/999]."; "Early signs" shows after the first week; a free user sees the first two lines of the notes for her doctor. | m1, f4 and the crisis line: already so. "Early signs" (screen 18 progress words) and the doctor notes (day 7, screen 24): wait, those screens are not built; both match brief 7.2, 7.3 and 7.5. | `resources/en/snapshot.json`, `resources/en/app.json` `crisis.danger` |

Also from the same message (plan Q7): the reminder notification says only "Time for your check-in", with no health content and no name: `resources/en/notifications.json`.
