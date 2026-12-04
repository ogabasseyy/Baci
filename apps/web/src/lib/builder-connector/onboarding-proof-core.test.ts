import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseBuilderOnboardingKey } from './parse-builder-onboarding-key';
import { signBuilderOnboardingIntent } from './sign-builder-onboarding-intent';
import { signBuilderOnboardingReceipt } from './sign-builder-onboarding-receipt';
import { verifyBuilderOnboardingIntent } from './verify-builder-onboarding-intent';
import { verifyBuilderOnboardingReceipt } from './verify-builder-onboarding-receipt';

const issuedAt = Date.UTC(2026, 11, 3);
const key = Buffer.alloc(32, 1).toString('base64url');
const wrongKey = Buffer.alloc(32, 2).toString('base64url');
const request = {
  state: 's'.repeat(43),
  clientId: 'baci-chatgpt-builder-v1',
  enrollmentId: '6077fb85-902c-4980-bbac-1b5dfc0942e1',
  notBefore: issuedAt - 30_000,
};
const intent = {
  ...request,
  authorizationUrl: 'https://project.supabase.co/auth/v1/oauth/authorize',
};
const receipt = {
  ...request,
  email: 'fresh@example.com',
  subject: '9148021d-68af-4d6a-b81a-eba0cf2c580f',
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(issuedAt);
});

afterEach(() => vi.useRealTimers());

it('round-trips each purpose and its enrollment binding with independent lifetimes', () => {
  expect(
    verifyBuilderOnboardingIntent(signBuilderOnboardingIntent(intent, key), key)
  ).toMatchObject({ ...intent, issuedAt, expiresAt: issuedAt + 600_000 });
  expect(
    verifyBuilderOnboardingReceipt(
      signBuilderOnboardingReceipt(receipt, key),
      key
    )
  ).toMatchObject({ ...receipt, issuedAt, expiresAt: issuedAt + 300_000 });
});

it('rejects a noncanonical signing key, the wrong key, an altered payload, and the wrong purpose', () => {
  expect(parseBuilderOnboardingKey(key)).toEqual(Buffer.alloc(32, 1));
  const noncanonical = `${key.slice(0, -1)}F`;
  expect(Buffer.from(noncanonical, 'base64url')).toEqual(
    Buffer.from(key, 'base64url')
  );
  expect(() => parseBuilderOnboardingKey(noncanonical)).toThrow('signing key');
  const token = signBuilderOnboardingIntent(intent, key);
  expect(() => verifyBuilderOnboardingIntent(token, wrongKey)).toThrow('proof');
  const [, signature] = token.split('.');
  const [otherPayload] = signBuilderOnboardingIntent(
    { ...intent, state: 't'.repeat(43) },
    key
  ).split('.');
  expect(() =>
    verifyBuilderOnboardingIntent(`${otherPayload}.${signature}`, key)
  ).toThrow('proof');
  expect(() => verifyBuilderOnboardingReceipt(token, key)).toThrow('proof');
});

it('rejects expired or unexpectedly future-dated proofs and malformed enrollment claims', () => {
  const token = signBuilderOnboardingReceipt(receipt, key);
  vi.setSystemTime(issuedAt - 30_001);
  expect(() => verifyBuilderOnboardingReceipt(token, key)).toThrow('proof');
  vi.setSystemTime(issuedAt + 300_000);
  expect(() => verifyBuilderOnboardingReceipt(token, key)).toThrow('proof');
  expect(() =>
    signBuilderOnboardingReceipt({ ...receipt, enrollmentId: 'invalid' }, key)
  ).toThrow('proof');
  expect(() =>
    signBuilderOnboardingIntent({ ...intent, notBefore: Date.now() + 1 }, key)
  ).toThrow('proof');
});
