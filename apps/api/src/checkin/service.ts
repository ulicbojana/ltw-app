import { createHash, randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  addDays,
  answersFromValues,
  checkinForm,
  CheckinInputError,
  evaluateAfterCheckin,
  isTimeZone,
  localDateIn,
  validateCheckin,
  warningIds,
  type AfterCheckinInput,
  type CardMeta,
  type CardQuestionTiming,
  type CheckinAnswers,
  type CheckinForm,
  type CheckinRecord,
  type CheckinRules,
  type CheckinSafetyRules,
  type CheckinValues,
  type LocalDate,
  type PatternResult,
  type ReasonMatrix,
  type StepContext,
  type TopicId,
  type UnusualReport,
} from '@ltw/engine';
import type { IdentityDatabase } from '../db/identity/schema.js';
import type { VaultDatabase } from '../db/vault/schema.js';
import type { CheckinPayload, RuleDecisionDetails } from '../db/vault/payloads.js';
import { open, seal } from '../db/vault/crypto.js';
import { DataKeyGoneError, type VaultKeyring } from '../db/vault/keyring.js';

/**
 * Daily check-in (brief 6.1, 6.2, 6.4) and the safety routes while she uses the app (8.3).
 * Server side: the phone never runs these rules (CLAUDE.md rule 11).
 *
 * - Her journey comes from the vault: day 1 from `snapshot.completed_local_date`, the topic and
 *   card from her active `step`. The Snapshot is stored on screen 16 (src/snapshot/service.ts); the
 *   step engine (brief 5) is not built, so nothing writes the step yet. Until then the check-in
 *   answers `no_step`, and `npm run dev:seed-step` creates a test step locally.
 * - One check-in per calendar day in her time zone (CLAUDE.md rule 12): the row is keyed by
 *   (pid, local_date), so a second check-in that day or a resend from the offline outbox edits it.
 * - Answers are sealed with her data key; only dates, day number, topic and ids are in clear.
 * - Safety first (CLAUDE.md rule 5): the result lists safety before pattern and offer.
 * - Identity and vault are separate databases; the only link is `pid`. The membership message
 *   cap reads `offer_event` and `plan` from identity, and no health data goes there.
 */

export interface CheckinContent {
  checkinRules: CheckinRules;
  checkinSafetyRules: CheckinSafetyRules;
  reasonMatrix: ReasonMatrix;
  cards: CardMeta[];
}

export interface CheckinDeps {
  identity: Kysely<IdentityDatabase>;
  vault: Kysely<VaultDatabase>;
  keyring: VaultKeyring;
  content: CheckinContent;
  now?: () => Date;
}

export class CheckinError extends Error {
  constructor(
    readonly code: 'no_step' | 'invalid_time_zone' | 'invalid_date' | 'invalid_answers' | 'client_id_conflict' | 'no_checkin' | 'unknown_warning',
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'CheckinError';
  }
}

export type SafetyAnswer = 'yes' | 'no' | 'prefer_not_to_say';

export interface AfterCheckin {
  safety: { askSafetyQuestion: boolean; warnings: string[] };
  pattern: PatternResult | null;
  offer: boolean;
}

export interface SaveResult {
  stored: true;
  localDate: LocalDate;
  dayNumber: number;
  edited: boolean;
  after: AfterCheckin;
}

interface Journey {
  day1: LocalDate;
  stepId: string;
  cardId: string;
  topic: TopicId;
  startLocalDate: LocalDate;
  cardAnswers: { timing: CardQuestionTiming; localDate: LocalDate; payload: Uint8Array }[];
  /** The zone she did the Snapshot in. */
  snapshotTimeZone: string;
}

const clock = (deps: CheckinDeps) => (deps.now ? deps.now() : new Date());

function todayIn(timeZone: string, now: Date): LocalDate {
  if (!isTimeZone(timeZone)) throw new CheckinError('invalid_time_zone', 'Unknown time zone');
  return localDateIn(timeZone, now);
}

