import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  merchant: vi.fn(),
  permission: vi.fn(),
  environment: vi.fn<() => 'staging' | 'production' | undefined>(),
  reserve: vi.fn(),
  consume: vi.fn(),
  send: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
  legacySend: vi.fn<typeof fetch>(),
  legacyLimiter: vi.fn(),
  refresh: vi.fn(),
  selectRetained: undefined as boolean | undefined,
}));

vi.mock('@/env', () => ({
  getJumiaEnvironment: mocks.environment,
  getJumiaClientId: () => 'synthetic-client-id',
}));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.auth,
  hasPermission: mocks.permission,
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: mocks.merchant,
  toUserAccess: (value: unknown) => value,
}));
vi.mock('@/lib/jumia/jumia-quota-client', () => ({
  reserveJumiaRequestSlot: mocks.reserve,
}));
vi.mock('@/lib/jumia/jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: mocks.send,
}));
vi.mock('@/lib/jumia/jumia-rate-limiter', () => ({
  waitForJumiaRequestSlot: mocks.legacyLimiter,
}));
vi.mock('@/lib/jumia/jumia-client-token-persistence', () => ({
  refreshJumiaClientAccessToken: mocks.refresh,
}));
vi.mock('./retained-destination-quota-enabled', async (importOriginal) => {
  const original = await importOriginal<{
    retainedDestinationQuotaEnabled: boolean;
  }>();
  return {
    get retainedDestinationQuotaEnabled() {
      return mocks.selectRetained ?? original.retainedDestinationQuotaEnabled;
    },
  };
});

import { GET } from './route';

const merchantId = '11111111-1111-4111-8111-111111111111';
const integrationId = '22222222-2222-4222-8222-222222222222';
const accessToken = 'synthetic-access-token';
const shopId = 'owned-shop';
const shop = {
  id: shopId,
  name: 'Synthetic Shop',
  email: 'private-shop@example.test',
  businessClients: [
    {
      code: 'jumia-ng',
      name: 'Nigeria',
      countryCode: 'NG',
      shortCode: 'NG',
      status: 'active',
      token: 'synthetic-provider-private-field',
    },
    {
      code: 'jumia-gh',
      name: 'Ghana',
      countryCode: 'GH',
      shortCode: 'GH',
      status: 'active',
    },
  ],
};
const expected = {
  businessClients: [{ code: 'jumia-ng', name: 'Nigeria', countryCode: 'NG' }],
};

const request = (signal?: AbortSignal) =>
  new NextRequest(
    `http://localhost/api?merchantId=${merchantId}&integrationId=${integrationId}&environment=staging`,
    { signal }
  );

const query = {
  eq: vi.fn().mockReturnThis(),
  single: vi.fn(),
};
const select = vi.fn(() => query);
const from = vi.fn(() => ({ select }));
function integration(overrides: Record<string, unknown> = {}) {
  return {
    id: integrationId,
    merchant_id: merchantId,
    shop_id: shopId,
    country_code: 'NG',
    marketplace_key: 'jumia-ng',
    access_token: accessToken,
    refresh_token: 'synthetic-refresh-token',
    token_expires_at: new Date(Date.now() + 60_000).toISOString(),
    connection_method: 'oauth',
    jumia_authorization_id: null,
    ...overrides,
  };
}

