import { expect, it } from 'vitest';
import { ONBOARDING_PATH } from './onboarding-path';

it('uses the branded same-origin builder onboarding entry', () => {
  expect(ONBOARDING_PATH).toBe('/auth/builder-oauth/start');
});
