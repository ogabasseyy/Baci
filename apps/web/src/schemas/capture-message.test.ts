import { expect, it } from 'vitest';
import { captureMessage } from './capture-message';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('accepts signed selectors but rejects client-provided evidence bytes', () => {
  const message = {
    ...verifierFixtures.envelope,
    merchantId: verifierFixtures.id,
    ...verifierFixtures.selection,
  };
  expect(captureMessage.parse(message)).toEqual(message);
  expect(
    captureMessage.safeParse({ ...message, bytes: 'synthetic-png' }).success
  ).toBe(false);
});
