// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { ApiError, type Api, type CheckinForm } from '../src/api.js';
import { FORM_KEY, OUTBOX_KEY, SAFETY_OUTBOX_KEY } from '../src/outbox.js';
import { setAnalyticsSender } from '../src/analytics.js';
import { t } from '../src/copy.js';
import { DRAFT_KEY } from '../src/storage.js';
import { emptyDraft } from '../src/flow.js';
import { PENDING_SAVE_KEY, SAVED_SNAPSHOT_KEY, SIGNED_IN_KEY } from '../src/session.js';
import type { ScoreResponse, SnapshotDraft } from '../src/types.js';
import type { PushClient, PushPermission } from '../src/push.js';

const SUB = { endpoint: 'https://push.example/device-1', keys: { p256dh: 'p', auth: 'a' } };

/** A phone that can show notifications; the browser prompt answers `answer`. */
function fakePush(start: PushPermission = 'default', answer: 'granted' | 'denied' = 'granted') {
  let permission: PushPermission = start;
  let subscribed = false;
  const push: PushClient = {
    supported: () => true,
    permission: () => permission,
    subscribe: vi.fn(async () => {
      if (permission === 'default') permission = answer;
      if (permission !== 'granted') return 'denied' as const;
      subscribed = true;
      return SUB;
    }),
    current: vi.fn(async () => (subscribed ? SUB : null)),
    unsubscribe: vi.fn(async () => {
      const had = subscribed;
      subscribed = false;
      return had ? SUB.endpoint : null;
    }),
  };
  return push;
}

const sleepForm: CheckinForm = {
  localDate: '2027-02-02',
  dayNumber: 2,
  topic: 'sleep',
  cardId: 'C06',
  cardTitle: 'Breathe slowly',
  triedWhen: 'yesterday',
  dayRating: ['very_low', 'low', 'ok', 'good', 'very_good'],
  tried: ['yes', 'partly', 'no'],
  barrierWhenTried: 'no',
  barriers: ['time', 'energy', 'space_or_privacy', 'forgot', 'didnt_feel_right'],
  topicOptions: ['awful', 'poor', 'ok', 'good'],
  wakings: { options: ['no', 'once', 'a_few_times', 'many_times'], reasonsFromValue: 1 },
  reasons: ['felt_hot', 'mind_busy', 'bad_dream', 'needed_toilet', 'aches_discomfort', 'someone_something_else', 'not_sure'],
  cardQuestion: { timing: 'next', options: ['easier', 'same', 'harder'], question: 'Last night, did you feel calmer?', labels: ['Calmer', 'Same', 'More restless'] },
  otherTopics: ['mood', 'focus', 'body'],
  otherTopicOptions: { mood: ['low', 'up_and_down', 'steady', 'good'], focus: ['hard', 'patchy', 'ok', 'good'], body: ['hard', 'uncomfortable', 'ok', 'good'] },
  extras: ['unusual_bleeding'],
};

const score: ScoreResponse = {
  stored: false,
  safety: { safetyRulesVersion: 'safety-test', showSafetyQuestion: true, doctorWarning: true },
  rulesVersion: 'rules-test',
  topicOrder: ['mood', 'sleep', 'focus', 'body'],
  areaWords: { mood: 'a_lot', sleep: 'a_little', focus: 'not_much', body: 'quite_a_bit' },
  herWords: ['m3', 'm4'],
  mostOften: { mood: 'm3', sleep: null, focus: null, body: 'b2' },
  unanswered: [],
  pattern: 'stretched_thin',
  links: ['not_yourself_and_doubting'],
  framedTopic: { topic: 'mood' },
  step: null,
  record: 'v1.sealed-1',
};

function offlineSafety(recent: { localDate: string; dayRating: number }[] = [], lastSafetyQuestionOn: string | null = null) {
  return {
    safetyRulesVersion: 'safety-checkin-test',
    veryLowStreak: { warning: 'very_low_streak', dayRatingAtMost: 0, length: 3, withinDays: 7, askSafetyQuestion: true, safetyQuestionRepeatDays: 7 },
    recent,
    lastSafetyQuestionOn,
  };
}

