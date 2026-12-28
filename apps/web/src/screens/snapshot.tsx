/** Screens 1-11 (brief 4.1). Each one only draws the draft and reports changes. */
import { optionIds, t } from '../copy.js';
import { ROLES_EXCLUSIVE, answerOptions, toggleExclusive } from '../flow.js';
import { AGE_START, MEDICINES_EXCLUSIVE, SAFETY_CHECK_ITEMS, STATEMENTS, TOPICS, TRIED_WITHOUT_OUTCOME } from '../rules.js';
import type { SnapshotDraft, TopicId, TriedOutcome } from '../types.js';
import { CheckGroup, ChoiceGroup, type Option } from '../components/ui.js';

export interface ScreenProps {
  draft: SnapshotDraft;
  update: (patch: Partial<SnapshotDraft>) => void;
}

const options = (key: string): Option[] => optionIds(key).map((id) => ({ id, label: t(`${key}.${id}`) }));

export function Welcome({ onSignIn }: { onSignIn: () => void }) {
  return (
    <>
      <p>{t('welcome.body')}</p>
      <p class="lead">{t('welcome.slogan')}</p>
      <p class="muted">{t('welcome.notMedical')}</p>
      <p>
        <button type="button" class="link-button" onClick={onSignIn}>
          {t('welcome.signIn')}
        </button>
      </p>
    </>
  );
}

const validAge = (n: number) => Number.isInteger(n) && n > 0 && n < 151;

