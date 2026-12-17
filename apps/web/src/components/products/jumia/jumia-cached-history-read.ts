import type { JumiaCachedHistoryPageRequest } from './jumia-cached-history-page-state';

/** Read the authenticated, cached R2 detail. No provider calls or mutation. */
export async function readJumiaCachedHistoryPage(
  { merchantId, batchId, section, cursor }: JumiaCachedHistoryPageRequest,
  signal: AbortSignal
) {
  const query = new URLSearchParams({
    merchantId,
    section,
    limit: '50',
    history: 'protected',
  });
  if (cursor !== null) query.set('cursor', cursor);

  try {
    const response = await fetch(
      `/api/marketplace/jumia/products/export-batches/${encodeURIComponent(batchId)}?${query}`,
      {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        signal,
      }
    );
    // The route does not echo merchantId. Its authorization and the request
    // lifecycle are the boundaries, including when access is lost mid-view.
    if ([401, 403, 404].includes(response.status)) {
      return { kind: 'scope-unavailable' } as const;
    }
    if (response.ok) {
      const body: unknown = await response.json();
      return { kind: 'response', body } as const;
    }
  } catch {
    // Do not surface network details or raw response bodies.
  }
  return { kind: 'failed' } as const;
}
