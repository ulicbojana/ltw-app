/** Every id the screens can show has text in resources/en (CLAUDE.md rule 2). */
import { describe, expect, it } from 'vitest';
import snapshotRules from '../../../content/snapshot-rules.json';
import entryRules from '../../../content/safety-entry.json';
import consentVersions from '../../../content/consent-versions.json';
import { t, tList } from '../src/copy.js';
import { FALLBACK_NUMBERS, countryFromTimeZone } from '../src/crisis.js';
import { STATEMENTS, TOPICS, TRIED_WITHOUT_OUTCOME } from '../src/rules.js';
import snapshotOptions from '../../../content/snapshot-options.json';
import { optionIds } from '../src/copy.js';

describe('copy covers every id', () => {
  it('statements, topics, area words, patterns and links', () => {
    for (const topic of TOPICS) {
      expect(t(`topic.subtitles.${topic}`)).not.toBe('');
      expect(t(`snapshot.topics.${topic}`)).not.toBe('');
      for (const s of STATEMENTS[topic]) expect(t(`snapshot.statements.${s}`)).not.toBe('');
    }
    for (const band of snapshotRules.areaWords) expect(t(`snapshot.areaWords.${band.key}`)).not.toBe('');
    for (const p of snapshotRules.patterns) {
      expect(t(`snapshot.patterns.${p.id}.name`)).not.toBe('');
      expect(t(`snapshot.patterns.${p.id}.line`)).not.toBe('');
    }
    for (const l of snapshotRules.links) expect(t(`snapshot.links.${l.id}`)).not.toBe('');
  });

  it('safety-check items and every exit type', () => {
    for (const item of entryRules.safetyCheckItems) expect(t(`safetyCheck.items.${item.id}`)).not.toBe('');
    for (const exit of entryRules.exitOrder) {
      expect(t(`exit.${exit}.title`)).not.toBe('');
      expect(t(`exit.${exit}.body`)).not.toBe('');
    }
    // Pregnancy and serious illness exits come "with three questions she can ask" (brief 8.1).
    expect(tList('exit.pregnancy.questions')).toHaveLength(3);
    expect(tList('exit.serious_illness.questions')).toHaveLength(3);
  });

  it('the 9a "None of these" option uses the rules id', () => {
    expect(optionIds('aboutYou.roles.options')).toContain(snapshotRules.roles.noneId);
    // Screen 9a shows exactly the role ids the engine accepts (Ivana, 17 Dec 2026).
    expect([...optionIds('aboutYou.roles.options')].sort()).toEqual([...snapshotRules.roles.ids].sort());
  });

  it('items without an outcome exist on screen 10', () => {
    for (const id of TRIED_WITHOUT_OUTCOME) expect(optionIds('tried.items')).toContain(id);
  });

  it('screens 9a-11 offer exactly the options the server accepts on saving', () => {
    const same = (key: string, ids: (string | number)[]) => expect([...optionIds(key)].sort()).toEqual(ids.map(String).sort());
    same('aboutYou.periods.options', snapshotOptions.periods.ids);
    same('medicines.options', snapshotOptions.treatments.ids);
    same('tried.items', snapshotOptions.tried.ids);
    same('tried.outcomes', snapshotOptions.tried.outcomes);
    same('fitsLife.time.options', snapshotOptions.minutes);
    same('fitsLife.energy.options', snapshotOptions.energy);
  });

  it('throws on a missing key instead of showing invented text', () => {
    expect(() => t('nope.missing')).toThrow(/Missing copy/);
  });
});

describe('consent text versions (brief 9.4)', () => {
  it('the versions the screens send are the ones the server accepts', () => {
    expect(consentVersions.accepted.health_data).toContain(t('consent.textVersion'));
    expect(consentVersions.accepted.terms).toContain(t('save.termsTextVersion'));
    expect(consentVersions.accepted.marketing).toContain(t('save.marketingTextVersion'));
  });
});

describe('crisis numbers (brief 8.5)', () => {
  it('ship a built-in list where every country has an emergency number and a name', () => {
    expect(FALLBACK_NUMBERS.length).toBeGreaterThan(0);
    for (const c of FALLBACK_NUMBERS) {
      expect(c.emergency).toMatch(/^\d+$/);
      expect(t(`countries.${c.id}`)).not.toBe('');
      expect(t(`countryNames.${c.id}`)).not.toBe('');
      expect(c.helplines.length).toBeGreaterThan(0);
      for (const h of c.helplines) {
        expect(t(`crisis.helplines.${h.id}`)).not.toBe('');
        for (const n of h.numbers) {
          expect(n.tel).toBe(n.show.replace(/\D/g, ''));
          if (n.network) expect(t(`crisis.networks.${n.network}`)).not.toBe('');
        }
      }
    }
  });

  it('find the country from the time zone', () => {
    expect(countryFromTimeZone('Asia/Manila')?.id).toBe('PH');
    expect(countryFromTimeZone('Asia/Kuala_Lumpur')?.id).toBe('MY');
    expect(countryFromTimeZone('Europe/Belgrade')).toBeNull();
    expect(countryFromTimeZone(undefined)).toBeNull();
  });
});
