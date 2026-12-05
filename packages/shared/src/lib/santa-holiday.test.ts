import { describe, expect, it } from 'vitest';
import { getSantaHolidayState } from './santa-holiday';

describe('Ogabassey Santa holiday state', () => {
  it.each([
    ['2026-11-30T22:59:59.999Z', 'off', false],
    ['2026-11-30T23:00:00.000Z', 'coming', true],
    ['2026-12-06T23:00:00.000Z', 'coming', true],
    ['2026-12-24T22:59:59.999Z', 'coming', true],
    ['2026-12-24T23:00:00.000Z', 'wishes', true],
    ['2026-12-25T23:00:00.000Z', 'wishes', false],
    ['2026-12-31T23:00:00.000Z', 'off', false],
    ['2027-12-01T12:00:00.000Z', 'coming', false],
  ])('uses Lagos time at %s', (timestamp, phase, showSavingsBanner) => {
    expect(getSantaHolidayState(new Date(timestamp))).toEqual({
      phase,
      showSavingsBanner,
    });
  });
});
