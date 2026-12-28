/**
 * Her first step on the result (screen 12), "Change what matters first" (13) and "Not for me right
 * now" (14); brief 5.4, 5.5. The server picks the card; the phone only shows it and remembers which
 * cards she turned down.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { optionIds, t } from '../copy.js';
import type { ScoreResponse, StepView, TopicId } from '../types.js';
import { ErrorNote, PrimaryButton } from '../components/ui.js';

function reasonLine(step: StepView): string {
  const r = step.reason;
  if (step.fallback || !r) return t('step.fallbackIntro');
  if (r.kind === 'statement') return t('step.reason.statement', { statement: t(`snapshot.statements.${r.statement}`) });
  if (r.kind === 'topic') return t('step.reason.topic', { topic: t(`snapshot.topics.${r.topic}`) });
  return t('step.reason.time');
}

export function StepSection(props: {
  step: StepView;
  /** She already turned a card down: the new one gets its own heading and the small link. */
  afterRejection: boolean;
  busy: boolean;
  error: string | null;
  onTry: () => void;
  onTriedBefore: () => void;
  onNotForMe: () => void;
  onNotThisEither: () => void;
  onChangeTopic: () => void;
}) {
  const { step, busy } = props;
  const { card } = step;
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(card.id);
  // A new card after a tap: move focus to it, so she hears and sees that it changed.
  useEffect(() => {
    if (shown.current !== card.id) heading.current?.focus();
    shown.current = card.id;
  }, [card.id]);

  return (
    <section class="step" aria-busy={busy ? 'true' : undefined}>
      <h2 ref={heading} tabIndex={-1}>
        {t(props.afterRejection && !step.fallback ? 'step.titleAfterRejection' : 'step.title')}
      </h2>
      <article class="card">
        <h3>{card.title}</h3>
        <p>{reasonLine(step)}</p>
        <dl class="card__facts">
          <dt>{t('step.when')}</dt>
          <dd>{card.when}</dd>
          <dt>{t('step.need')}</dt>
          <dd>{card.need}</dd>
        </dl>
        {card.steps.length > 1 ? (
          <ol>
            {card.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        ) : (
          <p>{card.steps[0]}</p>
        )}
        {card.extra.map(([title, text]) => (
          <div key={title}>
            <h4>{title}</h4>
            <p>{text}</p>
          </div>
        ))}
        <p>{card.notice}</p>
        {/* Safety text is always visible (Library v7); the card data does not say which notes are only practical. */}
        {card.whenNot && (
          <div class="card__note">
            <h4>{t('step.goodToKnow')}</h4>
            <p>{card.whenNot}</p>
          </div>
        )}
        {step.treatmentNote && <p class="card__note">{t('step.treatmentNote')}</p>}
        <details>
          <summary>
            {t('step.whyThisWorks')}: {card.whyShort}
          </summary>
          <p>{card.how}</p>
        </details>
      </article>

      <div class="actions">
        <ErrorNote message={props.error} />
        {busy && <p aria-live="polite">{t('step.loading')}</p>}
        <PrimaryButton onClick={props.onTry} busy={busy}>
          {t('step.try')}
        </PrimaryButton>
        {/* The fallback is the last card there is, so there is nothing to swap it for. */}
        {!step.fallback && (
          <>
            <button type="button" class="link-button" onClick={props.onTriedBefore} disabled={busy}>
              {t('step.triedBefore')}
            </button>
            <button type="button" class="link-button" onClick={props.onNotForMe} disabled={busy}>
              {t('step.notForMe')}
            </button>
          </>
        )}
        <button type="button" class="link-button" onClick={props.onChangeTopic} disabled={busy}>
          {t('step.changeTopic')}
        </button>
        {props.afterRejection && !step.fallback && (
          <button type="button" class="link-button" onClick={props.onNotThisEither} disabled={busy}>
            {t('step.notThisEither')}
          </button>
        )}
      </div>
    </section>
  );
}

/** Screen 14. One tap on a reason goes back to the result with the next card. The reason is not kept. */
export function NotForMe(props: { onPick: () => void }) {
  return (
    <div class="actions">
      {optionIds('step.notForMeScreen.options').map((id) => (
        <button type="button" class="link-button" key={id} onClick={props.onPick}>
          {t(`step.notForMeScreen.options.${id}`)}
        </button>
      ))}
    </div>
  );
}

/** Screen 13. The suggested topic is marked in words; levels are words too, never numbers. */
export function ChangeTopic(props: { result: ScoreResponse; current: TopicId; onSubmit: (topic: TopicId) => void }) {
  const { result } = props;
  const [topic, setTopic] = useState<TopicId>(props.current);
  return (
    <>
      <fieldset class="group">
        <legend>{t('step.changeTopicScreen.text')}</legend>
        <div class="chips chips--stack">
          {optionIds('snapshot.topics').map((id) => (
            <label class="chip" key={id}>
              <input type="radio" name="changeTopic" value={id} checked={topic === id} onChange={() => setTopic(id as TopicId)} />
              <span>
                {t(`snapshot.topics.${id}`)} · {t(`snapshot.areaWords.${result.areaWords[id as TopicId]}`)}
                {result.framedTopic.topic === id && <strong> · {t('step.changeTopicScreen.suggested')}</strong>}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div class="actions">
        <PrimaryButton onClick={() => props.onSubmit(topic)}>{t('step.changeTopicScreen.submit')}</PrimaryButton>
      </div>
    </>
  );
}
