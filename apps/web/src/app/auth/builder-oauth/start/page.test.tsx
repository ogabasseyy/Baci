import { fireEvent, render, screen } from '@testing-library/react';
import {
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  Suspense,
} from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { signBuilderOnboardingIntent } from '@/lib/builder-connector/sign-builder-onboarding-intent';
import { readIntent } from '../onboarding-intent';
import { saveApprovedIntent } from '../save-approved-intent';
import BuilderOnboardingPage, { metadata } from './page';

const mocks = vi.hoisted(() => ({
  approve: vi.fn<(data: FormData) => void>(),
  existing: vi.fn<(data: FormData) => void>(),
  decline: vi.fn<(data: FormData) => void>(),
  resend: vi.fn<(data: FormData) => void>(),
  verify: vi.fn<(data: FormData) => void>(),
  getCookie: vi.fn(),
  setCookie: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: mocks.getCookie, set: mocks.setCookie }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('@/components/logo', () => ({ Logo: () => <span>Baci</span> }));
vi.mock('./approve-builder-onboarding', () => ({
  approveBuilderOnboarding: mocks.approve,
}));
vi.mock('./continue-existing-builder-account', () => ({
  continueExistingBuilderAccount: mocks.existing,
}));
vi.mock('./decline-builder-onboarding', () => ({
  declineBuilderOnboarding: mocks.decline,
}));
vi.mock('./resend-builder-onboarding-email', () => ({
  resendBuilderOnboardingEmail: mocks.resend,
}));
vi.mock('./verify-builder-onboarding-email', () => ({
  verifyBuilderOnboardingEmail: mocks.verify,
}));

const email = 'private-synthetic@example.com';
const key = Buffer.alloc(32, 4).toString('base64url');
const upstream = 'https://project.supabase.co';
const upstreamClientId = 'a6b7fb66-ced9-4eca-9373-3c543e031cd3';
const state = 's'.repeat(43);

function createIntent(clientId = 'baci-chatgpt-builder-v1') {
  const authorizationUrl = new URL('/auth/v1/oauth/authorize', upstream);
  authorizationUrl.search = new URLSearchParams({
    client_id: upstreamClientId,
    response_type: 'code',
    redirect_uri: 'https://builder-auth.usebaci.com/upstream/callback',
    scope: 'openid',
    state,
    nonce: 'n'.repeat(43),
    code_challenge: 'c'.repeat(43),
    code_challenge_method: 'S256',
    prompt: 'consent',
  }).toString();
  return signBuilderOnboardingIntent(
    {
      authorizationUrl: authorizationUrl.href,
      state,
      clientId,
      enrollmentId: '7299053f-3fbf-4815-8c2b-e52d774ba2c6',
      notBefore: Date.now() - 60_000,
    },
    key
  );
}

async function permitVerification() {
  const flow = readIntent(createIntent());
  if (!flow) throw new Error('Expected a valid onboarding intent');
  await saveApprovedIntent(flow);
  mocks.getCookie.mockReturnValueOnce({
    value: mocks.setCookie.mock.calls[0][1],
  });
}

type PageProps = Parameters<typeof BuilderOnboardingPage>[0];
type SearchParams = Awaited<PageProps['searchParams']>;

async function renderPage(params: SearchParams) {
  const props = { searchParams: Promise.resolve(params) };
  const page = BuilderOnboardingPage(props);
  const children = Children.toArray(page.props.children);
  const boundary = children.find(
    (child) => isValidElement(child) && child.type === Suspense
  );
  if (!isValidElement<{ children: ReactElement<PageProps> }>(boundary))
    throw new Error('Expected request-dependent content beneath Suspense');
  const content = boundary.props.children;
  const resolve = content.type as (props: PageProps) => Promise<ReactElement>;
  // Resolve the server component before mounting its real forms in jsdom.
  const resolved = await resolve(content.props);
  render(
    cloneElement(
      page,
      undefined,
      ...children.map((child) => (child === boundary ? resolved : child))
    )
  );
}

function submit(label: string) {
  const form = screen.getByRole('button', { name: label }).closest('form');
  if (!form) throw new Error(`Expected a form for ${label}`);
  fireEvent.submit(form);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', upstreamClientId);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', email);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', key);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', upstream);
});

afterEach(() => vi.unstubAllEnvs());

it('identifies the Muse client before the merchant approves', async () => {
  await renderPage({ intent: createIntent('baci-muse-builder-v1') });
  expect(screen.getByText(/Muse can view and edit/)).toBeVisible();
  expect(screen.queryByText(/ChatGPT/)).toBeNull();
});

