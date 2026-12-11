import {
  OXYGEN_MINIMUM_APPLICANT_AGE,
  OXYGEN_MINIMUM_BIRTH_YEAR,
} from './customer-constants';

/**
 * Returns the maximum eligible `YYYY-MM-DD` calendar components (18 years prior
 * in UTC) without overflowing Feb 29 into March 1 on non-leap cutoff years.
 */
export function getOxygenMaximumBirthDateParts(today = new Date()): {
  year: number;
  month: number;
  day: number;
} {
  const year = today.getUTCFullYear() - OXYGEN_MINIMUM_APPLICANT_AGE;
  const month = today.getUTCMonth() + 1;
  const requestedDay = today.getUTCDate();
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    year,
    month,
    day: Math.min(requestedDay, lastDayOfMonth),
  };
}

/** Validates an ISO `YYYY-MM-DD` date of birth for a real calendar date at least 18 years old. */
export function isValidOxygenBirthDate(
  value: string,
  today = new Date()
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day || year < OXYGEN_MINIMUM_BIRTH_YEAR) {
    return false;
  }
  const calendarDate = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return false;
  }
  const cutoff = getOxygenMaximumBirthDateParts(today);
  if (year > cutoff.year) return false;
  if (year < cutoff.year) return true;
  if (month !== cutoff.month) return month < cutoff.month;
  return day <= cutoff.day;
}
