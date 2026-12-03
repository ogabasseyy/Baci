import { describe, expect, it, vi } from 'vitest';
import { createJumiaPreflightLookupTransport } from './jumia-preflight-lookup-transport';
import { runJumiaPreflightPage } from './run-jumia-preflight-page';

vi.mock('@/env', () => ({ getJumiaEnvironment: () => undefined }));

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
const oneMiB = 1_048_576;
const encoder = new TextEncoder();

function budget(signal = new AbortController().signal) {
  return { deadline: performance.now() + 10_000, signal };
}

function createTestTransport(
  ...args: Parameters<typeof createJumiaPreflightLookupTransport>
) {
  const sendPage = createJumiaPreflightLookupTransport(...args);
  return (
    request: Parameters<typeof sendPage>[0],
    limit: Parameters<typeof sendPage>[1],
    admit = () => true
  ) => sendPage(request, limit, admit);
}

function setup() {
  const send = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  send.mockImplementation(async () => Response.json(finalPage));
  const scope = { ...destination, ...query };
  return {
    send,
    scope,
    getPage: createTestTransport(scope, credential, send),
  };
}

describe('createJumiaPreflightLookupTransport', () => {
  it('does not invoke the exact GET when final quota admission is denied', async () => {
    const { send, getPage } = setup();
    const admit = vi.fn(() => false);
    await expect(getPage(query, budget(), admit)).resolves.toMatchObject({
      kind: 'temporary-failure',
      phase: 'not-sent',
    });
    expect(admit).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    await expect(getPage(query, budget())).resolves.toMatchObject({
      phase: 'not-sent',
      reason: 'used',
    });
  });

  it('dispatches a bodyless staging GET immediately with the exact authorized shop and SKU', async () => {
    const { send, getPage } = setup();
    const limit = budget();
    const result = getPage(query, limit);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'https://vendor-api-staging.jumia.com/catalog/products?shopId=74a7e78e-a415-4b3e-b321-ca8d7abca372&sellerSku=Exact%2B%C3%89%26SKU%3DA',
      {
        method: 'GET',
        redirect: 'manual',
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
    const getPage = createTestTransport(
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
    const getPage = createTestTransport(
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
    const getPage = createTestTransport(scope, credential, send);
    await expect(
      getPage({ ...query, ...edit }, budget())
    ).resolves.toMatchObject({ kind: 'temporary-failure', phase: 'not-sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses an unknown environment and does not silently choose staging', async () => {
    const { send, scope } = setup();
    const invalid = 'unrecognized' as typeof scope.environment;
    const getPage = createTestTransport(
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
    const getPage = createTestTransport({ ...scope, cursor }, credential, send);
    await expect(
      getPage({ ...query, cursor }, budget())
    ).resolves.toMatchObject({ kind: 'temporary-failure', phase: 'not-sent' });
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a cancelled or elapsed budget before outbound dispatch', async () => {
    const { send, scope } = setup();
    const getPage = createTestTransport(scope, credential, send);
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
    202, 206, 302, 401,
  ])('treats HTTP %d as an attempted upstream failure without replay', async (status) => {
    const { send, getPage } = setup();
    send.mockResolvedValueOnce(Response.json(finalPage, { status }));
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'upstream',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    200, 503,
  ])('rejects HTTP %d delivered after an unexpected redirect', async (status) => {
    const { send, getPage } = setup();
    const response = Response.json(finalPage, { status });
    Object.defineProperty(response, 'redirected', { value: true });
    send.mockResolvedValueOnce(response);
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'upstream',
    });
  });

  it('does not let the same transport dispatch a second time after an HTTP failure', async () => {
    const { send, getPage } = setup();
    send.mockResolvedValueOnce(Response.json(finalPage, { status: 401 }));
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
    const { send, getPage } = setup();
    send.mockResolvedValueOnce(response());
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'malformed',
    });
  });

  it('reports a transport rejection without returning underlying error detail', async () => {
    const { send, getPage } = setup();
    send.mockRejectedValueOnce(new Error('synthetic provider secret'));
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'transport',
      retryDelaySeconds: 30,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not forward a page returned after cancellation', async () => {
    const { send, getPage } = setup();
    const controller = new AbortController();
    send.mockImplementationOnce(async () => {
      controller.abort();
      return Response.json(finalPage);
    });
    await expect(getPage(query, budget(controller.signal))).resolves.toEqual({
      kind: 'temporary-failure',
      phase: 'attempted',
      reason: 'deadline',
    });
  });

  it('treats an ambiguous response as defer, never absence, in the real page runner', async () => {
    const { send, getPage } = setup();
    const lookup = { shopId, sellerSku, bindingId: 'synthetic-run' };
    send.mockResolvedValueOnce(
      Response.json({ products: [], isLastPage: true })
    );
    await expect(
      runJumiaPreflightPage(
        {
          merchantId: 'synthetic-merchant',
          integrationId: 'synthetic-integration',
          authorizationId: 'synthetic-authorization',
          environment: 'staging',
          businessClientCode: 'NG-JUMIA',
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
        {
          reserve: async () => ({ consume: () => true }),
          preparePage: async (request, limit) => ({
            kind: 'prepared',
            request,
            send: (admit) => getPage(request, limit, admit),
          }),
        }
      )
    ).resolves.toEqual({ kind: 'defer' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('response resource limits', () => {
  const attempted = (reason: string) => ({
    kind: 'temporary-failure',
    phase: 'attempted',
    reason,
  });

  it('accepts a complete page at the decoded byte ceiling', async () => {
    const { send, getPage } = setup();
    const json = JSON.stringify(finalPage);
    const body = json.padEnd(oneMiB, ' ');
    send.mockResolvedValueOnce(new Response(body));
    await expect(getPage(query, budget())).resolves.toEqual({
      kind: 'success',
      body: finalPage,
    });
  });

  it.each([
    ['no Content-Length', undefined],
    [
      'gzip wire length',
      { 'content-length': '12', 'content-encoding': 'gzip' },
    ],
  ] as const)('cancels excess decoded chunks with %s', async (_caseName, headers) => {
    const { send, getPage } = setup();
    const json = JSON.stringify(finalPage);
    const queue = [
      encoder.encode(json.padEnd(oneMiB, ' ')),
      encoder.encode(' '),
    ];
    const cancel = vi.fn(() => new Promise<void>(() => undefined));
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const chunk = queue.shift();
          if (chunk) controller.enqueue(chunk);
          else controller.close();
        },
        cancel,
      },
      { highWaterMark: 0 }
    );
    send.mockResolvedValueOnce(new Response(body, { headers }));
    await expect(getPage(query, budget())).resolves.toEqual(
      attempted('malformed')
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it.each([
    'length',
    'status',
    'origin',
    'foreign error',
  ] as const)('cancels a rejected %s without reading the body', async (caseName) => {
    const { send, getPage } = setup();
    const cancel = vi.fn(() =>
      Promise.reject(new Error('synthetic cleanup failure'))
    );
    const pull = vi.fn(
      (controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(encoder.encode(JSON.stringify(finalPage)));
        controller.close();
      }
    );
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const response = new Response(body, {
      status: caseName === 'status' || caseName === 'foreign error' ? 503 : 200,
      headers: caseName === 'length' ? { 'content-length': '1048577' } : {},
    });
    if (caseName === 'origin' || caseName === 'foreign error')
      Object.defineProperty(response, 'url', {
        value: 'https://example.test/catalog/products',
      });
    send.mockResolvedValueOnce(response);
    await expect(getPage(query, budget())).resolves.toEqual(
      caseName === 'status'
        ? { ...attempted('retryable-upstream'), retryDelaySeconds: 30 }
        : attempted(caseName === 'length' ? 'malformed' : 'upstream')
    );
    expect(pull).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    'caller abort',
    'elapsed deadline',
  ])('cancels and unlocks a silent stream on %s', async (mode) => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    const { send, getPage } = setup();
    const caller = new AbortController();
    const cancel = vi.fn(() => new Promise<void>(() => undefined));
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
      },
      cancel,
    });
    send.mockResolvedValueOnce(new Response(body));
    const settled = vi.fn();
    const result = getPage(query, {
      signal: caller.signal,
      deadline: performance.now() + 25,
    }).then(settled);
    try {
      await vi.advanceTimersByTimeAsync(0);
      if (mode === 'caller abort') caller.abort();
      await vi.advanceTimersByTimeAsync(mode === 'elapsed deadline' ? 26 : 0);
      expect(settled).toHaveBeenCalledExactlyOnceWith(attempted('deadline'));
      expect(cancel).toHaveBeenCalledOnce();
      expect(body.locked).toBe(false);
    } finally {
      if (!cancel.mock.calls.length) stream.close();
      await result;
      vi.useRealTimers();
    }
  });

  it('rejects invalid UTF-8 rather than accepting replacement characters', async () => {
    const { send, getPage } = setup();
    const prefix = encoder.encode(
      '{"products":[],"nextToken":null,"isLastPage":true,"extra":"'
    );
    const suffix = encoder.encode('"}');
    const bytes = new Uint8Array([...prefix, 0xff, ...suffix]);
    send.mockResolvedValueOnce(new Response(bytes));
    await expect(getPage(query, budget())).resolves.toEqual(
      attempted('malformed')
    );
  });

  it('bounds JSON structure before schema validation can amplify errors', async () => {
    const { send, getPage } = setup();
    send.mockResolvedValueOnce(
      Response.json({
        ...finalPage,
        extra: Array.from({ length: 8193 }, () => null),
      })
    );
    await expect(getPage(query, budget())).resolves.toEqual(
      attempted('malformed')
    );
  });
});
