import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  discoverFreshJumiaOAuthShops,
  isJumiaFreshOAuthShopQuotaSelected,
} from './jumia-fresh-oauth-shops';

const { reserve, consume, send } = vi.hoisted(() => ({
  reserve: vi.fn(),
  consume: vi.fn(),
  send: vi.fn(),
}));

vi.mock('./jumia-quota-client', () => ({
  reserveJumiaRequestSlot: reserve,
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));

const STAGING = 'https://vendor-api-staging.jumia.com/shops';
const PRODUCTION = 'https://vendor-api.jumia.com/shops';
const SHOP = {
  id: 'vendor-1',
  name: 'Vendor One',
  email: 'vendor@example.com',
  businessClients: [
    {
      name: 'Jumia Nigeria',
      code: 'jumia_ng',
      countryCode: 'NG',
      countryName: 'Nigeria',
      status: 'active',
      shortCode: 'NG',
    },
  ],
};

function credential(environment: 'production' | 'staging' = 'staging') {
  return {
    accessToken: 'fresh-synthetic-token',
    environment,
    tokenExpiresAt: new Date(Date.now() + 60_000),
    signal: new AbortController().signal,
  };
}

function upstream(
  body: unknown,
  options: { url?: string; status?: number; redirected?: boolean } = {}
) {
  const response = Response.json(body, { status: options.status });
  Object.defineProperties(response, {
    url: { value: options.url ?? STAGING },
    redirected: { value: options.redirected ?? false },
  });
  return response;
}

describe('fresh OAuth shops quota transport', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    consume.mockReturnValue(true);
    reserve.mockResolvedValue({ consume });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('has no enabled production selector', () => {
    expect(isJumiaFreshOAuthShopQuotaSelected()).toBe(false);
  });

  it.each([
    ['staging', STAGING, [SHOP]],
    ['production', PRODUCTION, { shops: [SHOP] }],
  ] as const)('uses one permit for one fixed GET in %s', async (environment, url, body) => {
    send.mockResolvedValue(upstream(body, { url }));

    await expect(
      discoverFreshJumiaOAuthShops(credential(environment))
    ).resolves.toEqual([SHOP]);
    expect(reserve).toHaveBeenCalledOnce();
    expect(consume).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith(url, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: expect.any(AbortSignal),
      headers: {
        Authorization: 'Bearer fresh-synthetic-token',
        Accept: 'application/json',
      },
    });
    expect(consume.mock.invocationCallOrder[0]).toBeLessThan(
      send.mock.invocationCallOrder[0]
    );
  });

  it('does not dispatch on quota denial, permit expiration, or admission error', async () => {
    reserve
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('synthetic RPC error'));
    consume.mockReturnValueOnce(false);

    for (const _scenario of [1, 2, 3]) {
      await expect(
        discoverFreshJumiaOAuthShops(credential())
      ).resolves.toBeNull();
    }
    expect(reserve).toHaveBeenCalledTimes(3);
    expect(consume).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not ask for quota for invalid or stale inputs', async () => {
    const controller = new AbortController();
    controller.abort();
    for (const input of [
      { ...credential(), accessToken: 'bad token' },
      { ...credential(), tokenExpiresAt: new Date(0) },
      { ...credential(), environment: 'invalid' as 'production' },
      { ...credential(), signal: controller.signal },
    ]) {
      await expect(discoverFreshJumiaOAuthShops(input)).resolves.toBeNull();
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('won’t send if the token expires while the quota reservation is in progress', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    const input = {
      ...credential(),
      tokenExpiresAt: new Date(Date.now() + 10),
    };
    reserve.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 10);
      return { consume };
    });

    await expect(discoverFreshJumiaOAuthShops(input)).resolves.toBeNull();
    expect(consume).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', []],
    ['placeholder', [{ ...SHOP, id: ' oauth ' }]],
    ['duplicate identity', [SHOP, SHOP]],
    ['malformed', [SHOP, { id: 'invalid' }]],
    ['oversized', { shops: [SHOP], oversized: 'x'.repeat(1_048_576) }],
  ])('rejects %s discovery without retry or fallback', async (_label, body) => {
    send.mockResolvedValue(upstream(body));

    await expect(
      discoverFreshJumiaOAuthShops(credential())
    ).resolves.toBeNull();
    expect(reserve).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([
    ['unauthorized', { status: 401 }],
    ['misdirected request', { status: 421 }],
    ['rate limit', { status: 429 }],
    ['redirect', { redirected: true }],
    ['wrong URL', { url: PRODUCTION }],
  ])('does not make another attempt on %s', async (_label, options) => {
    send.mockResolvedValue(upstream([SHOP], options));
    await expect(
      discoverFreshJumiaOAuthShops(credential())
    ).resolves.toBeNull();
    expect(reserve).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it('ends a hung HTTPS attempt at its deadline even if the sender ignores abort', async () => {
    vi.useFakeTimers();
    send.mockImplementation(() => new Promise(() => undefined));
    const operation = discoverFreshJumiaOAuthShops(credential());

    await vi.advanceTimersByTimeAsync(10_000);
    await expect(operation).resolves.toBeNull();
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1].signal.aborted).toBe(true);
  });
});
