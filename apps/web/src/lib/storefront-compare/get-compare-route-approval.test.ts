import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCompareRouteApproval } from './get-compare-route-approval';

const { index, fallback, cacheLife } = vi.hoisted(() => ({
  index: vi.fn(),
  fallback: vi.fn(),
  cacheLife: vi.fn(),
}));
vi.mock('next/cache', () => ({ cacheLife }));
vi.mock('./get-cached-maintained-compare-route-manifest', () => ({
  getPublishedCompareRouteIndex: index,
}));
vi.mock('./has-maintained-product-compare-route', () => ({
  hasMaintainedProductCompareRoute: fallback,
}));

const input = {
  categorySlug: 'smartphones',
  merchantId: 'merchant',
  merchantSlug: 'shop',
  comparisonSlug: 'a-vs-b',
  storeUrl: 'https://shop.example',
};

describe('comparison route approval', () => {
  beforeEach(() => vi.clearAllMocks());
  it.each([
    { brandSlug: null, productRoutes: ['a-vs-b'], approved: true },
    { brandSlug: 'a-vs-b', productRoutes: [], approved: false },
  ])('keeps brand and product approvals distinct %o', async ({
    brandSlug,
    productRoutes,
    approved,
  }) => {
    index.mockResolvedValueOnce({ brandSlug, productRoutes });
    const approval = await getCompareRouteApproval(input);
    expect(await approval?.isProductApproved()).toBe(approved);
    expect(approval?.maintainedRoutes).toEqual(productRoutes);
    expect(fallback).not.toHaveBeenCalled();
    expect(cacheLife).not.toHaveBeenCalled();
  });
  it('shortens the cache lifetime only for a definitive miss', async () => {
    index.mockResolvedValueOnce({ brandSlug: null, productRoutes: [] });
    expect(await getCompareRouteApproval(input)).toBeNull();
    expect(cacheLife).toHaveBeenCalledWith({
      stale: 30,
      revalidate: 60,
      expire: 300,
    });
    expect(fallback).not.toHaveBeenCalled();
  });
  it('defers local fallback until both products exist when no revision is available', async () => {
    index.mockResolvedValueOnce(null);
    fallback.mockImplementationOnce((_, capture) => {
      capture(['a-vs-b']);
      return true;
    });
    const approval = await getCompareRouteApproval(input);
    expect(fallback).not.toHaveBeenCalled();
    expect(cacheLife).not.toHaveBeenCalled();
    expect(await approval?.isProductApproved()).toBe(true);
    expect(fallback).toHaveBeenCalledWith(input, expect.any(Function));
    expect(approval?.maintainedRoutes).toEqual(['a-vs-b']);
  });
});
