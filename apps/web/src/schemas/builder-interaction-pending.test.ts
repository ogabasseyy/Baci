import { expect, it } from 'vitest';
import {
  builderInteractionMerchantId,
  builderInteractionPending,
} from './builder-interaction-pending';

const uid = 'synthetic-interaction';
const merchantId = '643a070c-5828-4f47-bccd-2f5ab1e680ba';

it('accepts upstream, consent and cancelled states with their broker fields', () => {
  const upstream = { uid, transaction: { state: 'opaque' }, stage: 'upstream' };
  const consent = {
    ...upstream,
    stage: 'consent',
    subject: 'synthetic-owner',
    csrf: 'synthetic-csrf',
    tokens: { accessToken: 'access', refreshToken: 'refresh', expiresAt: 123 },
    consentMerchantId: null,
    onboardingClientId: 'chatgpt',
    onboardingState: 'bound-state',
    onboardingScope: 'storefront.read storefront.write',
  };
  for (const value of [
    upstream,
    consent,
    { ...upstream, stage: 'cancelled' },
  ]) {
    expect(builderInteractionPending.parse(value)).toEqual(value);
  }
});

it('rejects malformed stage, tokens or onboarding bindings', () => {
  const valid = { uid, transaction: {}, stage: 'consent' };
  for (const overrides of [
    { uid: 42 },
    { stage: 'approved' },
    {
      tokens: {
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresAt: '123',
      },
    },
    { tokens: { accessToken: 'access' } },
    { consentMerchantId: false },
    { onboardingClientId: '' },
    { onboardingState: '' },
    { onboardingScope: '' },
  ]) {
    expect(
      builderInteractionPending.safeParse({ ...valid, ...overrides }).success
    ).toBe(false);
  }
});

it('validates a completed enrollment merchant as a UUID', () => {
  expect(builderInteractionMerchantId.parse(merchantId)).toBe(merchantId);
  expect(
    builderInteractionMerchantId.safeParse('synthetic-store').success
  ).toBe(false);
  expect(builderInteractionMerchantId.safeParse(null).success).toBe(false);
});
