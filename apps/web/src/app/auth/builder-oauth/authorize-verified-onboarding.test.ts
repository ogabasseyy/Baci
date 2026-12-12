import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { signBuilderOnboardingIntent } from '@/lib/builder-connector/sign-builder-onboarding-intent';
import { verifyBuilderOnboardingReceipt } from '@/lib/builder-connector/verify-builder-onboarding-receipt';
import { authorizeVerifiedOnboarding } from './authorize-verified-onboarding';
import { buildBuilderEmailVerification } from './build-builder-email-verification';
import { clearOnboardingFlow } from './clear-onboarding-flow';
import { readIntent } from './onboarding-intent';
import { readApprovedIntent } from './read-approved-intent';
import { saveApprovedIntent } from './save-approved-intent';

vi.mock('server-only', () => ({}));
const getCookie = vi.fn();
const setCookie = vi.fn();
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: getCookie, set: setCookie }),
}));

const key = Buffer.alloc(32, 4).toString('base64url');
const email = 'fresh@example.com';
const outerClient = 'baci-chatgpt-builder-v1';
const upstream = 'https://project.supabase.co';
const client = 'a6b7fb66-ced9-4eca-9373-3c543e031cd3';
const subject = '15d06ee3-18a8-4260-b14c-430f09f82da7';
const enrollmentId = '7299053f-3fbf-4815-8c2b-e52d774ba2c6';
const notBefore = Date.now() - 360_000;
const state = 'c'.repeat(43);
const authId = '4'.repeat(32);
const callback = 'https://builder-auth.usebaci.com/upstream/callback';
const location = `https://usebaci.com/auth/builder-oauth/authorize?authorization_id=${authId}`;
const destination = `${callback}?code=code&state=${state}`;
const hash = 'a'.repeat(56);

const fetchMock = vi.fn<typeof fetch>();
const approveAuthorization = vi.fn();
const getAuthorizationDetails = vi.fn();
const supabase = {
  auth: { oauth: { approveAuthorization, getAuthorizationDetails } },
} as unknown as Parameters<typeof authorizeVerifiedOnboarding>[1];

function authorizationUrl() {
  const url = new URL('/auth/v1/oauth/authorize', upstream);
  url.search = new URLSearchParams({
    client_id: client,
    response_type: 'code',
    redirect_uri: callback,
    scope: 'openid',
    state,
    nonce: 'n'.repeat(43),
    code_challenge: 'v'.repeat(43),
    code_challenge_method: 'S256',
    prompt: 'consent',
  }).toString();
  return url;
}

function intent(url = authorizationUrl(), clientId = outerClient) {
  return signBuilderOnboardingIntent(
    { clientId, state, authorizationUrl: url.href, enrollmentId, notBefore },
    key
  );
}

