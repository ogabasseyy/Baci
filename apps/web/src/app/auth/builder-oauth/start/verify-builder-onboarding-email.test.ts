import { expect, it } from 'vitest';
import { actionTest } from './start-actions.test-support';

const {
  mocks,
  email,
  user,
  continuation,
  callback,
  flow,
  form,
  verifyBuilderOnboardingEmail,
} = actionTest;

it('stops rate-limited attempts before checking OTP with Supabase', async () => {
  mocks.ensureActionRateLimit.mockResolvedValueOnce(false);
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow('error=rate-limit');
  expect(mocks.verifyOtp).not.toHaveBeenCalled();
});

it('requires a verified user for the allowlisted email before proceeding', async () => {
  mocks.verifyOtp.mockResolvedValueOnce({
    data: {
      user: { ...user, email_confirmed_at: null },
      session: { access_token: 'access' },
    },
    error: null,
  });
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow('error=code');
  expect(mocks.authorizeVerifiedOnboarding).not.toHaveBeenCalled();
});

it('rejects a verified identity for another email before onboarding or broker continuation', async () => {
  mocks.verifyOtp.mockResolvedValueOnce({
    data: {
      user: { ...user, email: 'other@example.com' },
      session: { access_token: 'other-user-access' },
    },
    error: null,
  });
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow('error=code');
  expect(mocks.authorizeVerifiedOnboarding).not.toHaveBeenCalled();
  expect(mocks.setCookie).not.toHaveBeenCalled();
});

it('binds approval to the fresh verified user before continuing to the broker', async () => {
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow(continuation);
  expect(mocks.setCookie).toHaveBeenCalledWith(
    '__Host-baci-builder-continuation',
    JSON.stringify({
      kind: 'onboarding-callback',
      value: callback,
      intent: flow.token,
    }),
    expect.objectContaining({ secure: true, httpOnly: true, maxAge: 60 })
  );
  expect(mocks.verifyOtp).toHaveBeenCalledWith({
    email,
    token: '123456',
    type: 'email',
  });
  expect(mocks.authorizeVerifiedOnboarding).toHaveBeenCalledWith(
    flow,
    { auth: mocks },
    user.id
  );
  expect(mocks.authorizeVerifiedOnboarding).toHaveBeenCalledBefore(
    mocks.clearOnboardingFlow
  );
  expect(mocks.setCookie).toHaveBeenCalledTimes(1);
});

it('never enrolls a previously created identity', async () => {
  mocks.verifyOtp.mockResolvedValueOnce({
    data: {
      user: { ...user, created_at: '2020-01-01T00:00:00.000Z' },
      session: { access_token: 'old' },
    },
    error: null,
  });
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow('error=connection');
  expect(mocks.authorizeVerifiedOnboarding).not.toHaveBeenCalled();
});

it('requires a fresh ChatGPT connection if the broker cannot confirm receipt', async () => {
  mocks.authorizeVerifiedOnboarding.mockResolvedValueOnce(null);
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow('/auth/builder-oauth/start?error=connection');
  expect(mocks.clearOnboardingFlow).toHaveBeenCalledOnce();
  expect(mocks.setCookie).not.toHaveBeenCalled();
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
});

it('can reconnect a previously enrolled account created since the stable pilot enrollment opened', async () => {
  mocks.verifyOtp.mockResolvedValueOnce({
    data: {
      user: {
        ...user,
        created_at: new Date(Date.now() - 3_600_000).toISOString(),
      },
      session: { access_token: 'new-verification' },
    },
    error: null,
  });
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow(continuation);
  expect(mocks.authorizeVerifiedOnboarding).toHaveBeenCalled();
});
