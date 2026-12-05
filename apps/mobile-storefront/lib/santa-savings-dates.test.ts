import { expect, it } from '@jest/globals';
import {
  formatSantaCampaignRange,
  formatSantaScheduleTime,
} from './santa-savings-dates';

it.each([
  ['2026-12-07', '2026-12-25', '7–25 December 2026'],
  ['2026-12-25', '2026-12-25', '25 December 2026'],
  ['2026-12-23', '2027-01-03', '23 December 2026–3 January 2027'],
  [undefined, '2026-12-25', null],
  ['2026-12-25', '2026-12-07', null],
  ['2026-02-31', '2026-03-01', null],
])('formats campaign dates %s through %s', (opensOn, deadline, expected) => {
  expect(formatSantaCampaignRange(opensOn, deadline)).toBe(expected);
});

it.each([
  ['2026-12-25T11:00:00+00:00', '25 December 2026 at 12:00 PM Lagos time'],
  ['2026-12-25T23:15:30Z', '26 December 2026 at 12:15:30 AM Lagos time'],
  [
    '2026-12-25T23:00:00.000001Z',
    '26 December 2026 at 12:00:00.000001 AM Lagos time',
  ],
  ['2026-12-25T23:00:00+00:00', null],
  ['2026-12-26T00:00:00+01:00', null],
  ['invalid', null],
  [undefined, null],
])('formats the exact Lagos time when needed for %s', (timestamp, expected) => {
  expect(formatSantaScheduleTime(timestamp)).toBe(expected);
});
