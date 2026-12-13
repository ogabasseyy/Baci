import { describe, expect, it } from 'vitest';
import {
  getOxygenMaximumBirthDateParts,
  isValidOxygenBirthDate,
} from './birth-date-validation';

describe('oxygen birth date validation', () => {
  it('enforces real calendar dates at least 18 years old', () => {
    const today = new Date('2026-12-10T12:00:00.000Z');
    expect(isValidOxygenBirthDate('2008-12-10', today)).toBe(true);
    expect(isValidOxygenBirthDate('2008-12-11', today)).toBe(false);
    expect(isValidOxygenBirthDate('2026-12-10', today)).toBe(false);
    expect(isValidOxygenBirthDate('1990-02-30', today)).toBe(false);
    expect(isValidOxygenBirthDate('1899-12-31', today)).toBe(false);
  });

  it('uses UTC calendar date consistently near midnight across timezones', () => {
    const lateUtc = new Date('2026-12-09T23:30:00.000Z');
    expect(getOxygenMaximumBirthDateParts(lateUtc)).toEqual({
      year: 2008,
      month: 12,
      day: 9,
    });
    expect(isValidOxygenBirthDate('2008-12-09', lateUtc)).toBe(true);
    expect(isValidOxygenBirthDate('2008-12-10', lateUtc)).toBe(false);
  });

  it('clamps leap-day cutoffs to February 28 rather than overflowing to March 1', () => {
    const leapDay = new Date('2028-02-29T12:00:00.000Z');
    expect(getOxygenMaximumBirthDateParts(leapDay)).toEqual({
      year: 2010,
      month: 2,
      day: 28,
    });
    expect(isValidOxygenBirthDate('2010-02-28', leapDay)).toBe(true);
    expect(isValidOxygenBirthDate('2010-03-01', leapDay)).toBe(false);
  });
});