/**
 * The zone her days are counted in (plan Q6, Ivana 17 Dec 2026): by default the zone where she did
 * the Snapshot, so travelling never counts a day twice or skips one; `dayTimeZone: "phone"` in the
 * rules switches to the phone's zone. The phone's zone is always checked, because it is stored.
 */
function dayZone(deps: CheckinDeps, snapshotTimeZone: string | undefined, phoneTimeZone: string): string {
  if (!isTimeZone(phoneTimeZone)) throw new CheckinError('invalid_time_zone', 'Unknown time zone');
  if (deps.content.checkinRules.dayTimeZone === 'snapshot' && snapshotTimeZone && isTimeZone(snapshotTimeZone)) return snapshotTimeZone;
  return phoneTimeZone;
}

async function loadJourney(deps: CheckinDeps, pid: string): Promise<Journey> {
  const snap = await deps.vault.selectFrom('snapshot').select(['completed_local_date', 'time_zone']).where('pid', '=', pid).executeTakeFirst();
  const step = await deps.vault
    .selectFrom('step')
    .select(['id', 'card_id', 'topic', 'start_local_date'])
    .where('pid', '=', pid)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (!snap || !step) throw new CheckinError('no_step', 'No saved Snapshot or step yet');
  const cardAnswers = await deps.vault
    .selectFrom('card_answer')
    .select(['timing', 'local_date', 'payload_enc'])
    .where('step_id', '=', step.id)
    .execute();
  return {
    day1: snap.completed_local_date,
    stepId: step.id,
    cardId: step.card_id,
    topic: step.topic,
    startLocalDate: step.start_local_date,
    cardAnswers: cardAnswers.map((a) => ({ timing: a.timing, localDate: a.local_date, payload: a.payload_enc })),
    snapshotTimeZone: snap.time_zone,
  };
}

function stepContext(deps: CheckinDeps, j: Journey, date: LocalDate): StepContext {
  return {
    cardId: j.cardId,
    topic: j.topic,
    startLocalDate: j.startLocalDate,
    card: deps.content.cards.find((c) => c.id === j.cardId) ?? null,
    // An answer given on this same date stays editable, so it does not count as "already asked".
    answeredTimings: j.cardAnswers.filter((a) => a.localDate < date).map((a) => a.timing),
  };
}

function formFor(deps: CheckinDeps, j: Journey, date: LocalDate): CheckinForm {
  if (date < j.day1) throw new CheckinError('invalid_date', 'Date is before day 1');
  return checkinForm({ day1: j.day1, today: date, step: stepContext(deps, j, date) }, deps.content.checkinRules, deps.content.reasonMatrix);
}

function toPayload(v: CheckinValues): CheckinPayload {
  return { ...v, barrier: v.barrier as CheckinPayload['barrier'] };
}

function fromPayload(p: CheckinPayload): CheckinValues {
  return { ...p };
}

/**
 * What the phone needs to run the "Very low N days in a row" rule offline and ask 6a straight away
 * (plan Q3, Ivana 17 Dec 2026): the [PROVISIONAL] rule values and the day ratings of her last
 * check-ins (index into `dayRating`, nothing else). The server still evaluates the rule when the
 * check-in syncs; the phone's check only makes sure 6a is not delayed until then.
 */
export interface OfflineSafety {
  safetyRulesVersion: string;
  veryLowStreak: { warning: string; dayRatingAtMost: number; length: number; streakCounts: 'checkins' | 'calendar_days'; askSafetyQuestion: boolean };
  recent: { localDate: LocalDate; dayRating: number }[];
}

export interface TodayCheckin {
  form: CheckinForm;
  saved: CheckinAnswers | null;
  /** The zone her days are counted in; the phone uses it for an offline check-in's date (plan Q6). */
  dayTimeZone: string;
  offlineSafety: OfflineSafety;
}

