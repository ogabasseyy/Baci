import { expect, it } from 'vitest';
import { actionTest } from './start-actions.test-support';

const { mocks, email, flow, form, approveBuilderOnboarding } = actionTest;

it('requires the branded same-origin form before sending a code to the pilot email', async () => {
  mocks.origin = 'https://store.usebaci.com';
  await expect(
    approveBuilderOnboarding(form({ intent: 'signed', email }))
  ).rejects.toThrow('not-found');
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
  expect(mocks.saveApprovedIntent).not.toHaveBeenCalled();
});

it('sends the code to the exact allowlisted email and persists the approval', async () => {
  await expect(
    approveBuilderOnboarding(form({ intent: 'signed', email }))
  ).rejects.toThrow('stage=verify');
  expect(mocks.signInWithOtp).toHaveBeenCalledWith(
    expect.objectContaining({
      email,
      options: expect.objectContaining({ shouldCreateUser: true }),
    })
  );
  expect(mocks.saveApprovedIntent).toHaveBeenCalledWith(flow);
});

it('does not send a code to another address', async () => {
  await expect(
    approveBuilderOnboarding(
      form({ intent: 'signed', email: 'other@example.com' })
    )
  ).rejects.toThrow('not-found');
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
});

it('binds approval to the submitted email only in self-service mode', async () => {
  mocks.readIntent.mockReturnValue({ ...flow, selfService: true });
  await expect(
    approveBuilderOnboarding(
      form({ intent: 'signed', email: ' Fresh@example.com ' })
    )
  ).rejects.toThrow('stage=verify');
  expect(mocks.saveApprovedIntent).toHaveBeenCalledWith(
    expect.objectContaining({ email: 'fresh@example.com' })
  );
});
