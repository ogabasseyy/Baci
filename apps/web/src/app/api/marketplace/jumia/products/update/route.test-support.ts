import { NextRequest } from 'next/server';
import { vi } from 'vitest';

const mockGetUser = vi.fn();
const mockMerchantSingle = vi.fn();
const mockMappingsOrder = vi.fn();
const mockMappingUpdate = vi.fn();
const mockMappingUpdateIn = vi.fn();
const mockRpc = vi.fn();
const mockStatusRpc = vi.fn();
const mockForIntegration = vi.fn();
const mockRequireMerchantFeatureAccess = vi.fn();
const mockPushStatusUpdates = vi.fn();
const mockPushPriceUpdates = vi.fn();
const mockBind = vi.fn();

const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: vi.fn((table: string) => {
    if (table === 'merchants') {
      return {
        select: () => ({
          eq: () => ({
            single: mockMerchantSingle,
          }),
        }),
      };
    }

    if (table === 'jumia_product_mappings') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  order: mockMappingsOrder,
                }),
              }),
            }),
          }),
        }),
        update: (...args: unknown[]) => ({
          eq: () => ({
            eq: () => mockMappingUpdate(...args),
          }),
          in: (...inArgs: unknown[]) => {
            mockMappingUpdateIn(...inArgs);
            // Shared terminal promise: the pre-push write awaits the first
            // .eq() directly while the post-push write continues through a
            // second .eq() to .select(). Memoizing keeps exactly one mock
            // call per update regardless of chain length.
            let result: Promise<unknown> | null = null;
            const run = () =>
              (result ??= Promise.resolve().then(() =>
                mockMappingUpdate(...args)
              ));
            return {
              eq: () =>
                Object.assign(run(), {
                  eq: () => ({ select: () => run() }),
                  is: () => ({ select: () => run() }),
                  or: () => ({ select: () => run() }),
                }),
            };
          },
        }),
      };
    }

    return {};
  }),
  rpc: (name: string, payload: unknown) =>
    name === 'apply_jumia_product_status_updates'
      ? mockStatusRpc(name, payload)
      : mockRpc(name, payload),
};

vi.mock('next/headers', () => ({ cookies: vi.fn().mockResolvedValue({}) }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(() => mockSupabase),
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn().mockResolvedValue({ valid: true }),
}));
vi.mock('@/lib/jumia/client', () => ({
  JumiaClient: {
    forIntegration: (...args: unknown[]) => mockForIntegration(...args),
  },
}));
vi.mock('@/lib/jumia/feeds', () => ({
  updatePrice: vi.fn(),
  updateStatus: vi.fn(),
}));
vi.mock('@/lib/jumia/bind-retained-jumia-web-client', () => ({
  bindRetainedJumiaWebClient: (...args: unknown[]) => mockBind(...args),
}));
vi.mock('./jumia-product-update-feeds', async () => {
  const actual = await vi.importActual<
    typeof import('./jumia-product-update-feeds')
  >('./jumia-product-update-feeds');
  return {
    ...actual,
    pushStatusUpdates: (...args: unknown[]) => mockPushStatusUpdates(...args),
    pushPriceUpdates: (...args: unknown[]) => mockPushPriceUpdates(...args),
  };
});
vi.mock('@/lib/jumia/jumia-marketplace-currency', () => ({
  loadJumiaMarketplaceCurrency: vi.fn(),
}));
vi.mock(import('@/lib/jumia/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  JumiaApiError: class extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
}));
vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
  },
}));
vi.mock('@/lib/merchant-feature-gates', () => ({
  requireMerchantFeatureAccess: (...args: unknown[]) =>
    mockRequireMerchantFeatureAccess(...args),
}));

const INTEGRATION_ID = '00000000-0000-4000-8000-000000000099';
const MERCHANT_ID = '00000000-0000-4000-8000-000000000001';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000002';

function makeRequest(body: Record<string, unknown>) {
  return new NextRequest(
    'http://localhost/api/marketplace/jumia/products/update',
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

const { POST } = await import('./route');
const { loadJumiaMarketplaceCurrency } = await import(
  '@/lib/jumia/jumia-marketplace-currency'
);
const { updatePrice, updateStatus } = await import('@/lib/jumia/feeds');

function reset() {
  vi.clearAllMocks();
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mockMerchantSingle.mockResolvedValue({
    data: { id: MERCHANT_ID },
    error: null,
  });
  mockRequireMerchantFeatureAccess.mockResolvedValue(null);
  mockForIntegration.mockResolvedValue({
    shopId: 'shop-1',
    marketplaceKey: 'NG',
  });
  mockMappingsOrder.mockResolvedValue({
    data: [
      {
        id: 'map-1',
        product_id: PRODUCT_ID,
        variant_id: null,
        jumia_sku: 'SKU-1',
        jumia_seller_sku: 'SKU-1',
        jumia_product_id: 'JUMIA-1',
        jumia_price: 1000,
        jumia_sale_price: null,
        jumia_sale_start: null,
        jumia_sale_end: null,
        is_active: true,
        sync_inventory: true,
        sync_price: false,
        sync_status: 'synced',
        last_synced_at: null,
        sync_error: null,
        created_at: '2026-08-13T10:00:00Z',
        updated_at: '2026-08-13T10:00:00Z',
        update_token: 'token-0',
      },
    ],
    error: null,
  });
  mockMappingUpdate.mockResolvedValue({ error: null });
  mockBind.mockReset().mockReturnValue(false);
  mockPushStatusUpdates.mockResolvedValue(undefined);
  mockPushPriceUpdates.mockResolvedValue(undefined);
  vi.mocked(updatePrice).mockReset();
  vi.mocked(updateStatus).mockReset();
  mockStatusRpc.mockReset().mockResolvedValue({
    data: '00000000-0000-4000-8000-000000000123',
    error: null,
  });
  mockRpc.mockResolvedValue({ error: null });
}

/**
 * Shared mock harness for the Jumia product-update route suite, kept in one
 * module so the split suite files stay under the 300-line limit without
 * duplicating the mock graph.
 */
export const updateRouteTestHarness = {
  ids: { INTEGRATION_ID, MERCHANT_ID, PRODUCT_ID },
  mocks: {
    getUser: mockGetUser,
    merchantSingle: mockMerchantSingle,
    mappingsOrder: mockMappingsOrder,
    mappingUpdate: mockMappingUpdate,
    mappingUpdateIn: mockMappingUpdateIn,
    rpc: mockRpc,
    statusRpc: mockStatusRpc,
    forIntegration: mockForIntegration,
    requireMerchantFeatureAccess: mockRequireMerchantFeatureAccess,
    pushStatusUpdates: mockPushStatusUpdates,
    pushPriceUpdates: mockPushPriceUpdates,
    bind: mockBind,
    updatePrice: vi.mocked(updatePrice),
    updateStatus: vi.mocked(updateStatus),
  },
  supabase: mockSupabase,
  makeRequest,
  post: POST,
  loadCurrency: loadJumiaMarketplaceCurrency,
  reset,
};
