import { expect, it } from 'vitest';
import { builderContinuationSchema } from './builder-continuation';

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
