import { useEffect, useRef, useState } from 'preact/hooks';
import {
  ApiError,
  httpApi,
  type AfterCheckin,
  type Api,
  type CheckinAnswers,
  type CheckinForm,
  type CheckinSaveBody,
  type Registration,
  type UnusualReport,
} from './api.js';
import {
  cachedFormFor,
  cacheForm,
  loadCached,
  loadOutbox,
  loadSafetyEvents,
  localDateIn,
  newClientId,
  offlineSafetyQuestionDue,
  queueCheckin,
  queueSafetyEvent,
  rememberDayRating,
  rememberSafetyQuestion,
  removeQueued,
  removeSafetyEvent,
} from './outbox.js';
import { AfterCheckinScreen, afterTitle, answersToSend, checkinComplete, CheckinScreen, UnusualScreen } from './screens/checkin.js';
import { browserPush, type PushClient } from './push.js';
import { track } from './analytics.js';
import { t } from './copy.js';
import { canContinue, emptyDraft, goBack, goForward, looksLikeEmail, nextScreen, saveBody, rejectCard, scoreRequest, topicOfScreen, withRecord } from './flow.js';
import { clearDraft, DRAFT_KEY, loadDraft, saveDraft } from './storage.js';
import {
  clearPending,
  clearSavedSnapshot,
  isMarkedSignedIn,
  keepSavedSnapshot,
  loadPending,
  loadSavedSnapshot,
  markSignedIn,
  phoneTimeZone,
  savePending,
  signInTokenFromHash,
} from './session.js';
import { topicOrder } from './rules.js';
import type { OverlayId, ScoreResponse, SnapshotDraft } from './types.js';
import { ErrorNote, Layout, PrimaryButton } from './components/ui.js';
import * as S from './screens/snapshot.js';
import { Approach, Crisis, Exit, Support } from './screens/safety.js';
import { Result } from './screens/result.js';
import { ChangeTopic, NotForMe, StepSection } from './screens/step.js';
import { AccountHome, CheckEmail, Save, SignIn } from './screens/account.js';
import { PushAsk, pushState, ReminderSettings } from './screens/reminders.js';

/** Sign-in views drawn instead of the Snapshot flow. */
type AuthView =
  | { view: 'none' }
  | { view: 'signIn'; email: string }
  | { view: 'checkEmail'; email: string; from: 'save' | 'signIn' }
  | { view: 'verifying' }
  | { view: 'account' }
  /** Right after the account is created, when she chose Morning or Evening (brief 6.3). */
  | { view: 'pushAsk' }
  | { view: 'reminders' }
  /** Screen 19. `offline`: built from the form cached on this phone. */
  | { view: 'checkin'; form: CheckinForm; answers: CheckinAnswers; editing: boolean; clientId: string; offline: boolean }
  /**
   * Screen 20. `after` null = saved on the phone only, sent later; then `safetyPending` means the
   * phone itself found "Very low" N times in a row and asks 6a now (plan Q3).
   */
  | { view: 'afterCheckin'; after: AfterCheckin | null; localDate: string; triedStep: boolean | null; safetyPending: boolean; offlineWarning?: string | undefined }
  /** Screen 21; `back` is the check-in to return to (answers kept). */
  | { view: 'unusual'; initial?: UnusualReport; back: Extract<AuthView, { view: 'checkin' }> | null };

export interface AppProps {
  api?: Api;
  storage?: Storage;
  push?: PushClient;
}

/** A message for her that is not an error (for example "your check-in starts once…"). */
class CheckinNotice extends Error {}

/** The one button at the bottom of a Snapshot screen (Screen Copy v5.1). */
function continueLabel(d: SnapshotDraft): string {
  switch (d.screen) {
    case 'welcome':
      return 'welcome.start';
    case 'safetyCheck':
      return d.safetyItems.length === 0 ? 'safetyCheck.none' : 'common.continue';
    case 'tried':
      return Object.keys(d.tried).length === 0 ? 'tried.nothingYet' : 'common.continue';
    case 'fitsLife':
      return 'fitsLife.submit';
    case 'save':
      return 'save.submit';
    default:
      return 'common.continue';
  }
}

function errorText(err: unknown): string {
  return err instanceof ApiError && err.kind === 'offline' ? t('common.offline') : t('common.serverError');
}

