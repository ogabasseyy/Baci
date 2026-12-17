import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { createLegacyFeedTestFixtures } from '@/app/api/feed/openai/legacy-feed-generator.test-fixtures';
import { GET } from './route';

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), load: vi.fn() }));
vi.mock('@/lib/storefront-merchant', () => ({
  resolveStorefrontMerchantFromRequest: mocks.resolve,
}));
vi.mock('@/app/api/feed/openai/feed-data', () => ({
  getCachedOpenAIFeedData: mocks.load,
}));
const { merchant, product, parseLine } = createLegacyFeedTestFixtures();
const request = () =>
  GET(
    new NextRequest(
      'https://ogabassey.com/feeds/openai-products.jsonl?merchant_id=merchant-1&preview=1&merchant_slug=other',
      { headers: { host: 'ogabassey.com' } }
    )
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: { ...merchant, country: 'Nigeria', is_published: true },
  });
});
it('serves complete discovery records for the host, excluding invalid products', async () => {
  const phone = product({ brand: 'Acme', compare_at_price: 55000 });
  mocks.load.mockResolvedValue({
    products: [
      phone,
      { ...phone, id: 'bad', images: [] },
      { ...phone, id: 'blank', brand: '' },
      { ...phone, id: 'free', price: 0 },
      { ...phone, id: 'empty', description: '<p></p>' },
    ],
  });
  const response = await request();
  expect(mocks.load).toHaveBeenCalledWith(merchant.id);
  expect(response.headers.get('content-type')).toContain('ndjson');
  const row = parseLine(await response.text());
  expect(row).toMatchObject({
    item_id: phone.id,
    title: phone.name,
    description: 'A strong phone',
    url: expect.stringContaining('https://ogabassey.com/'),
    seller_name: 'Ogabassey',
    brand: 'Acme',
    price: '55000.00 NGN',
    sale_price: '50000.00 NGN',
    image_url: phone.images?.[0],
    availability: 'in_stock',
  });
  expect(row).not.toHaveProperty('enable_checkout');
  expect(row).toMatchObject({
    store_country: 'NG',
    target_countries: ['NG'],
    is_eligible_search: false,
  });
});
it('groups variants by stable identity, with unique selections and public attributes only', async () => {
  mocks.load.mockResolvedValue({
    products: [
      product({
        brand: 'Acme',
        variants: ['Black', 'Blue'].map((color, i) => ({
          id: `v${i}`,
          sku: 'duplicate',
          attributes: { Color: color, storage: '64GB', cost: 'private' },
          price_override: 200 + i,
          stock_quantity: i,
        })),
      }),
    ],
  });
  const rows = (await (await request()).text())
    .trim()
    .split('\n')
    .map(parseLine);
  expect(rows).toHaveLength(2);
  expect(rows).toContainEqual(
    expect.objectContaining({
      item_id: 'v1',
      group_id: 'product-1',
      listing_has_variations: true,
      variant_dict: { color: 'Blue', storage: '64GB' },
      url: expect.stringContaining('variantId=v1'),
      price: '201.00 NGN',
    })
  );
  expect(JSON.stringify(rows)).not.toContain('private');
});
it('honors merchant opt-out before fetching data', async () => {
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: {
      ...merchant,
      is_published: true,
      storefront_brand_settings: { allow_agent_discovery: false },
    },
  });
  expect((await request()).ok).toBe(false);
  expect(mocks.load).not.toHaveBeenCalled();
});
it('distinguishes SIM variants and omits optional metadata inconsistent across a group', async () => {
  mocks.load.mockResolvedValue({
    products: [
      product({
        brand: 'Acme',
        variants: [
          { id: 'a', attributes: { sim_type: 'physical', platform: 'iOS' } },
          { id: 'b', attributes: { sim_type: 'eSIM' } },
        ],
      }),
    ],
  });
  const rows = (await (await request()).text())
    .trim()
    .split('\n')
    .map(parseLine);
  expect(rows.map((r) => r.variant_dict)).toEqual([
    { sim_type: 'physical' },
    { sim_type: 'eSIM' },
  ]);
});
it('refuses an empty snapshot when options are ambiguous', async () => {
  mocks.load.mockResolvedValue({
    products: [
      product({
        brand: 'Acme',
        variants: ['a', 'b'].map((id) => ({
          id,
          attributes: { storage: '64GB' },
        })),
      }),
    ],
  });
  expect((await request()).status).toBe(422);
});
it('preserves distinct configurations when optional axes differ', async () => {
  mocks.load.mockResolvedValue({
    products: [
      product({
        brand: 'Acme',
        variants: [
          { id: 'a', attributes: { storage: '1TB', color: 'Silver' } },
          { id: 'b', attributes: { storage: '1TB', processor: 'M6' } },
        ],
      }),
    ],
  });
  const rows = (await (await request()).text())
    .trim()
    .split('\n')
    .map(parseLine);
  expect(rows.map((row) => row.variant_dict)).toEqual([
    { configuration: 'color: Silver, storage: 1TB' },
    { configuration: 'processor: M6, storage: 1TB' },
  ]);
});
it('preserves feature options and row boundaries across chunks', async () => {
  const products = Array.from({ length: 18 }, (_, i) =>
    product({
      id: `tv-${i}`,
      brand: 'Acme',
      variants: ['Standard', 'HDR'].map((features) => ({
        id: `${i}-${features}`,
        attributes: { features, size: '32-inch' },
      })),
    })
  );
  mocks.load.mockResolvedValue({ products });
  const rows = (await (await request()).text())
    .trim()
    .split('\n')
    .map(parseLine);
  expect(rows).toHaveLength(36);
  expect(rows.at(-1)?.variant_dict).toEqual({
    features: 'HDR',
    size: '32-inch',
  });
});

it('withholds unconfirmed uploads before loading the catalogue', async () => {
  const res = await GET(
    new NextRequest(
      'https://ogabassey.com/feeds/openai-products.jsonl?merchant_id=merchant-1&country=US',
      { headers: { host: 'ogabassey.com' } }
    )
  );
  expect(res.status).toBe(422);
  expect(mocks.load).not.toHaveBeenCalled();
});
it('allows a US storefront with USD pricing to serve the default upload', async () => {
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: {
      ...merchant,
      country: 'US',
      payout_currency: 'USD',
      is_published: true,
    },
  });
  mocks.load.mockResolvedValue({ products: [product({ brand: 'Acme' })] });
  const res = await GET(
    new NextRequest(
      'https://shop.example.com/feeds/openai-products.jsonl?merchant_id=merchant-1',
      {
        headers: { host: 'shop.example.com' },
      }
    )
  );
  expect(parseLine(await res.text())).toMatchObject({
    target_countries: ['US'],
    store_country: 'US',
    is_eligible_search: true,
    price: '50000.00 USD',
  });
});

it.each([
  '',
  '?merchant_id=previous',
  '?merchant_id=merchant-1&merchant_id=other',
])('rejects a missing, reassigned or ambiguous subscription %s', async (query) => {
  mocks.resolve.mockResolvedValue({
    success: true,
    merchant: {
      ...merchant,
      country: 'US',
      payout_currency: 'USD',
      is_published: true,
    },
  });
  const res = await GET(
    new NextRequest(
      `https://shop.example.com/feeds/openai-products.jsonl${query}`,
      { headers: { host: 'shop.example.com' } }
    )
  );
  expect(res.status).toBe(404);
  expect(mocks.load).not.toHaveBeenCalled();
});
