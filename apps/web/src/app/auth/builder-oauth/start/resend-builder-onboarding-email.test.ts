import { expect, it } from 'vitest';
import { actionTest } from './start-actions.test-support';

const { mocks, email, resendBuilderOnboardingEmail } = actionTest;

it('can send a replacement verification email for an approved flow without repeating account creation', async () => {
  await expect(resendBuilderOnboardingEmail()).rejects.toThrow(
    'stage=verify&resent=1'
  );
  expect(mocks.signInWithOtp).toHaveBeenCalledWith(
    expect.objectContaining({
      email,
      options: expect.objectContaining({ shouldCreateUser: false }),
    })
  );
  expect(mocks.saveApprovedIntent).not.toHaveBeenCalled();
});
