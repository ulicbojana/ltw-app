import { describe, expect, it } from 'vitest';
import cardsJson from '../../../../content/cards.json';
import stepRulesJson from '../../../../content/step-rules.json';
import fallbackJson from '../../../../content/step-fallback.json';
import snapshotRulesJson from '../../../../content/snapshot-rules.json';
import optionsJson from '../../../../content/snapshot-options.json';
import {
  cardView,
  checkStepContent,
  parseCardCatalog,
  parseSnapshotOptions,
  parseSnapshotRules,
  parseStepFallback,
  parseStepRules,
  RulesError,
  selectStep,
  showsTreatmentNote,
  TOPIC_IDS,
  type Answer,
  type StepContent,
  type StepInput,
} from '../../src/index.js';
import { matrix, rules as checkinRules } from '../checkin/helpers.js';

const cards = parseCardCatalog(cardsJson);
const stepRules = parseStepRules(stepRulesJson);
const stepFallback = parseStepFallback(fallbackJson);
const snapshotRules = parseSnapshotRules(snapshotRulesJson);
const snapshotOptions = parseSnapshotOptions(optionsJson);
const content: StepContent = { cards, stepRules, stepFallback, reasonMatrix: matrix, snapshotRules };
const card = (id: string) => cards.find((c) => c.id === id)!;

const statements = Object.values(snapshotRules.statements).flat();
const input = (over: Partial<Omit<StepInput, 'answers'>> & { answers?: Record<string, Answer> } = {}): StepInput => ({
  topic: 'sleep',
  minutes: 30,
  energy: 'some',
  quietPlace: true,
  tried: {},
  rejected: [],
  noChangeFamilies: [],
  currentCardId: null,
  diaryReason: null,
  ...over,
  answers: { ...Object.fromEntries(statements.map((s) => [s, 'never' as Answer])), ...over.answers },
});
const pick = (over: Parameters<typeof input>[0] = {}, c: StepContent = content) => selectStep(input(over), c);
const points = (d: ReturnType<typeof pick>, id: string) => d.log.candidates.find((c) => c.cardId === id);

describe('step content files', () => {
  it('fit together: 31 cards, every id known', () => {
    expect(cards).toHaveLength(31);
    expect(() => checkStepContent({ ...content, snapshotOptions, checkinRules })).not.toThrow();
  });

  it('the cards agree with the lists in the brief (4.5, 5.1, 5.3, 5.5)', () => {
    const ids = (f: (c: (typeof cards)[number]) => boolean) => cards.filter(f).map((c) => c.id).sort();
    expect(ids((c) => c.na)).toEqual(['C03', 'C04', 'C08', 'N1', 'N2', 'N7', 'N8']);
    expect(ids((c) => c.quiet)).toEqual(['C04']);
    expect(ids((c) => c.checkWhen === 'week')).toEqual(['N11']);
    expect(ids((c) => c.signals.length === 0)).toEqual(['N10', 'N11', 'N12', 'N13', 'N8']);
    expect(ids((c) => c.medNote)).toEqual(['C01', 'C04', 'C05', 'C10', 'C17', 'C18', 'N10', 'N11', 'N12', 'N6']);
    expect(ids((c) => c.lighter === null)).toEqual(['C04', 'N3']);
  });

  it('refuses a broken replacement file', () => {
    const broken = (change: (c: Record<string, unknown>) => void) => {
      const copy = structuredClone(cardsJson) as Record<string, unknown>[];
      change(copy[0]!);
      return () => checkStepContent({ ...content, cards: parseCardCatalog(copy), snapshotOptions, checkinRules });
    };
    expect(broken((c) => delete c.title)).toThrow(RulesError);
    expect(broken((c) => (c.burden = 3))).toThrow(RulesError);
    expect(broken((c) => (c.id = 'C02'))).toThrow(/duplicate/);
    expect(broken((c) => (c.id = 'C99'))).toThrow(/"C01" is not in cards.json/);
    expect(broken((c) => (c.signals = ['s9']))).toThrow(/s9/);
    expect(broken((c) => (c.opts = ['Yes', 'No']))).toThrow(/3 answers/);
  });
});

