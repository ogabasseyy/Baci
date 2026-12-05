import { describe, expect, it } from 'vitest';
import {
  getSantaHolidayState,
  getSantaSavingsEnrollmentPhase,
  parseSantaWishWindowNotice,
} from './santa-holiday';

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

describe('the announced 2026 Santa Savings dates', () => {
  it.each([
    ['2026-12-06T22:59:59.999Z', 'upcoming'],
    ['2026-12-06T23:00:00.000Z', 'open'],
    ['2026-12-25T22:59:59.999Z', 'open'],
    ['2026-12-25T23:00:00.000Z', 'closed'],
  ])('reports %s as %s', (timestamp, phase) => {
    expect(getSantaSavingsEnrollmentPhase(new Date(timestamp))).toBe(phase);
  });
});

describe('Santa wish-window notices', () => {
  const code = 'SANTA_WISHES_NOT_OPEN';
  const fallback = 'Santa is taking a break. You can still ask us a question.';

  it.each([
    [{ code, message: ` ${'x'.repeat(200)} ` }, 'x'.repeat(200)],
    [{ code, message: 'x'.repeat(201) }, fallback],
    [{ code }, fallback],
    [{ code, message: '  ' }, fallback],
    [{ code, message: 42 }, fallback],
    [{ code: 'ANOTHER_ERROR', message: 'Unrelated conflict' }, null],
    [null, null],
  ])('parses a notice from %j', (body, notice) => {
    expect(parseSantaWishWindowNotice(body)).toBe(notice);
  });
});
