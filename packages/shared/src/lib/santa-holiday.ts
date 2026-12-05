const lagosCalendar = new Intl.DateTimeFormat('en', {
  calendar: 'gregory',
  numberingSystem: 'latn',
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

// The announced 2026 dates, at midnight in Lagos. The server gates enrollment.
const savingsChallengeOpen = Date.parse('2026-12-06T23:00:00Z');
const savingsChallengeClose = Date.parse('2026-12-25T23:00:00Z');
const santaWishWindowNoticeMaxLength = 200;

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
  return getSantaSavingsEnrollmentPhase(now) === 'closed';
}

export function getSantaSavingsEnrollmentPhase(
  now = new Date()
): 'upcoming' | 'open' | 'closed' {
  const timestamp = now.getTime();
  if (timestamp < savingsChallengeOpen) return 'upcoming';
  return timestamp < savingsChallengeClose ? 'open' : 'closed';
}

export function parseSantaWishWindowNotice(body: unknown): string | null {
  if (
    !body ||
    typeof body !== 'object' ||
    !('code' in body) ||
    body.code !== 'SANTA_WISHES_NOT_OPEN'
  ) {
    return null;
  }
  const message =
    'message' in body && typeof body.message === 'string'
      ? body.message.trim()
      : '';
  return message && message.length <= santaWishWindowNoticeMaxLength
    ? message
    : 'Santa is taking a break. You can still ask us a question.';
}
