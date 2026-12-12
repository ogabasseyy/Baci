import { expect, it } from 'vitest';
import { actionTest } from './start-actions.test-support';

const { mocks, continuation, flow, form, continueExistingBuilderAccount } =
  actionTest;

it('preserves the original account route without sending a verification email', async () => {
  await expect(
    continueExistingBuilderAccount(form({ intent: 'signed' }))
  ).rejects.toThrow(continuation);
  expect(mocks.clearOnboardingFlow).toHaveBeenCalled();
  expect(mocks.setCookie).toHaveBeenCalledWith(
    '__Host-baci-builder-reconnect-intent',
    flow.token,
    expect.objectContaining({ secure: true, httpOnly: true, maxAge: 600 })
  );
  expect(mocks.setCookie.mock.calls[1][1]).toBe(
    JSON.stringify({ kind: 'existing', value: flow.token })
  );
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
});
