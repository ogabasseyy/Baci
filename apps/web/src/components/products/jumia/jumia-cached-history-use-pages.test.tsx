import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useJumiaCachedHistoryPages } from './jumia-cached-history-use-pages';

const scope = {
  merchantId: '10000000-0000-4000-8000-000000000001',
  batchId: '20000000-0000-4000-8000-000000000002',
};
afterEach(() => vi.unstubAllGlobals());

it('clears both saved streams on a denial from either selected stream', async () => {
  const fetcher = vi.fn(
    async (input: string) =>
      new Response(null, {
        status: input.includes('section=feeds') ? 403 : 500,
      })
  );
  vi.stubGlobal('fetch', fetcher);

  const { result } = renderHook(() => useJumiaCachedHistoryPages(scope));

  await waitFor(() => expect(result.current.pages).toBeNull());
  expect(fetcher).toHaveBeenCalledTimes(2);
});