it('renders the branded consent and binds the validated intent to all three choices without exposing the allowlisted email', async () => {
  const intent = createIntent();
  await renderPage({ intent });
  expect(
    screen.getByRole('heading', {
      name: 'Start your store',
    })
  ).toBeVisible();
  expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
  expect(screen.getByText(/ChatGPT can view and edit/)).toBeVisible();
  expect(screen.getByText(/renew/i)).toBeVisible();
  expect(screen.queryByText(email)).toBeNull();
  const emailInput = screen.getByRole('textbox', { name: 'Email address' });
  expect(emailInput).toHaveValue('');
  expect(emailInput).toBeRequired();
  fireEvent.change(emailInput, { target: { value: email } });

  submit('Approve & send code');
  submit('Use an existing Baci account');
  submit('Decline');
  expect(Object.fromEntries(mocks.approve.mock.calls[0][0])).toEqual({
    intent,
    email,
  });
  expect(Object.fromEntries(mocks.existing.mock.calls[0][0])).toEqual({
    intent,
  });
  expect(Object.fromEntries(mocks.decline.mock.calls[0][0])).toEqual({
    intent,
  });
});

it('renders verification, resend, and cancellation with request-local approval only', async () => {
  await permitVerification();
  await renderPage({ stage: 'verify', resent: '1' });
  expect(
    screen.getByRole('heading', { name: 'Verify your email' })
  ).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent(
    'Baci sent a new verification email.'
  );
  const verification = screen.getByRole('textbox', {
    name: 'Verification code or link',
  });
  expect(verification).toHaveAttribute('autocomplete', 'one-time-code');
  fireEvent.change(verification, { target: { value: '123456' } });

  submit('Verify email');
  submit('Send a new email');
  submit('Cancel setup');
  expect(Object.fromEntries(mocks.verify.mock.calls[0][0])).toEqual({
    code: '123456',
  });
  expect(Object.fromEntries(mocks.resend.mock.calls[0][0])).toEqual({});
  expect(Object.fromEntries(mocks.decline.mock.calls[0][0])).toEqual({});
});

it.each([
  ['code', /that code or link could not be verified/i],
  ['rate-limit', /too many verification attempts/i],
  ['delivery', /baci could not send the email/i],
])('shows the %s error on the approved verification page', async (error, message) => {
  await permitVerification();
  await renderPage({ stage: 'verify', error });
  expect(screen.getByRole('alert')).toHaveTextContent(message);
  expect(
    screen.getByRole('button', { name: 'Send a new email' })
  ).toBeVisible();
});

it('shows the restart message without rendering actionable forms after a terminal setup error', async () => {
  await renderPage({ error: 'connection' });
  expect(
    screen.getByRole('heading', { name: 'Setup could not continue' })
  ).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(
    /start a new connection from your app/i
  );
  expect(screen.queryByRole('button')).toBeNull();
});

it('rejects missing, malformed, duplicate, or expired intents and blocks verification before approval', async () => {
  const now = Date.now();
  const dateNow = vi.spyOn(Date, 'now');
  const token = createIntent();
  try {
    await expect(renderPage({})).rejects.toThrow('not-found');
    await expect(renderPage({ intent: 'malformed' })).rejects.toThrow(
      'not-found'
    );
    await expect(renderPage({ intent: [token, token] })).rejects.toThrow(
      'not-found'
    );
    await expect(
      renderPage({ stage: 'verify', intent: token })
    ).rejects.toThrow('not-found');
    await permitVerification();
    dateNow.mockReturnValue(now + 11 * 60_000);
    await expect(renderPage({ intent: token })).rejects.toThrow('not-found');
    await expect(renderPage({ stage: 'verify' })).rejects.toThrow('not-found');
  } finally {
    dateNow.mockRestore();
  }
});

it('keeps the onboarding route private to search engines without relying on a cross-origin referrer', () => {
  expect(metadata.robots).toEqual({ index: false, follow: false });
  expect(metadata.referrer).toBe('origin');
});

it('names Antigravity before approving a private store', async () => {
  const name = 'Antigravity';
  vi.stubEnv('BACI_BUILDER_ANTIGRAVITY_ENABLED', 'true');
  await renderPage({
    intent: createIntent(`baci-${name.toLowerCase()}-builder-v1`),
  });
  expect(
    screen.getByText(new RegExp(`${name} can view and edit`))
  ).toBeVisible();
  expect(screen.queryByText(/ChatGPT can view/)).toBeNull();
});
