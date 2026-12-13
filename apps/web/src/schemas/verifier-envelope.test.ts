import { expect, it } from 'vitest';
import { z } from 'zod';
import { verifierEnvelope } from './verifier-envelope';
import { verifierFixtures } from './verifier-test-fixtures.test-support';

it('pins the signed message version, nonce, token and grant version', () => {
  const envelope = z.strictObject(verifierEnvelope);
  expect(envelope.parse(verifierFixtures.envelope)).toEqual(
    verifierFixtures.envelope
  );
  expect(
    envelope.safeParse({ ...verifierFixtures.envelope, version: 2 }).success
  ).toBe(false);
  expect(
    envelope.safeParse({ ...verifierFixtures.envelope, nonce: 'A'.repeat(64) })
      .success
  ).toBe(false);
  expect(
    envelope.safeParse({
      ...verifierFixtures.envelope,
      accessToken: 'bad token',
    }).success
  ).toBe(false);
  expect(
    envelope.safeParse({ ...verifierFixtures.envelope, grantVersion: 0 })
      .success
  ).toBe(false);
});
