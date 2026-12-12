import { expect, it } from 'vitest';
import { ONBOARDING_VERIFY_PATH } from './onboarding-verify-path';

it('routes the verification stage through the builder onboarding entry', () => {
  expect(ONBOARDING_VERIFY_PATH).toBe('/auth/builder-oauth/start?stage=verify');
});
