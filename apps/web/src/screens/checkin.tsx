/**
 * Daily check-in (screen 19), after check-in (20) and Something unusual (21).
 * Brief 6.1: three required questions (four for Sleep), everything else optional and visually
 * lighter. The phone only shows what the server's form lists; it never runs the rules
 * (CLAUDE.md rule 11). Safety comes first on screen 20 (CLAUDE.md rule 5).
 */
import { useState } from 'preact/hooks';
import { t } from '../copy.js';
import type { AfterCheckin, CheckinAnswers, CheckinForm, TopicName, UnusualReport } from '../api.js';
import { CheckGroup, ChoiceGroup, ErrorNote, PrimaryButton } from '../components/ui.js';

const opts = (ids: string[], prefix: string) => ids.map((id) => ({ id, label: t(`${prefix}.${id}`) }));

/** Card title from resources (Recommendation Library); a stand-in if the card is not listed yet. */
export function cardTitle(cardId: string): string {
  try {
    const v = t(`checkin.cards.${cardId}`);
    if (v) return v;
  } catch {
    // Not in resources yet.
  }
  return t('checkin.cards.unknown');
}

/** All required questions answered (brief 6.1). The server checks again. */
export function checkinComplete(form: CheckinForm, a: CheckinAnswers): boolean {
  return Boolean(a.dayRating && a.tried && a.topicAnswer && (!form.wakings || a.wakings));
}

/** Drops answers to questions that no longer apply (for example reasons after "No" wakings). */
export function tidyAnswers(form: CheckinForm, a: CheckinAnswers): CheckinAnswers {
  const out: CheckinAnswers = { ...a };
  if (a.tried !== form.barrierWhenTried) out.barrier = null;
  if (form.wakings) {
    const woke = a.wakings ? form.wakings.options.indexOf(a.wakings) : -1;
    if (woke < form.wakings.reasonsFromValue) out.reasons = [];
  }
  if (!form.cardQuestion) out.cardAnswer = null;
  return out;
}

