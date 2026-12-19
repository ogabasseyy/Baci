import { NextRequest } from 'next/server';
import { beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  createPublicClient: vi.fn(),
  getCachedSantaProductList: vi.fn(),
  getEffectiveStock: vi.fn(),
  loadSantaProductTerms: vi.fn(),
  resolveAgenticChatTenant: vi.fn(),
}));
vi.mock('@/lib/agentic/scoped-supabase', () => ({
  createAgenticScopedSupabaseClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock('@/ai/chat-santa-offers', () => ({
  loadSantaProductTerms: mocks.loadSantaProductTerms,
}));
vi.mock('@/ai/santa-data', () => ({
  getCachedSantaProductList: mocks.getCachedSantaProductList,
}));
vi.mock('@/lib/agentic/agentic-chat-tenant', () => ({
  resolveAgenticChatTenant: mocks.resolveAgenticChatTenant,
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/product-stock', () => ({
  getEffectiveStock: mocks.getEffectiveStock,
}));
vi.mock('@/lib/sanitize-core', () => ({
  sanitizeForLog: (value: string) => value,
}));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: mocks.createPublicClient,
}));

import { GET as GETImpl, POST as POSTImpl } from './route';
export const GET = GETImpl;
export const POST = POSTImpl;

const tenant = {
  agenticCheckoutEnabled: true,
  businessName: 'Demo Store',
  currencyCode: 'NGN',
  merchantId: 'merchant-1',
  merchantSlug: 'demo-store',
  priceNegotiationEnabled: true,
};
const exactProductId = '19eac224-80a3-449f-a2a3-f37571d2463d';
const grant = {
  santaOfferId: 'a87f3602-64f2-4840-8977-b0ca004c21b5',
  catalogPrice: 100000,
  grantedPrice: 99000,
};
const exactProduct = {
  id: exactProductId,
  has_variants: false,
  manage_stock: true,
  merchant_id: tenant.merchantId,
  minimum_order_quantity: 1,
  name: 'Phone Full Catalog Name',
  price: 100_000,
  slug: 'exact-phone',
  status: 'active',
};
const exactTerms = {
  productId: exactProductId,
  slug: exactProduct.slug,
  name: exactProduct.name,
  catalogPrice: exactProduct.price,
  maxDiscountPercentage: 1.5,
};

function request(url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers:
      body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
function productQuery(product: unknown) {
  const query = {
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data: product, error: null }),
    select: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  return query;
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: true, error: null });
  mocks.getEffectiveStock.mockReturnValue(3);
  mocks.loadSantaProductTerms.mockResolvedValue(exactTerms);
  mocks.resolveAgenticChatTenant.mockResolvedValue(tenant);
});

export {
  exactProduct,
  exactProductId,
  exactTerms,
  grant,
  mocks,
  productQuery,
  request,
  tenant,
};
