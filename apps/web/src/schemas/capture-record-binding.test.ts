import { expect, it } from 'vitest';
import { captureRecordBinding } from './capture-record-binding';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('validates binding digests and preserves the stored-row stripping contract', () => {
  const { id, digest } = verifierFixtures;
  const binding = {
    id,
    merchantId: id,
    buildId: id,
    buildDigest: digest,
    keyDigest: digest,
    evidenceDigest: digest,
  };
  expect(captureRecordBinding.parse({ ...binding, extra: true })).toEqual(
    binding
  );
  expect(
    captureRecordBinding.safeParse({ ...binding, keyDigest: 'A'.repeat(64) })
      .success
  ).toBe(false);
});
