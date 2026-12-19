import { expect, it, vi } from 'vitest';
import {
  exactProduct,
  exactProductId,
  GET,
  grant,
  mocks,
  POST,
  productQuery,
  request,
} from './route.test-support';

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
  expect(response.headers.get('x-baci-santa-merchant-slug')).toBe('demo-store');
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
  expect(response.headers.get('x-baci-santa-merchant-slug')).toBe('demo-store');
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
