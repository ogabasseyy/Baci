import { expect, it } from 'vitest';
import { parseBuilderOnboardingKey } from './parse-builder-onboarding-key';

it('accepts only a canonical 32-byte signing key', () => {
  const key = Buffer.alloc(32, 1).toString('base64url');
  expect(parseBuilderOnboardingKey(key)).toEqual(Buffer.alloc(32, 1));
  expect(() => parseBuilderOnboardingKey(`${key}=`)).toThrow('signing key');
});
