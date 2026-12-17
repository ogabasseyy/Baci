import { afterEach, expect, it, vi } from 'vitest';
import { readJumiaCachedHistoryPage } from './jumia-cached-history-read';

const merchantId = '10000000-0000-4000-8000-000000000001';
const batchId = '20000000-0000-4000-8000-000000000002';
const request = {
  merchantId,
  batchId,
  section: 'feeds',
  cursor: null,
} as const;

afterEach(() => vi.unstubAllGlobals());

it('queries only protected, no-store saved history for the selected batch', async () => {
  const fetcher = vi.fn(async () => Response.json({ section: 'feeds' }));
  vi.stubGlobal('fetch', fetcher);
  const signal = new AbortController().signal;

  expect(await readJumiaCachedHistoryPage(request, signal)).toEqual({
    kind: 'response',
    body: { section: 'feeds' },
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    `/api/marketplace/jumia/products/export-batches/${batchId}?merchantId=${merchantId}&section=feeds&limit=50&history=protected`,
    {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal,
    }
  );
});

it.each([
  [403, 'scope-unavailable'],
  [500, 'failed'],
] as const)('handles HTTP %d without reflecting response text', async (status, kind) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('private body', { status }))
  );
  expect(
    await readJumiaCachedHistoryPage(request, new AbortController().signal)
  ).toEqual({ kind });
});