async function offlineSafety(deps: CheckinDeps, pid: string, key: Uint8Array, today: LocalDate): Promise<OfflineSafety> {
  const s = deps.content.checkinSafetyRules;
  const rows = await deps.vault
    .selectFrom('checkin')
    .select(['local_date', 'payload_enc'])
    .where('pid', '=', pid)
    .where('local_date', '<=', today)
    .orderBy('local_date', 'desc')
    .limit(s.veryLowStreak.length)
    .execute();
  return {
    safetyRulesVersion: s.version,
    veryLowStreak: {
      warning: s.veryLowStreak.warning,
      dayRatingAtMost: s.veryLowStreak.dayRatingAtMost,
      length: s.veryLowStreak.length,
      streakCounts: s.veryLowStreak.streakCounts,
      askSafetyQuestion: s.veryLowStreak.askSafetyQuestion,
    },
    recent: rows
      .map((r) => ({ localDate: r.local_date, dayRating: fromPayload(open(key, { table: 'checkin', pid }, r.payload_enc)).dayRating }))
      .reverse(),
  };
}

/** GET today's check-in: the questions, and her answers if she already checked in today. */
export async function getTodayCheckin(
  deps: CheckinDeps,
  pid: string,
  timeZone: string,
): Promise<TodayCheckin> {
  if (!isTimeZone(timeZone)) throw new CheckinError('invalid_time_zone', 'Unknown time zone');
  const j = await loadJourney(deps, pid);
  const zone = dayZone(deps, j.snapshotTimeZone, timeZone);
  const today = todayIn(zone, clock(deps));
  const form = formFor(deps, j, today);
  const row = await deps.vault
    .selectFrom('checkin')
    .select(['payload_enc'])
    .where('pid', '=', pid)
    .where('local_date', '=', today)
    .executeTakeFirst();
  const key = await deps.keyring.dataKey(pid);
  const safety = await offlineSafety(deps, pid, key, today);
  if (!row) return { form, saved: null, dayTimeZone: zone, offlineSafety: safety };
  const values = fromPayload(open(key, { table: 'checkin', pid }, row.payload_enc));
  const todaysCard = form.cardQuestion ? j.cardAnswers.find((a) => a.timing === form.cardQuestion!.timing && a.localDate === today) : undefined;
  const cardAnswer = todaysCard ? open(key, { table: 'card_answer', pid }, todaysCard.payload).answer : null;
  return { form, saved: answersFromValues(values, form, deps.content.checkinRules, cardAnswer), dayTimeZone: zone, offlineSafety: safety };
}

function digest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value, (_k, v: unknown) => (v instanceof Date ? v.toISOString() : v)))
    .digest('hex');
}

/** Check-ins the rules need: every window, plus the last few for a streak counted by check-ins. */
async function history(deps: CheckinDeps, pid: string, key: Uint8Array, date: LocalDate): Promise<CheckinRecord[]> {
  const { checkinRules: r, checkinSafetyRules: s } = deps.content;
  const days = Math.max(r.pattern.windowDays, ...s.reasonWarnings.map((w) => w.windowDays), s.veryLowStreak.length);
  const from = addDays(date, -(days - 1));
  const inWindow = await deps.vault
    .selectFrom('checkin')
    .select(['id', 'local_date', 'topic', 'payload_enc'])
    .where('pid', '=', pid)
    .where('local_date', '>=', from)
    .where('local_date', '<=', date)
    .execute();
  const lastN = await deps.vault
    .selectFrom('checkin')
    .select(['id', 'local_date', 'topic', 'payload_enc'])
    .where('pid', '=', pid)
    .where('local_date', '<=', date)
    .orderBy('local_date', 'desc')
    .limit(s.veryLowStreak.length)
    .execute();
  const rows = new Map([...inWindow, ...lastN].map((row) => [row.id, row]));
  return [...rows.values()].map((row) => ({
    localDate: row.local_date,
    topic: row.topic,
    values: fromPayload(open(key, { table: 'checkin', pid }, row.payload_enc)),
  }));
}

