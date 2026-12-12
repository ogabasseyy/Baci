import { expect, it, vi } from 'vitest';

const set = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ set }) }));

import { clearOnboardingFlow } from './clear-onboarding-flow';

it('expires only the host-only onboarding approval cookie', async () => {
  await clearOnboardingFlow();
  expect(set).toHaveBeenCalledExactlyOnceWith(
    '__Host-baci-builder-pilot-intent',
    '',
    { path: '/', secure: true, httpOnly: true, sameSite: 'lax', maxAge: 0 }
  );
});
