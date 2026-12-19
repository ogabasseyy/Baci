import { expect, it, vi } from 'vitest';
import {
  createQueryMock,
  handleAddToCart,
  handleCheckPaymentStatus,
  handleGetProductDetails,
  handleGetRecommendations,
  handleSearchProducts,
  mocks,
  OGABASSEY_MERCHANT_ID,
} from './chat-tool-handlers.test-support';

it('scopes payment status order lookups to the active chat session', async () => {
  const query = createQueryMock();
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  await handleCheckPaymentStatus({ orderId: 'order-1' }, 'session-1');

  expect(query.eq).toHaveBeenCalledWith('id', 'order-1');
  expect(query.eq).toHaveBeenCalledWith('merchant_id', OGABASSEY_MERCHANT_ID);
  expect(query.eq).toHaveBeenCalledWith('session_id', 'session-1');
  expect(mocks.createAgenticScopedSupabaseClient).toHaveBeenCalledWith({
    merchantId: OGABASSEY_MERCHANT_ID,
    merchantSlug: 'ogabassey',
    sessionId: 'session-1',
  });
});

it('fails closed when the scoped order lookup has no matching row', async () => {
  const query = createQueryMock({ data: null, error: null });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleCheckPaymentStatus(
    { orderId: 'order-1' },
    'session-1'
  );

  expect(result).toEqual({ status: 'not_found' });
});

it('fails closed when the payment status lookup rejects', async () => {
  const query = createQueryMock();
  query.maybeSingle.mockRejectedValueOnce(new Error('network unavailable'));
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleCheckPaymentStatus(
    { orderId: 'order-1' },
    'session-1'
  );

  expect(result).toEqual({ status: 'not_found' });
});

it('scopes payment status email lookups to the active chat session', async () => {
  const query = createQueryMock();
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  await handleCheckPaymentStatus(
    { customerEmail: 'buyer@example.com' },
    'session-1'
  );

  expect(query.eq).toHaveBeenCalledWith('customer_email', 'buyer@example.com');
  expect(query.eq).toHaveBeenCalledWith('merchant_id', OGABASSEY_MERCHANT_ID);
  expect(query.eq).toHaveBeenCalledWith('session_id', 'session-1');
});

it('returns pending payment status only from the scoped session row', async () => {
  const query = createQueryMock({
    data: {
      id: 'order-1',
      status: 'pending_payment',
      paid_at: null,
      created_at: new Date().toISOString(),
      subtotal: 150_000,
      virtual_account_number: '1234567890',
      virtual_account_bank: 'Kuda',
      metadata: null,
    },
    error: null,
  });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleCheckPaymentStatus(
    { orderId: 'order-1' },
    'session-1'
  );

  expect(result).toEqual({
    status: 'pending',
    orderId: 'order-1',
    amount: 150_000,
    accountNumber: '1234567890',
    bankName: 'Kuda',
  });
});

it('returns expired payment status after the 30-minute payment window', async () => {
  const query = createQueryMock({
    data: {
      id: 'order-1',
      status: 'pending_payment',
      paid_at: null,
      created_at: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
      subtotal: 150_000,
      virtual_account_number: '1234567890',
      virtual_account_bank: 'Kuda',
      metadata: null,
    },
    error: null,
  });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => query),
  });

  const result = await handleCheckPaymentStatus(
    { orderId: 'order-1' },
    'session-1'
  );

  expect(result).toEqual({ status: 'expired', orderId: 'order-1' });
});

it('returns no recommendations when the scoped source product is missing', async () => {
  const sourceQuery = createQueryMock({ data: null, error: null });
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => sourceQuery),
  });

  const result = await handleGetRecommendations({
    productId: 'source-product',
    type: 'cross_sell',
  });

  expect(result).toEqual([]);
});

it('returns no recommendations when source lookup rejects', async () => {
  const sourceQuery = createQueryMock();
  sourceQuery.maybeSingle.mockRejectedValueOnce(
    new Error('network unavailable')
  );
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({
    from: vi.fn(() => sourceQuery),
  });

  const result = await handleGetRecommendations({
    productId: 'source-product',
    type: 'cross_sell',
  });

  expect(result).toEqual([]);
});

it('fails closed with empty results when tenant resolution returns null', async () => {
  mocks.resolveAgenticChatTenant.mockResolvedValue(null);

  await expect(handleSearchProducts({ query: 'phone' })).resolves.toEqual({
    products: [],
    total: 0,
  });
  await expect(
    handleGetProductDetails({ productId: 'phone' })
  ).resolves.toBeNull();
  await expect(
    handleGetRecommendations({ productId: 'phone', type: 'accessories' })
  ).resolves.toEqual([]);
  await expect(
    handleAddToCart({ productId: 'phone', quantity: 1 })
  ).resolves.toBeNull();
  expect(mocks.createPublicClient).not.toHaveBeenCalled();
  expect(mocks.createAgenticScopedSupabaseClient).not.toHaveBeenCalled();
});

it('resolves add-to-cart through the tenant-scoped product details lookup', async () => {
  const row = {
    brand: 'Apple',
    category: 'Phones',
    description: null,
    has_condition_offers: false,
    has_variants: false,
    id: 'phone',
    images: [],
    manage_stock: false,
    name: 'Phone',
    price: 100,
    slug: 'phone',
    status: 'active',
    stock: 0,
    stock_quantity: 0,
    variant_model: null,
  };
  const query = createQueryMock();
  query.maybeSingle.mockResolvedValue({ data: row, error: null });
  const from = vi.fn(() => query);
  mocks.createAgenticScopedSupabaseClient.mockReturnValue({ from });

  const result = await handleAddToCart({ productId: 'phone', quantity: 1 });

  expect(from).toHaveBeenCalledWith('products');
  expect(query.eq).toHaveBeenCalledWith('merchant_id', OGABASSEY_MERCHANT_ID);
  expect(query.eq).toHaveBeenCalledWith('status', 'active');
  expect(result).toMatchObject({ id: 'phone', name: 'Phone' });
});
