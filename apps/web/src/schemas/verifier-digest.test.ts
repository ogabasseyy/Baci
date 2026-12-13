import { expect, it } from 'vitest';
import { verifierDigest } from './verifier-digest';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('accepts only 64 lowercase hexadecimal characters', () => {
  expect(verifierDigest.parse(verifierFixtures.digest)).toBe(
    verifierFixtures.digest
  );
  expect(verifierDigest.safeParse('A'.repeat(64)).success).toBe(false);
  expect(verifierDigest.safeParse('a'.repeat(63)).success).toBe(false);
});
