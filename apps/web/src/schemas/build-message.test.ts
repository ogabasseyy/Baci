import { expect, it } from 'vitest';
import { buildMessage } from './build-message';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('requires a strict signed receipt with a positive grant version', () => {
  const message = { ...verifierFixtures.envelope, ...verifierFixtures.receipt };
  expect(buildMessage.parse(message)).toEqual(message);
  expect(buildMessage.safeParse({ ...message, grantVersion: 0 }).success).toBe(
    false
  );
  expect(buildMessage.safeParse({ ...message, extra: true }).success).toBe(
    false
  );
});
