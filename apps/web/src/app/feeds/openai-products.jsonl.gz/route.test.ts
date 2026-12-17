import { gunzipSync } from 'node:zlib';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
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
const { merchant, product, parseLine } = createLegacyFeedTestFixtures();
beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: { ...merchant, country: 'Nigeria', is_published: true },
  });
});

it.each([
  ['Nigeria', 'NGN', 'NG', false, 'merchant-1'],
  ['Nigeria', 'NGN', 'NG', true, OGABASSEY_MERCHANT_ID],
  ['Nigeria', 'NGN', 'NG', false, OGABASSEY_MERCHANT_ID],
  ['US', 'USD', 'US', true, 'merchant-1'],
] as const)('streams a gzip file for %s without HTTP decoding', async (country, currency, code, enabled, id) => {
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: {
      ...merchant,
      id,
      country,
      payout_currency: currency,
      is_published: true,
    },
  });
  mocks.load.mockResolvedValue({
    products: Array.from({ length: 35 }, (_, i) =>
      product({ brand: 'Café', id: `item-${i}` })
    ),
  });
  const response = await GET(
    new NextRequest(
      `https://ogabassey.com/feeds/openai-products.jsonl.gz?merchant_id=${id}` +
        (enabled ? '' : '&preview=1'),
      { headers: { host: 'ogabassey.com' } }
    )
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('application/gzip');
  expect(response.headers.get('content-encoding')).toBeNull();
  expect(response.headers.get('cache-control')).toContain('no-store');
  const text = gunzipSync(
    new Uint8Array(await response.arrayBuffer())
  ).toString('utf8');
  expect(text.endsWith('\n')).toBe(true);
  const rows = text.trim().split('\n').map(parseLine);
  expect(rows).toHaveLength(35);
  expect(rows.at(-1)).toMatchObject({
    brand: 'Café',
    store_country: code,
    target_countries: [code],
    price: `50000.00 ${currency}`,
    is_eligible_search: enabled,
  });
});
it.each([
  ['other', 404],
  ['merchant-1', 422],
] as const)('keeps gzip request errors readable for %s', async (id, status) => {
  const response = await GET(
    new NextRequest(
      `https://ogabassey.com/feeds/openai-products.jsonl.gz?merchant_id=${id}`
    )
  );
  expect(response.status).toBe(status);
  expect(await response.json()).toHaveProperty('error');
  expect(mocks.load).not.toHaveBeenCalled();
});
