import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { GET, POST } from './route';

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

describe('Santa product lookup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.getEffectiveStock.mockReturnValue(3);
    mocks.loadSantaProductTerms.mockResolvedValue(exactTerms);
    mocks.resolveAgenticChatTenant.mockResolvedValue(tenant);
  });
  it('rejects a blank GET product name before tenant or catalog lookup', async () => {
    const response = await GET(
      request('https://usebaci.com/api/chat/santa/product?name=%20%20')
    );
    expect(response.status).toBe(400);
    expect(mocks.resolveAgenticChatTenant).not.toHaveBeenCalled();
  });
  it('fails closed when the configured tenant cannot be resolved', async () => {
    mocks.resolveAgenticChatTenant.mockResolvedValueOnce(null);
    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', { name: 'Phone' })
    );
    expect(response.status).toBe(503);
    expect(mocks.createPublicClient).not.toHaveBeenCalled();
  });
  it.each([
    false,
    null,
  ])('confirms the resolved merchant and unmanaged inventory for %s', async (manage_stock) => {
    mocks.getCachedSantaProductList.mockResolvedValueOnce([
      { name: 'Phone', price: 100_000, max_discount_percentage: 2 },
    ]);
    const query = productQuery({
      brand: 'Apple',
      description: null,
      has_variants: false,
      id: 'product-1',
      images: [],
      manage_stock,
      merchant_id: 'merchant-1',
      name: 'Phone',
      price: 100_000,
      sku: null,
      slug: 'phone',
      status: 'active',
      stock: 0,
      stock_quantity: 0,
    });
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });
    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', { name: 'Phone' })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'demo-store'
    );
    expect(mocks.createPublicClient).toHaveBeenCalledWith({
      clientInfo: 'baci-santa-product',
    });
    expect(query.eq).toHaveBeenCalledWith('merchant_id', 'merchant-1');
    expect(query.eq).toHaveBeenCalledWith('status', 'active');
    const payload = await response.json();
    expect(payload).not.toHaveProperty('currency');
    expect(payload).toMatchObject({
      product: {
        id: 'product-1',
        manage_stock: false,
        merchant_id: 'merchant-1',
        max_discount_percentage: 2,
      },
    });
  });
  it('refuses variant-bearing products that need an explicit SKU choice', async () => {
    mocks.getCachedSantaProductList.mockResolvedValueOnce([
      { name: 'Phone', price: 100_000, max_discount_percentage: 2 },
    ]);
    const query = productQuery({
      brand: 'Apple',
      description: null,
      has_variants: true,
      id: 'product-1',
      images: [],
      manage_stock: false,
      merchant_id: 'merchant-1',
      name: 'Phone',
      price: 100_000,
      sku: null,
      slug: 'phone',
      status: 'active',
      stock: 0,
      stock_quantity: 0,
    });
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });
    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', { name: 'Phone' })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'demo-store'
    );
    await expect(response.json()).resolves.toEqual({ product: null });
  });

  it('rejects a missing grant and refuses an expired or mismatched grant even with a future client timestamp', async () => {
    const body = { name: 'Phone', productId: exactProductId };
    const url = 'https://usebaci.com/api/chat/santa/product';
    expect((await POST(request(url, body))).status).toBe(400);
    mocks.createPublicClient.mockReturnValue({
      from: vi.fn(() => productQuery(exactProduct)),
    });
    mocks.rpc.mockResolvedValueOnce({ data: false, error: null });
    const response = await POST(
      request(url, { ...body, ...grant, expiresAt: '2099-01-01T00:00:00Z' })
    );
    expect(mocks.rpc).toHaveBeenCalledWith('validate_santa_wish_offer', {
      p_offer_id: grant.santaOfferId,
      p_product_id: exactProductId,
      p_currency: 'NGN',
      p_catalog_unit_price_minor: 10000000,
      p_granted_unit_price_minor: 9900000,
    });
    expect(await response.json()).toEqual({ product: null });
  });

  it('resolves a verified offer by ID and returns its current discount terms', async () => {
    const query = productQuery(exactProduct);
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'An abbreviated or colliding product title',
        productId: exactProductId,
        ...grant,
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('x-baci-santa-merchant-slug')).toBe(
      'demo-store'
    );
    expect(mocks.getCachedSantaProductList).not.toHaveBeenCalled();
    expect(query.eq).toHaveBeenCalledWith('merchant_id', tenant.merchantId);
    expect(query.eq).toHaveBeenCalledWith('id', exactProductId);
    expect(query.eq).toHaveBeenCalledWith('status', 'active');
    expect(query.select).toHaveBeenCalledWith(
      expect.not.stringContaining('minimum_order_quantity')
    );
    expect(query.eq).not.toHaveBeenCalledWith('name', expect.anything());
    expect(mocks.loadSantaProductTerms).toHaveBeenCalledWith({
      merchantId: tenant.merchantId,
      priceNegotiationEnabled: true,
      currency: 'NGN',
      productId: exactProductId,
    });
    await expect(response.json()).resolves.toMatchObject({
      currency: tenant.currencyCode,
      product: {
        id: exactProductId,
        name: exactProduct.name,
        has_variants: false,
        max_discount_percentage: 1.5,
        minimum_order_quantity: 1,
      },
    });
  });

  it('does not substitute a similarly named product when the ID is missing', async () => {
    const query = productQuery(null);
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'Phone',
        productId: exactProductId,
        ...grant,
      })
    );

    expect(response.status).toBe(200);
    expect(query.eq).toHaveBeenCalledWith('id', exactProductId);
    expect(mocks.getCachedSantaProductList).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({ product: null });
  });

  it('refuses an exact product that requires a condition selection', async () => {
    const query = productQuery({
      ...exactProduct,
      has_condition_offers: true,
    });
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'Phone',
        productId: exactProductId,
        ...grant,
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ product: null });
  });

  it('refuses an exact managed-stock product that is no longer available', async () => {
    mocks.getEffectiveStock.mockReturnValueOnce(0);
    const query = productQuery(exactProduct);
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'Phone',
        productId: exactProductId,
        ...grant,
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ product: null });
  });

  it('refuses an exact product whose minimum order quantity now exceeds one', async () => {
    const query = productQuery({ ...exactProduct, minimum_order_quantity: 2 });
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'Phone',
        productId: exactProductId,
        ...grant,
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ product: null });
    expect(mocks.loadSantaProductTerms).not.toHaveBeenCalled();
  });

  it('refuses an exact product whose verified price has changed', async () => {
    mocks.loadSantaProductTerms.mockResolvedValueOnce({
      ...exactTerms,
      catalogPrice: exactProduct.price + 10_000,
    });
    const query = productQuery(exactProduct);
    mocks.createPublicClient.mockReturnValue({ from: vi.fn(() => query) });

    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'Phone',
        productId: exactProductId,
        ...grant,
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ product: null });
  });

  it('rejects malformed IDs before tenant or catalog lookup', async () => {
    const response = await POST(
      request('https://usebaci.com/api/chat/santa/product', {
        name: 'Phone',
        productId: 'not-a-product-id',
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.resolveAgenticChatTenant).not.toHaveBeenCalled();
  });
});
