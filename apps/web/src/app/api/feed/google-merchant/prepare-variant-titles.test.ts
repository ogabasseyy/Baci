import { expect, it } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { type FeedProduct, generateGoogleMerchantFeed } from './feed-builder';

const merchant = {
  id: OGABASSEY_MERCHANT_ID,
  slug: 'ogabassey',
  business_name: 'Ogabassey',
};
const variants = ['PS5', 'Switch 2', 'Xbox'].map((platform, i) => ({
  id: String(i),
  condition: 'new' as const,
  attributes: { platform, source_note: 'private note' },
  price_override: 50,
}));
const game: FeedProduct = {
  id: 'game',
  slug: 'game',
  name: 'Football',
  price: 50,
  description: 'Pick your edition.',
  stock: 0,
  manage_stock: false,
  variant_model: 'sku_matrix',
  variants,
};
const images = {
  game: variants.map(({ id }) => ({
    variant_id: id,
    verified_url: 'https://example.org/game.jpg',
    verified_format: 'jpeg' as const,
    status: 'verified' as const,
    is_primary: true,
    position: 0,
  })),
};
it.each([
  [
    { warranty: '1-Year' },
    { warranty: '3-Year' },
    '1-year warranty',
    '3-year warranty',
  ],
  [
    { display: '15.6-inch FHD+ 1920x1200 Non-Touch' },
    { display: '15.6-inch UHD+ 3840x2400 Touch' },
    'Non-Touch',
    'Touch',
  ],
] as const)('keeps the laptop option in bounded titles for %o', (a, b, first, second) => {
  const rows = [a, b].map((attrs, i) => ({
    id: String(i),
    condition: 'used' as const,
    price_override: 100,
    attributes: {
      ...attrs,
      color: 'Titan Gray / black carbon-fiber palmrest',
      storage: '1TB SSD',
      ram: '16GB DDR4',
      processor: '10th Gen Intel Core i7',
      graphics: 'NVIDIA Quadro T2000 4GB',
      condition_detail: 'UK Used',
    },
  }));
  const xml = generateGoogleMerchantFeed(
    [{ ...game, name: 'Dell Precision 5550', variants: rows }],
    merchant,
    'https://example.org',
    images
  );
  const titles = Array.from(
    xml.matchAll(/<g:title>(.*?)<\/g:title>/g),
    (match) => match[1]
  );
  expect(titles).toHaveLength(2);
  expect(titles[0]).toContain(first);
  expect(titles[1]).toContain(second);
  for (const value of titles) {
    expect(value.length).toBeLessThanOrEqual(150);
    expect(value.endsWith(' - UK Used')).toBe(true);
  }
});

it.each([
  ['HP EliteBook', 'FHD '],
  ['X'.repeat(130), ''],
])('keeps the most specific display label that fits for %s', (name, prefix) => {
  const rows = ['Non-Touch', 'Touchscreen'].map((display, i) => ({
    ...variants[i],
    attributes: { display, display_type: `FHD ${display}` },
  }));
  const xml = generateGoogleMerchantFeed(
    [{ ...game, name, variants: rows }],
    merchant,
    'https://example.org',
    images
  );
  const titles = Array.from(
    xml.matchAll(/<g:title>(.*?)<\/g:title>/g),
    (m) => m[1]
  );
  expect(titles).toEqual([
    `${name} - ${prefix}Non-Touch - New`,
    `${name} - ${prefix}Touchscreen - New`,
  ]);
});