/**
 * Saves (or edits) the check-in for `localDate` and evaluates what she sees next.
 * `localDate` is her calendar date when she filled it in; a check-in made offline may arrive later
 * (how late is README check-in question 27), but never for a future date or before day 1.
 */
export async function saveCheckin(
  deps: CheckinDeps,
  pid: string,
  localDate: LocalDate,
  body: { clientId: string; timeZone: string; answers: CheckinAnswers },
): Promise<SaveResult> {
  const now = clock(deps);
  if (!isTimeZone(body.timeZone)) throw new CheckinError('invalid_time_zone', 'Unknown time zone');
  const j = await loadJourney(deps, pid);
  const zone = dayZone(deps, j.snapshotTimeZone, body.timeZone);
  const today = todayIn(zone, now);
  if (localDate > today) throw new CheckinError('invalid_date', 'Date is in the future');
  const form = formFor(deps, j, localDate);
  let checked: ReturnType<typeof validateCheckin>;
  try {
    checked = validateCheckin(body.answers, form);
  } catch (err) {
    if (err instanceof CheckinInputError) throw new CheckinError('invalid_answers', 'Answers do not match the check-in', err.field);
    throw err;
  }
  const { values, cardAnswer } = checked;
  const key = await deps.keyring.dataKey(pid);
  const { checkinRules, checkinSafetyRules, reasonMatrix } = deps.content;

  const existing = await deps.vault
    .selectFrom('checkin')
    .select(['id'])
    .where('pid', '=', pid)
    .where('local_date', '=', localDate)
    .executeTakeFirst();
  const sameClient = await deps.vault
    .selectFrom('checkin')
    .select(['id', 'local_date'])
    .where('pid', '=', pid)
    .where('client_id', '=', body.clientId)
    .executeTakeFirst();
  if (sameClient && sameClient.local_date !== localDate) throw new CheckinError('client_id_conflict', 'This check-in id belongs to another day');

  const checkinId = existing?.id ?? randomUUID();
  const payload_enc = seal(key, { table: 'checkin', pid }, toPayload(values));
  const common = {
    day_number: form.dayNumber,
    time_zone: zone,
    reported_time_zone: body.timeZone,
    topic: form.topic,
    step_id: j.stepId,
    content_version: checkinRules.version,
    payload_enc,
  };

  const result = await deps.vault.transaction().execute(async (tx) => {
    if (existing) {
      await tx.updateTable('checkin').set({ ...common, updated_at: now }).where('id', '=', checkinId).execute();
    } else {
      await tx
        .insertInto('checkin')
        .values({ id: checkinId, pid, local_date: localDate, client_id: body.clientId, ...common })
        .execute();
    }
    if (cardAnswer) {
      const sealed = seal(key, { table: 'card_answer', pid }, { answer: cardAnswer.answer });
      await tx
        .insertInto('card_answer')
        .values({ id: randomUUID(), pid, step_id: j.stepId, timing: cardAnswer.timing, local_date: localDate, payload_enc: sealed })
        .onConflict((oc) => oc.columns(['step_id', 'timing']).doUpdateSet({ payload_enc: sealed, local_date: localDate }))
        .execute();
    }

    const hist = await history({ ...deps, vault: tx }, pid, key, localDate);
    const warnings = await tx
      .selectFrom('warning_state')
      .select(['id', 'warning_type', 'last_shown_at', 'closed_at'])
      .where('pid', '=', pid)
      .execute();
    const answered6a = await tx
      .selectFrom('safety_event')
      .select('id')
      .where('pid', '=', pid)
      .where('local_date', '=', localDate)
      .where('screen', '=', 'checkin')
      .where('type', 'like', 'safety_question_answer_%')
      .executeTakeFirst();
    const previousPattern = await tx
      .selectFrom('pattern_event')
      .select(['with_offer'])
      .where('checkin_id', '=', checkinId)
      .executeTakeFirst();
    const user = await deps.identity.selectFrom('app_user').select('plan').where('pid', '=', pid).executeTakeFirst();
    const offerWindowStart = new Date(now.getTime() - checkinRules.membershipMessage.windowDays * 86_400_000);
    const offers = await deps.identity
      .selectFrom('offer_event')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('pid', '=', pid)
      .where('shown_at', '>', offerWindowStart)
      .executeTakeFirstOrThrow();

    const input: AfterCheckinInput = {
      today: localDate,
      now,
      topic: form.topic,
      history: hist,
      warnings: warnings.map((w) => ({ warning: w.warning_type, lastShownAt: new Date(w.last_shown_at), closed: w.closed_at !== null })),
      safetyQuestionAnsweredToday: answered6a !== undefined,
      plan: user?.plan ?? 'free',
      offersInWindow: Number(offers.n),
      offerAlreadyShownToday: previousPattern?.with_offer === true,
    };
    const after = evaluateAfterCheckin(input, checkinRules, checkinSafetyRules, reasonMatrix);
    const newOffer = after.offer && !input.offerAlreadyShownToday;

    // Warnings: shown now -> stays in the account until she closes it (brief 8.3).
    for (const w of after.safety.show) {
      const open = warnings.find((s) => s.warning_type === w && s.closed_at === null);
      if (open) await tx.updateTable('warning_state').set({ last_shown_at: now }).where('id', '=', open.id).execute();
      else await tx.insertInto('warning_state').values({ id: randomUUID(), pid, warning_type: w, first_shown_at: now, last_shown_at: now }).execute();
    }
    // Every safety or warning event is stored (brief 8.5).
    const events = [
      ...after.safety.show.map((w) => ({ type: `warning_${w}`, screen: 'after_checkin' })),
      ...(after.safety.askSafetyQuestion ? [{ type: 'safety_question_asked', screen: 'checkin' }] : []),
    ];
    for (const e of events) {
      await tx
        .insertInto('safety_event')
        .values({ id: randomUUID(), pid, ...e, local_date: localDate, at: now, safety_content_version: checkinSafetyRules.version })
        .execute();
    }

    // At most one pattern message per check-in; an edit replaces it.
    await tx.deleteFrom('pattern_event').where('checkin_id', '=', checkinId).execute();
    if (after.pattern) {
      await tx
        .insertInto('pattern_event')
        .values({
          id: randomUUID(),
          pid,
          checkin_id: checkinId,
          topic: after.pattern.topic,
          local_date: localDate,
          with_offer: after.offer,
          payload_enc: seal(key, { table: 'pattern_event', pid }, { reasonKey: after.pattern.reason, n: after.pattern.n, m: after.pattern.m }),
        })
        .execute();
    }

    // Decision log for every message the rules produced (CLAUDE.md rule 6).
    const details: RuleDecisionDetails = {
      inputsDigest: digest(input),
      source: 'checkin',
      checkinDate: localDate,
      counted: after.log as unknown as Record<string, unknown>,
      outcome: {
        askSafetyQuestion: after.safety.askSafetyQuestion,
        warningsShown: after.safety.show,
        pattern: after.pattern && { reason: after.pattern.reason, n: after.pattern.n, m: after.pattern.m },
        offer: after.offer,
      },
    };
    const kinds = [
      ...(after.safety.firing.length > 0 || after.safety.askSafetyQuestion ? (['safety'] as const) : []),
      ...(after.pattern ? (['pattern'] as const) : []),
      ...(newOffer ? (['offer'] as const) : []),
    ];
    for (const kind of kinds) {
      await tx
        .insertInto('decision_log')
        .values({
          id: randomUUID(),
          pid,
          kind,
          local_date: localDate,
          day_number: form.dayNumber,
          content_version: `${checkinRules.version}+${checkinSafetyRules.version}+${reasonMatrix.version}`,
          chosen_card_id: null,
          details_enc: seal(key, { table: 'decision_log', pid }, details),
        })
        .execute();
    }
    return { after, newOffer };
  });

  // Identity side, after the vault commit: the offer counts toward the cap (brief 6.4).
  // It holds only the source, never the reason or topic.
  if (result.newOffer) await deps.identity.insertInto('offer_event').values({ pid, source: 'after_checkin', shown_at: now }).execute();

  return {
    stored: true,
    localDate,
    dayNumber: form.dayNumber,
    edited: existing !== undefined,
    after: {
      safety: { askSafetyQuestion: result.after.safety.askSafetyQuestion, warnings: result.after.safety.show },
      pattern: result.after.pattern,
      offer: result.after.offer,
    },
  };
}

