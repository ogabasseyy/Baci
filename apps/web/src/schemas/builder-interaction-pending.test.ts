import { expect, it } from 'vitest';
import { builderInteractionPending } from './builder-interaction-pending';

const uid = 'synthetic-interaction';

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
