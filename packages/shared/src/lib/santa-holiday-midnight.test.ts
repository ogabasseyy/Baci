import { describe, expect, it } from 'vitest';
import { getMsUntilNextSantaHolidayMidnight } from './santa-holiday-midnight';

describe('next Santa holiday midnight in Lagos', () => {
  it.each([
    ['2026-12-24T22:59:59.999Z', 1],
    ['2026-12-24T23:00:00.001Z', 86_399_999],
    ['2026-12-25T11:00:00.000Z', 43_200_000],
    ['2027-12-31T22:59:31.723Z', 28_277],
  ])('at %s returns %d milliseconds until midnight', (timestamp, expected) => {
    expect(getMsUntilNextSantaHolidayMidnight(new Date(timestamp))).toBe(
      expected
    );
  });

  it('at exact Lagos midnight returns a full day to the following midnight', () => {
    const midnight = new Date('2026-12-24T23:00:00.000Z');

    expect(getMsUntilNextSantaHolidayMidnight(midnight)).toBe(86_400_000);
  });
});
