import type { NextRequest } from 'next/server';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';

type RouteModule = typeof import('./route');

interface TestContext {
  GET: RouteModule['GET'];
  accessContext: (id: string, canManage: boolean) => unknown;
  batchId: string;
  client: { from: Mock; rpc: Mock };
  merchantId: string;
  mocks: {
    authenticate: Mock;
    merchant: Mock;
    from: Mock;
    rpc: Mock;
    fetch: Mock;
  };
  params: (id?: string) => Parameters<RouteModule['GET']>[1];
  request: (input?: string) => NextRequest;
  user: { id: string };
}

export function registerCachedStreamTests({
  GET,
  accessContext,
  batchId,
  client,
  merchantId,
  mocks,
  params,
  request,
  user,
}: TestContext) {
  describe('export batch detail GET reads one cached stream', () => {
    const itemId = '40000000-0000-4000-8000-000000000004';
    const extraItemId = '40000000-0000-4000-8000-000000000003';
    const priorItemId = '40000000-0000-4000-8000-000000000005';
    const feedId = '50000000-0000-4000-8000-000000000005';
    const productId = '60000000-0000-4000-8000-000000000006';
    const integrationId = '70000000-0000-4000-8000-000000000007';
    const createdAt = '2026-12-02T21:00:00.123456+00:00';
    const batchRow = {
      id: batchId,
      status: 'submission_unknown',
      total_items: 12,
      cancelled_items: 3,
      business_client_code: 'test-ng',
      country_code: 'NG',
      integration_id: integrationId,
      created_at: createdAt,
      updated_at: createdAt,
    };
    const itemRow = {
      id: itemId,
      source_product_id: productId,
      source_variant_id: null,
      batch_feed_id: null,
      submission_status: 'cancelled',
      duplicate_check_status: 'not_found',
      created_at: createdAt,
    };
    const feedRow = {
      id: feedId,
      feed_id: null,
      status: 'submission_unknown',
      chunk_index: 0,
      created_at: createdAt,
    };
    const batchQuery = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() };
    const pageQuery = {
      select: vi.fn(),
      eq: vi.fn(),
      order: vi.fn(),
      or: vi.fn(),
      limit: vi.fn(),
    };

    beforeEach(() => {
      vi.resetAllMocks();
      vi.stubGlobal('fetch', mocks.fetch);
      mocks.authenticate.mockResolvedValue({
        user,
        supabase: client,
        error: null,
      });
      mocks.merchant.mockResolvedValue(accessContext(merchantId, true));
      mocks.from.mockImplementation((table: string) =>
        table === 'jumia_product_export_batches' ? batchQuery : pageQuery
      );
      batchQuery.select.mockReturnValue(batchQuery);
      batchQuery.eq.mockReturnValue(batchQuery);
      batchQuery.maybeSingle.mockResolvedValue({ data: batchRow, error: null });
      pageQuery.select.mockReturnValue(pageQuery);
      pageQuery.eq.mockReturnValue(pageQuery);
      pageQuery.order.mockReturnValue(pageQuery);
      pageQuery.or.mockReturnValue(pageQuery);
      pageQuery.limit.mockResolvedValue({ data: [itemRow], error: null });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      expect(mocks.fetch).not.toHaveBeenCalled();
    });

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

    it('reads the merchant batch and default item stream with only safe columns', async () => {
      const response = await GET(request(), params());
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(mocks.from.mock.calls).toEqual([
        ['jumia_product_export_batches'],
        ['jumia_product_export_batch_items'],
      ]);
      expect(batchQuery.select).toHaveBeenCalledExactlyOnceWith(
        'id, status, total_items, cancelled_items, business_client_code, country_code, integration_id, created_at, updated_at'
      );
      expect(batchQuery.eq.mock.calls).toEqual([
        ['merchant_id', merchantId],
        ['id', batchId],
      ]);
      expect(batchQuery.maybeSingle).toHaveBeenCalledOnce();
      expect(pageQuery.select).toHaveBeenCalledExactlyOnceWith(
        'id, source_product_id, source_variant_id, batch_feed_id, submission_status, duplicate_check_status, created_at'
      );
      expect(pageQuery.eq.mock.calls).toEqual([
        ['merchant_id', merchantId],
        ['batch_id', batchId],
      ]);
      expect(pageQuery.order.mock.calls).toEqual([
        ['created_at', { ascending: false }],
        ['id', { ascending: false }],
      ]);
      expect(pageQuery.limit).toHaveBeenCalledExactlyOnceWith(26);
      expect(await response.json()).toEqual({
        batch: {
          id: batchId,
          status: 'submission_unknown',
          totalItems: 12,
          cancelledItems: 3,
          businessClientCode: 'test-ng',
          countryCode: 'NG',
          integrationId,
          createdAt,
          updatedAt: createdAt,
        },
        section: 'items',
        items: [
          {
            id: itemId,
            sourceProductId: productId,
            sourceVariantId: null,
            batchFeedId: null,
            submissionStatus: 'cancelled',
            duplicateCheckStatus: 'not_found',
            createdAt,
          },
        ],
        feeds: [],
        nextCursor: null,
      });
    });

    it('queries only feeds when requested and preserves an unknown feed with no receipt', async () => {
      pageQuery.limit.mockResolvedValueOnce({ data: [feedRow], error: null });
      const response = await GET(
        request(`?merchantId=${merchantId}&section=feeds`),
        params()
      );
      expect(response.status).toBe(200);
      expect(mocks.from.mock.calls).toEqual([
        ['jumia_product_export_batches'],
        ['jumia_product_export_batch_feeds'],
      ]);
      expect(pageQuery.select).toHaveBeenCalledExactlyOnceWith(
        'id, feed_id, status, chunk_index, created_at'
      );
      expect(pageQuery.eq.mock.calls).toEqual([
        ['merchant_id', merchantId],
        ['batch_id', batchId],
      ]);
      expect(await response.json()).toMatchObject({
        section: 'feeds',
        items: [],
        feeds: [
          {
            id: feedId,
            feedId: null,
            status: 'submission_unknown',
            chunkIndex: 0,
            createdAt,
          },
        ],
        nextCursor: null,
      });
    });

    it('keeps aggregate totals on an empty terminal page', async () => {
      pageQuery.limit.mockResolvedValueOnce({ data: [], error: null });
      const response = await GET(request(), params());
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        batch: { totalItems: 12, cancelledItems: 3 },
        items: [],
        feeds: [],
        nextCursor: null,
      });
    });

    it('applies the descending item keyset and continues from the last included item', async () => {
      const incomingCursor = Buffer.from(
        JSON.stringify([1, 'item', merchantId, batchId, createdAt, priorItemId])
      ).toString('base64url');
      pageQuery.limit.mockResolvedValueOnce({
        data: [itemRow, { ...itemRow, id: extraItemId }],
        error: null,
      });
      const response = await GET(
        request(`?merchantId=${merchantId}&limit=1&cursor=${incomingCursor}`),
        params()
      );
      expect(response.status).toBe(200);
      expect(pageQuery.or).toHaveBeenCalledExactlyOnceWith(
        `created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt."${priorItemId}")`
      );
      expect(pageQuery.limit).toHaveBeenCalledExactlyOnceWith(2);
      const body = await response.json();
      expect(body).toMatchObject({
        batch: { totalItems: 12 },
        items: [{ id: itemId }],
        feeds: [],
      });
      expect(
        JSON.parse(Buffer.from(body.nextCursor, 'base64url').toString('utf8'))
      ).toEqual([1, 'item', merchantId, batchId, createdAt, itemId]);
    });

    it('returns not found without reading a child stream when no scoped batch is visible', async () => {
      batchQuery.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
      const response = await GET(request(), params());
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(mocks.from).toHaveBeenCalledExactlyOnceWith(
        'jumia_product_export_batches'
      );
    });

    it.each([
      { data: null, error: { message: 'private SQL message' } },
      { data: { ...batchRow, total_items: '12' }, error: null },
      { data: { ...batchRow, id: productId }, error: null },
    ])('fails closed without reading a child stream for a bad batch reply', async (reply) => {
      batchQuery.maybeSingle.mockResolvedValueOnce(reply);
      const response = await GET(request(), params());
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: 'Unable to load Jumia export batch',
      });
      expect(mocks.from).toHaveBeenCalledExactlyOnceWith(
        'jumia_product_export_batches'
      );
    });

    it.each([
      { data: null, error: { message: 'private SQL message' } },
      { data: null, error: null },
      { data: [{ ...itemRow, batch_feed_id: 'not-a-uuid' }], error: null },
      { data: Array.from({ length: 27 }, () => itemRow), error: null },
    ])('fails closed for a bad child stream reply without disclosing SQL details', async (reply) => {
      pageQuery.limit.mockResolvedValueOnce(reply);
      const response = await GET(request(), params());
      expect(response.status).toBe(500);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).toEqual({
        error: 'Unable to load Jumia export batch',
      });
    });
  });
}
