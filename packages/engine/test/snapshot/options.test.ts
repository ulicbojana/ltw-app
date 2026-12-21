import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSnapshotOptions, validateSnapshotExtras, type SnapshotExtras } from '../../src/index.js';

const raw = JSON.parse(readFileSync(new URL('../../../../content/snapshot-options.json', import.meta.url), 'utf8'));
const options = parseSnapshotOptions(raw);
const ok: SnapshotExtras = {
  periods: 'irregular',
  treatments: ['hrt', 'thyroid'],
  tried: { writing: 'helped', supplements: null },
  fitsLife: { minutes: 15, energy: 'low', quietPlace: null },
};

describe('snapshot options (brief 4.5)', () => {
  it('accepts valid answers, also with nothing tried', () => {
    expect(() => validateSnapshotExtras(ok, options)).not.toThrow();
    expect(() => validateSnapshotExtras({ ...ok, tried: {} }, options)).not.toThrow();
  });

  it.each<[string, Partial<SnapshotExtras>]>([
    ['unknown periods', { periods: 'zz-secret' }],
    ['no treatment option', { treatments: [] }],
    ['unknown treatment', { treatments: ['zz-secret'] }],
    ['duplicate treatment', { treatments: ['hrt', 'hrt'] }],
    ['"None of these" with another', { treatments: ['none', 'hrt'] }],
    ['unknown tried item', { tried: { 'zz-secret': null } }],
    ['missing outcome', { tried: { writing: null } }],
    ['outcome where none is asked', { tried: { supplements: 'helped' } }],
    ['unknown outcome', { tried: { writing: 'zz-secret' } }],
    ['unknown minutes', { fitsLife: { minutes: 7, energy: 'low', quietPlace: null } }],
    ['unknown energy', { fitsLife: { minutes: 5, energy: 'zz-secret', quietPlace: null } }],
  ])('refuses %s without echoing it', (_name, over) => {
    let message = '';
    try {
      validateSnapshotExtras({ ...ok, ...over }, options);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain('zz-secret');
  });

  it('refuses a broken content file', () => {
    expect(() => parseSnapshotOptions({ ...raw, minutes: [] })).toThrow(/minutes/);
    expect(() => parseSnapshotOptions({ ...raw, treatments: { ids: ['hrt'], exclusive: ['none'] } })).toThrow(/unknown id/);
  });
});