function fakeApi(over: Partial<Api> = {}): Api & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    entry: vi.fn(async (b: Parameters<Api['entry']>[0]) => {
      calls.push('entry');
      if (b.age !== undefined) return { stored: false as const, entryRulesVersion: 'e', exit: b.age < 38 ? 'age' : null };
      return { stored: false as const, entryRulesVersion: 'e', exit: 'see_doctor_first' };
    }),
    checks: vi.fn(async (b: Parameters<Api['checks']>[0]) => {
      calls.push('checks');
      const m3 = b.answers.m3;
      return {
        stored: false as const,
        safety: {
          safetyRulesVersion: 's',
          showSafetyQuestion: m3 === undefined ? null : m3 === 'often' || m3 === 'almostAlways',
          onCloseAfterYes: 'calm_end' as const,
        },
        rulesVersion: 'r',
        askQuietPlace: b.answers.s2 === undefined ? null : true,
      };
    }),
    score: vi.fn(async () => {
      calls.push('score');
      return score;
    }),
    consentTicket: vi.fn(async (b: Parameters<Api['consentTicket']>[0]) => {
      calls.push('consentTicket');
      const exit = b.age < 38 ? 'age' : null;
      return { stored: false as const, exit, consentTicket: exit ? null : `ticket-${calls.length}` };
    }),
    emailLink: vi.fn(async () => {
      calls.push('emailLink');
    }),
    verifyLink: vi.fn(async () => {
      calls.push('verifyLink');
      return { status: 'created' as const, accessToken: 'access-1', accessExpiresAt: new Date().toISOString() };
    }),
    saveSnapshot: vi.fn(async () => {
      calls.push('saveSnapshot');
      return { stored: true as const, alreadySaved: false };
    }),
    refresh: vi.fn(async () => {
      calls.push('refresh');
      return { accessToken: 'access-2', accessExpiresAt: new Date().toISOString() };
    }),
    signOut: vi.fn(async () => {
      calls.push('signOut');
    }),
    signOutAll: vi.fn(async () => {
      calls.push('signOutAll');
    }),
    pushKey: vi.fn(async () => {
      calls.push('pushKey');
      return { publicKey: 'BPublicKey' };
    }),
    getReminder: vi.fn(async () => {
      calls.push('getReminder');
      return { slot: 'morning' as const, localTime: null, channel: 'push' as const, hasPushSubscription: false };
    }),
    putReminder: vi.fn(async (_token: string, body: Parameters<Api['putReminder']>[1]) => {
      calls.push('putReminder');
      return { ...body, localTime: body.slot === 'none' ? null : body.localTime, hasPushSubscription: false };
    }),
    pushSubscribe: vi.fn(async () => {
      calls.push('pushSubscribe');
    }),
    pushUnsubscribe: vi.fn(async () => {
      calls.push('pushUnsubscribe');
    }),
    checkinToday: vi.fn(async () => {
      calls.push('checkinToday');
      return { form: sleepForm, saved: null, dayTimeZone: 'Asia/Manila', offlineSafety: offlineSafety() };
    }),
    saveCheckin: vi.fn(async (_t: string, localDate: string) => {
      calls.push('saveCheckin');
      return { stored: true as const, localDate, dayNumber: 2, edited: false, after: { safety: { askSafetyQuestion: false, warnings: [] }, pattern: null, offer: false } };
    }),
    safetyQuestion: vi.fn(async () => {
      calls.push('safetyQuestion');
    }),
    warnings: vi.fn(async () => {
      calls.push('warnings');
      return { warnings: [] };
    }),
    closeWarning: vi.fn(async () => {
      calls.push('closeWarning');
    }),
    unusual: vi.fn(async () => {
      calls.push('unusual');
    }),
    ...over,
  };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tick = (label: string) => fireEvent.click(screen.getByLabelText(label));
const cont = () => click(t('common.continue'));
/** The line above the title, for example "Part 1 of 4 · Mood & anxiety". */
const eyebrow = () => document.querySelector('.eyebrow')?.textContent;
const part = (n: number, topic: string) => t('statements.part', { n: String(n), topic: t(`snapshot.topics.${topic}`) });
const topicOption = (topic: string) => `${t(`snapshot.topics.${topic}`)} ${t(`topic.subtitles.${topic}`)}`;
const heading = () => screen.getByRole('heading', { level: 1 }).textContent;

/** Answers every statement on the current topic screen with one answer. */
function answerTopic(answer: string) {
  const groups = screen.getAllByRole('group');
  for (const g of groups) {
    const radio = Array.from(g.querySelectorAll('input[type=radio]')).find(
      (r) => r.parentElement?.textContent === t(`snapshot.answers.${answer}`),
    );
    if (radio) fireEvent.click(radio);
  }
}

async function throughConsentAndSafetyCheck(storage: Storage) {
  click(t('welcome.start'));
  fireEvent.input(screen.getByLabelText(t('consent.title')), { target: { value: '47' } });
  tick(t('consent.healthLabel'));
  cont();
  await waitFor(() => expect(heading()).toBe(t('safetyCheck.title')));
  click(t('safetyCheck.none'));
  await waitFor(() => expect(heading()).toBe(t('topic.title')));
  return storage;
}

let events: unknown[];
beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
  events = [];
  setAnalyticsSender((e) => events.push(e));
});
afterEach(cleanup);

