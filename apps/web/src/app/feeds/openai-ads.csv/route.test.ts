import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { createLegacyFeedTestFixtures } from '@/app/api/feed/openai/legacy-feed-generator.test-fixtures';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { GET } from './route';

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), load: vi.fn() }));
vi.mock('@/lib/storefront-merchant', () => ({
  resolveStorefrontMerchantFromRequest: mocks.resolve,
}));
vi.mock('@/app/api/feed/openai/feed-data', () => ({
  getCachedOpenAIFeedData: mocks.load,
}));
const { merchant, product } = createLegacyFeedTestFixtures();
function request(params: string) {
  return GET(
    new NextRequest(`https://ogabassey.com/feeds/openai-ads.csv?${params}`, {
      headers: { host: 'ogabassey.com' },
    })
  );
}
function setup() {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: {
      ...merchant,
      id: OGABASSEY_MERCHANT_ID,
      country: 'Nigeria',
      payout_currency: 'NGN',
      is_published: true,
    },
  });
  mocks.load.mockResolvedValue({
    products: [product({ id: 'sku1', name: 'Phone, "blue"', brand: 'Café' })],
  });
}
it('streams a hosted CSV with stable item ids, escaped fields and NG eligibility', async () => {
  setup();
  const res = await request(`merchant_id=${OGABASSEY_MERCHANT_ID}`);
  expect(res.headers.get('content-type')).toContain('text/csv');
  const body = await res.text();
  expect(body).toContain('item_id,title,description');
  expect(body).toContain('sku1,"Phone, ""blue"""');
  expect(body).toContain('https://ogabassey.com/returns');
  expect(body).toContain('NG,NG,true,false,true');
  expect(body).toContain('Café');
});
it('rejects a mismatched subscription and never exports a preview', async () => {
  setup();
  expect((await request('merchant_id=other')).status).toBe(404);
  expect(
    (await request(`merchant_id=${OGABASSEY_MERCHANT_ID}&preview=1`)).ok
  ).toBe(false);
  expect(mocks.load).not.toHaveBeenCalled();
});
