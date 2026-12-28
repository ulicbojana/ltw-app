import { RulesError } from '../snapshot/rules.js';
import { SCALE_ANSWERS, TOPIC_IDS, type ScaleAnswer, type SnapshotRules, type TopicId } from '../snapshot/types.js';
import type { SnapshotOptions } from '../snapshot/options.js';
import type { CheckinRules, ReasonMatrix } from '../checkin/types.js';
import type { Card, StepFallback, StepRules } from './types.js';

/** Validates the step content files, so a bad edit stops the server instead of picking wrong steps. */

function fail(message: string): never {
  throw new RulesError(message);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, path: string, allowEmpty = false): string {
  if (typeof v !== 'string' || (!allowEmpty && v.trim().length === 0)) fail(`${path} must be a non-empty string`);
  return v;
}

function strings(v: unknown, path: string, allowEmpty = false): string[] {
  if (!Array.isArray(v) || (!allowEmpty && v.length === 0)) fail(`${path} must be a non-empty array`);
  const list = v.map((x, i) => str(x, `${path}[${i}]`));
  if (new Set(list).size !== list.length) fail(`${path} has duplicates`);
  return list;
}

function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) fail(`${path} must be a whole number`);
  return v;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(`${path} must be true or false`);
  return v;
}

function answer(v: unknown, path: string): ScaleAnswer {
  if (!(SCALE_ANSWERS as readonly unknown[]).includes(v)) fail(`${path} must be an answer`);
  return v as ScaleAnswer;
}

/**
 * The card JSON exactly as Ivana sends it: an array of cards, in library order (the last tie-break).
 * Replacing the working text means replacing content/cards.json with her new file.
 */
export function parseCardCatalog(raw: unknown): Card[] {
  if (!Array.isArray(raw) || raw.length === 0) fail('cards must be a non-empty array');
  const seen = new Set<string>();
  return raw.map((c: unknown, i): Card => {
    if (!isObject(c)) fail(`cards[${i}] must be an object`);
    const id = str(c.id, `cards[${i}].id`);
    const p = `card ${id}`;
    if (seen.has(id)) fail(`duplicate card "${id}"`);
    seen.add(id);
    const themes = strings(c.themes, `${p}.themes`);
    for (const t of themes) if (!(TOPIC_IDS as readonly string[]).includes(t)) fail(`${p}.themes has unknown topic "${t}"`);
    const { checkWhen, burden } = c;
    if (checkWhen !== 'next' && checkWhen !== 'day3' && checkWhen !== 'week') fail(`${p}.checkWhen must be next, day3 or week`);
    if (burden !== 1 && burden !== 2) fail(`${p}.burden must be 1 or 2`);
    const min = num(c.min, `${p}.min`);
    if (min < 1) fail(`${p}.min must be at least 1`);
    const extra = c.extra ?? [];
    if (!Array.isArray(extra)) fail(`${p}.extra must be an array`);
    return {
      id,
      title: str(c.title, `${p}.title`),
      themes: themes as TopicId[],
      fam: str(c.fam, `${p}.fam`),
      min,
      burden,
      signals: strings(c.signals, `${p}.signals`, true),
      when: str(c.when, `${p}.when`),
      need: str(c.need, `${p}.need`),
      steps: strings(c.steps, `${p}.steps`),
      extra: extra.map((e: unknown, j): [string, string] => {
        if (!Array.isArray(e) || e.length !== 2) fail(`${p}.extra[${j}] must be [title, text]`);
        return [str(e[0], `${p}.extra[${j}] title`), str(e[1], `${p}.extra[${j}] text`)];
      }),
      lighter: c.lighter === null ? null : str(c.lighter, `${p}.lighter`),
      next: c.next === null ? null : str(c.next, `${p}.next`),
      whenNot: str(c.whenNot, `${p}.whenNot`, true),
      whyShort: str(c.whyShort, `${p}.whyShort`),
      how: str(c.how, `${p}.how`),
      notice: str(c.notice, `${p}.notice`),
      checkWhen,
      check: str(c.check, `${p}.check`),
      opts: c.opts === undefined || c.opts === null ? null : strings(c.opts, `${p}.opts`),
      na: bool(c.na, `${p}.na`),
      quiet: bool(c.quiet, `${p}.quiet`),
      medNote: bool(c.medNote, `${p}.medNote`),
    };
  });
}

