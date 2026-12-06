import { expect, it } from 'vitest';
import { isAdmissionSourceFresh } from './is-admission-source-fresh';

it.each([
  [undefined, false],
  [0, false],
  [100_000.5, false],
  [39_999, false],
  [40_000, true],
  [105_000, true],
  [105_001, false],
])('checks the source timestamp %s against the read deadline', (confirmedAtMs, expected) => {
  expect(isAdmissionSourceFresh(confirmedAtMs, 100_000, 60_000)).toBe(expected);
});
