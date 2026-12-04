import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { getBuilderOnboardingConfig } from './onboarding-config';

afterEach(() => vi.unstubAllEnvs());

it('reads the dedicated onboarding configuration and normalizes the email', () => {
  vi.stubEnv(
    'BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID',
    'a6b7fb66-ced9-4eca-9373-3c543e031cd3'
  );
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', '  OWNER@EXAMPLE.COM ');
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'A'.repeat(43));
  expect(getBuilderOnboardingConfig()).toMatchObject({
    email: 'owner@example.com',
    key: 'A'.repeat(43),
  });
});

it('refuses incomplete onboarding configuration', () => {
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', 'short');
  expect(getBuilderOnboardingConfig()).toBeNull();
});
