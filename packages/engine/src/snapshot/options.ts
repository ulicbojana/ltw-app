import { RulesError } from './rules.js';
import { SnapshotInputError } from './score.js';

/**
 * Screens 9a (periods), 9b, 10 and 11 (brief 4.5): which option ids exist. Data from
 * content/snapshot-options.json. These answers do not change the score; they are stored with the
 * Snapshot on screen 16 for the treatment note and the step engine.
 */
export interface SnapshotOptions {
  version: string;
  periods: { ids: string[] };
  treatments: { ids: string[]; exclusive: string[] };
  tried: { ids: string[]; withoutOutcome: string[]; outcomes: string[] };
  minutes: number[];
  energy: string[];
}

export interface SnapshotExtras {
  periods: string;
  treatments: string[];
  /** Ticked items on screen 10 with their outcome; null for items that have no outcome question. */
  tried: Record<string, string | null>;
  fitsLife: { minutes: number; energy: string; quietPlace: boolean | null };
}

function ids(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((v) => typeof v === 'string' && v.length > 0)) {
    throw new RulesError(`${name} must be a non-empty array of ids`);
  }
  if (new Set(value).size !== value.length) throw new RulesError(`${name} has duplicates`);
  return value as string[];
}

function subset(value: unknown, all: string[], name: string): string[] {
  const list = ids(value, name);
  for (const id of list) if (!all.includes(id)) throw new RulesError(`${name} has unknown id "${id}"`);
  return list;
}

export function parseSnapshotOptions(raw: unknown): SnapshotOptions {
  const r = raw as Partial<SnapshotOptions> | null;
  if (typeof r !== 'object' || r === null) throw new RulesError('snapshot options must be an object');
  if (typeof r.version !== 'string' || r.version.length === 0) throw new RulesError('version must be a non-empty string');
  const treatments = ids(r.treatments?.ids, 'treatments.ids');
  const tried = ids(r.tried?.ids, 'tried.ids');
  if (!Array.isArray(r.minutes) || r.minutes.length === 0 || !r.minutes.every((m) => Number.isInteger(m) && m > 0)) {
    throw new RulesError('minutes must be a non-empty array of whole numbers');
  }
  return {
    version: r.version,
    periods: { ids: ids(r.periods?.ids, 'periods.ids') },
    treatments: { ids: treatments, exclusive: subset(r.treatments?.exclusive, treatments, 'treatments.exclusive') },
    tried: {
      ids: tried,
      withoutOutcome: subset(r.tried?.withoutOutcome, tried, 'tried.withoutOutcome'),
      outcomes: ids(r.tried?.outcomes, 'tried.outcomes'),
    },
    minutes: r.minutes,
    energy: ids(r.energy, 'energy'),
  };
}

/** Throws SnapshotInputError; messages name the field only, never what she answered. */
export function validateSnapshotExtras(x: SnapshotExtras, options: SnapshotOptions): void {
  if (!options.periods.ids.includes(x.periods)) throw new SnapshotInputError('Unknown option for periods');
  validateStepAnswers(x, options);
}

/** Screens 9b, 10 and 11: the answers the step engine needs (brief 5). */
export function validateStepAnswers(x: Omit<SnapshotExtras, 'periods'>, options: SnapshotOptions): void {
  const { treatments } = x;
  if (treatments.length === 0) throw new SnapshotInputError('treatments needs at least one option');
  if (!treatments.every((id) => options.treatments.ids.includes(id))) throw new SnapshotInputError('Unknown option in treatments');
  if (new Set(treatments).size !== treatments.length) throw new SnapshotInputError('treatments has duplicates');
  if (treatments.length > 1 && treatments.some((id) => options.treatments.exclusive.includes(id))) {
    throw new SnapshotInputError('treatments combines options that exclude each other');
  }

  for (const [id, outcome] of Object.entries(x.tried)) {
    if (!options.tried.ids.includes(id)) throw new SnapshotInputError('Unknown item in tried');
    const valid = options.tried.withoutOutcome.includes(id) ? outcome === null : outcome !== null && options.tried.outcomes.includes(outcome);
    if (!valid) throw new SnapshotInputError('Invalid outcome in tried');
  }

  if (!options.minutes.includes(x.fitsLife.minutes)) throw new SnapshotInputError('Unknown option for minutes');
  if (!options.energy.includes(x.fitsLife.energy)) throw new SnapshotInputError('Unknown option for energy');
}
