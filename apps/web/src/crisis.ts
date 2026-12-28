/**
 * Crisis numbers (brief 8.5). The list shipped in the bundle IS the built-in fallback,
 * so the crisis screen can never be blank, also offline (CLAUDE.md rule 10).
 * Loading live numbers from the server (plan 6.1, GET /v1/crisis-numbers) comes later.
 */
import crisis from '../../../content/crisis-numbers.json';

export interface Helpline {
  /** Name: `crisis.helplines.<id>` in resources. */
  id: string;
  /** `show` as written in Screen Copy, `tel` for the call link, `network` when it works on one network only. */
  numbers: { show: string; tel: string; network?: string }[];
}

export interface CountryNumbers {
  id: string;
  timeZones: string[];
  emergency: string;
  helplines: Helpline[];
}

export const FALLBACK_NUMBERS: CountryNumbers[] = crisis.countries as CountryNumbers[];
export const CRISIS_NUMBERS_VERSION: string = crisis.version;

/** Country from the phone's time zone (brief 8.5; IP and settings come later). */
export function countryFromTimeZone(timeZone: string | undefined, list = FALLBACK_NUMBERS): CountryNumbers | null {
  if (!timeZone) return null;
  return list.find((c) => c.timeZones.includes(timeZone)) ?? null;
}

export function phoneTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}
