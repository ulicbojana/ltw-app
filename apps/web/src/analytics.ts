/**
 * Anonymous events (brief 11.1). Events never carry answers (CLAUDE.md rule 7).
 *
 * There is no events endpoint yet (plan 6.1 has none for analytics), so this sender
 * is a seam: tests and the app call it with the exact payload, and wiring it to the
 * own events table comes with the analytics work. No third-party script, ever.
 */
export interface ExitShownEvent {
  name: 'exit_shown';
  /** Exit type only (age, pregnancy, serious_illness, see_doctor_first). No id, no answers. */
  type: string;
}

/**
 * Check-in saved (brief 11.1). Plan Q4 (Ivana, 17 Dec 2026): analytics may carry the topic only;
 * answers, reasons and cards stay in the vault and the team sees them only in aggregate reports.
 * So "tried or not" is not sent.
 */
export interface CheckinCompletedEvent {
  name: 'checkin_completed';
  day: number;
  fromReminder: boolean;
}

/** A warning was shown (brief 11.1). */
export interface AmberShownEvent {
  name: 'amber_shown';
  type: string;
}

/**
 * A safety screen opened (brief 11.1): 6a, crisis screen, Support, screen 21. Carries no answer.
 * Before the account exists this is only counted (Ivana, 28 Dec 2026): the events endpoint must
 * store such an event without any id that could later be tied to her.
 */
export interface SafetyRouteEvent {
  name: 'safety_route';
  screen: string;
}

export type AnalyticsEvent = ExitShownEvent | CheckinCompletedEvent | AmberShownEvent | SafetyRouteEvent;

type Sender = (event: AnalyticsEvent) => void;

let sender: Sender = () => {};

export function setAnalyticsSender(s: Sender): void {
  sender = s;
}

export function track(event: AnalyticsEvent): void {
  try {
    sender(event);
  } catch {
    // Analytics must never break a screen, least of all an exit.
  }
}
