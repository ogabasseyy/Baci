import { expect, it } from 'vitest';
import { captureSelection } from './capture-selection';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('bounds a strict capture selection', () => {
  const selection = verifierFixtures.selection;
  expect(captureSelection.parse(selection)).toEqual(selection);
  expect(
    captureSelection.safeParse({ ...selection, routeId: '' }).success
  ).toBe(false);
  expect(
    captureSelection.safeParse({ ...selection, routeId: 'a'.repeat(241) })
      .success
  ).toBe(false);
  expect(
    captureSelection.safeParse({ ...selection, bytes: 'synthetic-png' }).success
  ).toBe(false);
});
