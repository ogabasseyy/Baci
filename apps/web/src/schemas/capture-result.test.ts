import { expect, it } from 'vitest';
import { captureResult } from './capture-result';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('bounds a strict capture result', () => {
  const { id, digest } = verifierFixtures;
  const result = {
    evidenceId: id,
    buildId: id,
    buildDigest: digest,
    previewUrl: 'https://example.test/preview',
  };
  expect(captureResult.parse(result)).toEqual(result);
  expect(
    captureResult.safeParse({ ...result, buildDigest: 'A'.repeat(64) }).success
  ).toBe(false);
  expect(captureResult.safeParse({ ...result, extra: true }).success).toBe(
    false
  );
});
