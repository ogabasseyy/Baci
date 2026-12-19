import { afterEach, beforeEach, expect, vi } from 'vitest';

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
  handleGetProductDetails as handleGetProductDetailsImpl,
  handleGetRecommendations as handleGetRecommendationsImpl,
  handleSearchProducts as handleSearchProductsImpl,
} from './chat-catalog-handlers';
export const createQueryMock = createQueryMockImpl;
export const handleGetProductDetails = handleGetProductDetailsImpl;
export const handleGetRecommendations = handleGetRecommendationsImpl;
export const handleSearchProducts = handleSearchProductsImpl;
export const OGABASSEY_MERCHANT_ID = OGABASSEY_MERCHANT_IDImpl;

export { mocks };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveAgenticChatTenant.mockResolvedValue({
    agenticCheckoutEnabled: true,
    businessName: 'Ogabassey',
    currencyCode: 'NGN',
    merchantId: OGABASSEY_MERCHANT_ID,
    merchantSlug: 'ogabassey',
    priceNegotiationEnabled: true,
  });
});

afterEach(() => {
  expect(mocks.createAgenticScopedSupabaseClient).not.toHaveBeenCalled();
});
