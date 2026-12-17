import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { createJumiaHistoryPassStore } from '@/lib/jumia/jumia-history-pass-store';
import { observationInfrastructure } from '@/lib/jumia/jumia-history-pass-store.test-fixtures';
import { runJumiaHistoryRefreshStep } from '@/lib/jumia/jumia-history-refresh-step';
import { createJumiaBatchDetailGet } from './batch-detail-handler';

type ApiAuthModule = typeof import('@/lib/api-auth');
type MerchantModule = typeof import('@/lib/get-merchant-for-api-request');
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  merchant: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/api-auth', async (original) => ({
  ...(await original<ApiAuthModule>()),
  authenticateApiRequest: mocks.auth,
}));
vi.mock('@/lib/get-merchant-for-api-request', async (original) => ({
  ...(await original<MerchantModule>()),
  getMerchantForApiRequest: mocks.merchant,
}));

const fixture = observationInfrastructure();
const member = fixture.members[0];
const actorId = 'viewer';
const merchantId = member.authority.merchantId;
const batchId = '10000000-0000-4000-8000-000000000001';
const refreshId = '20000000-0000-4000-8000-000000000002';
const time = '2026-12-17T10:00:00Z';
const context = { params: Promise.resolve({ batchId }) };
const request = () =>
  new NextRequest(
    `http://localhost/detail?merchantId=${merchantId}&history=protected`
  );

beforeEach(() => {
  vi.clearAllMocks();
  const items = {
    select: () => items,
    eq: () => items,
    order: () => items,
    limit: () => ({
      data: [
        {
          id: member.itemId,
          source_product_id: member.authority.scope.productId,
          source_variant_id: member.authority.scope.variationId,
          batch_feed_id: null,
          submission_status: 'queued',
          duplicate_check_status: 'not_found',
          created_at: time,
        },
      ],
    }),
  };
  const batch = {
    select: () => batch,
    eq: () => batch,
    maybeSingle: () => ({
      data: {
        id: batchId,
        status: 'preflight',
        total_items: 2,
        cancelled_items: 0,
        business_client_code: member.authority.scope.businessClientCode,
        country_code: member.authority.scope.countryCode,
        integration_id: member.authority.integrationId,
        created_at: time,
        updated_at: time,
      },
    }),
  };
  mocks.auth.mockResolvedValue({
    user: { id: actorId },
    supabase: { from: mocks.from, rpc: mocks.rpc },
  });
  mocks.merchant.mockResolvedValue({
    merchantId,
    staffAccess: { isOwner: true },
  });
  mocks.from.mockImplementation((table) =>
    table === 'jumia_product_export_batches' ? batch : items
  );
  mocks.rpc.mockResolvedValue({
    data: {
      batchId,
      observedAt: time,
      attempted: 0,
      receipted: 0,
      unresolved: 0,
      disputed: 0,
      disputes: [],
    },
  });
});

it('reopens the exact authorized item page and projects only the stored timestamp, with no provider GET', async () => {
  const scope = { merchantId, batchId, refreshId, cursor: null };
  const saved = createJumiaHistoryPassStore(fixture);
  const fresh = await runJumiaHistoryRefreshStep(
    scope,
    saved({ ...scope, actorId }),
    new AbortController().signal
  );
  expect(fresh?.fresh?.itemId).toBe(member.itemId);
  const reopened = createJumiaHistoryPassStore(fixture);
  const load: Parameters<typeof createJumiaBatchDetailGet>[0] = (
    scope,
    itemIds,
    signal
  ) => reopened.readSaved({ ...scope, refreshId }, itemIds, signal);
  const loader = vi.fn(load);
  const response = await createJumiaBatchDetailGet(loader)(request(), context);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    savedObservations: [
      {
        itemId: member.itemId,
        checkedAt: fresh?.fresh?.checkedAt,
        listing: fresh?.fresh?.listing,
      },
    ],
  });
  expect(loader).toHaveBeenCalledExactlyOnceWith(
    { actorId, merchantId, batchId },
    [member.itemId],
    expect.any(AbortSignal)
  );
  expect(fixture.send).toHaveBeenCalledOnce();
});

it('does not expose observations returned for another item or ask a loader before authorization', async () => {
  const loader = vi.fn(async () => [
    {
      itemId: fixture.members[1].itemId,
      checkedAt: time,
      listing: {
        product: 'found',
        clientListing: 'active',
        visibility: 'visible',
        qc: 'approved',
      },
    },
  ]);
  const get = createJumiaBatchDetailGet(loader);
  mocks.merchant.mockResolvedValueOnce(null);
  expect((await get(request(), context)).status).toBe(404);
  expect(loader).not.toHaveBeenCalled();
  expect((await get(request(), context)).status).toBe(500);
});
