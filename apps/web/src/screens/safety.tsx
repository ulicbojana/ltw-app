/**
 * Crisis screen (no number), exits (brief 8.1) and Support (15).
 * Safety texts are [PROVISIONAL] content; numbers come from the built-in list so the
 * crisis screen is never blank, also offline (CLAUDE.md rule 10).
 */
import { useState } from 'preact/hooks';
import { t, tList } from '../copy.js';
import { FALLBACK_NUMBERS, countryFromTimeZone, phoneTimeZone, type CountryNumbers } from '../crisis.js';

function NumbersFor({ country, withEmergency }: { country: CountryNumbers; withEmergency: boolean }) {
  return (
    <section class="numbers" aria-label={t(`countries.${country.id}`)}>
      <h2>{t(`countries.${country.id}`)}</h2>
      {country.helplines.length === 0 ? (
        <p class="muted">{t('crisis.noHelplines')}</p>
      ) : (
        <ul class="plain">
          {country.helplines.map((h) => (
            <li key={h.number}>
              <a class="call" href={`tel:${h.number}`}>
                {t(h.labelKey)} · {h.number}
              </a>
            </li>
          ))}
        </ul>
      )}
      {withEmergency && (
        <p>
          <a class="call call--emergency" href={`tel:${country.emergency}`}>
            {t('crisis.danger', { number: country.emergency })}
          </a>
        </p>
      )}
    </section>
  );
}

/** Numbers for her country first; "Not in [country]? See other numbers" shows the rest. */
export function NumbersList({ withEmergency, timeZone = phoneTimeZone() }: { withEmergency: boolean; timeZone?: string | undefined }) {
  const own = countryFromTimeZone(timeZone);
  const [showAll, setShowAll] = useState(own === null);
  const others = FALLBACK_NUMBERS.filter((c) => c !== own);
  return (
    <>
      <p>{t('crisis.free')}</p>
      {own && <NumbersFor country={own} withEmergency={withEmergency} />}
      {own && !showAll && (
        <button type="button" class="link-button" onClick={() => setShowAll(true)}>
          {t('crisis.otherNumbers', { country: t(`countries.${own.id}`) })}
        </button>
      )}
      {showAll && others.map((c) => <NumbersFor key={c.id} country={c} withEmergency={withEmergency} />)}
    </>
  );
}

export function Crisis({ onClose }: { onClose: () => void }) {
  return (
    <>
      <NumbersList withEmergency />
      <button type="button" class="primary" onClick={onClose}>
        {t('crisis.close')}
      </button>
    </>
  );
}

/** Support (15): same numbers without the emergency sentence (brief 8.5). */
export function Support() {
  return (
    <>
      <p>{t('support.lead')}</p>
      <NumbersList withEmergency={false} />
    </>
  );
}

export function Exit({ type, onRestart }: { type: string; onRestart: () => void }) {
  const questions = tList(`exit.${type}.questions`);
  return (
    <>
      <p>{t(`exit.${type}.body`)}</p>
      {questions.length > 0 && (
        <ol>
          {questions.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ol>
      )}
      <button type="button" class="link-button" onClick={onRestart}>
        {t('common.startAgain')}
      </button>
    </>
  );
}