async function complete() {
  const flow = readIntent(intent());
  if (!flow) throw new Error('Test setup invalid');
  return authorizeVerifiedOnboarding(flow, supabase, subject);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('BACI_BUILDER_UPSTREAM_OAUTH_CLIENT_ID', client);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', email);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_KEY', key);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', upstream);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValueOnce(
    new Response(null, { status: 302, headers: { location } })
  );
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
  getAuthorizationDetails.mockResolvedValue({
    data: {
      authorization_id: authId,
      redirect_uri: callback,
      client: { id: client },
      user: { id: subject },
      scope: 'openid',
    },
    error: null,
  });
  approveAuthorization.mockResolvedValue({
    data: { redirect_url: destination },
    error: null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('validates the broker signature, outer client and exact upstream authorization URL', () => {
  const url = authorizationUrl();
  expect(readIntent(intent(url))).toMatchObject({
    email,
    upstreamClientId: client,
  });
  expect(readIntent(intent(url, client))).toBeNull();
  expect(readIntent(`${intent(url)}bad`)).toBeNull();
  url.searchParams.set('state', 'different');
  expect(readIntent(intent(url))).toBeNull();
  url.searchParams.set('state', state);
  url.searchParams.append('client_id', client);
  expect(readIntent(intent(url))).toBeNull();
});

it('persists only the bounded, host-only approval cookie and expires it on completion', async () => {
  const token = intent();
  const flow = readIntent(token);
  if (!flow) throw new Error('Test setup invalid');
  await saveApprovedIntent(flow);
  expect(setCookie).toHaveBeenCalledExactlyOnceWith(
    '__Host-baci-builder-pilot-intent',
    expect.stringMatching(/\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/),
    {
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      expires: new Date(flow.intent.expiresAt),
    }
  );
  getCookie.mockReturnValue({ value: token });
  await expect(readApprovedIntent()).resolves.toBeNull();
  const approvedCookie = setCookie.mock.calls[0][1];
  getCookie.mockReturnValue({ value: approvedCookie });
  await expect(readApprovedIntent()).resolves.toEqual(flow);
  vi.stubEnv('BACI_BUILDER_ONBOARDING_EMAIL', 'another@example.com');
  await expect(readApprovedIntent()).resolves.toBeNull();
  await clearOnboardingFlow();
  expect(setCookie).toHaveBeenLastCalledWith(
    '__Host-baci-builder-pilot-intent',
    '',
    expect.objectContaining({ path: '/', secure: true, maxAge: 0 })
  );
});

it('accepts an email code or a link from either supported email template', () => {
  expect(buildBuilderEmailVerification(email, '123456')).toEqual({
    email,
    token: '123456',
    type: 'email',
  });
  expect(
    buildBuilderEmailVerification(
      email,
      `${upstream}/auth/v1/verify?token=${hash}&type=signup`
    )
  ).toEqual({ token_hash: hash, type: 'signup' });
  expect(
    buildBuilderEmailVerification(
      email,
      `https://usebaci.com/auth/confirm?token_hash=${hash}&type=magiclink`
    )
  ).toEqual({ token_hash: hash, type: 'magiclink' });
  expect(
    buildBuilderEmailVerification(
      email,
      `https://example.com/auth/confirm?token_hash=${hash}&type=magiclink`
    )
  ).toBeNull();
  expect(
    buildBuilderEmailVerification(
      email,
      `${upstream}/auth/v1/verify?token=${hash}&type=recovery`
    )
  ).toBeNull();
  expect(
    buildBuilderEmailVerification(
      email,
      `${upstream}/auth/v1/verify?token=${hash}&token=${hash}&type=signup`
    )
  ).toBeNull();
});

it('uses the exact newly issued authorization ID and registers the signed receipt before releasing the callback', async () => {
  await expect(complete()).resolves.toBe(destination);
  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    authorizationUrl().href,
    expect.objectContaining({ redirect: 'manual' })
  );
  expect(getAuthorizationDetails).toHaveBeenCalledExactlyOnceWith(authId);
  expect(getAuthorizationDetails).toHaveBeenCalledBefore(approveAuthorization);
  expect(approveAuthorization).toHaveBeenCalledExactlyOnceWith(authId, {
    skipBrowserRedirect: true,
  });
  const [url, options] = fetchMock.mock.calls[1];
  expect(String(url)).toBe(
    'https://builder-auth.usebaci.com/onboarding/receipt'
  );
  expect(options).toMatchObject({ method: 'POST', redirect: 'error' });
  const payload = JSON.parse(String(options?.body));
  expect(verifyBuilderOnboardingReceipt(payload.receipt, key)).toMatchObject({
    clientId: outerClient,
    enrollmentId,
    notBefore,
    email,
    subject,
    state,
  });
});

it('continues an upstream auto-approved grant only when its state matches the prior branded approval', async () => {
  getAuthorizationDetails.mockResolvedValue({
    data: { redirect_url: destination },
    error: null,
  });
  await expect(complete()).resolves.toBe(destination);
  expect(approveAuthorization).not.toHaveBeenCalled();
});

it('rejects an unrelated details response before approving the wrong upstream client', async () => {
  const response = await getAuthorizationDetails();
  getAuthorizationDetails.mockResolvedValue({
    ...response,
    data: { ...response.data, client: { id: subject } },
  });
  await expect(complete()).resolves.toBeNull();
  expect(approveAuthorization).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('rejects callback state mismatch without sending a receipt', async () => {
  approveAuthorization.mockResolvedValue({
    data: { redirect_url: `${callback}?code=code&state=unrelated` },
    error: null,
  });
  await expect(complete()).resolves.toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('fails closed when the broker receipt is unavailable', async () => {
  fetchMock
    .mockReset()
    .mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { location } })
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(complete()).resolves.toBeNull();
});
