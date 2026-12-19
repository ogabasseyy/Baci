import { expect, it, vi } from 'vitest';
import {
  exactProduct,
  exactProductId,
  exactTerms,
  grant,
  mocks,
  POST,
  productQuery,
  request,
  tenant,
} from './route.test-support';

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
  expect(response.headers.get('x-baci-santa-merchant-slug')).toBe('demo-store');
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