export function CheckinScreen(props: {
  form: CheckinForm;
  answers: CheckinAnswers;
  editing: boolean;
  busy: boolean;
  error: string | null;
  onChange: (a: CheckinAnswers) => void;
  onSave: () => void;
  onUnusual: (fromBleeding: boolean) => void;
}) {
  const { form, answers: a, onChange } = props;
  const set = (patch: Partial<CheckinAnswers>) => onChange(tidyAnswers(form, { ...a, ...patch }));
  const step = cardTitle(form.cardId);
  const topic = form.topic;
  const woke = form.wakings && a.wakings ? form.wakings.options.indexOf(a.wakings) : -1;
  const showReasons = !form.wakings || woke >= form.wakings.reasonsFromValue;
  const others = a.otherTopics ?? [];
  const otherOpen = (tp: TopicName) => others.some((o) => o.topic === tp);
  const toggleOther = (tp: TopicName) =>
    set({ otherTopics: otherOpen(tp) ? others.filter((o) => o.topic !== tp) : [...others, { topic: tp, answer: '' }] });

  return (
    <>
      {props.editing && <p>{t('checkin.editing')}</p>}

      <ChoiceGroup legend={t('checkin.dayRating.question')} name="dayRating" options={opts(form.dayRating, 'checkin.dayRating.options')} value={a.dayRating} onChange={(v) => set({ dayRating: v })} />

      <ChoiceGroup
        legend={t(form.triedWhen === 'last_night' ? 'checkin.tried.questionLastNight' : 'checkin.tried.question', { step })}
        name="tried"
        options={opts(form.tried, 'checkin.tried.options')}
        value={a.tried}
        onChange={(v) => set({ tried: v })}
      />
      {a.tried === form.barrierWhenTried && (
        <div class="optional">
          <ChoiceGroup legend={t('checkin.barrier.question')} name="barrier" options={opts(form.barriers, 'checkin.barrier.options')} value={a.barrier ?? undefined} onChange={(v) => set({ barrier: v })} />
        </div>
      )}

      <ChoiceGroup
        legend={t(`checkin.topicQuestion.${topic}.question`)}
        name="topicAnswer"
        options={opts(form.topicOptions, `checkin.topicQuestion.${topic}.options`)}
        value={a.topicAnswer}
        onChange={(v) => set({ topicAnswer: v })}
      />
      {form.wakings && (
        <ChoiceGroup legend={t('checkin.wakings.question')} name="wakings" options={opts(form.wakings.options, 'checkin.wakings.options')} value={a.wakings ?? undefined} onChange={(v) => set({ wakings: v })} />
      )}

      <div class="optional">
        {showReasons && (
          <CheckGroup
            legend={t(`checkin.reasons.question.${topic}`)}
            options={opts(form.reasons, `checkin.reasons.options.${topic}`)}
            values={a.reasons ?? []}
            onToggle={(id) => {
              const r = a.reasons ?? [];
              set({ reasons: r.includes(id) ? r.filter((x) => x !== id) : [...r, id] });
            }}
          />
        )}
        {form.cardQuestion && (
          <ChoiceGroup
            legend={t('checkin.cardQuestion.question', { step })}
            name="cardAnswer"
            options={opts(form.cardQuestion.options, 'checkin.cardQuestion.options')}
            value={a.cardAnswer ?? undefined}
            onChange={(v) => set({ cardAnswer: v })}
          />
        )}
        <CheckGroup
          legend={t('checkin.anythingElse.question')}
          options={[...opts(form.extras, 'checkin.anythingElse.extras'), ...form.otherTopics.map((id) => ({ id, label: t(`checkin.topics.${id}`) }))]}
          values={[...others.map((o) => o.topic), ...(a.unusualBleeding ? ['unusual_bleeding'] : [])]}
          onToggle={(id) => {
            if (id === 'unusual_bleeding') {
              const on = !a.unusualBleeding;
              set({ unusualBleeding: on });
              // Unusual bleeding goes to screen 21 (brief 6.1, 8.4).
              if (on) props.onUnusual(true);
              return;
            }
            toggleOther(id as TopicName);
          }}
          under={(id) =>
            id === 'unusual_bleeding' ? null : (
              <ChoiceGroup
                legend={t(`checkin.topicQuestion.${id}.question`)}
                name={`other-${id}`}
                options={opts(form.otherTopicOptions[id as TopicName] ?? [], `checkin.topicQuestion.${id}.options`)}
                value={others.find((o) => o.topic === id)?.answer || undefined}
                onChange={(v) => set({ otherTopics: others.map((o) => (o.topic === id ? { ...o, answer: v } : o)) })}
              />
            )
          }
        />
        <p>
          <button type="button" class="link-button" onClick={() => props.onUnusual(false)}>
            {t('checkin.unusualLink')}
          </button>
        </p>
      </div>

      <div class="actions">
        <ErrorNote message={props.error} />
        <PrimaryButton onClick={props.onSave} busy={props.busy}>
          {props.busy ? t('checkin.saving') : t('checkin.save')}
        </PrimaryButton>
      </div>
    </>
  );
}

/** Answers ready to send: an "Anything else" topic without an answer is left out. */
export function answersToSend(form: CheckinForm, a: CheckinAnswers): CheckinAnswers {
  const tidy = tidyAnswers(form, a);
  return { ...tidy, otherTopics: (tidy.otherTopics ?? []).filter((o) => o.answer) };
}

