# LTW — project rules (summary)

Source of truth: `LTW_Developer_Brief_v1_final.pdf` (v1 unified, by @Rastko). This file summarises the rules that apply to the whole project. If anything here conflicts with the brief, **the brief wins**. If a case is not covered, or two sources conflict, stop and report it to the user. Do not choose an answer yourself.

## What the product is

- Self-help app for perimenopause and menopause, women aged 38–55. No medical advice, no diagnosis, no medicine advice.
- Flow: Snapshot (about 2.5 min) → one small step (a card) → daily check-in (about 30 s) → next step picked by fixed rules from her diary.
- No AI writes replies, no person reads answers, no watch or health-app data.
- v1: PWA plus Android via Trusted Web Activity on Google Play. English only, copy in resource files. Launch in Manila, then Kuala Lumpur.

## Rules that hold everywhere

1. **Day numbers count from 1.** Day 1 is the day she saves her account on screen 16 (Ivana, 28 Dec 2026; this replaces "the day she completes the Snapshot" in the brief). The prototype counted from 0; that caused bugs. Never use 0-based day indexes.
2. **All user-facing text lives in resource files, never in code.** Screen copy, card text, pattern names, messages, crisis text. Copy is word for word from Screen Copy v5.1 + Corrections v7 (until v5.2 replaces both). Do not rewrite copy; flag problems instead.
3. **Thresholds, the reason→card matrix, cards, pattern rules and [PROVISIONAL] values are data, not code.** They are versioned and editable without a release. Never hard-code a number that the brief marks as data. Engine logic reads them.
4. **[PROVISIONAL]** = a value someone else confirms (safety reviewer, counsel). Build it as a setting that can change without a new release. **[OPEN]** = not decided; leave a clean place for it, do not invent a value.
5. **Safety routes come before everything else** (brief section 8). When a route fires, its screen or message comes before any pattern, offer or step. Safety copy changes need sign-off from the safety reviewer and Ivana. Admin console logs who changed what.
6. **The step engine is deterministic and logs every decision.** Same inputs and same rules version give the same step. The server writes a decision log entry with candidate cards, points, which filter removed what, and the rules version. Ivana must be able to explain any step any user got. The engine never returns nothing (use the fallback in 5.4).
7. **No third-party tracking.** No Meta, TikTok or Google Ads pixels, including on the waitlist page. Analytics records events, never the content of answers. Phoebe (loyalty tool) receives only codes and events, never answers, check-ins or health context. Server logs and error tracking carry no health data.
8. **Health data is separated.** Health answers (Snapshot, check-ins, reviews, notes) live in a separate encrypted store, the "vault". Identity, payments and analytics link to it only by pseudonymous ID. No individual team access to answers; the admin console never shows a user's answers.
9. **Exit or age stops everything.** Leaving through the safety check or the age check stores nothing on the server and clears local answers. Only the anonymous event `exit_shown` (with its type) is logged.
10. **The crisis screen is never blank.** If numbers fail to load (offline), it shows the built-in fallback list.
11. **The engine runs on the server, not on the phone.**
12. **One check-in per calendar day in her time zone.** A time-zone change never counts a day twice and never skips one.
13. **"Not sure" never enters a pattern.** It never counts as a reason in the reason→card matrix.

## Product rules

- The app never says "we asked you" or "we'll ask you". A card says what to _notice_; the question arrives quietly in a later check-in.
- Progress is shown **only in words**, never as numbers, bars or colours.
- A membership offer is always an offer, **never a block** on core features. Free users keep the Snapshot, one step and the daily check-in forever.
- The app never promises that someone will get in touch.
- Her answer to 6a is never stored or sent, only that 6a was asked and answered and that the crisis screen opened (Ivana, 28 Dec 2026, [PROVISIONAL]).
- Account is created only on screen 16. Until then answers stay on the phone; the engine computes results without storing them.
- **Every route into a new account passes screen 2** (consent). Google sign-in included.
- Consents are stored separately (health data, terms, marketing) with when given and which text version. Each can be withdrawn on its own.
- Membership message: at most 2 in any 7 days per user. At most one pattern message per check-in.
- Cards are filtered before scoring; ties resolve by lower effort, then fewer minutes, then library order.

## Engineering rules

- Client: PWA, works offline for check-in and syncs later. Snapshot first load under 3 s on throttled 4G; Snapshot JS under 200 KB gzipped. WCAG 2.2 AA, tap targets at least 44×44 px, body text at least 16 px.
- Design tokens for the theme; visual design comes from Iva.
- Security baseline: OWASP ASVS level 2, rate limits on sign-in and email links, dependency scanning in CI, no passwords (Google or email link only).
- Email for sign-in links and reminder fallback. Reminder links are signed, single-use, expire after 36 h and open only that day's check-in.
- Analytics and processors: every processor needs a signed DPA before it touches real data; keep the list in the repo.
- Test environment: same code and content as production, with an adjustable clock ("Next day" button). Engine test suite of at least 40 fixture journeys; changes that alter a fixture's output must be deliberate and reviewed.
- Data region is [OPEN]; build so it can be chosen at deployment. Staging can use Singapore.

## Out of scope for v1 (do not build)

iOS App Store app, Sign in with Apple, Malay or Taglish in the app, watches or health apps, passwords, WhatsApp reminders, chat with a person, sharing user data with partners, any AI-written replies.

## Where things are

- Brief sections: 2 scope · 4 screens and scoring · 5 engine · 6 check-in and reminders · 7 review, progress, day 7/14 · 8 safety · 9 membership, payments, account · 10 technical and data · 11 measurement and tests · 12 acceptance and open items.
- Open items and who decides them: brief section 12.4.
- Screen text: `LTW_Screen_Copy_v5.1.pdf`, corrections in `docs/copy-corrections.md`.
- Known prototype bugs to avoid: brief section 12.3.
- Team: Ivana Čanak (product owner, rules, acceptance), Iva Đurković (brand, copy tone), Rastko (commercial, payments, final go/no-go), external safety reviewer, external counsel.
- Milestones: waitlist page 8 Jan 2027; app feature-complete in staging 23 Jan 2027; closed test 1 Feb 2027; public launch Manila 1 Mar 2027.