/** Screen 2: age and consent. No ticked consent, no way forward (brief 4.1, 9.4). */
export function Consent({ draft, update, onPrivacy }: ScreenProps & { onPrivacy: () => void }) {
  const stepAge = (by: number) => {
    const next = draft.age === undefined ? AGE_START : draft.age + by;
    if (validAge(next)) update({ age: next });
  };
  return (
    <>
      <div class="field">
        <div class="stepper">
          <button type="button" aria-label={t('consent.ageLess')} onClick={() => stepAge(-1)}>
            −
          </button>
          <input
            id="age"
            aria-label={t('consent.title')}
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            aria-describedby="age-hint"
            value={draft.age ?? ''}
            onInput={(e) => {
              const v = (e.currentTarget as HTMLInputElement).value;
              const n = Number(v);
              update({ age: v !== '' && validAge(n) ? n : undefined });
            }}
          />
          <button type="button" aria-label={t('consent.ageMore')} onClick={() => stepAge(1)}>
            +
          </button>
        </div>
        <span id="age-hint" class="muted">
          {t('consent.ageHint')}
        </span>
      </div>
      <section class="box">
        <h2>{t('consent.boxTitle')}</h2>
        <p>{t('consent.boxText')}</p>
      </section>
      <label class="chip chip--consent">
        <input
          type="checkbox"
          checked={draft.consentHealth}
          onChange={(e) => update({ consentHealth: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{t('consent.healthLabel')}</span>
      </label>
      <p class="muted">{t('consent.changeMind')}</p>
      <p>
        <button type="button" class="link-button" onClick={onPrivacy}>
          {t('consent.howWeUse')}
        </button>
      </p>
    </>
  );
}

/**
 * Screen 3: any ticked item leads to an exit (brief 4.1, 8.1). One button below: "None of these
 * apply to me", which changes to Continue when any box is ticked (App.tsx).
 */
export function SafetyCheck({ draft, update }: ScreenProps) {
  const items: Option[] = SAFETY_CHECK_ITEMS.map((id) => ({ id, label: t(`safetyCheck.items.${id}`) }));
  return (
    <CheckGroup
      legend={t('safetyCheck.lead')}
      options={items}
      values={draft.safetyItems}
      onToggle={(id) => {
        const has = draft.safetyItems.includes(id);
        update({
          safetyItems: has ? draft.safetyItems.filter((i) => i !== id) : [...draft.safetyItems, id],
          safetyNone: false,
        });
      }}
    />
  );
}

/** Screen 4: her choice sets the order of 5-8. */
export function Topic({ draft, update }: ScreenProps) {
  return (
    <>
      <ChoiceGroup
        legend={t('topic.title')}
        hideLegend
        name="topic"
        options={TOPICS.map((id) => ({ id, label: t(`snapshot.topics.${id}`), sub: t(`topic.subtitles.${id}`) }))}
        value={draft.chosenTopic}
        onChange={(id) => update({ chosenTopic: id as TopicId })}
      />
      <p class="muted">{t('topic.note')}</p>
    </>
  );
}

/** Screens 5-8: four statements per topic (brief 4.2). */
export function Statements({ draft, update, topic }: ScreenProps & { topic: TopicId }) {
  return (
    <>
      {STATEMENTS[topic].map((id) => (
        <ChoiceGroup
          key={id}
          legend={t(`snapshot.statements.${id}`)}
          hint={t('statements.window')}
          name={id}
          options={answerOptions(id).map((a) => ({ id: a, label: t(`snapshot.answers.${a}`) }))}
          value={draft.answers[id]}
          onChange={(a) => update({ answers: { ...draft.answers, [id]: a as never } })}
        />
      ))}
    </>
  );
}

/** Screen 6a (brief 8.2). */
export function SafetyQuestion({ draft, update }: ScreenProps) {
  return (
    <>
      <ChoiceGroup
        legend={t('safetyQuestion.question')}
        name="safety-question"
        options={options('safetyQuestion.options')}
        value={draft.safetyAnswer}
        onChange={(id) => update({ safetyAnswer: id as 'yes' })}
      />
      <p class="muted">{t('safetyQuestion.note')}</p>
    </>
  );
}

/** Screen 9a: periods and roles. */
export function AboutYou({ draft, update }: ScreenProps) {
  return (
    <>
      <p>{t('aboutYou.lead')}</p>
      <ChoiceGroup
        legend={t('aboutYou.periods.label')}
        name="periods"
        options={options('aboutYou.periods.options')}
        value={draft.periods}
        onChange={(id) => update({ periods: id })}
      />
      <CheckGroup
        legend={t('aboutYou.roles.label')}
        options={options('aboutYou.roles.options')}
        values={draft.roles}
        onToggle={(id) => update({ roles: toggleExclusive(draft.roles, id, ROLES_EXCLUSIVE) })}
      />
    </>
  );
}

/** Screen 9b: used only for the treatment note, never for scoring (brief 4.5). */
export function Medicines({ draft, update }: ScreenProps) {
  return (
    <>
      <CheckGroup
        legend={t('medicines.lead')}
        options={options('medicines.options')}
        values={draft.medicines}
        onToggle={(id) => update({ medicines: toggleExclusive(draft.medicines, id, MEDICINES_EXCLUSIVE) })}
      />
      <p class="muted">{t('medicines.note')}</p>
    </>
  );
}

/** Screen 10: the outcome opens under each ticked item (brief 4.1, 4.5). */
export function Tried({ draft, update }: ScreenProps) {
  const ticked = Object.keys(draft.tried);
  return (
    <CheckGroup
      legend={t('tried.lead')}
      options={options('tried.items')}
      values={ticked}
      onToggle={(id) => {
        const tried = { ...draft.tried };
        if (id in tried) delete tried[id];
        else tried[id] = null;
        update({ tried });
      }}
      under={(id) =>
        TRIED_WITHOUT_OUTCOME.includes(id) ? null : (
          <div class="nested">
            <ChoiceGroup
              legend={t(`tried.items.${id}`)}
              hideLegend
              name={`outcome-${id}`}
              options={options('tried.outcomes')}
              value={draft.tried[id] ?? undefined}
              onChange={(o) => update({ tried: { ...draft.tried, [id]: o as TriedOutcome } })}
            />
          </div>
        )
      }
    />
  );
}

/** Screen 11: nothing pre-selected; quiet place only when the server says so (brief 4.5). */
export function FitsLife({ draft, update }: ScreenProps) {
  return (
    <>
      <p>{t('fitsLife.lead')}</p>
      <ChoiceGroup
        legend={t('fitsLife.time.label')}
        name="time"
        options={options('fitsLife.time.options')}
        value={draft.time}
        onChange={(id) => update({ time: id as '5' })}
      />
      <ChoiceGroup
        legend={t('fitsLife.energy.label')}
        name="energy"
        options={options('fitsLife.energy.options')}
        value={draft.energy}
        onChange={(id) => update({ energy: id as 'low' })}
      />
      {draft.askQuietPlace && (
        <ChoiceGroup
          legend={t('fitsLife.quiet.label')}
          name="quiet"
          options={options('fitsLife.quiet.options')}
          value={draft.quietPlace}
          onChange={(id) => update({ quietPlace: id as 'yes' })}
        />
      )}
    </>
  );
}
