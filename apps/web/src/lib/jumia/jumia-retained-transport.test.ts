import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getProducts } from './catalog';
import { JumiaClient } from './client';
import { sendJumiaRetainedTokenRefresh } from './jumia-retained-transport';
import { createRetainedTransportTestFixture } from './jumia-retained-transport.test-fixture';
import { registerRetainedDispatchCases } from './jumia-retained-transport-dispatch.test-helpers';

vi.mock('@/env', () => ({
  getJumiaEnvironment: () => 'production',
  getJumiaClientId: () => 'synthetic-client',
}));

const fixture = createRetainedTransportTestFixture(JumiaClient, getProducts);
const { connection, shopPage, validShops, allow, oauthIntegration, client } =
  fixture;

beforeEach(() =>
  vi.stubGlobal('fetch', () =>
    Promise.reject(new Error('Unexpected global fetch'))
  )
);
afterEach(() => vi.unstubAllGlobals());

describe('explicit retained Jumia client transport', () => {
  registerRetainedDispatchCases(fixture);

  it.each([
    ['production', 'https://vendor-api.jumia.com/shops'],
    ['staging', 'https://vendor-api-staging.jumia.com/shops'],
  ] as const)('dispatches through the actual factory when the trusted %s environment matches', async (environment, expectedUrl) => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async (url: string) =>
      Response.json({ url })
    );
    const instance = await JumiaClient.forIntegration(
      oauthIntegration(),
      connection.merchantId,
      connection.integrationId,
      {
        environment,
        retainedTransport: {
          connection: {
            ...connection,
            authorizationId: undefined,
            environment,
          },
          reserveVendorSlot,
          sendVendorAttempt,
        },
      }
    );
    await expect(instance.request('GET', '/shops')).resolves.toEqual({
      url: expectedUrl,
    });
    expect(reserveVendorSlot).toHaveBeenCalledOnce();
    expect(sendVendorAttempt).toHaveBeenCalledOnce();
  });

  it('requires an explicit environment on the opt-in constructor as well', () => {
    const ports = {
      connection,
      reserveVendorSlot: allow,
      sendVendorAttempt: async () => validShops(),
    };
    expect(() => client(ports, { environment: undefined })).toThrow(
      expect.objectContaining({ phase: 'not-sent', reason: 'binding' })
    );
  });

  it.each([
    'already-aborted',
    'abort-while-reserving',
    'abort-while-consuming',
    'permit-expired',
    'quota-unavailable',
  ] as const)('does not send when %s', async (state) => {
    const abort = new AbortController();
    if (state === 'already-aborted') abort.abort();
    let now = 100;
    const expiresAt = now + 5;
    const consume = vi.fn(() => {
      if (state === 'abort-while-consuming') abort.abort();
      return now < expiresAt;
    });
    const reserveVendorSlot = vi.fn(async () => {
      if (state === 'abort-while-reserving') abort.abort();
      if (state === 'quota-unavailable')
        throw new Error('private quota details');
      if (state === 'permit-expired') now += 5;
      return { consume };
    });
    const sendVendorAttempt = vi.fn(async () => validShops());
    const instance = client({
      connection,
      signal: abort.signal,
      reserveVendorSlot,
      sendVendorAttempt,
    });
    await expect(
      instance.request('GET', '/shops', shopPage)
    ).rejects.toMatchObject({
      phase: 'not-sent',
      reason: state.includes('abort') ? 'cancelled' : 'admission',
    });
    expect(reserveVendorSlot).toHaveBeenCalledTimes(
      state === 'already-aborted' ? 0 : 1
    );
    expect(consume).toHaveBeenCalledTimes(
      state === 'permit-expired' || state === 'abort-while-consuming' ? 1 : 0
    );
    expect(sendVendorAttempt).not.toHaveBeenCalled();
  });

  it('treats cancellation after invocation as uncertain rather than definitely unsent', async () => {
    const abort = new AbortController();
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async () => {
      abort.abort();
      return validShops();
    });
    await expect(
      client({
        connection,
        signal: abort.signal,
        reserveVendorSlot,
        sendVendorAttempt,
      }).request('GET', '/shops', shopPage)
    ).rejects.toMatchObject({ phase: 'attempted', reason: 'cancelled' });
    expect(reserveVendorSlot).toHaveBeenCalledOnce();
    expect(sendVendorAttempt).toHaveBeenCalledOnce();
  });

  it('does not retry even a GET after a 401; the provider status is separate from the local status', async () => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(
      async () => new Response(null, { status: 401 })
    );
    await expect(
      client({ connection, reserveVendorSlot, sendVendorAttempt }).request(
        'GET',
        '/shops',
        shopPage
      )
    ).rejects.toMatchObject({
      phase: 'attempted',
      reason: 'upstream',
      status: 502,
      upstreamStatus: 401,
    });
    expect(reserveVendorSlot).toHaveBeenCalledOnce();
    expect(sendVendorAttempt).toHaveBeenCalledOnce();
  });

  it.each([
    [
      'transport',
      async () => {
        throw new Error('secret transport error');
      },
    ],
    [
      'upstream',
      async () =>
        Response.json({ secret: 'private response' }, { status: 401 }),
    ],
    [
      'upstream',
      async () => Response.redirect('https://somewhere.invalid/secret'),
    ],
    ['malformed', async () => new Response('private malformed response')],
    ['malformed', async () => Response.json({ unexpected: [] })],
  ] as const)('reports an attempted %s failure without replay, empty success or credential leakage', async (reason, send) => {
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(send);
    const fallback = vi.fn(() => {
      throw new Error('legacy fetch');
    });
    vi.stubGlobal('fetch', fallback);
    const result = await client({
      connection,
      reserveVendorSlot,
      sendVendorAttempt,
    })
      .request('POST', '/feeds/products/create', shopPage, { shopId: 'shop-1' })
      .catch((failure: unknown) => failure);
    expect(result).toMatchObject({ phase: 'attempted', reason });
    expect(String(result)).not.toMatch(/private|secret/);
    expect(reserveVendorSlot).toHaveBeenCalledTimes(1);
    expect(sendVendorAttempt).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('holds stale-token access and explicit refresh without switching to legacy or reserving', async () => {
    const fallback = vi.fn(() => {
      throw new Error('legacy fetch');
    });
    vi.stubGlobal('fetch', fallback);
    const reserveVendorSlot = vi.fn(allow);
    const sendVendorAttempt = vi.fn(async () => validShops());
    const instance = client(
      { connection, reserveVendorSlot, sendVendorAttempt },
      { tokenExpiresAt: new Date(0) }
    );
    await expect(
      instance.request('GET', '/shops', shopPage)
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'credential' });
    await expect(instance.getValidToken()).rejects.toMatchObject({
      phase: 'not-sent',
      reason: 'credential',
    });
    await expect(instance.refreshAccessToken()).rejects.toMatchObject({
      phase: 'not-sent',
      reason: 'credential',
    });
    expect(reserveVendorSlot).not.toHaveBeenCalled();
    expect(sendVendorAttempt).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe('fixed auth-only Jumia token exchange', () => {
  it('sends only one form POST to the fixed staging /token with no redirect', async () => {
    const send = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ access_token: 'synthetic-rotated-access' })
    );
    const response = await sendJumiaRetainedTokenRefresh(
      { ...connection, environment: 'staging' },
      {
        clientId: 'synthetic-client',
        refreshToken: 'synthetic+refresh',
        signal: new AbortController().signal,
      },
      send
    );
    expect(await response.json()).toEqual({
      access_token: 'synthetic-rotated-access',
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api-staging.jumia.com/token',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&client_id=synthetic-client&refresh_token=synthetic%2Brefresh',
      })
    );
  });

  it('classifies an auth redirect as already attempted and never follows or retries it', async () => {
    const send = vi.fn(async () =>
      Response.redirect('https://vendor-api.jumia.com/shops', 307)
    );
    await expect(
      sendJumiaRetainedTokenRefresh(
        connection,
        {
          clientId: 'synthetic-client',
          refreshToken: 'synthetic-refresh',
          signal: new AbortController().signal,
        },
        send
      )
    ).rejects.toMatchObject({ phase: 'attempted', reason: 'upstream' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not invoke the auth sender after cancellation', async () => {
    const abort = new AbortController();
    const send = vi.fn(async () =>
      Response.json({ access_token: 'synthetic-rotated-access' })
    );
    abort.abort();
    await expect(
      sendJumiaRetainedTokenRefresh(
        connection,
        {
          clientId: 'synthetic-client',
          refreshToken: 'synthetic-refresh',
          signal: abort.signal,
        },
        send
      )
    ).rejects.toMatchObject({ phase: 'not-sent', reason: 'cancelled' });
    expect(send).not.toHaveBeenCalled();
  });
});
