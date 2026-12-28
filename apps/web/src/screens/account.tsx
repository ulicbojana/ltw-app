/**
 * Screen 16 (Save your Snapshot), sign-in by email link, and a stand-in for screen 18.
 * Brief 9.4: terms line, marketing box optional and unticked, reminder Morning · Evening ·
 * No thanks with nothing pre-selected. Google sign-in is not built yet (needs an OAuth client).
 */
import { t } from '../copy.js';
import { ChoiceGroup, PrimaryButton } from '../components/ui.js';
import { WarningList } from './checkin.js';
import type { OverlayId } from '../types.js';
import type { ScreenProps } from './snapshot.js';

const REMINDERS = ['morning', 'evening', 'none'] as const;

function EmailField(props: { value: string; onInput: (v: string) => void }) {
  return (
    <div class="field">
      <label for="email">{t('save.emailLabel')}</label>
      <input
        id="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        aria-describedby="email-hint"
        value={props.value}
        onInput={(e) => props.onInput((e.currentTarget as HTMLInputElement).value)}
      />
      <span id="email-hint" class="muted">
        {t('save.emailHint')}
      </span>
    </div>
  );
}

export function Save({ draft, update, onOverlay }: ScreenProps & { onOverlay: (id: OverlayId) => void }) {
  return (
    <>
      <p>{t('save.body')}</p>
      <EmailField value={draft.saveEmail ?? ''} onInput={(v) => update({ saveEmail: v })} />
      <ChoiceGroup
        legend={t('save.reminderLegend')}
        name="reminder"
        options={REMINDERS.map((id) => ({ id, label: t(`save.reminder.${id}`) }))}
        value={draft.saveReminder}
        onChange={(id) => update({ saveReminder: id as (typeof REMINDERS)[number] })}
      />
      <label class="chip chip--consent">
        <input
          type="checkbox"
          checked={draft.saveMarketing === true}
          onChange={(e) => update({ saveMarketing: (e.currentTarget as HTMLInputElement).checked })}
        />
        <span>{t('save.marketingLabel')}</span>
      </label>
      <p>
        {t('save.termsBefore')}
        <button type="button" class="link-button link-button--inline" onClick={() => onOverlay('terms')}>
          {t('save.termsLink')}
        </button>
        {t('save.termsAnd')}
        <button type="button" class="link-button link-button--inline" onClick={() => onOverlay('privacy')}>
          {t('save.privacyLink')}
        </button>
        {t('save.termsAfter')}
      </p>
    </>
  );
}

export function SignIn(props: { email: string; onInput: (v: string) => void }) {
  return (
    <>
      <p>{t('signIn.body')}</p>
      <EmailField value={props.email} onInput={props.onInput} />
    </>
  );
}

export function CheckEmail(props: { email: string; notice: string | null; onResend: () => void; onOtherEmail: () => void }) {
  return (
    <>
      <p>{t('checkEmail.body', { email: props.email })}</p>
      {props.notice && <p aria-live="polite">{props.notice}</p>}
      <p>
        <button type="button" class="link-button" onClick={props.onResend}>
          {t('checkEmail.resend')}
        </button>
      </p>
      <p>
        <button type="button" class="link-button" onClick={props.onOtherEmail}>
          {t('checkEmail.otherEmail')}
        </button>
      </p>
    </>
  );
}

/** Stand-in until screen 18 is built: check-in, open warnings, screen 21, reminders, sign-out. */
export function AccountHome(props: {
  onReminders: () => void;
  onSignOut: () => void;
  onSignOutAll: () => void;
  onCheckin: () => void;
  onUnusual: () => void;
  warnings: string[];
  onCloseWarning: (w: string) => void;
  busy?: boolean;
}) {
  return (
    <>
      <p>{t('account.placeholder')}</p>
      {/* Warnings stay in the account until she closes them (brief 8.3). */}
      <WarningList warnings={props.warnings} onClose={props.onCloseWarning} />
      <div class="actions">
        <PrimaryButton onClick={props.onCheckin} busy={props.busy === true}>
          {t('checkin.open')}
        </PrimaryButton>
      </div>
      <p>
        <button type="button" class="link-button" onClick={props.onUnusual}>
          {t('checkin.unusualLink')}
        </button>
      </p>
      <p>
        <button type="button" class="link-button" onClick={props.onReminders}>
          {t('account.reminders')}
        </button>
      </p>
      <p>
        <button type="button" class="link-button" onClick={props.onSignOut}>
          {t('account.signOut')}
        </button>
      </p>
      <p>
        <button type="button" class="link-button" onClick={props.onSignOutAll}>
          {t('account.signOutAll')}
        </button>
      </p>
    </>
  );
}
