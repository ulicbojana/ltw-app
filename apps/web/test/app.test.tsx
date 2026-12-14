// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { ApiError, type Api } from '../src/api.js';
import { setAnalyticsSender } from '../src/analytics.js';
import { t } from '../src/copy.js';
import { DRAFT_KEY } from '../src/storage.js';
import type { ScoreResponse } from '../src/types.js';

const score: ScoreResponse = {
  stored: false,
  safety: { safetyRulesVersion: 'safety-test', showSafetyQuestion: true, personalisationStopped: true },
  rulesVersion: 'rules-test',
  topicOrder: ['mood', 'sleep', 'focus', 'body'],
  areaWords: { mood: 'a_lot', sleep: 'a_little', focus: 'not_much', body: 'quite_a_bit' },
  herWords: ['m3', 'm4'],
  unanswered: [],
  pattern: 'stretched_thin',
  links: ['not_yourself_and_doubting'],
};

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
        safety: { safetyRulesVersion: 's', showSafetyQuestion: m3 === undefined ? null : m3 === 'often' || m3 === 'almostAlways' },
        rulesVersion: 'r',
        askQuietPlace: b.answers.s2 === undefined ? null : true,
      };
    }),
    score: vi.fn(async () => {
      calls.push('score');
      return score;
    }),
    ...over,
  };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tick = (label: string) => fireEvent.click(screen.getByLabelText(label));
const cont = () => click(t('common.continue'));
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
  fireEvent.input(screen.getByLabelText(t('consent.ageLabel')), { target: { value: '47' } });
  tick(t('consent.healthLabel'));
  cont();
  await waitFor(() => expect(heading()).toBe(t('safetyCheck.title')));
  tick(t('safetyCheck.none'));
  cont();
  await waitFor(() => expect(heading()).toBe(t('topic.title')));
  return storage;
}

let events: unknown[];
beforeEach(() => {
  localStorage.clear();
  events = [];
  setAnalyticsSender((e) => events.push(e));
});
afterEach(cleanup);

describe('entry and exits (brief 8.1, CLAUDE.md rule 9)', () => {
  it('has no way forward without consent', () => {
    render(<App api={fakeApi()} storage={localStorage} />);
    click(t('welcome.start'));
    fireEvent.input(screen.getByLabelText(t('consent.ageLabel')), { target: { value: '47' } });
    cont();
    expect(screen.getByRole('alert').textContent).toBe(t('common.required'));
    expect(heading()).toBe(t('consent.title'));
  });

  it('age exit clears local answers and logs only exit_shown with its type', async () => {
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    click(t('welcome.start'));
    fireEvent.input(screen.getByLabelText(t('consent.ageLabel')), { target: { value: '30' } });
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
    fireEvent.input(screen.getByLabelText(t('consent.ageLabel')), { target: { value: '47' } });
    tick(t('consent.healthLabel'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('safetyCheck.title')));
    tick(t('safetyCheck.items.new_lump'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('exit.see_doctor_first.title')));
    expect(localStorage.length).toBe(0);
    expect(events).toEqual([{ name: 'exit_shown', type: 'see_doctor_first' }]);
  });
});

describe('Snapshot journey', () => {
  it('asks 6a after Mood, opens the crisis screen on "Yes", then shows the result with safety first', async () => {
    const api = fakeApi();
    render(<App api={api} storage={localStorage} />);
    await throughConsentAndSafetyCheck(localStorage);

    tick(t('snapshot.topics.mood'));
    cont();
    expect(heading()).toBe(t('snapshot.topics.mood'));
    answerTopic('almostAlways');
    cont();
    await waitFor(() => expect(heading()).toBe(t('safetyQuestion.title')));

    tick(t('safetyQuestion.options.yes'));
    cont();
    await waitFor(() => expect(heading()).toBe(t('crisis.title')));
    // Never blank: the emergency number from the built-in list is shown.
    expect(screen.getByText(t('crisis.free'))).toBeTruthy();
    expect(document.querySelectorAll('a[href^="tel:"]').length).toBeGreaterThan(0);
    // happy-dom's history.back is async; the popstate closes the crisis screen.
    click(t('crisis.close'));
    await waitFor(() => expect(heading()).toBe(t('snapshot.topics.sleep')));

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
    cont();

    await waitFor(() => expect(screen.getByText(t('snapshot.patterns.stretched_thin.name'))).toBeTruthy());
    const text = document.body.textContent!;
    expect(text.indexOf(t('result.doctorWarning'))).toBeLessThan(text.indexOf(t('snapshot.patterns.stretched_thin.name')));
    expect(text).toContain(t('snapshot.areaWords.a_lot'));
    expect(text).toContain(t('snapshot.statements.m3'));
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
    tick(t('snapshot.topics.sleep'));
    cont();
    cleanup();
    render(<App api={fakeApi()} storage={localStorage} />);
    expect(heading()).toBe(t('snapshot.topics.sleep'));
    click(t('common.back'));
    expect((screen.getByLabelText(t('snapshot.topics.sleep')) as HTMLInputElement).checked).toBe(true);
  });

  it('offline: stays on the screen with a retry message, never guesses 6a', async () => {
    const api = fakeApi({
      checks: vi.fn(async () => {
        throw new ApiError('offline', 'network');
      }),
    });
    render(<App api={api} storage={localStorage} />);
    await throughConsentAndSafetyCheck(localStorage);
    tick(t('snapshot.topics.mood'));
    cont();
    answerTopic('often');
    cont();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t('common.offline')));
    expect(heading()).toBe(t('snapshot.topics.mood'));
  });
});
