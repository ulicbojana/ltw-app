/**
 * Reminders after sign-in (brief 6.3, 9.5).
 *
 * - PushAsk: shown once, right after the account is created, only when she picked Morning or
 *   Evening on screen 16 and this phone can show notifications. The browser's own prompt opens
 *   only when she taps the button (brief 6.3: never on first load).
 * - ReminderSettings: Morning · Evening · No thanks, exact time, push or email (brief 9.5).
 *   The rest of settings (country, membership, data, consent, delete) comes later.
 */
import { useEffect, useState } from 'preact/hooks';
import { t } from '../copy.js';
import type { ReminderChannel, ReminderSettings as Settings, ReminderSlot, ReminderUpdate } from '../api.js';
import type { PushPermission } from '../push.js';
import { ChoiceGroup, ErrorNote, PrimaryButton } from '../components/ui.js';

const SLOTS: readonly ReminderSlot[] = ['morning', 'evening', 'none'];
const CHANNELS: readonly ReminderChannel[] = ['push', 'email'];

export function PushAsk(props: { busy: boolean; onTurnOn: () => void; onNotNow: () => void }) {
  return (
    <>
      <p>{t('push.body')}</p>
      <div class="actions">
        <PrimaryButton onClick={props.onTurnOn} busy={props.busy}>
          {t('push.turnOn')}
        </PrimaryButton>
        <p>
          <button type="button" class="link-button" onClick={props.onNotNow}>
            {t('push.notNow')}
          </button>
        </p>
      </div>
    </>
  );
}

/** State of push on this phone, as the settings screen shows it. */
export type PushState = 'unsupported' | 'blocked' | 'on' | 'off';

export function pushState(supported: boolean, permission: PushPermission, subscribedHere: boolean): PushState {
  if (!supported) return 'unsupported';
  if (permission === 'denied') return 'blocked';
  return permission === 'granted' && subscribedHere ? 'on' : 'off';
}

const PUSH_TEXT: Record<PushState, string> = {
  unsupported: 'reminders.pushUnsupported',
  blocked: 'reminders.pushBlocked',
  on: 'reminders.pushOn',
  off: 'reminders.pushOff',
};

export function ReminderSettings(props: {
  load: () => Promise<Settings>;
  save: (u: ReminderUpdate) => Promise<Settings>;
  /** Push on this phone right now. */
  push: PushState;
  onTurnOnPush: () => Promise<void>;
  errorText: (err: unknown) => string;
}) {
  const [form, setForm] = useState<ReminderUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(props.errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const load = () =>
    run(async () => {
      const s = await props.load();
      setForm({ slot: s.slot, localTime: s.localTime, channel: s.channel });
    });
  useEffect(() => void load(), []);

  if (!form) {
    return (
      <>
        {busy && <p aria-live="polite">{t('reminders.loading')}</p>}
        <ErrorNote message={error} />
        {error && <PrimaryButton onClick={load}>{t('common.retry')}</PrimaryButton>}
      </>
    );
  }

  const change = (patch: Partial<ReminderUpdate>) => {
    setNotice(null);
    setForm({ ...form, ...patch });
  };

  return (
    <>
      <ChoiceGroup
        legend={t('reminders.slotLegend')}
        name="slot"
        options={SLOTS.map((id) => ({ id, label: t(`save.reminder.${id}`) }))}
        value={form.slot}
        onChange={(id) => change({ slot: id as ReminderSlot, ...(id === 'none' && { localTime: null }) })}
      />
      {form.slot !== 'none' && (
        <>
          <div class="field">
            <label for="reminder-time">{t('reminders.timeLabel')}</label>
            <input
              id="reminder-time"
              type="time"
              value={form.localTime ?? ''}
              onInput={(e) => change({ localTime: (e.currentTarget as HTMLInputElement).value || null })}
            />
          </div>
          <ChoiceGroup
            legend={t('reminders.channelLegend')}
            name="channel"
            options={CHANNELS.map((id) => ({ id, label: t(`reminders.channel.${id}`) }))}
            value={form.channel}
            onChange={(id) => change({ channel: id as ReminderChannel })}
          />
          {form.channel === 'push' && (
            <>
              <p aria-live="polite">{t(PUSH_TEXT[props.push])}</p>
              {props.push === 'off' && (
                <p>
                  <button type="button" class="link-button" disabled={busy} onClick={() => run(props.onTurnOnPush)}>
                    {t('reminders.turnOn')}
                  </button>
                </p>
              )}
            </>
          )}
        </>
      )}
      <div class="actions">
        <ErrorNote message={error} />
        {notice && <p aria-live="polite">{notice}</p>}
        <PrimaryButton
          busy={busy}
          onClick={() =>
            run(async () => {
              const s = await props.save(form);
              setForm({ slot: s.slot, localTime: s.localTime, channel: s.channel });
              setNotice(t('reminders.saved'));
            })
          }
        >
          {t('reminders.save')}
        </PrimaryButton>
      </div>
    </>
  );
}