export function App({ api = httpApi(), storage = localStorage, push = browserPush() }: AppProps) {
  const [draft, setDraft] = useState<SnapshotDraft>(() => loadDraft(storage));
  const [overlay, setOverlay] = useState<OverlayId | null>(null);
  const [exitType, setExitType] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScoreResponse | null>(null);
  /** The calm screen after 6a "Yes" and Close (memory only: coming back resumes the Snapshot). */
  const [calmEnd, setCalmEnd] = useState(false);
  const [auth, setAuth] = useState<AuthView>(() =>
    signInTokenFromHash(location.hash) || isMarkedSignedIn(storage) ? { view: 'verifying' } : { view: 'none' },
  );
  const [notice, setNotice] = useState<string | null>(null);
  /** Short-lived access token: memory only, never storage. */
  const accessToken = useRef<string | null>(null);
  /** This browser has a push subscription (settings shows it). */
  const [pushHere, setPushHere] = useState(false);
  /** Warnings open in the account (brief 8.3). */
  const [warnings, setWarnings] = useState<string[]>([]);

  // Keep progress on the phone once she has started (brief 4.1). Never after an exit.
  useEffect(() => {
    if (exitType === null && draft.history.length > 0) saveDraft(draft, storage);
  }, [draft, exitType, storage]);

  // Phone back button: close an overlay first, otherwise go back one screen.
  useEffect(() => {
    const onPop = () => {
      if (overlay) return setOverlay(null);
      setError(null);
      setResult(null);
      setDraft((d) => goBack(d));
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, [overlay]);

  const update = (patch: Partial<SnapshotDraft>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const forward = (d: SnapshotDraft) => {
    history.pushState(null, '');
    setDraft(goForward(d));
  };

  const openOverlay = (id: OverlayId) => {
    history.pushState(null, '');
    setOverlay(id);
  };

  /** Exit routes: clear every local answer, log only exit_shown with its type (CLAUDE.md rule 9). */
  const exit = (type: string) => {
    clearDraft(storage);
    setDraft(emptyDraft());
    setResult(null);
    setExitType(type);
    track({ name: 'exit_shown', type });
  };

  const restart = () => {
    setExitType(null);
    setDraft(emptyDraft());
  };

  /** Runs a server call; network problems show a retry message and keep her on the screen. */
  const withServer = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof CheckinNotice ? err.message : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  // ---- Screen 16 and sign-in (brief 9.4) ----

  const sendLink = (email: string, from: 'save' | 'signIn') =>
    withServer(async () => {
      await api.emailLink({ email: email.trim() });
      setNotice(null);
      setAuth({ view: 'checkEmail', email: email.trim(), from });
    });

  const requestSaveLink = () => {
    if (!draft.consentTicket) {
      // No screen-2 ticket on this phone (for example an old draft): screen 2 again, then back here.
      history.pushState(null, '');
      setDraft({ ...goForward(draft, 'consent'), consentHealth: false, resumeSave: true });
      return;
    }
    const registration: Registration = {
      email: draft.saveEmail!.trim(),
      consentTicket: draft.consentTicket,
      termsTextVersion: t('save.termsTextVersion'),
      marketing: { given: draft.saveMarketing === true, textVersion: t('save.marketingTextVersion') },
      reminder: draft.saveReminder!,
      timeZone: phoneTimeZone(),
    };
    savePending(storage, registration);
    return sendLink(registration.email, 'save');
  };

  const signedIn = (token: string, view: AuthView = { view: 'account' }) => {
    accessToken.current = token;
    markSignedIn(storage, true);
    setAuth(view);
    void sync();
  };

  const signedOut = () => {
    accessToken.current = null;
    markSignedIn(storage, false);
    setAuth({ view: 'none' });
  };

  /** Runs a signed-in call; when the access token has expired, refreshes once and retries. */
  const authed = async <T,>(fn: (token: string) => Promise<T>): Promise<T> => {
    try {
      return await fn(accessToken.current ?? '');
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 401)) throw err;
      const s = await api.refresh();
      accessToken.current = s.accessToken;
      return fn(s.accessToken);
    }
  };

  // ---- Saving the Snapshot in the account (screen 16, brief 9.4, plan Q2) ----

  /** Sends a finished Snapshot with its decision record. true = the server has it. */
  const sendSnapshot = async (snap: SnapshotDraft): Promise<boolean> => {
    const send = async (d: SnapshotDraft) => {
      const body = saveBody(d);
      if (!body) return false;
      await authed((token) => api.saveSnapshot(token, body));
      return true;
    };
    /** No record on the phone, or the server can't use it any more: compute the result again. */
    const renewed = async () => ({ ...snap, record: (await api.score(scoreRequest(snap))).record ?? undefined });
    try {
      if (!snap.record) return await send(await renewed());
      try {
        return await send(snap);
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'record_invalid')) throw err;
        return await send(await renewed());
      }
    } catch {
      // Offline, or refused: the answers stay on the phone.
      return false;
    }
  };

  /** The Snapshot waiting on this phone since the account was created, if any. */
  const sendSavedSnapshot = async () => {
    const saved = loadSavedSnapshot(storage);
    if (saved && (await sendSnapshot(saved))) clearSavedSnapshot(storage);
  };

  /** Everything waiting on this phone, one after the other: the Snapshot first, then check-ins. */
  const sync = async () => {
    await sendSavedSnapshot();
    await flushOutbox();
  };

  // ---- Daily check-in (brief 6.1, 8.3, 8.4) ----

  const loadWarnings = () =>
    authed((token) => api.warnings(token)).then(
      (r) => setWarnings(r.warnings),
      () => undefined,
    );

  /** Screen 20 after a save; safety first (CLAUDE.md rule 5). */
  const showAfter = (after: AfterCheckin, localDate: string, triedStep: boolean | null = null) => {
    for (const w of after.safety.warnings) track({ name: 'amber_shown', type: w });
    if (after.safety.askSafetyQuestion) track({ name: 'safety_route', screen: '6a_checkin' });
    setAuth({ view: 'afterCheckin', after, localDate, triedStep, safetyPending: after.safety.askSafetyQuestion });
  };

  /** The server's result, without 6a when she already answered it for that day on this phone. */
  const withoutAnswered = (after: AfterCheckin, localDate: string): AfterCheckin =>
    loadSafetyEvents(storage)[localDate] ? { ...after, safety: { ...after.safety, askSafetyQuestion: false } } : after;

  /**
   * Tells the server that she answered 6a (and whether the crisis screen opened, never the answer).
   * One that can't be sent now waits for the next sync; it goes only after its check-in is saved.
   */
  const sendSafetyEvents = async () => {
    for (const [localDate, event] of Object.entries(loadSafetyEvents(storage))) {
      if (loadOutbox(storage)[localDate]) continue;
      try {
        await authed((token) => api.safetyQuestion(token, localDate, event));
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'no_checkin')) return;
      }
      removeSafetyEvent(storage, localDate);
    }
  };

  /**
   * Sends check-ins waiting on this phone. A resend edits the same day on the server.
   * When she already answered 6a offline (plan Q3), that follows its check-in, so 6a is not asked twice.
   * Otherwise, if one brings a safety message, it is shown now; with several, 6a comes first.
   */
  const flushOutbox = async () => {
    const box = loadOutbox(storage);
    let show: { after: AfterCheckin; localDate: string } | null = null;
    for (const [localDate, body] of Object.entries(box)) {
      try {
        const r = await authed((token) => api.saveCheckin(token, localDate, body));
        removeQueued(storage, localDate, body.clientId);
        track({ name: 'checkin_completed', day: r.dayNumber, fromReminder: body.fromReminder === true });
        const after = withoutAnswered(r.after, localDate);
        // Before the next day's check-in, so the server knows 6a was answered in this streak.
        await sendSafetyEvents();
        if (after.safety.askSafetyQuestion || (after.safety.warnings.length > 0 && !show?.after.safety.askSafetyQuestion)) show = { after, localDate };
      } catch (err) {
        if (err instanceof ApiError && (err.kind === 'offline' || err.status === 401 || (err.status ?? 0) >= 500)) break;
        // Refused for good (for example a day before day 1): nothing to retry.
        removeQueued(storage, localDate, body.clientId);
      }
    }
    await sendSafetyEvents();
    if (show) showAfter(show.after, show.localDate);
  };

  useEffect(() => {
    const onOnline = () => {
      if (accessToken.current) void sync();
    };
    addEventListener('online', onOnline);
    return () => removeEventListener('online', onOnline);
  }, []);

  const openCheckin = () =>
    withServer(async () => {
      const tz = phoneTimeZone();
      try {
        const r = await authed((token) => api.checkinToday(token, tz));
        cacheForm(storage, r);
        const queued = loadOutbox(storage)[r.form.localDate];
        setAuth({
          view: 'checkin',
          form: r.form,
          answers: queued?.answers ?? r.saved ?? {},
          editing: Boolean(queued || r.saved),
          clientId: queued?.clientId ?? newClientId(),
          offline: false,
        });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'no_step') throw new CheckinNotice(t('checkin.noStep'));
        if (!(err instanceof ApiError && err.kind === 'offline')) throw err;
        // Offline: the check-in still works from the last form (brief 6.1, 10.1), dated in the
        // zone her days are counted in (plan Q6).
        const today = localDateIn(loadCached(storage)?.dayTimeZone);
        const form = cachedFormFor(storage, today);
        if (!form) throw err;
        const queued = loadOutbox(storage)[today];
        setAuth({ view: 'checkin', form, answers: queued?.answers ?? {}, editing: Boolean(queued), clientId: queued?.clientId ?? newClientId(), offline: true });
      }
    });

  const saveTodayCheckin = (v: Extract<AuthView, { view: 'checkin' }>) => {
    if (!checkinComplete(v.form, v.answers)) return setError(t('checkin.required'));
    const body: CheckinSaveBody = { clientId: v.clientId, timeZone: phoneTimeZone(), answers: answersToSend(v.form, v.answers) };
    // Saved on the phone first, so nothing is lost if the connection drops halfway.
    queueCheckin(storage, v.form.localDate, body);
    rememberDayRating(storage, v.form.localDate, v.answers.dayRating!);
    const triedStep = v.answers.tried !== v.form.barrierWhenTried;
    return withServer(async () => {
      try {
        const r = await authed((token) => api.saveCheckin(token, v.form.localDate, body));
        removeQueued(storage, v.form.localDate, body.clientId);
        track({ name: 'checkin_completed', day: r.dayNumber, fromReminder: false });
        showAfter(withoutAnswered(r.after, v.form.localDate), v.form.localDate, triedStep);
      } catch (err) {
        if (err instanceof ApiError && err.kind === 'offline') {
          // Plan Q3: the phone checks "Very low" N times in a row itself and asks 6a now.
          const ask = offlineSafetyQuestionDue(storage, v.form.localDate);
          if (ask) track({ name: 'safety_route', screen: '6a_checkin' });
          const offlineWarning = ask ? loadCached(storage)?.offlineSafety.veryLowStreak.warning : undefined;
          setAuth({ view: 'afterCheckin', after: null, localDate: v.form.localDate, triedStep, safetyPending: ask, offlineWarning });
          return;
        }
        if (err instanceof ApiError && err.status === 400) removeQueued(storage, v.form.localDate, body.clientId);
        throw err;
      }
    });
  };

  /**
   * 6a in the check-in (brief 8.3), online or offline (plan Q3). "Yes" opens the crisis screen at
   * once, without waiting for the server; the built-in numbers work offline (CLAUDE.md rule 10).
   * Only that she answered, and whether the crisis screen opened, is recorded (Ivana, 28 Dec 2026).
   */
  const answerSafetyAgain = (v: Extract<AuthView, { view: 'afterCheckin' }>, answer: 'yes' | 'no' | 'prefer_not_to_say') => {
    const crisisShown = answer === 'yes';
    queueSafetyEvent(storage, v.localDate, { crisisShown });
    rememberSafetyQuestion(storage, v.localDate);
    if (crisisShown) {
      // Nothing else from this check-in follows it (README question 29).
      track({ name: 'safety_route', screen: 'crisis' });
      setAuth({ view: 'account' });
      openOverlay('crisis');
    } else {
      setAuth({ ...v, safetyPending: false });
    }
    void sendSafetyEvents();
  };

  const reportUnusual = (report: UnusualReport, fromCheckin: boolean) => {
    track({ name: 'safety_route', screen: '21' });
    void authed((token) => api.unusual(token, { report, timeZone: phoneTimeZone(), fromCheckin })).catch(() => undefined);
  };

  // ---- Reminders and push (brief 6.3, 9.5) ----

  /** Asks the browser (her tap started this), subscribes, and tells the server. false = no push. */
  const turnOnPush = async (): Promise<boolean> => {
    const { publicKey } = await api.pushKey();
    if (!publicKey) return false;
    const sub = await push.subscribe(publicKey);
    if (sub === 'denied') return false;
    await authed((token) => api.pushSubscribe(token, sub));
    setPushHere(true);
    return true;
  };

  /** Where she goes after the account is created: the push question only if it makes sense here. */
  const afterCreated = (reminder: Registration['reminder'] | undefined): AuthView => {
    if (!reminder || reminder === 'none' || !push.supported()) return { view: 'account' };
    const permission = push.permission();
    if (permission === 'default') return { view: 'pushAsk' };
    // Already allowed for this site: subscribe without asking again.
    if (permission === 'granted') void turnOnPush().catch(() => undefined);
    return { view: 'account' };
  };

  /** Signing out on this phone stops its notifications too (shared phones). Best effort. */
  const forgetPushHere = async () => {
    if (!push.supported()) return;
    try {
      const endpoint = await push.unsubscribe();
      if (endpoint) await authed((token) => api.pushUnsubscribe(token, { endpoint }));
    } catch {
      // The server drops a dead subscription the first time a push to it fails.
    }
    setPushHere(false);
  };

  const openReminders = () => {
    setError(null);
    setAuth({ view: 'reminders' });
    if (push.supported()) void push.current().then((s) => setPushHere(s !== null), () => setPushHere(false));
  };

  /** Opens a sign-in link (#signin=…): on start, or when the link opens in a tab that is already on the app. */
  const openLink = async (token: string) => {
    // Take the token out of the address bar and history straight away.
    history.replaceState(null, '', location.pathname + location.search);
    setAuth({ view: 'verifying' });
    const registration = loadPending(storage);
    try {
      const r = await api.verifyLink(registration ? { token, registration } : { token });
      if (r.status === 'no_account') {
        // "Already started? Sign in" with no saved Snapshot: start at screen 2 (brief 9.4).
        setAuth({ view: 'none' });
        setDraft((d) => (d.history.length > 0 ? d : goForward(emptyDraft(), 'consent')));
        setError(t('signIn.noAccount'));
        return;
      }
      clearPending(storage);
      if (r.status === 'created') {
        // The stored draft is always the latest one (saved on every change).
        // The ticket is the one the account was created with, so the Snapshot goes to that account only.
        keepSavedSnapshot(storage, { ...loadDraft(storage), consentTicket: registration?.consentTicket });
        setDraft(emptyDraft());
        return signedIn(r.accessToken, afterCreated(registration?.reminder));
      }
      signedIn(r.accessToken);
      if (registration) {
        // She pressed Save, but the address already has an account (or the first answer from the
        // server got lost). The server stores the Snapshot only if the account has none yet;
        // otherwise it stays on the phone as before (DM-6: one Snapshot per account).
        const snap = { ...loadDraft(storage), consentTicket: registration.consentTicket };
        if (await sendSnapshot(snap)) {
          storage.removeItem(DRAFT_KEY);
          setDraft(emptyDraft());
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'consent_required') {
        // The screen-2 ticket expired: screen 2 again, then straight back to screen 16.
        setAuth({ view: 'none' });
        setDraft((d) => ({ ...goForward(d, 'consent'), consentHealth: false, consentTicket: undefined, resumeSave: true }));
        setError(t('signIn.consentExpired'));
        return;
      }
      const message =
        err instanceof ApiError && err.code === 'account_closed'
          ? t('signIn.accountClosed')
          : err instanceof ApiError && err.kind === 'server'
            ? t('signIn.linkInvalid')
            : errorText(err);
      setAuth({ view: 'signIn', email: registration?.email ?? '' });
      setError(message);
    }
  };

  // Open warnings, each time the account screen shows.
  useEffect(() => {
    if (auth.view === 'account' && accessToken.current) void loadWarnings();
  }, [auth.view]);

  useEffect(() => {
    const onHash = () => {
      const token = signInTokenFromHash(location.hash);
      if (token) void openLink(token);
    };
    addEventListener('hashchange', onHash);
    const token = signInTokenFromHash(location.hash);
    if (token) {
      void openLink(token);
    } else if (isMarkedSignedIn(storage)) {
      // Restore the session on start.
      void api.refresh().then(
        (s) => signedIn(s.accessToken),
        (err) => {
          // Offline: keep the flag and try again next time; otherwise the session has ended.
          if (!(err instanceof ApiError && err.kind === 'offline')) markSignedIn(storage, false);
          setAuth({ view: 'none' });
        },
      );
    }
    return () => removeEventListener('hashchange', onHash);
  }, []);

  const onContinue = () => {
    if (!canContinue(draft)) {
      if (draft.screen === 'save') {
        return setError(looksLikeEmail(draft.saveEmail) ? t('save.reminderRequired') : t('save.emailInvalid'));
      }
      setError(t('common.required'));
      return;
    }
    const topic = topicOfScreen(draft.screen);
    switch (draft.screen) {
      case 'consent':
        // Age check and a signed consent ticket in one call; the server stores nothing (rule 9).
        return withServer(async () => {
          const healthTextVersion = t('consent.textVersion');
          const r = await api.consentTicket({ age: draft.age!, healthTextVersion });
          if (r.exit) return exit(r.exit);
          if (!r.consentTicket) throw new ApiError('server', 'no ticket');
          const next = { ...draft, consentTextVersion: healthTextVersion, consentTicket: r.consentTicket, resumeSave: false };
          if (draft.resumeSave) {
            history.pushState(null, '');
            return setDraft(goForward(next, 'save'));
          }
          forward(next);
        });
      case 'save':
        return requestSaveLink();
      case 'safetyCheck':
        if (draft.safetyItems.length === 0) return forward({ ...draft, safetyNone: true });
        return withServer(async () => {
          const r = await api.entry({ safetyItems: draft.safetyItems });
          if (r.exit) return exit(r.exit);
          // The server found no exit for ticked items: not expected with valid rules.
          throw new ApiError('server', 'no exit for ticked items');
        });
      case 'safetyQuestion':
        if (draft.safetyAnswer === 'yes') {
          track({ name: 'safety_route', screen: 'crisis' });
          if (draft.onCloseAfterYes !== 'result_without_step') {
            // [PROVISIONAL] calm end (Ivana, 17 Dec 2026): crisis screen, then a calm screen with
            // Support and nothing else. The answers stay on the phone at 6a; when she comes back,
            // 6a is asked again if it still applies. Unknown setting: the calm end (the cautious one).
            setDraft({ ...draft, safetyAnswer: undefined, recheckSafety: true });
            setCalmEnd(true);
            return openOverlay('crisis');
          }
          // Crisis screen first; personalisation stops for this session (brief 8.2).
          forward({ ...draft, personalisationStoppedThisSession: true });
          return openOverlay('crisis');
        }
        return forward({ ...draft, recheckSafety: false });
      case 'tried':
        return withServer(async () => {
          const r = await api.checks({ chosenTopic: draft.chosenTopic!, answers: draft.answers });
          if (r.askQuietPlace === null) throw new ApiError('server', 'quiet place undecided');
          forward({
            ...draft,
            askQuietPlace: r.askQuietPlace,
            quietPlace: r.askQuietPlace ? draft.quietPlace : undefined,
          });
        });
    }
    if (topic === 'mood') {
      return withServer(async () => {
        const r = await api.checks({ chosenTopic: draft.chosenTopic!, answers: draft.answers });
        const show = r.safety.showSafetyQuestion;
        if (show === null) throw new ApiError('server', '6a undecided');
        if (show) track({ name: 'safety_route', screen: '6a' });
        forward({
          ...draft,
          showSafetyQuestion: show,
          onCloseAfterYes: r.safety.onCloseAfterYes,
          safetyAnswer: show ? draft.safetyAnswer : undefined,
        });
      });
    }
    forward(draft);
  };

  // Back after the calm end: ask the server again whether 6a still applies (Ivana, 17 Dec 2026).
  // Until it answers (or while offline) she sees 6a, the cautious screen.
  const recheckSafety = () =>
    withServer(async () => {
      const r = await api.checks({ chosenTopic: draft.chosenTopic!, answers: draft.answers });
      const show = r.safety.showSafetyQuestion;
      if (show === null) throw new ApiError('server', '6a undecided');
      const d = { ...draft, recheckSafety: false, showSafetyQuestion: show, onCloseAfterYes: r.safety.onCloseAfterYes };
      if (show) return setDraft(d);
      // No longer applies: the screen that follows 6a, as if 6a had not been shown.
      setDraft({ ...d, screen: nextScreen({ ...d, showSafetyQuestion: true }), safetyAnswer: undefined });
    });
  useEffect(() => {
    if (draft.screen === 'safetyQuestion' && draft.recheckSafety && !calmEnd && !overlay) void recheckSafety();
  }, [draft.screen, draft.recheckSafety, calmEnd, overlay]);

  // Result: compute on the server, nothing stored (brief 9.4).
  const loadResult = () =>
    withServer(async () => {
      const r = await api.score(scoreRequest(draft));
      setResult(r);
      setDraft((d) => withRecord(d, r));
    });
  /** Another card or another first topic (brief 5.5): full re-run. Until it arrives she keeps the card she has. */
  const rerun = (next: SnapshotDraft) =>
    withServer(async () => {
      const r = await api.score(scoreRequest(next));
      setResult(r);
      setDraft(withRecord(next, r));
    });
  const turnDown = (kind: 'tried_before' | 'not_for_me') => {
    if (result?.step) void rerun(rejectCard(draft, result.step.card.id, kind));
  };
  useEffect(() => {
    if (draft.screen === 'result' && !result && !exitType) void loadResult();
  }, [draft.screen]);

  // Overlays and exits come before the flow.
  if (overlay) {
    const close = () => history.back();
    if (overlay === 'crisis') {
      return (
        <Layout title={t('crisis.title')} screenKey="crisis">
          <Crisis onClose={close} />
        </Layout>
      );
    }
    if (overlay === 'notForMe' || (overlay === 'changeTopic' && result)) {
      return (
        <Layout title={t(`step.${overlay}Screen.title`)} screenKey={overlay} onBack={close}>
          {overlay === 'notForMe' ? (
            <NotForMe
              onPick={() => {
                turnDown('not_for_me');
                close();
              }}
            />
          ) : (
            <ChangeTopic
              result={result!}
              current={draft.chosenTopic!}
              onSubmit={(topic) => {
                if (topic !== draft.chosenTopic) void rerun({ ...draft, chosenTopic: topic });
                close();
              }}
            />
          )}
        </Layout>
      );
    }
    return (
      <Layout title={t(`${overlay}.title`)} eyebrow={overlay === 'approach' ? t('approach.eyebrow') : undefined} screenKey={overlay} onBack={close}>
        {overlay === 'support' ? <Support /> : overlay === 'approach' ? <Approach /> : <p>{t(`${overlay}.body`)}</p>}
      </Layout>
    );
  }

  if (calmEnd) {
    return (
      <Layout title={t('calmEnd.title')} screenKey="calmEnd">
        <p>{t('calmEnd.body')}</p>
        <p>
          <button type="button" class="link-button" onClick={() => openOverlay('support')}>
            {t('calmEnd.supportLink')}
          </button>
        </p>
      </Layout>
    );
  }

  if (exitType) {
    return (
      <Layout title={t(`exit.${exitType}.title`)} screenKey={`exit-${exitType}`} onOverlay={openOverlay}>
        <Exit type={exitType} onRestart={restart} />
      </Layout>
    );
  }

  if (auth.view === 'verifying') {
    return (
      <Layout title={t('signIn.verifying')} screenKey="verifying">
        <p aria-live="polite">{t('signIn.verifying')}</p>
      </Layout>
    );
  }

  if (auth.view === 'pushAsk') {
    const done = () => {
      setError(null);
      setAuth({ view: 'account' });
    };
    return (
      <Layout title={t('push.title')} screenKey="pushAsk" onOverlay={openOverlay}>
        <PushAsk busy={busy} onTurnOn={() => withServer(async () => (await turnOnPush(), done()))} onNotNow={done} />
        <ErrorNote message={error} />
      </Layout>
    );
  }

  if (auth.view === 'reminders') {
    return (
      <Layout
        title={t('reminders.title')}
        screenKey="reminders"
        onBack={() => setAuth({ view: 'account' })}
        onOverlay={openOverlay}
      >
        <ReminderSettings
          load={() => authed((token) => api.getReminder(token))}
          save={(u) => authed((token) => api.putReminder(token, u))}
          push={pushState(push.supported(), push.permission(), pushHere)}
          onTurnOnPush={async () => void (await turnOnPush())}
          errorText={errorText}
        />
      </Layout>
    );
  }

  if (auth.view === 'checkin') {
    const v = auth;
    return (
      <Layout
        title={t(v.form.dayNumber === 1 ? 'checkin.titleFirst' : 'checkin.title')}
        screenKey="checkin"
        onBack={() => {
          setError(null);
          setAuth({ view: 'account' });
        }}
        onOverlay={openOverlay}
      >
        <CheckinScreen
          form={v.form}
          answers={v.answers}
          editing={v.editing}
          busy={busy}
          error={error}
          onChange={(answers) => {
            setError(null);
            setAuth({ ...v, answers });
          }}
          onSave={() => saveTodayCheckin(v)}
          onUnusual={(bleeding) => {
            setError(null);
            setAuth({ view: 'unusual', back: v, ...(bleeding ? { initial: 'bleeding' as const } : {}) });
            if (bleeding) reportUnusual('bleeding', true);
          }}
        />
      </Layout>
    );
  }

  if (auth.view === 'afterCheckin') {
    const v = auth;
    const done = () => {
      setError(null);
      setAuth({ view: 'account' });
    };
    return (
      <Layout title={afterTitle(v.after, v.safetyPending)} eyebrow={v.after ? t('checkin.after.eyebrow') : undefined} screenKey={v.safetyPending ? 'safetyAgain' : 'afterCheckin'} onOverlay={openOverlay}>
        <AfterCheckinScreen
          after={v.after}
          triedStep={v.triedStep}
          safetyPending={v.safetyPending}
          offlineWarning={v.offlineWarning}
          onSafetyAnswer={(a) => answerSafetyAgain(v, a)}
          busy={busy}
          error={error}
          onDone={done}
        />
      </Layout>
    );
  }

  if (auth.view === 'unusual') {
    const v = auth;
    const back = () => {
      setError(null);
      setAuth(v.back ?? { view: 'account' });
    };
    return (
      <Layout title={t('checkin.unusual.title')} screenKey="unusual" onBack={back} onOverlay={openOverlay}>
        <UnusualScreen
          initial={v.initial}
          onReport={(report) => {
            if (v.initial !== report || report !== 'bleeding') reportUnusual(report, v.back !== null);
            if (v.back) setAuth({ ...v, back: { ...v.back, answers: { ...v.back.answers, unusualReport: report } } });
          }}
          onDone={back}
        />
      </Layout>
    );
  }

  if (auth.view === 'account') {
    const out = (all: boolean) =>
      withServer(async () => {
        // Last try to send a Snapshot still waiting here, so it doesn't stay on a shared phone.
        await sendSavedSnapshot();
        await forgetPushHere();
        await (all ? authed((token) => api.signOutAll(token)) : api.signOut());
        signedOut();
      });
    return (
      <Layout title={t('account.title')} screenKey="account" onOverlay={openOverlay}>
        <AccountHome
          onReminders={openReminders}
          onSignOut={() => out(false)}
          onSignOutAll={() => out(true)}
          onCheckin={openCheckin}
          onUnusual={() => {
            setError(null);
            setAuth({ view: 'unusual', back: null });
          }}
          warnings={warnings}
          onCloseWarning={(w) => {
            setWarnings((list) => list.filter((x) => x !== w));
            void authed((token) => api.closeWarning(token, w)).catch(() => undefined);
          }}
          busy={busy}
        />
        <ErrorNote message={error} />
      </Layout>
    );
  }

  if (auth.view === 'signIn') {
    const { email } = auth;
    const submit = () => (looksLikeEmail(email) ? sendLink(email, 'signIn') : setError(t('save.emailInvalid')));
    return (
      <Layout
        title={t('signIn.title')}
        screenKey="signIn"
        onBack={() => {
          setError(null);
          setAuth({ view: 'none' });
        }}
        onOverlay={openOverlay}
      >
        <SignIn
          email={email}
          onInput={(v) => {
            setError(null);
            setAuth({ view: 'signIn', email: v });
          }}
        />
        <div class="actions">
          <ErrorNote message={error} />
          <PrimaryButton onClick={submit} busy={busy}>
            {t('signIn.submit')}
          </PrimaryButton>
        </div>
      </Layout>
    );
  }

  if (auth.view === 'checkEmail') {
    const { email, from } = auth;
    return (
      <Layout title={t('checkEmail.title')} screenKey="checkEmail" onOverlay={openOverlay}>
        <CheckEmail
          email={email}
          notice={notice}
          onResend={() =>
            withServer(async () => {
              await api.emailLink({ email });
              setNotice(t('checkEmail.resent'));
            })
          }
          onOtherEmail={() => {
            setNotice(null);
            setAuth(from === 'save' ? { view: 'none' } : { view: 'signIn', email: '' });
          }}
        />
        <ErrorNote message={error} />
      </Layout>
    );
  }

  const props = { draft, update };
  const topic = topicOfScreen(draft.screen);
  const back =
    draft.history.length > 0
      ? () => {
          setError(null);
          setResult(null);
          setDraft(goBack(draft));
        }
      : undefined;

  let title: string;
  let eyebrow: string | undefined;
  let body;
  switch (draft.screen) {
    case 'welcome':
      title = t('welcome.title');
      eyebrow = t('welcome.eyebrow');
      body = (
        <S.Welcome
          onSignIn={() => {
            setError(null);
            setAuth({ view: 'signIn', email: '' });
          }}
        />
      );
      break;
    case 'consent':
      title = t('consent.title');
      body = <S.Consent {...props} onPrivacy={() => openOverlay('privacy')} />;
      break;
    case 'safetyCheck':
      title = t('safetyCheck.title');
      body = <S.SafetyCheck {...props} />;
      break;
    case 'topic':
      title = t('topic.title');
      body = <S.Topic {...props} />;
      break;
    case 'safetyQuestion':
      title = t('safetyQuestion.title');
      body = <S.SafetyQuestion {...props} />;
      break;
    case 'aboutYou':
      title = t('aboutYou.title');
      body = <S.AboutYou {...props} />;
      break;
    case 'medicines':
      title = t('medicines.title');
      body = <S.Medicines {...props} />;
      break;
    case 'tried':
      title = t('tried.title');
      body = <S.Tried {...props} />;
      break;
    case 'fitsLife':
      title = t('fitsLife.title');
      body = <S.FitsLife {...props} />;
      break;
    case 'result':
      title = t('result.title');
      body = result ? (
        <>
          <Result result={result} draft={draft} onSupport={() => openOverlay('support')} />
          {result.step ? (
            <StepSection
              step={result.step}
              afterRejection={draft.rejected.length > 0}
              busy={busy}
              error={error}
              onTry={() => forward(draft)}
              onTriedBefore={() => turnDown('tried_before')}
              onNotForMe={() => openOverlay('notForMe')}
              onNotThisEither={() => turnDown('not_for_me')}
              onChangeTopic={() => openOverlay('changeTopic')}
            />
          ) : (
            <div class="actions">
              <PrimaryButton onClick={() => forward(draft)}>{t('result.save')}</PrimaryButton>
            </div>
          )}
        </>
      ) : (
        <>
          {busy && <p aria-live="polite">{t('result.loading')}</p>}
          <ErrorNote message={error} />
          {error && <PrimaryButton onClick={loadResult}>{t('common.retry')}</PrimaryButton>}
        </>
      );
      break;
    case 'save':
      title = t('save.title');
      body = <Save {...props} onOverlay={openOverlay} />;
      break;
    default:
      title = t('snapshot.leadIn');
      eyebrow = t('statements.part', {
        n: String(topicOrder(draft.chosenTopic!).indexOf(topic!) + 1),
        topic: t(`snapshot.topics.${topic}`),
      });
      body = <S.Statements {...props} topic={topic!} />;
  }

  return (
    <Layout title={title} eyebrow={eyebrow} screenKey={draft.screen} onBack={back} onOverlay={openOverlay}>
      {body}
      {draft.screen !== 'result' && (
        <div class="actions">
          <ErrorNote message={error} />
          <PrimaryButton onClick={onContinue} busy={busy} disabled={draft.screen === 'consent' && !draft.consentHealth}>
            {t(continueLabel(draft))}
          </PrimaryButton>
        </div>
      )}
    </Layout>
  );
}
