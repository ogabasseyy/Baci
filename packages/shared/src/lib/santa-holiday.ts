const lagosCalendar = new Intl.DateTimeFormat('en', {
  calendar: 'gregory',
  numberingSystem: 'latn',
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

// Midnight on December 26, 2026 in Lagos.
const savingsChallengeClose = Date.parse('2026-12-25T23:00:00Z');

export const SANTA_WISH_WINDOW_NOTICE_MAX_LENGTH = 200;

type SantaHolidayState = {
  phase: 'off' | 'coming' | 'wishes';
  showSavingsBanner: boolean;
};

export function getSantaHolidayState(now = new Date()): SantaHolidayState {
  const parts = lagosCalendar.formatToParts(now);
  const month = parts.find((part) => part.type === 'month')?.value;
  if (month !== '12') {
    return { phase: 'off', showSavingsBanner: false };
  }

  const day = Number(parts.find((part) => part.type === 'day')?.value);
  const year = parts.find((part) => part.type === 'year')?.value;
  return {
    // Preserve the regular Santa campaign's annual December season.
    phase: day < 25 ? 'coming' : 'wishes',
    // The 2026 challenge can be discovered before enrollment opens on Dec 7.
    showSavingsBanner: year === '2026' && !hasSantaSavingsChallengeEnded(now),
  };
}

export function hasSantaSavingsChallengeEnded(now = new Date()): boolean {
  return now.getTime() >= savingsChallengeClose;
}