describe('entry and exits (brief 8.1, CLAUDE.md rule 9)', () => {
  it('has no way forward without consent', () => {
    render(<App api={fakeApi()} storage={localStorage} />);
    click(t('welcome.start'));
    fireEvent.input(screen.getByLabelText(t('consent.title')), { target: { value: '47' } });
    const button = () => screen.getByRole('button', { name: t('common.continue') }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    tick(t('consent.healthLabel'));
    expect(button().disabled).toBe(false);
    expect(heading()).toBe(t('consent.title'));
  });

  it('screen 2: the − / + buttons change the age; an empty age does not go on', () => {
    render(<App api={fakeApi()} storage={localStorage} />);
    click(t('welcome.start'));
    tick(t('consent.healthLabel'));
    cont();
    expect(screen.getByRole('alert').textContent).toBe(t('common.required'));
    const age = () => (screen.getByLabelText(t('consent.title')) as HTMLInputElement).value;
    click(t('consent.ageMore'));
    expect(age()).toBe('38');
    click(t('consent.ageMore'));
    click(t('consent.ageMore'));
    click(t('consent.ageLess'));
    expect(age()).toBe('39');
  });

  it('age exit clears local answers and logs only exit_shown with its type', async () => {
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    click(t('welcome.start'));
    fireEvent.input(screen.getByLabelText(t('consent.title')), { target: { value: '30' } });
    tick(t('consent.healthLabel'));
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull();
    cont();
    await waitFor(() => expect(heading()).toBe(t('exit.age.title')));
    expect(localStorage.length).toBe(0);
    expect(events).toEqual([{ name: 'exit_shown', type: 'age' }]);
  });

  it('a ticked safety-check item exits and clears everything', async () => {
    render(<App api={fakeApi()} storage={localStorage} />);
    click(t('welcome.start'));
    fireEvent.input(screen.getByLabelText(t('consent.title')), { target: { value: '47' } });
    tick(t('consent.healthLabel'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('safetyCheck.title')));
    tick(t('safetyCheck.items.weight_loss_or_lump'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('exit.see_doctor_first.title')));
    expect(localStorage.length).toBe(0);
    expect(events).toEqual([{ name: 'exit_shown', type: 'see_doctor_first' }]);
  });
});

describe('Snapshot journey', () => {
  it('6a "Yes" with the calm end: crisis screen, then a calm screen with Support only; coming back asks 6a again', async () => {
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    await throughConsentAndSafetyCheck(localStorage);
    tick(topicOption('mood'));
    cont();
    answerTopic('often');
    cont();
    await waitFor(() => expect(heading()).toBe(t('safetyQuestion.title')));
    tick(t('safetyQuestion.options.yes'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('crisis.title')));
    expect(document.querySelectorAll('a[href^="tel:"]').length).toBeGreaterThan(0);
    click(t('crisis.close'));
    await waitFor(() => expect(heading()).toBe(t('calmEnd.title')));
    // Nothing else: no continue, no result, no step, no offer.
    expect(screen.queryByText(t('common.continue'))).toBeNull();
    expect(api.score).not.toHaveBeenCalled();
    expect(screen.getByText(t('calmEnd.supportLink'))).toBeTruthy();
    // Her answers stay on the phone, on 6a, without the "Yes".
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY)!) as SnapshotDraft;
    expect(saved.screen).toBe('safetyQuestion');
    expect(saved.safetyAnswer).toBeUndefined();
    expect(saved.answers.m3).toBe('often');

    // She comes back: the server is asked again and 6a still applies.
    cleanup();
    const checksBefore = (api.checks as ReturnType<typeof vi.fn>).mock.calls.length;
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect((api.checks as ReturnType<typeof vi.fn>).mock.calls.length).toBe(checksBefore + 1));
    expect(heading()).toBe(t('safetyQuestion.title'));
    tick(t('safetyQuestion.options.no'));
    cont();
    await waitFor(() => expect(eyebrow()).toBe(part(2, 'sleep')));
  });

  it('coming back after the calm end skips 6a when it no longer applies', async () => {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        ...emptyDraft(),
        screen: 'safetyQuestion',
        history: ['welcome', 'consent', 'safetyCheck', 'topic', 'statements:mood'],
        consentHealth: true,
        age: 47,
        safetyNone: true,
        chosenTopic: 'mood',
        answers: { m1: 'never', m2: 'never', m3: 'sometimes', m4: 'never' },
        showSafetyQuestion: true,
        recheckSafety: true,
      } satisfies SnapshotDraft),
    );
    render(<App api={fakeApi()} storage={localStorage} />);
    await waitFor(() => expect(eyebrow()).toBe(part(2, 'sleep')));
  });

  it('asks 6a after Mood, opens the crisis screen on "Yes", then shows the result with safety first (result without step setting)', async () => {
    const base = fakeApi();
    const api = fakeApi({
      checks: vi.fn(async (b: Parameters<Api['checks']>[0]) => {
        const r = await base.checks(b);
        return { ...r, safety: { ...r.safety, onCloseAfterYes: 'result_without_step' as const } };
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await throughConsentAndSafetyCheck(localStorage);

    tick(topicOption('mood'));
    cont();
    expect(eyebrow()).toBe(part(1, 'mood'));
    answerTopic('almostAlways');
    cont();
    await waitFor(() => expect(heading()).toBe(t('safetyQuestion.title')));

    tick(t('safetyQuestion.options.yes'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('crisis.title')));
    // Never blank: the emergency number from the built-in list is shown.
    expect(screen.getByText(t('crisis.body'))).toBeTruthy();
    expect(document.querySelectorAll('a[href^="tel:"]').length).toBeGreaterThan(0);
    // happy-dom's history.back is async; the popstate closes the crisis screen.
    click(t('crisis.close'));
    await waitFor(() => expect(eyebrow()).toBe(part(2, 'sleep')));

    for (const _ of ['sleep', 'focus', 'body']) {
      answerTopic('never');
      cont();
    }
    expect(heading()).toBe(t('aboutYou.title'));
    tick(t('aboutYou.periods.options.regular'));
    tick(t('aboutYou.roles.options.none'));
    cont();
    tick(t('medicines.options.prefer_not_to_say'));
    cont();
    tick(t('tried.items.writing'));
    cont();
    expect(screen.getByRole('alert').textContent).toBe(t('common.required'));
    tick(t('tried.outcomes.helped'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('fitsLife.title')));
    tick(t('fitsLife.time.options.5'));
    tick(t('fitsLife.energy.options.low'));
    tick(t('fitsLife.quiet.options.notReally'));
    click(t('fitsLife.submit'));

    await waitFor(() => expect(screen.getByText(t('snapshot.patterns.stretched_thin.name'))).toBeTruthy());
    const text = document.body.textContent!;
    expect(text.indexOf(t('result.doctorWarning'))).toBeLessThan(text.indexOf(t('snapshot.patterns.stretched_thin.name')));
    expect(text).toContain(t('snapshot.areaWords.a_lot'));
    expect(text).toContain(t('snapshot.statements.m3'));
    expect(text).toContain('Most often, I feel low or tearful.');
    expect(text).toContain('Most often, my joints or muscles ache.');
    expect(screen.getByText(t('result.startingHere')).closest('dt')!.textContent).toContain(t('snapshot.topics.mood'));
    expect(text).toContain(t('snapshot.links.not_yourself_and_doubting'));
    // Words only, never numbers (no topic scores are sent or shown).
    expect(text).not.toMatch(/\b(1[0-2]|[0-9]) ?\/ ?12\b/);
    expect(api.score).toHaveBeenCalledWith({
      chosenTopic: 'mood',
      answers: expect.objectContaining({ m3: 'almostAlways', s1: 'never' }),
      roles: ['none'],
    });
  });

  it('keeps progress after a refresh (brief 4.1)', async () => {
    render(<App api={fakeApi()} storage={localStorage} />);
    await throughConsentAndSafetyCheck(localStorage);
    tick(topicOption('sleep'));
    cont();
    cleanup();
    render(<App api={fakeApi()} storage={localStorage} />);
    expect(eyebrow()).toBe(part(1, 'sleep'));
    click(t('common.back'));
    expect((screen.getByLabelText(topicOption('sleep')) as HTMLInputElement).checked).toBe(true);
  });

  it('offline: stays on the screen with a retry message, never guesses 6a', async () => {
    const api = fakeApi({
      checks: vi.fn(async () => {
        throw new ApiError('offline', 'network');
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await throughConsentAndSafetyCheck(localStorage);
    tick(topicOption('mood'));
    cont();
    answerTopic('often');
    cont();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t('common.offline')));
    expect(eyebrow()).toBe(part(1, 'mood'));
  });
});

describe('screen 16 and sign-in (brief 9.4)', () => {
  const TOKEN = 'tok_0123456789abcdefABCDEF';
  const fill = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } });

  /** A finished Snapshot on the phone, on the result screen. */
  function finishedDraft(over: Partial<SnapshotDraft> = {}): SnapshotDraft {
    return {
      ...emptyDraft(),
      screen: 'result',
      history: ['welcome', 'consent', 'safetyCheck', 'topic'],
      age: 47,
      consentHealth: true,
      consentTicket: 'ticket-from-screen-2',
      safetyNone: true,
      chosenTopic: 'mood',
      answers: { m1: 'often' },
      roles: ['none'],
      periods: 'changing',
      medicines: ['hrt'],
      tried: { writing: 'helped', supplements: null },
      time: '15',
      energy: 'low',
      quietPlace: 'notReally',
      record: 'v1.sealed-0',
      ...over,
    };
  }

  it('the result leads to screen 16; nothing is pre-selected and the email and reminder are required', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(finishedDraft()));
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(screen.getByText(t('snapshot.patterns.stretched_thin.name'))).toBeTruthy());
    click(t('result.save'));
    expect(heading()).toBe(t('save.title'));

    const radios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name=reminder]'));
    expect(radios).toHaveLength(3);
    expect(radios.some((r) => r.checked)).toBe(false);
    expect((screen.getByLabelText(t('save.marketingLabel')) as HTMLInputElement).checked).toBe(false);
    expect(document.body.textContent).toContain(t('save.termsBefore').trim());

    click(t('save.submit'));
    expect(screen.getByRole('alert').textContent).toBe(t('save.emailInvalid'));
    fill(t('save.emailLabel'), ' maria@example.com ');
    click(t('save.submit'));
    expect(screen.getByRole('alert').textContent).toBe(t('save.reminderRequired'));
    tick(t('save.reminder.none'));
    click(t('save.submit'));

    await waitFor(() => expect(heading()).toBe(t('checkEmail.title')));
    expect(document.body.textContent).toContain('maria@example.com');
    expect(api.emailLink).toHaveBeenCalledWith({ email: 'maria@example.com' });
    const pending = JSON.parse(localStorage.getItem(PENDING_SAVE_KEY)!);
    expect(pending).toMatchObject({
      email: 'maria@example.com',
      consentTicket: 'ticket-from-screen-2',
      termsTextVersion: t('save.termsTextVersion'),
      marketing: { given: false, textVersion: t('save.marketingTextVersion') },
      reminder: 'none',
    });
    expect(typeof pending.timeZone).toBe('string');
    // No answer goes with the account request.
    expect(JSON.stringify(pending)).not.toContain('often');
  });

  it('opening the link creates the account, takes the token out of the address, and signs her in', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(finishedDraft({ screen: 'save' })));
    localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify({ email: 'maria@example.com', consentTicket: 'tk' }));
    history.replaceState(null, '', `/#signin=${TOKEN}`);
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    expect(location.hash).toBe('');
    expect(api.verifyLink).toHaveBeenCalledWith({ token: TOKEN, registration: { email: 'maria@example.com', consentTicket: 'tk' } });
    expect(localStorage.getItem(PENDING_SAVE_KEY)).toBeNull();
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBe('1');
    // The answers and the decision record go to the account, under the ticket it was created with.
    await waitFor(() => expect(localStorage.getItem(SAVED_SNAPSHOT_KEY)).toBeNull());
    expect(api.saveSnapshot).toHaveBeenCalledTimes(1);
    expect(api.saveSnapshot).toHaveBeenCalledWith('access-1', {
      consentTicket: 'tk',
      record: 'v1.sealed-0',
      rejected: [],
      chosenTopic: 'mood',
      answers: { m1: 'often' },
      roles: ['none'],
      periods: 'changing',
      treatments: ['hrt'],
      tried: { writing: 'helped', supplements: null },
      fitsLife: { minutes: 15, energy: 'low', quietPlace: false },
    });
    // No copy of her answers is left on the phone.
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain('often');
  });

  const openSaveLink = (over: Partial<SnapshotDraft> = {}) => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(finishedDraft({ screen: 'save', ...over })));
    localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify({ email: 'maria@example.com', consentTicket: 'tk' }));
    history.replaceState(null, '', `/#signin=${TOKEN}`);
  };

  it('if the connection drops after the account is created, the Snapshot waits and is sent when it returns', async () => {
    openSaveLink({ safetyAnswer: 'no' });
    let online = false;
    const api = fakeApi({
      saveSnapshot: vi.fn(async () => {
        if (!online) throw new ApiError('offline', 'network');
        return { stored: true as const, alreadySaved: false };
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(api.saveSnapshot).toHaveBeenCalledTimes(1));
    expect(heading()).toBe(t('account.title'));
    expect(JSON.parse(localStorage.getItem(SAVED_SNAPSHOT_KEY)!).answers).toEqual({ m1: 'often' });
    // Her answer to 6a is not kept with the Snapshot (Ivana, 28 Dec 2026).
    expect(JSON.parse(localStorage.getItem(SAVED_SNAPSHOT_KEY)!)).not.toHaveProperty('safetyAnswer');
    online = true;
    dispatchEvent(new Event('online'));
    await waitFor(() => expect(localStorage.getItem(SAVED_SNAPSHOT_KEY)).toBeNull());
    expect(api.saveSnapshot).toHaveBeenCalledTimes(2);
  });

  it('a record the server cannot use is computed again and sent once more', async () => {
    openSaveLink();
    const api = fakeApi({
      saveSnapshot: vi.fn(async (_t: string, body: Parameters<Api['saveSnapshot']>[1]) => {
        if (body.record === 'v1.sealed-0') throw new ApiError('server', 'status 409', 'record_invalid', 409);
        return { stored: true as const, alreadySaved: false };
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(api.saveSnapshot).toHaveBeenCalledTimes(2));
    expect(api.score).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(localStorage.getItem(SAVED_SNAPSHOT_KEY)).toBeNull());
  });

  it('saving with an address that already has a Snapshot keeps the new one on the phone', async () => {
    openSaveLink();
    const api = fakeApi({
      verifyLink: vi.fn(async () => ({ status: 'signed_in' as const, accessToken: 'access-1', accessExpiresAt: '' })),
      saveSnapshot: vi.fn(async () => {
        throw new ApiError('server', 'status 409', 'snapshot_exists', 409);
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(api.saveSnapshot).toHaveBeenCalledTimes(1));
    expect(heading()).toBe(t('account.title'));
    expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).answers).toEqual({ m1: 'often' });
  });

  it('a plain sign-in never sends a Snapshot she did not save', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(finishedDraft()));
    history.replaceState(null, '', `/#signin=${TOKEN}`);
    const api = fakeApi({ verifyLink: vi.fn(async () => ({ status: 'signed_in' as const, accessToken: 'access-1', accessExpiresAt: '' })) });
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    expect(api.saveSnapshot).not.toHaveBeenCalled();
  });

  it('"Already started? Sign in" sends a link; an unknown address starts at screen 2', async () => {
    const api = fakeApi({
      verifyLink: vi.fn(async () => ({ status: 'no_account' as const })),
    });
    render(<App api={api} storage={localStorage} />);
    click(t('welcome.signIn'));
    expect(heading()).toBe(t('signIn.title'));
    fill(t('save.emailLabel'), 'new@example.com');
    click(t('signIn.submit'));
    await waitFor(() => expect(heading()).toBe(t('checkEmail.title')));
    expect(api.emailLink).toHaveBeenCalledWith({ email: 'new@example.com' });
    cleanup();

    history.replaceState(null, '', `/#signin=${TOKEN}`);
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('consent.title')));
    expect(api.verifyLink).toHaveBeenCalledWith({ token: TOKEN });
    expect(screen.getByRole('alert').textContent).toBe(t('signIn.noAccount'));
  });

  it('an expired screen-2 consent shows screen 2 again, then goes straight back to screen 16', async () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(finishedDraft({ screen: 'save', saveEmail: 'maria@example.com', saveReminder: 'morning' })));
    localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify({ email: 'maria@example.com', consentTicket: 'old' }));
    history.replaceState(null, '', `/#signin=${TOKEN}`);
    const api = fakeApi({
      verifyLink: vi.fn(async () => {
        throw new ApiError('server', 'status 409', 'consent_required', 409);
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('consent.title')));
    expect(screen.getByRole('alert').textContent).toBe(t('signIn.consentExpired'));
    expect((screen.getByLabelText(t('consent.healthLabel')) as HTMLInputElement).checked).toBe(false);
    tick(t('consent.healthLabel'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('save.title')));
    click(t('save.submit'));
    await waitFor(() => expect(heading()).toBe(t('checkEmail.title')));
    expect(JSON.parse(localStorage.getItem(PENDING_SAVE_KEY)!).consentTicket).toMatch(/^ticket-/);
  });

  it('a used or expired link goes to sign-in with a message', async () => {
    history.replaceState(null, '', `/#signin=${TOKEN}`);
    const api = fakeApi({
      verifyLink: vi.fn(async () => {
        throw new ApiError('server', 'status 400', 'invalid_link', 400);
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('signIn.title')));
    expect(screen.getByRole('alert').textContent).toBe(t('signIn.linkInvalid'));
  });

  it('restores the session on start and signs out', async () => {
    localStorage.setItem(SIGNED_IN_KEY, '1');
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    expect(api.refresh).toHaveBeenCalled();
    click(t('account.signOutAll'));
    await waitFor(() => expect(heading()).toBe(t('welcome.title')));
    expect(api.signOutAll).toHaveBeenCalledWith('access-2');
    expect(localStorage.getItem(SIGNED_IN_KEY)).toBeNull();
  });

  it('makes no auth call for a visitor who never signed in', () => {
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    expect(heading()).toBe(t('welcome.title'));
    expect(api.calls).toEqual([]);
  });

  it('an exit also clears a pending save', async () => {
    localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify({ email: 'x@example.com' }));
    render(<App api={fakeApi()} storage={localStorage} />);
    click(t('welcome.start'));
    fill(t('consent.title'), '30');
    tick(t('consent.healthLabel'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('exit.age.title')));
    expect(localStorage.length).toBe(0);
  });
});

