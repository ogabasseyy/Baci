import { beforeEach, vi } from 'vitest';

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

const { approveBuilderOnboarding } = await import(
  './approve-builder-onboarding'
);
const { declineBuilderOnboarding } = await import(
  './decline-builder-onboarding'
);
const { continueExistingBuilderAccount } = await import(
  './continue-existing-builder-account'
);
const { resendBuilderOnboardingEmail } = await import(
  './resend-builder-onboarding-email'
);
const { verifyBuilderOnboardingEmail } = await import(
  './verify-builder-onboarding-email'
);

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

export const actionTest = {
  mocks,
  email,
  user,
  continuation,
  callback,
  flow,
  form,
  approveBuilderOnboarding,
  declineBuilderOnboarding,
  continueExistingBuilderAccount,
  resendBuilderOnboardingEmail,
  verifyBuilderOnboardingEmail,
};
