import { expect, it } from 'vitest';
import { actionTest } from './start-actions.test-support';

const { mocks, continuation, flow, form, declineBuilderOnboarding } =
  actionTest;

it('declines without sending a verification email or advancing authorization', async () => {
  await expect(
    declineBuilderOnboarding(form({ intent: 'signed' }))
  ).rejects.toThrow(continuation);
  expect(mocks.clearOnboardingFlow).toHaveBeenCalled();
  expect(mocks.setCookie.mock.calls[0][1]).toBe(
    JSON.stringify({ kind: 'cancel', value: flow.token })
  );
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
  expect(mocks.authorizeVerifiedOnboarding).not.toHaveBeenCalled();
});
