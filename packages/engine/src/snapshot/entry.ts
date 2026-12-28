/**
 * Entry checks before the Snapshot (brief 8.1): age on screen 2 and the safety check
 * on screen 3. Pure; stores nothing. All values are [PROVISIONAL] data in
 * content/safety-entry.json.
 */

export interface EntryRules {
  version: string;
  date: string;
  status: string;
  /** Exits: `underAgeExit` below `min`, `outOfRangeExit` outside rangeMin-rangeMax (Screen Copy v5.1, screen 2). */
  age: { min: number; rangeMin: number; rangeMax: number; underAgeExit: string; outOfRangeExit: string };
  /** Exit types, first wins when more than one applies. */
  exitOrder: string[];
  safetyCheckItems: { id: string; exit: string }[];
}

export interface EntryInput {
  /** Age in whole years (screen 2). */
  age?: number;
  /** Ticked item ids (screen 3). */
  safetyItems?: string[];
}

export interface EntryResult {
  entryRulesVersion: string;
  /** Exit type (also the `exit_shown` event type), or null to continue. */
  exit: string | null;
}

export class EntryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EntryInputError';
  }
}

export class EntryRulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EntryRulesError';
  }
}

export function checkEntry(input: EntryInput, rules: EntryRules): EntryResult {
  const exits = new Set<string>();
  if (input.age !== undefined) {
    if (!Number.isInteger(input.age) || input.age < 0 || input.age > 150) {
      throw new EntryInputError('age must be a whole number of years');
    }
    const { min, rangeMin, rangeMax, underAgeExit, outOfRangeExit } = rules.age;
    if (input.age < min) exits.add(underAgeExit);
    else if (input.age < rangeMin || input.age > rangeMax) exits.add(outOfRangeExit);
  }
  if (input.safetyItems !== undefined) {
    const byId = new Map(rules.safetyCheckItems.map((i) => [i.id, i.exit]));
    for (const id of input.safetyItems) {
      const exit = byId.get(id);
      if (exit === undefined) throw new EntryInputError('Unknown safety check item');
      exits.add(exit);
    }
  }
  return {
    entryRulesVersion: rules.version,
    exit: rules.exitOrder.find((e) => exits.has(e)) ?? null,
  };
}

function fail(message: string): never {
  throw new EntryRulesError(message);
}

export function parseEntryRules(raw: unknown): EntryRules {
  const r = raw as Partial<EntryRules> | null;
  if (typeof r !== 'object' || r === null) fail('entry rules must be an object');
  for (const k of ['version', 'date', 'status'] as const) {
    if (typeof r[k] !== 'string' || r[k].length === 0) fail(`${k} must be a non-empty string`);
  }
  const age = r.age;
  if (
    !age ||
    ![age.min, age.rangeMin, age.rangeMax].every((n) => Number.isInteger(n)) ||
    age.rangeMin > age.rangeMax
  ) {
    fail('age needs whole numbers min, rangeMin <= rangeMax');
  }
  if (!Array.isArray(r.exitOrder) || !r.exitOrder.includes(age.underAgeExit) || !r.exitOrder.includes(age.outOfRangeExit)) {
    fail('exitOrder must be an array that includes both age exits');
  }
  if (new Set(r.exitOrder).size !== r.exitOrder.length) fail('exitOrder has duplicates');
  if (!Array.isArray(r.safetyCheckItems) || r.safetyCheckItems.length === 0) fail('safetyCheckItems must be a non-empty array');
  const ids = new Set<string>();
  for (const item of r.safetyCheckItems) {
    if (typeof item?.id !== 'string' || item.id.length === 0) fail('every safety check item needs an id');
    if (ids.has(item.id)) fail(`duplicate safety check item "${item.id}"`);
    ids.add(item.id);
    if (!r.exitOrder.includes(item.exit)) fail(`item "${item.id}" has an exit that is not in exitOrder`);
  }
  return r as EntryRules;
}
