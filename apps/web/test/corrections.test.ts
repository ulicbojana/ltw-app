/**
 * Ivana's corrections to Screen Copy v5.1 (17 Dec 2026), as far as they are in this build.
 * The list and the status of each item: docs/copy-corrections.md.
 */
import { describe, expect, it } from 'vitest';
import app from '../../../resources/en/app.json';
import snapshot from '../../../resources/en/snapshot.json';
import review from '../../../resources/en/review.json';
import step from '../../../resources/en/step.json';
import notifications from '../../../resources/en/notifications.json';
import checkinCopy from '../../../resources/en/checkin.json';
import fallback from '../../../content/step-fallback.json';
import checkinRules from '../../../content/checkin-rules.json';

describe('copy corrections (Ivana, 17 and 28 Dec 2026)', () => {
  it('1, 2: screen 23 Harder and No change', () => {
    expect(review.outcomes.harder).toBe(
      "This week was harder. Let's set this step aside and try something else. If things keep getting harder, please talk to your doctor.",
    );
    expect(review.outcomes.no_change).toBe(
      "You gave it a real try, and it didn't change much. That's useful to know. Let's try something different.",
    );
  });

  it('3: no card fits → the lighter version of an easy step from her topic, with the gentle line', () => {
    expect(fallback.byTopic).toEqual({ sleep: 'C06', mood: 'N1', focus: 'N5', body: 'C17' });
    expect(fallback.cardVersion).toBe('lighter');
    expect(step.fallbackIntro).toBe("This is a gentle place to start. We'll suggest more as your diary grows.");
    const titles = checkinCopy.cards as Record<string, string>;
    expect(Object.values(fallback.byTopic).map((id) => titles[id])).toEqual([
      'Breathe slowly',
      'Come back to the moment',
      'Planned short breaks',
      'Three gentle stretches',
    ]);
  });

  it('4: membership message at most 2 in any 7 days', () => {
    expect(checkinRules.membershipMessage).toEqual({ maxPerWindow: 2, windowDays: 7 });
  });

  it('7: screen 16 reminder question', () => {
    expect(app.save.reminderLegend).toBe('Want a gentle reminder to check in?');
    expect(app.save.reminder).toEqual({ morning: 'Morning', evening: 'Evening', none: 'No thanks' });
  });

  it('8: screen 3 keeps cancer now and corrects only cancer before (Ivana, 28 Dec 2026)', () => {
    expect(app.safetyCheck.items.cancer_now).toBe("I have cancer, or I'm being treated for it (including hormone treatment)");
    expect(app.safetyCheck.items.cancer_before).toBe("I've had cancer of the breast, ovary or uterus");
  });

  it('9, 10: pattern name, m1, f4 and the danger line', () => {
    expect(snapshot.patterns.running_on_empty.name).toBe('Running on empty');
    expect(snapshot.statements.m1).toMatch(/more than I used to$/);
    expect(snapshot.statements.f4).toMatch(/more than I used to$/);
    expect(app.crisis.danger).toBe("If you're in danger right now, call {number}.");
  });

  it('Q7: the reminder notification has no health content and no name', () => {
    expect(notifications.reminder).toEqual({ title: 'Time for your check-in' });
  });
});
