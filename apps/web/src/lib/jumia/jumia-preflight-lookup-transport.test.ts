import { describe, expect, it, vi } from 'vitest';
import { createJumiaPreflightLookupTransport } from './jumia-preflight-lookup-transport';
import { runJumiaPreflightPage } from './run-jumia-preflight-page';

const shopId = '74a7e78e-a415-4b3e-b321-ca8d7abca372';
const sellerSku = 'Exact+É&SKU=A';
const query = { shopId, sellerSku, cursor: null };
const destination = {
  environment: 'staging' as const,
  shopId,
  businessClientCode: 'NG-JUMIA',
};
const credential = { ...destination, accessToken: 'synthetic.token-value' };
const finalPage = { products: [], nextToken: null, isLastPage: true };

function budget(signal = new AbortController().signal) {
  return { deadline: performance.now() + 10_000, signal };
}

function setup() {
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  send.mockImplementation(async () => Response.json(finalPage));
  const scope = { ...destination, ...query };
  return { send, scope };
}

describe('createJumiaPreflightLookupTransport', () => {
  it('dispatches a bodyless staging GET immediately with the exact authorized shop and SKU', async () => {
    const { send, scope } = setup();
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    const limit = budget();
    const result = getPage(query, limit);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api-staging.jumia.com/catalog/products?shopId=74a7e78e-a415-4b3e-b321-ca8d7abca372&sellerSku=Exact%2B%C3%89%26SKU%3DA',
      {
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        signal: limit.signal,
        headers: {
          Authorization: 'Bearer synthetic.token-value',
          Accept: 'application/json',
        },
      }
    );
    await expect(result).resolves.toEqual({ kind: 'success', body: finalPage });
  });

  it('preserves the opaque continuation as the production token request parameter', async () => {
    const { send, scope } = setup();
    const production = 'production' as const;
    const cursor = ' opaque +/=?& ';
    const getPage = createJumiaPreflightLookupTransport(
      { ...scope, environment: production, cursor },
      { ...credential, environment: production },
      send
    );
    await expect(getPage({ ...query, cursor }, budget())).resolves.toEqual({
      kind: 'success',
      body: finalPage,
    });
    expect(send.mock.calls[0]?.[0]).toBe(
      'https://vendor-api.jumia.com/catalog/products?shopId=74a7e78e-a415-4b3e-b321-ca8d7abca372&sellerSku=Exact%2B%C3%89%26SKU%3DA&token=+opaque+%2B%2F%3D%3F%26+'
    );
  });

  it.each([
    { businessClientCode: 'NG-OTHER' },
    { shopId: 'different-shop' },
    { environment: 'production' as const },
    { accessToken: '' },
    { accessToken: 'invalid\r\nheader' },
  ])('refuses nonmatching or invalid prepared credentials: %j', async (edit) => {
    const { send, scope } = setup();
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      { ...credential, ...edit },
      send
    );
    await expect(getPage(query, budget())).resolves.toMatchObject({
      kind: 'temporary-failure',
      phase: 'not-sent',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { shopId: 'different-shop' },
    { sellerSku: 'exact+É&SKU=A' },
    { cursor: 'unexpected' },
  ])('refuses to relabel the bound query: %j', async (edit) => {
    const { send, scope } = setup();
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(
      getPage({ ...query, ...edit }, budget())
    ).resolves.toMatchObject({ kind: 'temporary-failure', phase: 'not-sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses an unknown environment and does not silently choose staging', async () => {
    const { send, scope } = setup();
    const invalid = 'unrecognized' as typeof scope.environment;
    const getPage = createJumiaPreflightLookupTransport(
      { ...scope, environment: invalid },
      { ...credential, environment: invalid },
      send
    );
    await expect(getPage(query, budget())).resolves.toMatchObject({
      kind: 'temporary-failure',
      phase: 'not-sent',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    '\ud800',
    'é'.repeat(1025),
    '   ',
    'abc\0def',
  ])('rejects an invalid opaque token before URL normalization', async (cursor) => {
    const { send, scope } = setup();
    const getPage = createJumiaPreflightLookupTransport(
      { ...scope, cursor },
      credential,
      send
    );
    await expect(
      getPage({ ...query, cursor }, budget())
    ).resolves.toMatchObject({ kind: 'temporary-failure', phase: 'not-sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a cancelled or elapsed budget before outbound dispatch', async () => {
    const { send, scope } = setup();
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    const aborted = AbortSignal.abort();
    for (const limit of [
      budget(aborted),
      { ...budget(), deadline: performance.now() - 1 },
    ]) {
      await expect(getPage(query, limit)).resolves.toMatchObject({
        kind: 'temporary-failure',
        phase: 'not-sent',
      });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    202, 206, 302, 401, 429, 503,
  ])('treats HTTP %d as an attempted upstream failure without replay', async (status) => {
    const { send, scope } = setup();
    send.mockResolvedValueOnce(Response.json(finalPage, { status }));
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'upstream',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects a response delivered after an unexpected redirect', async () => {
    const { send, scope } = setup();
    const response = Response.json(finalPage);
    Object.defineProperty(response, 'redirected', { value: true });
    send.mockResolvedValueOnce(response);
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'upstream',
    });
  });

  it('does not let the same transport dispatch a second time after an HTTP failure', async () => {
    const { send, scope } = setup();
    send.mockResolvedValueOnce(Response.json(finalPage, { status: 401 }));
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(getPage(query, budget())).resolves.toMatchObject({
      phase: 'attempted',
    });
    await expect(getPage(query, budget())).resolves.toMatchObject({
      phase: 'not-sent',
      reason: 'used',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    () => new Response('not-json'),
    () => Response.json({ products: [] }),
  ])('distinguishes malformed responses from an empty final page', async (response) => {
    const { send, scope } = setup();
    send.mockResolvedValueOnce(response());
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'malformed',
    });
  });

  it('reports a transport rejection without returning underlying error detail', async () => {
    const { send, scope } = setup();
    send.mockRejectedValueOnce(new Error('synthetic provider secret'));
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'transport',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not forward a page returned after cancellation', async () => {
    const { send, scope } = setup();
    const controller = new AbortController();
    send.mockImplementationOnce(async () => {
      controller.abort();
      return Response.json(finalPage);
    });
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(getPage(query, budget(controller.signal))).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'deadline',
    });
  });

  it('treats an ambiguous response as defer, never absence, in the real page runner', async () => {
    const { send, scope } = setup();
    const lookup = { shopId, sellerSku, bindingId: 'synthetic-run' };
    send.mockResolvedValueOnce(
      Response.json({ products: [], isLastPage: true })
    );
    const getPage = createJumiaPreflightLookupTransport(
      scope,
      credential,
      send
    );
    await expect(
      runJumiaPreflightPage(
        {
          scope: lookup,
          checkpoint: {
            scope: lookup,
            pageCap: 32,
            successfulPages: 0,
            expectedCursor: null,
            tokenHistory: [],
          },
        },
        budget(),
        { reserve: async () => ({ consume: () => true }), getPage }
      )
    ).resolves.toEqual({ kind: 'defer' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