export function parseStepRules(raw: unknown): StepRules {
  if (!isObject(raw)) fail('step rules must be an object');
  const p = raw.points;
  if (!isObject(p) || !isObject(p.topicSignal) || !isObject(p.energyEffort)) fail('points needs topicSignal and energyEffort');
  if (!Array.isArray(p.matrixPlace) || p.matrixPlace.length === 0) fail('points.matrixPlace must be a non-empty array');
  const energyEffort: Record<string, Record<string, number>> = {};
  for (const [energy, byEffort] of Object.entries(p.energyEffort)) {
    if (!isObject(byEffort)) fail(`points.energyEffort.${energy} must be an object`);
    energyEffort[energy] = Object.fromEntries(
      Object.entries(byEffort).map(([effort, n]) => {
        if (effort !== '1' && effort !== '2') fail(`points.energyEffort.${energy} has unknown effort "${effort}"`);
        return [effort, num(n, `points.energyEffort.${energy}.${effort}`)];
      }),
    );
  }
  const tr = raw.triedRemoves;
  if (!isObject(tr) || !isObject(tr.cards)) fail('triedRemoves needs outcomes and cards');
  return {
    version: str(raw.version, 'version'),
    date: str(raw.date, 'date'),
    points: {
      topic: num(p.topic, 'points.topic'),
      topicSignal: { atLeast: answer(p.topicSignal.atLeast, 'points.topicSignal.atLeast'), points: num(p.topicSignal.points, 'points.topicSignal.points') },
      matrixPlace: p.matrixPlace.map((n, i) => num(n, `points.matrixPlace[${i}]`)),
      energyEffort,
    },
    reasonStatementAtLeast: answer(raw.reasonStatementAtLeast, 'reasonStatementAtLeast'),
    lighterWhenEnergy: strings(raw.lighterWhenEnergy, 'lighterWhenEnergy', true),
    triedRemoves: {
      outcomes: strings(tr.outcomes, 'triedRemoves.outcomes'),
      cards: Object.fromEntries(Object.entries(tr.cards).map(([item, list]) => [item, strings(list, `triedRemoves.cards.${item}`)])),
    },
    treatmentNoteFor: strings(raw.treatmentNoteFor, 'treatmentNoteFor', true),
  };
}

export function parseStepFallback(raw: unknown): StepFallback {
  if (!isObject(raw) || !isObject(raw.byTopic)) fail('step fallback needs byTopic');
  if (raw.cardVersion !== 'lighter') fail('step fallback cardVersion must be "lighter"');
  const byTopic = {} as Record<TopicId, string>;
  for (const t of TOPIC_IDS) byTopic[t] = str(raw.byTopic[t], `byTopic.${t}`);
  return { version: str(raw.version, 'version'), cardVersion: 'lighter', byTopic };
}

/** Every id one step file uses must exist in the others. Runs once at load. */
export function checkStepContent(c: {
  cards: Card[];
  stepRules: StepRules;
  stepFallback: StepFallback;
  reasonMatrix: ReasonMatrix;
  snapshotRules: SnapshotRules;
  snapshotOptions: SnapshotOptions;
  checkinRules: CheckinRules;
}): void {
  const byId = new Map(c.cards.map((card) => [card.id, card]));
  const known = (id: string, where: string) => byId.get(id) ?? fail(`${where}: card "${id}" is not in cards.json`);
  const statements = new Set(Object.values(c.snapshotRules.statements).flat());
  const optionCount = c.checkinRules.cardQuestion.defaultOptions.length;
  for (const card of c.cards) {
    for (const s of card.signals) if (!statements.has(s)) fail(`card ${card.id}: unknown statement "${s}" in signals`);
    // The answers are stored by position (better, same, worse), so the text can change freely.
    if (card.opts && card.opts.length !== optionCount) fail(`card ${card.id}: opts must have ${optionCount} answers`);
  }
  for (const t of TOPIC_IDS) {
    for (const r of c.reasonMatrix.topics[t]) {
      r.cards.forEach((id) => known(id, `matrix ${t}.${r.id}`));
      if (r.cards.length > c.stepRules.points.matrixPlace.length) fail(`matrix ${t}.${r.id} has more cards than points.matrixPlace`);
    }
    const card = known(c.stepFallback.byTopic[t], `fallback ${t}`);
    if (!card.themes.includes(t)) fail(`fallback ${t}: card "${card.id}" is not from that topic`);
    if (card.lighter === null) fail(`fallback ${t}: card "${card.id}" has no lighter version`);
  }
  const { tried, treatments, energy } = c.snapshotOptions;
  const { triedRemoves } = c.stepRules;
  for (const [item, ids] of Object.entries(triedRemoves.cards)) {
    if (!tried.ids.includes(item)) fail(`triedRemoves: unknown item "${item}"`);
    ids.forEach((id) => known(id, `triedRemoves ${item}`));
  }
  for (const o of triedRemoves.outcomes) if (!tried.outcomes.includes(o)) fail(`triedRemoves: unknown outcome "${o}"`);
  for (const t of c.stepRules.treatmentNoteFor) if (!treatments.ids.includes(t)) fail(`treatmentNoteFor: unknown option "${t}"`);
  for (const e of [...c.stepRules.lighterWhenEnergy, ...Object.keys(c.stepRules.points.energyEffort)]) {
    if (!energy.includes(e)) fail(`step rules: unknown energy "${e}"`);
  }
}