/** Her answer to 6a, asked again in the check-in (brief 8.3). "Yes" goes to the crisis screen. */
export async function answerSafetyQuestion(deps: CheckinDeps, pid: string, localDate: LocalDate, answer: SafetyAnswer): Promise<{ crisis: boolean }> {
  const now = clock(deps);
  const row = await deps.vault.selectFrom('checkin').select('id').where('pid', '=', pid).where('local_date', '=', localDate).executeTakeFirst();
  if (!row) throw new CheckinError('no_checkin', 'No check-in for that day');
  const version = deps.content.checkinSafetyRules.version;
  const events = [
    { type: `safety_question_answer_${answer}`, screen: 'checkin' },
    ...(answer === 'yes' ? [{ type: 'crisis_shown', screen: 'crisis' }] : []),
  ];
  for (const e of events) {
    await deps.vault
      .insertInto('safety_event')
      .values({ id: randomUUID(), pid, ...e, local_date: localDate, at: now, safety_content_version: version })
      .execute();
  }
  return { crisis: answer === 'yes' };
}

/** Warnings that stay in the account until she closes them (brief 8.3). */
export async function openWarnings(deps: CheckinDeps, pid: string): Promise<string[]> {
  const rows = await deps.vault
    .selectFrom('warning_state')
    .select('warning_type')
    .where('pid', '=', pid)
    .where('closed_at', 'is', null)
    .orderBy('first_shown_at')
    .execute();
  return rows.map((r) => r.warning_type);
}

