import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getTrackedProducts: vi.fn(),
  revalidateProductSlugs: vi.fn(),
  revalidateProducts: vi.fn(),
  scheduleBlogPurge: vi.fn(),
  loggerWarn: vi.fn(),
  loggerError: vi.fn(),
}));

vi.mock('@/lib/get-tracked-customer-cancellation-products', () => ({
  getTrackedCustomerCancellationProducts: (...args: unknown[]) =>
    mocks.getTrackedProducts(...args),
}));

vi.mock('@/lib/product-cache-revalidation', () => ({
  productCacheRevalidation: {
    revalidateProductSlugs: (...args: unknown[]) =>
      mocks.revalidateProductSlugs(...args),
    revalidateProducts: (...args: unknown[]) =>
      mocks.revalidateProducts(...args),
  },
}));

vi.mock('@/lib/schedule-order-product-blog-purge-after-response', () => ({
  scheduleOrderProductBlogPurgeAfterResponse: (...args: unknown[]) =>
    mocks.scheduleBlogPurge(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    warn: (...args: unknown[]) => mocks.loggerWarn(...args),
    error: (...args: unknown[]) => mocks.loggerError(...args),
    info: vi.fn(),
  },
}));

import { revalidateCancelledOrderCaches } from './revalidate-cancelled-order-caches';

function createSupabaseMock(result: { data: unknown; error: unknown }) {
  const maybeSingle = vi.fn().mockResolvedValue(result);
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });
  return {
    supabase: { from } as unknown as SupabaseClient,
    from,
    select,
    eq,
    maybeSingle,
  };
}

describe('revalidateCancelledOrderCaches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('revalidates tracked product slugs, merchant feed, and blog purges from the reread order', async () => {
    const { supabase } = createSupabaseMock({
      data: {
        merchant_id: ' merchant-1 ',
        order_items: [
          { product_id: ' prod-1 ' },
          { product_id: 'prod-1' },
          { product_id: 'prod-2' },
          { product_id: '' },
        ],
      },
      error: null,
    });
    mocks.getTrackedProducts.mockResolvedValue([
      { id: 'prod-1', slug: ' iphone-16 ' },
      { id: 'prod-2', slug: null },
    ]);

    await revalidateCancelledOrderCaches({
      supabase,
      orderId: 'order-1',
      preCancelSnapshot: null,
    });

    expect(mocks.getTrackedProducts).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      productIds: ['prod-1', 'prod-2'],
      supabase,
    });
    expect(mocks.revalidateProductSlugs).toHaveBeenCalledWith('merchant-1', [
      'iphone-16',
    ]);
    expect(mocks.revalidateProducts).toHaveBeenCalledWith(
      'merchant-1',
      undefined,
      { feedScope: 'merchant' }
    );
    expect(mocks.scheduleBlogPurge).toHaveBeenCalledWith({
      merchantId: 'merchant-1',
      productIds: ['prod-1', 'prod-2'],
      supabase,
    });
  });

  it('falls back to preCancelSnapshot when post-cancel reread fails', async () => {
    const { supabase } = createSupabaseMock({
      data: null,
      error: { message: 'reread error' },
    });
    mocks.getTrackedProducts.mockResolvedValue([
      { id: 'prod-9', slug: 'pixel-9' },
    ]);

    await revalidateCancelledOrderCaches({
      supabase,
      orderId: 'order-2',
      preCancelSnapshot: {
        merchant_id: 'merchant-2',
        order_items: [{ product_id: 'prod-9' }],
      },
    });

    expect(mocks.loggerWarn).toHaveBeenCalledTimes(1);
    expect(mocks.revalidateProductSlugs).toHaveBeenCalledWith('merchant-2', [
      'pixel-9',
    ]);
    expect(mocks.scheduleBlogPurge).toHaveBeenCalledWith({
      merchantId: 'merchant-2',
      productIds: ['prod-9'],
      supabase,
    });
  });

  it('swallows cache errors without throwing so cancellation response stays 200', async () => {
    const { supabase } = createSupabaseMock({
      data: null,
      error: { message: 'reread error' },
    });

    await expect(
      revalidateCancelledOrderCaches({
        supabase,
        orderId: 'order-3',
        preCancelSnapshot: null,
      })
    ).resolves.toBeUndefined();

    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
    expect(mocks.revalidateProducts).not.toHaveBeenCalled();
  });

  it('logs product cache errors and still schedules blog purge', async () => {
    const { supabase } = createSupabaseMock({
      data: {
        merchant_id: 'merchant-3',
        order_items: [{ product_id: 'prod-3' }],
      },
      error: null,
    });
    mocks.getTrackedProducts.mockResolvedValue([{ id: 'prod-3', slug: '' }]);
    mocks.revalidateProducts.mockImplementation(() => {
      throw new Error('cache fail');
    });

    await revalidateCancelledOrderCaches({
      supabase,
      orderId: 'order-4',
      preCancelSnapshot: null,
    });

    expect(mocks.revalidateProductSlugs).not.toHaveBeenCalled();
    expect(mocks.loggerError).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleBlogPurge).toHaveBeenCalledWith({
      merchantId: 'merchant-3',
      productIds: ['prod-3'],
      supabase,
    });
  });
});
