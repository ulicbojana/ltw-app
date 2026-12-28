/**
 * Screen 12, result. Safety comes first (CLAUDE.md rule 5): the doctor warning and the
 * Support link are drawn before the pattern. Progress in words only, never numbers.
 * The step card, screen 13 and saving (16) come with the step engine and accounts.
 */
import { t } from '../copy.js';
import type { ScoreResponse, SnapshotDraft } from '../types.js';

/** A statement inside a sentence: "My joints…" becomes "my joints…", "I feel…" stays. */
const inSentence = (s: string) => (/^I\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

export function Result({
  result,
  draft,
  onSupport,
}: {
  result: ScoreResponse;
  draft: SnapshotDraft;
  onSupport: () => void;
}) {
  return (
    <>
      {result.safety.doctorWarning && (
        <p class="warning" role="note">
          {t('result.doctorWarning')}
        </p>
      )}
      {draft.safetyAnswer === 'preferNotToSay' && (
        <p>
          <button type="button" class="link-button" onClick={onSupport}>
            {t('result.supportLink')}
          </button>
        </p>
      )}

      <section class="pattern">
        <h2>{t(`snapshot.patterns.${result.pattern}.name`)}</h2>
        <p>{t(`snapshot.patterns.${result.pattern}.line`)}</p>
        {/* Her words as she read them: Screen Copy has the "You're…" wording for s1 and s2 only (README question 33). */}
        {result.herWords.length > 0 && (
          <ul>
            {result.herWords.map((id) => (
              <li key={id}>{t(`snapshot.statements.${id}`)}</li>
            ))}
          </ul>
        )}
        <p class="muted">{t('result.notAlone')}</p>
      </section>

      <section>
        <h2>{t('result.areasTitle')}</h2>
        <dl class="areas">
          {result.topicOrder.map((topic) => (
            <div key={topic}>
              <dt>
                {t(`snapshot.topics.${topic}`)}
                {topic === draft.chosenTopic && <span class="areas__start"> {t('result.startingHere')}</span>}
              </dt>
              <dd>{t(`snapshot.areaWords.${result.areaWords[topic]}`)}</dd>
              {result.mostOften[topic] && (
                <dd class="muted areas__often">{t('result.mostOften', { statement: inSentence(t(`snapshot.statements.${result.mostOften[topic]}`)) })}</dd>
              )}
            </div>
          ))}
        </dl>
      </section>

      {result.links.length > 0 && (
        <section class="box">
          <h2>{t('result.linksTitle')}</h2>
          <ul>
            {result.links.map((id) => (
              <li key={id}>{t(`snapshot.links.${id}`)}</li>
            ))}
          </ul>
        </section>
      )}

      <p class="muted">{t('result.nextNote')}</p>
    </>
  );
}
