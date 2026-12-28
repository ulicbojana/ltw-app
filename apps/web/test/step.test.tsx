// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import cards from '../../../content/cards.json';
import { App } from '../src/App.js';
import { ApiError, type Api, type ScoreBody } from '../src/api.js';
import { t } from '../src/copy.js';
import { emptyDraft, saveBody, scoreRequest } from '../src/flow.js';
import { DRAFT_KEY, loadDraft } from '../src/storage.js';
import type { ScoreResponse, SnapshotDraft, StepView } from '../src/types.js';

/** The first step on the result: screens 12, 13 and 14 (brief 5.4, 5.5). */

const view = (id: string, over: Partial<StepView> = {}): StepView => {
  const c = cards.find((x) => x.id === id)!;
  return {
    contentVersion: 'v1',
    version: 'standard',
    fallback: false,
    reason: { kind: 'statement', statement: 'm1' },
    treatmentNote: false,
    card: { id, title: c.title, when: c.when, need: c.need, steps: c.steps, extra: (c.extra ?? []) as [string, string][], whenNot: c.whenNot, whyShort: c.whyShort, how: c.how, notice: c.notice },
    ...over,
  };
};
const score = (step: StepView | null, over: Partial<ScoreResponse> = {}): ScoreResponse => ({
  stored: false,
  safety: { safetyRulesVersion: 's', showSafetyQuestion: false, doctorWarning: false },
  rulesVersion: 'r',
  topicOrder: ['mood', 'sleep', 'focus', 'body'],
  areaWords: { mood: 'a_little', sleep: 'a_lot', focus: 'not_much', body: 'quite_a_bit' },
  herWords: [],
  mostOften: { mood: null, sleep: null, focus: null, body: null },
  unanswered: [],
  pattern: 'stretched_thin',
  links: [],
  framedTopic: { topic: 'sleep' },
  step,
  record: `v1.${step?.card.id}`,
  ...over,
});

const draft = (over: Partial<SnapshotDraft> = {}): SnapshotDraft => ({
  ...emptyDraft(),
  screen: 'result',
  history: ['welcome', 'topic'],
  consentTicket: 'tk',
  chosenTopic: 'mood',
  answers: { m1: 'often' },
  roles: ['none'],
  periods: 'changing',
  medicines: ['none'],
  time: '15',
  energy: 'some',
  ...over,
});

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const text = () => document.body.textContent ?? '';

/** N1 first, then C14, then the fallback. A Sleep topic gets C06. */
const pick = async (b: ScoreBody) => {
  if (b.chosenTopic === 'sleep') return score(view('C06', { reason: { kind: 'topic', topic: 'sleep' } }));
  return score([view('N1'), view('C14')][b.step!.rejected.length] ?? view('N1', { fallback: true, reason: null, version: 'lighter' }));
};
const open = async (scoreFn: (b: ScoreBody) => Promise<ScoreResponse> = pick, d = draft()) => {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  const api = { score: vi.fn(scoreFn) };
  render(<App api={api as unknown as Api} storage={localStorage} />);
  await waitFor(() => expect(text()).toContain(t('snapshot.patterns.stretched_thin.name')));
  return api;
};

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});
afterEach(cleanup);

describe('the step card (screen 12)', () => {
  it('shows the card with its reason and safety note, and leads to saving', async () => {
    await open();
    const n1 = cards.find((c) => c.id === 'N1')!;
    for (const s of [t('step.title'), n1.title, ...n1.steps, n1.notice, n1.whenNot, n1.whyShort, t('snapshot.statements.m1')]) expect(text()).toContain(s);
    // The question that comes later is never announced (product rules).
    expect(text()).not.toContain(n1.check);
    expect(text()).not.toContain(t('step.treatmentNote'));
    expect(screen.queryByRole('button', { name: t('step.notThisEither') })).toBeNull();
    click(t('step.try'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t('save.title'));
  });

  it('shows the treatment note when the server says so', async () => {
    await open(async () => score(view('C05', { treatmentNote: true })));
    expect(text()).toContain(t('step.treatmentNote'));
  });

  it('"I\'ve tried this before" and "Not for me right now" bring the next card, then the gentle one', async () => {
    const api = await open();
    click(t('step.triedBefore'));
    await waitFor(() => expect(text()).toContain('A bridge between day and home'));
    expect(text()).toContain(t('step.titleAfterRejection'));
    expect(screen.getByRole('button', { name: t('step.notThisEither') })).toBeTruthy();
    expect(api.score.mock.lastCall![0].step!.rejected).toEqual([{ cardId: 'N1', kind: 'tried_before' }]);

    click(t('step.notForMe'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t('step.notForMeScreen.title'));
    click(t('step.notForMeScreen.options.energy'));
    await waitFor(() => expect(text()).toContain(t('step.fallbackIntro')));
    const rejected = [{ cardId: 'N1', kind: 'tried_before' }, { cardId: 'C14', kind: 'not_for_me' }];
    expect(api.score.mock.lastCall![0].step!.rejected).toEqual(rejected);
    // The reason she tapped on screen 14 is neither sent nor kept.
    expect(localStorage.getItem(DRAFT_KEY)).not.toContain('"energy":"energy"');
    // The gentle card is the last one: nothing to swap it for.
    expect(screen.queryByRole('button', { name: t('step.triedBefore') })).toBeNull();
    // A refresh keeps what she turned down, and the save sends it with the matching record.
    await waitFor(() => expect(loadDraft(localStorage).rejected).toEqual(rejected));
    expect(saveBody(loadDraft(localStorage))).toMatchObject({ rejected, record: 'v1.N1' });
  });

  it('keeps the card she has when the connection drops', async () => {
    let offline = false;
    await open(async (b) => {
      if (offline) throw new ApiError('offline', 'network');
      return pick(b);
    });
    offline = true;
    click(t('step.triedBefore'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(t('common.offline')));
    expect(text()).toContain('Come back to the moment');
    expect(loadDraft(localStorage).rejected).toEqual([]);
  });
});

describe('Change what matters first (screen 13)', () => {
  it('marks the suggested topic, starts on hers, and re-runs with the new one', async () => {
    const api = await open();
    click(t('step.changeTopic'));
    const labels = [...document.querySelectorAll('label.chip')];
    expect(labels.filter((l) => l.textContent!.includes(t('step.changeTopicScreen.suggested'))).map((l) => l.querySelector('input')!.value)).toEqual(['sleep']);
    expect(document.querySelector<HTMLInputElement>('input[name=changeTopic]:checked')!.value).toBe('mood');
    expect(labels[0]!.textContent).toContain(t('snapshot.areaWords.a_lot'));
    fireEvent.click(document.querySelector('input[value=sleep]')!);
    click(t('step.changeTopicScreen.submit'));
    await waitFor(() => expect(text()).toContain('Breathe slowly'));
    expect(api.score.mock.lastCall![0].chosenTopic).toBe('sleep');
    await waitFor(() => expect(loadDraft(localStorage).chosenTopic).toBe('sleep'));
  });
});

describe('after "Yes" on 6a (brief 8.2)', () => {
  it('asks for no step, and saving says so', () => {
    const d = draft({ personalisationStoppedThisSession: true, record: 'v1.x' });
    expect(scoreRequest(d)).not.toHaveProperty('step');
    expect(saveBody(d)).toMatchObject({ withoutStep: true });
    expect(saveBody(draft({ record: 'v1.x' }))).not.toHaveProperty('withoutStep');
  });
});
