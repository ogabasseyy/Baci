// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestJumiaHistoryCancellation } from './jumia-history-cancellation-request';

const scope = {
  merchantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  batchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
};
const wire = { batchId: scope.batchId, status: 'cancelled', cancelledItems: 5 };
const url = `/api/marketplace/jumia/products/export-batches/${scope.batchId}`;
const fetcher = vi.fn<typeof fetch>();

describe('Jumia R2 cancellation requests', () => {
  beforeEach(() => {
    fetcher.mockReset();
    vi.stubGlobal('fetch', fetcher);
    // biome-ignore lint/suspicious/noDocumentCookie: Synthetic CSRF cookie for the genuine API client.
    document.cookie = 'csrf-token=synthetic-token; path=/';
  });

  afterEach(() => {
    // biome-ignore lint/suspicious/noDocumentCookie: Remove the synthetic cookie between tests.
    document.cookie = 'csrf-token=; Max-Age=0; path=/';
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ['whole', 'cancel'],
    ['unsent', 'cancel-unsent'],
  ] as const)('sends one scoped %s POST with the real CSRF client', async (mode, path) => {
    fetcher.mockResolvedValueOnce(Response.json(wire));

    const outcome = await requestJumiaHistoryCancellation(
      {
        merchantId: scope.merchantId.toUpperCase(),
        batchId: scope.batchId.toUpperCase(),
      },
      mode
    );

    expect(outcome).toEqual({ kind: 'success', result: wire });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      `${url}/${path}`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ merchantId: scope.merchantId }),
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
      })
    );
    const headers = new Headers(fetcher.mock.calls[0]?.[1]?.headers);
    expect(headers.get('x-csrf-token')).toBe('synthetic-token');
    expect(headers.get('content-type')).toBe('application/json');
  });

  it.each([
    'merchantId',
    'batchId',
  ] as const)('does not send an invalid %s', async (field) => {
    await expect(
      requestJumiaHistoryCancellation(
        { ...scope, [field]: 'not/a/uuid' },
        'whole'
      )
    ).resolves.toEqual({ kind: 'rejected' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not replay a rejected POST even when the CSRF client refreshes its token', async () => {
    fetcher
      .mockResolvedValueOnce(
        Response.json({ error: 'CSRF validation failed' }, { status: 403 })
      )
      .mockResolvedValueOnce(Response.json({ success: true }));

    await expect(
      requestJumiaHistoryCancellation(scope, 'whole')
    ).resolves.toEqual({ kind: 'rejected' });
    expect(
      fetcher.mock.calls.map(([target, options]) => [target, options?.method])
    ).toEqual([
      [`${url}/cancel`, 'POST'],
      ['/api/csrf', undefined],
    ]);
  });

  it('offers a different operation only on the exact R2 whole-batch conflict', async () => {
    const response = () =>
      Response.json(
        { error: 'Batch has attempted feed work; use cancel-unsent' },
        { status: 409 }
      );
    fetcher.mockResolvedValueOnce(response()).mockResolvedValueOnce(response());

    await expect(
      requestJumiaHistoryCancellation(scope, 'whole')
    ).resolves.toEqual({ kind: 'conflict' });
    expect(fetcher).toHaveBeenCalledOnce();
    await expect(
      requestJumiaHistoryCancellation(scope, 'unsent')
    ).resolves.toEqual({ kind: 'uncertain' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'another batch',
      () => Response.json({ ...wire, batchId: scope.merchantId }),
    ],
    ['invalid count', () => Response.json({ ...wire, cancelledItems: -1 })],
    ['unknown status', () => Response.json({ ...wire, status: 'approved' })],
    [
      'non-cancelled whole-batch outcome',
      () => Response.json({ ...wire, status: 'partial' }),
    ],
    ['non-committal status', () => Response.json(wire, { status: 202 })],
    ['invalid JSON', () => new Response('<html>not JSON</html>')],
    ['server failure', () => new Response(null, { status: 500 })],
    [
      'non-R2 conflict',
      () => Response.json({ error: 'other' }, { status: 409 }),
    ],
  ] as const)('does not verify or repeat a POST with %s', async (_label, response) => {
    fetcher.mockResolvedValueOnce(response());

    await expect(
      requestJumiaHistoryCancellation(scope, 'whole')
    ).resolves.toEqual({ kind: 'uncertain' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('holds an unanswered POST as uncertain at the deadline without replaying it', async () => {
    vi.useFakeTimers();
    fetcher.mockImplementationOnce(() => new Promise(() => {}));

    const outcome = requestJumiaHistoryCancellation(scope, 'unsent');
    await vi.advanceTimersByTimeAsync(30_000);

    await expect(outcome).resolves.toEqual({ kind: 'uncertain' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });
});