export function WarningList(props: { warnings: string[]; onClose?: (w: string) => void }) {
  if (props.warnings.length === 0) return null;
  return (
    <section class="warnings" aria-label={t('checkin.warnings.title')}>
      {props.warnings.map((w) => (
        <div class="warning" role="note" key={w}>
          <p>{t(`checkin.warnings.${w}`)}</p>
          {props.onClose && (
            <button type="button" class="link-button" onClick={() => props.onClose!(w)}>
              {t('checkin.warnings.close')}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

/** The pattern sentence ("3 of your last 4 nights, you woke up hot."). */
export function patternLine(p: NonNullable<AfterCheckin['pattern']>): string {
  return t(p.unit === 'nights' ? 'checkin.pattern.lineNights' : 'checkin.pattern.lineDays', {
    n: String(p.n),
    m: String(p.m),
    phrase: t(`checkin.pattern.phrase.${p.topic}.${p.reason}`),
  });
}

/** Title of screen 20: the pattern when there is one, but a safety message always comes before it (CLAUDE.md rule 5). */
export function afterTitle(after: AfterCheckin | null, safetyPending: boolean): string {
  if (safetyPending) return t('safetyQuestion.title');
  if (!after) return t('checkin.queued.title');
  return after.pattern && after.safety.warnings.length === 0 ? patternLine(after.pattern) : t('checkin.after.title');
}

/** Screen 20. Safety first: warnings and the safety question, then the pattern, then the offer. */
export function AfterCheckinScreen(props: {
  after: AfterCheckin | null;
  /** Her answer to "Did you get to try [step]": Yes or Partly. null = not known here (sent later from the outbox). */
  triedStep: boolean | null;
  /** 6a still to answer before anything else shows. */
  safetyPending: boolean;
  /** Offline: the warning the phone's own check found (plan Q3). */
  offlineWarning?: string | undefined;
  onSafetyAnswer: (a: 'yes' | 'no' | 'prefer_not_to_say') => void;
  busy: boolean;
  error: string | null;
  onDone: () => void;
}) {
  const { after } = props;
  if (!after && props.safetyPending) {
    // Offline, and the phone found "Very low" N days in a row (plan Q3): warning and 6a now.
    return (
      <>
        <p>{t('checkin.queued.body')}</p>
        <WarningList warnings={props.offlineWarning ? [props.offlineWarning] : []} />
        <SafetyAgain busy={props.busy} onAnswer={props.onSafetyAnswer} />
        <ErrorNote message={props.error} />
      </>
    );
  }
  if (!after) {
    // Saved on the phone only (offline). Any other message from the server arrives on sync.
    return (
      <>
        <p>{t('checkin.queued.body')}</p>
        <div class="actions">
          <PrimaryButton onClick={props.onDone}>{t('checkin.after.done')}</PrimaryButton>
        </div>
      </>
    );
  }
  if (props.safetyPending) {
    return (
      <>
        <WarningList warnings={after.safety.warnings} />
        <SafetyAgain busy={props.busy} onAnswer={props.onSafetyAnswer} />
        <ErrorNote message={props.error} />
      </>
    );
  }
  const p = after.pattern;
  return (
    <>
      <WarningList warnings={after.safety.warnings} />
      {!p && props.triedStep !== null && <p>{t(props.triedStep ? 'checkin.after.tried' : 'checkin.after.notTried')}</p>}
      {p && (
        <section class="pattern">
          {after.safety.warnings.length > 0 && <h2>{patternLine(p)}</h2>}
          <p>{t('checkin.pattern.follow')}</p>
          {after.offer && <p>{t('checkin.offer.line')}</p>}
        </section>
      )}
      <div class="actions">
        <PrimaryButton onClick={props.onDone}>{t('checkin.after.done')}</PrimaryButton>
      </div>
    </>
  );
}

/** 6a asked again in the check-in (brief 8.3). Same question and answers as in the Snapshot. */
function SafetyAgain(props: { busy: boolean; onAnswer: (a: 'yes' | 'no' | 'prefer_not_to_say') => void }) {
  const [value, setValue] = useState<string | undefined>(undefined);
  const ids = { yes: 'yes', no: 'no', prefer_not_to_say: 'preferNotToSay' } as const;
  return (
    <>
      <ChoiceGroup
        legend={t('safetyQuestion.question')}
        name="safetyAgain"
        options={(Object.keys(ids) as (keyof typeof ids)[]).map((id) => ({ id, label: t(`safetyQuestion.options.${ids[id]}`) }))}
        value={value}
        onChange={setValue}
      />
      <p class="muted">{t('safetyQuestion.note')}</p>
      <div class="actions">
        <PrimaryButton onClick={() => value && props.onAnswer(value as keyof typeof ids)} disabled={!value} busy={props.busy}>
          {t('common.continue')}
        </PrimaryButton>
      </div>
    </>
  );
}

const UNUSUAL: readonly UnusualReport[] = ['bleeding', 'lump', 'weight_loss', 'something_else'];

/** Screen 21 (brief 8.4). Her step continues. */
export function UnusualScreen(props: {
  initial?: UnusualReport | undefined;
  onReport: (r: UnusualReport) => void;
  onDone: () => void;
}) {
  const [choice, setChoice] = useState<UnusualReport | undefined>(props.initial);
  return (
    <>
      <ChoiceGroup
        legend={t('checkin.unusual.title')}
        hideLegend
        name="unusual"
        options={UNUSUAL.map((id) => ({ id, label: t(`checkin.unusual.items.${id}`) }))}
        value={choice}
        onChange={(v) => {
          setChoice(v as UnusualReport);
          props.onReport(v as UnusualReport);
        }}
      />
      {choice && (
        <p role="status">
          {choice === 'something_else'
            ? t('checkin.unusual.somethingElse')
            : t('checkin.unusual.checkedSoon', { item: t(`checkin.unusual.items.${choice}`) })}
        </p>
      )}
      <div class="actions">
        <PrimaryButton onClick={props.onDone}>{t('checkin.unusual.done')}</PrimaryButton>
      </div>
    </>
  );
}
