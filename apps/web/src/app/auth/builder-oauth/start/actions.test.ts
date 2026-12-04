import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  origin: 'https://usebaci.com',
  intent: {
    authorizationUrl: 'https://project.supabase.co/auth/v1/oauth/authorize',
    issuedAt: Date.now(),
    notBefore: Date.now() - 86_400_000,
    state: 'test-state',
  },
  readIntent: vi.fn(),
  readApprovedIntent: vi.fn(),
  saveApprovedIntent: vi.fn(),
  authorizeVerifiedOnboarding: vi.fn(),
  clearOnboardingFlow: vi.fn(),
  setCookie: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  ensureActionRateLimit: vi.fn(),
  redirect: vi.fn((destination: string) => {
    throw new Error(destination);
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ set: mocks.setCookie }),
  headers: async () => new Headers({ origin: mocks.origin }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: mocks.redirect,
}));
vi.mock('@/lib/ensure-action-rate-limit', () => ({
  ensureActionRateLimit: mocks.ensureActionRateLimit,
}));
vi.mock('../onboarding-session', () => ({
  createBuilderOnboardingClient: () => ({ auth: mocks }),
}));
vi.mock('../authorize-verified-onboarding', () => ({
  authorizeVerifiedOnboarding: mocks.authorizeVerifiedOnboarding,
}));
vi.mock('../build-builder-email-verification', () => ({
  buildBuilderEmailVerification: (email: string, token: string) => ({
    email,
    token,
    type: 'email',
  }),
}));
vi.mock('../clear-onboarding-flow', () => ({
  clearOnboardingFlow: mocks.clearOnboardingFlow,
}));
vi.mock('../onboarding-path', () => ({
  ONBOARDING_PATH: '/auth/builder-oauth/start',
}));
vi.mock('../onboarding-intent', () => ({
  readIntent: mocks.readIntent,
}));
vi.mock('../read-approved-intent', () => ({
  readApprovedIntent: mocks.readApprovedIntent,
}));
vi.mock('../save-approved-intent', () => ({
  saveApprovedIntent: mocks.saveApprovedIntent,
}));

const {
  approveBuilderOnboarding,
  declineBuilderOnboarding,
  continueExistingBuilderAccount,
  resendBuilderOnboardingEmail,
  verifyBuilderOnboardingEmail,
} = await import('./actions');

const email = 'synthetic@example.com';
const user = {
  id: 'a6b7fb66-ced9-4eca-9373-3c543e031cd3',
  email,
  email_confirmed_at: '2026-12-01',
  created_at: new Date().toISOString(),
};
const continuation = '/auth/builder-oauth/continue';
const callback =
  'https://builder-auth.usebaci.com/upstream/callback?code=code&state=test-state';
const flow = { email, intent: mocks.intent, token: 'signed' };

function form(entries: Record<string, string>) {
  const result = new FormData();
  for (const [name, value] of Object.entries(entries)) result.set(name, value);
  return result;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.origin = 'https://usebaci.com';
  mocks.authorizeVerifiedOnboarding.mockResolvedValue(callback);
  mocks.readIntent.mockReturnValue(flow);
  mocks.readApprovedIntent.mockResolvedValue(flow);
  mocks.ensureActionRateLimit.mockResolvedValue(true);
  mocks.signInWithOtp.mockResolvedValue({ data: {}, error: null });
  mocks.verifyOtp.mockResolvedValue({
    data: { user, session: { access_token: 'access' } },
    error: null,
  });
});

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

it('preserves the original account route without sending a verification email', async () => {
  await expect(
    continueExistingBuilderAccount(form({ intent: 'signed' }))
  ).rejects.toThrow(continuation);
  expect(mocks.clearOnboardingFlow).toHaveBeenCalled();
  expect(mocks.setCookie.mock.calls[0][1]).toBe(
    JSON.stringify({ kind: 'existing', value: flow.token })
  );
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
});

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

it('requires a fresh ChatGPT connection if the broker cannot confirm receipt', async () => {
  mocks.authorizeVerifiedOnboarding.mockResolvedValueOnce(null);
  await expect(
    verifyBuilderOnboardingEmail(form({ code: '123456' }))
  ).rejects.toThrow('/auth/builder-oauth/start?error=connection');
  expect(mocks.clearOnboardingFlow).toHaveBeenCalledOnce();
  expect(mocks.setCookie).not.toHaveBeenCalled();
  expect(mocks.signInWithOtp).not.toHaveBeenCalled();
});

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
