import { describe, expect, it } from 'vitest';
import {
  builderContinuationSchema,
  builderOnboardingConfigSchema,
  upstreamAuthorizationBindings,
  upstreamAuthorizationConsent,
  upstreamAuthorizationId,
} from './builder-upstream-oauth';

const authId = '00000000abcdefg00000000123456789';
const clientId = '4c38eb9b-b6a0-4240-8a7e-efc80683b3fd';
const ownerId = 'a746ef5c-fb29-461a-8f81-4ed317b50b35';

describe('builder upstream authorization schemas', () => {
  it('distinguishes the opaque request ID from the configured private-owner and client UUIDs', () => {
    expect(upstreamAuthorizationId.safeParse(authId).success).toBe(true);
    expect(upstreamAuthorizationId.safeParse(clientId).success).toBe(false);
    expect(
      upstreamAuthorizationBindings.safeParse({ clientId, ownerId }).success
    ).toBe(true);
    expect(
      upstreamAuthorizationBindings.safeParse({ clientId: authId, ownerId })
        .success
    ).toBe(false);
  });

  it('accepts the pinned GoTrue lowercase Base32 output and hosted lowercase alphanumeric IDs', () => {
    expect(
      upstreamAuthorizationId.safeParse('abcdefghijklmnopqrstuvwxyz234567')
        .success
    ).toBe(true);
    expect(upstreamAuthorizationId.safeParse(authId).success).toBe(true);
  });

  it.each([
    authId.slice(1),
    `${authId}a`,
    `${authId.slice(1)}/`,
    `${authId.slice(1)}%`,
  ])('rejects malformed authorization request IDs before use as a path segment', (id) => {
    expect(upstreamAuthorizationId.safeParse(id).success).toBe(false);
  });

  it('recognizes only openid identity details for the dedicated consent route', () => {
    const details = {
      authorization_id: authId,
      redirect_uri: 'https://builder-auth.usebaci.com/upstream/callback',
      client: { id: clientId },
      user: { id: ownerId },
      scope: 'openid',
    };
    expect(upstreamAuthorizationConsent.safeParse(details).success).toBe(true);
    expect(
      upstreamAuthorizationConsent.safeParse({
        ...details,
        scope: 'openid email',
      }).success
    ).toBe(false);
  });
});

it('requires an exact upstream client UUID, an email and a base64url onboarding key', () => {
  const config = { clientId, email: 'fresh@example.com', key: 'x'.repeat(43) };
  expect(builderOnboardingConfigSchema.safeParse(config).success).toBe(true);
  expect(
    builderOnboardingConfigSchema.safeParse({ ...config, key: '.'.repeat(43) })
      .success
  ).toBe(false);
  expect(
    builderOnboardingConfigSchema.safeParse({ ...config, clientId: authId })
      .success
  ).toBe(false);
});

it('requires a separate intent to continue the new-account callback', () => {
  expect(
    builderContinuationSchema.safeParse({
      kind: 'onboarding-callback',
      value: 'callback',
    }).success
  ).toBe(false);
  expect(
    builderContinuationSchema.safeParse({
      kind: 'onboarding-callback',
      value: 'callback',
      intent: 'intent',
    }).success
  ).toBe(true);
  expect(
    builderContinuationSchema.safeParse({ kind: 'external', value: 'any' })
      .success
  ).toBe(false);
});
