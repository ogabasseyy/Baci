import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';
import type { SelfAuthorizationQuotaFixture } from './route.self-authorization-quota.test-fixture';
import { registerSelectionQuotaCases } from './route.self-authorization-quota-selection.test-helpers';
import { registerTransportQuotaCases } from './route.self-authorization-quota-transport.test-helpers';

const f = vi.hoisted(() => ({
  getUser: vi.fn(),
  selectRpc: vi.fn(),
  retained: true,
  csrf: vi.fn(),
  manage: vi.fn(),
  feature: vi.fn(),
  claimLease: vi.fn(),
  persist: vi.fn(),
  preserve: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
  burn: vi.fn(),
  releaseLease: vi.fn(),
  createRecovery: vi.fn(),
  decrypt: vi.fn(),
  send: vi.fn(),
  reserve: vi.fn(),
  consume: vi.fn(),
  legacy: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: f.getUser }, rpc: f.selectRpc }),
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
  get retainedSelfAuthorizationQuotaEnabled() {
    return f.retained;
  },
}));
vi.mock('./load-existing-jumia-shop-ids', () => ({
  loadExistingJumiaShopIdsOrResponse: async () => new Set(),
}));
vi.mock('./claim-jumia-resumed-authorization', () => ({
  claimJumiaResumedAuthorization: f.claimLease,
}));
vi.mock('@/lib/jumia/jumia-authorization-refresh-lease', () => ({
  releaseJumiaAuthorizationRefreshLease: f.releaseLease,
}));
vi.mock('./persist-rotated-jumia-credentials', () => ({
  persistRotatedJumiaCredentials: f.persist,
}));
vi.mock('@/lib/jumia/self-authorization-discovery-store', () => ({
  preserveJumiaSelfAuthorizationDiscoveryAfterRotation: f.preserve,
  claimJumiaSelfAuthorizationDiscovery: f.claim,
  releaseJumiaSelfAuthorizationDiscovery: f.release,
  consumeJumiaSelfAuthorizationDiscovery: f.burn,
  createJumiaSelfAuthorizationDiscovery: f.createRecovery,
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
function includeRemainingShop() {
  const send = f.send.getMockImplementation();
  f.send.mockImplementation(async (...args) => {
    const response = await send?.(...args);
    if (args[0] !== `${origin}/shops`) return response;
    const [selectedShop] = await response.json();
    return payload(args[0], [
      selectedShop,
      { ...selectedShop, id: 'remaining-shop', name: 'Remaining shop' },
    ]);
  });
}
function partialSelectionReceipt(
  authorizationId: string | null,
  inserted = false
) {
  return {
    data: [
      {
        shop_id: 'real-shop',
        integration_id: 'integration',
        authorization_id: authorizationId,
        inserted,
      },
    ],
    error: null,
  };
}
const quotaFixture = {
  f,
  origin,
  clientId,
  replacement,
  discovery,
  selection,
  post,
  payload,
  includeRemainingShop,
  partialSelectionReceipt,
} satisfies SelfAuthorizationQuotaFixture;

describe('selected Self Authorization onboarding', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    f.retained = true;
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
    f.createRecovery.mockResolvedValue(replacement);
    f.burn.mockImplementation(async () => {
      f.claim.mockResolvedValue(null);
      return 'sealed';
    });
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

  registerSelectionQuotaCases(quotaFixture);
  registerTransportQuotaCases(quotaFixture);
});
