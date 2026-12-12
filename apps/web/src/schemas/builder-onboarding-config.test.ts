import { expect, it } from 'vitest';
import { builderOnboardingConfigSchema } from './builder-onboarding-config';

it('requires an exact upstream client UUID, an email and a base64url onboarding key', () => {
  const authId = '00000000abcdefg00000000123456789';
  const clientId = '4c38eb9b-b6a0-4240-8a7e-efc80683b3fd';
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
