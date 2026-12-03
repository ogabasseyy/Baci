import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const f = vi.hoisted(() => ({
  getUser: vi.fn(),
  csrf: vi.fn(),
  manage: vi.fn(),
  feature: vi.fn(),
  claimLease: vi.fn(),
  persist: vi.fn(),
  preserve: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  decrypt: vi.fn(),
  send: vi.fn(),
  reserve: vi.fn(),
  consume: vi.fn(),
  legacy: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: f.getUser } }),
}));
vi.mock('@/env', () => ({
  getConfiguredAppUrl: vi.fn(),
  getJumiaClientId: vi.fn(),
  getJumiaAuthorizationEncryptionKey: () => 'synthetic-key',
  getJumiaEnvironment: () => 'production',
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: f.csrf }));
vi.mock('@/lib/api-auth', () => ({ hasPermission: f.manage }));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: async () => ({ merchantId: 'scoped-merchant' }),
  toUserAccess: () => ({}),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  getMerchantFeatureAccess: f.feature,
  merchantFeatureUpgradeResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('./retained-self-authorization-quota-enabled', () => ({
  retainedSelfAuthorizationQuotaEnabled: true,
}));
vi.mock('./load-existing-jumia-shop-ids', () => ({
  loadExistingJumiaShopIdsOrResponse: async () => new Set(),
}));
vi.mock('./claim-jumia-resumed-authorization', () => ({
  claimJumiaResumedAuthorization: f.claimLease,
}));
vi.mock('./persist-rotated-jumia-credentials', () => ({
  persistRotatedJumiaCredentials: f.persist,
}));
vi.mock('@/lib/jumia/self-authorization-discovery-store', () => ({
  preserveJumiaSelfAuthorizationDiscoveryAfterRotation: f.preserve,
  claimJumiaSelfAuthorizationDiscovery: f.claim,
  releaseJumiaSelfAuthorizationDiscovery: f.release,
}));
vi.mock('@/lib/jumia/authorization-crypto', () => ({
  jumiaAuthorizationCrypto: {
    buildAuthorizationContext: vi.fn(),
    decrypt: f.decrypt,
    encrypt: vi.fn(),
  },
}));
vi.mock('@/lib/jumia/jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: f.send,
}));
vi.mock('@/lib/jumia/jumia-quota-client', () => ({
  reserveJumiaRequestSlot: f.reserve,
}));
const origin = 'https://vendor-api-staging.jumia.com';
const clientId = 'synthetic-client';
const replacement = '00000000-0000-4000-8000-000000000081';
const discovery = { operation: 'discover', refreshToken: 'synthetic-refresh' };
const selection = {
  discoveryId: '00000000-0000-4000-8000-000000000082',
  selectedShopIds: ['real-shop'],
};
function post(body: Record<string, unknown>, signal?: AbortSignal) {
  return POST(
    new NextRequest(
      'https://untrusted.invalid/connect?environment=production',
      {
        method: 'POST',
        signal,
        body: JSON.stringify({
          connectionType: 'self_authorization',
          clientId,
          ...body,
        }),
      }
    )
  );
}
function payload(url: string, body: unknown, status = 200) {
  return Object.defineProperty(Response.json(body, { status }), 'url', {
    value: url,
  });
}
describe('selected Self Authorization onboarding', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal(
      'fetch',
      f.legacy.mockRejectedValue(new Error('unexpected legacy fetch'))
    );
    vi.stubEnv('JUMIA_ENVIRONMENT', 'staging');
    f.getUser.mockResolvedValue({
      data: { user: { id: 'test-user' } },
      error: null,
    });
    f.csrf.mockResolvedValue({ valid: true });
    f.manage.mockReturnValue(true);
    f.feature.mockResolvedValue({ allowed: true });
    f.claimLease.mockResolvedValue(null);
    f.claim.mockResolvedValue({
      claimToken: 'claim',
      credentialCiphertext: 'sealed',
    });
    f.decrypt.mockReturnValue({ clientId, refreshToken: 'synthetic-refresh' });
    f.persist.mockResolvedValue({ credentialCiphertext: 'sealed-rotation' });
    f.preserve.mockResolvedValue(replacement);
    f.consume.mockReturnValue(true);
    f.reserve.mockResolvedValue({ consume: f.consume });
    f.send.mockImplementation(async (url: string) => {
      if (url === `${origin}/token`)
        return payload(url, {
          access_token: 'synthetic-bearer',
          refresh_token: 'synthetic-rotated',
          expires_in: 3600,
          refresh_expires_in: 86400,
          token_type: 'Bearer',
        });
      return payload(url, [
        {
          id: 'real-shop',
          name: 'Synthetic shop',
          email: 'test@example.com',
          businessClients: [
            {
              name: 'Nigeria',
              code: 'ng',
              countryCode: 'NG',
              status: 'active',
              shortCode: 'ng',
            },
          ],
        },
      ]);
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('persists the rotated token and recovery before one fixed, charged GET', async () => {
    const response = await post(discovery);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      discoveryId: replacement,
      shops: [{ id: 'real-shop' }],
    });
    expect(
      f.send.mock.calls.map(([url, init]) => [url, init.method, init.redirect])
    ).toEqual([
      [`${origin}/token`, 'POST', 'error'],
      [`${origin}/shops`, 'GET', 'error'],
    ]);
    expect(f.send.mock.calls[0][1].body).toContain(
      'refresh_token=synthetic-refresh'
    );
    expect(f.send.mock.calls[1][1].headers.Authorization).toBe(
      'Bearer synthetic-bearer'
    );
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.consume).toHaveBeenCalledOnce();
    const calls = [
      f.claimLease.mock.invocationCallOrder[0],
      f.send.mock.invocationCallOrder[0],
      f.persist.mock.invocationCallOrder[0],
      f.preserve.mock.invocationCallOrder[0],
      f.reserve.mock.invocationCallOrder[0],
      f.consume.mock.invocationCallOrder[0],
      f.send.mock.invocationCallOrder[1],
    ];
    expect(calls).toEqual([...calls].sort((a, b) => a - b));
    expect(f.legacy).not.toHaveBeenCalled();
  });

  it('returns the original selection ID when rotated recovery was updated in place', async () => {
    f.preserve.mockResolvedValue(null);
    f.reserve.mockResolvedValue(null);
    const response = await post(selection);
    expect(response.status).toBe(503);
    expect(response.headers.get('x-jumia-discovery-id')).toBe(
      selection.discoveryId
    );
    expect(f.release).toHaveBeenCalledOnce();
  });
  it.each([
    'discovery',
    'selection',
  ])('returns the persisted recovery ID on %s admission denial', async (mode) => {
    f.reserve.mockResolvedValue(null);
    const response = await post(mode === 'discovery' ? discovery : selection);
    expect(response.status).toBe(503);
    if (mode === 'discovery')
      expect(await response.json()).toMatchObject({
        discoveryId: replacement,
        retryable: true,
      });
    else {
      expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
      expect(f.release).toHaveBeenCalledOnce();
    }
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
  });

  it.each([
    401, 421, 429, 307,
  ])('does not replay a %i shops response', async (status) => {
    const original = f.send.getMockImplementation();
    f.send.mockImplementation(async (...args) =>
      args[0] === `${origin}/shops`
        ? payload(args[0], {}, status)
        : original?.(...args)
    );
    expect((await post(discovery)).ok).toBe(false);
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it.each([
    'environment',
    'unauthorized',
    'csrf',
    'permission',
    'entitlement',
    'claim',
    'client-mismatch',
  ])('fails closed before exchanging or reserving on invalid %s', async (reason) => {
    if (reason === 'environment') vi.stubEnv('JUMIA_ENVIRONMENT', undefined);
    if (reason === 'unauthorized')
      f.getUser.mockResolvedValue({ data: { user: null }, error: null });
    if (reason === 'csrf') f.csrf.mockResolvedValue({ valid: false });
    if (reason === 'permission') f.manage.mockReturnValue(false);
    if (reason === 'entitlement')
      f.feature.mockResolvedValue({ allowed: false });
    if (reason === 'claim') f.claim.mockResolvedValue(null);
    if (reason === 'client-mismatch')
      f.decrypt.mockReturnValue({ clientId: 'wrong', refreshToken: 'wrong' });
    expect((await post(selection)).ok).toBe(false);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('does not request quota if credential recovery fails', async () => {
    f.preserve.mockRejectedValue(new Error('synthetic persistence failure'));
    expect((await post(discovery)).ok).toBe(false);
    expect(f.persist).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('finishes rotation recovery after a browser abort during token exchange but does not discover shops', async () => {
    const controller = new AbortController();
    const original = f.send.getMockImplementation();
    f.send.mockImplementation(async (...args) => {
      controller.abort();
      expect(args[1].signal.aborted).toBe(false);
      return original?.(...args);
    });
    const response = await post(discovery, controller.signal);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      discoveryId: replacement,
      retryable: true,
    });
    expect(f.persist).toHaveBeenCalledOnce();
    expect(f.preserve).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
  });
  it('does not replay an ambiguous token response or ask for GOP quota', async () => {
    f.send.mockResolvedValue(payload(`${origin}/token`, {}, 421));
    const response = await post(discovery);
    // Do not echo 421: HTTP clients are allowed to replay the connect POST.
    expect(response.status).toBe(502);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('does not use a token that expired during recovery even if the wall clock rolled back', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'Date'] });
    f.preserve.mockImplementation(async () => {
      const wall = Date.now();
      await vi.advanceTimersByTimeAsync(3_600_001);
      vi.setSystemTime(wall);
      return replacement;
    });
    const response = await post(discovery);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      discoveryId: replacement,
      retryable: true,
    });
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
  });
});
