import { expect, it } from 'vitest';
import { onboardingCookie } from './onboarding-cookie';

it('keeps the onboarding intent in a host-only secure HTTP cookie', () => {
  expect(onboardingCookie).toEqual({
    name: '__Host-baci-builder-pilot-intent',
    options: {
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
    },
  });
});
