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

// Public batch labels, never a per-recipient identifier. Do not pass through
// unrelated search parameters from the browser or arbitrary incoming app links.
const santaBatches = new Set([
  '1a_02c0b105',
  '1a_17de8cd1',
  '1a_57de19bc',
  '1a_5d315355',
  '1a_63e75c4c',
  '1a_75f215e1',
  '1a_c06381a3',
  '1a_ca29b23f',
  '1a_e2f0ca85',
  '1b_0a77bbaf',
  '1b_78abb12d',
  '1b_868e9d62',
  '1b_8e7224d6',
  '1b_dd8623b2',
  '2_79a88fb9',
  '3_ef588b49',
  '4_0a7f5b7e',
  '4_8a3d3d26',
  '5_01af0085',
  '5_57ae24a7',
  '6_f522ca2f',
  '7_5044f58e',
]);
export function santaEmailAttribution(params: Record<string, unknown>) {
  const { utm_source, utm_medium, utm_campaign, utm_content } = params;
  if (
    utm_source === 'ogabassey' &&
    utm_medium === 'email' &&
    utm_campaign === 'santa_2026' &&
    typeof utm_content === 'string' &&
    santaBatches.has(utm_content)
  )
    return { utm_source, utm_medium, utm_campaign, utm_content };
  return undefined;
}
