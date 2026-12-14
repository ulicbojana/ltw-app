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

export type AnalyticsEvent = ExitShownEvent;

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
