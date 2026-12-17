import type { NextRequest } from 'next/server';
import { expect, it, type Mock } from 'vitest';

type Route = typeof import('./route')['GET'];

type ProtectedRoute = {
  GET: Route;
  params: () => Parameters<Route>[1];
  request: (query: string) => NextRequest;
};

type ProtectedFixture = {
  batchId: string;
  createdAt: string;
  feedId: string;
  feedRow: Readonly<Record<string, unknown>>;
  merchantId: string;
};

type ProtectedMocks = {
  mocks: { rpc: Mock };
  pageQuery: { limit: Mock };
};

export function registerProtectedCachedStreamTests(
  { GET, params, request }: ProtectedRoute,
  { batchId, createdAt, feedId, feedRow, merchantId }: ProtectedFixture,
  { mocks, pageQuery }: ProtectedMocks
) {
  it('returns the trusted batch-wide snapshot for the exact paged feed IDs', async () => {
    pageQuery.limit.mockResolvedValueOnce({ data: [feedRow], error: null });
    const saved = {
      batchId,
      observedAt: createdAt,
      attempted: 4,
      receipted: 1,
      unresolved: 3,
      disputed: 2,
      disputes: [feedId],
    };
    mocks.rpc.mockResolvedValueOnce({ data: saved, error: null });

    const response = await GET(
      request(`?merchantId=${merchantId}&section=feeds&history=protected`),
      params()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ protectedHistory: saved });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      'read_jumia_export_protected_history',
      { p_merchant_id: merchantId, p_batch_id: batchId, p_feed_ids: [feedId] }
    );
  });

  it('does not display older feed states as current when the protected snapshot fails', async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { code: '53300' } });
    const response = await GET(
      request(`?merchantId=${merchantId}&history=protected`),
      params()
    );

    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty('batch');
  });
}
