import { expect, it } from '@jest/globals';
import { formatSantaCampaignRange } from './santa-savings-dates';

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
