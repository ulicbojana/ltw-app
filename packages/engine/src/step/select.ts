import type { SnapshotRules } from '../snapshot/types.js';
import type { ReasonMatrix } from '../checkin/types.js';
import type { Card, CardView, StepCandidate, StepDecision, StepFallback, StepFilter, StepInput, StepReason, StepRules, StepVersion } from './types.js';

export interface StepContent {
  cards: Card[];
  stepRules: StepRules;
  stepFallback: StepFallback;
  reasonMatrix: ReasonMatrix;
  snapshotRules: SnapshotRules;
}

/**
 * Picks a step (brief 5.2-5.4). Pure and deterministic: the same input and the same content give
 * the same step. Never returns nothing (CLAUDE.md rule 6).
 *
 * Which cards are in play: cards of her topic that answer at least one statement, plus the cards
 * in the matrix for her strongest diary reason. A card without signals, or from another topic,
 * enters only through the diary (5.3).
 *
 * Safety is the caller's job and comes first: after "Yes" on 6a this is not called (8.2).
 */
export function selectStep(input: StepInput, content: StepContent): StepDecision {
  const { cards, stepRules: rules, stepFallback, reasonMatrix, snapshotRules } = content;
  const { topic } = input;

  const answered = (id: string): number => {
    const a = input.answers[id];
    return a === undefined || a === 'preferNotToSay' ? 0 : snapshotRules.answerPoints[a];
  };
  const topicStatements = snapshotRules.statements[topic];

  // "Not sure" never counts as a reason (CLAUDE.md rule 13).
  const reasonEntry = reasonMatrix.topics[topic].find((r) => r.id === input.diaryReason && r.countsAsReason);
  const matrixCards = reasonEntry?.cards ?? [];

  const triedAway = new Set(
    Object.entries(input.tried)
      .filter(([, outcome]) => outcome !== null && rules.triedRemoves.outcomes.includes(outcome))
      .flatMap(([item]) => rules.triedRemoves.cards[item] ?? []),
  );

  const filtersFor = (c: Card): StepFilter[] => [
    ...(input.rejected.includes(c.id) ? (['rejected'] as const) : []),
    ...(triedAway.has(c.id) ? (['tried_before_snapshot'] as const) : []),
    ...(c.quiet && input.quietPlace === false ? (['no_quiet_place'] as const) : []),
    ...(input.noChangeFamilies.includes(c.fam) ? (['family_no_change'] as const) : []),
    ...(input.currentCardId === c.id ? (['current_step'] as const) : []),
  ];

  const inPlay = cards.filter((c) => (c.themes.includes(topic) && c.signals.length > 0) || matrixCards.includes(c.id));
  const filtered: StepDecision['log']['filtered'] = [];
  const scored: { card: Card; order: number; candidate: StepCandidate }[] = [];
  inPlay.forEach((card, order) => {
    const filters = filtersFor(card);
    if (filters.length > 0) {
      filtered.push({ cardId: card.id, filters });
      return;
    }
    const place = matrixCards.indexOf(card.id);
    const { atLeast, points: topicSignalPoints } = rules.points.topicSignal;
    const topicSignal = card.signals.some((s) => topicStatements.includes(s) && answered(s) >= snapshotRules.answerPoints[atLeast]);
    const points = {
      topic: card.themes.includes(topic) ? rules.points.topic : 0,
      signal: Math.max(0, ...card.signals.map(answered)),
      topicSignal: topicSignal ? topicSignalPoints : 0,
      diary: place === -1 ? 0 : rules.points.matrixPlace[place]!,
      energy: rules.points.energyEffort[input.energy]?.[String(card.burden)] ?? 0,
    };
    const total = points.topic + points.signal + points.topicSignal + points.diary + points.energy;
    scored.push({ card, order, candidate: { cardId: card.id, points, total } });
  });
  scored.sort(
    (a, b) => b.candidate.total - a.candidate.total || a.card.burden - b.card.burden || a.card.min - b.card.min || a.order - b.order,
  );

  const candidates = scored.map((s) => s.candidate);
  const best = scored[0];
  if (!best) {
    return {
      cardId: stepFallback.byTopic[topic],
      version: stepFallback.cardVersion,
      fallback: true,
      reason: null,
      log: { candidates, filtered, tie: null },
    };
  }

  const { card } = best;
  const level = scored.filter((s) => s.candidate.total === best.candidate.total);
  const second = level[1]?.card;
  const tie = second && {
    cardIds: level.map((s) => s.card.id),
    decidedBy: second.burden !== card.burden ? ('effort' as const) : second.min !== card.min ? ('minutes' as const) : ('library_order' as const),
  };

  const lighter = card.lighter !== null && (rules.lighterWhenEnergy.includes(input.energy) || card.min > input.minutes);

  return {
    cardId: card.id,
    version: lighter ? 'lighter' : 'standard',
    fallback: false,
    reason: reasonFor(card),
    log: { candidates, filtered, tie: tie ?? null },
  };

  /** One reason, the first that applies (5.4). */
  function reasonFor(c: Card): StepReason {
    if (reasonEntry && matrixCards.includes(c.id)) return { kind: 'diary', reason: reasonEntry.id };
    const min = snapshotRules.answerPoints[rules.reasonStatementAtLeast];
    // Her strongest answer; on a tie a statement from her topic, then the card's own order.
    const statement = c.signals
      .map((id, i) => ({ id, i, points: answered(id), own: topicStatements.includes(id) ? 0 : 1 }))
      .filter((s) => s.points >= min)
      .sort((a, b) => b.points - a.points || a.own - b.own || a.i - b.i)[0];
    if (statement) return { kind: 'statement', statement: statement.id };
    return c.themes.includes(topic) ? { kind: 'topic', topic } : { kind: 'time' };
  }
}

/** The card text in one version. The lighter version and the next level replace the steps. */
export function cardView(card: Card, version: StepVersion): CardView {
  const only = version === 'lighter' ? card.lighter : version === 'next' ? card.next : null;
  const { id, title, when, need, whenNot, whyShort, how, notice } = card;
  return { id, title, when, need, steps: only === null ? card.steps : [only], extra: only === null ? card.extra : [], whenNot, whyShort, how, notice };
}

/** Treatment note on the card (5.5): only some cards, only when she ticked a treatment on 9b. */
export function showsTreatmentNote(card: Card, treatments: string[], rules: StepRules): boolean {
  return card.medNote && treatments.some((t) => rules.treatmentNoteFor.includes(t));
}