describe('reminders and push permission after saving (brief 6.3, 9.5)', () => {
  const TOKEN = 'tok_0123456789abcdefABCDEF';

  function openLinkAfterSave(reminder: 'morning' | 'evening' | 'none') {
    localStorage.setItem(PENDING_SAVE_KEY, JSON.stringify({ email: 'maria@example.com', consentTicket: 'tk', reminder }));
    history.replaceState(null, '', `/#signin=${TOKEN}`);
  }

  it('asks for push only after she chose a time, and only when she taps', async () => {
    openLinkAfterSave('evening');
    const api = fakeApi();
    const push = fakePush();
    render(<App api={api} storage={localStorage} push={push} />);
    await waitFor(() => expect(heading()).toBe(t('push.title')));
    expect(push.subscribe).not.toHaveBeenCalled();
    click(t('push.turnOn'));
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    expect(push.subscribe).toHaveBeenCalledWith('BPublicKey');
    expect(api.pushSubscribe).toHaveBeenCalledWith('access-1', SUB);
  });

  it('"Not now" goes on to the account and subscribes nothing', async () => {
    openLinkAfterSave('morning');
    const api = fakeApi();
    const push = fakePush();
    render(<App api={api} storage={localStorage} push={push} />);
    await waitFor(() => expect(heading()).toBe(t('push.title')));
    click(t('push.notNow'));
    expect(heading()).toBe(t('account.title'));
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(api.pushSubscribe).not.toHaveBeenCalled();
  });

  it('a "no" in the browser prompt goes on to the account (reminders by email)', async () => {
    openLinkAfterSave('morning');
    const api = fakeApi();
    render(<App api={api} storage={localStorage} push={fakePush('default', 'denied')} />);
    await waitFor(() => expect(heading()).toBe(t('push.title')));
    click(t('push.turnOn'));
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    expect(api.pushSubscribe).not.toHaveBeenCalled();
  });

  it('no question for "No thanks", for a phone without push, or when push is blocked', async () => {
    for (const [reminder, push] of [
      ['none', fakePush()],
      ['morning', { ...fakePush(), supported: () => false }],
      ['morning', fakePush('denied')],
    ] as const) {
      openLinkAfterSave(reminder);
      const api = fakeApi();
      render(<App api={api} storage={localStorage} push={push} />);
      await waitFor(() => expect(heading()).toBe(t('account.title')));
      expect(push.subscribe).not.toHaveBeenCalled();
      cleanup();
      localStorage.clear();
    }
  });

  it('a plain sign-in (no new account) never asks', async () => {
    history.replaceState(null, '', `/#signin=${TOKEN}`);
    const api = fakeApi({
      verifyLink: vi.fn(async () => ({ status: 'signed_in' as const, accessToken: 'access-1', accessExpiresAt: '' })),
    });
    render(<App api={api} storage={localStorage} push={fakePush()} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
  });

  it('settings: changes slot, exact time and channel and saves them', async () => {
    localStorage.setItem(SIGNED_IN_KEY, '1');
    const api = fakeApi();
    render(<App api={api} storage={localStorage} push={fakePush()} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    click(t('account.reminders'));
    await waitFor(() => expect(screen.getByLabelText(t('save.reminder.morning'))).toBeTruthy());
    expect((screen.getByLabelText(t('save.reminder.morning')) as HTMLInputElement).checked).toBe(true);
    expect(document.body.textContent).toContain(t('reminders.pushOff'));
    tick(t('save.reminder.evening'));
    fireEvent.input(screen.getByLabelText(t('reminders.timeLabel')), { target: { value: '20:30' } });
    tick(t('reminders.channel.email'));
    click(t('reminders.save'));
    await waitFor(() => expect(screen.getByText(t('reminders.saved'))).toBeTruthy());
    expect(api.putReminder).toHaveBeenCalledWith('access-2', { slot: 'evening', localTime: '20:30', channel: 'email' });

    // "No thanks" hides the time and sends none.
    tick(t('save.reminder.none'));
    expect(screen.queryByLabelText(t('reminders.timeLabel'))).toBeNull();
    click(t('reminders.save'));
    await waitFor(() => expect(api.putReminder).toHaveBeenLastCalledWith('access-2', { slot: 'none', localTime: null, channel: 'email' }));
  });

  it('settings: turns push on from the settings screen', async () => {
    localStorage.setItem(SIGNED_IN_KEY, '1');
    const api = fakeApi();
    render(<App api={api} storage={localStorage} push={fakePush()} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    click(t('account.reminders'));
    await waitFor(() => expect(screen.getByText(t('reminders.turnOn'))).toBeTruthy());
    click(t('reminders.turnOn'));
    await waitFor(() => expect(document.body.textContent).toContain(t('reminders.pushOn')));
    expect(api.pushSubscribe).toHaveBeenCalled();
  });

  it('settings: an expired access token is refreshed once and the call retried', async () => {
    localStorage.setItem(SIGNED_IN_KEY, '1');
    let first = true;
    const api = fakeApi({
      getReminder: vi.fn(async (token: string) => {
        if (first) {
          first = false;
          throw new ApiError('server', 'status 401', 'invalid_session', 401);
        }
        return { slot: 'evening' as const, localTime: '21:00', channel: 'push' as const, hasPushSubscription: false, token };
      }),
    });
    render(<App api={api} storage={localStorage} push={fakePush()} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    click(t('account.reminders'));
    await waitFor(() => expect((screen.getByLabelText(t('reminders.timeLabel')) as HTMLInputElement).value).toBe('21:00'));
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it('signing out on this phone also ends its push subscription', async () => {
    openLinkAfterSave('evening');
    const api = fakeApi();
    const push = fakePush();
    render(<App api={api} storage={localStorage} push={push} />);
    await waitFor(() => expect(heading()).toBe(t('push.title')));
    click(t('push.turnOn'));
    await waitFor(() => expect(heading()).toBe(t('account.title')));
    click(t('account.signOut'));
    await waitFor(() => expect(heading()).toBe(t('welcome.title')));
    expect(push.unsubscribe).toHaveBeenCalled();
    expect(api.pushUnsubscribe).toHaveBeenCalledWith('access-1', { endpoint: SUB.endpoint });
    expect(api.signOut).toHaveBeenCalled();
  });

  it('every reminder and push string is in resources', () => {
    for (const key of ['push.title', 'push.body', 'push.turnOn', 'push.notNow', 'reminders.pushUnsupported', 'reminders.pushBlocked']) {
      expect(t(key)).not.toBe('');
    }
  });
});

describe('daily check-in (screens 19-21; brief 6.1, 8.3, 8.4)', () => {
  async function signedInAccount(api: Api) {
    localStorage.setItem(SIGNED_IN_KEY, '1');
    render(<App api={api} storage={localStorage} />);
    await waitFor(() => expect(heading()).toBe(t('account.title')));
  }

  function fillSleep() {
    tick(t('checkin.dayRating.options.low'));
    tick(t('checkin.tried.options.yes'));
    tick(t('checkin.topicQuestion.sleep.options.poor'));
    tick(t('checkin.wakings.options.once'));
  }

  it('asks the step by name, requires the main questions, and saves', async () => {
    const api = fakeApi();
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    expect(screen.getByText(t('checkin.tried.question', { step: 'Breathe slowly' }))).toBeTruthy();
    // Reasons appear only after she woke at least once.
    expect(screen.queryByText(t('checkin.reasons.question.sleep'))).toBeNull();
    click(t('checkin.save'));
    expect(screen.getByRole('alert').textContent).toBe(t('checkin.required'));
    fillSleep();
    tick(t('checkin.reasons.options.sleep.felt_hot'));
    click(t('checkin.save'));
    await waitFor(() => expect(heading()).toBe(t('checkin.after.title')));
    const [, date, body] = (api.saveCheckin as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(date).toBe('2027-02-02');
    expect(body.answers).toMatchObject({ dayRating: 'low', tried: 'yes', topicAnswer: 'poor', wakings: 'once', reasons: ['felt_hot'] });
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();
    expect(localStorage.getItem(FORM_KEY)).not.toBeNull();
    expect(events).toContainEqual({ name: 'checkin_completed', day: 2, fromReminder: false });
    expect(eyebrow()).toBe(t('checkin.after.eyebrow'));
    expect(screen.getByText(t('checkin.after.tried'))).toBeTruthy();
  });

  it('the crisis screen opens at once after "Yes", also when the server does not answer; the event waits', async () => {
    let up = false;
    const api = fakeApi({
      saveCheckin: vi.fn(async (_t: string, localDate: string) => ({
        stored: true as const,
        localDate,
        dayNumber: 4,
        edited: false,
        after: { safety: { askSafetyQuestion: true, warnings: [] }, pattern: null, offer: false },
      })),
      safetyQuestion: vi.fn(async () => {
        if (!up) throw new ApiError('server', 'status 500', undefined, 500);
      }),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    fillSleep();
    click(t('checkin.save'));
    await waitFor(() => expect(heading()).toBe(t('safetyQuestion.title')));
    tick(t('safetyQuestion.options.yes'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('crisis.title')));
    // What waits on the phone is the event, not her answer.
    expect(JSON.parse(localStorage.getItem(SAFETY_OUTBOX_KEY)!)).toEqual({ '2027-02-02': { crisisShown: true } });
    up = true;
    dispatchEvent(new Event('online'));
    await waitFor(() => expect(localStorage.getItem(SAFETY_OUTBOX_KEY)).toBeNull());
  });

  it('offline, 6a is not asked again in the same streak within 7 days (Ivana, 28 Dec 2026)', async () => {
    const api = fakeApi({
      checkinToday: vi.fn(async () => ({
        form: sleepForm,
        saved: null,
        dayTimeZone: 'Asia/Manila',
        offlineSafety: offlineSafety(
          ['2027-01-30', '2027-01-31', '2027-02-01'].map((localDate) => ({ localDate, dayRating: 0 })),
          '2027-02-01',
        ),
      })),
      saveCheckin: vi.fn(async () => {
        throw new ApiError('offline', 'network');
      }),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    fillSleep();
    tick(t('checkin.dayRating.options.very_low'));
    click(t('checkin.save'));
    await waitFor(() => expect(heading()).toBe(t('checkin.queued.title')));
    expect(screen.queryByText(t('safetyQuestion.question'))).toBeNull();
  });

  it('safety first: 6a again before the pattern; "Yes" opens the crisis screen', async () => {
    const api = fakeApi({
      saveCheckin: vi.fn(async (_t: string, localDate: string) => ({
        stored: true as const,
        localDate,
        dayNumber: 4,
        edited: false,
        after: { safety: { askSafetyQuestion: true, warnings: ['very_low_streak'] }, pattern: { topic: 'sleep' as const, reason: 'felt_hot', n: 3, m: 3, unit: 'nights' as const }, offer: true },
      })),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    fillSleep();
    click(t('checkin.save'));
    await waitFor(() => expect(screen.getByText(t('checkin.warnings.very_low_streak'))).toBeTruthy());
    expect(screen.queryByText(t('checkin.pattern.follow'))).toBeNull();
    tick(t('safetyQuestion.options.yes'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('crisis.title')));
    // Only that the crisis screen opened goes to the server, never the answer.
    expect(api.safetyQuestion).toHaveBeenCalledWith('access-2', '2027-02-02', { crisisShown: true });
    expect(events).toContainEqual({ name: 'amber_shown', type: 'very_low_streak' });
  });

  it('shows the pattern and the offer after "No" on 6a', async () => {
    const api = fakeApi({
      saveCheckin: vi.fn(async (_t: string, localDate: string) => ({
        stored: true as const,
        localDate,
        dayNumber: 4,
        edited: false,
        after: { safety: { askSafetyQuestion: false, warnings: [] }, pattern: { topic: 'sleep' as const, reason: 'felt_hot', n: 3, m: 4, unit: 'nights' as const }, offer: true },
      })),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    fillSleep();
    click(t('checkin.save'));
    await waitFor(() => expect(heading()).toBe('3 of your last 4 nights, you woke up hot.'));
    expect(screen.getByText(t('checkin.pattern.follow'))).toBeTruthy();
    expect(screen.getByText(t('checkin.offer.line'))).toBeTruthy();
  });

  it('offline: saved on the phone, sent once when back online', async () => {
    let online = false;
    const api = fakeApi({
      saveCheckin: vi.fn(async (_t: string, localDate: string) => {
        if (!online) throw new ApiError('offline', 'network');
        return { stored: true as const, localDate, dayNumber: 2, edited: false, after: { safety: { askSafetyQuestion: false, warnings: [] }, pattern: null, offer: false } };
      }),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    fillSleep();
    click(t('checkin.save'));
    await waitFor(() => expect(heading()).toBe(t('checkin.queued.title')));
    expect(Object.keys(JSON.parse(localStorage.getItem(OUTBOX_KEY)!))).toEqual(['2027-02-02']);
    online = true;
    dispatchEvent(new Event('online'));
    await waitFor(() => expect(localStorage.getItem(OUTBOX_KEY)).toBeNull());
    expect(api.saveCheckin).toHaveBeenCalledTimes(2);
  });

  it('offline, third "Very low" in a row: the phone asks 6a at once; the answer follows the check-in (plan Q3)', async () => {
    let online = true;
    const api = fakeApi({
      checkinToday: vi.fn(async () => {
        if (!online) throw new ApiError('offline', 'network');
        return {
          form: sleepForm,
          saved: null,
          dayTimeZone: 'Asia/Manila',
          offlineSafety: offlineSafety([
            { localDate: '2027-01-31', dayRating: 0 },
            { localDate: '2027-02-01', dayRating: 0 },
          ]),
        };
      }),
      saveCheckin: vi.fn(async (_t: string, localDate: string) => {
        if (!online) throw new ApiError('offline', 'network');
        return {
          stored: true as const,
          localDate,
          dayNumber: 2,
          edited: false,
          after: { safety: { askSafetyQuestion: true, warnings: ['very_low_streak'] }, pattern: null, offer: false },
        };
      }),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    online = false;
    fillSleep();
    tick(t('checkin.dayRating.options.very_low'));
    click(t('checkin.save'));
    // No internet, yet the warning and 6a come straight away.
    await waitFor(() => expect(screen.getByText(t('checkin.warnings.very_low_streak'))).toBeTruthy());
    expect(screen.getByText(t('safetyQuestion.question'))).toBeTruthy();
    tick(t('safetyQuestion.options.yes'));
    cont();
    // The crisis screen opens offline, with the built-in numbers.
    await waitFor(() => expect(heading()).toBe(t('crisis.title')));
    expect(document.querySelectorAll('a[href^="tel:"]').length).toBeGreaterThan(0);
    expect(api.safetyQuestion).not.toHaveBeenCalled();

    // Back online: the check-in syncs first, then her answer; 6a is not asked a second time.
    online = true;
    dispatchEvent(new Event('online'));
    await waitFor(() => expect(api.safetyQuestion).toHaveBeenCalledWith('access-2', '2027-02-02', { crisisShown: true }));
    const save = api.saveCheckin as ReturnType<typeof vi.fn>;
    const lastSave = save.mock.invocationCallOrder[save.mock.invocationCallOrder.length - 1]!;
    expect(lastSave).toBeLessThan((api.safetyQuestion as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!);
    await waitFor(() => expect(localStorage.getItem(OUTBOX_KEY)).toBeNull());
    await waitFor(() => expect(localStorage.getItem(SAFETY_OUTBOX_KEY)).toBeNull());
  });

  it('offline, a "Very low" that is not the third in a row asks nothing extra', async () => {
    let online = true;
    const api = fakeApi({
      checkinToday: vi.fn(async () => ({
        form: sleepForm,
        saved: null,
        dayTimeZone: 'Asia/Manila',
        offlineSafety: offlineSafety([{ localDate: '2027-02-01', dayRating: 0 }]),
      })),
      saveCheckin: vi.fn(async () => {
        if (!online) throw new ApiError('offline', 'network');
        throw new Error('not reached');
      }),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    online = false;
    fillSleep();
    tick(t('checkin.dayRating.options.very_low'));
    click(t('checkin.save'));
    await waitFor(() => expect(heading()).toBe(t('checkin.queued.title')));
    expect(screen.queryByText(t('safetyQuestion.question'))).toBeNull();
  });

  it('a second check-in the same day opens with her answers', async () => {
    const api = fakeApi({
      checkinToday: vi.fn(async () => ({
        form: sleepForm,
        saved: { dayRating: 'good', tried: 'no', barrier: 'time', topicAnswer: 'ok', wakings: 'no' },
        dayTimeZone: 'Asia/Manila',
        offlineSafety: offlineSafety(),
      })),
    });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(screen.getByText(t('checkin.editing'))).toBeTruthy());
    expect((screen.getAllByLabelText(t('checkin.dayRating.options.good'))[0] as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(t('checkin.barrier.options.time')) as HTMLInputElement).checked).toBe(true);
  });

  it('before the step exists, explains instead of failing', async () => {
    const api = fakeApi({ checkinToday: vi.fn(async () => Promise.reject(new ApiError('server', 'status 409', 'no_step', 409))) });
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t('checkin.noStep')));
  });

  it('Unusual bleeding goes to screen 21 and back with answers kept', async () => {
    const api = fakeApi();
    await signedInAccount(api);
    click(t('checkin.open'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    fillSleep();
    tick(t('checkin.anythingElse.extras.unusual_bleeding'));
    await waitFor(() => expect(heading()).toBe(t('checkin.unusual.title')));
    expect(screen.getByRole('status').textContent).toContain(t('checkin.unusual.items.bleeding'));
    expect(api.unusual).toHaveBeenCalledWith('access-2', expect.objectContaining({ report: 'bleeding', fromCheckin: true }));
    click(t('checkin.unusual.done'));
    await waitFor(() => expect(heading()).toBe(t('checkin.title')));
    expect((screen.getByLabelText(t('checkin.dayRating.options.low')) as HTMLInputElement).checked).toBe(true);
  });

  it('open warnings show in the account and can be closed', async () => {
    const api = fakeApi({ warnings: vi.fn(async () => ({ warnings: ['bad_dreams'] })) });
    await signedInAccount(api);
    await waitFor(() => expect(screen.getByText(t('checkin.warnings.bad_dreams'))).toBeTruthy());
    click(t('checkin.warnings.close'));
    await waitFor(() => expect(screen.queryByText(t('checkin.warnings.bad_dreams'))).toBeNull());
    expect(api.closeWarning).toHaveBeenCalledWith('access-2', 'bad_dreams');
  });
});
