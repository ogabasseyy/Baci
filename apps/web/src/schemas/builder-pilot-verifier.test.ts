import { expect, it } from 'vitest';
import {
  buildMessage,
  captureMessage,
  verifierReceipt,
} from './builder-pilot-verifier';

const id = 'a1e5c9ba-b892-481d-8d62-c9ede40439ad';
const digest = 'a'.repeat(64);
const receipt = {
  merchantId: id,
  jobId: id,
  attemptNonce: id,
  buildDigest: digest,
  receiptDigest: digest,
  hostOrigin: 'https://synthetic.mybaci.store',
  workerBuildDigest: digest,
};
const envelope = {
  version: 1,
  nonce: digest,
  expiresAt: 1200,
  accessToken: 'synthetic.linked.token',
  actorUserId: id,
  connectionId: id,
  grantVersion: 1,
};

it('requires the Worker digest alongside the independently verified prerender digest', () => {
  expect(verifierReceipt.parse(receipt)).toEqual(receipt);
  expect(
    verifierReceipt.safeParse({ ...receipt, workerBuildDigest: undefined })
      .success
  ).toBe(false);
  expect(
    buildMessage.safeParse({ ...receipt, ...envelope, grantVersion: 0 }).success
  ).toBe(false);
  expect(buildMessage.parse({ ...receipt, ...envelope }).connectionId).toBe(id);
});

it('accepts capture selectors but excludes client-provided evidence bytes', () => {
  const selection = {
    ...envelope,
    merchantId: id,
    buildId: id,
    routeId: '/',
    idempotencyKey: id,
  };
  expect(captureMessage.parse(selection)).toEqual(selection);
  expect(
    captureMessage.safeParse({ ...selection, bytes: 'synthetic-png' }).success
  ).toBe(false);
});