export async function closeWarning(deps: CheckinDeps, pid: string, warning: string): Promise<void> {
  if (!warningIds(deps.content.checkinSafetyRules).includes(warning)) throw new CheckinError('unknown_warning', 'Unknown warning');
  await deps.vault
    .updateTable('warning_state')
    .set({ closed_at: clock(deps) })
    .where('pid', '=', pid)
    .where('warning_type', '=', warning)
    .where('closed_at', 'is', null)
    .execute();
}

/**
 * Screen 21, "Something unusual" (brief 8.4). Stores only the safety event (type, date, screen).
 * Her step continues. Needs a vault subject but not a step, so it works before the step engine.
 */
export async function reportUnusual(
  deps: CheckinDeps,
  pid: string,
  body: { report: UnusualReport; timeZone: string; fromCheckin: boolean },
): Promise<void> {
  const now = clock(deps);
  const snap = await deps.vault.selectFrom('snapshot').select(['time_zone']).where('pid', '=', pid).executeTakeFirst();
  const localDate = todayIn(dayZone(deps, snap?.time_zone, body.timeZone), now);
  try {
    await deps.keyring.dataKey(pid);
  } catch (err) {
    if (!(err instanceof DataKeyGoneError)) throw err;
    await deps.keyring.createSubject(pid);
  }
  await deps.vault
    .insertInto('safety_event')
    .values({
      id: randomUUID(),
      pid,
      type: `unusual_${body.report}`,
      screen: body.fromCheckin ? '21_from_checkin' : '21',
      local_date: localDate,
      at: now,
      safety_content_version: deps.content.checkinSafetyRules.version,
    })
    .execute();
}
