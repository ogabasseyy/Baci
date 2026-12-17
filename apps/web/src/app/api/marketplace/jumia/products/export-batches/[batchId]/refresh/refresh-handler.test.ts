import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { binding } from '@/lib/jumia/jumia-history-catalog-reader.test-fixtures';
import type { JumiaHistoryPageReadRequest } from '@/lib/jumia/jumia-history-observation';
import {
  expected,
  listing,
  page,
  result,
} from '@/lib/jumia/jumia-history-observation.test-fixtures';

const { merchantId } = binding();
const batchId = '20000000-0000-4000-8000-000000000002';
const refreshId = '30000000-0000-4000-8000-000000000003';
const itemId = '40000000-0000-4000-8000-000000000004';
const leaseId = '50000000-0000-4000-8000-000000000005';
const cursor = '60000000-0000-4000-8000-000000000006';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), merchant: vi.fn() }));
vi.mock('@/lib/api-auth', async (original) => ({
  ...(await original<typeof import('@/lib/api-auth')>()),
  authenticateApiRequest: mocks.auth,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: () => ({ valid: true }) }));
vi.mock('@/lib/get-merchant-for-api-request', async (original) => ({
  ...(await original<typeof import('@/lib/get-merchant-for-api-request')>()),
  getMerchantForApiRequest: mocks.merchant,
}));

import { createJumiaHistoryRefreshPost } from './refresh-handler';

function request(mode: string, next: string | null = null) {
  return new NextRequest('http://localhost/refresh', {
    method: 'POST',
    body: JSON.stringify({ mode, merchantId, refreshId, cursor: next }),
  });
}
const route = { params: Promise.resolve({ batchId }) };

beforeEach(() => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: () => ({ data: { id: batchId } }),
  };
  mocks.auth.mockResolvedValue({
    user: { id: 'viewer' },
    supabase: { from: () => query },
  });
  mocks.merchant.mockResolvedValue({
    merchantId,
    staffAccess: { isOwner: true },
  });
});

it('uses the authorized scoped port and refuses a stale cursor before another provider GET', async () => {
  const read = vi.fn(({ admitGet }: JumiaHistoryPageReadRequest) =>
    Promise.resolve(result(page([listing()]), admitGet()))
  );
  let saved: string | false | null = null;
  const commit = vi.fn(async (): Promise<string | false> => {
    saved = saved === null ? cursor : false;
    return saved;
  });
  const factory = vi.fn(() => ({
    claim: async (scope: {
      merchantId: string;
      batchId: string;
      refreshId: string;
      cursor: string | null;
    }) =>
      scope.cursor === saved
        ? {
            scope,
            itemId,
            leaseId,
            authority: { ...binding(), scope: expected },
            knownCreatedProduct: true,
            total: 2,
            checked: scope.cursor === null ? 0 : 1,
            failed: 0,
            progress: null,
          }
        : null,
    makeReadPage: () => read,
    commit,
  }));
  const run = createJumiaHistoryRefreshPost({ observation: factory });

  const response = await run(request('observe'), route);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    batchId,
    refreshId,
    checked: 1,
    nextCursor: cursor,
    fresh: { itemId, live: true },
  });
  expect(factory).toHaveBeenCalledWith({
    actorId: 'viewer',
    merchantId,
    batchId,
    refreshId,
    cursor: null,
  });
  expect((await run(request('observe', leaseId), route)).status).toBe(409);
  expect(read).toHaveBeenCalledOnce();
  const continuation = await createJumiaHistoryRefreshPost({
    observation: factory,
  })(request('observe', cursor), route);
  expect(continuation.status).toBe(200);
  expect(await continuation.json()).toMatchObject({
    checked: 2,
    complete: true,
    nextCursor: null,
  });
  expect((await run(request('observe', cursor), route)).status).toBe(409);
  expect(read).toHaveBeenCalledTimes(2);
});

it('acknowledges one finite protected request without calling the display observation port', async () => {
  const observation = vi.fn();
  const enqueue = vi.fn(async () => ({
    batchId,
    refreshId,
    status: 'requested',
  }));
  const run = createJumiaHistoryRefreshPost({
    observation,
    requestFiniteReconciliation: enqueue,
  });

  const response = await run(request('reconcile'), route);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({
    batchId,
    refreshId,
    status: 'requested',
  });
  expect(enqueue).toHaveBeenCalledExactlyOnceWith(
    { actorId: 'viewer', merchantId, batchId, refreshId, maxProviderGets: 8 },
    expect.any(AbortSignal)
  );
  expect(observation).not.toHaveBeenCalled();
});
