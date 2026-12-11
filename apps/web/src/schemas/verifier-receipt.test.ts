import { expect, it } from 'vitest';
import { verifierReceipt } from './verifier-receipt';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('requires the Worker digest and rejects unexpected receipt fields', () => {
  const receipt = verifierFixtures.receipt;
  expect(verifierReceipt.parse(receipt)).toEqual(receipt);
  expect(
    verifierReceipt.safeParse({ ...receipt, workerBuildDigest: undefined })
      .success
  ).toBe(false);
  expect(verifierReceipt.safeParse({ ...receipt, extra: true }).success).toBe(
    false
  );
});
