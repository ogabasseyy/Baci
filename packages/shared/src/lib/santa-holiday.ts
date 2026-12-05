export { getMsUntilNextSantaHolidayMidnight } from './santa-holiday-midnight';
export { parseSantaWishWindowNotice } from './santa-wish-window-notice';

const lagosCalendar = new Intl.DateTimeFormat('en', {
  calendar: 'gregory',
  numberingSystem: 'latn',
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

// December 7–25, 2026 are inclusive in Lagos. The exclusive cutoff is midnight
// at the start of December 26, so all of December 25 is in the window.
// The server gates enrollment.
const savingsChallengeOpen = Date.parse('2026-12-06T23:00:00Z');
const savingsChallengeClose = Date.parse('2026-12-25T23:00:00Z');

type SantaHolidayState = {
  phase: 'off' | 'coming' | 'wishes';
  showSavingsBanner: boolean;
};

/**
 * Regular Santa wishes recur annually from December 25 through December 31 in
 * Lagos. The coming phase runs December 1–24. The Savings banner belongs to
 * the one-time 2026 challenge.
 */
export function getSantaHolidayState(now = new Date()): SantaHolidayState {
  const parts = lagosCalendar.formatToParts(now);
  const month = parts.find((part) => part.type === 'month')?.value;
  if (month !== '12') {
    return { phase: 'off', showSavingsBanner: false };
  }

  const day = Number(parts.find((part) => part.type === 'day')?.value);
  const year = parts.find((part) => part.type === 'year')?.value;
  return {
    phase: day < 25 ? 'coming' : 'wishes',
    // The 2026 challenge can be discovered before enrollment opens on Dec 7.
    showSavingsBanner: year === '2026' && !hasSantaSavingsChallengeEnded(now),
  };
}

export function hasSantaSavingsChallengeEnded(now = new Date()): boolean {
  return getSantaSavingsEnrollmentPhase(now) === 'closed';
}

export function getSantaSavingsEnrollmentPhase(
  now = new Date()
): 'upcoming' | 'open' | 'closed' {
  const timestamp = now.getTime();
  if (timestamp < savingsChallengeOpen) return 'upcoming';
  return timestamp < savingsChallengeClose ? 'open' : 'closed';
}
