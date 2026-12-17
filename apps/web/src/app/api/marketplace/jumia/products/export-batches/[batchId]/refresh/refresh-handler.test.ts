import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { binding } from '@/lib/jumia/jumia-history-catalog-reader.test-fixtures';
import { createJumiaHistoryPassStore } from '@/lib/jumia/jumia-history-pass-store';
import { observationInfrastructure } from '@/lib/jumia/jumia-history-pass-store.test-fixtures';
import { createJumiaHistoryReconciliationRequest } from '@/lib/jumia/jumia-history-reconciliation-request';
import { reconciliationInfrastructure } from '@/lib/jumia/jumia-history-reconciliation-request.test-fixtures';

type ApiAuthModule = typeof import('@/lib/api-auth');
type MerchantLookupModule = typeof import('@/lib/get-merchant-for-api-request');

const { merchantId } = binding();
const batchId = '20000000-0000-4000-8000-000000000002';
const refreshId = '30000000-0000-4000-8000-000000000003';
const forgedCursor = '50000000-0000-4000-8000-000000000005';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), merchant: vi.fn() }));
vi.mock('@/lib/api-auth', async (original) => ({
  ...(await original<ApiAuthModule>()),
  authenticateApiRequest: mocks.auth,
}));
vi.mock('@/lib/csrf', () => ({ checkCsrfProtection: () => ({ valid: true }) }));
vi.mock('@/lib/get-merchant-for-api-request', async (original) => ({
  ...(await original<MerchantLookupModule>()),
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
  const infra = observationInfrastructure();
  const run = createJumiaHistoryRefreshPost({
    observation: createJumiaHistoryPassStore(infra),
  });

  const response = await run(request('observe'), route);
  expect(response.status).toBe(200);
  const first = await response.json();
  expect(first).toMatchObject({
    batchId,
    refreshId,
    checked: 1,
    nextCursor: expect.any(String),
    fresh: { itemId: infra.members[0].itemId, live: true },
  });
  expect(infra.membership).toHaveBeenCalledWith(
    {
      actorId: 'viewer',
      merchantId,
      batchId,
      refreshId,
      cursor: null,
    },
    expect.any(AbortSignal)
  );
  expect((await run(request('observe', forgedCursor), route)).status).toBe(409);
  expect(infra.send).toHaveBeenCalledOnce();
  const continuation = await createJumiaHistoryRefreshPost({
    observation: createJumiaHistoryPassStore(infra),
  })(request('observe', first.nextCursor), route);
  expect(continuation.status).toBe(200);
  expect(await continuation.json()).toMatchObject({
    checked: 2,
    complete: true,
    nextCursor: null,
    fresh: { itemId: infra.members[1].itemId, live: true },
  });
  expect((await run(request('observe', first.nextCursor), route)).status).toBe(
    409
  );
  expect(infra.send).toHaveBeenCalledTimes(2);
});

it('acknowledges one finite protected request without calling the display observation port', async () => {
  const observation = vi.fn();
  const infra = reconciliationInfrastructure(merchantId, batchId);
  const reconciliation = createJumiaHistoryReconciliationRequest(infra);
  const run = createJumiaHistoryRefreshPost({
    observation,
    requestFiniteReconciliation: reconciliation.request,
  });

  const response = await run(request('reconcile'), route);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({
    batchId,
    refreshId,
    status: 'requested',
  });
  expect([...infra.rows.values()]).toMatchObject([
    {
      intent: {
        actorId: 'viewer',
        merchantId,
        batchId,
        refreshId,
        maxProviderGets: 8,
      },
      remaining: 8,
      target: infra.target,
    },
  ]);
  expect(observation).not.toHaveBeenCalled();
});
