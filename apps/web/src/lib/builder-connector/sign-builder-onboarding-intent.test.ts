import { expect, it } from 'vitest';
import { signBuilderOnboardingIntent } from './sign-builder-onboarding-intent';
import { verifyBuilderOnboardingIntent } from './verify-builder-onboarding-intent';

it('signs a bounded intent with the authorization URL', () => {
  const key = Buffer.alloc(32, 1).toString('base64url');
  const claims = {
    state: 's'.repeat(43),
    clientId: 'baci-chatgpt-builder-v1',
    enrollmentId: '6077fb85-902c-4980-bbac-1b5dfc0942e1',
    notBefore: Date.now() - 1,
    authorizationUrl: 'https://project.supabase.co/auth/v1/oauth/authorize',
  };
  expect(
    verifyBuilderOnboardingIntent(signBuilderOnboardingIntent(claims, key), key)
  ).toMatchObject(claims);
  expect(() =>
    signBuilderOnboardingIntent(
      { ...claims, authorizationUrl: 'http://bad' },
      key
    )
  ).toThrow('proof');
});
