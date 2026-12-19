import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { GET } from './route';

const { merchant, index } = vi.hoisted(() => ({
  merchant: vi.fn(),
  index: vi.fn(),
}));
vi.mock('@/lib/cached-data', () => ({ getMerchantByIdentifier: merchant }));
vi.mock(
  '@/lib/storefront-compare/get-cached-maintained-compare-route-manifest',
  () => ({ getPublishedCompareRouteIndex: index })
);
const url =
  'https://ogabassey.com/api/storefront/comparison-index?category=smartphones';
const request = () => GET(new Request(url));
const manifest = {
  revision: '42',
  complete: true,
  brandSlug: 'one-vs-two',
  productRoutes: ['a-vs-b'],
};
describe('published comparison index', () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_abcdef1234567890');
    vi.resetAllMocks();
    merchant.mockResolvedValue({
      id: OGABASSEY_MERCHANT_ID,
      is_published: true,
    });
    index.mockResolvedValue(manifest);
  });
  it('uses only published ogabassey routes and omits internal fields', async () => {
    index.mockResolvedValue({ ...manifest, private: 'unrelated' });
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({
      version: 1,
      build: 'dpl_abcdef1234567890',
      category: 'smartphones',
      revision: '42',
      routes: ['a-vs-b', 'one-vs-two'],
      generatedAt: expect.any(Number),
    });
    expect(index).toHaveBeenCalledWith({
      merchantId: OGABASSEY_MERCHANT_ID,
      categorySlug: 'smartphones',
      storeSlug: 'ogabassey.com',
      storeUrl: 'https://ogabassey.com',
    });
  });
  it.each([
    url.replace('ogabassey.com', 'other.example'),
    `${url}&category=audio`,
    `${url}&other=1`,
    url.replace('smartphones', 'private'),
  ])('bounds requests before work %s', async (invalid) => {
    expect((await GET(new Request(invalid))).status).toBe(404);
    expect(merchant).not.toHaveBeenCalled();
  });
  it('requires a published storefront', async () => {
    merchant.mockResolvedValue({
      id: OGABASSEY_MERCHANT_ID,
      is_published: false,
    });
    expect((await request()).status).toBe(503);
    expect(index).not.toHaveBeenCalled();
  });
  it('never authorizes a reassigned domain', async () => {
    merchant.mockResolvedValue({ id: 'other' });
    expect((await request()).status).toBe(503);
    expect(index).not.toHaveBeenCalled();
  });
  it.each([
    null,
    { ...manifest, complete: false },
    { ...manifest, revision: null },
    { ...manifest, productRoutes: [], brandSlug: null },
  ])('declines uncertain inventory %o', async (value) => {
    index.mockResolvedValue(value);
    expect((await request()).status).toBe(503);
  });
  it('does not expose transient errors or cache an outage as a negative', async () => {
    index.mockRejectedValue(new Error('unavailable'));
    const res = await request();
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('');
  });
});