describe('destination context shared quota cutover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mocks.legacySend);
    vi.stubEnv('JUMIA_ENVIRONMENT', 'production');
    mocks.selectRetained = true;
    mocks.environment.mockReturnValue('production');
    mocks.auth.mockResolvedValue({ user: { id: 'user' }, supabase: { from } });
    mocks.merchant.mockResolvedValue({ merchantId });
    mocks.permission.mockReturnValue(true);
    query.single.mockResolvedValue({ data: integration(), error: null });
    mocks.consume.mockReturnValue(true);
    mocks.reserve.mockResolvedValue({ consume: mocks.consume });
    mocks.send.mockResolvedValue(Response.json({ shops: [shop] }));
    mocks.legacySend.mockResolvedValue(Response.json({ shops: [shop] }));
    mocks.refresh.mockResolvedValue({});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('keeps the ordinary exact-shop lookup unchanged with real source selection off', async () => {
    mocks.selectRetained = undefined;
    query.single.mockResolvedValue({
      data: integration({
        token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      }),
      error: null,
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected);
    expect(mocks.legacyLimiter).toHaveBeenCalledExactlyOnceWith(merchantId);
    expect(mocks.legacySend).toHaveBeenCalledOnce();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it('loads the exact integration and spends one permit on the fixed trusted-origin GET with the still-current token', async () => {
    const events: string[] = [];
    mocks.reserve.mockImplementationOnce(async () => {
      events.push('reserve');
      return { consume: mocks.consume };
    });
    mocks.consume.mockImplementationOnce(() => {
      events.push('consume');
      queueMicrotask(() => events.push('microtask'));
      return true;
    });
    mocks.send.mockImplementationOnce(async () => {
      events.push('send');
      return Response.json({ shops: [shop] });
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(expected);
    expect(query.eq.mock.calls).toEqual([
      ['id', integrationId],
      ['merchant_id', merchantId],
      ['platform', 'jumia'],
      ['is_active', true],
    ]);
    expect(events).toEqual(['reserve', 'consume', 'send', 'microtask']);
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api.jumia.com/shops',
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        headers: expect.objectContaining({
          Authorization: `Bearer ${accessToken}`,
        }),
      })
    );
    expect(mocks.legacyLimiter).not.toHaveBeenCalled();
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    'denied',
    'expired permit',
    'expired access token',
    'abort while reserving',
  ])('never falls back or dispatches on %s', async (failure) => {
    const controller = new AbortController();
    const expiresAt = Date.now() + 60_000;
    query.single.mockResolvedValue({
      data: integration({
        token_expires_at: new Date(expiresAt).toISOString(),
      }),
      error: null,
    });
    mocks.reserve.mockImplementationOnce(async () => {
      if (failure === 'denied') return null;
      if (failure === 'expired permit')
        mocks.consume.mockReturnValueOnce(false);
      if (failure === 'expired access token')
        vi.spyOn(Date, 'now').mockReturnValue(expiresAt);
      if (failure === 'abort while reserving') controller.abort();
      return { consume: mocks.consume };
    });

    const response = await GET(request(controller.signal));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: 'Jumia destinations unavailable',
    });
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.legacyLimiter).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    'abort before reservation',
    'stale access token',
    'missing environment',
  ])('does not reserve or send with %s', async (failure) => {
    const controller = new AbortController();
    if (failure === 'abort before reservation') controller.abort();
    if (failure === 'stale access token') {
      query.single.mockResolvedValue({
        data: integration({ token_expires_at: '2020-01-01T00:00:00Z' }),
        error: null,
      });
    }
    if (failure === 'missing environment') {
      vi.stubEnv('JUMIA_ENVIRONMENT', undefined);
      // The shared config getter has a staging default. It is not an
      // explicitly configured environment for the quota-selected path.
      mocks.environment.mockReturnValue('staging');
    }

    expect((await GET(request(controller.signal))).status).toBe(502);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    401, 421, 429, 500,
  ])('does not refresh, replay or disclose the provider response to %s', async (status) => {
    mocks.send.mockResolvedValueOnce(
      new Response('synthetic-provider-private-body', { status })
    );

    const response = await GET(request());

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: 'Jumia destinations unavailable',
    });
    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.legacyLimiter).not.toHaveBeenCalled();
    expect(mocks.legacySend).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['unauthenticated', 401],
    ['unmanaged merchant', 403],
    ['wrong tenant', 403],
    ['unavailable integration', 404],
    ['placeholder shop', 409],
  ])('does not reserve or send for %s', async (failure, status) => {
    if (failure === 'unauthenticated')
      mocks.auth.mockResolvedValueOnce({ user: null });
    if (failure === 'unmanaged merchant')
      mocks.permission.mockReturnValueOnce(false);
    if (failure === 'wrong tenant')
      mocks.merchant.mockResolvedValueOnce({ merchantId: 'other' });
    if (failure === 'unavailable integration')
      query.single.mockResolvedValueOnce({ data: null, error: true });
    if (failure === 'placeholder shop')
      query.single.mockResolvedValueOnce({
        data: integration({ shop_id: null }),
        error: null,
      });

    expect((await GET(request())).status).toBe(status);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
