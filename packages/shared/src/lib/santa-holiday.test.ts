import { describe, expect, it } from 'vitest';
import {
  getSantaHolidayState,
  getSantaSavingsEnrollmentPhase,
  santaEmailAttribution,
} from './santa-holiday';

describe('Ogabassey Santa holiday state', () => {
  it.each([
    ['2026-11-30T22:59:59.999Z', 'off', false],
    ['2026-11-30T23:00:00.000Z', 'coming', true],
    ['2026-12-06T23:00:00.000Z', 'coming', true],
    ['2026-12-24T22:59:59.999Z', 'coming', true],
    ['2026-12-24T23:00:00.000Z', 'wishes', true],
    ['2026-12-25T22:59:59.999Z', 'wishes', true],
    ['2026-12-25T23:00:00.000Z', 'wishes', false],
    ['2026-12-31T23:00:00.000Z', 'off', false],
    ['2027-12-01T12:00:00.000Z', 'coming', false],
    ['2027-12-24T22:59:59.999Z', 'coming', false],
    ['2027-12-24T23:00:00.000Z', 'wishes', false],
  ])('uses Lagos time at %s', (timestamp, phase, showSavingsBanner) => {
    expect(getSantaHolidayState(new Date(timestamp))).toEqual({
      phase,
      showSavingsBanner,
    });
  });
});

describe('the inclusive December 7–25, 2026 Lagos savings window', () => {
  it.each([
    ['2026-12-06T22:59:59.999Z', 'upcoming'],
    ['2026-12-06T23:00:00.000Z', 'open'],
    ['2026-12-25T22:59:59.999Z', 'open'],
    ['2026-12-25T23:00:00.000Z', 'closed'],
  ])('reports %s as %s', (timestamp, phase) => {
    expect(getSantaSavingsEnrollmentPhase(new Date(timestamp))).toBe(phase);
  });
});

it('only forwards the four Santa parameters from known campaign batches', () => {
  const source = {
    utm_source: 'ogabassey',
    utm_medium: 'email',
    utm_campaign: 'santa_2026',
    utm_content: '1a_02c0b105',
  };
  expect(santaEmailAttribution({ ...source, token: 'secret' })).toEqual(source);
  expect(
    santaEmailAttribution({ ...source, utm_content: '1a_00000000' })
  ).toBeUndefined();
  expect(
    santaEmailAttribution({ ...source, utm_campaign: ['santa_2026'] })
  ).toBeUndefined();
});
