import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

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

  it('returns only the fresh selection ID after confirmed rotation', async () => {
    f.reserve.mockResolvedValue(null);
    const response = await post(selection);
    expect(response.status).toBe(503);
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(f.burn).toHaveBeenCalledOnce();
    expect(f.release).not.toHaveBeenCalled();
  });
  it('consumes the fresh recovery record only after a complete selection was saved', async () => {
    f.burn.mockResolvedValue('sealed');
    f.claim.mockImplementation(async (_db, { discoveryId }) => ({
      claimToken: discoveryId === replacement ? 'replacement-claim' : 'claim',
      credentialCiphertext: 'sealed',
    }));
    f.selectRpc.mockResolvedValue({
      data: [
        {
          shop_id: 'real-shop',
          integration_id: 'integration',
          authorization_id: 'auth',
          inserted: true,
        },
      ],
      error: null,
    });
    const response = await post(selection);
    expect(response.status).toBe(200);
    expect(response.headers.get('x-jumia-discovery-id')).toBeNull();
    expect(f.selectRpc).toHaveBeenCalledOnce();
    expect(
      f.burn.mock.calls.map(([, row]) => [row.discoveryId, row.claimToken])
    ).toEqual([
      [selection.discoveryId, 'claim'],
      [replacement, 'replacement-claim'],
    ]);
    expect(f.selectRpc.mock.invocationCallOrder[0]).toBeLessThan(
      f.burn.mock.invocationCallOrder[1]
    );
  });
  it('reports a saved subset without offering a retry blocked by the new active grant', async () => {
    const { claimJumiaResumedAuthorization } = await vi.importActual<
      typeof import('./claim-jumia-resumed-authorization')
    >('./claim-jumia-resumed-authorization');
    f.claimLease.mockImplementation(claimJumiaResumedAuthorization);
    let activeGrantHash: string | undefined;
    f.selectRpc.mockImplementation(async (name, args) => {
      if (name === 'find_jumia_authorization_metadata')
        return {
          data:
            args.p_client_key_hash === activeGrantHash
              ? [
                  {
                    id: 'auth',
                    rotation_version: 1,
                    token_expires_at: '2026-12-03T12:00:00Z',
                    refresh_token_expires_at: '2026-12-04T12:00:00Z',
                  },
                ]
              : [],
          error: null,
        };
      if (name === 'persist_jumia_self_authorization_ordered') {
        expect(args).toMatchObject({
          p_merchant_id: 'scoped-merchant',
          p_shop_ids: ['real-shop'],
        });
        activeGrantHash = args.p_client_key_hash;
        return {
          data: [
            {
              shop_id: 'real-shop',
              integration_id: 'integration',
              authorization_id: 'auth',
              inserted: true,
            },
          ],
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    });
    f.burn.mockResolvedValue('sealed');
    f.claim.mockImplementation(async (_db, { discoveryId }) => ({
      claimToken: discoveryId === replacement ? 'replacement-claim' : 'claim',
      credentialCiphertext: 'sealed',
    }));
    includeRemainingShop();

    const response = await post(selection);
    const blocked = await post({
      discoveryId: replacement,
      selectedShopIds: ['remaining-shop'],
    });

    const metadataScope = {
      p_merchant_id: 'scoped-merchant',
      p_client_key_hash: activeGrantHash,
    };
    expect(f.selectRpc.mock.calls).toEqual([
      ['find_jumia_authorization_metadata', metadataScope],
      [
        'persist_jumia_self_authorization_ordered',
        expect.objectContaining(metadataScope),
      ],
      ['find_jumia_authorization_metadata', metadataScope],
      ['find_jumia_authorization_metadata', metadataScope],
    ]);
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toEqual({
      error: expect.stringContaining(
        'Stored Jumia authorization refresh is unavailable'
      ),
    });
    expect(f.createRecovery).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        merchantId: 'scoped-merchant',
        clientKeyHash: activeGrantHash,
        credentialCiphertext: 'sealed-rotation',
      }
    );
    expect(f.burn).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      discoveryId: selection.discoveryId,
      claimToken: 'claim',
      merchantId: 'scoped-merchant',
      clientKeyHash: activeGrantHash,
    });
    expect(f.release).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        discoveryId: replacement,
        claimToken: 'replacement-claim',
        merchantId: 'scoped-merchant',
      })
    );
    expect(f.send.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      [`${origin}/token`, 'POST'],
      [`${origin}/shops`, 'GET'],
    ]);
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.consume).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
    expect(response.headers.get('x-jumia-discovery-id')).toBeNull();
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      connected: [{ id: 'real-shop' }],
      alreadyConnected: [],
      retryable: false,
      error: expect.stringMatching(/remaining shops/i),
    });
  });
  it.each([
    ['an OAuth mapping', null],
    [
      'a different-client mapping and an orphan grant ID',
      'orphan-authorization',
    ],
  ])('keeps a resumable partial receipt when the write reports %s but metadata shows no active grant', async (_mapping, authorizationId) => {
    includeRemainingShop();
    f.selectRpc.mockImplementation(async (name) =>
      name === 'find_jumia_authorization_metadata'
        ? { data: [], error: null }
        : partialSelectionReceipt(authorizationId)
    );

    const response = await post(selection);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(await response.json()).toMatchObject({
      connected: [],
      alreadyConnected: [{ id: 'real-shop' }],
    });
    expect(f.selectRpc.mock.calls.map(([name]) => name)).toEqual([
      'persist_jumia_self_authorization_ordered',
      'find_jumia_authorization_metadata',
    ]);
    expect(f.burn).toHaveBeenCalledOnce();
  });
  it.each([
    {
      label: 'read failure',
      data: null,
      error: { message: 'synthetic RPC failure' },
    },
    { label: 'malformed data', data: [{ id: 'unverified' }], error: null },
  ])('withholds the resume handle when saved-selection eligibility is unconfirmed: $label', async ({
    data,
    error,
  }) => {
    includeRemainingShop();
    f.selectRpc.mockImplementation(async (name) =>
      name === 'find_jumia_authorization_metadata'
        ? { data, error }
        : partialSelectionReceipt('auth', true)
    );

    const response = await post(selection);

    expect(response.status).toBe(503);
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('x-jumia-discovery-id')).toBeNull();
    const body = await response.json();
    expect(body).toMatchObject({
      connected: [{ id: 'real-shop' }],
      retryable: false,
      error: expect.stringMatching(/could not confirm/i),
    });
    expect(body.error).not.toContain('stored authorization');
    expect(f.createRecovery).toHaveBeenCalledOnce();
    expect(f.burn).toHaveBeenCalledOnce();
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.reserve).toHaveBeenCalledOnce();
    expect(f.legacy).not.toHaveBeenCalled();
  });
  it('preserves legacy partial selection without a new eligibility read', async () => {
    f.retained = false;
    includeRemainingShop();
    const send = f.send.getMockImplementation();
    f.legacy.mockImplementation((url: string) =>
      send?.(url.replace('https://vendor-api.jumia.com', origin))
    );
    f.selectRpc.mockResolvedValue(partialSelectionReceipt('auth', true));

    const response = await post(selection);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-jumia-discovery-complete')).toBe('false');
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(f.selectRpc).toHaveBeenCalledExactlyOnceWith(
      'persist_jumia_self_authorization_ordered',
      expect.anything()
    );
    expect(f.release).toHaveBeenCalledOnce();
    expect(f.burn).not.toHaveBeenCalled();
    expect(f.legacy).toHaveBeenCalledTimes(2);
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
  });
  it('returns the fresh recovery receipt if selection persistence has no acknowledgment', async () => {
    f.selectRpc.mockRejectedValue(new Error('unknown mapping outcome'));
    const response = await post(selection);
    expect(response.ok).toBe(false);
    expect(response.headers.get('x-jumia-discovery-id')).toBe(replacement);
    expect(f.release).not.toHaveBeenCalled();
    expect(f.burn).toHaveBeenCalledOnce();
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
      expect(f.release).not.toHaveBeenCalled();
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
  it.each([
    'malformed',
    'lost-ack',
    'persistence',
    'recovery',
  ])('burns a resumed discovery before token dispatch and never reoffers the used ID on %s', async (failure) => {
    const resume = {
      operation: 'discover',
      discoveryId: selection.discoveryId,
    };
    if (failure === 'malformed')
      f.send.mockResolvedValue(payload(`${origin}/token`, {}));
    if (failure === 'lost-ack') f.send.mockRejectedValue(new Error('lost ack'));
    if (failure === 'persistence')
      f.persist.mockRejectedValue(new Error('unknown save'));
    if (failure === 'recovery')
      f.createRecovery.mockRejectedValue(new Error('unknown recovery'));
    const response = await post(resume);
    expect(response.ok).toBe(false);
    const body = await response.json();
    expect(body.discoveryId).toBeUndefined();
    expect(body.retryable).not.toBe(true);
    expect(f.burn).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      discoveryId: selection.discoveryId,
      claimToken: 'claim',
      merchantId: 'scoped-merchant',
      clientKeyHash: expect.any(String),
    });
    expect(f.burn.mock.invocationCallOrder[0]).toBeLessThan(
      f.send.mock.invocationCallOrder[0]
    );
    expect(f.release).not.toHaveBeenCalled();
    expect((await post(resume)).status).toBe(409);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.reserve).not.toHaveBeenCalled();
  });
  it.each([
    'mismatched discovery',
    'mismatched grant',
    'matched grant',
  ])('does not replace selected discovery credentials via a temporary grant lease: %s', async (reason) => {
    if (reason === 'mismatched discovery')
      f.decrypt.mockReturnValue({
        clientId: 'different',
        refreshToken: 'different',
      });
    f.claimLease.mockResolvedValue({
      credentials: {
        clientId: reason === 'mismatched grant' ? 'different' : clientId,
        refreshToken: 'lease-winner',
      },
      authorizationId: 'auth',
      authorizationRotationVersion: 3,
      leaseToken: 'lease',
    });
    const response = await post(selection);
    expect(response.status).toBe(reason === 'matched grant' ? 503 : 409);
    expect(f.burn).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.reserve).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledOnce();
    if (reason === 'mismatched discovery')
      expect(f.claimLease).not.toHaveBeenCalled();
    else expect(f.releaseLease).toHaveBeenCalledOnce();
  });
  it('will not exchange if consuming a claimed discovery is ambiguous', async () => {
    f.burn.mockRejectedValue(new Error('unknown consume receipt'));
    const response = await post({
      operation: 'discover',
      discoveryId: selection.discoveryId,
    });
    expect(response.ok).toBe(false);
    expect(await response.json()).not.toHaveProperty('discoveryId');
    expect(f.send).not.toHaveBeenCalled();
    expect(f.release).not.toHaveBeenCalled();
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