describe('points (brief 5.3)', () => {
  it('topic +3, strongest signal, +1 for a topic signal at Often, energy', () => {
    const d = pick({ energy: 'low', answers: { s1: 'often', m2: 'almostAlways' } });
    // C02 answers s1 and m2: the strongest is m2 (3), and s1 is from Sleep and Often.
    expect(points(d, 'C02')).toEqual({ cardId: 'C02', points: { topic: 3, signal: 3, topicSignal: 1, diary: 0, energy: 1 }, total: 8 });
    // N9 answers only m2: no Sleep signal, so no +1.
    expect(points(d, 'N9')?.points).toEqual({ topic: 3, signal: 3, topicSignal: 0, diary: 0, energy: 1 });
    // C10 is effort 2.
    expect(points(d, 'C10')?.points).toEqual({ topic: 3, signal: 2, topicSignal: 1, diary: 0, energy: -1 });
  });

  it('Sometimes gives a point but not the +1; "Prefer not to say" gives nothing', () => {
    expect(points(pick({ answers: { s3: 'sometimes' } }), 'C08')?.points).toMatchObject({ signal: 1, topicSignal: 0 });
    expect(points(pick({ topic: 'body', answers: { b2: 'preferNotToSay' } }), 'C17')?.points).toMatchObject({ signal: 0, topicSignal: 0 });
  });

  it('cards without signals and from other topics stay out without a diary reason', () => {
    const ids = pick().log.candidates.map((c) => c.cardId);
    expect(ids).not.toContain('N8');
    expect(ids).not.toContain('N13');
    expect(ids).not.toContain('N7');
    expect(ids).toContain('C12');
  });

  it('the diary brings matrix cards in with +5, +4, +3, +2', () => {
    const d = pick({ diaryReason: 'mind_busy' });
    expect(['C03', 'C02', 'N17', 'C04'].map((id) => points(d, id)?.points.diary)).toEqual([5, 4, 3, 2]);
    expect(points(d, 'N17')?.points.topic).toBe(0); // From Focus and Mood.
    expect(d).toMatchObject({ cardId: 'C03', reason: { kind: 'diary', reason: 'mind_busy' } });
    expect(pick({ diaryReason: 'bad_dream' }).cardId).toBe('N8');
  });

  it('"Not sure" is never a reason (CLAUDE.md rule 13)', () => {
    expect(pick({ diaryReason: 'not_sure' })).toEqual(pick());
  });

  it('ties: lower effort, then fewer minutes, then library order', () => {
    // Only s1 = Often: C01, C02, C03, C04, C06, C07 and C10 all have 3 + 2 + 1.
    const d = pick({ answers: { s1: 'often' } });
    expect(d.log.tie?.cardIds).toEqual(['C02', 'C03', 'C06', 'C07', 'C10', 'C04', 'C01']);
    expect(d).toMatchObject({ cardId: 'C02', log: { tie: { decidedBy: 'library_order' } } });
    expect(pick({ answers: { s1: 'often' }, rejected: ['C02', 'C03', 'C06'] })).toMatchObject({ cardId: 'C07', log: { tie: { decidedBy: 'effort' } } });
    expect(pick({ answers: { s1: 'often' }, rejected: ['C02', 'C03'] })).toMatchObject({ cardId: 'C06', log: { tie: { decidedBy: 'minutes' } } });
  });
});

describe('filters (brief 5.2)', () => {
  const s2 = { s2: 'almostAlways' as const };
  const removed = (d: ReturnType<typeof pick>, id: string) => d.log.filtered.find((f) => f.cardId === id)?.filters;

  it('rejected, current step and a family without change are out, and the log says why', () => {
    const d = pick({ rejected: ['C03'], currentCardId: 'C05', noChangeFamilies: ['Wind-down', 'Rhythm'] });
    expect(removed(d, 'C03')).toEqual(['rejected']);
    expect(removed(d, 'C05')).toEqual(['family_no_change', 'current_step']);
    expect(removed(d, 'C06')).toEqual(['family_no_change']);
    expect(d.log.candidates.map((c) => c.cardId)).not.toContain('C03');
  });

  it('C04 needs a quiet place; when it was not asked, C04 stays (4.5)', () => {
    expect(removed(pick({ answers: s2, quietPlace: false }), 'C04')).toEqual(['no_quiet_place']);
    expect(points(pick({ answers: s2, quietPlace: null }), 'C04')).toBeDefined();
  });

  it.each([
    ['sleep_routine', ['C01', 'C05']],
    ['breathing', ['C06', 'C07', 'N9']],
    ['less_coffee', ['C10']],
    ['moved_more', ['C18', 'N6', 'C17']],
    ['writing', ['C02', 'C03']],
    ['talked_close', ['C19']],
  ])('screen 10: %s removes its cards unless it helped', (item, ids) => {
    const removedBy = (outcome: string) => [
      ...new Set(
        TOPIC_IDS.flatMap((topic) =>
          pick({ topic, tried: { [item]: outcome } }).log.filtered.filter((f) => f.filters.includes('tried_before_snapshot')).map((f) => f.cardId),
        ),
      ),
    ].sort();
    for (const outcome of ['no_change', 'worse', 'too_hard']) expect(removedBy(outcome)).toEqual([...ids].sort());
    expect(removedBy('helped')).toEqual([]);
  });
});

