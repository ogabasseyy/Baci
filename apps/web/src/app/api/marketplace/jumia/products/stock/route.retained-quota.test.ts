import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JumiaRetainedTransportError } from '@/lib/jumia/jumia-retained-transport';

const mockForIntegration = vi.fn();
const mockUpdateStock = vi.fn();
const mockGetFeedStatus = vi.fn();
const mockBind = vi.fn();
const mockMappingsSelect = vi.fn();
const mockProductsIn = vi.fn();
const mockMappingUpdate = vi.fn();

const mappingQuery = {
  eq: () => mappingQuery,
  or: () => mappingQuery,
  order: () => ({ range: mockMappingsSelect }),
};
const mockSupabase = {
  auth: {
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'u1' } } }),
  },
  from: vi.fn((table: string) => {
    if (table === 'jumia_product_mappings')
      return { select: () => mappingQuery, update: mockMappingUpdate };
    if (table === 'products')
      return { select: () => ({ eq: () => ({ in: mockProductsIn }) }) };
    throw new Error(`Unexpected table: ${table}`);
  }),
};

vi.mock('next/headers', () => ({ cookies: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => mockSupabase),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn().mockResolvedValue({ valid: true }),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: vi.fn().mockResolvedValue({
    merchantId: '00000000-0000-4000-8000-000000000001',
  }),
  toUserAccess: vi.fn().mockReturnValue({ role: 'owner' }),
}));
vi.mock('@/lib/api-auth', () => ({
  hasPermission: vi.fn().mockReturnValue(true),
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: {
    forIntegration: (...args: unknown[]) => mockForIntegration(...args),
  },
  JumiaApiError: class extends Error {},
  jumiaErrorResponse: vi.fn(),
}));
vi.mock('@/lib/jumia/feeds', () => ({
  updateStock: (...args: unknown[]) => mockUpdateStock(...args),
  getFeedStatus: (...args: unknown[]) => mockGetFeedStatus(...args),
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: (...args: unknown[]) => mockBind(...args),
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: vi.fn().mockResolvedValue(null),
}));

const INT_ID = '00000000-0000-4000-8000-000000000099';

function makeRequest(integrationId: string): NextRequest {
  return new NextRequest(
    `http://localhost/api/marketplace/jumia/products/stock?integrationId=${integrationId}`,
    { method: 'POST' }
  );
}

const { POST } = await import('./route');

describe('POST /api/marketplace/jumia/products/stock with retained quota', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetFeedStatus.mockReset();
    mockUpdateStock.mockReset();
    mockBind.mockReset();
  });

  it.each([
    { name: 'feed reconciliation lookup', lastFeedId: 'feed-1', stockCalls: 0 },
    { name: 'stock submission', lastFeedId: null, stockCalls: 1 },
  ])('does not advance tracking when retained $name is denied', async ({
    lastFeedId,
    stockCalls,
  }) => {
    const incoming = makeRequest(INT_ID);
    const client = { shopId: 'shop-1', marketplaceKey: 'default' };
    mockForIntegration.mockResolvedValue(client);
    mockMappingsSelect.mockResolvedValue({
      data: [
        {
          id: 'mapping-1',
          product_id: 'product-1',
          variant_id: null,
          jumia_seller_sku: 'SKU-1',
          jumia_product_id: 'JUMIA-1',
          baci_stock_at_last_sync: 5,
          last_feed_id: lastFeedId,
        },
      ],
      error: null,
    });
    mockProductsIn.mockResolvedValue({
      data: [{ id: 'product-1', stock: 0, stock_quantity: 10 }],
      error: null,
    });
    mockUpdateStock.mockResolvedValue('feed-would-be-legacy');
    mockBind.mockImplementationOnce(() => {
      const denied = new JumiaRetainedTransportError({
        phase: 'not-sent',
        reason: 'admission',
      });
      (lastFeedId ? mockGetFeedStatus : mockUpdateStock).mockRejectedValueOnce(
        denied
      );
      return true;
    });

    const response = await POST(incoming);

    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('success');
    expect(mockBind).toHaveBeenCalledWith(
      client,
      'product-stock',
      incoming.signal
    );
    expect(mockGetFeedStatus).toHaveBeenCalledTimes(lastFeedId ? 1 : 0);
    expect(mockUpdateStock).toHaveBeenCalledTimes(stockCalls);
    expect(mockMappingUpdate).not.toHaveBeenCalled();
  });
});
