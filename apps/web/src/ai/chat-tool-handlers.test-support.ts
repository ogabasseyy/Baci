import { beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAgenticScopedSupabaseClient: vi.fn(),
  createPublicClient: vi.fn(),
  resolveAgenticChatTenant: vi.fn(),
  searchStorefrontProducts: vi.fn(),
}));

vi.mock('@/lib/agentic/scoped-supabase', () => ({
  createAgenticScopedSupabaseClient: mocks.createAgenticScopedSupabaseClient,
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createPublicClient,
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: mocks.resolveAgenticChatTenant,
}));

vi.mock('@/lib/storefront-search', () => ({
  searchStorefrontProducts: mocks.searchStorefrontProducts,
}));

import {
  createQueryMock as createQueryMockImpl,
  OGABASSEY_MERCHANT_ID as OGABASSEY_MERCHANT_IDImpl,
} from '../../tests/ai/chat-tool-handlers.test-support';
import {
  handleAddToCart as handleAddToCartImpl,
  handleCheckPaymentStatus as handleCheckPaymentStatusImpl,
  handleGetProductDetails as handleGetProductDetailsImpl,
  handleGetRecommendations as handleGetRecommendationsImpl,
  handleSearchProducts as handleSearchProductsImpl,
} from './chat-tool-handlers';
export const createQueryMock = createQueryMockImpl;
export const handleAddToCart = handleAddToCartImpl;
export const handleCheckPaymentStatus = handleCheckPaymentStatusImpl;
export const handleGetProductDetails = handleGetProductDetailsImpl;
export const handleGetRecommendations = handleGetRecommendationsImpl;
export const handleSearchProducts = handleSearchProductsImpl;
export const OGABASSEY_MERCHANT_ID = OGABASSEY_MERCHANT_IDImpl;

beforeEach(() => {
  mocks.resolveAgenticChatTenant.mockResolvedValue({
    agenticCheckoutEnabled: true,
    businessName: 'Ogabassey',
    currencyCode: 'NGN',
    merchantId: OGABASSEY_MERCHANT_ID,
    merchantSlug: 'ogabassey',
    priceNegotiationEnabled: true,
  });
  mocks.createPublicClient.mockImplementation(() => ({
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    ...mocks.createAgenticScopedSupabaseClient(),
  }));
  vi.clearAllMocks();
  mocks.searchStorefrontProducts.mockReset();
});

export { mocks };