describe('version, reason, fallback (brief 5.4)', () => {
  it('lighter on low energy or when the card needs more minutes than she has', () => {
    const only = (id: string) => cards.map((c) => c.id).filter((x) => x !== id);
    expect(pick({ rejected: only('C01'), minutes: 30 }).version).toBe('standard');
    expect(pick({ rejected: only('C01'), minutes: 15 }).version).toBe('lighter');
    expect(pick({ rejected: only('C02'), minutes: 5 }).version).toBe('standard');
    expect(pick({ rejected: only('C02'), minutes: 5, energy: 'low' }).version).toBe('lighter');
    expect(pick({ rejected: only('C04'), minutes: 5, energy: 'low' })).toMatchObject({ cardId: 'C04', version: 'standard' }); // Has no lighter version.
  });

  it('the reason is her strongest answer, else the topic', () => {
    expect(pick({ answers: { s3: 'often' } })).toMatchObject({ cardId: 'C08', reason: { kind: 'statement', statement: 's3' } });
    // C12 answers s4 and m1. Same strength: the statement from her topic.
    const only = cards.map((c) => c.id).filter((x) => x !== 'C12');
    expect(pick({ rejected: only, answers: { s4: 'often', m1: 'often' } }).reason).toEqual({ kind: 'statement', statement: 's4' });
    expect(pick({ rejected: only, answers: { s4: 'often', m1: 'almostAlways' } }).reason).toEqual({ kind: 'statement', statement: 'm1' });
    expect(pick({ answers: { s3: 'sometimes' } }).reason).toEqual({ kind: 'topic', topic: 'sleep' });
  });

  it.each([
    ['sleep', 'C06'],
    ['mood', 'N1'],
    ['focus', 'N5'],
    ['body', 'C17'],
  ] as const)('never returns nothing: %s falls back to the lighter %s', (topic, id) => {
    expect(pick({ topic, rejected: cards.map((c) => c.id) })).toMatchObject({ cardId: id, version: 'lighter', fallback: true, reason: null, log: { candidates: [] } });
  });
});

describe('determinism', () => {
  it('gives the same decision for the same input, in any key order, for every topic', () => {
    for (const topic of TOPIC_IDS) {
      const a = input({ topic, answers: { s1: 'often', m2: 'often', f2: 'often', b2: 'often' } });
      const b = { ...a, answers: Object.fromEntries(Object.entries(a.answers).reverse()) };
      expect(selectStep(b, content)).toEqual(selectStep(a, content));
    }
  });
});

describe('what she sees', () => {
  it('the lighter version replaces the steps and drops the extra blocks', () => {
    expect(cardView(card('N7'), 'standard').extra).toHaveLength(1);
    expect(cardView(card('N7'), 'lighter')).toMatchObject({ steps: [card('N7').lighter], extra: [] });
    expect(cardView(card('N7'), 'next').steps).toEqual([card('N7').next]);
  });

  it('the treatment note needs both a marked card and a ticked treatment (5.5)', () => {
    expect(showsTreatmentNote(card('C05'), ['thyroid'], stepRules)).toBe(true);
    expect(showsTreatmentNote(card('C06'), ['thyroid'], stepRules)).toBe(false);
    expect(showsTreatmentNote(card('C05'), ['none'], stepRules)).toBe(false);
    expect(showsTreatmentNote(card('C05'), ['prefer_not_to_say'], stepRules)).toBe(false);
  });
});
