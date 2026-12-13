import { describe, expect, it, vi } from 'vitest';

const { getClientCsrfToken } = vi.hoisted(() => ({
  getClientCsrfToken: vi.fn<() => string | null>(() => 'csrf-token'),
}));

vi.mock('@/lib/csrf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csrf')>()),
  getClientCsrfToken,
}));

import { postChatwootBridgeJson } from './chatwoot-bridge-request';

function response(body: unknown, ok = true, status = ok ? 200 : 400) {
  return { ok, status, json: async () => body };
}

describe('postChatwootBridgeJson', () => {
  it('initializes a missing CSRF token and retries when a fresh session gets 403', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ error: 'CSRF' }, false, 403))
      .mockResolvedValueOnce(response({}))
      .mockResolvedValueOnce(response({ requestId: 'request-1' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      postChatwootBridgeJson('/api/storefront/chatwoot/context/challenge', {}, 'store-a')
    ).resolves.toEqual({ requestId: 'request-1' });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/storefront/chatwoot/context/challenge?merchantSlug=store-a',
      '/api/csrf',
      '/api/storefront/chatwoot/context/challenge?merchantSlug=store-a',
    ]);
    const credential =
      fetchMock.mock.calls[0]?.[1].headers['x-baci-client-credential'];
    expect(credential).toMatch(/^[a-f0-9-]{36}$/i);
    const csrfHeaders = new Headers(fetchMock.mock.calls[1]?.[1].headers);
    expect(csrfHeaders.get('x-baci-client-credential')).toBe(credential);
    expect(fetchMock.mock.calls[2]?.[1].headers).toEqual({
      'x-baci-client-credential': credential,
      'Content-Type': 'application/json',
      'x-csrf-token': 'csrf-token',
    });
  });

  it('adds the path-store merchant hint and same-origin request safeguards', async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        response({ requestId: 'request-1' })
    );
    vi.stubGlobal('fetch', fetchMock);

    await postChatwootBridgeJson(
      '/api/storefront/chatwoot/context/challenge',
      { requestId: 'request-1' },
      'store-a'
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/storefront/chatwoot/context/challenge?merchantSlug=store-a',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      })
    );
  });

  it('preserves non-OK JSON only when a caller explicitly opts in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(response({ accepted: false, code: 'refresh_required' }, false))
        .mockResolvedValueOnce(response({ accepted: false, code: 'refresh_required' }, false))
        .mockResolvedValueOnce({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('not JSON');
          },
        })
    );

    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a')
    ).resolves.toBeNull();
    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a', undefined, {
        allowNonOkResponse: true,
      })
    ).resolves.toEqual({
      accepted: false,
      code: 'refresh_required',
      httpStatus: 400,
    });
    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a', undefined, {
        allowNonOkResponse: true,
      })
    ).resolves.toEqual({ httpStatus: 502 });
  });

  it('keeps the HTTP status of a JSON gateway failure when opted in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ error: 'Bad Gateway' }, false, 502))
    );

    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a', undefined, {
        allowNonOkResponse: true,
      })
    ).resolves.toEqual({ error: 'Bad Gateway', httpStatus: 502 });
  });

  it('does not add a status to successful responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ ok: 1 })));

    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a')
    ).resolves.toEqual({ ok: 1 });
  });

  it('returns null when the request transport fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));

    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a')
    ).resolves.toBeNull();
  });

  it('does not trust an HTTP status supplied inside a successful JSON body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ accepted: true, httpStatus: 503 }))
    );

    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a', undefined, {
        allowNonOkResponse: true,
      })
    ).resolves.toEqual({ accepted: true });
  });

  it('uses the transport status instead of a status supplied inside an error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ accepted: false, httpStatus: 200 }, false, 503))
    );

    await expect(
      postChatwootBridgeJson('/cart', {}, 'store-a', undefined, {
        allowNonOkResponse: true,
      })
    ).resolves.toEqual({ accepted: false, httpStatus: 503 });
  });

  it('passes the cart-session fence signal to fetch', async () => {
    const fetchMock = vi.fn(async () => response({ accepted: true }));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await postChatwootBridgeJson('/cart', {}, 'store-a', controller.signal);

    expect(fetchMock).toHaveBeenCalledWith(
      '/cart?merchantSlug=store-a',
      expect.objectContaining({ signal: controller.signal })
    );
  });
});
